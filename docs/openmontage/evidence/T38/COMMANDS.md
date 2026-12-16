# T38 统一 provider 成本与素材契约 — 实施与验证记录

## 实施摘要

- 新增统一契约模块 `src/host/openmontage/ProviderContract.ts`：
  - operation ID：`buildProviderOperationId({ projectId, stageKey: 'assets', stageRevision, assetId, provider, inputHash })`，对项目/阶段/素材/provider 分段做安全编码，输入 hash 先经 `stripProviderInputSecrets` 剔除密钥类字段，稳定 JSON 哈希，不包含密钥。
  - 成本归类：`resolveProviderCost` 将费用分为 `known`、`local-zero`、`unknown`；未知价格、非有限数值、仅声明 `costStatus: 'unknown'` 或携带 `remoteJobId` 的结果归为 `unknown`，账单不记为 `$0`，`actualMinor = null`，并标记 `billingUncertain`。
  - 输出契约：`providerOutputMime`/`normalizeMimeType` 统一格式与 MIME（png/jpeg/webp/wav/mp3/mp4 等）；`validateProviderOutputContract` 校验 runner 声明的 format、MIME、SHA-256、字节数、分辨率、时长与真实落盘输出一致，不一致抛出 `ProviderContractViolation` 明确原因；许可元数据区分 `declared` / `not_declared`，缺省回退明确说明。
  - 错误契约：`resolveProviderErrorContract` 将 `billingUncertain`、`remoteJobId`、`authRevoked` 归一化；`billingUncertain` 或 `authRevoked` 一律不可自动重试，避免重复扣费与静默换供应商。
- 素材服务与成本账本强化 `src/host/openmontage/Asset.ts`：
  - 素材 operation ID 改用统一构造；缓存与清单记录 `mimeType`、`licenseStatus`、`costStatus`、`remoteJobId`。
  - runner 抛出带 `billingUncertain`/`remoteJobId` 的错误时，对应的资金预留记为 `unknown`（不记失败/零元）；成功但成本未知的远端素材记为 `unknown` 并继续产出本地清单，项目清单标识 `partial_unknown`，同时阻止后续自动重试与正式审批。
  - 生成/单镜头重生成/审批上下文前置检查未对账费用，返回 `ASSET_COST_RECONCILIATION_REQUIRED`，且在调用任何工具前拦截，避免通过重试、编辑或绕过步骤重新付费。
  - 输出契约不一致时释放/记失败（不记成功），错误信息包含“素材输出契约校验失败”和具体不一致项；auth revoked 失败不切换 provider、不记未知费用。
  - 生成调用新增本机/回环 TTS 零成本与远端 TTS 未知成本统计；缓存命中保留原 operation ID 与费用状态。
- Host TTS 契约 `src/host/openmontage/HostTtsProvider.ts`、`src/host/storybook/StorybookNarrationService.ts`：
  - `HostTtsError` 增加 `authRevoked`/`billingUncertain`；401/403 凭据拒绝标记 `authRevoked` 且不可重试；非本地网络超时/不可达标记 `billingUncertain` 且不可重试（未确认上游是否已受理）。
  - 回环/本机自定义 HTTP TTS 识别为 `local-zero`、`networkUsed: false`、许可 `declared`；远端 TTS `costStatus: 'unknown'`、许可 `not_declared`；结果补充 `mimeType: 'audio/wav'`、真实 `sha256`、`sizeBytes`。
  - 遥测超时与不可达错误码拆分（`storybook_tts_timeout` / `storybook_tts_unreachable`）。
- Muse 远端 runner 契约 `src/host/openmontage/MuseImageAssetToolRunner.ts`、`MuseVideoAssetToolRunner.ts`、`src/host/muse/MuseTaskService.ts`：
  - 图片/视频结果返回真实 `mimeType`、落盘文件 `sha256`、`sizeBytes` 与 `metadata.licenseStatus: 'not_declared'`。
  - 对 `muse_auth`、401/403 等凭据撤销映射 `authRevoked: true` 与“禁止自动重试或切换供应商”中文提示，不切换 provider。
  - 提交中断/状态未知/带远端任务 ID 的队列错误由 `MuseTaskService.decorateQueueError` 归一化为 `billingUncertain`、`remoteJobId`、不可重试；已确认的提交前拒绝错误不受影响。
- ComfyUI 与本地 runner 契约：
  - `ComfyUiAssetToolRunner.ts` 返回真实输出 `mimeType`、`sha256`、`sizeBytes` 与 `licenseStatus: 'not_declared'`，保持本地 `local-zero`。
  - `LocalSapiAssetToolRunner` 与 `BridgeAssetToolRunner` 返回真实 `format`、`mimeType`、`sha256`、`sizeBytes`，补充 `costStatus`（`local-zero` 或声明费用 `known`）、`networkUsed: false`、成本说明与许可元数据。
- 人工对账 API 与客户端：
  - `src/host/openmontage/OpenMontageApiService.ts` 新增 `reconcileProjectCost`：校验 `clientRequestId`、`expectedRevision`、非负整数 `actualMinor`、`operationId` 归属与状态（仅 `unknown`/`submitted` 可对账），幂等回放返回 `duplicate: true`；对账成功将费用置为 `reconciled` 并记录备注/远端任务 ID；当项目无剩余未对账费用且状态为 `needs_reconciliation` 时恢复为 `paused` 并写 `project.cost_reconciled` 事件。
  - `src/host/api/routes/openmontage.ts` 新增认证路由 `POST /api/paipiange.openmontage.project.cost.reconcile`；`src/client/app/hostClient/openmontage.ts` 新增 `reconcileOpenMontageCost` 与输入/结果类型。
