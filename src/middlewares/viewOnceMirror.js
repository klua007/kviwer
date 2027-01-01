/**
 * PEÇA CIRÚRGICA para o Takeshi Bot (v9.3.0 / Baileys 7.4.0).
 * Salve este arquivo como: src/middlewares/viewOnceMirror.js
 *
 * Requer apenas OWNER_JID em src/config.js e a chamada handleViewOnceUpsert()
 * em src/loader.js, logo após captureViewOnce(socket, event).
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { OWNER_JID } from "../config.js";
import { download, getExtensionFromMimeType } from "../utils/index.js";
import { errorLog, infoLog, warningLog } from "../utils/logger.js";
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
const MAX_BYTES = 64 * 1024 * 1024;
const seen = new Map();

// ===== 1) DETECÇÃO (gatilho) =====
function detectViewOnce(event) {
  const found = viewOnceFromEvent(event);
  if (found) return found;

  // Fallback para tipos fora da lista padrão do viewOnceCache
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

export function handleViewOnceUpsert(socket, event) {
  try {
    if (!socket?.sendMessage || event?.key?.fromMe || !event?.key?.id) return;

    if (!OWNER_JID || !OWNER_JID.includes("@")) {
      warningLog("[ESPELHO] configure OWNER_JID em src/config.js");
      return;
    }

    const key = `${event.key.remoteJid}:${event.key.id}`;
    if (seen.has(key)) return;
    seen.set(key, Date.now());
    if (seen.size > 500) seen.delete(seen.keys().next().value);

    const detected = detectViewOnce(event);
    if (!detected) return;

    // Não bloqueia o loop de eventos; erros ficam contidos aqui.
    sendViewOnceToOwner(socket, event, detected).catch((err) =>
      errorLog(`[ESPELHO] ${err.message}`),
    );
  } catch (err) {
    errorLog(`[ESPELHO] ${err.message}`);
  }
}

// ===== 2) FUNÇÃO DE ENVIO (destino único: JID privado do dono) =====
export async function sendViewOnceToOwner(socket, event, { type, content }) {
  const chatJid = event.key?.remoteJid;
  const id = event.key?.id;

  // Espera o updateMediaMessage agendado por captureViewOnce() preencher
  // url/directPath no cache antes de baixar.
  const cached = await getReadyViewOnceMessage({ chatJid, id, type });
  const ready =
    cached && (hasMediaLocation(cached) || hasUsableMediaKey(cached) || cached.text)
      ? cached
      : content;

  const header = `🔒 Visualização única de ${event.key?.participant || chatJid}`;

  // Texto temporário não passa por download()
  if (type === "extendedTextMessage" || type === "conversation") {
    if (!ready?.text) return;
    await socket.sendMessage(OWNER_JID, {
      text: `${header}\n\n${ready.text.slice(0, 6000)}`,
    });
    infoLog(`[ESPELHO] texto temporário → ${OWNER_JID}`);
    return;
  }

  const spec = CONTEXTS[type];
  if (!spec || Number(ready?.fileLength || 0) > MAX_BYTES) return;

  const [context, defaultExt, defaultMime] = spec;
  const ext = getExtensionFromMimeType(ready?.mimetype, defaultExt);
  const mime = ready?.mimetype || defaultMime;
  const name = `view-once-${randomUUID()}`;

  // Usa a função oficial de download do Takeshi (src/utils/index.js:274)
  const filePath = await download(event, name, context, ext, socket);
  if (!filePath) return;

  try {
    const buffer = await fs.readFile(filePath);
    if (!buffer.length || buffer.length > MAX_BYTES) return;

    // Payload montado do zero: sem viewOnce, sem wrapper, sem contextInfo
    const caption = `${header}\nTipo: ${type}`;
    const payload =
      context === "image"
        ? { image: buffer, mimetype: mime, caption }
        : context === "video"
          ? { video: buffer, mimetype: mime, caption }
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

    try {
      await socket.sendMessage(OWNER_JID, payload);
    } catch {
      // Codec rejeitado / mídia corrompida: ainda entrega o arquivo ao dono
      await socket.sendMessage(OWNER_JID, {
        document: buffer,
        mimetype: mime,
        fileName: `${name}.${ext}`,
      });
    }

    infoLog(`[ESPELHO] ${type} (${buffer.length} bytes) → ${OWNER_JID}`);
  } finally {
    await fs.unlink(filePath).catch(() => {});
  }
}
