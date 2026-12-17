# T52｜系列、角色资产与模板库 — 验收记录

## 实现范围

- 共享模型 `src/shared/openmontage/library.ts`：系列、可授权复用资产（角色/音色/风格）、版本化模板与费用策略类型/标签/校验辅助。
- Host 存储 `src/host/storage/migrations.ts`（schema v38）与 `src/host/storage/videoProjectRepository.ts`：
  - 新增 `video_library_series`、`video_library_assets`、`video_library_asset_versions`、`video_library_templates`、`video_library_template_versions`、`video_project_library_bindings`。
  - 资产/模板更新只追加更高版本行，版本行带 BEFORE UPDATE 不可变触发器；项目绑定快照带不可变触发器，按项目独立保存 JSON 快照与 SHA-256 哈希，不提供静默重绑接口。
  - 项目设置中保存 `series`/`template`（含版本、管线、内容哈希）/`libraryAssets` 摘要；创建项目与批量创建草稿时生成绑定快照，批量只建 `draft`（无阶段/运行/任务/费用）。
- Host 服务/API `src/host/openmontage/LibraryService.ts`、`src/host/openmontage/OpenMontageApiService.ts`、`src/host/api/routes/openmontage.ts`、`src/host/api/routes/shared.ts`、`src/host/index.ts`：
  - 系列创建/更新/列表；复用资产创建/更新/列表（必须声明来源与许可并确认授权，拒绝密钥字段）；模板创建/更新/列表（校验流水线与项目/模板管线一致性、费用策略枚举）。
  - `.openmontage.library`、`.openmontage.library.series.create/update`、`.openmontage.library.asset.create/update`、`.openmontage.library.template.create/update` 等路由，保留幂等重放与 422/404 错误映射（`LIBRARY_INVALID`、`LIBRARY_AUTHORIZATION_REQUIRED`、`LIBRARY_LICENSE_REQUIRED`、`LIBRARY_TEMPLATE_PIPELINE_MISMATCH`、`LIBRARY_BATCH_INVALID` 等）。
  - 单项目创建支持 `seriesId`、`templateId`+`templateVersion`、`libraryAssets`（当前版本引用）；批量创建支持模板默认值、主题覆盖与最多 50 个草稿标题，重复请求按请求 ID 幂等返回同一批项目。
- 客户端：
  - `src/client/app/videoStudio/LibraryManager.tsx`：库管理弹窗（系列/资产/模板分栏、创建与编辑生成新版本、成功/失败中文提示、Esc 关闭、刷新）。
  - `src/client/app/videoStudio/LibraryAssociationPanel.tsx`：项目详情展示不可变绑定快照（哈希、时间、系列、模板版本/管线/费用策略/内容哈希/默认规格、复用资产来源/许可/署名/内容哈希/授权/复用参数）。
  - `src/client/app/videoStudio/VideoStudioPage.tsx`：新建项目弹窗接入系列/模板/授权资产选择、模板默认参数与覆盖、批量草稿模式（未选模板时禁用）、项目卡片关联摘要、详情关联面板；页头增加「系列与模板库」入口。
  - `src/client/app/videoStudio/library.css`：全部样式限定在 `.pa-root` 下，44px 点击区域、容器查询/窄屏断点、减少动画适配。
  - `src/client/app/videoStudio/videoStudioModel.ts`、`src/client/app/hostClient/openmontage.ts`：表单字段校验、模板默认值应用、批量标题解析、当前版本引用、关联摘要、客户端 API 封装与类型导出。
- 测试：
  - `src/host/storage/videoProjectLibraryRepository.test.ts`（4 项）：schema v38 与 6 张表；资产/模板版本历史与不可变触发器；项目绑定快照独立与不可变；边界输入拒绝。
  - `src/host/openmontage/Library.e2e.test.ts`（1 项真实 Host API 测试）：系列/资产/模板创建更新、授权/许可/敏感字段/管线不一致校验、同系列两个项目绑定与哈希、更新后旧项目不变、批量草稿不启动运行、幂等重放、错误码。
  - `src/client/app/videoStudio/libraryUi.test.tsx`（4 项）：关联面板快照与空态、库管理界面表单与列表、`.pa-root` 样式约束/44px/容器查询/窄屏/减少动画。
  - `src/client/app/videoStudio/videoStudioModel.test.ts`（6 项）：模板默认参数应用、批量标题与校验、当前版本资产引用、项目关联摘要与搜索、状态/规格/预算/请求 ID 映射。
  - 既有 8 个存储仓库测试同步 schema 版本断言为 38。

## 自动化验证命令与结果

- `pnpm typecheck`：退出码 0。
- `pnpm vitest run src/host/storage/videoProjectLibraryRepository.test.ts src/host/openmontage/Library.e2e.test.ts src/client/app/videoStudio/libraryUi.test.tsx src/client/app/videoStudio/videoStudioModel.test.ts src/host/storage/videoProjectAnimationRepository.test.ts src/host/storage/videoProjectClipPipelineRepository.test.ts src/host/storage/videoProjectGithubRepository.test.ts src/host/storage/videoProjectLocalizationDubRepository.test.ts src/host/storage/videoProjectMediaPipelineRepository.test.ts src/host/storage/videoProjectReferenceRepository.test.ts src/host/storage/videoProjectScreenDemoRepository.test.ts src/host/storage/videoProjectSpokespersonRepository.test.ts`：12 个测试文件 / 44 项测试全部通过（8.66s）。
- `pnpm build`：退出码 0（客户端 12,419.28 kB；ESM 28 文件 4,211.55 kB；仅既有 chunk 体积警告）。
- `bash scripts/deploy.sh`：退出码 0（Electron 44.11.5 / ABI 149，better-sqlite3 42，dsh-paipiange 0.5.3 校验通过）。

