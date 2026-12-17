#!/bin/sh
# Arranque del backend: migra, sincroniza el rol de aplicación y crea la empresa inicial si no existe.
set -e

if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
  echo "[structia] Aplicando migraciones…"
  alembic upgrade head
  python -m app.cli sync-app-role
  python -m app.cli bootstrap
  if [ "${SEED_DEMO:-0}" = "1" ]; then
    echo "[structia] Cargando datos de DEMOSTRACIÓN (SEED_DEMO=1)…"
    python -m app.cli seed-demo
  fi
fi

exec "$@"
