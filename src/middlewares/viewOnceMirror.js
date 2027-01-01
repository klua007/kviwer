/**
 * Função de salvamento permanente de mídias de visualização única.
 * Sempre ativa: captura qualquer viewOnce recebida e envia como mídia normal
 * exclusivamente para o JID do número conectado (dono). Nunca responde no
 * chat de origem.
 *
 * Legendas: não adiciona texto automático. Envia a legenda original exatamente
 * como foi recebida (emojis, acentuação, espaços e quebras preservados) e,
 * quando ausente ou apenas espaços, envia a mídia sem o campo caption.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { SAVE_VIEW_ONCE } from "../config.js";
import { getOwnerTargetJid } from "../owner.js";
import { download, getExtensionFromMimeType } from "../utils/download.js";
import { errorLog, eventLog, warningLog } from "../utils/logger.js";
import {
  getReadyViewOnceMessage,
  hasMediaLocation,
  hasUsableMediaKey,
  unwrapMessageContent,
  viewOnceFromEvent,
} from "../utils/viewOnceCache.js";

const CONTEXTS = {
  imageMessage: ["image", "jpg", "image/jpeg"],
  videoMessage: ["video", "mp4", "video/mp4"],
  audioMessage: ["audio", "ogg", "audio/ogg"],
  stickerMessage: ["sticker", "webp", "image/webp"],
  documentMessage: ["document", "bin", "application/octet-stream"],
};

const LABELS = {
  imageMessage: "Imagem",
  videoMessage: "Vídeo",
  audioMessage: "Áudio",
  stickerMessage: "Sticker",
  documentMessage: "Documento",
};

const MAX_BYTES = 64 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 90_000;
const SEND_DELAY_MS = 350;
const seen = new Map();
let queue = Promise.resolve();

function enqueue(task) {
  const next = queue.then(async () => {
    try {
      await task();
    } catch (error) {
      errorLog(`Falha no envio: ${error.message}`);
    } finally {
      await new Promise((resolve) => setTimeout(resolve, SEND_DELAY_MS));
    }
  });
  queue = next.catch(() => {});
  return queue;
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`download excedeu ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function detectViewOnce(event) {
  const found = viewOnceFromEvent(event);
  if (found) return found;

  const { message, viewOnce } = unwrapMessageContent(event?.message);
  if (!message || (!viewOnce && !event?.key?.isViewOnce)) return null;

  const type = Object.keys(message).find(
    (k) => k.endsWith("Message") && message[k] && typeof message[k] === "object",
  );
  if (!type) return null;

  const content = message[type];
  if (!viewOnce && !content?.viewOnce) return null;
  return { type, content };
}

// Legenda original, preservada integralmente. Se vier só de espaços, trata como ausente.
function originalCaption(ready) {
  const caption = ready?.caption;
  if (typeof caption !== "string" || !caption.trim()) return null;
  return caption;
}

/** Gatilho chamado no messages.upsert, após captureViewOnce() */
export function handleViewOnceUpsert(socket, event) {
  try {
    if (!SAVE_VIEW_ONCE || !socket?.sendMessage || event?.key?.fromMe || !event?.key?.id) {
      return;
    }

    const target = getOwnerTargetJid();
    if (!target?.includes("@")) {
      warningLog("Aguardando identificação do número conectado");
      return;
    }

    const key = `${event.key.remoteJid}:${event.key.id}`;
    if (seen.has(key)) return;
    seen.set(key, Date.now());
    if (seen.size > 500) seen.delete(seen.keys().next().value);

    const detected = detectViewOnce(event);
    if (!detected) return;

    sendViewOnceToOwner(socket, event, detected, target).catch((error) =>
      errorLog(`Salvamento falhou: ${error.message}`),
    );
  } catch (error) {
    errorLog(`Salvamento falhou: ${error.message}`);
  }
}

/** Envia a mídia revelada (permanente) somente para o JID privado do dono */
export async function sendViewOnceToOwner(socket, event, { type, content }, target) {
  const chatJid = event.key?.remoteJid;
  const id = event.key?.id;

  // Espera o updateMediaMessage agendado por captureViewOnce() no loader.js
  const cached = await getReadyViewOnceMessage({ chatJid, id, type });
  const ready =
    cached && (hasMediaLocation(cached) || hasUsableMediaKey(cached) || cached.text)
      ? cached
      : content;

  // Texto temporário: encaminha exatamente o texto original, sem nada adicional
  if (type === "extendedTextMessage" || type === "conversation") {
    if (!ready?.text) return;
    await enqueue(() => socket.sendMessage(target, { text: ready.text }));
    eventLog("Texto enviado");
    return;
  }

  const spec = CONTEXTS[type];
  if (!spec || Number(ready?.fileLength || 0) > MAX_BYTES) return;

  const [context, defaultExt, defaultMime] = spec;
  const ext = getExtensionFromMimeType(ready?.mimetype, defaultExt);
  const mime = ready?.mimetype || defaultMime;
  const name = `view-once-${randomUUID()}`;

  const filePath = await withTimeout(
    download(event, name, context, ext, socket),
    DOWNLOAD_TIMEOUT_MS,
  );
  if (!filePath) return;

  try {
    const buffer = await fs.readFile(filePath);
    if (!buffer.length || buffer.length > MAX_BYTES) return;

    // Payload limpo: sem viewOnce, sem wrapper, sem contexto da origem.
    // Legenda: apenas a original, se existir — nada automático.
    const caption = originalCaption(ready);
    const withCaption = caption ? { caption } : {};

    const payload =
      context === "image"
        ? { image: buffer, mimetype: mime, ...withCaption }
        : context === "video"
          ? { video: buffer, mimetype: mime, ...withCaption }
          : context === "audio"
            ? {
                audio: buffer,
                mimetype: mime,
                ptt: Boolean(ready?.ptt),
                ...(ready?.waveform ? { waveform: ready.waveform } : {}),
              }
            : context === "sticker"
              ? { sticker: buffer, mimetype: mime }
              : {
                  document: buffer,
                  mimetype: mime,
                  fileName: ready?.fileName || `${name}.${ext}`,
                };

    await enqueue(async () => {
      try {
        await socket.sendMessage(target, payload);
      } catch {
        // Codec rejeitado ou mídia corrompida: ainda salva como documento
        await socket.sendMessage(target, {
          document: buffer,
          mimetype: mime,
          fileName: `${name}.${ext}`,
        });
      }
    });

    eventLog(`${LABELS[type] || "Mídia"} enviado`);
  } finally {
    await fs.unlink(filePath).catch(() => {});
  }
}
