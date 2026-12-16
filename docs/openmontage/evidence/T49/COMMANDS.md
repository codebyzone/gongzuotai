# T49 clip-factory / podcast-repurpose — 实施与验证记录

## 实施摘要

- 共享契约：
  - 新增 `src/shared/openmontage/clipPipeline.ts`：定义 `clip-factory` 与 `podcast-repurpose` 两类长视频切片流水线、真实 manifest 信息、源视频与许可、带时间码转录与说话人、候选片段（原时间码/分段引用/逐字文本/字幕行/选取理由）、字幕安全区策略、预算、provider/capabilities、模板可用性、导入详情与渲染输出共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `clip_pipeline`。
- 转录解析与候选提取：
  - 新增 `src/host/openmontage/ClipPipelineImport.ts`：解析真实上游 manifest 的 `required_tools` / `optional_tools` / `tools_available` 与子阶段工具声明；无 manifest、必需工具不可用、仅远端/生成工具、FFmpeg 不可用时生成明确 `disabledReasons`。
  - 转录仅接受源视频内嵌字幕（FFmpeg 提取）或用户提供的带时间码 SRT/VTT/`[时码]` 文本；纯文本无时间码明确拒绝（`CLIP_PIPELINE_TRANSCRIPT_REQUIRED`），不做离线 ASR、不虚构时间码或说话内容。兼容未闭合 `<v 主持人>` VTT 标签；未标注说话人保留为「未标注」/`speakerLabeled: false`，`podcast-repurpose` 要求逐段显式标注说话人。
  - 候选片段按完整转录片段边界确定性抽取（同分稳定排序），保留源起止时间码、分段 ID、说话人与逐字文本；生成 ASS/SRT 字幕时逐字保留转录内容并按安全边界换行（最多 3 行、单行字符上限内、事件时长不越界）。
  - 校验许可声明（拒绝未知/未声明/非 http(s) 许可链接）、源视频画面与音频流、provider、playbook、比例/帧率/候选数/时长范围/预算限值与币种；敏感文本（密钥/邮箱等）自动脱敏并计数；来源键 `clip-pipeline:<pipeline>:<hash12>`。
- 本机真实渲染与媒体路由：
  - 新增 `src/host/openmontage/ClipPipelineRenderer.ts`：仅使用本机 FFmpeg/FFprobe，按候选源区间真实裁切、按比例居中裁切（`scale increase + crop`）、烧录 ASS 字幕并保留源音频；输出 `renders/clip-pipeline/candidates/candidate-XX.mp4/.ass/.srt`、`transcript.srt`、`candidates.json`、`licenses.json`、`budget.json`、`clip-pipeline.sources.json`；声明 `renderRuntime: local-ffmpeg-clips`、`localOnly: true`、`sourceVideoReal: true`、`userUploadedSource: true`、`transcriptFromEmbeddedOrProvided: true`、`speechFabricated: false`、`speakerFabricated: false`、`subtitleBurnedIn: true`、`subtitleWithinBounds: true`、`remoteProvidersUsed: []`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`。
  - 媒体路由支持完整 GET/默认首候选、Range 206、HEAD、非法 Range 416 与 `download=1` 附件下载；未知候选返回 422 `CLIP_PIPELINE_INVALID`。
- 存储、服务与路由：
  - 修改 `src/host/storage/migrations.ts`：迁移 v35 重建导入快照/链接表 CHECK 允许 `clip_pipeline` 并保留既有数据；新增不可变 `video_project_clip_pipelines`（来源索引与不可变触发器）和可变 `video_project_clip_pipeline_renders`（`state_json`/`output_json`）。
  - 修改 `src/host/storage/videoProjectRepository.ts`：切片导入不可变保存/读取（项目存在、pipeline/来源哈希校验、重复拒绝）、渲染状态 upsert/读取（`output_json` 同步、失败清空）与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.openmontage.clip.templates` GET、`.clip.import` GET/POST、`.clip.render` POST、`.clip.render.media` GET/HEAD；幂等/冲突（重复来源 409 `IMPORT_VERSION_EXISTS` 带 `existingProjectId`）/未批准 409、错误码映射、事件 `project.created` / `clip.pipeline.rendered` 与默认渲染器接入。
