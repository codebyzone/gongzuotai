# T17 主题研究与事实来源 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/ResearchBrief.ts`：
  - `normalizeResearchSources` / `summarizeResearchSources`：对用户授权来源进行白名单字段校验与规范化，URL 仅允许 http/https、拒绝凭据与私网/回环/元数据主机、去重、默认 `source-N` ID、规范化 URL 去 hash；对 facts/questions/misconceptions 做字段白名单与数量上限。
  - `ResearchBriefService`：
    - `generate(projectId)`：校验项目存在与状态，从真实引擎仓库读取 `research_brief` schema（realpath 包含、拒绝符号链接、大小上限 512KB、`$id/type` 检查）与 pipeline manifest 中 `research` 阶段产出约束；仅基于用户授权来源离线生成 schema-valid `research_brief`（不联网、零付费调用），不足数量或缺少可验证事实时抛 `RESEARCH_BLOCKED` 并返回 `blockingReasons`；生成内容保留来源 URL、事实证据、角度、误区、问题、缺口与不确定性；写入 `artifacts/research_brief.r<N>.json`（临时文件 + rename、SHA-256、大小）并在 SQLite 事务中登记 artifact 与 `research.generated` 事件。
    - `read(projectId, artifactId?)`：读取最新或指定 `research_brief` artifact，校验路径在项目内、非符号链接、大小与 SHA-256 一致。
    - `revise(projectId, artifactId, brief, {expectedArtifactRevision?})`：校验用户编辑后的 brief 满足 schema、数量下限、授权来源、引用完整性与 `grounded_in` 证据匹配；基于最新 revision 写入新 revision 文件（保留旧文件与旧 artifact 记录），记录 `user-edited` metadata 与 `research.updated` 事件；并发/过期 revision 抛 `REVISION_CONFLICT`。
    - 校验错误码：`RESEARCH_SOURCES_INVALID`、`RESEARCH_SOURCE_UNAUTHORIZED`、`RESEARCH_CITATION_MISSING`、`RESEARCH_QUALITY_INSUFFICIENT`、`RESEARCH_SCHEMA_INVALID`、`RESEARCH_BLOCKED`、`RESEARCH_STAGE_UNAVAILABLE`、`RESEARCH_SCHEMA_UNAVAILABLE`、`RESEARCH_ARTIFACT_NOT_FOUND`、`RESEARCH_ARTIFACT_INVALID`、`RESEARCH_ARTIFACT_WRITE_FAILED`、`RESEARCH_WORKSPACE_UNAVAILABLE`、`REVISION_CONFLICT`。
- 新增 `src/host/openmontage/ResearchBrief.fixtures.ts`：自写合成 manifest/schema 与 5（或 6）个虚构 `example.org` 研究来源，不复制上游 AGPL 内容。
- 修改 `src/host/openmontage/StageContext.ts`：
  - 阶段上下文新增 `authorizedSources`（仅来源摘要，不含原始 facts/content），prompt 中列出“只能引用此列表 URL”的授权来源；非法来源设置抛 `STAGE_CONTEXT_INVALID`。
- 修改 `src/host/openmontage/OpenMontageApiService.ts`：
  - 项目 settings 支持 `researchSources` 白名单字段（创建/更新/设置补丁同样校验）。
  - 新增 `generateResearchBrief`、`getResearchArtifact`、`updateResearchArtifact`；幂等键覆盖 `project.research` 与 `project.artifact.update`；错误映射为稳定 HTTP 状态（422/409/404/503）；所有响应标记 `networkUsed: false`、`paidCalls: false` 并附带无扣费快照。
- 修改 `src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - 新增 `POST /api/paipiange.openmontage.project.research?id=`、`GET/PATCH /api/paipiange.openmontage.project.artifact?id=&artifactId=`；Host 运行时按功能开关装配 `ResearchBriefService`。
- 新增 `src/host/openmontage/ResearchBrief.test.ts`；扩展 `src/host/openmontage/StageContext.test.ts`、`src/host/openmontage/HostApi.e2e.test.ts`、`src/host/openmontage/OpenMontageStageQueue.test.ts`。

## 真实上游结果（脱敏）

已安装真实引擎（commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`）的 `animated-explainer` manifest 与真实 `schemas/artifacts/research_brief.schema.json` 被运行时读取：

