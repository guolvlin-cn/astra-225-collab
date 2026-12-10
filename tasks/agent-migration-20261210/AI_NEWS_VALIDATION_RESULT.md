# AI 资讯 NFS READY 输入链路 Staging 验收结果

- 执行主机：225（任务型 Worker，job-ai-news-validation-0001）
- 执行日期：2026-12-10
- 结论：**输入链路 staging 验收通过（validate-only 切片）**。生产迁移未完成，未启用 timer，未做 LLM/飞书/存档/state 写入。

## 1. 代码来源与版本核对

```bash
git clone --no-checkout https://github.com/guolvlin-cn/astra-225-collab.git repo   # exit 0
git checkout f1960665877a3bcebb490ce65852bea1069c1020                             # exit 0
git rev-parse HEAD
```

实际输出：`f1960665877a3bcebb490ce65852bea1069c1020` —— 与要求 commit **完全相等**。
`git log -1`：`f1960665877a3bcebb490ce65852bea1069c1020 2026-12-10 17:43:46 +0800 Add personal consumer validation and AI NFS fallback`
工作树 `git status --porcelain` 输出 0 行（未修改仓库内容）。

已阅读 `tasks/agent-migration-20261210/packages/ai-news-agent/README_FEED_FALLBACK.md`。

## 2. NFS 包与 READY 链路

包路径：`/home/guolvlin/share-nfs/astra225/ai-news/inbox/pkg-2026-12-10-r2`（NFS 只读，未写入）。

| 检查项 | 期望 | 实测 | 结果 |
|---|---|---|---|
| latest.json 指向 | pkg-2026-12-10-r2 / revision 2 | pkg-2026-12-10-r2 / revision 2 | PASS |
| latest.json manifest_sha256 | b2a36f9d…64cd0 | b2a36f9d…64cd0 | PASS |
| READY manifest_sha256 | 同上 | 同上 | PASS |
| manifest.json 实际 SHA-256 | 同上 | `b2a36f9dbbb1b0b6d969c1548b19bfac3abd2ccbf53ae16135b59b2bcdf64cd0` | PASS |
| 三方一致性 | latest == READY == 实际 | True | PASS |
| source `public-feeds` SHA-256 | 326953cc…7814e | 326953cc31a388b65ba7cb34569216b988065b8166f30d0d3028d6ca2697814e | PASS |
| source bytes | 16078 | 16078 | PASS |
| item_count | 24 | 24 | PASS |
| source_counts | HN:6 / TechCrunch AI:10 / MIT Tech Review:8 | 完全一致 | PASS |
| missing_sources | [Arxiv cs.AI, 36氪 AI, GitHub] | 完全一致 | PASS |
| degraded | true | true | PASS |

manifest 内容统计（`sources/items.json`）：`schema=ai-news-feed.v1`，`date=2026-12-10`，24 条 items，按 source 计数与 manifest 完全一致。

## 3. 依赖安装（真实退出码）

```bash
PATH=/home/guolvlin/.hermes/node/bin:/usr/bin:/bin npm ci --ignore-scripts
# exit 0
# added 56 packages, audited 57 packages in 3s
```

依赖漏洞（225 实测）：**8 vulnerabilities (3 moderate, 4 high, 1 critical)** —— 与 Mac 报告一致。

## 4. 迁移测试（真实退出码）

```bash
python3 tests/test_migration.py
```

- 第 1 次（未设置 PATH）：**exit 1**，`FileNotFoundError: 'node'`（测试内部需调用 `node --check`）。这是环境 PATH 问题，非用例失败。
- 第 2 次（`PATH=/home/guolvlin/.hermes/node/bin:/usr/bin:/bin`）：**exit 0**
  ```
  FEED_PACKAGE_TEST_OK cases=5
  MIGRATION_STATIC_TEST_OK files=24
  ```
  即：feed-package 5 个用例（valid/tampered/missing READY/stale/path escape）+ 24 文件静态检查全部通过。

