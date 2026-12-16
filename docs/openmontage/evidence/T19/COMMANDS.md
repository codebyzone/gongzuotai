# T19 AI 剧本与配音文案 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/ScriptTts.ts`：
  - 复用 Storybook 的 `WindowsSapiTtsProvider`、`parseWavDurationMs` 与 `clampTtsRate` 实现 `LocalSapiNarrationMeasurer`；无对应语言本地语音或非 Windows 平台返回 `SCRIPT_TTS_UNAVAILABLE`，其他失败脱敏为 `SCRIPT_TTS_FAILED`。
  - 按 `delivery_cues.pace` 映射语速（slow .86 / measured .93 / conversational 1.0 / brisk 1.07 / fast 1.14）；测量返回真实时长、providerId、voiceId、`isLocal: true` 与语速。
- 新增 `src/host/openmontage/Script.fixtures.ts`：自写合成 `script-demo` manifest、manifest schema、`script` schema、虚构 TTS 测量器（中文按字符、英文按词，支持失败注入与调用计数），不复制上游 AGPL 内容。
- 新增 `src/host/openmontage/Script.ts`：
  - 仅基于已批准且未过期方案 + 已校验研究简报离线生成旁白草稿（`generationMode: offline-grounded-approved-proposal`），不联网、零付费调用。
  - 按 `hook → setup → build → climax → landing` 叙事弧生成至少 5 个 section，包含 `speaker_directions`、`delivery_cues`（语速/能量/强调词/停顿/交付说明/provider_text）、`enhancement_cues`、`pronunciation_guides`（百分比/缩写）与授权 `source_ref`；顶层 `voice_performance` 给出明确表演意图、`pacing_profile`、能量曲线、停顿策略与 `sample_section_id`。
  - 时长按实际 TTS 测量修正：逐 section 调用注入的 TTS 测量器（带操作缓存），根据测量值与目标语速预算迭代调整文案长度（最多 3 轮）；输出 contiguous 时间轴、总时长与 summary，目标偏差超过 ±10% 直接报 `SCRIPT_QUALITY_INSUFFICIENT` 并标注 `duration_out_of_tolerance`，不写产物。
  - 严格校验：先按真实 `schemas/artifacts/script.schema.json` 做 JSON Schema 校验，再校验结构/叙事弧、delivery cues、enhancement cues 密度、发音覆盖、授权引用与 `source_ref`、时长与时间轴一致性、`voice_performance`；异常输出不会写入新 revision 或推进项目。
  - 版本化读写：产物写入 `artifacts/script.r<N>.json`（临时文件 + rename），记录 SHA-256 与 metadata（proposal/research/schema 哈希、inputHash、targetDuration、ttsMeasurement、networkUsed/paidCalls = false）；读取校验路径安全、非符号链接、大小、SHA-256 与 JSON。
  - 编辑与审批：`revise` 仅允许最新 revision（过期/旧版 `REVISION_CONFLICT`），保留旧文件/记录，生成 pending 新 revision 并重新测量修正时长；`resolveApprovalContext` 校验已批准状态、输入哈希（变化报 `SCRIPT_STALE`）；`finalizeApproval` 校验 artifactHash/budgetHash（不符 `APPROVAL_HASH_MISMATCH`）与项目 revision，生成 `approved-script` 新 revision、写入审批记录、阶段 `approved`（含 approved checkpoint hash）、项目 `queued`；`rejectScript` 写入驳回记录、阶段回 `pending`、项目回 `draft`。
  - 下游守卫：`assertStageAllowed` 在进入 `script` 之后阶段前要求最新剧本文件有效、审批记录为 `approved` 且 `artifactHash` 匹配 `reviewedArtifactHash`、方案仍已批准且可用、研究简报未变化，否则报 `SCRIPT_APPROVAL_REQUIRED`；编辑或拒绝后原有审批立即失效。
- 修改 `src/host/openmontage/PipelineService.ts`：`validateJsonSchema` 补充 `const` 约束支持。
- 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - 新增 `GET/POST/PATCH /api/paipiange.openmontage.project.script?id=`（PATCH 需 `artifactId`）；生成/编辑支持幂等键、零付费响应、快照返回与 `SCRIPT_SERVICE_UNAVAILABLE` 等错误映射。
  - `approveProject`/`rejectProject` 在包含 `proposal` 阶段的受管流水线中由 `ScriptService` 处理 `script` 阶段；`runProject`/`retryProject`/`resumeProject` 调用剧本下游守卫；保留既有仅含 `script` 阶段的合成流水线审批行为以不破坏原功能。
  - Host 运行时支持注入可选 `openmontageTtsMeasurer`（默认本地 Windows SAPI 测量器）。
- 新增 `src/host/openmontage/Script.test.ts`（9 个用例，含真实上游引擎 + 真实本地 TTS 实测用例）；扩展 `src/host/openmontage/HostApi.e2e.test.ts`（新增 T19 Host API 集成用例）。

## 真实上游结果（脱敏）

