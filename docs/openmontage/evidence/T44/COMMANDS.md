# T44 GitHub 项目宣传片模板 — 实施与验证记录

## 实施摘要

- 共享契约与离线提取：
  - 新增 `src/shared/openmontage/githubPromo.ts`：定义 GitHub 宣传片来源引用、README 元数据、功能要点（含 README 行号与英文对照行号）、真实素材（`screenshot`/`screen_recording`，强制 `aiSimulatedUi: false`）、脚本场景、语言可用性、提取记录、导入详情/结果与渲染状态/输出/媒体共享类型。
  - 新增 `src/host/openmontage/GithubPromoImport.ts`：离线解析 README 版本、功能小节（保留源码行号与中英对照）、许可证（徽章/正文识别）与授权署名；只接受真实截图或用户录屏并校验素材归属/SHA-256；仅生成草稿（零阶段/产物/费用/运行），固定 `paidCalls: false`、`remoteFetchUsed: false`、`aiSimulatedUiUsed: false`；不虚构功能，功能文本截断保留原文行号；缺失英文要点时标记英文/双语版本不可用。
- 本机真实渲染：
  - 新增 `src/host/openmontage/GithubPromoRenderer.ts`：按 16:9（1280×720）与 9:16（720×1280）输出，使用本机 FFmpeg 将真实截图/录屏与 ASS 中英字幕烧录为 H.264/AAC MP4（30 fps），输出独立 `.ass` 与 `.sources.json` 素材来源/功能/版本对照文件；渲染前强制校验素材 SHA-256 与 `aiSimulatedUi === false`，未批准或语言文本不完整时拒绝；支持 Range/HEAD/附件下载媒体响应。
  - ASS 字幕排版修复：针对竖屏长中文/双语字幕被画面两侧裁切的问题，按画幅宽度与字号估算手动折行、禁止中文闭合标点落在行首、`WrapStyle: 2`；双语英文块按当前场景中文行数动态计算底部边距，避免与中文块重叠；补充 `GithubPromoRenderer.ass.test.ts` 回归测试。
- 存储与路由：
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v30，创建不可变 `video_project_github_promos`（来源仓库/修订/提取 JSON、不可变触发器与来源索引）和可更新 `video_project_github_promo_renders`（状态 JSON、输出 JSON），外键级联删除。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增宣传片导入保存/读取（不可变、重复来源冲突）与渲染状态 upsert/读取（`output_json` 与 `state.output` 同步、失败重试清空输出）。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增导入、详情、确认后渲染、状态与媒体路由（认证、幂等重放与冲突 409、重复导入 409 返回已有项目 ID、非法/敏感字段 422、未批准或版本不可用 409、错误码映射与默认渲染器接入）。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增 GitHub 宣传片导入/详情/渲染/媒体 URL 客户端封装（媒体 URL 带下载参数与输出 SHA 版本参数）。
- 客户端入口与审核界面：
  - 新增 `src/client/app/videoStudio/GithubPromoLauncher.tsx`：AI 视频工坊「GitHub 宣传片」入口弹窗，填写仓库、版本、管线、许可证/署名/备注、README 与英文功能对照，上传真实截图/录屏并填写来源与说明；提交后跳转草稿；重复导入打开已有草稿并提示复用。
  - 新增 `src/client/app/videoStudio/GithubPromoReviewPanel.tsx`、`githubPromo.css`：仅 GitHub 宣传片项目显示；展示零付费/零网络/未使用 AI 模拟 UI 标识、版本/许可证/README 来源/功能来源/快照哈希/素材策略/语言可用性；功能要点与 README 原文逐条对照（行号/小节/中英原文）；真实素材来源列表（真实截图/真实录屏标记）；脚本分镜（场景/时长/关联功能/来源引用）；渲染选项（画幅、字幕语言）、人工核对确认复选框、渲染按钮初始禁用、状态与错误提示、成片预览/下载与来源声明；`.pa-root` 作用域、容器查询窄屏、主要控件高度不小于 44px、减少动画降级。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：接入 GitHub 宣传片入口栏与审核/渲染面板。
