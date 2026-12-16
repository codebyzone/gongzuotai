# T26 引擎与供应商设置 UI — 实施与验证记录

## 实施摘要

- Host 客户端扩展：
  - `src/client/app/hostClient/openmontage.ts`：补充引擎诊断（`OpenMontageEngineDiagnostics` / 工具探测 / 仓库探测）、安装进度（`OpenMontageInstallProgress`）、能力快照（`OpenMontageCapabilitiesResponse` / renderer / tool / capabilitySummary）类型；新增 `getOpenMontageEngine`、`getOpenMontageInstall`、`startOpenMontageInstall({ confirm: true, reinstall? })`、`cancelOpenMontageInstall`、`getOpenMontageCapabilities`，全部复用 `apiFetch` 认证与错误处理；安装 POST 仅接受显式 `confirm: true`。
  - `src/client/app/hostClient/openmontage.test.ts`：验证 engine / install / capabilities 路由、安装 POST 体与显式确认、重装字段与取消路由。
- 设置模型与界面：
  - `src/client/app/videoStudio/openmontageSettingsModel.ts`：安装/就绪状态归类（未安装、安装中、安装失败、依赖不完整、Agent 不可用、已就绪）、安装步骤与步骤文案、探测状态中文映射、探测行构建、进度格式化、已有模型配置分组与密钥存在标记（仅布尔值）。
  - `src/client/app/videoStudio/OpenMontageSettingsPanel.tsx`：真实数据容器读取 engine / install / capabilities / `listBackends()`；安装中每秒轮询真实进度并在终态刷新状态；安装/重装需在确认对话框中显式确认；取消安装调用真实取消接口；展示状态/版本/隔离策略、依赖探测缺口、安装进度/错误/警告、卸载影响说明、真实能力快照（能力项、合成器、供应商统计、全部工具、运行警告）、已有模型配置 ID 分组；不包含任何密钥输入框或密钥展示。
  - `src/client/app/videoStudio/openMontageSettings.css`：暖棕金主题，全部样式限定在 `.pa-root .pa-om-settings` 命名空间；44px 主要点击区域、可见焦点、560px 容器查询响应式与 `prefers-reduced-motion` 降级。
  - `src/client/app/videoStudio/openmontageSettingsModel.test.ts`：六种状态归类、进度/步骤/状态文案、探测行、已有配置分组与密钥布尔标记。
  - `src/client/app/videoStudio/openMontageSettingsUi.test.tsx`：服务端渲染验证未安装、安装失败、已就绪、Agent 不可用四种验收状态；安装确认对话框与卸载影响；运行中进度与取消按钮；无密码/任意输入框，不输出密钥。
- 设置页接入与功能开关：
  - `src/client/app/WorkspacePage.tsx`：设置页在后端管理后按 `showOpenMontage` 条件渲染 `OpenMontageSettingsPanel`。
  - `src/client/app/PaipiangeRoot.tsx`：将 Host OpenMontage 状态探测结果 `openMontageAvailable` 传给 `WorkspacePage`；flag 关闭/404/不可达时不渲染设置面板。
  - `src/client/app/BackendManager.tsx`：后端管理 section 增加 `id="pa-backend-manager"`，供设置面板「前往模型配置」锚点跳转。

## 实机验证（脱敏）

- 部署：关闭本机 Harness 后执行 `bash scripts/deploy.sh`，完成 Vite 预览构建、tsdown 插件构建、针对 Electron 44.11.5（ABI 149）的 better-sqlite3 编译、实机插件同步与 Electron 加载自校验；重启 Harness 后插件正常启用。
- 实机设置页：在真实 Harness 打开「拍片哥工作台 → 设置中心」，出现「OpenMontage 引擎与供应商」面板；面板真实显示当前状态「Agent 不可用」，与 Host 真实数据一致（引擎已安装就绪、渲染依赖就绪、Agent 运行器诊断项正常但能力快照中 Agent 不可用），未伪造连接成功。
- 实机状态与能力：展示固定 commit、隔离策略、功能开关、诊断时间；六项真实探测（仓库 commit、隔离 Python 3.11.15、隔离 Node v22.23.4、FFmpeg、ffprobe、Harness headless CLI）；真实能力快照 `upstream-registry` 含能力项、ffmpeg/remotion/hyperframes 状态、供应商统计（如 `video_post 7/8`）、42 个工具状态与说明。
- 实机模型复用：显示已有后端真实 `backend-*` ID 与用途分组（文字、图像、TTS、视频），仅显示名称/ID/用途与「已有密钥/无密钥」，面板中 `input`/`textarea` 数量为 0；「前往模型配置」锚点目标存在。
- 实机安装确认：点击「重新安装引擎」打开真实确认对话框（`role="dialog"`、`aria-modal="true"`，初始焦点在「取消」），内容包含固定 commit、隔离安装、不修改全局 PATH、保留旧版本与数据、不调用付费 API；点击取消后对话框关闭，未启动任何真实安装任务，安装区仍显示「当前没有安装任务记录」。
- 卸载影响：页面展示隔离目录范围、不修改全局 PATH、不自动删除项目/成片数据、不提供一键卸载，要求先停止任务并关闭 Harness 后手动清理。
- 正常启动恢复：验证后关闭带调试端口实例，重新以正常参数启动 Harness 主进程。

## 实际测试命令与结果

- `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误。
- `pnpm exec vitest run src/client/app/hostClient/openmontage.test.ts src/client/app/videoStudio/openmontageSettingsModel.test.ts src/client/app/videoStudio/openMontageSettingsUi.test.tsx src/client/app/videoStudio/videoStudioUi.test.tsx --retry 0 --reporter=dot`：`4 files / 14 tests passed`。
- `pnpm build`：退出码 0；Vite 预览构建完成，tsdown ESM 28 files 约 2604.77 kB，CJS `lib/client.js` 约 10743.42 kB。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149；better-sqlite3 与插件加载自校验通过。
- 实机 Harness 验证：设置页面板真实数据、四态中的 Agent 不可用、确认对话框打开/取消、无密钥输入、锚点跳转通过；零付费 API 调用、未启动真实安装任务。
- 全量回归：沿用 T25 阶段 `pnpm test -- --reporter=dot --maxWorkers=4` 结果（120 files passed / 1135 tests passed / 2 skipped；仅 Vitest 长时运行出现 1 条内部 `onTaskUpdate` RPC 超时）。T26 仅新增客户端设置面板与设置页条件挂载，后续阶段继续复测全量回归。

## 已知限制

- 本机处于真实「Agent 不可用」状态：引擎探测中 Harness headless CLI 可执行，但能力快照中 Agent Runner 未就绪；面板如实分别展示探测结果与能力快照，未将 Agent 显示为可用。
- 本机已安装真实引擎，本轮未执行破坏性卸载或真实重装；未安装与安装失败态由设置模型/界面测试及既有 Host 安装测试覆盖。
- 未调用付费 API、未发布正式版本、未做 git commit / push。
