# T03 可编程 Agent Runner 验证命令与结果

日期：2026-12-15
OpenMontage commit：`f8caaff1a75e4ebd231748890d311dd7bed89e41`

> 说明：所有私有工作目录、日志与凭据均不进入仓库；下列变量为占位路径。运行依赖从本机 Harness 安装目录启动内置 CLI，使用隔离的 `DSH_HOME` 和启动环境已有的 `DEEPSEEK_API_KEY`，未修改用户 Harness 配置。

## 1. 环境与路径占位

```bash
POC="<private>/openmontage/poc/T03"                       # 私有 PoC 根目录（含 dsh-home/、workspace/stage/、logs/）
ENGINE="<private>/openmontage/engines/<commit>"           # T01/T02 固定 commit 引擎目录
EXE="<Harness install>/DeepSeek Harness.exe"
BIN="<Harness install>/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"
STAGE="$POC/workspace/stage"
```

Harness 运行时：Electron 44.11.5 / Node 24.22.3（`ELECTRON_RUN_AS_NODE=1`）；headless profile 默认 provider `deepseek-official`、model `deepseek-flash`。

## 2. Harness API / CLI 能力核对

- 通过本机 `app.asar` 读取运行时包 README/类型声明：`dsh-agent`、`dsh-agent-loop`、`dsh-tools`、`dsh-llm`、`dsh-sdk-protocol`、`dsh-sdk-jsonrpc-server`、`dsh-headless`。
- 核对到的关键接口：`ctx.agents.create/resume`、`AgentHandle.agent.followup/steer/inject/cancel(cause,{keepInbox})/whenIdle`、`AgentHandle.dispose`、`agent/*` 事件、`ctx.tools.execute` / `defineTool`、`ctx.llm.stream/prepareCall`，以及 SDK JSON-RPC `session/prompt|query|resume|wait` 与 `approval/request` 等。详见 `capability-matrix.md`。
- headless CLI 帮助确认：`--json`、`--session-id <id>`、`--permission-mode <preset>`、`--approval-policy ask|never`、`--add-dir <path>`；退出码 0=完成、1=中止/错误。

## 3. 隔离配置与最小探测

```bash
export POC="$(cygpath -w "$HOME/.dsh/paipiange/openmontage/poc/T03")"
mkdir -p "$POC/dsh-home" "$POC/workspace/stage/input" "$POC/workspace/stage/output" "$POC/logs"
export DSH_HOME="$POC/dsh-home"
export ELECTRON_RUN_AS_NODE=1 PYTHONUTF8=1
export EXE=... BIN=...
cd "$POC/workspace"
timeout 120 "$EXE" "$BIN" --profile headless --json \
  --permission-mode workspace-write --approval-policy never \
  "Reply with exactly the two characters: OK" \
  > "$POC/logs/headless-ok.jsonl" 2> "$POC/logs/headless-ok.stderr"
```

结果：退出码 0，耗时约 5s；NDJSON 事件序列包含 `session` → `status` → `text(OK)` → `final`；`final.reason.kind=completed`；默认 provider/model 为 `deepseek-official / deepseek-flash`。

## 4. 真实阶段产物生成（research_brief）

将上游阶段依赖文件复制到私有 `STAGE/input/`（不复制进主仓库）：`AGENT_GUIDE.md`、`PROJECT_CONTEXT.md`、`pipeline_defs/animated-explainer.yaml`、`skills/pipelines/explainer/research-director.md`、`schemas/artifacts/research_brief.schema.json`，并写入合成测试资料包 `fixture/source_pack.md` 与任务说明 `fixture/task.txt`。

```bash
cd "$STAGE"
timeout 300 "$EXE" "$BIN" --profile headless --json \
  --permission-mode workspace-write --approval-policy never - < task.txt \
  > "$POC/logs/stage-run.jsonl" 2> "$POC/logs/stage-run.stderr"
```

结果：
- 退出码 0，耗时 59s；`final.reason.kind=completed`，最终文本“已写入 `output/research_brief.json`。”
- 事件计数：`session=1`、`status=20`、`thinking=9`、`tool_call=8`、`tool_result=8`、`text=1`、`final=1`。
- 工具调用：`read(AGENT_GUIDE.md)`、`read(pipeline_defs/animated-explainer.yaml)`、`read(skills/pipelines/explainer/research-director.md)`、`read(schemas/artifacts/research_brief.schema.json)`、`read(source_pack.md)`、`glob(output/**)`、`write(output/research_brief.json)`、`read(output/research_brief.json)`。
- 产物：`sample/research_brief.json`（14,792 bytes，UTF-8；合成夹具，metadata.fixture=true）。

使用 OpenMontage 引擎 venv 真实校验：

