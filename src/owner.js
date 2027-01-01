import { OWNER_JID } from "./config.js";

const onlyNumbers = (value) => String(value || "").replace(/\D/g, "");

/**
 * JID do dispositivo linkado tem o formato "5519981144235:25@s.whatsapp.net",
 * onde ":25" é o dispositivo. Aqui removemos o dispositivo para ficar com o
 * número base "5519981144235@s.whatsapp.net" — esse é o chat privado real.
 */
const toBaseJid = (jid) =>
  String(jid || "").replace(/^([^@]*?):\d+@/, "$1@");

let connectedJid = "";

/** Chamado quando o socket conecta, com socket.user.id */
export function setConnectedJid(jid) {
  connectedJid = toBaseJid(jid);
}

/**
 * JIDs considerados "o número conectado": o configured OWNER_JID e as
 * variantes (@s.whatsapp.net / @lid) do número logado no WhatsApp.
 */
export function getOwnerJids() {
  const jids = new Set();
  const configured = OWNER_JID?.trim();

  if (configured) {
    jids.add(toBaseJid(configured));
  }

  const base = connectedJid.trim();
  if (base) {
    const digits = onlyNumbers(base);
    jids.add(base);
    jids.add(`${digits}@s.whatsapp.net`);
    jids.add(`${digits}@lid`);
  }

  return jids;
}

/** Destino exclusivo das mídias interceptadas. */
export function getOwnerTargetJid() {
  const configured = OWNER_JID?.trim();
  if (configured) {
    return toBaseJid(configured);
  }

  const digits = onlyNumbers(connectedJid);
  return digits ? `${digits}@s.whatsapp.net` : connectedJid || "";
}

export function isOwnerJid(jid) {
  if (!jid) return false;
  const allowed = getOwnerJids();
  const base = toBaseJid(jid);
  const digits = onlyNumbers(jid);

  return (
    allowed.has(base) ||
    allowed.has(`${digits}@s.whatsapp.net`) ||
    allowed.has(`${digits}@lid`)
  );
}
