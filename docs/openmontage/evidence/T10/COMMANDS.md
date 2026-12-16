# T10 验证记录 — SQLite 迁移与 Repository

- 日期：2026-12-15
- 状态：PASS
- 说明：本文件只记录脱敏后的命令、结果与占位符；不包含本机用户名绝对路径、API Key 或供应商凭证。

## 实现摘要

- 修改 `src/host/storage/migrations.ts`：
  - 在现有最新迁移 v21 之后追加 v22 `openmontage-video-studio-v1`，不删除、不重建任何既有表；全部新表/索引/触发器使用 `IF NOT EXISTS`，兼容旧库与已含同名对象的重放场景。
  - 新增 8 张表：`video_projects`、`video_project_stages`、`video_project_artifacts`、`video_project_approvals`、`video_project_events`、`video_project_costs`、`video_engine_configs`、`video_project_runs`。
  - 约束与索引：项目/阶段/运行/费用状态 CHECK；JSON 字段 `json_valid`；外键级联（项目删除级联阶段/产物/审批/事件/费用/运行，任务与素材 `ON DELETE SET NULL`）；项目 `(status, updated_at)`、阶段 `(project_id, status)`、事件 `(project_id, seq)`、费用 `(project_id, status)`、运行 `(project_id, status)` 索引；部分唯一索引 `idx_video_project_runs_single_active` 保证同一项目仅一个 `active` run；审批 UPDATE 触发器 `video_project_approvals_no_update` 强制 append-only。
  - `migrateDatabase(db, targetVersion?)` 增加可选目标版本（默认仍为 `latestSchemaVersion`，生产调用不变），供测试构造真实 v9/v21 旧库 fixture；迁移失败时整段事务回滚，`user_version` 不变。
- 新增 `src/host/storage/videoProjectRepository.ts`：
  - 项目 CRUD：创建/读取/列表/更新/归档/删除；`expectedRevision` 乐观锁冲突返回 `REVISION_CONFLICT`；运行中或存在 active run 的项目拒绝删除。
  - 阶段：`ensureStage`、`getStage/listStages`、`transitionStage` 支持预期来源状态、任务/检查点/错误更新、attempt 递增，并可在同一事务追加事件（事件失败则阶段回滚）。
  - 运行：`acquireRun` 单项目单 active lease（自动将过期 lease 标记 expired 后分配新 run）、`renewRunLease` 所有权/过期校验、`completeRun` 终态更新、`expireStaleRuns`。
  - 审批：`recordApproval` 同一事务插入 append-only 审批、更新阶段与项目状态/修订号并追加事件；支持 `expectedProjectRevision` 校验；批准→阶段 approved + 项目 queued，拒绝→阶段 pending + 项目 draft。
  - 费用：`reserveCost`（operation_id 唯一防重复预留并写 `cost.reserved` 事件）、`markCostSubmitted`、`settleCost`（终态需 `actualMinor`，终态不可再次结算，写入 `cost.<status>` 事件）。
  - 事件：`appendEvent` 同事务按项目生成单调递增 seq；`listEvents` 支持 `afterSeq` 游标；事务使用 `immediate` 写锁。
  - 产物：相对路径规范化与越界/遍历拒绝、SHA-256 校验、重复约束、元数据 JSON 校验；引擎配置 upsert；项目/引擎设置递归拒绝秘密样式键名（apiKey/accessToken/secret/password/credential 等）。
- 新增 `src/host/storage/videoProjectRepository.test.ts`（11 个测试）。

## 定向测试

```bash
pnpm exec vitest run src/host/storage/videoProjectRepository.test.ts --reporter=dot
# Test Files 1 passed (1)
# Tests 11 passed (11)

pnpm exec vitest run src/host/storage/storage.test.ts src/host/storage/videoProjectRepository.test.ts --reporter=dot
# Test Files 2 passed (2)
# Tests 21 passed (21)
```

覆盖验收：

1. 空库迁移到最新版本（v22），校验 8 张表、全部索引、审批触发器、`foreign_key_check` 与 `integrity_check`。
2. 通过迁移定义构造真实 v9 fixture（含 creations/assets/tasks/templates/storybooks 旧数据）升级到最新：旧表未丢失、旧数据逐项一致、新表/索引存在、自动生成 `pre-migration-v9-*` 备份。
3. 构造真实 v21 fixture（含 app_settings/inspiration_saves/hotspot_favorites 旧数据）升级到最新：旧数据完整、生成 `pre-migration-v21-*` 备份；连续重复执行迁移无变化且数据保留。
4. 迁移失败回滚：在 v21 fixture 预置冲突表使 v22 中途失败，覆盖 `video_projects` 已创建但后续失败时整段回滚、`user_version` 保持 21、旧数据未受影响；移除冲突后重试成功。
5. 备份/恢复：备份后新增数据，恢复后仅保留备份时项目/审批/事件/产物，恢复库中 8 个新索引与触发器存在，完整性与外键检查通过。
6. 项目 CRUD/乐观锁/归档/运行态删除保护/设置秘密键拒绝。
7. 阶段条件转换与事件原子性：不匹配来源状态拒绝且无事件；强制事件写入失败时阶段状态与检查点字段回滚；成功后事件 seq 递增。
8. 审批 append-only 与原子性：强制事件失败时审批/阶段/项目/事件全部回滚；SQL 直接 UPDATE 审批被触发器拒绝；批准与拒绝分别推进阶段和项目状态；重复审批非法状态拒绝。
9. 运行 lease：第二并发 run 被拒绝；错误 owner 或过期后续租失败；过期 lease 自动失效并可由新 worker 接管；完成终态后不可重复完成；删除受 active run 阻止。
10. 费用：重复 operation_id 拒绝且不新增事件/记录；提交状态转换校验；`succeeded` 缺失 actualMinor 拒绝；强制事件失败时费用更新回滚；未知→对账可继续，终态不可再结算。
11. 产物路径/哈希/重复校验、引擎配置 upsert 与秘密键拒绝、事件游标、项目删除级联清理全部子表且外键检查为空。

## 全量验证

```bash
pnpm typecheck
# exit 0

pnpm test
# exit 0；Test Files 101 passed | 1 skipped (102)
# Tests 986 passed | 2 skipped (988)；Duration 144.02s

pnpm build
# exit 0；preview 与 plugin 构建完成
# ESM（28 files，1581.95 kB）与 CJS（client.js，10619.27 kB）
```

## 限制与说明

- 本轮仅落地存储迁移与 Repository，不包含阶段队列、路由或 UI；状态机完整推进/恢复策略由后续任务实现。
- 审批 append-only 通过禁止 UPDATE 的触发器与无更新/删除 API 保证；项目删除时由外键级联清理其审批记录。
- 旧版 v9/v21 fixture 由现有迁移定义在同进程临时库中真实构造，不使用 mock SQLite。
- 未做 git commit / push；未发布正式版本；未调用付费 API。
