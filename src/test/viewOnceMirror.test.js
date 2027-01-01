import assert from "node:assert/strict";
import fs from "node:fs";
import { Readable } from "node:stream";
import { afterEach, beforeEach, test } from "node:test";
import { OWNER_JID, TEMP_DIR } from "../config.js";
import { mirrorViewOnce } from "../middlewares/viewOnceMirror.js";
import {
  __clearViewOnceCache,
  attachViewOncePending,
  rememberViewOnceMessage,
} from "../utils/viewOnceCache.js";

const chatJid = "123456789012345678@g.us";
const mediaKey = new Uint8Array(32).fill(7);

function makeEvent(type, content, { wrapper = "viewOnceMessage", id = `id-${Math.random()}` } = {}) {
  const inner = { [type]: { viewOnce: true, ...content } };
  return {
    key: { remoteJid: chatJid, id, fromMe: false, participant: "111111111111111111@lid" },
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: wrapper === "raw" ? inner : { [wrapper]: { message: inner } },
  };
}

function makeSocket(bytes = Buffer.from("conteudo-descriptografado")) {
  const sent = [];
  return {
    sent,
    async sendMessage(jid, payload, options) {
      sent.push({ jid, payload, options });
      return { key: { remoteJid: jid, fromMe: true, id: `sent-${sent.length}` } };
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
}

beforeEach(() => {
  __clearViewOnceCache();
  fs.mkdirSync(TEMP_DIR, { recursive: true });
});

afterEach(() => {
  __clearViewOnceCache();
});

test("espelha imagem view-once apenas para OWNER_JID, sem flag viewOnce nem resposta no grupo", async () => {
  const socket = makeSocket(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]));
  const event = makeEvent("imageMessage", {
    mediaKey,
    mimetype: "image/jpeg",
    fileLength: 5,
    directPath: "/v/t62/imagem",
  });

  await mirrorViewOnce(socket, event);

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].jid, OWNER_JID);
  assert.ok(Buffer.isBuffer(socket.sent[0].payload.image));
  assert.equal(socket.sent[0].payload.mimetype, "image/jpeg");
  assert.equal(socket.sent[0].payload.viewOnce, undefined);
  assert.equal(socket.sent[0].options, undefined);
  assert.match(socket.sent[0].payload.caption, /Visualização única interceptada/);
});

test("espelha vídeo em viewOnceMessageV2 e aguarda o reupload pendente", async () => {
  const socket = makeSocket(Buffer.from("mp4-bytes"));
  const event = makeEvent("videoMessage", { mediaKey, mimetype: "video/mp4" }, { wrapper: "viewOnceMessageV2" });

  rememberViewOnceMessage({
    chatJid,
    id: event.key.id,
    type: "videoMessage",
    content: { ...event.message.viewOnceMessageV2.message.videoMessage },
    messageKey: event.key,
  });
  const pending = new Promise((resolve) =>
    setTimeout(() => {
      event.message.viewOnceMessageV2.message.videoMessage.directPath = "/v/t62/video-recuperado";
      resolve();
    }, 30),
  );
  attachViewOncePending({ chatJid, id: event.key.id, pending });

  await mirrorViewOnce(socket, event);

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].jid, OWNER_JID);
  assert.ok(Buffer.isBuffer(socket.sent[0].payload.video));
  assert.equal(socket.sent[0].payload.mimetype, "video/mp4");
});

test("espelha áudio/nota de voz sem viewOnce e reaproveita waveform", async () => {
  const socket = makeSocket(Buffer.from("ogg-bytes"));
  const event = makeEvent("audioMessage", {
    mediaKey,
    mimetype: "audio/ogg; codecs=opus",
    ptt: true,
    waveform: new Uint8Array([1, 2, 3]),
    directPath: "/v/t62/audio",
  });

  await mirrorViewOnce(socket, event);

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].jid, OWNER_JID);
  assert.equal(socket.sent[0].payload.audio.toString(), "ogg-bytes");
  assert.equal(socket.sent[0].payload.ptt, true);
  assert.equal(socket.sent[0].payload.viewOnce, undefined);
  assert.deepEqual(socket.sent[0].payload.waveform, new Uint8Array([1, 2, 3]));
});

test("espelha texto temporário para o dono", async () => {
  const socket = makeSocket();
  const event = makeEvent("extendedTextMessage", { text: "senha secreta 1234" });

  await mirrorViewOnce(socket, event);

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].jid, OWNER_JID);
  assert.match(socket.sent[0].payload.text, /senha secreta 1234/);
});

test("não envia duas vezes o mesmo id", async () => {
  const socket = makeSocket(Buffer.from("img"));
  const event = makeEvent("imageMessage", { mediaKey, mimetype: "image/jpeg", directPath: "/v/t62/x" });

  await mirrorViewOnce(socket, event);
  await mirrorViewOnce(socket, event);

  assert.equal(socket.sent.length, 1);
});

test("faz fallback para documento se o envio de mídia falhar (mídia corrompida/codec)", async () => {
  const socket = makeSocket(Buffer.from("arquivo-quebrado"));
  let calls = 0;
  socket.sendMessage = async (jid, payload) => {
    calls++;
    if (calls === 1) {
      throw new Error("invalid media / ffmpeg failed");
    }
    socket.sent.push({ jid, payload });
  };

  const event = makeEvent("videoMessage", { mediaKey, mimetype: "video/mp4", directPath: "/v/t62/quebrado" });

  await mirrorViewOnce(socket, event);

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].jid, OWNER_JID);
  assert.equal(socket.sent[0].payload.document.toString(), "arquivo-quebrado");
  assert.match(socket.sent[0].payload.fileName, /^view-once-/);
});

test("recusa mídia acima do limite e não derruba o listener", async () => {
  const socket = makeSocket();
  const event = makeEvent("videoMessage", {
    mediaKey,
    mimetype: "video/mp4",
    fileLength: 80 * 1024 * 1024,
    directPath: "/v/t62/gigante",
  });

  await mirrorViewOnce(socket, event);

  assert.equal(socket.sent.length, 0);
});

test("não propaga exceção se o download falhar", async () => {
  const socket = makeSocket();
  socket.downloadContentFromMessage = async () => {
    throw new Error("404 media indisponível");
  };

  const event = makeEvent("imageMessage", { mediaKey, mimetype: "image/jpeg", directPath: "/v/t62/404" });

  await assert.doesNotReject(() => mirrorViewOnce(socket, event));
  assert.equal(socket.sent.length, 0);
});

test("não espelha mensagem comum (não view-once)", async () => {
  const socket = makeSocket();
  const event = {
    key: { remoteJid: chatJid, id: "normal", fromMe: false },
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { imageMessage: { mediaKey, directPath: "/v/t62/normal" } },
  };

  await mirrorViewOnce(socket, event);

  assert.equal(socket.sent.length, 0);
});

test("não espelha mensagens enviadas pelo próprio bot", async () => {
  const socket = makeSocket();
  const event = makeEvent("imageMessage", { mediaKey, mimetype: "image/jpeg", directPath: "/v/t62/x" });
  event.key.fromMe = true;

  await mirrorViewOnce(socket, event);

  assert.equal(socket.sent.length, 0);
});
