# T15 动态 manifest 与能力预检 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/PipelineService.ts`：
  - 从真实引擎仓库 `pipeline_defs/*.yaml` 读取 manifest，校验 `schemas/pipelines/pipeline_manifest.schema.json` 存在且 `$id` 兼容，执行本地 JSON Schema 校验（`oneOf`、类型、枚举、正则、范围、数组长度、`required`、`properties`、`additionalProperties`），再检查文件名与 `manifest.name` 一致、版本格式及支持主版本 0/1/2，返回原始 YAML 字节的 SHA-256 `manifestHash`。
  - 将 manifest 规范化输出：阶段顺序、子阶段、必需/可选工具、可用工具、检查点/人工审批、产物与验收标准；对每个流水线计算阶段 `missingRequiredTools`、`capabilityGaps`、`optionalGaps`、`disabledReasons`、`available`、渲染器可用列表与引擎/Agent 状态。
  - 新增 `UpstreamCapabilityProbe`：先调用 `EngineManager.diagnose()`，再以最小化隔离环境运行固定 Python 脚本（`registry.discover()` 后按 manifest 引用的工具集合 + 渲染依赖工具并行 `ThreadPoolExecutor(max_workers=8)` 查询真实状态，`video_compose.get_info()` 提供 `render_engines`，`hyperframes_compose.get_info()` 提供运行时警告），输出脱敏截断；不调用全量 `support_envelope()` / `provider_menu_summary()`（实测约 60.7s，会超过 25s 超时），改为定向并行探测（本机实测约 5.3s）。
  - 能力快照带 TTL 60s 缓存与并发探测合并；`refresh` 强制刷新；`getPipeline` / `listPipelines` 返回 `capabilitySource`、`capabilityGeneratedAt`、`capabilityCached`、`capabilitySummary`、`runtimeWarnings`、`paidCalls: false`。
  - 无效 manifest（缺文件、路径穿越名、YAML 错误、schema/版本不兼容）逐个标记 `valid: false` 与诊断原因，不虚构流水线。
- 修改 `src/host/openmontage/OpenMontageApiService.ts`：
  - 新增 `getPipeline(name, { refresh })` 与 `requireExecutionPreflight(pipelineName, stageKey)`；`createProject` 记录真实 `manifestHash`；`run`、`resume`、`retry` 在入队前强制刷新能力预检，能力缺口/Agent 不可用/渲染依赖缺失时返回 503 `CAPABILITY_UNAVAILABLE` 与完整 `details` 诊断，不修改项目/阶段状态。
  - `getCapabilities` 合并真实能力快照、引擎/渲染器/Agent 状态与 `capabilitySummary`、`tools`、`runtimeWarnings`；`listPipelines` 返回真实预检列表。
  - 错误映射：未知/非法流水线 404/422，缺失参数 422，`details` 透传至错误响应。
  - 新增异步幂等执行包装 `runIdempotentAsync`，保证带 preflight 的 run/resume/retry 幂等语义与错误处理一致。
- 修改 `src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - 注册 `GET /api/paipiange.openmontage.pipeline?name=...`；`.pipelines`、`.pipeline` 支持 `refresh=1|true`；`failurePayload` 透传 `details`；运行时创建并注入 `PipelineService`（可通过 `openmontageCapabilityProbe` 注入测试探测）。
- 新增 `src/host/openmontage/PipelineService.test.ts`（8 个测试，含真实已安装上游 manifest 用例）；扩展 `src/host/openmontage/HostApi.e2e.test.ts`（T15 集成测试覆盖真实 manifest 预检、能力缓存、run/resume/retry 阻断与刷新、未知流水线创建诊断）。
- `package.json` / `pnpm-lock.yaml`：新增 `yaml@^2.6.0` 依赖（已解析 2.9.1）。

## 真实上游预检结果（脱敏）

来源：本机已安装真实引擎仓库（commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`）的 `animated-explainer.yaml`。

