# T50 talking-head / avatar-spokesperson — 实施与验证记录

## 实施摘要

- 共享契约：
  - 新增 `src/shared/openmontage/spokespersonPipeline.ts`：定义 `talking-head`（真实口播素材剪辑）与 `avatar-spokesperson`（数字人供应商）流水线、真实 manifest 信息、源视频与许可、带时间码转录与说话人、逐段剪辑计划、字幕安全区策略、授权与成本确认（`consent`）、唇同步能力与人工复核、预算、provider/capabilities、模板可用性、导入详情与渲染输出共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `spokesperson_pipeline`。
  - 对外 API/提取字段使用 `consent`（`footageAuthorized`/`voiceAuthorized`/`avatarAuthorized`/`authorizedAvatarName`/`authorizedVoiceName`/`consentNotes`/`costConfirmed`）与输出 `consentPath`/`consent.json`，避免命中 Harness 通用敏感字段脱敏规则（含 `authorization` 的键会被替换为 `[REDACTED]`）。
- 导入校验与模板可用性：
  - 新增 `src/host/openmontage/SpokespersonPipelineImport.ts`：解析真实上游 manifest（`required_tools`/`optional_tools`/`tools_available`/子阶段），区分真实口播剪辑与数字人供应商；对 `avatar-spokesperson` 在无已验证供应商接口、授权头像/声音与唇同步能力时生成明确禁用理由并保持禁用。
  - `talking-head` 仅走本机 FFmpeg `real_footage` 路径：要求带时间码 SRT/VTT/`[时码]` 转录或源视频内嵌字幕，纯文本无时间码拒绝；按完整转录段边界确定性生成剪辑计划（源时间码→输出时间线、裁切次数、总时长、逐字字幕行），不新增/改写说话内容、不克隆声音、不合成口型、不冒充实时视频通话；校验源视频画面与音频流、许可声明、授权与成本确认、provider、playbook/比例/帧率/时长/预算；敏感文本脱敏并计数；来源键 `spokesperson-pipeline:<pipeline>:<hash12>`。
- 本机真实渲染与媒体路由：
  - 新增 `src/host/openmontage/SpokespersonRenderer.ts`：仅使用本机 FFmpeg/FFprobe，按剪辑计划逐段 trim/atrim、拼接、按比例居中裁切、烧录 ASS 字幕并保留源音轨同步；输出 `renders/spokesperson/<id>-talking-head.mp4`、`edit.ass`、`edit.srt`、`transcript.srt`、`edit-plan.json`、`licenses.json`、`consent.json`、`budget.json`、`spokesperson.sources.json`；声明 `renderRuntime: local-ffmpeg-talking-head`、`path: real_footage`、`localOnly: true`、`sourceVideoReal: true`、`userUploadedSource: true`、`transcriptFromEmbeddedOrProvided: true`、`speechFabricated: false`、`voiceCloned: false`、`avatarSynthesized: false`、`providerLipSyncUsed: false`、`lipSyncOriginalAudioPreserved: true`、`manualLipSyncReviewRequired/Confirmed: true`、`subtitleBurnedIn: true`、`subtitleWithinBounds: true`、`realtimeVideoCall/Conversation: false`、`avatarProvidersAvailable: false`、`remoteProvidersUsed: []`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`。
  - 媒体路由支持完整 GET、Range 206、HEAD、非法 Range 416 与 `download=1` 附件下载。
- 存储、服务与路由：
  - 修改 `src/host/storage/migrations.ts`：迁移 v36 重建导入快照/链接表 CHECK 允许 `spokesperson_pipeline` 并保留既有数据；新增不可变 `video_project_spokesperson_pipelines`（来源索引与不可变触发器）和可变 `video_project_spokesperson_renders`（`state_json`/`output_json`）。
  - 修改 `src/host/storage/videoProjectRepository.ts`：口播导入不可变保存/读取（项目存在、pipeline/来源哈希校验、重复拒绝）、渲染状态 upsert/读取（`output_json` 同步、失败清空）与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.openmontage.spokesperson.templates` GET、`.spokesperson.import` GET/POST、`.spokesperson.render` POST、`.spokesperson.render.media` GET/HEAD；幂等/冲突（重复来源 409 `IMPORT_VERSION_EXISTS` 带 `existingProjectId`）、未批准/未确认唇同步门禁、错误码映射、事件 `project.created` / `spokesperson.pipeline.rendered` 与默认渲染器接入。
