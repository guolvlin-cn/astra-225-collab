# PERSONAL_CONSUMER_RESULT · pkg-2026-W50 staging 验收

**任务**：个人周报证据包消费与 staging 验收（job `job-personal-weekly-consumer-0001`，cmd `cmd-personal-weekly-consumer-20261210-0001`）
**主机**：225（claw-10-222-1-225）· **Job 目录**：`/home/guolvlin/Agent/astra-task-worker/jobs/job-personal-weekly-consumer-0001`
**写入边界**：仅本 job 目录内创建/修改文件；NFS 与 GitHub 全程只读；未发送飞书或任何外部周报；未安装/启用 service 或 timer；未读写任何凭据值。
**结论**：证据包**验证通过**、消费器**测试通过**、周报**生成并通过独立核验**。这是 **staging 验收**，不是生产迁移完成（见 §6）。

---

## 1. 输入核实

| 输入 | 结果 |
|---|---|
| NFS 证据包 `/home/guolvlin/share-nfs/astra225/personal-weekly/inbox/pkg-2026-W50` | 存在；READY + manifest.json + 4 个 source；无写入 |
| READY `manifest_sha256` | `2dd86df67f6539589504104cc9bc208d0b89a33da9d70bfcd4e93e89ab155b73`，与任务给定值一致 |
| 实际 `sha256(manifest.json)` | 同上，逐字节一致 |
| GitHub 仓库 `guolvlin-cn/astra-225-collab` @ `49c136d0ca67adaf65832abe0a47d451c3161270` | **未能获取**（见 §5 限制 1） |

## 2. 实际执行的命令与结果

### 2.1 证据包验证（真实验证命令）

```bash
cd /home/guolvlin/Agent/astra-task-worker/jobs/job-personal-weekly-consumer-0001
python3 consume_personal_weekly.py \
  --package /home/guolvlin/share-nfs/astra225/personal-weekly/inbox/pkg-2026-W50 \
  --expected-manifest-sha256 2dd86df67f6539589504104cc9bc208d0b89a33da9d70bfcd4e93e89ab155b73 \
  --out out/validation-2026-W50.json
# exit=0
```

结果（stderr 摘要，stdout 为完整 JSON）：

```
week    : 2026-W50 (revision 1)
window  : 2026-12-07T00:00:00+08:00 -> 2026-12-10T17:20:28.704834+08:00 (week-to-date=True)
result  : VALID (57 checks, 0 errors, 0 warnings)
sources :
  - memoria  current         sha256=315b9492ec98076b… bytes=76819 records=32 stale=False
  - rmatrix  current         sha256=aafc6393bfeb5bce… bytes=50281 records=41 stale=False
  - github   current         sha256=0a25abff5c6fb59f… bytes=1330 records=4 stale=False
  - notes    historical_only sha256=0c3ce0a4ca0ef5c1… bytes=649 records=3 stale=True
```

逐项覆盖：READY 的 `manifest_sha256`（57 项中的 `ready.manifest_sha256.expected`、`manifest.sha256`）；每个 source 的 SHA-256（`source.<id>.sha256`）、bytes（`source.<id>.bytes`）、freshness（`source.<id>.freshness` + `freshness_not_future`）、stale（`source.<id>.stale_flag`）；counts 32/41/4 一致（`manifest.counts`）；notes 政策（`notes.usage_matches_staleness`、`notes.no_current_range_payload`）。

### 2.2 确定性测试（无 LLM、无外网）

```bash
python3 -m unittest discover -s tests -v
# Ran 12 tests … OK  (exit=0)
```

