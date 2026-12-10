# Astra 后端生成验收：个人周报（title+body 烟雾过滤修复）

- 执行主机：225（任务型 Worker）
- 时间：2026-12-10
- 任务：`job-personal-astra-filtered-0001`（read-only 外部系统，仅本 job 目录可写）
- 仓库：https://github.com/guolvlin-cn/astra-225-collab
- 精确 commit：`901fe2810ca5d0369bae069a39be5c6c4b9813eb`
  - `git rev-parse HEAD` == 901fe2810ca5d0369bae069a39be5c6c4b9813eb（逐字符一致，已核对）
  - 该 commit 即 "Filter R-matrix smoke posts by title and body"
- 个人输入包：`/home/guolvlin/share-nfs/astra225/personal-weekly/inbox/pkg-2026-W50`
  - manifest SHA-256 = `2dd86df67f6539589504104cc9bc208d0b89a33da9d70bfcd4e93e89ab155b73`（实测一致）

## 1. 上一任务 AI dry-run（已通过，未重跑）

证据文件：`/home/guolvlin/Agent/astra-task-worker/jobs/job-astra-backend-validation-0001/ai-dry-run.stdout.log`

- `llm_dry_run: true`
- `selectedCount: 1`（totalScraped=18，source=mac_nfs_ready）
- `workAnalysis` 非空（Markdown 正文，含"本期资讯与你的工作联系"分析段）
- 上一任务未写 state/archive：该 job 目录内无 `*state*` / `*archive*` 产物
- 本次按要求未重跑 AI dry-run

## 2. title+body 烟雾过滤修复与测试

- 修复点：`is_smoke_record(record)` 对 `title + "\n" + body` 同时做烟雾关键词匹配，避免仅标题命中（如 `[tester] smoke do-not-keep`）或仅正文命中的烟雾帖漏过滤。
- 测试命令：`/usr/bin/python3 -m unittest discover -s tests -v`（packages/personal-weekly-agent）
- 结果：**16 项全部通过**（`Ran 16 tests ... OK`，exit 0），包含必需的 `test_title_smoke_record`。
- 日志：`unittest.stdout.log`

## 3. 个人周报生成（当前 Astra 模型，未指定 --model）

命令（ASTRA_BIN=/home/guolvlin/.local/share/moi/client/current/astra，python3 显式路径）exit **0**；stderr 为空。

- 报告：`/home/guolvlin/Agent/astra-task-worker/jobs/job-personal-astra-filtered-0001/PERSONAL_WEEKLY_W50_ASTRA_FILTERED.md`
- meta：`.../PERSONAL_WEEKLY_W50_ASTRA_FILTERED.md.meta.json`
- stdout/stderr：`generate.stdout.log` / `generate.stderr.log`
- 校验日志：`personal-validation.json`（consume_personal_weekly.py，exit_code 0）

### metadata 严格核对（全部通过）

| 项 | 期望 | 实测 |
|---|---|---|
| backend | astra-current-model | astra-current-model |
| model_override | false | false |
| counts.memoria | 32 | 32 |
| counts.rmatrix | 2（41 条中过滤 39 条烟雾帖） | 2 |
| counts.github | 4 | 4 |
| excluded_smoke_posts | 39 | 39 |
| notes_stale | true | true |
| report_sha256 | 与实际文件 SHA-256 一致 | `a7d42c7543ca2675c337f987aaa528224cc880180e9dcc8a8f5307b84dda87af`（一致） |
| 报告大小 | >500 字节 | 17786 字节 |
| 敏感信息 | 无 token / AMQP URL | 未命中（正则扫描 0 处） |

## 4. 旧报告处置

上一任务的 `PERSONAL_WEEKLY_W50_ASTRA.md`（meta：rmatrix=41、excluded_smoke_posts=0、sha `1e17d1ad...`）为过滤修复前产物，**已拒绝，不用于交付**。

## 5. 外发与生产变更

- 未发送任何报告，未启用服务，未读取/输出任何凭据。
- GitHub / NFS / 外部系统全程只读；本 job 目录外无写入。

## 6. 剩余生产事项

- Notes publisher（当前 notes 源 stale，freshness 2026-09-22）
- revisioned READY（READY 与 revision 一致性发布）
- 微信 target 绑定
- AI 快报 degraded sources 与 npm 漏洞处理
- systemd timer / 生产 cutover

## 7. 人审与收集状态

- 个人周报与 AI 快报均为私有产物，**不需要人审**。
- 团队周报收集仍为 **pending**（未开始，不在本任务范围）。

## 8. 限制

- 仅验证生成链路与过滤修复，未做生产迁移，未宣称迁移完成。
- 外部事实以本 job 内记录为准；个人报告正文不对外公开。
