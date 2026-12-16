# T34 Muse2API 视频异步 provider — 实施与验证记录

## 实施摘要

- 能力探测与 provider 发现：
  - 新增 `src/host/openmontage/MuseVideoCapabilityProbe.ts`：按 `createdAt`/`id` 顺序选择已启用视频能力的 Muse2API 后端；通过不计费 `GET /models` 核验已配置视频模型或建议视频模型 `muse-video`；仅在后端启用视频能力且模型可用时覆盖 `video_selector` 为 `muse2api:<backendId>`，runtime 为 `host-muse-gateway`，明确写入 `cancelSupported: false` 与取消说明；追加 `video_selector` 不支持远端取消的运行时警告；失败、未配置、禁用或无视频模型时保留上游基础快照，不写入密钥。
  - 修改 `src/host/openmontage/PipelineService.ts`：`PipelineToolStatus` 支持并保留 `cancelSupported`/`cancelNote`。
  - 修改 `src/host/index.ts`：默认能力探测包装顺序为 `MuseVideoCapabilityProbe(MuseImageCapabilityProbe(LocalSapiCapabilityProbe(UpstreamCapabilityProbe(engine))))`；默认素材运行器组合始终加入 `MuseVideoAssetToolRunner`。
- 视频生成与项目素材映射：
  - 新增 `src/host/openmontage/MuseVideoAssetToolRunner.ts`：只接受 `video_selector` 与 `muse2api:<backendId>` provider；支持 `text_to_video` 与基于 data URL 的 `image_to_video`；拒绝缺失参考图、本机路径、`video_to_video`、空提示词、未知或禁用后端；复用 `MuseTaskService.runVideoItem` 的持久化检查点、轮询、下载、素材库保存与并发闸门；本地任务 ID 由项目/资产/工具/provider/端点指纹/模型/提示词/操作/比例/时长/参考图计算 SHA-256；将下载的 MP4 映射到项目 `assets/videos/` 并保留素材库原件与来源标签；记录 provider/model/远端任务 ID/源与输出分辨率/阶段轨迹/耗时/未知费用/cancel 元数据；错误脱敏且保持可重试语义。
  - 修改 `src/host/muse/MuseTaskService.ts`：视频任务支持素材标签、来源元数据与阶段回调；检查点复用返回 `reused` 与耗时；视频下载保存时写入素材库标签和来源；中断后重跑按持久化 `remote_task_id` 继续查询而不重复提交。
  - 修改 `src/host/openmontage/Asset.ts`：视频素材输出目录 `assets/videos`，清单与明细记录 `networkUsed`/`paidCalls`/`costStatus: partial_unknown`/`unknownCostAssetIds` 与 `runnerMetadata`；视频输入提示词/操作/比例/时长映射；编辑校验视频实际时长满足分配时长。
  - 修改 `src/client/app/hostClient/openmontage.ts`、`src/client/app/videoStudio/OpenMontageSettingsPanel.tsx`：类型与设置面板显示 `video_selector` 的 `取消：不支持` 标记及取消说明，同时展示运行时警告。
- 测试与夹具：
  - 新增 `src/host/openmontage/MuseVideoCapabilityProbe.test.ts`（5 tests）：覆盖覆盖结果/警告/密钥不泄露、已配置模型接受与拒绝、建议模型回退、发现失败/无视频模型/禁用回退、工具过滤跳过发现与后端顺序。
  - 新增 `src/host/openmontage/MuseVideoAssetToolRunner.test.ts`（6 tests）：用本机临时 HTTP 模拟服务验证提交/轮询/下载、MP4 映射、缓存复用零 HTTP、中断后按原远端任务续跑且 POST 保持 1、`/models` 自动发现、`image_to_video` data URL 与非法输入拒绝、后端/provider 校验、未知费用与取消元数据、错误脱敏。
  - 修改 `src/client/app/videoStudio/openMontageSettingsUi.test.tsx`：覆盖 `video_selector` 取消不支持标记、取消说明与运行警告渲染，断言不含密钥输入或 `apiKey`。
