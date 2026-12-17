# ADR 0001：工作台与 OpenMontage 集成边界

- 状态：已接受（仅限内部测试）；商业分发审查未通过，不能据此对外发布
- 日期：2026-12-15
- 适用任务：T06（前置 T01–T05 已通过）
- 关联证据：
  - `docs/openmontage/BASELINE.md`
  - `docs/openmontage/evidence/T02/COMMANDS.md`
  - `docs/openmontage/evidence/T03/capability-matrix.md`、`docs/openmontage/evidence/T03/COMMANDS.md`
  - `docs/openmontage/evidence/T04/COMMANDS.md`
  - `docs/openmontage/evidence/T05/COMMANDS.md`、`docs/openmontage/evidence/T05/verify-report.json`

## 1. 背景与约束

拍片哥工作台（`paipiange`，MIT，DeepSeek Harness 原生插件）需增量接入 OpenMontage（固定 commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`，AGPL-3.0，Python 工具 + YAML 流水线 + Markdown Skill + JSON Schema）。已完成验证：

- T02：独立引擎目录、独立 Python 3.11 venv、独立 Node 22、真实 FFmpeg/Remotion 最小渲染与中文路径测试。
- T03：Harness headless CLI 能真实执行阶段任务、生成 schema-valid 产物、恢复会话、workspace-write 越界写被 `FS_SANDBOX_DENIED` 拒绝、超时可中断；OpenCode 可用但沙箱未验证；Codex 当前不可用。
- T04：检查点 schema、历史归档、前置闸门、半写入保护、损坏检查点 fail-closed、`events.jsonl` 与 `$OPENMONTAGE_PROJECTS_DIR` 归属已验证。
- T05：上游无外部 entry point 自动加载器；存在 `ToolRegistry.register`/`register_module`/`discover(package_name=...)` 进程内扩展与 selector 按 capability 自动发现；FFmpeg 真实编码成功、Remotion 真实渲染成功但需显式浏览器、HyperFrames `doctor` 成功（npm 0.10.46，Apache-2.0）；许可见第 4 节。

强制约束：

- 工作台主仓库保持 MIT，不复制 AGPL 源码/Skill/Schema 文件到主仓库；不修改用户现有功能、不绕过 Harness 认证/连接/模型服务暴露私有 API 或供应商密钥。
- 未经用户同意不调用付费 API、不发布正式版本、不修改用户实际配置、不提交密钥/个人数据/日志/数据库。
- Bridge 不得接受任意命令字符串、任意 Python import、任意文件路径；新增能力默认 feature flag 可关闭。
- 所有“能力可用”必须以真实探测/验证为准，不得用 mock、虚构 UI 或单次 LLM 调用冒充生产完成。

## 2. 决策

### 2.1 总体边界：独立引擎 + 独立 AGPL Bridge 进程 + stdio NDJSON（选定）

```text
Harness Client (MIT, .pa-root UI)
  -> Harness Host API (认证/路由/SQLite/GenerationQueue)
    -> VideoStudioService / AgentRunner (MIT 侧)
      -> spawn(独立 Bridge 可执行, {shell:false})
        == stdio NDJSON 请求/响应/事件 ==
          Bridge (独立 AGPL 发行单元，持有/导入 OpenMontage)
            -> 固定 commit 引擎 repo + 独立 venv + 独立 Node
            -> OPENMONTAGE_PROJECTS_DIR 下独立项目目录
            -> 真实工具/selector/checkpoint/事件
            -> 子进程: Harness headless CLI / Remotion / FFmpeg / 可选 HyperFrames
            -> 可选 Host Provider Gateway 或受控环境变量获取 provider 能力
