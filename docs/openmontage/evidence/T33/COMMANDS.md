# T33 Muse2API 图像 provider — 实施与验证记录

## 实施摘要

- 能力探测与 provider 发现：
  - 新增 `src/host/openmontage/MuseImageCapabilityProbe.ts`：复用运行期设置中的已启用 Muse2API 后端配置，按 `createdAt`/`id` 顺序选择图片后端；通过不计费的 `GET /models` 核验已配置图片模型或探测建议图片模型（`muse-image`），仅在后端启用图片能力且模型可用时覆盖 `image_selector` 为 `muse2api:<backendId>`，runtime 为 `host-muse-gateway`；失败、未配置、禁用或不支持图片时保留上游基础快照，不写入密钥。
  - 修改 `src/host/index.ts`：默认 OpenMontage 能力探测包装为 `MuseImageCapabilityProbe(LocalSapiCapabilityProbe(UpstreamCapabilityProbe(engine)))`；默认素材运行器组合中始终加入 `MuseImageAssetToolRunner`，保留既有 SAPI 旁白运行器与可选 bridge。
- 图片生成与项目素材映射：
  - 新增 `src/host/openmontage/MuseImageAssetToolRunner.ts`：只接受 `image_selector` 与 `muse2api:<backendId>` provider；复用 `MuseTaskService.runImageItem` 的持久化任务、幂等键、并发闸门、轮询、下载与素材库保存；本地任务 ID 由项目/资产/工具/provider/端点指纹/模型/提示词/尺寸/targetResolution 计算 SHA-256，支持缓存复用；透传 `openmontage`、`muse2api`、`image_selector` 标签与来源字段（项目、修订、`asset:<assetId>`）；把 Muse 保存的 WebP/JPEG/PNG 统一映射为项目 PNG，记录阶段轨迹、源/输出分辨率、远端任务 ID、耗时、未知费用状态；错误经 `redactBridgeText` 脱敏并保留可重试语义。
  - 修改 `src/host/openmontage/AssetTools.ts`：新增 `writeMappedPng` 及 PNG 读取/画布归一化能力，支持将 Muse 返回的 WebP/JPEG 转码为 PNG，并在目标分辨率不同时按画布适配输出。
  - 修改 `src/host/muse/MuseTaskService.ts`：`runImageItem` 支持素材标签与来源元数据；保存检查点复用返回 `reused: true` 与耗时，图片写入素材库时持久化标签和来源。
  - 修改 `src/host/openmontage/Asset.ts`：素材清单记录 `networkUsed`、`paidCalls`、`costStatus: partial_unknown`、`unknownCostAssetIds` 与 `assetDetails[id].runnerMetadata`；回放命中缓存计入 `cachedHits`/`generatedCount`；审批保留未知费用与来源元数据，并在生成、重新生成、读取、失败事件中透传网络/付费标记。
  - 修改 `src/host/openmontage/Proposal.ts`：方案报价阶段识别 Muse2API provider，将费用状态标记为未知并注明不得视为 `$0`，不虚构价格。
- 测试与夹具：
  - 新增 `src/host/openmontage/MuseImageCapabilityProbe.test.ts`：覆盖发现成功、仅计费外 `/models`、已配置/建议/无图片模型、发现失败/禁用回退、过滤 `image_selector` 跳过发现、后端顺序与密钥不泄露。
  - 新增 `src/host/openmontage/MuseImageAssetToolRunner.test.ts`：用本机临时 HTTP 模拟服务验证图片任务提交/轮询/下载、幂等头、缓存复用零 HTTP、模型自动发现、非法 provider/空提示词/禁用能力拒绝、凭据脱敏、FFmpeg 画布适配。
  - 修改 `src/host/openmontage/Asset.fixtures.ts`、`Asset.test.ts`、`Proposal.test.ts`：覆盖 Muse 未知费用与网络/付费元数据、审批保留及方案报价分支。
- 文档：
  - 新增 `docs/openmontage/evidence/T33/COMMANDS.md`
  - 修改 `docs/openmontage/PROGRESS.md`：更新总览并追加 T33
  - 修改 `IMPLEMENTATION.md`：仅将 T33 复选框 `[ ]` 改为 `[x]`

## 真实 Muse2API 验收（脱敏）

