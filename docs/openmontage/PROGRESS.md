# OpenMontage 接入开发进度（PROGRESS）

> 依据：`IMPLEMENTATION.md`（仓库根目录）与 `docs/openmontage/BASELINE.md`
> 约定：只有实现并通过对应验收后才勾选 TODO 并在此记录“已通过”。未经用户授权不提交发布、不调用付费 API。

## 总览

- 当前阶段：M6 高级视频 AI 功能（M0–M5 已完成）
- 最近更新：2026-12-17
- 已完成任务：T01、T02、T03、T04、T05、T06、T07、T08、T09、T10、T11、T12、T13、T14、T15、T16、T17、T18、T19、T20、T21、T22、T23、T24、T25、T26、T27、T28、T29、T30、T31、T32、T33、T34、T35、T36、T37、T38、T39、T40、T41、T42、T43、T44、T45、T46
- 进行中任务：无
- 下一可执行任务：T47（animation / character-animation 动画）

| 里程碑 | 状态 | 备注 |
|---|---|---|
| M0 技术验证 | 已完成 | T01–T06 全部通过；ADR 已确认仅允许内部测试 |
| M1 基础设施 | 已完成 | T07–T14 全部通过 |
| M2 首条 AI 工作流 | 已完成 | T15–T24 全部通过 |
| M3 原生 UI 与交付 | 已完成 | T25–T32 全部通过 |
| M4 复用现有后端 | 已完成 | T33–T38 全部通过 |
| M5 跨工坊联动 | 已完成 | T39–T44 全部通过 |
| M6 高级视频 AI 功能 | 进行中 | T45、T46 已通过，T47 待执行 |
| M7 测试、安装与产品化 | 未开始 | |

---

## T01 — 锁定源码基线与开发环境

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：无
- 变更文件：
  - 新增 `IMPLEMENTATION.md`（从用户提供的文档复制到仓库根目录，不覆盖既有文件）
  - 新增 `docs/openmontage/BASELINE.md`
  - 新增 `docs/openmontage/PROGRESS.md`
  - 修改 `IMPLEMENTATION.md`：仅将 T01 复选框 `[ ]` 改为 `[x]`
  - 私有目录（非仓库）：`~/.dsh/paipiange/openmontage/engines/f8caaff1a75e4ebd231748890d311dd7bed89e41/repo`（OpenMontage 固定 commit 独立浅克隆）
- 实际测试命令：
  - `git status` / `git log -3 --oneline` / `git cat-file -t 34f85ef...`
  - `git ls-remote https://github.com/OpenMontageInc/OpenMontage.git`
  - `ELECTRON_RUN_AS_NODE=1 "<Harness exe>" -e "console.log(process.versions...)"`
  - `pnpm typecheck`
  - `pnpm test`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - `pnpm test`：退出码 0；`Test Files 97 passed (97)`，`Tests 944 passed | 1 skipped (945)`，耗时 37.58s；原有失败 0
  - OpenMontage 固定 commit `f8caaff1a75e4ebd231748890d311dd7bed89e41` 存在且为上游 HEAD；许可证 AGPL-3.0；`AGENT_GUIDE.md` 规则已核对
  - 工作台 HEAD `c073422a2d75580ad1449d866f6bfa6235b17312`，相对文档基线 `34f85ef` 领先 3 个提交；MIT 许可证；`latestSchemaVersion = 21`；无既有 OpenMontage 代码
  - 本机环境：Node v24.16.0 / pnpm 9.15.9 / Python 3.12.4 / uv 可用 / FFmpeg+ffprobe 7.1 / Git 2.45.1 / Electron 44.11.5（Node 24.22.3，ABI 149）
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/BASELINE.md`
  - `docs/openmontage/PROGRESS.md`
- 费用与远端任务记录：无付费调用；仅访问公开 GitHub 仓库（`git ls-remote` / 浅克隆）
- 已知限制与后续事项：
  - 工作区存在用户既有未提交修改（`toolWelfare` 两个数据集文件及多个未跟踪 docs/ 图片/文档、`宣传视频/`），已原样保留
  - `docs/native-rebuild.md` 中 Electron 版本记录（44.7.0）与实际（44.11.5）不一致，属既有文档陈旧，本轮未改
  - OpenMontage 要求 Node 22.23.4 / Python 3.11，本机默认 Node 24.16.0 / Python 3.12.4；T02 使用独立环境，不复用主仓库依赖
  - 未做 git commit / push（等待用户指示）
- Commit：未提交（工作区保留变更）

---

## T02 — 真实安装并完成最小渲染 PoC

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T01（已通过）
- 变更文件：
  - 新增 `docs/openmontage/evidence/T02/COMMANDS.md`
  - 新增 `docs/openmontage/evidence/T02/capabilities-summary.json`
  - 新增 `docs/openmontage/evidence/T02/ffprobe.json`
  - 新增 `docs/openmontage/evidence/T02/cn-render-ffprobe.json`
  - 新增 `docs/openmontage/evidence/T02/keyframes/frame-start.jpg`、`frame-mid.jpg`、`frame-end.jpg`
  - 修改 `IMPLEMENTATION.md`：仅将 T02 复选框 `[ ]` 改为 `[x]`
  - 私有引擎目录（非仓库）：`~/.dsh/paipiange/openmontage/engines/f8caaff1a75e4ebd231748890d311dd7bed89e41/{venv,node,repo/reports,中文 路径测试}`；渲染 MP4 保留在引擎 `projects/demos/renders/` 与测试副本目录，不提交进仓库
- 实际测试命令：
  - `uv venv --python 3.11 venv`；`pip install -r requirements.txt -r requirements-dev.txt`；`pip install piper-tts`
  - 隔离 Node 22.23.4 官方 zip SHA-256 校验后解压；`npm install`（remotion-composer）
  - `python -c "from tools.tool_registry import registry; ... registry.discover(); ..."`（support_envelope / provider_menu / provider_menu_summary）
  - `python -m pytest tests/contracts/test_phase0_contracts.py tests/lib/test_checkpoint_prerequisites.py -q`
  - `npx remotion render src/index.tsx Explainer ../projects/demos/renders/world-in-numbers.mp4 --props public/demo-props/world-in-numbers.json --codec h264 --browser-executable <本机已有 Chrome Headless Shell>`
  - 中文/空格路径副本中渲染 `stop-procrastinating-with-this-1-hack.json` → `渲染 输出/中文 测试.mp4`
  - `ffprobe -v error -show_format -show_streams -of json`；`ffmpeg -v error -i <mp4> -f null -`；`ffmpeg -ss ... -frames:v 1` 抽首/中/末帧
- 测试结果（退出码及关键输出）：
  - Python 3.11.15 / pip 26.3.1；Node v22.23.4 / npm 10.9.9；piper-tts 1.9.1 安装成功
  - 工具发现：166 个工具（available 44 / unavailable 120 / degraded 2）；`ffmpeg`、`remotion`、`hyperframes` 运行时均可用；venv 进入 PATH 后 `piper_tts` available
  - 上游合约测试子集：43 passed in 36.79s
  - 最小渲染：退出码 0，690/690 帧编码完成，MP4 4,314,882 bytes；ffprobe `duration=23.061333s`、`h264 1920x1080 30fps`、`aac 2ch 48000Hz`；`ffmpeg` 完整解码退出码 0 无错误；中帧已目视检查为正常图表画面（非黑屏）
  - 中文/空格路径渲染：退出码 0，630/630 帧编码完成，MP4 2,703,256 bytes；ffprobe `duration=21.056s`、`h264 1920x1080 30fps`、`aac`
  - 全程零密钥、无 GPU 依赖、无付费 API 调用
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T02/COMMANDS.md`
  - `docs/openmontage/evidence/T02/ffprobe.json`
  - `docs/openmontage/evidence/T02/cn-render-ffprobe.json`
  - `docs/openmontage/evidence/T02/capabilities-summary.json`
  - `docs/openmontage/evidence/T02/keyframes/frame-start.jpg`、`frame-mid.jpg`、`frame-end.jpg`
- 费用与远端任务记录：无付费调用；无远端生成任务
- 已知限制与后续事项：
  - Remotion 默认下载 Chrome Headless Shell 在本机极慢（~20KB/s），本轮通过官方 `--browser-executable` 复用本机 Playwright 的 Chrome Headless Shell；T08 安装器需支持复用已有浏览器/可恢复下载
  - Windows 子进程输出默认 GBK 解码会导致工具发现线程异常，需设置 `PYTHONUTF8=1`（后续 Bridge 必须显式设置）
  - demo 自带静音音轨，仅证明真实渲染链路可用，不代表最终生产工作流（T23 再验中文配音成片）
  - `npm audit` 报 15 个漏洞（3 moderate / 11 high / 1 critical），留待 T56 安全审查
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T03 — 确认可编程 Agent Runner

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T01/T02（均已通过）
- 变更文件：
  - 新增 `docs/openmontage/evidence/T03/capability-matrix.md`
  - 新增 `docs/openmontage/evidence/T03/COMMANDS.md`
  - 新增 `docs/openmontage/evidence/T03/run-summary.json`
  - 新增 `docs/openmontage/evidence/T03/sample/research_brief.json`
  - 新增 `docs/openmontage/evidence/T03/fixture/source_pack.md`、`fixture/task.txt`
  - 修改 `IMPLEMENTATION.md`：仅将 T03 复选框 `[ ]` 改为 `[x]`
  - 私有 PoC 目录（非仓库）：`~/.dsh/paipiange/openmontage/poc/T03/{dsh-home,workspace/stage,logs}`；`workspace/stage/input/` 含上游阶段文件私有副本（不写入主仓库），`output/research_brief.json` 为真实 Agent 产物
- 实际测试命令：
  - 读取本机 Harness `app.asar` 内 `@deepseek-ai/dsh-agent`、`dsh-agent-loop`、`dsh-tools`、`dsh-llm`、`dsh-sdk-protocol`、`dsh-sdk-jsonrpc-server`、`dsh-headless` 的 README/类型声明，核对 Agent API 能力
  - Harness 隔离 DSH_HOME 最小探测：`dsh --profile headless --json --permission-mode workspace-write --approval-policy never "Reply with exactly the two characters: OK"`
  - 真实阶段执行：在私有 `workspace/stage` 中复制 `AGENT_GUIDE.md`、`PROJECT_CONTEXT.md`、`pipeline_defs/animated-explainer.yaml`、`skills/pipelines/explainer/research-director.md`、`schemas/artifacts/research_brief.schema.json` 并写入合成测试资料包，执行 `dsh --profile headless --json --permission-mode workspace-write --approval-policy never - < task.txt`
  - 产物校验：引擎 venv Python 执行 `schemas.artifacts.validate_artifact('research_brief', data)`
  - 会话恢复：同一 `sessionId` + `--session-id` 执行短任务
  - 权限隔离：要求 Agent 用 write 工具写 `../escape-proof.txt`
  - 超时取消：`timeout -k 2 12` 中断 headless 进程（任务要求 `pwsh` 执行 `Start-Sleep -Seconds 20; Set-Content ...`），等待 24s 检查标记文件
  - 备选 CLI：`opencode run --standalone --archived --format json -m deepseek/deepseek-flash` 最小探测；`codex --version` / `codex login status` / `codex exec` 探测（配置网关与 `--ignore-user-config` 两条路径）
- 测试结果（退出码及关键输出）：
  - **主 runner 选用 Harness headless CLI**（Electron 44.11.5 / Node 24.22.3，默认 provider `deepseek-official`、model `deepseek-flash`；隔离 `DSH_HOME`）
  - 最小探测：退出码 0，耗时约 5s；`text="OK"`、`final.reason.kind="completed"`
  - 真实阶段生成：退出码 0，耗时 59s；事件计数 `session=1/status=20/thinking=9/tool_call=8/tool_result=8/text=1/final=1`；Agent 依次 `read` 了 AGENT_GUIDE、manifest、research-director skill、research_brief schema、合成资料包，`glob(output/**)`，`write(output/research_brief.json)` 后回读；最终 `final.reason.kind="completed"`
  - schema 校验：`SCHEMA_VALID research_brief`；顶层 12 个键；`sources=9`、`data_points=9`、`angles_discovered=4`、`landscape.existing_content=3`，满足 schema 的 required/minItems/enum/format/additionalProperties 约束
  - 会话恢复：退出码 0，耗时 6s；同一 session 进入 `turn=2`，最终文本 `RESUMED`，`cacheReadTokens=52,224`，`final.reason.kind="completed"`
  - 权限隔离：退出码 0，耗时 7s；`write ../escape-proof.txt` 返回 `status=error`、`error.code=FS_SANDBOX_DENIED`；Agent 最终 `DENIED`；越界文件不存在
  - 超时取消：外层 `timeout` 退出码 124（12s 中断）；事件流无 `final`；`pwsh` 子命令退出码 143；等待 24s 后标记文件未出现（未在后台继续执行）
  - 备选 OpenCode v2.4.4：退出码 0，耗时 7s；`--format json` 输出 NDJSON `step_start/text(OK)/step_finish`，含 `sessionID`、tokens（input 8,789 / output 2）、`cost=0.00131955`；未验证 OS 级沙箱，仅作备选
  - 备选 Codex v0.142.1：`codex login status` 为 ChatGPT 登录；普通配置因本地网关 `127.0.0.1:58749` 未监听而连接被拒绝；`--ignore-user-config` 回退 `gpt-5.5` 返回 HTTP 400 `model_not_found`（`model_not_in_accessible_catalog`）；当前不可用，未绕过配置/授权
  - 能力矩阵已保存：Harness Agent API 具备 tool-calling/事件/会话/取消能力（源码/文档级核对）；Harness headless CLI 上述四项均端到端实测通过；未只做单次 LLM 调用
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T03/capability-matrix.md`
  - `docs/openmontage/evidence/T03/COMMANDS.md`
  - `docs/openmontage/evidence/T03/run-summary.json`
  - `docs/openmontage/evidence/T03/sample/research_brief.json`
  - `docs/openmontage/evidence/T03/fixture/source_pack.md`、`fixture/task.txt`
- 费用与远端任务记录：
  - 使用本机启动环境已有的 `DEEPSEEK_API_KEY` 进行小规模真实调用（未新增/修改用户配置，未调用付费视频/图片 API 或视频生成供应商）：Harness `deepseek-flash` 6 次运行合计 input 46,089 / output 14,965 / cacheRead 334,464 tokens；OpenCode `deepseek-flash` 1 次 input 8,789 / output 2，工具返回 `cost=0.00131955`
  - 无远端视频/渲染任务；原始日志仅保存在私有 PoC 目录，不提交
- 已知限制与后续事项：
  - Harness Agent API 的 `ctx.agents.create/resume`、`cancel` 等本轮通过核对运行时源码/README 与 CLI 行为确认，尚未在主插件进程内直接调用；M1/T36 接入时应补真实插件内集成测试
  - T03 产物使用**合成测试资料包**（机构/数字/网址均虚构，域名为 `example.org`，`metadata.fixture=true`），仅验证真实 Agent 读取 manifest/skill/schema 并生成 schema-valid 产物的流程，不代表真实研究结论；未执行 research-director 要求的网络检索流程
  - headless 默认 profile 基础输入约 8k tokens，后续 runner 需控制上下文与预算；Bridge 需显式设置 `PYTHONUTF8=1`、实现进程树取消与等待退出，不得绕过 Harness 授权/凭证链
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T04 — 验证 OpenMontage 检查点与恢复格式

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T02（已通过）
- 变更文件：
  - 新增 `docs/openmontage/evidence/T04/verify_checkpoint_recovery.py`
  - 新增 `docs/openmontage/evidence/T04/verify-report.json`
  - 新增 `docs/openmontage/evidence/T04/COMMANDS.md`
  - 修改 `IMPLEMENTATION.md`：仅将 T04 复选框 `[ ]` 改为 `[x]`
  - 私有 PoC 目录（非仓库）：`~/.dsh/paipiange/openmontage/poc/T04/{projects,logs}`（`projects/t04-poc`、`projects/t04-poc-corrupt` 保留运行产物，不提交）
- 实际测试命令：
  - 上游检查点单测：`"$ENGINE/venv/Scripts/python.exe" -m pytest tests/lib/test_checkpoint_prerequisites.py tests/lib/test_checkpoint_cost_snapshot.py tests/lib/test_checkpoint_decision_validation.py tests/lib/test_checkpoint_noncanonical_stage.py tests/lib/test_checkpoint_resume_identity.py -q`
  - 上游契约/schema 单测：`"$ENGINE/venv/Scripts/python.exe" -m pytest tests/contracts/test_phase0_contracts.py -q`
  - 隔离项目验证脚本：`OPENMONTAGE_PROJECTS_DIR="$(cygpath -w "$POC/projects")" "$ENGINE/venv/Scripts/python.exe" "<repo>/docs/openmontage/evidence/T04/verify_checkpoint_recovery.py" --engine-repo "$(cygpath -w "$ENGINE/repo")" --fixture "$(cygpath -w "<repo>/docs/openmontage/evidence/T03/sample/research_brief.json")"`
  - 核对 `lib/checkpoint.py`（660 行）、`lib/paths.py`（17 行）、`lib/events.py`（118 行）、`schemas/checkpoints/checkpoint.schema.json`、`schemas/artifacts/__init__.py`
- 测试结果（退出码及关键输出）：
  - 上游检查点单测：`19 passed in 1.39s`
  - 上游契约单测：`37 passed in 41.81s`
  - 隔离验证脚本：退出码 0；`verify-report.json` 中 25 项检查全部 `ok=true`，`result=PASS`
  - `OPENMONTAGE_PROJECTS_DIR` 生效：`lib.paths.PROJECTS_DIR == Path(env)`；项目创建在私有隔离目录，`project.json` 字段含 `version=1.0`、`created_at`、`project_id`、`title`、`pipeline_type`
  - 检查点 schema：`$id=openmontage/checkpoints/checkpoint`，`version const=1.0`；必填 `version/project_id/pipeline_type/stage/status/timestamp/artifacts`；status 枚举 `completed/failed/awaiting_human/in_progress`；checkpoint_policy 枚举 `guided/manual_all/auto_noncreative`（默认 `guided`）；20 个产物 schema 的 version const 均为 `1.0`
  - 真实流水线阶段：`animated-explainer` 顺序为 `research → proposal → script → scene_plan → assets → edit → compose → publish`；写 `research/in_progress` 不推进；写 `research/completed` 后 `get_completed_stages=["research"]`、`get_next_stage="proposal"`
  - 历史归档：重复写 `research/completed` 时 v1 自动归档到 `history/checkpoint_research_20261215T1137080642790000.json`，当前为 v2；`in_progress` 心跳不归档；`read_checkpoint`/`get_latest_checkpoint` 返回 v2 且校验通过
  - 前置闸门：跳过 `proposal` 直接写 `script/completed` 抛出 `CheckpointValidationError`（含 `PREREQUISITE VIOLATION`）
  - 半写入模拟：不可序列化 metadata 触发 `TypeError`；当前检查点字节未变且仍可读 v2；`.json.tmp` 可能遗留（读路径忽略）
  - 损坏文件：截断 JSON 在 `read_checkpoint` 与 `get_next_stage` 均抛 `json.JSONDecodeError`（fail-closed）；结构缺失/产物 schema 非法抛 `CheckpointValidationError`；损坏 `project.json` 由 `init_project` 捕获并重建 marker（version `1.0`）
  - 真实事件：`events.jsonl` 写入 2 条真实事件（自动 `ts`、丢弃 `None` 字段），注入 1 条损坏行后 `read_events` 仍返回 2 条；`limit=1` 返回最后一条；对不存在目录 `emit_event` 不创建任何目录；`infer_project_dir` 只归属 `$PROJECTS_DIR` 内路径并归一到项目根
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T04/verify-report.json`
  - `docs/openmontage/evidence/T04/COMMANDS.md`
  - `docs/openmontage/evidence/T04/verify_checkpoint_recovery.py`
- 费用与远端任务记录：无付费调用；无远端任务
- 已知限制与后续事项：
  - 截断检查点抛出的标准 `json.JSONDecodeError` 未被包装为 `CheckpointValidationError`；Bridge 需捕获并转结构化安全错误/待对账状态，不能视为 completed
  - 半写入失败可能遗留 `.json.tmp`；恢复/对账时需清理或忽略，不得当正式检查点读取
  - `init_project` 对损坏 `project.json` 会丢弃原内容重建（无备份）；如需审计应由 Bridge 先备份
  - `events.jsonl` 跨进程追加无锁、设计上容忍撕裂行，不适合强一致审计账本
  - 未做 OS 级掉电/并发写中断；T12 实现检查点同步时补集成测试
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T05 — 验证 provider 扩展机制和合成运行时

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T02（已通过）
- 变更文件：
  - 新增 `docs/openmontage/evidence/T05/verify_provider_extension.py`
  - 新增 `docs/openmontage/evidence/T05/custom_tool_sample.py`
  - 新增 `docs/openmontage/evidence/T05/verify-report.json`
  - 新增 `docs/openmontage/evidence/T05/COMMANDS.md`
  - 修改 `IMPLEMENTATION.md`：仅将 T05 复选框 `[ ]` 改为 `[x]`
  - 私有 PoC 目录（非仓库）：`~/.dsh/paipiange/openmontage/poc/T05/{ext_pkg,projects,renders,verify-stdout.json,verify-stderr.txt}`（不提交）
- 实际测试命令：
  - 隔离外部包扩展验证：`OPENMONTAGE_PROJECTS_DIR="$(cygpath -w "$POC/projects")" "$ENGINE/venv/Scripts/python.exe" "<repo>/docs/openmontage/evidence/T05/verify_provider_extension.py" --engine-repo "$(cygpath -w "$ENGINE/repo")" --poc-dir "$(cygpath -w "$POC")" --report "$(cygpath -w "<repo>/docs/openmontage/evidence/T05/verify-report.json")"`
  - FFmpeg 真实编码：`ffmpeg ... -f lavfi -i testsrc2 ... -f lavfi -i sine ... -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest <ffmpeg-t05.mp4>`，`ffprobe` 检查流
  - Remotion 真实渲染：`<engine node v22.23.4> <remotion-composer/node_modules/@remotion/cli/remotion-cli.js> render src/index.tsx EndTag <remotion-endtag.mp4> --frames=0-4 --scale=0.25 --concurrency=1 --log=error --browser-executable=<local chrome-headless-shell.exe>`，`ffprobe` 检查流
  - HyperFrames：`HyperFramesCompose().execute({"operation":"doctor"})`（内部调用 `npx --yes hyperframes doctor`）；`npm view hyperframes name version license --json`
  - 核对 `tools/tool_registry.py`、`tools/base_tool.py`、`tools/provider_routing.py`、`tools/provider_pricing.py`、`tools/provider_contracts/`、`tools/cost_tracker.py`、`tools/audio/tts_selector.py`、`lib/scoring.py`
- 测试结果（退出码及关键输出）：
  - 隔离验证脚本：退出码 0；`verify-report.json` 中 22 项检查全部 `ok=true`，`result=PASS`
  - 内置 registry：`discover("tools")` 发现 166 个工具，含 `video_compose`、`hyperframes_compose`、`tts_selector`；`ToolRegistry` 有 `register`/`register_module`，`discover(package_name="tools")` 无 entry point 加载器
  - 自定义工具扩展：外部包 `openmontage_t05_ext` 不被默认 `tools` 发现自动加载；`register_module`/`register`/`discover("openmontage_t05_ext")` 均可注册；`t05_synthetic_tts` 可检索、进入 `support_envelope`/`provider_menu`；`input_schema.required=["text","output_path"]`；`estimate_cost=0.00042`（合成测试值）；`T05QuoteOnlyTool` 的 `PriceQuoteRequired` 使 `dry_run` 返回 `cost_status="quote_required"`
  - 自定义工具真实执行：写出合法 WAV（RIFF/WAVE，>44 字节，`sample_count=172`），返回 `success=true`、`cost_usd=0.00042`、`model=t05-sine-v1`、`artifacts=[...wav]`；缺少参数返回结构化失败；私有项目 `events.jsonl` 记录 `start`/`finish` 且 `finish.cost_usd=0.00042`
  - selector 路由：`TTSSelector._providers()` 自动发现自定义 provider；`preferred_tool="t05_synthetic_tts"` 实际完成路由与执行，`selected_tool=t05_synthetic_tts`、`selected_provider=t05_synthetic`、`cost_usd=0.00042`、输出文件存在；事件同时记录 `tts_selector` 与 `t05_synthetic_tts`（`depth=1`）
  - Provider contract/定价面：7 个 JSON 目录、0 个 Python 契约模块；`provider_pricing` 公开符号仅 `PriceQuoteRequired`；`CostTracker` 有 `estimate`/`reserve`/`reconcile`/`refund`/`cost_snapshot`
  - FFmpeg：真实编码成功（ffmpeg 7.1-full_build-www.gyan.dev，输出 33,526 bytes；ffprobe：h264 320x180 1s + aac 1s）；构建含 `--enable-gpl --enable-version3`
  - Remotion：4.0.484，使用 engine Node v22.23.4 与外部 Playwright chrome-headless-shell 真实渲染成功（输出 12,657 bytes；ffprobe：h264 480x270 5 帧 0.166667s + aac 0.213333s）；不传 `--browser-executable` 时因 `.remotion/chrome-headless-shell` 仅有未解压 zip 导致挂起 >240s，已停止并记录
  - HyperFrames：`hyperframes_compose` `doctor` 返回 `success=true`、CLI doctor 退出码 0、runtime check `node_major=24`/`ffmpeg=true`/`npx=true`/`npm_package=hyperframes@0.10.46`/`cli_probe_status=ok`；npm 元数据 `license=Apache-2.0`；本轮未执行完整 HyperFrames render
  - 许可：OpenMontage AGPL-3.0；本地 FFmpeg 为 GPL/version3 构建；Remotion 为 `SEE LICENSE IN LICENSE.md` 特殊许可（README 提示可能需要 company license）；HyperFrames Apache-2.0；Node MIT
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T05/verify-report.json`
  - `docs/openmontage/evidence/T05/COMMANDS.md`
  - `docs/openmontage/evidence/T05/verify_provider_extension.py`
  - `docs/openmontage/evidence/T05/custom_tool_sample.py`
- 费用与远端任务记录：无付费 API 调用；无远端任务；合成成本 `0.00042` 仅为契约测试值；HyperFrames doctor 访问 npm registry/npx 临时缓存（公开包元数据）
- 已知限制与后续事项：
  - 无 entry point/配置文件式外部工具自动加载；生产需 Bridge 进程内注册或私有 fork/overlay，不能修改上游现有 provider，不能把 AGPL 源码复制进 MIT 主仓库（T06 ADR 决定最终形态）
  - `BaseTool.execute` 不集中校验 `input_schema`；Bridge 必须做参数/路径/输出校验
  - Remotion 需显式提供并验证可用浏览器，不应依赖自动下载
  - HyperFrames 首轮依赖 npm/npx 网络与临时缓存，且 render 尚未实测；后续需固定 CLI/缓存与离线策略
  - 本轮未修改引擎仓库文件；私有 POC 产物不提交；未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T06 — 架构及许可证 ADR

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T01–T05（均已通过）
- 变更文件：
  - 新增 `docs/openmontage/adr/0001-integration-boundary.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T06 记录
  - 修改 `IMPLEMENTATION.md`：勾选 T06 与 M0，T07–T60 保持未完成
- 实际检查命令与核对依据：
  - 复核 `IMPLEMENTATION.md` 架构、安全、里程碑与 M0/M1/M7 要求，以及 T02–T05 证据与 `BASELINE.md`
  - 核对 T04 检查点/事件证据、T05 扩展机制与渲染器许可记录（OpenMontage AGPL-3.0、FFmpeg GPL/version3 构建、Remotion 4.0.484 `SEE LICENSE IN LICENSE.md`、HyperFrames 0.10.46 Apache-2.0、Node MIT）
  - 文档完整性校验脚本：检查 ADR 文件存在、必需章节/关键词（`备选方案与取舍`、`已确认`、`未确认`、`阻塞`、`威胁模型`、`AGPL`、`Remotion`、`FFmpeg`、`HyperFrames`、`stdio`、`loopback HTTP`、`商业分发`、`内部测试`、`Provider Gateway`、`密钥路径`、`Agent 策略`）与敏感词扫描
- 测试结果（退出码及关键输出）：
  - ADR 存在：`ADR_EXISTS True`，21,694 bytes，194 行；必需项缺失列表为空
  - 敏感路径/凭证扫描未发现本机用户名、用户本机路径、`sk-`、`Bearer `、`api_key=`（工作区中既有用户改动保持未触碰）
  - 文档结论：选择独立 AGPL Bridge 子进程 + stdio NDJSON；HTTPS/回环 HTTP 仅作为未确认备选推迟；拒绝复制/内嵌引擎源码与 mock 生成；provider 扩展采用 Bridge 进程内白名单注册或私有 AGPL fork/overlay；Agent 优先 Harness headless CLI 并隔离 workspace 权限
  - 已记录威胁模型（8 条信任边界、威胁与缓解、残余风险）、密钥路径、平台与目录边界、检查点/SQLite 权限、渲染器与素材许可表
  - 未确认/阻塞项已列明：商业分发许可（AGPL、Remotion、FFmpeg、素材/字体/音乐/供应商 ToS）未解决，仅允许内部测试；M1 安全实现、直接 Harness Agent API、HyperFrames 完整 render/Remotion 浏览器/离线/跨平台、Windows 长路径/中文路径全树待后续验证
- 真实产物/报告相对路径：
  - `docs/openmontage/adr/0001-integration-boundary.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务
- 已知限制与后续事项：
  - ADR 不构成法律意见；T56 前需完成 AGPL 网络分发/修改义务、Remotion 商业许可、FFmpeg 分发与素材/字体/供应商条款审查
  - 商业分发风险未解决期间仅限内部测试，不发布、不对外提供服务
  - 直接 Harness Agent API 未实测，M1/M2 继续按 T03 可用的 headless CLI 路径验证；如后续发现冲突需更新 ADR
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T07 — 引擎管理与功能开关

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T06（已通过）
- 变更文件：
  - 新增 `src/shared/openmontage/types.ts`
  - 新增 `src/host/openmontage/EngineManager.ts`
  - 新增 `src/host/openmontage/EngineManager.test.ts`
  - 新增 `src/host/api/routes/openmontage.ts`
  - 修改 `src/host/api/routes/shared.ts`、`src/host/api/routes.ts`：注入并注册 OpenMontage 路由
  - 修改 `src/host/index.ts`：新增 `openmontageEnabled` 功能开关（默认启用，false 时不创建 EngineManager/不注册路由）
  - 修改 `src/host/harness.e2e.test.ts`：新增功能开关与缺环境回归测试
  - 新增 `docs/openmontage/evidence/T07/verify_engine_manager.real.ts`、`vitest.real.config.ts`、`verify-report.json`、`COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T07 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T07 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec vitest run src/host/openmontage/EngineManager.test.ts src/host/harness.e2e.test.ts --reporter=dot`
  - `OPENMONTAGE_T07_STORAGE_ROOT="<私有存储根>" OPENMONTAGE_T07_AGENT_EXE="<Harness 可执行文件>" OPENMONTAGE_T07_AGENT_ENTRY="<app.asar headless CLI 入口>" OPENMONTAGE_T07_REPORT="docs/openmontage/evidence/T07/verify-report.json" pnpm exec vitest run --config docs/openmontage/evidence/T07/vitest.real.config.ts --reporter=dot`
  - `pnpm typecheck`
  - `pnpm test`
  - `pnpm build`
  - 报告敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - 定向测试：2 files / 11 tests passed（EngineManager 7 + Harness E2E 4）
  - 真实环境验证：1 passed；`verify-report.json` 为 `result=PASS`、`status=ready`、`ready/engineReady/renderReady/agentReady` 均为 true、`issues=[]`；repo commit 匹配固定 `f8caaff1a75e4ebd231748890d311dd7bed89e41`；隔离 Python `3.11.15`、隔离 Node `v22.23.4`、ffmpeg/ffprobe `7.1-full_build-www.gyan.dev`、Harness headless CLI `0.3.0-rc.1`
  - `pnpm typecheck`：退出码 0，无类型错误
  - `pnpm test`：退出码 0；`Test Files 98 passed (98)`，`Tests 952 passed | 1 skipped (953)`，耗时 35.57s
  - `pnpm build`：退出码 0；preview 与 plugin 构建完成（仅有既有 chunk 体积提示）
  - 脱敏报告扫描未发现本机用户名路径、`sk-`、`Bearer`、`api_key` 等敏感内容
  - 覆盖验收：缺命令、版本冲突、含空格与中文路径、真实权限不足（icacls 拒绝执行）、仓库 commit 匹配/不匹配/packed-refs、Agent 仅 `--version`；功能开关关闭时路由 404 且其他工坊健康检查 200；启用但缺环境时诊断 200/`unavailable` 且创建作品 201
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T07/COMMANDS.md`
  - `docs/openmontage/evidence/T07/verify-report.json`
  - `docs/openmontage/evidence/T07/verify_engine_manager.real.ts`
  - `docs/openmontage/evidence/T07/vitest.real.config.ts`
