/**
 * Logs do Kviwer — interface visual unificada.
 * Todos os módulos devem usar estas funções, jamais console.log direto.
 */
import {
  SYM,
  branco,
  cinza,
  paint,
  roxo,
} from "./theme.js";

const TEXTO = "38;2;245;245;245";

function status(symbol, symbolColor, message, { dim = false } = {}) {
  console.log(
    `${paint(symbol, symbolColor, { bold: true })}  ${paint(message, TEXTO, { dim })}`,
  );
}

export const infoLog = (message) => status(SYM.diamante, "38;2;168;85;247", message);

export const successLog = (message) => status(SYM.ponto, "38;2;192;132;252", message);

export const warningLog = (message) =>
  status(SYM.diamante, "38;2;126;34;206", message, { dim: true });

export const errorLog = (message) => status(SYM.ponto, "38;2;248;113;113", message);

export const eventLog = (message) =>
  console.log(
    `${cinza(new Date().toLocaleTimeString("pt-BR", { hour12: false }), { dim: true })}  ${roxo(SYM.seta)}  ${branco(message)}`,
  );
