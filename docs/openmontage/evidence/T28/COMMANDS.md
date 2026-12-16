# T28 流水线时间线与日志 UI — 实施与验证记录

## 实施摘要

- 数据与交互模型：
  - 新增 `src/client/app/videoStudio/pipelineTimelineModel.ts`：按流水线清单生成动态阶段顺序并追加快照中额外阶段；合并最新 stageRevision；统计阶段历史条数、当前阶段与最新产物；基于真实 `asset_manifest` 元数据生成逐资产进度（新生成/缓存复用/已记录、路径、哈希、工具、供应商、费用、延后资产），无 `totalTasks` 时不伪造百分比；提供 `getProjectControlState`（执行/暂停/继续/取消/重试的启用条件与禁用原因，含 `cancelling`、`needs_reconciliation`、活跃运行冲突保护）；生成取消中与远端未知/对账告警、阶段错误与失败资产摘要、事件中文标签/摘要/脱敏复制文本、SSE 快照裁剪与连接状态标签。
  - 新增 `src/client/app/videoStudio/openmontageRedaction.ts`：对 `Bearer`、`sk-`、`api_key`/`access_token`/`token`/`password`/`secret` 等键值做脱敏，支持递归对象裁剪（深度/长度/数组/键数上限）与脱敏字符串化。
  - 修改 `src/client/app/videoStudio/projectReviewModel.ts`：错误文案补充 `REMOTE_STATUS_UNKNOWN`、`ACTIVE_RUN_CONFLICT`、`ACTIVE_STAGE_CONFLICT`、`NO_LEGAL_STAGE`、`PROJECT_ARCHIVED`、`CAPABILITY_UNAVAILABLE` 中文说明，并对基础错误消息脱敏。
- 面板与样式：
  - 新增 `src/client/app/videoStudio/PipelineTimelinePanel.tsx`：`PipelineTimelineView` 展示连接状态/重连按钮/刷新、重置与同步提示、运行时告警（取消中、远端未知需对账、活跃运行、未知费用）、流程控制（执行下一阶段/暂停/继续/取消项目/重试失败阶段，禁用原因、请求中状态、控制结果通知、结构化错误与“复制错误”）、动态阶段时间线（状态、修订、尝试、历史、任务、最新产物路径、阶段错误与“复制阶段错误”）、逐资产进展/延后资产/最近素材失败记录与复制、事件日志（最新在前、最多 500 条、事件复制与脱敏载荷展开）。
  - `PipelineTimelinePanel` 容器实现真实 SSE 订阅：连接 `/api/paipiange.openmontage.project.events?id=...&cursor=...`；按游标重连、在线/离线事件处理、指数退避重试（800/1600/3200/6400/10000ms）；快照仅接受不旧于当前修订/事件序号的版本；事件到达时防抖刷新项目快照；重置事件 `project_deleted`/`cursor_out_of_range`/`cursor_before_retention` 分别处理；项目切换时重置状态。
  - 流程控制使用幂等键缓存与同步 ref 防重入，成功后应用较新快照并展示任务 ID、重复请求、费用对账结果；错误转为可复制且脱敏的中文错误块，修订冲突可刷新项目。
  - 复制按钮先脱敏再写入剪贴板，优先 `navigator.clipboard.writeText`，失败回退 `execCommand('copy')`，提供“已复制/复制失败”状态与 toast。
  - 新增 `src/client/app/videoStudio/pipelineTimeline.css`：暖棕金主题、`.pa-root` 作用域、44px 点击区域、focus-visible、容器查询（780px/560px，控制网格与字段折叠）、`prefers-reduced-motion` 降级、长文本换行与超窄容器防溢出。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：向项目详情传入当前流水线阶段清单并挂载 `PipelineTimelinePanel`。
- 客户端传输契约：
  - 复用并完善 `src/client/app/hostClient/openmontage.ts` 的 SSE 块解析、`streamOpenMontageProjectEvents`（含 `Last-Event-ID`/cursor 参数、错误帧/HTTP 错误/json 解析错误处理）以及 `.project.run/pause/resume/cancel/retry` 控制请求封装。
- 测试：
  - 新增 `src/client/app/videoStudio/pipelineTimelineModel.test.ts`（阶段排序/最新修订/产物、资产真实计数与无总数、控制状态矩阵、告警脱敏、事件合并上限/复制/失败资产、阶段错误复制、快照裁剪/连接标签、错误码与脱敏工具）。
  - 新增 `src/client/app/videoStudio/pipelineTimelineUi.test.tsx`（动态顺序、状态文案、无伪造百分比、真实 asset_manifest 逐资产/延后资产、取消中/待对账/离线/重置提示、控制 busy/notice/可复制脱敏错误、渲染结果无敏感值）。
  - 修改 `src/client/app/hostClient/openmontage.test.ts`：补充 SSE 块解析、跨分片流式快照/项目事件/reset 帧、HTTP 404/HTML/error 帧/损坏 JSON、五个控制路由与幂等键封装测试。

## 实机验证（脱敏）

