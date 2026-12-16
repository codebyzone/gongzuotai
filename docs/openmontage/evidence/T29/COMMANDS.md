# T29 剧本及分镜编辑器 — 实施与验证记录

## 实施摘要

- 数据与交互模型：
  - 新增 `src/client/app/videoStudio/storyEditorModel.ts`：剧本/分镜草稿创建与编辑、段落文案与时间码校验、字段/时间/依赖校验结果聚合、镜头素材替换与素材类型选项、单镜头重新生成禁用原因与保留资产摘要、依赖版本范围与失效项列表、版本历史详情与前后差异摘要、只读版本视图构建、错误脱敏等纯函数。
  - 新增 `src/client/app/videoStudio/storyEditorModel.test.ts`：覆盖草稿同步、保存载荷、校验问题与禁用原因、依赖范围失效文案、镜头时间轴校验、素材替换、单镜头重生成摘要、版本差异与错误脱敏。
- 面板与样式：
  - 新增 `src/client/app/videoStudio/StoryEditorPanel.tsx`：`StoryEditorView` 渲染剧本/分镜计划/素材清单/版本历史四个页签；剧本页签支持逐段编辑标题、文案、时间轴、表演提示、镜头提示、发音指南与自动补齐；分镜页签为时间轴式镜头卡片，支持镜头字段校验、素材类型替换、镜头素材列表与单镜头重新生成；素材页签展示总费用/新生成/缓存命中/延后/任务总数、单镜头重新生成摘要与真实资产表格；版本历史页签通过 Host 产物接口按 artifactId 只读查看详情与差异，并支持复制版本摘要；全程展示 revision、审批状态、禁用原因、失效范围与可复制脱敏错误。
  - 新增 `src/client/app/videoStudio/storyEditorUi.test.tsx`：覆盖逐段编辑、校验问题与禁用原因、镜头卡片素材替换与单镜头重生成、素材汇总与不伪造百分比、只读版本历史与差异、可复制脱敏错误与加载/空态。
  - 新增 `src/client/app/videoStudio/storyEditor.css`：暖棕金主题、`.pa-root` 作用域、44px 点击区域、focus-visible、780px/560px 容器查询、窄屏长文本换行与防溢出、`prefers-reduced-motion` 降级。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：加载剧本、分镜计划、素材清单与产物版本，接入保存/批准/拒绝/单镜头重生成/刷新，处理 revision 冲突、外部新版本保留未保存草稿、依赖失效范围与 SSE 同步。
- 客户端传输契约：
  - 修改 `src/client/app/hostClient/openmontage.ts`、`src/client/app/hostClient/openmontage.test.ts`：补充剧本/分镜/素材/版本读取与更新、单镜头重新生成、审批/驳回路由封装及错误码/修订冲突映射测试。
- Host e2e：
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增“单镜头重生成保留无关资产、重新审批有效、旧新版本可读、旧下游阻塞”真实 Host 流程测试，覆盖单镜头重生成仅调用目标镜头工具、保留资产 ID 与磁盘字节不变、费用仅累加新生成资产、幂等重复请求不重复生成/计费、新修订待审批、旧新版本按 artifactId 读取、重新批准后有效以及旧上游未批准时阻塞下游。

## 实机验证（脱敏）

