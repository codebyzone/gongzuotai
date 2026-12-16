# T18 AI 创意方案、预算与审核 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/Proposal.ts`：
  - `ProposalService.generate(projectId)`：读取最新已校验的授权研究 `research_brief` 与本机能力预检快照，离线生成 schema-valid 的 `proposal_packet` 与 `decision_log`（`version: "1.0"`、`project_id`、`decisions`），不联网、零付费调用。
    - 概念选项从研究简报的真实证据文本提取并生成至少 3 个可区分概念（如类比/问题-方案、误区纠偏/对比、旅程/故事等），每个概念的 `grounded_in` 必须来自真实研究 `evidence` 文本；无证据时抛 `PROPOSAL_BLOCKED`。
    - 生产计划包含阶段、工具、可用性与替代路径；渲染运行时严格来自能力预检：仅一种可用运行时自动选定；`remotion` 与 `hyperframes` 同时可用时待审批方案不写 `render_runtime`，并在 `decision_log` 的 `render_runtime_selection` 列出 `remotion`/`hyperframes`/`ffmpeg` 及其可用性。
    - 费用估算使用整数最小货币单位，已知价格写入 `line_items` 与 `total_estimated_usd`；未知价格绝不按 0 计费，单列于 `metadata.cost_model.unknownItems` 并记录 `metadata.unknownPriceCount`。
    - 产物写入 `artifacts/proposal_packet.r<N>.json` 与 `artifacts/decision_log.r<N>.json`（临时文件 + rename、SHA-256、大小），在 SQLite 事务中登记 artifact/event，阶段与项目转 `awaiting_approval`。
  - `read(projectId, artifactId?)`：读取最新或指定 `proposal_packet`/`decision_log` 配对产物并校验路径、非符号链接、大小与 SHA-256。
  - `revise(projectId, artifactId, {packet?, decisionLog?}, {expectedArtifactRevision?})`：仅允许对最新 revision 修订，校验 schema、引用 grounding 与预算，新 revision 保留旧文件与旧记录，审批状态重置为 `pending`；过期/非最新 revision 返回 `REVISION_CONFLICT`；已批准方案禁止直接编辑（`PROPOSAL_APPROVAL_INVALID`）。
  - `resolveApprovalContext` / `assertProvidedHashes`：计算并返回 `artifactHash`、`budgetHash`、`inputHash`（项目关键设置 + 最新研究简报），请求提供哈希时不一致返回 `APPROVAL_HASH_MISMATCH`；项目设置/预算/研究变化导致方案过期返回 `PROPOSAL_STALE`。
  - `finalizeApprovedProposal`：双运行时可用时要求显式 `renderRuntime`（缺失 `APPROVAL_RUNTIME_REQUIRED`，非法 `PROPOSAL_RUNTIME_SELECTION_INVALID`），且 decision_log 必须列出两种运行时；按预算与已预留成本校验（超限 `BUDGET_EXCEEDED` 且不落库），在单事务内写入批准记录、approved 版本 packet（写入 `render_runtime` 与审批 metadata）与 decision_log（标记 `user_approved`）、阶段 `approved` + checkpointHash、按已知正价项 reserve 成本；返回 `approvedBundleHash`、`reservedCosts`、`unknownPriceCount`。
  - `rejectProposal`：写入驳回记录、阶段回 `pending`、项目回 `draft`，释放 `proposal:` 预留成本，不产生付费调用。
  - `assertStageAllowed`：位于 `proposal` 之后阶段的执行守卫，要求存在已批准方案、预算与输入哈希仍匹配、已批准运行时当前仍可用，否则抛 `APPROVAL_REQUIRED`。
  - 校验错误码：`PROPOSAL_SCHEMA_INVALID`、`PROPOSAL_QUALITY_INSUFFICIENT`、`PROPOSAL_CITATION_MISSING`、`PROPOSAL_RUNTIME_SELECTION_INVALID`、`PROPOSAL_APPROVAL_INVALID`、`APPROVAL_RUNTIME_REQUIRED`、`PROPOSAL_BLOCKED`、`PROPOSAL_ARTIFACT_INVALID`、`PROPOSAL_STALE`、`APPROVAL_HASH_MISMATCH`、`APPROVAL_REQUIRED`、`BUDGET_EXCEEDED`、`PROPOSAL_ARTIFACT_NOT_FOUND`、`PROPOSAL_STAGE_UNAVAILABLE`、`PROPOSAL_SCHEMA_UNAVAILABLE`、`PROPOSAL_ARTIFACT_WRITE_FAILED`、`PROPOSAL_WORKSPACE_UNAVAILABLE`、`PROPOSAL_SERVICE_UNAVAILABLE`、`REVISION_CONFLICT`、`INVALID_STATE`、`PROJECT_NOT_FOUND`。
- 新增 `src/host/openmontage/Proposal.fixtures.ts`：自写合成 `proposal-demo` manifest、manifest schema、`proposal_packet` schema、`decision_log` schema 与能力快照构造器，不复制上游 AGPL 内容。
- 修改 `src/host/openmontage/OpenMontageApiService.ts`：
  - 注入可选 `ProposalService`；新增 `generateProposal`、`getProposal`、`updateProposal`，幂等键覆盖 `project.proposal` 与 `project.proposal.update`，响应全部带 `networkUsed: false`、`paidCalls: false` 与无扣费快照。
  - `approveProject` / `rejectProject` 支持 `proposal` 阶段走方案审批流程（接受 `renderRuntime` 字段）；重复审批保持幂等返回原记录。
  - `resolveArtifactHash` / `resolveBudgetHash` 在请求携带哈希时校验当前阶段产物哈希与预算哈希，不一致返回 `APPROVAL_HASH_MISMATCH`。
  - `runProject` / `resumeProject` / `retryProject` 在阶段预检前调用方案下游守卫并映射 `ProposalError` 为稳定 HTTP 状态（422/409/404/503）。