## 实机验证（脱敏，全部为虚构合成数据）

- 环境：本机 Harness 插件 0.5.3，调试端口 9222 的 CDP 自动化；验收前停止普通 Harness、备份 SQLite（4,055,040 B）。
- 通过真实界面「拍片哥工作台 → AI 视频工坊 → 系列与模板库」创建：
  - 虚构系列「T52 虚构验收系列」（说明：仅用于 T52 本地验收的虚构系列设定）；
  - 虚构角色资产「T52 虚构角色·暖棕」（来源：原创虚构设定；许可：CC0；署名：拍片哥工作台 T52 验收；提示词：暖棕色外套与米色围巾的虚构讲解员；确认授权勾选）；
  - 虚构模板「T52 虚构竖屏模板」v1（管线 animated-explainer；默认语言 zh-CN / 36 秒 / 9:16 / 30 fps；费用策略不发起付费调用；内容哈希 `5b4f03c3d644…`）。
- 单项目与同系列独立性：
  - 项目一「T52 验收虚构项目一：同系列独立恢复」：选择系列/模板/角色资产，应用模板默认值后覆盖时长为 24 秒；创建成功进入详情；项目绑定哈希 `1705623ed122f514…`，显示「绑定快照不可变」、快照状态不可变（immutable）、系列/模板 v1/资产 v1 来源许可署名与复用参数 `{"prompt":"暖棕色外套与米色围巾的虚构讲解员"}`。
  - 项目二「T52 验收虚构项目二：同系列独立恢复」：同系列同模板同资产、保持模板默认 36 秒与独立主题；绑定哈希同为 `1705623ed122f514…`（相同引用产生相同快照哈希），但项目 ID 独立、配置独立（时长为 36 秒），各自详情与恢复互不影响。
  - 项目列表卡片显示「系列：T52 虚构验收系列 · 模板：T52 虚构竖屏模板 v1 · 资产：1 项」。
- 批量新建草稿：
  - 未选模板时批量复选框禁用；选择模板后可勾选；输入两行标题「T52 批量虚构草稿甲：开场」「T52 批量虚构草稿乙：要点」与默认主题，提交按钮显示「批量创建 2 个草稿」；创建成功 toast「2 个草稿项目已批量创建（未启动运行）」。
  - 两张批量卡片均为草稿、修订 r1、规格 9:16 · 36 秒 · 30 fps · zh-CN，关联「模板：T52 虚构竖屏模板 v1 · 资产：1 项」；绑定哈希 `c713d1f6c7ef993e…`（未选系列），快照均绑定模板 v1/资产 v1。
  - SQLite 检查 4 个 T52 项目均为 `draft`/revision 1；`video_project_stages`、`video_project_runs`、`video_project_costs` 计数均为 0；仅各有 1 条创建事件（共 4 条）。
- 版本化更新不静默影响旧项目：
  - 通过库管理界面编辑角色资产生成 v2（说明/提示词改为金色外套 v2，内容哈希 `31980014a26a…`），旧版本 v1 行仍保留原哈希与旧提示词。
  - 编辑模板生成 v2（默认 48 秒 / 16:9 / 24 fps；费用策略改为付费前需审批；内容哈希 `545a90f7dc4a…`），v1 行保持不变；新建项目弹窗模板选项显示 v2，选择后默认值 16:9 / 48 / 24、费用策略「付费前需审批」。
  - 重新打开全部 4 个旧项目：绑定哈希、模板卡片（仍 v1、不发起付费调用、36 秒 / 9:16 / 30 fps、旧内容哈希 `5b4f03c3d644…`）、资产卡片（仍 v1、旧描述与旧复用参数、旧内容哈希 `8afee684be21…`）与项目设置（模板 v1/资产 v1；项目一 24 秒、项目二及批量 36 秒）均未变化；数据库绑定表 4 行 `template_version=1` 与哈希保持原值。
- 响应式与可达性：
  - 1280×774：文档无横向溢出；库管理弹窗 1080px（内部纵向滚动、无横向溢出），系列/资产/模板三个分栏主要按钮最小高度 44px；新建项目弹窗 620px 无溢出，资产/批量勾选行高度 44px。
  - 430×900：文档 430/430 无横向溢出；库管理弹窗 414px、新建项目弹窗 430px 无横向溢出；主要按钮与勾选行高度 44px；窄屏表单单列堆叠正常。
  - 键盘/焦点：打开库管理后焦点落在关闭按钮；Tab 后焦点到「系列（1）」标签，具有可见实线焦点轮廓（1.43px，语义颜色 `rgb(229, 183, 126)`），高度 44px；Esc 可关闭管理层弹窗。
  - `prefers-reduced-motion: reduce` 命中：库管理标签过渡/动画时长 0s，按钮过渡约 1e-05s。
- 清理与恢复：
  - 停止调试 Harness，删除验收创建的 4 个虚构项目目录（`4fb69d2e…`、`3140ce00…`、`4f50e382…`、`690f8c46…`）；验收未上传任何真实素材或凭据。
  - 删除 SQLite WAL/SHM 并用验收前备份覆盖恢复、删除备份；普通模式重启 Harness 自动迁移至 v38。
  - 最终核验：`user_version=38`、`foreign_key_check` 为空、既有 5 项目 / 130 素材 / 64 事件保留；6 张库表存在，`video_library_*` 与 `video_project_library_bindings` 均为 0 行，T52 项目为 0；9222 调试端口关闭。

## 费用与远端任务记录

- 全程未调用付费 API、未发起付费远端任务、未发起任何外部网络请求；未使用 Muse2API/云模型；仅通过本机 Harness 界面与本机 Host/SQLite 完成验收。
- 未做 git push，未发布正式版本或 npm 包。