- 部署：关闭本机 Harness 后执行 `bash scripts/deploy.sh`，完成 Electron 44.11.5 / ABI 149 的 better-sqlite3 重编译、插件加载自校验；验证结束后恢复不带调试端口的正常 Harness 启动（调试端口关闭）。
- 实时 SSE 与快照：打开新虚构项目后在界面修改标题并保存，连接状态保持“实时事件流已连接”，事件日志不刷新页面即出现 `#2 project.updated`（项目修订 r2 · 字段 title），控制提示保存成功后按钮回到非请求状态。
- 切页与重启一致：
  - 切到首页再返回 AI 视频工坊并重新打开项目，列表卡片显示 r2，详情显示新标题，SSE 从游标 0 重放 `#1 project.created`、`#2 project.updated`，连接恢复已连接。
  - 对排队中的虚构项目在界面点击“暂停”，项目状态变为已暂停（r4），事件日志即时出现 `#6 project.paused`；禁用原因显示“执行下一阶段：项目已暂停，请使用「继续」恢复执行”“继续：没有可恢复的暂停阶段”“重试失败阶段：没有可重试的失败阶段”。
  - 点击“取消项目”，项目变为已取消（r5），通知显示“项目已取消；费用对账：已取消 0 项，未知 0 项。”，日志即时出现 `#7 project.cancelled`；取消后“执行下一阶段”按参考流水线顺序启用。
  - 点击“执行下一阶段”得到真实能力预检失败（`CAPABILITY_UNAVAILABLE`：未配置 OpenMontage Agent Runner，且 image_selector/tts_selector 不可用），界面展示中文标题、原因与提示及“复制错误”按钮，未伪造任务或成功状态。
  - 点击“复制错误”后按钮变为“已复制”，出现“已复制到剪贴板（敏感信息已脱敏）。”提示；页面聚焦后读取系统剪贴板核对内容为脱敏错误文本（含错误码/标题/原因/提示），无密钥或凭据。
  - 正常重启 Harness（不带调试端口）后再检查：列表卡片仍为 r7 已取消，详情保持最后标题，事件日志完整重放 `#1`–`#9`（含暂停、取消、多次更新），流水线清单加载完成后显示 8 个真实阶段（研究简报→创意方案→剧本→分镜规划→素材生成→剪辑计划→合成渲染→发布交付）；再次恢复不带调试端口的正常启动。
- 断网与恢复：
  - 使用浏览器离线仿真后，连接状态立即显示“网络已断开，等待恢复”，出现“立即重连”按钮与“网络已断开，联网后自动重连并回放缺失事件。”提示；恢复在线后自动重连并回到“实时事件流已连接”，已有事件完整保留。
  - 通过阻断事件流端点并触发离线/在线验证重连退避：连接状态依次显示“事件流已断开，正在第 1 次重连…”/“正在第 2 次重连…”（保留“立即重连”按钮）；在事件流不可用期间通过界面保存标题修订 r7，项目快照更新成功但事件日志仍停留在 `#8`；解除阻断并点击“立即重连”后连接恢复，缺失的 `#9 project.updated`（r7）按游标补发回放，事件总数由 8 恢复为 9。
- 逐资产进展与无伪造百分比：当前虚构项目尚无 `asset_manifest`，实机素材区块显示“不伪造百分比/不显示百分比”的占位说明并以阶段状态展示；真实计数、资产明细、缓存复用与延后资产渲染由组件测试覆盖（可见文本断言不含 `%`）。
- 取消中与远端未知状态：组件测试使用真实快照字段分别渲染 `cancelling`（取消请求已受理、费用对账入口）与 `needs_reconciliation`（远端任务状态未知、remoteRef、活跃运行阻止恢复原因、未知费用、复制状态说明）；当前本机未配置 Agent Runner，无法在实机产生真实活跃远端任务进入该状态，未伪造运行记录。
- 响应式、点击区域与减少动画：实机 1280×774 下文档/`.pa-root`/时间线均无横向溢出，流程控制 5 列、阶段字段 3 列，按钮最小高度 44px；768×774 与 600×774 下无横向溢出、控制与字段折叠为 1 列；390×844 下经补充长文本换行与 `max-width`/`min-width` 调整后文档/`.pa-root`/时间线均无横向溢出；`prefers-reduced-motion: reduce` 下按钮/复制按钮/阶段卡片 transition 计算值为 `0s`。
- 正常启动恢复：最后停止调试实例并以正常方式启动 Harness，确认主进程无调试参数且 `9222` 调试端口已关闭。

## 实际测试命令与结果

- `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误。
- `pnpm exec vitest run src/client/app/videoStudio/pipelineTimelineModel.test.ts src/client/app/videoStudio/pipelineTimelineUi.test.tsx src/client/app/hostClient/openmontage.test.ts --maxWorkers 4 --retry 0`：`3 files / 21 tests passed`（openmontage 10、model 7、UI 4）。
- `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "executes run, approve, reject, pause, resume, cancel, retry|streams sanitized events over SSE" --maxWorkers 4 --retry 0`：`2 passed / 12 skipped`。
- `pnpm build`：退出码 0；类型检查通过；Vite 预览构建 4712 modules，产物 CSS 176.24 kB、JS 9,265.03 kB；tsdown ESM 28 files 约 2606.52 kB、CJS `lib/client.js` 约 10947.63 kB。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149；tarball 生成、better-sqlite3 重编译与同步、插件加载自校验（version 0.5.3）通过；本地 better-sqlite3 恢复标准 Node ABI。
- 实机验证：CDP 驱动真实 Harness 页面完成标题保存/SSE 推送、暂停、取消、能力预检错误与剪贴板复制、切页重开、离线/在线、事件流阻断补发、正常重启持久化、1280/768/600/390 视口与减少动画检查；验证后恢复普通启动（无调试端口）。

## 费用与远端任务记录

- 全程零付费 API 调用；无真实远端任务；仅使用本机 Harness、Host SQLite、真实 Host SSE/控制接口与本地 UI 验证。
- 验证项目均为虚构标题与虚构主题，未使用真实用户数据、密钥或创作内容。
- 未做 git commit / push，未发布正式版本。