- 客户端入口与审核界面：
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增口播模板可用性、导入、详情、渲染与媒体 URL 客户端封装及类型导出。
  - 新增 `src/client/app/videoStudio/SpokespersonLauncher.tsx`：AI 视频工坊「口播/数字人」导入弹窗；模板/playbook/比例/provider/帧率/最长时长/预算/标题/简报；源视频上传与许可/出镜人/作者/许可链接/授权说明；画面/声音/成本确认（数字人授权字段保留但默认不授权）；转录支持粘贴带时间码文本、上传 SRT/VTT/TXT 或源视频内嵌字幕；禁用模板显示禁用理由并禁用提交。
  - 新增 `src/client/app/videoStudio/SpokespersonReviewPanel.tsx`；修改 `src/client/app/videoStudio/VideoStudioPage.tsx`、`src/client/app/videoStudio/mediaPipeline.css`：仅 `spokesperson_pipeline` 项目显示，展示零付费/仅本机徽标、manifest/路径/playbook/provider/capabilities、数字人供应商逐项禁用理由、源视频许可与 SHA、授权与成本确认、转录来源/分段/说话人表、剪辑计划源时间码与输出时间线、唇同步能力与人工复核、字幕安全区、预算/许可表、脱敏提示、人工确认与初始禁用渲染、渲染状态/错误、成片 `<video>`/下载/规格/片段表/交付清单；`.pa-root` 作用域、容器查询窄屏、44px 主要控件与减少动画降级。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0。
