# T36 LLM 后端与 Agent 适配 — 实施与验证记录

## 实施摘要

- 文本步骤适配器 `src/host/openmontage/OpenMontageLlmAdapter.ts`：
  - 复用现有 `SettingsRepository.getTextGenConfig()` / `setTextGenConfig()` 持久化的 `provider/model` 配置与 Harness `LlmService`（`listProviders`、`listModels`、`prepareCall`），通过 `providerRouteOf` 匹配路由，不新增独立密钥存储。
  - 能力声明保持保守：现有 `LlmService` 无工具调用 API，因此固定标注 `mode: 'text-only'`、`supportsToolCalling: false`、`agentic: false`、`stageCapability: 'text-step'`，不会把文本模型标成全自动 Agent。
  - 预检 `probe()` 校验路由存在及模型存在于路由可用列表；provider/model 配置变化时重新预检并生成 `initial_probe` / `model_switch_reprobe` 决策记录（内存、JSONL 与 `llm.decision` 遥测）；`refreshIfConfigChanged()` 供模型配置保存路由调用。
  - `completeText()` 实现上下文安全上限前置拒绝（超限时零 provider 调用）、系统与用户消息透传、取消（`AbortSignal` → `LLM_CANCELLED` 不重试）、超时（`LLM_TIMEOUT` 可重试）、可重试供应商错误退避重试、最终错误脱敏；累计 `inputTokens` / `outputTokens` / `cacheReadTokens` / `cacheWriteTokens` 及调用次数，输出 `llm.usage` 遥测与 usage JSONL。
  - `completeJson()` 解析代码块/纯 JSON，校验结构失败时附带修复上下文重试，耗尽后抛出 `LLM_STRUCTURED_OUTPUT_INVALID`；聚合多轮 token 用量。
  - 脱敏改为结构化处理：仅对字符串与非 `sessionId` 的敏感键名脱敏，避免数字型 token 统计被文本正则误伤；密钥、Bearer 令牌与环境中的已知密钥值均不进入日志、遥测或错误消息。
- 已验证独立 Agent runner 适配 `src/host/openmontage/HarnessHeadlessAgentRunner.ts`：
  - 封装 T03 已验证的 Harness headless CLI 协议：`<exe> <lib/bin.js> --profile headless --json --permission-mode workspace-write --approval-policy never [- <prompt>]`，支持 `--session-id` 续跑参数与 `--version` 真实探测。
  - 使用 `createIsolatedAgentLaunch` / `buildIsolatedAgentEnv` 构建隔离环境（无 shell、不继承 API Key 等密钥；可使用项目工作区 `.pa-agent` 隔离目录或显式配置的独立 `DSH_HOME`）。支持 Electron `app.asar` 内入口路径校验（在普通 Node 环境下验证 `.asar` 归档存在且内部相对路径安全）。
  - 将 NDJSON `session` / `tool_call` / `tool_result` / `status(step_end usage)` / `text` / `final` 事件转为脱敏 `BridgeEvent`（`agent.session`、`agent.tool_call`、`agent.tool_result`、`agent.usage`、`agent.text`、`agent.final`、`agent.completed`、`agent.retry`），并汇总输入/输出/缓存 token。
  - 阶段工作区可配置只读参考输入暂存：从引擎仓库校验后复制 `AGENT_GUIDE.md`、`PROJECT_CONTEXT.md`、`pipeline_defs/<pipeline>.yaml`、阶段 skill 与 `schemas/artifacts`、`schemas/pipelines` JSON 到 `.pa-agent/inputs/`，拒绝符号链接/越界/超大文件。
  - 超时与取消通过 `terminateProcessTree` 终止进程树；仅当失败/超时前工具调用数为 0 时才安全重试（已发生工具调用的阶段不会盲目重放）；阶段结束校验工作区 `checkpoint_<stage>.json`（版本、项目 ID、阶段、流水线、artifacts 对象、completed/awaiting_approval 状态、普通文件与真实路径边界），缺失或非法时明确失败而不是伪造成功。
- Host 接线：
  - 修改 `src/host/index.ts`：新增可选配置 `openmontageAgentRunner` / `openmontageAgentExecutable` / `openmontageAgentEntry` / `openmontageAgentDshHome` / `openmontageLlm`；默认阶段队列 runner 由 `UnavailableAgentRunner` 改为已配置的 `HarnessHeadlessAgentRunner`（默认取 Harness 安装资源内 headless 入口与隔离项目工作区，支持显式覆盖）；创建默认 `OpenMontageLlmAdapter`，决策与用量 JSONL 位于私有数据目录 `openmontage/llm-decisions.jsonl`、`openmontage/llm-usage.jsonl`；EngineManager 同步接收 Agent 可执行文件/入口覆盖。
  - 修改 `src/host/api/routes/shared.ts`：`ApiDeps` 增加 `openmontageLlm`。
  - 修改 `src/host/api/routes/generation.ts`：`PUT /api/paipiange.textgen.config` 保存模型配置后最佳努力调用 `openmontageLlm.refreshIfConfigChanged()`，配置切换触发重新预检与决策记录，且不影响配置保存本身。
