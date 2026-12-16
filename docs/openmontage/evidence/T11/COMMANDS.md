# T11 验证记录 — 独立阶段队列

- 日期：2026-12-15
- 状态：PASS
- 说明：本文件只记录脱敏后的命令、结果与占位符；不包含本机用户名绝对路径、API Key 或供应商凭证。

## 实现摘要

- 新增 `src/host/openmontage/AgentRunner.ts`：定义 `StageRunInput`、`StageOutcome`（completed/awaiting_approval/needs_reconciliation/failed）、`AgentRunner` 接口与 `AgentRunnerError`；提供诚实的 `UnavailableAgentRunner` 占位实现，`probe()` 返回不可用原因，`runStage()` 抛出 `AGENT_UNAVAILABLE`，不伪造阶段成功。
- 新增 `src/host/openmontage/OpenMontageStageQueue.ts`：
  - 独立任务类型 `openmontage-stage`，不覆盖既有 `video` 队列处理器；通过 `attach(queue)` 只注册该 kind 的 handler，并订阅任务变化同步阶段/项目投影。
  - `enqueueStage` 校验项目/阶段/revision，按 `clientRequestId` 幂等去重并拒绝冲突；同项目同阶段活跃任务返回重复，其他阶段活跃任务返回 `ACTIVE_STAGE_CONFLICT`；校验项目与阶段可入队状态；拒绝已有活跃 run 的项目；在单个事务中创建任务、阶段置 queued、写入 `stage.queued` 事件并同步项目状态/currentStage。
  - worker 执行：校验任务/阶段/项目状态与 taskId 归属；通过单项目单 active run 部分唯一索引 + lease 获取写锁，冲突映射为可重试队列错误；启动时阶段 running、attempt 递增并写 `stage.started` 事件，将最新 revision、manifestHash 与可选 checkpointRef 交给 runner。
  - 心跳续租 lease；续租失败标记 leaseLost 并中止 runner，不覆盖阶段/项目进度；进度写入真实 `result.openmontage` 字段与 elapsedMs，不伪造百分比；事件仅持久化类型与序号，不落敏感 payload。
  - `awaiting_approval` 落库后作为成功任务结束并立即释放 worker，不阻塞队列；后续审批由仓储推进阶段/项目。completed/needs_reconciliation/failed 分别映射阶段、项目、run 终态与事件；同一事务内完成；失败可重试时交由队列重试，不可重试直接失败。
  - 暂停/取消/停止通过 AbortSignal 同步清理：释放 lease、中止本地 controller、按任务最新状态回写阶段/项目/run，防止队列 stop 后 storage 关闭时丢失状态。
- 修改 `src/host/storage/taskRepository.ts`：`TASK_KINDS` 纳入 `openmontage-stage` 并提供 `isTaskKind`；新增 `listActiveByKind`。
- 修改 `src/host/storage/videoProjectRepository.ts`：暴露 `runInTransaction` 供队列组合多表原子更新。
- 修改 `src/host/api/routes/generation.ts`：任务列表 kind 过滤使用 `isTaskKind`，支持新 kind 并拒绝非法 kind。
- 修改 `src/host/index.ts`：在 `openmontageEnabled !== false` 时创建阶段队列并以 `UnavailableAgentRunner` 注册到 GenerationQueue；清理时先停队列再解绑 handler 后关闭存储。
- 修改 `src/client/app/hostClient/types.ts`、`src/client/app/GenerationLog.tsx`、`src/client/app/AnalyticsPage.tsx`：补全 `openmontage-stage` 任务类型；生成记录新增“视频工坊”筛选/标签/摘要，终态工坊任务显示禁用的“暂不支持回填”说明而非误回填到图片工坊；数据分析生成类型分布补全 7 类。
- 修改 `src/client/styles.css`：`.pa-root .pa-segmented` 允许换行，窄屏下多类型筛选不横向溢出。
- 修改 `src/host/harness.e2e.test.ts`：功能开关回归测试覆盖 `openmontage-stage` 任务列表查询与非法 kind 过滤。
- 新增 `src/host/openmontage/OpenMontageStageQueue.test.ts`（19 个测试）。

## 定向测试

```bash
pnpm exec vitest run src/host/openmontage/OpenMontageStageQueue.test.ts --reporter=dot
# Test Files 1 passed (1)
# Tests 19 passed (19)

pnpm exec vitest run src/host/openmontage/OpenMontageStageQueue.test.ts src/host/GenerationQueue.test.ts src/host/storage/taskRepository.test.ts src/host/storage/videoProjectRepository.test.ts src/host/harness.e2e.test.ts --reporter=dot
# Test Files 5 passed (5)
# Tests 66 passed (66)
```

