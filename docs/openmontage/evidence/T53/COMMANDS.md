# T53｜批量生产与高级渲染 — 验收记录

## 实现范围

- 共享模型 `src/shared/openmontage/batch.ts`：批量生产批次、批次项、预算分配、独立人工审批、并发上限与渲染输出/运行时状态共享类型。
- Host 存储 `src/host/storage/migrations.ts`（schema v39）与 `src/host/storage/videoProjectRepository.ts`：
  - 新增 `video_production_batches`、`video_production_batch_items`、`video_project_render_outputs` 表与索引。
  - 批次预算（货币、总上限、付费前需审批）、每项目预算分配（写入各项目 `settings_json.budget`）、批次项状态/错误/任务与阶段信息持久化。
  - 渲染输出按 `(project_id, kind, runtime, aspect, source_sha256)` 唯一去重，记录尺寸、时长、大小、SHA-256、相对路径与来源 SHA-256。
- Host 服务 `src/host/openmontage/BatchProductionService.ts`：
  - 创建草稿批次：校验项目属于可调度状态、分配不超总预算、每项目上限有效（取已有预算与分配中的更严格值）、并发生效范围 1–8；同时将每项目预算写回项目设置。
  - 启动/继续调度：按并发上限领取项目，复用现有持久化任务队列与 `OpenMontageStageQueue`；遇到需要人工审批的阶段时该项目独立停在 `awaiting_approval`，不阻断其他项目继续调度，不自动批准任何付费调用。
  - 单个项目失败只记录在该批次项上，不影响其他项目；终态批次禁止重复启动；无合法阶段时返回 `NO_LEGAL_STAGE`，不产生付费调用或费用记录。
- Host 服务 `src/host/openmontage/RenderOutputService.ts`：
  - 启动时真实探测本机 `ffmpeg`/`ffprobe`；仅当探测通过时将 `local-ffmpeg` 标记为 `implemented/verified/selectable`。
  - `hyperframes` 与 `3d` 固定为 `implemented:false, verified:false, selectable:false` 并给出未开放理由；即使绕过 UI 直接调用也返回 422 `RENDER_RUNTIME_UNVERIFIED`。
  - 预览成片（宽度 ≤ 640，保持源比例，按需缩放/对齐）与多比例成片（16:9 = 1280×720、9:16 = 720×1280、1:1 = 720×720）通过本机 FFmpeg 真实转码；相同项目/类型/runtime/比例/源 SHA 复用已有输出，不重复转码或写库。
  - 输出媒体路由支持 GET/HEAD、Range（206/416）、下载附件头；缺失源视频返回 `RENDER_OUTPUT_NOT_READY`，缺失输出/文件返回对应 404；输出记录不暴露绝对路径。
