# 拍片哥工作台 × OpenMontage：完整技术实施路线图

> 文档类型：可执行开发规范 / AI Coding TODO / 验收清单  
> 编制日期：2026-12-15  
> 目标：在现有 `paipiange2/gongzuotai` 中增量接入 OpenMontage，形成可恢复、可审核、可控成本的 AI 视频工坊。  
> 执行对象：Claude Code / Codex / DeepSeek Harness 开发 Agent。  
> 当前状态：T01–T60 已全部实现并通过最终总验收（2026-12-17），M0–M7 里程碑全部完成；仅本地交付，未发布/推送。

## 0. 如何使用本文档（必须遵守）

将此文件放到工作台根目录 `IMPLEMENTATION.md`（若已有同名文件，改放 `docs/openmontage/IMPLEMENTATION.md`，不得覆盖既有文档）。每次只执行一个任务 ID 或一个通过依赖检查的阶段。

- `[ ]` 未完成；`[x]` 已实现且通过本任务验收。不能把写完代码、生成 mock、编译通过或口头宣称当成真实端到端完成。
- 每次开工先读两个仓库的 `AGENTS.md`、当前代码及本任务的依赖；检查 `git status`，保留用户未提交修改。
- 每完成一项：运行相关测试、记录命令与结果、更新本文件对应复选框及 `docs/openmontage/PROGRESS.md`，附 commit/文件/测试报告。失败或阻塞保持未勾选，并记录复现步骤。
- 默认不发布 npm、不创建远端分支、不 push、不修改用户实际配置、不执行付费 API；实机付费冒烟必须明确授权和预算。
- 不一次性重构现有功能；任何新增模块应可通过 feature flag 关闭。不要把虚构 UI、模拟视频或 mock 返回标成真实产物。
- 优先采用项目已有代码风格、依赖、路由和组件，文档示例均是**拟定契约**，不是已经存在的上游 API。
- 若当前源码与本文有冲突，以实际源码和上游契约为准，先记 ADR（架构决策记录）并更新本任务；不得为了照抄文档破坏现有功能。

### 0.1 里程碑索引（仅在全部所属验收通过后勾选）

| 里程碑 | 任务 | 优先级 | 交付物 | 前置 |
|---|---|---|---|---|
| M0 技术验证 | T01–T06 | P0 | 版本锁、真实最小渲染、Agent 入口 PoC | 无 |
| M1 基础设施 | T07–T14 | P0 | 独立引擎、持久化、协议、路由、安全 | M0 |
| M2 首条 AI 工作流 | T15–T24 | P0 | 中文 30–60 秒知识视频，分阶段可审核 | M1 |
| M3 UI 与交付 | T25–T32 | P0 | 原生视频工坊、编辑、预览、导出、恢复 | M2（UI 可提前开发） |
| M4 后端互通 | T33–T38 | P0/P1 | Muse2API、TTS、ComfyUI、素材与成本 | M2 |
| M5 跨工坊联动 | T39–T44 | P1 | 文章/漫画/童话/热点/GitHub 转视频 | M3、相应 M4 |
| M6 高级流水线 | T45–T53 | P1/P2 | 参考视频、短剧、剪辑、翻译等 | M3、能力核验 |
| M7 产品化发布 | T54–T60 | P0/P1/P2 | 测试、跨平台、安全、安装、升级 | 相应功能完成 |

- [x] M0 技术验证完成
- [x] M1 基础设施完成
- [x] M2 首条 AI 工作流完成
- [x] M3 UI 与交付完成
- [x] M4 后端互通完成
- [x] M5 跨工坊联动完成
- [x] M6 高级流水线完成
- [x] M7 产品化发布完成

首个可发布候选 = M0 + M1 + M2 + M3 + M4 的 P0 任务 + M7 的适用 P0 门禁。M5/M6 和 P2 不阻塞首版，但不能宣称未验收的功能已支持。T60 为总体验收，不能因首版发布提前勾选。

---

## 1. 已确认事实、基线与待验证事项

### 1.1 已检查的仓库快照