## 5. 隔离 runtime 与 validate-only 执行

隔离目录基线（执行前）：
```
.validation-runtime 不存在（EXISTS_BEFORE=no，FILE_COUNT_BEFORE=0）
```

执行命令（真实）：
```bash
AI_NEWS_AGENT_DIR="$PWD/.validation-runtime" \
AI_NEWS_FEED_PACKAGE=/home/guolvlin/share-nfs/astra225/ai-news/inbox/pkg-2026-12-10-r2 \
AI_NEWS_VALIDATE_ONLY=1 \
/home/guolvlin/.hermes/node/bin/node src/daily.js daily
# exit 0
```

实际输出：
```
========== AI 资讯快报 | 日常版 ==========
[check] 今日报告: 需要发送
[check] 周报: 需要发送
[feed-package] revision=2 items=18 age_hours=0.04
{
  "validate_only": true,
  "totalScraped": 18,
  "selectedCount": 10,
  "source": "mac_nfs_ready",
  "degraded": true,
  "missing_sources": [
    "Arxiv cs.AI",
    "36氪 AI",
    "GitHub"
  ]
}
[validate-only] skip LLM, Feishu, archive and state updates
```

断言核对：
- exit 0 ✔
- `validate_only:true` ✔；`source:mac_nfs_ready` ✔；`degraded:true` ✔；missing_sources 三项完全一致 ✔
- `0 < totalScraped(18) <= 24` ✔；`0 < selectedCount(10) <= 10` ✔
- **口径说明**：manifest 的 24 是包内 item_count；`totalScraped=18` 是 daily 模式 36 小时时间窗过滤后的可用条目，`selectedCount=10` 是 targetCount 截断结果，三者不可混写。

## 6. 副作用核查

- 工作背景发现：`daily.js` 中 `if (!dryRun && !validateOnly)` 分支被跳过，日志无 discover/Feishu 通知输出。
- LLM：validate-only 在 `summarizeItems`/`generateWorkAnalysis` 之前 `return`，日志无 `[ai]` 行。
- 飞书/外部投递：未执行 `sendDailyReport`，无 `[feishu]` 行。
- 状态/存档：执行后 `.validation-runtime` 内 **0 个文件**（`find` 无输出），无 `state.json`，无 archive 报告 JSON；`[validate-only] skip ...` 明示跳过 state 更新。
- 仅新增：本 job 目录内 clone 的 `repo/`、`.validation-runtime/`（空目录）与本报告。

## 7. 仍未完成的生产事项（阻塞）

1. **LLM backend**：MiniMax（或 225 Astra）后端未验证；validate-only 未覆盖真实摘要质量。
2. **受保护 env**：生产凭据/受保护环境变量未配置与校验（本次未读取任何凭据）。
3. **完整报告质量**：24→18→10 过滤后的报告内容、工作联系分析与周报质量未验收。
4. **timer / cutover**：225 systemd timer 未启用，Mac 发布计划未停用；未做端到端生产切换。
5. **缺失来源治理**：Arxiv cs.AI、36氪 AI、GitHub 三个来源仍缺失，`degraded=true`；需排查 225 侧 RSS/GitHub 出网与发布端覆盖。
6. **依赖漏洞**：8 项（3 moderate/4 high/1 critical），需评估/修复后再上线。

## 8. 验收命令汇总

| 步骤 | 命令 | 退出码 |
|---|---|---|
| clone | `git clone --no-checkout …` | 0 |
| checkout | `git checkout f196066…` | 0 |
| npm ci | `PATH=… npm ci --ignore-scripts` | 0 |
| 测试（修正 PATH 后） | `PATH=… python3 tests/test_migration.py` | 0 |
| validate-only | `AI_NEWS_… node src/daily.js daily` | 0 |

> 本报告不复制任何资讯正文；未修改 NFS/GitHub 及 job 目录外内容；未启用生产 service/timer；未发送外部消息（仅任务状态回执）。
