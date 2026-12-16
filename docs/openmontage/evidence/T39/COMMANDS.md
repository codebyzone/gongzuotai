# T39 统一作品导入契约 — 实施与验证记录

## 实施摘要

- 共享契约 `src/shared/openmontage/import.ts`：
  - 定义 `sourceType`（`gzh`/`comic`/`storybook`/`hotspot`/`github`）、`sourceId`、`sourceRevision`、来源状态（`available`/`deleted`）、导入保留策略（`retain_snapshot`/`require_source`）、素材引用、文本快照、许可快照、导入摘要与详情、客户端导入/来源状态同步输入输出类型。
- 规范化与视图 `src/host/openmontage/ProjectImport.ts`：
  - `normalizeProjectImportSource` 严格校验字段白名单、长度、时间、语言、素材 ref 唯一性、SHA-256、非负字节数、许可状态与声明；规范化 MIME/摘要大小写与缺省许可 `not_declared`。
  - `snapshotHash` 使用稳定键排序 JSON 的 SHA-256，仅覆盖来源类型/ID/版本/标题/抓取时间/文本/素材/许可，不包含来源状态；文本、素材或版本变化会得到新 hash。
  - `buildProjectImportSummary`/`buildProjectImportDetail` 计算来源引用状态与缺失素材引用，输出中文警告（来源删除保留合法快照、许可未声明、素材引用缺失），完整快照详情 `paidCalls: false`。
  - `redactImportStrings` 递归脱敏文本但**不截断**长正文，供导入详情接口返回完整快照。
- SQLite 迁移 v25 `src/host/storage/migrations.ts`：
  - 新增 `video_project_import_snapshots`（来源/版本/hash 唯一、JSON 有效性与状态检查、`source_status` 可同步）及不可变触发器 `video_project_import_snapshots_immutable`（禁止更新内容/正文/素材/许可/来源标识列，只允许更新来源状态与 `updated_at`）。
  - 新增 `video_project_imports`（项目绑定、保留策略、按来源递增且唯一的 `import_version`，项目删除级联）。
- 仓库层 `src/host/storage/videoProjectRepository.ts`：
  - 新增 `ensureImportSnapshot`（同 hash 复用快照并同步来源状态）、`createProjectImportLink`（计算下一个导入版本）、`getProjectImport`、`findLatestProjectImport`、`setImportSourceStatus`、`assetReferenceAvailability`（基于素材软删除状态）。
- Host API `src/host/openmontage/OpenMontageApiService.ts`：
  - 新增 `importProject`：仅创建 `draft` 项目，写入 `source_type/source_id/source_revision` 与导入关联；不创建 stage/artifact/cost/run/任务，不自动生成、不自动扣费，响应与 `project.created` 事件显式携带 `paidCalls: false`。
  - 幂等：scope `project.import` + `clientRequestId`（或 `Idempotency-Key`）；同 key 同载荷重放返回 `duplicate: true` 同一项目；同 key 不同载荷返回 409 `IDEMPOTENCY_CONFLICT`。
  - 版本：同来源同版本已导入且未声明 `newVersion: true` 返回 409 `IMPORT_VERSION_EXISTS`（附既有项目与导入版本）；显式 `newVersion: true` 或新 `source.revision` 创建新项目与新版本，既有项目正文/快照/标题/设置不被覆盖。
  - 删除策略：`retain_snapshot` 在来源已删除时仍允许导入并保留不完整快照与警告；`require_source` 拒绝已删除来源并返回 409 `SOURCE_REFERENCE_MISSING`。
  - 新增 `getProjectImport`（非导入项目返回 404 `PROJECT_IMPORT_NOT_FOUND`，详情返回完整正文与许可快照）；新增 `syncImportSourceStatus` 同步来源可用/删除状态并保留快照；`buildOpenMontageSnapshot` 对导入项目附加 `import` 摘要（普通项目不变）。
- 路由与客户端：
  - `src/host/api/routes/openmontage.ts` 新增认证路由 `GET/POST /api/paipiange.openmontage.project.import` 与 `POST /api/paipiange.openmontage.import.source-status`。
  - `src/client/app/hostClient/openmontage.ts` 新增 `importOpenMontageProject`、`getOpenMontageProjectImport`、`syncOpenMontageImportSourceStatus` 与对应类型；`OpenMontageSnapshot` 可选 `import` 摘要。当前尚无 T40+ 工坊 UI 调用，客户端封装待后续工坊入口接入时使用。