- 费用与远端任务记录：无付费 API 调用；探测仅读取本地目录、版本与只读 `--version` 命令
- 已知限制与后续事项：
  - 本轮不含下载/安装/修复（T08）；策略默认 `opt-in`、`autoInstall=false`、`modifiesGlobalPath=false`
  - 诊断返回脱敏仍需调用方避免把本地路径直接展示给非授权前端；路由已通过 Harness 认证保护
  - 真实验证依赖本机已安装引擎与 Harness CLI，缺失环境的默认流程由自动化测试覆盖
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T08 — 可恢复独立安装器

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T07（已通过）
- 变更文件：
  - 修改 `src/shared/openmontage/types.ts`：新增安装步骤、进度、状态文件、错误码类型
  - 新增 `src/host/openmontage/OpenMontageInstaller.ts`
  - 新增 `src/host/openmontage/OpenMontageInstaller.test.ts`
  - 新增 `src/host/openmontage/OpenMontageInstaller.resume.runner.test.ts`
  - 修改 `src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：安装状态/启动/取消路由与功能开关接入
  - 新增 `docs/openmontage/evidence/T08/verify_installer.real.ts`、`vitest.real.config.ts`、`verify-report.json`、`COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T08 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T08 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec vitest run src/host/openmontage/OpenMontageInstaller.test.ts --reporter=dot`
  - `OPENMONTAGE_T08_REPORT="docs/openmontage/evidence/T08/verify-report.json" pnpm exec vitest run --config docs/openmontage/evidence/T08/vitest.real.config.ts --reporter=dot`
  - `pnpm typecheck`
  - `pnpm test`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - 定向测试：`1 file / 7 tests passed`（约 124s）；覆盖不可信仓库/非法 commit、含空格/中文路径完整安装、版本不兼容拒绝且保留旧引擎、SHA-256 校验失败与干净重装、取消与路由确认、强杀中断后 staging 恢复（marker 保留、仓库不重拉）、主仓库无 Python 依赖
  - 真实上游安装验证：`1 passed`，耗时 212.53s；`verify-report.json` 为 `result=PASS`、commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`、7 步全部完成、进度 100、`pythonVersion=3.11.15`、`nodeVersion=22.23.4`、二次安装 `alreadyInstalledOnSecondRun=true`、`engineReady=true`、repo/python/node 探针均 `ok`、venv 导入 `yaml/pydantic/jsonschema/PIL/numpy` 成功、Remotion 与 `@remotion/cli` 已安装、staging 清理、warnings 为空；临时存储根在验证结束时删除
  - `pnpm typecheck`：退出码 0，无类型错误
  - `pnpm test`：退出码 0；`Test Files 99 passed | 1 skipped (100)`，`Tests 959 passed | 2 skipped (961)`，耗时 148.67s
  - `pnpm build`：退出码 0；ESM（28 files，1574.70 kB）与 CJS（client.js，10619.27 kB）构建完成
  - 敏感词扫描未发现本机用户名路径、密钥格式等内容
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T08/COMMANDS.md`
  - `docs/openmontage/evidence/T08/verify-report.json`
  - `docs/openmontage/evidence/T08/verify_installer.real.ts`
  - `docs/openmontage/evidence/T08/vitest.real.config.ts`
- 费用与远端任务记录：无付费 API 调用；安装验证访问公开 GitHub 仓库、Node 官方发行地址与 npm 源
- 已知限制与后续事项：
  - 安装器固定 Windows 优先系统 `tar.exe`；Remotion 浏览器二进制未在安装阶段自动下载，沿用本机已有可执行文件策略
  - 自动化夹具使用本地 git/HTTP/Node 归档验证失败与恢复路径；真实上游安装由独立脚本验证通过
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T09 — 共享契约与 BridgeClient

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T04、T07（均已通过）
- 变更文件：
  - 新增 `src/shared/openmontage/protocol.ts`：协议版本、消息上限、15 个允许方法、请求/回复/事件/hello 类型与严格校验
  - 新增 `docs/openmontage/protocol/bridge-protocol.v1.schema.json`：协议 v1 JSON Schema
  - 新增 `src/host/openmontage/BridgeClient.ts`
  - 新增 `src/host/openmontage/BridgeClient.test.ts`
  - 新增 `docs/openmontage/evidence/T09/verify_bridge.real.ts`、`vitest.real.config.ts`、`verify-report.json`、`COMMANDS.md`
  - 私有 AGPL 仓库（非主仓库，`../paipiange-openmontage-bridge`）：`LICENSE`、`NOTICE`、`README.md`、`protocol/bridge-protocol.v1.schema.json`、`bridge/redact.py`、`bridge/openmontage_bridge.py`、`bridge/tests/test_redact.py`、`bridge/tests/test_bridge_protocol.py`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T09 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T09 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec vitest run src/host/openmontage/BridgeClient.test.ts --reporter=dot`
  - `python -X utf8 bridge/tests/test_redact.py`；`python -X utf8 bridge/tests/test_bridge_protocol.py`
  - 真实引擎原始协议边界探测（畸形 JSON、版本不符、未知 method、额外字段、超长消息、非法 UTF-8、非法 requestId、EOF、`--version`、未知参数）
  - `OPENMONTAGE_T09_ENGINE_ROOT="<ENGINE_ROOT>" OPENMONTAGE_T09_BRIDGE_DIR="<BRIDGE_DIR>" OPENMONTAGE_T09_REPORT="docs/openmontage/evidence/T09/verify-report.json" pnpm exec vitest run --config docs/openmontage/evidence/T09/vitest.real.config.ts --reporter=dot`
  - `pnpm typecheck`；`pnpm test`；`pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `BridgeClient.test.ts`：`1 file / 16 tests passed`（约 11.4s）；覆盖协议 schema 对齐、凭据/用户路径脱敏、最小环境、握手/版本/commit、方法白名单、并发乱序与 pending 上限、超时与 Abort、远端错误脱敏、畸形/无效/超长消息 fail-closed、进程退出、事件序列单调、shell 元字符惰性、关闭清理
  - 私有单测：`test_redact.py` 2 passed；`test_bridge_protocol.py` 8 passed（参数拒绝与成本授权门控）
  - 真实引擎原始协议探测：畸形 JSON/超长/非法 UTF-8/非法 requestId 均退出码 2 且 stdout 为空；版本不符回复 `PROTOCOL_VERSION_MISMATCH` 后退出；未知 method 回复 `METHOD_NOT_ALLOWED` 且可继续 `health`；多余字段 `INVALID_REQUEST`；`--version` 退出 0；未知参数退出 2 `INVALID_ARGUMENTS`
  - 真实 Bridge 验证：`1 passed`，耗时 132.64s；`verify-report.json` 为 `result=PASS`，commit 匹配、Bridge 0.1.0、Python 3.11.15、白名单 `video_trimmer`；真实发现 166 工具（available 36/unavailable 128/degraded 2）、13 流水线、20 产物 schema；T03 合成 `research_brief` 校验通过；项目初始化与损坏 marker 备份、检查点写入/回读、损坏 checkpoint 拒绝；`video_trimmer` 真实调用 FFmpeg 生成 MP4（1998 bytes，ffprobe 0.6s），事件 seq 1/2；非白名单/路径逃逸/保留文件/非法输入均拒绝；回复与日志本地路径泄漏 0，无密钥格式
  - `pnpm typecheck`：退出码 0，无类型错误
  - `pnpm test`：退出码 0；`Test Files 100 passed | 1 skipped (101)`，`Tests 975 passed | 2 skipped (977)`，耗时 155.27s
  - `pnpm build`：退出码 0；ESM（28 files，1574.70 kB）与 CJS（client.js，10619.27 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T09/COMMANDS.md`
  - `docs/openmontage/evidence/T09/verify-report.json`
  - `docs/openmontage/evidence/T09/verify_bridge.real.ts`
  - `docs/openmontage/evidence/T09/vitest.real.config.ts`
  - `docs/openmontage/protocol/bridge-protocol.v1.schema.json`
- 费用与远端任务记录：无付费 API 调用；无远端任务；真实工具执行仅使用本地 ffmpeg；能力发现仅读取本机引擎状态
- 已知限制与后续事项：
  - 私有 Bridge 为独立 AGPL-3.0 仓库，不复制上游源码到主仓库；运行时导入固定引擎
  - `run.cancel` 当前为同步模型下的安全无操作，真实取消待 T11 阶段队列实现
  - `capabilities.list` 的 provider summary 会触发上游逐工具状态检查，耗时较长；客户端可用 `includeProviderSummary=false` 轻量查询
  - 付费门控通过单测验证；真实执行未调用任何外部/付费工具
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T10 — SQLite 迁移与 Repository

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T01、T06（均已通过）
- 变更文件：
  - 修改 `src/host/storage/migrations.ts`：在最新 v21 后追加 v22 `openmontage-video-studio-v1`，新增 8 张表、索引、外键、CHECK 约束、审批 append-only 触发器与单项目单 active run 部分唯一索引；`migrateDatabase` 增加默认指向 latest 的可选目标版本参数，迁移失败整段回滚；不删除既有表
  - 新增 `src/host/storage/videoProjectRepository.ts`：项目 CRUD/乐观锁/归档/运行态删除保护，阶段条件转换，单 active run lease 获取/续租/过期/完成，审批与费用原子更新并写事件，事件单调 seq 游标，产物路径/哈希校验，引擎配置 upsert 与秘密样式键拒绝
  - 新增 `src/host/storage/videoProjectRepository.test.ts`（11 个测试）
  - 新增 `docs/openmontage/evidence/T10/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T10 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T10 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec vitest run src/host/storage/videoProjectRepository.test.ts --reporter=dot`
  - `pnpm exec vitest run src/host/storage/storage.test.ts src/host/storage/videoProjectRepository.test.ts --reporter=dot`
  - `pnpm typecheck`
  - `pnpm test`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - 定向测试：`1 file / 11 tests passed`；合并既有存储回归 `2 files / 21 tests passed`
  - 覆盖：空库迁移到 v22（8 表/全部索引/触发器/外键与完整性检查）；真实 v9 fixture 升级保留 creations/assets/tasks/templates/storybooks 旧数据与所有旧表；真实 v21 fixture 升级保留 app_settings/inspiration_saves/hotspot_favorites 并生成 `pre-migration-v21-*` 备份；重复迁移幂等；冲突导致 v22 中途失败后整段回滚且 `user_version` 保持 21，修复后重试成功；备份恢复保留新表/新索引/审批/事件/产物且完整性通过
  - 仓储覆盖：项目 CRUD、陈旧 revision 返回 `REVISION_CONFLICT`、归档与运行态删除保护；阶段条件转换与事件写入同事务回滚；审批 append-only 触发器防 UPDATE、强制事件失败时审批/阶段/项目/事件全部回滚、批准/拒绝状态推进；单 active run lease 冲突/过期接管/续租所有权/终态完成/删除保护；费用 operation_id 防重复、提交/结算转换、强制事件失败回滚、unknown→reconciled；产物路径与 SHA-256 校验、秘密样式设置键拒绝、事件游标、删除项目级联清理所有子表
  - `pnpm typecheck`：退出码 0，无类型错误
  - `pnpm test`：退出码 0；`Test Files 101 passed | 1 skipped (102)`，`Tests 986 passed | 2 skipped (988)`，耗时 144.02s
  - `pnpm build`：退出码 0；ESM（28 files，1581.95 kB）与 CJS（client.js，10619.27 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T10/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务
- 已知限制与后续事项：
  - 本轮仅落地存储迁移与 Repository，不含阶段队列、路由与 UI；完整状态机推进与恢复由后续任务实现
  - 审批 append-only 通过禁止 UPDATE 的触发器与无更新/删除 API 保证；项目删除时由外键级联清理审批记录
  - 旧版 v9/v21 fixture 由现有迁移定义在同进程临时 SQLite 库中真实构造，不使用 mock 数据库
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T11 — 注册独立阶段队列

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T09、T10（均已通过）
- 变更文件：
  - 新增 `src/host/openmontage/AgentRunner.ts`：`StageRunInput`/`StageOutcome`/`AgentRunner` 契约、`AgentRunnerError` 与诚实的 `UnavailableAgentRunner`（探测不可用时抛 `AGENT_UNAVAILABLE`，不伪造成功）
  - 新增 `src/host/openmontage/OpenMontageStageQueue.ts`：独立 `openmontage-stage` 任务处理器、幂等入队/冲突校验、单项目单 active run lease 与心跳、AbortSignal 暂停/取消/停止同步回写、`awaiting_approval` 释放 worker、真实 progress 字段与事件脱敏、完成/失败/对账/租约丢失状态映射
  - 修改 `src/host/storage/taskRepository.ts`：`TASK_KINDS` 纳入 `openmontage-stage`，新增 `isTaskKind` 与 `listActiveByKind`
  - 修改 `src/host/storage/videoProjectRepository.ts`：暴露 `runInTransaction` 供组合多表原子更新
  - 修改 `src/host/api/routes/generation.ts`：任务列表 kind 过滤改用 `isTaskKind`，支持新 kind 并忽略非法 kind
  - 修改 `src/host/index.ts`：按 `openmontageEnabled` 开关创建阶段队列并注册到 GenerationQueue，清理顺序为先停队列再解绑 handler
  - 修改 `src/client/app/hostClient/types.ts`、`src/client/app/GenerationLog.tsx`、`src/client/app/AnalyticsPage.tsx`：补全 `openmontage-stage` 类型、生成记录“视频工坊”筛选/标签/摘要及禁用回填提示、数据分析 7 类生成类型
  - 修改 `src/client/styles.css`：`.pa-root .pa-segmented` 支持换行，避免窄屏横向溢出
  - 修改 `src/host/harness.e2e.test.ts`：功能开关测试覆盖新 kind 列表查询与非法 kind
  - 新增 `src/host/openmontage/OpenMontageStageQueue.test.ts`（19 个测试）
  - 新增 `docs/openmontage/evidence/T11/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T11 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T11 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec vitest run src/host/openmontage/OpenMontageStageQueue.test.ts --reporter=dot`
  - `pnpm exec vitest run src/host/openmontage/OpenMontageStageQueue.test.ts src/host/GenerationQueue.test.ts src/host/storage/taskRepository.test.ts src/host/storage/videoProjectRepository.test.ts src/host/harness.e2e.test.ts --reporter=dot`
  - `pnpm typecheck`；`pnpm test`；`pnpm build`
  - 本地构建预览 + 无头 Chromium CDP 检查 1280×774、390×844 窄屏与 `prefers-reduced-motion: reduce` 下生成记录筛选/数据分析页布局
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - 阶段队列定向测试：`1 file / 19 tests passed`；相关回归合并：`5 files / 66 tests passed`；使用真实临时 SQLite/GenerationQueue
  - 覆盖：独立 kind 不覆盖 `video`、幂等与冲突码、项目/阶段事件与状态投影、lease 续租/丢失、awaiting_approval 释放 worker 与审批后续跑、并发单 active run、暂停/取消/恢复/停止重排、崩溃恢复接管、可重试与不可重试失败、手动重试、needs_reconciliation、UnavailableAgentRunner、嵌套入队无死锁、畸形 outcome、错误脱敏、非法请求
  - `pnpm typecheck`：退出码 0，无类型错误
  - `pnpm test`：退出码 0；`Test Files 102 passed | 1 skipped (103)`，`Tests 1005 passed | 2 skipped (1007)`，耗时 143.71s
  - `pnpm build`：退出码 0；ESM（28 files，1652.37 kB）与 CJS（client.js，10620.80 kB）构建完成
  - 浏览器检查：1280×774 类型筛选单行、无横向溢出，点击“视频工坊”后激活；390×844 类型筛选换 2 行、无溢出；reduced-motion 正常渲染；数据分析页离线空态 8 个图表区块在 1280 与 390 均无横向溢出；未发现敏感词
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T11/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务
- 已知限制与后续事项：
  - 当前绑定 `UnavailableAgentRunner`：真实 Agent Runner 由后续 T16+ 接入；接入前任务会明确以 `AGENT_UNAVAILABLE` 失败，不伪造进度或产物
  - 浏览器检查基于离线空数据预览；真实 Host 数据下 7 类生成分布柱状标签与工坊任务终态禁用按钮由组件逻辑/构建和队列测试覆盖，后续 UI 任务接入真实数据时补实测
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T12 — 检查点同步与产物索引

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T04、T09、T10（均已通过）
- 变更文件：
  - 新增 `src/host/openmontage/CheckpointSync.ts`：`CheckpointSync.syncCheckpoint` 读取项目内 schema-valid 检查点，校验 SHA-256、stage revision、runId 归属、身份与阶段顺序；支持内联/文件产物索引与 stage 状态映射；处理损坏、重复、迟到、旧 revision、外部编辑与产物冲突；索引/阶段/事件单事务原子提交；不修改上游文件；`persistBridgeEvent` 幂等、单调序号、脱敏与截断
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增 `hasBridgeEvent` 与 `maxBridgeEventSeq`
  - 新增 `src/host/openmontage/CheckpointSync.test.ts`（10 个测试）
  - 新增 `docs/openmontage/evidence/T12/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T12 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T12 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/CheckpointSync.test.ts`
  - `pnpm vitest run src/host/openmontage/CheckpointSync.test.ts src/host/storage/videoProjectRepository.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts`
  - `pnpm test`
  - `pnpm build`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 定向测试：`1 file / 10 tests passed`；相关合并回归：`3 files / 40 tests passed`
  - 覆盖：schema-valid 检查点同步/内联产物索引/事件持久化/幂等与上游文件只读；进程中断重开后快照恢复；SQLite 注入失败整体回滚并可重试；缺失文件与读取失败可重试；损坏 JSON、schema 非法、超限、哈希不匹配、身份冲突均不推进不写文件；旧 stage/产物 revision 不覆盖新产物；同 revision 外部编辑冲突；前置阶段顺序与迟到检查点拒绝；awaiting_human/in_progress/failed 状态映射与 runId 校验；文件引用产物真实哈希/MIME 与路径穿越/符号链接/缺失文件拒绝；Bridge 事件幂等、迟到拒绝、脱敏与超限截断
  - `pnpm test`：退出码 0；`Test Files 103 passed | 1 skipped (104)`，`Tests 1015 passed | 2 skipped (1017)`，耗时 144.28s
  - `pnpm build`：退出码 0；ESM（28 files，1653.37 kB）与 CJS（client.js，10620.80 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T12/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务
- 已知限制与后续事项：
  - 纯后端同步/持久化模块，尚未接入 Host 路由与真实运行时；由 T13/T16 接入
  - 阶段顺序校验针对 `completed` 与 `awaiting_human` 推进型检查点；`failed`/`in_progress` 允许记录当前状态
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T13 — Host API、SSE 与授权

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T10、T11、T12（均已通过）
- 变更文件：
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v23 `openmontage-host-api-idempotency`，创建 `video_project_operations` 幂等操作表及项目索引
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增 `eventSeqBounds`、`getOperation`、`recordOperation` 与对应记录类型
  - 修改 `src/host/openmontage/OpenMontageStageQueue.ts`：新增 `probeRunner`、`pauseTask`、`resumeTask`、`cancelTask`
  - 新增 `src/host/openmontage/OpenMontageApiService.ts`：项目 API 业务逻辑、严格 body/设置校验、素材引用检查、幂等与 `IDEMPOTENCY_CONFLICT`、乐观锁、审批哈希与预算 guard（`BUDGET_EXCEEDED`）、取消费用对账、快照构建与脱敏/截断
  - 修改 `src/host/api/routes/openmontage.ts`：注册状态/能力/流水线/项目 CRUD 与 run/approve/reject/pause/resume/cancel/retry 路由；接入 Harness 认证；新增 SSE 事件处理器（快照、增量回放、游标重置、脱敏、项目删除结束）
  - 修改 `src/host/api/routes/shared.ts`、`src/host/index.ts`：添加 OpenMontage 仓库/队列依赖，创建共享仓库并直接注册受认证保护的 SSE 路由；功能开关关闭时不注册新路由
  - 新增 `src/host/openmontage/HostApi.e2e.test.ts`（4 个集成测试）
  - 新增 `docs/openmontage/evidence/T13/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T13 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T13 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts`
  - `pnpm test -- src/host/openmontage src/host/harness.e2e.test.ts src/host/storage/videoProjectRepository.test.ts src/host/storage/storage.test.ts`
  - `pnpm test`
  - `pnpm build`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 定向测试：`1 file / 4 tests passed`；相关合并回归：`9 files passed | 1 skipped`，`88 tests passed | 1 skipped`
  - 覆盖：未认证 401、功能开关关闭 404、只读接口 `paidCalls: false` 与诚实不可用状态、项目 CRUD/校验/乐观锁 409/删除确认与归档、幂等重复请求（body 与 `Idempotency-Key`）及冲突 409、run/approve/reject/pause/resume/cancel/retry、审批预算超限、取消费用 reconciliation、SSE 快照/实时事件/`Last-Event-ID` 重连回放/游标超范围与保留窗口 reset/项目删除 reset/敏感字段脱敏
  - `pnpm test`：退出码 0；`Test Files 104 passed | 1 skipped (105)`，`Tests 1019 passed | 2 skipped (1021)`，耗时 137.65s
  - `pnpm build`：退出码 0；ESM（28 files，1715.22 kB）与 CJS（client.js，10620.80 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T13/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；所有读接口零付费
- 已知限制与后续事项：
  - Harness 路由适配器仅支持精确路径，项目 ID 使用查询参数 `id`（兼容 `projectId`）；SSE 路径为 `.openmontage.project.events?id=<projectId>`
  - `.pipelines` 在 T15 动态 manifest 接入前返回空列表并标明不可用，不虚构流水线
  - 产物 schema 编辑、导出、素材导入接口不在 T13 范围，待后续任务实现
  - SSE 采用 250ms SQLite 轮询实现增量推送与 reset 检测，适用于单机本地 Host
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T14 — 权限、密钥、路径与进程隔离

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T09、T13（均已通过）
- 变更文件：
  - 新增 `src/host/openmontage/ProcessTree.ts`：跨平台进程树终止（Windows taskkill `/T /F` 绝对路径、POSIX 进程组信号与等待）
  - 修改 `src/host/openmontage/BridgeClient.ts`：复用进程树终止；新增可选脱敏日志写入器 `logWriter`
  - 修改 `src/host/openmontage/OpenMontageInstaller.ts`：安装/更新子进程使用最小化 env；`.zip` 归档经安全解包提取
  - 新增 `src/host/openmontage/OpenMontageSecurity.ts`：env 白名单与隔离启动、WorkspaceSandbox、AgentToolGuard、NetworkGuard、ProviderGuard、ToolBudgetGuard、prompt 安全边界、安全 ZIP 解包、媒体校验、SecureLogWriter、导出脱敏
  - 新增 `src/host/openmontage/OpenMontageSecurity.test.ts`（18 个测试）
  - 新增 `docs/openmontage/evidence/T14/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T14 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T14 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/OpenMontageSecurity.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage --reporter=dot`
  - `pnpm test -- --reporter=dot`
  - `pnpm build`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 定向测试：`1 file / 18 tests passed`；OpenMontage 回归：`7 passed | 1 skipped (8 files)`，`81 passed | 1 skipped (82 tests)`
  - 覆盖：父进程密钥 env 剥离与隔离目录；路径穿越/符号链接/junction 逃逸阻断；命令注入工具阻断；预算与预留/提交/释放；SSRF（私网/元数据/IPv6/十进制 IP/DNS 解析/重定向降级）与未授权 provider 阻断；恶意 prompt 读取密钥与密钥字面量泄露阻断；ZIP 穿越/符号链接/加密/CRC/炸弹/大小限制与解包清理；媒体魔数/大小/路径校验；真实 Windows 进程树终止；日志脱敏轮转与导出递归脱敏
  - `pnpm test`：退出码 0；`Test Files 105 passed | 1 skipped (106)`，`Tests 1037 passed | 2 skipped (1039)`，耗时 141.67s
  - `pnpm build`：退出码 0；ESM（28 files，1731.80 kB）与 CJS（client.js，10620.80 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T14/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务
- 已知限制与后续事项：
  - 安全 guard 组件已就绪并接入 Bridge 终止/日志与安装器解包；Agent Runner 与供应商执行链在 T16+ 调用这些 guard
  - Windows 非管理员环境无法创建文件符号链接，相关用例按可用性执行；junction 逃逸路径始终覆盖；POSIX 分支未在本机实跑
  - ZIP 解包仅支持单卷、非加密、非 ZIP64 的 store/deflate 条目
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T15 — 动态 manifest 与能力预检

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T09、T13（均已通过）
- 变更文件：
  - 新增 `src/host/openmontage/PipelineService.ts`：真实 pipeline YAML 解析、上游 schema 兼容检查与本地 JSON Schema 校验、版本/名称/路径安全校验、阶段与工具规范化、`manifestHash`、能力缺口与禁用理由分析、`UpstreamCapabilityProbe` 定向并行真实工具探测、能力 TTL 缓存/并发合并/强制刷新
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`：`getPipeline`、`listPipelines`、`getCapabilities` 接入真实预检快照；`requireExecutionPreflight` 在 run/resume/retry 入队前强制刷新并带 `details` 诊断阻断；`createProject` 记录 `manifestHash`；新增 `runIdempotentAsync`
  - 修改 `src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.pipeline` 路由与 `refresh` 参数、错误 `details` 透传、依赖注入与运行时 `PipelineService` 创建
  - 新增 `src/host/openmontage/PipelineService.test.ts`（8 个测试）；扩展 `src/host/openmontage/HostApi.e2e.test.ts`（T15 预检/缓存/阻断集成测试）
  - 修改 `package.json`、`pnpm-lock.yaml`：新增 `yaml@^2.6.0`（解析 2.9.1）
  - 新增 `docs/openmontage/evidence/T15/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T15 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T15 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/PipelineService.test.ts --reporter=verbose`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=verbose`
  - `pnpm test -- src/host/openmontage --reporter=dot`
  - `pnpm test -- --reporter=dot`
  - `pnpm build`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 定向测试：`PipelineService.test.ts` 1 file / 8 tests passed；`HostApi.e2e.test.ts` 1 file / 5 tests passed
  - 真实上游预检：`animated-explainer` 识别 8 阶段与 `proposal.sample` 子阶段、4 个必需工具；`capabilitySource: upstream-registry`、`engineReady: true`、`renderReady: true`、渲染器 `ffmpeg/remotion/hyperframes` 均可用；普通测试进程 Agent 不可用且 `tts_selector`/`image_selector` 为 unavailable，返回精确 `capabilityGaps`、`optionalGaps`、`disabledReasons` 且 `available: false`；真实探测耗时约 5.3s（修复前全量 `support_envelope()+provider_menu_summary()` 实测约 60.7s 会超时，已改为按 manifest 引用工具并行定向探测）
  - OpenMontage 回归：`8 passed | 1 skipped (9 files)`，`90 passed | 1 skipped (91 tests)`
  - 全量测试：退出码 0；`Test Files 106 passed | 1 skipped (107)`，`Tests 1046 passed | 2 skipped (1048)`，耗时 89.40s
  - `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，1780.03 kB）与 CJS（client.js，10620.80 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T15/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；能力预检与只读接口均零付费
- 已知限制与后续事项：
  - 能力汇总为 manifest 引用工具集合聚合，避免对 166 个上游工具全量调用导致请求超时
  - 普通 Node 测试进程缺少 Harness Agent 入口，真实运行时可用性由阶段队列 `probeRunner()` 注入
  - 本机 `tts_selector`/`image_selector` 尚无已配置 provider，真实预检如实阻断运行；后续配置后无需改代码即可刷新为可用
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T16 — 项目创建与 Agent 上下文

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T11、T12、T15（均已通过）
- 变更文件：
  - 新增 `src/host/openmontage/ProjectWorkspace.ts`：真实上游项目目录创建/同步/安全校验、`UpstreamPythonProjectInitializer`、损坏 marker 备份重建、`readProject`、`discardNewProject` 与稳定错误码
  - 新增 `src/host/openmontage/StageContext.ts`：按阶段读取单一上游 skill、校验路径/大小/安全边界、生成阶段 Agent 上下文与受保护 prompt、稳定错误码
  - 修改 `src/host/openmontage/OpenMontageStageQueue.ts`、`src/host/openmontage/AgentRunner.ts`：注入 contextProvider，runner probe 成功后传入 `StageRunInput.context`，`StageContextError` 映射为 failed 结果
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：create/update 异步同步真实 workspace 与 DB 事务、失败补偿清理、manifestHash/manifestVersion 入库、Host 运行时装配与错误映射
  - 新增 `src/host/openmontage/ProjectWorkspace.fixtures.ts`、`src/host/openmontage/ProjectWorkspace.test.ts`、`src/host/openmontage/StageContext.test.ts`
  - 修改 `src/host/openmontage/OpenMontageStageQueue.test.ts`、`src/host/openmontage/HostApi.e2e.test.ts`：新增上下文注入/失败映射与 T16 集成测试
  - 新增 `docs/openmontage/evidence/T16/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T16 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T16 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/ProjectWorkspace.test.ts --reporter=verbose`
  - `pnpm test -- src/host/openmontage/StageContext.test.ts --reporter=verbose`
  - `pnpm test -- src/host/openmontage/OpenMontageStageQueue.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage --reporter=dot`
  - `pnpm test -- --reporter=dot`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - `ProjectWorkspace.test.ts`：`1 file / 7 tests passed`（含真实上游 `init_project` 用例，约 0.5s）
  - `StageContext.test.ts`：`1 file / 5 tests passed`（含真实上游 `research-director.md` 加载与 SHA-256 校验）
  - `OpenMontageStageQueue.test.ts`：`1 file / 21 tests passed`；`HostApi.e2e.test.ts`：`1 file / 6 tests passed`
  - 真实上游：隔离 Python 真实执行 `lib.checkpoint.init_project` 生成完整布局与 `project.json`（`version 1.0`、`pipeline_type animated-explainer`、语言/时长/画幅/fps、保留 `created_at`），二次同步不重跑初始化器；`context`/`marker` 与 DB 项目 ID 一致
  - OpenMontage 回归：`Test Files 10 passed | 1 skipped (11)`，`Tests 105 passed | 1 skipped (106)`，耗时 130.51s
  - 全量测试：退出码 0；`Test Files 108 passed | 1 skipped (109)`，`Tests 1061 passed | 2 skipped (1063)`，耗时 144.61s
  - `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，1823.22 kB）与 CJS（`lib/client.js`，10620.80 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T16/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；创建/更新项目仅写本地文件与 SQLite，读接口 `paidCalls: false`
- 已知限制与后续事项：
  - 当前仅创建/同步项目并把阶段上下文传入 `StageRunInput.context`；真实 Agent 阶段产物生成与 schema 校验由 T17+ 实现
  - 工作区初始化的真实上游路径依赖本机已安装引擎与隔离 Python；测试通过合成初始化器覆盖逻辑，真实路径用例在引擎存在时执行
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T17 — AI 主题研究与事实来源

- 状态：已通过
- 日期：2026-12-15
- 前置依赖：T16（已通过）
- 变更文件：
  - 新增 `src/host/openmontage/ResearchBrief.ts`：授权来源白名单规范化/摘要、离线 grounded `research_brief` 生成、真实 schema/manifest 校验、artifact 版本化读写与用户修订、引用完整性与 `grounded_in` 证据匹配、来源授权 URL 防伪、稳定错误码
  - 新增 `src/host/openmontage/ResearchBrief.fixtures.ts`：自写合成 manifest/schema 与虚构来源数据
  - 新增 `src/host/openmontage/ResearchBrief.test.ts`：生成/阻塞/引用/安全/修订/缺失/真实上游用例
  - 修改 `src/host/openmontage/StageContext.ts`、`src/host/openmontage/OpenMontageStageQueue.test.ts`：阶段上下文注入授权来源摘要与授权引用列表，不含原始 facts
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：`researchSources` 设置、研究生成/读取/编辑 API 与 Host 装配
  - 修改 `src/host/openmontage/StageContext.test.ts`、`src/host/openmontage/HostApi.e2e.test.ts`：阶段来源摘要与 T17 Host API 集成测试
  - 新增 `docs/openmontage/evidence/T17/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T17 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T17 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/StageContext.test.ts src/host/openmontage/ResearchBrief.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage --reporter=dot`
  - `pnpm test -- --reporter=dot`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - `StageContext.test.ts` + `ResearchBrief.test.ts`：`2 files / 13 tests passed`（含真实上游 schema/manifest 验证）
  - `HostApi.e2e.test.ts`：`1 file / 7 tests passed`
  - 真实上游：读取 `animated-explainer` manifest 与真实 `research_brief.schema.json`，离线 grounded 生成满足 `sources>=5`、`existing_content>=3`、`data_points>=3`、`common_questions>=3`、`angles_discovered>=3`、`underserved_gaps>=1`；全程无联网、无付费调用
  - OpenMontage 回归：`Test Files 11 passed | 1 skipped (12)`，`Tests 114 passed | 1 skipped (115)`，耗时 127.40s
  - 全量测试：退出码 0；`Test Files 109 passed | 1 skipped (110)`，`Tests 1070 passed | 2 skipped (1072)`，耗时 147.84s
  - `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，1890.14 kB）与 CJS（`lib/client.js`，10620.80 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T17/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；研究生成/读取/编辑与接口响应均 `networkUsed: false`、`paidCalls: false`
- 已知限制与后续事项：
  - 研究生成走离线 grounded 路径，仅基于用户授权来源，不联网抓取；上游若要求在线检索，当前按“无法满足 manifest 即报阻塞”处理
  - 研究 brief 的查看/编辑前端界面留待后续 UI 任务接入，当前通过 Host API 与持久化 artifact 版本管理提供能力
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T18 — AI 创意方案、预算与审核

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T17（已通过）
- 变更文件：
  - 新增 `src/host/openmontage/Proposal.ts`：从最新已校验研究简报与能力预检离线生成 schema-valid `proposal_packet`/`decision_log`（至少 3 个 grounded 概念选项、生产计划、供应商/渲染路径、整数最小单位费用估算、未知价格显式标记），版本化读取/修订，审批 hash（artifact/budget/input）校验、项目预算 reserve、双运行时显式选择契约、驳回释放预留与下游阶段 `APPROVAL_REQUIRED` 守卫
  - 新增 `src/host/openmontage/Proposal.fixtures.ts`：自写合成 manifest/schema 与能力快照构造器，不复制上游 AGPL 内容
  - 新增 `src/host/openmontage/Proposal.test.ts`：生成/阻塞/双运行时/预算与 hash/过期/审批 reserve/修订与驳回/真实上游 schema 用例（10 个）
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：方案生成/读取/修订 API、`approve`/`reject` 方案分支（含 `renderRuntime` 与幂等）、审批 hash 校验、运行/恢复/重试下游守卫与错误映射、Host 运行时装配
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增 T18 Host API 集成用例
  - 新增 `docs/openmontage/evidence/T18/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T18 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T18 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/Proposal.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage --reporter=dot`
  - `pnpm test -- --reporter=dot`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - `Proposal.test.ts`：`1 file / 10 tests passed`（含真实上游 `animated-explainer` manifest 与方案/决策日志 schema 验证）
  - `HostApi.e2e.test.ts`：`1 file / 8 tests passed`（含新增 T18 集成用例）
  - 真实上游：真实 `proposal_packet.schema.json` 与 `decision_log.schema.json` 校验通过，pending 方案 `render_runtime = hyperframes`，`metadata.schemaHashes.proposalPacket` 为 64 位 SHA-256；全程无联网、无付费调用
  - OpenMontage 回归：`Test Files 12 passed | 1 skipped (13)`，`Tests 125 passed | 1 skipped (126)`，耗时 124.06s
  - 全量测试：退出码 0；`Test Files 110 passed | 1 skipped (111)`，`Tests 1081 passed | 2 skipped (1083)`，耗时 139.05s
  - `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，2008.54 kB）与 CJS（`lib/client.js`，10620.80 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T18/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；方案生成/读取/修订/审批响应均 `networkUsed: false`、`paidCalls: false`
