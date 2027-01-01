# Peça cirúrgica — Espelho de View-Once para o Takeshi Bot

Este repositório contém **apenas a peça da automação**, não o bot completo:
`src/middlewares/viewOnceMirror.js`.

Aplique no seu Takeshi Bot já instalado seguindo exatamente os 3 pontos abaixo
(numeração conferida no `guiireal/takeshi-bot` v9.3.0 / Baileys 7.4.0).

## 1. `src/config.js` — após a linha 24

Linha 24 original:
```js
export const OWNER_LID = "12345678901234567890@lid";
```

Cole logo abaixo, trocando pelo seu JID real:
```js
export const OWNER_JID = "5511999999999@s.whatsapp.net";
```

## 2. Arquivo novo `src/middlewares/viewOnceMirror.js`

Copie o conteúdo de `src/middlewares/viewOnceMirror.js` deste repositório para
`src/middlewares/viewOnceMirror.js` do seu Takeshi Bot. Ele contém:

- `handleViewOnceUpsert(socket, event)` — **o gatilho/detecção** (item 1);
- `sendViewOnceToOwner(socket, event, detected)` — **a função de envio** (item 2),
  que usa `download()` de `src/utils/index.js:274` e envia somente para `OWNER_JID`.

## 3. `src/loader.js` — 2 inserções

**a) Import:** após a linha 17 (`import { onMessage } from "./middlewares/onMessage.js";`):
```js
import { handleViewOnceUpsert } from "./middlewares/viewOnceMirror.js";
```

**b) Gatilho dentro de `messages.upsert`:** localize a linha
`captureViewOnce(socket, event);` (linha 120 no original; vira 121 depois do import)
e cole na linha seguinte:
```js
      // [ESPELHO] detecta viewOnce e reenvia só para OWNER_JID
      handleViewOnceUpsert(socket, event);
```

Fica assim:
```js
      resolveStealthRetry(event);
      captureViewOnce(socket, event);
      // [ESPELHO] detecta viewOnce e reenvia só para OWNER_JID
      handleViewOnceUpsert(socket, event);
      rememberAudioSticker(event.key?.remoteJid, event.key?.id, event.message);
```

A ordem importa: `captureViewOnce()` popula `viewOnceCache` e agenda o
`updateMediaMessage` que `sendViewOnceToOwner()` aguarda antes de baixar.

## Dependências de sistema no Termux (se ainda não tiver)

```bash
pkg install -y ffmpeg libwebp libjpeg-turbo zlib
```

`nodejs-lts` (Node >= 26) já é exigido pelo seu Takeshi Bot.

## Nota sobre o WhatsApp

A mídia de visualização única só é entregue quando a sessão está conectada como
**Android** (`Browsers.android("Chrome")` no `src/connection.js`, após o segundo
`npm start`). Se o servidor retiver o corpo, o `captureViewOnce()` pede o reenvio
ao celular via `requestPlaceholderResend` e o gatilho captura esse reenvio.
