# T42 童话书转动画故事 — 实施与验证记录

## 实施摘要

- 共享契约与后端提取：
  - 新增 `src/shared/openmontage/storybookImport.ts`：定义童话书导入快照、素材/许可、角色参考、双语文案/翻译、配音、逐页运镜、渲染模式/语言版本/状态/尝试/输出与导入详情类型。
  - 新增 `src/host/openmontage/StorybookVideoImport.ts`：离线读取童话书页图、角色参考、故事文本、双语翻译与现有配音，生成 `version: 1.0` 提取记录并校验私有素材归属/用途/类型；固定 `paidCalls: false`，不修改原童话书。
- 本地/远端渲染：
  - 新增 `src/host/openmontage/StorybookMotionRenderer.ts`：默认本地页图动画（FFmpeg zoompan 缩放平移镜头 + 优先复用已有配音、否则本机 Windows SAPI 合成 + ASS 中英字幕 + H.264/AAC 逐页合成与连续成片），全程 `paidCalls: false`/`networkUsed: false`/`remoteCalls: 0`、`privateAssetsExported: false`；可选已授权 Muse 图生视频模式仅外发页图 data URL，角色参考图与私有配音永不外发，`billingUncertain`/`authRevoked` 停止自动重试；支持单页重试、`retryFailedOnly` 复用已通过页面（保留失败页同输入历史的尝试序号）、按语言版本独立输出 `story-zh-CN.mp4`/`story-en-US.mp4`/`story-bilingual.mp4` 与 `animated-storybook-*.mp4`，互不覆盖；提供同源带 Range/HEAD/下载的媒体响应。
- 存储与路由：
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v28，创建不可变 `video_project_storybook_imports`（来源版本、提取 JSON、不可变触发器）与可变 `video_project_storybook_motions`（渲染状态与成片镜像）。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增 `saveProjectStorybookImport`、`getProjectStorybookImport`、`saveProjectStorybookMotion`、`getProjectStorybookMotion`，校验项目归属/版本/不可变冲突，删除项目时级联清理。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/shared.ts`、`src/host/api/routes/openmontage.ts`、`src/host/index.ts`：新增童话书导入（仅创建草稿、零副作用、幂等与显式新版本、`IMPORT_VERSION_EXISTS` 返回已有项目 ID）、详情、方案确认渲染、状态查询与成片媒体路由，并接入真实默认渲染器依赖。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增童话书导入、查询、渲染与媒体 URL 客户端封装；媒体 URL 支持下载参数与输出 SHA 版本参数（防切换版本后浏览器缓存旧预览）。
- 客户端工坊与审核界面：
  - 新增 `src/client/app/storybook/storybookVideoImportModel.ts`：缺失/已删除/无页面/插图生成中/缺图页（含封面）禁用与中文原因判断。
  - 修改 `src/client/app/storybook/StorybookEditor.tsx`、`StorybookPage.tsx`、`storybook.css`：编辑页新增「生成动画故事」卡片、就绪状态/禁用原因提示与跳转；重复导入版本冲突时读取 `HostError` 的 `details.existingProjectId` 直接打开已有草稿并显示复用提示，不再暴露技术错误。
  - 新增 `src/client/app/videoStudio/StorybookImportReviewPanel.tsx`、`storybookImportReview.css`：展示提取摘要、许可未声明、私有素材保护策略、角色参考状态、画风/连续性规则、逐页双语文案/翻译/中英配音/运镜、导入提醒、本地页图动画与 Muse 图生视频模式选择（Muse 不可用显示原因）、方案确认与远程页图外发同意复选框、最大重试次数、仅重试失败页面、渲染状态/尝试记录、成片预览与下载、零付费/远程调用标识；`.pa-root` 作用域、容器查询窄屏单列、主要控件不小于 44px、减少动画降级；`<video>` 按输出 SHA 重建并带版本参数，切换语言版本后预览真实刷新。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`、`src/client/app/PaipiangeRoot.tsx`：接入审核面板与童话书工坊跳转打开新视频草稿。
