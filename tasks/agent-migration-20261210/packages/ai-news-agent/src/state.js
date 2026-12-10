// state.js - 状态管理：记录报告发送状态
const fs = require('fs');
const path = require('path');
const { PATHS } = require('./config');

function getState() {
  try {
    if (fs.existsSync(PATHS.state)) {
      return JSON.parse(fs.readFileSync(PATHS.state, 'utf-8'));
    }
  } catch (e) {
    console.error('[state] 读取状态失败:', e.message);
  }
  return {
    daily: {},      // { 'YYYY-MM-DD': { sent: true, count: 10, sentAt: timestamp } }
    weekly: {},      // { 'YYYY-WXX': { sent: true, count: 30 } }
    lastRun: null,
  };
}

function saveState(state) {
  fs.writeFileSync(PATHS.state, JSON.stringify(state, null, 2), 'utf-8');
}

/**
 * 检查今天/本周报告是否已发送
 * @returns {Object} { daily: bool, weekly: bool }
 */
function checkReportsNeeded() {
  const state = getState();
  const now = new Date();
  const today = formatDate(now);
  const weekKey = getWeekKey(now);

  const dailyNeeded = !state.daily[today]?.sent;
  // 周报：周五检查，weeklyKey 为上周（因为周报在周五发，但覆盖本周）
  // 本周周报 key 是当前周的周五
  const weeklyNeeded = !state.weekly[weekKey]?.sent;

  return { dailyNeeded, weeklyNeeded, state, today, weekKey };
}

/**
 * 标记每日报告已发送
 */
function markDailySent(date, count) {
  const state = getState();
  const d = date || formatDate(new Date());
  state.daily[d] = { sent: true, count, sentAt: Date.now() };
  state.lastRun = Date.now();
  saveState(state);
}

/**
 * 标记每周报告已发送
 */
function markWeeklySent(weekKey, count) {
  const state = getState();
  state.weekly[weekKey] = { sent: true, count, sentAt: Date.now() };
  state.lastRun = Date.now();
  saveState(state);
}

/**
 * 读取本周已发送的所有日报（用于周五汇总）
 */
function getThisWeekDailies() {
  const state = getState();
  const now = new Date();
  const monday = getMonday(now);
  const result = [];

  for (let i = 0; i < 5; i++) {
    const d = new Date(monday);
    d.setDate(d.getDate() + i);
    const key = formatDate(d);
    if (state.daily[key]?.sent) {
      // 读取存档
      const archivePath = path.join(PATHS.daily, `${key}.json`);
      if (fs.existsSync(archivePath)) {
        try {
          const data = JSON.parse(fs.readFileSync(archivePath, 'utf-8'));
          result.push(data);
        } catch (e) {
          console.warn(`[state] 读取日报存档失败: ${key}`, e.message);
        }
      }
    }
  }
  return result;
}

function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getWeekKey(date, forFriday = false) {
  // 周key: YYYY-WXX
  // 周五发周报，key 是本周五（覆盖周一~五的内容）
  // 周一判断是否需要补发，key 也要是本周五（同一周）
  const d = new Date(date);
  const day = d.getDay();
  let diffToFriday;
  if (day === 5) {
    diffToFriday = 0; // 周五当天
  } else if (day === 0) {
    diffToFriday = -2; // 周日 → 上周五
  } else if (day === 1) {
    diffToFriday = 4; // 周一 → 本周五（本周要发的周报）
  } else {
    diffToFriday = 5 - day; // 周二~四 → 本周五
  }
  d.setDate(d.getDate() + diffToFriday);
  const year = d.getFullYear();
  const jan1 = new Date(year, 0, 1);
  const weekNum = Math.ceil(((d - jan1) / 86400000 + jan1.getDay() + 1) / 7);
  return `${year}-W${String(weekNum).padStart(2, '0')}`;
}

function getMonday(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(d.setDate(diff));
}

module.exports = { getState, saveState, checkReportsNeeded, markDailySent, markWeeklySent, getThisWeekDailies, formatDate, getWeekKey };
