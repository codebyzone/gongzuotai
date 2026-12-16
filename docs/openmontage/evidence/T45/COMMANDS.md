# T45 参考视频分析 — 实施与验证记录

## 实施摘要

- 共享契约与分析服务：
  - 新增 `src/shared/openmontage/referenceAnalysis.ts`：定义参考视频来源方式、`video-reference-analyst` 报告（技术规格/镜头/节奏/关键帧/联系表/转录/五方面/提醒）、成本为 0 的差异化创意概念、12 秒预览方案/状态/输出、导入与渲染共享类型；来源授权留痕字段使用 `rights`（`confirmed/note/license/attribution`），避免与密钥脱敏规则冲突。
  - 新增 `src/host/openmontage/ReferenceAnalysisService.ts`：本机 FFprobe/FFmpeg 零付费分析授权本地视频或经安全校验的 https 链接——限制私网/IPv6 私网/重定向/大小/空内容，401/403/未授权不解析内容且不落盘；提取镜头切点、平均/最短/最长镜头、快切数、20ms 能量通量自相关估算 BPM/节拍/重拍/能量曲线、关键帧与联系表，转录仅来自内嵌字幕或用户提供文本，缺失时如实 `not_available`；按 `video-reference-analyst` 五方面输出本地遥测字段并将语义字段标为 N/A/需人工核对；生成 3 个零成本差异化概念（同结构换主题、同节奏换视觉、同主体反向切入），明确 `noFrameByFrameCopy: true`；预览渲染前校验方案批准、真实关键帧归属与 SHA-256，使用真实关键帧 + ASS 烧录字幕 + 静音 AAC 合成 1280×720 30fps H.264/AAC 12 秒 MP4，输出 `.sources.json` 并支持 Range/HEAD/416 与附件下载；关键帧/联系表路由按名称白名单与 SHA-256 校验提供。
  - 修改 `src/shared/openmontage/import.ts`：来源类型增加 `reference`。
- 存储与路由：
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v31，创建不可变 `video_project_reference_analyses`（来源索引与不可变触发器）和可变 `video_project_reference_previews`（状态/输出 JSON），重建导入快照/链接表 CHECK 以允许 `reference` 来源并保留既有数据。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增参考分析不可变保存/读取、预览状态 upsert/读取（同步 `output_json`，失败清空输出）与项目级联删除；新增存储测试 `src/host/storage/videoProjectReferenceRepository.test.ts`。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/shared.ts`、`src/host/api/routes/openmontage.ts`、`src/host/index.ts`：新增参考导入（仅草稿、幂等与冲突 409、重复版本返回已有项目 ID、敏感/非法字段 422、未授权 403）、详情、确认后渲染（未批准 409、概念非法 422）、媒体与关键帧/联系表路由；幂等请求哈希纳入授权/许可/转录/标题等全部输入字段；参考关键帧缺失/篡改返回 404；错误码映射与默认服务接入。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增参考导入/详情/渲染/媒体与关键帧 URL 客户端封装及类型导出。
- 客户端入口与审核界面：
  - 新增 `src/client/app/videoStudio/ReferenceAnalysisLauncher.tsx`：AI 视频工坊「参考视频分析」导入弹窗，支持本地视频上传或授权 https 链接、流水线选择、来源/标题/许可/署名/授权说明与确认、brief、可选转录与备注；重复导入打开已有草稿并复用；表单错误中文可操作提示。
  - 新增 `src/client/app/videoStudio/ReferenceAnalysisReviewPanel.tsx`、`referenceAnalysis.css`：仅参考项目显示；展示零付费/零网络/不承诺逐帧复制、来源与授权留痕、提醒、技术规格与节奏、转录不可用诚实说明、镜头表与五方面、真实关键帧/联系表及其时间码/SHA/相对路径、3 个差异化概念与成本明细、人工确认复选框、初始禁用渲染按钮、渲染状态/输出/视频预览/下载/来源文件与失败重试提示；`.pa-root` 作用域、容器查询窄屏、44px 主要控件、减少动画降级。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：接入参考视频分析入口与审核/渲染面板。
- 自动化测试与证据：
  - 新增 `src/host/storage/videoProjectReferenceRepository.test.ts`（4 tests：v31 表/索引/触发器与 reference 导入来源、不可变与级联、预览 upsert/失败清空、v30→v31 迁移保留既有数据）。
  - 新增 `src/host/openmontage/ReferenceAnalysis.test.ts`（6 tests：真实合成视频分析/3 关键帧/联系表/节奏/BPM/内嵌字幕/3 概念/零付费零网络、无字幕与提供转录、非法输入与 URL 安全/401/403/302 私网拒绝/授权下载、大小与空内容上限、批准门禁/真实预览渲染/ffprobe 校验/sources/Range/HEAD/416/下载/关键帧 SHA/篡改与缺失拒绝/第二概念独立输出）。
  - 新增 `src/client/app/videoStudio/referenceAnalysisReviewUi.test.tsx`（6 tests：完整报告与关键帧来源、3 概念与初始禁用渲染、不可用转录/渲染器不可用/失败态、成功输出媒体与下载 URL、非参考项目隐藏、弹窗默认关闭）。
  - 新增 `src/host/openmontage/ReferenceAnalysis.e2e.test.ts`（1 test：真实 SQLite + Cordis Host 路由 + 真实 FFmpeg/FFprobe，完整 HTTP 导入/幂等/冲突/重复版本/未授权/非法字段、详情、关键帧与联系表 GET/HEAD/404/路径穿越、批准校验、两个概念真实 12s 渲染与 sources、媒体 Range 206/HEAD/416/下载、详情最新预览、篡改关键帧后拒绝、外部请求记录为空）。
  - 新增 `docs/openmontage/evidence/T45/COMMANDS.md`；更新 `docs/openmontage/PROGRESS.md` 与 `IMPLEMENTATION.md` T45 复选框。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm vitest run src/host/storage/videoProjectReferenceRepository.test.ts src/host/openmontage/ReferenceAnalysis.test.ts src/host/openmontage/ReferenceAnalysis.e2e.test.ts src/client/app/videoStudio/referenceAnalysisReviewUi.test.tsx`：4 files / 17 tests passed。
