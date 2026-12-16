# T20 AI 分镜与视觉规划 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/ScenePlan.fixtures.ts`：自写合成 `scene-plan-demo` manifest（research → proposal → script → scene_plan → assets 阶段）与合成 `scene_plan` schema，不复制上游 AGPL 内容；资产工具声明包含 `tts_selector`、`image_selector`、`video_selector`、`diagram_gen`、`code_snippet`、`music_gen`、`math_animate`。
- 新增 `src/host/openmontage/ScenePlan.ts`：
  - 基于最近已批准且未过期的 `script`、已批准 `proposal` 与能力预检快照离线生成 `scene_plan`（`generationMode: offline-grounded-approved-script`），不联网、零付费调用。
  - 将剧本各 section 的 cue 映射到 Remotion/HyperFrames 画幅模板，输出稳定镜头 ID（`scene-1..`）、`script_section_id`、连续时间轴（从 0 覆盖至剧本总时长，无空档/越界）、画幅（`framing` 含目标宽高比）、转场、`shot_language`（景别/运镜/焦距/布光/景深/色温）、`shot_intent`、`narrative_role`、`information_role`、`hero_moment`、`texture_keywords`、角色动作与材质资产引用。
  - `required_assets` 仅绑定当前能力快照可用工具，写入对应 `tool` 与 `provider`（`render_runtime` 伪 provider 映射到已选渲染路径，如 `hyperframes`）；禁用工具/未知素材类型/工具与 provider 不匹配均拒绝，不生成指向未配置 provider 或未知素材引用的分镜。
  - 支持配置化 `characterReferences`：必要时生成 `character_scene` 与角色动作，并在 `required_assets` 中写入 `character_reference`（`source: provided`，绑定可用渲染工具/provider）。
  - 视觉多样性检查：与上游规则对齐，校验镜头类型数量与不连续重复（不得连续 3 个同类型）、景别均匀度、hero moment 数量、场景多样性等，违反时 `SCENE_PLAN_VARIETY_INSUFFICIENT`。
  - 严格校验：按真实 `schemas/artifacts/scene_plan.schema.json` 做 JSON Schema 校验；结构/质量（必填 `required_assets`、section 映射、文本镜头不得带角色动作等）、时间轴连续性、未知引用与 provider 可用性；异常输出不写入新 revision、不推进项目。
  - 版本化读写：产物写入 `artifacts/scene_plan.r<N>.json`（临时文件 + rename），记录 SHA-256 与 metadata（生成模式、审批状态、目标时长/比例/fps、schema 哈希、可用资产 provider、角色引用等）；读取校验路径安全、非符号链接、大小、SHA-256 与 JSON，并支持按产物 ID / 最新版本 / 单镜头 `sceneId` 查询（未知镜头报 `SCENE_PLAN_UNKNOWN_REFERENCE`）。
  - 逐镜头审核与审批：`revise` 仅允许最新 revision（过期/旧版 `REVISION_CONFLICT`），保留旧文件/记录，生成 pending 新 revision 并保留用户编辑编辑说明；`resolveApprovalContext` 校验已批准状态、输入哈希与能力快照（设置/能力变化报 `SCENE_PLAN_STALE`）；`finalizeApproval` 校验 `artifactHash`/`budgetHash`（不符 `APPROVAL_HASH_MISMATCH`）与项目 revision，生成 `approved-scene-plan` 新 revision、写入审批记录、阶段 `approved`（含 checkpoint hash）、项目 `queued`；`rejectPlan` 写入驳回记录、阶段回 `pending`、项目回 `draft`。
  - 下游守卫：`assertStageAllowed` 在 `assets` 及之后阶段要求最新分镜文件有效、审批记录为 `approved` 且 `artifactHash` 匹配 `reviewedArtifactHash`、依赖输入未变化，否则报 `SCENE_PLAN_APPROVAL_REQUIRED`；编辑/驳回/输入变化后旧审批立即失效。
- 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - 新增 `GET/POST/PATCH /api/paipiange.openmontage.project.scene-plan?id=`（GET 支持 `artifactId`、`sceneId`；PATCH 需 `artifactId`）；生成/编辑支持幂等键、零付费响应、快照返回。
  - `approveProject`/`rejectProject` 接入 `scene_plan` 阶段由 `ScenePlanService` 处理；`runProject`/`retryProject`/`resumeProject` 增加分镜审批下游守卫；保留既有 `script` 等阶段审批行为不破坏原功能。
  - 错误映射：schema/质量/时间轴/多样性/未知引用/provider 不可用/审批参数错误均为 422；阻塞/待审批/产物无效/过期/哈希不符/版本冲突为 409；产物不存在 404；阶段/schema/写入/工作区/服务不可用 503。
  - Host 运行时装配可选 `openmontageScenePlan` 服务并默认启用（受 OpenMontage 特性开关控制）。
- 新增 `src/host/openmontage/ScenePlan.test.ts`（9 个用例，含真实上游引擎用例）；扩展 `src/host/openmontage/HostApi.e2e.test.ts`（新增 T20 Host API 集成用例）。

## 真实上游结果（脱敏）