已安装真实引擎（commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`，路径 `~/.dsh/paipiange/openmontage/engines/<commit>/repo`）的 `animated-explainer` manifest 与真实 `schemas/artifacts/script.schema.json` 被运行时读取并在真实引擎用例中校验：

- 使用真实本地 Windows SAPI 测量器（providerId `windows-sapi`）生成中文剧本并通过真实上游 schema 校验；`ttsMeasurement.timingSource = tts-measured`、`corrected = true`，各 section 语音时长 > 0，总时长与目标时长偏差在 ±10% 内。
- 产物 metadata 记录 `schemaHashes.script`（64 位 SHA-256），产物类型 `script`、阶段 `script`，全程无网络请求、无付费 API 调用。
- 不读取真实引擎 `.env`；测试使用虚构合成主题与来源，产物写入临时目录。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/Script.test.ts --reporter=dot`：`1 file / 9 tests passed`（含真实上游 schema 与 Windows SAPI 本地测量用例，约 21.6s）。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts -t "TTS-measured scripts" --reporter=dot`：新增 T19 集成用例通过。
- `pnpm test -- --reporter=dot`：退出码 0；`Test Files 111 passed | 1 skipped (112)`，`Tests 1091 passed | 2 skipped (1093)`，耗时 167.18s。
- `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，2112.89 kB）与 CJS（`lib/client.js`，10620.80 kB）构建完成。
- 证据文件敏感词扫描：未发现用户名、本机绝对路径、真实密钥或凭证。

## 测试覆盖

- 生成与读取：无已批准方案报 `SCRIPT_APPROVAL_REQUIRED`；缺少 script schema 报 `SCRIPT_SCHEMA_UNAVAILABLE`；缺少 script stage 报 `SCRIPT_STAGE_UNAVAILABLE`；离线生成 schema-valid pending 剧本，包含 5 段叙事弧、`speaker_directions`、`delivery_cues`、增强提示、发音指南与授权引用；测量器调用带 `zh-CN`；读取最新/按 ID；文件篡改读取报 `SCRIPT_ARTIFACT_INVALID`。
- 时长与 TTS：中文按注入测量器真实测量修正，总时长目标偏差 ≤ ±10%，summary 含逐 section 语音/停顿/起止与 provider/voice/rate；TTS 失败/不可用分别报 `SCRIPT_TTS_FAILED`/`SCRIPT_TTS_UNAVAILABLE` 且不写产物；英文剧本与百分比/缩写发音指南通过。
- 审批与失效：错误 `artifactHash`/`budgetHash` 报 `APPROVAL_HASH_MISMATCH`、过期 revision 报 `REVISION_CONFLICT` 且不落库；审批生成 approved 新 revision、写入审批记录、阶段 `approved` 与 checkpoint、项目 `queued`；重复审批被拒 `SCRIPT_APPROVAL_INVALID`；审批后 `assertStageAllowed('scene_plan')` 通过。
- 编辑与版本：`revise` 生成 pending 新 revision 并保留旧 revision 文件与记录，旧/过期 revision 报 `REVISION_CONFLICT`；编辑后旧审批失效，下游 `scene_plan` 被 `SCRIPT_APPROVAL_REQUIRED` 阻止；驳回后项目 `draft`、阶段 `pending`、读取 `approvalStatus = rejected`，下游继续被阻止且无法直接重批。
- 异常输出：schema 版本/额外字段/非法引用/破坏叙事弧/缺失发音指南/超长时长分别被 `SCRIPT_SCHEMA_INVALID`、`SCRIPT_CITATION_MISSING`、`SCRIPT_QUALITY_INSUFFICIENT` 拒绝，且不新增 artifact/approval、不推进项目状态。
- 过期输入：项目设置变化后 `resolveApprovalContext`/审批报 `SCRIPT_STALE`，不写审批。
- Host API 集成：未认证 401；无方案生成剧本 409 `SCRIPT_APPROVAL_REQUIRED`、未生成读取 404；研究→方案→审批→剧本生成 201 零付费且幂等重试 `duplicate: true`；GET/PATCH 编辑新 revision 保留旧文件；过期 revision 409、非法引用 422；审批哈希不符 409、审批 200 且旧审批记录保留计数；批准后下游 `scene_plan` 运行 202，未批准/拒绝后运行 409 `SCRIPT_APPROVAL_REQUIRED`。

## 已知限制

- 剧本生成走离线 grounded 路径（基于已批准方案、研究简报与本地 TTS 实测），不调用 LLM 或付费模型；后续接入模型生成时保持同一 schema、grounding、发音/时长校验与审批哈希约束。
- 本地 TTS 测量默认依赖 Windows SAPI（中文需 Huihui 等本地语音）；非 Windows 或无对应语言语音时明确报 `SCRIPT_TTS_UNAVAILABLE`，不伪造时长。
- 增强提示为基于叙事段落的合成 cue（overlay/broll/diagram/stat_card 等），实际镜头与视觉规划由 T20 继续细化。
- 当前通过 Host API 与持久化 artifact 提供剧本生成/编辑/审批能力，剧本前端编辑器在 M3 对应 UI 任务接入。
- 真实上游 schema/manifest 与本地 TTS 验证用例仅在已安装引擎且存在本地语音时执行，环境缺失时自动跳过或返回明确错误；未调用任何付费 API、未发布正式版本；未做 git commit / push。
