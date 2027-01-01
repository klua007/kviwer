# kviwer — Takeshi Bot + Espelho Global de Visualização Única

Este repositório **já é o Takeshi Bot completo** (base `[guiireal/takeshi-bot](https://github.com/guiireal/takeshi-bot) v9.3.0`, Baileys `7.4.0`) com o **Espelho Global de Mídias Temporárias (view-once)** integrado. **Não precisa aplicar patch nem copiar arquivos para outro projeto**: basta clonar este repo, configurar seu número e rodar.

O bot captura **TODA** mensagem de visualização única recebida (`messages.upsert`) — imagem, vídeo, áudio/nota de voz, texto temporário e qualquer outra mídia com `mediaKey` — baixa o buffer usando a função `download()` original do Takeshi Bot, **remove a flag/wrapper de visualização única** e reenvia como mídia permanente **exclusivamente para o seu chat privado (`OWNER_JID`)**. Nenhuma resposta, reação ou citação na conversa de origem.

---

## ⚡ Instalação rápida no Termux (passo a passo)

### Passo 1 — Atualizar e instalar dependências do sistema

Abra o Termux e rode (copie e cole linha por linha ou o bloco inteiro):

```bash
pkg update -y && pkg upgrade -y
pkg install -y git nodejs-lts ffmpeg libwebp libjpeg-turbo zlib python make clang pkg-config
termux-setup-storage
```

| Pacote | Para que serve |
| --- | --- |
| `git` | Clonar este repositório |
| `nodejs-lts` | **Node.js 26** (obrigatório: o `package.json` exige `>=26` por causa de `node:sqlite`) |
| `ffmpeg` | Conversão de áudio, vídeo e imagem usada por `/revelar`, `services/ffmpeg.js` e `utils/index.js` |
| `libwebp` | Codec WebP (figurinhas e conversão de imagens) |
| `libjpeg-turbo` | Codec JPEG (reprocessamento de fotos) |
| `zlib` | Compressão usada pelo `ffmpeg` e módulos nativos |
| `python`, `make`, `clang`, `pkg-config` | Compilação de dependências nativas no Android, se necessário |

Confira as versões:

```bash
node -v        # precisa ser v26.x ou superior
ffmpeg -version
```

> **Atenção:** se `node -v` mostrar `v22` ou inferior, o bot **não inicia**. Rode `pkg install -y nodejs-lts` e confirme com `node -v`.

### Passo 2 — Clonar este repositório (que já contém o espelho)

```bash
cd ~
git clone -b arena/0407b6cb-kviwer https://github.com/klua007/kviwer.git
cd kviwer
```

Se o `git clone` falhar, baixe o ZIP da branch `arena/0407b6cb-kviwer` no GitHub, extraia no Termux e entre na pasta (`cd ~/kviwer`).

### Passo 3 — Instalar as dependências do Node

```bash
npm install
```

### Passo 4 — Configurar o seu número (OBRIGATÓRIO)

Abra `src/config.js` e edite `OWNER_JID` com **o seu número com DDI + DDD**:

```bash
nano src/config.js
```

Procure estas linhas e troque apenas o número:

```js
// JID privado do dono que receberá TODAS as mídias/textos de visualização
// única interceptados pelo espelho global (src/middlewares/viewOnceMirror.js).
// Use o JID completo com DDI e DDD, ex.: "5511999999999@s.whatsapp.net".
// Se o seu WhatsApp usar LID, você também pode colocar o OWNER_LID aqui.
export const OWNER_JID = "5511999999999@s.whatsapp.net";

// Ativa/desativa o espelho global de visualização única sem mexer no loader.
export const VIEW_ONCE_MIRROR_ENABLED = true;
```

Exemplo para Sumaré/SP: `5511999999999@s.whatsapp.net` → substitua `11999999999` pelo seu `DDD + número`.
Se você já configurou seu `OWNER_LID` real (ex.: `123456...@lid`) em `src/config.js`, pode copiar esse valor para `OWNER_JID`.

> **Não deixe o número placeholder** — se `OWNER_JID` estiver inválido, o espelho avisa no log e não envia nada.

### Passo 5 — Iniciar o bot e parear

```bash
npm start
```

Na primeira execução o bot pede o número do **bot** (o número que você vai parear como aparelho conectado):

```
Informe o número do bot
Exemplo: +5511912345678
```

Digite o número com `+`, DDI e DDD e depois o **código de pareamento** que aparecer no terminal:

> WhatsApp → Aparelhos conectados → Conectar com número de telefone → digite o código

Pronto! A partir daí, toda visualização única recebida em grupos ou conversas chega automaticamente no seu chat privado como mídia normal e salvável.

### Passo 6 (opcional) — Rodar os testes do espelho

```bash
npm run test:mirror
# 10 testes, ~3 s
```

---

## O que foi integrado neste repositório

