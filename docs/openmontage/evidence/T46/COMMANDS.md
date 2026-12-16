# T46 screen-demo 产品演示 — 实施与验证记录

## 实施摘要

- 共享契约与导入解析：
  - 新增 `src/shared/openmontage/screenDemo.ts`：定义真实 `screen-demo` manifest 信息、录屏探测事实、捕获方式、步骤（含 zoom/highlight/旁白/文本遮蔽计数）、区域遮蔽（solid/blur）、旁白配置、隐私摘要（`sensitiveValuesStored: false`，字段名避开密钥脱敏规则）、渲染状态/输出与导入详情共享类型；渲染与导入零付费、零远端、零网络、不使用 AI 模拟界面。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `screen_demo`。
  - 新增 `src/host/openmontage/ScreenDemoImport.ts`：解析真实 `pipeline_defs/screen-demo.yaml` manifest（v2.1，`production_modes` 仅开放 `real_capture`，明确禁用 `synthetic_terminal`/Remotion TerminalScene），校验 manifest 名称/版本/哈希、必需阶段/技能/兼容 playbook 与捕获工具；`manual_upload` 无需权限，`approved_tool` 必须为 manifest `capture_tools` 成员且显式 `capturePermission === true`，否则 403 `SCREEN_DEMO_CAPTURE_PERMISSION_REQUIRED` 并给出 `fallbackMode: manual_upload`，不静默启动捕获工具；校验 1–12 步时间递增不重叠且不超过录屏时长、zoom/highlight/遮蔽区域归一化 0–1、遮蔽最多 12 个（solid/blur）；`redactSensitiveText` 对标题、步骤标题/说明/旁白、备注与遮蔽理由自动遮蔽 API Key、GitHub Token、JWT、凭据对、邮箱、用户目录、手机号与 18 位证件号，只保留计数不保存原值；来源 ID 为 `screen-demo:<录屏 SHA 前 12>:<方案哈希前 12>`，revision 1。
- 存储与路由：
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v32，重建导入快照/链接表 CHECK 允许 `screen_demo` 并保留既有数据；新增不可变 `video_project_screen_demos`（来源索引 `idx_video_project_screen_demos_source` 与 `video_project_screen_demos_immutable` 触发器）和可变 `video_project_screen_demo_renders`（`state_json`/`output_json`）。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增产品演示导入不可变保存/读取（重复来源冲突、项目缺失拒绝）、渲染状态 upsert/读取（同步 `output_json`，失败清空输出）与项目级联删除；新增 `src/host/storage/videoProjectScreenDemoRepository.test.ts`。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `/api/paipiange.openmontage.screen.demo.import`（GET/POST）、`.render`（POST）与 `.render.media`（GET/HEAD），涵盖草稿导入、幂等重放与冲突 409、重复版本返回已有项目、敏感/非法字段 422、未授权捕获 403、详情、批准门禁 409、录屏缺失/删除/篡改 404、错误码映射与默认渲染器/本机 SAPI 探测接入；项目标题同样经过 `redactSensitiveText` 净化后再写入项目与工作区。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增产品演示导入/详情/渲染/媒体 URL 客户端封装及类型导出。
- 本机真实渲染：
  - 新增 `src/host/openmontage/ScreenDemoRenderer.ts`：拒绝未批准方案；按录制资产读取真实录屏并校验 SHA-256；本机 FFmpeg 渲染 1280×720 30fps H.264/AAC MP4，ASS 烧录步骤标题与操作说明（中文字体与安全边距），金色标注框 drawbox、solid 实色覆盖与 blur 模糊遮蔽按 zoom 坐标变换后烧录；旁白启用时使用本机 Windows SAPI 逐步骤合成 zh-CN/en-US 音频并按步骤时间偏移混音（`adelay` + `amix normalize=0` + `apad`/`atrim`），关闭旁白输出静音音轨，原始录屏音频不混入；输出 `renders/screen-demo/screen-demo.mp4`、`.ass`、`.sources.json`、`inputs/recording-<sha16>.<ext>` 与 `narration/step-XX.wav`，并支持 Range/HEAD/416 与附件下载。
