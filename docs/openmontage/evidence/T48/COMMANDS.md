# T48 cinematic / hybrid / documentary-montage — 实施与验证记录

## 实施摘要

- 共享契约：
  - 新增 `src/shared/openmontage/mediaPipeline.ts`：定义 `cinematic` / `hybrid` / `documentary-montage` 三种流水线、真实 manifest 信息（阶段、playbook、声明工具、compose 工具、检索/生成工具）、真实素材角色与 probe、故事镜头/连续性、音乐许可方案、预算行项目、provider/capabilities 状态、模板可用性、导入详情与渲染状态共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `media_pipeline`。
- 导入解析与校验：
  - 新增 `src/host/openmontage/MediaPipelineImport.ts`：动态解析真实上游 manifest，兼容 `required_tools` / `optional_tools` / `tools_available` 及嵌套 `sub_stages` 工具声明；无 manifest、manifest 无效、compose 必需工具未接入或本机 FFmpeg 不可用时返回明确 `disabledReasons`；仅开放 `local-ffmpeg-assets`，远端检索/生成 provider 与付费调用全部禁用。
  - 校验素材角色（footage 视频 / still 图片 / music 音频）与 ffprobe 结果、每个素材必须声明真实许可（拒绝 unknown/none/未声明/未知，许可链接仅 http(s)）、音乐方案（上传已声明许可音频或显式 `silent_opt_out` 理由）、镜头 1–8 个且每段 0.5–30s 总时长 ≤120s、`documentary-montage` 至少 2 个 hero 镜头、playbook 规则、画面比例 16:9/9:16/1:1、fps 12–30 整数、预算币种 3 位大写字母且 `capMinor` 0–1,000,000；标题/简报/镜头文字/作者/备注/许可说明自动脱敏并计数；来源键 `media-pipeline:<pipeline>:<hash12>`。
  - 镜头素材引用同时接受上传素材 `assetId` 与规范化 `mat-xx`，统一输出为 `mat-xx`（修复实机 UI 提交 assetId 被拒的问题），并补充单元测试。
- 本地真实渲染：
  - 新增 `src/host/openmontage/MediaPipelineRenderer.ts`：仅使用用户上传的真实素材与本机 FFmpeg/FFprobe 逐镜头裁剪、拼接、转场（cut 硬切；fade/dissolve 短淡入）、字幕烧录（ASS）与已声明许可音乐混音或显式静音 opt-out；失败时清理并记录错误；输出 `renders/media-pipeline/sample.mp4`、`story.json`、`licenses.json`、`budget.json`、`media-pipeline.sources.json`、`media.ass`、`beats/` 等交付文件；媒体路由支持完整 GET、Range 206、HEAD、非法 Range 416 与 `download=1` 附件。
  - 修改 `src/shared/openmontage/mediaPipeline.ts` 的远端工具前缀集合加入 `music_gen`，使上游纪录片 manifest 的生成工具被如实标记为禁用。
