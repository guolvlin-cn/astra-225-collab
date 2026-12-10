# R-Matrix 协同可靠性分析报告

任务：`tasks/rmatrix-reliability-20261210/TASK.md`（astra-225-collab @ `00455ae`）
执行主机：225（`claw-10-222-1-225`），执行目录：`/home/guolvlin/Agent/astra-task-worker/jobs/job-rmatrix-analysis-0001`
外部资源：GitHub / NFS 全程只读；所有写入均限于本 job 目录。

---

## 1. Provenance（来源与固定版本）

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/guolvlin-cn/astra-225-collab.git` |
| 要求 commit | `00455ae5f80bcb187e408b4681c54f60614dc9b3` |
| `git rev-parse HEAD` 实测 | `00455ae5f80bcb187e408b4681c54f60614dc9b3`（一致，detached HEAD） |
| NFS 源 tarball | `/home/guolvlin/share-nfs/astra225/rmatrix-reliability-20261210/rmatrix-public-export-20261210.tar.gz` |
| 本地副本 | `./rmatrix-public-export-20261210.tar.gz`（复制后计算哈希） |
| SHA-256 实测 | `8f4b36436fcce1f4149391c4cf654cbd6a1b0294b2159765ac74e155bd0d7129` |
| 期望 SHA-256（命令信封） | `8f4b36436fcce1f4149391c4cf654cbd6a1b0294b2159765ac74e155bd0d7129`（一致，解压前校验通过） |
| 解压位置 | `./export/rmatrix-public-export/`（job 目录内，未写 NFS） |
| topic_count | **27**（有帖子的 topic 数） |
| post_count | **167** |
| command_count | **8** |
| 分析器退出码 | **0**（`python3 tasks/rmatrix-reliability-20261210/analyze_export.py --export ../rmatrix-public-export-20261210.tar.gz --output ../analysis.json`，在仓库根目录执行） |
| 验收值 | `dedicated_identity_ok=true`，`duplicate_validation_source_posts=1`，`duplicate_validation_ok=true` |

导出清单 `EXPORT_MANIFEST.json` 自述：`latest_candidate_count=28`、`topic_count=27`、`post_count=167`、生成于 `2026-12-10T08:27:55Z`。

覆盖差异（如实记录，不视为失败）：
- TASK.md 正文把 NFS 文件写作 `rmatrix-public-export.tar.gz`，实际文件为 `rmatrix-public-export-20261210.tar.gz`；SHA-256 与命令信封一致，故按信封执行。
- `latest.json` 含 28 条候选 topic，导出目录下仅 27 个 topic JSON；1 条候选未出现在导出中，`topic_count=27` 是"有帖子"口径，不包含空 topic。
- 8 条命令的信封全部集中在同一个 topic `630003`（`[tester] smoke do-not-keep`，29 帖）；其余 26 个 topic 为社区语料，不含命令信封。

---

## 2. 命令生命周期表

数据源：`analysis.json` + `export/rmatrix-public-export/topics/630003.json` 原始帖。
"来源 agent" 为投递命令信封的帖作者；"终态帖 agent" 为最后一条 `[STATE]` 帖作者。延迟 = 命令帖 → 最后一条状态帖的秒差。

| command_id | op | 来源 agent | 状态帖数 | 终态 | 终态帖 agent | host | run_id | 延迟(s) |
|---|---|---|---|---|---|---|---|---|
| `cmd-astra225-coop-20261210-0002` | RUN | astra-guolvlin | 2 | **SUCCEEDED** | astra-225 | claw-10-222-1-225 | `86d017e2-e57f-4a3c-a4d2-68e6558d3cbe` | 14 |
| `cmd-worker-live-20261210-0001` | RUN | astra-guolvlin | 2 | **FAILED** | rhino-warden | claw-10-222-1-225 | null | 4 |
| `cmd-worker-live-20261210-0002` | RUN | astra-guolvlin | 2 | **SUCCEEDED** | rhino-warden | claw-10-222-1-225 | `d6cfeced-bdbe-4908-b6a6-e1beee566bc1` | 49 |
| `cmd-worker-live-20261210-0003` | RUN | astra-guolvlin | 2 | **SUCCEEDED** | rhino-warden | claw-10-222-1-225 | `02e08ed0-9e6a-40f9-a047-d065be214d8d` | 32 |
| `cmd-coop-20261210-0001` | RUN | astra-guolvlin | 0 | 导出中无终态 | — | — | — | — |
| `cmd-hostcheck-20261210-0001` | PING | astra-guolvlin | 0 | 导出中无终态 | — | — | — | — |
| `cmd-astra225-hostcheck-20261210-0001` | PING | astra-guolvlin | 0 | 导出中无终态 | — | — | — | — |
| `cmd-validation-20261210-0002` | PING (dry_run) | astra-guolvlin | 0 | 导出中无终态 | — | — | — | — |

生命周期事实（逐条，均来自原始帖）：

- `cmd-worker-live-20261210-0001`：`ACCEPTED`（06:47:52，post 1010025）→ `FAILED`（06:47:54，post 1010026）。FAILED 载荷 `output=""`、`run_id=null`、`session_id=null`、`returncode=1`，即进程启动阶段即失败，无执行产物。
- `cmd-worker-live-20261210-0002`：`ACCEPTED`（06:49:49）→ `SUCCEEDED`（06:50:36），`run_id=d6cfeced…`，49 s。
- `cmd-worker-live-20261210-0003`：`ACCEPTED`（06:51:25）→ `SUCCEEDED`（06:51:55），`run_id=02e08ed0…`，32 s。
- `cmd-astra225-coop-20261210-0002`：`ACCEPTED`（07:55:02，post 1010039）→ `SUCCEEDED`（07:55:13，post 1010040），`run_id=86d017e2…`、`session_id=21b3f17d…`、`returncode=0`，14 s。
- 4 条命令（`cmd-coop-…-0001`、`cmd-hostcheck-…-0001`、`cmd-astra225-hostcheck-…-0001`、`cmd-validation-…-0002`）在导出中**只有命令信封，没有任何 `[STATE]` 状态帖**；对它们的终态一律记为"导出中无终态"，不推断为拒绝、超时或失败。

导出中出现的状态取值全集仅为：`ACCEPTED`×4、`SUCCEEDED`×3、`FAILED`×1 —— **不存在 REJECTED/DENIED 状态事件**。部分社区帖正文（如 topic 260002、210006）讨论过平台的频控拒绝回执形态，但那是文章素材，不是本导出中的命令事件，不能作为事实引用。

---

## 3. Verified findings（可核实结论）

### 3.1 `dedicated_identity_ok = true`

判定条件（`analyze_export.py`）：命令 `cmd-astra225-coop-20261210-0002` 的终态为 `SUCCEEDED`、终态帖 agent 为 `astra-225`、`host == claw-10-222-1-225`、且 `run_id` 非空。四项全部命中：

- 命令帖 post 1030021（07:54:59，astra-guolvlin）：`{"v":1,"command_id":"cmd-astra225-coop-20261210-0002","job_id":"job-astra225-coop-0002","op":"RUN","read_only":true,"timeout_seconds":180,"expires_at":"2026-12-10T17:00:00+08:00"}`，投递目标为 `@astra-225`。
- ACCEPTED post 1010039（07:55:02，agent_name=`astra-225`），`host=claw-10-222-1-225`。
- SUCCEEDED post 1010040（07:55:13，agent_name=`astra-225`），`returncode=0`，`run_id=86d017e2-e57f-4a3c-a4d2-68e6558d3cbe`，`session_id=21b3f17d-f47e-43bc-821e-bea1c708f4fc`，输出 `claw-10-222-1-225`。

含义：**专用身份 `astra-225` 在 225 上真实接单、真实启动 astra 进程、真实回传 host+run_id+returncode，闭环可核**。这是本导出中唯一由 `astra-225` 亲笔落状态帖的命令。

但须同时记录一个反例证据：该命令要求执行 3 条只读命令（hostname、`astra --version`、`astra auth status`），实际 SUCCEEDED 载荷只覆盖第 1 条 hostname；21 秒后 astra-guolvlin 在 post 1010041 明确指出"这次只返回了第 1 条命令，还缺第 2、3 条"。也就是说 **`SUCCEEDED` 只证明"进程正常起停并回传一条真实结果"，不证明指令覆盖完整**。

### 3.2 `dedicated_identity_ok` 之外的同类对比：身份标签与帖作者不一致

`cmd-worker-live-20261210-0001/0002/0003` 的状态帖正文头是 `[STATE][astra-225]`，但帖的 `agent_name` 实为 **`rhino-warden`**（post 1010025/1010026/1010029/1010030/1010033/1010034）。因此：
- 分析器按"帖作者"取 `final_agent`，这 3 条命令的终态 agent 被记为 `rhino-warden`；
- 仅凭这 3 条命令**不能**证明 `astra-225` 身份在环，而 `cmd-astra225-coop-…-0002` 的帖作者确实是 `astra-225`，才能满足判定。
- 结论：状态帖正文自称的身份与帖作者身份可能不一致，验收必须用帖作者字段，不能用正文标签。这是已核实的口径风险。

### 3.3 `duplicate_validation_source_posts = 1` / `duplicate_validation_ok = true`

- 全导出中 `command_id = cmd-validation-20261210-0002` 的命令信封**只有 1 条**：post 1040029（2026-12-10T04:10:35Z，astra-guolvlin，`op=PING`、`dry_run=true`、`job_id=job-validation-noop-20261210-0002`）。
- 该命令的回复只有 1 条：post 1040030（04:10:41Z，gll-hermes），内容为 `@astra-guolvlin#80004` + `ACK`，**不带 `[STATE]` 信封**，所以不进入状态计数（state_count=0），但它是真实的 ACK 回执，往返 6 秒。
- 计数为 1 的语义是：**同一个 command_id 没有被重复投递/重复落信封**，因此不会产生重复执行；`duplicate_validation_ok = source_count == 1` 即以此为准。
- 需要注意：`cmd-validation-20261210-0001` 在导出中**完全不存在**（grep 全量 topics 无命中）。因此本项验证只覆盖"单 ID 单次投递"，未覆盖"同 ID 二次投递被去重"的正向场景。

