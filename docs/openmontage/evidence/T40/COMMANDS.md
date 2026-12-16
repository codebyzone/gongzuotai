# T40 公众号文章一键转视频 — 实施与验证记录

## 实施摘要

- 后端提取与导入契约：
  - 新增 `src/shared/openmontage/gzhImport.ts`：定义公众号文章口播、分镜、配图、事实、来源、提醒与导入详情/结果共享类型；`paidCalls: false` 为字面量类型。
  - 新增 `src/host/openmontage/GzhVideoImport.ts`：`assertApprovedGzhArticle` 仅允许 `status=ready`、文章版本存在且质检 `passed=true` 的定稿，未审核稿给出明确中文原因（未定稿/未就绪/缺少质检/质检未通过）；`buildGzhVideoImport` 离线读取标题、正文 AST、真实配图与来源，按小标题分节生成确定性 `seg-*`/`scene-*` 口播与分镜，提取事实引用与公开来源，派生研究来源，记录缺失、已删除、外链（`present|missing|snapshot_only`）配图及提醒；全程 `paidCalls: false`，不修改原文章。
  - 修改 `src/host/storage/migrations.ts`：迁移 v26 新建 `video_project_gzh_imports` 不可变提取记录表及触发器。
  - 修改 `src/host/storage/videoProjectRepository.ts`：新增 `saveProjectGzhImport`、`getProjectGzhImport`。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`：新增 `importGzhProject`（仅创建草稿项目，零阶段/产物/费用/运行/任务，幂等键 `project.gzh.import`，同来源版本重复返回 `IMPORT_VERSION_EXISTS`，`newVersion: true` 显式新版本，来源修订变化生成新快照且旧项目不变；默认 9:16、36 秒、30 fps、CNY 100 预算需付费审批）与 `getGzhImport` 详情接口。
  - 修改 `src/host/api/routes/openmontage.ts`：新增认证路由 `GET/POST /api/paipiange.openmontage.gzh.import`，映射 `GZH_PROJECT_NOT_FOUND` 404、`GZH_ARTICLE_NOT_APPROVED` 409、`GZH_ARTICLE_INVALID` 422、`GZH_SERVICE_UNAVAILABLE` 503。
  - 修改 `src/client/app/hostClient/openmontage.ts`：新增 `importOpenMontageGzhProject`、`getOpenMontageGzhImport` 与相关类型导出。
- 客户端工坊与审核界面：
  - 新增 `src/client/app/gzhStudio/gzhVideoImportModel.ts`：统一判断是否可生成视频并返回明确原因。
  - 修改 `src/client/app/gzhStudio/GzhWorkspace.tsx`、`GzhStudioPage.tsx`、`gzhStudio.css`：交付区新增「生成视频」卡片（未定稿/未审核/质检未通过等禁用并展示原因；点击携带稳定幂等键调用导入接口，成功后刷新并跳转至新视频草稿项目；卡片最小高度满足点击可达）。交付网格改为自适应列以容纳三张卡片。
  - 新增 `src/client/app/videoStudio/GzhImportReviewPanel.tsx`、`gzhImportReview.css`：仅对 `sourceType=gzh` 的视频项目读取并展示口播提取、分镜与事实引用、真实配图与许可/快照状态/外链、事实列表、来源与授权、导入提醒、零付费说明；含加载、404 无提取记录提示、错误重试；暖棕金样式、`.pa-root` 作用域、容器查询窄屏布局、44px 链接、减少动画降级。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：接入 `GzhImportReviewPanel`，新增 `targetProjectId`/`onTargetConsumed` 以自动打开工坊跳转来的新视频项目。
  - 修改 `src/client/app/PaipiangeRoot.tsx`：新增 `openVideoProjectFromGzh` 将公众号工坊「生成视频」创建的项目直接切换到 AI 视频工坊并打开详情。
- 自动化测试：
  - 新增 `src/host/openmontage/GzhVideoImport.test.ts`（6 tests）。
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增 T40 端到端测试，覆盖已审核文章导入生成草稿、提取结果、快照与不可变提取记录、来源修订显式新版本、未审核/缺失质检/质检失败明确原因、非法与敏感字段拒绝、幂等重放与冲突、原文章和修订/来源/事实/微信同步记录均不变。
  - 修改 `src/host/openmontage/Workflow.e2e.test.ts`：新增真实引擎端到端测试，从已审核 gzh 文章导入 → 研究简报 → 创意方案审批 → 剧本审批 → 分镜与真实本地图表素材审批 → 剪辑决策 → 真实 FFmpeg 渲染与质检 → 交付，产出 1080×1920 H.264/AAC 30–60 秒 MP4，所有费用 `actualMinor=0`，原文章未变且无微信同步。
  - 新增 `src/client/app/gzhStudio/gzhVideoImportModel.test.ts`（2 tests）、`src/client/app/videoStudio/gzhImportReviewUi.test.tsx`（4 tests）。
  - 新增 `docs/openmontage/evidence/T40/COMMANDS.md`。

## 实机验证（脱敏）

- 部署：关闭本机 Harness 后执行 `bash scripts/deploy.sh`，完成 Electron 44.11.5 / ABI 149 的 better-sqlite3 重编译、插件覆盖与自校验；本地与部署产物 SHA-256 一致（`lib/index.js` 为 `a5180a7b251c9e10c66ca05ed897e847a6a966bab418a753949962c06f48bd42`，`lib/client.js` 为 `14437d07e8273d396c3c32f2b02960ec055360e7e7e0f70cbd2944ce0d6f85c6`），部署产物包含新面板与新路由字符串。
- 实机界面验收：为真实 Harness 数据目录临时注入一篇虚构、匿名的已审核定稿 gzh 文章（无真实用户内容；验收前已备份 SQLite，验收后恢复并清理），通过调试端口驱动界面：
  - 进入「拍片哥工作台」→「公众号工坊」→ 打开该已定稿文章 →「交付」标签，看到「生成视频」卡片为可用状态（高 219px、`aria-describedby` 指向说明），文案明确“不修改原文，也不会自动同步或群发微信”。
  - 点击「生成视频」后成功跳转至「AI 视频工坊」新草稿项目详情：显示「公众号文章导入提取记录」面板，含标题/匿名作者/126 字/来源修订 r1/许可未声明/预计口播 25.9 秒 5 段/2 个分镜/1 张配图/1 条事实/1 个来源/提取版本 1.0；口播 5 段（段落/列表/引用/提示）、分镜与已核实事实引用、外链配图“仅快照保存（外链）”、来源 CC-BY-4.0、4 条导入提醒及“本次导入未调用付费 API（paidCalls: false）”均真实渲染。
  - 数据库核验：新建视频项目 `status=draft`、`pipeline=animated-explainer`、`source_type=gzh`、`source_id` 指向原文章、`source_revision=1`；阶段/产物/审批/费用/运行均为 0，事件 1 条；`video_project_imports` 与 `video_project_gzh_imports` 各 1 条且 `retention_policy=retain_snapshot`；原 gzh 项目仍为 `ready`、`current_revision=1`、`word_count=126`，修订 1 条，`gzh_wechat_syncs` 0 条。
  - 响应式与可达性：1280×774 与 390×844 视口下文档、`.pa-root` 与提取面板均无横向溢出（`scrollWidth === clientWidth`），1280 下概览为两列、390 下自动单列；外链按钮高度 44px；`prefers-reduced-motion: reduce` 下过渡时长为 0s 量级，无动画依赖。
  - 清理与恢复：停止调试实例后恢复验收前 SQLite 备份并删除 WAL/SHM，确认数据库回到 12 个 gzh 项目、无验收夹具与导入记录；随后不带调试端口重启普通 Harness，确认 5 个 dsh 进程运行、9222 端口关闭。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm exec vitest run src/host/openmontage/GzhVideoImport.test.ts`：6 tests passed。