覆盖验收（均使用真实临时 SQLite/PaipiangeDatabase、真实 GenerationQueue 与可控 runner，不使用 mock SQLite）：

1. 独立 kind 不覆盖 `video`；入队输入/阶段/project 状态与事件；按 clientRequestId 和同阶段去重；`CLIENT_REQUEST_CONFLICT`/`ACTIVE_STAGE_CONFLICT`；progress 事件；completed 结果；任务列表按 kind 查询；分析统计 byKind；schema 版本不变。
2. lease 心跳续租；进度仅记录真实字段/耗时，无数值百分比。
3. `awaiting_approval` 在并发 1 时释放 worker，第二个项目可继续执行；审批后项目 queued/阶段 approved；下一阶段可执行。
4. 同项目两任务竞争仅产生一个 active run，另一个返回 `openmontage_active_run_conflict` 且阶段/项目未被破坏。
5. 运行中暂停中止 signal 并释放 lease，状态 paused；恢复使用新 run 并成功；事件含 paused/resumed/completed。
6. 运行中取消中止并取消阶段/项目/run。
7. 排队中取消无需 run 即可同步为 cancelled。
8. 排队中暂停/恢复状态投影正确。
9. stop 重排任务/阶段/项目并取消 run，重新打开后可继续完成。
10. 崩溃恢复：手工遗留 running 任务/阶段与过期 active lease，重开队列后过期旧 run 并接管，attempt=2。
11. 可重试失败自动重试并在 attempt=2 成功，run 记录 failed/succeeded。
12. 不可重试失败不重试。
13. 失败后通过 `tasks.retry` + 队列通知手动重试成功。
14. `needs_reconciliation` 映射阶段 paused + errorCode 与项目 needs_reconciliation。
15. `UnavailableAgentRunner` 返回 `AGENT_UNAVAILABLE`，不产生 checkpoint 或虚假成功。
16. lease 丢失中止 runner，任务 `run_lease_lost`，阶段/项目保持 running 不被覆盖。
17. runner 内嵌套调用 `enqueueStage` 返回 duplicate 不产生死锁；其他阶段抛 `ACTIVE_STAGE_CONFLICT`。
18. 畸形 outcome 映射 `invalid_stage_outcome`；`AgentRunnerError` 敏感文本经 `redactBridgeText` 脱敏，任务/事件不含密钥。
19. 非法入队请求返回明确错误码。

## 全量验证

```bash
pnpm typecheck
# exit 0

pnpm test
# exit 0；Test Files 102 passed | 1 skipped (103)
# Tests 1005 passed | 2 skipped (1007)；Duration 143.71s

pnpm build
# exit 0；typecheck + preview + plugin 构建完成
# ESM（28 files，1652.37 kB；lib/index.js 1519.64 kB）
# CJS（lib/client.js 10620.80 kB）
```

## UI 浏览器检查

使用本地构建预览（`vite preview`）与本机无头 Chromium 通过 CDP 检查真实 DOM 与布局：

- 1280×774：创作记录 → 生成记录类型筛选含“全部/文字/图片/视频/语音/漫画/公众号/视频工坊”，单行无横向溢出；点击“视频工坊”后 `data-active="true"`；页面无横向滚动。
- 390×844 窄屏：类型筛选自动换为 2 行，元素可见，`scrollWidth == clientWidth`，无横向滚动。
- 模拟 `prefers-reduced-motion: reduce`：页面正常渲染，无溢出。
- 数据分析页（离线空数据）：标题、4 个指标卡与 8 个图表区块渲染正常，1280 与 390 宽度均无横向滚动。

## 限制与说明

- 浏览器检查使用离线空数据预览，未在浏览器中接入真实 Host 数据核对 7 类生成分布柱状标签与工坊任务终态按钮；两者由组件类型检查、构建及队列/端到端测试覆盖，后续原生 UI 任务接入真实项目工作流时补充实测。
- 阶段队列当前绑定 `UnavailableAgentRunner`：真实 Agent Runner 执行由后续 T16+ 接入；在接入前入队任务会明确以 `AGENT_UNAVAILABLE` 失败，不伪造进度或产物。
- 未做 git commit / push；未发布正式版本；未调用付费 API。
