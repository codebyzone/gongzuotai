# T08 验证记录 — 可恢复独立安装器

- 日期：2026-12-15
- 状态：PASS
- 说明：本文件只记录脱敏后的命令、结果与占位符；不包含本机用户名绝对路径、API Key 或供应商凭证。

## 实现摘要

- 扩展 `src/shared/openmontage/types.ts`：安装步骤 `OPENMONTAGE_INSTALL_STEPS`、进度/状态、安装状态文件 schema、结果与取消错误码。
- 新增 `src/host/openmontage/OpenMontageInstaller.ts`：
  - 独立安装到 `~/.dsh/paipiange/openmontage/engines/<commit>`，安装过程使用 `.staging/<commit>`，备份使用 `.backups/<commit>-<timestamp>-<rand>`，状态写入 `install-state.json`。
  - 7 个可恢复步骤：`fetching-repo` → `installing-node` → `creating-venv` → `installing-python` → `installing-composer` → `validating` → `activating`；每步完成后持久化已完成阶段与版本信息，中断后可从 staging 恢复。
  - 固定上游 commit 与 Node 发行版 SHA-256 校验；Git 仅拉取固定 commit；Python 3.11 独立 venv（`uv`/`py`/`python3.11` 回退，空环境可用）；`pip` 使用 requirements 安装；Remotion composer 使用隔离 Node 执行 `npm ci`/`npm install`；该阶段不引入任何 Python/uv/pip 到主工作台依赖。
  - 激活前校验仓库 commit、Python 3.11.x、Node 预期主版本；版本不兼容时失败并保留原引擎；校验通过后原子激活并清理 staging；重复安装检测 `alreadyInstalled`。
  - 取消/超时终止进程树（Windows `taskkill /pid /T /F`）并清理 staging；失败状态写入 staging（取消不写）；激活步骤后不再向 staging 写状态。
  - Windows tar 解析优先使用 `%SystemRoot%\System32\tar.exe`，避免被 Git Bash PATH 中的 tar 覆盖。
- 修改 `src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增安装器状态/启动/取消路由；`POST /api/paipiange.openmontage.install` 必须显式 `{confirm:true}`（否则 422），并发安装 409，返回 202；功能开关关闭时不创建安装器。
- 新增测试：
  - `src/host/openmontage/OpenMontageInstaller.test.ts`（临时目录本地 git fixture + 本地 HTTP 慢下载服务 + 真实 Node 归档）。
  - `src/host/openmontage/OpenMontageInstaller.resume.runner.test.ts`（仅环境变量启用，供中断恢复测试启动子进程）。
  - `docs/openmontage/evidence/T08/verify_installer.real.ts`、`vitest.real.config.ts`。

## 单元与集成测试

```bash
pnpm exec vitest run src/host/openmontage/OpenMontageInstaller.test.ts --reporter=dot
# 1 file / 7 tests passed（约 124s）
```

覆盖用例：

1. 不可信仓库 URL 拒绝（`UNTRUSTED_REPO`），非法 commit（非 40 位十六进制）拒绝。
2. 含空格与中文的临时存储根完整安装：真实执行 fixture 仓库拉取、Node 归档 SHA-256 校验与解压、venv 创建、pip、npm、校验、激活；断言状态 completed/progress 100、全部 7 步、staging 清理、install-state 版本信息、`EngineManager` 在清空 PATH 时 repo/python/node 探针通过、二次安装 `alreadyInstalled=true`。
3. 版本不兼容：错误 Node 预期拒绝（`VERSION_CONFLICT`），错误 Python 预期拒绝（`PYTHON_BOOTSTRAP_FAILED`）；原引擎与状态保留、无备份被破坏、staging 清理。
4. 校验和错误：Node 归档 SHA-256 不匹配返回 `CHECKSUM_MISMATCH`，不产生引擎/staging；修正后可干净重装。
5. 取消与路由：慢下载阶段取消返回 `cancelled/CANCELLED`，staging 与引擎目录清理；路由 GET 200、POST 未确认 422、确认后 202、取消 200。
6. 中断恢复：子进程运行到 `installing-node` 阶段后被强制终止；断言 staging 状态 `in_progress` 且已完成 `fetching-repo`、仓库 HEAD 正确、marker 文件存在；重新启动后从 staging 恢复完成（`resumed=true`、`error=null`），marker 保留证明未重新拉取仓库，staging 清理。
7. 主仓库 `package.json` 不包含 `python`/`uv`/`pip` 依赖；安装器初始状态为 `null`。

## 真实上游验证

真实验证使用固定 commit `f8caaff1a75e4ebd231748890d311dd7bed89e41` 官方仓库与 Node 发行版，在系统临时目录下隔离存储根执行完整安装（`<STORAGE_ROOT>` 为临时目录，结束后在 finally 中删除）。

```bash
OPENMONTAGE_T08_REPORT="docs/openmontage/evidence/T08/verify-report.json" \
pnpm exec vitest run --config docs/openmontage/evidence/T08/vitest.real.config.ts --reporter=dot
# 1 passed | Tests 1 passed (1), duration 212.53s
```

真实安装结果（已脱敏写入 `verify-report.json`）：

- `result=PASS`，平台 `win32` / `x64`；总耗时 `189936ms`（约 3.2 分钟）
- 观察到的阶段顺序：`fetching-repo`、`installing-node`、`creating-venv`、`installing-python`、`installing-composer`、`validating`、`completed`；进度达到 100
- 状态文件：`schemaVersion=1`、`status=completed`、`stage=completed`、commit 与官方 repoUrl 匹配、`pythonVersion=3.11.15`、`nodeVersion=22.23.4`、7 步全部完成
- 二次启动：`alreadyInstalledOnSecondRun=true`、`error=null`
- 安装后诊断：`engineReady=true`；repo commit 匹配、Python `3.11.15`、Node `v22.23.4` 探针均为 `ok`
- 真实 venv Python 导入 `yaml, pydantic, jsonschema, PIL, numpy` 成功（输出 `imports-ok`）
- composer 依赖真实存在：`remotion`、`@remotion/cli` 的 `package.json` 均已安装
- staging 目录已清理；warnings 为空

## 全量验证

```bash
pnpm typecheck
# exit 0

pnpm test
# exit 0；Test Files 99 passed | 1 skipped (100)
# Tests 959 passed | 2 skipped (961)；Duration 148.67s

pnpm build
# exit 0；preview 与 plugin 构建完成（仅既有 chunk 体积提示）
```

## 限制与说明

- 自动化测试夹具使用本地 git 仓库、本地 HTTP 服务与复制本机 Node/npm 生成的归档，验证完整步骤与失败/恢复路径；真实上游安装由独立 `verify_installer.real.ts` 验证并已通过。
- 安装过程会访问 GitHub、Node 官方发行地址与 npm 源；不调用任何付费 API。
- 仅下载固定 Node 发行版；Remotion 浏览器二进制沿用本机已有可执行文件策略，未在安装阶段自动下载。
- 未做 git commit / push；未发布正式版本。
