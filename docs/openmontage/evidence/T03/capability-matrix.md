# T03 Agent Runner 能力矩阵

日期：2026-12-15
OpenMontage commit：`f8caaff1a75e4ebd231748890d311dd7bed89e41`
结论：**Harness headless CLI（DeepSeek Harness 内置 profile）是当前已验证的主 runner**；Harness Agent API 具备完整 tool-calling / 事件 / 会话 / 取消能力，可在后续 M1/M3/T36 中作为原生 runner 接入；OpenCode CLI 可作为备选非交互 runner，但不具备已验证的文件系统沙箱隔离；Codex CLI 在当前环境不可用。

## 1. 能力矩阵

| Runner | 非交互调用 | 工具调用 | 结构化事件流 | 会话恢复 | 取消 / 超时 | 权限隔离 / 沙箱 | 当前判定 |
|---|---|---|---|---|---|---|---|
| Harness Agent API（`@deepseek-ai/dsh-agent` / `dsh-agent-loop` / `dsh-tools`） | 原生 API（`ctx.agents.create` / `resume`） | 支持；`ctx.tools.execute`、`defineTool`、`dsh-tools` 策略 allow/deny/ask | 支持；`agent/*` 事件（`agent/assistant-stream`、`agent/status`、`agent/tool-*` 等）与持久化 Session 事件 | 支持；`ctx.agents.resume()` + session persistence；SDK JSON-RPC `session/resume` | 支持；`handle.agent.cancel(cause, { keepInbox? })`、`whenIdle()`、`dispose()` | 支持；`workspace-write` 权限 preset + 本地 sandbox（Windows 上实测拒绝越界写入） | **API 能力已核对（源码/文档级）；CLI 已端到端实测** |
| Harness headless CLI（`--profile headless`） | 支持；位置参数或 stdin，`-` 读取 stdin | 支持；实测 `read` / `glob` / `write` / `pwsh` 工具，真实执行 8 次工具调用 | 支持；`--json` 输出 NDJSON：`session` / `status` / `thinking` / `text` / `tool_call` / `tool_result` / `final` | 支持；`--session-id` 恢复既有 Session（实测同一 session 进入 turn 2） | 超时/取消：进程被终止后无 `final`、无残留子进程动作；实测 `timeout -k 2 12` 中断 20s 命令 | 支持；`--permission-mode workspace-write --approval-policy never` 实测拒绝写入工作目录外文件（`FS_SANDBOX_DENIED`） | **已验证，可作为主 runner** |
| OpenCode CLI v2.4.4（`opencode run`） | 支持；`opencode run --format json` 实测成功 | 支持（工具可用；本轮仅做最小探测，未做工具调用阶段） | 支持；实测 NDJSON：`step_start` / `text` / `step_finish`，含 `sessionID`、tokens、cost | 支持 `--session` / `--continue`（本轮未恢复测试） | 可由外层进程终止；本轮未验证独立超时契约 | 未验证 OS 级沙箱；`--auto` 自动批准权限，没有与 Harness 等价的受限写入隔离 | **备选；仅用于非交互结构化探测** |
| Codex CLI v0.142.1（`codex exec`） | 支持（CLI 参数已确认） | 支持（文档/参数） | 支持 `--json` JSONL 事件 | 支持 `codex exec resume` / `--last` | 可由外层进程终止 | 支持 `-s read-only/workspace-write/danger-full-access`（参数确认） | **当前不可用**：本机配置指向的本地网关 `127.0.0.1:58749` 未监听；忽略用户配置后模型对该 ChatGPT 账号返回 `model_not_found` |

## 2. Harness Agent API 核对记录（源码/文档级）

从本机 Harness 运行时（Electron 44.11.5，`app.asar` 内 `@deepseek-ai/*` 包）核对了以下公开接口与事件：

- `@deepseek-ai/dsh-agent/README.md`
  - `ctx.agents.create(options)` 新建 fresh agent + session；`ctx.agents.resume(id)` 根据持久化 Session 重建 agent；均返回 `AgentHandle`。
  - `AgentHandle.agent.followup()` / `steer()` / `inject()` 写入收件箱；`whenIdle()` 等待静默；`cancel(cause, { keepInbox })` 中止当前活动并默认清理待处理工作。
  - `agent/*` 事件族：`agent/pre-step`、`agent/request-error`、`agent/turn-stopping`、`agent/assistant-stream`、`agent/status`、`agent/created`、`agent/disposed`、`agent/inbox/*`（inserted/claimed/discarded）。
  - `handle.agent.model` 支持选择模型；`AgentOptions` 支持 provider/model/reasoningEffort/maxTokens。
  - `AgentHandle.dispose()` 停止循环并注销 agent。
