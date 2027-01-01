/**
 * Identidade visual do Kviwer — centralizada aqui.
 *
 * Paleta:
 *   Roxo principal  #A855F7
 *   Lilás            #C084FC (destaques)
 *   Roxo escuro      #7E22CE (detalhes)
 *   Branco suave     #F5F5F5 (informações importantes)
 *   Cinza discreto   #9CA3AF (informações secundárias)
 *
 * Usa apenas cores ANSI (24-bit), sem dependências.
 * O fundo permanece o natural do terminal.
 */

export const PALETTE = {
  roxo: "38;2;168;85;247",
  lilas: "38;2;192;132;252",
  escuro: "38;2;126;34;206",
  branco: "38;2;245;245;245",
  cinza: "38;2;156;163;175",
  erro: "38;2;248;113;113",
};

const RESET = "\x1b[0m";

export const paint = (text, color, { bold = false, dim = false } = {}) => {
  const codes = [color];
  if (bold) codes.push("1");
  if (dim) codes.push("2");
  return `\x1b[${codes.join(";")}m${text}${RESET}`;
};

export const roxo = (text, opts) => paint(text, PALETTE.roxo, opts);
export const lilas = (text, opts) => paint(text, PALETTE.lilas, opts);
export const escuro = (text, opts) => paint(text, PALETTE.escuro, opts);
export const branco = (text, opts) => paint(text, PALETTE.branco, opts);
export const cinza = (text, opts) => paint(text, PALETTE.cinza, opts);
export const erro = (text, opts) => paint(text, PALETTE.erro, opts);

// Símbolos Unicode minimalistas
export const SYM = {
  diamante: "◇",
  ponto: "●",
  seta: "›",
  traco: "─",
};

/** Linha divisória roxa discreta */
export const divider = () => escuro(SYM.traco.repeat(34), { dim: true });

/** Cabeçalho com o nome estilizado */
export function header(version = "v1.0.0") {
  const nome = lilas(["ᴋ", "ᴠ", "ɪ", "ᴡ", "ᴇ", "ʀ"].join(""), { bold: true });
  const versao = cinza(version, { dim: true });
  return `${nome}  ${versao}`;
}

/** Inicialização do terminal com a identidade visual */
export function init(version) {
  console.log();
  console.log(header(version));
  console.log(divider());
}