- 部署：关闭本机 Harness 后执行 `bash scripts/deploy.sh`，完成 Electron 44.11.5 / ABI 149 的 better-sqlite3 重编译、插件加载自校验；验证结束后恢复不带调试端口的正常 Harness 启动（调试端口关闭）。
- 真实 Host e2e：`regenerates a single scene through Host API preserving unrelated assets, supports re-approval and blocks stale downstream edits` 通过；单镜头重生成新增修订 r3、保留 5 项无关旁白资产、替换目标图解资产、费用仅累加新资产（总计 0.08）、重复请求返回相同资产 ID 且不重复计费；旧版本 r2/r4 与新版本均可按 artifactId 读取；旧剧本未批准时下游分镜/素材编辑被真实阻塞；重新审批后恢复可用。
- 实机 Harness 编辑器：
  - 验收前通过真实 Host API 在隔离临时数据目录构造虚构项目（虚构社区排练主题，合成测试 TTS/素材 runner 仅用于离线夹具，零付费），将产物与项目数据复制到本机 Harness 数据目录以便在真实 UI 中操作；未伪造成功结果或调用付费 API。
  - 打开 AI 视频工坊 → 虚构验收项目，编辑器渲染四个页签、5 个剧本文段、5 个分镜镜头卡片、素材清单与版本历史；剧本 r2 已批准、分镜 r2 已批准、素材 r3 待审批，时间轴与资产路径、缓存/延后/费用汇总、单镜头重生成摘要（保留无关资产 5 项、替换 diagram-scene-2-1、新生成 diagram-scene-2-1-r3）均来自真实 Host 产物。
  - 在界面修改剧本段落后出现未保存提示与失效范围“现有剧本批准失效，且分镜计划与素材清单都将基于旧剧本失效”；点击“保存剧本修订”真实调用 Host PATCH，Host 使用本机离线 Windows SAPI 重新测量 TTS 时长；首次尝试因实测 42.89s 超出目标 30s ±10% 被真实拒绝并展示 `SCRIPT_QUALITY_INSUFFICIENT`，调整文段后再次保存成功，生成 r3（待审批），界面通知实测 29.13 秒，项目修订 r11，原剧本批准与下游旧批准失效。
  - E06 编辑已批准剧本：保存 r3 后剧本页显示待审批，分镜页显示“分镜计划已失效 / 最新剧本 r3 尚未批准（待审批），分镜计划需基于已批准剧本重新生成”，素材页显示“素材清单已失效 / 上游分镜计划已失效”；“生成 / 重新生成分镜计划”与单镜头重生成按钮均被禁用并给出依赖未批准原因，素材清单批准/驳回按钮禁用。
  - 在界面点击“批准剧本”生成新批准产物 r4（已批准）；版本历史页只读列出 r4/r3/r2/r1，点击 r2 查看与最新版本差异（各段文案字数与时间码变化、总时长 28.752s → 29.129s，页面无输入控件）；切回分镜页重新生成分镜计划 r3（待审批，5 个镜头，校验通过），再点击批准分镜计划生成 r4（已批准），证明重新审批流程有效。
  - 越权访问：通过页面同源请求测试 `artifactId`/`assetId` 中含 `../`、反斜杠与绝对路径，以及跨项目 artifactId；接口分别返回 404 `RESEARCH_ARTIFACT_NOT_FOUND` 或 422 `ASSET_UNKNOWN_REFERENCE`，响应均不包含临时项目目录外的测试标记，未发生越权文件读取。
  - 响应式与可达性：实机 1280×774、768×774、600×774、390×844 四个视口下文档、`.pa-root` 与 `.pa-story` 均无横向溢出；页签可换行且高 44px，编辑器内可见按钮最小高度均不小于 44px；窄屏容器查询使网格与镜头卡片单列化；`prefers-reduced-motion: reduce` 下编辑器 599 个元素中待动画/过渡元素为 0。
  - 样式修复：初测 390px 时剧本页签按钮最小内容宽度导致 `.pa-story` 溢出 2px，为 `.pa-story__tab-btn` 增加 `min-width: 0` 与 `max-width: 100%` 后重新构建部署，四视口复测全部无横向溢出；同时补充该轮构建与 62 项相关测试全部通过。
- 版本与数据：验证使用虚构标题、虚构主题与离线合成夹具；未调用付费 API，未发起正式发布或远端任务；验证临时脚本、离线夹具与截图已清理。

## 实际测试命令与结果

- `pnpm build`：退出码 0；`tsc --noEmit` 通过；Vite 预览构建 4715 modules，CSS 176.24 kB、JS 9,418.38 kB；tsdown ESM 28 files 约 2628.72 kB、CJS `lib/client.js` 约 11.2 MB。
- `pnpm exec vitest run src/client/app/videoStudio src/client/app/hostClient/openmontage.test.ts src/host/openmontage/VideoStudioHost.e2e.test.ts --maxWorkers 4 --retry 0`：`12 files / 62 tests passed`。
- `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "regenerates a single scene" --maxWorkers 4 --retry 0`（此前实施阶段）：单镜头重生成 e2e 通过。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149；better-sqlite3 重编译与插件加载自校验通过；本地 better-sqlite3 恢复标准 Node ABI。
- 实机 Harness（CDP 驱动）：完成真实剧本保存与 TTS 校验、失效范围展示、剧本/分镜重新审批、版本历史与差异查看、越权访问检查、四视口响应式、按钮 44px 与减少动画检查；验证结束后恢复普通启动，主进程命令行无调试参数且 9222 端口关闭。

## 费用与远端任务记录

- 全程零付费 API 调用；无真实远端任务；仅使用本机 Harness、Host SQLite、真实 Host API、离线 Windows SAPI TTS 测量与离线合成夹具。
- 未做 git commit / push，未发布正式版本。