- `capabilitySource`: `upstream-registry`；`engineReady: true`；`renderReady: true`；耗时约 5.3s（测试内）。
- `agent`: `{ available: false, reason: "未检测到 Harness headless CLI：缺少 resourcesPath 与显式 Agent 入口配置" }`（普通测试进程未注入 Harness 运行时入口；真实运行时由 `OpenMontageStageQueue.probeRunner()` 覆盖）。
- 渲染器：`ffmpeg: true`、`remotion: true`、`hyperframes: true`，`renderers.available: ["ffmpeg","remotion","hyperframes"]`。
- manifest 识别：8 个阶段 `research → proposal → script → scene_plan → assets → edit → compose → publish`；`proposal` 下识别 `sample` 子阶段；`requiredTools: ["audio_mixer","image_selector","tts_selector","video_compose"]`；`optionalTools: ["code_snippet","diagram_gen","math_animate","music_gen","video_selector","video_stitch"]`；`manifestHash` 为 64 位 SHA-256。
- 真实工具状态（引用工具 41 个）：`tts_selector`、`image_selector` 为 `unavailable`（provider: selector），`audio_mixer`、`video_compose`、`video_stitch`、`hyperframes_compose`、`scene_detect`、`frame_sampler` 等为 `available`，`corpus_builder`/`diagram_gen` 为 `degraded`。
- 能力缺口：`image_selector`（阶段 `assets`，unavailable）、`tts_selector`（阶段 `assets`，unavailable）；可选缺口：`math_animate`、`music_gen`、`video_selector`、`code_snippet`、`diagram_gen`、`video_stitch` 中不可用项（如实返回状态）。
- `available: false`；`disabledReasons` 包含 Agent 不可用、缺少必需工具 `image_selector`、缺少必需工具 `tts_selector`；预检不会虚构可用能力。
- 能力汇总：16 个 capability 分组（仅基于本次引用工具集合聚合，selector provider 遵循上游规则不计入 provider 列表）。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/PipelineService.test.ts --reporter=verbose`：`1 file / 8 tests passed`；其中真实已安装上游用例耗时 5.35s，断言 `capabilitySource === 'upstream-registry'`、`engineReady === true`、阶段/工具/渲染器/缺口与禁用理由一致。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=verbose`：`1 file / 5 tests passed`（T15 新增用例覆盖 `.pipelines`、`.capabilities`、`.pipeline` 参数校验、run/resume/retry 预检刷新与 503 诊断、缓存命中与 `refresh=1`、未知流水线 422 `PIPELINE_NOT_FOUND`）。
- `pnpm test -- src/host/openmontage --reporter=dot`：`Test Files 8 passed | 1 skipped (9)`，`Tests 90 passed | 1 skipped (91)`。
- `pnpm test -- --reporter=dot`：退出码 0；`Test Files 106 passed | 1 skipped (107)`，`Tests 1046 passed | 2 skipped (1048)`，耗时 89.40s。
- `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，1780.03 kB）与 CJS（client.js，10620.80 kB）完成。
- 证据文件敏感词扫描：未发现用户名、本机绝对路径、真实密钥或凭证（测试 fixture 均为虚构合成内容）。

## 测试覆盖

- Manifest 解析与校验：正确识别 `animated-explainer` 类 8 阶段 manifest（阶段顺序、子阶段、工具排序、hash、缓存命中）；错误 manifest 表驱动覆盖文件名不一致、缺 stages、额外字段、版本不受支持、版本格式非法、category 非法、stage 类型错误、空 stages、playbooks 类型错误、YAML 损坏、缺失文件、`../escape` 路径穿越；缺 schema 与缺仓库返回明确不可用原因。
- 能力诊断：缺 TTS/生图/Agent 时逐个给出 `capabilityGaps`（精确到阶段）与 `disabledReasons`，可选缺口单独归类；引擎/probe/渲染器不可用时阻止流水线可用；缓存合并并发探测、TTL 过期与强制刷新后缺口变化只在新快照生效。
- Host API 集成：真实 manifest 预检列表、能力缓存元数据、单流水线详情与参数校验；能力缺失时 run/resume/retry 均返回 503 且项目/阶段状态不变；切换探测为可用后 run 刷新缓存成功入队；只读接口始终 `paidCalls: false`。
- 真实上游：在已安装引擎仓库存在时执行真实探测与预检验证（不存在时自动跳过，不在仓库内写入上游文件）。

## 已知限制

- 真实能力探测仅查询 manifest 引用工具与渲染依赖工具集合，`capabilitySummary` 是该集合的聚合结果，不是全量 166 个工具的菜单（全量上游聚合实测约 60s，不适合请求路径）。
- 普通 Node 测试进程没有 Harness `resourcesPath`/Agent 入口，真实预检的 `agent.available` 为 false；连接 Harness 运行时后由 `OpenMontageStageQueue.probeRunner()` 提供真实可用性。
- 当前机器 `tts_selector` / `image_selector` 尚未配置可用 provider，因此 `animated-explainer` 预检如实标记 `available: false` 并阻止运行，符合验收要求；未调用任何付费 API。
- 未做 git commit / push；未发布正式版本。