| # | 测试 | 覆盖要求 |
|---|---|---|
| 1 | `test_valid_package_passes` | 有效包：57 项检查全通过，counts 与 evidence 计数正确 |
| 2 | `test_cli_exit_code_zero_for_valid_package` | 有效包 CLI 退出码 0 + JSON 输出 |
| 3 | `test_tampered_source_fails_sha_and_bytes` | 被篡改 source：同时报 `source.memoria.sha256` / `source.memoria.bytes`，未篡改 source 仍通过 |
| 4 | `test_cli_exit_code_two_for_tampered_package` | 被篡改包 CLI 退出码 2 |
| 5 | `test_missing_source_fails` | 缺失 source：`source.rmatrix.exists`，usage=`missing` |
| 6 | `test_stale_notes_are_historical_context_only` | stale Notes：`historical_only`，不进 `current_evidence` |
| 7 | `test_stale_notes_must_not_be_declared_current` | stale Notes 被标成 current：报 `source.notes.stale_flag` |
| 8 | `test_expected_manifest_sha_mismatch_fails` | 期望 manifest 哈希不符：`manifest.sha256.expected` |
| 9 | `test_manifest_bytes_mismatch_fails` | manifest 文件被改：`manifest.sha256` 失败 |
| 10 | `test_declared_bytes_mismatch_fails` | 仅 bytes 不符：只报 bytes，不误报 sha256 |
| 11 | `test_counts_mismatch_fails` | counts 声明不符：`manifest.counts` |
| 12 | `test_amqp_url_in_source_is_rejected_and_value_withheld` | 凭据/AMQP 形态入包：拒绝且**不回显明文** |

fixture 全部用 `tempfile` 在临时目录生成，不依赖 NFS 真实包、不访问网络、不调用模型。

### 2.3 周报生成与独立核验

```bash
python3 build_weekly_report.py --validation out/validation-2026-W50.json \
  --narrative work/weekly_narrative.md --out PERSONAL_WEEKLY_W50.md
# wrote PERSONAL_WEEKLY_W50.md (14660 chars); citations resolved: 67 memory refs, 4 post refs (exit=0)

python3 verify_week_report.py --report PERSONAL_WEEKLY_W50.md \
  --validation out/validation-2026-W50.json --json out/report-verification.json
# result: PASS (15 checks)  (exit=0)
```

核验项：32 个 memory ID 全部可解析且清单齐全；41 个 post ID 全部可解析且齐全；4 个 commit SHA 齐全；`week-to-date` 与窗口上下界逐字符出现；counts 32/41/4；R-matrix 残留披露（39 残留 + 2 实质）；2026-09-22 Notes 出现处均标注历史/排除；【事实】/【推断】分层；全文无凭据或 AMQP 形态。

> 生成器本身也 fail-closed：引用任何不在验证包内的 ID/SHA、或正文出现凭据形态即拒绝渲染（本次构建期间就拦下过一次 38 vs 39 的残留计数笔误）。

## 3. 产物与哈希

| 产物 | 路径 | SHA-256 |
|---|---|---|
| 周报 | `/home/guolvlin/Agent/astra-task-worker/jobs/job-personal-weekly-consumer-0001/PERSONAL_WEEKLY_W50.md` | `5f4e0eec1fef8e81c910c4a916befa3acb227ebda9ac70d8de078ade9c0ca332` |
| 消费器 | `…/consume_personal_weekly.py` | `7f20c873e2ca9bf38dafdaa5a3862761b883298187f0dd4a8507aa71d31278c5` |
| 验证 JSON | `…/out/validation-2026-W50.json` | `a3c4c70d202581611b510e3a28b8e3215355054e0d81687a6b02cc087a06d995` |
| 报告核验 JSON | `…/out/report-verification.json` | `eef2ad1ccb17f23731d433cb04c83f881fc2838e9d2ec54000911778aacce876` |

周报结构：week-to-date 表头 → 最高影响三件事 → 按项目 7 节（worker 与三通道 / 重庆电专估算 / 赞奇演讲 / MOI+Memoria / Astra 客户端与纪律 / Issue 验证方法 / R-matrix 巡查）→ 证据质量与限制 → 下周待办 → 证据清单（memoria 32、R-matrix 41、GitHub 4 全量表格）。事实与推断逐条标注，结论按影响力排序。

## 4. Backend 行为（本次消费器 = staging backend）

