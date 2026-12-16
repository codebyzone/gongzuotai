# T25 视频工坊导航、列表与新建 — 实施与验证记录

## 实施摘要

- 导航与功能开关：
  - `src/client/app/data.ts`：`PageId` 增加 `videoStudio`；`navigation` 在「AI 创作」分组新增「AI 视频工坊」（`VideoCamera` 图标）；保留原 `quickActions` 的「AI 视频生成」视频入口；补充 `pageMeta.videoStudio`。
  - `src/client/app/chrome.tsx`：`Sidebar` 新增 `showVideoStudio` 属性，仅在 Host OpenMontage 可用时显示「AI 视频工坊」，其他既有导航不变。
  - `src/client/app/PaipiangeRoot.tsx`：挂载时探测 `GET /api/paipiange.openmontage.status`；成功才显示入口，404/不可达保持隐藏；渲染真实 `VideoStudioPage`，保留原页面与工作台入口。
- Host 客户端契约：
  - 新增 `src/client/app/hostClient/openmontage.ts`（由 `src/client/app/hostClient.ts` 汇总导出）：状态、流水线、项目列表/创建/详情类型与真实请求函数；复用 `apiFetch` 认证错误与 JSON 响应校验；创建请求自动省略 `undefined` 可选字段。
  - 新增 `src/client/app/hostClient/openmontage.test.ts`：验证路由、查询串、创建 POST 体、项目 ID 编码、404 与离线错误传播。
- 视频工坊模型与界面：
  - 新增 `src/client/app/videoStudio/videoStudioModel.ts` 与 `videoStudioModel.test.ts`：状态文案/色调节点、筛选列表、搜索（标题/主题/流水线/ID/状态）、创建表单默认值与 Host 约束校验（标题、流水线名、语言、时长、画幅、帧率）、预算与规格文案、客户端幂等请求 ID、相同请求指纹重试复用 `clientRequestId`。
  - 新增 `src/client/app/videoStudio/VideoStudioPage.tsx`：暖棕金风格真实数据界面；加载真实项目列表/流水线/项目快照；顶部引擎/渲染/Agent 状态与「不发起付费调用」说明；设置中心、刷新、新建按钮；项目卡片列表；状态筛选、搜索、计数、空态/无匹配/错误重试；新建项目模态框（必填校验、流水线不可用原因、错误提示、取消/创建、Esc 关闭、焦点管理）；项目详情只读快照（配置、预算、项目 ID、引擎 commit、阶段/产物/审批/运行/费用/事件序号概览），后续编辑与流程控制由 T27/T28 接入。
  - 新增 `src/client/app/videoStudio/videoStudio.css`：全部收敛在 `.pa-root` 命名空间内；44px 主要点击区域、可见焦点、容器查询 780px/560px 响应式布局与 `prefers-reduced-motion` 降级。
  - 新增 `src/client/app/videoStudio/videoStudioUi.test.tsx`：服务端渲染验证导航开关、原视频入口保留、页面真实数据壳层与可访问标签。
- Host 集成测试：
  - 新增 `src/host/openmontage/VideoStudioHost.e2e.test.ts`：启动真实 Cordis Host 与本地 HTTP 服务，使用合成引擎仓库与合成工作区；验证状态/流水线/项目列表状态筛选/创建/详情；关闭并重建同一 `dataRoot` 的 Host 后项目仍可重新打开（revision/设置/快照一致）；`openmontageEnabled=false` 时全部 OpenMontage 路由 404 且既有 `.creations` 路由 200；全程 `paidCalls=false`。

## 实机验证（脱敏）

- 部署：关闭本机 Harness 后执行 `bash scripts/deploy.sh`，完成 Vite 预览构建、tsdown 插件构建、针对 Electron 44.11.5（ABI 149）的 better-sqlite3 编译、实机插件同步与 Electron 加载自校验；重启 Harness 后插件正常启用。
- 实机导航与状态：通过本机 Harness 页面打开「拍片哥工作台」，侧栏出现「AI 视频工坊」和保留的既有入口；点击进入视频工坊，显示「引擎已就绪」「渲染依赖已就绪」「Agent 运行器不可用」「不发起付费调用」。
- 实机新建与重开：在真实新建模态框中填写虚构标题/主题并提交，Host 返回真实项目快照（草稿、r1、`animated-explainer`、9:16、36 秒、30 fps、事件序号 1）；返回列表显示 1/1 项目；搜索无匹配显示 0/1 空态、搜索匹配恢复 1/1；状态筛选切换为「已暂停」显示 0/0；完整刷新 Harness 页面后重新进入「AI 视频工坊」，项目仍存在并可打开同一真实快照。验证结束后已清理该虚构项目数据库记录与项目目录，未残留测试项目。
- 375px 响应式：在实机页面设置 375×774 视口，工坊容器宽度约 347px，`scrollWidth` 未超过 `clientWidth`，无横向溢出。
- 关闭 feature flag：Host 集成测试验证 `.openmontage.status`/`.openmontage.projects` 返回 404 时既有 `.creations` 仍 200；导航渲染测试验证 `showVideoStudio=false` 时不出现「AI 视频工坊」且首页、AI 创作、Muse 创作、爆款文章、原视频入口保留。

## 实际测试命令与结果

- `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误。
- `pnpm exec vitest run src/client/app/hostClient/openmontage.test.ts src/client/app/videoStudio/videoStudioModel.test.ts src/client/app/videoStudio/videoStudioUi.test.tsx src/host/openmontage/VideoStudioHost.e2e.test.ts --retry 0 --reporter=dot`：`4 files / 11 tests passed`。
- `pnpm build`：退出码 0；Vite 预览构建（4701 modules）与 tsdown ESM（28 files，约 2604.77 kB）/ CJS（`lib/client.js`，约 10687.76 kB）构建完成。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149；better-sqlite3 与插件加载自校验通过。
- 实机 Harness 验证：真实插件页面导航/新建/列表/搜索/筛选/刷新后重开/375px 视口检查通过，零付费 API 调用。
- 全量回归：`pnpm test -- --reporter=dot --maxWorkers=4` 运行完成，120 个测试文件通过（1135 tests passed，2 skipped），全部断言通过；Vitest 在 288s 长时间运行时报告 1 条 `[vitest-worker]: Timeout calling "onTaskUpdate"` 内部 RPC 超时并按退出码 1 结束，属于测试运行器通信超时而非业务断言失败；后续阶段会继续复测全量回归。

## 已知限制

- 本机未配置 OpenMontage Agent Runner 且素材选择器能力未启用，流水线预检会把真实引擎流水线标记为「当前不可用」并显示具体原因；T25 只负责列表与创建，项目仍可基于真实 artifact 目录创建并重开，完整编辑、运行与审批 UI 由 T26–T31 继续实现。
- 详情页当前只读展示真实快照；配置编辑、阶段推进、SSE 时间线与成片预览按后续任务接入。
- 未调用付费 API、未发布正式版本、未做 git commit / push。
