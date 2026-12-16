# T16 项目创建与 Agent 上下文 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/ProjectWorkspace.ts`：
  - `ProjectWorkspaceService` 负责真实上游项目目录的创建、同步、读取与安全校验；`syncProject` 校验项目 ID（拒绝路径穿越、Windows 保留名、尾随点、非法字符），对项目根、`project.json`、`project_context.json` 及标准布局子目录执行路径包含、符号链接与文件类型检查。
  - 生产默认 `UpstreamPythonProjectInitializer` 使用与引擎隔离的 Python（`spawn(..., shell: false, windowsHide: true)`）执行固定脚本 `from lib.checkpoint import init_project`，仅通过最小白名单 env 传入项目根与参数，20 秒超时后按进程树终止；标准输出以 `__PAIPIANGE_PROJECT_INIT__` 标记解析结果，错误信息脱敏。
  - 创建时生成上游真实目录布局（`artifacts`、`assets/images`、`assets/video`、`assets/audio`、`assets/music`、`renders`）与 `project.json`；已存在项目只更新 marker/context，不重跑上游初始化器；布局缺失时重建；损坏的 `project.json` 先备份为 `project.json.corrupt-<stamp>` 再重建并保留原 `created_at`。
  - 写入 `project.json`（`version`、`created_at`、`project_id`、`title`、`pipeline_type`、`engine_commit`、`workspace_version`、`manifest_hash`、`manifest_version`、`project_revision`、`language`、`target_duration_seconds`、`aspect_ratio`、`fps`）与 `project_context.json`（含 `brief{title,topic,user_brief}`、`source_asset_ids`、`provider_preferences`、`budget`、`security_boundary=AGENT_SECURITY_BOUNDARY`、语言/时长/画幅/fps 等）。
  - 提供 `readProject`、`discardNewProject`（仅用于 DB 写入失败后的新建目录补偿清理）及稳定错误码 `PROJECT_ID_INVALID`、`WORKSPACE_UNAVAILABLE`、`WORKSPACE_PATH_UNSAFE`、`WORKSPACE_CORRUPT_BACKUP_FAILED`、`WORKSPACE_INIT_FAILED`、`WORKSPACE_MARKER_INVALID`、`WORKSPACE_CONTEXT_INVALID`。
- 新增 `src/host/openmontage/StageContext.ts`：
  - `StageContextBuilder.buildStageContext(project, stageKey)` 先同步工作区，再加载指定 pipeline manifest，只读取该阶段 manifest 指定的单个上游 skill 文件；校验阶段键、skill 名称无 `./..`、路径必须在仓库 `skills/` 内（realpath 包含判断）、拒绝符号链接、大小上限 256KB、非空、`assertPromptSafe`，并计算 SHA-256。
  - 构造阶段 Agent 上下文（projectId/title/pipeline/stage/revision/语言/目标时长/画幅/fps/brief/用户 brief/许可 sourceAssetIds/providerPreferences/budget/skill 内容与哈希）与受保护 prompt（包含 `AGENT_SECURITY_BOUNDARY`、用户 brief、许可素材 ID、provider preferences、stage skill 相对路径），使用 `buildGuardedAgentPrompt` 并收集环境密钥值防泄漏；不加载无关 skill。
  - 稳定错误码：`STAGE_KEY_INVALID`、`STAGE_NOT_FOUND_IN_MANIFEST`、`STAGE_SKILL_INVALID`、`STAGE_SKILL_MISSING`。
- 修改 `src/host/openmontage/OpenMontageStageQueue.ts`、`src/host/openmontage/AgentRunner.ts`：
  - 队列支持注入 `contextProvider`；在 `runner.probe()` 成功后为当前阶段构建 `StageAgentContext` 并作为 `StageRunInput.context` 传给 runner；`StageContextError` 映射为 failed 结果（保留错误码/可重试性并脱敏）。
- 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - `createProject`/`updateProject` 改为异步，先通过 `workspace.syncProject` 同步真实上游项目，再在同一 DB 事务中写入项目与事件；DB 失败时 best-effort `discardNewProject` 清理新目录；创建时从真实 manifest 读取 `manifestHash` 与 `manifestVersion`。
  - `updateProject` 在修改标题/settings 时同步 marker/context 与 revision。
  - Host 启动时按功能开关创建 `ProjectWorkspaceService` 与 `StageContextBuilder`，注入 API 路由与阶段队列；`agentProbe` 通过闭包引用已创建的阶段队列。
  - 工作区错误映射：`PROJECT_ID_INVALID`→422 `VALIDATION_ERROR`；`WORKSPACE_PATH_UNSAFE`→403 `FORBIDDEN`；`WORKSPACE_UNAVAILABLE`→503 `ENGINE_MISSING`；其余→503 `CAPABILITY_UNAVAILABLE` 且 `details.reason` 携带原始错误码。
