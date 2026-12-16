# T22 AI 剪辑、字幕与音频混合 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/Edit.ts`（`EditService`）：
  - 基于最近已批准且未过期的 `asset_manifest`、`scene_plan`、`script` 与 `proposal` 生成 schema-valid `edit_decisions`：读取真实旁白/视觉素材，用 `ffprobe` 测量每个旁白段实际时长（不采用脚本名义时间戳），据此构建连续镜头时间轴与 cut 列表，加入真实转场、画面变换与背景色。
  - 真实字幕对齐：按测量后的 section 时间与语速切分字幕 cue，生成 SRT 文件 `assets/subtitles/edit.r<N>.srt`，校验 cue 非空、顺序、无重叠、起止时间不越界、最大行宽/字数；对齐与边界校验失败分别报 `EDIT_SUBTITLE_INVALID` / `EDIT_SUBTITLE_OUT_OF_BOUNDS`。
  - 真实音频混合：使用系统 `ffmpeg` 将各旁白段按测量偏移拼接（`adelay`/`apad`/`atrim`/`volume`/淡入淡出），若素材清单包含音乐则侧链压低并 `amix` 混入，输出 48kHz 立体声 PCM WAV；校验旁白音轨存在（缺失报 `EDIT_AUDIO_MISSING`）、混音结果存在且 `ffprobe` 测得的时长/声道/采样率符合预期。
  - 校验已批准渲染路径与资产画幅/分辨率：`render_runtime` 必须与已批准提案一致（不符报 `EDIT_RUNTIME_MISMATCH`），素材实际宽高比必须匹配项目画幅（不符报 `EDIT_RESOLUTION_MISMATCH`），真实媒体时长与声明值偏差超限报 `EDIT_MEDIA_DURATION_MISMATCH`，媒体缺失/损坏/探测失败均有稳定错误码。
  - 产物版本化写入 `artifacts/edit_decisions.r<N>.json` 与对应字幕/混音文件，记录 SHA-256、schema 哈希、输入哈希、时间轴测量来源 `ffprobe_measured`、媒体探测结果；写入采用临时文件 + rename，失败清理未完成文件。
  - 审批/驳回：`resolveApprovalContext` / `finalizeApproval` / `rejectEditDecisions` 校验阶段、最新产物、输入新鲜度、文件完整性与 `artifactHash`/`budgetHash`（不符 `APPROVAL_HASH_MISMATCH`）、项目 revision；审批生成 `approved-edit-decisions` 新 revision、更新阶段 `approved` 与 checkpoint、写入审批记录；驳回后项目回 `draft`。
  - 下游守卫：`assertStageAllowed` 在 `edit` 之后的阶段要求最新剪辑决策存在、审批通过且哈希/输入未变、磁盘字幕与混音文件完整，否则报 `EDIT_APPROVAL_REQUIRED`。
- 新增 `src/host/openmontage/Edit.fixtures.ts`：自写合成 manifest、合成 `edit_decisions` JSON Schema 与虚构测试数据，不复制上游 AGPL 内容。
- 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - 新增 `GET/POST /api/paipiange.openmontage.project.edit?id=`（GET 支持 `artifactId`；POST 需 `clientRequestId` 幂等键）；返回产物、剪辑决策、revision、哈希、审批状态、时间轴、字幕、混音信息、运行时卡片与快照；`networkUsed: false`。
  - `approve`/`reject` 路由在 `edit` 阶段接入 `EditService`；`run`/`resume`/`retry` 增加剪辑审批下游守卫；保留既有阶段行为。
  - 错误映射：schema/质量/引用/字幕越界/字幕非法/运行时或分辨率或时长不符/音频缺失/媒体缺失/审批参数类 422；阻塞/待审批/产物无效/过期/媒体无效 409；探测或混音失败 502；产物不存在 404；阶段/schema/写入/工作区/服务不可用 503。
  - Host 运行时可按 `openmontageEdit` 注入，默认在 OpenMontage 开关开启且上游服务齐备时创建。
- 新增 `src/host/openmontage/Edit.test.ts`（6 个用例，含真实上游引擎 + 私有 bridge + Windows SAPI + ffmpeg 用例）；扩展 `src/host/openmontage/HostApi.e2e.test.ts`（新增 T22 Host API 集成用例）。

## 真实上游结果（脱敏）

