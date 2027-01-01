/**
 * Espelho global de mensagens de visualização única (view-once).
 *
 * Captura TODA mensagem marcada como viewOnce recebida pelo socket da Baileys
 * (imagem, vídeo, áudio/nota de voz, texto temporário e qualquer outro tipo de
 * mídia com mediaKey) e reenvia o conteúdo JÁ DESPROTEGIDO exclusivamente para
 * o chat privado do dono (OWNER_JID em src/config.js).
 *
 * Nunca responde, reage ou apaga nada na conversa de origem: o único destino
 * é o JID do dono. O payload enviado é montado do zero a partir do buffer
 * descriptografado, sem wrapper viewOnce e sem a flag viewOnce, para que a
 * mídia seja permanente e possa ser salva normalmente.
 *
 * Integração: chamado por src/loader.js logo após captureViewOnce(socket, event),
 * que já alimenta src/utils/viewOnceCache.js e agenda o updateMediaMessage
 * (reupload) quando o servidor omitiu url/directPath.
 *
 * @author Patch para Takeshi Bot
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { OWNER_JID, VIEW_ONCE_MIRROR_ENABLED } from "../config.js";
import { errorLog, infoLog, warningLog } from "../utils/logger.js";
import {
  download,
  getExtensionFromMimeType,
} from "../utils/index.js";
import {
  getReadyViewOnceMessage,
  hasMediaLocation,
  hasUsableMediaKey,
  unwrapMessageContent,
  viewOnceFromEvent,
} from "../utils/viewOnceCache.js";

// Limite de segurança para Termux (memória RAM e storage limitados).
// O WhatsApp aceita até ~100 MB; 64 MB evita OOM ao descriptografar/gravar.
const MAX_MEDIA_BYTES = 64 * 1024 * 1024;
const MAX_TEXT_LENGTH = 6000;
const DOWNLOAD_TIMEOUT_MS = 90_000;
const SEND_DELAY_MS = 350;

// A Baileys pode emitir o mesmo id em "notify" e "append", além da reentrega
// do updateMediaMessage. Deduplica por chatJid:id sem crescer infinitamente.
const DEDUPE_TTL_MS = 10 * 60 * 1000;
const DEDUPE_MAX_ENTRIES = 500;
const seenMessages = new Map();

// Mensagens antigas reprocessadas na reconexão não devem virar um flood.
// 0 desliga esta proteção.
const MAX_MESSAGE_AGE_MS = 10 * 60 * 1000;

// Mapeamento dos tipos proto -> contexto esperado por
// baileys.downloadContentFromMessage e por Takeshi's download().
const MEDIA_CONTEXTS = {
  imageMessage: "image",
  videoMessage: "video",
  audioMessage: "audio",
  stickerMessage: "sticker",
  documentMessage: "document",
};

const FALLBACK_EXTENSION = {
  image: "jpg",
  video: "mp4",
  audio: "ogg",
  sticker: "webp",
  document: "bin",
};

const FALLBACK_MIMETYPE = {
  image: "image/jpeg",
  video: "video/mp4",
  audio: "audio/ogg",
  sticker: "image/webp",
  document: "application/octet-stream",
};

// Envia em série: em Termux, vários uploads simultâneos aumentam o risco de
// 429 / banimento e de estouro de memória.
let sendQueue = Promise.resolve();

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function enqueueSend(task) {
  const next = sendQueue.then(async () => {
    try {
      await task();
    } catch (error) {
      errorLog(`[ESPELHO] falha ao enviar para o dono: ${error.message}`);
    } finally {
      await delay(SEND_DELAY_MS);
    }
  });

  sendQueue = next.catch(() => {});
  return sendQueue;
}

function isValidJid(jid) {
  return typeof jid === "string" && /^[0-9a-z-]+@(s\.whatsapp\.net|lid)$/i.test(jid);
}

function markAsSeen(key) {
  const now = Date.now();

  for (const [entry, ts] of seenMessages) {
    if (now - ts > DEDUPE_TTL_MS) {
      seenMessages.delete(entry);
    }
  }

  if (seenMessages.has(key)) {
    return false;
  }

  seenMessages.set(key, now);

  while (seenMessages.size > DEDUPE_MAX_ENTRIES) {
    seenMessages.delete(seenMessages.keys().next().value);
  }

  return true;
}

function messageAgeMs(event) {
  const raw = Number(
    event?.messageTimestamp?.toNumber?.() ??
      event?.messageTimestamp ??
      event?.timestampSeconds ??
      0,
  );

  // Timestamps do WhatsApp podem vir em segundos ou milissegundos.
  const ms = raw > 1e11 ? raw : raw * 1000;
  return ms > 0 ? Date.now() - ms : 0;
}

/**
 * Detecta qualquer conteúdo de visualização única, inclusive tipos fora da
 * lista padrão do viewOnceCache (documentMessage, stickerMessage etc.).
 */