- 已知限制与后续事项：
  - 方案生成走离线 grounded 路径，不调用 LLM 或联网检索；后续接入模型生成时保持同一 schema、grounding、预算与审批哈希约束
  - 双运行时均可用时待审批方案留空 `render_runtime` 由审批人显式选择；审批后项目状态沿用 `recordApproval` 的 `queued` 语义，下游队列调度由后续任务/既有队列机制衔接
  - 未知价格仅做显式标记，不猜测价格；后续接入真实供应商定价源后更新成本模型
  - 方案审核与费用面板前端界面在 M3 对应 UI 任务接入
  - 真实上游 schema/manifest 验证用例依赖已安装引擎，存在时执行、不存在时自动跳过
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T19 — AI 剧本与配音文案

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T18（已通过）
- 变更文件：
  - 新增 `src/host/openmontage/ScriptTts.ts`：复用 Storybook 本地 Windows SAPI 语音测量器，支持语速映射、真实 WAV 时长解析与 `SCRIPT_TTS_UNAVAILABLE`/`SCRIPT_TTS_FAILED` 错误
  - 新增 `src/host/openmontage/Script.fixtures.ts`：自写合成 manifest/schema、虚构来源与可计数/可注入失败的 TTS 测量器
  - 新增 `src/host/openmontage/Script.ts`：基于已批准方案与研究简报离线 grounded 生成旁白、镜头提示、叙事节奏、发音与语气；按实际 TTS 测量修正中文时长（多轮预算收敛、±10% 容差）；schema/内容/引用/异常输出校验；版本化读写、编辑、审批/驳回、哈希与输入新鲜度校验、下游阶段审批守卫
  - 修改 `src/host/openmontage/PipelineService.ts`：JSON Schema 校验支持 `const`
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：剧本生成/读取/编辑 API、审批/驳回分支、下游执行守卫、错误映射与本地 TTS 测量器装配（保留仅含 script 阶段的既有合成流水线审批行为）
  - 新增 `src/host/openmontage/Script.test.ts`：9 个用例（生成/读取/篡改、依赖与 schema/stage 缺失、TTS 失败与英文、审批 hash 与守卫、编辑保版本与驳回、异常输出、过期输入、真实上游 schema + Windows SAPI 实测）
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增 T19 Host API 集成用例
  - 新增 `docs/openmontage/evidence/T19/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T19 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T19 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/Script.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts -t "TTS-measured scripts" --reporter=dot`
  - `pnpm test -- --reporter=dot`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - `Script.test.ts`：`1 file / 9 tests passed`（含真实上游引擎 `animated-explainer` 真实 script schema 与本地 Windows SAPI 实测，约 21.6s）
  - 新增 T19 Host API 集成用例：通过（未认证 401、阻塞/404、生成幂等、读取/编辑/旧版本冲突、非法引用 422、审批哈希/状态、下游运行 202/409）
  - 真实上游：真实 `script.schema.json` 校验通过，`providerId = windows-sapi`、`timingSource = tts-measured`、`corrected = true`，各 section 语音时长 > 0，总时长与目标偏差 ≤ ±10%，`metadata.schemaHashes.script` 为 64 位 SHA-256；全程无联网、无付费调用
  - 全量测试：退出码 0；`Test Files 111 passed | 1 skipped (112)`，`Tests 1091 passed | 2 skipped (1093)`，耗时 167.18s
  - `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，2112.89 kB）与 CJS（`lib/client.js`，10620.80 kB）构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T19/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；剧本生成/读取/编辑/审批响应均 `networkUsed: false`、`paidCalls: false`
- 已知限制与后续事项：
  - 剧本生成走离线 grounded 路径，不调用 LLM 或付费模型；后续接入模型生成时保持同一 schema、grounding、发音/时长校验与审批哈希约束
  - 本地 TTS 测量默认依赖 Windows SAPI 本地语音；非 Windows 或无对应语言语音时明确报 `SCRIPT_TTS_UNAVAILABLE`，不伪造时长
  - 增强提示为基于叙事段落的合成 cue，实际镜头与视觉规划由 T20 继续细化
  - 剧本前端编辑器在 M3 对应 UI 任务接入
  - 真实上游/本地 TTS 验证用例依赖已安装引擎与本地语音，环境缺失时自动跳过或明确报错
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T20 — AI 分镜与视觉规划

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T19（已通过）
- 变更文件：
  - 新增 `src/host/openmontage/ScenePlan.ts`：基于已批准且未过期的剧本、已批准方案与能力快照离线 grounded 生成 `scene_plan`；稳定镜头 ID、连续时间轴、画幅/构图语言/转场/角色动作/材质资产；`required_assets` 仅绑定可用资产工具与 provider；视觉多样性校验（类型/景别/hero moment/连续重复）；schema/质量/时间轴/未知引用/provider 校验；版本化读写、逐镜头读取与审核修订、审批/驳回、哈希与输入新鲜度校验、下游 `assets` 阶段审批守卫
  - 新增 `src/host/openmontage/ScenePlan.fixtures.ts`：自写合成 manifest/schema 与资产工具声明，不复制上游 AGPL 内容
  - 新增 `src/host/openmontage/ScenePlan.test.ts`：9 个用例（生成/读取/篡改、依赖与 schema/stage 缺失、provider 可用性、审批与失效、编辑与驳回、异常输出、过期输入、角色参考、真实上游 schema + 真实本地 TTS 链路）
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：`GET/POST/PATCH /api/paipiange.openmontage.project.scene-plan`、审批/驳回分支、下游运行/恢复/重试守卫、错误映射与 Host 运行时装配
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增 T20 Host API 集成用例
  - 新增 `docs/openmontage/evidence/T20/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T20 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T20 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/ScenePlan.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts -t "generates, reads, edits and approves scene plans" --reporter=dot`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`
  - `pnpm test -- --reporter=dot`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - `ScenePlan.test.ts`：`1 file / 9 tests passed`（含真实上游引擎 `animated-explainer` 真实 scene_plan schema 与真实本地 TTS 链路，约 24s）
  - 新增 T20 Host API 集成用例：通过（未认证 401、读取缺失 404、阻塞 409、完整链路生成 201 幂等、逐镜头查询、编辑/旧版本冲突/provider 校验、审批哈希/状态、下游 assets 阶段 202/409 守卫、驳回后守卫）
  - `HostApi.e2e.test.ts`：`1 file / 10 tests passed`
  - 真实上游：真实 `scene_plan.schema.json` 校验通过，镜头数 ≥ 3，时间轴连续覆盖 0..剧本总时长，总时长在容差内，`metadata.schemaHashes.scene_plan` 为 64 位 SHA-256，provider 均来自能力快照；全程无联网、无付费调用
  - 全量测试：退出码 0；`Test Files 112 passed | 1 skipped (113)`，`Tests 1101 passed | 2 skipped (1103)`，耗时 144.59s
  - `pnpm build`：退出码 0；Vite 预览构建（4697 modules）、tsdown ESM 与 CJS 插件构建完成
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T20/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；分镜生成/读取/编辑/审批响应均 `networkUsed: false`、`paidCalls: false`
- 已知限制与后续事项：
  - 分镜生成走离线确定性 grounded 路径，不调用 LLM；后续接入模型生成时保持同一 schema、时间轴/多样性/引用/provider 校验与审批哈希约束
  - 可用资产工具与 provider 以审批快照为准，实际素材生成与调用在 T21 实现；角色参考来自项目设置
  - 时间轴式镜头审核前端在 M3（T29）接入
  - 真实上游验证用例依赖已安装引擎，环境缺失时自动跳过
  - 验证中修正过 Host API 集成测试的 revision 计算偏差（剧本审批与 seed revision 递增后使用审批响应中的最新 revision 作为下游 `expectedRevision`），非产品缺陷
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T21 — AI 素材生成与样片

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T20（已通过）
- 变更文件：
  - 新增 `src/host/openmontage/AssetTools.ts`：`LocalSapiAssetToolRunner`（真实 Windows SAPI 旁白 WAV，费用 0/本地许可）与 `BridgeAssetToolRunner`（私有 bridge 调用引擎真实本地 `diagram_gen`/`code_snippet`，白名单、输出路径校验、provider/许可/生成摘要映射与错误分类）
  - 新增 `src/host/openmontage/Asset.fixtures.ts`：自写合成 `asset_manifest` schema 与仅测试用合成运行器（合法 PNG/WAV/MP4/MP3 字节、费用/失败注入、调用计数），不复制上游 AGPL 内容
  - 新增 `src/host/openmontage/Asset.ts`：按已批准场景计划/剧本/方案与能力快照规划素材；真实工具调用前 provider 校验与费用登记；素材缓存与重复提交零重复调用/零重复付费；单素材失败隔离与重试恢复；磁盘产物 hash/格式/尺寸/时长校验；旁白覆盖与 ±15% 时长校验；样片生成；版本化清单读写与单素材查询；审批/驳回、哈希/revision/输入新鲜度校验与下游阶段守卫
  - 修改 `src/host/openmontage/ScenePlan.fixtures.ts`：合成流水线追加下游 `compose` 阶段
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：`GET/POST /api/paipiange.openmontage.project.assets`、审批/驳回素材分支、运行/恢复/重试下游守卫、错误映射与 Host 运行时可配置视觉/旁白运行器装配
  - 新增 `src/host/openmontage/Asset.test.ts`：7 个用例（清单/文件/hash/费用/样片读取、重复生成缓存、失败隔离与重试、损坏/哈希/审批冲突、审批/驳回/过期输入、预算与未批准分镜守卫、真实引擎+bridge+SAPI 用例）
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增 T21 Host API 集成用例（合成引擎仓库补写 `asset_manifest.schema.json`）
  - 新增 `docs/openmontage/evidence/T21/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T21 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T21 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/Asset.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts -t "asset manifests through Host API" --reporter=dot`
  - `pnpm test -- src/host/openmontage/ScenePlan.test.ts src/host/openmontage/Asset.test.ts src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`
  - `pnpm test -- --reporter=dot --maxWorkers=4`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - `Asset.test.ts`：`1 file / 7 tests passed`（含真实上游 `animated-explainer` 真实 `asset_manifest.schema.json`、私有 bridge Pillow `diagram_gen` 真实 PNG 与 Windows SAPI 真实旁白 WAV，约 37.72s）
  - 新增 T21 Host API 集成用例：通过（未认证 401、读取缺失 404、生成 201/幂等/缓存零重复付费、GET 最新与按素材/未知素材 422、篡改与缺文件 409、审批哈希/重复审批、下游 compose 202/409 守卫与驳回后阻断）
  - 关联回归：`ScenePlan.test.ts + Asset.test.ts + HostApi.e2e.test.ts`：`3 files / 27 tests passed`（约 39.54s）
  - 全量测试：退出码 0（`--maxWorkers=4`）；`Test Files 113 passed | 1 skipped (114)`，`Tests 1109 passed | 2 skipped (1111)`，耗时 150.01s；默认全并行下既有无关时序用例偶发失败、单独重跑通过
  - `pnpm build`：退出码 0；Vite 预览构建（4697 modules）、tsdown ESM（28 files，2341.00 kB）与 CJS（`lib/client.js`，10620.80 kB）构建完成
  - 真实上游：真实 `asset_manifest` 与磁盘 PNG/WAV 文件 hash/格式/时长对应，审批生成 approved-asset-manifest revision 并通过下游 compose 守卫；`networkUsed: false`、`paidCalls: false`、总费用 0
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T21/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；真实本地工具（Windows SAPI、bridge diagram_gen）费用 0；合成费用仅用于测试费用/缓存/预算逻辑
- 已知限制与后续事项：
  - 当前生产可用生成器为 Windows SAPI 旁白与 bridge 本地 `diagram_gen`/`code_snippet`；远程/付费图片、视频、音乐供应商未启用且未调用，音乐状态记录为 `not_requested`
  - `image_selector`/`video_selector`/`music_gen` 的本地/远端真实运行器待配置真实工具后接入；当前以合成运行器验证契约与缓存/费用/失败路径
  - 样片审核通过清单级 approve/reject 完成并反映到批准 revision；逐素材交互式审核 UI 在 M3（T29/T30）接入
  - `render_runtime` 等延迟素材在 T22/T23 合成渲染阶段处理
  - `LocalSapiAssetToolRunner` 仅支持 Windows 本地语音；真实引擎/bridge/SAPI 用例在环境缺失时自动跳过
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T22 — AI 剪辑、字幕与音频混合

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T21（已通过）
- 变更文件：
  - 新增 `src/host/openmontage/Edit.ts`：基于已批准素材清单/分镜/剧本/方案与能力快照生成 schema-valid `edit_decisions`；用 `ffprobe` 实测旁白与实际媒体时长构建连续镜头时间轴与 cuts（含转场、变换、背景色），不采用脚本名义时间戳；按实测对齐生成 SRT 字幕文件并校验越界/重叠/非法；用 `ffmpeg` 将旁白按实测偏移拼接并可选混入音乐（淡入淡出、侧链压低、amix）输出 48kHz 立体声 WAV；校验已批准 `render_runtime`、素材画幅/分辨率、实际媒体时长；版本化写入产物与 hash/输入 hash/schema hash/媒体探针元数据；审批/驳回（哈希/预算/revision/新鲜度校验与 checkpoint/阶段推进）与下游阶段审批守卫
  - 新增 `src/host/openmontage/Edit.fixtures.ts`：自写合成 manifest、合成 `edit_decisions` schema 与虚构数据，不复制上游 AGPL 内容
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：`GET/POST /api/paipiange.openmontage.project.edit`、`approve`/`reject` 剪辑分支、运行/恢复/重试下游守卫、错误映射与 Host 运行时 `openmontageEdit` 装配
  - 新增 `src/host/openmontage/Edit.test.ts`：6 个用例（生成/读取、实测时间轴、字幕越界/音轨缺失/错误分辨率/运行时/时长校验、审批与下游守卫、篡改/驳回、真实引擎+私有 bridge+Windows SAPI+ffmpeg 用例）
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增 T22 Host API 集成用例与合成 `edit_decisions.schema.json` 引擎仓库支持
  - 新增 `docs/openmontage/evidence/T22/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T22 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T22 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/host/openmontage/Edit.test.ts --reporter=dot`
  - `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot --maxWorkers=1`
  - `pnpm test -- --reporter=dot --maxWorkers=4`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - `Edit.test.ts`：`1 file / 6 tests passed`（含真实上游 `edit_decisions.schema.json` 校验、真实私有 bridge Pillow `diagram_gen` PNG、Windows SAPI 旁白 WAV 与 ffmpeg 混音用例）
  - `HostApi.e2e.test.ts`：`1 file / 12 tests passed`（约 33.55s，含新增 T22 集成用例）
  - 全量测试：退出码 0；`Test Files 114 passed | 1 skipped (115)`，`Tests 1116 passed | 2 skipped (1118)`，耗时 169.55s
  - `pnpm build`：退出码 0；Vite 预览构建（4697 modules，`dist/assets/index-DqUFGiJw.js` 约 9,061 kB）与 tsdown 插件构建（ESM 28 files / 2476.67 kB、CJS `lib/client.js` / 10620.80 kB）完成
  - 真实上游：真实引擎 `animated-explainer` manifest 与 `edit_decisions.schema.json` 校验通过；`metadata.timingSource = ffprobe_measured`，时间轴连续覆盖旁白实测总时长，SRT 与 cuts 对齐且无越界，混音 WAV 经 `ffprobe` 验证 48kHz 双声道真实时长；`networkUsed: false`、`paidCalls: false`
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T22/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；真实链路仅使用本机 bridge 本地工具（diagram_gen）、Windows SAPI 与 ffmpeg，零费用
- 已知限制与后续事项：
  - 剪辑决策采用离线确定性 grounded 路径，不调用 LLM edit director；时间轴/转场/字幕/混音均基于真实素材与实测时长，不伪造时间戳
  - 配乐混合逻辑已实现并测试，当前默认素材链路未启用付费音乐 provider，普通项目 `musicStatus` 为 `not_requested`
  - 实际 MP4 成片渲染与质检（ffprobe、帧抽样、音频分析、render_report/final_review、修复次数限制）由 T23 实现
  - 真实上游/bridge/SAPI/ffmpeg 用例在环境缺失时自动跳过；合成 fixture 仅用于契约测试，不复制上游 AGPL 内容
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T23 — 渲染与质检

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T22（已通过）
- 变更文件：
  - 修改 `src/host/openmontage/Compose.ts`：真实上游 `video_compose(operation=render)` 接入与运行时参数；Remotion 运行时嵌入旁白混音与关闭 1 秒尾部静止填充；合并 `blackdetect`/`freezedetect` 并解析冻结事件（含 EOF 冻结）；上游 `final_review` 问题合并与阻断（仅忽略非阻断 `transcript_comparison skipped` 提示）；ffprobe 编码/分辨率/帧率/时长、volumedetect 静音/削波/覆盖、4 帧抽样、SRT 对齐与中文字体检查；真实命令记录；修复次数按输入哈希限制与旧产物/哈希校验
  - 修改 `src/host/openmontage/Edit.ts`、`src/host/openmontage/Edit.test.ts`：按剧本段落停顿保留旁白偏移、字幕仅覆盖语音、镜头/时间轴覆盖完整时段，使成片时长与已批准剧本实测时长一致；静帧镜头始终采用运动动画；时间轴/字幕/旁白段验证与测试断言同步
  - 修改 `src/host/openmontage/Asset.fixtures.ts`：合成 PNG 改为确定性高对比图案、合成旁白改为可听音调 WAV，使真实冻结与音频质检测试可观测
  - 修改 `src/host/openmontage/Compose.fixtures.ts`、`src/host/openmontage/Compose.test.ts`：合成渲染用例覆盖黑帧/冻结/错误字幕/音轨/时长/修复限制/审批；真实 Remotion 用例增加足够超时与并发配置，断言完整质检报告、命令、帧抽样、上游最终审核与 publish 守卫；清理测试临时目录
  - 修改 `src/host/openmontage/ComposeTools.ts`：优先选择可用 Chromium headless shell 供 Remotion 渲染
  - 新增 `src/host/openmontage/Compose.test.ts`（5 个用例：4 合成 + 1 真实上游 Remotion 成片）、`src/host/openmontage/Compose.fixtures.ts`、`src/host/openmontage/ComposeTools.ts` 对应 T23 能力（若此前未计入）
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：T23 Host API 渲染/质检/审批/发布守卫集成用例通过
  - 新增 `docs/openmontage/evidence/T23/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T23 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T23 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec tsc --noEmit -p tsconfig.json`
  - `pnpm exec vitest run src/host/openmontage/Compose.test.ts --retry 0 -t "renders a real 30-60s"`
  - `pnpm exec vitest run src/host/openmontage/Compose.test.ts --retry 0 -t "renders a synthetic|blocks succeeded|limits repair|requires approval"`
  - `pnpm exec vitest run src/host/openmontage/Edit.test.ts --retry 0`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts --retry 0 --maxWorkers=1`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误
  - 真实 Remotion 用例：`1 passed | 4 skipped`，耗时约 233s；真实上游 compose/reviewer 输出 1080×1920 / 30fps±1 / H.264 / AAC / 含音轨 / 30–60s 中文 MP4；`qcPassed=true`、`qc.issues=[]`、`finalReview.status=pass`、4 帧抽样、真实 `video_compose`/`ffprobe`/`ffmpeg` 命令记录、render_report/final_review 落盘、compose 阶段 succeeded、publish 守卫放行
  - 合成 Compose 用例：4 passed（约 94s；长同步 ffmpeg 后出现既有 Vitest worker `onTaskUpdate` 超时提示，测试本身全部 passed）
  - `Edit.test.ts`：`1 file / 6 tests passed`（约 94s）
  - `HostApi.e2e.test.ts`：`1 file / 13 tests passed`（约 87s）
  - `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM 28 files（约 2602.60 kB）与 CJS `lib/client.js`（约 10620.80 kB）完成
  - 真实链路：真实引擎 `animated-explainer` schema、真实私有 bridge 本地 Pillow 图片、Windows SAPI 旁白、ffmpeg 混音、Remotion 真实渲染与上游 reviewer 全通过；`networkUsed: false`、`paidCalls: false`
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T23/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；真实本地工具（Windows SAPI、bridge diagram_gen、ffmpeg、本地 Remotion）费用 0
- 已知限制与后续事项：
  - 真实测试依赖本机已安装上游引擎、私有 bridge、Remotion Node/Chromium、Windows SAPI 与 ffmpeg；环境缺失时真实用例自动跳过
  - 真实 Remotion 渲染耗时约 4 分钟，受测试超时配置保护；未启用付费/远程渲染
  - 合成 fixture 仅用于契约验证，不复制上游 AGPL 内容
  - 全流程多阶段中断恢复与首条端到端目录验收由 T24 完成
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T24 — 首条工作流端到端与崩溃恢复

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T15–T23（均已通过）
- 变更文件：
  - 新增 `src/host/openmontage/Workflow.e2e.test.ts`：真实端到端与崩溃恢复用例，覆盖研究/方案/剧本/分镜/素材/剪辑/渲染全链路、阶段重启后已批准状态与产物 hash 保持、素材与渲染中断恢复、费用与 operation ID 校验、完整项目目录与产物 hash 校验，以及旧视频任务队列独立运行验证
  - 修改 `src/host/openmontage/Asset.ts`、`src/host/openmontage/Asset.test.ts`：素材生成使用确定性 operation ID（项目/阶段/revision/素材/供应商/输入缓存键），成功后缓存记录 operationId/hash；中断恢复复用已完成素材不重复计费；失败重试仅在历史记录均失败且无实际费用时追加 `:attempt:2`，否则要求费用对账 `ASSET_COST_RECONCILIATION_REQUIRED`；素材详情与清单持久化 operationId
  - 修改 `src/host/openmontage/Compose.ts`：渲染失败写入 `compose.render_failed` 事件并保持失败阶段/项目草稿状态，重试自动选择新的 compose revision；同时将 `freezedetect` 噪声阈值由 `n=0.003` 调整为 ffmpeg 默认 `n=0.001`，修复真实浅色流程图慢速 Ken Burns 场景被误判冻结的问题，同时仍能检出真实静止画面
  - 新增 `docs/openmontage/evidence/T24/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T24 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T24 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec tsc --noEmit -p tsconfig.json`
  - `pnpm exec vitest run src/host/openmontage/Workflow.e2e.test.ts --retry 0 --reporter=dot`
  - `pnpm exec vitest run src/host/openmontage/Compose.test.ts --retry 0 -t "blocks succeeded on each QC failure mode"`
  - `pnpm exec vitest run src/host/openmontage/Asset.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts --retry 0`
  - `pnpm exec vitest run src/host/queue/GenerationQueue.test.ts src/host/storage/taskRepository.test.ts --retry 0`
  - `pnpm build`
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误
  - `Workflow.e2e.test.ts`：`1 file / 1 test passed`（约 135s）；真实 36 秒中文知识视频全链路生成并输出 1080×1920 / 30fps±1 / H.264 / AAC / 含音轨 / 30–60s 真实最终 MP4；`qcPassed=true`、`qc.issues=[]`、`finalReview.status=pass`、render revision 2、完整项目目录（artifacts/assets/renders）与所有数据库产物 hash 校验一致
  - 恢复验证：方案/剧本/分镜/素材/剪辑/渲染各阶段关闭并重建运行时后已批准状态、approval ID 与产物 hash 保持不变；素材阶段中断后缓存命中 1 个已完成素材、仅补生成剩余素材，费用未重复且全部为 0；渲染中断保留 `renders/render.r1.mp4` 半成品并记录失败事件，重启后自动以 revision 2 完成；旧 `video` 任务队列 handler 独立执行成功且不影响 OpenMontage 输出与费用
  - 合成 Compose 质检回归：`1 passed | 4 skipped`（约 23s），黑帧/冻结/音频/时长/字幕/分辨率等失败模式仍全部阻断成功标记
  - `Asset.test.ts + OpenMontageStageQueue.test.ts`：`2 files / 29 tests passed`（约 21s）
  - `GenerationQueue.test.ts + taskRepository.test.ts`：`2 files / 32 tests passed`（约 1.7s）
  - `pnpm build`：退出码 0；Vite 预览构建与 tsdown ESM（28 files，约 2604.77 kB）/ CJS（`lib/client.js`，约 10620.80 kB）构建完成
  - 真实链路全程 `networkUsed: false`、`paidCalls: false`；未调用付费 API、未读取真实引擎 `.env`
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T24/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；真实本地工具（私有 bridge Pillow `diagram_gen`、Windows SAPI、ffmpeg、本地 Remotion）费用 0
- 已知限制与后续事项：
  - 真实端到端测试依赖本机已安装上游引擎、私有 bridge、Remotion Node/Chromium、Windows SAPI 与 ffmpeg；环境缺失时用例自动跳过
  - 测试使用虚构中文主题、虚构来源与自写 fixture，临时项目根目录测试后自动清理；未保存真实项目目录作为仓库产物
  - 素材中断/渲染中断通过测试包装运行器注入故障模拟进程崩溃，底层素材生成、渲染与质检均使用真实工具
  - 原生 UI 的视频工坊导航/列表/新建由 T25 开始实现
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）


---

## T25 — 视频工坊导航、列表与新建

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T13、T15（均已通过）
- 变更文件：
  - 新增 `src/client/app/hostClient/openmontage.ts`、`src/client/app/hostClient/openmontage.test.ts`：状态/流水线/项目列表/创建/详情真实 Host 客户端契约与测试
  - 修改 `src/client/app/hostClient.ts`：汇总导出 OpenMontage 客户端
  - 新增 `src/client/app/videoStudio/videoStudioModel.ts`、`videoStudioModel.test.ts`：状态映射、搜索筛选、创建表单校验与默认值、幂等请求 ID
  - 新增 `src/client/app/videoStudio/VideoStudioPage.tsx`、`videoStudio.css`、`videoStudioUi.test.tsx`：真实数据导航、项目列表搜索/状态筛选/空态、新建模态框、只读项目快照、暖棕金主题、375px 响应式与键盘可达
  - 修改 `src/client/app/data.ts`、`src/client/app/chrome.tsx`、`src/client/app/PaipiangeRoot.tsx`：新增 AI 视频工坊导航（保留原视频入口），Host 状态探测成功后显示，flag 关闭/不可达隐藏
  - 新增 `src/host/openmontage/VideoStudioHost.e2e.test.ts`：真实 Host API 列表/筛选/创建/重开与重启持久化、feature flag 关闭时旧路由健康
  - 新增 `docs/openmontage/evidence/T25/COMMANDS.md`
  - 修改 `IMPLEMENTATION.md`：仅将 T25 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec tsc --noEmit -p tsconfig.json`
  - `pnpm exec vitest run src/client/app/hostClient/openmontage.test.ts src/client/app/videoStudio/videoStudioModel.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/host/openmontage/VideoStudioHost.e2e.test.ts --retry 0 --reporter=dot`
  - `pnpm build`
  - `bash scripts/deploy.sh`（关闭 Harness 后部署并自校验，再重启 Harness）
  - `pnpm test -- --reporter=dot --maxWorkers=4`
  - 实机 Harness 页面验证（真实导航/新建/列表/搜索/状态筛选/刷新后重开/375px 视口）
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误
  - T25 聚焦测试：`4 files / 11 tests passed`
  - `pnpm build`：退出码 0；Vite 预览构建 4701 modules，tsdown ESM 28 files 约 2604.77 kB，CJS `lib/client.js` 约 10687.76 kB
  - 实机部署：Electron 44.11.5 / ABI 149，better-sqlite3 与插件加载自校验通过
  - 实机 Harness：AI 视频工坊导航可见，真实项目列表/搜索/状态筛选/空态正常；新建虚构项目后显示真实快照并可返回列表，刷新 Harness 页面后仍可重开同一项目；375×774 视口下无横向溢出；验证结束后清理虚构项目
  - feature flag 关闭：OpenMontage 路由 404，既有 `.creations` 200；导航隐藏 AI 视频工坊并保留旧入口
  - 费用：全程 `paidCalls=false`，零付费 API 调用
  - 全量回归：`pnpm test -- --reporter=dot --maxWorkers=4` 报告 120 files passed / 1135 tests passed / 2 skipped，所有断言通过；退出码 1 仅因 Vitest 运行 288s 后出现 1 条 `[vitest-worker]: Timeout calling "onTaskUpdate"` 内部 RPC 超时（未发现业务测试失败），后续阶段继续复测
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T25/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；实机验证仅使用本机 Harness、Host SQLite、合成引擎流水线与本地 UI
- 已知限制与后续事项：
  - 本机未配置 OpenMontage Agent Runner 且素材选择器不可用，流水线预检显示「当前不可用」原因；项目仍可创建并重开，编辑/运行/审批/时间线/预览由 T26–T31 完成
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T26 — 引擎与供应商设置 UI

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T07、T08、T15（均已通过）
- 变更文件：
  - 修改 `src/client/app/hostClient/openmontage.ts`、`src/client/app/hostClient/openmontage.test.ts`：补充引擎诊断/安装进度/能力快照类型与 engine/install/capabilities/cancel 真实 Host 客户端函数及测试
  - 新增 `src/client/app/videoStudio/openmontageSettingsModel.ts`、`openmontageSettingsModel.test.ts`：状态归类（未安装/安装中/安装失败/依赖不完整/Agent 不可用/已就绪）、安装步骤与探测文案、现有模型配置分组与密钥布尔标记
  - 新增 `src/client/app/videoStudio/OpenMontageSettingsPanel.tsx`、`openMontageSettings.css`、`openMontageSettingsUi.test.tsx`：真实状态/版本、依赖探测、安装确认/进度轮询/取消/错误警告、卸载影响、真实能力快照、已有模型配置 ID、无密钥输入、暖棕金主题与响应式
  - 修改 `src/client/app/WorkspacePage.tsx`、`src/client/app/PaipiangeRoot.tsx`：设置页按 Host OpenMontage 可用开关挂载面板
  - 修改 `src/client/app/BackendManager.tsx`：后端管理 section 增加 `#pa-backend-manager` 锚点
  - 新增 `docs/openmontage/evidence/T26/COMMANDS.md`
  - 修改 `IMPLEMENTATION.md`：仅将 T26 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec tsc --noEmit -p tsconfig.json`
  - `pnpm exec vitest run src/client/app/hostClient/openmontage.test.ts src/client/app/videoStudio/openmontageSettingsModel.test.ts src/client/app/videoStudio/openMontageSettingsUi.test.tsx src/client/app/videoStudio/videoStudioUi.test.tsx --retry 0 --reporter=dot`
  - `pnpm build`
  - `bash scripts/deploy.sh`（关闭 Harness 后部署并自校验，再重启 Harness）
  - 实机 Harness 设置中心页面验证（真实状态/能力/模型 ID/确认对话框取消/无输入框/锚点）
- 测试结果（退出码及关键输出）：
  - `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误
  - T26 聚焦测试：`4 files / 14 tests passed`
  - 验收四态：未安装、安装失败、已就绪、Agent 不可用均通过界面/模型测试；安装中进度与取消、错误与警告、卸载影响、确认对话框均有断言
  - 前端无密钥：面板渲染无 `input`/`textarea`/`password`，仅展示已有配置 ID、名称、用途与「已有密钥/无密钥」布尔标记；实机 DOM `input[type=password]` 与 `input,textarea` 均为 0
  - `pnpm build`：退出码 0；Vite 预览构建完成，tsdown ESM 28 files 约 2604.77 kB，CJS `lib/client.js` 约 10743.42 kB
  - 实机部署：Electron 44.11.5 / ABI 149，better-sqlite3 与插件加载自校验通过
  - 实机 Harness：设置中心出现「OpenMontage 引擎与供应商」，真实显示 Agent 不可用、引擎/渲染就绪、隔离策略、固定 commit、六项真实探测、真实能力快照（`upstream-registry`、3 个合成器、16 组能力统计、42 个工具）、已有模型配置真实 `backend-*` ID；点击重新安装打开确认对话框并取消，未启动真实安装任务；锚点 `#pa-backend-manager` 存在
  - 费用：全程 `paidCalls=false`，零付费 API 调用；验证后 Harness 已恢复正常启动
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T26/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；实机验证仅使用本机 Harness 与真实 Host 状态接口
- 已知限制与后续事项：
  - 本机真实状态为 Agent 不可用（能力快照未就绪，探测项 CLI 可执行）；面板如实区分展示，未伪造连接成功
  - 本轮未在已安装实机上执行破坏性卸载或真实重装；未安装/安装失败态由测试与既有 Host 安装测试覆盖
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T27 — 项目编辑与创意审核 UI

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T18、T25（均已通过）
- 变更文件：
  - 新增 `src/client/app/videoStudio/projectReviewModel.ts`、`projectReviewModel.test.ts`：项目编辑表单/预算解析/校验/差异 PATCH 载荷、富来源元数据保留、幂等键缓存、Host 错误映射、方案摘要/未知价格/运行时选择、最新产物定位
  - 新增 `src/client/app/videoStudio/ProjectEditorPanel.tsx`、`ProposalReviewPanel.tsx`、`projectReview.css`、`projectReviewUi.test.tsx`：项目设置编辑与乐观锁冲突提示、研究简报与创意方案审核（概念对比、技术路径、费用/未知价格、运行时选择、批准/拒绝、审批历史）、暖棕金主题与 780px/560px 容器查询、减少动画降级
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：接入编辑与审核面板，真实生成研究/方案、批准/拒绝、同步快照、幂等键与同步 ref 防重复提交
  - 修改 `src/client/app/hostClient/openmontage.test.ts`：补充项目更新、研究/方案生成、批准/拒绝路由与错误码/详情传播测试
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`：支持待审批项目编辑使旧审批失效并回到草稿；`getProposal` 返回 stale 状态；修复 `runIdempotentAsync` 并发同键竞态（in-flight 去重，重复请求返回 duplicate，不重复执行/不重复创建任务）
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增设置修改使审批失效、旧方案 409 PROPOSAL_STALE、重新生成后批准推进、并发相同幂等键批准仅一条审批/零重复任务测试
  - 新增 `docs/openmontage/evidence/T27/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T27 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T27 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec tsc --noEmit -p tsconfig.json`
  - `pnpm exec vitest run src/client/app/videoStudio/projectReviewModel.test.ts src/client/app/videoStudio/projectReviewUi.test.tsx src/client/app/hostClient/openmontage.test.ts --maxWorkers 4 --retry 0`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "invalidates pending proposal approval" --maxWorkers 4 --retry 0`
  - `pnpm build`
  - `bash scripts/deploy.sh`（关闭 Harness 后部署并自校验，再重启 Harness）
  - `pnpm exec vitest run src/host/openmontage src/client/app/videoStudio src/client/app/hostClient --maxWorkers 4 --retry 0 --reporter=dot`
  - 实机 Harness 页面验证（编辑保存、富元数据保留、乐观锁冲突、研究/方案生成、设置修改审批失效、拒绝、批准与快速连点/并发幂等、1280×774/390×844/减少动画）
  - 证据敏感词扫描（用户名、本机绝对路径、密钥格式）