- 客户端入口与审核界面：
  - 新增 `src/client/app/videoStudio/ScreenDemoLauncher.tsx`：AI 视频工坊「产品演示」导入弹窗，支持上传真实录屏、手动上传/已批准捕获工具与权限确认、旁白语言与开关、项目标题、步骤（标题/说明/起止/旁白/局部放大/金色标注）、区域遮蔽（solid/blur、时间、理由）、含敏感文本自动遮蔽的备注；表单错误中文提示。
  - 新增 `src/client/app/videoStudio/ScreenDemoReviewPanel.tsx`、`screenDemo.css`；修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：仅 `screen_demo` 项目显示；展示零付费/零网络/仅真实录屏徽标、真实 manifest 信息与阶段/技能/捕获工具、synthetic_terminal 未接入说明、录屏事实与捕获方式、步骤表（时间/标题/说明/旁白/放大/标注/文本遮蔽）、画面与文本遮蔽摘要、自动旁白状态与语音包可用性、提醒、人工确认复选框、初始禁用渲染按钮与禁用原因、渲染状态/失败重试/输出规格/`<video>` 预览/下载/sources；`.pa-root` 作用域、容器查询窄屏、44px 主要控件、减少动画降级。
- 自动化测试与证据：
  - 新增 `src/host/openmontage/ScreenDemoImport.test.ts`（7 tests：真实 manifest 解析与仅开放 real_capture、伪造/缺 real_capture 拒绝、手动上传自动旁白/放大/标注/遮蔽、已批准捕获工具权限与回退、步骤/时间/区域/录屏校验、敏感文本自动脱敏不存原值、关闭旁白与非法语言）。
  - 新增 `src/host/storage/videoProjectScreenDemoRepository.test.ts`（4 tests：v32 表/索引/触发器与 `screen_demo` 导入源、不可变/重复拒绝/级联删除、渲染 upsert/`output_json` 同步/失败清空、v31→v32 迁移保留既有快照/链接/事件）。
  - 新增 `src/client/app/videoStudio/screenDemoReviewUi.test.tsx`（6 tests：manifest/录屏/步骤/遮蔽/旁白与初始禁用渲染、渲染器或语音包不可用/失败态、成功输出媒体与下载 URL、已批准捕获工具与静音旁白、非 `screen_demo` 隐藏与 `screen_demo` 外壳、`ScreenDemoLauncher` 默认关闭）。
  - 新增 `src/host/openmontage/ScreenDemo.e2e.test.ts`（1 test：真实 SQLite + Cordis Host 路由 + 真实 FFmpeg/FFprobe/Windows SAPI；完整 HTTP 导入/标题与文本脱敏/幂等/冲突/重复版本/403/422、详情、未批准 409、真实 4 秒渲染与 ffprobe/像素/音量/ASS/sources 校验、媒体 Range/HEAD/416/下载、批准捕获工具关闭旁白静音渲染、删除录屏后 404、外部 fetch 记录为空）。
  - 修改 `src/host/storage/videoProjectGithubRepository.test.ts`、`src/host/storage/videoProjectReferenceRepository.test.ts`：schema version 断言 31→32。
  - 新增本文件；更新 `docs/openmontage/PROGRESS.md` 与 `IMPLEMENTATION.md` T46 复选框。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm vitest run src/host/openmontage/ScreenDemoImport.test.ts src/host/storage/videoProjectScreenDemoRepository.test.ts src/host/openmontage/ScreenDemo.e2e.test.ts src/client/app/videoStudio/screenDemoReviewUi.test.tsx src/host/storage/videoProjectReferenceRepository.test.ts src/host/storage/videoProjectGithubRepository.test.ts`：6 files / 25 tests passed（真实 E2E 约 7.9s）。
- 回归：`pnpm vitest run src/host/openmontage/HostApi.e2e.test.ts src/host/storage/videoProjectRepository.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/client/app/videoStudio/hotspotImportReviewUi.test.tsx src/client/app/videoStudio/githubPromoReviewUi.test.tsx src/client/app/videoStudio/referenceAnalysisReviewUi.test.tsx`：7 files / 56 tests passed（HostApi.e2e.test.ts 19 tests 约 110s）。
- `pnpm build`：退出码 0（tsdown ESM 28 files）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过。

## 实机验证（脱敏）

- 验收素材：本机 FFmpeg 合成的 4 秒虚构软件录屏视频（1280×720 30fps H.264/AAC，蓝底、白色方块用于放大校验、白色区域用于实色遮蔽、白色条纹用于模糊遮蔽、sine 440Hz 音轨），约 45.5 KB，SHA-256 `f8be0c2eade0…`；无真实用户数据。
- 真实 Harness 验收流程（验收前备份 SQLite，结束后恢复并清理）：部署后打开「拍片哥工作台 → AI 视频工坊 → 产品演示」，上传上述录屏，选择手动上传录屏（无需权限）、中文 zh-CN 旁白，填写含虚构密钥与虚构邮箱文字的项目标题、备注和步骤 2 标题，配置 2 个步骤（0–2s 打开设置并查看账号面板，启用局部放大 0.25/0.25/0.50×0.50 与金色标注 0.40/0.40/0.20×0.20；2–4s 导出结果并生成报告，旁白文本「最后点击导出按钮」）、2 个全时段遮蔽（solid 0.72/0.12/0.20×0.20 隐藏账号信息；blur 0.68/0.42/0.20×0.18 模糊条纹区域）后提交；成功创建草稿项目 `91e92cfe…`（`screen-demo` 流水线、`source_type=screen_demo`、`source_id=screen-demo:f8be0c2eade0:3153efa08e03`、revision 1）。
- 审核面板展示核对：零付费（`paidCalls: false`）、零网络（本机 FFmpeg 渲染）、仅真实用户录屏/不使用 AI 模拟界面徽标；真实 `screen-demo` manifest v2.1 名称/版本/SHA、生产模式 real_capture、捕获工具 `screen_recorder / cap_recorder / playwright-recording`、依赖技能与推荐/兼容 playbook、7 个阶段检查点及 `synthetic_terminal 尚未接入` 说明；录屏文件名、video/mp4、45.5 KB、SHA、4.00s、1280×720、30fps、原始音轨有（不混入成片）、手动上传无需权限说明；步骤表 2 步/估算 4.00s 展示时间、标题、说明、自动旁白、放大/标注坐标与文本遮蔽计数；画面遮蔽 2 个（实色 1/模糊 1）、文本自动遮蔽 3 处（不保存原值，`sensitiveValuesStored: false`）；旁白 zh-CN、windows-sapi、语音包可用；标题与步骤标题中的虚构密钥在项目标题、审核面板、快照与工作区均替换为 `[密钥已遮蔽]`，虚构邮箱未出现在项目文件与 SQLite 原始字节中；渲染按钮初始禁用并提示需先核对勾选，勾选确认后启用。
- 真实本机渲染：点击「渲染产品演示」成功生成 `screen-demo-91e92cfe.mp4`（1280×720、4.00s、30fps、H.264/AAC 48kHz 双声道，85662 bytes，SHA-256 `82eadf3a2dcb…`）；`<video>` 元素 readyState=4、duration=4、1280×720，媒体地址带输出 SHA 版本参数 `v=82eadf3a2dcb`；旁白启用 zh-CN（2 段，语音 `Microsoft Huihui Desktop`），`narrationOverflowStepIds: [step-01, step-02]` 如实记录 2 秒步骤内旁白略长并在面板「旁白超时步骤」显示；输出包含 `renders/screen-demo/screen-demo.mp4`、`screen-demo.ass`（两步 Step/Caption 字幕、占位符 `[密钥已遮蔽]`）、`screen-demo.sources.json`、`inputs/recording-f8be0c2eade05c67.mp4` 与 `narration/step-01.wav`/`step-02.wav`；`sources.json` 声明 `realRecordingOnly: true`、`aiSimulatedUiUsed: false`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`、`regionMasksBurnedIn: true`、`textRedactionsApplied: true`、`originalRecordingAudioMuted: true`，步骤/遮蔽/旁白/输出 SHA 一致。
- 真实成片介质核验：`ffprobe` 输出 h264 1280×720 30fps + aac 48000Hz 双声道、duration 4.000000、85662 bytes；`volumedetect` mean_volume -25.3 dB / max_volume -6.5 dB（本机 SAPI 旁白非静音）；抽帧像素 t=3 实色遮蔽区域中心为暗色 `(10, 8, 6)`（遮蔽已烧录），t=1 放大后方块映射到 `(200, 200)` 为白色，证明局部放大生效。
- 媒体路由（真实 Harness 页面内同源 fetch）：`Range: bytes=0-99` 返回 206、`Content-Range: bytes 0-99/85662`、`Accept-Ranges: bytes`、`Content-Type: video/mp4`、100 字节；HEAD 200、`Accept-Ranges: bytes`、`Content-Type: video/mp4`；非法 Range 返回 416 与 `Content-Range: bytes */85662`；`download=1` 返回 200、`Content-Disposition: attachment; filename="screen-demo-91e92cfe.mp4"`；详情 API 200 返回 `sourceType: screen_demo` 与脱敏快照。
- 响应式与可达性：1280×774 视口文档 `scrollWidth === clientWidth`（1280/1280），`.pa-root` 1016/1016 无横向溢出，审核面板 898 宽且无越界元素；390×844 视口文档 390/390、`.pa-root` 390/390 无页面横向溢出，审核面板 364 宽，步骤/遮蔽表格仅在其 `.pa-sdemo__table-wrap` 容器内局部横向滚动；渲染按钮 `min-height: 44px`（实测约 44px），确认标签高度约 44px；`prefers-reduced-motion: reduce` 命中，按钮过渡计算为 `1e-05s`，审核面板动画为 `none`。
- 数据库核验（验收中）：`user_version=32`、`foreign_key_check` 为空；项目 `91e92cfe…` 为草稿/r1/`screen-demo` 流水线，标题与快照标题为脱敏后的 `T46 实机验收产品演示 [密钥已遮蔽]`；`video_project_screen_demos` 1 行（`source_key=screen-demo:f8be0c2eade0:3153efa08e03`、`source_hash=f8be0c2e…`、extraction 中步骤/遮蔽/`privacy.sensitiveValuesStored=false`/`paidCalls=false`/`networkUsed=false`）；`video_project_screen_demo_renders` 1 行（`succeeded`、`approved=true`、`output_json` 与 `state_json.output` 同步、H.264/AAC 1280×720 4s、solid 1/blur 1/text 3、zoom 1/highlight 1、旁白 2、真实录屏仅限与无 AI 模拟声明）；`video_project_imports`/快照关联 `screen_demo`、事件 `project.created` 与 `screen.demo.rendered`；`video_project_costs` 仍为 7 行（无新增），无任何付费或远端记录；SQLite 原始字节与项目文件均未发现虚构密钥或邮箱原值。
- 清理与恢复：停止调试 Harness 并确认 9222 关闭；备份并移走验收会话数据库、删除测试项目工作目录 `projects/91e92cfe…` 与本次上传测试素材；恢复验收前 SQLite 备份（含 WAL/SHM），确认回到 `user_version=31`、5 个既有项目/130 素材/64 事件/7 费用与 0 导入快照；普通启动 Harness（无调试端口），确认 5 个进程运行、9222 关闭；启动自动迁移到 v32 后 `video_project_screen_demos`/`video_project_screen_demo_renders` 为空、索引与不可变触发器存在、5 个既有项目与所有既有表行数与备份一致、`foreign_key_check` 为空。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`、`aiSimulatedUiUsed: false`；自动化 E2E 阻断并记录外部 fetch 为空；实机验收仅使用本机合成虚构录屏与本机 FFmpeg/FFprobe/Windows SAPI。
- 未做 git push，未发布正式版本；未发布 npm 包。
