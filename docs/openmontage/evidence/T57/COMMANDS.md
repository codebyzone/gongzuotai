# T57｜升级、回滚、备份与卸载 — 验收记录

## 实现范围

- 共享类型与错误码：
  - 修改 `src/shared/openmontage/types.ts`：新增 `OpenMontageEngineVersion`、`OpenMontageLifecycleOperation`、`OpenMontageVersionsSnapshot`、`OpenMontageRollbackResult`、`OpenMontageUninstallInput/Result`、`OpenMontageProjectBackupSummary`、`OpenMontageProjectRestoreResult` 等类型。
- 引擎版本注册表与固定版本运行：
  - 新增 `src/host/openmontage/EngineVersions.ts`：`engines/registry.json` 记录 `activeCommit`、`previousCommit` 与切换历史；按 40 位 commit 隔离目录（`engines/<commit>/{repo,venv,node,install-state.json}`）；提供 `readEngineRegistry`、`activateEngineVersion` 原子切换。
  - 修改 `src/host/openmontage/EngineManager.ts`：动态读取活动版本；支持显式 `commit` 诊断，按版本目录返回探针与目录信息；新增已安装版本列表与目录解析。
  - 修改 `src/host/openmontage/PipelineService.ts`、`StageContext.ts`、`ProjectWorkspace.ts`、`OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`：使用 `AsyncLocalStorage` 按项目固定 `engineCommit` 解析仓库与工作区，API 路由按项目 ID 自动固定版本。
  - 修改 `src/host/storage/videoProjectRepository.ts`：项目记录读取/保留固定 `engineCommit`。
- 生命周期服务（升级/回滚/卸载）：
  - 新增 `src/host/openmontage/OpenMontageLifecycleService.ts`：
    - 升级：按目标 commit 在独立 staging 安装，校验 `engine.diagnose(target).engineReady`，通过后原子切换活动版本并记录 `previousCommit` 与历史；安装或校验失败保留旧活动版本。
    - 回滚：校验目标版本可用后切换活动版本并记录 `rollback` 历史；无可用版本返回 `ROLLBACK_TARGET_UNAVAILABLE/NOT_FOUND`。
    - 卸载：存在运行中项目/安装/升级回滚任务时拒绝（`ACTIVE_WORK`/`INSTALL_IN_PROGRESS`）；默认仅移除隔离引擎，保留项目、项目目录、导出文件、备份与工作台素材库源素材；仅在显式选项下清理对应项目/导出/日志/备份。
- 项目一致性备份与恢复：
  - 新增 `src/host/openmontage/OpenMontageBackupService.ts`：
    - 使用 better-sqlite3 `backup()` 生成一致性数据库快照，同时复制项目工作区文件，生成 `manifest.json` 并记录数据库与每个文件的 SHA-256 及产物/阶段/渲染输出/MP4/检查点计数。
    - 恢复前校验备份清单与全部文件摘要；为已有项目自动创建 `pre-restore` 安全备份；校验通过后在事务内恢复项目/阶段/产物/渲染输出等记录并替换项目工作区目录。
    - 拒绝运行中项目备份/恢复（`PROJECT_ACTIVE`），拒绝非法/缺失备份（`BACKUP_ID_INVALID`、`BACKUP_NOT_FOUND`、`BACKUP_INTEGRITY_FAILED` 等）；源素材目录不在备份清理范围内。
- API 与客户端设置界面：
  - 修改 `src/host/api/routes/openmontage.ts`：新增 `versions`、`upgrade`、`rollback`、`uninstall`、`project.backups`、`project.backup`、`project.restore` 路由及错误码到 HTTP 状态映射。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增 T57 全部类型与 API 调用函数。
  - 修改 `src/client/app/videoStudio/OpenMontageSettingsPanel.tsx`、`openMontageSettings.css`、`openMontageSettingsModel.ts`：
    - 新增「引擎版本、升级与回滚」：版本列表、活动/上一版本/可用徽标、升级/回滚进度与错误、升级目标 40 位十六进制输入校验弹窗、回滚确认弹窗。
    - 新增「项目备份与恢复」：项目选择、创建/刷新备份、备份计数（文件大小、MP4、检查点、产物、阶段、渲染输出）、运行中项目禁用说明、恢复确认弹窗。
    - 新增「卸载与清理」：影响说明、5 项显式勾选（默认仅勾选移除隔离引擎）、卸载确认弹窗。
    - 所有新增样式限定在 `.pa-root` 下；主要按钮/选择/复选区域 ≥44px；支持 `@container (max-width: 560px)` 窄面板布局与 `prefers-reduced-motion: reduce`。
  - 修改 `src/client/app/videoStudio/openMontageSettingsUi.test.tsx`：新增 4 个 T57 UI 测试覆盖版本列表/备份计数/失败操作、运行中项目阻止备份与进度、升级弹窗校验、回滚/卸载勾选/恢复弹窗。
  - 修改 `src/client/app/videoStudio/openmontageSettingsModel.test.ts`：修正模块导入大小写与类型检查。
