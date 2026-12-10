#!/bin/bash
set -u
AGENT_DIR="${AI_NEWS_AGENT_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
NODE_BIN="${NODE_BIN:-node}"
STATE_FILE="$AGENT_DIR/state.json"
LOG_FILE="$AGENT_DIR/trigger.log"
log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE"; }
DAY_OF_WEEK=$(date +%u)
if [ "$DAY_OF_WEEK" = "6" ] || [ "$DAY_OF_WEEK" = "7" ]; then
  log "周末静默，跳过触发"
  exit 0
fi
case "$DAY_OF_WEEK" in
  1) MODE="monday" ;;
  5) MODE="friday" ;;
  *) MODE="daily" ;;
esac
LOCK_FILE="${TMPDIR:-/tmp}/ai-news-agent-$(id -u).lock"
if [ -f "$LOCK_FILE" ] && kill -0 "$(cat "$LOCK_FILE")" 2>/dev/null; then
  log "检测到运行中的实例，跳过此次触发"
  exit 0
fi
echo $$ > "$LOCK_FILE"
trap 'rm -f "$LOCK_FILE"' EXIT
sleep "${AI_NEWS_NETWORK_DELAY:-30}"
cd "$AGENT_DIR"
"$NODE_BIN" src/daily.js "$MODE" >> "$LOG_FILE" 2>&1