function detectViewOnce(event) {
  const standard = viewOnceFromEvent(event);
  if (standard) {
    return standard;
  }

  const { message, viewOnce } = unwrapMessageContent(event?.message);
  if (!message) {
    return null;
  }

  // key.isViewOnce sozinho não traz corpo: nesse caso o loader pede o reenvio
  // ao celular via requestPlaceholderResend e tratamos o evento following.
  if (!viewOnce && !event?.key?.isViewOnce) {
    return null;
  }

  const type = Object.keys(message).find(
    (key) =>
      key.endsWith("Message") &&
      key !== "messageContextInfo" &&
      message[key] &&
      typeof message[key] === "object",
  );

  if (!type) {
    return null;
  }

  const content = message[type];
  if (!viewOnce && !content?.viewOnce) {
    return null;
  }

  return { type, content };
}

function originHeader(event) {
  const chat = event?.key?.remoteJid || "chat-desconhecido";
  const sender = event?.key?.participant || chat;
  const group = chat.endsWith("@g.us") ? " (grupo)" : "";

  return `🔒 Visualização única interceptada${group}\nDe: ${sender}\nChat: ${chat}`;
}

/**
 * Monta um payload de envio limpo: nenhum campo viewOnce, nenhum wrapper e
 * nenhum contextInfo da mensagem original vaza para o reenvio.
 */
function buildPermanentPayload(context, buffer, mimetype, content, caption) {
  switch (context) {
    case "image":
      return { image: buffer, mimetype, caption };

    case "video":
      return {
        video: buffer,
        mimetype,
        caption,
        ...(content?.gifPlayback ? { gifPlayback: true } : {}),
      };

    case "audio":
      return {
        audio: buffer,
        mimetype,
        // Mantém nota de voz, mas sem flag de visualização única. Reaproveita
        // o waveform original para não gastar ffmpeg extra no Termux.
        ptt: Boolean(content?.ptt),
        ...(content?.waveform ? { waveform: content.waveform } : {}),
      };

    case "sticker":
      return { sticker: buffer, mimetype };

    case "document":
      return {
        document: buffer,
        mimetype,
        fileName: content?.fileName || `view-once.${FALLBACK_EXTENSION.document}`,
      };

    default:
      return null;
  }
}

/**
 * Se o cliente WhatsApp rejeitar o tipo de mídia (codec corrompido, webp
 * inválido etc.), tenta entregar o mesmo buffer como documento para o dono.
 */
async function sendToOwner(socket, payload, buffer, mimetype, fileName) {
  try {
    await socket.sendMessage(OWNER_JID, payload);
  } catch (error) {
    warningLog(
      `[ESPELHO] envio como mídia falhou (${error.message}); tentando como documento...`,
    );
    await socket.sendMessage(OWNER_JID, {
      document: buffer,
      mimetype,
      fileName,
    });
  }
}

function withTimeout(promise, ms, label) {
  let timer;

  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} excedeu ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * @param {import("baileys").WASocket} socket
 * @param {import("baileys").WAMessage} event
 */
