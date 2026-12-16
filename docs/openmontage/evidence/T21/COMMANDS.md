# T21 AI 素材生成与样片 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/AssetTools.ts`：
  - `LocalSapiAssetToolRunner`（id `windows-sapi`）：执行 `tts_selector`，调用本机 Windows System.Speech 输出真实 PCM WAV；返回 `provider: windows-sapi`、本地合成许可、`costUsd: 0`、语速/语言/voice 元数据。
  - `BridgeAssetToolRunner`：通过私有 bridge 进程调用已安装引擎的真实本地工具（默认白名单 `diagram_gen`、`code_snippet`）；请求 `tool.execute`，校验输出路径必须位于项目目录内，映射 provider/许可/生成摘要/分辨率/元数据，错误归类为工具不可用、需要费用或执行失败。
  - 定义 `AssetToolError` / `AssetToolRunner` 契约；不执行任意命令、不绕过白名单、不读取引擎 `.env`。
- 新增 `src/host/openmontage/Asset.fixtures.ts`：自写合成 `asset_manifest` schema 与仅供测试的合成运行器（写入合法 PNG/WAV/MP4/MP3 字节，支持费用注入、失败注入与调用计数），不复制上游 AGPL schema/skill 内容，不会被生产路径误用为真实上游工具。
- 新增 `src/host/openmontage/Asset.ts`（`AssetService`）：
  - 基于最近已批准且未过期的 `scene_plan`、`script`、`proposal` 与能力快照规划素材任务：按剧本 section 生成旁白 `tts_selector`（使用 `delivery_cues.provider_text`、语速/语言、每 section 覆盖校验）；遍历每个镜头 `required_assets`，按工具生成图片/视频/音乐素材并记录前置/自检/后置提示词三元组；`render_runtime` 等延迟资产登记为 `deferredAssets`。
  - 调用真实工具前校验 provider 可用性与费用登记（`reserveCost`/`settleCost`），成功后写入素材缓存（按任务 cacheKey、文件 hash、格式、许可、费用、时长/分辨率索引）；重复提交命中缓存不重复调用工具、不新增费用记录；单素材失败不重跑已成功/已缓存资产，阶段/项目标记失败并保留已完成缓存以便重试恢复。
  - 逐项校验磁盘产物：相对路径安全、普通文件、大小上限、SHA-256、magic/format（PNG/WAV/MP4/MP3）、PNG 尺寸、WAV 时长与旁白预期语速时长 ±15% 容差；记录 `assetHashes`、`assetDetails`、`sceneCoverage`、`narrationCoverage`、许可/来源/费用台账、音乐未请求状态。
  - 生成样片：旁白样片与首个视觉样片复制到 `assets/samples/`，写入 `samples` 元数据（pending），旁白资产记录 `voice_performance`（含 `sample_path`、`sample_approved`）。
  - 运行时读取真实引擎 `schemas/artifacts/asset_manifest.schema.json` 做 JSON Schema 校验，并做质量/引用/覆盖/预算/费用一致性校验；校验失败不落库、不推进项目。
  - 版本化产物 `artifacts/asset_manifest.r<N>.json`（临时文件 + rename）、SHA-256 与 metadata（生成模式、审批状态、输入哈希、预算、schema 哈希、素材 hash 明细、计数、缓存/生成列表、费用台账等）；支持按最新/指定 artifact 与单素材 `assetId` 读取，未知素材报 `ASSET_UNKNOWN_REFERENCE`。
  - 审批/驳回：`resolveApprovalContext` 校验阶段、最新产物、输入哈希/依赖新鲜度、文件完整性；审批校验 `artifactHash`/`budgetHash`（不符 `APPROVAL_HASH_MISMATCH`）与项目 revision，生成 `approved-asset-manifest` 新 revision、样片状态 approved、旁白 `sample_approved: true`、阶段 `approved` 与 checkpoint hash、写入审批记录；驳回后项目回 `draft`、读取 `approvalStatus: rejected`，不能直接重批。
  - 下游守卫：`assertStageAllowed` 在素材阶段之后的阶段（如 `compose`）要求最新素材清单存在、审批记录 approved 且哈希匹配、输入未变化、磁盘素材完整有效，否则报 `ASSET_APPROVAL_REQUIRED`（`asset_manifest_missing` / `not_approved` / `approval_invalid` / `input_changed` / `artifact_invalid`）。
