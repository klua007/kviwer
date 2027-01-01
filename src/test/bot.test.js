import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { afterEach, beforeEach, test } from "node:test";
import { OWNER_JID, TEMP_DIR } from "../config.js";
import { load } from "../loader.js";
import { setConnectedJid } from "../owner.js";
import { __clearViewOnceCache, attachViewOncePending, rememberViewOnceMessage } from "../utils/viewOnceCache.js";

const CONNECTED = "5511999999999:25@s.whatsapp.net"; // ":25" = dispositivo linkado
const CONNECTED_BASE = "5511999999999@s.whatsapp.net";
const GROUP = "123456789012345678@g.us";
const OTHER = "5511888888888@s.whatsapp.net";

function makeSocket(bytes = Buffer.from("midia-descriptografada")) {
  const sent = [];
  const ev = new EventEmitter();
  const socket = {
    ev,
    sent,
    user: { id: CONNECTED },
    async sendMessage(jid, payload) {
      sent.push({ jid, payload });
      return { key: { remoteJid: jid, fromMe: true, id: `out-${sent.length}` } };
    },
    async updateMediaMessage(msg) {
      const type = Object.keys(msg.message)[0];
      msg.message[type].directPath = "/v/t62/recuperado";
      return msg;
    },
    async downloadContentFromMessage() {
      return Readable.from([bytes]);
    },
  };
  setConnectedJid(socket.user.id);
  load(socket);
  return socket;
}

function viewOnceEvent(type, content, { chatJid = GROUP, id = `ev-${Math.random()}`, wrapper = "viewOnceMessage" } = {}) {
  const inner = { [type]: { viewOnce: true, ...content } };
  return {
    key: { remoteJid: chatJid, id, fromMe: false, participant: "111111111111111111@lid" },
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: wrapper === "raw" ? inner : { [wrapper]: { message: inner } },
  };
}

function upsert(socket, ...events) {
  socket.ev.emit("messages.upsert", { type: "notify", messages: events });
}

const wait = (ms = 1200) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  __clearViewOnceCache();
});

afterEach(() => {
  __clearViewOnceCache();
});

test("responde só ao número conectado (/status) e ignora comandos de outros chats", async () => {
  const socket = makeSocket();
  upsert(
    socket,
    { key: { remoteJid: OTHER, id: "a", fromMe: false }, message: { conversation: "/status" } },
    { key: { remoteJid: GROUP, id: "b", fromMe: false }, message: { conversation: "/status" } },
    { key: { remoteJid: CONNECTED, id: "c", fromMe: true }, message: { conversation: "/status" } },
  );
  await wait(300);

    assert.equal(socket.sent.length, 1);
    // O dono envia do dispositivo linkado (":25"); o bot responde nesse mesmo chat
    assert.equal(socket.sent[0].jid, CONNECTED);
    assert.match(socket.sent[0].payload.text, /Salvamento de view-once: ativo/);
});

test("espelha imagem view-once para o dono, sem flag viewOnce e sem resposta no grupo", async () => {
  const socket = makeSocket(Buffer.from([0xff, 0xd8, 0xff]));
  upsert(socket, viewOnceEvent("imageMessage", {
    mediaKey: new Uint8Array(32).fill(1),
    mimetype: "image/jpeg",
    directPath: "/v/t62/img",
  }));
  await wait();

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].jid, OWNER_JID === "" ? CONNECTED_BASE : OWNER_JID);
  assert.ok(Buffer.isBuffer(socket.sent[0].payload.image));
  assert.equal(socket.sent[0].payload.viewOnce, undefined);
});

