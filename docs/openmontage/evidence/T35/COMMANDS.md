# T35 现有 TTS 与语音 provider — 实施与验证记录

## 实施摘要

- Host TTS 网关与能力探测：
  - 新增 `src/host/openmontage/HostTtsProvider.ts`：从 Host 后端配置中发现种类为 `tts` 且已配置 `baseUrl` 的后端，按 `createdAt`/`id` 稳定排序并生成脱敏 provider 标识；复用 `CustomHttpTtsProvider` 协议（`openai` / `custom-http`）与 `settings.listBackendsWithSecrets()` 提供的 Host 密钥，密钥仅在 Host 侧使用，不写入结果、metadata 或错误。
  - 能力探测：`HostTtsCapabilityProbe` 在本地或已授权远端后端可达且有可用音色时覆盖 `tts_selector`（`runtime: host-tts-gateway`）；远程后端标记 `requiresConsent: true` 并追加外发说明；远程且无静态音色时不发起未经授权的远端探测，只追加警告；无可用配置时保留内层 `LocalSapiCapabilityProbe` 的 `windows-sapi` 快照。
  - 统一 `voice/language/speed`：语种统一为 `zh-CN`/`en-US`，节奏映射为 `slow 0.86`、`measured 0.93`、`brisk 1.07`、`fast 1.14`（其余 `1.0`，限制在 0.8–1.2）；语种与音色按后端声明严格校验，不支持的语种/音色在发起合成请求前拒绝并提示“该语种已禁用/该音色已禁用”。
  - 统一音频格式：接受 `audio/wav`、`audio/x-wav`、`audio/wave`、`audio/mpeg`、`audio/mp3`、`application/octet-stream` 或空 MIME；WAV 校验 RIFF/WAVE 头后透传，MP3（ID3/MPEG sync）经本机 FFmpeg 转为 48kHz 立体声 PCM16 WAV 并校验输出时长；空/过短、无效 WAV 头、未知格式与不支持 MIME 一律拒绝。
  - 时长与对齐：`HostTtsNarrationMeasurer` 以真实合成音频的 WAV 头/实际时长作为剧本实测时长，失败时回退本机 SAPI；`HostTtsAssetToolRunner` 将真实 WAV 写入项目 `assets/narration/`，记录 `durationSeconds`、`voiceId`、`language`、`rate`、`isLocal`、格式转换与成本状态。无可用 Host 后端时，度量回退 `LocalSapiNarrationMeasurer`，`windows-sapi` 素材请求委托 `LocalSapiAssetToolRunner`。
  - 外发确认：远程 TTS 能力标记 `requiresConsent`；`AssetService` 要求项目设置显式 `ttsRemoteConsent=true`，并在素材工具输入透传 `remote_tts_consent=true`；Host runner/measurer 在发起任何网络请求前再次强制校验，缺失授权时零请求拒绝。
  - 成本与脱敏：`windows-sapi` 为本地免费；自定义 HTTP TTS 未返回价格/用量，记录 `costStatus: unknown` 与未知成本说明（不得视为 `$0`），本地 loopback 后端 `networkUsed: false`，远端为 `true`；错误经 `redactBridgeText` 脱敏并保留可重试语义。
- 剧本、素材与客户端接线：
  - 修改 `src/host/openmontage/ScriptTts.ts`：测量请求支持 `voiceId`、`remoteConsent`；本机 SAPI 校验指定音色是否支持目标语言，不支持时禁用并说明。
  - 修改 `src/host/openmontage/Script.ts`：读取项目 `ttsVoiceId`/`ttsRemoteConsent`，测量缓存键纳入音色与外发标记；按实测结果是否为本地记录 `networkUsed`。
  - 修改 `src/host/openmontage/Asset.ts`：远程 TTS 素材规划前检查项目外发授权，缺失时以 `tts_remote_consent_required` 拒绝且不调用 runner；授权时透传 `remote_tts_consent` 与 `voice_id`。
  - 修改 `src/host/openmontage/PipelineService.ts`：能力快照保留 `requiresConsent`。
  - 修改 `src/host/storybook/StorybookNarrationService.ts`：导出 `targetLanguagesForScope` 供 Host TTS 统一语种范围。
  - 修改 `src/host/index.ts`：默认能力探测链加入 `HostTtsCapabilityProbe`；默认剧本 TTS 测量器改为 `HostTtsNarrationMeasurer`；默认旁白素材运行器改为 `HostTtsAssetToolRunner`（保留可注入 override）。
  - 修改 `src/client/app/videoStudio/OpenMontageSettingsPanel.tsx`：工具状态展示“需项目外发授权（ttsRemoteConsent）”，不渲染任何密钥输入。