- 新增 `src/host/openmontage/ProjectWorkspace.fixtures.ts`（合成测试初始化器，供自动化测试使用）；新增 `src/host/openmontage/ProjectWorkspace.test.ts`、`StageContext.test.ts`；扩展 `OpenMontageStageQueue.test.ts`、`HostApi.e2e.test.ts`（T16 集成用例）。

## 真实上游结果（脱敏）

已安装真实引擎（commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`）的隔离 Python 真实执行 `lib.checkpoint.init_project`：

- 生成真实项目目录与 `project.json`，含 `version: "1.0"`、`created_at` ISO 时间、`project_id`、`title`（中文标题）、`pipeline_type: "animated-explainer"`、`workspace_version: "1.0"`、`language: "zh-CN"`、`target_duration_seconds: 30`、`aspect_ratio: "16:9"`、`fps: 24`、`project_revision: 1`。
- 标准布局目录 `artifacts`、`assets/images`、`assets/video`、`assets/audio`、`assets/music`、`renders` 均真实存在。
- 二次同步同一项目不重复执行初始化器，保留原始 `created_at`，更新标题/revision/context；`project_context.json` 保留中文 brief、许可素材 ID 与安全边界。
- 真实清单阶段 skill：`animated-explainer` 的 `research` 阶段只加载 `skills/pipelines/explainer/research-director.md`，内容与 SHA-256 和磁盘文件一致；prompt 中包含安全边界、中文 brief、许可素材 ID、provider preferences 与 skill 相对路径。
- 测试 fixture 均为虚构合成内容，不读取真实 `.env`、不泄露本机路径或密钥。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/ProjectWorkspace.test.ts --reporter=verbose`：`1 file / 7 tests passed`（含真实上游 `init_project` 用例耗时约 0.5s）。
- `pnpm test -- src/host/openmontage/StageContext.test.ts --reporter=verbose`：`1 file / 5 tests passed`（含真实上游 skill 加载用例）。
- `pnpm test -- src/host/openmontage/OpenMontageStageQueue.test.ts --reporter=dot`：`1 file / 21 tests passed`（新增 context 注入与 `StageContextError` 失败映射用例）。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`：`1 file / 6 tests passed`（新增 T16 创建/更新/隔离/重建/失败补偿集成用例）。
- `pnpm test -- src/host/openmontage --reporter=dot`：`Test Files 10 passed | 1 skipped (11)`，`Tests 105 passed | 1 skipped (106)`，耗时 130.51s。
- `pnpm test -- --reporter=dot`：退出码 0；`Test Files 108 passed | 1 skipped (109)`，`Tests 1061 passed | 2 skipped (1063)`，耗时 144.61s。
- `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，1823.22 kB）与 CJS（`lib/client.js`，10620.80 kB）构建完成。
- 证据文件敏感词扫描：未发现用户名、本机绝对路径、真实密钥或凭证。

## 测试覆盖

- 项目初始化与同步：真实 `project.json` 与 `project_context.json` 字段（brief、许可素材、provider preferences、budget、语言/时长/画幅/fps、安全边界）；中英文标题；同名项目按 project ID 隔离；revision/settings 更新不重跑初始化器；布局缺失重建且保留 `created_at`；损坏 marker 备份后重建；非法 project ID、未配置工作区根、初始化失败错误码；补偿清理仅删除新建项目目录；真实上游 `init_project`。
- 阶段上下文：按阶段读取单一上游 skill 内容与 SHA-256，断言不加载无关/越界 skill；无 skill 阶段返回 null 且按阶段选 skill；非法 stageKey、未知阶段、路径穿越 skill、缺失 skill 稳定错误码；损坏工作区自动重建后构建上下文；真实上游 `animated-explainer` 阶段 skill 验证。
- 阶段队列：构建的上下文传给 `AgentRunner`；构造上下文发生 `StageContextError` 时不调用 runner，任务与阶段记录一致的失败错误码；既有 lease、暂停/取消/恢复/审批等回归保持通过。
- Host API 集成：创建项目同步真实 workspace 且 DB 项目 ID 与 marker `project_id` 一致；detail 返回 `paidCalls: false` 且无 stages/costs/runs（不自动扣费）；同名/英文项目隔离；PATCH 同步 marker/context 且不重跑初始化器；损坏 marker 后 PATCH 备份重建；初始化失败返回 503 `CAPABILITY_UNAVAILABLE`、`details.reason = WORKSPACE_INIT_FAILED`，不泄露工作区路径、不遗留 DB 项目或新目录。

## 已知限制

- 工作区初始化依赖隔离 Python 与真实上游引擎；普通测试通过合成初始化器覆盖逻辑，真实上游路径用例在已安装引擎存在时执行、不存在时自动跳过。
- 当前只创建/同步项目上下文并把阶段上下文传入 `StageRunInput.context`；真实 LLM/Agent 阶段产出（research/proposal 等）与 schema 校验由 T17+ 继续实现。
- 未调用任何付费 API、未发布正式版本；未做 git commit / push。