test("espelha vídeo, áudio e texto temporário apenas para o dono", async () => {
  const socket = makeSocket(Buffer.from("mp4/ogg"));
  upsert(
    socket,
    viewOnceEvent("videoMessage", { mediaKey: new Uint8Array(32).fill(2), mimetype: "video/mp4", directPath: "/v/t62/vid" }, { wrapper: "viewOnceMessageV2" }),
    viewOnceEvent("audioMessage", { mediaKey: new Uint8Array(32).fill(3), mimetype: "audio/ogg", ptt: true, directPath: "/v/t62/aud" }),
    viewOnceEvent("extendedTextMessage", { text: "texto temporário secreto" }),
  );
  await wait(2200);

  const types = socket.sent.map((s) => Object.keys(s.payload).find((k) => k !== "caption"));
  assert.ok(types.includes("video"));
  assert.ok(types.includes("audio"));
  assert.ok(socket.sent.some((s) => s.payload.text === "texto temporário secreto"));
  assert.ok(socket.sent.every((s) => s.jid === (OWNER_JID === "" ? CONNECTED_BASE : OWNER_JID)));
});

test("aguarda o reupload pendente do captureViewOnce antes de baixar", async () => {
  const socket = makeSocket(Buffer.from("recuperada"));
  const event = viewOnceEvent("imageMessage", {
    mediaKey: new Uint8Array(32).fill(4),
    mimetype: "image/jpeg",
  });

  rememberViewOnceMessage({
    chatJid: GROUP,
    id: event.key.id,
    type: "imageMessage",
    content: { ...event.message.viewOnceMessage.message.imageMessage },
    messageKey: event.key,
  });
  const pending = new Promise((resolve) => setTimeout(resolve, 40));
  attachViewOncePending({ chatJid: GROUP, id: event.key.id, pending });

  upsert(socket, event);
  await wait();

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].payload.image.toString(), "recuperada");
});

test("legenda presente é preservada exatamente, sem texto adicional", async () => {
  const socket = makeSocket(Buffer.from([0xff, 0xd8, 0xff]));
  upsert(socket, viewOnceEvent("imageMessage", {
    mediaKey: new Uint8Array(32).fill(1),
    mimetype: "image/jpeg",
    directPath: "/v/t62/img",
    caption: "Olha isso kkkkk",
  }));
  await wait();

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].payload.caption, "Olha isso kkkkk");
});

test("legenda com emoji, acentuação e quebra de linha é preservada na integra", async () => {
  const socket = makeSocket(Buffer.from([0xff, 0xd8, 0xff]));
  const caption = "Bom dia ❤️\nSegunda linha com acento: ó";
  upsert(socket, viewOnceEvent("videoMessage", {
    mediaKey: new Uint8Array(32).fill(2),
    mimetype: "video/mp4",
    directPath: "/v/t62/vid",
    caption,
  }));
  await wait();

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].payload.caption, caption);
});

test("sem legenda: envia a mídia sem o campo caption", async () => {
  const socket = makeSocket(Buffer.from([0xff, 0xd8, 0xff]));
  upsert(socket, viewOnceEvent("imageMessage", {
    mediaKey: new Uint8Array(32).fill(1),
    mimetype: "image/jpeg",
    directPath: "/v/t62/img",
  }));
  await wait();

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].payload.caption, undefined);
  assert.ok(Buffer.isBuffer(socket.sent[0].payload.image));
});

test("legenda só com espaços: envia a mídia sem o campo caption", async () => {
  const socket = makeSocket(Buffer.from([0xff, 0xd8, 0xff]));
  upsert(socket, viewOnceEvent("imageMessage", {
    mediaKey: new Uint8Array(32).fill(1),
    mimetype: "image/jpeg",
    directPath: "/v/t62/img",
    caption: "   \n  ",
  }));
  await wait();

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].payload.caption, undefined);
  assert.ok(Buffer.isBuffer(socket.sent[0].payload.image));
});

test("não derruba o listener se o download falhar", async () => {
  const socket = makeSocket();
  socket.downloadContentFromMessage = async () => {
    throw new Error("mídia corrompida / 404");
  };
  upsert(socket, viewOnceEvent("imageMessage", {
    mediaKey: new Uint8Array(32).fill(5),
    mimetype: "image/jpeg",
    directPath: "/v/t62/erro",
  }));
  await wait();
  assert.equal(socket.sent.length, 0);
});