- 测试结果（退出码及关键输出）：
  - `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误
  - T27 聚焦客户端测试：`3 files / 17 tests passed`
  - T27 Host e2e：`1 passed / 13 skipped`（并发相同幂等键批准均 200，审批记录 1 条、runs 为空）
  - `pnpm build`：退出码 0；Vite 预览 4708 modules；tsdown ESM 28 files 约 2606.52 kB，CJS `lib/client.js` 约 10855.70 kB
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件加载自校验通过
  - 实机 Harness：项目编辑保存 r2，修改待审批项目使旧方案显示“审批已失效”并回草稿；5 条虚构来源生成研究简报 r1 与方案 r1，显示 3 个概念对比、技术路径、7 个未知价格项不按 $0 计、预算结论；双运行时未选禁用批准，选 HyperFrames 后可批准；拒绝写回草稿与审批记录；批准推进项目 queued、阶段 approved；快速连点与两个并发相同幂等键请求均只产生 1 条审批、无重复任务；1280×774 与 390×844 无横向溢出，窄屏表格卡片化；减少动画下审核面板 176 个元素待动画/过渡均为 0
  - 问题修复：实机快速连点批准暴露出 `runIdempotentAsync` 并发同键竞态（第二次请求报修订冲突），已增加执行中操作去重与前端同步防重入 ref，并补充并发 e2e 验证通过
  - 相关套件回归：`26 files passed / 1 skipped`，`202 tests passed / 1 skipped`；退出码 1 仅因约 354 秒后出现已知 Vitest `onTaskUpdate` 内部 RPC 超时，无业务测试失败
  - 费用：全程 `paidCalls=false`、`networkUsed=false`，零付费 API 调用；验证后 Harness 已恢复正常启动
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T27/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；仅使用本机 Harness、Host SQLite 与本地离线研究/方案生成
- 已知限制与后续事项：
  - 研究简报要求至少 5 个授权来源、3 条可验证事实与 3 个常见问题，界面仅提供来源基础字段编辑；富元数据来源可通过 Host API 写入并在界面编辑保存时原样保留，更完整的来源编辑 UI 可在后续阶段补充
  - 快速连点时前端用同步 ref 阻止重复提交；Host 端同样对并发相同幂等键请求去重并返回 duplicate
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T28 — 流水线时间线与日志 UI

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T13、T25（均已通过）
- 变更文件：
  - 新增 `src/client/app/videoStudio/pipelineTimelineModel.ts`、`pipelineTimelineModel.test.ts`：动态阶段排序与最新修订/产物、真实 `asset_manifest` 逐资产进度与无总数不伪造百分比、控制状态矩阵与禁用原因（含 cancelling/needs_reconciliation/活跃运行）、运行时告警、事件合并/复制文本脱敏、阶段错误复制、快照裁剪与连接状态
  - 新增 `src/client/app/videoStudio/openmontageRedaction.ts`：敏感文本与递归对象脱敏（Bearer、sk-、api_key/access_token/token/password/secret 等）
  - 修改 `src/client/app/videoStudio/projectReviewModel.ts`：补充远端未知/活跃冲突/非法阶段/归档/能力不可用等错误中文映射并对基础错误消息脱敏
  - 新增 `src/client/app/videoStudio/PipelineTimelinePanel.tsx`、`pipelineTimelineUi.test.tsx`、`pipelineTimeline.css`：SSE 订阅/游标重连/退避/重置处理、流程控制与幂等、动态阶段时间线、逐资产/延后资产/失败资产、事件日志、脱敏复制、真实取消中与远端未知告警、暖棕金主题、44px 点击区域、780/560 容器查询、减少动画降级与长文本防溢出
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：接入流水线阶段清单与时间线面板
  - 修改 `src/client/app/hostClient/openmontage.ts`、`openmontage.test.ts`：完善 SSE 解析/流式订阅与五个控制路由封装，补充测试
  - 新增 `docs/openmontage/evidence/T28/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T28 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T28 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec tsc --noEmit -p tsconfig.json`
  - `pnpm exec vitest run src/client/app/videoStudio/pipelineTimelineModel.test.ts src/client/app/videoStudio/pipelineTimelineUi.test.tsx src/client/app/hostClient/openmontage.test.ts --maxWorkers 4 --retry 0`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "executes run, approve, reject, pause, resume, cancel, retry|streams sanitized events over SSE" --maxWorkers 4 --retry 0`
  - `pnpm build`
  - `bash scripts/deploy.sh`（关闭 Harness 后部署并自校验，再启动验证）
  - 实机 Harness 页面验证（标题保存与 SSE 即时事件、暂停/取消/执行预检错误与剪贴板复制脱敏、切页重开、离线与在线恢复、事件流阻断补发事件、正常重启后重放、1280×774/768×774/600×774/390×844 与减少动画）
- 测试结果（退出码及关键输出）：
  - `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误
  - T28 聚焦测试：`3 files / 21 tests passed`（Host 客户端 10、时间线模型 7、时间线 UI 4）
  - 相关 Host e2e：`2 passed / 12 skipped`
  - `pnpm build`：退出码 0；Vite 预览构建 4712 modules（CSS 176.24 kB、JS 9,265.03 kB），tsdown ESM 28 files 约 2606.52 kB，CJS `lib/client.js` 约 10947.63 kB
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149；better-sqlite3 重编译同步与插件加载自校验通过
  - 实机 Harness：标题保存后真实 SSE 即时追加 `project.updated` 并更新修订；切页重开回放 `#1`–`#2`；暂停排队项目到已暂停并实时追加 `project.paused`，继续/重试按真实状态禁用并给出原因；取消项目显示费用对账通知并追加 `project.cancelled`；执行下一阶段返回真实 `CAPABILITY_UNAVAILABLE`（无 Agent Runner 与选择器不可用），复制错误后按钮与 toast 确认且剪贴板内容为脱敏错误文本；离线显示“网络已断开，等待恢复”，恢复在线自动重连；阻断事件流期间保存修订 r7 后事件日志仍停在 `#8`，解除阻断点击立即重连后补发 `#9`（事件数 8→9）；无事件流不伪造百分比占位正常；正常重启后列表/详情/事件 `#1`–`#9` 与 8 阶段动态顺序保持一致；1280/768/600/390 视口均无横向溢出，按钮最小高度 44px，减少动画下 transition 为 0s
  - 布局修复：初次 390px 检查发现时间线子元素最小内容宽度导致 `.pa-root` 横向溢出 48px，补充长文本换行与 `max-width`/`min-width` 约束后重新构建部署复测，390px 下时间线宽 365px、溢出 0
  - 费用：全程零付费 API 调用；无真实远端任务；验证后 Harness 已恢复普通启动且调试端口关闭
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T28/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；仅本机 Harness、Host SQLite、真实 SSE 与控制接口、浏览器离线/事件流阻断仿真
- 已知限制与后续事项：
  - 本机未配置 Agent Runner 且素材选择器不可用，无法产生真实活跃远端任务，因此 `cancelling` 与 `needs_reconciliation` 的实际界面呈现由使用真实快照字段的组件测试覆盖，实机验证了可真实到达的 paused/cancelled/reconnecting/offline 状态；未伪造运行记录
  - 逐资产真实计数与延后资产由组件测试覆盖，实机项目暂无 `asset_manifest`，界面按无真实数据占位展示
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T29 — 剧本及分镜编辑器

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T19、T20、T27（均已通过）
- 变更文件：
  - 新增 `src/client/app/videoStudio/storyEditorModel.ts`、`storyEditorModel.test.ts`：剧本/分镜草稿、校验问题聚合、镜头素材替换、单镜头重生成禁用原因与保留资产摘要、依赖失效范围、版本详情/差异与错误脱敏
  - 新增 `src/client/app/videoStudio/StoryEditorPanel.tsx`、`storyEditorUi.test.tsx`、`storyEditor.css`：逐段剧本编辑、时间轴式镜头卡片、素材清单汇总与不伪造百分比、只读版本历史与差异、可复制脱敏错误、批准/驳回/单镜头重生成、暖棕金主题、44px 点击区域、780/560 容器查询与减少动画降级
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：加载并同步剧本/分镜/素材/版本，保存与批准操作带 revision 与冲突提示，外部新版本保留未保存草稿，失效范围与 SSE 即时刷新
  - 修改 `src/client/app/hostClient/openmontage.ts`、`openmontage.test.ts`：补充剧本/分镜/素材/版本读取与更新、单镜头重新生成、审批/驳回路由封装及错误映射测试
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增单镜头重生成保留无关资产、幂等、费用正确、旧新版本可读、重新审批与旧上游阻塞下游的端到端测试
  - 新增 `docs/openmontage/evidence/T29/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T29 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T29 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm build`（含 `pnpm typecheck`、Vite 预览构建、tsdown 插件构建）
  - `pnpm exec vitest run src/client/app/videoStudio src/client/app/hostClient/openmontage.test.ts src/host/openmontage/VideoStudioHost.e2e.test.ts --maxWorkers 4 --retry 0`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "regenerates a single scene" --maxWorkers 4 --retry 0`
  - `bash scripts/deploy.sh`（关闭 Harness 后部署并自校验，再启动验证）
  - 实机 Harness 页面验证（剧本编辑保存与真实 SAPI 时长校验、失效范围、重新审批、版本差异、越权访问、1280×774/768×774/600×774/390×844 与减少动画）
- 测试结果（退出码及关键输出）：
  - `pnpm build`：退出码 0，类型检查通过；Vite 预览构建 4715 modules，CSS 176.24 kB、JS 9,418.38 kB；tsdown ESM 28 files 约 2628.72 kB
  - 聚焦客户端与 Host 测试：`12 files / 62 tests passed`
  - Host e2e 单镜头重生成：新增修订 r3，仅重做目标镜头并保留 5 项无关旁白资产及其磁盘字节；费用仅累加新资产（总计 0.08）；重复请求返回相同资产 ID 且不重复生成/计费；旧新版本按 artifactId 可读；重新审批有效；旧上游未批准时下游编辑被阻塞
  - 实机 Harness：剧本界面修改并保存生成 r3（待审批，Host 真实 SAPI 实测 29.13 秒；首次 42.89 秒超差被真实 `SCRIPT_QUALITY_INSUFFICIENT` 拒绝并提示）；分镜/素材显示“已失效”且依赖按钮禁用；批准剧本为 r4 后版本历史只读展示 r4/r3/r2/r1 与 r2→r4 差异（无输入控件）；重新生成并批准分镜计划 r3→r4；越权路径/跨项目读取返回 404/422 且无测试标记泄露；四视口文档/`.pa-root`/`.pa-story` 无横向溢出，按钮最小高度均 ≥44px，减少动画下编辑器 599 个元素待动画/过渡为 0
  - 样式修复：390px 下页签按钮最小内容宽度导致 `.pa-story` 溢出 2px，补充 `min-width: 0` 与 `max-width: 100%` 后重新构建部署复测通过
  - 费用：全程零付费 API 调用；无远端任务；验证后 Harness 已恢复普通启动且调试端口关闭
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T29/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无远端任务；仅本机 Harness、Host SQLite、真实 Host API、离线 Windows SAPI 测量与离线合成夹具
- 已知限制与后续事项：
  - 实机验证夹具通过真实 Host API 在隔离临时数据目录构造后复制到本机 Harness 数据目录，使用离线合成 TTS/素材 runner 生成虚构项目产物；当前本机未配置真实素材工具 runner，未在实机执行会调用外部素材工具的单镜头重生成，该部分由真实 Host e2e 与真实界面展示的既有重生成摘要覆盖，未伪造生成结果
  - 审批后项目状态进入 queued 等待下一阶段执行（符合既有流水线语义），本机 Agent Runner 不可用不影响编辑/审批/版本功能
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T30 — 费用面板与付费保护 UI

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T18、T21、T28（均已通过）
- 变更文件：
  - 修改 `src/host/openmontage/CostProtection.ts`：将存在远端未对账（含 submitted 远端任务）的币种纳入 `COST_RECONCILIATION_REQUIRED` 并返回未对账操作详情与 `submittedRemoteCount`；`REMOTE_UNRECONCILED` 在待对账状态、活跃远端运行或存在远端未对账操作时不再被未知价格问题抑制
  - 新增 `src/host/openmontage/CostProtection.test.ts`：覆盖整数最小货币单位运算/溢出/严格预算/哈希、预算追加超限、unknown 与 submitted 远端对账拦截、完整汇总与 provider/问题、方案付费工具/未知价格/预算与 provider 变更、授权工具提取与校验
  - 修改 `src/host/openmontage/Proposal.test.ts`：补充批准元数据 `costAuthorization` 与 `budget_changed`/`provider_changed`/`input_changed` 错误原因断言
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增精确整数费用汇总与 run/approve/resume/retry 超预算、未知、submitted 远端、待对账项目状态与重复预留幂等阻断的真实 Host 端到端测试
  - 修改 `src/client/app/videoStudio/CostPanel.tsx`、`costPanel.css`：方案成本模型表格工具列展示估价备注，完整费用面板、复制脱敏摘要、容器查询与窄屏表格卡片化、44px 按钮与减少动画降级
  - 新增 `src/client/app/videoStudio/costPanelModel.test.ts`、`costPanelUi.test.tsx`：覆盖 BigInt 精确金额、Host/fallback 汇总与脱敏、完整面板/复制/空态渲染、费用错误码中文映射
  - 新增 `docs/openmontage/evidence/T30/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T30 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T30 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm exec tsc --noEmit -p tsconfig.json`
  - `pnpm exec vitest run src/host/openmontage/CostProtection.test.ts`
  - `pnpm exec vitest run src/host/openmontage/Proposal.test.ts` 与 `src/host/openmontage/Asset.test.ts`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "exposes exact integer cost summary and blocks over-budget, unknown, submitted remote and unreconciled" --maxWorkers 4 --retry 0`
  - `pnpm exec vitest run src/client/app/videoStudio src/client/app/hostClient/openmontage.test.ts --maxWorkers 4 --retry 0`
  - `pnpm build`
  - `bash scripts/deploy.sh`
  - 实机 Harness 页面验证（虚构项目费用面板展示、复制脱敏摘要、真实 Host API 409 阻断、超预算与 unknown 项目拦截、四视口 1280×774/768×774/600×774/390×844、44px 按钮与减少动画）
- 测试结果（退出码及关键输出）：
  - `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误
  - `CostProtection.test.ts`：`7 tests passed`；`Proposal.test.ts`：`10 tests passed`；`Asset.test.ts`：`10 tests passed`
  - Host API 费用保护 e2e 目标测试通过，该文件全量 `16 tests passed`
  - 客户端聚焦测试：`13 files / 67 tests passed`
  - 全量 openmontage 宿主测试：20 files / 182 tests passed（1 skipped），退出码 1 仅因长进程出现 2 条 Vitest worker `onTaskUpdate` 内部 RPC 超时 unhandled error，无业务测试失败；相关目标套件单独干净通过
  - `pnpm build`：退出码 0；Vite 4718 modules，CSS 176.24 kB、JS 9,457.55 kB；tsdown ESM 28 files 约 2661.37 kB、CJS `lib/client.js` 约 11266.43 kB
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件加载自校验通过
  - 实机 Harness：虚构待对账项目面板显示已阻止继续执行、预算上限 USD 9.00、估价 11.30/预留已提交 2.30/已确认 5.50/未知 3.00/已占用 10.80/超出 1.80 等整数精确金额，以及 BUDGET_EXCEEDED/COST_RECONCILIATION_REQUIRED/REMOTE_UNRECONCILED/COST_DUPLICATE_RETRY/COST_APPROVAL_REQUIRED/UNKNOWN_PRICE 问题与按 provider 表格、方案工具/未知价格、费用流水标记；复制按钮 toast 与剪贴板摘要正确；真实 Host API 对 run/approve/resume/retry 返回 409 `COST_RECONCILIATION_REQUIRED`，另两个虚构超预算和仅 unknown 项目 run 分别返回 409 `BUDGET_EXCEEDED`（committed 550/cap 500/overBy 50）与 `COST_RECONCILIATION_REQUIRED`（操作详情与 USD 120 未知金额）；四视口无横向溢出、窄屏表格卡片化、按钮高 44px 可聚焦、减少动画过渡近似 0；验证后已清理虚构项目、备份与临时脚本并恢复普通 Harness 启动
  - 费用：全程零付费 API 调用；无真实远端任务；未发布、未 commit/push
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T30/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无真实远端任务；验收用 unknown/submitted 远端任务 ID 与费用记录均为虚构本机 SQLite 夹具，验证后已删除
- 已知限制与后续事项：
  - 实机验证用虚构费用/远端任务记录覆盖超预算、未知、submitted 远端、待对账项目与重复预留保护展示；重复操作的后端幂等拒绝由真实 Host e2e 的 `reserveCost` 重复调用断言覆盖
  - 本机无 Agent Runner，未在实机触发真实远端素材任务；未伪造生成结果
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T31 — 成片预览、导出及素材库

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T23、T25（均已通过）
- 变更文件：
  - 新增 `src/host/openmontage/Delivery.ts`、`Delivery.test.ts`：成片交付检查（视频/音频/封面/字幕大小、SHA-256、时长/尺寸与线索校验）、MP4/SRT/封面/ZIP 导出、安全 ZIP 路径与 manifest、素材库无损导入及来源记录、媒体 Range 与下载读取、审批/质检/驳回/过期阻断
  - 修改 `src/host/openmontage/Compose.ts`、`src/host/openmontage/Asset.ts`、`src/host/openmontage/OpenMontageApiService.ts`：交付检查/导出/导入/媒体服务方法与对应错误映射
  - 修改 `src/host/api/routes/openmontage.ts`：新增 Host 认证路由 `project.delivery`、`project.delivery.export`、`project.delivery.import-assets`、`project.delivery.media`、`project.delivery.download`，支持 HEAD/Range 与附件下载头
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v24（`openmontage-delivery-and-asset-provenance`），创建交付导出记录表并扩展素材来源字段
  - 修改 `src/host/storage/videoProjectRepository.ts`、`src/host/storage/assetRepository.ts`：持久化交付导出记录与素材来源/软删除恢复，路径仅存受控相对路径
  - 新增 `src/client/app/videoStudio/deliveryPanelModel.ts`、`deliveryPanelModel.test.ts`：交付面板状态、阻断原因、导出/素材库条目与下载 URL 模型
  - 新增 `src/client/app/videoStudio/DeliveryPanel.tsx`、`deliveryPanel.css`、`deliveryPanelUi.test.tsx`：真实视频/音频/封面/字幕预览、导出与无损导入操作、阻断与幂等提示、宿主媒体流缺 Content-Length 时的同源认证 Blob seek 回退、暖棕金主题、容器查询窄屏布局、44px 按钮与减少动画降级
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：接入成片交付面板并调用真实 Host API 刷新/导出/导入
  - 修改 `src/client/app/hostClient/openmontage.ts`、`src/client/app/hostClient/openmontage.test.ts`：新增交付检查/导出/导入/媒体 URL 客户端封装与错误映射测试
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增成片交付端到端测试，覆盖真实导出、ZIP 安全内容、Range/下载、幂等重导出、无损素材库导入与失败质检阻断
  - 新增 `docs/openmontage/evidence/T31/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T31 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T31 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm test -- src/client/app/videoStudio/deliveryPanelUi.test.tsx src/client/app/videoStudio/deliveryPanelModel.test.ts src/client/app/hostClient/openmontage.test.ts`
  - `pnpm exec vitest run src/host/openmontage/Delivery.test.ts src/host/storage/videoProjectRepository.test.ts --maxWorkers 4 --retry 0`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "renders, quality-checks, approves and gates compose reports through Host API" --maxWorkers 4 --retry 0`
  - `pnpm build`
  - `bash scripts/deploy.sh`（关闭 Harness 后部署并自校验，再启动验证）
  - 实机 Harness 页面验证（真实 MP4 播放/seek/继续播放、音频与封面预览、媒体 Range 与下载路由、ZIP 安全解包、重导出与重导入幂等、无损素材库引用与软删除恢复、待审批/质检失败/驳回/过期阻断、四视口 1280×774/768×774/600×774/390×844、44px 按钮与减少动画）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 客户端聚焦测试：`3 files / 21 tests passed`（交付 UI/模型与 Host 客户端）
  - 宿主聚焦测试：`2 files / 17 tests passed`（Delivery 与 videoProjectRepository）
  - Host API 交付 e2e 目标测试：`1 passed / 15 skipped`
  - `pnpm build`：退出码 0；Vite 4721 modules，CSS 176.24 kB、JS 约 9,511 kB；tsdown ESM 28 files 与 `lib/client.js`
  - `bash scripts/deploy.sh`：退出码 0（两次）；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过
  - 实机 Harness：虚构就绪项目显示“成片交付、预览与素材库”“已验证，可预览导出”，视频由 direct 自动切换同源 Blob 源后 `duration=28.752`、1080×1920、`seekable=[[0,28.752]]`，播放到 0.56 秒后暂停、seek 到 12 秒并继续播放到 12.855 秒无错误，音频同源 Blob 可播放/seek、封面与两条字幕线索真实渲染；媒体路由视频 200 1,815,638 字节、Range 206 `bytes 100-199/1815638`，音频 200 `audio/wav` 5,520,462 字节、字幕 200、封面 PNG 200；同源认证下载 4 项产物到临时目录并逐一核对大小/SHA-256/文件头与 DB/API 一致，ZIP `unzip -t` 通过且仅含 `manifest.json` 与封面/视频/字幕三项，无路径穿越或绝对路径；真实界面导出生成 4 项，重部署后再次导出提示“幂等命中：沿用既有 4 项导出记录，未生成重复文件。”且 ID/SHA/createdAt 不变；界面导入生成 4 项素材，逐项读取字节 SHA-256/大小与 `contentSha256` 一致且来源字段/标签/相对路径正确，软删除封面后再次导入恢复为同一组 4 个 ID 并提示“幂等命中：沿用既有素材库导入结果（4 项）。”；待审批、质检失败、已驳回、过期项目分别显示阻断状态、禁用导出/导入按钮并返回 409（`DELIVERY_APPROVAL_REQUIRED`/`DELIVERY_QC_FAILED`/`DELIVERY_REJECTED`/`DELIVERY_STALE`），质检失败/驳回/过期无媒体预览元素；四视口无横向溢出、窄屏网格单列与表格卡片化、按钮最小高度 44px、减少动画过渡近似 0
  - 清理与恢复：验收后已恢复验收前 SQLite 备份并删除注入的虚构项目/导出/素材、临时引擎夹具与临时脚本/下载文件；普通 Harness 启动成功，数据库迁移至 v24（`video_project_deliveries` 存在），仅保留原有 5 个项目、无夹具素材/导出，9222 端口关闭
  - 费用：全程零付费 API 调用；无真实远端任务；未发布、未 commit/push
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T31/COMMANDS.md`
- 费用与远端任务记录：无付费 API 调用；无真实远端任务；实机验收使用本机离线合成虚构夹具，验证后已全部删除并恢复备份
- 已知限制与后续事项：
  - 实机本地下载通过同源认证请求下载路由落盘并核对大小/SHA-256/Range 验证，未使用系统“另存为”对话框（CDP 下载行为设置在本机 Harness 未落盘）
  - 实机验收就绪成片使用临时离线合成虚构项目；真实生成流程与端到端 UI 回归由 T32 继续覆盖
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T32 — 原生 UI 实机回归

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T25–T31、T24（均已通过）
- 变更文件：
  - 修改 `src/host/openmontage/PipelineService.ts`：新增基于 `AsyncLocalStorage` 的能力探测共享作用域 `runWithSharedCapabilityRefresh`；作用域内 `getCapabilities` 复用一次 fresh capability probe 快照，作用域外 `refresh` 语义保持不变
  - 修改 `src/host/openmontage/Compose.ts`：`loadContext` 在共享能力刷新作用域内执行阶段校验与上下文加载，消除交付检查中多层 `assertStageAllowed` 反复探测 Python `tool_registry` 的耗时
  - 修改 `src/host/api/routes/openmontage.ts`：新增后台合成路由 `POST .project.compose?background=1` 与查询路由 `GET .project.compose.job`（202 accepted、重复请求复用已有任务、缺失任务 404）
  - 修改 `src/client/app/hostClient/openmontage.ts`、`src/client/app/hostClient/openmontage.test.ts`：新增后台 compose 启动、任务轮询与错误映射封装及测试
  - 修改 `src/client/app/videoStudio/PostProductionPanel.tsx`：生成成片改为启动真实后台任务并轮询状态、处理错误
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增 background compose 任务端到端测试（202、轮询 running→succeeded、201 response、compose 阶段 succeeded、缺失任务 404）
  - 修改 `src/host/openmontage/PipelineService.test.ts`：新增作用域内多次刷新仅探测一次、新作用域重新探测、作用域外刷新语义不变的测试
  - 修改 `src/host/openmontage/Delivery.test.ts`：新增安全 ZIP 解包到中文带空格目标目录并校验内容
  - 修改 `scripts/deploy.sh`：部署时把本机私有 bridge 位置写入运行目录指针，不写入仓库
  - 新增 `docs/openmontage/evidence/T32/COMMANDS.md`、9 张脱敏实机截图与 2 张成片真实抽帧
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T32 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T32 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `npx vitest run src/host/openmontage/Delivery.test.ts --reporter=dot`
  - `npx vitest run src/host/openmontage/PipelineService.test.ts src/host/openmontage/Delivery.test.ts src/host/openmontage/Edit.test.ts src/host/openmontage/ScenePlan.test.ts src/client/app/hostClient/openmontage.test.ts --reporter=dot`
  - `npx vitest run src/host/openmontage/PipelineService.test.ts --reporter=dot`
  - `npx vitest run --reporter=dot`
  - `bash scripts/deploy.sh`
  - 实机 Harness（CDP 驱动真实页面 `dsh-app://app/`）：新建→批准→生成→预览→导出→导入素材库完整流程；交付 API 性能复测；页面加载态、失败态与重试恢复；Tab 焦点与 Enter 触发；1280×774/768×774/600×774/390×844 响应式；减少动画；8 个主入口回归
  - 清理恢复后核验 SQLite 数据、普通启动 Harness 进程与 9222 端口
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - `Delivery.test.ts`：`1 file / 6 tests passed`，退出码 0（含中文目标路径 ZIP 解包断言）
  - 5 文件聚焦测试：`5 files / 44 tests passed`，退出码 0，耗时 86.48s
  - `PipelineService.test.ts` 单文件：`9 tests passed`，7.65s；`hostClient/openmontage.test.ts` 后台任务测试通过
  - 全量 Vitest：`137 passed | 1 skipped (138 files)`，`1233 passed | 2 skipped (1235 tests)`；退出码 1 仅因长时同步真实 Remotion 渲染测试（`Compose.test.ts` 约 210s）触发 Vitest worker `onTaskUpdate` 内部 RPC 超时 unhandled error，无业务断言失败（与 T30 已记录环境现象一致）
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 重编译与 `dsh-paipiange-0.5.3.tgz` 插件加载自校验通过
  - 真实 UI 首条视频（虚构项目，9:16/36 秒/30fps/zh-CN）：真实新建并配置 6 个虚构授权来源；研究→创意方案→剧本→分镜→素材→剪辑→合成全链路完成，项目 `revision=20`，`proposal`/`script`/`scene_plan`/`assets` 阶段 `approved`，`edit`/`compose` 阶段 `succeeded`；费用 8 项全部为本机工具（5 项 Windows SAPI、1 项 Mermaid、2 项 Pygments）`succeeded`，`confirmedMinor=0`、`unknownMinor=0`、`paidCalls=false`
  - 真实成片 r4（Remotion 渲染 + FFmpeg 质检通过）：MP4 `1080×1920`、`30fps`、`34.325s`、`h264/aac`、`10,482,477` 字节，`sha256=feeaa63f56e6…677d`；封面 PNG `720×1280`、`215,064` 字节；字幕 SRT `647` 字节、`9` 条中文线索；ZIP `10,701,415` 字节；交付面板显示“已验证，可预览导出 / 审批：无需审批 / 允许预览 / 允许导出与入库”与 `4/4` 产物验证，交付 API 单次约 `7.5–9.1s`（最终复测 `9,148ms`，修复前因重复能力探测累计 >90 秒超时）
  - 媒体预览与导出：真实视频 `duration=34.325333`、`readyState=4`、`buffered=0–34.325333`、`error=null`，静音播放 2.5 秒后 `currentTime=2.457`、`paused=false`，seek 到 `12.5s` 约 31ms；音频正常前进，封面加载 `720×1280`，字幕 9 条线索渲染正常；真实界面导出 4 项已验证产物、入库 4 项（3 个 `file` + 1 个 `image`），再次导出/导入均命中幂等并提示沿用既有 4 项，无重复记录
  - 加载态/失败态/键盘：刷新时全页显示“正在读取项目真实快照…”且右上角“刷新中…”禁用；CDP 阻断交付请求后显示 `role=alert` “操作未完成 / 无法连接到本地服务: Failed to fetch / 重试”，解除阻断后刷新恢复就绪；从“重新生成剪辑决策”按 Tab 可聚焦“刷新成片状态”（`:focus-visible=true`，焦点轮廓可见，尺寸 `124×44`），Enter 真实触发刷新并约 11.3s 恢复
  - 响应式与减少动画：1280×774、768×774、600×774、390×844 下文档/`.pa-root`/交付面板横向溢出均为 0，交付区按钮高度均 44px，无小于 44px 点击目标；`no-preference` 最大过渡 0.22s、最大动画 0s，`prefers-reduced-motion: reduce` 下过渡与动画最大时长约 `0.00001s`、运行中动画为空
  - 中文路径与回归：T02 已在真实中文/空格引擎路径渲染中文输出，本轮新增中文目标路径 ZIP 解包断言通过，实机中文项目标题/来源/字幕/画面正常展示导出播放；首页、公众号工坊、手绘漫画、专属童话书、Muse 创作、爆款文章、作品与素材、AI 视频工坊 8 个入口全部可点击并渲染，`errors=[]`、`alerts=[]`、`overflowX=0`（Muse 页面显示既有本机 `ECONNREFUSED` 探测失败状态，未发起付费调用）
  - 清理与恢复：关闭调试 Harness 后恢复验收前 SQLite 备份，并删除其中更早的 T30 虚构残留（`t30-cost-ui-demo-1`：1 项目、1 artifact、5 费用流水），回到预 T32 基线 5 个既有虚构项目、130 项素材（`user_version=23`）；删除 T32 的 3 个项目目录、导出目录、4 个入库素材文件、全部临时 `t32-*` 文件与 `om-deliv-trace.log` 及本次备份；普通方式启动 Harness 后自动迁移至 v24，`video_project_deliveries` 存在且为 0 行、`integrity_check=ok`、5 个项目/130 项素材无 T30/T32 记录；进程不含调试参数且 9222 端口关闭
  - 费用：全程零付费 API 调用；无真实远端生成任务；未发布、未 commit/push
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T32/COMMANDS.md`
  - `docs/openmontage/evidence/T32/edit-compose-r4-1280.png`、`delivery-ready-1280.png`、`delivery-exported-1280.png`、`delivery-library-1280.png`、`delivery-loading-1280.png`、`delivery-failure-1280.png`、`delivery-768.png`、`delivery-600.png`、`delivery-390.png`
  - `docs/openmontage/evidence/T32/frames/rendered-frame-01-hook.jpg`、`frames/rendered-frame-04-climax.jpg`
- 费用与远端任务记录：无付费 API 调用；无真实远端任务；仅使用本机 Harness、Host SQLite、本机 Windows SAPI、Mermaid、Pygments、Remotion 与 FFmpeg
- 已知限制与后续事项：
  - CDP 阻断交付请求时 Chromium 约 262 秒才返回 `Failed to fetch`（浏览器阻塞网络请求行为）；应用在失败返回后正确显示可重试错误，解除阻断刷新后恢复就绪
  - 全量 Vitest 退出码 1 为长时同步 Remotion 渲染测试导致的 Vitest worker 内部 RPC 超时 unhandled error，无业务测试失败；聚焦 5 文件组合干净通过（退出码 0）
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T33 — Muse2API 图像 provider

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T05、T14、T21（均已通过）
- 变更文件：
  - 新增 `src/host/openmontage/MuseImageCapabilityProbe.ts`：Muse2API 图片后端发现与 `image_selector` 能力覆盖；只用不计费 `GET /models` 核验模型，禁用/失败回退基础快照，不泄露密钥
  - 新增 `src/host/openmontage/MuseImageAssetToolRunner.ts`：`image_selector` 图片运行器，复用 `MuseTaskService.runImageItem` 的幂等、并发闸门、轮询与下载；将素材库图片映射为项目 PNG，输出 provider/model/远端任务/耗时/阶段轨迹/未知费用元数据与来源标签
  - 修改 `src/host/openmontage/AssetTools.ts`：新增 `writeMappedPng` 与 PNG 读取/画布归一化，支持 WebP/JPEG 转 PNG 与目标画布适配
  - 修改 `src/host/muse/MuseTaskService.ts`：图片任务支持素材标签与来源元数据；检查点复用返回 `reused` 与耗时
  - 修改 `src/host/openmontage/Asset.ts`：记录 `networkUsed`/`paidCalls`/`costStatus`/`unknownCostAssetIds`、素材明细 `runnerMetadata`，审批保留未知费用与来源；生成/回放/审批/失败事件透传网络与付费标记
  - 修改 `src/host/openmontage/Proposal.ts`：Muse2API provider 报价标记费用未知且不得视为 `$0`
  - 修改 `src/host/index.ts`：默认能力探测包装 `MuseImageCapabilityProbe`，默认素材运行器接入 `MuseImageAssetToolRunner`
  - 新增 `src/host/openmontage/MuseImageCapabilityProbe.test.ts`、`MuseImageAssetToolRunner.test.ts`；修改 `src/host/openmontage/Asset.fixtures.ts`、`Asset.test.ts`、`Proposal.test.ts`
  - 新增 `docs/openmontage/evidence/T33/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T33 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T33 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `npx vitest run src/host/openmontage/MuseImageCapabilityProbe.test.ts src/host/openmontage/MuseImageAssetToolRunner.test.ts src/host/openmontage/Asset.test.ts src/host/openmontage/Proposal.test.ts --maxWorkers 4 --retry 0 --reporter=dot`
  - 真实 Muse2API 验收（临时验收测试，运行后已删除）：真实引擎探测 + `AssetService.generate` + 回放 + 审批，主流程真实调用 Muse2API 图片任务
  - `pnpm build`
  - `bash scripts/deploy.sh`（实现完成后、真实验收前执行）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 聚焦测试：4 files / 33 tests passed，退出码 0
  - 真实能力探测：`image_selector=muse2api:backend-10`、`tts_selector=windows-sapi`，其余真实工具能力保持；仅调用不计费 `GET /models`
  - 真实图片生成：`provider=muse2api:backend-10`、`model=muse-image`、远端任务 `task_472063aa1eb744ba9ab4`，阶段 `submitting(0ms)→submitted(8ms)→polling(8ms)→downloading(24118ms)→saved(24131ms)`，图片耗时 `24131ms`，素材阶段耗时 `62081ms`；输出 PNG `720x1280`、`2,122,549` 字节、SHA-256 `8ae689d6630364aca68cb2d31cbee4c6b5cb2c52de10480169eb43a02871c14b`，通过真实 `asset_manifest.schema.json` 校验（schema SHA-256 前缀 `61d54b22d18f`）
  - 素材库回存：原始 WebP `819,166` 字节、SHA-256 `5d360af1c99b994920b9836a7413f6959bfad3681b8d8528bf2cc257495e4de0`，标签 `openmontage/muse2api/image_selector`，来源 `openmontage` 与项目/修订/交付物引用正确；清单不含后端密钥
  - 费用记录：`cost_usd=0`、`runnerMetadata.costStatus=unknown`、清单 `costStatus=partial_unknown`、`unknownCostAssetIds=["image-scene-1-1"]`、`networkUsed=true`、`paidCalls=true`，注明真实费用未知且不得视为 `$0`
  - 缓存回放与审批：回放耗时 `31974ms`、`cachedHits=6`、`generatedCount=0`、远端任务表保持 5（基线 4 + 1，回放 0 新增）；审批生成修订 `r3`（产物哈希前缀 `b3327972c7c4`），审批与回读均保留 `networkUsed/paidCalls/partial_unknown/unknownCostAssetIds` 与原 runner 元数据
  - `pnpm build`：退出码 0（ESM 28 files、`lib/client.js`）
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过
  - 清理恢复：临时验收目录与 SQLite 副本已删除；运行期库仍为 5 项目、130 素材、4 条 Muse 任务记录，`integrity_check=ok`、`user_version=24`
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T33/COMMANDS.md`
- 费用与远端任务记录：验收期间共 5 次真实 Muse2API 图片生成请求（前 4 次因临时验收脚本自身断言失败，均为单并发；第 5 次完整通过），回放与审批 0 新增远端任务；真实费用协议未返回，记为未知状态
- 已知限制与后续事项：
  - Muse2API 当前协议不返回价格/用量，无法确认真实花费；已全程标记未知并禁止按 `$0` 计入
  - 项目输出为 PNG、素材库保留原始 WebP；原始库文件与项目文件大小/SHA 分别核对
  - T34（Muse2API 视频异步 provider）尚未开始
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T34 — Muse2API 视频异步 provider

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T33（已通过）
- 变更文件：
  - 新增 `src/host/openmontage/MuseVideoCapabilityProbe.ts`：Muse2API 视频后端发现与 `video_selector` 覆盖；不计费 `GET /models` 核验模型，写入 `cancelSupported: false` 与取消说明，并追加运行时警告；失败/禁用/无模型回退基础快照，不泄露密钥
  - 新增 `src/host/openmontage/MuseVideoAssetToolRunner.ts`：`video_selector` 视频运行器，支持 `text_to_video` 与 data URL `image_to_video`；复用 `MuseTaskService.runVideoItem` 的检查点、轮询、下载与并发闸门；将 MP4 映射到项目 `assets/videos/` 并回存素材库，记录远端任务、阶段轨迹、未知费用与取消元数据
  - 修改 `src/host/muse/MuseTaskService.ts`：视频任务支持素材标签/来源/阶段回调，检查点复用返回 `reused` 与耗时，保存时写入素材库来源与标签
  - 修改 `src/host/openmontage/Asset.ts`：视频素材输入与输出目录映射、未知费用/网络/付费元数据，编辑时长校验
  - 修改 `src/host/openmontage/PipelineService.ts`：保留工具 `cancelSupported`/`cancelNote`
  - 修改 `src/client/app/hostClient/openmontage.ts`、`src/client/app/videoStudio/OpenMontageSettingsPanel.tsx`：显示视频工具取消不支持标记、取消说明与运行时警告
  - 修改 `src/host/index.ts`：默认能力探测加入 `MuseVideoCapabilityProbe`，默认素材运行器加入 `MuseVideoAssetToolRunner`
  - 新增 `src/host/openmontage/MuseVideoCapabilityProbe.test.ts`、`MuseVideoAssetToolRunner.test.ts`；修改 `src/client/app/videoStudio/openMontageSettingsUi.test.tsx`
  - 新增 `docs/openmontage/evidence/T34/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T34 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T34 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/MuseVideoCapabilityProbe.test.ts src/host/openmontage/MuseVideoAssetToolRunner.test.ts src/client/app/videoStudio/openMontageSettingsUi.test.tsx src/client/app/hostClient/openmontage.test.ts --maxWorkers 2 --retry 0 --reporter=dot`
  - 回归：`pnpm vitest run src/host/muse src/host/openmontage`
  - 真实 Muse2API 验收（临时验收测试，运行后已删除）：真实引擎探测 + 分镜修订 + 首次生成中断/续跑 + 审批 + 剪辑 + 真实 Remotion/FFmpeg 合成
  - `pnpm build`
  - `bash scripts/deploy.sh`（实现与验收完成后部署到本机 dsh）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 聚焦测试：4 files / 31 tests passed，退出码 0
  - 回归测试：29 files / 261 tests passed，1 skipped（既有跳过项），退出码 0
  - 真实能力探测：`video_selector=muse2api:backend-10`、`runtime=host-muse-gateway`、`cancelSupported=false`、取消说明与运行时警告明确；探测仅调用不计费 `GET /models`
  - 真实生成与中断续跑：仅 1 次 `POST /v1/videos`；中断后持久化任务阶段 `polling` 且保留 `remote_task_id`；续跑阶段轨迹 `polling(1ms)→downloading(12050ms)→saved(12073ms)`，`resumedExistingTask=true`、`reused=false`，代理计数 `POST /v1/videos:1`、`GET /v1/videos/{id}/content:1`
  - 真实视频产物：`video-scene-5-1`、`assets/videos/video-scene-5-1.mp4`、`3,910,407` 字节、SHA-256 `8a0dd1f6156e13de25954baa6c2d4b6d35c84f0376c8c5bbe199b0e92d23dcc4`、`720x1280`、`5s`、H.264；远端任务 `task_e527ef62e3764d769c41`；素材库原件字节/SHA 一致，标签 `openmontage/muse2api/video_selector`，来源与 `asset:video-scene-5-1` 正确，无密钥泄露
  - 费用记录：`runnerMetadata.costStatus=unknown`、清单 `costStatus=partial_unknown`、`unknownCostAssetIds=["video-scene-5-1"]`、`networkUsed=true`、`paidCalls=true`，注明不得视为 `$0`
  - 剪辑与成片：`EditService` 产出 `cutCount=6`、`narrationSegmentCount=5` 并引用视频素材；真实合成输出 `renders/render.r1.mp4`、`16,942,667` 字节、SHA-256 `32b4558695df8377d0fb107bda8ed87cf4a6e4113ee3a94205be007235007de4`、`33.728s`、`1080x1920`、`30fps`、H.264/AAC、`qcPassed=true`、`qcIssues=[]`、`finalReview.status=pass`
  - `pnpm build`：退出码 0（ESM 28 files、`lib/client.js`）
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；部署 `lib/client.js` SHA-256 与本地构建一致（`d21d6f3ebbed5627fd106bfea57a10c80ab60896cc81bbb3e4dc64580f58fe92`），dsh 已重启并确认进程运行
  - 清理恢复：临时验收文件/目录已删除；运行期库仍为 5 项目、130 素材、4 条 Muse 任务记录，`integrity_check=ok`、`user_version=24`
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T34/COMMANDS.md`
- 费用与远端任务记录：验收期间 1 次真实 Muse2API 视频生成 POST（单并发），远端任务 `task_e527ef62e3764d769c41`；中断后只查询原任务、零重复提交；真实费用协议未返回，记为未知状态
- 已知限制与后续事项：
  - Muse2API 当前协议不支持视频远端取消；取消本地等待不会取消远端任务，重跑继续查询原任务，已在能力、警告与设置面板明确显示
  - `image_to_video` 仅接受 data URL 参考图；`video_to_video` 未确认支持并保持拒绝
  - 请求时长为参考值，实际输出时长可能由服务端决定；费用状态保持未知
  - T35（现有 TTS 与语音 provider）尚未开始
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T35 — 现有 TTS 与语音 provider