- 验收方式：使用本机已授权的本地 Muse2API 服务与运行期库中已启用图片能力的后端（标识 `backend-10`，模型 `muse-image`，并发 1），复制运行期 SQLite 到临时验收目录，通过真实 OpenMontage 引擎能力探测与真实服务链（研究→方案→剧本→分镜→素材→审批）执行；不写入仓库密钥，验收结束删除临时目录，运行期数据库未修改。
- 能力探测：真实探测结果包含 `image_selector: muse2api:backend-10`、`tts_selector: windows-sapi`，以及 `audio_mixer`/`video_compose`/`video_stitch`/`render_runtime`/`hyperframes_compose` 等真实能力；仅调用不计费 `GET /models`。
- 真实生成（通过 `AssetService.generate` 调用 `MuseImageAssetToolRunner`）：
  - provider：`muse2api:backend-10`
  - model：`muse-image`
  - 远端任务：`task_472063aa1eb744ba9ab4`
  - 阶段轨迹：`submitting(0ms) → submitted(8ms) → polling(8ms) → downloading(24118ms) → saved(24131ms)`
  - 图片生成耗时：`24131ms`；素材阶段总耗时：`62081ms`
  - 源分辨率/输出分辨率：`720x1280`（未触发画布适配）
  - 输出：`assets/images/image-scene-1-1.png`，`2,122,549` 字节，SHA-256 `8ae689d6630364aca68cb2d31cbee4c6b5cb2c52de10480169eb43a02871c14b`，通过真实上游 `asset_manifest.schema.json`（schema SHA-256 前缀 `61d54b22d18f`）校验
  - 素材库回存：生成 1 个真实图片素材，来源类型 `openmontage`，项目/修订/交付物引用 `asset:image-scene-1-1`，标签包含 `openmontage`、`muse2api`、`image_selector`；原始素材库格式 `image/webp`，`819,166` 字节，SHA-256 `5d360af1c99b994920b9836a7413f6959bfad3681b8d8528bf2cc257495e4de0`，经校验可读取，清单中不含任何后端密钥
  - 费用记录：`cost_usd=0` 仅表示本地记账金额；`runnerMetadata.costStatus=unknown`、清单 `costStatus=partial_unknown`、`unknownCostAssetIds=["image-scene-1-1"]`、`networkUsed=true`、`paidCalls=true`，注明 Muse2API 当前协议未返回价格/用量，真实费用未知、不得视为 `$0`
  - 其他素材：5 项本机 Windows SAPI 旁白（`tts_selector`），4 项 `render_runtime`/`hyperframes` 占位延时素材；`narrationCount=5`、`deferredCount=4`
- 缓存回放与审批：
  - 再次通过 `AssetService.generate` 回放同一项目：`replayElapsedMs=31974ms`，`cachedHits=6`、`generatedCount=0`，远端任务表数量保持 `5`（基线 4 + 本次 1，回放不新增），图片明细 `cached=true` 且 `runnerMetadata` 复用原远端任务 ID 与未知费用状态
  - 批准素材清单：生成修订 `r3`（审批产物哈希前缀 `b3327972c7c4`），审批结果与回读均保持 `networkUsed=true`、`paidCalls=true`、`costStatus=partial_unknown`、`unknownCostAssetIds` 与原 runner 元数据；项目最终 `revision=11`
- 费用与额度说明：验收期间共发生 5 次真实 Muse 图片生成请求（前 4 次因验收脚本自身断言缺陷在生成成功后失败，均单并发；第 5 次完整通过），每次均使用相同虚构提示词；回放零新增远端请求。真实费用服务未返回，状态按未知记录。
- 清理与恢复：临时验收目录与 SQLite 副本已删除；运行期数据库核验仍为 5 个既有项目、130 项素材、4 条既有 Muse 任务记录，`integrity_check=ok`、`user_version=24`。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `npx vitest run src/host/openmontage/MuseImageCapabilityProbe.test.ts src/host/openmontage/MuseImageAssetToolRunner.test.ts src/host/openmontage/Asset.test.ts src/host/openmontage/Proposal.test.ts --maxWorkers 4 --retry 0 --reporter=dot`：4 files / 33 tests passed，退出码 0。
- 真实 Muse2API 验收（临时验收测试，运行后已删除，不对应仓库固定测试文件）：`1 passed`，耗时 291.76s，退出码 0；上方“真实 Muse2API 验收”记录关键脱敏输出。
- `pnpm build`：退出码 0；Vite 与 tsdown 构建成功（ESM 28 files、`lib/client.js`）。
- `bash scripts/deploy.sh`（T33 实现完成后、真实验收前执行）：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 重编译与插件 0.5.3 自校验通过。

## 费用与远端任务记录

- 真实远端任务：5 次真实 Muse2API 图片生成请求（单并发），最后一次任务 ID `task_472063aa1eb744ba9ab4`；回放与审批零新增远端任务。
- 真实费用：Muse2API 协议未返回真实费用/用量，按未知状态记录，未声明为 `$0`。
- 未做 git commit / push，未发布正式版本。

## 已知限制与后续事项

- Muse2API 图片协议当前不返回费用/用量，无法计算真实花费；已在 runner 元数据、清单与方案报价中标记 `unknown`/`partial_unknown` 并禁止视为 `$0`。
- 真实验收期间前 4 次失败均来自临时验收脚本断言（延时素材校验、库文件大小/格式与基线任务计数假设），产品代码在真实验收中未出现对应失败；已修正脚本并完成最终通过记录。
- 本次真实生成图片为 WebP 素材库原件映射为 PNG 项目输出；原始 WebP 保留在素材库，PNG 用于 OpenMontage manifest 与后续合成。
- T34（Muse2API 视频异步 provider）及后续 M4 任务尚未开始。