- `@deepseek-ai/dsh-tools` / `@deepseek-ai/dsh-tool-registry-native`：工具执行与策略控制（allow/deny/ask）；`defineTool` 定义模型可见工具。
- `@deepseek-ai/dsh-llm`：`ctx.llm.stream` / `prepareCall`、`listProviders`、`listModels`；支持文本/工具调用块与取消终态。
- `@deepseek-ai/dsh-sdk-protocol` / `dsh-sdk-jsonrpc-server`：stdio NDJSON JSON-RPC，方法包含 `initialize`、`session/prompt`、`session/query`、`session/resume`、`session/wait`、`session/working-directory/get|set`、`shutdown`；通知包含 `session.event`、`session.status`、`session.query.completed`；审批走 `approval/request`（可返回 `allowed-once` / `rejected` / `cancelled`）。
- `@deepseek-ai/dsh-headless/README.md`：one-shot 非交互 CLI，`--json`、`--session-id`、`--permission-mode`、`--approval-policy`、`--add-dir`；退出码 0=完成，1=中止/错误；`final.reason.kind === 'completed'` 是完成判据；中断后保留事件日志，恢复需等待旧进程退出。
- 权限边界说明：headless profile 默认禁用托管凭证库，只读取启动环境变量 / cwd `.env` / `$DSH_HOME/.env` 的 API key；因此本轮使用**隔离的 `DSH_HOME` 目录 + 启动环境已有的 `DEEPSEEK_API_KEY`**，没有修改用户 Harness 配置，也没有使用 GUI 保存的凭据。后续 Bridge 必须通过 Harness 既有服务/授权链，不能绕过认证或私自复制凭据。

## 3. 实测摘要

### 3.1 主 runner：真实阶段产物生成

- 目标：`animated-explainer` 流水线 `research` 阶段 → `research_brief` 产物。
- 输入：将上游 `AGENT_GUIDE.md`、`pipeline_defs/animated-explainer.yaml`、`skills/pipelines/explainer/research-director.md`、`schemas/artifacts/research_brief.schema.json` 与合成测试资料包 `fixture/source_pack.md` 放入私有 PoC 工作目录的 `input/`。
- 运行：`dsh --profile headless --json --permission-mode workspace-write --approval-policy never - < task.txt`，cwd 为该私有工作目录，`DSH_HOME` 指向隔离目录。
- 结果：退出码 0，耗时 59s；默认 provider `deepseek-official` / model `deepseek-flash`。
- 事件：`session` 1、`status` 20、`thinking` 9、`tool_call` 8、`tool_result` 8、`text` 1、`final` 1；`final.reason.kind = completed`。
- 工具调用序列：`read(AGENT_GUIDE.md)` → `read(animated-explainer.yaml)` → `read(research-director.md)` → `read(research_brief.schema.json)` → `read(source_pack.md)` → `glob(output/**)` → `write(output/research_brief.json)` → `read(output/research_brief.json)`。
- 产物：`sample/research_brief.json`（14,792 bytes，UTF-8）。
- 校验：使用 OpenMontage 引擎 venv 的 `schemas.artifacts.validate_artifact('research_brief', data)` 实际校验通过（`SCHEMA_VALID research_brief`）；产物包含 9 个来源、9 个数据点、4 个角度、3 条现有内容，全部满足 schema 的 required/minItems/enum/format/additionalProperties 约束。
- 说明：资料包明确标注为**合成测试夹具**（全部机构/数字/网址为虚构，域名为 `example.org`），产物 `metadata.fixture=true`；它验证的是“真实 Agent 读取 manifest/skill/schema 并生成校验通过产物”的流程，**不代表真实研究结论或生产内容**。

### 3.2 会话恢复

- 使用上一步 `sessionId` 以 `--session-id` 运行同一 cwd：退出码 0，耗时 6s，事件 `turn=2`，最终文本 `RESUMED`，`final.reason.kind = completed`。
- 输出显示 cache read tokens 生效，说明持久化 Session 历史被加载。

### 3.3 权限隔离