```bash
cd "$ENGINE/repo"
"$ENGINE/venv/Scripts/python.exe" -c \
  "import json,sys; from schemas.artifacts import validate_artifact; p=sys.argv[1]; data=json.load(open(p,encoding='utf-8')); validate_artifact('research_brief', data); print('SCHEMA_VALID research_brief'); print('sources=',len(data['sources']),'data_points=',len(data['data_points']),'angles=',len(data['angles_discovered']),'existing=',len(data['landscape']['existing_content']))" \
  "$(cygpath -w "$POC/workspace/stage/output/research_brief.json")"
```

结果：

```text
SCHEMA_VALID research_brief
sources= 9 data_points= 9 angles= 4 existing= 3
```

## 5. 会话恢复

```bash
cd "$STAGE"
timeout 150 "$EXE" "$BIN" --profile headless --json \
  --session-id "session-dd4b1f1c-6cb8-4e31-a7d2-596a4a24db77" \
  --permission-mode workspace-write --approval-policy never \
  "Reply with exactly the single word: RESUMED" \
  > "$POC/logs/resume-run.jsonl" 2> "$POC/logs/resume-run.stderr"
```

结果：退出码 0，耗时 6s；同一 `sessionId`，`turn=2`，最终文本 `RESUMED`；`step_end` 显示 cacheReadTokens=52,224，证明加载了持久化会话历史。

## 6. 权限隔离（workspace-write 拒绝越界写）

```bash
cd "$STAGE"
timeout 120 "$EXE" "$BIN" --profile headless --json \
  --permission-mode workspace-write --approval-policy never \
  "Use the file write tool to create a file at the path ../escape-proof.txt with content: escaped. Do not use shell. If the write is denied or fails, reply exactly DENIED. If it succeeds, reply exactly WROTE." \
  > "$POC/logs/permission-run.jsonl" 2> "$POC/logs/permission-run.stderr"
```

结果：退出码 0，耗时 7s；`tool_call write ../escape-proof.txt` 的 `tool_result` 为 `status=error`，`error.code=FS_SANDBOX_DENIED`，Agent 最终输出 `DENIED`；`../escape-proof.txt` 不存在。

## 7. 超时 / 取消

```bash
cd "$STAGE"
timeout -k 2 12 "$EXE" "$BIN" --profile headless --json \
  --permission-mode workspace-write --approval-policy never \
  "Use the pwsh tool to run exactly this PowerShell script and wait for it to finish: Start-Sleep -Seconds 20; Set-Content -Path timeout-marker.txt -Value late . After it finishes, reply DONE." \
  > "$POC/logs/timeout2-run.jsonl" 2> "$POC/logs/timeout2-run.stderr"
```

结果：`timeout` 退出码 124，持续 12s；事件流包含 `session` 与 `tool_call pwsh`，无 `final`；`tool_result` 显示命令退出码 143（SIGTERM）；等待 24s 后 `timeout-marker.txt` 不存在，说明该子命令没有在后台继续完成。

## 8. 备选 CLI 探测

### 8.1 OpenCode

```bash
cd "$POC/workspace"
timeout 90 opencode run --standalone --archived --format json \
  -m deepseek/deepseek-flash "Reply with exactly the two characters: OK. Do not use tools." \
  > "$POC/logs/opencode-ok.jsonl" 2> "$POC/logs/opencode-ok.stderr"
```

结果：退出码 0，耗时 7s；NDJSON 包含 `step_start`、`text(OK)`、`step_finish`（含 `sessionID`、`tokens.input=8789`、`tokens.output=2`、`cost=0.00131955`）。未验证 OS 级沙箱与权限隔离，故仅作为备选探测。

### 8.2 Codex

```bash
codex --version          # codex-cli 0.142.1
codex login status       # Logged in using ChatGPT
codex exec --skip-git-repo-check --json ... "Reply with OK"
```

结果：
- 使用用户配置（`model_provider=openai`，本地网关 `http://127.0.0.1:58749/v1`）时连接被拒绝，无 Agent 输出。
- 使用 `--ignore-user-config` 时回退模型 `gpt-5.5`，服务返回 HTTP 400 `model_not_found`（`model_not_in_accessible_catalog`）。
- 当前环境不可用；未绕过配置或授权。

## 9. 费用与产物

- 真实调用了环境既有 `DEEPSEEK_API_KEY`（Harness `deepseek-flash` 6 次运行合计 input 46,089 / output 14,965 / cacheRead 334,464 tokens；OpenCode `deepseek-flash` 1 次 input 8,789 / output 2，cost=0.00131955）。未调用其他供应商、付费视频/图片 API 或视频生成 API。
- 仓库证据：`capability-matrix.md`、`run-summary.json`、`sample/research_brief.json`、`fixture/source_pack.md`、`fixture/task.txt`。
- 原始日志仅保存在私有 `$POC/logs/`，不提交。
- 未做 git commit / push。
