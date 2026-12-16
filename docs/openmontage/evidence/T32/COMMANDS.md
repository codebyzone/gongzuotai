# T32 原生 UI 实机回归 — 实施与验证记录

## 实施摘要

- 真实 UI 链路改造：
  - `src/host/openmontage/PipelineService.ts`：新增 `AsyncLocalStorage` 能力探测作用域 `runWithSharedCapabilityRefresh`。进入作用域时只执行一次 fresh capability probe，作用域内 `getCapabilities(...)` 复用同一快照；`Compose.loadContext` 用该作用域包裹阶段校验与上下文加载，消除交付检查中由 Edit/Asset/ScenePlan/Script/Proposal 多层 `assertStageAllowed` 反复触发 Python `tool_registry` 探测（每次 6–7.5 秒，原先累计 >90 秒）的瓶颈。作用域外 `getCapabilities({ refresh: true })` 语义保持不变，Edit/ScenePlan 的能力变更检测仍即时生效。
  - `src/host/openmontage/Compose.ts`：`loadContext` 拆为作用域入口与 `loadContextInner`，保持既有阶段与审批校验逻辑不变。
  - `src/host/api/routes/openmontage.ts`：新增 `POST .project.compose?background=1` 后台合成任务与 `GET .project.compose.job` 查询路由，任务运行中返回 202、重复请求返回已有任务、缺失任务返回 404，避免长时本地渲染阻塞 UI 请求。
  - `src/client/app/hostClient/openmontage.ts`：新增 `startOpenMontageCompose`、`getOpenMontageComposeJob`、`waitForOpenMontageCompose`，使用真实后台任务与轮询。
  - `src/client/app/videoStudio/PostProductionPanel.tsx`：生成成片改用后台 compose 启动、轮询真实任务状态并处理错误，保持现有 UI 与暖棕金风格。
  - `src/host/openmontage/HostApi.e2e.test.ts`：新增 background compose 任务端到端测试（202 accepted、job running、轮询 succeeded、201 response、compose 阶段 succeeded 与缺失任务 404）。
  - `src/client/app/hostClient/openmontage.test.ts`：新增 background compose 启动/job 轮询与错误映射测试。
  - `src/host/openmontage/PipelineService.test.ts`：新增作用域内多次 `getCapabilities({ refresh: true })` 只探测一次、新作用域重新探测、作用域外刷新语义不变的测试。
  - `src/host/openmontage/Delivery.test.ts`：补充安全 ZIP 解包到中文目标路径 `中文 目录/解包 测试` 并读取 `b/说明.txt` 内容为 `中文内容` 的断言。
  - `scripts/deploy.sh`：部署时把本机私有 bridge 位置写入运行目录指针，供插件在 Harness 独立工作目录启动时发现本机素材/合成工具（仅本机运行目录，不写入仓库）。

## 实机验证（脱敏）

