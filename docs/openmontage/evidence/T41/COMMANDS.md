# T41 手绘漫画转动态漫画 — 实施与验证记录

## 实施摘要

- 后端提取、存储与渲染：
  - 新增 `src/shared/openmontage/comicImport.ts`：定义分镜镜头、角色参考、画风快照、对白、动态运镜参数、渲染选项/状态/尝试/输出与导入详情类型。
  - 新增 `src/host/openmontage/ComicVideoImport.ts`：离线读取现有手绘漫画项目的分镜页面、角色参考、画风快照与对白，生成 `version: 1.0` 提取记录；保留有/无参考图状态、缺失参考提醒、逐镜头对白与确定性运镜；导入固定 `paidCalls: false`，不修改原漫画。
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v27，创建不可变 `video_project_comic_imports`（来源版本、提取 JSON、不可变触发器）与可变 `video_project_comic_motions`（渲染状态与成片镜像）。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增 `saveProjectComicImport`、`getProjectComicImport`、`saveProjectComicMotion`、`getProjectComicMotion`，校验项目归属、版本与不可变冲突，删除项目时级联清理。
  - 新增 `src/host/openmontage/ComicMotionRenderer.ts`：默认本地静图动画（FFmpeg zoompan 运镜 + 本机 Windows SAPI 中文配音 + ASS 对白字幕 + H.264/AAC 逐镜头合成与 concat 连续成片），全程 `paidCalls: false`/`networkUsed: false`/`remoteCalls: 0`；可选 Muse 图生视频模式复用现有视频运行器，要求逐次远程素材/付费同意，无 Muse 时明确返回不可用原因，`billingUncertain`/`authRevoked` 致命错误停止自动重试；支持单镜头重试与 `retryFailedOnly` 复用已通过镜头（方案/输入哈希/产物校验）；提供同源带 Range/HEAD/下载的媒体响应。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/shared.ts`、`src/host/api/routes/openmontage.ts`、`src/host/index.ts`：新增动态漫画导入、详情、方案审批渲染、状态查询与成片媒体路由，导入仅创建草稿（零阶段/产物/费用/运行/审批，幂等与显式新版本），并接入真实默认渲染器依赖。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增动态漫画导入、查询、渲染与媒体 URL 客户端封装及类型导出。
- 客户端工坊与审核界面：
  - 新增 `src/client/app/comicStudio/comicVideoImportModel.ts`：完成/运行中/失败/暂停/分镜缺失/页面缺图等资格与明确中文禁用原因判断。
  - 修改 `src/client/app/comicStudio/ComicPreview.tsx`、`ComicStudioPage.tsx`、`comicStudio.css`：已完成漫画展示「生成动态漫画」卡片，说明确认方案后才渲染且不修改原漫画；未完成作品禁用并说明原因；点击创建草稿并跳转视频工坊。
  - 新增 `src/client/app/videoStudio/ComicImportReviewPanel.tsx`、`comicImportReview.css`：展示提取摘要、许可未声明提示、角色参考状态、画风快照、逐镜头分镜/运镜/对白、导入提醒、渲染模式选择（默认本地静图动画；Muse 不可用时展示明确原因）、方案确认与远程同意复选框、最大重试次数、仅重试失败镜头、渲染状态与尝试记录、成片预览/下载、零付费/远程调用标识；`.pa-root` 作用域、容器查询窄屏单列、主要控件不小于 44px、减少动画降级。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`、`src/client/app/PaipiangeRoot.tsx`：接入审核面板，支持漫画工坊跳转打开新视频草稿。
- 自动化测试与证据：
  - 新增 `src/host/openmontage/ComicVideoImport.test.ts`（4 tests）。
  - 新增 `src/host/openmontage/ComicMotion.e2e.test.ts`（2 tests，真实 FFmpeg/SAPI 本地渲染与合成、真实路由/存储/媒体流、单镜头重试/复用/致命错误停止/注入式 Muse 运行器零真实付费调用）。
  - 新增 `src/host/storage/videoProjectComicRepository.test.ts`（3 tests）。
  - 新增 `src/client/app/comicStudio/comicVideoImportModel.test.ts`（3 tests）、`src/client/app/comicStudio/comicPreviewImportUi.test.tsx`（2 tests）、`src/client/app/videoStudio/comicImportReviewUi.test.tsx`（6 tests）。
  - 新增 `docs/openmontage/evidence/T41/COMMANDS.md`；更新 `docs/openmontage/PROGRESS.md` 与 `IMPLEMENTATION.md` T41 复选框。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm exec vitest run src/host/openmontage/ComicVideoImport.test.ts src/host/openmontage/ComicMotion.e2e.test.ts src/host/storage/videoProjectComicRepository.test.ts src/client/app/comicStudio/comicVideoImportModel.test.ts src/client/app/comicStudio/comicPreviewImportUi.test.tsx src/client/app/videoStudio/comicImportReviewUi.test.tsx`：6 files / 20 tests passed，耗时约 15.3s；其中真实渲染 E2E 2 tests passed（约 11.4s）：
  - 真实 API/存储/FFmpeg/SAPI 用例：真实导入草稿零阶段/零费用/零运行；提取版本 1.0、2 页、3 句对白含说话人；重复导入冲突与显式新版本；未批准 409；Muse 无同意 409；Muse 不可用 503；静态渲染 2 镜头均 `local-static-motion` 成功并合成 720×960 / 30fps / H.264 + AAC / 2 镜头连续成片，`paidCalls=false`、`remoteCalls=0`、`networkUsed=false`；幂等重放；原漫画版本/状态/页面未变；`video_project_costs` 为 0；媒体 GET 字节与 SHA-256 一致、Range 返回 206、HEAD 空体、下载头为 `dynamic-comic.mp4`。
  - 渲染器级用例：单镜头失败重试（尝试记录 [失败, 成功]）；`retryFailedOnly` 复用已通过镜头并追加复用提醒；注入式 Muse 运行器校验 `video_selector`/`image_to_video` 请求含页面参考图与场景/角色/对白提示，部分成功与失败计数、远程调用计数递增；`billingUncertain` 致命错误只尝试一次即停止自动重试；全程无真实付费调用。
- 回归：
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "gzh articles|project imports|imports approved"`：1 passed / 18 skipped（既有导入/审批链路回归通过）。
  - `pnpm exec vitest run src/host/storage/videoProjectRepository.test.ts src/client/app/comicStudio/comicModels.test.ts src/client/app/comicStudio/comicVideoImportModel.test.ts src/client/app/comicStudio/comicPreviewImportUi.test.tsx`：4 files / 20 tests passed（含既有存储/漫画回归）。
