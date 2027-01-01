import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const BOT_NAME = "Kviwer";
export const PREFIX = "/";

// Se vazio, o bot usa automaticamente o número conectado (socket.user.id)
// como destino das mídias salvas e como único interlocutor permitido.
// Se quiser fixar explicitamente, use o JID completo: "5511999999999@s.whatsapp.net"
export const OWNER_JID = "";

// A função de salvamento de visualização única fica SEMPRE ligada.
export const SAVE_VIEW_ONCE = true;

// Pasta temporária dos downloads (limpa após cada envio).
export const TEMP_DIR = path.resolve(__dirname, "..", "assets", "temp");

// Pasta da sessão autenticada (gerada no primeiro pareamento).
export const AUTH_DIR = path.resolve(__dirname, "..", "assets", "auth");
