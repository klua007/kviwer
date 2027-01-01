/**
 * Conexão WhatsApp adaptada da base do Takeshi Bot:
 * pareamento por código no primeiro uso e login como Android depois,
 * condição necessária para receber mídias de visualização única.
 */
import readline from "node:readline";
import pino from "pino";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from "baileys";
import { AUTH_DIR } from "./config.js";
import { load } from "./loader.js";
import { setConnectedJid } from "./owner.js";
import { errorLog, infoLog, successLog, warningLog } from "./utils/logger.js";

const FATAL = new Set([
  DisconnectReason.loggedOut,
  DisconnectReason.forbidden,
  DisconnectReason.connectionReplaced,
  DisconnectReason.multideviceMismatch,
]);

function question(prompt) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(answer.trim());
    }),
  );
}

const onlyNumbers = (value) => String(value || "").replace(/\D/g, "");

/**
 * Logger do Baileys via Pino: silencioso por padrão.
 * Diagnósticos internos só aparecem com DEBUG=true.
 * Não toca no console global — apenas o pino do Baileys.
 */
export function createBaileysLogger() {
  return pino({
    level: process.env.DEBUG === "true" ? "debug" : "silent",
  });
}

/**
 * Regista o handler de connection.update num socket.
 * Separado de connect() para ser testável sem parear de verdade.
 */
export function wireConnectionUpdates(socket, { phoneNumber = "", reconnect } = {}) {
  let pairingRequested = false;
  let reconnecting = false;

  socket.ev.on("connection.update", async (update) => {
    if (update.qr && phoneNumber && !pairingRequested) {
      pairingRequested = true;
      try {
        const code = await socket.requestPairingCode(phoneNumber);
        const formatted = code?.match(/.{1,4}/g)?.join("-") || code;
        successLog(`Código de pareamento  ${formatted}`);
        infoLog("Abra o WhatsApp → Aparelhos conectados → Conectar com número");
      } catch (error) {
        pairingRequested = false;
        errorLog("Não foi possível gerar o código de pareamento");
      }
      return;
    }

    if (update.connection === "open") {
      setConnectedJid(socket.user?.id);
      successLog("Online");
      infoLog("Sistema operacional");
      return;
    }

    if (update.connection !== "close" || reconnecting) return;

    const status =
      update.lastDisconnect?.error?.output?.statusCode ??
      update.lastDisconnect?.error?.data?.statusCode;

    if (FATAL.has(status)) {
      warningLog("Sessão substituída. Apague assets/auth/ e pareie novamente.");
      return;
    }

    reconnecting = true;
    infoLog("Reconectando");
    if (typeof reconnect === "function") {
      setTimeout(() => {
        reconnecting = false;
        reconnect().catch((error) => errorLog(`Falha ao reconectar: ${error.message}`));
      }, 5000);
    } else {
      reconnecting = false;
    }
  });
}

export async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();
  const registered = Boolean(state.creds.registered);

  // Primeiro pareamento como Web (Android dá bad-request no código);
  // a partir do próximo start entra como Android para receber view-once.
  const phoneNumber = registered
    ? ""
    : onlyNumbers(await question("Número do bot (com DDI, ex.: +5511912345678): "));

  // Logger do Baileys via Pino: silencioso por padrão.
  // Diagnósticos internos só aparecem com DEBUG=true.
  const baileysLogger = createBaileysLogger();

  const socket = makeWASocket({
    auth: state,
    version,
    logger: baileysLogger,
    browser: registered ? Browsers.android("Chrome") : Browsers.macOS("Chrome"),
    autoConnect: false,
    emitOwnEvents: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
  });

  socket.ev.on("creds.update", saveCreds);
  load(socket);
  wireConnectionUpdates(socket, {
    phoneNumber,
    reconnect: () => connect(),
  });

  await socket.connect();
  return socket;
}