- `pnpm build`：退出码 0（Vite 预览构建成功；tsdown ESM 28 files、`lib/client.js`）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物 SHA-256 一致（`lib/index.js` 为 `d6d15ae92f67e22eceb648141fe6cec5b80dbfbd2999a5f434e69266485cae59`，`lib/client.js` 为 `6638819baf41d1a5fbb7db077e6789e229e96130989bd7fe86fad49abbf0dc9f`）。

## 实机验证（脱敏）

- 部署后使用真实 Harness 数据目录临时注入一个虚构、匿名的已完成漫画项目（2 页、2 角色、3 句对白，均含真实 PNG 页面/参考图；验收前已备份 SQLite，验收后恢复并清理），通过调试端口驱动真实界面：
  - 打开「拍片哥工作台」→「手绘漫画」→ 该虚构漫画，看到「生成动态漫画」卡片及主按钮可用，文案明确“确认方案后才开始渲染，不修改原漫画”；点击后跳转「AI 视频工坊」草稿项目。
  - 审核面板真实渲染提取摘要（2 页、3 句对白、2 个角色、画风暖窗手绘、预计 6 秒）、许可未声明与沿用来源提示、角色「小满」未配置参考图提醒、阿青参考图可用、逐镜头场景/旁白/对白/运镜、默认本地静图动画模式、方案确认复选框、最大重试次数（默认 1 次）与仅重试失败镜头；未勾选方案确认时渲染按钮禁用，勾选后启用。
  - 点击渲染后完成 2/2 镜头，提供方 `local-static-motion`，每镜头尝试 1 次，成片预览真实加载（`readyState=4`、720×960、7.488 秒、30fps、H.264/AAC、2 个镜头），显示“本地渲染完成，未调用付费 API”与下载按钮。
  - 成片实际 ffprobe：`h264 720x960 30/1` + `aac 48000Hz 2ch`，时长 7.488s、大小 140679 bytes；ASS 字幕包含“阿青：热汤刚出锅。”“小满：正好赶上。”“阿青：小心烫。”；音轨非静音（mean -28.6 dB / max -6.1 dB），真实本机 SAPI 中文对白可辨识。
  - 同源媒体校验：HEAD 200 `video/mp4` 且 `accept-ranges: bytes`；Range `bytes=0-99` 返回 206、`Content-Range: bytes 0-99/140679`、前 8 字节为 MP4 `ftyp` 盒；下载响应 `Content-Disposition: attachment; filename="dynamic-comic.mp4"`，完整字节 SHA-256 与输出记录一致。
  - 数据库核验：新建视频项目 `status=draft`、`pipeline=animated-explainer`、`revision=1`、`source_type=comic`；`video_project_comic_imports` 1 条且 `source_revision=3`；`video_project_comic_motions` `status=succeeded`、`approved=true`、`succeeded_shots=2`、`failed_shots=0`、`paidCalls=false`、`networkUsed=false`、`remoteCalls=0`；`video_project_costs=0`、`video_project_runs=0`；事件包含 `project.created` 与 `comic.motion.rendered`（`paidCalls=false`）；原漫画项目仍为 `completed`/`version=3`，2 个页面与 3 个素材记录未变。
  - 响应式与可达性：1280×774 与 390×844 视口下文档、`.pa-root` 与审核面板均无横向溢出（`scrollWidth === clientWidth`）；审核面板主要控件 CSS 最小高度为渲染按钮 46px、下载链接/重试下拉/尝试记录 44px（实测受设备像素比舍入约 43.996px，CSS 值满足 44px）；`prefers-reduced-motion: reduce` 下过渡/动画时长为 0.01ms 量级。实机验收发现下载链接与下拉原为 40px、尝试记录为 32px，已修复并重新构建部署复测。
- 清理与恢复：停止调试实例后恢复验收前 SQLite 备份并移除 WAL/SHM，删除临时夹具图片、项目工作目录与备份；确认数据库回到 4 个既有漫画项目、无 T41 夹具/视频项目；随后不带调试端口启动普通 Harness，确认 5 个 dsh 进程运行、9222 端口关闭；普通启动完成 v27 迁移后 `foreign_key_check` 为空且 T41 表存在。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端生成任务；导入显式 `paidCalls: false`；实机验收与真实 E2E 均为本机 FFmpeg + Windows SAPI + 虚构夹具；Muse 图生视频分支仅由注入式本地运行器（含本地生成的 1 秒测试 MP4）验证请求/同意/重试/致命错误语义，未触发真实 Muse 调用。
- 未做 git push，未发布正式版本。