- Host API `src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - 新增 `.openmontage.batches`、`.openmontage.batch`、`.openmontage.batch.start`、`.openmontage.render.runtimes`、`.openmontage.project.render.outputs`、`.openmontage.project.render.preview`、`.openmontage.project.render.aspect`、`.openmontage.project.render.media` 路由；批次创建/启动幂等重放与错误码映射；渲染响应声明 `paidCalls:false`、`remoteCalls:0`、`networkUsed:false`。
- 客户端：
  - `src/client/app/hostClient/openmontage.ts`：批次列表/详情/创建/启动、渲染运行时/输出/预览/比例/媒体 URL 客户端封装与类型导出。
  - `src/client/app/videoStudio/productionModel.ts`：批量表单校验（名称、选项目 1–50、并发 1–8、货币、总预算、逐项目分配合计不超总预算、分配未全填时要求全填）、预算格式化、状态/输出标签与测试 ID 辅助。
  - `src/client/app/videoStudio/BatchProductionPanel.tsx`：批量生产弹窗（预算分配、并发、付费前审批勾选、可加入项目过滤、批次卡片、项目独立审批提示、失败原因展示、打开项目跳转、轮询刷新、Esc 关闭、打开时焦点进入弹窗）。
  - `src/client/app/videoStudio/AdvancedRenderPanel.tsx`：高级本地渲染面板（运行时验证/未开放状态与禁用按钮、源成片摘要、预览与多比例按钮、输出 `<video controls preload="metadata">` 与下载链接、复用提示、忙碌/缺源禁用）。
  - `src/client/app/videoStudio/production.css`：全部样式限定在 `.pa-root` 下，使用语义颜色变量，主要控件最小高度 44px，含可见焦点、容器查询/窄屏与 `prefers-reduced-motion` 适配。
  - `src/client/app/videoStudio/VideoStudioPage.tsx`：页头「批量生产」入口与批量弹窗挂载；项目详情挂载高级渲染面板。
- 测试：
  - `src/host/storage/videoProjectProductionRepository.test.ts`：schema v39 表/索引/触发器，批次/项/预算与渲染输出去重持久化，级联与边界。
  - `src/host/openmontage/BatchProduction.e2e.test.ts`：真实 SQLite/Host API，校验并行与受限串行、每项目独立审批阻塞、单项失败隔离、预算隔离、幂等创建/启动、无合法阶段不产生付费调用。
  - `src/host/openmontage/RenderOutput.e2e.test.ts`：真实 Host API + 本机 FFmpeg/FFprobe，运行时目录与未验证 runtime 422、默认预览与三比例真实尺寸、去重/复用、媒体 GET/HEAD/Range/416/下载/文件缺失、缺失源与错误比例。
  - `src/client/app/videoStudio/productionModel.test.ts`、`productionClient.test.ts`、`productionUi.test.tsx`：表单校验与格式化、客户端路由/载荷契约、批量与渲染 UI 状态/禁用/错误/输出展示、CSS 作用域与响应式/减少动画断言。
  - 既有 9 个存储仓库测试同步 schema 版本断言至 39。

## 自动化验证命令与结果

- `pnpm typecheck`：退出码 0。
- `pnpm vitest run src/host/openmontage/RenderOutput.e2e.test.ts`：1 个文件 / 2 项测试通过。
- `pnpm vitest run src/client/app/videoStudio/productionModel.test.ts src/client/app/videoStudio/productionClient.test.ts src/client/app/videoStudio/productionUi.test.tsx`：3 个文件 / 11 项测试通过。
- `pnpm vitest run src/host/openmontage/BatchProduction.e2e.test.ts src/host/openmontage/RenderOutput.e2e.test.ts src/host/openmontage/HostApi.e2e.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts src/host/openmontage/Library.e2e.test.ts src/host/storage/videoProjectProductionRepository.test.ts`：6 个文件 / 52 项测试通过。
- 弹窗初始焦点修复后回归：`pnpm vitest run src/client/app/videoStudio/productionModel.test.ts src/client/app/videoStudio/productionClient.test.ts src/client/app/videoStudio/productionUi.test.tsx`：11 项通过；`pnpm typecheck` 退出码 0；`pnpm build` 退出码 0（仅既有 chunk 体积警告）。
- `bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 42，dsh-paipiange 0.5.3 校验通过）。

## 实机验证（脱敏，全部为虚构合成数据）

- 环境：本机 Harness 插件 0.5.3，调试端口 9222 的 CDP 自动化；验收前停止普通 Harness、备份 SQLite 主库/WAL/SHM（主库 4,055,040 B）。
- 批量生产与预算隔离：
  - 通过真实界面「拍片哥工作台 → AI 视频工坊」创建两个虚构草稿项目：甲「T53 验收虚构项目甲：批量预算隔离」、乙「T53 验收虚构项目乙：独立失败隔离」。
  - 打开「批量生产」弹窗，勾选甲乙，填写批次名「T53 验收虚构批次甲」、并发上限 2、货币 CNY、总预算 10、分配甲 4 / 乙 6，创建成功为草稿批次 `5c2c6996-856b-4bf1-97bd-bd474b22d8ce`；卡片显示总预算 10.00 CNY、已分配 10.00 CNY、项目上限 4.00 / 6.00 CNY，未启动调度。
  - 点击「开始批量生产」后，两个无阶段内容的虚构项目各自独立失败并停在终态：批次状态「已完成」，失败统计 2，两个批次项均为 `failed` + `NO_LEGAL_STAGE`（「项目没有可执行的合法阶段，请先生成方案/脚本等阶段内容或单独运行项目」），「已完成」按钮禁用，未发生跨项目污染或付费调用。
  - SQLite 核验：`video_projects.settings_json` 中甲/乙预算分别为 `{currency:"CNY",capMinor:400,requirePaidApproval:true}` 与 `{currency:"CNY",capMinor:600,requirePaidApproval:true}`；`video_production_batches` 1 行（completed，concurrency_limit=2，budget_cap_minor=1000，require_paid_approval=1）；`video_production_batch_items` 2 行（cap 400/600，均 failed、NO_LEGAL_STAGE）；两项目 `video_project_runs` 与 `video_project_costs` 计数均为 0。
