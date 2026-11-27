#!/bin/sh
# Linux / macOS / ARM64 启动脚本
cd "$(dirname "$0")" || exit 1
PY=python3
command -v "$PY" >/dev/null 2>&1 || PY=python
exec "$PY" app.py --host "${HOST:-127.0.0.1}" --port "${PORT:-8899}" "$@"
