// git.js - 简化为本地文件读取（无 git 操作）
// 2026-06-16 简化契约（律麟）：agent 不再执行任何 git pull / commit / push / PR
// 保留的工具：
//   - readMemberReport(fullPath): 读文件内容
//   - findReportsInRange(memberId, weekStart, weekEnd): 区间内所有周报
const fs = require('fs');
const path = require('path');
const { reportRoot } = require('./config');

/**
 * 读取指定路径的周报文件内容
 */
function readMemberReport(fullPath) {
  try {
    return fs.readFileSync(fullPath, 'utf-8');
  } catch (e) {
    return null;
  }
}

/**
 * 从文件名解析日期（YYYY-MM-DD 格式）
 * 支持的格式：
 *   guolv-weekly-report-2026-06-12.md
 *   wangyaqi-2026-06-12.md
 *   zhengzhiyue-2026-06-12-weekly-report.md
 *   algorithm-weekly-report-2026-06-12.md
 */
function parseReportDate(fileName) {
  const m = fileName.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00+08:00`);
  if (isNaN(d.getTime())) return null;
  return d;
}

/**
 * 列出某成员目录下所有周报（按文件名内日期降序）
 */
function listMemberReports(memberId) {
  const memberDir = path.join(reportRoot, memberId);
  if (!fs.existsSync(memberDir)) return [];
  return fs.readdirSync(memberDir)
    .filter(f => f.endsWith('.md'))
    .map(f => {
      const fullPath = path.join(memberDir, f);
      const date = parseReportDate(f);
      return {
        memberId,
        fileName: f,
        fullPath,
        date,
        mtime: fs.statSync(fullPath).mtime,
      };
    })
    .filter(r => r.date !== null)
    .sort((a, b) => b.date - a.date);
}

/**
 * 查找某成员在 [weekStart, weekEnd] 区间内的所有周报（按日期降序）
 *
 * 关键改动（2026-06-16 律麟简化契约）：
 *   - 不再要求文件名日期严格落在区间内
 *   - 改为"文件名日期在 [weekStart - 14, weekEnd] 内"（向前放宽 14 天）
 *     因为实际场景里成员周报可能晚几天提交
 *   - 由 weekly.js 取第一个（即区间内或区间前 14 天内的最新版）
 */
function findReportsInRange(memberId, weekStart, weekEnd) {
  const start = new Date(weekStart + 'T00:00:00+08:00');
  start.setDate(start.getDate() - 14);  // 向前放宽 14 天
  const cutoff = new Date(weekEnd + 'T23:59:59+08:00');

  return listMemberReports(memberId)
    .filter(r => r.date >= start && r.date <= cutoff);
}

module.exports = {
  readMemberReport,
  parseReportDate,
  listMemberReports,
  findReportsInRange,
};
