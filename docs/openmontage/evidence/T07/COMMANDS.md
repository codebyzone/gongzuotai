# T07 验证记录 — 引擎管理与功能开关

- 日期：2026-12-15
- 状态：PASS
- 说明：本文件只记录脱敏后的命令、结果与占位符；不包含本机用户名绝对路径、API Key 或供应商凭证。

## 实现摘要

- 新增 `src/shared/openmontage/types.ts`：固定引擎 commit、版本期望与诊断类型。
- 新增 `src/host/openmontage/EngineManager.ts`：纯路径选择与本地探测，支持仓库 commit（loose/packed/detached）、隔离 Python 3.11.x、隔离 Node 22.x、PATH 上 ffmpeg/ffprobe、Harness headless CLI `--version`；进程以 `shell:false`、`windowsHide:true`、超时与输出上限运行；错误映射 missing / permission_denied / timeout / launch_failed。
- 新增 `src/host/api/routes/openmontage.ts` 并接入路由：`GET /api/paipiange.openmontage.engine`，受 Harness 认证保护。
- 修改 `src/host/index.ts`：新增 `openmontageEnabled`（默认启用，设为 `false` 时不创建 EngineManager 也不注册路由）。不自动安装、不修改全局 PATH、不调用远端或付费接口。
- 新增 `src/host/openmontage/EngineManager.test.ts` 与 `src/host/harness.e2e.test.ts` 中的功能开关/缺环境回归测试。
- 新增真实环境验证 `docs/openmontage/evidence/T07/verify_engine_manager.real.ts` 与 `vitest.real.config.ts`。

## 单元与集成测试

```bash
pnpm exec vitest run src/host/openmontage/EngineManager.test.ts src/host/harness.e2e.test.ts --reporter=dot
# 2 files / 11 tests passed
```

覆盖用例：

- 私有目录选择（含空格与中文路径），非法 commit 参数拒绝。
- 空环境诊断：6 个探针均为 `missing`，issues 准确，`policy` 为 `opt-in / autoInstall=false / modifiesGlobalPath=false`，且进程 `PATH` 未被修改。
- 仓库 commit：匹配、`commit_mismatch` 提示期望/实际、`packed-refs` 读取。
- Node 版本冲突：`version_conflict` 输出期望 `Node 999.x` 与实际版本。
- 可执行文件位于含空格路径且禁用 shell 时正常执行真实 Node 副本。
- 权限不足：Windows 使用复制后的系统可执行文件并通过 `icacls` 拒绝执行，探针返回 `permission_denied`（“权限不足”），非目标探针保持 `missing`。
- Agent 探针：仅执行 `--version`，解析版本并标记 `agentReady=true`。
- Harness E2E：`openmontageEnabled:false` 时路由 404 且健康检查 200；启用但缺环境时未认证 401、认证后诊断 200 且 `status=unavailable`，其他工坊创建作品仍返回 201。

## 真实本机环境验证

环境占位符：`<STORAGE_ROOT>` = 工作台私有存储根；`<AGENT_EXE>` = 已安装 Harness 可执行文件；`<AGENT_ENTRY>` = 其内置 headless CLI 入口。

```bash
OPENMONTAGE_T07_STORAGE_ROOT="<STORAGE_ROOT>" \
OPENMONTAGE_T07_AGENT_EXE="<AGENT_EXE>" \
OPENMONTAGE_T07_AGENT_ENTRY="<AGENT_ENTRY>" \
OPENMONTAGE_T07_REPORT="docs/openmontage/evidence/T07/verify-report.json" \
pnpm exec vitest run --config docs/openmontage/evidence/T07/vitest.real.config.ts --reporter=dot
# 1 passed
```

真实探测结果（已脱敏写入 `verify-report.json`）：

- `result=PASS`，`status=ready`，`ready=true`，`engineReady=true`，`renderReady=true`，`agentReady=true`，`issues=[]`
- repo：commit `f8caaff1a75e4ebd231748890d311dd7bed89e41` 匹配
- Python：`3.11.15`
- Node：`v22.23.4`
- ffmpeg / ffprobe：`7.1-full_build-www.gyan.dev`
- Harness headless CLI：`0.3.0-rc.1`
- 报告敏感词扫描：未出现用户名、用户绝对路径、`sk-`、`Bearer`、`api_key` 或已移除字段。

## 全量验证

```bash
pnpm typecheck
# exit 0

pnpm test
# Test Files 98 passed (98)
# Tests 952 passed | 1 skipped (953)

pnpm build
# exit 0；preview 与 plugin 构建完成（仅既有 chunk 体积提示）
```

## 限制与说明

- 本轮只实现探测/诊断与功能开关，不包含安装、下载或修复（T08）；未修改系统全局 PATH。
- 诊断仅暴露本地版本与路径，不包含 API Key、授权头或供应商凭证；已通过 Harness 连接鉴权。
- 无付费 API 调用、无正式版本发布、无 git commit / push。
