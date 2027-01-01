import { OWNER_JID } from "./config.js";

const onlyNumbers = (value) => String(value || "").replace(/\D/g, "");

let connectedJid = "";

/** Chamado quando o socket conecta, com socket.user.id */
export function setConnectedJid(jid) {
  connectedJid = jid || "";
}

/**
 * JIDs considerados "o número conectado": o configured OWNER_JID e as
 * variantes (@s.whatsapp.net / @lid) do número logado no WhatsApp.
 */
export function getOwnerJids() {
  const jids = new Set();
  const configured = OWNER_JID?.trim();

  if (configured) {
    jids.add(configured);
  }

  const digits = onlyNumbers(connectedJid);
  if (digits) {
    jids.add(`${digits}@s.whatsapp.net`);
    jids.add(`${digits}@lid`);
  }

  return jids;
}

/** Destino exclusivo das mídias interceptadas. */
export function getOwnerTargetJid() {
  const configured = OWNER_JID?.trim();
  if (configured) {
    return configured;
  }

  const digits = onlyNumbers(connectedJid);
  return digits ? `${digits}@s.whatsapp.net` : "";
}

export function isOwnerJid(jid) {
  if (!jid) return false;
  const allowed = getOwnerJids();
  return allowed.has(jid) || allowed.has(`${onlyNumbers(jid)}@s.whatsapp.net`);
}