- 修改 `src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - 新增 `GET/POST/PATCH /api/paipiange.openmontage.project.proposal?id=`（PATCH 需 `artifactId`）；Host 运行时按功能开关装配 `ProposalService`。
- 新增 `src/host/openmontage/Proposal.test.ts`（10 个用例）；扩展 `src/host/openmontage/HostApi.e2e.test.ts`（新增 T18 集成用例）。

## 真实上游结果（脱敏）

已安装真实引擎（commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`）的 `animated-explainer` manifest 与真实 `schemas/artifacts/proposal_packet.schema.json`、`decision_log.schema.json` 被运行时读取并在真实引擎用例中校验：

- 离线生成的待审批 `proposal_packet`（概念数 >= 3、完整生产计划、费用估算、`approval.status = pending`、`production_plan.render_runtime = hyperframes`）与配套 `decision_log` 通过真实上游 schema 校验；产物 metadata 记录 `schemaHashes.proposalPacket`（64 位 SHA-256）。
- 不读取真实引擎 `.env`；测试使用虚构合成主题与来源，产物写入临时目录。
- 全程无网络请求、无付费 API 调用。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/Proposal.test.ts --reporter=dot`：`1 file / 10 tests passed`（含真实上游 schema/manifest 用例）。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`（全量 8 个用例，含新增 T18 集成用例）：`1 file / 8 tests passed`。
- `pnpm test -- src/host/openmontage --reporter=dot`：`Test Files 12 passed | 1 skipped (13)`，`Tests 125 passed | 1 skipped (126)`，耗时 124.06s。
- `pnpm test -- --reporter=dot`：退出码 0；`Test Files 110 passed | 1 skipped (111)`，`Tests 1081 passed | 2 skipped (1083)`，耗时 139.05s。
- `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，2008.54 kB）与 CJS（`lib/client.js`，10620.80 kB）构建完成。
- 证据文件敏感词扫描：未发现用户名、本机绝对路径、真实密钥或凭证。

## 测试覆盖

- 生成与读取：无研究简报时 `PROPOSAL_BLOCKED`；缺少方案 schema 时 `PROPOSAL_SCHEMA_UNAVAILABLE`；离线生成 schema-valid pending proposal，至少 3 个可区分概念，未知价格列入 `unknownItems` 不计入总价，decision_log 渲染运行时选项包含可用/不可用状态；读取最新/按 ID/decision_log ID；文件篡改读取报 `PROPOSAL_ARTIFACT_INVALID`。
- 双运行时契约：`remotion` 与 `hyperframes` 同时可用时待审批方案不含 `render_runtime`，decision_log 必须列出两种运行时；批准缺 `renderRuntime` 报 `APPROVAL_RUNTIME_REQUIRED`，非法值报 `PROPOSAL_RUNTIME_SELECTION_INVALID`；显式选择后 approved 产物写入 `render_runtime` 且 decisions 标记 `user_approved`。
- 费用与 hash：已知价格按整数最小货币单位汇总并生成 line items；预算上限内批准 reserve 正价项，超预算报 `BUDGET_EXCEEDED` 且不新增审批/成本/产物；请求错误 `artifactHash`/`budgetHash` 报 `APPROVAL_HASH_MISMATCH` 且不写审批与成本；项目设置变更后方案读取报 `PROPOSAL_STALE`。
- 下游守卫：未批准或驳回后运行 `proposal` 之后阶段（如 `assets`）报 `APPROVAL_REQUIRED`；批准后允许；批准后修改预算或主题/研究导致输入哈希变化，再次执行报 `APPROVAL_REQUIRED`。
- 修订与驳回：`revise` 生成新 revision 保留旧文件与旧记录，旧 artifact 或错误 `expectedArtifactRevision` 报 `REVISION_CONFLICT`，已批准方案编辑报 `PROPOSAL_APPROVAL_INVALID`，伪造 grounding 报 `PROPOSAL_CITATION_MISSING`；驳回后项目回 `draft`、阶段回 `pending`、预留成本释放。
- Host API 集成：未认证 401；无研究时 409 `PROPOSAL_BLOCKED`；生成 201 零付费且幂等重试返回 `duplicate: true`；GET/PATCH 修订生成新 revision 且旧文件保留；过期 revision 409；审批缺运行时 422、哈希不符 409、显式运行时审批 200 且重复审批幂等；批准后下游守卫允许进入 `assets` 阶段，驳回后进入被 409 拒绝。
- 真实上游：真实 `animated-explainer` manifest 与真实方案/决策日志 schema 校验通过，产物 metadata 记录 schema 哈希。

## 已知限制

- 方案生成走离线 grounded 路径（基于已授权研究简报与本机能力预检），不调用 LLM 或联网检索；后续接入模型生成时保持同一 schema、grounding、预算与审批哈希约束。
- 双运行时均可用时待审批方案有意留空 `render_runtime`，由审批人显式选择；审批后项目状态沿用既有 `recordApproval` 语义（`queued`），下游阶段队列调度继续由后续任务/既有队列机制衔接。
- 未知价格只做显式标记，不猜测价格；后续接入真实供应商定价源后更新成本模型。
- 当前通过 Host API 与持久化 artifact 提供方案/审批能力，前端方案审核与费用面板 UI 在 M3 对应任务接入。
- 真实上游 schema/manifest 验证用例仅在已安装引擎存在时执行，不存在时自动跳过。
- 未调用任何付费 API、未发布正式版本；未做 git commit / push。