- 测试：
  - 新增 `src/host/openmontage/HostTtsProvider.test.ts`（21 tests）：覆盖本地/远程能力前置与警告、密钥不泄露、配置顺序与 provider id 规范化、自定义 HTTP 本地合成与 Host bearer 密钥传递、请求体 text/voice/rate/language、OpenAI 兼容接口、MP3→WAV 转码、windows-sapi 委托、远程无授权零请求拒绝、禁用语种/音色零 POST 拒绝、错误 MIME/格式/坏 WAV 头拒绝、5xx 错误脱敏与可重试、真实时长测量与回退 SAPI。
  - 修改 `src/host/openmontage/Asset.test.ts`：新增 2 tests 覆盖远程 TTS 缺项目授权拒绝且 runner 零调用、授权后透传 `remote_tts_consent`/`voice_id`/`language`。
  - 修改 `src/client/app/videoStudio/openMontageSettingsUi.test.tsx`：新增 `tts_selector` 外发授权标识渲染测试，断言不含密钥输入或 `apiKey`。
- 文档：
  - 新增 `docs/openmontage/evidence/T35/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T35 记录
  - 修改 `IMPLEMENTATION.md`：仅将 T35 复选框 `[ ]` 改为 `[x]`

## 真实中文旁白验收（脱敏）

- 验收方式：不调用付费 API。使用真实已安装 OpenMontage 引擎（固定 commit）、真实 `research/proposal/script/scene_plan/asset/edit/compose` 服务链、真实 Windows SAPI 中文语音包与本机 FFmpeg/Remotion，经由 T35 新的 `HostTtsCapabilityProbe`、`HostTtsNarrationMeasurer`、`HostTtsAssetToolRunner` 网关运行；Host 设置源不含任何自定义 TTS 后端，验证无配置时回退本机 SAPI。使用临时目录与临时 SQLite，验收后全部删除；运行期数据库未修改。
- 能力探测：`tts_selector` 保持 `provider=windows-sapi`、`runtime=windows-sapi`，未伪造可用远程后端。
- 禁用音色：真实 SAPI 语音列表下请求不存在的 `voiceId=unsupported-voice-id` 被拒绝，错误包含“该音色已禁用”，发生在任何合成调用前。
- 剧本实测与素材清单：
  - `ScriptService.read().networkUsed=false`，5 段中文旁白均由真实 SAPI 合成为 WAV 并进入 `asset_manifest`，素材总数 11、旁白素材 5、provider 均为 `windows-sapi`、`format=wav`，项目文件头为 `RIFF/WAVE`，ffprobe 确认真实音频流。
  - 5 段旁白实测时长（秒）：`narration-hook-1` 6.003、`narration-setup-2` 4.629、`narration-build-3` 8.041、`narration-climax-4` 8.825、`narration-landing-5` 4.553。
  - 素材阶段 `networkUsed=false`、`paidCalls=false`。
- 音频长度与字幕一致：
  - 剪辑时间轴 `timingSource=ffprobe_measured`；每段旁白在时间轴中的 `narrationEndMs - narrationStartMs` 与 ffprobe 实测时长误差 ≤1ms。
  - 生成 8 条字幕 cue；每段旁白对应字幕组首条 `startMs` 等于旁白起点、末条 `endMs` 等于旁白终点，字幕组总跨度与 ffprobe 实测音频时长误差 ≤1ms；SRT 文件包含合法时间箭头；混音 `assets/audio/edit.mix.r1.wav` 为有效 `RIFF` 音频。
  - 成片时间轴总时长 `33651ms`。
- 真实成片：
  - 真实 Remotion + FFmpeg 合成输出 `renders/render.r1.mp4`，`33.728s`、`1080x1920`、`qcPassed=true`、`finalReview.status=pass`，成片包含音频轨（AAC）。
- 错误格式与不支持语种/音色（单元测试，真实本地 HTTP/FFmpeg）：
  - 错误 MIME（如 `text/plain`）与无法识别音频格式被拒绝；截断或无效 WAV 头被拒绝；远程 TTS 无效格式返回被拒绝。
  - 自定义 TTS 后端声明语种仅 `zh-CN` 时请求 `en-US` 被拒绝并提示语种已禁用；请求不在可用列表的音色被拒绝并提示音色已禁用；两类拒绝均验证后端合成 POST 次数为 0。
  - 远程 TTS 缺少 `ttsRemoteConsent` 时 runner 与 measurer 均在请求前拒绝（零 HTTP 请求）；`AssetService` 规划阶段直接返回 `tts_remote_consent_required`。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- 聚焦测试：
  - `pnpm vitest run src/host/openmontage/HostTtsProvider.test.ts src/host/openmontage/Asset.test.ts src/host/openmontage/Script.test.ts --maxWorkers 2 --retry 0 --reporter=dot`：3 files / 43 tests passed，退出码 0。
  - `pnpm vitest run src/host/openmontage/HostTtsProvider.test.ts src/client/app/videoStudio/openMontageSettingsUi.test.tsx --maxWorkers 2 --retry 0 --reporter=dot`：2 files / 27 tests passed，退出码 0（临时验收测试清理后复跑）。
- 回归测试：`pnpm vitest run src/host/muse src/host/openmontage --maxWorkers 2 --retry 0 --reporter=dot`：30 files / 283 tests passed，1 skipped（既有跳过项），无失败用例；运行结束时 Vitest 报告 1 条 `[vitest-worker]: Timeout calling "onTaskUpdate"` 未处理错误导致该次进程退出码 1（重负载真实引擎用例期间的 worker RPC 超时，不影响任何用例通过结果）。
- 真实验收（临时验收测试，运行后已删除，不对应仓库固定测试文件）：1 passed，耗时 141.85s，退出码 0；上方“真实中文旁白验收”记录关键脱敏输出。
- `pnpm build`：退出码 0；Vite 与 tsdown 构建成功（ESM 28 files、`lib/client.js`）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物 `lib/client.js` SHA-256 均为 `6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`；部署后 dsh 进程运行中（5 个进程）。

## 费用与远端任务记录

- 验收期间未调用任何付费 API、未发起任何远端 TTS 请求；仅使用本机 Windows SAPI、本机 FFmpeg/Remotion 与本地单元测试 HTTP 桩。
- 自定义 HTTP TTS 成本协议未返回价格/用量，按未知状态记录，不得视为 `$0`。
- 未做 git commit / push，未发布正式版本。

## 已知限制与后续事项

- 本机 VoxCPM2 自定义 HTTP TTS 服务（运行期配置的本地后端）在验收时未启动，未进行该服务的真实合成；其协议路径、Host 密钥复用、语种/音色校验、格式转换与拒绝逻辑均由本地真实 HTTP 桩 + FFmpeg 单元测试覆盖；Windows SAPI 真实链路已完成端到端验收。
- 远程 TTS 默认不在能力预检中探测，除非后端配置静态音色列表或显式允许远端探测；使用远程 TTS 必须设置项目 `ttsRemoteConsent=true`。
- 自定义 HTTP TTS 费用未知，继续保持 `costStatus=unknown`。
- T36（LLM 后端与 Agent 适配）尚未开始。