```

- 主工作台只新增 MIT 侧 `EngineManager`、`BridgeClient`、`AgentRunner`、`VideoStudioService`、协议类型与路由；不打包 OpenMontage 源码、Python 环境或 AGPL Skill。
- Python Bridge 放入独立私有仓库/发行目录（AGPL-3.0 许可，附源码提供方式与版本/补丁记录），不进入 MIT 主仓库。Bridge 只负责环境探测、协议校验、白名单工具执行、参数/产物 schema 校验、checkpoint 读写、路径边界、事件转发；不承担创意编排，创意流程由读取上游契约的 Agent 完成。
- 进程启动使用绝对路径、参数数组、`shell:false`；不拼接 shell 命令；显式设置 UTF-8 环境与最小环境变量集合。
- 首版仅 Windows；macOS/Linux 在具备独立测试证据后开放。

### 2.2 备选方案与取舍

| 方案 | 说明 | 结论 | 原因 |
|---|---|---|---|
| A. 直接嵌入/复制上游源码 | 把 `lib/`、`tools/`、skills、schemas 复制进 MIT 主仓库或由插件打包 | 拒绝 | AGPL-3.0 传染性与源码提供义务；依赖 Python/Node 环境与上游升级耦合；违反“不复制 AGPL 源码到 MIT 仓库” |
| B. 独立引擎 + 独立 Bridge + stdio NDJSON | 本 ADR 选定方案 | 采用（内部测试） | 无监听端口；生命周期与取消由父进程控制；易做协议白名单与日志脱敏；边界清晰；符合 T02–T05 实测结果 |
| C. 本机 loopback HTTP/JSON-RPC 服务 | Bridge 监听 `127.0.0.1`，Host 带认证 token 调用 | 暂不采用 | 增加端口占用、认证、CSRF/DNS rebinding、服务残留与多任务并发面；首版本地单用户 stdio 足够；如未来需要长驻多客户端再单独立项评估 |
| D. 进程内直接 import Python | 在宿主内嵌 Python 或把 Bridge 编译进插件 | 拒绝 | Electron/Harness 运行时耦合、ABI/环境风险、AGPL 混合边界更不清、崩溃影响宿主 |
| E. 只在 UI 模拟/单次 LLM 调用 | 不启动真实引擎 | 拒绝 | 违反不得模拟生成结果/绕过上游规则的硬约束 |

### 2.3 Provider 扩展策略（依据 T05）

- 首版不修改上游现有 provider 文件；复用/适配 Muse2API、现有 TTS、ComfyUI、LLM 时，在 Bridge 所属私有 fork/overlay 或 Bridge 进程内适配模块中实现 `BaseTool`，通过 `register_module()` / `discover(package_name=...)` 注册，再由既有 selector 按 capability 发现。
- 该注册能力仅用于 Bridge 预置的编译期/代码库内 allowlist 类型；**不得**把 `register_module`/`discover`/import 路径暴露给用户输入或 LLM 输出，不得接受任意 Python import（同时满足 IMPLEMENTATION 4.1 的安全契约）。
- 若某个 provider 必须通过 `tools/` 树内文件发现，则放在独立私有 AGPL fork 中并记录补丁/patch 与许可；不把改动提交到上游不相关仓库，不把 fork 源码复制进 MIT 仓库。
- 成本声明遵循 `estimate_cost()`/`dry_run()`/`PriceQuoteRequired`/`CostTracker`；未知价格不得当作 0，付费调用仍需用户显式授权与预算预留。

### 2.4 Agent 策略

- 主 Runner：T03 实测通过的 Harness headless CLI（`--profile headless --json`），使用隔离 `DSH_HOME`，`--permission-mode workspace-write`、`--approval-policy never`，把工作目录限定到该阶段工作区，经 `--add-dir` 仅暴露必要只读输入目录。
- 备选：OpenCode v2.4.4（非交互 JSON 输出已验证，但 OS 级沙箱/权限隔离尚未验证，默认关闭）；Codex 当前不可用（本地网关离线/模型不可访问），不得自动绕过用户配置。
- 阶段提示必须让 Agent 读取上游 `AGENT_GUIDE.md`、`PROJECT_CONTEXT.md`、当前 pipeline manifest、阶段 skill、相关 Layer 3 skill 与 schema；不得用单个通用 prompt 替代。
- Agent 只允许在阶段工作区写产物；Bridge 负责把产物映射/校验到项目 `artifacts/`，通过上游 `validate_artifact` 与 `write_checkpoint` 落盘；Agent 不得直接改 SQLite、宿主配置、引擎安装目录或越界路径。
- 取消/超时由 Runner 终止进程树并等待退出；T03 已验证 `timeout` 12s 中断后子命令未在后台继续，但 Windows Job Object/进程树封装需在 M1/T55 实现并补集成测试。
- 付费工具与网络默认不开放给阶段 Agent；只有用户批准的 stage/budget/provider 才由 Bridge 注入能力，调用前做预算估算/预留/对账；远端任务未知状态必须进入待对账，不得伪造完成。

### 2.5 目录与版本边界

```text
<storageRoot>/                      # 由现有 storage/paths 解析，不硬编码盘符/用户名
  openmontage/
    engines/<commit>/
      repo/                         # 固定 commit 独立 checkout（只读运行，升级走 staging）
      venv/                         # 独立 Python 3.11 环境
      node/                         # 独立 Node 运行时（按需）
      install-state.json            # 无凭证，仅版本/校验/阶段
    projects/<uuid>/                # OPENMONTAGE_PROJECTS_DIR 根
    exports/<uuid>/<revision>/
    logs/                           # 脱敏、轮转