- 自动化测试与证据：
  - 新增 `src/host/openmontage/StorybookVideoImport.test.ts`（4 tests）。
  - 新增 `src/host/openmontage/StorybookMotion.e2e.test.ts`（3 tests，真实 SQLite/API/FFmpeg/Windows SAPI 本地渲染与合成、真实媒体流、幂等/版本冲突、私有素材不越权、重试与复用、注入式 Muse 运行器零真实付费调用）。
  - 新增 `src/host/storage/videoProjectStorybookRepository.test.ts`（3 tests，迁移 v28 表/索引/触发器、不可变保护、级联删除、渲染状态 UPSERT 与成片镜像）。
  - 新增 `src/client/app/storybook/storybookVideoImportModel.test.ts`（4 tests）、`src/client/app/videoStudio/storybookImportReviewUi.test.tsx`（7 tests）。
  - 新增 `docs/openmontage/evidence/T42/COMMANDS.md`；更新 `docs/openmontage/PROGRESS.md` 与 `IMPLEMENTATION.md` T42 复选框。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- T42 与既有漫画对比聚焦：`pnpm exec vitest run src/host/openmontage/StorybookVideoImport.test.ts src/host/openmontage/StorybookMotion.e2e.test.ts src/host/storage/videoProjectStorybookRepository.test.ts src/client/app/storybook/storybookVideoImportModel.test.ts src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/host/openmontage/ComicVideoImport.test.ts src/host/openmontage/ComicMotion.e2e.test.ts`：7 files / 27 tests passed（约 25.8s）：
  - 真实 API/存储/FFmpeg/SAPI 用例：真实导入草稿零阶段/零费用/零运行；提取版本 1.0 保留页图/角色参考/双语/现有配音与许可未声明；重复导入冲突与显式新版本；未批准 409；Muse 未授权 409；静态渲染逐页成功并合成 720×900 / 30fps / H.264+AAC 连续成片，`paidCalls=false`、`remoteCalls=0`、`networkUsed=false`、`privateAssetsExported=false`；中文/英文/双语版本独立输出互不覆盖；单页失败重试（尝试序号连续）与 `retryFailedOnly` 复用；注入式 Muse 运行器仅发送页图提示、不发送参考图/私有配音；`billingUncertain` 致命错误停止自动重试；媒体 GET/HEAD/Range/下载与 SHA-256 一致。
