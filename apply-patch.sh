#!/usr/bin/env bash
# Aplica o espelho global de view-once em um clone do Takeshi Bot.
# Uso: cd ~/takeshi-bot && bash /caminho/para/apply-patch.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ ! -f src/loader.js || ! -f src/config.js || ! -d src/utils ]]; then
  echo "Execute este script de dentro da raiz do Takeshi Bot (onde fica src/loader.js)." >&2
  exit 1
fi

if ! git apply --check "${ROOT}/patches/takeshi-viewonce-mirror.patch" 2>/dev/null; then
  echo "O patch não se aplica limpo (o upstream pode ter mudado). Copie os arquivos manualmente:"
  echo "  cp ${ROOT}/src/loader.js            src/loader.js"
  echo "  cp ${ROOT}/src/config.js            src/config.js"
  echo "  cp -r ${ROOT}/src/middlewares/viewOnceMirror.js src/middlewares/"
  echo "  mkdir -p src/test && cp ${ROOT}/src/test/viewOnceMirror.test.js src/test/"
  exit 1
fi

git apply "${ROOT}/patches/takeshi-viewonce-mirror.patch"
echo "Patch aplicado! Agora configure OWNER_JID em src/config.js e rode: npm start"
