// state.js - 周报生成状态管理
const fs = require('fs');
const path = require('path');

const STATE_FILE = path.join(__dirname, '..', 'state.json');

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
    }
  } catch (e) {}
  return { weeklyReports: {}, currentWeekKey: null };
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

/**
 * 计算周报周期（周五 ~ 下周四）
 *
 * 规则：
 * - 周五/六/日：一周刚开始，weekStart = 本周五（今天或刚过的那个）
 * - 周一~四：上周的周报周期刚结束，weekStart = 上上周五
 *
 * @param {Date} referenceDate
 * @param {string|null} explicitWeekEnd - 可选：强制指定 weekEnd（YYYY-MM-DD），用于手动触发场景
 * @returns {{ weekStart: string, weekEnd: string, weekKey: string }}
 */
function getWeekRange(referenceDate, explicitWeekEnd) {
  // 手动指定 weekEnd 时：weekEnd = explicitWeekEnd，weekStart = weekEnd - 6 days
  if (explicitWeekEnd) {
    const weekEnd = new Date(explicitWeekEnd + 'T00:00:00+08:00');
    const friday = new Date(weekEnd);
    friday.setDate(weekEnd.getDate() - 6);
    return {
      weekStart: friday.toISOString().split('T')[0],
      weekEnd: explicitWeekEnd,
      weekKey: explicitWeekEnd,
    };
  }

  const d = new Date(referenceDate);
  const dayOfWeek = d.getDay(); // 0=周日, 1=周一, ..., 6=周六

  let friday;
  if (dayOfWeek === 5) {
    // 今天就是周五 → 本周五就是今天
    friday = new Date(d);
    friday.setHours(0, 0, 0, 0);
  } else if (dayOfWeek === 6 || dayOfWeek === 0) {
    // 周六/周日 → 一周刚开始，取本周五（已过）
    const daysBack = dayOfWeek === 6 ? 1 : 2;
    friday = new Date(d);
    friday.setDate(d.getDate() - daysBack);
    friday.setHours(0, 0, 0, 0);
  } else {
    // 周一~四 → 上周的周报周期已结束，取上周五
    const daysBack = dayOfWeek === 1 ? 6 : dayOfWeek - 5; // Mon=6天前回, Tue-Fri=天数-5
    friday = new Date(d);
    friday.setDate(d.getDate() - daysBack);
    friday.setHours(0, 0, 0, 0);
  }

  const weekStart = friday.toISOString().split('T')[0];
  const thursday = new Date(friday);
  thursday.setDate(friday.getDate() + 6);
  const weekEnd = thursday.toISOString().split('T')[0];

  return { weekStart, weekEnd, weekKey: weekEnd };
}

function areAllMembersReady(state, weekKey) {
  const wr = state.weeklyReports[weekKey];
  if (!wr) return false;
  return Object.values(wr.memberReports || {}).every(m => m.status === 'ready');
}

function isPastRetryDeadline(state, weekKey) {
  const wr = state.weeklyReports[weekKey];
  if (!wr || !wr.lastRetryDeadline) return false;
  return new Date() >= new Date(wr.lastRetryDeadline);
}

function initWeekState(weekKey, memberIds) {
  const state = loadState();
  if (!state.weeklyReports[weekKey]) {
    const { weekStart, weekEnd } = getWeekRange(new Date(weekKey + 'T12:00:00+08:00'));
    const deadline = new Date(weekEnd + 'T18:00:00+08:00');
    state.weeklyReports[weekKey] = {
      generatedAt: null,
      reportPath: null,
      weekStart,
      weekEnd,
      status: 'pending',
      lastRetryDeadline: deadline.toISOString(),
      memberReports: {},
    };
    for (const id of memberIds) {
      state.weeklyReports[weekKey].memberReports[id] = {
        status: 'pending',
        path: null,
        error: null,
        fetchedAt: null,
      };
    }
  }
  state.currentWeekKey = weekKey;
  saveState(state);
  return state;
}

function updateMemberReport(weekKey, memberId, info) {
  const state = loadState();
  if (!state.weeklyReports[weekKey]) {
    console.log('[state] warning: weekKey not found: ' + weekKey);
    return state;
  }
  if (!state.weeklyReports[weekKey].memberReports[memberId]) {
    state.weeklyReports[weekKey].memberReports[memberId] = {};
  }
  state.weeklyReports[weekKey].memberReports[memberId] = {
    ...state.weeklyReports[weekKey].memberReports[memberId],
    ...info,
  };
  saveState(state);
  return state;
}

function markGenerated(weekKey, reportPath) {
  const state = loadState();
  if (!state.weeklyReports[weekKey]) return state;
  state.weeklyReports[weekKey].generatedAt = new Date().toISOString();
  state.weeklyReports[weekKey].reportPath = reportPath;
  state.weeklyReports[weekKey].status = 'generated';
  saveState(state);
  return state;
}

function markFailed(weekKey, error) {
  const state = loadState();
  if (!state.weeklyReports[weekKey]) return state;
  state.weeklyReports[weekKey].status = 'failed';
  state.weeklyReports[weekKey].lastError = error;
  saveState(state);
  return state;
}

module.exports = {
  loadState,
  saveState,
  getWeekRange,
  areAllMembersReady,
  isPastRetryDeadline,
  initWeekState,
  updateMemberReport,
  markGenerated,
  markFailed,
  STATE_FILE,
};