- 测试与文档：
  - 新增 `src/host/openmontage/ProjectImport.test.ts`（6 tests）；扩展 `src/host/openmontage/HostApi.e2e.test.ts` 新增 T39 端到端验收用例。
  - 新增 `docs/openmontage/evidence/T39/COMMANDS.md`；更新 `docs/openmontage/PROGRESS.md`；`IMPLEMENTATION.md` 仅将 T39 复选框 `[ ]` 改为 `[x]`。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- 聚焦契约定标测试：
  - `pnpm exec vitest run src/host/openmontage/ProjectImport.test.ts`：1 file / 6 tests passed，退出码 0。
  - 覆盖：规范化与稳定 hash（键序无关、来源状态不影响 hash、版本/正文变化影响 hash）、缺省许可与状态、非法类型/版本/字段/素材/许可拒绝、可用摘要与素材引用状态、删除来源与缺失素材警告且保留正文、长正文脱敏不截断。
- Host API 端到端验收：
  - `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "imports sources with immutable snapshots"`：1 passed，退出码 0。
  - 覆盖：同来源同幂等 key 只创建一次且重放 `duplicate: true`；同 key 不同载荷 409 `IDEMPOTENCY_CONFLICT`；同来源同版本不同 key 409 `IMPORT_VERSION_EXISTS`；`newVersion: true` 显式创建新版本与项目且旧项目 revision/标题/阶段不变；新 `source.revision` 创建新快照/新项目且旧详情正文与许可快照不变；导入项目仅 `draft`，`stages/artifacts/costs/runs/approvals` 为空、`activeRun=null`、`paidCalls=false`；非法 source 类型/版本/空正文/未知字段与敏感字段 422；非导入项目详情 404 `PROJECT_IMPORT_NOT_FOUND`；来源状态同步删除后原项目快照仍保留且出现删除警告、详情正文与许可不变，幂等回放 `duplicate: true`；`require_source` 拒绝已删除来源 409 `SOURCE_REFERENCE_MISSING`；`retain_snapshot` 允许已删除来源并保留快照与警告；素材软删除后 `missingAssetCount=1`、警告包含 `素材引用缺失：cover`、详情素材引用状态 `missing` 与 `snapshot_only` 且正文/许可仍完整返回。
- 回归测试（含 T39 新增用例）：
  - `pnpm exec vitest run src/host/openmontage/ProjectImport.test.ts src/host/openmontage/HostApi.e2e.test.ts src/host/storage/videoProjectRepository.test.ts src/host/storage/storage.test.ts`：4 files / 45 tests passed，退出码 0（HostApi 18 tests 全通过，耗时约 114s）。
- `pnpm build`：退出码 0（Vite 预览构建成功；tsdown ESM 28 files、`lib/client.js`）。
- 实机部署：
  - 部署前关闭本机 dsh 进程（确认 0 个），执行 `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过。
  - 本地与部署产物 SHA-256 一致：
    - `lib/index.js`：`44505c36927f99417a0ebae21673a09da72f881e41b71185032829fc1b9cc335`
    - `lib/client.js`：`6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`
  - 部署产物 `lib/index.js` 包含 T39 迁移/错误码字符串（`IMPORT_VERSION_EXISTS`、`video_project_import_snapshots`）。
  - `scripts/restart-dsh.ps1` 快捷方式未在 40s 内拉起，随后按主程序路径与工作目录直接启动成功，复查 5 个 dsh 进程运行中。
  - 部署脚本已将本地 better-sqlite3 恢复为 Node ABI；本记录中的 `pnpm build` 与测试均在部署前完成，部署后未再改动源码。

## 费用与远端任务记录

- T39 验收全程为本地 SQLite、本地回环 HTTP 路由与合成 PNG 素材，未调用任何付费 API、未向远端模型发起请求、未创建远端任务。
- 导入流程显式不自动生成、不自动扣费：响应、导入摘要与事件均带 `paidCalls: false`，导入项目零阶段/零产物/零费用/零运行记录。

## 已知限制与后续事项

- 当前 `sourceType` 支持后续工坊类型枚举（`gzh`/`comic`/`storybook`/`hotspot`/`github`），但各工坊的一键导入入口与 UI 在 T40–T44 实现。
- 素材引用可用性基于工作台素材库软删除状态；跨库或仅快照保存的素材以 `snapshot_only` 明确标记。
- 来源状态同步当前由调用方（后续工坊或同步任务）通过 Host 路由触发，未做后台自动轮询来源删除。
- 客户端封装已导出但尚未接入 UI；`lib/client.js` 因当前无 UI 引用会经打包树摇省略这些未使用导出，后续 UI 接入后自动打进客户端包。
- 下一可执行任务：T40（公众号文章一键转视频）。
- 未做 git push，未发布正式版本。
