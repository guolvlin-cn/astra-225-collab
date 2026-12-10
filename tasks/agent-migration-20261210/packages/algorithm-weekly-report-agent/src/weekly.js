// weekly.js - 算法组周报生成主脚本（简化版 v2）
// 2026-06-16 简化契约（律麟）：
//   1. 成员周报路径写死：<TEAM_WEEKLY_REPORT_ROOT>/{成员ID}/
//   2. 时间/文件名由指令显式提供，不自动算
//   3. 不做 git pull / commit / push / PR，只生成主报告文件
const fs = require('fs');
const path = require('path');
const { members, reportRoot, outputRoot } = require('./config');
const { summarizeMemberReport, generateGroupReport } = require('./ai');
const { readMemberReport, findReportsInRange } = require('./git');

// ============================================================
// 参数解析
// ============================================================
function parseArgs() {
  const args = process.argv.slice(2);
  const result = {
    files: [],           // [{ memberId, fileName }]
    since: null,         // YYYY-MM-DD
    until: null,         // YYYY-MM-DD
    outputName: null,    // 自定义输出文件名
    help: false,
  };

  for (const arg of args) {
    if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg.startsWith('--file=')) {
      // 格式: --file=成员ID:文件名,成员ID:文件名,...
      const spec = arg.slice('--file='.length);
      const entries = spec.split(',').map(s => s.trim()).filter(Boolean);
      for (const entry of entries) {
        const [mid, ...rest] = entry.split(':');
        const fileName = rest.join(':').trim();  // 处理文件名含冒号的边角
        if (mid && fileName) {
          result.files.push({ memberId: mid.trim(), fileName });
        }
      }
    } else if (arg.startsWith('--since=')) {
      result.since = arg.slice('--since='.length);
    } else if (arg.startsWith('--until=')) {
      result.until = arg.slice('--until='.length);
    } else if (arg.startsWith('--output=')) {
      result.outputName = arg.slice('--output='.length);
    }
  }

  // 默认 since/until 兼容：只传 until 时 since = until - 6 days
  if (result.until && !result.since) {
    const d = new Date(result.until + 'T00:00:00+08:00');
    d.setDate(d.getDate() - 6);
    result.since = d.toISOString().split('T')[0];
  }
  if (result.since && !result.until) {
    result.until = result.since;
  }

  return result;
}

