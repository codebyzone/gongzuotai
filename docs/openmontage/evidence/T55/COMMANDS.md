# T55｜Windows/macOS/Linux 安装验证 — 验收记录

## 实现范围

- 平台支持矩阵：
  - 新增 `src/shared/openmontage/platformSupport.ts`：统一生成 `platformSupport`（`platform`、`arch`、`key`、`displayName`、`status`、`label`、`note`），供 Host 诊断、客户端 UI 与测试共享。
    - `win32-x64` → `supported`，标签 `Windows x64 · 首版支持`。
    - `darwin-arm64`、`linux-x64` → `experimental`，标签含 `实验性（未实机验证）`，说明仅提供固定校验值的隔离 Node 分发配置，尚未在对应系统实机验证。
    - 其他平台/架构 → `unsupported`，标签 `不支持`，明确说明无法安装隔离引擎但插件其余功能仍可使用。
  - 新增 `src/shared/openmontage/platformSupport.test.ts`：覆盖 Windows 支持、macOS arm64 / Linux x64 实验性标签与说明、其他平台不支持说明。
- 引擎诊断：
  - 修改 `src/shared/openmontage/types.ts`：`OpenMontageEngineDiagnostics` 增加必填 `platformSupport`。
  - 修改 `src/host/openmontage/EngineManager.ts`：支持注入 `platform` 与 `arch`（默认 `process.platform` / `process.arch`），`diagnose()` 返回真实平台支持信息。
  - 修改 `src/host/openmontage/EngineManager.test.ts`：缺失诊断断言平台支持字段；新增模拟平台/架构组合测试（Windows x64 supported；darwin-arm64 / linux-x64 experimental；darwin-x64 / linux-arm64 unsupported）。
- 设置面板 UI：
  - 修改 `src/client/app/hostClient/openmontage.ts`：同步客户端诊断类型并导出平台支持类型。
  - 修改 `src/client/app/videoStudio/OpenMontageSettingsPanel.tsx`：
    - 摘要新增「平台支持」行显示 `platformSupport.label`。
    - 非 `supported` 平台显示 `role="status"` 提示条（unsupported 为 danger 样式），展示标签与说明。
    - unsupported 平台禁用安装/重装按钮并通过 `title` 给出原因；experimental 平台在二次确认弹窗增加未实机验证警告，unsupported 弹窗说明无法继续安装。
  - 修改 `src/client/app/videoStudio/openMontageSettingsModel.test.ts`、`openMontageSettingsUi.test.tsx`：补充平台支持字段夹具与三类平台 UI 断言（Windows 支持标签、Linux 实验性提示条与确认警告、macOS x64 不支持禁用按钮及说明）。
- 文档：
  - 修改 `README.md`、`docs/install.md`：新增「OpenMontage 引擎平台支持」章节/表格，说明 Windows x64 首版支持、macOS arm64 / Linux x64 实验性未实机验证、其他平台不支持；未安装引擎时插件既有功能照常可用。
- 真实验证脚本与报告：
  - 新增 `docs/openmontage/evidence/T55/verify_platform_t55.real.ts`、`vitest.real.config.ts`：Windows + FFmpeg/FFprobe 环境执行中文长路径真实渲染、进程树取消与无引擎模式验证，并输出脱敏 `platform-report.json`（不写本机绝对路径，仅保留路径长度统计）。
  - 新增 `docs/openmontage/evidence/T55/platform-report.json`、`harness-electron-report.json` 与 `real-mp4/` 两份真实 MP4 成片证据。

## 平台支持结论

