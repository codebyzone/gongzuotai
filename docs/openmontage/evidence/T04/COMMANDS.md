# T04 检查点与恢复格式验证

日期：2026-12-15
OpenMontage commit：`f8caaff1a75e4ebd231748890d311dd7bed89e41`
验证脚本：`verify_checkpoint_recovery.py`（本目录；仅使用 T03 合成 `research_brief` fixture，不复制上游源码到主仓库）
验证结果：**PASS**（`verify-report.json`，25 项检查全部通过）

## 1. 核对的上游文件

- `lib/checkpoint.py`（660 行）：项目初始化、检查点读写/校验、历史归档、前置阶段与审批闸门、决策日志合并。
- `lib/paths.py`（17 行）：`PROJECTS_DIR = Path(os.environ.get("OPENMONTAGE_PROJECTS_DIR") or (REPO_ROOT / "projects"))`，全系统单一来源。
- `lib/events.py`（118 行）：项目级追加事件流 `events.jsonl`，事件归属推断、容错读取。
- `schemas/checkpoints/checkpoint.schema.json`：检查点 JSON Schema。
- `schemas/artifacts/__init__.py` 与 `schemas/artifacts/*.schema.json`：20 个产物 schema，`validate_artifact` 使用 `jsonschema.validate`。

## 2. 实际执行命令与结果

### 2.1 上游单测（真实通过）

```bash
export PYTHONUTF8=1 PYTHONIOENCODING=utf-8
cd "$ENGINE/repo"
"$ENGINE/venv/Scripts/python.exe" -m pytest \
  tests/lib/test_checkpoint_prerequisites.py \
  tests/lib/test_checkpoint_cost_snapshot.py \
  tests/lib/test_checkpoint_decision_validation.py \
  tests/lib/test_checkpoint_noncanonical_stage.py \
  tests/lib/test_checkpoint_resume_identity.py -q
# 19 passed in 1.39s
```

```bash
"$ENGINE/venv/Scripts/python.exe" -m pytest tests/contracts/test_phase0_contracts.py -q
# 37 passed in 41.81s
```

### 2.2 隔离项目端到端验证脚本

```bash
export OPENMONTAGE_PROJECTS_DIR="$(cygpath -w "$POC/projects")"
"$ENGINE/venv/Scripts/python.exe" \
  "<repo>/docs/openmontage/evidence/T04/verify_checkpoint_recovery.py" \
  --engine-repo "$(cygpath -w "$ENGINE/repo")" \
  --fixture "$(cygpath -w "<repo>/docs/openmontage/evidence/T03/sample/research_brief.json")"
# EXIT=0，25 checks PASS（报告见 verify-report.json）
```

脚本在私有 `$POC/projects/t04-poc` 中执行了以下真实操作：

1. 校验 `OPENMONTAGE_PROJECTS_DIR` 生效：`lib.paths.PROJECTS_DIR == Path(env)`。
2. 使用 T03 合成 `research_brief` fixture 通过 `validate_artifact('research_brief', ...)`。
3. `init_project('t04-poc', pipeline_type='animated-explainer')` 在隔离根目录创建项目，包含 `artifacts/`、`assets/images|video|audio|music/`、`renders/`、`project.json`。
4. 读取 `animated-explainer` 阶段顺序：`research → proposal → script → scene_plan → assets → edit → compose → publish`；初始 `get_next_stage` = `research`。
5. 写入 `research/in_progress` 心跳：不阻塞前置检查、不计入完成、不归档 history。
6. 写入 `research/completed` v1：`get_completed_stages = ["research"]`，`get_next_stage = "proposal"`。
7. 再次写入 `research/completed` v2：v1 自动归档到 `history/checkpoint_research_<时间戳净化>.json`；当前检查点为 v2；`read_checkpoint` / `get_latest_checkpoint` 返回有效 v2。
8. 跳过中间 `proposal` 直接写 `script/completed`：抛出 `CheckpointValidationError`，消息含 `PREREQUISITE VIOLATION`。
9. 半写入模拟：用不可序列化 `metadata` 触发 `json.dump` 的 `TypeError`，当前检查点字节保持 v2 不变、仍可读取；临时文件 `checkpoint_research.json.tmp` 可能遗留（脚本清理）。
10. 损坏文件模拟（独立 `t04-poc-corrupt` 项目）：
    - 截断 JSON `{"version": "1.0",`：`read_checkpoint` 与 `get_next_stage` 均抛出 `json.JSONDecodeError`，**fail-closed**（未当作 completed）。
    - 结构缺失 JSON `{"status":"completed"}`：`validate_checkpoint` 抛出 `CheckpointValidationError`。
    - 检查点结构合法但 `research_brief` 不符合 schema：`read_checkpoint` 抛出 `CheckpointValidationError`，消息含 `failed schema validation`。
    - 损坏 `project.json`：再次 `init_project` 捕获 `JSONDecodeError` 后安全重建 marker（version `1.0`）。
11. 真实事件：`emit_event` 自动追加 UTC ISO `ts`、丢弃 `None` 字段；`read_events` 跳过人为注入的损坏行仍返回 2 条有效事件；`limit=1` 返回最后一条；缺失项目目录调用 `emit_event` 不创建幽灵目录。
12. 事件归属：`infer_project_dir` 将 `$PROJECTS_DIR/t04-poc/renders/out.mp4` 归一化为 `t04-poc`；项目根之外路径返回 `None`。
13. 字段与 schema 清单：见下节与 `verify-report.json` 的 `schema` 节点。

