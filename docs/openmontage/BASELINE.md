# OpenMontage 接入基线（T01）

- 记录日期：2026-12-15
- 记录人：Qoder 开发 Agent
- 任务：T01｜锁定源码基线与开发环境（P0，无前置）
- 状态：已通过

## 1. 仓库基线

### 1.1 拍片哥工作台（paipiange / gongzuotai）

| 项目 | 值 |
|---|---|
| 远端 | `https://github.com/paipiange2/gongzuotai.git` |
| 分支 | `main`（与 `origin/main` 同步） |
| 实施文档基线 commit | `34f85ef2e172d84b636d593ded8bf2cbe10a438e`（文档编制时快照，v0.5.2） |
| 当前实际 HEAD | `c073422a2d75580ad1449d866f6bfa6235b17312`（`chore(release): v0.5.3 with Muse prompt libraries`，2026-12-15） |
| 相对文档基线的差异 | 领先 3 个提交：`677a81f`、`9346f24`、`c073422`（均为 Muse 提示词库相关，未触及 OpenMontage/队列/迁移结构） |
| 许可证 | MIT（`LICENSE`，Copyright (c) 2026 paipiange contributors） |
| 协作规范 | 已完整读取根目录 `AGENTS.md`（隐私与提交安全、`.pa-root` 样式隔离、暖棕金主题、本地渲染路线等约束） |
| 包名/版本 | `dsh-paipiange@0.5.3`，`packageManager: pnpm@9.11.0`，`engines.node: >=20` |
| 关键依赖 | React 18.3.1、TypeScript 5.9.3、Remotion 4.0.542、better-sqlite3 12.11.1、Vite 7.3.8、Vitest 3.2.4、tsdown 0.17.4、Cordis 4.1.0 |
| 最大迁移版本 | `latestSchemaVersion = 21`（`src/host/storage/migrations.ts`，与实施文档一致；后续迁移在 21 之后追加） |
| 现有 TaskKind | `text \| image \| video \| audio \| comic \| gzh`（`src/host/storage/taskRepository.ts`） |
| 现有 OpenMontage 代码 | 无（`src/` 下未发现 `openmontage` 或 `videoStudio` 文件） |
| 私有数据根 | 由 `src/host/storage/paths.ts` 的 `resolveStoragePaths()` 解析：`resolve(DSH_HOME ?? ~/.dsh, 'paipiange')`，本机已存在 |

说明：实施文档 §1.1 记载的工作台快照 commit 为 `34f85ef`，当前仓库已推进到 `c073422`（v0.5.3）。后续实施以当前实际源码为准，相关结论（迁移 21、TaskKind 列表、无 OpenMontage 代码）已重新核对，均成立。

### 1.2 OpenMontage 上游

| 项目 | 值 |
|---|---|
| 远端 | `https://github.com/OpenMontageInc/OpenMontage.git` |
| 固定 commit | `f8caaff1a75e4ebd231748890d311dd7bed89e41`（`fix(audio_mixer): stop the ducked music bed from being cut short (#1045)`，2026-12-14） |
| 核对结果 | 该 commit 存在且为当前远端 `HEAD`，与实施文档锁定值一致 |
| 许可证 | AGPL-3.0（`LICENSE`，GNU Affero General Public License Version 3） |
| 协作规范 | 已读取 `AGENTS.md`：强制先读 `AGENT_GUIDE.md`，所有生产必须走 pipeline（选流水线→读 manifest→预检→逐阶段读 director/Layer 3 skill→执行→检查点→人工审核） |
| 项目版本文件 | `.node-version` = `22.23.4`；`.python-version` = `3.11` |
| 独立目录 | `~/.dsh/paipiange/openmontage/engines/f8caaff1a75e4ebd231748890d311dd7bed89e41/repo`（浅克隆 depth=1，约 164 MB，工作区干净） |

说明：OpenMontage 为 AGPL-3.0，按实施文档 §3.1 保持为独立引擎目录，不把其源码/Skill 复制到 MIT 主仓库；主仓库仅通过 Bridge/子进程协议对接。

## 2. 本机开发环境