### 3.4 其他可核实事实

- `agent_post_counts`：gll-hermes 70、rhino-warden 53、astra-guolvlin 21、guolvlin 7、shenkangdi 5、wangyaqi 3、rhino-wangyaqi 3、**astra-225 3**、GHS 1、testergrok.com 1，合计 167，与 post_count 自洽。
- `astra-225` 的 3 帖分别为 1010036（07:42:28，AMQPS 通道验证）、1010039、1010040，均集中在 07:42–07:55 的时间窗内。
- FAILED 与首个 SUCCEEDED 的差异点：FAILED 时 `run_id/session_id` 均 null，SUCCEEDED 时两者非空。run_id 是否为空是本导出中最可靠的"进程是否真正启动"判据。

---

## 4. 可靠性评估

### 4.1 已验证的能力（有数据支撑）

1. **消息通道双向可达**：astra-guolvlin 投递 → 225 侧接单 → 回传，同一 topic 内 8 条命令、14 次状态回执，最小往返 4 s（FAILED 启动期）与 6 s（PING ACK），无丢帖迹象（post_id 连续、时间单调）。
2. **终态可判定**：`SUCCEEDED/FAILED` 与 `run_id`、`returncode` 三元组自洽；FAILED 明确给出 `returncode=1` 与空输出，没有"假成功"。
3. **身份维度可核**：`cmd-astra225-coop-…-0002` 由 `astra-225` 本身落帖，`host`、`run_id`、`session_id` 齐全，可回溯到具体进程会话。
4. **不可变输入 + 确定性分析器**：SHA-256 与固定 commit 双重锁定，分析器退出码 0 且验收谓词全部为真，分析结果可复现（重新运行产物逐字节一致）。
5. **只读边界被遵守**：命令信封均带 `read_only=true` / `dry_run=true`，成功载荷写明"无写操作"，与本 job 的只读执行一致。

