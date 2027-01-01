# Kviwer — Base mínima + salvamento de view-once

Projeto enxuto e **rodável sozinho** (100 KB, 12 arquivos), construído sobre a
base do [Takeshi Bot](https://github.com/guiireal/takeshi-bot) (v9.3.0 / Baileys 7.4.0):
reusa só o que importa para **ligar o bot e manter a função de salvamento sempre
ativa**.

## Como ele funciona

- **Responde SOMENTE ao número conectado (dono)**. Comandos: `/status`, `/ping`, `/ajuda`.
  Qualquer outra mensagem é ignorada — nunca há resposta na conversa de origem.
- **Interceptação global de mídias temporárias (sempre ligada)**: em cada
  `messages.upsert` o bot captura qualquer `viewOnce: true` — foto, vídeo, áudio/nota
  de voz e texto temporário, **de qualquer chat** —, remove a flag de visualização
  única e reenvia **como arquivo comum e permanente**, com destino **exclusivo** ao JID
  privado do dono. Zero resposta na origem.

## Estrutura

```
src/index.js                    entrada (node ./src/index.js)
src/connection.js               pareamento por código + login Android (recebe view-once)
src/loader.js                   eventos: /status do dono + captureViewOnce + Mirror
src/owner.js                    identifica o número conectado e o destino exclusivo
src/config.js                   OWNER_JID (vazio = auto), SAVE_VIEW_ONCE = true
src/middlewares/viewOnceMirror.js   espelhamento (detect → download → envio sem viewOnce)
src/utils/viewOnceCache.js       cache/desembrulhamento (da base Takeshi)
src/utils/download.js           download() simplificado (da base Takeshi)
src/utils/logger.js
src/test/bot.test.js            testes do bot (5/5)
```

## Instalação no Termux

```bash
pkg update -y && pkg upgrade -y
pkg install -y git nodejs-lts ffmpeg libwebp libjpeg-turbo zlib && termux-setup-storage
# nodejs-lts = Node 26, obrigatório para Baileys 7.4.0

git clone <seu-repo> kviwer && cd kviwer
npm install
npm start
```

## Primeiro uso (pareamento)

1. O primeiro `npm start` pede o **número do bot (com DDI)** e mostra um **código**.
2. No WhatsApp: **Configurações → Aparelhos conectados → Conectar com número de telefone**.
3. Digite o código.
4. **Reinicie**: `Ctrl+C` e `npm start` novamente. A partir desse segundo start o
   socket entra como **Android** — condição obrigatória para o WhatsApp entregar
   mídias `view-once`. A sessão fica persistida em `assets/auth/`.

## Configuração

`src/config.js`:

- `OWNER_JID = ""` → usa automaticamente o número conectado. Para fixar, coloque o
  JID completo: `"5511999999999@s.whatsapp.net"`.
- `SAVE_VIEW_ONCE = true` → função de salvamento **sempre ligada**.

## Robustez Termux

- `try-catch` em detecção, download e envio: mídia corrompida ou com codec inválido
  não derruba o bot (a mídia ainda é salva como `document`).
- Limite de 64 MB por arquivo, fila serial com 350 ms entre envios e timeout de
  90 s no download — evita bloqueio de conexão com a sessão do WhatsApp.
- Dedupe por `chatJid:id` e `unhandledRejection`/`uncaughtException` logados.

## Testes

```bash
npm test   # 5/5: comandos do dono, imagem/vídeo/áudio/texto, reupload pendente, erro no download
```
