# T27 项目编辑与创意审核 UI — 实施与验证记录

## 实施摘要

- 项目配置编辑：
  - 新增 `src/client/app/videoStudio/projectReviewModel.ts`：表单默认值、预算金额最小货币单位解析（避免浮点漂移）、校验、仅发送变更字段的 PATCH 载荷、富来源元数据保留（facts / questions / misconceptions / gap / uncertainty / content / publishedAt / reliability）、幂等键缓存、Host 错误中文映射、方案摘要与未知价格标记、运行时选择判定。
  - 新增 `src/client/app/videoStudio/ProjectEditorPanel.tsx`：编辑标题、主题、画幅、语言、时长、帧率、预算上限、付费前人工批准、授权来源列表；支持添加/移除来源、撤销未保存修改、刷新最新项目；保存使用 `expectedRevision` 乐观锁与幂等键；待审批项目显示“修改会使对应审批失效”警告；冲突时展示结构化错误、当前 revision 与刷新入口。
- 研究简报与创意审核：
  - 新增 `src/client/app/videoStudio/ProposalReviewPanel.tsx`：真实调用 Host 生成研究简报与方案；展示概念对比（选择标记、钩子、结构、视觉、目标观众、平台、时长、语气、核心信息、CTA、关键点、证据）、技术路径（阶段、工具可用性/原因/降级、备选路径、取舍）、费用与未知价格（未知项单列且不按 $0 计入）、预算结论、渲染运行时选择、批准/拒绝与审批历史。
  - 双运行时（Remotion / HyperFrames 均可用）必须显式选择运行时才能批准；单运行时自动固定；stale 方案或项目不在等待审批时禁用批准/拒绝并说明原因。
  - 研究简报生成后主动重读方案以刷新 stale 状态；批准/拒绝使用幂等键并在成功后更新 Host 快照。
  - 新增 `src/client/app/videoStudio/projectReview.css`：暖棕金主题、`.pa-root` 命名空间、44px 主按钮、focus-visible、容器查询（780px/560px，窄屏表格转卡片）、`prefers-reduced-motion` 降级。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：接入项目编辑与研究/审核面板，处理方案加载、生成、批准、拒绝、错误、通知、刷新与同步快照。