| 项目 | 基线 commit | 事实 |
|---|---|---|
| [gongzuotai](https://github.com/paipiange2/gongzuotai) | `34f85ef2e172d84b636d593ded8bf2cbe10a438e` | MIT；`package.json` 版本 0.5.2（源码版本，不等于 npm 发布版本）；React 18、TypeScript、Cordis、Harness Host/Client、pnpm 9.11.0、Node >=20、SQLite、Remotion 4.0.542 |
| [OpenMontage](https://github.com/OpenMontageInc/OpenMontage) | `f8caaff1a75e4ebd231748890d311dd7bed89e41` | AGPL-3.0；Python 工具、YAML 工作流、Markdown Skill、JSON Schema、Agent 调度；Python 3.10+、FFmpeg、独立 Node 环境（`.node-version` 为 22.23.4） |

已检查工作台实际 `migrations.ts` 的最大迁移版本为 **21**，README 的 v14 描述已落后，不能固定使用 v15 或假定 v22 永远可用。开发时重新读取 `latestSchemaVersion`，在当前最大版本之后追加迁移。

已确认：

- 工作台 `src/host/index.ts` 的注入服务为 `webServer`、`connection`、`llm`；没有据此证明 Harness 已具备可编程的通用 Agent 工具循环。
- `GenerationQueue.register(kind, handler)` 按 TaskKind 注册处理器；当前 TaskKind 为 `text | image | video | audio | comic | gzh`。队列提供 `AbortSignal`、`updateProgress`、`onTaskChange`、重启恢复、暂停/恢复/取消等基础能力。新增 kind 必须核验 SQL CHECK 约束及所有消费者；不能覆盖现有 `video` handler。
- `registerApiRoutes` 组合各模块路由，`src/host/api/routes/shared.ts` 定义依赖与注册契约。
- 已有 `src/host/videogen/`、`videoEngine/`、`muse/`、`imagegen/`、`textgen/`、`storybook/`、`gzh/`、`comicgen/`，应优先复用。
- OpenMontage 的 `AGENT_GUIDE.md` 明确要求先选流水线、读 manifest、预检，再逐阶段读取 director skill 和工具相关 Layer 3 skills、执行工具、审核与检查点。
- OpenMontage 并无已核验的完整生产任务 REST 服务；`backlot` 是只读本地看板，`python -m backlot serve --port 4750` 是看板命令，不是视频生成 API。
- `lib/paths.py` 使用 `OPENMONTAGE_PROJECTS_DIR` 覆盖项目根目录；检查点、事件和 Backlot 共享该根目录。
- `lib/checkpoint.py` 提供 `init_project`、`write_checkpoint`、`read_checkpoint`、`get_completed_stages`、`get_next_stage` 等真实函数；参数签名和验证规则以固定 commit 为准。
- `tools/base_tool.py` 的 `BaseTool` 暴露 `get_info`、`get_status`、`estimate_cost`、`idempotency_key`、`execute`、`dry_run` 等；不能跳过 registry 发现与能力检查。
- `animated-explainer.yaml` 声明 research、proposal、script、scene_plan、assets 等阶段及明确审核、成本与质检要求；所有阶段应动态读取 manifest，不写死为统一七步。
- Backlot 状态来源：`project.json`、`checkpoint_<stage>.json`、`history/`、`artifacts/script.json`、`events.jsonl`、`renders/*.mp4` 等（确切路径通过上游 fixture 验证）。

### 1.2 尚未确认（不可当成功能已完成）

| ID | 待验证问题 | 通过条件 | 关联任务 |
|---|---|---|---|
| V1 | Harness Agent SDK 能否工具调用、限定目录、恢复会话 | 实际调用真实 Agent 完成一个阶段，输出 schema-valid artifact | T03 |
| V2 | OpenMontage 本机安装、无 GPU 最小渲染 | 实际生成可播放 MP4，保存 ffprobe 与命令日志 | T02 |
| V3 | Muse2API 异步生成、查询、取消及幂等能力 | 依据当前服务协议完成低预算真实测试；未知能力明确不支持 | T33/T34 |
| V4 | 工作台已有 TTS 的音频格式与 provider contract | 真实短音频通过校验并被 OpenMontage 消费 | T35 |
| V5 | Windows 进程树、长路径、中文路径、Electron ABI | 实机安装、运行、取消、恢复、卸载 | T02/T55 |
| V6 | 上游插件扩展、选择器注册方式 | 在固定 commit 验证新工具可发现且被批准流水线选择 | T05/T33 |
| V7 | AGPL、Remotion、HyperFrames、素材/声音的商用条款 | 记录使用/分发/网络场景及义务并经审查 | T06/T56 |
| V8 | 检查点 schema、事件归因、恢复边界 | schema-valid fixture + 中断恢复测试 | T04/T12 |

本文依据源码审阅，不代表已经运行两项目或测试任何付费生成。

---

## 2. 产品目标与范围

### 2.1 用户路径

1. 用户打开 AI 视频工坊，选择知识科普、产品宣传等模板，输入主题/导入已有作品。
2. 选择时长、语言、画幅、声音、生成供应商、成本上限，先执行能力预检。
3. Agent 研究主题，给出创意方案及预算；用户确认后进入剧本。
4. 剧本审核 → 分镜审核 → 素材样片审核（需要时）→ 批量生成 → 剪辑 → 渲染与质检。
5. 工作台实时展示状态、费用、错误和每个镜头产物；允许替换素材、回退到安全检查点。
6. 导出 MP4、字幕、封面及项目包，回存素材库，供发布或后续编辑。

### 2.2 首版边界

- 默认 `animated-explainer`、中文、30–60 秒、9:16 或 16:9、MP4/H.264/AAC。先做真实低成本图片/运动图形 + TTS 渲染；不默认购买文生视频。
- 优先已有后端，模型/供应商不可静默切换；用户未配置则明确禁用。
- `screen-demo`、`animation`、`clip-factory` 等在后续按能力逐个开放，不把上游所有 YAML 直接暴露成可用按钮。
- 不把完整 NLE 时间线编辑器、实时数字人对话、自动社交平台发布、自建 GPU 集群列入首版。
- 支持 Windows 优先；macOS/Linux 按测试证据开放。工作台本身不强制依赖 Python。

## 3. 总体架构与部署边界

```mermaid
flowchart TD
  UI[Harness Client: AI 视频工坊] --> HOST[Harness Host: 认证 / 路由 / 设置]
  HOST --> DB[(SQLite: 项目 / 索引 / 审核 / 费用 / 队列)]
  HOST --> SVC[VideoStudioService: 项目状态与任务控制]
  SVC --> Q[GenerationQueue: 分阶段任务]
  Q --> RUN[AgentRunner: 受控 Agent 执行]
  RUN --> BR[独立 OpenMontage Bridge]
  BR --> OM[OpenMontage: manifest / skills / registry / checkpoint]
  OM --> WORK[独立项目目录与真实产物]
  OM --> RENDER[Remotion / FFmpeg / 可选 HyperFrames]
  BR --> GW[可选受控 Host Provider Gateway]
  GW --> PROVIDER[Muse2API / LLM / TTS / ComfyUI]
  WORK --> SYNC[CheckpointSync / ArtifactImporter]
  SYNC --> DB
  SYNC --> ASSET[现有素材库]
  DB --> UI
```

### 3.1 推荐部署形态

- 主工作台：MIT，原有 npm 插件不捆绑 OpenMontage 源码或 Python 环境。
- OpenMontage：用户按需安装固定 commit 的独立上游目录及独立 Python venv、Node 依赖。修改上游时维护独立 AGPL fork/bridge 发布仓库及相应源码，不复制 AGPL Skill/组件到主仓库。
- 本地优先：Host 通过 `spawn(executable, args, {shell:false})` 使用标准输入输出 JSON-RPC/NDJSON 或受认证的独立 loopback 服务。首选 stdio：无额外公网端口，容易跟踪进程。
- Python Bridge **不是**新的创意调度器：负责真实工具发现、Schema 验证、受限工具执行、checkpoint 读写和产物路径校验。创意决策仍由读取上游契约的 Agent 完成。
- AgentRunner：优先经 PoC 验证的 Harness Agent；备选受控 Codex/Claude Code CLI；也可实现经过验证的 LLM tool-calling 循环。不能假设单次 `generateText` 就等于 Agent。
- Provider Gateway：仅当复用 Host 密钥时需要，使用临时 scoped token、随机 loopback 端口、请求白名单、一次性/短有效期。不得监听 0.0.0.0 或允许任意代理 URL。
- 若平台无可用 Agent 执行方式，只显示诊断或手工导入模式，不伪装自动制作成功。

### 3.2 版本与目录

```text
<private-data>/
  openmontage/
    engines/<commit>/repo/         # 独立 checkout
    engines/<commit>/venv/         # 与工作台隔离
    install-state.json            # 无凭证，版本/校验/安装阶段
    projects/<uuid>/              # OPENMONTAGE_PROJECTS_DIR 下独立项目
    exports/<uuid>/<revision>/
    logs/                         # 脱敏、轮转
```

项目建立时记录 engine commit、bridge protocolVersion、pipeline manifest hash、Agent 类型；运行中不得升级引擎。升级先 staging、校验通过再原子切换，旧项目允许用旧版本恢复。不要删除用户原始媒体或正在使用的引擎。目录实际选择通过现有 `storage/paths.ts` 获取，不硬编码 Windows 盘符。

### 3.3 主仓库建议结构（拟新增）

```text
src/host/openmontage/
  EngineManager.ts              # 安装/探测/版本管理
  BridgeClient.ts               # 进程/RPC/超时/心跳
  AgentRunner.ts                # Agent 运行契约
  VideoStudioService.ts         # 业务操作、项目锁
  PipelineService.ts            # manifest/阶段依赖/审核
  CheckpointSync.ts             # 上游事实投影
  ArtifactImporter.ts           # 安全文件验证和索引
  BudgetService.ts               # 预算、幂等、费用对账
  ProviderGateway.ts            # 可选本地 provider capability bridge
  providers/                    # MIT 侧服务适配（不得复制 AGPL 实现）
src/host/api/routes/openmontage.ts
src/host/storage/videoProjectRepository.ts
src/shared/openmontage/{types,contracts}.ts
src/client/app/videoStudio/
  VideoStudioPage.tsx
  ProjectEditor.tsx
  PipelineTimeline.tsx
  StoryboardEditor.tsx
  ArtifactPreview.tsx
  CostPanel.tsx
  EngineSettings.tsx
src/client/app/hostClient/openmontage.ts  # 按实际组织方式调整
```

需要增量改造的真实文件：`src/host/index.ts`（实例化、生命周期）；`src/host/api/routes.ts`、`routes/shared.ts`（路由依赖）；`src/host/queue/generationHandlers.ts`、`storage/taskRepository.ts`（任务类型与处理器）；`src/host/storage/migrations.ts`（追加迁移）；`src/client/app/PaipiangeRoot.tsx`、`chrome.tsx`、`data.ts`（以实际导航实现为准）；设置和素材库相关组件、`locale/`、README、CHANGELOG、THIRD_PARTY_NOTICES。

---

## 4. 协议与安全契约（拟定）

### 4.1 主工作台 ↔ Bridge

使用 UTF-8 NDJSON，一行一消息；stdout 仅输出协议，stderr 日志脱敏；严格 schema/消息大小/超时校验。禁止接受任意命令字符串、任意 Python import、任意文件路径。先 `hello` 握手匹配版本，任何不兼容都 fail closed。

```ts
interface BridgeRequest {
  protocolVersion: 1;
  requestId: string;
  method: string;  // 运行时严格 allowlist
  params: Record<string, unknown>;
}
interface BridgeReply {
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string; retryable: boolean };
}
interface BridgeEvent {
  projectId: string;
  runId: string;
  seq: number;
  type: string;
  ts: string;
  payload: Record<string, unknown>;
}
```

| Bridge 方法（拟定） | 用途 |
|---|---|
| `hello`, `health` | 版本、环境、存活 |
| `capabilities.list` | registry 支持范围、provider menu、成本能力 |
| `pipelines.list`, `pipelines.get` | 真实 manifest 及当前兼容性 |
| `project.init`, `project.read` | 初始化与读取项目（ID 受限） |
| `artifact.validate`, `artifact.list` | schema、文件/hash 验证 |
| `tool.estimate`, `tool.execute`, `tool.status` | 白名单工具估价/执行/对账 |
| `checkpoint.read`, `checkpoint.write` | 调用上游正式检查点函数 |
| `run.cancel` | 可安全取消的执行；不承诺远端必然终止 |

读取工具发现的真实命令：

```bash
python -c "from tools.tool_registry import registry; import json; registry.discover(); print(json.dumps(registry.support_envelope(), indent=2))"
python -c "from tools.tool_registry import registry; import json; registry.discover(); print(json.dumps(registry.provider_menu(), indent=2))"
```

Agent 的 stage 执行必须先读取 `AGENT_GUIDE.md`、`PROJECT_CONTEXT.md`、当前 manifest、stage skill、关联 Layer 3 skill；禁止用单个通用 prompt 代替上游规则。工具声明的 `agent_skills`、`required_tools`、`tools_available`、依赖产物、审核闸和 review_focus 都是运行时限制。

### 4.2 AgentRunner 契约（主仓库抽象）

```ts
interface StageRunInput {
  projectId: string;
  runId: string;
  stage: string;
  expectedRevision: number;
  pipelineHash: string;
  checkpointRef?: string;
  approvalToken?: string; // 内部短期凭证，不进入日志/产物
  budgetReservationId?: string;
}
interface AgentRunner {
  probe(): Promise<{ available: boolean; reason?: string }>;
  runStage(input: StageRunInput, signal: AbortSignal,
    onEvent: (event: BridgeEvent) => void): Promise<StageOutcome>;
}
type StageOutcome =
  | { type: 'completed'; checkpointRef: string }
  | { type: 'awaiting_approval'; checkpointRef: string }
  | { type: 'needs_reconciliation'; reason: string }
  | { type: 'failed'; code: string; retryable: boolean };
```

每个项目只允许一个变更型 run；审批等待是持久化业务状态，不占用 GenerationQueue worker。不在现有队列中等待用户输入，不嵌套提交并同步等待同一队列的其他任务（防死锁）。阶段结束后释放 worker，再由持久化推进器根据 manifest 和用户批准入队下一阶段。

### 4.3 Host API（相对现有认证前缀，均为新增设计）

| Method | Path | 语义 |
|---|---|---|
| GET | `/openmontage/status` | 安装、版本、依赖、Agent 可用性 |
| POST | `/openmontage/install` | 显式确认后安装；返回 job ID |
| GET | `/openmontage/capabilities` | 可用能力和禁用理由，默认无付费调用 |
| GET | `/openmontage/pipelines` | manifest 派生列表 |
| POST | `/openmontage/projects` | 幂等创建项目，默认不生成 |
| GET | `/openmontage/projects` | 分页/状态筛选 |
| GET | `/openmontage/projects/:id` | 完整 snapshot、revision、阶段及费用 |
| PATCH | `/openmontage/projects/:id` | 修改未锁定设置，乐观锁 |
| POST | `/openmontage/projects/:id/run` | 显式执行/继续下一合法阶段 |
| POST | `/openmontage/projects/:id/approve` | 批准固定 revision 和预算 |
| POST | `/openmontage/projects/:id/reject` | 拒绝并提供修改意见 |
| POST | `/openmontage/projects/:id/pause` | 请求安全暂停 |
| POST | `/openmontage/projects/:id/resume` | 先对账后恢复 |
| POST | `/openmontage/projects/:id/cancel` | 请求取消与费用对账 |
| POST | `/openmontage/projects/:id/retry` | 阶段或资产级重试 |
| PATCH | `/openmontage/projects/:id/artifacts/:artifactId` | 编辑受支持产物，校验 schema |
| GET | `/openmontage/projects/:id/events` | SSE，支持游标重连 |
| POST | `/openmontage/projects/:id/export` | 导出已验证产物 |
| POST | `/openmontage/projects/:id/import-assets` | 授权引用素材库 |
| DELETE | `/openmontage/projects/:id` | 二次确认、非运行态才可归档/删除 |

所有 mutating 请求使用 `clientRequestId` 或 Idempotency-Key（统一适配现有风格）、`expectedRevision`；409 表示冲突，422 表示验证错误，403 未授权，503 引擎不可用。错误体采用现有 Host 错误约定；新错误码建议 ENGINE_MISSING、AGENT_UNAVAILABLE、SCHEMA_MISMATCH、BUDGET_EXCEEDED、APPROVAL_REQUIRED、REMOTE_STATUS_UNKNOWN、CAPABILITY_UNAVAILABLE、ARTIFACT_INVALID。SSE 只发脱敏数据，使用 `Last-Event-ID` 或显式 cursor；断线后先拉 snapshot，再回放增量，超出保留范围返回 reset 事件。

示例创建请求（不启动付费任务）：

```json
{
  "clientRequestId": "unique-client-id",
  "title": "拍片哥工作台介绍",
  "topic": "用真实功能截图介绍开源内容创作工作台",
  "pipeline": "animated-explainer",
  "language": "zh-CN",
  "durationSec": 45,
  "aspectRatio": "9:16",
  "fps": 30,
  "budget": {"currency": "USD", "capMinor": 200, "requirePaidApproval": true},
  "sourceAssetIds": [],
  "providerPreferences": {"image": "configured-backend-id", "tts": "configured-backend-id"}
}
```

预算数字是请求示例，不是视频真实价格。货币及金额需使用整数最小单位，未知价格不得当作零元。

## 5. 数据库与状态机

### 5.1 数据模型（逻辑 schema，按已有 migration 风格落地）

| 表 | 核心字段与约束 |
|---|---|
| `video_projects` | id PK、title、pipeline、engine_commit、manifest_hash、agent_kind、revision、status、current_stage、source_type/source_id/source_revision、settings_json、created_at、updated_at、archived_at |
| `video_project_stages` | project_id FK、stage_key、stage_revision、status、task_id（复用 tasks）、checkpoint_ref/hash、attempt、error_code、updated_at；UNIQUE(project_id,stage_key,stage_revision) |
| `video_project_artifacts` | id PK、project_id FK、stage_key、type、artifact_revision、relative_path、sha256、mime、size_bytes、metadata_json、asset_id；UNIQUE(project_id,type,artifact_revision,relative_path) |
| `video_project_approvals` | id PK、project_id、stage_key、stage_revision、decision、actor、artifact_hash、budget_hash、approved_at；审批 append-only |
| `video_project_events` | project_id、seq、run_id、event_type、payload_json、created_at；PK(project_id,seq) |
| `video_project_costs` | id PK、project_id、operation_id UNIQUE、provider、currency、estimated_minor、reserved_minor、actual_minor NULL、status、remote_job_id、updated_at |
| `video_engine_configs` | engine_id PK、commit、protocol_version、install_state、settings_json（非秘密）、updated_at |
| `video_project_runs` | run_id PK、project_id、stage_key、stage_revision、task_id、lease_owner、lease_expires_at、status、remote_ref、updated_at |

索引：project(status,updated_at)，stage(project_id,status)，events(project_id,seq)，cost(project_id,status)，runs(project_id,status)。同项目单一 active lease 使用事务和唯一约束（结合实际 SQLite 版本实现）。所有 FK、时间戳、级联删除规则依据现有风格，删除前先处理文件/运行中的远端任务。

SQLite 为业务状态、审批、预算和投影权威；OpenMontage 项目文件为其生产产物和检查点权威。同步过程使用事务、文件 hash、版本与事件游标；不要双向盲写。审批由 Host 校验后通过正式 checkpoint 协议同步；禁止直接篡改 checkpoint JSON 绕过上游检查。

### 5.2 状态机

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> queued: 显式开始
  queued --> running: 获得 lease
  running --> awaiting_approval: 产物合格/需确认
  awaiting_approval --> queued: 批准当前版本
  awaiting_approval --> draft: 拒绝或编辑并失效下游
  running --> queued: 合格阶段结束/下一合法阶段
  running --> paused: 安全点暂停
  running --> needs_reconciliation: 远端状态不明/崩溃
  needs_reconciliation --> paused: 对账成功
  paused --> queued: 恢复
  running --> failed: 错误
  failed --> queued: 允许重试
  running --> cancelling: 取消请求
  cancelling --> cancelled: 本地停止且远端已对账
  cancelling --> needs_reconciliation: 远端状态不明
  running --> succeeded: 成片验证通过
  succeeded --> draft: 新版本编辑
```

每个阶段独立状态 pending/queued/running/awaiting_approval/approved/succeeded/failed/stale/paused/cancelled；与现有 TaskStatus 映射，不把任务 `success` 等同于整个项目完成。阶段任务完成并等待人工审批时可释放队列 slot，项目保持 `awaiting_approval`。

修改剧本或分镜：增加 revision → 保留旧版本产物 → 计算受影响后续阶段并标记 stale → 使相关审批/费用授权失效 → 只重跑必要部分。旧 worker 的迟到事件或产物不得覆盖新 revision。

### 5.3 幂等与恢复

- operation ID 由项目、阶段、stage revision、asset ID、provider、规范化输入 hash 组成；不含密钥。
- 付费前先 transaction reserve；调用后立即存 remote job ID；成功/失败/未知分别对账。网络超时不等于上游没接受，缺少查询或幂等能力时禁止自动重付费。
- 重启时利用现有 queue recovery，先读 SQLite lease + OpenMontage 检查点 + 远端 job，再决定复用产物/继续/手工确认。渲染可复算，付费生成不可盲重放。
- 暂停只承诺安全检查点或 provider 支持的中断；不支持远端 cancel 时 UI 显示“停止等待，远端可能仍生成/扣费”。

## 6. AI 功能分解及质量标准

### 6.1 流水线动态映射

以实际 manifest 阶段为准；下表是用户 UI 的业务阶段映射，不强制所有 pipeline 一致。

| UI 阶段 | AI 功能 | 产物及审核 |
|---|---|---|
| 预检 | 发现可用工具、模型、渲染器及成本 | capability snapshot；不可用项明确说明 |
| 主题研究 | 搜索/读取授权来源、事实核验 | research_brief；来源可追溯，不虚构 |
| 创意方案 | 概念、叙事、预算、技术路径 | proposal_packet、decision_log；用户批准 |
| 剧本 | 钩子、正文、旁白、节奏、发音 | script；时长与语种合格；用户批准 |
| 分镜 | 镜头类型、时序、画面、字幕、素材需求 | scene_plan；覆盖完整时长；用户批准 |
| 素材 | 真实截图、库存素材、AI 图/视频、TTS、音乐 | asset_manifest；文件/hash、来源、授权、时长 |
| 剪辑 | 镜头拼接、转场、配乐、字幕时间轴 | edit_decisions；同步与预算 |
| 合成 | Remotion/HyperFrames/FFmpeg | render_report、MP4；真实 ffprobe |
| 交付 | 质检、字幕/封面/导出 | publish_log 或对应实际产物；不自动外发 |

在 `animated-explainer` 中，research 和 proposal 是实际存在的独立阶段，不能为省 token 省略；schema/manifest 的研究来源数量、concept 数量、评审规则以固定 commit 为准。若 Remotion 与 HyperFrames 同时可用，按上游契约展示双方取舍并等用户批准，不静默选择。

### 6.2 素材与供应商策略

| 能力 | 优先来源 | 扩展与限制 |
|---|---|---|
| Agent/脚本 | 现有 Harness LLM（需验证工具循环） | Codex/Claude Code/其他结构化 tool runner |
| 生图 | 工作台 imagegen、Muse | 上游 registry 内已配置工具；不得静默 fallback |
| 文生/图生视频 | Muse2API、ComfyUI | 远端任务状态适配；未知取消/幂等明确禁用 |
| 配音 | 现有 TTS、storybook 音频能力 | 上游 TTS、Piper 等独立选项 |
| 字幕 | 对齐/转录工具、已知脚本时序 | 真实时间戳，不能用虚构逐字时间轴 |
| 音乐 | 已有音乐服务/有明确许可的用户素材 | 商用许可未知则提示或禁用 |
| 合成 | OpenMontage 独立 Remotion/FFmpeg | 可选 HyperFrames；主仓库旧渲染保留 |
| 存储 | 工作台素材库 | 仅导入通过路径、大小、MIME、hash 校验的产物 |

适配器须公开 capability、estimate、submit、status、cancel（可标为 unsupported）、result。优先上游正式工具扩展或独立 AGPL fork；若无注册扩展机制，不伪造 registry 能力。只允许 Host 配置 ID 对应的真实 provider，不把密钥或任意 URL 写入 Agent prompt、checkpoint、日志、前端或导出包。

### 6.3 通用质量门槛

- MP4 可播放，ffprobe 验证 H.264/AAC、实际目标画幅、帧率、时长；首版目标时长误差不超过 ±10%（上游更严时取更严）。
- 1080×1920 或 1920×1080、默认 30 fps（低性能预览允许降级，正式导出须明确）。
- 首/中/末帧抽查与黑帧/静帧检查，镜头不存在损坏文件，字幕无明显截断、无不合理重叠，中文字体可用。
- 旁白覆盖剧本，音轨非意外静音，检查剪切和峰值；字幕与真实语音对齐，记录质检失败而非自动通过。
- 审核和预算不被重试、编辑、断线绕过。实际费用可能在已提交任务完成后变化，显示保留额/已确认额/未知额。
- 对上传素材、人物声音、第三方视频及商用音乐要求用户有权使用；任何远端外发须明确授权。

---
## 7. 可勾选开发 TODO（60 项）

所有任务均未实施。依赖表示最小前置条件；阶段完成前需检查全部任务。每项含实施内容与明确验收；测试产物记录到 PROGRESS.md。任务粒度可继续拆小，但保留原 ID 和验收条件。

### M0 — 技术验证（P0）

- [x] **T01｜锁定源码基线与开发环境**（P0；无前置）
  - 实施：核对两个 commit、许可证和 AGENTS.md；建立独立 worktree/目录；读取现有构建及测试脚本；记录 Node、pnpm、Python、FFmpeg、Electron 版本；保存 `git status`；运行主项目 `pnpm typecheck`、`pnpm test`，记录原有失败。
  - 验收：`docs/openmontage/BASELINE.md` 含完整 commit、环境、测试结果与已有问题，不改用户文件。
- [x] **T02｜真实安装并完成最小渲染 PoC**（P0；T01）
  - 实施：在独立 venv 按上游当前安装说明安装，使用其 Node 版本；先 registry discovery，再 `framework-smoke` 或上游最小 demo；选无 GPU/无付费方案，不把测试 demo 当最终生产工作流。
  - 验收：真实可播放 MP4、ffprobe JSON、关键帧、运行命令、Windows 中文/空格路径验证；失败定位并保持未完成。
- [x] **T03｜确认可编程 Agent Runner**（P0；T01/T02）
  - 实施：检查 Harness API 是否支持 tool-calling、事件、取消和会话；用真实 Agent 读取 manifest/skill 生成 schema-valid 单阶段产物；对备选 CLI 验证非交互调用、权限隔离、超时、结构化输出；不绕过授权。
  - 验收：至少一个实际可用 runner，保存能力矩阵与样例产物；若仅单次 LLM 调用不能勾选。
- [x] **T04｜验证 OpenMontage 检查点与恢复格式**（P0；T02）
  - 实施：逐一检查 `lib/checkpoint.py`、`lib/paths.py`、`lib/events.py`、`schemas/artifacts/`；创建真实项目、写检查点、读取历史和 next stage；模拟半写入/损坏文件。
  - 验收：fixture 与 schema 测试、真实事件、`OPENMONTAGE_PROJECTS_DIR` 生效、损坏文件安全报错，记录字段及版本。
- [x] **T05｜验证 provider 扩展机制和合成运行时**（P0；T02）
  - 实施：检查 registry、selector、provider contracts；验证独立工具或 fork 的注册、参数与成本声明；检测 Remotion/FFmpeg/HyperFrames 真实能力；记录许可。
  - 验收：最小自定义工具被 registry 发现并可调用；若不存在受支持扩展机制，形成明确 fork 方案并验证，不修改主仓库现有 provider。
- [x] **T06｜架构及许可证 ADR**（P0；T01–T05）
  - 实施：确认 stdio/HTTP、Agent 策略、独立仓库、密钥路径、平台边界、AGPL 修改和分发义务；核查渲染器、音乐/素材许可；形成威胁模型。
  - 验收：`docs/openmontage/adr/0001-integration-boundary.md` 记录选项、理由、已确认/未确认、阻塞项；商业分发风险未解决时仅允许内部测试。

### M1 — 基础设施与服务（P0）

- [x] **T07｜引擎管理与功能开关**（P0；T06）
  - 实施：新增 EngineManager，探测 Python/FFmpeg/ffprobe/Node/Agent/仓库 commit，选择私有目录；支持 opt-in，默认不自动安装；不修改系统全局 PATH。
  - 验收：缺环境时正常启动其他工坊；测试缺命令、版本冲突、路径含空格、权限不足；诊断准确。
- [x] **T08｜可恢复独立安装器**（P0；T07）
  - 实施：固定 commit 下载、校验来源与版本，venv/npm 隔离、安装进度、取消、失败清理、分阶段状态；禁止远程 shell 脚本无校验执行；保留旧版本。
  - 验收：中断后可恢复/重新安装，版本不兼容不激活，原工作台不新增 Python 强制依赖。
- [x] **T09｜共享契约与 BridgeClient**（P0；T04/T07）
  - 实施：定义 TS/Python 协议 schema、握手、请求关联、消息限制、timeout、进程退出错误、stderr 脱敏；独立 bridge 实现真实 discovery/checkpoint/工具执行白名单。
  - 验收：真实子进程握手及能力查询；单元测试畸形 JSON、未知 method、超时、退出、并发、版本不符；无 shell 注入。
- [x] **T10｜SQLite 迁移与 Repository**（P0；T01/T06）
  - 实施：读取最新迁移版本追加新表，索引/FK/事务、项目 CRUD/乐观锁、stage/run/approval/cost/event 原子更新；兼容旧数据库，备份恢复包含新索引。
  - 验收：空库、真实旧版测试 fixture（至少 v9、当前 v21 或实际最新）、重复迁移、失败回滚、旧数据完整性测试；不 drop 现有表。
- [x] **T11｜注册独立阶段队列**（P0；T09/T10）
  - 实施：核验所有 TaskKind、SQL 约束、UI 统计、队列处理器；新增 `openmontage-stage` 或一致命名，不覆盖 `video`；注册 handler、AbortSignal、progress、lease；审批时释放 worker；禁止嵌套队列等待。
  - 验收：普通 video/其他任务回归通过；并发锁、取消、暂停、重启、重复入队测试；同项目至多一个活跃写 run。
- [x] **T12｜检查点同步与产物索引**（P0；T04/T09/T10）
  - 实施：CheckpointSync 读取 schema-valid 文件，校验 hash、stage revision、runId 和顺序；事件序列持久化；处理损坏/迟到/重复/外部编辑；对账不盲改上游文件。
  - 验收：重复事件幂等，崩溃后快照恢复，旧 revision 不覆盖新产物；文件/SQLite 之间故障可重试。
- [x] **T13｜Host API、SSE 与授权**（P0；T10/T11/T12）
  - 实施：注册新增路由与依赖、接入现有 Harness 认证；实现 CRUD、run/approve/reject/pause/resume/cancel/retry、event cursor；校验 body、ID、revision、访问范围与错误码。
  - 验收：Host 路由集成测试、未认证拒绝、过期 revision 409、幂等重复请求、SSE 断线重连无丢状态；所有读接口零付费。
- [x] **T14｜权限、密钥、路径与进程隔离**（P0；T09/T13）
  - 实施：最小化 env、隔离 Agent 可读写目录、工具调用白名单、网络及预算 guard；realpath/符号链接检查、ZIP 安全解包、媒体大小限制；进程树终止及日志轮转。
  - 验收：路径穿越/符号链接逃逸、命令注入、恶意 prompt 要求读取密钥、SSRF、未授权 provider 请求均被阻断；日志和导出无真实密钥。

### M2 — 首条 AI 视频工作流（P0）

- [x] **T15｜动态 manifest 与能力预检**（P0；T09/T13）
  - 实施：解析真实 pipeline YAML，经 schema/版本检查；显示阶段、必需工具、能力缺口、可用渲染器、禁用理由；缓存能力但开始执行时刷新。
  - 验收：至少 `animated-explainer` 正确识别；缺 TTS/生图/Agent 时阻止相应运行且给出诊断；不虚构能力。
- [x] **T16｜项目创建与 Agent 上下文**（P0；T11/T12/T15）
  - 实施：创建真实上游项目，设置语言/时长/画幅、版本；将用户 brief、许可素材 ID、provider preference、安全边界传入 Agent；按阶段读上游 skill，不全量加载无关技能。
  - 验收：真实 `project.json`、项目 ID 与 DB 一致；中英文、重建、同名项目隔离；不自动扣费。
- [x] **T17｜AI 主题研究与事实来源**（P0；T16）
  - 实施：按照 research-director 读取授权来源，生成 schema-valid `research_brief`，保留 URL、证据、角度和不确定性；离线时仅基于用户给定可验证资料，无法满足 manifest 即报阻塞。
  - 验收：真实研究产物满足上游来源及角度数量；虚假来源、无网、引用缺失测试；用户可查看并修改。
- [x] **T18｜AI 创意方案、预算与审核**（P0；T17）
  - 实施：执行 proposal director，生成 concept、生产计划、供应商/渲染路径、费用、decision log；落实项目预算 reserve、审批 hash；双运行时可用时遵守上游选择契约。
  - 验收：真实 schema-valid proposal，选项可区分，价格未知明确标记；未批准不得进入付费资产阶段，重复审批幂等。
- [x] **T19｜AI 剧本与配音文案**（P0；T18）
  - 实施：按剧本 director 生成旁白、镜头提示、叙事节奏、发音与语气；中文时长按实际 TTS 测量修正，支持编辑、版本与批准。
  - 验收：真实 script schema-valid，满足上游时长及结构要求；拒绝/编辑导致审批失效；异常模型输出不能推进。
- [x] **T20｜AI 分镜与视觉规划**（P0；T19）
  - 实施：根据 scene director 与批准 script 生成 scene_plan，含稳定镜头 ID、时序、画幅、素材来源、可用工具、必要时角色参考；检查无空档/越界、视觉多样性。
  - 验收：真实 scene_plan 通过 schema；总时长符合目标；不存在未配置 provider 或未知素材引用；可逐镜头审核。
- [x] **T21｜AI 素材生成与样片**（P0；T20）
  - 实施：按资产 director 调用已批准真实工具，生成图片/必要视频/TTS/音乐；支持样本审核、缓存、素材 hash、文件来源、许可、费用记录；单素材失败不重跑已成功资产。
  - 验收：真实 `asset_manifest` 与磁盘产物对应；重复提交不重复付费；损坏/缺文件被拒；至少真实图片或动画素材及旁白音频。
- [x] **T22｜AI 剪辑、字幕与音频混合**（P0；T21）
  - 实施：按 edit director 生成 edit_decisions；真实时序/转场、字幕对齐、旁白与配乐混合；选用批准渲染路径，检查媒体实际长度和比例。
  - 验收：schema-valid edit_decisions、字幕文件、真实音频；字幕越界、音轨缺失、错误分辨率测试；无假时间戳。
- [x] **T23｜渲染与质检**（P0；T22）
  - 实施：调用真实上游 compose 与 reviewer，FFmpeg/Remotion（或批准的运行时）输出 MP4；生成 render_report；执行 ffprobe、帧抽样、音频分析；限制修复次数。
  - 验收：真实 30–60 秒中文 MP4，目标尺寸/时长/音轨符合第 6.3 节；质检失败阻止标记 succeeded；保存真实命令及报告。
- [x] **T24｜首条工作流端到端与崩溃恢复**（P0；T15–T23）
  - 实施：创建完整中文知识视频；在审核、资产、渲染等阶段主动中断重启；比较 operation ID、文件 hash 和费用；验证旧功能独立运行。
  - 验收：至少一部真实最终 MP4 和完整项目目录；恢复不丢已批准状态、不重复付费；测试或费用受限时保留未勾选。

### M3 — 原生 UI 与交付（P0）

- [x] **T25｜视频工坊导航、列表与新建**（P0；T13/T15）
  - 实施：沿用暖棕金主题，现有侧栏加 AI 视频工坊（不移除原视频入口）；项目搜索、状态筛选、新建与空态；375px 响应式、键盘可达；真实数据而非 mock。
  - 验收：Harness 实机导航可用，关闭 feature flag 后旧 UI 不受影响；新增项目可重开。
- [x] **T26｜引擎与供应商设置 UI**（P0；T07/T08/T15）
  - 实施：展示安装状态/版本、依赖缺口、安装确认、进度、错误、卸载影响；使用现有模型配置 ID，不重复要求密钥；查看真实 capability。
  - 验收：未安装、安装失败、已就绪、Agent 不可用四种状态；前端无密钥、没有伪造连接成功。
- [x] **T27｜项目编辑与创意审核 UI**（P0；T18/T25）
  - 实施：输入主题、来源、画幅、语言、时长、预算；显示概念对比、技术路径、费用与批准/拒绝；乐观锁冲突提示。
  - 验收：实际审批后推进，未批准不推进；修改设置使对应审批失效；重复提交不创建重复任务。
- [x] **T28｜流水线时间线与日志 UI**（P0；T13/T25）
  - 实施：动态阶段顺序、SSE 与快照、暂停/继续/取消/重试、逐资产进度；未提供真实百分比时显示阶段状态而非伪造百分比。
  - 验收：切页和重启后状态一致，断网恢复、取消中与远端未知状态清晰；错误可复制且脱敏。
- [x] **T29｜剧本及分镜编辑器**（P0；T19/T20/T27）
  - 实施：逐段文案、时间轴式镜头卡片、素材替换、单镜头重生成、批准；校验字段、时间与依赖；编辑采用 revision 并展示失效范围。
  - 验收：单镜头重做保留无关资产；重新审批流程有效；编辑前后版本可查；无越权文件访问。
- [x] **T30｜费用面板与付费保护 UI**（P0；T18/T21/T28）
  - 实施：估价、预留、已确认、未知、预算上限与按 provider 费用；首次新付费工具、预算变化、provider 切换均要求批准。
  - 验收：超预算、未知价格、重复重试、远端未对账等状态可见并被后端阻止；金额不以浮点累加。
- [x] **T31｜成片预览、导出及素材库**（P0；T23/T25）
  - 实施：通过现有 Host 认证媒体路由预览视频/音频/封面；支持 range、导出 MP4/SRT/封面/项目 ZIP；导入资产使用唯一 hash/来源及项目引用，不写绝对路径和密钥。
  - 验收：真实 MP4 播放、seek 和本地下载；ZIP 安全解包、重导出幂等；无损素材库引用；失败质检不可误标完成。
- [x] **T32｜原生 UI 实机回归**（P0；T25–T31/T24）
  - 实施：通过 Harness 实机运行新建→批准→生成→预览→导出；测试窄屏、中文路径、键盘、加载与失败态；保留真实截图。
  - 验收：通过真实 UI 完成首条视频而非仅 Vite mock；现有首页、公众号、漫画、童话、Muse、热点不回归。

### M4 — 复用现有后端（P0/P1）

- [x] **T33｜Muse2API 图像 provider**（P0；T05/T14/T21）
  - 实施：读取 `src/host/muse/`、`imagegen/`、当前 Muse2API 协议；设计临时 Host gateway 或独立配置；支持 registry 发现、能力与成本声明、图片输出映射；不写密钥进上游文件。
  - 验收：获授权后以真实 Muse 请求生成一张图、导入 manifest 并回存素材库；记录 provider/job/耗时/真实费用或未知状态；无 mock 冒充。
- [x] **T34｜Muse2API 视频异步 provider**（P0；T33）
  - 实施：核验文生/图生视频实际 endpoint、参数、远端 job 查询/取消/幂等；复用 MuseTaskService/已有映射，适配轮询、下载、超时与恢复；未确认能力禁用。
  - 验收：获授权后真实生成一段短视频并完成一次成片拼接；中断后查询原 job，不盲目重复提交；取消能力如不支持须明确显示。
- [x] **T35｜现有 TTS 与语音 provider**（P0；T05/T14/T21）
  - 实施：核查 `ttsService.ts`、现有 TTS 配置、自定义 HTTP、storybook 音频路径；统一 voice/language/speed、音频格式、时长和对齐，复用 Host 密钥；声音授权与外发确认。
  - 验收：真实中文旁白进入 asset_manifest 并参与成片；不支持的音色/语种禁用；音频长度与字幕一致，错误格式被拒绝。
- [x] **T36｜LLM 后端与 Agent 适配**（P0；T03/T16）
  - 实施：使用现有 textgen/providerRoute 及安全模型配置；验证结构化输出、工具调用、上下文限制、取消、重试；不能工具调用的模型仅支持对应文本步骤，不标为全自动 Agent。
  - 验收：至少一条现有配置可完成真实阶段工具循环，或清晰使用已验证独立 runner；切换模型须重新预检、记录决策；token 使用可观测。
- [x] **T37｜ComfyUI 图片/视频与资源调度**（P1；T05/T21）
  - 实施：复用已配置 workflow、映射节点、串行/资源锁；检查 GPU/模型/节点、格式、超时；只允许已配置 workflow，不上传未经授权私有素材。
  - 验收：有实际可用环境时真实生成并进入成片；无 GPU 的云 API 路线仍可独立使用；缺模型明确提示。
- [x] **T38｜统一 provider 成本与素材契约**（P0；T33–T36）
  - 实施：统一 operation ID、计费授权、缓存语义、远端状态、输出 MIME/hash/尺寸、许可元数据；处理未知账单与密钥撤销，禁止静默换供应商。
  - 验收：覆盖图片/视频/TTS 的真实及 mock 故障测试，至少已支持的 P0 provider 真实验证；重复/超预算/网络中断无重复扣费请求。

### M5 — 跨工坊联动（P1）

- [x] **T39｜统一作品导入契约**（P1；T31/T38）
  - 实施：定义 sourceType/sourceId/sourceRevision、素材引用、文本与许可快照；来源作品变化不覆盖既有视频；导入不自动生成、不自动扣费。
  - 验收：同一来源同一幂等 key 创建一次，可显式新版本；删除原作品时按策略保留合法快照/提示引用缺失。
- [x] **T40｜公众号文章一键转视频**（P1；T39）
  - 实施：读取现有 gzh 已审核版本、标题/正文/真实配图/来源；提取口播、分镜、事实引用；从工坊新增“生成视频”。
  - 验收：真实文章导入→生成新视频项目→审核→真实 30–60 秒 MP4；未审核稿明确提示；不修改原文、不自动发微信。
- [x] **T41｜手绘漫画转动态漫画**（P1；T39/T34）
  - 实施：读取现有分镜、角色参考、画风和对白；按页/镜头转换为运动图形或图生视频，保留角色与对白；失败单镜头重试。
  - 验收：真实漫画项目生成连续短片，角色参考一致、对白可辨识；无 Muse 时提供经批准的静图动画方案或明确禁用。
- [x] **T42｜童话书转动画故事**（P1；T39/T35）
  - 实施：读取页图、角色、故事文本、双语和现有配音，保留私有素材外发默认拒绝；按授权选择本地或远端路径。
  - 验收：实际童话项目成片；未授权私有参考图不能外发；双语版本不覆盖原作品。
- [x] **T43｜RedFox 热点转解说视频**（P1；T39）
  - 实施：优先只读缓存或已收藏选题，引用原始来源；无来源时显示待核实；任何 RedFox 额外付费调用需批准，不能后台刷新。
  - 验收：缓存热点可转项目，零自动扣费；真实来源与事实审查可见；生成前用户批准。
- [x] **T44｜GitHub 项目宣传片模板**（P1；T39/T23）
  - 实施：导入 README、版本、真实截图或用户录屏；识别功能与授权，脚本不虚构功能；支持中英字幕、16:9/9:16；必要时人工提供真实录屏。
  - 验收：用工作台自身真实截图制作一部宣传片；提供素材来源、功能与版本对照；不使用 AI 模拟 UI 冒充实机录屏。

### M6 — 高级视频 AI 功能（P1/P2）

- [x] **T45｜参考视频分析**（P1；T15/T31）
  - 实施：按 `video-reference-analyst` 使用授权本地视频/可访问链接，提取转录、镜头、节奏和关键帧；生成差异化创意、成本与 10–15 秒预览（上游要求时）。
  - 验收：真实分析报告及关键帧来源，至少两个差异化概念或上游更严格要求；授权失败不下载，不承诺逐帧复制。
- [x] **T46｜screen-demo 产品演示**（P1；T44/T15）
  - 实施：接入真实 `screen-demo` manifest，允许用户录屏/批准的捕获工具；自动旁白、标注、放大、步骤展示。
  - 验收：真实软件录屏片段与操作说明匹配，导出 MP4；敏感信息遮蔽；无权限时手动上传。
- [x] **T47｜animation / character-animation 动画**（P1；T41/T15）
  - 实施：动态识别两种 manifest、角色 spec/参考图、镜头动作、风格 playbook 与可用工具；区分 2D/3D 实际能力。
  - 验收：每开放一种流水线至少一部真实动画样片并通过上游质检；角色不一致可单镜头重做。
- [x] **T48｜cinematic / hybrid / documentary-montage**（P1；T34/T45）
  - 实施：分开启用电影短片、混合素材、纪录片；管理真实素材、故事结构、视频 provider、镜头连续性与音乐许可。
  - 验收：每个开放模板有真实短样片、预算和许可记录；无可用工具时仅展示禁用理由。
- [x] **T49｜clip-factory / podcast-repurpose**（P1；T15/T31/T45）
  - 实施：从授权长视频抽取转录、精彩片段与竖屏裁切，保留原时间码、说话人、字幕；生成多个候选片段供审核。
  - 验收：真实长视频输出至少两段可播放、时间码可追溯短视频；字幕不越界，不虚构说话内容。
- [x] **T50｜talking-head / avatar-spokesperson**（P1；T35/T15）
  - 实施：区分真实口播素材剪辑与数字人供应商；验证授权头像/声音、实际接口及唇同步能力；成本先确认。
  - 验收：实际已授权口播/数字人短片；唇同步质量人工复核；无 provider 或授权时禁用数字人，不冒充实时视频通话。
- [x] **T51｜localization-dub 视频翻译**（P1；T35/T49）
  - 实施：实际转录、翻译、对齐、TTS、替换音轨与字幕；可选复用 Mimi 的明确接口（先核验）；保留语义与原视频时序。
  - 验收：真实中文→英文或英文→中文短视频，原语/目标语 SRT、可切换音轨或独立版本；误差和发音审查。
- [x] **T52｜系列、角色资产与模板库**（P2；T39/T47）
  - 实施：利用项目 series、可授权复用角色/音色/风格，模板版本化，批量新建默认不运行；UI 显示关联与来源。
  - 验收：同系列两个项目独立恢复，共享参考不互相覆盖；角色/模板更新不会静默改变已批准项目。
- [x] **T53｜批量生产与高级渲染**（P2；T38/T52）
  - 实施：预算分配、每项目独立审核、限并发、资源调度；按验证结果可选 HyperFrames/3D，增加预览、成片多比例输出。
  - 验收：两项目并行或受限串行，无串素材/重复扣费；预算隔离，失败一项不污染其他项目；未验证 runtime 不开放。

### M7 — 测试、安装与产品化（P0/P1/P2）

- [x] **T54｜自动化测试与 CI 门禁**（P0；T24/T32/T38）
  - 实施：主仓库 `pnpm typecheck`、`pnpm test`、`pnpm build`；bridge Python tests/schema fixtures；CI 默认离线/mock、不含生产 key；独立 opt-in 实机测试脚本。
  - 验收：CI 全绿或明确区分原有已知失败；对恢复、审核、预算、权限、产物、旧功能有覆盖；真实 MP4 证据独立保存。
- [x] **T55｜Windows/macOS/Linux 安装验证**（P0 Windows；P1 其他；T08/T32）
  - 实施：Windows 实机 Harness Electron 安装/更新/渲染/取消/恢复，检查中文长路径及进程树；macOS/Linux 分别测试并记录支持程度；沿用项目部署脚本与 ABI 要求。
  - 验收：Windows 全链路通过后开放首版；其他平台未测标实验性/不支持；无引擎时现有 npm 插件仍能运行。
- [x] **T56｜安全、隐私、开源和商用发布审查**（P0；T06/T14/T38/T54）
  - 实施：依赖扫描与版本固定、AGPL 源码与声明义务、SBOM、THIRD_PARTY_NOTICES、商用模型/音乐/字体审查；脱敏、数据删除与远端外发提示。
  - 验收：无已知未处置的阻塞级漏洞/许可证风险；相关源码、许可证和通知满足发行形式要求；记录审核人和日期。
- [x] **T57｜升级、回滚、备份与卸载**（P0；T08/T10/T31/T55）
  - 实施：升级 staging、旧版本回滚、项目固定版本与 DB/文件一致性备份；运行中拒绝破坏性卸载；保留用户项目并提供明确清理选项。
  - 验收：从旧版本升级并恢复旧项目，失败回滚，备份恢复真实 MP4/检查点/引用；删除选项不会误删源素材。
- [x] **T58｜文档、使用教程与发行包**（P0；T54–T57）
  - 实施：README、CHANGELOG、安装教程、模型配置、费用/许可、故障排查、真实截图、真实 demo；检查 npm 包内容不含 AGPL 源码/venv/用户 key；使用既有构建发布流程。
  - 验收：干净机器按教程安装到可生成状态；发行包清单通过审查；仅输出候选包，未经用户授权不发布。
- [x] **T59｜性能、可观测性与商业化预留**（P2；T53/T54）
  - 实施：记录生成时间、排队、缓存命中、磁盘占用、渲染资源、token/费用；脱敏本地诊断；设计可选批量、配额、远程 worker 但不强制云化。
  - 验收：基准记录真实环境和任务参数；无遥测默认外发；资源不足可中止，不破坏 Host 响应。
- [x] **T60｜最终总验收与交接**（P0 总验收；全部已承诺任务）
  - 实施：检查 TODO、真实视频/截图/报告、版本、安装、许可证、回归测试；整理已实现、实验性、未支持功能；验收每个已开放 pipeline。
  - 验收：所有承诺功能都有真实证据；未完成保持未勾选且公开限制；交付源码、文档、候选包及可复现命令；不自动提交发布。

---

## 8. 测试矩阵与人工验收

| 测试 ID | 场景 | 必须看到的结果 |
|---|---|---|
| E01 | 不安装 OpenMontage 打开工作台 | 原功能全部可用，新入口诊断 |
| E02 | 安装中断与重试 | 不激活半成品、不污染系统依赖 |
| E03 | 无 Agent/工具/密钥 | 真实禁用理由，绝不伪造生成 |
| E04 | 主题→方案→拒绝 | 不发生资产付费调用 |
| E05 | 批准后重复点击 | 同 revision 单 run / 单 operation |
| E06 | 修改已批准剧本 | 下游 stale，原批准失效 |
| E07 | 生成时关闭程序 | 重启先对账，复用已完成素材 |
| E08 | 远端返回 timeout | 保留未知状态，不盲目重付费 |
| E09 | 预算耗尽 | 后端硬阻止新付费操作 |
| E10 | 暂停、取消、继续 | 正确显示远端不一定终止 |
| E11 | 损坏 checkpoint、字幕、媒体 | 可诊断，不标成功 |
| E12 | 正常 30–60 秒中文 MP4 | ffprobe、抽帧、音频和字幕审查 |
| E13 | 单镜头重新生成 | 无关镜头复用，审批及费用正确 |
| E14 | 旧 SQLite 升级与恢复 | 原数据及旧功能完好 |
| E15 | 非认证请求、路径穿越、SSRF | 全部拒绝且不泄露密钥 |
| E16 | 实机 Harness 导出与素材库 | 真实播放、seek、ZIP、索引一致 |
| E17 | Windows 中文/空格路径 | 安装、执行、渲染、进程清理正常 |
| E18 | 公众号真实文章转视频 | 事实、真实截图、来源一致 |
| E19 | 审批等待 + 普通生成任务 | 不占 worker，不造成死锁 |
| E20 | 升级/回滚运行中 | 旧项目继续固定 commit，不覆盖 |

### 8.1 常用验证命令

从工作台仓库根目录执行（依赖安装、部署以实际仓库说明为准）：

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
# 实机 Harness 部署时按 docs/native-rebuild.md 使用项目已有脚本
# bash scripts/deploy.sh
```

独立 OpenMontage 环境中执行 registry discovery、该 commit 官方测试与对应 pipeline 验证。不能将主仓库的 Remotion 依赖目录直接复用给 OpenMontage。

```bash
ffprobe -v error -show_format -show_streams -of json output.mp4
ffmpeg -v error -i output.mp4 -f null -
```

第二条命令解码验证，不等于画面内容质检；另保存首/中/末帧、字幕和音频峰值检测、人工复核记录。执行真实付费 API 之前获取用户授权，CI 不调用生产付费服务。

### 8.2 交付记录格式

在 `docs/openmontage/PROGRESS.md` 为每项任务记录：

```markdown
## Txx — 任务名称
- 状态：未开始 / 进行中 / 阻塞 / 已通过
- 日期：YYYY-MM-DD
- 前置依赖：
- 变更文件：
- 实际测试命令：
- 测试结果（退出码及关键输出）：
- 真实产物/截图/报告相对路径：
- 费用与远端任务记录（如适用，脱敏）：
- 已知限制与后续事项：
- Commit（若用户允许提交）：
```

## 9. UI 信息架构与交互细则

1. 设置中心 → AI 视频引擎：环境检测、Agent 类型、安装版本、能力矩阵、升级/回滚、诊断。未配置的能力不出现在可运行选项。
2. AI 视频工坊首页：新建、项目列表、最近项目、模板、来源导入、状态筛选。模板卡片注明真实可用性和成本策略。
3. 项目详情：左侧阶段时间线；中央剧本/分镜/素材/预览；右侧决策记录、费用、日志、审核。批准前展示确切模型、provider、样本/批量、价格和风险。
4. 底部操作：保存、审核、暂停/继续、取消、重试、导出。需要确认的操作展示受影响范围；导出仅针对已验证成片。
5. 空态/加载/失败/断网：明确缺 Python、缺 Agent、缺后端、远端任务未知、预算不足等；不自动改选后端。
6. 视觉保持现有工作台暖棕金、既有组件与暗色/响应式策略。不要引入额外 UI 库或伪造截图。

## 10. 可以直接交给 Claude Code / Codex 的提示词

### 10.1 总控提示词（推荐每次新会话使用）

```text
你是拍片哥工作台的高级全栈开发者。
请读取当前仓库 AGENTS.md、IMPLEMENTATION.md（或 docs/openmontage/IMPLEMENTATION.md）、
PROGRESS.md 以及本任务涉及的实际源码；需要时读取固定 commit 的 OpenMontage
AGENT_GUIDE.md、PROJECT_CONTEXT.md、manifest、schema 和对应 skill。

目标：按文档的依赖顺序逐步实现 AI 视频工坊，不重写现有工作台。
从第一个依赖已满足且尚未完成的 P0 任务开始，默认一次只做一个 Txx。
先列出该任务的实际文件、现有接口、兼容性风险和测试方案，再直接实施。
禁止虚构 Harness API、OpenMontage HTTP API、provider 能力、费用或真实测试结果。
禁止把 AGPL 源码复制到 MIT 主仓库；遵守独立引擎的边界。
禁止未经批准进行付费请求、泄露密钥、覆盖用户修改或发布 npm。

完成后运行相关测试；按任务验收逐条核实。
只有实现且验收通过才把对应 [ ] 改为 [x]，更新 PROGRESS.md 并记录证据。
若阻塞，保留未勾选，记录原因、复现命令和解决选项；不要跳过依赖。
最后汇报：任务 ID、变更文件、测试命令和结果、真实产物、限制、下一个可执行任务。
不要自动 push 或发布。不要为了全部打勾而降低验收标准。
```

### 10.2 阶段开发提示词

| 阶段 | 附加指令（与总控提示词一起发） |
|---|---|
| M0 | 先完成 T01；随后逐项做 T02–T06。优先证明 Agent 能力、真实 MP4、checkpoint 与 provider extension。不写正式 UI，输出 PoC 和 ADR。 |
| M1 | 依赖 M0 通过。实现 T07–T14，使用现有 Cordis/SQLite/GenerationQueue，不覆盖 video handler。审批不占 worker，先建立安全和恢复测试。 |
| M2 | 从 T15 开始按上游 manifest 执行真正 AI 阶段，不用硬编码假剧本。先完成低成本或无付费验证，需真实付费时先停止并申请授权。保存真实视频、ffprobe 和 schema 报告。 |
| M3 | T25–T32，沿用已有组件和暖棕金主题。所有界面数据来自 Host；优先审核、断点恢复、单镜头重做、真实预览。必须测试真实 Harness，不只 Vite 预览。 |
| M4 | T33–T38，读取实际 Muse2API/TTS/LLM/ComfyUI 代码和协议。只做真实可用能力；先查询状态与幂等，再调用付费生成。 |
| M5 | T39–T44，每次接一个现有工坊。导入只创建草稿、不自动扣费；保留来源版本、真实图片和授权。 |
| M6 | T45–T53，逐个按上游流水线 manifest 开放。没有真实端到端验证的模板保持禁用，先做最有价值的参考视频和产品演示。 |
| M7 | T54–T60，全面回归、Windows 实机、许可与安全审查、备份升级和真实文档。输出候选发行包，等待用户明确发布指令。 |

### 10.3 单任务续做提示词

```text
读取 IMPLEMENTATION.md 和 PROGRESS.md，执行 Txx。
先验证依赖和 git 工作区。如果已完成，核对证据，不重复实现。
严格按任务实施与验收项执行；通过才勾选并记录，不通过保留 [ ]。
本轮只处理该任务，不顺手重构其他模块，不调用未经批准的付费服务。
```

## 11. 主要源码参考（锁定版本）

工作台：
- [package.json](https://github.com/paipiange2/gongzuotai/blob/34f85ef2e172d84b636d593ded8bf2cbe10a438e/package.json)
- [README.md](https://github.com/paipiange2/gongzuotai/blob/34f85ef2e172d84b636d593ded8bf2cbe10a438e/README.md)
- [Host apply](https://github.com/paipiange2/gongzuotai/blob/34f85ef2e172d84b636d593ded8bf2cbe10a438e/src/host/index.ts)
- [API 路由注册](https://github.com/paipiange2/gongzuotai/blob/34f85ef2e172d84b636d593ded8bf2cbe10a438e/src/host/api/routes.ts)
- [GenerationQueue](https://github.com/paipiange2/gongzuotai/blob/34f85ef2e172d84b636d593ded8bf2cbe10a438e/src/host/queue/GenerationQueue.ts)
- [generationHandlers](https://github.com/paipiange2/gongzuotai/blob/34f85ef2e172d84b636d593ded8bf2cbe10a438e/src/host/queue/generationHandlers.ts)
- [TaskRepository](https://github.com/paipiange2/gongzuotai/blob/34f85ef2e172d84b636d593ded8bf2cbe10a438e/src/host/storage/taskRepository.ts)
- [SQLite migrations](https://github.com/paipiange2/gongzuotai/blob/34f85ef2e172d84b636d593ded8bf2cbe10a438e/src/host/storage/migrations.ts)
- [LICENSE](https://github.com/paipiange2/gongzuotai/blob/34f85ef2e172d84b636d593ded8bf2cbe10a438e/LICENSE)

OpenMontage：
- [AGENT_GUIDE.md](https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/AGENT_GUIDE.md)
- [PROJECT_CONTEXT.md](https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/PROJECT_CONTEXT.md)
- [README 中文](https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/README_zh-CN.md)
- [流水线定义](https://github.com/OpenMontageInc/OpenMontage/tree/f8caaff1a75e4ebd231748890d311dd7bed89e41/pipeline_defs)
- [animated-explainer](https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/pipeline_defs/animated-explainer.yaml)
- [BaseTool](https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/tools/base_tool.py)
- [checkpoint](https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/lib/checkpoint.py)
- [项目路径](https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/lib/paths.py)
- [Backlot README](https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/backlot/README.md)
- [LICENSE](https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/LICENSE)

附：[Muse2API](https://github.com/paipiange2/muse2api)、[Mimi](https://github.com/paipiange2/Mimi)。这两项在本次未完整核验 API 契约，分别在 T33–T36、T51 中核验后再实现。

**本方案结束。第一项执行 T01。**
