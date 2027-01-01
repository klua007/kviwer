function line(tag, color, message) {
  console.log(`\x1b[${color}m[KVIWER | ${tag}]\x1b[0m`, message);
}

export const infoLog = (message) => line("INFO", "34", message);
export const successLog = (message) => line("OK", "32", message);
export const warningLog = (message) => line("AVISO", "33", message);
export const errorLog = (message) => line("ERRO", "31", message);