- 环境与部署：关闭本机调试 Harness 后执行 `bash scripts/deploy.sh`，完成 Electron 44.11.5 / ABI 149 的 better-sqlite3 重编译、`dsh-paipiange-0.5.3.tgz` 打包、插件覆盖与自校验；随后以 `--remote-debugging-port=9222` 启动同一已部署版本，通过真实页面 `dsh-app://app/` 的 AI 视频工坊完成回归。验证全程无付费 API 调用，项目、来源、素材、字幕与成片内容全部为虚构示例。
- 首条视频真实 UI 流程（新建 → 批准 → 生成 → 预览 → 导出）：
  - 通过真实 UI 新建虚构项目“T32 实机验收虚构短片：春日排练的十分钟约定 B”，配置 9:16 / 36 秒 / 30fps / zh-CN、6 个虚构授权来源与预算保护；依次完成研究、创意方案、剧本、分镜、素材、剪辑、合成阶段。
  - 审批链路真实写入 Host：项目 `revision=20`，`proposal`/`script`/`scene_plan`/`assets` 阶段均为 `approved`，`edit`/`compose` 为 `succeeded`；费用流水 8 项全部为本地工具（5 项 Windows SAPI 语音、1 项 Mermaid 图表、2 项 Pygments 代码片段）`succeeded`，`confirmedMinor=0`、`unknownMinor=0`、`paidCalls=false`，没有付费调用。
  - 真实本地合成为 r4：Remotion 渲染 + FFmpeg 质检通过，输出 MP4 `1080×1920`、`30fps`、`34.325s`、`h264/aac`、`10,482,477` 字节，`sha256=feeaa63f56e6…677d`；封面 PNG `720×1280` `215,064` 字节；字幕 SRT `647` 字节、`9` 条真实中文字幕线索（例如 `虚构社区A在四周内完成了42次固定时`）。
  - 交付面板显示“已验证，可预览导出 / 审批：无需审批 / 允许预览 / 允许导出与入库”，`4/4` 类可预览产物、`4/4` 已验证导出/素材库；媒体真实播放：`duration=34.325333`、`readyState=4`、`buffered=0–34.325333`、`error=null`；静音播放 2.5 秒后 `currentTime=2.457`、`paused=false`；seek 到 `12.5s` 成功（耗时约 31ms）；音频可播放前进，封面图片 `loaded=true`（720×1280），字幕 9 条线索渲染正常。
  - 真实界面导出生成 4 项已验证产物（MP4 10,482,477B、SRT 647B、封面 PNG 215,064B、ZIP 10,701,415B），导入素材库生成 4 项（3 个 `file` + 1 个 `image`）；再次导出/导入均命中幂等并给出“幂等命中：沿用既有 4 项导出记录，未生成重复文件。”与“幂等命中：沿用既有素材库导入结果（4 项）。”提示，未生成重复记录。截图见 `edit-compose-r4-1280.png`、`delivery-ready-1280.png`、`delivery-exported-1280.png`、`delivery-library-1280.png`，成片真实抽帧见 `frames/rendered-frame-01-hook.jpg` 与 `frames/rendered-frame-04-climax.jpg`。
- 交付接口性能修复验证：修复前交付检查因多层阶段校验反复执行 Python 能力探测累计 >90 秒并超时；修复后真实 `GET .project.delivery` 单次约 `7.5–9.1s`（最终复测 `9,148ms`）返回 200，`ready/previewable/exportable=true`、`inputHashFresh=true`、`checkpointHashMatched=true`、`qcPassed=true`，`networkUsed=false`、`paidCalls=false`。
- 加载态与失败态：
  - 通过真实按钮触发刷新时，页面进入“正在读取项目真实快照…”全页加载态，右上角按钮显示“刷新中…”并禁用；完成后恢复“已验证，可预览导出”。截图 `delivery-loading-1280.png`。
  - 使用 CDP `Network.setBlockedURLs` 阻断 `*openmontage.project.delivery?*` 后点击刷新，界面显示 `role=alert`：“操作未完成 / 无法连接到本地服务: Failed to fetch / 重试”，导出/导入按钮保留禁用与阻断说明；截图 `delivery-failure-1280.png`。解除阻断后刷新恢复“已验证，可预览导出 / 4/4 / 4/4”。本次阻断请求在 Chromium 中等待约 262 秒才返回 `Failed to fetch`（属浏览器阻塞网络请求行为），应用界面在失败返回后正确呈现并可重试恢复。