- 自动化测试与证据：
  - 新增 `src/host/openmontage/GithubPromoImport.test.ts`（8 tests）。
  - 新增 `src/host/storage/videoProjectGithubRepository.test.ts`（3 tests，迁移 v30 表/索引/不可变触发器、不可变保护、重复冲突、级联删除、渲染 upsert 与输出同步）。
  - 新增 `src/host/openmontage/GithubPromoRenderer.ass.test.ts`（3 tests，竖屏中文折行不裁切、闭合标点不落行首、16:9 保留英文场景独立、双语英文块按中文行数抬高不重叠）。
  - 新增 `src/client/app/videoStudio/githubPromoReviewUi.test.tsx`（6 tests，完整审核/渲染控件、英文/双语不可用禁用提示、渲染服务不可用与失败态、成片输出与媒体 URL、非 GitHub 项目隐藏、入口初始渲染）。
  - 新增 `src/host/openmontage/GithubPromo.e2e.test.ts`（2 tests，真实 SQLite + Cordis Host 路由 + 合成工作区/引擎仓库 + 真实 FFmpeg/ffprobe，覆盖导入零付费零网络与幂等、重复版本 409、16:9 中文与 9:16 双语渲染及 ffprobe/ASS/sources 校验、Range/HEAD/416/下载媒体、幂等重放与冲突、未批准/语言缺失/素材缺失/篡改拒绝、外部请求记录为空）。
  - 新增 `docs/openmontage/evidence/T44/COMMANDS.md`；更新 `docs/openmontage/PROGRESS.md` 与 `IMPLEMENTATION.md` T44 复选框。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm vitest run src/host/openmontage/GithubPromoRenderer.ass.test.ts`：1 file / 3 tests passed。
- 聚焦组合：`pnpm vitest run src/host/openmontage/GithubPromoRenderer.ass.test.ts src/host/openmontage/GithubPromoImport.test.ts src/host/storage/videoProjectGithubRepository.test.ts src/host/openmontage/GithubPromo.e2e.test.ts src/client/app/videoStudio/githubPromoReviewUi.test.tsx`：5 files / 22 tests passed（E2E 2 tests 覆盖真实 FFmpeg 双版本渲染与媒体路由）。
- 回归：`pnpm vitest run src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/client/app/videoStudio/hotspotImportReviewUi.test.tsx src/host/openmontage/HostApi.e2e.test.ts`：4 files / 33 tests passed（HostApi.e2e.test.ts 19 tests，约 111s）。
- `pnpm build`：退出码 0（Vite 预览构建 + tsdown ESM 28 files）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过。

## 实机验证（脱敏）

- 验收素材来源（均为仓库内已跟踪的真实工作台界面截图，文件 SHA-256 与导入校验一致，版本 v0.5.3）：
  - `docs/openmontage/evidence/T32/delivery-ready-1280.png`（SHA-256 `bd8ca5179042c9fb…`）：工作台 AI 视频工坊「成片交付、预览与素材库」真实截图，来源说明为成片质检、人工审批与可预览状态一览。
  - `docs/openmontage/evidence/T32/delivery-exported-1280.png`（SHA-256 `d15652bd09425234…`）：工作台 AI 视频工坊「交付操作完成」真实截图，来源说明为导出 MP4/SRT/封面/ZIP 与素材库无损引用。
  - `docs/openmontage/evidence/T32/delivery-library-1280.png`（SHA-256 `8977f3e1b73bb8d9…`）：工作台 AI 视频工坊「导出产物与本地下载 / 素材库无损引用」真实截图，来源说明为导出交付物列表、SHA-256 与本地下载入口。
- 真实 Harness 验收流程（验收前备份 SQLite，结束后恢复并清理）：部署后打开「拍片哥工作台」→「AI 视频工坊」→「GitHub 宣传片」弹窗，填写仓库 `https://github.com/paipiange2/gongzuotai`、版本 `0.5.3`、管线 `animated-explainer`、授权署名 `Copyright (c) 2026 paipiange contributors`，粘贴工作台真实 `README.md` 全文（262 行）并填写对应英文功能对照（4 条，对应 README 英文摘要后的 4 条功能要点），上传上述 3 张真实截图并填写来源/说明，提交成功提示「GitHub 宣传片草稿已创建（v0.5.3，零付费、零网络）」，创建草稿项目 `5e3c7bf0…`（`animated-explainer`、19 秒、zh-CN、16:9、30fps、预算 100 CNY、资产 0/阶段 0/费用 0）。
- 审核面板展示核对：标题「拍片哥工作台（paipiange）」/「Paipiange Workbench」、版本 v0.5.3、6 个场景预计 19 秒、真实素材 3 项（截图 3 · 录屏 0）、`paidCalls: false · 零网络（remoteFetchUsed: false）`、`aiSimulatedUiUsed: false（未使用 AI 模拟 UI）`、许可证 `MIT · 从 README 识别`、授权署名、README 来源 `README.md · 262 行 · 中文为主`、功能来源 `README 功能小节 · 4 条`、导入版本 v1（r1）、快照哈希 `7320f33380e6006c…`、支持画幅 `16:9 · 9:16`、素材策略「仅真实截图或用户录屏」、字幕可用性「中文 可用 · 英文 可用 · 双语 可用」；导入提醒 2 条（仅提取前 4 条功能待人工核对；未上传真实录屏仅使用真实截图）；4 条功能对照逐条显示 README 第 80/81/82/83 行原文、小节「当前已实现」与英文要点对照行第 7/8/9/10 行；3 条真实素材标记 `isRealScreenshot=true · isUserRecording=false · aiSimulatedUi=false`；6 个分镜展示场景编号、时长、来源引用 `README.md#L80`…`#L83`、关联功能 ID 与结尾声明「本片仅使用真实截图/录屏与 README 功能来源，未使用 AI 模拟界面」。
- 真实本机渲染（勾选人工核对确认后点击渲染，按钮初始禁用，切换画幅/字幕会重置确认）：
  - 16:9 中文字幕版：约 1 秒完成，状态已完成为 `succeeded/approved`、6 场景；成片 `github-promo-gongzuotai-0.5.3-16x9-zh-CN.mp4`，1280×720 · 19 秒 · 30 fps，H.264/AAC，454348 bytes，SHA-256 `0f515cfb3d1cf3d4…`；来源对照 `renders/github-promo/promo-16x9-zh-CN.sources.json`；`<video>` 元素 `readyState=4`、duration 19、尺寸 1280×720，媒体地址带 `v=0f515cfb3d1c`。
  - 9:16 双语字幕版：状态已完成为 `succeeded/approved`、6 场景；成片 `github-promo-gongzuotai-0.5.3-9x16-bilingual.mp4`，720×1280 · 19 秒 · 30 fps，H.264/AAC，476561 bytes，SHA-256 `249a0a79832ebc6e…`；来源对照 `renders/github-promo/promo-9x16-bilingual.sources.json`；`<video>` 元素 `readyState=4`、duration 19、尺寸 720×1280。
  - 视觉抽帧验收：首次实机抽帧发现 9:16 长中文/双语字幕在画面左右两侧被裁切、16:9 底部偏挤；修复 ASS 折行与双语定位后重新构建部署并重渲两版，抽帧确认 16:9 中文 2 行完整入框、9:16 双语中文 4 行/英文 4 行及开场中英块均完整入框且上下不重叠，标题与字幕未越界。
  - 来源对照文件核验：`schemaVersion: "1.0"`、仓库 `paipiange2/gongzuotai`、版本 `0.5.3`、许可证 `MIT`（`declared`）、4 条功能含 `line: 80–83` 与 `englishLine: 7–10`、3 条素材均 `isRealScreenshot: true`/`isUserRecording: false`/`aiSimulatedUi: false` 且 SHA-256 与仓库原图一致、6 个场景含 `sourceRef` 与关联功能 ID、输出尺寸/画幅/字幕语言、`declarations` 为 `visualPolicy: real_screenshots_or_user_recording_only`、`realVisualsOnly: true`、`aiSimulatedUiUsed: false`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；ASS 含 `PlayResX/PlayResY`、`WrapStyle: 2`、`Title`/`Default`/`En` 样式与中英字幕事件。
  - 媒体路由（真实 Harness 页面内同源 fetch，16:9 成片）：`Range: bytes=0-99` 返回 206、`Content-Range: bytes 0-99/454348`、`Accept-Ranges: bytes`、`Content-Type: video/mp4`、100 字节且以 MP4 `ftyp` 头（`00 00 00 20 66 74 79 70`）开头；HEAD 返回 200、`Accept-Ranges: bytes`、`Content-Type: video/mp4`（Content-Length 由自动化 E2E 断言与 454348 一致）；下载参数返回 200、`Content-Disposition: attachment; filename="github-promo-gongzuotai-0.5.3-16x9-zh-CN.mp4"` 且完整 454348 bytes；非法 Range 返回 416 与 `{"error":"请求的字节范围无效","totalBytes":454348}`。