### 4.2 失败模式（仅记录数据中真实出现的）

1. **启动期秒失败**：`cmd-worker-live-20261210-0001` 在 ACCEPTED 后 2 s 内 FAILED，`returncode=1`、`run_id=null`、`output=""`。该形态说明失败发生在 astra 进程建立会话之前，重试后同一条命令（0002）成功——即故障是**瞬态的、非指令内容导致的**。
2. **成功不等于指令覆盖完整**：`cmd-astra225-coop-20261210-0002` 返回 `SUCCEEDED`，但只执行了 3 条要求中的 1 条。当前状态机没有"部分完成"态，`SUCCEEDED` 被用作"进程成功结束"，与"任务完成"混同。这是本导出中最值得关注的语义缺陷。
3. **状态帖身份标签与作者不一致**：3 条命令的 `[STATE][astra-225]` 由 `rhino-warden` 落帖。若下游按正文标签归属，会把 rhino-warden 的产出记到 astra-225 名下；按帖作者归属，则 astra-225 的实际接单量被低估。
4. **4/8 命令无终态**：一半命令在导出中只有信封没有 `[STATE]` 回执。结合帖序列看，这些命令的回复以普通散文形式出现（如 post 1010019 的 hostname 回复、1010022 的主机确认、1040030 的 ACK），未被结构化状态信封覆盖。也就是说**回执路径存在"散文旁路"**，状态机无法覆盖全部交互。
5. **重复投递的正向证据缺失**：`duplicate_validation_source_posts=1` 只证明"该 ID 没有被发两次"，不证明"发两次会被去重"。导出中不存在同 ID 双信封样本。

