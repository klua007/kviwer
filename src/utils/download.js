/**
 * Download de mídia — extraído da base do Takeshi Bot (src/utils/index.js),
 * enxuto para não arrastar o resto do projeto.
 *
 * Integra viewOnceCache + updateMediaMessage + requestPlaceholderResend +
 * baileys.downloadContentFromMessage.
 */
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { delay, downloadContentFromMessage } from "baileys";
import { TEMP_DIR } from "../config.js";
import {
  getReadyViewOnceMessage,
  getViewOnceMessage,
  getViewOnceMessageKey,
  hasMediaLocation,
  hasUsableMediaKey,
  unwrapMessageContent,
} from "./viewOnceCache.js";

export function getContent(webMessage, context) {
  const field = `${context}Message`;
  const root = unwrapMessageContent(webMessage?.message).message;
  const quoted = unwrapMessageContent(
    root?.extendedTextMessage?.contextInfo?.quotedMessage,
  ).message;

  return root?.[field] || quoted?.[field];
}

export function getExtensionFromMimeType(mimeType, fallback = "bin") {
  const normalized = mimeType?.split(";")[0].trim().toLowerCase();
  const map = {
    "audio/aac": "aac",
    "audio/flac": "flac",
    "audio/m4a": "m4a",
    "audio/mp4": "m4a",
    "audio/mpeg": "mp3",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "audio/x-m4a": "m4a",
    "audio/x-wav": "wav",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/webm": "webm",
  };

  return map[normalized] || fallback;
}

function quotedContextInfo(webMessage) {
  return unwrapMessageContent(webMessage?.message).message?.extendedTextMessage
    ?.contextInfo;
}

function quotedMessageKey(webMessage, contextInfo) {
  if (!contextInfo?.stanzaId) {
    return webMessage?.key;
  }

  return {
    remoteJid: contextInfo.remoteJid || webMessage?.key?.remoteJid,
    id: contextInfo.stanzaId,
    fromMe: false,
    participant: contextInfo.participant,
  };
}

async function recoverWithheldViewOnce(socket, webMessage, contextInfo, cachedRef) {
  if (!contextInfo?.stanzaId || typeof socket?.requestPlaceholderResend !== "function") {
    return getViewOnceMessage(cachedRef);
  }

  const messageKey = quotedMessageKey(webMessage, contextInfo);
  const request = socket
    .requestPlaceholderResend(messageKey, { key: messageKey })
    .catch(() => {});
  const deadline = Date.now() + 12_000;

  while (Date.now() < deadline) {
    const cached = getViewOnceMessage(cachedRef);
    if (cached && (hasMediaLocation(cached) || hasUsableMediaKey(cached))) {
      return cached;
    }
    await delay(200);
  }

  await request;
  return getViewOnceMessage(cachedRef);
}

/**
 * Mesma assinatura e comportamento de download() do Takeshi Bot.
 * @returns {Promise<string|null>} caminho do arquivo em TEMP_DIR, ou null
 */
export async function download(webMessage, fileName, context, extension, socket) {
  const type = `${context}Message`;
  const contextInfo = quotedContextInfo(webMessage);
  const cachedRef = {
    chatJid: webMessage?.key?.remoteJid,
    id: contextInfo?.stanzaId,
    type,
  };
  let content = getContent(webMessage, context);

  if (!hasMediaLocation(content) && !hasUsableMediaKey(content)) {
    const cached = await getReadyViewOnceMessage(cachedRef);

    if (cached && (hasMediaLocation(cached) || hasUsableMediaKey(cached))) {
      content = cached;
    } else {
      const recovered = await recoverWithheldViewOnce(
        socket,
        webMessage,
        contextInfo,
        cachedRef,
      );
      if (recovered) content = recovered;
    }
  } else if (!hasMediaLocation(content)) {
    const cached = await getReadyViewOnceMessage(cachedRef);
    if (cached && (hasMediaLocation(cached) || hasUsableMediaKey(cached))) {
      content = cached;
    }
  }

  if (!content) return null;

  // O reupload pede ao aparelho a URL que o servidor omitiu na view-once.
  if (
    !hasMediaLocation(content) &&
    hasUsableMediaKey(content) &&
    typeof socket?.updateMediaMessage === "function"
  ) {
    const key = getViewOnceMessageKey(cachedRef) ||
      quotedMessageKey(webMessage, contextInfo);
    const updated = await socket.updateMediaMessage({
      key,
      message: { [type]: content },
    });
    content = updated?.message?.[type] || content;
  }

  if (!hasMediaLocation(content)) return null;

  const fetchMedia = socket?.downloadContentFromMessage || downloadContentFromMessage;
  const stream = await fetchMedia(content, context);
  const filePath = path.resolve(TEMP_DIR, `${fileName}.${extension}`);

  fs.mkdirSync(TEMP_DIR, { recursive: true });
  await pipeline(stream, fs.createWriteStream(filePath));

  return filePath;
}