- 数据库核验（验收中）：`user_version=30`、`foreign_key_check` 为空；`video_project_github_promos` 1 行：`source_repo=github:paipiange2/gongzuotai`、`source_revision=1`、`extraction_json.projectVersion=0.5.3`、`license=MIT`、4 条功能 `featureLines=[80,81,82,83]` 与 `featureEnLines=[7,8,9,10]`、3 条素材 `role=screenshot/real=true/rec=false/ai=false`、6 个场景、`paidCalls=false`、`remoteFetchUsed=false`、`aiSimulatedUiUsed=false`、中/英/双语 `available=true`；`video_project_github_promo_renders` 最终行为 `succeeded/approved`、16:9/zh-CN、`paidCalls=false`、`remoteCalls=0`、`networkUsed=false`、`aiSimulatedUiUsed=false`、输出 SHA-256 `0f515cfb…`（此前 9:16 双语渲染事件记录输出 SHA-256 `249a0a79832e…`）；事件为 `project.created` + 6 次 `github.promo.rendered`（反复修复后重渲留痕，均 `paidCalls=false`/`remoteCalls=0`/`networkUsed=false`/`aiSimulatedUiUsed=false`）；`video_project_costs` 0 行。
- 响应式与可达性：1280×774 文档 `scrollWidth === clientWidth`（1280/1280），审核面板 882/882 无内部横向溢出，主要按钮（开始渲染/下载 MP4）高度 44px，画幅/字幕选项与确认复选框 56px，成片预览宽 799×420；390×844 文档 390/390、面板 363/363 无横向溢出，概览与事实网格切为单列、按钮宽度铺满，开始渲染/下载 44px，选项 56–74px，确认复选框 94px；`prefers-reduced-motion: reduce` 命中，下载/渲染按钮过渡计算为 `1e-05s`（约 0），加载旋转动画 `animation-name: none`。
- 清理与恢复：停止调试 Harness 并确认 9222 关闭；删除测试项目工作目录与仅本次上传的 3 个测试素材文件；恢复验收前 SQLite 备份（含 WAL/SHM），确认回到 5 个既有项目、`user_version=29`、`foreign_key_check` 为空；普通启动 Harness（无调试端口），确认 5 个进程运行、9222 关闭；启动自动迁移到 v30 后 `video_project_github_promos`/`video_project_github_promo_renders` 为空、索引与不可变触发器存在、5 个既有项目保留、所有既有表行数与备份完全一致、`foreign_key_check` 为空。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteFetchUsed: false`、`remoteCalls: 0`、`networkUsed: false`、`aiSimulatedUiUsed: false`；自动化 E2E 阻断启动期外网并记录外部 fetch 为空；实机验收仅使用仓库内已跟踪的真实截图与真实 README，所有渲染在本机由 FFmpeg 完成。
- 未做 git push，未发布正式版本；未发布 npm 包。