已安装真实引擎（commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`，路径 `~/.dsh/paipiange/openmontage/engines/<commit>/repo`）的 `animated-explainer` manifest 与真实 `schemas/artifacts/scene_plan.schema.json` 被运行时读取并在真实引擎用例中校验：

- 使用真实本地 Windows SAPI 测量器生成并批准中文剧本后，离线 grounded 生成 `scene_plan` 并通过真实上游 schema 校验；产物类型 `scene_plan`、阶段 `scene_plan`，镜头数 ≥ 3，时间轴从 0 连续覆盖至剧本总时长，总时长与目标偏差在容差内。
- 产物 `metadata.schemaHashes.scene_plan` 为 64 位 SHA-256；资产工具/provider 均来自能力快照；`networkUsed: false`、`paidCalls: false`，审批状态 pending。
- 不读取真实引擎 `.env`；测试使用虚构合成主题与来源，产物写入临时目录。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/ScenePlan.test.ts --reporter=dot`：`1 file / 9 tests passed`（含真实上游 schema 与真实本地 TTS 流程用例，约 24s）。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts -t "generates, reads, edits and approves scene plans" --reporter=dot`：新增 T20 集成用例通过（1 passed / 9 skipped）。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`：`1 file / 10 tests passed`。
- `pnpm test -- --reporter=dot`：退出码 0；`Test Files 112 passed | 1 skipped (113)`，`Tests 1101 passed | 2 skipped (1103)`，耗时 144.59s。
- `pnpm build`：退出码 0；类型检查、Vite 预览构建（4697 modules，dist index js 约 9,061 kB）与 tsdown 插件构建（ESM `lib/index.js`、CJS `lib/client.js`）完成。
- 证据文件敏感词扫描：未发现用户名、本机绝对路径、真实密钥或凭证。

## 测试覆盖

- 生成与读取：未批准/未生成剧本、缺少 `scene_plan` 阶段或 schema 时拒绝（`SCENE_PLAN_BLOCKED`/`SCENE_PLAN_SCHEMA_UNAVAILABLE`/`SCENE_PLAN_STAGE_UNAVAILABLE`）；生成 schema-valid contiguous pending 分镜，镜头 ID 唯一稳定、覆盖全部 script section、至少 3 种镜头类型且无连续 3 个同类型、hero moment 唯一、时长在目标 ±10% 内、字段完整；按最新/ID/sceneId 读取（返回镜头索引与总数）；未知镜头报 `SCENE_PLAN_UNKNOWN_REFERENCE`；文件篡改读取报 `SCENE_PLAN_ARTIFACT_INVALID`。
- Provider 与素材引用：禁用部分资产工具时生成结果绝不引用不可用工具/provider，重复校验无违规；编辑出不可用工具/provider 报 `SCENE_PLAN_PROVIDER_UNAVAILABLE` 且不落库。
- 审批与失效：错误 `artifactHash`/`budgetHash` 报 `APPROVAL_HASH_MISMATCH`（含字段详情）、过期 revision 报 `REVISION_CONFLICT` 且不写产物/审批；审批生成新 revision、写入审批记录、阶段 `approved` 与 checkpoint、项目 `queued`；重复解析审批上下文被拒 `SCENE_PLAN_APPROVAL_INVALID`；编辑生成 pending revision 保留旧文件/记录与用户 metadata，编辑后审批守卫阻止；驳回后项目 `draft`、阶段 `pending`、读取 `approvalStatus = rejected`，不能直接重批。
- 异常输出：schema 版本/额外属性报 `SCENE_PLAN_SCHEMA_INVALID`；缺 `required_assets`、缺 section 映射、文本镜头带角色动作报 `SCENE_PLAN_QUALITY_INSUFFICIENT`；未知资产类型/未知工具/未知角色引用报 `SCENE_PLAN_UNKNOWN_REFERENCE`；工具/provider 不匹配报 `SCENE_PLAN_PROVIDER_UNAVAILABLE`；时间轴空档/越界报 `SCENE_PLAN_TIMELINE_INVALID`；类型单一/连续同类型/景别单一/缺 hero moment 报 `SCENE_PLAN_VARIETY_INSUFFICIENT`；均不新增 artifact/approval、不推进项目、下游被守卫阻止。
- 过期输入：项目设置（主题）变化或能力快照 provider 变化后，审批/下游守卫报 `SCENE_PLAN_STALE` / `SCENE_PLAN_APPROVAL_REQUIRED`（reason `input_changed`），不写审批。
- 角色参考：配置 `characterReferences` 后首镜头为 `character_scene` 且含角色动作与 `character_reference` 资产（provider 合法、无多样性违规）；改为未知角色报 `SCENE_PLAN_UNKNOWN_REFERENCE`。
- Host API 集成：未认证 401；读取缺失 404；未批准剧本生成分镜 409 `SCENE_PLAN_BLOCKED`；研究→方案→剧本→分镜完整链路生成 201 零付费且幂等重试 `duplicate: true`；GET 最新/按 ID/按镜头；PATCH 修订生成 r2、过期 revision 409、错误 provider 422；审批哈希不符 409、审批成功 200 且生成 approved r3；下游 `assets` 阶段在分镜已批准后运行 202；第二项目未生成分镜/驳回分镜时运行下游 409 `SCENE_PLAN_APPROVAL_REQUIRED`（reason `scene_plan_missing` / `not_approved`）。

## 已知限制

- 分镜生成走离线确定性 grounded 路径（基于已批准剧本、方案与能力快照的模板映射），不调用 LLM 或联网；后续接入模型生成时保持同一 schema、时间轴/多样性/引用/provider 校验与审批哈希约束。
- 可用资产工具与 provider 以审批快照为准；尚未配置 provider 的工具不会被分镜引用，实际素材生成与调用在 T21 实现。
- 角色参考来自项目设置中的配置；场景实质内容与镜头画面生成由后续素材/渲染任务实现。
- 当前通过 Host API 与持久化 artifact 提供分镜生成/读取/编辑/审批能力；时间轴式镜头审核前端在 M3（T29）接入。
- 真实上游验证用例仅在已安装引擎时执行，环境缺失时自动跳过；未调用任何付费 API、未发布正式版本；未做 git commit / push。