// ============================================================
// 主流程
// ============================================================
async function main() {
  console.log('\n========== 算法组周报生成（v2 简化版）==========\n');
  console.log('触发时间: ' + new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }));

  const args = parseArgs();

  if (args.help) {
    printHelp();
    process.exit(0);
  }

  // since/until 必填
  if (!args.since || !args.until) {
    console.log('❌ 缺少必填参数 --since 和 --until');
    console.log('   示例: --since=2026-06-06 --until=2026-06-12');
    printHelp();
    process.exit(1);
  }

  const weekStart = args.since;
  const weekEnd = args.until;
  console.log('[周期] ' + weekStart + ' ~ ' + weekEnd);

  const memberIds = Object.keys(members);

  // 解析成员周报文件
  const resolved = [];   // [{ memberId, fullPath, fileName, content, source }]

  if (args.files.length > 0) {
    // 显式指定模式
    console.log('\n[Step 1] 按指令读取成员周报...');
    for (const { memberId, fileName } of args.files) {
      if (!members[memberId]) {
        console.log(`  ❌ ${memberId}: 未知成员（合法值: ${memberIds.join(', ')}）`);
        process.exit(1);
      }
      const memberDir = path.join(reportRoot, memberId);
      const fullPath = path.join(memberDir, fileName);
      if (!fs.existsSync(fullPath)) {
        console.log(`  ❌ ${memberId}: 文件不存在 ${fullPath}`);
        process.exit(1);
      }
      const content = fs.readFileSync(fullPath, 'utf-8');
      console.log(`  ✅ ${memberId}: ${fileName} (${content.length} chars)`);
      resolved.push({ memberId, fullPath, fileName, content, source: 'explicit' });
    }
  } else {
    // 兼容模式：按日期范围自动找
    console.log('\n[Step 1] 按日期范围自动查找成员周报（兼容模式）...');
    for (const mid of memberIds) {
      const candidates = findReportsInRange(mid, weekStart, weekEnd);
      if (candidates.length === 0) {
        console.log(`  ❌ ${mid}: [${weekStart}, ${weekEnd}] 区间内未找到周报`);
        console.log(`     提示: 用 --file=${mid}:文件名.md 显式指定`);
        process.exit(1);
      }
      if (candidates.length > 1) {
        console.log(`  ⚠️  ${mid}: 区间内找到 ${candidates.length} 个文件，自动取最新:`);
        for (const c of candidates) console.log(`     - ${c.fileName}`);
      }
      const picked = candidates[0];   // 已在 findReportsInRange 内按日期降序排
      const content = fs.readFileSync(picked.fullPath, 'utf-8');
      console.log(`  ✅ ${mid}: ${picked.fileName} (${content.length} chars)`);
      resolved.push({ memberId: mid, ...picked, content, source: 'auto' });
    }
  }

  // 全员就绪检查
  const readyIds = resolved.map(r => r.memberId);
  const missing = memberIds.filter(id => !readyIds.includes(id));
  if (missing.length > 0) {
    console.log(`\n❌ 缺少成员周报: ${missing.join(', ')}`);
    console.log('   用 --file=成员:文件名 显式补全');
    process.exit(1);
  }

  // Step 2: LLM 总结
  console.log('\n[Step 2] LLM 总结成员周报...');
  const memberSummaries = [];
  for (const r of resolved) {
    const memberInfo = members[r.memberId];
    console.log(`  [ai] 总结 ${r.memberId} (${memberInfo.name})...`);
    const summary = await summarizeMemberReport(
      r.memberId, memberInfo.name, memberInfo.role, r.content, weekStart, weekEnd
    );
    const completedCount = (summary.summary && summary.summary.completed) ? summary.summary.completed.length : 0;
    console.log(`  [ai] ${r.memberId} 总结完成（${completedCount} 项完成）`);
    memberSummaries.push(summary);
  }

  // Step 3: 合成主报告
  console.log('\n[Step 3] 合成算法组周报...');
  const groupReport = await generateGroupReport(memberSummaries, weekStart, weekEnd);

  // Step 4: 写文件
  const outputFileName = args.outputName || `algorithm-weekly-report-${weekEnd}.md`;
  const finalReportPath = path.join(outputRoot, outputFileName);
  fs.writeFileSync(finalReportPath, groupReport, 'utf-8');
  console.log(`\n[output] 周报已存档: ${finalReportPath}`);

  console.log('\n========== 完成 ==========');
  console.log(`周报周期: ${weekStart} ~ ${weekEnd}`);
  console.log(`成员周报: ${readyIds.length}/${memberIds.length} 就绪`);
  console.log(`输出文件: ${outputFileName}`);
  console.log(`\n💡 提示: 本工具不会自动 commit/push。需要提交时手动执行:`);
  console.log(`   cd ${path.dirname(outputRoot)} && git add ${path.relative(path.dirname(outputRoot), finalReportPath)}`);
  console.log('\n预览（前 400 字）:');
  console.log('---');
  console.log(groupReport.slice(0, 400));
  console.log('---');
}

function printHelp() {
  console.log(`
用法:
  node src/weekly.js --since=YYYY-MM-DD --until=YYYY-MM-DD [options]

必填:
  --since=YYYY-MM-DD     周报起始日期
  --until=YYYY-MM-DD     周报结束日期

成员周报（选一种）:
  --file=成员ID:文件名   显式指定成员周报文件名（可多次传）
                         已知成员: ${Object.keys(members).join(', ')}
  (不传)                 自动按日期范围在成员子目录找最新版

其他:
  --output=文件名        自定义输出文件名（默认 algorithm-weekly-report-{until}.md）
  --help                 显示此帮助

示例:
  # 显式指定 3 个成员周报
  node src/weekly.js \\
    --file=guolvlin:guolv-weekly-report-2026-06-12.md \\
    --file=wangyaqi:wangyaqi-2026-06-12.md \\
    --file=zhengzhiyue:zhengzhiyue-2026-06-12-weekly-report.md \\
    --since=2026-06-06 --until=2026-06-12

  # 自动按日期范围找
  node src/weekly.js --since=2026-06-06 --until=2026-06-12
`);
}

main().catch(function(e) {
  console.error('[ERROR]', e.message);
  console.error(e.stack);
  process.exit(1);
});