- 客户端入口与审核界面：
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增切片模板可用性、导入、详情、渲染与媒体 URL 客户端封装及类型导出。
  - 新增 `src/client/app/videoStudio/ClipPipelineLauncher.tsx`：AI 视频工坊「长视频/播客切片」导入弹窗；模板/playbook/比例/provider/帧率/候选数/切片范围/预算/标题/简报；源视频上传与许可/作者/许可链接/授权说明；转录支持粘贴带时间码文本、上传 SRT/VTT/TXT 或源视频内嵌字幕；禁用模板显示禁用理由并禁用提交；幂等冲突可打开已有草稿。
  - 新增 `src/client/app/videoStudio/ClipPipelineLauncher.tsx`、`ClipPipelineReviewPanel.tsx`；修改 `VideoStudioPage.tsx`：仅 `clip_pipeline` 项目显示，展示零付费/仅本机徽标、manifest/阶段/playbook/provider/capabilities、源视频许可与 SHA、转录来源/分段/说话人表、候选时间码/逐字文本/选取理由表、字幕安全区策略、预算/许可表、脱敏提示、人工确认与初始禁用渲染、渲染状态/错误、逐候选 `<video>`/下载/规格/时间码/字幕统计与交付清单；修正分段与候选从 1 开始编号的显示。复用既有 `mediaPipeline.css` 与 `.pa-root` 作用域、容器查询窄屏、44px 主要控件、减少动画降级。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0。
