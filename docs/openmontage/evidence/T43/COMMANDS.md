# T43 RedFox 热点转解说视频 — 实施与验证记录

## 实施摘要

- 共享契约与只读提取：
  - 新增 `src/shared/openmontage/hotspotImport.ts`：定义热点来源（含链接状态与核实状态）、事实审查项与汇总、口播段、分镜镜头、导入提取记录、导入详情/结果与批准输入/结果共享类型。
  - 新增 `src/host/openmontage/HotspotVideoImport.ts`：从本地缓存/收藏快照离线生成 `version: 1.0` 提取记录，规范化来源 URL，输出真实来源、事实审查（`snapshot_record`/`needs_review`/`unverified`）、4 段口播（hook/ranking/evidence/confirmation）、4 个 9:16 分镜，许可固定 `not_declared`，固定 `paidCalls: false`、`remoteRefreshUsed: false`；无来源时 `sourceState: needs_verification` 并生成待核实事实与明确提醒。
  - 修改 `src/host/hotspot/HotSpotService.ts`：新增只读 `getCachedTopicSnapshot(topicId)`，优先读取本地收藏快照，其次读取本地 RedFox 缓存快照；绝不调用 RedFox 上游、不刷新、不消耗热点预算。
- 存储与路由：
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v29，创建 `video_project_hotspot_imports`（来源主题/修订/来源类型 `favorite`|`cache`、提取 JSON、研究来源 JSON、批准时间与备注）及来源索引、不可变触发器与批准不可变触发器。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增 `saveProjectHotspotImport`、`getProjectHotspotImport`、`approveProjectHotspotImport`，校验项目存在/主题参数/来源类型/重复导入冲突，批准幂等保留首次时间与备注，删除项目时级联清理。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`：新增 `importHotspotProject`（仅创建草稿、零阶段/产物/费用/运行/任务，幂等重放与冲突 409、重复版本 409 `IMPORT_VERSION_EXISTS` 带已有项目 ID、显式 `newVersion: true` 创建新版本项目、拒绝敏感/未知字段 422）、`getHotspotImport`、`approveHotspotImport`（要求 `confirm: true`，写批准事件）与 `assertHotspotGenerationApproved`；未批准时研究、方案、脚本、分镜、素材、重新生成素材、剪辑、合成、项目运行、阶段审批入口统一拒绝 409 `HOTSPOT_APPROVAL_REQUIRED`，批准后解除。
  - 修改 `src/host/api/routes/openmontage.ts`：新增认证路由 `GET/POST /api/paipiange.openmontage.hotspot.import`、`POST /api/paipiange.openmontage.hotspot.approve` 及错误码映射（422/404/409/503），并传入只读热点服务依赖。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增热点导入、详情、批准客户端封装与类型导出。
- 客户端入口与审核界面：
  - 修改 `src/client/app/hotspot/HotSpotPage.tsx`：全网热点列表、收藏列表与详情抽屉新增「转解说视频」入口；导入后跳转「AI 视频工坊」打开草稿；重复版本 409 读取 `details.existingProjectId` 直接打开已有草稿并提示复用，不暴露技术错误。
  - 新增 `src/client/app/videoStudio/HotspotImportReviewPanel.tsx`、`hotspotImportReview.css`：仅导入来源为 `hotspot` 的视频项目显示；展示零付费/未刷新标识、来源主题/版本/快照哈希/许可未声明、真实来源与链接状态（有链接可点开新窗口、无链接显示「缺少链接 · 待核实」）、事实审查汇总与逐条依据、口播草稿、分镜草稿、导入提醒；无来源时显示「来源待核实」与明确说明；生成前批准区含核对确认复选框、可选备注（500 字内）、批准按钮初始禁用、已批准状态与解除门禁说明、`HOTSPOT_APPROVAL_REQUIRED` 锁定提示；`.pa-root` 作用域、容器查询窄屏、主要控件高度不小于 44px、减少动画降级。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`、`src/client/app/WorkspacePage.tsx`、`src/client/app/PaipiangeRoot.tsx`：接入热点审核面板与跨工坊跳转打开新视频草稿。