## 3. 字段与版本记录

### 3.1 项目 marker `project.json`（无独立 schema）

实际字段：
- `version`: `"1.0"`
- `created_at`: UTC ISO-8601 字符串
- `project_id`: 字符串
- `title`: 字符串
- `pipeline_type`: 字符串（如 `animated-explainer`）
- 可选：`style_playbook`、`series`（仅在传入时写入）

`init_project` 幂等：已有 marker 可解析时保留 `created_at` 并合并字段；marker 损坏时重置为 `{}` 后重建（安全恢复，但原损坏内容不保留）。

### 3.2 检查点 schema `schemas/checkpoints/checkpoint.schema.json`

- `$id`: `openmontage/checkpoints/checkpoint`
- `version` const：`"1.0"`（所有 20 个产物 schema 的 `version` const 也均为 `"1.0"`）
- 必填字段：`version`、`project_id`、`pipeline_type`、`stage`、`status`、`timestamp`、`artifacts`
- 完整属性集合（`additionalProperties: false`）：`version`、`project_id`、`pipeline_type`、`stage`、`status`、`timestamp`、`checkpoint_policy`、`human_approval_required`、`human_approved`、`artifacts`、`style_playbook`、`review`、`cost_snapshot`、`error`、`metadata`
- `status` 枚举：`completed`、`failed`、`awaiting_human`、`in_progress`
- `checkpoint_policy` 枚举：`guided`（默认）、`manual_all`、`auto_noncreative`
- `cost_snapshot`：要求 `total_spent_usd`（number），可选 `total_reserved_usd`、`budget_remaining_usd`，`additionalProperties: false`
- `timestamp`：`format: date-time`
- `artifacts`：对象映射（名称 → 产物数据或路径）；标准阶段产物名映射：`research→research_brief`、`proposal→proposal_packet`、`idea→brief`、`script→script`、`scene_plan→scene_plan`、`assets→asset_manifest`、`edit→edit_decisions`、`compose→render_report`、`publish→publish_log`；补充产物 `source_media_review`、`final_review`、`video_analysis_brief`

### 3.3 写入/校验/归档行为

- `write_checkpoint`：先回填 marker 中的 `pipeline_type` / `style_playbook`；校验 stage、闸门（manifest 的 `human_approval_default` 或调用方 `human_approval_required`；gated 阶段写 `completed` 必须 `human_approved=True`）、前置阶段（仅 `awaiting_human`/`completed` 受限，`in_progress`/`failed` 心跳可写）；校验检查点结构及其中所有已知产物 schema；随后写 `.json.tmp` → `_archive_superseded_checkpoint` 把旧的非 `in_progress` 检查点复制到 `history/checkpoint_<stage>_<净化时间戳>.json`（目标已存在则加 `_mtime_ns`）→ `os.replace(tmp, path)` 原子替换。
- `read_checkpoint`：不存在返回 `None`；存在时 JSON 解析后调用 `validate_checkpoint`。
- `get_latest_checkpoint`：按 `checkpoint_*.json` 文件 mtime 降序取最新并校验。
- `get_completed_stages`：按流水线阶段顺序查询 `read_checkpoint`，仅统计 `status=completed` 且 `pipeline_type` 匹配的记录。
- `get_next_stage`：按流水线阶段顺序返回第一个非 completed 阶段，全部完成返回 `None`。
- 决策日志：若 `artifacts.decision_log` 为对象，则合并到项目根 `decision_log.json`（`version: "1.0"`、`project_id`、`decisions` 数组，按 `decision_id` 去重），并在 `proposal_packet.production_plan.decision_log_ref` / `render_report.decision_log_ref` 写回路径字符串。

### 3.4 事件流 `events.jsonl`

- 每条事件：自动生成 `ts`（UTC ISO-8601），保留 payload 中非 `None` 字段；`json.dumps(..., default=str)` 单行追加。
- 仅写入已存在的项目目录；任何异常被吞掉（观测不影响生产）。
- `read_events(project_dir, limit?)`：按文件顺序返回（oldest first），跳过空行与无法解析的 JSON 行，读取错误返回 `[]`；`limit=N` 返回最后 N 条。
- `infer_project_dir(inputs)`：仅识别 `$PROJECTS_DIR` 下的路径，显式 `project_dir`/`project_path` 优先，随后 `output_path/dir/file`、`input_path`、`video_path`、`audio_path`、`image_path`、`file_path`；归一化到项目根目录；不匹配返回 `None`。

## 4. 已知限制与后续事项

- 损坏检查点的 JSON 解析错误是 Python 标准 `json.JSONDecodeError`，未包装为 `CheckpointValidationError`；Bridge 必须捕获并转为安全的结构化错误/待对账状态（fail-closed），不能把损坏文件当作 completed。
- 半写入失败可能残留 `.json.tmp`；上游读路径忽略该文件，Bridge 在恢复/对账时应清理或忽略，不能读取 `.tmp` 作为正式检查点。
- `init_project` 对损坏 `project.json` 会丢弃原内容并重建，不会备份原 marker；后续如需审计应由 Bridge 先备份。
- `events.jsonl` 跨进程追加无锁，设计上容忍偶发撕裂行；不适合作为强一致审计账本。
- 本轮未在真实并发/掉电场景下强制 OS 级写中断，采用截断文件与序列化失败模拟；T12 实现检查点同步时应补集成与恢复边界测试。
- 未调用付费 API；未做 git commit / push。
