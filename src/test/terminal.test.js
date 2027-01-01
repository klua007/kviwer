import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { afterEach, beforeEach, test } from "node:test";
import { createBaileysLogger, wireConnectionUpdates } from "../connection.js";
import { load } from "../loader.js";
import { setConnectedJid } from "../owner.js";
import { __clearViewOnceCache } from "../utils/viewOnceCache.js";
import { init } from "../utils/theme.js";

const CONNECTED = "5511999999999:25@s.whatsapp.net";
const CONNECTED_BASE = "5511999999999@s.whatsapp.net";
const GROUP = "123456789012345678@g.us";

/**
 * Simula a inicialização do terminal: init + conexão + eventos de envio,
 * capturando toda a saída para garantir que não há JSON do Baileys.
 */
async function captureTerminal(emitConnection) {
  const chunks = [];
  const origLog = console.log;
  console.log = (...args) => chunks.push(args.join(" "));

  try {
    init("v1.0.0");

    // Logger do Baileys deve ser silencioso e não escrever nada
    const logger = createBaileysLogger();
    logger.debug({ class: "baileys", msg: "should not appear" });
    logger.warn({ class: "baileys", msg: "should not appear" });
    logger.error({ class: "baileys", msg: "should not appear" });

    // Socket fictício com handler de conexão e de mensagens
    const ev = new EventEmitter();
    const socket = {
      ev,
      user: { id: CONNECTED },
      async sendMessage() {},
      async downloadContentFromMessage() {
        return Readable.from([Buffer.from("x")]);
      },
    };
    setConnectedJid(socket.user.id);
    load(socket);
    wireConnectionUpdates(socket);

    emitConnection(ev);

    // Simula envio de view-once (gera eventoLog no terminal)
    ev.emit("messages.upsert", {
      type: "notify",
      messages: [
        {
          key: { remoteJid: GROUP, id: "ev1", fromMe: false },
          message: { viewOnceMessage: { message: { extendedTextMessage: { text: "x" } } } },
        },
      ],
    });

    // Aguarda a fila de envio disparar o evento log
    await new Promise((r) => setTimeout(r, 300));
  } finally {
    console.log = origLog;
  }
  return chunks.join("\n");
}

beforeEach(() => {
  __clearViewOnceCache();
  delete process.env.DEBUG;
});

afterEach(() => {
  __clearViewOnceCache();
  delete process.env.DEBUG;
});

test("inicialização: não há JSON do Baileys nem logs internos no terminal", async () => {
  const out = await captureTerminal((ev) => {
    ev.emit("connection.update", { connection: "open" });
  });
  await new Promise((r) => setTimeout(r, 300));

  // Não deve conter JSON do Baileys, PID, hostname, preKeyCount
  assert.doesNotMatch(out, /\{"level"/);
  assert.doesNotMatch(out, /"baileys"/);
  assert.doesNotMatch(out, /pid/);
  assert.doesNotMatch(out, /hostname/);
  assert.doesNotMatch(out, /preKeyCount/);
  assert.doesNotMatch(out, /"msg"/);

  // Deve conter a identidade visual e as linhas de status alvo
  assert.match(out, /ᴋᴠɪᴡᴇʀ/);
  assert.match(out, /Online/);
  assert.match(out, /Sistema operacional/);
});

test("inicialização: aviso de sincronização LID não aparece no terminal normal", async () => {
  const out = await captureTerminal((ev) => {
    ev.emit("connection.update", { connection: "open" });
  });

  assert.doesNotMatch(out, /LID MAPPINGS/);
  assert.doesNotMatch(out, /DANGER/);
  assert.doesNotMatch(out, /DISABLING ALL SYNC/);
});

test("logger do Baileys é silencioso sem DEBUG e debug com DEBUG=true", () => {
  const silencioso = createBaileysLogger();
  assert.equal(silencioso.level, "silent");

  process.env.DEBUG = "true";
  const debug = createBaileysLogger();
  assert.equal(debug.level, "debug");
});

test("reconexão: não há JSON do Baileys na mensagem de reconexão", async () => {
  const out = await captureTerminal((ev) => {
    ev.emit("connection.update", {
      connection: "close",
      lastDisconnect: { error: { output: { statusCode: 515 } } },
    });
  });

  assert.doesNotMatch(out, /\{"level"/);
  assert.doesNotMatch(out, /"baileys"/);
  assert.match(out, /Reconectando/);
});

test("console global não é sobrescrito", async () => {
  const origLog = console.log;
  const origErr = console.error;
  await captureTerminal((ev) => {
    ev.emit("connection.update", { connection: "open" });
  });
  assert.equal(console.log, origLog);
  assert.equal(console.error, origErr);
});
