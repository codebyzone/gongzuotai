# T09 验证记录 — 共享契约与 BridgeClient

- 日期：2026-12-15
- 状态：PASS
- 说明：本文件只记录脱敏后的命令、结果与占位符；不包含本机用户名绝对路径、API Key 或供应商凭证。

## 实现摘要

- MIT 主仓库协议契约与客户端：
  - 新增 `src/shared/openmontage/protocol.ts`：协议版本 1、4 MiB 消息上限、15 个允许方法、请求/回复/事件/hello 类型与严格运行时校验（method/error/reply/event/hello）。
  - 新增 `docs/openmontage/protocol/bridge-protocol.v1.schema.json`：协议 JSON Schema（与 TS 常量对齐，独立私有仓库保留同内容副本）。
  - 新增 `src/host/openmontage/BridgeClient.ts`：绝对命令路径检查、最小环境变量白名单、stderr/错误文本脱敏、hello 握手校验协议版本与 engine commit、请求 ID 关联与并发乱序响应、pending 上限、请求超时、AbortSignal、stdout 协议消息大小限制与畸形 JSON fail-closed、事件序列单调校验、进程退出/关闭清理（Windows 使用 `taskkill /pid /T /F` 终止进程树）。
  - 新增 `src/host/openmontage/BridgeClient.test.ts`：使用真实 Node 子进程 fixture 覆盖协议 schema 对齐、脱敏、最小环境、握手、版本/commit 不符、方法白名单、并发、超时、Abort、远端错误、畸形/无效/超长消息、进程退出、事件序列、shell 元字符惰性、关闭拒绝。
- 独立私有 AGPL 仓库（非主仓库，`../paipiange-openmontage-bridge`）：
  - `LICENSE`（AGPL-3.0）、`NOTICE`、`README.md`
  - `protocol/bridge-protocol.v1.schema.json`
  - `bridge/redact.py`：凭据与用户路径脱敏
  - `bridge/openmontage_bridge.py`：只接受 `--engine-repo`、`--projects-dir`、`--allow-tools`、`--max-message-bytes`、`--version`，拒绝任意命令/未知参数；stdout 仅输出协议 NDJSON，上游 print/日志重定向至脱敏 stderr；严格信封/版本/方法/参数校验；实现 `hello`、`health`、`capabilities.list`、`pipelines.list/get`、`project.init/read`、`artifact.list/validate`、`tool.status/estimate/execute`、`checkpoint.read/write`、`run.cancel`；真实调用上游 discovery/pipeline/artifact/checkpoint/tool 函数；工具调用需显式白名单；项目路径必须为相对路径且经 realpath 校验限制在项目目录内；拒绝保留元数据文件；损坏 `project.json` 初始化前备份；上游检查点/产物 schema 失败映射明确错误码；付费/外部 API 或 quote-required 工具 fail-closed（explicit `costApproval` 预算校验）；真实事件 `tool.started/finished/failed` 单调 seq。
  - `bridge/tests/test_redact.py`、`bridge/tests/test_bridge_protocol.py`：脱敏、参数拒绝、成本授权门控单测。
- 新增真实验证脚本与报告：`docs/openmontage/evidence/T09/verify_bridge.real.ts`、`vitest.real.config.ts`、`verify-report.json`。

## 主仓库单元与集成测试

```bash
pnpm exec vitest run src/host/openmontage/BridgeClient.test.ts --reporter=dot
# 1 file / 16 tests passed（约 11.4s）
```

覆盖用例（真实 Node 子进程 fixture）：

