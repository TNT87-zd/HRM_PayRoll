#!/usr/bin/env bash
set -euo pipefail
project_dir="$(cd "$(dirname "$0")" && pwd)"
cd "$project_dir"
export HRM_DEMO_MODE="${HRM_DEMO_MODE:-1}"
default_key_file="$project_dir/data/private/.biometric_key"
if [[ -z "${HRM_BIOMETRIC_KEY_FILE:-}" ]]; then
    mkdir -p "$project_dir/data/private"
    chmod 700 "$project_dir/data/private"
    if [[ ! -s "$default_key_file" ]]; then
        "$project_dir/.venv/bin/python" -c "import os, pathlib; p = pathlib.Path('$default_key_file'); p.write_bytes(os.urandom(32)); os.chmod(p, 0o600)"
    fi
    export HRM_BIOMETRIC_KEY_FILE="$default_key_file"
fi
if [[ -f .env ]]; then
    set -- --env-file .env "$@"
fi
exec "$project_dir/.venv/bin/python" -m uvicorn main:app --app-dir "$project_dir/app/backend/src" --host 127.0.0.1 --port 8000 --reload "$@"