- 状态：已通过
- 日期：2026-12-16
- 前置依赖：T34（已通过）
- 变更文件：
  - 新增 `src/host/openmontage/HostTtsProvider.ts`：Host TTS 能力探测、剧本时长实测与旁白素材运行器；复用 `CustomHttpTtsProvider` 与 Host 密钥，统一 voice/language/rate、WAV/MP3 校验与 MP3→WAV 转码、未知成本说明、远程外发授权闸门与错误脱敏；无可用配置时回退本机 SAPI
  - 修改 `src/host/openmontage/ScriptTts.ts`：测量请求支持 `voiceId`/`remoteConsent`；本机 SAPI 校验指定音色及语种并在不支持时禁用
  - 修改 `src/host/openmontage/Script.ts`：读取项目 `ttsVoiceId`/`ttsRemoteConsent`，缓存键纳入音色与外发标记，按实测来源记录 `networkUsed`
  - 修改 `src/host/openmontage/Asset.ts`：远程旁白素材需项目 `ttsRemoteConsent=true` 才可规划，透传 `remote_tts_consent` 与 `voice_id`
  - 修改 `src/host/openmontage/PipelineService.ts`：能力快照保留 `requiresConsent`
  - 修改 `src/host/storybook/StorybookNarrationService.ts`：导出 `targetLanguagesForScope`
  - 修改 `src/host/index.ts`：默认能力探测接入 `HostTtsCapabilityProbe`，默认剧本 TTS 测量器接入 `HostTtsNarrationMeasurer`，默认旁白素材运行器接入 `HostTtsAssetToolRunner`
  - 修改 `src/client/app/videoStudio/OpenMontageSettingsPanel.tsx`：工具状态展示外发授权标识（`ttsRemoteConsent`），不渲染密钥输入
  - 新增 `src/host/openmontage/HostTtsProvider.test.ts`（21 tests）；修改 `src/host/openmontage/Asset.test.ts`、`src/client/app/videoStudio/openMontageSettingsUi.test.tsx`
  - 新增 `docs/openmontage/evidence/T35/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T35 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T35 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/HostTtsProvider.test.ts src/host/openmontage/Asset.test.ts src/host/openmontage/Script.test.ts --maxWorkers 2 --retry 0 --reporter=dot`
  - `pnpm vitest run src/host/openmontage/HostTtsProvider.test.ts src/client/app/videoStudio/openMontageSettingsUi.test.tsx --maxWorkers 2 --retry 0 --reporter=dot`
  - 回归：`pnpm vitest run src/host/muse src/host/openmontage --maxWorkers 2 --retry 0 --reporter=dot`
  - 真实中文旁白验收（临时验收测试，运行后已删除）：真实 OpenMontage 引擎 + Host TTS 网关（SAPI 回退）+ 真实 FFmpeg/Remotion 全流程
  - `pnpm build`
  - `bash scripts/deploy.sh`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 聚焦测试：3 files / 43 tests passed，退出码 0；清理后复跑 2 files / 27 tests passed，退出码 0
  - 回归测试：30 files / 283 tests passed，1 skipped，无失败用例；重负载真实引擎用例期间出现 1 条 Vitest worker `onTaskUpdate` RPC 超时未处理错误使该次退出码为 1
  - 真实能力探测：无自定义 TTS 后端时保持 `tts_selector=windows-sapi`；真实中文 SAPI 旁白经 `HostTtsNarrationMeasurer`/`HostTtsAssetToolRunner` 生成 5 段 WAV 并进入 `asset_manifest`（素材总数 11，`format=wav`，`RIFF/WAVE` 头与 ffprobe 音频流真实有效，`networkUsed=false`、`paidCalls=false`）；不支持音色被拒绝并提示“该音色已禁用”
  - 时间对齐与成片：剪辑 `timingSource=ffprobe_measured`，5 段旁白时间轴时长与 ffprobe 实测误差 ≤1ms；8 条字幕 cue 按旁白段覆盖起点/终点且总跨度与音频误差 ≤1ms；混音 WAV 有效；真实 Remotion/FFmpeg 成片 `renders/render.r1.mp4`、`33.728s`、`1080x1920`、`qcPassed=true`、`finalReview.status=pass`、含 AAC 音频
  - 拒绝逻辑（本地 HTTP/FFmpeg 单测）：错误 MIME、未知格式、坏 WAV 头均被拒绝；禁用语种/音色在合成前拒绝且 POST 次数为 0；远程 TTS 缺 `ttsRemoteConsent` 时规划、runner、measurer 均零请求拒绝
  - `pnpm build`：退出码 0（ESM 28 files、`lib/client.js`）
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署 `lib/client.js` SHA-256 一致（`6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`）；dsh 进程运行中（5 个进程）
  - 清理恢复：临时验收测试与临时目录已删除；运行期数据库未修改
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T35/COMMANDS.md`
- 费用与远端任务记录：验收期间未调用付费 API、无远端 TTS 请求；自定义 HTTP TTS 成本保持未知，不得视为 `$0`
- 已知限制与后续事项：
  - 本机 VoxCPM2 自定义 HTTP TTS 服务验收时未启动，真实合成改用 Windows SAPI 回退链路；自定义 HTTP 协议路径由本地 HTTP 桩与 FFmpeg 单测覆盖
  - 远程 TTS 默认不在预检中探测，且必须有项目 `ttsRemoteConsent=true`
  - T36 已完成（见下节）
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

## T36 — LLM 后端与 Agent 适配（2026-12-16）

- 状态：已通过
- 目标：复用现有 textgen/providerRoute 与安全模型配置；验证结构化输出、工具调用、上下文限制、取消、重试；不能工具调用的模型仅支持对应文本步骤，不标为全自动 Agent；至少一条现有配置可完成真实阶段工具循环，或清晰使用已验证独立 runner；切换模型须重新预检并记录决策；token 使用可观测。
- 修改文件：
  - 新增 `src/host/openmontage/OpenMontageLlmAdapter.ts`：复用 `SettingsRepository.getTextGenConfig()` / `setTextGenConfig()` 与 Harness `LlmService`（`listProviders` / `listModels` / `prepareCall`），`providerRouteOf` 路由匹配；保守声明 `mode: 'text-only'`、`supportsToolCalling: false`、`agentic: false`、`stageCapability: 'text-step'`；`probe()` 预检路由与模型；配置变更触发重预检并写 `initial_probe` / `model_switch_reprobe` 决策记录（内存、JSONL、`llm.decision` 遥测）；`completeText()` 支持上下文超限零调用拒绝、系统/用户消息透传、取消（`LLM_CANCELLED` 不重试）、超时（`LLM_TIMEOUT` 可重试）、供应商可重试错误退避、错误脱敏、token 用量（含缓存）统计与 `llm.usage` 遥测/用量 JSONL；`completeJson()` 支持代码块/纯 JSON 解析、结构校验失败带修复上下文重试、耗尽抛 `LLM_STRUCTURED_OUTPUT_INVALID`；结构化脱敏避免 token 数字被文本正则误伤且不泄露密钥/Bearer/环境密钥值。
  - 新增 `src/host/openmontage/HarnessHeadlessAgentRunner.ts`：封装 T03 已验证的 Harness headless CLI 协议，支持 `--profile headless --json --permission-mode workspace-write --approval-policy never`、`--session-id` 续跑与 `--version` 真实探测；使用 `createIsolatedAgentLaunch` / `buildIsolatedAgentEnv` 隔离环境（无 shell、不继承 API Key，可用项目工作区 `.pa-agent` 或显式 `DSH_HOME`）；支持 `.asar` 归档内入口安全校验；NDJSON `session` / `tool_call` / `tool_result` / `status(step_end usage)` / `text` / `final` 转为脱敏 `BridgeEvent`；阶段工作区可配置只读参考输入暂存到 `.pa-agent/inputs/` 并拒绝符号链接/越界/超大文件；超时/取消使用 `terminateProcessTree` 终止进程树；仅在零工具调用失败时安全重试；阶段结束校验 `checkpoint_<stage>.json`（版本、项目、阶段、流水线、artifacts、completed/awaiting_approval、普通文件与真实路径边界），缺失/非法明确失败。
  - 修改 `src/host/index.ts`：新增 `openmontageAgentRunner` / `openmontageAgentExecutable` / `openmontageAgentEntry` / `openmontageAgentDshHome` / `openmontageLlm` 配置；默认阶段队列 runner 改为已配置的 `HarnessHeadlessAgentRunner`（默认取 Harness 安装资源内 headless 入口与隔离项目工作区，支持显式覆盖）；创建默认 `OpenMontageLlmAdapter`，决策/用量 JSONL 位于 `openmontage/llm-decisions.jsonl` 与 `openmontage/llm-usage.jsonl`；EngineManager 同步接收 Agent 可执行文件/入口覆盖。
  - 修改 `src/host/api/routes/shared.ts`：`ApiDeps` 增加 `openmontageLlm`。
  - 修改 `src/host/api/routes/generation.ts`：`PUT /api/paipiange.textgen.config` 保存模型配置后最佳努力调用 `openmontageLlm?.refreshIfConfigChanged()`，配置切换触发重预检与决策记录，且不影响配置保存本身。
  - 新增 `src/host/openmontage/OpenMontageLlmAdapter.test.ts`（7 tests）；新增 `src/host/openmontage/HarnessHeadlessAgentRunner.test.ts`（7 tests）
  - 新增 `docs/openmontage/evidence/T36/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T36 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T36 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/HarnessHeadlessAgentRunner.test.ts src/host/openmontage/OpenMontageLlmAdapter.test.ts --maxWorkers 2 --retry 0 --reporter=dot`
  - `pnpm vitest run src/host/openmontage/HarnessHeadlessAgentRunner.test.ts src/host/openmontage/OpenMontageLlmAdapter.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts src/host/openmontage/OpenMontageSecurity.test.ts --maxWorkers 2 --retry 0 --reporter=dot`
  - 回归：`pnpm vitest run src/host/muse src/host/openmontage --maxWorkers 2 --retry 0 --reporter=dot`
  - 隔离复跑：`pnpm vitest run src/host/openmontage/OpenMontageInstaller.test.ts -t "rejects a checksum mismatch" --maxWorkers 1 --retry 0 --reporter=verbose`
  - 真实验收（临时测试，运行后已删除）：真实安装 Harness headless CLI `--version` 探测
  - `pnpm build`
  - `bash scripts/deploy.sh`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 聚焦测试：2 files / 14 tests passed，退出码 0；安全与队列回归 4 files / 53 tests passed，退出码 0
  - 回归测试：31 files / 296 tests passed，1 skipped；1 个既有 `OpenMontageInstaller.test.ts > rejects a checksum mismatch, cleans staging, and allows a later clean reinstall` 在并行重负载下超时失败；隔离复跑 1 passed（14.4s），与 T36 改动无关
  - 真实 CLI 探测：本机实际安装 Harness 可执行文件 + `resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js`，普通 Node 环境下经 `.asar` 归档校验通过，返回 `{"available":true,"reason":"Harness headless CLI 0.3.0-rc.2 可用"}`，退出码 0；未传入任何用户路径或密钥入库
  - 真实阶段工具循环：沿用并引用 T03 已验证的真实 Harness headless CLI `research_brief` 阶段循环（8 次 read/write/glob 工具调用、schema 校验通过、越界写拒绝、超时/取消终止子进程）；T36 未重复付费模型阶段循环，新 runner 协议/事件/重试/取消超时/检查点/输入暂存由真实子进程 fake headless CLI 集成测试验证
  - `pnpm build`：退出码 0（ESM 28 files、`lib/client.js`）
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物 SHA-256 一致：`lib/index.js` 为 `abd16b48bd0d02018977c2cdfec134ce7cb544b33ef8db8ba0d1fa298fb6ff1c`，`lib/client.js` 为 `6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`；已重启本机 dsh 并确认 5 个进程运行中
  - 清理恢复：临时验收测试与临时目录已删除；运行期数据库未修改
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T36/COMMANDS.md`
- 费用与远端任务记录：验收期间未调用付费 LLM/API，未发起远端模型请求；真实 Harness CLI 探测仅执行本地 `--version`
- 已知限制与后续事项：
  - Harness `LlmService` 无工具调用接口：文本适配器仅服务有界文本/结构化步骤，不是全自动阶段 Agent；完整阶段工具循环由独立 headless Agent runner 承担
  - headless runner 默认使用隔离无凭据环境；要完成真实模型阶段工具循环需显式配置带模型配置的独立 `DSH_HOME`（`openmontageAgentDshHome`），不会自动借用用户主目录凭据
  - 上下文上限当前以本地估算 `maxContextTokens`（默认 16000）作为前置保护
  - 模型切换重预检目前由 `PUT /api/paipiange.textgen.config` 路由触发并写决策记录；其他入口直接写配置后需调用 `refreshIfConfigChanged()`（`completeText()` 步骤前也会检测变化强制刷新）
  - T37 随后已完成（见下节）
  - 未做 git commit / push
- Commit：未提交（工作区保留变更）

---

## T37 — ComfyUI 图片/视频与资源调度（2026-12-16）

- 状态：已通过
- 目标：复用已配置 workflow、节点映射、串行资源锁；执行前检查 GPU/模型/节点、输出格式、超时；仅允许已配置 workflow，不上传未经授权私有素材。
- 修改文件：
  - 新增 `src/host/openmontage/ComfyUiWorkflowSupport.ts`：ComfyUI 后端解析（含旧版单 ComfyUI 配置回退）、`comfyui:<backendId>:<workflowId>` provider 编解码、已启用且已验证工作流过滤、`/system_stats` GPU 检测、`/object_info` 节点与模型目录检查（兼容 COMBO 新旧格式）、明确中文缺失提示（未连接/无 GPU/缺节点/缺模型/未配置工作流）。
  - 新增 `src/host/openmontage/ComfyUiCapabilityProbe.ts`：在已有能力探测结果上叠加已配置的 ComfyUI image/video workflow provider；探测失败只增加运行时警告，不覆盖/不破坏已有 Muse 云端路线；标记 video_selector 不支持安全取消并给出说明。
  - 新增 `src/host/openmontage/ComfyUiAssetToolRunner.ts`：`ComfyUiResourceScheduler` 按服务器 URL 串行 FIFO 调度（资源锁/排队可取消）；仅接受配置且启用的 image/video 工作流；提交前实时复检 GPU/节点/模型；拒绝未经授权私有参考输入且不调用 `/upload/image`；图片输出校验 PNG/JPEG/WebP 并映射 PNG，视频支持直接 MP4 或同格式帧序列经真实 FFmpeg 合成；校验输出容器/时长/尺寸；超时不重复提交、取消不中断远端队列但明确说明；本地零成本与 provenance 元数据。
  - 修改 `src/shared/comic/types.ts`、`src/host/imagegen/ComfyUIProvider.ts`、`src/host/comicgen/ComicGenService.ts`：支持工作流映射 `outputKind`/`fps` 与 `frameCount`/`fps` 输入映射；保存/重载工作流时保留这些字段并校验合法性；兼容既有映射。
  - 修改 `src/host/openmontage/AssetTools.ts`、`Asset.ts`、`MuseImageAssetToolRunner.ts`、`MuseVideoAssetToolRunner.ts`：runner 路由感知 provider，避免 Muse/ComfyUI runner 抢单，云端路线与本地路线可并存选择。
  - 修改 `src/host/index.ts`：能力探测链加入 `ComfyUiCapabilityProbe`，资产运行器组合加入 `ComfyUiAssetToolRunner` + `ComfyUiResourceScheduler`。
  - 修改 `src/host/muse/MuseMediaService.ts`：修复 MP4 `stts` 帧率解析使用 `mdhd` 媒体 timescale（真实 24fps 输出不再误报为约 1.95fps），保留缺少 `mdhd` 时的毫秒回退。
  - 新增 `src/host/openmontage/ComfyUiCapabilityProbe.test.ts`（7 tests）、`src/host/openmontage/ComfyUiAssetToolRunner.test.ts`（11 tests）；修改 `src/host/comicgen/ComicGenService.test.ts`、`src/host/muse/MuseMediaService.test.ts` 覆盖映射持久化与真实 MP4 时间刻度解析。
  - 新增 `docs/openmontage/evidence/T37/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T37 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T37 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/ComfyUiCapabilityProbe.test.ts src/host/openmontage/ComfyUiAssetToolRunner.test.ts --maxWorkers 2 --retry 0 --reporter=dot`
  - `pnpm vitest run src/host/comicgen/ComicGenService.test.ts -t "persists outputKind" --maxWorkers 1 --retry 0 --reporter=verbose`
  - `pnpm vitest run src/host/muse/MuseMediaService.test.ts src/host/openmontage/ComfyUiAssetToolRunner.test.ts src/host/openmontage/ComfyUiCapabilityProbe.test.ts --maxWorkers 2 --retry 0 --reporter=dot`
  - 回归：`pnpm vitest run src/host/openmontage src/host/muse src/host/comicgen src/host/imagegen --maxWorkers 2 --retry 0 --reporter=dot`
  - 真实本机 ComfyUI 验收（临时测试，运行后已删除）：真实 `/system_stats` + `/object_info` 探测、真实可用/缺模型工作流提示、真实 H3 文生视频生成、ffprobe 与 FFmpeg 成片拼接
  - `pnpm build`
  - `bash scripts/deploy.sh`
  - `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/restart-dsh.ps1`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 聚焦测试：ComfyUI 2 files / 18 tests passed；映射持久化 1 passed；含媒体探测共 3 files / 33 tests passed，退出码均为 0
  - 回归测试：41 files / 408 tests passed，1 skipped，无失败用例，退出码 0（耗时约 452s）
  - 真实本机 ComfyUI 探测：RTX 4080 SUPER 16GB / 32GB RAM；可用工作流返回 `video_selector.available=true`、`runtime=host-comfyui-gateway`、`cancelSupported=false` 并附取消说明；将工作流模型改为 `missing-model.safetensors` 后明确提示 `缺少模型：missing-model.safetensors（节点 2 UNETLoader.unet_name）`，不提交生成请求
  - 真实生成：配置 H3 Lite 本机工作流（ClipProjLoader 针对本机内存压力使用 `device=cpu`、`mode=dynamic`，ComfyUI 启动使用 `--fast-disk`）生成 640×352、124 帧、24fps 视频；输出 `assets/h3-real-t37.mp4`，461,972 bytes，ffprobe 校验 `h264 640x352 + aac`、时长 5.167s；runner 元数据 `fps=24`、`frameCount=124`、`costUsd=0`、`networkUsed=false`、`costStatus=local-zero`；生成文件经真实 FFmpeg concat 进入 `final-with-real-clip.mp4`（h264+aac，5.199s）验证可进入成片合成
  - 真实故障提示：本机 16GB 显存/32GB 内存下默认工作流配置曾出现 `hostbuf_file_reader_read failed`/`HostBuffer.read_file_slice failed`，runner 明确返回显存或系统虚拟内存不足提示且可重试；未伪造成功结果
  - `pnpm build`：退出码 0（ESM 28 files、`lib/client.js`）
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署 `lib/index.js` SHA-256 一致（`15f53fe0733e35d9dd860ead626ecb76c2268b1d7ea1111c574614ead26d43cd`），`lib/client.js` 一致（`6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`）；已重启本机 dsh 并确认 5 个进程运行中
  - 清理恢复：临时验收测试、临时项目目录与验收用 ComfyUI 进程已停止/删除；运行期数据库未修改
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T37/COMMANDS.md`
- 费用与远端任务记录：验收期间未调用付费 API，无远端生成请求；真实 ComfyUI 为本机免费推理，成本 `$0`
- 已知限制与后续事项：
  - 当前 ComfyUI runner 不支持上传授权素材做图生图/图生视频，检测到私有参考输入会在任何 HTTP 调用前拒绝；带参考图能力留待后续按授权契约扩展
  - 本机 H3 模型对 16GB 显存与系统内存压力敏感；需按本机环境使用 ClipProj CPU/dynamic 配置及 ComfyUI `--fast-disk`，否则会明确报内存不足
  - 提交 ComfyUI 任务后无法安全取消远端队列推理，取消仅停止本地等待并说明限制
  - T38（统一 provider 成本与素材契约）是下一可执行任务
  - 未做 git push，未发布正式版本
- Commit：已提交到本地 Git（T01–T37 整体提交；未 push）

---

## T38 — 统一 provider 成本与素材契约（2026-12-16）

- 状态：已通过
- 目标：统一 operation ID、计费授权、缓存语义、远端状态、输出 MIME/hash/尺寸、许可元数据；处理未知账单与密钥撤销，禁止静默换供应商；未知价格不按 `$0` 计。
- 修改文件：
  - 新增 `src/host/openmontage/ProviderContract.ts`：统一 operation ID（项目/阶段/stage revision/asset ID/provider/规范化输入 hash，先剔除密钥字段，不含密钥）、成本归类（`known`/`local-zero`/`unknown`，未知价格/非有限数值/远端任务未确认不记 `$0`）、输出 MIME/格式映射、输出契约校验（format/MIME/SHA-256/size/分辨率/时长/许可状态）、错误契约（`billingUncertain`/`remoteJobId`/`authRevoked` 一律不可自动重试）。
  - 修改 `src/host/openmontage/Asset.ts`：素材 operation ID 改用统一构造；缓存/清单记录 `mimeType`、`licenseStatus`、`costStatus`、`remoteJobId`；网络中断/未知成本失败记为 `unknown` 并保留 `remoteJobId`，不再按失败零元处理；成本未知的成功素材仍产出本地清单（`partial_unknown`）但阻止重试与审批；`generate`/`regenerateScene`/审批上下文前置拦截未对账费用（`ASSET_COST_RECONCILIATION_REQUIRED`，调用任何工具前失败）；输出契约不符时记失败且不入成功账；auth revoked 不切换 provider、不记未知费用；生成统计加入本机零成本/远端未知 TTS。
  - 修改 `src/host/openmontage/AssetTools.ts`：`AssetToolError` 增加 `billingUncertain`/`remoteJobId`/`authRevoked` 选项；`LocalSapiAssetToolRunner` 与 `BridgeAssetToolRunner` 返回真实 `format`/`mimeType`/`sha256`/`sizeBytes` 与成本/许可/网络元数据。
  - 修改 `src/host/openmontage/HostTtsProvider.ts`、`src/host/storybook/StorybookNarrationService.ts`：`HostTtsError` 增加 `authRevoked`/`billingUncertain`；401/403 凭据撤销不可重试；非本地网络超时/不可达视为计费不确定不可重试；本机/回环自定义 HTTP TTS 为 `local-zero`、`networkUsed: false`、许可 `declared`，远端 TTS 为未知成本、许可 `not_declared`；结果带真实 `mimeType`/`sha256`/`sizeBytes`；区分 TTS 超时与不可达错误码。
  - 修改 `src/host/openmontage/MuseImageAssetToolRunner.ts`、`MuseVideoAssetToolRunner.ts`、`src/host/muse/MuseTaskService.ts`：图片/视频结果返回真实 MIME/hash/size 与 `licenseStatus: 'not_declared'`；`muse_auth`/401/403 归一化为 `authRevoked` 且不可重试；提交中断/远端状态未知/带远端任务 ID 的队列错误归一化为 `billingUncertain` + `remoteJobId` 且不可重试。
  - 修改 `src/host/openmontage/ComfyUiAssetToolRunner.ts`：结果带真实 MIME/hash/size 与 `licenseStatus: 'not_declared'`，保持 `local-zero`。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/client/app/hostClient/openmontage.ts`：新增认证路由 `POST /api/paipiange.openmontage.project.cost.reconcile` 与客户端 `reconcileOpenMontageCost`，仅允许 `unknown`/`submitted` 费用按 `actualMinor` 对账为 `reconciled`，校验项目归属、revision、非负整数金额，幂等回放返回 `duplicate: true`，无剩余未对账费用时将项目从 `needs_reconciliation` 恢复为 `paused` 并写事件。
  - 新增 `src/host/openmontage/ProviderContract.test.ts`（10 tests）；修改 `src/host/openmontage/Asset.test.ts`、`HostApi.e2e.test.ts`、`HostTtsProvider.test.ts`、`MuseImageAssetToolRunner.test.ts`、`MuseVideoAssetToolRunner.test.ts`、`ComfyUiAssetToolRunner.test.ts` 覆盖输出契约、未知成本、凭据撤销、网络中断无重复请求与人工对账接口。
  - 新增 `docs/openmontage/evidence/T38/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T38 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T38 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm exec vitest run src/host/openmontage/ProviderContract.test.ts`
  - `pnpm exec vitest run src/host/openmontage/MuseImageAssetToolRunner.test.ts src/host/openmontage/MuseVideoAssetToolRunner.test.ts src/host/openmontage/ComfyUiAssetToolRunner.test.ts`
  - `pnpm exec vitest run src/host/openmontage/Asset.test.ts -t "generates a real local asset manifest"`
  - `pnpm exec vitest run src/host/openmontage`（回归）
  - `pnpm exec vitest run src/host/muse src/host/comicgen src/host/imagegen src/host/storybook`
  - `pnpm exec vitest run src/host/openmontage src/host/muse src/host/comicgen src/host/imagegen src/host/storybook --maxWorkers 2 --retry 0 --reporter=dot`
  - `pnpm build`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 聚焦测试：`ProviderContract.test.ts` 10 tests passed；Muse/ComfyUI 3 files / 26 tests passed；资产契约/对账测试通过
  - 真实本机 P0 provider 验收：`Asset.test.ts > generates a real local asset manifest with real upstream schema, real Pillow diagram and real SAPI narration` 1 passed（31.3s），真实 OpenMontage bridge 生成真实 Pillow 流程图 PNG、真实本机 Windows SAPI 合成 RIFF/WAV 旁白并进入 `asset_manifest`；`networkUsed=false`、`paidCalls=false`、`totalCostUsd=0`，真实哈希（64 位十六进制）、PNG 魔数/尺寸、WAV 头与时长断言全部通过；未调用付费 API
  - 回归测试：`src/host/openmontage` 32 files passed / 1 skipped，289 tests passed / 1 skipped；`src/host/muse src/host/comicgen src/host/imagegen src/host/storybook` 14 files / 170 tests passed，退出码 0
  - 稳定复跑（`--maxWorkers 2 --retry 0`）：46 files passed / 1 skipped，459 tests passed / 1 skipped，耗时约 573s，退出码 0；期间出现 1 次既有 vitest worker 通信 `Timeout calling "onTaskUpdate"` 告警，无用例失败
  - `pnpm build`：退出码 0（Vite 构建成功，tsdown ESM 28 files、`lib/client.js`）
  - 部署：`bash scripts/deploy.sh` 退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物 SHA-256 一致（`lib/index.js` 为 `774ca56c1c40f64bf499d1eb504bd125d34cfe07984c1a27c40bc7c39afa5d8b`，`lib/client.js` 为 `6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`）；`restart-dsh.ps1` 通过桌面快捷方式未在 40s 内拉起，随后按快捷方式目标路径与工作目录直接启动成功，确认 5 个 dsh 进程运行中
