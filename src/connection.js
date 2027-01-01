/**
 * Conexão WhatsApp adaptada da base do Takeshi Bot:
 * pareamento por código no primeiro uso e login como Android depois,
 * condição necessária para receber mídias de visualização única.
 */
import readline from "node:readline";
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

export async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();
  const registered = Boolean(state.creds.registered);

  // Primeiro pareamento como Web (Android dá bad-request no código);
  // a partir do próximo start entra como Android para receber view-once.
  const phoneNumber = registered ? "" : onlyNumbers(await question("Número do bot (com DDI, ex.: +5511912345678): "));

  const socket = makeWASocket({
    auth: state,
    version,
    browser: registered ? Browsers.android("Chrome") : Browsers.macOS("Chrome"),
    autoConnect: false,
    emitOwnEvents: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
  });

  socket.ev.on("creds.update", saveCreds);
  load(socket);

  let pairingRequested = false;
  let reconnecting = false;

  socket.ev.on("connection.update", async (update) => {
    if (update.qr && phoneNumber && !pairingRequested) {
      pairingRequested = true;
      try {
        const code = await socket.requestPairingCode(phoneNumber);
        infoLog(`Código de pareamento: ${code?.match(/.{1,4}/g)?.join("-") || code}`);
        infoLog("WhatsApp → Aparelhos conectados → Conectar com número de telefone");
      } catch (error) {
        pairingRequested = false;
        errorLog(`Falha ao pedir código de pareamento: ${error.message}`);
      }
      return;
    }

    if (update.connection === "open") {
      setConnectedJid(socket.user?.id);
      successLog(`Conectado como ${socket.user?.id}`);
      infoLog("Salvamento de visualização única SEMPRE ATIVO → seu chat privado");
      return;
    }

    if (update.connection !== "close" || reconnecting) return;

    const status = update.lastDisconnect?.error?.output?.statusCode ??
      update.lastDisconnect?.error?.data?.statusCode;

    if (FATAL.has(status)) {
      warningLog(`Desconexão fatal (${status}). Pareie novamente apagando assets/auth/.`);
      return;
    }

    reconnecting = true;
    infoLog("Reconectando em 5s...");
    setTimeout(() => {
      reconnecting = false;
      connect().catch((error) => errorLog(`Falha ao reconectar: ${error.message}`));
    }, 5000);
  });

  await socket.connect();
  return socket;
}