- 存储、服务与路由：
  - 修改 `src/host/storage/migrations.ts`：迁移 v34 重建导入快照/链接表 CHECK 允许 `media_pipeline` 并保留既有数据；新增不可变 `video_project_media_pipelines`（来源索引与不可变触发器）与可变 `video_project_media_pipeline_renders`（`state_json`/`output_json`）。
  - 修改 `src/host/storage/videoProjectRepository.ts`：素材短片导入不可变保存/读取（项目存在校验、pipeline/来源哈希校验、重复拒绝）、渲染状态 upsert/读取（输出同步、失败清空）与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.openmontage.media.templates` GET、`.media.import` GET/POST、`.media.render` POST、`.media.render.media` GET/HEAD；幂等/冲突/重复版本 409、未批准 409、错误码映射、事件 `project.created` / `media.pipeline.rendered` 与默认渲染器接入。
- 客户端入口与审核界面：
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增模板可用性、导入、详情、渲染与媒体 URL 客户端封装及类型导出。
  - 新增 `src/client/app/videoStudio/MediaPipelineLauncher.tsx`：AI 视频工坊「电影短片/混合/纪录片」导入弹窗；三种模板动态切换、playbook/比例/provider/帧率/预算/标题/简报、真实素材上传与角色/许可/作者/许可链接/说明、故事镜头与连续性/Hero 编辑、音乐许可方案、禁用模板仅展示禁用理由且提交禁用、幂等重试与「打开已有草稿」。
  - 新增 `src/client/app/videoStudio/MediaPipelineReviewPanel.tsx`、`mediaPipeline.css`；修改 `VideoStudioPage.tsx`：仅 `media_pipeline` 项目显示，展示零付费/本机徽标、manifest/playbook/provider/capabilities、素材表、镜头/连续性表、音乐方案与许可表、预算表、人工确认与初始禁用渲染、渲染状态/错误、成片 `<video>`/下载/规格/SHA/成本/来源清单；`.pa-root` 作用域、容器查询窄屏、44px 主要控件、减少动画降级。
- 自动化测试与证据：
  - 新增 `src/host/openmontage/MediaPipelineImport.test.ts`（7 tests：真实 manifest 工具解析与禁用理由、完整导入提取与脱敏、assetId/mat-id 镜头引用、许可/素材/音乐/hero/provider/playbook/比例/帧率/预算拒绝矩阵）。
  - 新增 `src/host/storage/videoProjectMediaPipelineRepository.test.ts`（4 tests：v34 表/索引/触发器与 `media_pipeline` 来源、不可变/重复/级联、渲染 upsert/`output_json` 同步/失败清空、v33→v34 迁移保留既有数据）。
  - 新增 `src/client/app/videoStudio/mediaPipelineReviewUi.test.tsx`（4 tests：manifest/provider/素材/镜头/许可/预算/确认门禁/成片与下载、渲染器禁用/失败状态、非素材来源隐藏、Launcher 默认关闭）。
  - 新增 `src/host/openmontage/MediaPipeline.e2e.test.ts`（2 tests：真实 SQLite + Cordis Host 路由 + 本机 FFmpeg/FFprobe；三模板完整导入/幂等冲突/批准门禁/真实渲染/交付 JSON/媒体 Range/HEAD/416/下载/外部 fetch 仅模板封面静态资源；无效许可/provider/音乐/hero/缺失模板禁用理由）。
  - 修改 `src/host/storage/videoProjectAnimationRepository.test.ts`、`videoProjectGithubRepository.test.ts`、`videoProjectReferenceRepository.test.ts`、`videoProjectScreenDemoRepository.test.ts`：schema version 断言更新至 34。
  - 新增本文件；更新 `docs/openmontage/PROGRESS.md` 与 `IMPLEMENTATION.md` T48 复选框。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误（最终修改后重跑通过）。
- `pnpm vitest run src/host/openmontage/MediaPipelineImport.test.ts src/host/openmontage/MediaPipeline.e2e.test.ts src/host/storage/videoProjectMediaPipelineRepository.test.ts src/client/app/videoStudio/mediaPipelineReviewUi.test.tsx src/host/storage/videoProjectAnimationRepository.test.ts src/host/storage/videoProjectGithubRepository.test.ts src/host/storage/videoProjectReferenceRepository.test.ts src/host/storage/videoProjectScreenDemoRepository.test.ts src/host/storage/videoProjectRepository.test.ts src/host/openmontage/OpenMontageSecurity.test.ts src/host/openmontage/PipelineService.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/host/openmontage/HostApi.e2e.test.ts`：13 files / 91 tests passed（素材短片导入 7、存储 4、审核 UI 4、真实 E2E 2；既有存储/仓库 4+3+4+4+11、安全 18、流水线服务 9、视频工坊 UI 2、Host API E2E 19）。
- `pnpm build`：退出码 0（tsdown ESM 28 files，3771.47 kB）。
- `bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）。

## 实机验证（脱敏）