- `pnpm exec vitest run src/client/app/gzhStudio/gzhVideoImportModel.test.ts src/client/app/videoStudio/gzhImportReviewUi.test.tsx src/client/app/videoStudio/videoStudioUi.test.tsx src/client/app/videoStudio/projectReviewUi.test.tsx src/host/openmontage/GzhVideoImport.test.ts`：5 files / 20 tests passed。
- `pnpm exec vitest run src/client/app/videoStudio src/client/app/gzhStudio src/host/storage/videoProjectRepository.test.ts src/host/storage/storage.test.ts`：20 files / 100 tests passed。
- `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts`：19 tests passed（含 T39 回归与 T40 导入用例），退出码 0。
- `pnpm exec vitest run src/host/openmontage/Workflow.e2e.test.ts -t "imports a real approved gzh article, runs the real workflow and renders a 30-60 second MP4"`：1 passed | 1 skipped，约 244.9s；真实本地引擎 `animated-explainer` 与真实 bridge 图表/TTS/FFmpeg 合成产出 30–60 秒 1080×1920 H.264/AAC MP4，`qcPassed=true`，全部阶段审批记录存在，所有费用 `actualMinor=0`；ffprobe 校验时长与编码；原文章未修改且无微信同步。
- `pnpm build`：退出码 0（Vite 构建成功，tsdown ESM 28 files 与 `lib/client.js`）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物 SHA-256 一致。

## 费用与远端任务记录

- 全程未调用付费 API、未发起远端生成任务；验收使用本机零费用真实引擎/图表/SAPI TTS/FFmpeg，以及本地 SQLite 与虚构脱敏夹具；导入结果显式 `paidCalls: false`。
- 未做 git push，未发布正式版本。