- 自动化测试与证据：
  - 新增 `src/host/openmontage/HotspotVideoImport.test.ts`（5 tests，提取、链接/核实状态、无来源待核实、口播/分镜、零付费与许可）。
  - 新增 `src/host/storage/videoProjectHotspotRepository.test.ts`（2 tests，迁移 v29 表/索引/触发器、不可变保护、批准幂等、级联删除）。
  - 新增 `src/client/app/videoStudio/hotspotImportReviewUi.test.tsx`（5 tests，真实来源/事实/口播/分镜/锁定批准、已批准状态、无来源待核实、非热点项目隐藏、加载前审核壳）。
  - 新增 `src/host/openmontage/HotspotImport.e2e.test.ts`（1 test，真实 SQLite + Cordis Host 路由 + 合成工作区/引擎仓库，包装 fetch 拦截并记录 `redfox.hk` 请求）。
  - 修改 `src/host/hotspot/HotSpotService.test.ts`：补充只读快照与不触发 RedFox 上游调用测试。
  - 新增 `docs/openmontage/evidence/T43/COMMANDS.md`；更新 `docs/openmontage/PROGRESS.md` 与 `IMPLEMENTATION.md` T43 复选框。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm exec vitest run src/client/app/videoStudio/hotspotImportReviewUi.test.tsx`：1 file / 5 tests passed。
- 热点/导入聚焦：`pnpm exec vitest run src/host/storage/videoProjectHotspotRepository.test.ts src/host/hotspot/HotTopicRepository.test.ts src/host/openmontage/GzhVideoImport.test.ts src/host/openmontage/HotspotVideoImport.test.ts src/host/openmontage/ProjectImport.test.ts src/host/openmontage/HotspotImport.e2e.test.ts src/host/hotspot/HotSpotService.test.ts src/client/app/videoStudio/hotspotImportReviewUi.test.tsx`：8 files / 92 tests passed：
  - 真实 API/存储 E2E 覆盖：缓存热点导入返回 201 且为草稿、零阶段/产物/费用/运行、许可未声明、真实来源与事实、4 段口播与 4 个分镜、明确零付费与榜单非事实提醒；详情 GET 持久化；幂等重放 `duplicate: true`；同幂等键不同载荷 409 `IDEMPOTENCY_CONFLICT`；重复版本 409 `IMPORT_VERSION_EXISTS` 返回已有项目 ID；显式 `newVersion` 创建 v2 新项目；不存在主题返回 404 `HOTSPOT_TOPIC_NOT_FOUND` 且不刷新 RedFox；缺字段/敏感 `apiKey`/未知 pipeline/类型错误/未知字段返回 422 `VALIDATION_ERROR`；收藏快照优先使用且不改写缓存；无来源主题 `sourceState=needs_verification`、来源为空、事实无 `needs_review` 且 `unverified >= 1`；未批准时 research/run/proposal/approve 全部 409 `HOTSPOT_APPROVAL_REQUIRED`；批准确认缺失或 false 返回 422 `HOTSPOT_APPROVAL_INVALID`；非热点项目详情/批准返回 404 `HOTSPOT_IMPORT_NOT_FOUND`；合法批准 200 且重复批准幂等保留首次备注；批准后运行入口解除门禁（进入修订冲突校验而非批准门禁）；`hotspot_cache` 条目、`hotspot_favorites` 行、`hotspot_usage` 与基线完全一致；外部 `redfox.hk` 请求记录为空数组；项目详情 stages/artifacts/costs/runs/approvals 为空且 activeRun 为 null；`project.created` 与 `hotspot.import.approved` 事件顺序与载荷验证通过；`foreign_key_check` 为空。
- 回归：`pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/storybookImportReviewUi.test.tsx src/client/app/videoStudio/gzhImportReviewUi.test.tsx`：4 files / 32 tests passed（其中 HostApi.e2e.test.ts 19 tests，约 105.8s）。
- `pnpm build`：退出码 0（tsdown ESM 28 files 等完整构建成功）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过。

## 实机验证（脱敏）

- 部署后在真实 Harness 数据目录临时注入 3 个虚构匿名热点（缓存快照、收藏快照、无来源缓存快照；验收前备份 SQLite，验收后恢复并清理），通过调试端口驱动真实界面：
  - 打开「拍片哥工作台」→ 侧栏「爆款文章」→「全网热点」，看到 3 个虚构热点。点击缓存热点「转解说视频」跳转「AI 视频工坊」，toast 提示“已创建热点解说视频草稿：仅只读本地缓存/收藏快照、零自动扣费、未刷新 RedFox；请核对来源与事实并完成生成前批准”。
  - 审核面板展示：标题「热点解说视频草稿」、零付费徽标、缓存快照标识、主题 ID、导入版本 v1（r1）、快照哈希前缀、许可未声明、`付费调用：否（paidCalls: false）`、`RedFox 后台刷新：未发生（remoteRefreshUsed: false）`；真实来源与核对（2 个：1 条带 `https://example.com/news/kite-festival` 外链、`target="_blank"`、`rel="noreferrer noopener"`，1 条「缺少链接 · 待核实」）；事实审查 5 条（快照记录 3 / 待人工核对 2 / 待核实 0）；口播草稿 4 段；分镜草稿 4 个 9:16；导入提醒 6 条；「生成已锁定」及 `HOTSPOT_APPROVAL_REQUIRED` 说明；批准按钮初始 `disabled`，提示需先勾选确认。
  - 批准交互：勾选确认复选框并填写虚构备注“已打开虚构来源链接核对标题与榜单数字”后按钮启用；点击后审核面板 `data-approved="true"`，徽标变为「已批准生成」，显示批准时间与备注、“生成门禁已解除；后续生成仍需按各阶段要求人工审批与费用保护”，批准按钮与锁定提示消失，无错误。
  - 收藏入口与无来源入口：在「我的选题」看到虚构收藏热点，打开详情抽屉显示「转解说视频」区说明并点击「转为解说视频草稿」，生成草稿面板显示「已优先使用本地收藏快照创建草稿」并标记「已收藏快照」；在全网热点点击无来源虚构热点的「转解说视频」，审核面板显示「来源待核实」徽标与 `hotspot-no-sources` 说明“该热点快照没有任何来源，来源与事实均显示为‘待核实’。请补充原始来源后再批准生成。”，事实汇总含待核实项。
  - 数据库核验（验收中）：`user_version=29`；3 个虚构热点项目均为 `status=draft`、`revision=1`、`pipeline=animated-explainer`、`source_type=hotspot`、`source_revision=1`，`source_origin` 分别为 `cache`/`favorite`/`cache`；已批准项目 `approved_at` 与操作备注持久化，事件顺序 `project.created`、`hotspot.import.approved`；项目阶段/产物/费用/运行/审批计数为零；`hotspot_usage` 全程保持验收前基线（2026-12-14 attempted 17；2026-12-15 attempted 37）；缓存 11 行与收藏行未被修改；`foreign_key_check` 为空。
  - 重复转视频：再次点击同一热点「转解说视频」，界面直接打开已有已批准草稿并提示“该热点已有解说视频草稿，已直接打开已有草稿；未重复创建、未调用 RedFox、未自动扣费”，数据库项目与导入行数不增加、用量不变，验证 409 `IMPORT_VERSION_EXISTS` 的 UI 复用。
  - 响应式与可达性（锁定状态）：1280×774 文档 `scrollWidth === clientWidth`（1280/1280），审核面板 883.6px 宽、内部无横向溢出；批准按钮约 105×44、确认复选框标签约 825×44、来源链接约 197×44。390×844 文档与面板均无横向溢出；批准按钮约 299×44、复选框标签约 299×75、链接约 299×44；`prefers-reduced-motion: reduce` 命中，按钮与链接过渡时长为 `1e-05s`。
- 清理与恢复：停止调试实例并确认 9222 关闭；删除 3 个夹具项目工作目录；移除仓库内临时夹具注入脚本；恢复验收前 SQLite 备份（含对应 WAL/SHM），确认回到 5 个既有项目、无夹具缓存/收藏、`user_version=28`、`foreign_key_check` 为空；删除临时验证目录；不带调试端口启动普通 Harness，确认 5 个进程运行、9222 关闭；普通启动自动迁移到 v29 后 `video_project_hotspot_imports` 为空、两个不可变触发器存在、项目仍为 5 个、热点缓存 11 行/收藏 3 行/用量与验收前一致、`foreign_key_check` 为空。

## 费用与远端任务记录

- 全程未调用付费 API、未发起真实远端任务；导入显式 `paidCalls: false`、`remoteRefreshUsed: false`；自动化 E2E 包装 `fetch` 拦截并记录 `redfox.hk` 请求为空；实机验收仅使用本地虚构缓存/收藏快照与真实 SQLite/真实界面，未触发任何 RedFox 刷新或额外扣费。
- 未做 git push，未发布正式版本；未发布 npm 包。