- 回归：`pnpm vitest run src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/client/app/videoStudio/hotspotImportReviewUi.test.tsx src/host/openmontage/HostApi.e2e.test.ts`：4 files / 33 tests passed（HostApi.e2e.test.ts 19 tests 约 108s）。
- 回归：`pnpm vitest run src/host/openmontage/GithubPromoImport.test.ts src/host/openmontage/GithubPromoRenderer.ass.test.ts src/host/storage/videoProjectGithubRepository.test.ts src/client/app/videoStudio/githubPromoReviewUi.test.tsx src/host/storage/videoProjectRepository.test.ts`：5 files / 31 tests passed。
- `pnpm build`：退出码 0（tsdown ESM 28 files）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过。

## 实机验证（脱敏）

- 验收素材：本机 FFmpeg 合成的 6 秒虚构三色场景视频（red/white/blue 各 2 秒、640×360 30fps、sine 440Hz 音轨、无内嵌字幕），文件 SHA-256 `11332d4e144987f3…`，仅用于本地节奏分析。
- 真实 Harness 验收流程（验收前备份 SQLite，结束后恢复并清理）：部署后打开「拍片哥工作台 → AI 视频工坊 → 参考视频分析」，上传上述合成视频，填写来源名称、项目标题、许可证 `CC-BY-4.0`、署名、授权说明与创意 brief，确认授权后提交；成功创建草稿项目 `9df17127…`（`animated-explainer`、草稿、r1、`source_type=reference`、`source_id=reference:11332d4e144987f3`、`source_revision=1`）。
- 审核面板展示核对：零付费（`paidCalls: false`）/零网络（本地素材）/不承诺逐帧复制标识；来源方式本地视频资产、文件名、MIME、大小、SHA-256、授权状态已确认、授权说明/许可证/署名完整；2 条提醒（无内嵌字幕且未配置离线 ASR；未调用付费视觉模型，五方面语义字段需人工核对）；技术规格 640×360 16:9、6s/30fps、h264+aac、3 个镜头（2s×3、20 次/分钟、推荐快节奏 dynamic）、75 BPM/7 拍/2 重拍；转录显示不可用；镜头表 shot-01–03 对应 kf-01–03；五方面如实标注 N/A/人工核对；3 张真实关键帧（1s/3s/5s、640×360、SHA-256 与来源文件一致）与联系表（1920×360、SHA-256 一致）；3 个差异化概念（同结构换主题、同节奏换视觉、同主体反向切入）均为 CNY 0.00、`noFrameByFrameCopy: true`；渲染按钮初始禁用，勾选人工确认后启用。
- 真实本机预览渲染：点击「渲染概念预览」后成功生成 `reference-preview-t45-concept-structure.mp4`（1280×720、12.0s、30fps、H.264/AAC、87182 bytes，SHA-256 `61ed9af53e3c…`）；`<video>` 元素 `readyState=4`、duration 12、1280×720，媒体地址带输出 SHA 版本参数 `v=61ed9af53e3c`；`preview-concept-structure.ass` 与 `sources.json` 存在；`sources.json` 记录来源 SHA、`rightsNote`/license/attribution、3 张关键帧 SHA（与 `reference/frames/kf-01..03.jpg` 实测 SHA 一致）、`visualPolicy: real_reference_keyframes_only`、`noFrameByFrameCopy: true`、`frameByFrameCopy: false`、`inspirationOnly: true`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false` 与输出 SHA。
- 媒体路由（真实 Harness 页面内同源 fetch）：`Range: bytes=0-99` 返回 206、`Content-Range: bytes 0-99/87182`、`Accept-Ranges: bytes`、`Content-Type: video/mp4`、100 字节且以 MP4 `ftyp` 头（`00 00 00 20 66 74 79 70`）开头；HEAD 200、`Accept-Ranges: bytes`、`Content-Type: video/mp4`；非法 Range 返回 416 与 `{"error":"请求的字节范围无效","totalBytes":87182}`；下载参数返回 200、`Content-Disposition: attachment; filename="reference-preview-t45-concept-structure.mp4"` 且完整 87182 bytes；完整 GET 200 且字节数一致。
- 响应式与可达性：1280×774 视口文档 `scrollWidth === clientWidth`（1280/1280），`.pa-root` 内部 1016/1016 无横向溢出，审核面板 884 宽，视频预览 799×450；渲染按钮/下载链接高度 44px；390×844 视口文档 390/390、面板 350 宽、视频 265×149 无横向溢出，渲染按钮 291×44、下载链接 110×44；`prefers-reduced-motion: reduce` 命中，渲染按钮过渡计算为 `1e-05s`。
- 数据库核验（验收中）：`user_version=31`、`foreign_key_check` 为空；项目 `draft`/r1/`reference`；分析表 1 行：`source_key=reference:11332d4e144987f3`、`source_hash=11332d4e…`、来源授权字段 `rights.confirmed=true`、`rights.note` 保留、source `assetId` 记录、3 镜头/3 关键帧/3 概念、转录 `not_available`、`paidCalls=false`、`networkUsed=false`；预览表 1 行：`concept-structure`、`succeeded`、`approved=true`、`paid_calls=false`、`remote_calls=0`、`network_used=false`、`no_frame_by_frame_copy=true`，`output_json` 与 `state_json.output` 同步，输出 SHA-256 `61ed9af5…`、1280×720/12s；`video_project_costs` 0 行；事件 `project.created` 与 `reference.preview.rendered`；不可变触发器与来源索引存在。
- 清理与恢复：停止调试 Harness 并确认 9222 关闭；删除测试项目工作目录与本次上传的测试素材；恢复验收前 SQLite 备份（含 WAL/SHM），确认回到 5 个既有项目、`user_version=30`、`foreign_key_check` 为空；普通启动 Harness（无调试端口），确认 5 个进程运行、9222 关闭；启动自动迁移到 v31 后 `video_project_reference_analyses`/`video_project_reference_previews` 为空、索引与不可变触发器存在、5 个既有项目保留、所有既有表行数与备份完全一致、`foreign_key_check` 为空。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端任务；分析与预览渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`、`noFrameByFrameCopy: true`；自动化 E2E 阻断并记录外部 fetch 为空；实机验收仅使用本机合成虚构视频与本机 FFmpeg/FFprobe。
- 未做 git push，未发布正式版本；未发布 npm 包。