| 平台 | 结论 | 依据 |
| --- | --- | --- |
| Windows x64 | 首版支持 | 本机真实 Harness Electron 44.11.5 / ABI 149 部署、界面诊断、真实引擎安装/更新/取消/恢复、中文长路径渲染、进程树取消、无引擎模式均通过。 |
| macOS arm64 | 实验性（未实机验证） | 当前环境无 macOS 实机，无法执行真实系统安装/渲染验证；代码仅保留固定校验值的隔离 Node 分发配置，诊断/UI 明确标注实验性。 |
| Linux x64 | 实验性（未实机验证） | 当前环境无 Linux x64 实机，无法执行真实系统安装/渲染验证；代码仅保留固定校验值的隔离 Node 分发配置，诊断/UI 明确标注实验性。 |
| 其他平台/架构 | 不支持 | 无固定校验值的隔离 Node 分发；诊断返回 unsupported，设置面板禁用安装并说明插件其余功能仍可使用。 |

## 自动化与实机验证命令及结果（本机 Windows x64）

- 平台支持与设置 UI / 诊断聚焦测试：
  - `pnpm exec vitest run src/shared/openmontage/platformSupport.test.ts src/host/openmontage/EngineManager.test.ts src/client/app/videoStudio/openMontageSettingsModel.test.ts src/client/app/videoStudio/openMontageSettingsUi.test.tsx --reporter=dot`
  - 结果：4 files / 22 tests passed。
- 真实 Windows 安装器测试：
  - `pnpm exec vitest run src/host/openmontage/OpenMontageInstaller.test.ts --retry 0 --reporter=dot`
  - 结果：1 file / 7 tests passed（72.80s），覆盖真实 Windows 安装、更新冲突、取消、恢复与中文路径。
- 安全 / Host API / 渲染 / 队列 / 设置回归：
  - `PAIPIANGE_OFFLINE=1 pnpm exec vitest run src/host/openmontage/OpenMontageSecurity.test.ts src/host/openmontage/HostApi.e2e.test.ts src/host/openmontage/RenderOutput.e2e.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts src/host/openmontage/EngineManager.test.ts src/shared/openmontage/platformSupport.test.ts src/client/app/videoStudio/openMontageSettingsModel.test.ts src/client/app/videoStudio/openMontageSettingsUi.test.tsx --reporter=dot`
  - 结果：8 files / 82 tests passed（83.24s）。
- 真实已安装引擎工作流端到端：
  - `PAIPIANGE_OFFLINE=1 pnpm exec vitest run src/host/openmontage/Workflow.e2e.test.ts --retry 0 --reporter=dot -t "completes a real Chinese knowledge video"`
  - 结果：1 passed | 1 skipped（172.37s），真实引擎/bridge/FFmpeg/Remotion 渲染与崩溃恢复通过。
- 类型检查与构建：
  - `pnpm typecheck`：退出码 0。
  - `pnpm build`：退出码 0（仅既有 chunk 体积警告）；`lib/client.js` 12,492.27 kB、`lib/index.js` 3966.02 kB、`lib/index.d.ts` 199.24 kB。
- 全量离线测试：
  - `PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot`
  - 结果：退出码 0；Test Files `209 passed | 1 skipped (210)`，Tests `1587 passed | 2 skipped (1589)`，耗时 387.76s；无失败；跳过项与改动前基线一致（1 个跳过文件 / 2 个跳过测试）。

## 真实 Windows Harness Electron 部署与界面验证

- 部署命令：`bash scripts/deploy.sh`，退出码 0，7 个阶段完成：
  - 检测 Harness Electron 44.11.5 / ABI 149；
  - 构建并打包 `dsh-paipiange-0.5.3.tgz`；
  - `electron-rebuild` 并同步原生二进制，Electron 内验证输出 `[verify] better-sqlite3 OK, result = 42`、`[verify] dsh-paipiange OK, version = 0.5.3`；
  - 部署后恢复本地 `better-sqlite3` 至标准 Node ABI。
- 部署产物与本地构建文件一致性：
  - `lib/client.js` SHA-256：`dc280d326e8a05e7f5d4488962006ac76139065a81fc2c8b8b4083e8b4a94475`（本地与已部署包一致）。
  - `lib/index.js` SHA-256：`a900a550d480a7b8fbf81f53880768685c66ebd88d7148e519280e5941c254aa`（本地与已部署包一致）。
  - 已部署 `dsh-paipiange` 版本 `0.5.3`，构建产物包含平台支持标签文案。