- `pnpm vitest run src/host/openmontage/ClipPipeline.e2e.test.ts`：3 tests passed（真实 SQLite + Cordis Host 路由 + 本机 FFmpeg/FFprobe；clip-factory 完整导入/幂等冲突/批准门禁/真实渲染/ASS 安全区与逐字文本/交付 JSON/媒体 Range/HEAD/416/下载/外部 fetch 为空；podcast-repurpose 粘贴转录与内嵌字幕、未标注/缺失/无时间码/许可/provider/素材拒绝矩阵；缺失 manifest 时模板禁用并阻止导入）。
- `pnpm vitest run src/host/openmontage/ClipPipelineImport.test.ts src/host/openmontage/ClipPipeline.e2e.test.ts src/host/storage/videoProjectClipPipelineRepository.test.ts src/client/app/videoStudio/clipPipelineReviewUi.test.tsx src/host/storage/videoProjectAnimationRepository.test.ts src/host/storage/videoProjectGithubRepository.test.ts src/host/storage/videoProjectReferenceRepository.test.ts src/host/storage/videoProjectScreenDemoRepository.test.ts src/host/storage/videoProjectMediaPipelineRepository.test.ts src/host/storage/videoProjectRepository.test.ts src/host/openmontage/OpenMontageSecurity.test.ts src/host/openmontage/PipelineService.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/host/openmontage/HostApi.e2e.test.ts`：14 files / 95 tests passed（切片导入 6、存储 v35 4、审核 UI 4、真实 E2E 3；既有存储仓库 26、安全 18、流水线服务 9、视频工坊 UI 2、Host API E2E 19）。
- `pnpm build`：退出码 0（tsdown ESM 28 files，3883.95 kB）。
- `bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。

## 实机验证（脱敏）

- 验收素材：本机 FFmpeg 合成的虚构测试夹具——12s 640×360 30fps H.264/AAC `long-video.mp4`（162138 B，SHA-256 `4cd854e55cad8771…`）与 4 段×3s 带说话人时间码 SRT（说话人A/说话人B 各 2 段）；无真实用户数据。
- 真实 Harness 验收流程（验收前备份 SQLite，结束后恢复并清理）：
  - `clip-factory`：通过「拍片哥工作台 → AI 视频工坊 → 长视频/播客切片」打开弹窗，读取真实模板 `clip-factory v2.0`（必需工具 transcriber/subtitle_gen/video_compose/video_trimmer/audio_mixer、本地工具 7 个、2 个远端/生成工具禁用），上传授权虚构长视频并粘贴 SRT，提交创建草稿 `65e6b40c…`（来源 `clip-pipeline:clip-factory:dacadb5abec2`，9:16 720×1280 24fps，4 段转录、2 位说话人标注完整）。审核面板显示 2 个候选：`candidate-01` 源时间码 `00:00:00.000 → 00:00:09.000`（seg-001–seg-003，说话人A/B，3 行字幕），`candidate-02` `00:00:09.000 → 00:00:12.000`（seg-004，说话人B，1 行字幕）；确认前渲染按钮禁用并显示门禁提示。勾选确认后界面渲染成功：两个 `<video>` 均 `readyState=4`、分辨率 720×1280、时长 9.00s/3.00s、无播放错误；文件 177687 B（SHA `9b2e66ec4e5c…`）/ 61092 B（SHA `e74b2938271a…`），ffprobe 为 H.264/AAC；ASS `PlayResX 720 / PlayResY 1280 / WrapStyle 2`，事件 3/1，最多行 1、最长行 20/21 字符（策略上限 3 行 / 24 字符），字幕结束时间 9s/3s 未越界，ASS 文本与计划逐字字幕完全一致；`sources.json` 声明 `renderRuntime: local-ffmpeg-clips`、localOnly、真实上传源视频、转录来自提供文本、speechFabricated/speakerFabricated 均 false、字幕烧录且在安全区内、remoteProvidersUsed 为空、零付费/零远端/零网络；`licenses.json` owner-produced `declared: true`；`budget.json` `actualCostMinor: 0`。
  - `podcast-repurpose`：同一真实界面切换模板并设置 16:9 1280×720 12fps，提交创建草稿 `6d209a16…`（来源 `clip-pipeline:podcast-repurpose:67a470040c4a`，4 段转录、2 位显式标注说话人）。确认后界面渲染成功：两个 `<video>` 均 `readyState=4`、1280×720、9.00s/3.00s、无错误；文件 169505 B（SHA `f33bfa6247f6…`）/ 58955 B（SHA `c319b7610905…`），ffprobe H.264/AAC；ASS `PlayResX 1280 / PlayResY 720 / WrapStyle 2`，最长行 20/21 字符（策略上限 43），文本逐字一致，字幕未越界；声明 `localOnly: true`、`speechFabricated: false`、`networkUsed: false` 与零费用一致。
  - 数据库与事件：两个项目 `source_type=clip_pipeline`、`source_revision=1`、`video_project_clip_pipelines` 1 条不可变提取、`video_project_clip_pipeline_renders` 1 条 `succeeded/approved`（付费/远端/网络 false/0/false），事件均含 `project.created` 与 `clip.pipeline.rendered`；文件 SHA/大小与数据库输出一致。
  - 媒体路由（真实 Harness 页面同源 fetch）：完整 GET 200（`video/mp4`、`Accept-Ranges: bytes`、177687/169505 B）、默认候选 GET 200 同长度、`Range: bytes=0-99` 返回 206 `bytes 0-99/<size>` 100 B、HEAD 200 空体、非法 Range 416 `bytes */<size>`、`download=1` 返回附件 `clip-factory-65e6b40c-candidate-02.mp4` / `podcast-repurpose-6d209a16-candidate-02.mp4`、未知候选 422 `CLIP_PIPELINE_INVALID`。
  - 响应式与可达性：1280×774 文档/`.pa-root`/审核面板无横向溢出；390×844 下文档 390/390、`.pa-root` 390/390、审核面板宽 364.6/滚动宽 363，无页面级横向溢出；窄屏导入弹窗无页面级溢出；`prefers-reduced-motion: reduce` 命中，`.pa-clip` 动画/过渡时长降为 `1e-05s`；渲染主要按钮高度 44px。
- 清理与恢复：停止调试 Harness，删除 2 个验收创建的切片项目目录与 2 个合成上传素材文件，恢复验收前 SQLite 备份（删除 WAL/SHM 后覆盖）并删除备份文件；普通模式重启 Harness 后自动迁移到 v35，`user_version=35`、`foreign_key_check` 为空、既有 5 个项目 / 130 素材 / 64 事件保留，切片表与渲染表为空，9222 调试端口关闭。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；自动化 E2E 外部 fetch 为空（仅本地素材读取）；实机仅使用本机合成虚构长视频/SRT 与本机 FFmpeg/FFprobe。
- 未做 git push，未发布正式版本；未发布 npm 包。
