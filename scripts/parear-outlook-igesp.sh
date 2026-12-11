#!/bin/sh
# Pareamento do Outlook Web usado SOMENTE pelos e-mails do IGESP (independente do pareamento da Tratativa NC).
# Uso dentro do contêiner do backend:  sh scripts/parear-outlook-igesp.sh
set -eu
umask 077

perfil=${IGESP_OUTLOOK_PROFILE:?Configure IGESP_OUTLOOK_PROFILE no backend}
case "$perfil" in /*) ;; *) echo 'O perfil deve ser um caminho absoluto.'; exit 1;; esac
porta=${IGESP_OUTLOOK_VNC_PORT:-5902}
if [ "${1:-}" != "--display" ]; then
  exec xvfb-run -a -s '-screen 0 1280x900x24' sh "$0" --display
fi

mkdir -p "$perfil"
chmod 700 "$perfil"
if ! mkdir "$perfil/.pareando" 2>/dev/null; then
  echo 'O pareamento do IGESP já está aberto ou deixou um marcador. Confira os processos do Chromium antes de remover o marcador .pareando.'
  exit 1
fi
temporario=$(mktemp -d)
encerrar() {
  if [ -n "${vnc_pid:-}" ]; then kill "$vnc_pid" 2>/dev/null || :; fi
  rm -f "$temporario/vnc"
  rmdir "$temporario" "$perfil/.pareando"
}
trap encerrar EXIT
trap 'exit 130' INT TERM HUP

senha=$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
x11vnc -storepasswd "$senha" "$temporario/vnc" >/dev/null
x11vnc -localhost -rfbport "$porta" -rfbauth "$temporario/vnc" -forever -quiet &
vnc_pid=$!
echo "VNC do IGESP na porta $porta. Senha temporária: $senha"
echo 'Entre no Outlook com a conta do IGESP, marque "Continuar conectado" e faça o MFA. Ao ver a caixa de entrada, feche a janela do Chromium.'
"${IGESP_OUTLOOK_CHROMIUM:-/usr/bin/chromium}" --no-sandbox --disable-dev-shm-usage --disable-background-mode \
  --no-first-run --user-data-dir="$perfil" 'https://outlook.office.com/mail/0/'