| 项 | 行为 |
|---|---|
| 输入 | 只读 NFS 证据包；不复制、不改写、不解压出包外 |
| 输出 | 仅 job 目录内：验证 JSON、周报、核验 JSON、日志 |
| 判定 | 任一项失败即 `ok=false`、退出码 2；用法错误退出码 3；通过退出码 0 |
| 哈希 | 先校验 manifest 哈希（READY↔文件↔任务期望三方），再逐 source 校 SHA-256/bytes，任何一项不符不进入生成阶段 |
| freshness/stale | freshness 解析为 UTC 后与窗口起点比较；早于窗口起点即 **必须** 声明 stale，声明不符即失败 |
| stale 使用 | stale source 一律 `historical_only`，排除出 `current_evidence`，不能作为本周事实 |
| 隐私 | 对每个 source 做凭据/AMQP 形态扫描，只报 pattern 名与计数，永不打印匹配文本；包内 `privacy.redacted` 必须为 true |
| 外部副作用 | 无：不发飞书、不写 R-matrix、不推 GitHub、不启停服务、不读取凭据值 |
| 幂等 | 纯函数式校验 + 确定性渲染，同一输入重复执行产出字节一致（周报哈希可复现） |

## 5. 证据限制（必须随结论一起读）

1. **GitHub 指定 commit 不可达**：`git clone https://github.com/guolvlin-cn/astra-225-collab.git` 两次失败（`GnuTLS recv error (-110)`；随后 `Failed to connect to github.com port 443`）。本机只读镜像 HEAD 为 `3ae9ed8`，不含 `49c136d…`，因此 **`tasks/agent-migration-20261210/PERSONAL_CONSUMER.md` 与 `packages/personal-weekly-agent/publish_mac_evidence.py` 未能阅读**。本次消费规则以任务书列出的验收项 + manifest 自身契约（`pw-ready.v1` / `pw-evidence.v1`）为准；这是**证据缺口**，不能称为"已按文档验证"。
2. **R-matrix 证据弱**：41 条中 39 条是 `topic 630003` 的 `[tester] smoke do-not-keep` 测试残留，实质内容仅 2 条（`post 1030012`、`post 1040012`）。社区维度不能作为本周工作量主体证据。
3. **Notes 不可用于本周**：freshness 2026-09-22、`stale=true`、当前区间 0 文件，只能作历史上下文。
4. **GitHub 证据仅元数据**：4 条 commit 只有仓库/SHA/时间/message，无 diff，变更规模与正确性无法由证据包判定。
5. **周未结束**：`partial_week=true`，窗口止于 12-10 17:20，报告是 week-to-date，不代表整周成果。
6. 报告中所有"效果/收益/风险大小"判断均标为【推断】，未经独立复现。

## 6. 剩余生产要求（当前**未**完成，不得宣称生产迁移完成）

1. **服务化**：worker 需 systemd unit + timer 常驻、开机自启、失败重启；本次明确未安装/未启用。
2. **权限与任务分级**：当前仅只读 RUN；写操作、外发动作需要独立审批与白名单。
3. **失败可见性**：需要投递失败、队列积压、任务超时的告警面（本周 lesson 已确认"定向投递失败是静默的"）。
4. **backend 接入**：本消费器尚未接入周报 backend 的计划任务；需在真实整周窗口跑一轮端到端并比对产物。
5. **Notes 采集修复**：当前区间为空，需修采集范围，否则周报长期缺 Notes 维度。
6. **投递与发布**：对飞书/R-matrix/GitHub 的发布链路未接入、未执行；发布前需人审 + 去标识检查。
7. **规范对齐**：网络恢复后应读取 `PERSONAL_CONSUMER.md` 与 `publish_mac_evidence.py`，核对本实现的校验项与发布端字段是否完全一致，再决定是否调整。

## 7. 未做/禁止事项确认

- 未发送飞书或任何外部周报；未向 R-matrix 发帖；未推送 GitHub；未安装/启用生产 service/timer；未读取或输出任何凭据值；未修改 NFS 与 job 目录之外的任何文件。
- 个人周报正文只存在于本 job 目录，**未**复制到公开 R-matrix 或 GitHub。