- 真实 Harness CDP 界面验证（`dsh-app://app/`，临时调试端口验证后已关闭并正常重启 Harness）：
  - 插件入口可见；拍片哥工作台首页渲染成功（`PAIPIANGE CREATIVE STUDIO`）；
  - 进入「设置中心 → OpenMontage 引擎与供应商」，页面显示「平台支持」行与 `Windows x64 · 首版支持`；
  - 引擎诊断 `engineReady: true`、`status: ready`；`alerts: []`、`runtimeExceptions: 0`。
  - 脱敏报告：`docs/openmontage/evidence/T55/harness-electron-report.json`（`result: PASS`）。

## 中文长路径、真实渲染、进程树取消与无引擎模式

- 命令：`pnpm exec vitest run --config docs/openmontage/evidence/T55/vitest.real.config.ts --retry 0 --reporter=dot`
- 结果：PASS；脱敏报告 `docs/openmontage/evidence/T55/platform-report.json`。
- 中文长路径：
  - 测试根路径深度 6 段、包含中文与空格，根路径长度 135；合成源文件最大路径长度 264（超过 Windows 260 字符传统限制，通过长路径支持实际读写与渲染）。
- 真实本地渲染（`local-ffmpeg`，合成测试源，非付费生成）：
  - 预览 `real-mp4/long-path-preview-320x180.mp4`：H.264 + AAC，320×180，1.509s，46,897 B，SHA-256 `55f937cd76645d9b43c4d43a6681c0ffd66329e197bd62acd377dbbfd990b2b2`。
  - 9:16 成片 `real-mp4/long-path-aspect-9x16-720x1280.mp4`：H.264 + AAC，720×1280，1.509s，119,677 B，SHA-256 `400cbf1bfe00d054677804df6ffe30c156785aa2d9656fe3b15c41b85885ef79`。
  - 预览重复请求命中复用（`previewReusedOnRepeat: true`）；`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`。
- 进程树取消：
  - 在中文长路径中启动 Node 父进程与孙进程，调用 `terminateProcessTree`；Windows 使用 `taskkill` 成功终止整棵进程树（`method: taskkill`、`terminated: true`、父/孙进程均已退出）。
- 无引擎模式：
  - 模拟空 PATH 与不存在的引擎根目录时，诊断 `engineReady: false`、`renderReady: false`、`status: unavailable`、`platformSupport` 仍为 `win32-x64 supported`；
  - 引擎目录未被创建；使用真实本地 SQLite 打开数据库并读写虚构视频项目成功，证明无引擎时插件既有功能与存储仍可运行。

## 隐私与费用说明

- 证据 JSON 仅保留脱敏字段（路径长度、布尔值、校验和与尺寸），不包含用户名、本机绝对路径或会话/用户数据；两份 MP4 为 FFmpeg 合成测试源生成，不含用户素材。
- 全程未调用付费 API、未发布正式版本；部署仅连接本地 Harness 与项目既有发布脚本。
- 临时 CDP 调试脚本位于未跟踪 `.artifacts/` 并已清理；Harness 验证后以普通模式重启，调试端口关闭。

## 已知限制与后续事项

- 当前仅有一台 Windows x64 实机；macOS arm64 / Linux x64 未做实机安装/渲染验证，因此仅标为实验性，其他平台标为不支持，不宣称已支持。
- 后续如有 macOS/Linux 实机，可按同一验证脚本思路（平台支持断言、隔离 Node 分发校验、真实渲染与取消）补齐后，再决定是否提升为首版支持。
- 下一可执行任务：T56（安全、隐私、开源和商用发布审查）。
- 未做 git push，未发布正式版本或 npm 包。
