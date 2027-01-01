import { connect } from "./connection.js";
import { errorLog, infoLog } from "./utils/logger.js";

process.setMaxListeners(100);

process.on("uncaughtException", (error) => {
  errorLog(`Erro crítico não capturado: ${error.message}`);
});

process.on("unhandledRejection", (reason) => {
  errorLog(`Promessa rejeitada não tratada: ${reason}`);
});

infoLog("Iniciando Kviwer (base mínima + salvamento de view-once)...");
connect().catch((error) => {
  errorLog(`Falha ao iniciar: ${error.message}`);
  process.exit(1);
});