- 回归：
  - `pnpm exec vitest run src/host/storage/videoProjectRepository.test.ts src/host/storage/StorybookRepository.test.ts`：2 files / 31 tests passed。
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "gzh articles|project imports|imports approved"`：1 passed / 其余跳过（既有导入/审批链路回归通过）。
  - 修改 `StorybookEditor.tsx` 重复导入跳转修复后重新执行 `pnpm typecheck`（退出码 0）与 `pnpm exec vitest run src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/client/app/storybook/storybookVideoImportModel.test.ts`：2 files / 11 tests passed。
- `pnpm build`：退出码 0（Vite 预览构建成功；tsdown ESM 28 files、`lib/client.js`）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物 SHA-256 一致（`lib/index.js` 为 `254880047f0295dbc12656efbad59d2095e33b08b26c1873d5056163bc8edc08`，`lib/client.js` 为 `34536901e6f4eafcb248133a3b5e2b0f36ef9a09ec3bf9f1f05a9f08f8bc5b5a`）。

## 实机验证（脱敏）

- 部署后在真实 Harness 数据目录临时注入一本虚构匿名童话书（2 页、1 角色、双语翻译、第 1 页已有 zh 配音；验收前已备份 SQLite，验收后恢复并清理），通过调试端口驱动真实界面：
  - 打开「拍片哥工作台」→「照片变童话书」→ 该虚构童话书编辑页，看到「生成动画故事」卡片，提示“已就绪：2/2 页插图可用……”且主按钮可用（高度约 46px）；点击后创建草稿并跳转「AI 视频工坊」审核面板。
  - 审核面板真实展示提取摘要（2 页、1 角色、中英可用、已有配音中文 1 页、许可未声明、私有素材策略）、私有素材保护说明、角色参考私有状态、画风、逐页双语/翻译/配音/运镜与导入提醒；未勾选方案确认时渲染按钮禁用，勾选后启用；切到 Muse 图生视频模式出现远程授权复选框，未勾选时按钮禁用并显示需明确同意提示，全程未发起 Muse 请求；随后切回本地页图动画。
  - 中文版真实渲染成功：状态已完成 2/2，第 1 页复用已有配音，第 2 页本机语音合成，成片 `animated-storybook-zh-CN.mp4` 720×900 / 7.988 秒 / 30fps / H.264+AAC / 2 页 / 120.5 KB / SHA-256 `6d1e131814c700de…`，显示“本地渲染完成，未调用付费 API（remoteCalls: 0）”与下载按钮。
  - 双语版真实渲染成功：第 1 页复用已有中文配音并合成英文旁白、2 行中英字幕（mixed），第 2 页本机分别合成中英旁白与 2 行字幕（local-synthesis），成片 `animated-storybook-bilingual.mp4` 720×900 / 18.554 秒 / 30fps / H.264+AAC / 2 页 / 282.0 KB / SHA-256 `ca2ec83e3bf8bb44…`；双语成片未覆盖中文原成片；再次渲染中文版后磁盘仍同时保留 `story-bilingual.mp4`（288784 bytes，SHA-256 `ca2ec83e3bf8`）与 `story-zh-CN.mp4`（123399 bytes，SHA-256 `6d1e131814c7`）。ffprobe 核实 zh 7.987696s、bilingual 18.554362s、`h264 720x900 30/1` + `aac 48000Hz 2ch`；ASS 字幕 zh 含中文一行、bilingual 含中英文两行；音轨非静音（mean -27.8 dB / max -6.1 dB）。
  - 成片媒体：同一项目切换语言版本后预览元素按新输出 SHA 重建（中文 `&v=6d1e131814c7`、`duration=7.987696`、`readyState=4`；双语 `&v=ca2ec83e3bf8`、`duration=18.554362`、`readyState=4`）。同源媒体校验：HEAD 200 `accept-ranges: bytes`；Range `bytes=0-99` 返回 206、`Content-Range: bytes 0-99/288784`；下载响应 `Content-Disposition: attachment; filename="animated-storybook-bilingual.mp4"`，完整字节 288784、SHA-256 前 12 位 `ca2ec83e3bf8`。
  - 数据库核验：`user_version=28`；新建视频项目 `status=draft`、`revision=1`、`pipeline=animated-explainer`、`source_type=storybook`、`source_revision=4`；`video_project_storybook_imports` 1 条且 `source_revision=4`；最终 `video_project_storybook_motions` 为中文版 `status=succeeded`、`approved=true`、`succeeded_pages=2`、`failed_pages=0`、`paidCalls=false`、`networkUsed=false`、`remoteCalls=0`、`privateAssetsExported=false`；`video_project_costs=0`、`video_project_runs=0`；事件包含 `project.created` 与 `storybook.motion.rendered`（zh-CN、bilingual）；`foreign_key_check` 为空；原童话书行、页面、2 条翻译、1 条配音、角色、4 条素材记录与素材文件 SHA-256 全部与注入值一致，确认原作品未被修改。
  - 重复导入处理：修复前再次点击「生成动画故事」会因新幂等键得到 409 `IMPORT_VERSION_EXISTS` 并在界面显示技术错误；修复后真实点击直接打开已有草稿项目并加载其审核面板/成片，不新建第二个项目，不自动渲染或扣费。
  - 响应式与可达性：1280×774 视口下文档 `scrollWidth === clientWidth`（1280/1280），审核面板无横向溢出；390×844 下文档 390/390、面板 348/348、`body` 无横向溢出；渲染按钮高度约 46px、下载/下拉最小高度 44px（实测约 43.996px 为设备像素比舍入，CSS 值满足 44px）；`prefers-reduced-motion: reduce` 命中且过渡时长为 `1e-05s`。实机验收发现并修复两项界面问题：切换语言版本后旧预览未刷新（媒体 URL 增加输出 SHA 版本参数与 `<video key>`），以及重复导入 409 未跳转已有草稿（读取 `HostError.details.existingProjectId` 直接打开），均重新构建部署复测通过。
- 清理与恢复：停止调试实例后恢复验收前 SQLite 备份并移除 WAL/SHM，删除 4 个临时夹具素材文件与项目工作目录 `openmontage/projects/<fixture-project>`，删除临时验证目录；确认数据库回到 5 本既有童话书、无夹具书/项目，随后不带调试端口启动普通 Harness，确认 5 个 dsh 进程运行、9222 端口关闭；普通启动完成 v28 迁移后 `foreign_key_check` 为空、T42 表存在且为空。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端生成任务；导入显式 `paidCalls: false`；实机验收与真实 E2E 均为本机 FFmpeg + Windows SAPI + 虚构夹具；Muse 图生视频分支仅由注入式本地运行器验证请求/同意/重试/致命错误语义，未触发真实 Muse 调用。
- 未做 git push，未发布正式版本；未发布 npm 包。