- 修改 `src/host/openmontage/ScenePlan.fixtures.ts`：为合成流水线追加下游 `compose` 阶段（输入 `asset_manifest`，产出 `edit_decision_list`），用于验证下游守卫。
- 修改 `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - 新增 `GET/POST /api/paipiange.openmontage.project.assets?id=`（GET 支持 `artifactId`、`assetId`；POST 需 `clientRequestId` 幂等键）；返回产物、素材清单、revision、哈希、审批状态、费用/缓存统计、样片、快照；`networkUsed: false`。
  - `approveProject`/`rejectProject` 在 `stageKey === 'assets'` 且有素材阶段流水线时接入 `AssetService`；`runProject`/`retryProject`/`resumeProject` 增加素材审批下游守卫；保留既有阶段行为。
  - 错误映射：schema/质量/未知引用/provider/审批参数/费用确认类 422；阻塞/待审批/产物无效/过期/哈希不符/版本冲突 409；生成或工具失败 502；产物不存在 404；阶段/schema/工具/写入/工作区/服务不可用 503。
  - Host 运行时装配可选 `openmontageAssets` 服务及可覆盖的视觉/旁白运行器配置，默认受 OpenMontage 特性开关控制。
- 新增 `src/host/openmontage/Asset.test.ts`（7 个用例，含真实上游引擎 + 私有 bridge + 本机 SAPI 用例）；扩展 `src/host/openmontage/HostApi.e2e.test.ts`（新增 T21 Host API 集成用例并补充合成 `asset_manifest.schema.json`）。

## 真实上游结果（脱敏）

已安装真实引擎（commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`，路径 `~/.dsh/paipiange/openmontage/engines/<commit>/repo`）的 `animated-explainer` manifest 与真实 `schemas/artifacts/asset_manifest.schema.json` 被运行时读取并在真实引擎用例中校验：

- 通过私有 bridge（`../paipiange-openmontage-bridge`，不位于主仓库）调用真实本地 `diagram_gen`（Pillow）生成真实 PNG：验证 PNG 签名 `89504e470d0a1a0a`、实际尺寸/分辨率与文件 SHA-256 写入清单一致。
- 通过本机 Windows SAPI（`windows-sapi`）生成真实旁白 WAV：验证 RIFF/WAVE 头、解析真实时长、与剧本 section 预期语音时长在 ±15% 容差内、文件 SHA-256 与费用 0 记录；生成并通过审批校验，下游 `compose` 守卫生效。
- 清单 `metadata.schemaHashes.asset_manifest` 为 64 位 SHA-256；`generationMode: offline-local-tool-assets`，响应 `networkUsed: false`、`paidCalls: false`，总费用 0；未读取真实引擎 `.env`；测试使用虚构合成主题与来源，产物写入临时目录。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/Asset.test.ts --reporter=dot`：`1 file / 7 tests passed`（含真实上游 schema、真实 bridge Pillow diagram_gen 与真实 Windows SAPI 旁白用例，约 37.72s）。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts -t "asset manifests through Host API" --reporter=dot`：新增 T21 集成用例通过（`1 passed / 10 skipped`）。
- `pnpm test -- src/host/openmontage/ScenePlan.test.ts src/host/openmontage/Asset.test.ts src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`：`3 files / 27 tests passed`（约 39.54s）。
- `pnpm test -- --reporter=dot --maxWorkers=4`：退出码 0；`Test Files 113 passed | 1 skipped (114)`，`Tests 1109 passed | 2 skipped (1111)`，耗时 150.01s。
- `pnpm build`：退出码 0；类型检查、Vite 预览构建（4697 modules，dist index js 约 9,061 kB）与 tsdown 插件构建（ESM 28 files / 2341.00 kB、CJS `lib/client.js` / 10620.80 kB）完成。
- 说明：默认全并行运行全量测试时，既有与本任务无关的时序敏感用例（`MuseTaskService.test.ts`、`OpenMontageInstaller.test.ts`）各偶发一次失败，单独重跑均通过；使用 `--maxWorkers=4` 全量运行全部通过。
- 证据文件敏感词扫描：未发现用户名、本机绝对路径、真实密钥或凭证。

