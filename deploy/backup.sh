#!/bin/sh
# Copia diaria de la base de datos en formato comprimido de pg_dump, con retención.
# Restaurar:  docker compose exec -T db pg_restore -U structia -d structia --clean --if-exists < backups/ARCHIVO.dump
set -eu
KEEP="${BACKUP_KEEP_DAYS:-14}"
mkdir -p /backups
while true; do
  STAMP="$(date +%Y%m%d-%H%M%S)"
  TARGET="/backups/structia-${STAMP}.dump"
  if pg_dump --format=custom --no-owner --file="${TARGET}.tmp"; then
    mv "${TARGET}.tmp" "${TARGET}"
    echo "[backup] ${TARGET} creado"
    find /backups -name 'structia-*.dump' -mtime "+${KEEP}" -delete
  else
    rm -f "${TARGET}.tmp"
    echo "[backup] ERROR: no se pudo crear la copia" >&2
  fi
  sleep 86400
done
