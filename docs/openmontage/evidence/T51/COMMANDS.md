# T51 localization-dub 视频翻译 — 实施与验证记录

## 实施摘要

- 共享契约与导入校验：
  - 新增 `src/shared/openmontage/localizationDub.ts`：视频翻译 pipeline（`localization-dub`）、真实 manifest 信息、语言对、带时间码原语转录（粘贴 SRT/WEBVTT/[时码] 行、上传 SRT/VTT/TXT、源视频内嵌字幕 FFmpeg 提取）、逐段翻译结果与后端（仅本机回环 `muse2api` / `llm-text`）、逐段音频对齐计划、目标语 ASS/SRT 与独立原语 SRT、授权与成本确认（`consent`）、人工复核（译文/时序/发音）、预算、provider/capabilities、模板可用性、导入详情与渲染输出共享类型。
  - 修改 `src/shared/openmontage/import.ts`：导入来源类型新增 `localization_dub`。
  - 新增 `src/host/openmontage/LocalizationDubImport.ts`：解析真实上游 manifest（必需/可选工具与本地可用工具映射、缺失/禁用理由）；校验源视频（音画流、许可、探测信息）、带时间码转录（不虚构/改写说话内容，敏感文本脱敏计数）、语言识别与源/目标语言不能相同、授权与成本确认、预算、provider 与本地 TTS 音色；`preflightLocalizationDubImport` 在发起任何真实回环翻译调用之前完成上述校验，避免非法请求消耗额度；来源键 `localization-dub:<pipeline>:<hash12>`。
  - Mimi 核验：未找到可核验的 Mimi 官方仓库、安装包或明确接口契约，按“先核验、未验证不开放”的原则不接入，`lip_sync` 保持禁用并在模板/审核界面明确说明。