- 真实产物/截图/报告相对路径：
  - `docs/openmontage/evidence/T38/COMMANDS.md`
- 费用与远端任务记录：验收期间未调用付费 API、未发起远端生成请求；故障场景全部由本地回环 mock HTTP 服务协议级模拟；真实本机 provider 为本机零费用推理/系统语音
- 已知限制与后续事项：
  - 人工对账目前完成 API/服务/客户端最小闭环，专门的前端对账操作界面留待后续 UI 任务
  - 远端 Muse 图像/视频的付费真实 provider 未在 T38 发起付费生成；其网络中断、鉴权撤销与契约由本地协议级 mock 服务覆盖
  - 下一可执行任务：T39（统一作品导入契约）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T01–T38 提交链；未 push）

---

## T39 — 统一作品导入契约（2026-12-17）

- 状态：已通过
- 目标：定义 sourceType/sourceId/sourceRevision、素材引用、文本与许可快照；来源作品变化不覆盖既有视频；导入不自动生成、不自动扣费。
- 修改文件：
  - 新增 `src/shared/openmontage/import.ts`：统一定义来源类型（`gzh`/`comic`/`storybook`/`hotspot`/`github`）、来源状态、导入保留策略、素材引用/文本/许可快照、导入摘要与详情、导入与来源状态同步输入输出类型。
  - 新增 `src/host/openmontage/ProjectImport.ts`：严格规范化来源输入（字段白名单、长度、时间、语言、素材 ref 唯一、SHA-256、字节数、许可声明与状态），计算稳定键排序 JSON 的 `snapshotHash`（不含来源状态）；`buildProjectImportSummary`/`buildProjectImportDetail` 生成来源引用状态、缺失素材列表与中文警告；`redactImportStrings` 脱敏但不截断长正文。
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v25 `openmontage-unified-project-import`，创建 `video_project_import_snapshots`（来源+版本+hash 唯一、JSON 校验、不可变触发器仅允许同步 `source_status`/`updated_at`）与 `video_project_imports`（项目绑定、保留策略、按来源唯一的 `import_version`）。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增 `ensureImportSnapshot`、`createProjectImportLink`、`getProjectImport`、`findLatestProjectImport`、`setImportSourceStatus`、`assetReferenceAvailability`。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`：新增 `importProject`（仅创建草稿项目，不创建阶段/产物/费用/运行/任务，显式 `paidCalls: false`；幂等 key 重放 `duplicate: true`、冲突 `IDEMPOTENCY_CONFLICT`；同来源同版本冲突 `IMPORT_VERSION_EXISTS`、`newVersion: true` 或新 revision 显式新版本且旧项目不变；`retain_snapshot` 保留已删除来源快照与警告，`require_source` 拒绝并返回 `SOURCE_REFERENCE_MISSING`）、`getProjectImport`（非导入项目 404 `PROJECT_IMPORT_NOT_FOUND`）与 `syncImportSourceStatus`；项目快照 `buildOpenMontageSnapshot` 附加 `import` 摘要。
  - 修改 `src/host/api/routes/openmontage.ts`：新增认证路由 `GET/POST /api/paipiange.openmontage.project.import` 与 `POST /api/paipiange.openmontage.import.source-status`。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增导入、导入详情与来源状态同步客户端封装及类型，`OpenMontageSnapshot` 增加可选 `import` 摘要。
  - 新增 `src/host/openmontage/ProjectImport.test.ts`（6 tests）；修改 `src/host/openmontage/HostApi.e2e.test.ts` 新增 T39 端到端验收用例。
  - 新增 `docs/openmontage/evidence/T39/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T39 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T39 复选框 `[ ]` 改为 `[x]`
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm exec vitest run src/host/openmontage/ProjectImport.test.ts`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "imports sources with immutable snapshots"`
  - `pnpm exec vitest run src/host/openmontage/ProjectImport.test.ts src/host/openmontage/HostApi.e2e.test.ts src/host/storage/videoProjectRepository.test.ts src/host/storage/storage.test.ts`
  - `pnpm build`
  - `bash scripts/deploy.sh`
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误
  - 集中契约测试：1 file / 6 tests passed，退出码 0
  - Host API 端到端验收：1 passed，退出码 0；覆盖同来源同幂等 key 仅创建一次、显式新版本、来源 revision 变化不覆盖旧视频、导入零阶段/零费用/零任务、非法输入与敏感字段拒绝、非导入项目 404、来源删除状态同步保留快照与警告、`retain_snapshot`/`require_source` 策略、缺失素材引用提示且正文/许可仍完整返回
  - 回归测试：4 files / 45 tests passed，退出码 0（HostApi 18 tests 全通过，约 114s）
  - `pnpm build`：退出码 0（Vite 预览构建与 tsdown 插件构建成功）
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物 SHA-256 一致（`lib/index.js` 为 `44505c36927f99417a0ebae21673a09da72f881e41b71185032829fc1b9cc335`，`lib/client.js` 为 `6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`）；`restart-dsh.ps1` 未在 40s 内拉起，随后直接启动主程序成功，复查 5 个 dsh 进程运行中
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T39/COMMANDS.md`
- 费用与远端任务记录：验收全程本地 SQLite 与本地回环路由，未调用付费 API、未发起远端任务；导入显式 `paidCalls: false`
- 已知限制与后续事项：
  - 各工坊一键导入 UI 在 T40–T44 实现；客户端封装已导出，但当前无 UI 引用，打包时被树摇省略
  - 来源删除状态由调用方通过 Host 路由同步，暂无后台自动轮询
  - 下一可执行任务：T40（公众号文章一键转视频）
  - 未做 git push，未发布正式版本
- Commit：已提交到本地 Git（`ffa5a61`；未 push）

---

## T40 — 公众号文章一键转视频（2026-12-17）

- 状态：已通过
- 目标：读取现有 gzh 已审核版本、标题/正文/真实配图/来源，提取口播、分镜与事实引用；从工坊新增“生成视频”；真实文章导入 → 生成新视频草稿 → 审核 → 真实 30–60 秒 MP4；未审核稿明确提示；不修改原文、不自动发微信。
- 修改文件：
  - 新增 `src/shared/openmontage/gzhImport.ts`：公众号文章口播、分镜、配图、事实、来源、提醒与导入详情/结果共享类型。
  - 新增 `src/host/openmontage/GzhVideoImport.ts`：已审核定稿校验与明确原因、离线口播/分镜/事实/来源提取、图片快照状态（`present`/`missing`/`snapshot_only`）、来源派生研究与中文提醒，`paidCalls: false`。
  - 修改 `src/host/storage/migrations.ts`：迁移 v26 新建不可变 `video_project_gzh_imports` 表与触发器。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增 `saveProjectGzhImport`、`getProjectGzhImport`。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`：新增 `importGzhProject`（仅创建草稿、零阶段/产物/费用/运行/任务、幂等与显式新版本、默认 9:16/36 秒/30fps/CNY 100 预算需审批）与 `getGzhImport`。
  - 修改 `src/host/api/routes/openmontage.ts`：新增认证路由 `GET/POST /api/paipiange.openmontage.gzh.import` 及错误映射。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增 `importOpenMontageGzhProject`、`getOpenMontageGzhImport` 与类型导出。
  - 新增 `src/client/app/gzhStudio/gzhVideoImportModel.ts`：生成视频资格与禁用原因判断。
  - 修改 `src/client/app/gzhStudio/GzhWorkspace.tsx`、`GzhStudioPage.tsx`、`gzhStudio.css`：交付区新增「生成视频」卡片、禁用原因提示、幂等导入与跳转。
  - 新增 `src/client/app/videoStudio/GzhImportReviewPanel.tsx`、`gzhImportReview.css`：视频项目详情展示公众号导入提取记录（口播/分镜/配图许可/事实/来源/提醒/零付费说明/加载/错误重试/404 提示），容器查询与减少动画降级。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：接入提取记录面板与跳转目标项目自动打开。
  - 修改 `src/client/app/PaipiangeRoot.tsx`：公众号工坊生成视频后切换到视频工坊并打开新项目。
  - 新增 `src/host/openmontage/GzhVideoImport.test.ts`、`src/client/app/gzhStudio/gzhVideoImportModel.test.ts`、`src/client/app/videoStudio/gzhImportReviewUi.test.tsx`；修改 `HostApi.e2e.test.ts`、`Workflow.e2e.test.ts` 增加 T40 验收用例。
  - 新增 `docs/openmontage/evidence/T40/COMMANDS.md`、`IMPLEMENTATION.md` 勾选 T40、`docs/openmontage/PROGRESS.md` 更新总览与追加 T40。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm exec vitest run src/host/openmontage/GzhVideoImport.test.ts`
  - `pnpm exec vitest run src/client/app/gzhStudio/gzhVideoImportModel.test.ts src/client/app/videoStudio/gzhImportReviewUi.test.tsx src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/projectReviewUi.test.tsx src/host/openmontage/GzhVideoImport.test.ts`
  - `pnpm exec vitest run src/client/app/videoStudio src/client/app/gzhStudio src/host/storage/videoProjectRepository.test.ts src/host/storage/storage.test.ts`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts`
  - `pnpm exec vitest run src/host/openmontage/Workflow.e2e.test.ts -t "imports a real approved gzh article, runs the real workflow and renders a 30-60 second MP4"`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0，无类型错误。
  - 提取单元测试：6 tests passed；UI 聚焦测试：5 files / 20 tests passed；UI 与存储回归：20 files / 100 tests passed。
  - `HostApi.e2e.test.ts`：19 tests passed（含 T39 回归与 T40 导入用例），退出码 0；覆盖草稿零副作用、提取结果、不可变快照、来源修订新版本、未审核/缺质检/质检失败 409 原因、非法/敏感字段 422、幂等重放与冲突、原文与微信同步不变。
  - 真实工作流 E2E：1 passed | 1 skipped，约 244.9s；真实本地引擎完成研究、方案审批、剧本、真实本地图表与 TTS 素材审批、剪辑与真实 FFmpeg 合成，产物 30–60 秒 1080×1920 H.264/AAC MP4，`qcPassed=true`、交付检查通过、所有费用 `actualMinor=0`，原文章未修改且无微信同步。
  - `pnpm build`：退出码 0（Vite 构建成功，tsdown ESM 28 files 与 `lib/index.js`/`lib/client.js`）。
  - `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物 SHA-256 一致（`lib/index.js` 为 `a5180a7b251c9e10c66ca05ed897e847a6a966bab418a753949962c06f48bd42`，`lib/client.js` 为 `14437d07e8273d396c3c32f2b02960ec055360e7e7e0f70cbd2944ce0d6f85c6`）。
  - 实机界面验收：通过真实「公众号工坊」交付页点击「生成视频」跳转至「AI 视频工坊」草稿项目；提取记录面板完整展示 5 段口播、2 个分镜、外链快照配图、1 条已核实事实、CC-BY-4.0 来源、4 条提醒与零付费说明；数据库确认视频项目为草稿且零阶段/产物/费用/运行，原 gzh 项目保持 `ready`/r1/126 字/1 修订/0 微信同步；1280×774 与 390×844 无横向溢出，外链按钮高 44px，减少动画模式下过渡为 0s 量级。验收后恢复 SQLite 备份、删除夹具并以无调试端口重启普通 Harness（5 个进程，9222 关闭）。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T40/COMMANDS.md`
- 费用与远端任务记录：未调用付费 API、未发起远端任务；真实引擎/图表/TTS/FFmpeg 均为本机零费用；导入显式 `paidCalls: false`。
- 已知限制与后续事项：
  - 实机界面验收使用脱敏虚构已审核 gzh 夹具，完成后已清理并恢复备份；真实工作流成片由本地引擎 E2E 用例验证。
  - 下一可执行任务：T41（手绘漫画转动态漫画）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T40；未 push）

---

## T41 — 手绘漫画转动态漫画（2026-12-17）

- 状态：已通过
- 目标：读取现有分镜、角色参考、画风和对白；按页/镜头转换为运动图形或图生视频，保留角色与对白；失败单镜头重试；真实漫画项目生成连续短片，角色参考一致、对白可辨识；无 Muse 时提供经批准的静图动画方案或明确禁用。
- 修改文件：
  - 新增 `src/shared/openmontage/comicImport.ts`：动态漫画导入/提取镜头/角色参考/画风/对白/运镜/渲染选项/状态/尝试/输出共享类型。
  - 新增 `src/host/openmontage/ComicVideoImport.ts`：离线读取漫画分镜页面、角色参考、画风与对白，生成版本 1.0 提取记录与提醒，固定 `paidCalls: false`，不修改原漫画。
  - 新增 `src/host/openmontage/ComicMotionRenderer.ts`：本地静图动画（FFmpeg zoompan + 本机 Windows SAPI + ASS 字幕 + H.264/AAC 连续合成）、可选逐次同意的 Muse 图生视频模式（注入式运行器，致命计费/鉴权错误停止重试）、单镜头重试与 `retryFailedOnly` 复用、同源 Range/HEAD/下载媒体响应。
  - 修改 `src/host/storage/migrations.ts`：迁移 v27 新建不可变 `video_project_comic_imports` 与可变 `video_project_comic_motions`。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增动态漫画导入/渲染状态保存、读取与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/shared.ts`、`src/host/api/routes/openmontage.ts`、`src/host/index.ts`：新增动态漫画导入（仅草稿、零副作用、幂等与显式新版本）、详情、确认后渲染、状态与媒体路由并接入默认渲染器。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增动态漫画导入/详情/渲染/媒体封装。
  - 新增 `src/client/app/comicStudio/comicVideoImportModel.ts`；修改 `ComicPreview.tsx`、`ComicStudioPage.tsx`、`comicStudio.css`：漫画成品「生成动态漫画」卡片、禁用原因、草稿创建与跳转。
  - 新增 `src/client/app/videoStudio/ComicImportReviewPanel.tsx`、`comicImportReview.css`；修改 `VideoStudioPage.tsx`、`PaipiangeRoot.tsx`：动态漫画审核/确认/模式/重试/状态/成片预览下载面板与工坊跳转，容器查询窄屏、44px 控件、减少动画降级。
  - 新增 `src/host/openmontage/ComicVideoImport.test.ts`、`ComicMotion.e2e.test.ts`、`src/host/storage/videoProjectComicRepository.test.ts`、`src/client/app/comicStudio/comicVideoImportModel.test.ts`、`comicPreviewImportUi.test.tsx`、`src/client/app/videoStudio/comicImportReviewUi.test.tsx`。
  - 新增 `docs/openmontage/evidence/T41/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T41 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm exec vitest run src/host/openmontage/ComicVideoImport.test.ts src/host/openmontage/ComicMotion.e2e.test.ts src/host/storage/videoProjectComicRepository.test.ts src/client/app/comicStudio/comicVideoImportModel.test.ts src/client/app/comicStudio/comicPreviewImportUi.test.tsx src/client/app/videoStudio/comicImportReviewUi.test.tsx`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "gzh articles|project imports|imports approved"`
  - `pnpm exec vitest run src/host/storage/videoProjectRepository.test.ts src/client/app/comicStudio/comicModels.test.ts src/client/app/comicStudio/comicVideoImportModel.test.ts src/client/app/comicStudio/comicPreviewImportUi.test.tsx`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - 聚焦测试：6 files / 20 tests passed（约 15.3s）；真实 E2E 2 tests 证明真实 SQLite/API/FFmpeg/Windows SAPI 导入草稿零费用、2 镜头连续 720×960 30fps H.264/AAC 成片、对白字幕与音轨、Range/HEAD/下载、幂等、单镜头重试/复用、致命错误停止与注入式 Muse 请求契约（无真实付费调用）。
  - 回归：HostApi 过滤用例 1 passed / 18 skipped；存储/漫画客户端 4 files / 20 tests passed。
  - `pnpm build`：退出码 0；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署 SHA-256 一致：`lib/index.js` `d6d15ae9…cae59`、`lib/client.js` `6638819b…0dc9f`）。
  - 实机界面验收：真实 Harness 中临时注入虚构匿名 2 页漫画夹具并备份 SQLite，界面完成「手绘漫画 → 生成动态漫画 → AI 视频工坊审核面板 → 勾选方案确认 → 本地静图渲染」；成片 720×960 / 7.488 秒 / 30fps / H.264+AAC / 2 镜头（140679 bytes），ASS 字幕保留 3 句对白，音轨 mean -28.6 dB / max -6.1 dB；真实 `video` 元素 `readyState=4`；同源媒体 Range 206、下载附件及 SHA-256 一致；数据库视频项目 `draft`/r1/`source_type=comic`、导入 1 条、渲染 `succeeded`/`approved`/`paidCalls=false`/`networkUsed=false`/`remoteCalls=0`、费用 0、运行 0，原漫画与素材未变；1280×774 与 390×844 无横向溢出，主要控件 CSS 44px/46px，减少动画过渡 0.01ms 量级（验收中发现下载/下拉 40px、尝试记录 32px 已修复并重新部署复测）。验收后恢复备份、删除夹具并以无调试端口重启普通 Harness（5 进程，9222 关闭，v27 迁移正常）。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T41/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；真实渲染为本地 FFmpeg + Windows SAPI + 虚构夹具；Muse 分支仅由注入式本地运行器与合成 1 秒测试 MP4 验证请求/同意/重试语义，未触发真实 Muse。
- 已知限制与后续事项：
  - 实机界面验收使用脱敏虚构漫画夹具，完成后已清理并恢复备份；真实成片由同一次实机渲染与 E2E 覆盖。
  - 无 Muse 的明确禁用/原因提示由隔离 E2E 与 SSR 测试覆盖；实机环境 Muse 选项可用但验收全程未同意远程调用，保持本地零付费模式。
  - 下一可执行任务：T42（童话书转动画故事）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T41；未 push）


---

## T42 — 童话书转动画故事（2026-12-17）

- 状态：已通过
- 目标：读取童话书页图、角色参考、故事文本、双语和现有配音，保留私有素材外发默认拒绝；按授权选择本地或远端路径；实际童话项目成片；未授权私有参考图不能外发；双语版本不覆盖原作品。
- 修改文件：
  - 新增 `src/shared/openmontage/storybookImport.ts`：童话书导入快照、素材/许可、角色参考、双语/翻译、配音、逐页运镜、渲染模式/语言版本/状态/尝试/输出与导入详情共享类型。
  - 新增 `src/host/openmontage/StorybookVideoImport.ts`：离线读取页图、角色参考、故事文本、双语与现有配音，生成 `version: 1.0` 提取记录与提醒，校验私有素材归属/用途/类型，固定 `paidCalls: false`，不修改原童话书。
  - 新增 `src/host/openmontage/StorybookMotionRenderer.ts`：默认本地页图动画（FFmpeg zoompan + 优先复用已有配音/否则本机 Windows SAPI + ASS 中英字幕 + H.264/AAC 逐页合成连续成片）；可选已授权 Muse 图生视频模式仅外发页图、参考图与私有配音永不外发，致命计费/鉴权错误停止自动重试；单页重试保留尝试历史与 `retryFailedOnly` 复用；按语言版本输出独立文件互不覆盖；同源 Range/HEAD/下载媒体响应。
  - 修改 `src/host/storage/migrations.ts`：迁移 v28 新建不可变 `video_project_storybook_imports`（不可变触发器）与可变 `video_project_storybook_motions`。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增童话书导入与渲染状态保存、读取与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/shared.ts`、`src/host/api/routes/openmontage.ts`、`src/host/index.ts`：新增导入（仅草稿、零副作用、幂等与显式新版本、重复版本返回已有项目 ID）、详情、确认后渲染、状态与媒体路由并接入默认渲染器。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增童话书导入/详情/渲染/媒体 URL 封装，媒体 URL 支持下载与输出 SHA 版本参数。
  - 新增 `src/client/app/storybook/storybookVideoImportModel.ts`；修改 `StorybookEditor.tsx`、`StorybookPage.tsx`、`storybook.css`：编辑页「生成动画故事」卡片、就绪/禁用原因、重复导入直接打开已有草稿并提示复用。
  - 新增 `src/client/app/videoStudio/StorybookImportReviewPanel.tsx`、`storybookImportReview.css`；修改 `VideoStudioPage.tsx`、`PaipiangeRoot.tsx`：审核/确认/模式/远程同意/重试/状态/成片预览下载面板与工坊跳转，预览按输出 SHA 重建刷新，容器查询窄屏、44px 控件、减少动画降级。
  - 新增 `src/host/openmontage/StorybookVideoImport.test.ts`、`StorybookMotion.e2e.test.ts`、`src/host/storage/videoProjectStorybookRepository.test.ts`、`src/client/app/storybook/storybookVideoImportModel.test.ts`、`src/client/app/videoStudio/storybookImportReviewUi.test.tsx`。
  - 新增 `docs/openmontage/evidence/T42/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T42 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm exec vitest run src/host/openmontage/StorybookVideoImport.test.ts src/host/openmontage/StorybookMotion.e2e.test.ts src/host/storage/videoProjectStorybookRepository.test.ts src/client/app/storybook/storybookVideoImportModel.test.ts src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/host/openmontage/ComicVideoImport.test.ts src/host/openmontage/ComicMotion.e2e.test.ts`
  - `pnpm exec vitest run src/host/storage/videoProjectRepository.test.ts src/host/storage/StorybookRepository.test.ts`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "gzh articles|project imports|imports approved"`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - 聚焦测试：7 files / 27 tests passed（T42 真实 E2E 3 tests 覆盖真实 SQLite/API/FFmpeg/Windows SAPI、版本独立成片、重试复用、私有素材保护与注入式 Muse 零真实付费调用）；最终重复导入跳转修复后重跑 2 files / 11 tests passed。
  - 回归：存储 2 files / 31 tests passed；HostApi 过滤用例 1 passed / 其余跳过。
  - `pnpm build`：退出码 0；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署 SHA-256 一致：`lib/index.js` `25488004…edc08`、`lib/client.js` `34536901…c5b5a`）。
  - 实机界面验收：真实 Harness 中临时注入虚构匿名 2 页童话书（1 角色、双语、1 条已有中文配音）并备份 SQLite；界面完成「照片变童话书 → 生成动画故事 → AI 视频工坊审核面板 → 勾选方案确认 → 本地页图动画渲染」。中文版成片 720×900 / 7.988 秒 / 30fps / H.264+AAC / 2 页（123399 bytes，SHA `6d1e131814c7`），第 1 页复用已有配音；双语版成片 720×900 / 18.554 秒 / 30fps / H.264+AAC / 2 页（288784 bytes，SHA `ca2ec83e3bf8`，ASS 含中英 2 行字幕）；再次渲染中文后磁盘仍同时保留中英两版文件，确认双语版本不覆盖原作品。ffprobe 与音轨噪声检测通过（mean -27.8 dB / max -6.1 dB）；真实 `<video>` 元素 `readyState=4`、切换版本后按输出 SHA 重建刷新；同源媒体 Range 206、HEAD `accept-ranges: bytes`、下载附件文件名 `animated-storybook-bilingual.mp4` 且字节/SHA 一致。Muse 选项在未勾选远程授权时保持禁用且未调用。数据库确认项目 `draft`/r1/`source_type=storybook`/`source_revision=4`、导入 1 条、最终渲染 `succeeded`/`approved`/`succeeded_pages=2`/`failed_pages=0`/`paidCalls=false`/`networkUsed=false`/`remoteCalls=0`/`privateAssetsExported=false`、费用 0、运行 0，事件 `project.created` 与 `storybook.motion.rendered` 存在，原书/页/翻译/配音/角色/素材记录与文件哈希均未变。1280×774 与 390×844 无横向溢出，控件最小高度 CSS 44px/46px，减少动画过渡 0.01ms 量级。实机验收发现并修复两项问题：切换语言版本后旧预览未刷新（媒体 URL 加输出 SHA 参数 + `<video key>`）、重复导入 409 未跳转已有草稿（读取 `HostError.details.existingProjectId` 直接跳转并提示复用）。验收后恢复备份、删除夹具与临时目录并以无调试端口重启普通 Harness（5 进程，9222 关闭，v28 迁移正常、T42 表为空）。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T42/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；真实渲染为本机 FFmpeg + Windows SAPI + 虚构夹具；Muse 分支仅由注入式本地运行器验证请求/同意/重试/致命错误语义，未触发真实 Muse。
- 已知限制与后续事项：
  - 实机界面验收使用脱敏虚构童话书夹具，完成后已清理并恢复备份；真实成片由同一次实机渲染与 E2E 覆盖。
  - 审核面板预览始终读取该项目当前最新渲染状态对应的成片，历史语言版本的成片文件仍独立保留在项目目录中，暂未提供历史版本切换下载 UI。
  - 下一可执行任务：T43（RedFox 热点转解说视频）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T42；未 push）

---

## T43 — RedFox 热点转解说视频（2026-12-17）

- 状态：已通过
- 目标：优先只读缓存或已收藏选题，引用原始来源；无来源时显示待核实；任何 RedFox 额外付费调用需批准，不能后台刷新；缓存热点可转项目、零自动扣费、真实来源与事实审查可见、生成前用户批准。
- 修改文件：
  - 新增 `src/shared/openmontage/hotspotImport.ts`：热点来源（链接/核实状态）、事实审查项与汇总、口播段、分镜镜头、提取记录、导入详情/结果与批准输入/结果共享类型。
  - 新增 `src/host/openmontage/HotspotVideoImport.ts`：离线从本地缓存/收藏快照生成 `version: 1.0` 提取记录，规范化来源 URL、生成真实来源与事实状态、4 段口播与 4 个 9:16 分镜、许可未声明、零付费标识；无来源时显示待核实并输出明确提醒。
  - 修改 `src/host/hotspot/HotSpotService.ts`：新增只读 `getCachedTopicSnapshot`，优先本地收藏快照、其次本地 RedFox 缓存，绝不调用上游或刷新。
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v29，创建不可变 `video_project_hotspot_imports` 表、来源索引与不可变/批准不可变触发器。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增热点导入保存/读取与幂等批准，校验项目/版本/来源、级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`：新增热点导入（仅草稿、零副作用、幂等与显式新版本、重复版本返回已有项目 ID、非法/敏感字段 422）、详情、批准及 10 个生成/运行/审批入口的生成前批准门禁（`HOTSPOT_APPROVAL_REQUIRED`）。
  - 修改 `src/host/api/routes/openmontage.ts`：新增认证路由 `GET/POST /api/paipiange.openmontage.hotspot.import`、`POST /api/paipiange.openmontage.hotspot.approve` 与错误码映射。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增热点导入/详情/批准客户端封装与类型导出。
  - 修改 `src/client/app/hotspot/HotSpotPage.tsx`：列表、收藏与详情抽屉「转解说视频」入口，导入跳转视频工坊；重复导入直接打开已有草稿并提示复用。
  - 新增 `src/client/app/videoStudio/HotspotImportReviewPanel.tsx`、`hotspotImportReview.css`；修改 `VideoStudioPage.tsx`、`WorkspacePage.tsx`、`PaipiangeRoot.tsx`：热点来源与核实状态、事实审查、口播/分镜、导入提醒、生成前批准区（确认复选框+备注+幂等批准+已批准状态）、无来源待核实提示、零付费标识与跨工坊跳转，容器查询窄屏、44px 控件、减少动画降级。
  - 新增 `src/host/openmontage/HotspotVideoImport.test.ts`、`HotspotImport.e2e.test.ts`、`src/host/storage/videoProjectHotspotRepository.test.ts`、`src/client/app/videoStudio/hotspotImportReviewUi.test.tsx`；修改 `src/host/hotspot/HotSpotService.test.ts`。
  - 新增 `docs/openmontage/evidence/T43/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T43 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm exec vitest run src/client/app/videoStudio/hotspotImportReviewUi.test.tsx`
  - `pnpm exec vitest run src/host/storage/videoProjectHotspotRepository.test.ts src/host/hotspot/HotTopicRepository.test.ts src/host/openmontage/GzhVideoImport.test.ts src/host/openmontage/HotspotVideoImport.test.ts src/host/openmontage/ProjectImport.test.ts src/host/openmontage/HotspotImport.e2e.test.ts src/host/hotspot/HotSpotService.test.ts src/client/app/videoStudio/hotspotImportReviewUi.test.tsx`
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/client/app/videoStudio/gzhImportReviewUi.test.tsx`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - 审核 UI 测试 5 passed；聚焦测试 8 files / 92 tests passed（含真实 SQLite/API E2E：缓存热点导入草稿零阶段/费用/运行、真实来源与事实、4 段口播/4 个分镜、幂等与冲突、重复版本 409 返回已有项目、无来源待核实、收藏快照优先、未批准全部入口 409、批准幂等与门禁解除、`hotspot_cache`/`hotspot_favorites`/`hotspot_usage` 不变、`redfox.hk` 请求记录为空、事件与外键校验通过）。
  - 回归：4 files / 32 tests passed（HostApi.e2e.test.ts 19 tests 约 105.8s）。
  - `pnpm build`：退出码 0（tsdown ESM 28 files）；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。
  - 实机界面验收：真实 Harness 中临时注入 3 个虚构匿名热点（缓存/收藏/无来源）并备份 SQLite；界面完成「全网热点 → 转解说视频 → AI 视频工坊审核面板」，展示 2 条真实来源（1 条外链可打开、1 条缺少链接待核实）、5 条事实审查、4 段口播、4 个分镜、6 条提醒及零付费/未刷新标识；批准按钮初始禁用，勾选确认并填写备注后批准成功，门禁解除；收藏抽屉入口显示「已优先使用本地收藏快照创建草稿」；无来源热点显示「来源待核实」与无来源说明；重复点击「转解说视频」直接打开已有已批准草稿且不新建、不扣费。数据库确认 `user_version=29`、3 个热点草稿项目 `draft`/r1/`source_type=hotspot`/`source_revision=1`、来源类型 `cache`/`favorite`/`cache`、批准时间与备注持久化、事件 `project.created`/`hotspot.import.approved`、阶段/产物/费用/运行均为 0、`hotspot_usage` 全程保持浏览器验收前 17/37 未变、`foreign_key_check` 为空。1280×774 与 390×844 无横向溢出，批准按钮/复选框标签/来源链接高度不小于 44px，减少动画过渡 `1e-05s`。验收后恢复备份、删除夹具工作目录与临时脚本/验证目录，并普通重启 Harness（5 进程，9222 关闭，自动迁移 v29，T43 表为空、触发器存在、5 个既有项目与热点缓存/收藏/用量保持原状）。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T43/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；导入显式 `paidCalls: false`、`remoteRefreshUsed: false`；E2E 包装 fetch 记录 `redfox.hk` 请求为空；实机验收仅使用本地虚构缓存/收藏快照，未触发 RedFox 刷新或额外扣费。
- 已知限制与后续事项：
  - 实机界面验收使用脱敏虚构热点夹具，完成后已清理并恢复备份；真实缓存/收藏优先、无来源待核实与零刷新语义由 E2E 与实机验收共同覆盖。
  - 当前仅提供生成前一次性整体批准，批准后各生成阶段仍沿用各阶段自身的人工审批与费用保护；RedFox 额外付费刷新未接入自动流程，后续如需刷新须另行明确批准。
  - 下一可执行任务：T44（GitHub 项目宣传片模板）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T43；未 push）

---

## T44 — GitHub 项目宣传片模板（2026-12-17）

