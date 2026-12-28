# 公众号创作工坊 开发进度清单（供接续 AI 使用）

> 仓库：DSH 插件 paipiange（主分支 main）
> 方案文档：`docs/gzh-pipeline-integration.md`（一切以源码为准调整细节）
> 产品名「拍片哥工作台」；客户端样式限定 `.pa-root`；示例数据必须虚构匿名；禁止提交密钥/PII/业务数据（见 `agents.md`）。
> 更新日期：2026-12-11

状态图例：`[x]` 已交付（含 commit） · `[~]` 部分完成（未提交） · `[ ]` 未开始

---

## P0 基础工程 + 真实生成 + 排版与交付 —— [x] 全部完成

- Host 九节点流水线（research→topic→outline→write→humanize→visuals→render→validate→finalize）、乐观锁 revision、'gzh' 队列
- 客户端界面与导航、真实研究/标题/大纲/正文/去AI味/配图、质检（TS 规则 + golden fixtures）、ZIP/HTML/Markdown 导出、公众号草稿同步
- 相关提交：`15b5f96`（vendor 规则+同步脚本）、`33b006c`（Host 流水线）、`b497083`（客户端界面）、`04f6147`（文档）

## P1.1 热点选题 —— [x] 完成

- aihot + tophub 统一候选、2h/24h/7d 分桶、去重（FNV-1a）、近期同类提示、诚实降级提示
- 提交：`88fcaed`

## P1.2 自定义风格 —— [x] 完成

- 粘贴授权文章 → LLM 一次调用抽六维风格摘要（仅存摘要不存原文）、删除/导出、流水线可用、删除后项目报可操作中文错误
- 提交：`1b72fe6`

## P1.3 排版主题（JSON token 导入 / 授权参考页提取 / 实时预览 / 恢复默认）—— [x] 完成

- 客户端新建对话框主题管理面板（`.pa-gzh__theme*`：JSON 导入、参考页 URL/HTML 二选一提取、沙箱 iframe 实时预览、色块/字号摘要列表、选用/预览/删除/恢复默认、高级表单排版主题下拉）
- 单元与集成测试：`ThemeLearner.test.ts`、`ThemeRenderer.test.ts`、`GzhPipelineService.test.ts`（含白名单校验、SSRF 防护、自定义主题全流水线与删除后可操作提示）
- 实机 DSH CDP 验证通过（JSON 导入 + 实时预览 + 下拉可见 + `127.0.0.1` 返回 422「不允许访问内网地址」）
- 提交：`3b2c6e7`

### 关键技术备忘（续跑必读）

- 主题 id：内置 `paipiange|olive|brief`，自定义 `custom:<uuid>`（复用风格 id 正则）；渲染入口一律 `renderArticleHtml({ theme: service.resolveThemeOf(id), themeId: id, blocks, ... })`
- 主题 token 白名单字段：font/serif/bodySize(12~20px)/lineHeight(1.2~2.6)/letterSpacing(0~2px)/textColor/headingColor/lightColor/borderColor/accent/cardBg/subCardBg/native/serifHeadings；颜色仅 `#hex`/`rgb()/rgba()`；字体族禁引号/反斜杠/`url(`/`var(`/括号
- 提取是启发式（行内样式频率），诚实文案：主要靠外部样式表/脚本渲染的页面会报「未提取到可用的排版样式」并建议改用 JSON 导入
- 本机文字后端可用：`backend-4`（mycpa）；grok-4.5（direct）与 x666（backend-2）会 401 — live 测试用 `textBackendId:'backend-4'`
- 草稿预览不走 BASE 拼接：绝对路径 `/api/paipiange.gzh...`（参考 customstyle.export 的写法）

## P1.4 小绿书 —— [x] 完成

- 数据库迁移 v15（`gzh_sticker_packs`）；3:4 封面 + 4~8 张要点卡、共享 SVG 文字卡实时预览、可编辑文本/字号/排版、逐图 3:4 生图与失败重试、独立版本不覆盖长文、ZIP 导出（含离线预览与 sha256 清单）、复用公众号贴图草稿箱接口
- 工作台新增「小绿书」标签页（`GzhStickerPanel.tsx`），单元与集成测试（`StickerPackService.test.ts`、`GzhPipelineService.test.ts`）通过
- 提交：`078e86a`

## P2 多平台改写与数据复盘 —— [x] 完成

- 数据库迁移 v16（`gzh_rewrites`、`gzh_account_insights`、`gzh_insight_lessons`）；小红书图文/抖音口播/X 串文从已确认原稿创建 `creations` 独立创作记录（保留来源与事实、不覆盖原稿、附机械改写相似度提示、默认复制/导出）
- 微信官方数据接口 `datacube/getarticlesummary` + 真实数据导入（缺失字段保留 null 并在 `missingFields` 显式标注）+ 可解释爆发倍率基线（缺数据或分母为零返回不可计算）+ 本地浏览器只读授权独立开关/域名操作白名单/一键撤销 + 经验库（仅建议，不覆盖风格）
- 新增 `GzhRewritePanel.tsx` 与 `GzhInsightsPanel.tsx`，测试（`RewriteService.test.ts`、`InsightsService.test.ts`、`GzhPipelineService.test.ts`）与实机 CDP 验收通过
- 提交：`bff67d2`

## P3 本地自动创作 —— [x] 完成

- 数据库迁移 v17（`gzh_schedules`、`gzh_schedule_runs`，`UNIQUE(schedule_id, run_at)` 去重）；支持账号、动态本机时区（回落 `Asia/Shanghai`）、daily/weekdays/weekly 频率、选题范围、风格/主题、配图、每日上限、预算、重启漏跑策略（跳过/补跑一次）、暂停/恢复/取消、失败恢复；顺带修复 `gzh_facts.id` 多项目主键冲突
- 仅在 DSH 宿主运行期间调度，明确提示关闭 DSH 后不会后台运行，每次仅生成本地待审核草稿、群发始终人工完成
- 新增 `ScheduleEngine.ts`、`GzhSchedulesPanel.tsx`，测试（`ScheduleEngine.test.ts`、`GzhPipelineService.test.ts`）与实机 CDP 验收通过
- 提交：`e7a866f`

## 通用验收清单（每阶段都必须）

- `pnpm typecheck`、`pnpm test`、`pnpm build` 全绿
- 实机部署验证 + CDP UI 实测（1280×774、窄屏 680px、减少动画）
- 小步提交：只提交本阶段文件；`git diff --cached` 密钥/PII 扫描；提交信息只描述已完成可验证结果
- 不破坏既有功能（P0/P1.1/P1.2 回归：热点面板、风格导入、全流水线）