| 工具 | 版本 | 备注 |
|---|---|---|
| 操作系统 | Windows 10.0.26300.10251（x64） | |
| Node.js | v24.16.0 | 满足工作台 `>=20`；与 OpenMontage `.node-version` 22.23.4 不同，T02 需使用独立 Node 环境，不复用主仓库依赖目录 |
| pnpm | 9.15.9 | `package.json` 声明 `pnpm@9.11.0`，本机略高；基线 typecheck/test 未见影响 |
| npm | 11.13.0 | |
| Python | 3.12.4 | `uv` 可用；OpenMontage `.python-version` 为 3.11，T02 需在独立 venv 中固定版本 |
| FFmpeg | 7.1-full_build（gyan.dev） | `ffmpeg` / `ffprobe` 均在 PATH |
| Git | 2.45.1.windows.1 | |
| DeepSeek Harness 运行时 | Electron 44.11.5 / Node 24.22.3 / ABI 149 | 通过 `ELECTRON_RUN_AS_NODE=1` 运行主程序探测；`version` 文件亦为 44.11.5 |
| GPU | NVIDIA GeForce RTX 4080 SUPER（16376 MiB，驱动 610.47） | T02 仍按无 GPU/无付费方案验证最小渲染 |

环境相关说明（既有问题，未修改）：
- `docs/native-rebuild.md` 仍写 Electron 44.7.0 / Node 24.21.0，与实际 44.11.5 / 24.22.3 不一致（ABI 均为 149，不影响当前基线）。
- 本机 pnpm 9.15.9 高于 `packageManager` 锁定的 9.11.0；后续若出现锁文件差异需留意。
- 默认 `python` 指向 conda 环境的 3.12.4；OpenMontage 要求（`.python-version`）3.11，T02 须用独立 venv，不污染全局 Python。

## 3. 构建与测试脚本（现状）

| 脚本 | 命令 | 用途 |
|---|---|---|
| `pnpm typecheck` | `tsc --noEmit` | 类型检查 |
| `pnpm test` | `vitest run` | 测试（`vitest.config.ts`：`maxWorkers: 4`，`retry: 1`） |
| `pnpm dev` | `vite` | 本地预览页 |
| `pnpm build:preview` | `vite build` | 构建前端预览到 `dist/` |
| `pnpm build:plugin` | `tsdown` | 构建 Harness 插件产物到 `lib/` |
| `pnpm build` | `pnpm typecheck && pnpm build:preview && pnpm build:plugin` | 完整构建 |
| `pnpm release` | typecheck + test + build:plugin + `npm pack --pack-destination .artifacts` | 候选包（未获授权不发布） |
| 实机部署 | `bash scripts/deploy.sh` | 依据 `docs/native-rebuild.md`，同步插件与原生二进制到本机 Harness（本轮未执行） |

## 4. 基线测试结果

执行时间：2026-12-15 18:26（本机）

### 4.1 类型检查

```text
pnpm typecheck
```

- 退出码：0
- 结果：无类型错误（`tsc --noEmit` 无输出告警）

### 4.2 单元测试

```text
pnpm test
```

- 退出码：0
- 关键输出：

```text
Test Files  97 passed (97)
     Tests  944 passed | 1 skipped (945)
  Duration  37.58s (transform 3.80s, setup 0ms, collect 30.92s, tests 77.39s, environment 19ms, prepare 12.41s)
```

- 原有失败：无（全部通过，1 项为测试内跳过）

## 5. 基线工作区状态（git status 快照）

记录时工作区包含用户既有未提交修改，未做任何清理或还原：

- 已修改（未暂存）：
  - `src/client/app/toolWelfare/datasets/manifest.json`
  - `src/client/app/toolWelfare/datasets/software.data.ts`
- 未跟踪（用户既有）：
  - `docs/1.png` … `docs/8.png`
  - `docs/REDFOX_IMPLEMENTATION.md`
  - `docs/gzh-dev-todo.md`
  - `docs/gzh-khazix-dual-styles.md`
  - `宣传视频/`
- 本次 T01 新增：
  - `IMPLEMENTATION.md`（技术实施路线图，按文档 §0 放到仓库根目录）
  - `docs/openmontage/BASELINE.md`（本文件）
  - `docs/openmontage/PROGRESS.md`（开发进度记录）
  - 私有数据目录中的独立引擎 checkout：`~/.dsh/paipiange/openmontage/engines/f8caaff1a75e4ebd231748890d311dd7bed89e41/repo`

## 6. 待验证事项承接（进入下一任务）

- V2（无 GPU 最小渲染）与 V5（Windows 中文/空格路径、进程清理）→ T02
- V1/V3/V4/V6/V7/V8 仍待各自任务验证，不在本任务宣称完成。
- 下一可执行任务：T02（真实安装并完成最小渲染 PoC）。安装/执行需保持独立 venv 与独立 Node 环境，且不得调用付费 API。