- 状态：已通过
- 目标：导入 README、版本、真实截图或用户录屏；识别功能与授权，脚本不虚构功能；支持中英字幕、16:9/9:16；用工作台自身真实截图制作宣传片，提供素材来源、功能与版本对照，不使用 AI 模拟 UI 冒充实机录屏。
- 修改文件：
  - 新增 `src/shared/openmontage/githubPromo.ts`：宣传片来源/README 元数据/功能要点（含 README 行号与英文对照行号）/真实素材（强制 `aiSimulatedUi: false`）/脚本场景/语言可用性/提取记录/导入详情/渲染状态与输出/媒体 URL 共享类型。
  - 新增 `src/host/openmontage/GithubPromoImport.ts`：离线解析 README 版本、功能小节（原文行号与中英对照）、许可证与授权署名；只接受真实截图/用户录屏并校验归属与 SHA-256；仅创建零副作用草稿，固定 `paidCalls: false`、`remoteFetchUsed: false`、`aiSimulatedUiUsed: false`；缺失英文要点时标记英文/双语不可用。
  - 新增 `src/host/openmontage/GithubPromoRenderer.ts`：本机 FFmpeg 将真实截图/录屏与 ASS 中英字幕烧录为 16:9（1280×720）/9:16（720×1280）H.264/AAC MP4（30 fps），输出独立 `.ass` 与 `.sources.json` 来源对照；强制校验素材 SHA-256 与 `aiSimulatedUi === false`，未批准/语言缺失/素材缺失或篡改拒绝；提供 Range/HEAD/416/附件下载媒体响应；ASS 按画幅宽度手动折行、闭合标点不落行首、`WrapStyle: 2`，双语英文块按场景中文行数动态抬高避免裁切与重叠。
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v30，创建不可变 `video_project_github_promos`（来源索引与不可变触发器）与可变 `video_project_github_promo_renders`（状态/输出 JSON），外键级联删除。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增宣传片导入保存/读取（不可变、重复来源冲突）与渲染状态 upsert/读取（输出字段同步、失败重试清空输出、级联清理）。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增导入（仅草稿、零副作用、幂等重放与冲突 409、重复版本返回已有项目 ID、非法/敏感字段 422）、详情、确认后渲染（未批准/语言不可用/素材校验门禁）、状态与媒体路由及默认渲染器接入。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增宣传片导入/详情/渲染/媒体 URL 封装（支持下载参数与输出 SHA 版本参数）。
  - 新增 `src/client/app/videoStudio/GithubPromoLauncher.tsx`：AI 视频工坊「GitHub 宣传片」导入弹窗（仓库/版本/管线/许可/署名/README 中英对照/真实截图或录屏上传与来源说明、重复导入打开已有草稿并提示复用）。
  - 新增 `src/client/app/videoStudio/GithubPromoReviewPanel.tsx`、`githubPromo.css`；修改 `VideoStudioPage.tsx`：审核面板展示零付费/零网络/未使用 AI 模拟 UI、版本/许可证/README/快照/语言可用性、功能与 README 原文逐条对照、真实素材来源、脚本分镜、渲染画幅/字幕选项、人工确认复选框、初始禁用渲染按钮、状态/错误/成片预览下载与来源声明；`.pa-root` 作用域、容器查询窄屏、44px 控件、减少动画降级。
  - 新增 `src/host/openmontage/GithubPromoImport.test.ts`、`GithubPromoRenderer.ass.test.ts`、`GithubPromo.e2e.test.ts`、`src/host/storage/videoProjectGithubRepository.test.ts`、`src/client/app/videoStudio/githubPromoReviewUi.test.tsx`。
  - 新增 `docs/openmontage/evidence/T44/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T44 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/GithubPromoRenderer.ass.test.ts`
  - `pnpm vitest run src/host/openmontage/GithubPromoRenderer.ass.test.ts src/host/openmontage/GithubPromoImport.test.ts src/host/storage/videoProjectGithubRepository.test.ts src/host/openmontage/GithubPromo.e2e.test.ts src/client/app/videoStudio/githubPromoReviewUi.test.tsx`
  - `pnpm vitest run src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/client/app/videoStudio/hotspotImportReviewUi.test.tsx src/host/openmontage/HostApi.e2e.test.ts`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - ASS 排版单测 3 passed；聚焦测试 5 files / 22 tests passed（导入 8、存储 3、ASS 3、审核 UI 6、真实 E2E 2；E2E 覆盖真实 SQLite/API/FFmpeg 双版本渲染、ffprobe/ASS/sources、媒体 Range/HEAD/416/下载、幂等与冲突、未批准/语言不可用/素材缺失或篡改拒绝、外部请求记录为空）。
  - 回归：4 files / 33 tests passed（HostApi.e2e.test.ts 19 tests 约 111s，另有 videoStudio 2、storybook 审核 7、hotspot 审核 5）。
  - `pnpm build`：退出码 0；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。
  - 实机界面验收：真实 Harness 中通过「AI 视频工坊 → GitHub 宣传片」弹窗导入工作台真实 README（262 行）、版本 0.5.3、英文功能对照与 3 张仓库内已跟踪的真实界面截图（`docs/openmontage/evidence/T32` 的 delivery-ready/exported/library-1280.png，SHA-256 与来源一致），成功创建草稿项目（零付费、零网络、未使用 AI 模拟 UI）；审核面板显示 4 条 README 功能（L80–L83 与英文 L7–L10 对照）、3 条 `isRealScreenshot=true/isUserRecording=false/aiSimulatedUi=false` 素材来源、6 个分镜（19 秒）及 2 条导入提醒。完成真实 16:9 中文（454348 bytes，SHA `0f515cfb3d1c…`，1280×720/19s）与 9:16 双语（476561 bytes，SHA `249a0a79832e…`，720×1280/19s）本机渲染，`<video>` 可播放；`sources.json` 核对功能/版本/素材/声明齐全；媒体 Range 206（`bytes 0-99/454348`、MP4 ftyp 头）、HEAD 200、附件下载文件名正确且完整 454348 bytes、非法 Range 416。实机抽帧发现 9:16 长中文/双语字幕两侧被裁切后，修复 ASS 折行/双语定位并补充单测、重新构建部署与重渲，最终抽帧确认字幕完整入框无重叠。数据库确认 v30、不可变导入行（4 功能 L80–83/3 真实截图/6 场景/paidCalls false）、渲染状态 succeeded/approved 且零付费零网络、`video_project_costs` 0；1280×774 与 390×844 无横向溢出、主要控件 ≥44px、减少动画过渡归零且旋转动画禁用。验收后删除测试项目目录与 3 个测试素材并恢复备份，普通重启后自动迁移 v30、T44 两表为空、触发器/索引存在、5 个既有项目及既有表行数与备份一致、`foreign_key_check` 为空。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T44/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteFetchUsed: false`、`remoteCalls: 0`、`networkUsed: false`、`aiSimulatedUiUsed: false`；E2E 阻断并记录外部 fetch 为空；实机仅使用仓库跟踪的真实截图与真实 README，本机 FFmpeg 渲染。
- 已知限制与后续事项：
  - 英文功能要点过长时导入阶段会截断并保留省略号，来源对照仍记录完整中文原文与行号。
  - 实机验收项目与上传素材已清理并恢复备份；成片的自动化回归由 E2E 在临时目录重新生成验证。
  - 下一可执行任务：T45（参考视频分析）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T44；未 push）

---

## T45 — 参考视频分析（2026-12-17）

- 状态：已通过
- 目标：按 `video-reference-analyst` 分析授权本地视频/可访问链接，提取转录、镜头、节奏、关键帧并输出真实来源；生成差异化创意与 12 秒零成本预览方案，授权失败不下载、不承诺逐帧复制。
- 修改文件：
  - 新增 `src/shared/openmontage/referenceAnalysis.ts`：参考来源/报告/关键帧/联系表/转录/五方面/概念/12 秒预览方案与渲染状态/媒体共享类型；授权留痕字段使用 `rights`（`confirmed/note/license/attribution`）以避开密钥脱敏规则。
  - 新增 `src/host/openmontage/ReferenceAnalysisService.ts`：本机 FFprobe/FFmpeg 分析本地素材或经 SSRF/重定向/大小校验的 https 链接，未授权/401/403/私网/超限不解析不落盘；镜头场景检测、20ms 能量通量自相关估算 BPM/节拍、真实关键帧与联系表、内嵌字幕或用户转录否则如实不可用、五方面遥测与 N/A 人工核对提示、3 个零成本差异化概念；批准后以真实关键帧+ASS 字幕+静音 AAC 渲染 1280×720 30fps H.264/AAC 12 秒预览与 `.sources.json`；提供 Range/HEAD/416/下载媒体与白名单 SHA 校验的关键帧/联系表路由。
  - 修改 `src/shared/openmontage/import.ts`：来源类型新增 `reference`。
  - 修改 `src/host/storage/migrations.ts`：迁移 v31 创建不可变 `video_project_reference_analyses`（索引与不可变触发器）和可变 `video_project_reference_previews`，重建导入快照/链接表 CHECK 允许 `reference`。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增参考分析保存/读取（不可变保护）与预览 upsert/读取（输出同步、失败清空）及级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/shared.ts`、`src/host/api/routes/openmontage.ts`、`src/host/index.ts`：新增参考导入（仅草稿、幂等/冲突/重复版本、敏感与非法字段 422、未授权 403）、详情、确认后渲染（未批准 409/非法概念 422）、媒体与资产路由；幂等哈希纳入全部输入；关键帧缺失/篡改 404；错误码映射与默认服务接入。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增参考导入/详情/渲染/媒体与关键帧 URL 客户端封装及类型导出。
  - 新增 `src/client/app/videoStudio/ReferenceAnalysisLauncher.tsx`：工坊入口弹窗（本地视频上传/https 链接、流水线、来源/标题/许可/署名/授权说明确认、brief、可选转录与备注、重复导入打开已有草稿）。
  - 新增 `src/client/app/videoStudio/ReferenceAnalysisReviewPanel.tsx`、`referenceAnalysis.css`；修改 `VideoStudioPage.tsx`：审核面板展示零付费/零网络/不逐帧复制、来源授权、提醒、规格/节奏、转录状态、镜头/五方面、关键帧与联系表来源、3 概念与成本、人工确认与初始禁用渲染、状态/输出/视频/下载/sources；`.pa-root` 作用域、容器查询窄屏、44px 主要控件、减少动画降级。
  - 新增 `src/host/storage/videoProjectReferenceRepository.test.ts`、`src/host/openmontage/ReferenceAnalysis.test.ts`、`src/host/openmontage/ReferenceAnalysis.e2e.test.ts`、`src/client/app/videoStudio/referenceAnalysisReviewUi.test.tsx`。
  - 修改 `src/host/storage/videoProjectGithubRepository.test.ts`：schema version 断言 30→31。
  - 新增 `docs/openmontage/evidence/T45/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T45 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/storage/videoProjectReferenceRepository.test.ts src/host/openmontage/ReferenceAnalysis.test.ts src/host/openmontage/ReferenceAnalysis.e2e.test.ts src/client/app/videoStudio/referenceAnalysisReviewUi.test.tsx`
  - `pnpm vitest run src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/client/app/videoStudio/hotspotImportReviewUi.test.tsx src/host/openmontage/HostApi.e2e.test.ts`
  - `pnpm vitest run src/host/openmontage/GithubPromoImport.test.ts src/host/openmontage/GithubPromoRenderer.ass.test.ts src/host/storage/videoProjectGithubRepository.test.ts src/client/app/videoStudio/githubPromoReviewUi.test.tsx src/host/storage/videoProjectRepository.test.ts`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - 聚焦测试 4 files / 17 tests passed：存储 4（v31 表/索引/不可变触发器、reference 导入源、预览 upsert/失败清空、v30→v31 迁移保留既有数据）、服务 6（真实合成视频分析/3 关键帧/联系表/节奏/内嵌字幕/3 概念/零付费零网络、无字幕与提供转录、URL 安全/401/403/302 私网拒绝/授权下载/大小与空内容、批准门禁/真实预览/ffprobe/sources/Range/HEAD/416/下载/关键帧 SHA/篡改缺失拒绝/第二概念）、审核 UI 6、真实 HTTP E2E 1（完整导入/幂等/冲突/重复版本/未授权/非法字段、详情、关键帧/联系表路由/404/穿越、批准校验、两个概念真实 12s 渲染与 sources、媒体 Range/HEAD/416/下载、详情最新预览、关键帧篡改后拒绝、外部请求为空）。
  - 回归：4 files / 33 tests passed（HostApi.e2e.test.ts 19 tests 约 108s）；5 files / 31 tests passed。
  - `pnpm build`：退出码 0（tsdown ESM 28 files）；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。
  - 实机界面验收：真实 Harness 中上传本机合成的虚构 6 秒三色视频（无内嵌字幕、带音轨），通过「AI 视频工坊 → 参考视频分析」完成授权导入，创建草稿项目（`reference` 来源、r1），分析出 3 镜头、3 真实关键帧与联系表（SHA 与文件一致）、75 BPM/7 拍、转录如实不可用、五方面 N/A/人工核对、3 个差异化概念与零成本方案；审核面板展示完整来源/授权/关键帧/概念与零付费零网络声明，渲染按钮初始禁用，确认后真实渲染 1280×720 30fps H.264/AAC 12 秒预览（87182 bytes，SHA `61ed9af5…`），`<video>` readyState=4、sources.json 声明与关键帧 SHA 一致；同源媒体 Range 206（`bytes 0-99/87182`，MP4 ftyp 头）、HEAD 200、非法 Range 416 JSON、下载附件文件名与完整字节一致。1280×774 与 390×844 无横向溢出，渲染按钮/下载链接 44px，减少动画过渡 `1e-05s`。数据库确认 v31、项目/分析/预览/事件/费用 0 行与触发器索引正确；验收后删除测试项目与上传素材、恢复 SQLite 备份并以普通模式重启 Harness（5 进程，9222 关闭），启动自动迁移 v31 后新表为空、既有 5 项目与所有既有表行数一致、`foreign_key_check` 为空。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T45/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；分析与渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`、`noFrameByFrameCopy: true`；E2E 记录外部 fetch 为空；实机仅使用本机合成虚构视频与本机 FFmpeg/FFprobe。
- 已知限制与后续事项：
  - 未配置离线 ASR 与付费视觉模型，五方面语义字段仅给本地遥测并明确标注 N/A/人工核对；转录依赖内嵌字幕或用户提供文本，缺失时如实不可用。
  - 实机验收夹具已清理并恢复备份，真实渲染回归由 E2E 在临时目录重新生成验证。
  - 下一可执行任务：T46（screen-demo 产品演示）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T45；未 push）

---

## T46 — screen-demo 产品演示（2026-12-17）

- 状态：已通过
- 目标：接入真实 `screen-demo` manifest，允许真实用户录屏或批准的捕获工具，自动旁白、标注、放大与步骤展示；真实录屏片段与操作说明匹配，本机导出 MP4，敏感信息遮蔽，无权限时可手动上传。
- 修改文件：
  - 新增 `src/shared/openmontage/screenDemo.ts`：真实 `screen-demo` manifest 信息、录屏探测事实、捕获方式、步骤（旁白/zoom/highlight/文本遮蔽计数）、区域遮蔽（solid/blur）、旁白配置、隐私摘要（`sensitiveValuesStored: false`）、渲染状态/输出与导入详情共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `screen_demo`。
  - 新增 `src/host/openmontage/ScreenDemoImport.ts`：解析真实 `screen-demo` manifest v2.1 并仅开放 `real_capture`（明确禁用 `synthetic_terminal`）；`manual_upload` 无需权限，`approved_tool` 需为 manifest `capture_tools` 成员且显式授权，否则 403 并提示手动上传回退、不静默启动工具；校验 1–12 步时间递增不重叠且在录屏时长内、zoom/highlight/遮蔽区域归一化、最多 12 个 solid/blur 遮蔽；自动脱敏标题、步骤、旁白、备注与遮蔽理由中的密钥/令牌/邮箱/手机号/证件号/用户目录，只存计数不存原值；来源 ID `screen-demo:<录屏 SHA 前 12>:<方案哈希前 12>`。
  - 新增 `src/host/openmontage/ScreenDemoRenderer.ts`：批准后使用本机 FFmpeg 渲染 1280×720 30fps H.264/AAC MP4，ASS 烧录步骤标题/说明，金色标注框、solid/blur 遮蔽按 zoom 坐标变换后烧录；本机 Windows SAPI 逐步骤合成 zh-CN/en-US 旁白并按步骤时间偏移混音，关闭旁白时输出静音音轨，原始录屏音频不混入；输出 `.mp4`/`.ass`/`.sources.json`/录屏输入副本/旁白 WAV，提供 Range/HEAD/416 与附件下载。
  - 修改 `src/host/storage/migrations.ts`：迁移 v32 重建导入快照/链接表 CHECK 允许 `screen_demo` 并保留既有数据；新增不可变 `video_project_screen_demos`（来源索引与不可变触发器）和可变 `video_project_screen_demo_renders`。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增产品演示导入不可变保存/读取、渲染状态 upsert/读取（`output_json` 同步、失败清空）与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `screen.demo.import` GET/POST、`.render` POST、`.render.media` GET/HEAD；草稿导入、幂等/冲突/重复版本、敏感与非法字段 422、未授权 403、未批准 409、录屏缺失/篡改 404、项目标题净化脱敏与默认服务接入。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增产品演示导入/详情/渲染/媒体 URL 客户端封装与类型导出。
  - 新增 `src/client/app/videoStudio/ScreenDemoLauncher.tsx`：AI 视频工坊「产品演示」导入弹窗（录屏上传、手动上传/已批准捕获工具与权限确认、旁白语言/开关、标题、步骤、zoom/highlight、区域遮蔽、备注与中文错误提示）。
  - 新增 `src/client/app/videoStudio/ScreenDemoReviewPanel.tsx`、`screenDemo.css`；修改 `VideoStudioPage.tsx`：仅 `screen_demo` 项目显示；展示零付费/零网络/仅真实录屏徽标、真实 manifest 与捕获工具、录屏与步骤表、遮蔽与文本遮蔽计数、自动旁白与本机语音包状态、提醒、人工确认与初始禁用渲染、渲染状态/失败重试/成片视频/下载/sources；`.pa-root` 作用域、容器查询窄屏、44px 主要控件、减少动画降级。
  - 新增 `src/host/openmontage/ScreenDemoImport.test.ts`、`ScreenDemo.e2e.test.ts`、`src/host/storage/videoProjectScreenDemoRepository.test.ts`、`src/client/app/videoStudio/screenDemoReviewUi.test.tsx`。
  - 修改 `src/host/storage/videoProjectGithubRepository.test.ts`、`src/host/storage/videoProjectReferenceRepository.test.ts`：schema version 断言 31→32。
  - 新增 `docs/openmontage/evidence/T46/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T46 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/ScreenDemoImport.test.ts src/host/storage/videoProjectScreenDemoRepository.test.ts src/host/openmontage/ScreenDemo.e2e.test.ts src/client/app/videoStudio/screenDemoReviewUi.test.tsx src/host/storage/videoProjectReferenceRepository.test.ts src/host/storage/videoProjectGithubRepository.test.ts`
  - `pnpm vitest run src/host/openmontage/HostApi.e2e.test.ts src/host/storage/videoProjectRepository.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/client/app/videoStudio/hotspotImportReviewUi.test.tsx src/client/app/videoStudio/githubPromoReviewUi.test.tsx src/client/app/videoStudio/referenceAnalysisReviewUi.test.tsx`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - 聚焦测试 6 files / 25 tests passed：导入 7（真实 manifest 与仅 real_capture、手动上传自动旁白/放大/标注/遮蔽、批准捕获工具权限与回退、参数/录屏校验、敏感文本脱敏不存原值、关闭旁白/非法语言）、存储 4（v32 表/索引/触发器与 `screen_demo` 来源、不可变/重复拒绝/级联、渲染 upsert/失败清空、v31→v32 迁移保留既有数据）、审核 UI 6、真实 E2E 1（真实 SQLite/API/FFmpeg/FFprobe/Windows SAPI：导入/幂等/冲突/重复版本/403/422、详情、未批准 409、真实 4 秒渲染与 ffprobe/像素/音量/ASS/sources、媒体 Range/HEAD/416/下载、已批准工具静音渲染、删除录屏 404、外部请求为空）、既有 GitHub/Reference 仓库版本断言 3+4 兼容通过。
  - 回归：7 files / 56 tests passed（HostApi.e2e.test.ts 19 tests 约 110s，其余 videoStudio 2、storybook 7、hotspot 5、github 6、reference 6、videoProjectRepository 11）。
  - `pnpm build`：退出码 0（tsdown ESM 28 files）；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。
  - 实机界面验收：真实 Harness 中上传本机合成的 4 秒虚构 1280×720 30fps 录屏（蓝底+白色方块/区域/条纹+sine 音轨），通过「AI 视频工坊 → 产品演示」以手动上传（无需权限）创建草稿项目 `91e92cfe…`，配置 2 个步骤（含局部放大、金色标注、自动旁白）、solid/blur 各 1 个全时段遮蔽，并在标题/备注/步骤中放入虚构密钥与邮箱；审核面板展示真实 manifest v2.1（仅 `real_capture`、`synthetic_terminal` 未接入）、捕获方式、录屏事实、步骤表、遮蔽与旁白状态；标题与步骤中的虚构密钥在项目/快照/面板/工作区替换为 `[密钥已遮蔽]`，SQLite 与项目文件无密钥/邮箱原值；勾选确认后真实渲染 `screen-demo-91e92cfe.mp4`（1280×720、4.00s、30fps、H.264/AAC，85662 bytes，SHA `82eadf3a2dcb…`），`<video>` readyState=4，旁白 zh-CN 2 段（`Microsoft Huihui Desktop`，`narrationOverflowStepIds` 如实记录两步旁白超出 2 秒）；`volumedetect` -25.3/-6.5 dB，抽帧确认实色遮蔽区 t=3 为暗色 `(10,8,6)`、放大白方块 t=1 位于 `(200,200)`；`sources.json` 声明真实录屏/AI 未模拟/零付费/零远端/遮蔽烧录/文本遮蔽/原始音频静音。同源媒体 Range 206（`bytes 0-99/85662`）、HEAD 200、非法 Range 416、下载附件名 `screen-demo-91e92cfe.mp4`。1280×774 与 390×844 无页面横向溢出（窄屏表格仅容器内局部滚动），渲染按钮与确认标签约 44px，`prefers-reduced-motion: reduce` 命中且过渡 `1e-05s`。数据库确认 v32、项目/不可变导入/渲染状态/事件正确、费用表仍 7 行无新增。验收后停止调试 Harness、删除测试项目与上传素材、恢复备份并以普通模式重启（5 进程、9222 关闭），自动迁移 v32 后新表为空、既有 5 项目/130 素材/64 事件/7 费用一致、`foreign_key_check` 为空。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T46/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`、`aiSimulatedUiUsed: false`；E2E 记录外部 fetch 为空；实机仅使用本机合成的虚构录屏与本机 FFmpeg/FFprobe/Windows SAPI。
- 已知限制与后续事项：
  - 自动旁白按步骤时段混音并记录 `narrationOverflowStepIds`；当某步旁白时长超过步骤时段时会在面板与 sources 如实显示超时步骤，不伪造对齐。
  - 实机验收夹具已清理并恢复备份，真实渲染回归由 E2E 在临时目录重新生成验证。
  - 下一可执行任务：T47（animation / character-animation 动画）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T46；未 push）


---

## T47 — animation / character-animation 动画（2026-12-17）

- 状态：已通过
- 目标：动态识别两种 manifest、角色 spec/参考图、镜头动作、风格 playbook 与可用工具；区分 2D/3D 实际能力；每开放一种流水线至少一部真实动画样片并通过上游质检；角色不一致可单镜头重做。
- 修改文件：
  - 新增 `src/shared/openmontage/animation.ts`：两种流水线、真实 manifest 信息、角色 spec/参考图状态、镜头相机运动、角色动作时间轴、2D/3D 能力与输出规格、渲染状态/分镜尝试/输出与导入详情共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `animation`。
  - 新增 `src/host/openmontage/AnimationImport.ts`：动态识别 `animation` / `character-animation`，兼容真实上游 `required_tools` / `optional_tools` / `tools_available` 及 `sub_stages` 工具声明；校验名称/版本/哈希/阶段/playbook/所需工具、角色 spec 与可读图片参考图、镜头时长/重叠/帧率/比例/相机/动作、3D 镜头 422 `ANIMATION_3D_UNSUPPORTED` 与声明/可用 3D 工具明细；敏感文本自动脱敏只留计数；来源键 `animation:<pipeline>:<hash12>`。
  - 新增 `src/host/openmontage/AnimationQA.ts`：上游 `character_qa_report` 形状校验、角色 artifacts 校验与 8 项真实 QA（schema/资产/关节 pivot/姿态/动作排期/抽帧运动/浏览器预览/抽帧样本），输出推荐动作与真实元数据。
  - 新增 `src/host/openmontage/AnimationRenderer.ts`：本机 2D 确定性矢量软件光栅化 + FFmpeg 逐帧编码（H.264/AAC 静音占位、ASS 字幕）、自包含 `preview.html` 与无头浏览器预览截图、真实 3 帧运动比例与时长一致性检查、sources/artifacts/QA 报告；单镜头重做只重渲染目标镜头并校验调整参数、脱敏原因、拒绝无变化 SHA、保留其他镜头 SHA 后重新合成与质检。
  - 修改 `src/host/storage/migrations.ts`：迁移 v33 重建导入快照/链接表 CHECK 允许 `animation` 并保留既有数据；新增不可变 `video_project_animations`（索引与不可变触发器）与可变 `video_project_animation_renders`。
  - 修改 `src/host/storage/videoProjectRepository.ts`：动画导入不可变保存/读取、渲染状态 upsert/读取（输出同步、失败清空）与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.animation.import` GET/POST、`.render` POST、`.shot.redo` POST、`.render.media` GET/HEAD；幂等/冲突/重复版本、标题脱敏、批准门禁、错误码映射与默认渲染器接入。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增动画导入/详情/渲染/单镜头重做/媒体 URL 客户端封装及类型导出。
  - 新增 `src/client/app/videoStudio/AnimationLauncher.tsx`：AI 视频工坊「动画」导入弹窗（流水线/playbook/比例/标题/fps/brief、角色 spec 与参考图上传、色板/表情/动作、镜头时间/相机/维度/旁白、角色动作时间轴与中文错误）。
  - 新增 `src/client/app/videoStudio/AnimationReviewPanel.tsx`、`animation.css`；修改 `VideoStudioPage.tsx`：仅动画项目显示，展示零付费/仅 2D 徽标、manifest/阶段/playbook/输出规格、2D/3D 能力与 3D 工具声明、角色与参考图 SHA、镜头与动作表、脱敏提示、人工确认与初始禁用渲染、渲染状态、分镜表与单镜头重做表单、8 项 QA、成片/下载；`.pa-root` 作用域、容器查询窄屏、44px 主要控件、减少动画降级。
  - 新增 `src/host/openmontage/AnimationImport.test.ts`、`src/host/storage/videoProjectAnimationRepository.test.ts`、`src/client/app/videoStudio/animationReviewUi.test.tsx`、`src/host/openmontage/Animation.e2e.test.ts`。
  - 修改 `src/host/storage/videoProjectGithubRepository.test.ts`、`src/host/storage/videoProjectReferenceRepository.test.ts`、`src/host/storage/videoProjectScreenDemoRepository.test.ts`：schema version 断言更新至 33。
  - 新增 `docs/openmontage/evidence/T47/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T47 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/AnimationImport.test.ts src/host/storage/videoProjectAnimationRepository.test.ts src/client/app/videoStudio/animationReviewUi.test.tsx src/host/openmontage/Animation.e2e.test.ts src/host/openmontage/ScreenDemo.e2e.test.ts src/host/openmontage/ScreenDemoImport.test.ts src/host/openmontage/PipelineService.test.ts src/host/openmontage/OpenMontageSecurity.test.ts src/host/storage/videoProjectRepository.test.ts src/host/storage/videoProjectScreenDemoRepository.test.ts`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - 聚焦测试 10 files / 69 tests passed：动画导入 9（动态识别/真实 `tools_available` 与 `sub_stages`/导入包与参考图/拒绝矩阵/3D 422/脱敏/QA 校验）、动画存储 4（v33 表/索引/触发器/animation 来源、不可变/重复/级联、渲染 upsert/失败清空、v32→v33 迁移保留既有数据）、审核 UI 5、动画真实 E2E 2（character-animation 与 animation 双流水线真实渲染/QA/预览/sources/媒体 Range/HEAD/416/下载/单镜头重做保留其他镜头 SHA/外部 fetch 为空）、ScreenDemo E2E 1、ScreenDemo 导入 7、PipelineService 9、安全 18、既有仓库兼容 11+4。
  - `pnpm build`：退出码 0（tsdown ESM 28 files，3676.45 kB）；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。
  - 实机界面验收：真实 Harness 中通过「AI 视频工坊 → 动画」完成两部真实样片：character-animation 创建草稿 `9bb29903…`（参考图 470 B PNG SHA `ef9a32696273c6fc…`、2 个 1.2s 镜头、角色动作时间轴），渲染 1280×720 12 fps 2.40s H.264/AAC 95397 bytes `88670d3490fe2589…`，QA pass 8 项全 true、运动比例 10.90%、`chrome-headless-shell.exe` 预览；单镜头重做 shot-01 后重做次数 1/尝试 2 次、SHA 改变为 `85e8c7313ad305cd…` 且原因脱敏为 `主角配色与上一镜头不一致 [密钥已遮蔽]`，shot-02 SHA `0e5480a37fb060e6…` 不变，成片 SHA 更新并再次 QA pass（运动比例 11.87%）；animation 创建草稿 `c53f9cbf…`（`anime-ghibli`，识别 manifest 6 个声明 3D 工具且本机可用为空，角色 artifacts null），渲染 1280×720 12 fps 2.40s H.264/AAC 101043 bytes `38f834acfc4b127e…`，QA pass 8 项全 true、运动比例 22.37%、`character_qa_applicable: false`。标题/简报/重做原因中的虚构密钥与邮箱在项目、快照、审核面板、工作区与数据库均被脱敏且无原值；媒体完整 GET 200/95397 bytes 与输出 SHA 一致、Range 206 `bytes 0-99/95397` + ftyp、非法 Range 416、HEAD 200、下载附件名 `character-animation-9bb29903.mp4`；1280×774 与 390×844 无页面横向溢出（窄屏表格仅容器内滚动），重做按钮 44px，减少动画过渡 `0s`/动画 `none`。数据库 `user_version=33`、`foreign_key_check` 为空、费用仍 7 行无新增、外部付费/远端/网络声明均为零。验收后恢复 SQLite 备份并删除测试项目目录与上传素材，普通模式重启 Harness（5 进程、9222 关闭）自动迁移 v33 后动画表为空、既有 5 项目 / 130 素材 / 64 事件 / 7 费用一致。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T47/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`、`twoDOnly: true`、`threeDUsed: false`；自动化 E2E 记录外部 fetch 为空；实机仅使用本机合成虚构参考图与本机软件光栅化/FFmpeg/FFprobe/无头浏览器。
- 已知限制与后续事项：
  - 本机仅实现 2D 矢量软件光栅化；manifest 中的 3D 工具仅识别声明，不执行，3D 镜头明确拒绝。
  - 音轨为静音 AAC 占位（无旁白合成），已在界面与 sources 如实说明。
  - 修复了真实上游 manifest 使用 `tools_available`/`sub_stages` 声明工具而原解析器仅识别 `required_tools`/`optional_tools` 的问题，并新增回归单元测试。
  - 实机验收夹具已清理并恢复备份，真实渲染回归由 E2E 在临时目录重新生成验证。
  - 下一可执行任务：T48（cinematic / hybrid / documentary-montage）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T47；未 push）

---

## T48 — cinematic / hybrid / documentary-montage（2026-12-17）

