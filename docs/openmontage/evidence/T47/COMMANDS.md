# T47 animation / character-animation 动画 — 实施与验证记录

## 实施摘要

- 共享契约与导入解析：
  - 新增 `src/shared/openmontage/animation.ts`：定义 `animation` / `character-animation` 两种流水线、真实 manifest 信息（阶段、推荐/兼容 playbook、工具与 3D 声明）、角色 spec（role/bodyType/色板/表情/动作/参考图状态与 SHA）、镜头与相机运动、角色动作时间轴、2D/3D 实际能力与输出规格、渲染状态/分镜尝试与输出、导入详情共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `animation`。
  - 新增 `src/host/openmontage/AnimationImport.ts`：从 manifest 动态识别两种流水线，兼容真实上游 `required_tools` / `optional_tools` / `tools_available` 及 `sub_stages` 嵌套工具声明；校验名称/版本/manifest 哈希、必需阶段、兼容 playbook 与工具；`character-animation` 要求 1–4 个角色 spec 与 6 个角色动画工具声明，`animation` 拒绝角色 spec/动作；校验参考图必须为可读未删除的 PNG/JPEG/WebP/GIF 素材并记录 SHA；校验镜头 1–8、0.5–30s、总时长 ≤120s、不重叠、帧率 12–30、比例 16:9/9:16；3D 镜头（`dimension: '3d'`）以 `ANIMATION_3D_UNSUPPORTED` 422 拒绝并给出声明/可用 3D 工具与 `supportedDimensions: ['2d']`；自动脱敏标题、brief、镜头标题/描述/旁白中的密钥、令牌、邮箱、手机号、证件号与用户目录，只保留计数不保存原值；来源键 `animation:<pipeline>:<hash12>`。