- 真实 schema 与 manifest 校验通过，生成的离线 grounded brief 满足上游数量要求（`sources >= 5`、`existing_content >= 3`、`data_points >= 3`、`common_questions >= 3`、`angles_discovered >= 3`、`underserved_gaps >= 1`），`grounded_in` 引用真实数据点/问题/误区/缺口证据，`research_summary` 明确说明未联网且仅基于授权来源。
- 真实产物写入临时合成项目根目录并登记 artifact；不读取真实引擎 `.env`，测试 fixture 为虚构合成内容。
- 全程无网络请求、无付费 API 调用。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/HostApi.e2e.test.ts --reporter=dot`：`1 file / 7 tests passed`（新增 T17 Host API 集成用例）。
- `pnpm test -- src/host/openmontage/StageContext.test.ts src/host/openmontage/ResearchBrief.test.ts --reporter=dot`：`2 files / 13 tests passed`（含真实上游 schema/manifest 用例）。
- `pnpm test -- src/host/openmontage --reporter=dot`：`Test Files 11 passed | 1 skipped (12)`，`Tests 114 passed | 1 skipped (115)`，耗时 127.40s。
- `pnpm test -- --reporter=dot`：退出码 0；`Test Files 109 passed | 1 skipped (110)`，`Tests 1070 passed | 2 skipped (1072)`，耗时 147.84s。
- `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，1890.14 kB）与 CJS（`lib/client.js`，10620.80 kB）构建完成。
- 证据文件敏感词扫描：未发现用户名、本机绝对路径、真实密钥或凭证。

## 测试覆盖

- 研究生成：授权来源离线生成 schema-valid brief；artifact/event/SHA-256/大小与文件一致；读取/校验接口；不写 costs/runs/stages。
- 事实与引用：来源不足或缺少事实时 `RESEARCH_BLOCKED` 且不落盘；未授权/虚假来源 URL、`existing_content` 虚假来源、`data_points.source_url` 不在参考文献、`grounded_in` 伪造或为空、数量不足、日期/版本非法均被拒绝且不新增 artifact。
- 来源安全：设置中的 `researchSources` 拒绝 localhost/127.0.0.1/::1/私网地址/凭据 URL/`javascript:`/未知字段/secret key/非法枚举/空标题；阶段上下文只传来源摘要与授权 URL，不泄露原始 facts。
- 用户修改与版本：`revise` 生成新 revision 并保留旧文件/旧 artifact；读取最新与旧版本；过期 `expectedArtifactRevision` 或非最新 artifact 返回 `REVISION_CONFLICT`；篡改文件读取报 `RESEARCH_ARTIFACT_INVALID`。
- 阻塞与状态：缺 artifact 返回 `RESEARCH_ARTIFACT_NOT_FOUND`；pipeline 不支持 research 阶段返回 `RESEARCH_STAGE_UNAVAILABLE`。
- Host API 集成：未认证 401；非法来源 422 且不泄露内网地址；创建带授权来源项目；生成幂等重试不产生重复 artifact；查询详情零付费；GET 读取 artifact；PATCH 编辑生成新版本；PATCH 虚假来源/引用缺失/伪造 grounding 被 422 拒绝；过期 revision 409；无来源项目研究阻塞 409 且 detail 无 artifact/costs/runs。

## 已知限制

- 研究生成走离线 grounded 路径（不联网抓取），仅使用用户授权来源；上游研究能力若要求在线检索，当前阶段按任务要求“离线时仅基于用户给定可验证资料，无法满足 manifest 即报阻塞”，未来在线研究接入时保持同一 schema/授权/引用校验。
- 当前产物为结构化研究 brief 与版本化管理，前端查看/编辑界面在后续 UI 任务接入。
- 真实上游 schema/manifest 验证用例仅在已安装引擎存在时执行，不存在时自动跳过。
- 未调用任何付费 API、未发布正式版本；未做 git commit / push。
