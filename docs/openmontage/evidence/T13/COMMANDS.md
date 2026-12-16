# T13 Host API、SSE 与授权 — 实施与验证记录

## 实施摘要

- 新增 SQLite 迁移 v23：`video_project_operations` 表按 `(scope, client_request_id)` 持久化幂等操作（请求哈希、状态码、响应 JSON、项目引用），支持跨进程重复请求回放与 `IDEMPOTENCY_CONFLICT` 检测；项目删除后操作记录保留且 `project_id` 置空。
- 修改 `VideoProjectRepository`：新增 `eventSeqBounds`（事件最早/最新序号与数量）、`getOperation`、`recordOperation`。
- 修改 `OpenMontageStageQueue`：新增 `probeRunner`、`pauseTask`、`resumeTask`、`cancelTask`，供 API 诚实探测 Agent 可用性并控制队列任务。
- 新增 `OpenMontageApiService`：实现只读状态/能力/流水线与项目 CRUD、run/approve/reject/pause/resume/cancel/retry 业务逻辑；严格校验 body 字段白名单、敏感键拒绝、ID 长度、语言/画幅/时长/帧率/预算/素材引用；所有变更接口使用 `clientRequestId` 或 `Idempotency-Key` 与 `expectedRevision` 乐观锁；统一错误码到 HTTP 状态映射；响应与快照脱敏/截断。
- 修改 `src/host/api/routes/openmontage.ts`：在保留既有引擎诊断与安装路由的前提下，注册 `.openmontage.status`、`.capabilities`、`.pipelines`、`.projects`、`.project`（GET/PATCH/DELETE）、`.project.run`、`.approve`、`.reject`、`.pause`、`.resume`、`.cancel`、`.retry`；新增 SSE 处理器 `createOpenMontageEventsHandler`，支持 `snapshot`、`project-event`、`reset`、`error` 事件，游标来自 `cursor` 查询参数或 `Last-Event-ID`，校验非负整数，按事件保留边界返回 `cursor_out_of_range` / `cursor_before_retention` 重置，并在项目删除时返回 `project_deleted` 后关闭流；所有 SSE 数据经脱敏。
- 修改 `src/host/api/routes/shared.ts`、`src/host/index.ts`：索引在功能开关启用时创建共享 `VideoProjectRepository` 与阶段队列并注入路由依赖；SSE 路由直接注册并复用 Harness `connection.requestRejection` 认证，未认证返回 401；功能开关关闭时不注册任何 OpenMontage 路由。
- 新增 `src/host/openmontage/HostApi.e2e.test.ts`（4 个集成测试，使用真实临时 SQLite、真实 `apply` 插件与本地 HTTP Server）。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts`：`1 file / 4 tests passed`。
- `pnpm test -- src/host/openmontage src/host/harness.e2e.test.ts src/host/storage/videoProjectRepository.test.ts src/host/storage/storage.test.ts`：`9 files passed | 1 skipped`，`88 tests passed | 1 skipped`（含安装器真实下载/安装测试）。
- `pnpm test`：退出码 0；`Test Files 104 passed | 1 skipped (105)`，`Tests 1019 passed | 2 skipped (1021)`，耗时 137.65s。
- `pnpm build`：退出码 0；`pnpm typecheck` 通过；Vite 预览构建完成；tsdown ESM（28 files，1715.22 kB）与 CJS（client.js，10620.80 kB）构建完成。

## 测试覆盖

- 功能开关关闭时 `.openmontage.status`、`.projects`、SSE 路由均 404；启用后未携带 Harness 认证头访问状态、能力、流水线、项目列表、SSE 均返回 401。
- `.status`、`.capabilities`、`.pipelines` 均返回 `paidCalls: false`；未安装引擎/Agent 不可用时诚实返回不可用原因，流水线列表在 T15 接入前为空且 `available: false`。
- 项目创建幂等（body `clientRequestId` 与 `Idempotency-Key` 头均覆盖，同 key 同 body 回放且 `duplicate: true`，同 key 不同 body 409 `IDEMPOTENCY_CONFLICT`）。
- 创建/修改校验：缺少 key、非法 JSON、未知字段、敏感字段、非法 pipeline、缺 title、非法 fps/画幅/货币、引用不存在素材均 422。
- 项目列表分页与状态过滤、非法状态/limit 校验；详情快照包含 project/revision/stages/artifacts/approvals/costs/runs/activeRun/lastEventSeq 与 `paidCalls: false`。
- 修改项目乐观锁：过期 revision 409 `REVISION_CONFLICT`；运行中/排队项目修改 409 `PROJECT_LOCKED`；同 key 重复修改回放不重复递增 revision。
- 删除/归档需 `confirm: true`；运行中项目拒绝删除；归档后默认列表隐藏、`includeArchived=true` 可见；删除后详情 404；重复删除同 key 仍回放成功（操作记录跨删除保留）。
- run：入队真实阶段任务并投影项目状态；同 key 回放；过期 revision 409。
- approve/reject：校验等待审批状态与 revision；记录 approval、推进/回退阶段与项目状态；同 key 回放；非等待审批状态 409；拒绝缺评论 422；预算已预留/提交金额超过上限返回 409 `BUDGET_EXCEEDED`。
- pause/resume：无活跃任务时安全暂停项目并持久化事件；暂停阶段恢复时重新入队阶段任务；同 key 回放。
- cancel：取消项目并把 reserved 费用结算为 cancelled、submitted 费用结算为 unknown，返回 `needsReconciliation`；已完成项目拒绝取消。
- retry：失败阶段重试入队；缺少目标 422；不存在产物 404；等待审批项目 409 `APPROVAL_REQUIRED`；同 key 回放。
- SSE：新连接发送当前快照并从最新游标开始；变更后实时推送增量事件；`Last-Event-ID` 断线重连先快照再回放缺失事件且不丢序号；新连接 `cursor=0` 可回放历史；非法游标 422；超范围游标返回 `cursor_out_of_range` reset；模拟保留窗口裁剪后返回 `cursor_before_retention` reset；删除项目后返回 `project_deleted` reset 并结束流；事件 payload 中敏感键值输出为 `[REDACTED]`，原始值不出现在流数据中。

## 已知限制

- Harness 现有路由适配器仅支持精确路径，因此项目 ID 通过查询参数 `id` 传递（兼容 `projectId`），SSE 路由为 `/api/paipiange.openmontage.project.events?id=<projectId>`。
- `.pipelines` 在 T15 动态 manifest 接入前诚实返回空列表与不可用原因，不虚构流水线。
- 产物 schema 编辑、导出、素材导入接口不在 T13 任务范围内，待后续任务实现。
- SSE 使用 250ms 轮询 SQLite 事件表实现增量推送与重置检测；当前适用于本地单机 Host，不做跨进程事件总线。
- 未做 git commit / push；未调用任何付费 API。