1. TS 协议常量与 JSON Schema 对齐（方法枚举、protocolVersion、maxMessageBytes）。
2. 凭据与用户路径脱敏（Bearer、`sk-`、JSON/header/环境式键值、URL token、Windows/POSIX 用户路径）。
3. 最小环境变量构造：不泄漏父进程无关密钥变量。
4. 非绝对命令拒绝（`INVALID_COMMAND`）。
5. hello 握手、协议版本不符、engine commit 不符。
6. 本地方法白名单拒绝未知 method，参数非对象拒绝。
7. 并发乱序响应关联与 pending 上限（`TOO_MANY_PENDING`）。
8. 请求超时后忽略迟到回复且会话保持可用。
9. AbortSignal 中止在途请求且会话保持可用。
10. 远端错误映射与消息脱敏。
11. 畸形 JSON、无效 reply、未知 reply、超长消息、启动垃圾输出 fail-closed。
12. 超长出站请求在写入前拒绝且会话保持可用。
13. 进程退出拒绝 pending 请求并脱敏 stderr 日志。
14. 事件序列整数单调校验，倒序事件 fail-closed。
15. 命令路径与请求参数中的 shell 元字符保持惰性，未生成文件。
16. 关闭拒绝在途请求并阻止后续请求。

## 私有 Bridge 单元测试

```bash
python -X utf8 bridge/tests/test_redact.py
# Ran 2 tests ... OK
python -X utf8 bridge/tests/test_bridge_protocol.py
# Ran 8 tests ... OK
```

覆盖：脱敏正向/保留普通文本；缺少必要参数、未知参数、非法工具名、非法消息大小、`--version` 无路径启动、工具白名单解析；成本门控（本地免费无需授权、quote-required 拒绝、API/估价工具缺少或预算不足拒绝、零估价 API 仍要求非零预算）。

## Bridge 原始协议边界探测（真实引擎进程）

使用引擎 venv Python 启动真实 Bridge（`--max-message-bytes 1024`），通过 stdin/stdout 原始字节探测：

| 场景 | 观察结果 |
|---|---|
| 畸形 JSON | 进程退出码 2，stdout 为空，stderr 含 `MALFORMED_JSON` |
| protocolVersion=2 | 回复 `PROTOCOL_VERSION_MISMATCH` 后退出码 2 |
| 未知 method | 回复 `METHOD_NOT_ALLOWED`，进程保持可用，后续 `health` 成功 |
| 信封含多余字段 | 回复 `INVALID_REQUEST` |
| 超过消息上限 | 进程退出码 2，stdout 为空 |
| 非法 UTF-8 | 进程退出码 2，stdout 为空 |
| 非法 requestId | 进程退出码 2，stdout 为空 |
| EOF | 进程退出码 0，stdout 为空 |
| `--version` | 退出码 0，stdout 为空，stderr 输出 bridge/protocol 版本 |
| 未知参数（如 `--execute calc.exe`） | 退出码 2，stderr 含 `INVALID_ARGUMENTS` |

能力缓存在真实引擎上的复测（本地零成本工具列表改为复用已收集状态）：首次发现 166 个工具耗时 33.8s，缓存命中耗时 0.0s，返回 33 个本地零成本工具；`includeSchemas=true` 返回 `inputSchema` 且不强制计算 provider summary。

## 真实上游验证

使用已安装的固定 commit `f8caaff1a75e4ebd231748890d311dd7bed89e41` 引擎（venv Python 3.11.15）与私有 AGPL Bridge，通过 MIT `BridgeClient` 真实子进程通信；项目目录与临时产物位于系统临时目录并在 finally 中删除。

```bash
OPENMONTAGE_T09_ENGINE_ROOT="<ENGINE_ROOT>" \
OPENMONTAGE_T09_BRIDGE_DIR="<BRIDGE_DIR>" \
OPENMONTAGE_T09_REPORT="docs/openmontage/evidence/T09/verify-report.json" \
pnpm exec vitest run --config docs/openmontage/evidence/T09/vitest.real.config.ts --reporter=dot
# 1 passed | Tests 1 passed (1), duration 132.64s
```

真实结果（已脱敏写入 `verify-report.json`）：

