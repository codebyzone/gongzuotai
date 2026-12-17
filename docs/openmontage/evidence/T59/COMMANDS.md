# T59｜性能、可观测性与商业化预留 — 验收记录

## 实现范围

- 可观测性协议：新增 `src/shared/openmontage/observability.ts`，定义资源策略（默认可用磁盘 ≥ 256 MB、可用内存 ≥ 64 MB、磁盘扫描 20,000 项、事件扫描 5,000 条，可通过 `PAIPIANGE_OPENMONTAGE_MIN_FREE_DISK_MB` / `PAIPIANGE_OPENMONTAGE_MIN_FREE_MEMORY_MB` / `PAIPIANGE_OPENMONTAGE_MAX_DISK_SCAN_ENTRIES` 覆盖）、诊断响应结构、商用预留结构与错误码类型。
- 本地诊断与资源保护：新增 `src/host/openmontage/OpenMontageObservability.ts`：
  - `OpenMontageResourceGuard` 使用真实 `statfs` / 系统空闲内存探测，生成磁盘/内存阈值问题（`DISK_LOW` / `MEMORY_LOW` 为阻断，`PROBE_FAILED` 降级为非阻断），`assertAvailable` 抛出脱敏 `OpenMontageResourceError`（`INSUFFICIENT_RESOURCES`，含操作名、读数、阈值、`paidCalls: false`、`remoteCalls: 0`，不含绝对路径）。
  - `OpenMontageDiagnosticsService` 聚合真实环境、资源读数、阶段生成耗时/排队/最近阶段、素材与渲染缓存命中、磁盘占用与渲染输出、Agent 与本地文字适配器 token、费用/预算摘要、重操作耗时与资源中止记录、遥测声明（全部为禁用/零）、商业化预留（本地可选批量、配额预留未启用、远程 Worker 预留未启用且不强制云化）、隐私与扫描上限。
  - 事件与磁盘扫描均有上界，超出时标记截断，不阻塞 Host；存储扫描不跟随符号链接。
- 阶段队列：修改 `src/host/openmontage/OpenMontageStageQueue.ts`：
  - 阶段启动前检查资源，不足时在获取 run 之前中止阶段，记录 `INSUFFICIENT_RESOURCES` 失败、`performance.resource_blocked` 事件、项目失败状态，并以不可重试失败结果返回，不消耗模型/供应商调用。
  - 在阶段事件与任务结果中记录真实 `queueWaitMs`、`durationMs` 与 Agent token 用量。
- Host API 与运行时：修改 `src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`、`src/host/openmontage/OpenMontageApiService.ts`、`src/host/openmontage/OpenMontageLlmAdapter.ts`：
  - 重操作 POST 路由统一经过资源保护；资源不足返回 507 `INSUFFICIENT_RESOURCES`，并尽力记录资源中止事件。
  - 记录重操作真实耗时、成功/失败、缓存复用与阻塞次数。
  - 新增 `GET /api/paipiange.openmontage.diagnostics`（可选 `projectId`），返回经既有输出脱敏器处理的本地诊断；`privacy` 字段命名为 `sensitiveValuesRedacted`，避免被密钥键名脱敏规则误改。
  - Host 健康检查路由 `/api/paipiange.health` 不经过重操作资源保护；资源探测挂起期间健康检查与 Host 事件循环保持响应。
- 客户端与 UI：修改 `src/client/app/hostClient/openmontage.ts`、`src/client/app/videoStudio/projectReviewModel.ts`、`src/client/app/videoStudio/VideoStudioPage.tsx`，新增 `ObservabilityPanel.tsx`、`observabilityPanelModel.ts`、`observability.css`：
  - 在费用面板下方展示本地诊断：状态卡、资源阈值与问题、阶段耗时/排队表、缓存与费用、Token、操作耗时与资源中止、磁盘占用、商业化预留、真实环境与隐私说明；支持刷新与复制脱敏摘要。
  - 新增 `INSUFFICIENT_RESOURCES`、`OBSERVABILITY_UNAVAILABLE`、`PROJECT_NOT_FOUND` 中文错误解释。
  - 样式限定 `.pa-root` 命名空间，暖棕金主题，44px 主按钮、可见焦点、容器查询响应式表格转卡片、`prefers-reduced-motion` 禁用过渡。
