#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
: "${MINIMAX_API_KEY:?MINIMAX_API_KEY is required}"
node src/daily.js "${1:-}"