- 后端审批失效与幂等修复：
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`：支持 `awaiting_approval` 项目编辑后使待审批阶段失效并回到草稿；`getProposal` 返回 stale 与 staleReason；修复 `runIdempotentAsync` 的并发同键竞态，增加执行中操作去重，使并发相同 `clientRequestId` 请求共享同一执行结果，第二个请求返回 `duplicate: true`（不同载荷同键仍为 `IDEMPOTENCY_CONFLICT`）。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：为研究/方案生成与批准/拒绝增加同步 ref 防重入，避免快速连点在 React 状态更新前重复发起请求。
- 测试：
  - 新增 `src/client/app/videoStudio/projectReviewModel.test.ts`、`src/client/app/videoStudio/projectReviewUi.test.tsx`。
  - 修改 `src/client/app/hostClient/openmontage.test.ts`：补充项目更新、研究/方案生成、批准/拒绝路由与错误码/详情传播测试。
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增设置修改使审批失效、旧方案批准返回 `PROPOSAL_STALE`、重新生成后批准推进、并发相同幂等键批准仅产生一条审批与零重复任务等测试。

## 实机验证（脱敏）

- 部署：关闭本机 Harness 后执行 `bash scripts/deploy.sh`，完成 Vite 预览构建、tsdown 插件构建、better-sqlite3 Electron ABI 149 重编译与插件加载自校验；重启 Harness 后插件正常。
- 实机创建虚构项目并在界面修改标题、主题、画幅（16:9）、时长（45 秒）、帧率（24 fps）、预算（10.00 USD，启用付费前人工批准）；添加虚构来源并保存，界面显示修订 r2，配置快照同步更新。
- 富来源元数据保留：通过 Host API 为项目补充 5 条虚构授权来源（含 facts/questions/misconceptions/reliability/gap 等）；在界面刷新后编辑第一条来源标题并保存为 r5，重新读取 Host 快照确认 facts(2)、questions(2)、misconceptions(1)、reliability、gap 均原样保留。
- 乐观锁冲突：编辑标题期间通过 Host API 将项目并发更新到 r3，再点击界面保存，界面显示 `REVISION_CONFLICT` 中文提示、`expectedRevision 2 已过期，当前 revision 为 3` 与刷新入口；刷新后恢复最新标题。
- 研究前置校验：来源不足时界面如实显示 `RESEARCH_BLOCKED` 与具体缺口原因（未伪造成功）；补充 5 条虚构来源后点击“生成研究简报”，界面显示最新版本 r1、来源 5 条与真实产物 `artifacts/research_brief.r1.json`（networkUsed/paidCalls 均为 false）。
- 方案生成与审核：点击“生成创意方案”后界面展示 3 个概念方案对比、选择理由、技术路径（阶段/工具可用性与降级/备选路径/取舍）、已知成本 $0.00、7 个未知价格项单列且明确不按 $0 处理、预算结论“在预算上限内”、双运行时单选项；未选择运行时批准按钮禁用，选择 HyperFrames 后可批准。
- 修改设置使审批失效：在待审批状态编辑标题与时长并保存，项目由 awaiting_approval 回到 draft（r7），界面显示“审批已失效 / 当前方案审批已失效 / 项目设置或研究简报已变化，请重新生成并审批方案”，批准/拒绝按钮禁用；后端旧方案批准被拒绝（e2e 验证 `PROPOSAL_STALE` 409）。
- 拒绝流程：重新生成方案 r2 后，不填意见拒绝触发“拒绝方案必须填写”校验；填写虚构意见后拒绝成功，项目回到草稿 r9，审批记录显示“已拒绝 proposal r1 local-user 意见…”。
- 批准推进与幂等：重新生成方案 r3 后选择 HyperFrames、填写意见并批准（并在界面快速连点两次），项目进入 queued（r3），阶段 proposal 为 approved，审批记录仅 1 条，runs 为空；修复前同场景曾出现并发第二请求 `PROPOSAL_ARTIFACT_WRITE_FAILED`，已通过后端 in-flight 去重与前端同步防重入修复并复验。另用两个并发相同幂等键的 Host 批准请求实测：均返回 200，一个 `duplicate:false`、一个 `duplicate:true`，审批 ID 相同，审批记录 1 条，runs 为空。
- 响应式与减少动画：实机 1280×774 下文档与 `.pa-root` 无横向溢出、字段网格 4 列、流程操作 2 列、费用表正常表格显示；390×844 下无横向溢出、字段与流程操作 1 列、表格转为块级卡片（`display:block`）；`prefers-reduced-motion: reduce` 下审核面板 176 个元素中待动画 0、待过渡 0。
- 正常启动恢复：验证结束后关闭带调试端口实例，重新以正常参数启动 Harness 主进程。

## 实际测试命令与结果

- `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误。
- `pnpm exec vitest run src/client/app/videoStudio/projectReviewModel.test.ts src/client/app/videoStudio/projectReviewUi.test.tsx src/client/app/hostClient/openmontage.test.ts --maxWorkers 4 --retry 0`：`3 files / 17 tests passed`。
- `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "invalidates pending proposal approval" --maxWorkers 4 --retry 0`：`1 passed / 13 skipped`（含并发相同幂等键批准）。
- `pnpm build`：退出码 0；Vite 预览构建 4708 modules；tsdown ESM 28 files 约 2606.52 kB、CJS `lib/client.js` 约 10855.70 kB。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149；better-sqlite3 与插件加载自校验通过。
- `pnpm exec vitest run src/host/openmontage src/client/app/videoStudio src/client/app/hostClient --maxWorkers 4 --retry 0 --reporter=dot`：`26 files passed / 1 skipped`，`202 tests passed / 1 skipped`；退出码 1 仅因运行约 354 秒后出现已知的 `[vitest-worker]: Timeout calling "onTaskUpdate"` 内部 RPC 超时，无业务测试失败。

## 费用与远端任务记录

- 全程零付费 API 调用（`paidCalls=false`、`networkUsed=false`）；无远端任务；仅使用本地 Harness、Host SQLite 与真实本地离线研究/方案生成。
- 验证用项目均为虚构标题与虚构来源，未使用真实用户数据或密钥。
- 未做 git commit / push，未发布正式版本。