- 高级本地渲染：
  - 在项目甲 `renders/` 放置本机 FFmpeg 生成的 320×180、2.00 秒虚构合成源视频（testsrc2 + sine，H.264/AAC，160.9 KB）；项目详情渲染面板显示源成片已就绪（320×180 · 2.00 秒 · 160.9 KB）。
  - 运行时状态：`local-ffmpeg` 显示「已验证可选」；`HyperFrames 渲染` 与 `3D 渲染` 显示「未开放」并展示「尚未完成端到端验证，未开放选择」，两者按钮均为禁用状态。
  - 生成预览：输出 320×180、2.02 秒、60.8 KB，`<video>` readyState=4 且视频尺寸 320×180；再次点击预览显示「已复用现有预览成片（320×180），未重复转码。」，输出数量保持 4。
  - 多比例输出：16:9 生成 1280×720（253.3 KB），9:16 生成 720×1280（160.0 KB），1:1 生成 720×720（171.4 KB）；4 个 `<video>` 均 readyState=4 且尺寸与卡片一致。再次点击 16:9 显示「已复用现有 16:9 成片（1280×720），未重复转码。」，输出数量不变。
  - SQLite 与文件/FFprobe 核验：`video_project_render_outputs` 共 4 行（preview source 320×180 62,308 B；aspect 16:9 1280×720 259,407 B；aspect 9:16 720×1280 163,806 B；aspect 1:1 720×720 175,540 B），记录尺寸/字节数与磁盘文件及 `ffprobe` 输出逐一一致，文件位于项目 `renders/advanced/` 下。
  - 媒体路由实测（页面上下文）：`Range: bytes=0-99` 返回 206，`content-range: bytes 0-99/175540`，响应长度 100；`download=1` 返回 200，`Content-Disposition: attachment; filename="aspect-1x1-d72eac7e9a71.mp4"`。
- 响应式与可达性：
  - 1280×774：批量弹窗与渲染面板均无页面级/容器横向溢出（批量弹窗 1039/1039，渲染面板 884/884），按钮/链接/勾选行最小高度 44px；渲染预览按钮键盘聚焦轮廓为实线（1.43px），高度 44px。
  - 430×900：批量弹窗与渲染面板均无横向溢出（弹窗 429/429，渲染面板 403/403），主要控件最小高度 44px。
  - 弹窗初始焦点修复后实机复验：打开批量生产弹窗后 `document.activeElement` 为弹窗内「关闭批量生产」按钮（`data-testid="batch-production-close"`，位于 `role="dialog"` 内，44px，可见焦点轮廓）；Esc 可关闭。
  - `prefers-reduced-motion: reduce` 命中：批量弹窗与渲染面板按钮过渡约 1e-05s。
- 清理与恢复：
  - 停止调试 Harness，删除验收创建的两个虚构项目目录（`aa390fe1…`、`1e2ebb8b…`）。
  - 删除 SQLite WAL/SHM 并用验收前备份覆盖恢复；普通模式重启 Harness。
  - 最终核验：`user_version=39`、`foreign_key_check` 为空、既有 5 项目保留；`video_production_batches`、`video_production_batch_items`、`video_project_render_outputs` 均为 0 行，虚构项目 0 个且目录不存在；9222 调试端口关闭。

## 费用与远端任务记录

- 全程未调用付费 API、未发起付费或远端任务、未发起任何外部网络请求；未使用 Muse2API/云模型；仅使用本机 Harness、SQLite 与已安装的本机 FFmpeg/FFprobe 完成验收。
- 未做 git push，未发布正式版本或 npm 包。