- 键盘可达性：从“重新生成剪辑决策”按 Tab 聚焦到“刷新成片状态”，`:focus-visible=true`，焦点轮廓 `1.42857px solid rgb(245,213,167)`，按钮尺寸 `124×44`；通过 CDP 发送 Enter `rawKeyDown/char/keyUp` 后按钮真实触发（点击计数 `1`，右上角出现“刷新中…”），约 `11.3s` 后恢复就绪。
- 响应式：1280×774、768×774、600×774、390×844 四个视口下文档、`.pa-root`、交付面板横向溢出均为 `0`（`docOverflowX=0/rootOverflowX=0/secOverflowX=0/overflowEls=[]`）；交付区按钮全部高度 `44px`，无小于 44px 的点击目标；窄屏下按钮堆叠满宽、卡片单列可读。截图 `delivery-768.png`、`delivery-600.png`、`delivery-390.png`。
- 减少动画：`no-preference` 下最大过渡 `0.22s`、最大动画 `0s`；`prefers-reduced-motion: reduce` 下过渡与动画最大时长均约 `0.00001s`，运行中的动画列表为空。
- 中文路径：T02 已在真实中文/空格引擎路径 `中文 路径测试/repo` 下通过 Remotion 渲染 `渲染 输出/中文 测试.mp4`（见 `docs/openmontage/evidence/T02/cn-render-ffprobe.json` 与 T02 `COMMANDS.md`）；本轮新增真实 ZIP 解包到中文目标路径断言通过；实机项目标题、来源、字幕线索与成片画面均为中文并正常展示/导出/播放。
- 现有功能回归：在真实 Harness 依次切换首页、公众号工坊、手绘漫画、专属童话书、Muse 创作、爆款文章、作品与素材、AI 视频工坊 8 个入口，全部可点击并渲染；`errors=[]`、`alerts=[]`、`overflowX=0`。Muse 页面显示本机既有 `ECONNREFUSED` 本地探测失败状态，未发起任何付费调用。
- 清理与恢复：验收与证据保存后关闭调试 Harness，恢复验收前 SQLite 备份（`paipiange.sqlite.bak-t32-20261216-153118`）。由于该备份仍含更早的 T30 虚构项目残留（`t30-cost-ui-demo-1`：1 条项目、1 条 artifact、5 条费用流水），一并删除，使数据库回到预 T32 基线（5 个既有虚构项目、130 项素材、`user_version=23`）；随后普通启动自动迁移到 v24，`video_project_deliveries` 存在且为 0 行，`integrity_check=ok`。删除 T32 的 3 个虚构项目目录、导出目录、4 个入库素材文件、所有临时 `t32-*` 脚本/截图/日志及 `om-deliv-trace.log`，并移除本次备份文件。最后以普通方式启动 Harness（无 `--remote-debugging-port`），确认 5 个进程正常、9222 端口关闭、项目/交付/素材数据无 T30/T32 残留。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `npx vitest run src/host/openmontage/Delivery.test.ts --reporter=dot`：1 file / 6 tests passed，退出码 0（含中文目标路径 ZIP 解包断言）。
- `npx vitest run src/host/openmontage/PipelineService.test.ts src/host/openmontage/Delivery.test.ts src/host/openmontage/Edit.test.ts src/host/openmontage/ScenePlan.test.ts src/client/app/hostClient/openmontage.test.ts --reporter=dot`：5 files / 44 tests passed，退出码 0，耗时 86.48s。
- `npx vitest run --reporter=dot`（全量）：`137 passed | 1 skipped (138 files)`，`1233 passed | 2 skipped (1235 tests)`；退出码 1 仅因长时同步 Remotion 真实渲染测试（`Compose.test.ts` 约 210s）产生已知 Vitest worker `onTaskUpdate` 内部 RPC 超时 unhandled error，无业务测试失败（与 T30 记录的既有环境现象一致）。`PipelineService.test.ts` 单文件 9 tests passed 干净通过（7.65s）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件加载自校验通过。
- 实机 Harness（CDP 驱动）：新建→批准→生成→预览→导出的真实 UI 全流程、交付 API 性能、加载/失败/重试、键盘 Enter、四视口响应式、减少动画与 8 个主页面回归全部通过；证据截图见本目录 PNG/JPG。
- 清理后核验：SQLite `user_version=24`、`integrity_check=ok`、`video_projects=5`、`assets=130`、`video_project_deliveries=0`；普通启动 Harness 进程命令行不含调试参数，`http://127.0.0.1:9222/json/version` 不可达（HTTP 000）；本机数据目录仅保留既有 5 个虚构项目目录，无 OpenMontage 导出目录，4 个 T32 入库素材文件已删除，临时 `t32*` 文件数量为 0。

## 费用与远端任务记录

- 全程零付费 API 调用；无真实远端生成任务；仅使用本机 Harness、Host SQLite、本机 Windows SAPI、Mermaid、Pygments、Remotion 与 FFmpeg。
- 未做 git commit / push，未发布正式版本。
