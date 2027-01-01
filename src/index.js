import { connect } from "./connection.js";
import { errorLog } from "./utils/logger.js";
import { init } from "./utils/theme.js";

process.setMaxListeners(100);

process.on("uncaughtException", (error) => {
  errorLog(`Falha não tratada: ${error.message}`);
});

process.on("unhandledRejection", (reason) => {
  errorLog(`Promessa rejeitada: ${reason}`);
});

init("v1.0.0");
connect().catch((error) => {
  errorLog(`Falha ao iniciar: ${error.message}`);
  process.exit(1);
});
