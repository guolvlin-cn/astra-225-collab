#!/bin/bash
# trigger.sh - OpenClaw cron 触发脚本
# 每周五 18:00 触发，检查成员周报状态并决定是否生成
cd "$(dirname "$0")"
export OPENCLAW_CRON=true
node weekly.js 2>&1 | tee logs/trigger-$(date +%Y%m%d-%H%M%S).log
