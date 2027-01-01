/**
 * Eventos do socket. Base adaptada do Takeshi Bot:
 * - responde SOMENTE ao número conectado (dono);
 * - intercepta e salva TODA visualização única, de qualquer conversa,
 *   reenviando-a permanentemente apenas para o dono.
 */
import {
  isJidBroadcast,
  isJidNewsletter,
  isJidStatusBroadcast,
} from "baileys";
import { PREFIX, SAVE_VIEW_ONCE } from "./config.js";
import { handleViewOnceUpsert } from "./middlewares/viewOnceMirror.js";
import { getOwnerTargetJid, isOwnerJid } from "./owner.js";
import { errorLog, infoLog } from "./utils/logger.js";
import {
  attachViewOncePending,
  hasMediaLocation,
  hasUsableMediaKey,
  rememberViewOnceMessage,
  viewOnceFromEvent,
} from "./utils/viewOnceCache.js";

// Idêntico ao captureViewOnce() do Takeshi: popula o cache e pede o reupload
// quando o servidor omitiu url/directPath da mensagem de visualização única.
function captureViewOnce(socket, event) {
  const found = viewOnceFromEvent(event);

  if (!found) {
    // A Baileys só marca key.isViewOnce e não entrega o corpo. O celular ainda
    // tem a mídia: pede o reenvio para o cache do salvamento.
    if (event.key?.isViewOnce && typeof socket?.requestPlaceholderResend === "function") {
      socket.requestPlaceholderResend(event.key, { key: event.key }).catch((error) => {
        errorLog(`[VIEW-ONCE] pedido de reenvio falhou: ${error.message}`);
      });
    }
    return;
  }

  const { type, content } = found;

  rememberViewOnceMessage({
    chatJid: event.key?.remoteJid,
    id: event.key?.id,
    type,
    content,
    messageKey: event.key,
  });

  if (
    type === "extendedTextMessage" ||
    hasMediaLocation(content) ||
    !hasUsableMediaKey(content) ||
    typeof socket?.updateMediaMessage !== "function"
  ) {
    return;
  }

  const pending = socket
    .updateMediaMessage({ key: event.key, message: event.message })
    .catch((error) => {
      errorLog(`[VIEW-ONCE] não consegui recuperar a mídia: ${error.message}`);
    });

  attachViewOncePending({
    chatJid: event.key?.remoteJid,
    id: event.key?.id,
    pending,
  });
}

// Responde APENAS ao número conectado (dono). Qualquer outro chat é ignorado.
function handleOwnerOnlyMessage(socket, event) {
  try {
    const jid = event.key?.remoteJid;
    if (!isOwnerJid(jid)) return;

    const inner = event.message?.extendedTextMessage?.message || event.message;
    const text = inner?.conversation || inner?.extendedTextMessage?.text;
    if (!text) return;

    const command = text.trim().toLowerCase().split(/\s+/)[0];
    if (![`${PREFIX}status`, `${PREFIX}ping`, `${PREFIX}ajuda`].includes(command)) {
      return;
    }

    const target = getOwnerTargetJid() || jid;
    const status = [
      "✅ Kviwer ativo",
      `Salvamento de visualização única: ${SAVE_VIEW_ONCE ? "SEMPRE LIGADO" : "DESLIGADO"}`,
      `Destino exclusivo: ${target}`,
      `Comandos: ${PREFIX}status, ${PREFIX}ping, ${PREFIX}ajuda`,
      "Toda view-once recebida (foto, vídeo, áudio ou texto) é reenviada aqui como arquivo permanente.",
    ].join("\n");

    socket.sendMessage(jid, { text: status }).catch((error) =>
      errorLog(`[DONO] falha ao responder: ${error.message}`),
    );
  } catch (error) {
    errorLog(`[DONO] ${error.message}`);
  }
}

export function load(socket) {
  socket.ev.on("messages.upsert", ({ messages }) => {
    for (const event of messages || []) {
      try {
        // 1) Atendimento restrito ao número conectado
        handleOwnerOnlyMessage(socket, event);

        // 2) Interceptação global de view-once (todos os chats, exceto saída própria)
        if (event.key?.fromMe) continue;

        const jid = event.key?.remoteJid ?? "";
        if (
          isJidBroadcast(jid) ||
          isJidStatusBroadcast(jid) ||
          isJidNewsletter(jid)
        ) {
          continue;
        }

        captureViewOnce(socket, event);
        // Antes: waiter do reupload; depois: salva e envia só para o dono
        handleViewOnceUpsert(socket, event);
      } catch (error) {
        errorLog(`Erro ao processar messages.upsert: ${error.message}`);
      }
    }
  });

  process.on("uncaughtException", (error) => {
    errorLog(`Erro não capturado: ${error.message}`);
  });

  process.on("unhandledRejection", (reason) => {
    errorLog(`Promessa rejeitada: ${reason}`);
  });
}
