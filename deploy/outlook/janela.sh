#!/bin/sh
# A sala WebRTC só existe enquanto a API mantém a solicitação.
set -eu
umask 022
cd /perfil
pid=
encerrar() {
  if [ -n "$pid" ]; then
    kill -TERM "$pid" 2>/dev/null || :
    wait "$pid" || :
    pid=
  fi
  rm -f .nc-ativa .nc-pronta
}
trap 'encerrar; exit 0' INT TERM
# Uma única instância do contêiner por volume.
rm -f .nc-ativa .nc-pronta
while :; do
  sleep 1
  [ -f .nc-sala ] || continue
  [ ! -L .nc-sala ] || continue
  IFS=' ' read -r id limite chave < .nc-sala || continue
  case "$id$limite$chave" in *[!0-9a-f]*) continue;; esac
  case "$limite" in *[!0-9]*|'') continue;; esac
  [ "${#chave}" = 48 ] && [ "${#id}" = 32 ] || continue
  agora=$(date +%s)
  [ "$limite" -gt "$agora" ] && [ "$limite" -le "$((agora+610))" ] || continue
  # O perfil nunca é desbloqueado à força.
  [ ! -L SingletonLock ] || continue
  (set -C; printf '%s\n' "$id" > .nc-ativa) || continue
  if ! grep -q "^$id " .nc-sala 2>/dev/null; then encerrar; continue; fi
  NEKO_MEMBER_MULTIUSER_USER_PASSWORD="$chave" \
  NEKO_MEMBER_MULTIUSER_ADMIN_PASSWORD="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')" \
    /usr/bin/supervisord -c /etc/neko/supervisord.conf &
  pid=$!
  while kill -0 "$pid" 2>/dev/null && [ "$(date +%s)" -lt "$limite" ] && grep -q "^$id " .nc-sala 2>/dev/null; do
    if [ ! -f .nc-pronta ] && wget -q -T 2 -t 1 -O /dev/null http://127.0.0.1:8080/health; then
      (set -C; : > .nc-pronta) || :
    fi
    sleep 1
  done
  encerrar
done
