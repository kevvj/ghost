#!/usr/bin/env bash
# Despliegue automático en el VPS: baja main de GitHub y, si cambió servidor/, reconstruye la API.
#   */2 * * * * bash $HOME/ghost/desplegar.sh >> $HOME/ghost/despliegue.log 2>&1
# ~/ghost/repo  copia de GitHub (solo servidor/)
# ~/ghost/.env  GHOST_KEY=... (nunca a git)
main() {
  set -euo pipefail
  local base=~/ghost repo=~/ghost/repo
  exec 9>"$base/.despliegue.lock"; flock -n 9 || exit 0
  git -C "$repo" fetch -q origin main
  local antes ahora; antes=$(git -C "$repo" rev-parse HEAD); ahora=$(git -C "$repo" rev-parse origin/main)
  [ "$antes" = "$ahora" ] && [ "${1:-}" != "--forzar" ] && exit 0
  git -C "$repo" reset -q --hard origin/main
  if [ "${1:-}" != "--forzar" ] && git -C "$repo" diff --quiet "$antes" "$ahora" -- servidor; then exit 0; fi
  echo "$(date -Is) desplegando ${ahora:0:7}"
  docker compose -p ghost -f "$repo/servidor/docker-compose.yml" --env-file "$base/.env" up -d --build --remove-orphans
  docker image prune -f >/dev/null
  cp "$repo/servidor/desplegar.sh" "$base/desplegar.sh"
  echo "$(date -Is) listo"
}
main "$@"