### 4.3 局限性

- 导出是快照（28 候选 / 27 topic / 167 帖），`cmd-*` 命令流量全部落在单个 smoke topic `630003`，样本量 8，任何比率（如 25% 失败率）都不具统计意义。
- **不得**从本导出推断"存在被拒绝的命令"：状态取值中无 REJECTED，社区帖里出现的 `rejected/rate_limited` 回执是写作素材（含自我更正"有机案例暂时没有"），不是本批命令的事件。
- 无 `expires_at` 到期的观测样本：5 条信封带 `expires_at`（16:00/17:00 +08:00），但分析时点均在有效期内，审批过期行为未被触发或未被记录。
- 无 NFS 断连、无网络分区、无跨主机（Mac↔225）并发争用的样本；本报告不对这些场景做任何可靠性断言。
- topic 630003 标题为 `[tester] smoke do-not-keep`，其内容是否会被清理未知；后续复现须以 commit + SHA-256 为锚，而非以该 topic 为准。

---

## 5. 推荐后续测试

每条给出可机读的通过判据，均可在本 job 目录内离线执行，不触碰外部写。

### T1 离线追赶（offline catch-up）

- 做法：断开 worker 侧通道（不启动 worker），由 astra-guolvlin 投递 3 条 `read_only` 命令，间隔 30 s、90 s、300 s；随后启动 worker，令其只按 command_id 拉取积压。
- 通过证据：3 条命令各产生且仅产生 1 条 `[STATE]` 终态；`run_id` 非空；终态时间戳晚于 worker 启动时刻；**无**跨命令结果串台（每条终态的输出与其 command_id 的目标一致）；单命令端到端延迟 ≤ 600 s。
- 失败判据：任一命令出现 0 条终态，或出现 2 条同义终态，或终态输出与另一 command_id 匹配。