```

- 项目创建时记录 engine commit、Bridge 协议版本、pipeline manifest hash、Agent 类型；运行中禁止升级引擎，旧项目保留旧版本可恢复路径。
- 固定 commit 的引擎目录与镜像/缓存由 EngineManager 管理；默认 opt-in 安装，不自动改系统全局 PATH，不在仓库/项目目录存凭证。
- 私有 Bridge 与引擎 fork 独立版本化；工作台只依赖协议版本（`protocolVersion`），`hello` 握手不兼容即 fail closed。

### 2.6 密钥路径与 Provider Gateway

- 真实 API Key/Access Token/Cookie/密码只允许存放在用户本机未跟踪配置目录（如现有工作台配置/`~/.dsh` 运行时数据、`.env.local`）；不写入引擎仓库、项目目录、checkpoint、events、日志、SQLite 业务表明文导出或 Git。
- 默认路径：用户显式批准的任务，由 Host 通过受控方式向 Bridge/子进程注入最小权限、短生命周期环境变量；日志输出前做脱敏，prompt/事件不包含密钥。
- 若必须复用 Host 侧既有 Muse2API/LLM/TTS/ComfyUI 配置，Provider Gateway 作为可选模块：仅监听 `127.0.0.1` 随机端口，scoped 单次/短 TTL token，方法与请求体白名单、大小/超时限制，禁止 `0.0.0.0` 与任意 URL 代理；每次调用记录审计但不落密钥。
- 引擎/Bridge 无权读取宿主全部设置；只暴露本次任务所需 provider capability 的最小接口。

### 2.7 协议与安全契约（概括，详细 schema 在 M1 实现）

- UTF-8 NDJSON，一行一条消息；stdout 只输出协议消息，stderr 只输出脱敏日志；严格 JSON schema、请求/响应大小上限、超时、`requestId` 关联、事件 `seq` 单调与断线重放/重置。
- 方法 allowlist（`hello`/`health`/`capabilities.list`/`pipelines.list|get`/`project.init|read`/`artifact.validate|list`/`tool.estimate|execute|status`/`checkpoint.read|write`/`run.cancel` 等）；未知方法/协议版本不兼容直接拒绝。
- 路径边界：项目 ID 仅允许受限字符集；所有文件参数归一化并限制在对应项目根目录内，拒绝目录穿越、符号链接逃逸、UNC/设备路径与非预期盘符；导出/素材导入只接受哈希校验后的受支持格式。
- 工具执行只允许预注册 allowlist；`input_schema`/产物 schema 在 Bridge 侧校验；检查点损坏 JSON、缺失字段或非法产物 schema fail-closed，`.json.tmp` 不得当作正式检查点读取；`init_project` 重建损坏 marker 前先备份原文件。
- SQLite 为工作台业务/审批/预算投影权威，OpenMontage 项目目录为生产产物/检查点权威；同步基于 revision/hash，禁止双向盲写或直接篡改 checkpoint JSON 绕过上游函数。

## 3. 威胁模型

### 3.1 资产与参与者

保护资产：
- 宿主 provider 密钥、Harness/引擎连接凭证、用户素材与项目文件、SQLite 数据、导出文件、日志。
- 引擎/Bridge 源码与安装完整性、检查点与审批记录完整性、预算/账本。

参与者/输入：
- 本地用户（授权操作者）；恶意或被污染的外部网页/资料/用户上传素材/模型返回内容（可能含 prompt injection）。
- 阶段 Agent（受控但可能被提示注入诱导写恶意 HTML/脚本/异常路径）。
- 本机其他未授权进程/本地用户；不可信 npm/pip 包或更新源。
- 付费/外部 provider 响应、远端任务状态未知。

### 3.2 信任边界

1. UI ↔ Host：沿用 Harness 现有认证/连接与路由保护；不绕过。
2. Host ↔ Bridge：本地 stdio 子进程边界；协议消息不可信，需大小/字段/方法/路径校验与超时。
3. Bridge ↔ 引擎 Python：同一信任进程内；只调用正式 API/白名单模块，禁止动态执行任意用户代码/import。
4. Agent ↔ 阶段工作区：workspace-write 沙箱（T03 实测越界写被拒）；仍需桥接层校验产物路径/schema，防提示注入写入恶意内容。
5. 引擎 ↔ 外部 provider/npm/pip：网络边界；默认不自动调用付费 API，不自动升级依赖；固定版本并校验。
6. 渲染器 ↔ HTML/媒体：Remotion/HyperFrames 会运行/渲染 HTML/JS，浏览器在无凭证的隔离环境中执行；FFmpeg 处理不可信媒体文件存在解析器攻击面。

### 3.3 主要威胁与缓解

| 威胁 | 缓解措施（本 ADR 约束） |
|---|---|
| 提示注入诱导 Agent 越界读写/外传密钥/调用付费接口 | workspace-write + `approval-policy never`（拒绝即失败）；阶段工作区最小输入副本；不向 Agent 环境注入无关密钥；工具/网络经 Bridge allowlist；预算审批强制；产物 schema 与路径校验 |
| 任意 Python import / 工具注册滥用 | 只允许 Bridge 代码库内预定义适配器；不暴露 `register_module`/`discover`/路径给外部输入；unknown method / unknown tool 拒绝 |
| 任意命令/参数注入 | `spawn(absolute, args, {shell:false})`；禁止拼接字符串命令；限制 FFmpeg/HyperFrames 参数白名单和输入协议（如禁 `concat` 任意远程 URL）；校验输出路径 |
| 路径穿越/符号链接/UNC 泄漏 | 规范化 + 项目根约束 + 拒绝逃逸/链接；项目 ID 白名单；导入导出 hash/格式校验；不在日志打印本机用户名绝对路径 |
| 密钥泄漏到日志/产物/checkpoint/prompt | 最小注入环境变量；日志脱敏与轮转；提交前扫描；错误消息截断且过滤 env/headers；Provider Gateway scoped token 短 TTL |
| 损坏/撕裂检查点被误认为完成 | fail-closed；捕获 `JSONDecodeError`/`CheckpointValidationError` 转结构化待对账；忽略 `.json.tmp`；备份损坏 marker；历史归档只追加 |
| 远端任务状态未知/重复扣费 | 幂等键 + SQLite 运行凭证 + 待对账状态；取消/超时后先查询/对账；不把未知当作成功或 0 成本 |
| 不可信渲染内容执行/本地文件读取 | 浏览器进程无宿主密钥、受限文件访问、短超时；渲染后产物校验；HTML 模板只来自受控阶段工作区，不加载任意远程脚本（或显式限制） |
| 供应链/升级风险 | 固定上游 commit、锁定依赖/哈希、安装状态记录；升级走 staging 验证与原子切换；不自动跟随上游 main |
| 许可合规风险（AGPL 等） | 独立仓库/发行单元与源码提供记录；不复制 AGPL 文件进 MIT 仓库；发布前 T56 人工/法务审查 |

残留风险：
- 阶段 Agent 仍可能在允许的工作区内生成恶意或错误内容，Bridge 只能做结构/schema/路径与策略限制，无法证明内容真实性。
- 浏览器/FFmpeg/Node/Python 自身 0-day 与解析器漏洞无法完全消除，只能缩小暴露面、固定版本、限制输入与隔离权限。
- Prompt injection 无法仅靠提示防御，必须依赖外部工具/网络/预算/路径硬限制；M1 实现时需安全测试用例覆盖。

## 4. 许可核查记录与义务

T56 复核日期：2026-12-17；审核人：Paipiange Codex；机器可读清单：根目录 `SBOM.json`；完整声明：`THIRD_PARTY_NOTICES.md`；验收记录：`docs/openmontage/evidence/T56/COMMANDS.md`。以下“T56 处置”仅针对当前 MIT 插件仓库与 npm 发行包，不构成法律意见。

| 组件 | 核查结果（T01/T02/T05/T56） | 义务/风险 | T56 处置与发行状态 |
|---|---|---|---|
| OpenMontage 引擎 | 上游仓库 LICENSE 为 AGPL-3.0（固定 commit `f8caaff...`） | 分发修改版/衍生作品需按 AGPL 提供对应源码与许可；如向网络用户提供修改版服务，需履行 AGPL §13 对应源码提供义务 | **不阻塞当前 MIT 插件发行**：不复制 AGPL 源码到 MIT 仓库/npm 包；仅由安装器在用户本机隔离目录克隆固定 commit，独立进程运行；对外分发引擎本身时须附 AGPL-3.0 LICENSE/源码提供说明 |
| 独立 Bridge / fork | 独立私有仓库为 AGPL-3.0 发行单元，仅 MIT 侧保留 `BridgeClient` 与协议 schema | 记录补丁/版本/源码获取方式；不得把 AGPL 代码移入 MIT 仓库；分发时附 LICENSE/NOTICE/第三方声明 | **独立边界已落实**：主仓库与 npm 包不含 Bridge Python 实现；对外分发 Bridge 时按 AGPL 附对应源码与许可 |
| Remotion | `remotion` 及 `@remotion/*` 4.0.542 为 Remotion License 双重许可（非 OSI）；部分包 package.json 为 `Unknown`/`UNLICENSED`（`@remotion/effects`） | 个人、≤3 人营利组织、非营利组织、评估使用免费；>3 人营利公司需 Company License；禁止出售/再许可 Remotion 衍生品 | **已披露的商用用户责任**：npm tarball 不再分发 Remotion 源码/二进制，`dependencies` 由 npm 安装；`THIRD_PARTY_NOTICES.md` 与 SBOM 如实标注 11 个包及 Company License 触发条件；捆绑 Remotion 的发行或对外服务前需复核/取得授权 |
| FFmpeg | 本机 `7.1-full_build`，含 `--enable-gpl --enable-version3`（GPL-3.0-or-later） | GPL/version3 二进制若随产品分发，需履行对应源码/许可提供义务 | **已规避随包分发风险**：仅调用用户 PATH 中的外部二进制，不随 npm 包/源码发行；文档提示 GPLv3 义务与 LGPL 备选 |
| HyperFrames | npm `hyperframes@0.10.46`，Apache-2.0 | Apache-2.0 需保留版权/许可声明与 NOTICE；依赖/离线/打包需审计 | **当前不启用、不打包**：运行时禁用且不在 npm tarball；将来启用/捆绑前重新审计 |
| Node.js | 引擎隔离 `v22.23.4`（官方分发） | MIT；分发 Node 二进制需附许可声明 | **不随插件包分发**：安装器从 nodejs.org 下载并校验 SHA-256；SBOM 记录版本与 MIT |
| 字体 | Noto Sans SC / Source Han Serif SC Heavy，OFL-1.1 | 随软件分发需附版权声明与完整 OFL 文本；不得单独出售字体 | **已修正**：npm 包不含 `.woff2`；源码仓库保留字体、`LICENSES.md` 与完整 `OFL.txt`；运行时下载字体同时缓存两份许可文件并校验 SHA-256 |
| 音乐/音效/素材/模型/第三方 provider | 不内置模型权重、音乐、音视频素材；用户自配 Muse2API/ComfyUI/TTS/RedFox | 不得默认假设“网上可下载=可商用”；服务商 ToS 与生成内容条款需用户核验 | **当前发行边界内无捆绑风险**：素材/模型/provider 均为用户自行导入或配置，RedFox 为外部付费 API；后续新增内置素材前必须记录来源/许可元数据 |

## 5. 已确认 / 未确认与阻塞项

### 5.1 已确认

- 工作台 MIT 与 OpenMontage AGPL-3.0 的许可差异需要在发布层面隔离处理；固定 commit 引擎、独立 venv/Node、独立项目目录与 `OPENMONTAGE_PROJECTS_DIR` 已真实可用（T02/T04）。
- Harness headless CLI 真实阶段执行、session resume、workspace-write 越界拒绝、超时中断均已实测（T03）；OpenCode 仅探测通过但沙箱未验证；Codex 当前不可用。
- 上游检查点/事件格式、历史归档、损坏 fail-closed 已实测（T04）。
- 上游扩展机制为进程内 registry/selector 自动发现，无外部 entry point 自动加载；最小自定义工具注册、成本/询价声明、真实执行与 selector 路由已实测通过（T05）。
- FFmpeg 真实编码可用；Remotion 真实渲染可用但需显式提供浏览器（默认 headless shell 下载在实测中未解压/挂起）；HyperFrames doctor 通过、npm 0.10.46 Apache-2.0，但完整 render 未验证（T05）。
- Remotion 特殊许可、FFmpeg 本地 GPL/version3 构建、OpenMontage AGPL-3.0 的许可字段/构建标志已核对并记录。

### 5.2 未确认 / 阻塞

1. **商业分发许可（T56 已按发行边界处置）**：当前 MIT 插件仓库/npm 包不捆绑 OpenMontage/Bridge AGPL 源码、Remotion 二进制、FFmpeg GPLv3 二进制、HyperFrames 或 `.woff2` 字体；`pnpm audit`/`pnpm audit --prod` 为 0 vulnerabilities。Remotion Company License 由超过 3 人的营利性使用方自行评估取得；若改变发行形态（捆绑上述组件、代理分发或对外提供修改版网络服务），必须先完成法务复核并更新 SBOM/声明。
2. **对外分发/网络服务边界**：不得把 AGPL 引擎/Bridge 源码复制进 MIT 仓库或以 MIT 再许可；分发引擎/Bridge 必须附 AGPL 许可与对应源码提供方式。仅做本地插件普通发布不构成阻塞，但仍不做未授权对外网络服务或捆绑分发。
3. **Bridge 详细安全实现未完成**：M1 需实现协议 schema/大小/超时、路径/symlink 校验、允许列表、进程树取消、日志脱敏、Budget/对账、损坏检查点恢复；本 ADR 给出约束而非已完成实现。
4. **Harness Agent API 直接集成未验证**：T03 采用 headless CLI；若后续改用进程内 SDK，需重新验证权限/取消/凭证边界。
5. **HyperFrames 完整 render、Remotion 浏览器固定/离线策略、跨平台（macOS/Linux）** 尚未验证。
6. **素材/音乐/字体/provider ToS** 未全面核查；付费 API 未授权未调用。
7. **Windows 长路径/中文路径** 在 T02 有样例验证，但完整项目文件树与导出/恢复仍需 M1/T55 实测。

## 6. 后果与后续行动

- M1（T07–T14）按本 ADR 实现：MIT 侧 EngineManager/feature flag（默认关闭、opt-in 安装、不自动改 PATH）、独立 AGPL Bridge 协议（stdio NDJSON、`hello` 版本握手、allowlist、超时/取消/日志脱敏）、SQLite 迁移/Repository、路径与进程安全、预算与审批、检查点同步（捕获损坏 JSON、忽略 `.json.tmp`、先备份 marker）。
- Provider 适配（T33/T35/T37）放在 Bridge/私有 fork 侧，经 `register_module`/`discover` 注册到 allowlist，由 selector 自动发现；保持上游现有 provider 文件不变，不向 Agent/用户暴露动态 import。
- AgentRunner 先接 Harness headless CLI；保留 OpenCode 仅作受控适配器；Codex 标记不可用，不绕过授权。
- T56 已完成许可/安全/隐私审查（2026-12-17，审核人：Paipiange Codex）并记录于根目录 `THIRD_PARTY_NOTICES.md`、`SECURITY.md`、`SBOM.json` 与 `docs/openmontage/evidence/T56/COMMANDS.md`；后续依赖或发行形态变化时必须更新这些文件并重新审查。未通过前不进行捆绑发行或对外提供修改版网络服务；`docs/openmontage/PROGRESS.md` 与 `IMPLEMENTATION.md` 保持任务状态真实。
- 任何与本 ADR 冲突的上游/源码事实，先更新本 ADR 或新增 ADR 再实施；不得为了让文档成立而破坏现有功能或绕过安全/许可约束。