- 测试：
  - 新增 `src/host/openmontage/OpenMontageLlmAdapter.test.ts`（7 tests）：覆盖路由/模型预检与 text-only 能力分类、配置未变缓存、模型切换重预检与决策记录（内存 + JSONL 无密钥）、缺失路由/模型/llm 诚实不可用且零调用、文本步骤 token（含缓存）遥测与用量日志、上下文超限零调用拒绝、结构化 JSON 解析/校验重试/耗尽、取消/超时/429 重试与 503 错误脱敏。
  - 新增 `src/host/openmontage/HarnessHeadlessAgentRunner.test.ts`（7 tests）：以真实子进程 Node fake headless CLI 覆盖真实 NDJSON 工具循环与事件脱敏、隔离环境不透传密钥及 `.pa-agent` DSH 隔离、`.pa-agent/inputs` 参考文件暂存、无工具调用失败重试与已调用工具失败不重试、超时/取消进程树终止与子进程标记不落盘、缺失/非法/错阶段/无版本检查点拒绝、`awaiting_approval` 映射与非法输入/缺少上下文/工作区不存在拒绝、真实 `--version` 探测成功/失败/未配置。
  - 文档：新增 `docs/openmontage/evidence/T36/COMMANDS.md`；更新 `docs/openmontage/PROGRESS.md`；`IMPLEMENTATION.md` 仅将 T36 复选框 `[ ]` 改为 `[x]`。

## 真实 CLI 探测与真实工具循环说明

- 使用本机实际安装的 Harness 可执行文件与 `resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js`（脱敏占位路径）通过 `HarnessHeadlessAgentRunner.probe()` 与隔离环境执行 `--version` 探测：`{"available":true,"reason":"Harness headless CLI 0.3.0-rc.2 可用"}`，退出码 0（临时验收测试运行后已删除；未传入任何用户路径或密钥入库）。
- 过程中发现普通 Node 环境下无法直接 `lstat` `app.asar` 内条目，已补充 `.asar` 归档 + 安全内部相对路径校验，随后真实 CLI 探测通过；Electron 生产环境仍优先使用真实文件校验。
- 真实阶段工具循环：沿用并清晰引用 T03 已完成的真实 Harness headless CLI 阶段循环验收（真实 `research_brief` 阶段 8 次 read/write/glob 工具调用、真实 schema 校验通过、工作区越界写拒绝、超时/取消终止子进程）。T36 没有再次运行付费模型阶段循环，以避免未经授权的付费调用，并遵守隔离环境不透传供应商密钥的规则；新 `HarnessHeadlessAgentRunner` 的协议解析、事件、重试、取消/超时、检查点与暂存输入通过真实子进程 fake headless CLI 集成测试验证。
- 生产配置真实阶段循环需要显式提供已配置模型凭据的独立 DSH home（`openmontageAgentDshHome`）或宿主后续安全注入机制；插件不会自动读取或传递用户 API Key 环境变量。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- 聚焦测试：
  - `pnpm vitest run src/host/openmontage/HarnessHeadlessAgentRunner.test.ts src/host/openmontage/OpenMontageLlmAdapter.test.ts --maxWorkers 2 --retry 0 --reporter=dot`：2 files / 14 tests passed，退出码 0。
  - `pnpm vitest run src/host/openmontage/HarnessHeadlessAgentRunner.test.ts src/host/openmontage/OpenMontageLlmAdapter.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts src/host/openmontage/OpenMontageSecurity.test.ts --maxWorkers 2 --retry 0 --reporter=dot`：4 files / 53 tests passed，退出码 0。
- 回归测试：`pnpm vitest run src/host/muse src/host/openmontage --maxWorkers 2 --retry 0 --reporter=dot`：31 files / 296 tests passed，1 skipped；1 个既有 `OpenMontageInstaller.test.ts > rejects a checksum mismatch, cleans staging, and allows a later clean reinstall` 在并行重负载下超时失败；隔离复跑 `pnpm vitest run src/host/openmontage/OpenMontageInstaller.test.ts -t "rejects a checksum mismatch" --maxWorkers 1 --retry 0 --reporter=verbose`：1 passed（14.4s），与 T36 改动无关。
- 真实验收（临时测试，运行后已删除）：真实安装 Harness CLI `--version` 探测 1 passed（约 0.2s），输出见上。
- `pnpm build`：退出码 0；Vite 与 tsdown 构建成功（ESM 28 files、`lib/client.js`）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物 SHA-256 一致：`lib/index.js` 为 `abd16b48bd0d02018977c2cdfec134ce7cb544b33ef8db8ba0d1fa298fb6ff1c`，`lib/client.js` 为 `6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`（T36 只改 Host，客户端 bundle 未变）；已重启本机 dsh 并确认 5 个进程运行中。

## 费用与远端任务记录

- T36 验收期间未调用任何付费 LLM/API，未发起远端模型请求；真实 Harness CLI 探测仅执行本地 `--version`。
- 未做 git commit / push，未发布正式版本。

## 已知限制与后续事项

- Harness `LlmService` 无工具调用接口：文本适配器只服务有界文本/结构化步骤，不是全自动阶段 Agent；完整阶段工具循环由独立 headless Agent runner 承担。
- headless runner 默认使用隔离的无凭据环境；要完成真实模型的阶段工具循环，需要显式配置带模型配置的独立 `DSH_HOME`（`openmontageAgentDshHome`），不会自动借用用户主目录凭据。
- 上下文上限当前以本地估算 `maxContextTokens`（默认 16000）作为前置保护；真实模型上下文上限与更精细结构化 schema 校验留待后续需求。
- 模型切换的重新预检目前由 `PUT /api/paipiange.textgen.config` 路由触发并写决策记录；若从其他入口直接写配置，需要调用 `refreshIfConfigChanged()` 再执行文本步骤（`completeText()` 也会在步骤前检测配置变化强制刷新）。
- T37（ComfyUI 图片/视频与资源调度）尚未开始。