| Arquivo | Função |
| --- | --- |
| `src/loader.js` | Listener `messages.upsert` modificado: chama `mirrorViewOnce(socket, event)` logo após `captureViewOnce(socket, event)` |
| `src/middlewares/viewOnceMirror.js` | **Módulo do espelho**: detecção total, espera do reupload, download, remoção da flag, fila de envio, dedupe, fallback e proteção contra erros |
| `src/config.js` | Adiciona `OWNER_JID` e `VIEW_ONCE_MIRROR_ENABLED` |
| `src/test/viewOnceMirror.test.js` | 10 testes automatizados (imagem, vídeo, áudio, texto, dedupe, fallback, limite de tamanho, erros) |
| `package.json` | Script `test:mirror` |
| `patches/` + `apply-patch.sh` | Opcional: caso você queira aplicar o mesmo recurso em outro clone do Takeshi Bot |

Todo o restante do Takeshi Bot (comandos, anti-link, anti-payment, níveis, AFK, menu, SQLite) está intacto.

---

## Como o espelho funciona (integração exata)

1. **`src/loader.js`** — no `messages.upsert`, `captureViewOnce()` primeiro alimenta `src/utils/viewOnceCache.js` e agenda `socket.updateMediaMessage()` / `requestPlaceholderResend()`; em seguida `mirrorViewOnce(socket, event)` roda em paralelo, fora do caminho crítico, com `try/catch` interno.

2. **Detecção total** — `viewOnceFromEvent()` + `unwrapMessageContent()` abrindo `viewOnceMessage`, `viewOnceMessageV2`, `viewOnceMessageV2Extension`, `ephemeralMessage`, `documentWithCaptionMessage`, `editedMessage`; além de fallback para qualquer `xxxMessage` com `viewOnce: true` ou `key.isViewOnce`.

3. **Download reutilizando o Takeshi Bot** — espera `getReadyViewOnceMessage({ chatJid, id, type })` e chama exatamente a função original:

```js
const filePath = await withTimeout(
  download(event, fileName, context, extension, socket), // src/utils/index.js:274
  90_000,
  "download de mídia view-once",
);
```

`download()` usa `getContent` → `viewOnceCache` → `updateMediaMessage` / `requestPlaceholderResend` → `downloadContentFromMessage` (descriptografia com `mediaKey`) → grava em `assets/temp/`. O espelho lê o arquivo e o apaga no `finally`.

4. **Revelação sem flag e roteamento exclusivo** — o payload é montado do zero (sem `viewOnce`, sem wrapper, sem `contextInfo` do original) e enviado **só** para `OWNER_JID`:

```js
// imagem:  { image: buffer, mimetype, caption }
// vídeo:   { video: buffer, mimetype, caption, ...(gifPlayback ? { gifPlayback: true } : {}) }
// áudio:   { audio: buffer, mimetype, ptt: Boolean(content?.ptt), ...(content?.waveform ? { waveform } : {}) }
// texto:   { text: `${header}\n\n${safeText}` }
// fallback (codec rejeitado): { document: buffer, mimetype, fileName }

await socket.sendMessage(OWNER_JID, payload); // sem quoted, sem reação, sem mensagem no chat de origem
```

5. **Proteções Termux** — `try/catch` em todas as etapas, limite de **64 MiB** antes de carregar o buffer, timeout de **90 s**, fila serial com delay de **350 ms**, dedupe por `chatJid:id`, cleanup de `assets/temp` e fallback para `document` se o WhatsApp rejeitar o codec.

---

## Limitações reais do WhatsApp

- O WhatsApp **só entrega o corpo de uma visualização única ao aparelho Android conectado**, nunca a uma sessão Web pura. O `src/connection.js` já pareia como Web macOS na primeira vez e loga como `Browsers.android("Chrome")` a partir do próximo `npm start` — por isso, se a primeira mensagem chegar antes disso, `captureViewOnce` pede o reenvio ao celular via `requestPlaceholderResend` e o espelho captura esse reenvio. Não há forma de recuperar mídia que o próprio aparelho não recebeu/reenviou sem quebrar o E2EE.
- O `loader.js` mantém o filtro original: ignora mensagens `fromMe`, status/broadcast (`@broadcast`) e newsletter.
- Salve a mídia no celular/nuvem: o arquivo chega permanente no chat, mas o WhatsApp pode expurgar mídias antigas do servidor com o tempo.

---

## Solução de problemas

| Sintoma | Solução |
| --- | --- |
| `[ESPELHO] OWNER_JID não configurado` | Edite `src/config.js` com seu JID real `5511...@s.whatsapp.net` ou `...@lid` |
| `node:sqlite` / erro de sintaxe no `npm start` | Instale `nodejs-lts` (`node -v` ≥ 26) |
| `[ESPELHO] ... indisponível: o WhatsApp não entregou o arquivo` | Reinicie o bot para logar como Android e aguarde o reenvio do aparelho |
| `ffmpeg` não encontrado em outros comandos | `pkg install -y ffmpeg libwebp libjpeg-turbo zlib` |
| `npm install` falha em módulo nativo | `pkg install -y python make clang pkg-config` e rode `npm install` de novo |
| Quero desligar temporariamente | Mude `VIEW_ONCE_MIRROR_ENABLED = false` em `src/config.js` |

Logs do espelho aparecem como `[TAKESHI BOT | INFO] [ESPELHO] imageMessage (48213 bytes) espelhado para ...`.