- 测试与配置：
  - 新增 `ProviderContract.test.ts`（10 tests）；扩展 `Asset.test.ts`、`HostApi.e2e.test.ts`、`HostTtsProvider.test.ts`、`MuseImageAssetToolRunner.test.ts`、`MuseVideoAssetToolRunner.test.ts`、`ComfyUiAssetToolRunner.test.ts`。
  - 更新 `docs/openmontage/PROGRESS.md`；`IMPLEMENTATION.md` 仅将 T38 复选框 `[ ]` 改为 `[x]`。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- 聚焦测试：
  - `pnpm exec vitest run src/host/openmontage/ProviderContract.test.ts`：1 file / 10 tests passed，退出码 0。
  - `pnpm exec vitest run src/host/openmontage/MuseImageAssetToolRunner.test.ts src/host/openmontage/MuseVideoAssetToolRunner.test.ts src/host/openmontage/ComfyUiAssetToolRunner.test.ts`：3 files / 26 tests passed，退出码 0（MuseImage 7、MuseVideo 8、ComfyUI 11）。
  - `pnpm exec vitest run src/host/openmontage/Asset.test.ts`：17 tests passed（含新增 billing-uncertain、auth revoked、输出契约不一致用例），退出码 0。
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "reconciles unknown and submitted costs"`：1 passed（16 skipped），退出码 0。
- 回归测试：
  - `pnpm exec vitest run src/host/openmontage`：32 files passed / 1 skipped，289 tests passed / 1 skipped（skip 为既有 `OpenMontageInstaller.resume.runner.test.ts` 人工环境用例）；并行重负载下 vitest 报 2 次 `Timeout calling "onTaskUpdate"` worker 通信告警，未导致用例失败。
  - `pnpm exec vitest run src/host/muse src/host/comicgen src/host/imagegen src/host/storybook`：14 files / 170 tests passed，退出码 0。
  - 稳定复跑：`pnpm exec vitest run src/host/openmontage src/host/muse src/host/comicgen src/host/imagegen src/host/storybook --maxWorkers 2 --retry 0 --reporter=dot`：46 files passed / 1 skipped，459 tests passed / 1 skipped，耗时 572.65s，退出码 0；期间出现 1 次既有 vitest worker 通信 `Timeout calling "onTaskUpdate"` 告警，全部用例通过，无用例失败。
- 真实本机 P0 provider 验收（零付费）：
  - `pnpm exec vitest run src/host/openmontage/Asset.test.ts -t "generates a real local asset manifest"`：1 passed（16 skipped），耗时 31.3s，退出码 0。
  - 验收内容：在 Windows 本机使用固定 commit 的真实 OpenMontage bridge 生成真实 Pillow 流程图 PNG，并用本机 Windows SAPI（`LocalSapiAssetToolRunner` / `System.Speech`）合成真实 RIFF/WAV 旁白；真实资产进入 `asset_manifest`。
  - 断言结果：schema 有效；真实 PNG 魔数 `89504e470d0a1a0a`、宽高 > 100×50；旁白文件头 `RIFF`、`duration_seconds > 0.2`、narration sample 为真实 RIFF；`metadata.assetHashes[].sha256` 为 64 位十六进制；`networkUsed=false`、`paidCalls=false`、`totalCostUsd=0`；真实输出通过统一输出契约校验（format/MIME/hash/size/duration/许可元数据）。
  - 额外真实本机 TTS 验证：`StorybookP2.test.ts` 中真实 Windows SAPI zh-CN 与 en-US 离线 WAV 合成通过（随 `src/host/storybook` 14-file 回归套件通过）。
  - 未调用任何付费 API，未发起远端生成任务；未使用任何真实远端凭据或密钥。
- `pnpm build`：退出码 0（Vite 构建成功，tsdown ESM 28 files、`lib/client.js`）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物一致：
  - `lib/index.js` SHA-256：`774ca56c1c40f64bf499d1eb504bd125d34cfe07984c1a27c40bc7c39afa5d8b`
  - `lib/client.js` SHA-256：`6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`
- 重启 dsh：`scripts/restart-dsh.ps1` 通过桌面快捷方式未在 40s 内拉起（报告 warning）；随后按快捷方式目标 `D:\software\dsh\DeepSeek Harness.exe` 与工作目录 `D:\software\dsh` 直接启动成功，确认 5 个 dsh 进程运行中。

## 费用与远端任务记录

- T38 测试全部使用本地回环 mock HTTP 服务（Muse 图片/视频/ComfyUI/TTS 协议故障注入）与本机真实零费用 provider（OpenMontage bridge + Windows SAPI + FFmpeg/ffprobe）；未调用付费 API，无远端生成任务。
- 未知成本/网络中断/凭据撤销用例均验证零重复 POST、零重复扣费请求；人工对账接口验证幂等与越权/非法输入拒绝。

## 已知限制与后续事项

- 人工对账 API 当前为费用状态恢复的最小闭环（对账 + 项目状态恢复 + 事件），前端专门的对账操作界面留待后续 UI 任务。
- 远端 Muse 视频/图像真实付费 provider 的网络中断与鉴权撤销由本地协议级 mock 服务覆盖；未在 T38 发起付费真实生成。真实本机 P0 provider（本地桥接图片 + SAPI 旁白）已完成真实验证。
- T39（统一作品导入契约）是下一可执行任务。