- 文档：
  - 新增 `docs/openmontage/evidence/T34/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T34
  - 修改 `IMPLEMENTATION.md`：仅将 T34 复选框 `[ ]` 改为 `[x]`

## 真实 Muse2API 验收（脱敏）

- 验收方式：使用本机已授权的本地 Muse2API 服务与运行期库中已启用视频能力的后端（标识 `backend-10`，模型 `muse-video`，并发 1），复制运行期 SQLite 到临时验收目录，经本地脱敏代理（只统计路由计数，不记录请求体/授权头/密钥）转发真实 `/v1/*` 请求；使用真实 OpenMontage 引擎与真实服务链（研究→方案→剧本→分镜→素材→审批→剪辑→合成）执行；验收结束删除临时目录，运行期数据库未修改。
- 能力探测：真实探测结果包含 `video_selector: muse2api:backend-10`、`runtime: host-muse-gateway`、`cancelSupported: false`、取消说明“Muse2API 当前协议未提供视频任务取消端点；取消本地等待不会取消远端任务，重跑会继续查询同一远端任务”以及对应 `video_selector` 运行时警告；探测阶段代理仅见不计费 `GET /v1/models:2`。
- 分镜与视频窗口：真实分镜生成 6 个镜头，修订镜头 `scene-5` 为 4.6s 窗口 `[24.148, 28.748]`，绑定 `video_selector` provider `muse2api:backend-10`；生成视频请求时长取整为 5 秒。
- 中断与续跑：
  - 首次素材生成中，在检测到持久化 `muse_remote_jobs` 新记录写入 `remote_task_id` 后中止本地等待；`AssetService.generate` 按预期以 `ASSET_GENERATION_FAILED` 失败，运行器错误 `ASSET_TOOL_FAILED`；此时任务阶段 `polling`、`hasRemoteTaskId=true`，代理计数 `POST /v1/videos: 1`、`GET /v1/videos/{id}: 1`。
  - 同项目重跑素材生成：代理计数保持 `POST /v1/videos: 1`（零重复提交），`GET /v1/videos/{id}: 6`、`GET /v1/videos/{id}/content: 1`；视频明细 `resumedExistingTask=true`、`reused=false`、阶段轨迹不含 `submitting`，仅 `polling(1ms) → downloading(12050ms) → saved(12073ms)`。
- 真实视频产物：
  - 远端任务：`task_e527ef62e3764d769c41`
  - 本地素材 ID：`video-scene-5-1`，输出路径 `assets/videos/video-scene-5-1.mp4`，`3,910,407` 字节，SHA-256 `8a0dd1f6156e13de25954baa6c2d4b6d35c84f0376c8c5bbe199b0e92d23dcc4`
  - 实测媒体信息：`720x1280`、`5s`、H.264；与清单声明的源分辨率一致
  - 素材库回存：`3,910,407` 字节，SHA-256 与项目文件一致；标签包含 `openmontage`、`muse2api`、`video_selector`；来源类型 `openmontage`、项目/修订/交付物引用 `asset:video-scene-5-1`；清单与素材库记录不含后端密钥
  - 进度统计：`assetCount=8`、`generatedCount=1`、`cachedHits=7`、`deferredCount=3`、素材阶段耗时 `43743ms`；视频任务耗时 `12074ms`
  - 费用状态：`runnerMetadata.costStatus=unknown`、清单 `costStatus=partial_unknown`、`unknownCostAssetIds=["video-scene-5-1"]`、`networkUsed=true`、`paidCalls=true`，注明 Muse2API 协议未返回价格/用量，真实费用未知且不得视为 `$0`；剪辑阶段费用记录包含首次失败尝试与续跑成功尝试（均为本地记账 `0`，真实费用未知）
- 剪辑与成片拼接：
  - `EditService.generate`：`editDecisionsRevision=1`、`artifactHash=eb7c9c907507486bcc6888e75ac16877d513baf2483408f339353b577584efdd`、`cutCount=6`、`narrationSegmentCount=5`，剪辑决策引用真实视频素材与路径
  - `ComposeService.generate`（真实 Remotion + FFmpeg 上游合成）：`composeRevision=1`、输出 `renders/render.r1.mp4`、`16,942,667` 字节、SHA-256 `32b4558695df8377d0fb107bda8ed87cf4a6e4113ee3a94205be007235007de4`、时长 `33.728s`、`1080x1920`、`30fps`、H.264 + AAC、`qcPassed=true`、`qcIssues=[]`、`finalReview.status=pass`、合成耗时 `117429ms`
  - 项目阶段最终状态：`proposal/script/scene_plan/assets` 已批准，`edit/compose` 成功，`revision=13`
- 费用与额度说明：验收期间仅发生 1 次真实 Muse 视频生成 POST（单并发，1 个远端任务），轮询与下载为同一任务；无额外重复提交；真实费用协议未返回，按未知记录。
- 清理与恢复：临时验收测试文件与临时目录已删除；运行期数据库核验仍为 5 个项目、130 项素材、4 条既有 Muse 任务记录，`integrity_check=ok`、`user_version=24`。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm vitest run src/host/openmontage/MuseVideoCapabilityProbe.test.ts src/host/openmontage/MuseVideoAssetToolRunner.test.ts src/client/app/videoStudio/openMontageSettingsUi.test.tsx src/client/app/hostClient/openmontage.test.ts --maxWorkers 2 --retry 0 --reporter=dot`：4 files / 31 tests passed，退出码 0。
- 回归测试：`pnpm vitest run src/host/muse src/host/openmontage`：29 files / 261 tests passed，1 skipped（既有跳过项），退出码 0；耗时 227.74s。
- 真实 Muse2API 验收（临时验收测试，运行后已删除，不对应仓库固定测试文件）：1 passed，耗时 456.77s，退出码 0；上方“真实 Muse2API 验收”记录关键脱敏输出。
- `pnpm build`：退出码 0；Vite 与 tsdown 构建成功（ESM 28 files、`lib/client.js`）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；部署产物 `lib/client.js` SHA-256 与本地构建一致（`d21d6f3ebbed5627fd106bfea57a10c80ab60896cc81bbb3e4dc64580f58fe92`），并已重启 dsh 核验进程运行。

## 费用与远端任务记录

- 真实远端任务：1 次真实 Muse2API 视频生成 POST（单并发），远端任务 ID `task_e527ef62e3764d769c41`；中断后仅查询原任务，零新增 POST；回放与审批未新增远端任务。
- 真实费用：Muse2API 协议未返回真实费用/用量，按未知状态记录，未声明为 `$0`。
- 未做 git commit / push，未发布正式版本。

## 已知限制与后续事项

- Muse2API 当前协议未提供视频任务取消端点；取消仅停止本地等待，不会取消远端任务，重跑会继续查询同一远端任务，已在能力探测、运行时警告与设置面板明确显示。
- `image_to_video` 仅接受 data URL 形式的参考图，不接受本机路径或远端 URL；`video_to_video` 未确认支持，保持拒绝。
- 视频请求的 `duration` 为参考值，实际输出时长可能由服务端决定；本次请求 5 秒返回 5 秒，编辑阶段按实测时长校验。
- 真实费用/用量不可得，继续按未知状态记录；本地费用分录中的 0 不代表免费。
- T35 及后续 M4 任务尚未开始。