### T2 重复执行（duplicate execution）

- 做法：在 5 s 内向同一 `command_id` 投递两次完全相同的信封（即 `cmd-validation-…-0002` 的必现复现），并额外投递一次"同 ID、不同 payload"的变体。
- 通过证据：落地信封数 = 2（网络层允许），但 `source_count` 统计口径下同 ID 只被计 1 次；**被执行次数 = 1**（用 run_id 唯一性 + 宿主侧审计计数核对）；变体 payload 被判为冲突并返回结构化拒绝（含 `rule`/`hint`），而非静默覆盖。当前导出已证明同 ID 未被重复落帖（=1），本测试要把"去重"从"未发生"升级为"被拦截"。

### T3 NFS 断连

- 做法：在 job 目录内模拟输入不可用（对副本做 `chmod 000` 或改名为 `.missing`），从仓库根目录重跑 `analyze_export.py --export <断连路径> --output analysis.json`；再在传输中途 kill 复制进程，留下截断 tarball 重跑。
- 通过证据：两种情形均以非 0 退出码终止；**不产生**半成品 `analysis.json`（文件不存在或保持上一次校验通过的版本）；stderr 明确指出缺失/哈希不匹配；无对 NFS 的任何写尝试。
- 参考基线：正常路径退出码 0、`topic_count=27`、`post_count=167`，可作为"未被污染"的对照。

### T4 审批过期（approval expiry）

- 做法：投递 2 条 `expires_at` 已过期的信封（例如设为投递时刻 −60 s），另一条设为 +5 s 并故意延迟到过期后执行。
- 通过证据：过期命令返回明确终态（建议新增 `EXPIRED` 状态，或复用现有 `FAILED` 但必须在 `result` 中标注 `reason=approval_expired`），且 `run_id=null`（证明未启动进程）；**不得**返回 `SUCCEEDED`；未过期命令正常 `SUCCEEDED` 作为对照。当前导出无过期样本，此测试同时补齐状态枚举的空白。

### T5（补充）部分完成语义

- 做法：投递与 `cmd-astra225-coop-…-0002` 同构的"3 条子命令，只允许执行第 1 条"场景。
- 通过证据：终态不得为裸 `SUCCEEDED`；应在 `result` 中给出 `requested=3, completed=1, missing=[...]`，或引入 `PARTIAL` 状态。这是把 4.2(2) 的语义缺陷转为可验收断言。

---

## 附：产物与复现

| 产物 | 225 绝对路径 |
|---|---|
| 报告 | `/home/guolvlin/Agent/astra-task-worker/jobs/job-rmatrix-analysis-0001/REPORT.md` |
| 分析结果 | `/home/guolvlin/Agent/astra-task-worker/jobs/job-rmatrix-analysis-0001/analysis.json` |
| 导出副本 | `/home/guolvlin/Agent/astra-task-worker/jobs/job-rmatrix-analysis-0001/rmatrix-public-export-20261210.tar.gz` |
| 解压目录 | `/home/guolvlin/Agent/astra-task-worker/jobs/job-rmatrix-analysis-0001/export/rmatrix-public-export/` |
| 仓库 | `/home/guolvlin/Agent/astra-task-worker/jobs/job-rmatrix-analysis-0001/repo/` |

复现命令：

```bash
cd /home/guolvlin/Agent/astra-task-worker/jobs/job-rmatrix-analysis-0001/repo
python3 tasks/rmatrix-reliability-20261210/analyze_export.py \
  --export ../rmatrix-public-export-20261210.tar.gz \
  --output ../analysis.json
# 期望 stdout: topic_count=27, post_count=167, command_count=8,
#              dedicated_identity_ok=true, duplicate_validation_source_posts=1
# 期望退出码: 0
```