- 质检与本地渲染：
  - 新增 `src/host/openmontage/AnimationQA.ts`：按上游 `character_qa_report` 契约校验 `character_design` / `rig_plan` / `pose_library` / `action_timeline` 形状与 8 项 QA 检查（`schema_valid`、`assets_exist`、`pivots_defined`、`poses_defined`、`actions_timed`、`motion_detected`、`browser_preview_checked`、`frame_samples_checked`），输出 `issues`、`recommended_action` 与真实元数据（抽帧运动比例、采样帧数、时长一致性、运行时一致性、2D-only、角色 QA 适用性、浏览器预览引擎与抽帧路径）。
  - 新增 `src/host/openmontage/AnimationRenderer.ts`：仅开放本机 2D 确定性矢量软件光栅化 + FFmpeg 逐帧编码（rawvideo RGBA → libx264 veryfast/crf22/yuv420p/+faststart），静音 AAC 占位音轨、ASS 字幕；输出 `renders/animation/preview.html`（自包含内联 SVG/CSS，标注流水线/playbook/本地 2D 预览/3D 未接入）、`preview.png`、`artifacts.json`、`qa-report.json`、`animation.sources.json`、`shots/shot-XX.mp4`、抽帧样本；真实调用本机无头浏览器（检测到的 chrome-headless-shell/Edge）打开预览页截图并核对 3 帧像素运动比例 ≥0.002 与时长偏差；`redoShot` 只重渲染目标镜头，校验范围（色板 1–6 个 `#RRGGBB`、bodyType ≤200、pose ≤80、动作/姿态/情绪 ≤80）并脱敏原因，拒绝无变化 SHA，保留其他镜头字节与 SHA，重新合成并再次质检，记录尝试与失败尝试。
  - `OpenMontageApiService.ts`：新增动画导入（草稿、幂等/冲突 409、重复版本返回已有项目、标题脱敏、事务写入快照/项目/关联/不可变导入/事件）、详情、批准后渲染（未批准 409）、单镜头重做、媒体服务（Range 206/HEAD/416/下载附件）；显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`、`twoDOnly: true`、`threeDUsed: false`。
- 存储与路由：
  - 修改 `src/host/storage/migrations.ts`：迁移 v33 重建导入快照/链接表 CHECK 允许 `animation` 并保留既有数据；新增不可变 `video_project_animations`（来源索引与不可变触发器）和可变 `video_project_animation_renders`（`state_json`/`output_json`）。
  - 修改 `src/host/storage/videoProjectRepository.ts`：动画导入不可变保存/读取（项目存在校验、pipeline/哈希校验、重复拒绝）、渲染状态 upsert/读取（`output_json` 同步、失败清空）与级联删除。
  - 修改 `src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.openmontage.animation.import`（GET/POST）、`.render`（POST）、`.shot.redo`（POST）、`.render.media`（GET/HEAD），并接入默认渲染器/依赖。
- 客户端入口与审核界面：
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增动画导入/详情/渲染/单镜头重做/媒体 URL 客户端封装及类型导出。
  - 新增 `src/client/app/videoStudio/AnimationLauncher.tsx`：AI 视频工坊「动画」导入弹窗（流水线/playbook/比例/标题/fps/brief、角色 spec 与参考图上传、色板/表情/动作、镜头时间/相机/维度/旁白、角色动作时间轴、上传/提交状态与中文错误提示）。
  - 新增 `src/client/app/videoStudio/AnimationReviewPanel.tsx`、`animation.css`；修改 `VideoStudioPage.tsx`：仅 `animation` 来源项目显示；展示零付费/仅 2D 徽标、manifest 阶段/playbook/输出规格、2D 支持与 3D 未接入说明与声明/可用 3D 工具、角色表与参考图 SHA、镜头与动作时间轴表、提醒与脱敏计数、人工确认与初始禁用渲染、渲染状态/失败重试、分镜表（状态/SHA/重做次数/原因）、单镜头重做表单、8 项 QA 检查、成片规格/SHA/预览/下载/来源清单；`.pa-root` 作用域、容器查询窄屏、44px 主要控件、减少动画降级。
- 自动化测试与证据：
  - 新增 `src/host/openmontage/AnimationImport.test.ts`（9 tests：动态识别与伪造 manifest 拒绝、真实 `tools_available`/`sub_stages` 声明读取、animation/character 导入包与参考图映射、playbook/比例/相机/动作校验、角色与镜头拒绝矩阵、3D 422 与工具声明、脱敏警告、QA 校验器）。
  - 新增 `src/host/storage/videoProjectAnimationRepository.test.ts`（4 tests：v33 表/索引/不可变触发器与 animation 导入源、不可变/重复拒绝/级联删除、渲染 upsert/`output_json` 同步/失败清空、v32→v33 迁移保留既有快照/链接/事件）。
  - 新增 `src/client/app/videoStudio/animationReviewUi.test.tsx`（5 tests：manifest/能力/角色/镜头/QA/成片与下载、禁用/失败/空态、非动画隐藏与外壳、Launcher 默认关闭）。
  - 新增 `src/host/openmontage/Animation.e2e.test.ts`（2 tests：真实 SQLite + Cordis Host 路由 + 本机 FFmpeg/FFprobe + 无头浏览器；character-animation 完整导入/参考图/幂等冲突/错误矩阵/未批准门禁/真实 2 镜头渲染/QA/预览与 sources/媒体 Range/HEAD/416/下载/单镜头重做保留 shot-02 SHA/脱敏/外部 fetch 为空；animation 完整导入/9:16/3D 拒绝/真实渲染/动画禁止角色调整/单镜头重做/外部 fetch 为空）。
  - 修改 `src/host/storage/videoProjectGithubRepository.test.ts`、`src/host/storage/videoProjectReferenceRepository.test.ts`、`src/host/storage/videoProjectScreenDemoRepository.test.ts`：schema version 断言更新至 33。
  - 新增本文件；更新 `docs/openmontage/PROGRESS.md` 与 `IMPLEMENTATION.md` T47 复选框。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm vitest run src/host/openmontage/AnimationImport.test.ts src/host/storage/videoProjectAnimationRepository.test.ts src/client/app/videoStudio/animationReviewUi.test.tsx src/host/openmontage/Animation.e2e.test.ts src/host/openmontage/ScreenDemo.e2e.test.ts src/host/openmontage/ScreenDemoImport.test.ts src/host/openmontage/PipelineService.test.ts src/host/openmontage/OpenMontageSecurity.test.ts src/host/storage/videoProjectRepository.test.ts src/host/storage/videoProjectScreenDemoRepository.test.ts`：10 files / 69 tests passed（其中动画真实 E2E 2 tests 约 11.4s；随后单独重跑 AnimationImport 9 tests passed、Animation.e2e 2 tests passed）。