- `result=PASS`，平台 `win32` / `x64`；总耗时 `131400ms`
- hello：`bridgeVersion=0.1.0`、`protocolVersion=1`、engine commit 匹配、Python `3.11.15`、白名单 `["video_trimmer"]`
- 真实能力发现：`toolCount=166`，状态计数 `available=36 / unavailable=128 / degraded=2`；`video_trimmer` 状态 `available`、runtime `local`、provider `ffmpeg`、白名单内；工具信息不包含 `usage_location`/`module_path`；provider summary 存在
- 流水线：13 条；`animated-explainer` 阶段顺序 `research → proposal → script → scene_plan → assets → edit → compose → publish`；未知流水线返回 `PIPELINE_NOT_FOUND`
- 产物：20 个 schema；T03 合成 `research_brief` fixture 真实校验通过；非法数据返回 `ARTIFACT_SCHEMA_INVALID`，未知 schema 返回 `ARTIFACT_SCHEMA_NOT_FOUND`
- 项目初始化：真实创建目录与 `project.json`；重复初始化保留 `existed=true`；损坏 `project.json` 先备份为 `project.json.corrupt-*` 再重建；保留名 `CON` 拒绝 `INVALID_PROJECT_ID`；含 shell 元字符的标题作为纯文本写入 marker，未生成 `pwned.txt`
- 检查点：`research` 阶段真实写入与回读，路径 `proj-t09/checkpoint_research.json`；`project.read` 返回 `completedStages=["research"]`、`nextStage="proposal"`；非法 `proposal_packet` 写入被上游 schema 校验拒绝；损坏 checkpoint 文件读取/项目读取返回 `CORRUPT_CHECKPOINT`
- 工具：`tool.status` 返回 `video_trimmer` 详情（不含绝对路径）；非白名单已注册工具 `TOOL_NOT_ALLOWED`、未知工具 `TOOL_NOT_FOUND`；`tool.estimate` 返回 `cost_status=estimated`、`estimated_cost_usd=0`、`would_execute=true`
- 真实本地工具执行：`video_trimmer` cut（0–0.5s）真实调用系统 FFmpeg 生成 `renders/out.mp4`（1998 bytes，ffprobe 时长 0.6s），返回成功、产物相对路径 `renders/out.mp4`、数据路径相对化、`costUsd=0`；事件序列 `seq=1 tool.started`、`seq=2 tool.finished`
- 路径/输入阻断：绝对路径输入 `PATH_NOT_RELATIVE`、目录穿越 `PATH_OUTSIDE_PROJECT`、保留 `project.json` `RESERVED_PROJECT_PATH`、非法操作 `INVALID_TOOL_INPUTS`
- `run.cancel` 返回 `{cancelled:false, reason:"NO_ACTIVE_RUN"}`；未知 method 在客户端本地拒绝 `METHOD_NOT_ALLOWED`
- 隐私检查：回复 JSON 中本地路径泄漏计数 0；stderr 日志本地路径泄漏 false；未出现 Bearer/sk- 密钥格式

## 全量验证

```bash
pnpm typecheck
# exit 0

pnpm test
# exit 0；Test Files 100 passed | 1 skipped (101)
# Tests 975 passed | 2 skipped (977)；Duration 155.27s

pnpm build
# exit 0；ESM（28 files）与 CJS（client.js）构建完成
```

## 限制与说明

- 私有 Bridge 为独立 AGPL-3.0 仓库，不复制上游源码到 MIT 主仓库；运行时导入本机已安装的固定版本引擎。
- `capabilities.list` 的 provider summary 会触发上游逐工具状态检查，耗时明显；客户端应显式设置 `includeProviderSummary=false` 做轻量预检，并在需要时缓存结果。
- `run.cancel` 当前为同步请求模型下的安全无操作返回；真正运行中取消将在后续阶段队列实现。
- 本轮未执行任何付费/外部 provider 工具；付费门控通过单测验证，真实执行仅使用本地免费 `video_trimmer` + FFmpeg。
- 未做 git commit / push；未发布正式版本。