export async function mirrorViewOnce(socket, event) {
  if (!VIEW_ONCE_MIRROR_ENABLED) {
    return;
  }

  try {
    if (!socket?.sendMessage || event?.key?.fromMe || !event?.key?.id) {
      return;
    }

    if (!isValidJid(OWNER_JID)) {
      warningLog(
        "[ESPELHO] OWNER_JID não configurado em src/config.js. Use o JID completo, ex.: 5511999999999@s.whatsapp.net",
      );
      return;
    }

    if (MAX_MESSAGE_AGE_MS > 0 && messageAgeMs(event) > MAX_MESSAGE_AGE_MS) {
      return;
    }

    const dedupeKey = `${event.key.remoteJid}:${event.key.id}`;
    if (!markAsSeen(dedupeKey)) {
      return;
    }

    const detected = detectViewOnce(event);
    if (!detected) {
      return;
    }

    const { type, content } = detected;
    const chatJid = event.key.remoteJid;
    const id = event.key.id;
    const cachedRef = { chatJid, id, type };

    // Espera o updateMediaMessage agendado por captureViewOnce() preencher
    // url/directPath no cache antes de chamar download(). Sem isso, a primeira
    // tentativa falharia quando o servidor omitiu a URL da view-once.
    const cached = await getReadyViewOnceMessage(cachedRef);
    const readyContent =
      cached && (hasMediaLocation(cached) || hasUsableMediaKey(cached) || cached.text)
        ? cached
        : content;

    const header = originHeader(event);

    // Texto temporário: o corpo só vem no evento ou no reenvio do aparelho.
    if (type === "extendedTextMessage" || type === "conversation") {
      const text = readyContent?.text || content?.text;

      if (!text) {
        warningLog(
          `[ESPELHO] texto de visualização única indisponível (id=${id}). Aguardando reenvio do aparelho.`,
        );
        return;
      }

      const safeText = text.slice(0, MAX_TEXT_LENGTH);

      await enqueueSend(() =>
        socket.sendMessage(OWNER_JID, {
          text: `${header}\n\n${safeText}`,
        }),
      );

      infoLog(`[ESPELHO] texto temporário espelhado para ${OWNER_JID}`);
      return;
    }

    const context = MEDIA_CONTEXTS[type];
    if (!context) {
      warningLog(`[ESPELHO] tipo view-once não suportado: ${type}`);
      return;
    }

    const fileLength = Number(readyContent?.fileLength || 0);
    if (fileLength > MAX_MEDIA_BYTES) {
      warningLog(
        `[ESPELHO] mídia recusada por tamanho (${fileLength} bytes > ${MAX_MEDIA_BYTES}): ${type}`,
      );
      return;
    }

    const extension = getExtensionFromMimeType(
      readyContent?.mimetype,
      FALLBACK_EXTENSION[context],
    );
    const mimetype = readyContent?.mimetype || FALLBACK_MIMETYPE[context];
    const fileName = `view-once-${randomUUID()}`;

    // Reusa exatamente a função de download do Takeshi Bot
    // (src/utils/index.js), que integra viewOnceCache, updateMediaMessage,
    // requestPlaceholderResend e baileys.downloadContentFromMessage.
    const filePath = await withTimeout(
      download(event, fileName, context, extension, socket),
      DOWNLOAD_TIMEOUT_MS,
      "download de mídia view-once",
    );

    if (!filePath) {
      warningLog(
        `[ESPELHO] ${type} indisponível: o WhatsApp não entregou o arquivo a este aparelho.`,
      );
      return;
    }

    try {
      const stats = await fs.stat(filePath);

      if (!stats.size) {
        throw new Error("arquivo baixado está vazio");
      }

      if (stats.size > MAX_MEDIA_BYTES) {
        throw new Error(
          `arquivo excede o limite de ${MAX_MEDIA_BYTES} bytes (${stats.size} bytes)`,
        );
      }

      const buffer = await fs.readFile(filePath);
      const caption = `${header}\nTipo: ${type}`;
      const payload = buildPermanentPayload(
        context,
        buffer,
        mimetype,
        readyContent,
        caption,
      );

      if (!payload) {
        throw new Error(`sem payload para o contexto ${context}`);
      }

      await enqueueSend(() =>
        sendToOwner(
          socket,
          payload,
          buffer,
          mimetype,
          `${fileName}.${extension}`,
        ),
      );

      infoLog(
        `[ESPELHO] ${type} (${stats.size} bytes) espelhado para ${OWNER_JID}`,
      );
    } finally {
      // Não deixa resíduo no assets/temp do Termux, mesmo em caso de erro.
      await fs.unlink(filePath).catch(() => {});
    }
  } catch (error) {
    // Nunca propaga exceção para o loop de eventos do socket.
    errorLog(`[ESPELHO] erro ao interceptar view-once: ${error.message}`);
  }
}