已安装真实引擎（commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`，路径 `~/.dsh/paipiange/openmontage/engines/<commit>/repo`）的 `animated-explainer` manifest 与真实 `schemas/artifacts/edit_decisions.schema.json` 被运行时读取并在真实引擎用例中校验：

- 真实链路：研究 → 方案 → 剧本（Windows SAPI 实测时长）→ 分镜 → 素材（私有 bridge 调用本地 Pillow `diagram_gen` 生成真实 PNG、Windows SAPI 生成真实旁白 WAV）→ 剪辑。
- 真实对白/素材经 `ffprobe` 测量后生成连续时间轴与 `edit_decisions`，通过真实上游 schema 校验；生成真实 SRT 字幕文件与 `ffmpeg` 混音 WAV；`metadata.timingSource = ffprobe_measured`；审批后下游守卫放行。
- 全程 `networkUsed: false`、`paidCalls: false`，未调用付费 API；未读取真实引擎 `.env`；测试使用虚构合成主题与来源，产物写入临时目录。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/Edit.test.ts --reporter=dot`：`1 file / 6 tests passed`（含真实上游 schema、真实 bridge/本地素材、Windows SAPI 旁白与 ffmpeg 混音用例）。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts -t "edit decisions through Host API" --reporter=dot`：新增 T22 集成用例通过。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot --maxWorkers=1`：`1 file / 12 tests passed`，约 33.55s。
- `pnpm test -- --reporter=dot --maxWorkers=4`：退出码 0；`Test Files 114 passed | 1 skipped (115)`，`Tests 1116 passed | 2 skipped (1118)`，耗时 169.55s。
- `pnpm build`：退出码 0；类型检查通过，Vite 预览构建（4697 modules，`dist/assets/index-DqUFGiJw.js` 约 9,061 kB）与 tsdown 插件构建（ESM 28 files / 2476.67 kB、CJS `lib/client.js` / 10620.80 kB）完成。
- 说明：`HostApi.e2e.test.ts` 全量 12 个用例单独运行为 `1 file / 12 tests passed`（约 33.55s），确认新剪辑守卫未破坏既有 T13–T21 路由测试。

## 测试覆盖

- 生成与读取（`Edit.test.ts`）：schema-valid `edit_decisions`（version 1.0、`render_runtime` 与批准值一致、cuts 覆盖全时间轴、转场/变换有效）；时间轴与字幕时间来自 `ffprobe` 实测旁白时长，故意偏离脚本名义时间戳时仍以实测为准；SRT 文件存在、时间单调不越界且与 cuts/旁白对齐；混音 WAV 为真实 RIFF 文件，`ffprobe` 测得 48kHz 双声道且时长匹配；音乐素材存在时 `musicStatus: mixed`。
- 校验与错误：字幕越界报 `EDIT_SUBTITLE_OUT_OF_BOUNDS`（含 `details.reason = subtitle_out_of_bounds`）；旁白音轨缺失报 `EDIT_AUDIO_MISSING`；素材分辨率/画幅不匹配报 `EDIT_RESOLUTION_MISMATCH`；`render_runtime` 不匹配报 `EDIT_RUNTIME_MISMATCH`；媒体时长与声明不符报 `EDIT_MEDIA_DURATION_MISMATCH`；媒体缺失/损坏、探测失败、混音失败均有对应稳定错误码。
- 审批与失效：审批哈希/预算哈希不符报 `APPROVAL_HASH_MISMATCH`；审批生成 approved-edit-decisions 新 revision 并推进阶段/checkpoint；重复审批被拒；输入变化导致 `EDIT_STALE`；驳回后回 `draft` 且阻断下游；审批前/驳回后运行下游 `compose` 返回 `EDIT_APPROVAL_REQUIRED`（含 `not_approved` 等 reason）。
- Host API 集成：未认证 401；未生成时读取 404 `EDIT_ARTIFACT_NOT_FOUND`；非法 body 422；完整链路生成 201（pending/approvalRequired、真实落盘的 SRT 与 WAV、快照 `currentStage=edit`、阶段 succeeded）；相同 `clientRequestId` 幂等不新增产物；GET 最新/按指定 artifact 读取，未知 artifactId 404；篡改 SRT 触发 GET 422 `EDIT_SUBTITLE_OUT_OF_BOUNDS`，篡改决策文件触发 409 `EDIT_ARTIFACT_INVALID`；审批分支：旁白文件被移除时 POST 422 `EDIT_AUDIO_MISSING` 且不落库，恢复后生成 pending，审批哈希错误 409，正确审批 200 生成新 revision 并落盘，重复审批 422 `EDIT_APPROVAL_INVALID`；审批后 `compose` 运行 202；未审批或驳回后运行 `compose` 409 `EDIT_APPROVAL_REQUIRED`。
- 真实链路：真实引擎 schema 校验、真实素材/旁白 `ffprobe` 计时、真实 SRT 与 ffmpeg 混音、审批与下游守卫通过；零联网、零付费。

## 已知限制

- 剪辑决策生成采用离线确定性 grounded 路径，不调用 LLM edit director；时间轴、转场、字幕与混音均取自真实素材测量结果，不伪造时间戳。后续接入模型生成时保持同一 schema、测量/校验与审批哈希约束。
- 配乐混合逻辑已实现并测试（使用素材清单中的音乐资产）；当前默认素材生成链路未启用付费音乐 provider，故普通项目 `musicStatus` 为 `not_requested`。
- `remotion`/`hyperframes` 实际成片渲染与质检（ffprobe/帧采样/报告）属于 T23 范围，本任务按已批准 `render_runtime` 完成剪辑决策与运行时卡片输出。
- 真实上游/bridge/SAPI/ffmpeg 用例在环境缺失时自动跳过；合成 fixture 仅用于单元/API 契约验证，不代表上游 AGPL 内容。
- 未调用付费 API、未发布正式版本；未做 git commit / push。