- 验收素材：本机 FFmpeg 合成的虚构测试夹具——640×360 2s H.264 `clip.mp4`（180982 B）、640×360 纯色 `still.png`（1505 B）、2s 440Hz PCM `bgm.wav`（176478 B）；无真实用户数据。
- 真实 Harness 验收流程（验收前备份 SQLite，结束后恢复并清理）：
  - `cinematic`：通过「拍片哥工作台 → AI 视频工坊 → 电影短片/混合/纪录片」在真实界面提交（2 镜头 1.2s+1.2s、fade 转场、含 hero 与连续性说明、3 素材分别为 footage/still/music、许可 `owner-produced`/`owner-produced`/`CC-BY-4.0`、上传已声明许可音乐、CNY 预算上限 1000）。创建草稿项目 `1479c7af…`（来源 `media-pipeline:cinematic:adade92e2fa5`），审核面板展示真实 manifest `cinematic v2.0`、`flat-motion-graphics`（recommended）、19 个禁用远端/生成工具与 provider `local-ffmpeg-assets`；勾选确认后界面渲染成功：1280×720、12 fps、2.40s、H.264/AAC、236320 B、SHA-256 `ba9776bfa4fd2d27d1babda3ead4fce2289534406a66133db5cdaa5ad08977a5`；事件 `project.created` + `media.pipeline.rendered` 各 1。
  - `hybrid`：切换模板为 hybrid，`clean-professional`（recommended）、1:1 画面、1 镜头 1.5s、显式 `silent_opt_out` 理由、CNY 预算上限 500。创建草稿项目 `527d6206…`（来源 `media-pipeline:hybrid:5ce390619a6e`）；界面渲染成功：1080×1080、12 fps、1.50s、H.264/AAC、190842 B、SHA-256 `078a63bccaee1949bcf9108f5a02bfbebbcc91dc7fe798edc25fde9580183751`；`musicMode: silent_opt_out`、`musicMixed: false`。
  - `documentary-montage`：切换模板为 documentary-montage，9:16 画面、3 镜头 1.0s/0.8s/1.0s（2 个 hero，含 detail 过渡）、3 素材含已声明许可音乐、CNY 预算上限 1000。创建草稿项目 `138d6936…`（来源 `media-pipeline:documentary-montage:d84a584145b5`），playbook 以 custom 记录；界面渲染成功：720×1280、12 fps、2.80s、H.264/AAC、220059 B、SHA-256 `8432ce196e23125b7cd2630462c67d30c1d1341be513b155122ad7d18facd0e3`、`musicMixed: true`。
  - 产物与数据库核验：三个项目的 `renders/media-pipeline/` 均包含 `sample.mp4`、`story.json`、`licenses.json`、`budget.json`、`media-pipeline.sources.json`、`media.ass`、`beats/` 等；成片 ffprobe 规格与数据库 `output_json` 一致，文件 SHA 与 `output.sha256` 一致；`media-pipeline.sources.json` 的 `declarations` 均为 `renderRuntime: local-ffmpeg-assets`、`localOnly: true`、`sourceMaterialsReal: true`、`userUploadedOnly: true`、`remoteProvidersUsed: []`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；`licenses.json` 逐项 `declared: true`；`budget.json` `actualCostMinor: 0`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`，预算上限与界面一致（1000/500/1000）；数据库 `video_project_media_pipelines` 不可变提取、`video_project_media_pipeline_renders` 均为 `succeeded`/`approved`/零付费零远端零网络，`source_type=media_pipeline`。
  - 媒体路由（真实 Harness 页面内同源 fetch，documentary 项目）：完整 GET 200、220059 B、`video/mp4`、`Accept-Ranges: bytes`；`Range: bytes=0-99` 返回 206、100 B、`Content-Range: bytes 0-99/220059`；HEAD 200；非法 Range 416 `bytes */220059`；`download=1` 返回 200、`Content-Disposition: attachment; filename="documentary-montage-138d6936.mp4"`。
  - 禁用模板验收：临时移走本机上游 `hybrid.yaml` 后重新打开弹窗并选择 hybrid，界面显示「模板不可用：未找到流水线 manifest：hybrid」，模板摘要显示缺失，提交按钮 `disabled=true`；随后恢复 manifest 并核对文件存在。
  - 响应式与可达性：1280×774 截图核验弹窗、审核面板与渲染输出；390×844 下文档 390/390、`.pa-root` 390/390、审核面板 363/363、弹窗面板 373/373（x=8、宽 374、高 828），无页面级横向溢出；`prefers-reduced-motion: reduce` 命中；主要按钮/确认控件 ≥44px。
- 清理与恢复：停止调试 Harness，删除验收创建的 3 个项目目录与 10 个合成上传素材文件（含首次提交失败产生的临时上传），恢复验收前 SQLite 备份（删除旧 WAL/SHM 后覆盖），删除临时备份文件并以普通模式重启 Harness；确认 `user_version=34`、`foreign_key_check` 为空、`video_projects` 5 个既有项目、`video_project_media_pipelines` / `video_project_media_pipeline_renders` 为空、验收时间窗内上传素材 0 个。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；自动化 E2E 外部 fetch 仅模板封面静态资源地址，无远端 provider/API 调用；实机验收仅使用本机合成虚构素材与本机 FFmpeg/FFprobe。
- 未做 git push，未发布正式版本；未发布 npm 包。