- 本机真实翻译、TTS、对齐与渲染：
  - 新增 `src/host/openmontage/LocalizationDubRenderer.ts`：翻译仅调用本机回环文本后端（`muse2api` chat 或 loopback `llm-text` 的 OpenAI 兼容 `/chat/completions`），JSON 结构化输入/输出、ID 与目标语言文字校验、长度限制、调用次数与模型记录；音色复用 T35 的 `WindowsSapiTtsProvider`；逐段按源时间码对齐，采用 `atempo` 语速压缩（上限 1.8×）或补静音，保留源视频总时长；本机 FFmpeg 替换原音轨、烧录目标语 ASS 并输出独立原语 MP4 与双语 SRT；交付 `plan.json`、`target.ass`、`target.srt`、`original.srt`、`licenses.json`、`consent.json`、`budget.json`、`localization-dub.sources.json`，显式声明 `renderRuntime: local-ffmpeg-localization-dub`、`translationActual`、`translationBackendLoopback`、`ttsActual`/`ttsLocal`、`voiceCloned: false`、`providerLipSyncUsed: false`、`originalAudioReplaced`/`originalAudioRetained`、`subtitleBurnedIn`/`subtitleWithinBounds`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false` 等。
  - 修复共享字幕换行 `wrapSubtitleText`：含空格文本按词换行（超长单词硬切），中文等无空格文本保持按字符换行，避免英文单词被从中间断开（如 `video` 不再拆成 `v` + `ideo`）；补充单元测试。
- 存储、服务与路由：
  - 修改 `src/host/storage/migrations.ts`：迁移 v37 重建导入快照/链接表 CHECK 允许 `localization_dub` 并保留既有数据；新增不可变 `video_project_localization_dubs`（来源索引与不可变触发器）和可变 `video_project_localization_dub_renders`（`state_json`/`output_json`）。
  - 修改 `src/host/storage/videoProjectRepository.ts`：视频翻译导入不可变保存/读取（项目存在、source key/hash 校验、重复拒绝）、渲染状态 upsert/读取（`output_json` 同步、失败清空）与级联删除。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：新增 `.openmontage.localization.templates`、`.localization.import`、`.localization.render`、`.localization.render.media` 路由；幂等/冲突（重复来源 409 带 `existingProjectId`）、未批准与人工复核门禁、错误码映射、事件 `project.created` / `localization.dub.rendered` 与默认渲染器接入；媒体路由支持 GET/HEAD、Range 206、非法 Range 416、`download=1` 附件。
- 客户端入口与审核界面：
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增视频翻译模板可用性、导入、详情、渲染与媒体 URL 客户端封装及类型导出。
  - 新增 `src/client/app/videoStudio/LocalizationDubLauncher.tsx`：AI 视频工坊「视频翻译与配音」导入弹窗（模板/manifest/翻译后端/本地 TTS 摘要、目标/源语言、本地音色、预算、playbook、标题/简报、源视频上传与许可、授权与成本确认、粘贴/上传/内嵌转录、禁用模板理由）。
  - 新增 `src/client/app/videoStudio/LocalizationDubReviewPanel.tsx`、`src/client/app/videoStudio/localizationDub.css`；修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：仅 `localization_dub` 项目展示零付费/本机回环徽标、语言对/后端/模式/manifest/playbook、provider/capabilities/唇同步禁用说明、源视频许可与探测、转录分段、译文对照、时间码对齐、字幕安全区、预算、许可、脱敏提示、人工复核 4 项确认与渲染门禁、双 `<video>` 成片与下载、交付清单；`.pa-root` 作用域、容器查询窄屏、44px 主要控件与减少动画降级。
  - 新增 `src/host/openmontage/LocalizationDub.e2e.test.ts`、`src/host/storage/videoProjectLocalizationDubRepository.test.ts`、`src/client/app/videoStudio/localizationDubReviewUi.test.tsx`；新增 `docs/openmontage/evidence/T51/COMMANDS.md`。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0。
- `pnpm vitest run src/host/openmontage/LocalizationDub.e2e.test.ts`：2 tests passed（真实 SQLite + Cordis Host 路由 + 本机 FFmpeg/FFprobe + 本机 Windows SAPI TTS + 本地回环翻译测试服务；导入校验与错误码矩阵、真实渲染、ASS/SRT/交付 JSON 声明、媒体 Range/HEAD/416/下载、DB 记录与事件、外部 fetch 为空；无回环后端时模板不可用与拒绝导入）。
- `pnpm vitest run src/host/openmontage/ClipPipelineImport.test.ts src/host/openmontage/LocalizationDub.e2e.test.ts`：2 files / 8 tests passed（含字幕按词换行单元测试与 T49 剪辑回归）。
- `pnpm vitest run src/host/openmontage/ClipPipelineImport.test.ts src/host/openmontage/ClipPipeline.e2e.test.ts src/host/openmontage/LocalizationDub.e2e.test.ts src/host/openmontage/Spokesperson.e2e.test.ts src/host/storage/videoProjectLocalizationDubRepository.test.ts src/host/storage/videoProjectClipPipelineRepository.test.ts src/client/app/videoStudio/localizationDubReviewUi.test.tsx`：7 files / 27 tests passed（T51 存储 3、UI 6、E2E 2；T49 与 T50 回归全部通过）。
- 修复换行前 `pnpm build` 退出码 0；`bash scripts/deploy.sh` 退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过）；换行修复后再次 `bash scripts/deploy.sh` 退出码 0 并重新实机渲染验证。

## 实机验证（脱敏）

- 验收素材：本机 FFmpeg 合成的虚构 8s 640×360 30fps H.264/AAC `t51-source.mp4` 与 2 段×4s 中文 SRT（“大家好，这是一段虚构的授权产品视频。”“请跟随镜头了解它的使用方法。”）；无真实人物、用户数据或供应商凭据。
- 翻译后端：复用工作台中已配置的本机回环 Muse2API 后端（`backend-10`，`http://127.0.0.1:18610/v1`，模型 `muse-spark`）。首次请求返回 502（其无头浏览器会话失联）；通过 Muse2API 自带管理端的账号测试接口重新拉起无头浏览器并确认“会话有效，可正常生成”后重试成功。真实 Harness 验收期间共发起 1 次真实 chat 翻译调用（2 段×约 1–2s，缓存命中则更快），零付费 API、零远端生成任务。
- 真实 Harness 验收流程（验收前备份 SQLite，结束后恢复并清理）：
  - 通过「拍片哥工作台 → AI 视频工坊 → 视频翻译与配音」打开弹窗，真实模板 `localization-dub v2.0` 可用，manifest 必需工具 transcriber/tts_selector/subtitle_gen/video_compose/audio_mixer 本地均可用，翻译后端显示 `muse2api · muse-spark`，本地 TTS 显示 Windows 本地语音，唇同步模式 `lipsync_disabled_unverified`（Mimi 接口未核验，不开放）。
  - 上传虚构源视频并填写许可 `owner-produced`、虚构作者、用途说明，确认画面/翻译/声音合成/成本 4 项授权，粘贴 2 段中文 SRT 提交；真实翻译 1 次返回合法 JSON，创建草稿 `b927e2c8…`（`localization_dub`，zh-CN → en-US，640×360 30fps 16:9，8.00s，预算 CNY 10.00）。
  - 审核面板：徽标「本机翻译配音 · 零付费」「零付费（paidCalls: false）」「本机回环翻译 · 本地 TTS · 本机 FFmpeg · 无远端」；翻译后端 `muse2api · muse-spark（backendId backend-10 · 仅回环 loopback）`，模式 `local_llm_translation · prompt localization-dub-v1 · 调用 1 次 · 逐段保留 2 段`；译文为 `Hello everyone, this is a fictional authorized product video.` 与 `Please follow the camera to learn how to use it.`；源视频许可/作者/探测 640×360 30fps 8.00s、音频流存在；转录 2 段 2 段对齐计划 `00:00:00.000→00:00:04.000`（4.00s 区间）与 `00:00:04.000→00:00:08.000`；字幕安全区 640×360 16:9 Microsoft YaHei 18px；预计成本 CNY 0.00、上限 CNY 10.00；provider `local-ffmpeg-dub`、`lipSync: lipsync_disabled_unverified`、`voiceCloned: false`、`providerLipSyncUsed: false`、`remoteCalls: 0`、`networkUsed: false`；脱敏 0 处。
  - 渲染门禁：未确认时按钮禁用并提示核对并勾选；仅勾选计划确认后仍禁用并提示逐段复核译文语义/误差；4 项均确认后启用并渲染成功（真实 SAPI 英文音色 `Microsoft Zira Desktop` + FFmpeg，约 1.5–5s）。
  - 渲染结果：双 `<video>`（`track=dub` 与 `track=original`）`readyState=4`、640×360、8s、无播放错误；文件 `renders/localization-dub/b927e2c8-dub.mp4` 682618 B 与 `b927e2c8-original.mp4` 637358 B；ffprobe 均为 H.264 640×360 30fps + AAC，时长 8.000000s；`target.srt` 目标语 2 段（修复后按词换行：第一段为 `Hello everyone, this is a fictional authorized product` / `video.`，不再拆词）、`original.srt` 原语 2 段中文；`target.ass` `PlayResX 640/PlayResY 360/WrapStyle 2`、Style Caption Microsoft YaHei 18、2 条 Dialogue 目标语文本按词换行；`plan.json` `outputs.path/originalPath`、2 段、复核 accepted；`localization-dub.sources.json` 声明 `renderRuntime: local-ffmpeg-localization-dub`、`translationBackendKind: muse2api`、`translationBackendLoopback: true`、`translationActual: true`、`transcriptOrigin: provided_srt`、`ttsActual: true`、`ttsLocal: true`、`voiceCloned: false`、`providerLipSyncUsed: false`、`originalAudioReplaced: true`、`originalAudioRetained: false`、`subtitleBurnedIn/WithinBounds: true`、`remoteProvidersUsed: []`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；`consent.json` 含 `consent`（画面/翻译/声音/成本 true）、`lipSync`、`review`、`declarations`；`budget.json` 估算 0、paidCalls false、remoteCalls 0、networkUsed false。
  - 媒体路由（真实 Harness 页面同源 fetch）：GET dub 200 `video/mp4`、`X-Localization-Dub-Track: dub`、`Cache-Control: no-store`、682618 B；Range `bytes=0-99` 206 `bytes 0-99/682618` 100 B；HEAD 200 空体 `video/mp4`；非法 Range `bytes=999999999-` 416 `bytes */682618`；GET original 200 `track=original` 637358 B；未知 track 404 `LOCALIZATION_DUB_STATE_NOT_FOUND`；下载链接带 `download=1` 附件名 `localization-dub-b927e2c8-dub.mp4` / `-original.mp4`。
  - 响应式与可达性：1280×774 界面正常无页面级横向溢出（文档 1281/1281，`.pa-root` 1017/1017，审核面板 885/884）；430×900 文档 430/430、窄屏导入弹窗 430（模态 413/413）无溢出，审核面板窄屏单列堆叠正常；`prefers-reduced-motion: reduce` 命中且过渡 0s；渲染主要按钮高度 44px。
- 清理与恢复：停止调试 Harness，删除验收创建的 `b927e2c8…` 项目目录与合成上传素材 `6f9834a8…mp4`，恢复验收前 SQLite 备份（删除 WAL/SHM 后覆盖）并删除备份；普通模式重启 Harness 自动迁移至 v37；`user_version=37`、`foreign_key_check` 为空、既有 5 项目 / 130 素材 / 64 事件保留，`video_project_localization_dubs` 与 `video_project_localization_dub_renders` 均为 0 行，测试项目/素材均不存在，9222 调试端口关闭。

## 费用与远端任务记录

- 全程未调用付费 API、未发起付费远端任务；仅使用用户已授权的本机回环 Muse2API 完成 1 次真实翻译（muse-spark），并调用本机 Windows SAPI TTS 与本机 FFmpeg/FFprobe；导入/渲染显式 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；自动化 E2E 外部 fetch 为空。
- Mimi 接口未找到可核验的公开仓库/安装/契约，保持禁用并展示禁用理由，未虚构接口。
- 未做 git push，未发布正式版本；未发布 npm 包。