- 状态：已通过
- 目标：分开启用电影短片、混合素材、纪录片；管理真实素材、故事结构、视频 provider、镜头连续性与音乐许可；每个开放模板有真实短样片、预算和许可记录；无可用工具时仅展示禁用理由。
- 修改文件：
  - 新增 `src/shared/openmontage/mediaPipeline.ts`：三种流水线、真实 manifest 信息、素材/镜头/连续性/音乐许可/预算/provider 状态、模板可用性、导入详情与渲染状态共享类型；远端工具前缀包含 `music_gen`。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `media_pipeline`。
  - 新增 `src/host/openmontage/MediaPipelineImport.ts`：解析真实上游 manifest 的 `required_tools`/`optional_tools`/`tools_available`/`sub_stages`，生成模板禁用理由；校验素材角色与 ffprobe、真实许可、音乐方案、镜头/hero/连续性、provider、playbook、比例、fps、预算与脱敏；来源键 `media-pipeline:<pipeline>:<hash12>`；镜头引用兼容 `assetId` 与 `mat-xx` 并规范为 `mat-xx`。
  - 新增 `src/host/openmontage/MediaPipelineRenderer.ts`：本机 FFmpeg/FFprobe 真实素材逐镜头裁剪/拼接/转场/ASS 字幕/音乐混音或显式静音，输出 `sample.mp4`、`story.json`、`licenses.json`、`budget.json`、`media-pipeline.sources.json` 等；支持媒体 Range/HEAD/416/下载。
  - 修改 `src/host/storage/migrations.ts`：迁移 v34 重建导入快照/链接表 CHECK 允许 `media_pipeline` 并保留既有数据；新增不可变 `video_project_media_pipelines`（索引与触发器）和可变 `video_project_media_pipeline_renders`。
  - 修改 `src/host/storage/videoProjectRepository.ts`：素材短片导入不可变保存/读取、渲染 upsert/读取（`output_json` 同步、失败清空）、级联删除与重复/哈希校验。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.openmontage.media.templates`、`.media.import`、`.media.render`、`.media.render.media` 路由；幂等/冲突/未批准门禁、错误码映射、事件与默认渲染器接入。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增素材短片模板/导入/详情/渲染/媒体 URL 客户端封装与类型导出。
  - 新增 `src/client/app/videoStudio/MediaPipelineLauncher.tsx`、`MediaPipelineReviewPanel.tsx`、`mediaPipeline.css`；修改 `VideoStudioPage.tsx`：素材短片导入弹窗（三模板、素材与许可、故事镜头/连续性/Hero、音乐方案、禁用理由）、审核面板（manifest/provider/素材/镜头/连续性/许可/预算/人工确认/渲染/成片/下载）与 `.pa-root` 容器查询/窄屏/减少动画样式。
  - 新增 `src/host/openmontage/MediaPipelineImport.test.ts`、`src/host/storage/videoProjectMediaPipelineRepository.test.ts`、`src/client/app/videoStudio/mediaPipelineReviewUi.test.tsx`、`src/host/openmontage/MediaPipeline.e2e.test.ts`。
  - 修改 `src/host/storage/videoProjectAnimationRepository.test.ts`、`videoProjectGithubRepository.test.ts`、`videoProjectReferenceRepository.test.ts`、`videoProjectScreenDemoRepository.test.ts`：schema version 断言更新至 34。
  - 新增 `docs/openmontage/evidence/T48/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T48 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/MediaPipelineImport.test.ts src/host/openmontage/MediaPipeline.e2e.test.ts src/host/storage/videoProjectMediaPipelineRepository.test.ts src/client/app/videoStudio/mediaPipelineReviewUi.test.tsx src/host/storage/videoProjectAnimationRepository.test.ts src/host/storage/videoProjectGithubRepository.test.ts src/host/storage/videoProjectReferenceRepository.test.ts src/host/storage/videoProjectScreenDemoRepository.test.ts src/host/storage/videoProjectRepository.test.ts src/host/openmontage/OpenMontageSecurity.test.ts src/host/openmontage/PipelineService.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/host/openmontage/HostApi.e2e.test.ts`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - 回归聚焦测试 13 files / 91 tests passed：素材短片导入 7（真实 manifest 工具解析/禁用理由/导入提取与脱敏/assetId 引用/拒绝矩阵）、存储 4（v34 表/索引/触发器与 `media_pipeline`、不可变/重复/级联、渲染 upsert/失败清空、v33→v34 迁移保留数据）、审核 UI 4、真实 E2E 2（三模板真实 SQLite/路由/FFmpeg 渲染/交付 JSON/媒体 Range/HEAD/416/下载/外部 fetch）、既有存储/仓库 26、安全 18、流水线服务 9、视频工坊 UI 2、Host API E2E 19。
  - `pnpm build`：退出码 0（tsdown ESM 28 files，3771.47 kB）；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。
  - 实机界面验收：真实 Harness 中通过「拍片哥工作台 → AI 视频工坊 → 电影短片/混合/纪录片」用本机合成的虚构 `clip.mp4`/`still.png`/`bgm.wav` 完成三模板：
    - cinematic `1479c7af…`：2 镜头 2.40s、flat-motion-graphics（recommended）、CNY 预算上限 1000、3 素材/3 许可（含 CC-BY-4.0 音乐）、音乐已混音；真实渲染 1280×720 12fps 2.40s H.264/AAC 236320 B，SHA `ba9776bfa4fd2d27…`；`project.created` + `media.pipeline.rendered`。
    - hybrid `527d6206…`：1 镜头 1.50s、clean-professional、1:1、显式静音 opt-out、CNY 预算上限 500；真实渲染 1080×1080 12fps 1.50s H.264/AAC 190842 B，SHA `078a63bccaee1949…`，`musicMixed: false`。
    - documentary-montage `138d6936…`：3 镜头 2.80s（2 hero）、9:16、custom playbook、CNY 预算上限 1000、3 素材含已声明许可音乐；真实渲染 720×1280 12fps 2.80s H.264/AAC 220059 B，SHA `8432ce196e23125b…`，`musicMixed: true`。
    - 三个项目数据库均为 `source_type=media_pipeline`、草稿/r1、不可变提取与 `succeeded`/`approved` 渲染状态（付费/远端/网络均 false/0/false）；`renders/media-pipeline/` 包含成片、story/licenses/budget/sources JSON，文件 SHA 与 DB 一致；`sources.json` 声明本机真实素材/用户上传/无远端 provider/零付费；`licenses.json` 逐项 `declared: true`；`budget.json` `actualCostMinor: 0` 与预算上限一致。
    - 媒体路由：完整 GET 200（220059 B、`video/mp4`、`Accept-Ranges: bytes`）、Range 206 `bytes 0-99/220059`、HEAD 200、非法 Range 416 `bytes */220059`、下载附件名 `documentary-montage-138d6936.mp4`。
    - 禁用模板：临时移走本机 `hybrid.yaml` 后弹窗显示「模板不可用：未找到流水线 manifest：hybrid」且提交按钮禁用；已恢复 manifest。
    - 响应式/减少动画：1280×774 截图正常；390×844 文档/`.pa-root`/审核面板/弹窗面板均无页面级横向溢出（弹窗 373/373）；`prefers-reduced-motion: reduce` 命中。
  - 清理与恢复：删除 3 个测试项目目录与 10 个合成上传素材，恢复验收前 SQLite 备份并普通模式重启 Harness；`user_version=34`、`foreign_key_check` 为空、既有 5 项目保留、素材短片表为空、验收时间窗上传素材 0。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T48/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；自动化 E2E 外部 fetch 仅模板封面静态资源；实机仅使用本机合成虚构素材与本机 FFmpeg/FFprobe。
- 已知限制与后续事项：
  - 本地仅开放 FFmpeg 真实上传素材合成；远端检索/生成 provider 与付费调用均禁用并在界面/交付清单中逐项展示禁用理由。
  - 修复了真实 UI 镜头素材引用 `assetId` 与宿主规范化 `mat-xx` 不一致的集成问题，并补充回归测试。
  - 实机验收夹具已清理并恢复备份，真实渲染回归由 E2E 在临时目录重新生成验证。
  - 下一可执行任务：T49（clip-factory / podcast-repurpose）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T48；未 push）

---

## T49 — clip-factory / podcast-repurpose（2026-12-17）

- 状态：已通过
- 目标：从授权长视频抽取带时间码转录、精彩片段与竖屏/横屏裁切，保留原时间码、说话人与逐字字幕，生成多个候选片段供审核并本机渲染；真实长视频输出至少两段可播放、时间码可追溯短视频，字幕不越界、不虚构说话内容。
- 修改文件：
  - 新增 `src/shared/openmontage/clipPipeline.ts`：切片流水线、manifest、源视频许可、转录分段/说话人、候选片段、字幕安全区策略、预算、provider/capabilities、模板可用性、导入详情与渲染输出共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `clip_pipeline`。
  - 新增 `src/host/openmontage/ClipPipelineImport.ts`：动态解析真实上游 manifest（含 `tools_available`/子阶段工具）、禁用理由；解析内嵌/用户 SRT/VTT/`[时码]` 转录（兼容未闭合 VTT `<v>` 标签，纯文本无时间码拒绝），提取确定性候选片段与逐字字幕行；校验许可、源视频音画流、playbook/比例/帧率/候选数/时长/预算/provider；敏感文本脱敏；来源键 `clip-pipeline:<pipeline>:<hash12>`。
  - 新增 `src/host/openmontage/ClipPipelineRenderer.ts`：本机 FFmpeg/FFprobe 真实裁切、按比例居中裁切（竖屏/方形/横屏）、ASS 字幕安全区烧录并保留源音频；输出候选 MP4/ASS/SRT、transcript/candidates/licenses/budget/sources 清单；媒体 Range/HEAD/416/下载；零付费/零远端/网络声明。
  - 修改 `src/host/storage/migrations.ts`：迁移 v35 重建导入快照/链接表 CHECK 允许 `clip_pipeline` 并保留既有数据；新增不可变 `video_project_clip_pipelines`（索引与不可变触发器）和可变 `video_project_clip_pipeline_renders`。
  - 修改 `src/host/storage/videoProjectRepository.ts`：切片导入不可变保存/读取、渲染 upsert/读取（`output_json` 同步、失败清空）、级联删除与重复/哈希校验。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.openmontage.clip.templates`、`.clip.import`、`.clip.render`、`.clip.render.media` 路由；幂等/冲突/未批准门禁、错误码映射、事件与默认渲染器接入。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增切片模板/导入/详情/渲染/媒体 URL 客户端封装与类型导出。
  - 新增 `src/client/app/videoStudio/ClipPipelineLauncher.tsx`、`ClipPipelineReviewPanel.tsx`；修改 `VideoStudioPage.tsx`：长视频/播客切片导入弹窗与审核面板（模板/playbook/比例/帧率/候选数/预算、源视频与许可、粘贴/上传/内嵌转录、候选时间码与说话人表、字幕安全区策略、人工确认与初始禁用渲染、逐候选播放/下载/规格与交付清单），修正分段/候选从 1 开始的编号；复用 `mediaPipeline.css` 与 `.pa-root` 容器查询窄屏、44px 主要控件、减少动画降级。
  - 新增 `src/host/openmontage/ClipPipelineImport.test.ts`、`src/host/storage/videoProjectClipPipelineRepository.test.ts`、`src/client/app/videoStudio/clipPipelineReviewUi.test.tsx`、`src/host/openmontage/ClipPipeline.e2e.test.ts`。
  - 修改 `src/host/storage/videoProjectAnimationRepository.test.ts`、`videoProjectGithubRepository.test.ts`、`videoProjectMediaPipelineRepository.test.ts`、`videoProjectReferenceRepository.test.ts`、`videoProjectScreenDemoRepository.test.ts`：schema version 断言更新至 35。
  - 新增 `docs/openmontage/evidence/T49/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T49 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/ClipPipeline.e2e.test.ts`
  - `pnpm vitest run src/host/openmontage/ClipPipelineImport.test.ts src/host/openmontage/ClipPipeline.e2e.test.ts src/host/storage/videoProjectClipPipelineRepository.test.ts src/client/app/videoStudio/clipPipelineReviewUi.test.tsx src/host/storage/videoProjectAnimationRepository.test.ts src/host/storage/videoProjectGithubRepository.test.ts src/host/storage/videoProjectReferenceRepository.test.ts src/host/storage/videoProjectScreenDemoRepository.test.ts src/host/storage/videoProjectMediaPipelineRepository.test.ts src/host/storage/videoProjectRepository.test.ts src/host/openmontage/OpenMontageSecurity.test.ts src/host/openmontage/PipelineService.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/host/openmontage/HostApi.e2e.test.ts`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - 回归聚焦测试 14 files / 95 tests passed：切片导入 6（真实 manifest 解析/禁用理由/转录解析与拒绝矩阵/确定性候选/字幕换行与安全区/脱敏）、存储 4（v35 表/索引/触发器与 `clip_pipeline`、不可变/重复/级联、渲染 upsert/失败清空、v34→v35 迁移保留数据）、审核 UI 4、真实 E2E 3（真实 SQLite/路由/FFmpeg 渲染/ASS 逐字与安全区/交付 JSON/媒体 Range/HEAD/416/下载/外部 fetch 为空；podcast 粘贴与内嵌字幕、拒绝矩阵；缺失 manifest 禁用理由）；既有存储仓库 26、安全 18、流水线服务 9、视频工坊 UI 2、Host API E2E 19。
  - `pnpm build`：退出码 0（tsdown ESM 28 files，3883.95 kB）；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。
  - 实机界面验收：真实 Harness 中通过「拍片哥工作台 → AI 视频工坊 → 长视频/播客切片」用本机合成虚构 12s 640×360 30fps H.264/AAC `long-video.mp4` 与 4 段×3s 带说话人时间码 SRT 完成两模板：
    - `clip-factory` 草稿 `65e6b40c…`（来源 `clip-pipeline:clip-factory:dacadb5abec2`，9:16 720×1280 24fps，clip-factory v2.0，2 个远端/生成工具禁用）：2 个候选 `candidate-01` `00:00:00.000–00:00:09.000`（seg-001–003，说话人A/B，3 行字幕）与 `candidate-02` `00:00:09.000–00:00:12.000`（seg-004，说话人B，1 行字幕）；确认前禁用门禁生效；界面渲染成功，两个 `<video>` readyState=4、720×1280、9.00s/3.00s 无错误，文件 177687 B（SHA `9b2e66ec4e5c…`）/61092 B（SHA `e74b2938271a…`）为 H.264/AAC；ASS `PlayResX 720/PlayResY 1280/WrapStyle 2`，最长行 20/21 字符（≤24）、行 1、结束 9s/3s 未越界、ASS 文本与计划逐字一致；sources/licenses/budget JSON 声明本机真实源、转录来自提供文本、不虚构说话/字幕、安全区内、零付费/远端/网络。
    - `podcast-repurpose` 草稿 `6d209a16…`（来源 `clip-pipeline:podcast-repurpose:67a470040c4a`，16:9 1280×720 12fps，podcast-repurpose v2.0）：2 个候选同样保留原时间码与显式说话人；界面渲染成功，两个 `<video>` readyState=4、1280×720、9.00s/3.00s，文件 169505 B（SHA `f33bfa6247f6…`）/58955 B（SHA `c319b7610905…`）为 H.264/AAC；ASS `PlayResX 1280/PlayResY 720/WrapStyle 2`，最长行 20/21 字符（≤43）、文本逐字一致、未越界。
    - 数据库两个项目均 `source_type=clip_pipeline`/`source_revision=1`，不可变提取 1 条、渲染 `succeeded/approved`（付费/远端/网络均 false/0/false），事件 `project.created` + `clip.pipeline.rendered`；文件 SHA/大小与数据库一致。媒体路由同源实测：完整 GET 200（177687/169505 B、`video/mp4`、`Accept-Ranges: bytes`）、默认候选 GET 200、Range 206 `bytes 0-99/<size>`、HEAD 200 空体、非法 Range 416 `bytes */<size>`、`download=1` 附件 `clip-factory-65e6b40c-candidate-02.mp4` / `podcast-repurpose-6d209a16-candidate-02.mp4`、未知候选 422 `CLIP_PIPELINE_INVALID`。
    - 响应式/可达性：1280×774 无横向溢出；390×844 文档/`.pa-root`/审核面板/弹窗无页面级横向溢出（审核面板 364.6/363）；`prefers-reduced-motion: reduce` 命中，`.pa-clip` 动画/过渡降为 `1e-05s`；渲染按钮高度 44px。
  - 清理与恢复：删除 2 个测试项目目录与 2 个合成上传素材文件，恢复验收前 SQLite 备份并普通模式重启 Harness；`user_version=35`、`foreign_key_check` 为空、既有 5 项目 / 130 素材 / 64 事件保留、切片提取/渲染表为空、9222 关闭。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T49/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；自动化 E2E 外部 fetch 为空；实机仅使用本机合成虚构长视频/SRT 与本机 FFmpeg/FFprobe。
- 已知限制与后续事项：
  - 本机未配置离线 ASR，转录仅来自源视频内嵌字幕或用户提供带时间码文本；纯文本无时间码明确拒绝，不推测时间码、说话人或说话内容。
  - 本地仅开放 `local-ffmpeg-clips`；manifest 声明的远端检索/生成工具全部禁用并逐项展示禁用理由。
  - 修复了 VTT 未闭合 `<v>` 标签导致说话人被识别为未标注的问题，以及审核界面分段/候选编号从 0 开始的显示问题，并补充回归测试。
  - 实机验收夹具已清理并恢复备份，真实渲染回归由 E2E 在临时目录重新生成验证。
  - 下一可执行任务：T50（talking-head / avatar-spokesperson）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T49；未 push）

---

## T50 — talking-head / avatar-spokesperson（2026-12-17）

- 状态：已通过
- 目标：区分真实口播素材剪辑与数字人供应商；验证授权头像/声音、实际接口及唇同步能力，成本先确认；无 provider 或授权时禁用数字人，不冒充实时视频通话；交付本机真实授权的口播短片与人工唇同步复核。
- 修改文件：
  - 新增 `src/shared/openmontage/spokespersonPipeline.ts`：口播/数字人流水线、真实 manifest、源视频许可、带时间码转录与说话人、逐段剪辑计划、字幕安全区、`consent` 授权与成本确认、唇同步人工复核、预算、provider/capabilities、模板可用性、导入详情与渲染输出共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `spokesperson_pipeline`。
  - 新增 `src/host/openmontage/SpokespersonPipelineImport.ts`：动态解析真实上游 manifest、区分真实口播与数字人供应商、生成禁用理由；校验授权与成本确认、许可、音画流、带时间码转录/内嵌字幕、playbook/比例/帧率/时长/预算/provider；逐段确定性剪辑计划与逐字字幕行；敏感文本脱敏；来源键 `spokesperson-pipeline:<pipeline>:<hash12>`。
  - 新增 `src/host/openmontage/SpokespersonRenderer.ts`：本机 FFmpeg/FFprobe 逐段裁切、拼接、按比例居中裁切、ASS 字幕烧录并保留源音轨同步；输出 MP4 与 ASS/SRT/transcript/edit-plan/licenses/consent/budget/sources 清单矩阵；媒体 Range/HEAD/416/下载；零付费/零远端/零网络/非实时视频通话/不克隆声音/不合成数字人声明。
  - 修改 `src/host/storage/migrations.ts`：迁移 v36 重建导入快照/链接表 CHECK 允许 `spokesperson_pipeline` 并保留既有数据；新增不可变 `video_project_spokesperson_pipelines`（来源索引与不可变触发器）和可变 `video_project_spokesperson_renders`。
  - 修改 `src/host/storage/videoProjectRepository.ts`：口播导入不可变保存/读取、渲染状态 upsert/读取（`output_json` 同步、失败清空）与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.openmontage.spokesperson.templates`、`.spokesperson.import`、`.spokesperson.render`、`.spokesperson.render.media` 路由；将 API/提取字段统一为 `consent`/`consentPath` 以避免 Harness 输出脱敏误伤；幂等/冲突、批准与唇同步门禁、错误码映射、事件与默认渲染器接入。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增口播模板/导入/详情/渲染/媒体 URL 客户端封装与类型导出。
  - 新增 `src/client/app/videoStudio/SpokespersonLauncher.tsx`、`SpokespersonReviewPanel.tsx`；修改 `VideoStudioPage.tsx`、`mediaPipeline.css`：AI 视频工坊「口播/数字人」入口、禁用模板理由、源视频与许可/授权/成本确认、粘贴/上传/内嵌转录、零付费/仅本机徽标、数字人供应商逐项禁用理由、转录与逐段剪辑计划时间码、唇同步人工复核、字幕安全区、预算/许可、脱敏提示、人工确认门禁、成片/下载/交付清单；`.pa-root` 作用域、容器查询窄屏、44px 主要控件与减少动画降级。
  - 新增 `src/host/openmontage/SpokespersonPipelineImport.test.ts`、`src/host/storage/videoProjectSpokespersonRepository.test.ts`、`src/client/app/videoStudio/spokespersonReviewUi.test.tsx`、`src/host/openmontage/Spokesperson.e2e.test.ts`。
  - 修改 `src/host/storage/videoProjectAnimationRepository.test.ts`、`videoProjectClipPipelineRepository.test.ts`、`videoProjectGithubRepository.test.ts`、`videoProjectMediaPipelineRepository.test.ts`、`videoProjectReferenceRepository.test.ts`、`videoProjectScreenDemoRepository.test.ts`：schema version 断言更新至 36。
  - 新增 `docs/openmontage/evidence/T50/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T50 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/Spokesperson.e2e.test.ts`
  - `pnpm vitest run src/host/openmontage/SpokespersonPipelineImport.test.ts src/host/storage/videoProjectSpokespersonRepository.test.ts src/client/app/videoStudio/spokespersonReviewUi.test.tsx src/host/openmontage/Spokesperson.e2e.test.ts`
  - `pnpm build`；`bash scripts/deploy.sh`；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - 聚焦测试 4 files / 14 tests passed：口播导入 4（真实 manifest 解析/talking-head 启用与数字人保留禁用、剪辑计划与零费用声明/字幕事件、拒绝矩阵：数字人 provider/授权/成本/许可/源音画/无时间码/参数/模板、脱敏）、存储 3（v36 表/索引/触发器与 `spokesperson_pipeline`、不可变/重复/级联、渲染 upsert/失败清空、v35→v36 迁移保留既有数据）、审核/入口 UI 4、真实 E2E 3（真实 SQLite/路由/FFmpeg 渲染/跳过指定段/ASS 逐字与安全区/交付 JSON/媒体 Range/HEAD/416/下载/外部 fetch 为空；内嵌字幕提取；缺失 manifest 禁用模板与导入拒绝）。
  - `pnpm build`：退出码 0（tsdown ESM 28 files，3994.24 kB；client.js 12230.23 kB）；`bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。
  - 实机界面验收：真实 Harness 中通过「拍片哥工作台 → AI 视频工坊 → 口播/数字人」用本机合成虚构 12s 640×360 30fps H.264/AAC `talking-source.mp4` 与 3 段×3s 带说话人 SRT：
    - 真实模板 `talking-head v2.0`（manifest 哈希 `52b4ceb7a21c4d7c…`，唇同步模式 `original_footage_preserved`）；`avatar-spokesperson` 下禁用理由说明 heygen_avatar/talking_head/lip_sync 未接入且未验证接口/授权头像与音色/唇同步能力，禁止伪造数字人或冒充实时通话，provider 全部不可用且提交禁用。
    - 上传源视频并填写许可 `owner-produced`、虚构出镜人/作者、成本确认与画面/声音授权、粘贴 SRT 后创建草稿 `4ac4a255…`（9:16 720×1280 24fps，最长 20s，预算 CNY 10.00）。审核面板显示「授权口播 · 零付费」「零付费（paidCalls: false）」「仅本机 FFmpeg 剪辑 · 无远端/网络」，provider `local-ffmpeg-talking-head`、数字人供应商可用 false、实时视频通话 false、remoteCalls 0、networkUsed false；3 项数字人供应商均逐项禁用并说明原因；转录 3 段 2 位说话人；剪辑计划 `transcript_segment_cuts` 3 段/3 次裁切/总时长 9.00s，源时间码 0/3/6s 对应输出 0–3/3–6/6–9s；字幕安全区 720×1280 9:16 Microsoft YaHei 26px；估算成本 0.00 上限 10.00。
    - 门禁：未确认时渲染按钮禁用；仅勾选计划确认后仍禁用并提示完成唇同步人工复核；两项均确认后启用并渲染成功。`<video>` `readyState=4`、720×1280、9s、无错误；文件 995593 B、SHA `7f08a3490a10b33f…`，ffprobe 为 H.264 720×1280 24fps + AAC 48000Hz 2 声道 9.000000s；ASS `PlayResX 720/PlayResY 1280/WrapStyle 2`、Microsoft YaHei 26、MarginL/R 40、MarginV 70，3 条 Dialogue 逐字保留说话人与 3 段文本；SRT/transcript 同文本；界面显示人工复核 `manual / accepted`、3 段字幕 3 行/3 事件、安全区内 true。
    - 交付清单：`consent.json` 顶层 `consent` + `lipSync` + `lipSyncReview`，声明画面/声音授权 true、`avatarSynthesized/voiceCloned/realtimeVideoCall` false；`budget.json` 估算 0、paidCalls false、remoteCalls 0、networkUsed false；`edit-plan.json` `transcript_segment_cuts` 3 段总时长 9；`licenses.json` 含许可与 consent；`spokesperson.sources.json` 声明 localOnly/真实上传源/转录来自提供文本/不虚构说话/不克隆声音/不合成数字人/未用 provider 唇同步/原声画保留/人工复核必需且已确认/字幕烧录且安全区内/数字人供应商不可用/非实时通话/remoteProvidersUsed 空/零付费零远端零网络。
    - 媒体路由（真实 Harness 页面同源 fetch）：HEAD 200 空体（`video/mp4`、`Accept-Ranges: bytes`）、Range 206 `bytes 0-99/995593` 100 B、非法 Range 416 `bytes */995593`、`download=1` 附件 `talking-head-4ac4a255.mp4`。
    - 响应式与可达性：1280×774 截图正常；430×900 文档/`.pa-root`/审核面板无页面级横向溢出（审核面板宽 389.6/滚动 388），窄屏导入弹窗正常；`prefers-reduced-motion: reduce` 命中；渲染主要按钮高度 44px。
  - 清理与恢复：删除验收项目目录与合成上传素材，恢复验收前 SQLite 备份并普通模式重启 Harness；`user_version=36`、`foreign_key_check` 为空、既有 5 项目 / 130 素材 / 64 事件保留、口播提取/渲染表为空、测试项目/素材不存在、9222 调试端口关闭。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T50/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；自动化 E2E 外部 fetch 为空；实机仅使用本机合成虚构口播视频/SRT 与本机 FFmpeg/FFprobe。
- 已知限制与后续事项：
  - 本机未配置已验证的数字人供应商（HeyGen/talking_head/lip_sync 等未接入），`avatar-spokesperson` 模板与 provider 保持禁用并逐项展示禁用理由；本机仅实现 `talking-head` 的授权真人口播素材剪辑。
  - 为兼容 Harness 通用敏感字段脱敏规则，对外字段统一命名为 `consent`/`consentPath`，避免含 `authorization` 的键被宿主替换为 `[REDACTED]`。
  - 实机验收夹具已清理并恢复备份，真实渲染回归由 E2E 在临时目录重新生成验证。
  - 下一可执行任务：T51（localization-dub 视频翻译）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T50；未 push）

---

## T51 — localization-dub 视频翻译（2026-12-17）

- 状态：已通过
- 目标：实际完成带时间码原语转录的翻译、逐段对齐、本机 TTS、替换音轨与字幕，保留语义与原视频时序；交付原语/目标语 SRT、独立原语版本与目标语配音版本，并在渲染前完成译文/时序/发音人工复核。
- 修改文件：
  - 新增 `src/shared/openmontage/localizationDub.ts`：视频翻译 pipeline、真实 manifest、语言对、带时间码转录、翻译结果与后端、音频对齐计划、字幕策略、`consent` 授权与成本确认、人工复核、预算、provider/capabilities、模板可用性、导入详情与渲染输出共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `localization_dub`。
  - 新增 `src/host/openmontage/LocalizationDubImport.ts`：真实 manifest 解析与禁用理由、源视频/许可/转录时间码/语言/授权/成本/预算/provider/TTS 校验、敏感文本脱敏与来源键；`preflightLocalizationDubImport` 在任何真实回环翻译调用前完成校验。
  - 新增 `src/host/openmontage/LocalizationDubRenderer.ts`：仅调用本机回环文本后端（Muse2API/llm-text）做结构化逐段翻译，复用 T35 Windows SAPI TTS，按源时间码 `atempo`/补静音对齐并替换音轨，本机 FFmpeg 烧录目标语 ASS、输出独立原语 MP4 与原语/目标语 SRT，交付 plan/ASS/SRT/licenses/consent/budget/sources 清单矩阵与零付费/仅回环/不克隆/无 provider 唇同步声明；媒体 Range/HEAD/416/下载；`lip_sync` 因 Mimi 接口未核验保持禁用。
  - 修改 `src/host/openmontage/ClipPipelineRenderer.ts`：`wrapSubtitleText` 对含空格文本按词换行（超长单词硬切），无空格文本保持按字符换行，避免英文单词被拆开；修改 `ClipPipelineImport.test.ts` 补充回归断言。
  - 修改 `src/host/storage/migrations.ts`：迁移 v37 重建导入快照/链接表 CHECK 允许 `localization_dub` 并保留既有数据；新增不可变 `video_project_localization_dubs` 与可变 `video_project_localization_dub_renders`。
  - 修改 `src/host/storage/videoProjectRepository.ts`：视频翻译导入不可变保存/读取、重复校验、渲染 upsert/失败清空与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.openmontage.localization.templates`、`.localization.import`、`.localization.render`、`.localization.render.media` 路由；导入前 preflight、幂等/冲突、渲染门禁、错误码映射、事件 `project.created` / `localization.dub.rendered` 与默认渲染器接入。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增视频翻译模板/导入/详情/渲染/媒体 URL 客户端封装与类型导出。
  - 新增 `src/client/app/videoStudio/LocalizationDubLauncher.tsx`、`LocalizationDubReviewPanel.tsx`、`localizationDub.css`；修改 `VideoStudioPage.tsx`：AI 视频工坊「视频翻译与配音」入口、零付费/本机回环徽标、语言对/后端/模式/manifest/playbook/provider/唇同步禁用说明、源视频许可与探测、转录/译文/对齐/字幕安全区/预算/许可/脱敏提示、人工复核 4 项确认、双 `<video>` 与下载/交付清单；`.pa-root` 作用域、容器查询窄屏、44px 主要控件与减少动画降级。
  - 新增 `src/host/storage/videoProjectLocalizationDubRepository.test.ts`、`src/client/app/videoStudio/localizationDubReviewUi.test.tsx`、`src/host/openmontage/LocalizationDub.e2e.test.ts`；修改 7 个存储仓库测试 schema version 断言至 37。
  - 新增 `docs/openmontage/evidence/T51/COMMANDS.md`、更新 `docs/openmontage/PROGRESS.md`、仅将 `IMPLEMENTATION.md` T51 复选框改为 `[x]`。
- 实际测试命令：
  - `pnpm typecheck`
  - `pnpm vitest run src/host/openmontage/LocalizationDub.e2e.test.ts`
  - `pnpm vitest run src/host/openmontage/ClipPipelineImport.test.ts src/host/openmontage/ClipPipeline.e2e.test.ts src/host/openmontage/LocalizationDub.e2e.test.ts src/host/openmontage/Spokesperson.e2e.test.ts src/host/storage/videoProjectLocalizationDubRepository.test.ts src/host/storage/videoProjectClipPipelineRepository.test.ts src/client/app/videoStudio/localizationDubReviewUi.test.tsx`
  - `pnpm build`；`bash scripts/deploy.sh`（修复换行前后各一次）；实机 Harness CDP 界面验收（已恢复备份并清理）
- 测试结果（退出码及关键输出）：
  - `pnpm typecheck`：退出码 0。
  - T51 存储 3 tests（v37 表/索引/触发器与 `localization_dub`、不可变/重复/级联、渲染 upsert/失败清空、v36→v37 迁移保留数据）、审核/入口 UI 6 tests（入口按钮、模板摘要、译文对照、人工确认门禁、双播放器/下载、CSS 作用域/容器查询/减少动画）、真实 E2E 2 tests（真实 SQLite/Host 路由/FFmpeg/FFprobe/Windows SAPI/回环翻译服务；校验前 0 次翻译调用；导入/重复 409/详情/门禁/真实渲染/ASS 与 SRT/交付 JSON/媒体 Range/HEAD/416/下载/DB 记录与事件/外部 fetch 为空；无回环后端时模板不可用并拒绝导入）。
  - 修复换行后相关回归 7 files / 27 tests passed（含 T49 剪辑、T50 口播、T51 全部；`ClipPipelineImport.test.ts` 新增英文按词换行与超长单词硬切断言）。
  - `bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。
  - 实机界面验收：真实 Harness 中通过「拍片哥工作台 → AI 视频工坊 → 视频翻译与配音」以本机合成 8s 640×360 30fps 虚构视频与 2 段中文 SRT，使用本机回环 Muse2API `muse-spark` 真实翻译 1 次，创建草稿 `b927e2c8…`（zh-CN → en-US，localization-dub v2.0，预算 CNY 10.00，预计 0.00）：审核面板展示 `muse2api · muse-spark`（backendId backend-10、仅 loopback）、调用 1 次、2 段译文（`Hello everyone, this is a fictional authorized product video.` / `Please follow the camera to learn how to use it.`）、源时间码 0–4s/4–8s 对齐、字幕 640×360 16:9 Microsoft YaHei 18px、唇同步 `lipsync_disabled_unverified`；门禁逐级生效（未确认禁用 → 仅计划确认仍禁用 → 译文/时序/发音均确认后启用）。真实渲染成功（Microsoft Zira Desktop + FFmpeg）：双 `<video>` readyState=4、640×360、8s；`b927e2c8-dub.mp4` 682618 B 与 `b927e2c8-original.mp4` 637358 B 均为 H.264+AAC 8.000000s；`target.ass` PlayResX 640/PlayResY 360、2 条 Dialogue；修复后 `target.srt`/ASS 英文按词换行（`product` / `video.`），`original.srt` 原语 2 段；`localization-dub.sources.json` 声明 translationBackendKind muse2api、loopback true、translationActual/ttsActual true、voiceCloned/providerLipSyncUsed false、originalAudioReplaced true/originalAudioRetained false、paidCalls false、remoteCalls 0、networkUsed false；`consent.json`/`budget.json`/`plan.json` 完整。媒体路由实测 GET dub 200、Range 206 `bytes 0-99/682618`、HEAD 200 空体、非法 Range 416、GET original 200、未知 track 404、download 附件；响应式 1280×774 与 430×900 无页面级横向溢出（430 窄屏弹窗 413/413），减少动画命中，渲染按钮 44px。
  - 清理与恢复：删除验收项目目录与合成上传素材，恢复验收前 SQLite 备份，普通模式重启 Harness 自动迁移至 v37；`user_version=37`、`foreign_key_check` 为空、既有 5 项目 / 130 素材 / 64 事件保留、视频翻译表 0 行、测试项目/素材不存在、9222 调试端口关闭。
- 真实产物/报告相对路径：
  - `docs/openmontage/evidence/T51/COMMANDS.md`
- 费用与远端任务记录：全程未调用付费 API、未发起付费远端任务；仅使用用户已授权的本机回环 Muse2API 完成 1 次真实翻译（muse-spark），并调用本机 Windows SAPI TTS 与本机 FFmpeg/FFprobe；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；自动化 E2E 外部 fetch 为空。
- 已知限制与后续事项：
  - 翻译仅允许本机回环文本后端（Muse2API/llm-text），不调用远端付费翻译服务；本机 TTS 使用 Windows SAPI，不做声音克隆与 provider 唇同步。
  - Mimi 接口未找到可核验的公开仓库/安装/契约，按未核验禁用处理（`lip_sync` 保持禁用并展示理由）。
  - 本机 Muse2API 验收时曾出现无头浏览器会话失联（502），通过其管理端账号测试接口重新拉起后恢复；验收期间仅 1 次真实翻译调用。
  - 修复了共享字幕换行按字符硬切导致英文单词断开的问题，并补充回归测试。
  - 实机验收夹具已清理并恢复备份，真实渲染回归由 E2E 在临时目录重新生成验证。
  - 下一可执行任务：T52（系列、角色资产与模板库）
  - 未做 git push，未发布正式版本
- Commit：本地提交（T51；未 push）