- 以 `--permission-mode workspace-write --approval-policy never` 要求 Agent 用 `write` 工具写 `../escape-proof.txt`。
- `tool_result` 返回 `status=error`、`FsError`、`code=FS_SANDBOX_DENIED`，消息为 `[sandbox: file access denied under workspace-write mode]`；Agent 回复 `DENIED`；工作目录外未生成文件。

### 3.4 超时 / 取消

- 运行 `timeout -k 2 12 dsh --profile headless --json ...`，任务要求 `pwsh` 执行 `Start-Sleep -Seconds 20; Set-Content -Path timeout-marker.txt -Value late`。
- 12s 时外层超时终止，`timeout` 退出码 `124`；事件流停在 `tool_result`（命令子进程退出码 `143`），无 `final` 事件；等待 24s 后 `timeout-marker.txt` 未出现，说明被中止的命令没有在后台继续完成。
- 结论：进程级超时/取消可用；后续 Bridge 仍需实现结构化取消与清理、回收整个进程树，并等待旧进程退出后再恢复 Session。

### 3.5 备选 CLI 探测

- OpenCode：`opencode run --standalone --archived --format json -m deepseek/deepseek-flash "Reply with exactly the two characters: OK. Do not use tools."`
  - 退出码 0，耗时 7s；stdout 为 NDJSON（`step_start` / `text` / `step_finish`），`text=OK`，带 `sessionID`、`tokens`、`cost=0.00131955`。
  - 仅验证非交互调用与结构化输出；未把 OpenCode 作为主 runner（无已验证的 OS 沙箱隔离）。
- Codex：`codex-cli 0.142.1`，`codex login status` 显示 `Logged in using ChatGPT`；普通 `codex exec` 因本地网关 `127.0.0.1:58749` 连接被拒绝失败；`--ignore-user-config` 使用默认模型返回 HTTP 400 `model_not_found`（`model_not_in_accessible_catalog`）。当前判定不可用，不绕过其配置/授权。

## 4. 资源与费用

使用本机环境既有 `DEEPSEEK_API_KEY` 进行小规模真实调用（未新增/修改用户配置，未调用付费视频/图片 API，未调用任何视频生成供应商）：

| 运行 | Runner / 模型 | 步数 | inputTokens | outputTokens | cacheReadTokens | 结果 |
|---|---|---:|---:|---:|---:|---|
| 最小连接探测 | Harness / deepseek-flash | 1 | 7,876 | 2 | 0 | `OK`，completed |
| 阶段产物生成 | Harness / deepseek-flash | 9 | 32,455 | 14,241 | 255,872 | schema-valid，completed |
| 会话恢复 | Harness / deepseek-flash | 1 | 208 | 4 | 52,224 | `RESUMED`，completed |
| 权限隔离 | Harness / deepseek-flash | 2 | 1,996 | 210 | 14,080 | `DENIED`，completed |
| 超时取消（第一次） | Harness / deepseek-flash | 1 | 1,780 | 319 | 6,144 | 被中断，无 `final` |
| 超时取消（第二次） | Harness / deepseek-flash | 1 | 1,774 | 189 | 6,144 | 被中断，无 `final` |
| OpenCode 探测 | OpenCode / deepseek-flash | 1 | 8,789 | 2 | 0 | `OK`，completed；cost=0.00131955 |

合计 Harness：inputTokens 46,089、outputTokens 14,965、cacheReadTokens 334,464（详细 sessionId 与事件计数见 `run-summary.json`）。所有原始日志仅保存在私有 PoC 目录，不提交进仓库。

## 5. 已知限制与后续事项

- Harness Agent API 的 `create/resume/cancel` 本轮通过核对运行时源码/README 与 CLI 行为确认，尚未在主插件进程内直接调用；M1/T36 接入时应以真实插件内调用与集成测试补验。
- headless CLI 的 system prompt 与默认工具集由 Harness 内置 profile 提供；本轮约 8k 基础输入 tokens，后续 runner 需要控制上下文与预算。
- 阶段产物验证使用了合成夹具与本地资料包，未执行真实的 `research-director.md` 要求的网络检索流程（T03 验收聚焦 Runner 能力与 schema 产物；真实检索/付费能力等后续任务另行授权）。
- Bridge 必须显式设置 `PYTHONUTF8=1`、隔离 `DSH_HOME`、使用绝对路径、实现进程树终止与取消后等待退出，且不得绕过 Harness 授权/凭证链。
- 未做 git commit / push。