- 新建测试文件：
  - `src/host/openmontage/OpenMontageLifecycleService.test.ts`（5 tests）
  - `src/host/openmontage/OpenMontageBackupService.test.ts`（3 tests）

## 自动化与实机验证命令及结果（本机 Windows x64）

- 类型检查与构建：
  - `pnpm typecheck`：退出码 0。
  - `pnpm build`：退出码 0（仅既有 chunk 体积警告）；`lib/client.js` 12,539.49 kB、`lib/index.js` 4,021.89 kB、`lib/index.d.ts` 200.25 kB。
- T57 聚焦测试：
  - `PAIPIANGE_OFFLINE=1 npx vitest run src/host/openmontage/OpenMontageLifecycleService.test.ts src/host/openmontage/OpenMontageBackupService.test.ts src/client/app/videoStudio/openMontageSettingsModel.test.ts src/client/app/videoStudio/openMontageSettingsUi.test.tsx src/client/app/hostClient/openmontage.test.ts --reporter=dot`
  - 结果：5 files / 37 tests passed（生命周期 5、备份 3、设置模型与 UI 15、Host 客户端 14）。
  - 生命周期测试实际覆盖：旧 commit 升级到新 commit（staging 安装→校验→原子切换→项目仍固定旧 commit→回滚并恢复旧活动版本与历史）；安装失败与校验失败保持旧活动版本；运行中项目拒绝升级/回滚/卸载；卸载默认保留 SQLite 项目/项目渲染 MP4/导出文件/源素材，显式选项才删除项目与导出；`EngineManager`/`PipelineService` 按项目固定 commit 解析。
  - 备份测试实际覆盖：真实 SQLite 记录 + 真实 MP4/检查点/产物/渲染输出/阶段文件备份；篡改 live 数据后恢复 replay 真实 MP4、检查点、产物与引用并生成 `pre-restore` 备份；删除项目后从备份恢复；伪造/损坏备份拒绝且不触碰 live 数据；运行中项目拒绝备份/恢复。
- 全量离线测试：
  - `PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot`
  - 结果：退出码 0；Test Files `211 passed | 1 skipped (212)`，Tests `1600 passed | 2 skipped (1602)`，耗时 367.92s；无失败；跳过项与 T56 基线一致（1 个跳过文件 / 2 个跳过测试）。
- 真实 Harness Electron 部署与界面验证（Windows x64）：
  - 关闭 Harness 后执行 `bash scripts/deploy.sh`：退出码 0；实机 Electron 校验 `[verify] better-sqlite3 OK, result = 42`、`[verify] dsh-paipiange OK, version = 0.5.3`；本地 better-sqlite3 已恢复标准 Node ABI。
  - 以 `--remote-debugging-port=9222` 启动已部署 Harness，通过 `dsh-app://app/` 真实页面 CDP 验证（验证后关闭调试端口并普通模式重启，5 个进程运行、端口关闭）：
    - 进入「拍片哥工作台」→「设置中心」→「OpenMontage 引擎与供应商」，面板标题包含「引擎版本、升级与回滚」「项目备份与恢复」「卸载与清理」。
    - 版本区真实显示活动 commit `f8caaff1a75e...` 与「已安装版本 1 个」；无上一版本时「回滚到上一版本」禁用并显示真实原因标题。
    - 点击「升级到指定 commit」弹出「确认升级 OpenMontage 引擎」对话框，含 40 位 commit 输入框，目标为空时确认按钮禁用，并提示 staging/原子切换语义；取消关闭成功。
    - 点击「卸载引擎或清理数据…」弹出确认对话框，含 5 个复选框且默认仅勾选 1 项（移除隔离引擎），取消关闭成功。
    - 当前选中运行中项目时「创建项目备份」禁用并显示「项目正在运行，需先停止后才能备份」；面板显示项目运行中阻止说明。
    - 宽视图 1281×729：`root.scrollWidth = root.clientWidth = 1017`，面板 `scrollWidth = clientWidth = 868`，无横向溢出；模拟窄屏 520×774：根节点 `520 = 520`，面板内部 `579 = 579` 无内部横向溢出；`prefers-reduced-motion: reduce` 下按钮过渡时长为 `1e-05s`（已禁用动画）。
    - 证据过程未输出用户会话标题/正文，仅断言插件面板布尔状态与设计相关字段。

## 费用与隐私说明

- 全程未调用付费 API、未发起付费或远端生成任务、未使用生产密钥、未发布正式版本或 push。
- 服务/备份测试使用临时目录、虚构项目、合成 MP4/检查点文件与临时 SQLite；部署与 CDP 验证仅针对本机 Harness，未将真实项目内容写入仓库。
- 调试脚本已删除；Harness 已恢复普通模式启动。

## 已知限制与后续事项

- 升级目标 commit 需用户显式输入完整 40 位 commit；未提供在线 commit 自动发现/下载校验界面。
- 备份恢复为项目级快照，不备份素材库源素材文件（设计上始终保留源素材，避免误删）。
- 下一可执行任务：T58（文档、使用教程与发行包）
- 未做 git push，未发布正式版本。