- 测试与证据：
  - 新增 `src/host/openmontage/OpenMontageObservability.test.ts`（5 tests）。
  - 修改 `src/host/openmontage/OpenMontageStageQueue.test.ts`（新增 2 tests，共 23）。
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`（新增 1 个端到端测试）。
  - 新增 `src/client/app/videoStudio/observabilityPanelUi.test.tsx`（3 tests）。
  - 新增 `docs/openmontage/evidence/T59/verify_observability_t59.real.ts`、`vitest.real.config.ts`、`benchmark-report.json`、`ui-report.json`。

## 真实基准与诊断（本机 Windows x64）

- 命令：`pnpm exec vitest run --config docs/openmontage/evidence/T59/vitest.real.config.ts --retry 0 --reporter=dot`
- 结果：1 file / 1 test passed；脱敏报告 `docs/openmontage/evidence/T59/benchmark-report.json`。
- 真实环境（诊断读数）：win32 x64、Node v24.16.0、20 CPU、总内存 32,598 MB、空闲内存 18,148 MB、系统运行时间 52,781 s、FFmpeg 7.1-full_build；诊断资源策略磁盘 ≥ 256 MB / 内存 ≥ 64 MB；实际磁盘空闲 7,217 MB / 总量 265,198 MB（资源充足）。
- 真实任务参数：本地 FFmpeg 合成 1280×720、24 fps、2 s、`libx264` / `ultrafast` / `yuv420p`、AAC 64k，输入为 `lavfi testsrc2 + sine 440Hz`。
- 真实测量：耗时 117 ms，输出 1,599,529 bytes，SHA-256 `bac6c4343a1d5aa69ddb0a8c6d4c2e1ad3d2848ba9701052f7ce8fa2d273f031`；ffprobe 校验为 h264 / aac、1280×720、`24/1`、2 s，大小与写入文件一致；诊断记录该操作 1 次成功、平均/最长 117 ms、渲染输出 1 个共 1,599,529 bytes，存储扫描 exports 根 1 个文件 1,599,529 bytes。
- 无默认遥测：真实诊断返回 `externalTransmission: false`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`；隐私字段 `redacted: true`、`containsAbsolutePaths: false`、`sensitiveValuesRedacted: true`；报告序列化中不含临时根路径、项目标题或输出文件名。
- 资源不足中止：同一存储使用真实磁盘探测、将策略磁盘阈值设为 1,000,000,000 MB 后，真实空闲 7,216 MB 触发 `INSUFFICIENT_RESOURCES`，阻断问题 `DISK_LOW`，`paidCalls: false`、`remoteCalls: 0`，错误详情不含本机路径。
- 商业化预留：诊断确认本地可选批量 `available_local`、配额预留 `reserved` 未启用、远程 Worker `reserved` 禁用且 `forcedCloud: false` / `networkUsed: false`。

## 资源中止与 Host 响应性端到端验证

- 命令：`pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "exposes sanitized local diagnostics" --reporter=dot`
- 结果：1 passed | 19 skipped（仅执行新增诊断测试）。
- 覆盖行为：真实临时 SQLite 仓库 + Host HTTP 服务；资源探测 Promise 挂起时调用 `/api/paipiange.health` 仍返回 200 `{ok: true, schema: 'v1'}`；探测返回低磁盘后重操作 POST 返回 507 `INSUFFICIENT_RESOURCES`（详情含操作名、`paidCalls: false`、`remoteCalls: 0`、`DISK_LOW`，不含临时根路径/用户目录）；随后 `GET .openmontage.diagnostics` 返回 200、`version: '1.0'`、项目范围脱敏诊断、遥测全禁用、资源阈值与中止记录、操作阻塞计数 1、商业化预留与隐私字段；全局诊断与缺失项目 404、未授权请求 401 均符合预期。

## 聚焦自动化测试与构建

- 聚焦测试：`pnpm exec vitest run src/host/openmontage/OpenMontageObservability.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts src/client/app/videoStudio/observabilityPanelUi.test.tsx --reporter=dot`
  - 结果：3 files / 31 tests passed（资源策略与诊断 5、阶段队列排队/耗时/token/中止 23、UI 渲染与错误解释 3）。
- 类型检查：`pnpm typecheck` 退出码 0。
- 构建：`pnpm build` 退出码 0（仅既有 chunk 体积警告）；`lib/client.js` 12,593.88 kB、`lib/index.js` 4,063.12 kB、`lib/index.d.ts` 202.91 kB。
- SBOM：`pnpm sbom:check` PASS（255 个 npm 生产包 + 12 个审计外部/内嵌组件 = 267）。
- 界面布局检查（真实组件 SSR 输出 + `observability.css`，Windows Edge 无头模式 1280×774 / 390×844 / 减少动画；脱敏报告 `docs/openmontage/evidence/T59/ui-report.json`）：
  - 1280×774：无横向溢出，状态卡 4 列，主按钮高度 44px（126×44、101×44），表格无横向溢出；
  - 390×844：无横向溢出，状态卡折叠为 1 列，按钮宽度 295px、高度 44px，表格转卡片无横向溢出；
  - `prefers-reduced-motion: reduce`：按钮过渡 `0s`（正常模式 `0.14s`）；
  - `data-external-transmission="false"` 遥测横幅可见；标题「性能、资源与本地诊断」渲染。
- 全量离线回归：`PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot` 退出码 0；Test Files `213 passed | 1 skipped (214)`，Tests `1611 passed | 2 skipped (1613)`，耗时 389.22s；无失败；跳过项与既有基线一致（既有 1 跳过文件 / 2 跳过测试）。

## 全量离线回归

- 命令：`PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot`
- 结果：退出码 0；213 files passed / 1 skipped（214）；1611 tests passed / 2 skipped（1613）；耗时 389.22s。
- 说明：相对 T58 基线（211 files / 1600 tests）新增 T59 的 2 个测试文件与 11 个测试（可观测性 5、StageQueue 新增 2、HostApi e2e 新增 1、UI 新增 3），无回归失败。

## 费用与隐私说明

- 全程未调用付费 API、未使用真实密钥、未联网生成、未发布 npm、未 push/tag。
- 基准与诊断证据均由真实本地 FFmpeg/FFprobe、临时 SQLite、真实系统资源探测产生；报告已去除本机绝对路径、用户名、项目正文与文件名。