- `pnpm build`：退出码 0（tsdown ESM 28 files，3676.45 kB）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过。

## 实机验证（脱敏）

- 说明：首次实机导入发现本机安装的真实上游 manifest 使用 `tools_available`（含 `sub_stages`）声明工具，原解析器只识别 `required_tools`/`optional_tools`；已修复解析器并补充单元测试，重新构建、部署后完成下列验收。
- 验收素材：本机 FFmpeg 合成的 160×160 虚构纯色 PNG 参考图（470 B，SHA-256 `ef9a32696273c6fc…`）；无真实用户数据。
- 真实 Harness 验收流程（验收前备份 SQLite，结束后恢复并清理）：
  - `character-animation`：通过「拍片哥工作台 → AI 视频工坊 → 动画」在真实界面提交（标题/简报含虚构密钥与虚构邮箱文本、上传参考图、1 角色 hero/mouse、自定义色板与表情/动作、2 个 1.2s 镜头 zoom_in/pan_right、2 条角色动作、中文旁白）。成功创建草稿项目 `9bb29903…`（来源 `animation:character-animation:e35c78b7ed75`、r1）；审核面板展示真实 manifest `character-animation v0.1`、manifest 哈希 `f1a49b295807d641…`、`flat-motion-graphics`（recommended）与兼容 playbook、10 个阶段、2D 已开放/3D 未接入（无非 3D 声明）、参考图 `hero-ref.png`（image/png · 470 B，SHA `ef9a32696273c6fc…`）、角色动作与镜头表、自动脱敏 2 处（不保存原值）；项目标题脱敏为 `T47 小鼠森林冒险 [密钥已遮蔽]`，SQLite 与项目/渲染文件均未发现虚构密钥或邮箱原值。
  - 勾选确认后界面渲染成功：1280×720、12 fps、2.40s、h264/aac、95397 bytes、SHA-256 `88670d3490fe2589…`；`<video>` readyState=4、duration=2.4；上游 `character_qa_report` 通过 pass，8 项检查全 true，抽帧运动比例 10.90%，`recommended_action: present_to_user`，浏览器预览引擎 `chrome-headless-shell.exe`，运行时 `local-2d-vector`（runtime_consistent: true），时长一致 true。
  - 单镜头重做：界面选择 shot-01 填写原因（含虚构密钥）、动作 jump/姿态 surprised/情绪 surprised/色板/bodyType fox 后执行；shot-01 重做次数 1、尝试 2 次、SHA 由 `1440a4b4be5ed477…` 变为 `85e8c7313ad305cd…`，最近原因脱敏为 `主角配色与上一镜头不一致 [密钥已遮蔽]`；shot-02 SHA 保持 `0e5480a37fb060e6…` 且尝试/重做/调整记录不变；成片 SHA 更新为 `88670d3490fe2589…`（95397 bytes），重新合成并通过质检（运动比例 11.87%，8 项检查全 true）。
  - `animation`：界面切换流水线为 `animation`、playbook `anime-ghibli`，提交 2 个 1.2s 镜头（zoom_in/pan_right）创建草稿项目 `c53f9cbf…`（来源 `animation:animation:bc370e3cf68a`）。审核面板展示真实 manifest `animation v2.0`、8 个阶段、`anime-ghibli`（recommended），识别 manifest 声明的 6 个 3D 工具（`threejs_world / threejs_asset_catalog / atlas_3d / fal_3d / meshy_3d / blender_world`）且本机可用 3D 工具为空，角色 artifacts 为 null，镜头动作 `graphic-primary · motion/primary/neutral`，提示未接入 3D 且本次仅 2D。勾选确认后界面渲染成功：1280×720、12 fps、2.40s、h264/aac、101043 bytes、SHA-256 `38f834acfc4b127e…`，`<video>` readyState=4；QA pass 8 项全 true，抽帧运动比例 22.37%，`character_qa_applicable: false`、`two_d_only: true`、`still_image_motion: false`。
  - 产物核验：两个项目的 `renders/animation/` 均包含 `animation.mp4`、`animation.ass`、`animation.sources.json`、`artifacts.json`、`preview.html`、`preview.png`、`qa-report.json`、`qa/frame-01..03.png`、`shots/shot-01.mp4`、`shots/shot-02.mp4`、`shots.txt`；成片文件 SHA 与数据库 `output.sha256` 一致；`preview.html` 均命中 `data-pipeline`、`data-playbook`、「本地 2D 矢量动画预览」、「3D 未接入」；`animation.sources.json` 声明 `renderRuntime: local-2d-vector`、`twoDOnly: true`、`threeDUsed: false`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`、`originalRecordingAudioMuted: true`。
  - 媒体路由（真实 Harness 页面内同源 fetch，character 项目）：完整 GET 200、95397 bytes、`video/mp4`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Accept-Ranges: bytes`，SHA 与输出一致；`Range: bytes=0-99` 返回 206、100 字节、`Content-Range: bytes 0-99/95397`、MP4 `ftyp` 头；非法 Range 返回 416 与 `Content-Range: bytes */95397`、JSON 错误体；HEAD 200、`video/mp4`；`download=1` 返回 200、`Content-Disposition: attachment; filename="character-animation-9bb29903.mp4"`。
  - 响应式与可达性：1280×774 视口文档 1280/1280、`.pa-root` 1016/1016、审核面板宽 899、无越界元素、重做按钮高 44px；390×844 视口文档 390/390、`.pa-root` 390/390、审核面板宽 365、表格仅在 `.pa-anim__table-wrap` 容器内局部滚动（680/304），容器外越界元素 0；`prefers-reduced-motion: reduce` 命中，按钮过渡 `0s`、审核面板动画 `none`。
  - 数据库核验（验收中）：`user_version=33`、`foreign_key_check` 为空；2 个测试项目为草稿/r1，`video_project_animations` 2 行、`video_project_animation_renders` 2 行（均 `succeeded`、`approved`、`output_json` 与 `state_json.output` 同步、付费/远端/网络均为 false/0/false）；事件含 `project.created` ×2、`animation.rendered` ×2、`animation.shot.redone` ×1；`video_project_costs` 仍为 7 行（无新增），无任何付费或远端记录；SQLite 原始字节未发现虚构密钥或邮箱原值。
- 清理与恢复：停止调试 Harness 并确认 9222 关闭；删除 2 个测试项目工作目录与本次上传的参考图素材文件；恢复验收前 SQLite 备份（含 WAL/SHM）；普通启动 Harness（无调试端口），确认 5 个进程运行、9222 关闭；启动自动迁移到 v33 后 `video_project_animations` / `video_project_animation_renders` 为空，索引与不可变触发器存在，既有 5 项目 / 130 素材 / 64 事件 / 7 费用 / 0 导入快照与备份一致，`foreign_key_check` 为空。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端任务；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`、`twoDOnly: true`、`threeDUsed: false`；自动化 E2E 阻断并记录外部 fetch 为空；实机验收仅使用本机合成虚构参考图与本机软件光栅化/FFmpeg/FFprobe/无头浏览器。
- 未做 git push，未发布正式版本；未发布 npm 包。