## 测试覆盖

- 生成与读取（`Asset.test.ts`）：schema-valid `asset_manifest` 与磁盘产物逐项对应（路径存在、文件 hash/size、PNG magic、WAV RIFF/时长、许可、provider、生成摘要、提示词三元组、费用台账、样片文件）；按最新/指定 artifact 与单 assetId 读取，未知 asset 报 `ASSET_UNKNOWN_REFERENCE`；重复生成全部命中缓存、runner 零调用、无新增费用记录、生成新 pending revision；篡改同长度文件 hash 不符与删除文件在读取/审批/下游守卫均被拒。
- 失败隔离与恢复：第二个视觉素材工具失败时保留已成功素材与旁白缓存，阶段/项目标记 failed；重试只执行失败任务并恢复 pending 清单，不重跑已成功资产。
- 审批与失效：错误 `artifactHash`/`budgetHash` 报 `APPROVAL_HASH_MISMATCH`、过期 revision 报 `REVISION_CONFLICT`；审批生成 approved-asset-manifest 新 revision、样片与旁白 sample_approved 标记、阶段 approved 与 checkpoint；重复审批被拒；输入变化（如主题）导致审批/下游 `ASSET_STALE`/`input_changed`；驳回后 draft/rejected 且不能直接重批。
- 预算与依赖：超预算报 `ASSET_QUALITY_INSUFFICIENT`；未批准分镜计划阻止生成（`ASSET_BLOCKED`/审批依赖守卫）。
- 真实工具：真实引擎 `asset_manifest.schema.json` 校验；真实 bridge `diagram_gen` 生成真实 PNG；真实 Windows SAPI 生成真实旁白 WAV 并通过时长/哈希/审批/下游守卫校验；零付费、无联网。
- Host API 集成：未认证 401；读取缺失 404 `ASSET_ARTIFACT_NOT_FOUND`；完整研究→方案→剧本→分镜审批后生成素材 201（pending、真实落盘文件与 hash/许可/费用、样片、awaiting_approval 快照）；相同 clientRequestId 幂等 `duplicate: true` 不新增产物/费用/工具调用；新幂等键重复生成命中缓存（`cachedHits = assetCount`、`generatedCount = 0`、`paidCalls: false`、无新增费用或调用、r2 落盘）；GET 最新/按素材/未知素材 422；篡改与缺文件 GET 409 `ASSET_ARTIFACT_INVALID`；审批哈希不符 409、正确审批 200 生成 approved r3 并同步样片状态、重复审批 422 `ASSET_APPROVAL_INVALID`；审批后 `compose` 运行 202；第二项目未生成素材时运行 `compose` 409 `asset_manifest_missing`；生成后驳回 200（draft、读取 rejected）并阻止 `compose`（reason `not_approved`）。

## 已知限制

- 当前生产可用生成器为本地离线工具：Windows SAPI 旁白与 bridge 本地 `diagram_gen`/`code_snippet`；远程/付费图片、视频、音乐供应商未在本机启用，本任务未调用任何付费 API（遵守需用户明确授权的约束）；音乐状态记录为 `not_requested`。
- `image_selector`/`video_selector`/`music_gen` 的本地运行器与真实远端 provider 调用留待配置真实工具后接入；当前通过合成运行器在单元/API 测试中验证同一契约与失败/费用/缓存路径。
- 样片审核通过清单级 approve/reject 完成并反映到批准 revision；逐素材/样片的交互式审核 UI 在 M3（T29/T30）接入。
- `render_runtime` 等运行时素材登记为 `deferredAssets`，实际合成与渲染在 T22/T23 完成。
- `LocalSapiAssetToolRunner` 仅支持 Windows 本地语音；非 Windows 环境明确报工具不可用，不伪造音频。真实上游/bridge/SAPI 用例在环境缺失时自动跳过。
- 未调用付费 API、未发布正式版本；未做 git commit / push。