- `pnpm vitest run src/host/openmontage/Spokesperson.e2e.test.ts`：3 tests passed（真实 SQLite + Cordis Host 路由 + 本机 FFmpeg/FFprobe；talking-head 授权导入/跳过指定段落/幂等冲突/批准与唇同步门禁/真实渲染/ASS 逐字字幕与安全区/交付 JSON 声明/媒体 Range/HEAD/下载/416/外部 fetch 为空；内嵌字幕提取与缺失 manifest 禁用模板及导入拒绝）。
- `pnpm vitest run src/host/openmontage/SpokespersonPipelineImport.test.ts src/host/storage/videoProjectSpokespersonRepository.test.ts src/client/app/videoStudio/spokespersonReviewUi.test.tsx src/host/openmontage/Spokesperson.e2e.test.ts`：4 files / 14 tests passed（口播导入 4、v36 存储 3、审核/入口 UI 4、真实 E2E 3）。
- `pnpm build`：退出码 0（tsdown ESM 28 files，3994.24 kB；client.js 12230.23 kB）。
- `bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。

## 实机验证（脱敏）

- 验收素材：本机 FFmpeg 合成的虚构测试夹具——12s 640×360 30fps H.264/AAC `talking-source.mp4`（2994.6 KB）与 3 段×3s 带说话人时间码 SRT（说话人A 2 段、说话人B 1 段）；无真实人物、用户数据或供应商凭据。
- 真实 Harness 验收流程（验收前备份 SQLite，结束后恢复并清理）：
  - 通过「拍片哥工作台 → AI 视频工坊 → 口播/数字人」打开弹窗，读取真实模板 `talking-head v2.0`（manifest 哈希 `52b4ceb7a21c4d7c…`，必需工具 transcriber/subtitle_gen/video_compose/audio_mixer，本地可用 transcriber/subtitle_gen/audio_mixer/video_trimmer/video_compose/video_stitch，12 个未接入工具不可用，唇同步模式 `original_footage_preserved`）。
  - 数字人模板禁用：切换 `avatar-spokesperson` 后模板摘要显示 `provider_lipsync_unverified`，禁用理由明确说明 heygen_avatar/talking_head/lip_sync 未验证实际接口、授权头像/音色与唇同步能力、禁止伪造数字人视频或冒充实时视频通话；provider 选项全部不可用，提交按钮禁用。`talking-head` 下 provider 仅 `local-ffmpeg-talking-head` 可用，数字人 provider 全部禁用。
  - 上传虚构源视频并填写许可 `owner-produced`、出镜人/作者/授权范围、标题/简报、成本确认、粘贴 3 段 SRT 与画面/声音授权确认后提交，创建草稿项目 `4ac4a255…`（`spokesperson_pipeline`，talking-head，9:16 720×1280 24fps，最长 20s，预算 CNY 10.00）。
  - 审核面板：徽标「授权口播 · 零付费」「零付费（paidCalls: false）」「仅本机 FFmpeg 剪辑 · 无远端/网络」；provider 状态 `local-ffmpeg-talking-head`、数字人供应商可用 false、实时视频通话 false、remoteCalls 0、networkUsed false；数字人供应商 3 项均逐项显示接口/授权素材/唇同步未验证；授权显示画面 true、声音 true（不做声音克隆）、数字人授权 false、成本确认 true；转录 3 段 2 位说话人，剪辑计划 `transcript_segment_cuts` 3 段 3 次裁切总时长 9.00s，源时间码 `00:00:00.000/00:00:03.000/00:00:06.000` 对应输出 `0–3s/3–6s/6–9s`；字幕安全区 720×1280 9:16 Microsoft YaHei 26px；预算 CNY 10.00 上限、估算 CNY 0.00；脱敏 0 处。
  - 渲染门禁：未确认时渲染按钮禁用并提示先核对许可/授权/时间码/计划/字幕/预算；仅勾选计划确认后仍禁用并提示先人工复核人物口型与原始语音同步并勾选唇同步复核确认；两项均勾选后按钮启用并成功渲染。
  - 渲染结果：`<video>` `readyState=4`、720×1280、时长 9s、无播放错误；文件 `renders/spokesperson/4ac4a255-talking-head.mp4` 995593 B，SHA-256 `7f08a3490a10b33f…`；ffprobe 为 H.264 720×1280 24fps + AAC 48000Hz 2 声道，时长 9.000000s；ASS `PlayResX 720 / PlayResY 1280 / WrapStyle 2`，Style Caption Microsoft YaHei 26、MarginL/R 40、MarginV 70，3 条 Dialogue 逐字保留「说话人A：大家好，这是虚构口播测试第一段。」「说话人A：中间片段由虚构出镜人继续讲述。」「说话人B：最后一段由另一位虚构出镜人收尾。」；SRT 与 transcript.srt 同文本；界面显示唇同步人工复核 `manual / accepted`、3 段字幕 3 行/3 事件、安全区内 true。
  - 交付清单：`consent.json` 顶层 `consent` + `lipSync` + `lipSyncReview`，声明 footageAuthorized/voiceAuthorized true，avatarSynthesized/voiceCloned/realtimeVideoCall false；`budget.json` estimatedCostMinor 0、paidCalls false、remoteCalls 0、networkUsed false；`edit-plan.json` mode `transcript_segment_cuts` 3 段总时长 9；`licenses.json` 含许可与 consent；`spokesperson.sources.json` 声明 localOnly、sourceVideoReal、userUploadedSource、transcriptFromEmbeddedOrProvided、speechFabricated false、voiceCloned false、avatarSynthesized false、providerLipSyncUsed false、lipSyncOriginalAudioPreserved true、manualLipSyncReviewRequired/Confirmed true、subtitleBurnedIn/WithinBounds true、avatarProvidersAvailable false、realtimeVideoCall/Conversation false、remoteProvidersUsed `[]`、零付费/零远端/零网络。
  - 媒体路由（真实 Harness 页面同源 fetch）：HEAD 200 空体（`video/mp4`、`Accept-Ranges: bytes`）；`Range: bytes=0-99` 返回 206 `bytes 0-99/995593`、100 B；非法 Range `bytes=999999999-` 返回 416 `bytes */995593`；`download=1` 返回 200 附件 `talking-head-4ac4a255.mp4`。
  - 响应式与可达性：1280×774 截图正常；430×900 下文档/`.pa-root` 均 430 无页面级横向溢出，审核面板宽 389.6/滚动宽 388，窄屏导入弹窗布局正常；`prefers-reduced-motion: reduce` 命中；渲染主要按钮高度 44px。
- 清理与恢复：停止调试 Harness，删除验收创建的 `4ac4a255…` 项目目录与合成上传素材 `ac049682…mp4`，恢复验收前 SQLite 备份（删除 WAL/SHM 后覆盖），普通模式重启 Harness 自动迁移至 v36；`user_version=36`、`foreign_key_check` 为空、既有 5 项目 / 130 素材 / 64 事件保留，口播提取/渲染表均为 0，测试项目/素材均不存在，9222 调试端口关闭。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；自动化 E2E 外部 fetch 为空；实机仅使用本机合成虚构口播视频/SRT 与本机 FFmpeg/FFprobe。
- 未做 git push，未发布正式版本；未发布 npm 包。
