#!/bin/bash
# CorridorIQ: bir əmrlə quraşdır və işə sal (macOS)
set -e
cd "$(dirname "$0")"
PY=${PYTHON:-python3}
if [ ! -d .venv ]; then
  echo "▶ Virtual mühit yaradılır ($($PY --version))…"
  $PY -m venv .venv
fi
source .venv/bin/activate
if [ ! -f .venv/.installed ] || [ requirements.lock -nt .venv/.installed ]; then
  echo "▶ Paketlər quraşdırılır (uv ilə, 1–3 dəqiqə)…"
  python -m pip install -q --upgrade pip uv
  if ! uv pip install -r requirements.lock; then
    echo "⚠ Kilid faylı alınmadı, requirements.txt ilə quraşdırılır…"
    uv pip install -r requirements.txt
  fi
  touch .venv/.installed
fi
[ -f .env ] || cp .env.example .env
echo ""
echo "  ✅ CorridorIQ işə düşür →  http://localhost:8000"
echo "  (dayandırmaq üçün: Ctrl + C)"
echo ""
( sleep 5 && open http://localhost:8000 ) >/dev/null 2>&1 &
exec python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
