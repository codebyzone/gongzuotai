# OpenMontage 接入最终验收与交接（T60）

- 验收版本：`dsh-paipiange@0.5.3`（仓库版本、`SBOM.json`、CHANGELOG、README、用户教程与第三方声明一致）
- 验收日期：2026-12-17
- 验收环境：Windows x64（本机 Harness Electron 44.11.5 / Node ABI 149；Node v24.16.0；FFmpeg/ffprobe 7.1）
- 自动核验报告：[evidence/T60/acceptance-report.json](evidence/T60/acceptance-report.json)
- 核验命令：`node docs/openmontage/evidence/T60/verify_t60.mjs`
- 结论：**PASS**。T01–T60 全部完成并通过验收；本报告为本地交付记录，未推送远端、未发布 npm、未自动创建 Git 标签或 Release。

## 1. 交付物

| 交付物 | 位置 | 说明 |
| --- | --- | --- |
| 源码 | 当前仓库 `main` 分支（T60 本地提交） | 提交前已执行敏感模式扫描；工作区中与 OpenMontage 无关的既有未提交文件保持原样未纳入 |
| 文档 | [README.md](../../README.md)、[USER_GUIDE.md](USER_GUIDE.md)、[PROGRESS.md](PROGRESS.md)、[acceptance 报告](ACCEPTANCE.md) | 使用教程、费用/许可与故障排查、逐任务验收记录与最终交接矩阵 |
| 任务清单 | [IMPLEMENTATION.md](../../IMPLEMENTATION.md) | T01–T60 复选框与 M0–M7 里程碑均为 `[x]`，无未勾选承诺项 |
| 候选发行包 | `.artifacts/dsh-paipiange-0.5.3.tgz`（未入库，构建产物） | 205 个文件，约 21 MB（解包约 40.8 MB），SHA-256 `8084252f0e0323c0a880d8f2251ef7f4891139da9ec1550350e237ef9fc5a787`；与当前构建产物一致，未发布 |
| 许可与 SBOM | [LICENSE](../../LICENSE)、[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)、[SBOM.json](../../SBOM.json) | MIT 插件；CycloneDX 1.5，255 npm 生产包 + 12 审计组件 = 267；OpenMontage AGPL 引擎/Bridge 不入包 |
| 真实媒体证据 | [T54 real-mp4](evidence/T54/real-mp4/)、[T55 real-mp4](evidence/T55/real-mp4/)、[T59 benchmark](evidence/T59/benchmark-report.json)、[真实截图](../../docs/screenshots/openmontage/) | 保留的本地渲染 MP4、脱敏报告与界面截图；其余流水线真实验收记录见各任务 `COMMANDS.md`（含规格/SHA，验收后已清理临时项目） |
| 隔离干净安装记录 | [T58 clean-install-report.json](evidence/T58/clean-install-report.json) | 独立 `DSH_HOME` + 独立 Electron 数据目录安装候选包与隔离引擎全流程 |

## 2. 功能成熟度与边界

### 2.1 已实现并实机验证（Windows x64 首版支持）

- 核心本地知识视频流水线 `animated-explainer`：主题研究/事实来源、创意方案与人工审批、剧本/配音文案、分镜、素材计划、剪辑/字幕/音轨、Remotion + FFmpeg 本地渲染、成片质检、预览/导出 MP4/SRT/封面/ZIP 与幂等素材库入库。
- 引擎与生命周期：隔离安装（固定 commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`、隔离 Node/Python）、取消/恢复、版本注册表与原子升级/回滚、项目级 SQLite+文件一致性备份恢复、安全卸载（默认保留项目/导出/源素材）。
- 复用既有后端：文字/图片 API、ComfyUI、TTS（含本机 Windows SAPI 与远程显式授权）、Muse2API（图像/视频异步、幂等与缓存复用）；不新增密钥存储，不展示密钥，不静默修改后端。
- 高级流水线与专用入口（详见第 3 节矩阵）、批量生产（并发 1–8、预算隔离、人工审批阻塞、单项失败隔离）、系列/角色资产/版本化模板库、高级本地渲染（预览 ≤640 宽与 16:9/9:16/1:1 多比例、去重复用）。
- 跨工坊草稿：公众号工坊 `gzh`、手绘漫画 `comic`、童话书 `storybook`、爆款文章 `hotspot` 仅创建草稿或按对应本地渲染路径执行，不修改原文、不自动扣费。
- 本地可观测性：生成/排队耗时、缓存命中、磁盘/渲染输出、token/费用、重操作耗时与资源中止；脱敏诊断只在本机聚合，默认无遥测外发；资源不足返回 507 `INSUFFICIENT_RESOURCES` 并保持 Host 响应。

### 2.2 实验性或受条件约束

- `darwin-arm64` / `linux-x64`：平台支持矩阵与安装校验值已实现，但无实机验证，界面明确标注实验性；其他平台/架构不支持安装隔离引擎（插件其余功能可用）。
- 远端模型/供应商能力取决于用户配置与真实探测；未配置或不可用时不出现可运行选项或显示禁用理由，不会回退到假结果。
- 商业化预留：本地批量已开放；配额与远程 Worker 仅为诊断/契约中的 `reserved` 状态，未启用，不强制云化。
- 视频翻译 `localization-dub` 的翻译仅支持本机回环 `muse2api` 或 loopback `llm-text`，TTS 使用本机 SAPI；唇同步保持 `lipsync_disabled_unverified`。

### 2.3 明确禁用或未支持

- `avatar-spokesperson` 数字人供应商：无已验证接口、授权头像/音色与唇同步能力，模板保持禁用并展示理由；不伪造数字人视频、不冒充实时视频通话。
- `animation` / `character-animation` 3D 镜头：422 `ANIMATION_3D_UNSUPPORTED`，仅开放本机 2D 确定性渲染。
- `screen_demo` 的 `synthetic_terminal` / Remotion TerminalScene 与 AI 模拟界面：未接入，仅开放真实用户录屏 `real_capture`。
- 渲染运行时 `hyperframes`、`3d`：`implemented:false / verified:false / selectable:false`，绕过 UI 调用返回 422 `RENDER_RUNTIME_UNVERIFIED`。
- 离线 ASR、远程素材检索/生成供应商、Mimi 唇同步、付费文生视频：未接入或禁用；转录仅来自源视频内嵌字幕或用户提供的时间码文本，缺失如实标注，不虚构说话内容。
- 旧平台专属真实用例（如非 Windows 的 SAPI 等）在离线测试中按条件跳过（1 个跳过文件 / 2 个跳过测试，与既有基线一致）。

## 3. 已开放流水线验收矩阵

| 流水线 / source_type | 开放能力 | 真实验收证据 | 结论 |
| --- | --- | --- | --- |
| `animated-explainer`（核心） | 完整阶段流水线、审批、检查点恢复、Remotion+FFmpeg 渲染与交付 | T15–T24、T32、T54（真实 MP4：`preview-320x180.mp4`、`aspect-9x16-720x1280.mp4` 及 ffprobe/SHA 报告）、T55（长路径渲染）、T59 真实 FFmpeg 基准 | 通过 |
| `gzh` 公众号文章 | 从已审核定稿文章创建草稿与提取面板，不自动渲染/扣费 | [T40 COMMANDS](evidence/T40/COMMANDS.md) 真实 Harness 界面与 DB 记录、自动化测试 | 通过 |
| `comic` 手绘漫画 | 动态漫画草稿 + 本机静图动画与中文配音渲染 | [T41 COMMANDS](evidence/T41/COMMANDS.md)：真实成片 720×960 / 7.488s / H.264+AAC / 140679 B，字幕与 Range/下载核验 | 通过 |
| `storybook` 童话书 | 页图动画渲染（单语/双语、复用已有配音、版本不覆盖） | [T42 COMMANDS](evidence/T42/COMMANDS.md)：中文版 720×900 / 7.988s / 123399 B SHA `6d1e131814c7…`；双语版 18.554s / 288784 B SHA `ca2ec83e3bf8…` | 通过 |
| `hotspot` 爆款文章 | 从缓存/收藏热点创建解说草稿并人工审批，不自动渲染/扣费 | [T43 COMMANDS](evidence/T43/COMMANDS.md)：3 个虚构草稿真实 Harness 验收、审批门禁与零费用记录 | 通过 |
| `github` GitHub 项目 | 基于真实 README/版本/真实截图创建宣传片草稿并本机渲染 | [T44 COMMANDS](evidence/T44/COMMANDS.md)：16:9 中文 1280×720 / 19s / 454348 B；9:16 双语 720×1280 / 19s / 476561 B，抽帧字幕入框与 Range/下载核验 | 通过 |
| `reference` 参考视频分析 | 本机 FFprobe/FFmpeg 镜头/节奏/关键帧分析、3 个差异化概念、真实关键帧预览渲染 | [T45 COMMANDS](evidence/T45/COMMANDS.md)：真实 12s / 1280×720 H.264/AAC 87182 B SHA `61ed9af5…`，sources 与关键帧 SHA 一致 | 通过 |
| `screen_demo` 产品演示 | 真实录屏导入、步骤放大/标注、solid/blur 画面遮蔽、敏感文本脱敏、本机 SAPI 旁白与 FFmpeg 渲染 | [T46 COMMANDS](evidence/T46/COMMANDS.md)：真实 4.00s / 1280×720 / 30fps / 85662 B SHA `82eadf3a…`，抽帧验证遮蔽与放大、volumedetect 与脱敏 | 通过 |
| `animation` | 动态图形 2D 动画草稿、真实 QA 与本地逐帧渲染 | [T47 COMMANDS](evidence/T47/COMMANDS.md)：真实 1280×720 / 2.40s / 101043 B SHA `38f834ac…`，QA 8 项通过、运动比例 22.37% | 通过 |
| `character-animation` | 角色动画 2D 草稿、角色 QA、真实渲染与单镜头重做 | [T47 COMMANDS](evidence/T47/COMMANDS.md)：真实 1280×720 / 2.40s / 95397 B；单镜头重做改变目标镜头 SHA、其他镜头不变、成片与 QA 再通过；3D 禁用 | 通过 |
| `cinematic` | 真实素材/音乐许可、连续性、预算、本机 FFmpeg 渲染 | [T48 COMMANDS](evidence/T48/COMMANDS.md)：1280×720 / 2.40s / 236320 B SHA `ba9776bf…`，音乐已混音、licenses/budget/sources 完整 | 通过 |
| `hybrid` | 混合素材模板、静音显式 opt-out、本机渲染 | [T48 COMMANDS](evidence/T48/COMMANDS.md)：1080×1080 / 1.50s / 190842 B SHA `078a63bc…`，`musicMode: silent_opt_out` | 通过 |
| `documentary-montage` | 纪录片多 hero 镜头/连续性、音乐许可、本机渲染 | [T48 COMMANDS](evidence/T48/COMMANDS.md)：720×1280 / 2.80s / 220059 B SHA `8432ce19…`，`musicMixed: true`、预算/许可记录完整 | 通过 |
| `clip-factory` | 授权长视频 + 带时间码转录确定性候选切片、安全区字幕与竖屏渲染 | [T49 COMMANDS](evidence/T49/COMMANDS.md)：2 个真实候选 720×1280（177687 B / 61092 B），原时间码/逐字字幕保留，零付费/远端 | 通过 |
| `podcast-repurpose` | 播客转录切片、显式说话人、候选渲染 | [T49 COMMANDS](evidence/T49/COMMANDS.md)：2 个真实候选 1280×720（169505 B / 58955 B），原时间码与说话人保留 | 通过 |
| `talking-head` | 真实口播素材剪辑、授权与成本确认、人工唇同步复核、本机 FFmpeg 与逐字字幕 | [T50 COMMANDS](evidence/T50/COMMANDS.md)：真实 720×1280 / 9.00s / 995593 B SHA `7f08a349…`，不克隆声音/不合成口型 | 通过 |
| `avatar-spokesperson` | 仅保留禁用模板与真实禁用理由（无已验证供应商/授权/唇同步） | [T50 COMMANDS](evidence/T50/COMMANDS.md)：界面显示 `provider_lipsync_unverified`，provider 全部不可用、提交禁用 | 未开放（明确禁用） |
| `localization-dub` | 时间码转录→本机回环翻译→本机 SAPI TTS 对齐→FFmpeg 保留原画面替换音轨 | [T51 COMMANDS](evidence/T51/COMMANDS.md)：真实 8s 640×360 成片 682618 B（译）与 637358 B（原），双语 SRT/ASS、逐字对齐与 Range 核验；付费调用 false | 通过 |

补充能力验收：

- 批量生产、预算隔离、人工审批阻塞与高级多比例渲染（`local-ffmpeg` 已开放，`hyperframes`/`3d` 禁用）：[T53 COMMANDS](evidence/T53/COMMANDS.md) 真实 Harness 多比例输出与复用、自动化 E2E。
- 系列、角色资产与模板版本库：[T52 COMMANDS](evidence/T52/COMMANDS.md) 真实界面创建系列/资产/模板、同系列两个独立项目与批量草稿、不可变绑定快照。

## 4. 自动化、构建与实机回归

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `pnpm typecheck` | 退出码 0 |
| 生产构建 | `pnpm build` | 退出码 0（仅既有 chunk 体积警告）；`lib/client.js` 12,593.88 kB、`lib/index.js` 4,063.12 kB、`lib/index.d.ts` 202.91 kB |
| SBOM 门禁 | `pnpm sbom:check` | PASS（255 npm 生产包 + 12 审计组件 = 267） |
| 全量离线回归 | `PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot` | 退出码 0；Test Files `213 passed | 1 skipped (214)`，Tests `1611 passed | 2 skipped (1613)`，389.22s |
| T60 证据核验 | `node docs/openmontage/evidence/T60/verify_t60.mjs` | PASS（文档/版本/许可/截图/真实 MP4 ffprobe 与 SHA/候选包清单/敏感扫描/T59 报告/任务勾选） |
| 实机部署 | `bash scripts/deploy.sh` | 退出码 0；Electron 44.11.5 / ABI 149；`[verify] better-sqlite3 OK, result = 42`、`[verify] dsh-paipiange OK, version = 0.5.3` |
| 实机界面 | 真实 Harness 重启后运行（5 个进程） | 插件正常加载；各任务真实界面验收记录见对应 `COMMANDS.md`（含 1280×774/窄屏/减少动画检查） |
| 干净隔离安装 | T58 独立 `DSH_HOME` + Electron 数据目录 | 候选包安装、引擎 7 阶段安装完成、界面就绪、未配置模型时显示真实缺口 |

### 4.1 可复现命令

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm sbom:check
pnpm build
PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot
pnpm exec vitest run --config docs/openmontage/evidence/T59/vitest.real.config.ts --retry 0 --reporter=dot
node docs/openmontage/evidence/T60/verify_t60.mjs
npm pack --pack-destination .artifacts --ignore-scripts   # 输出候选包 .artifacts/dsh-paipiange-0.5.3.tgz
```

## 5. 安全、隐私、许可与费用

- 费用：默认零付费；所有真实渲染证据均声明 `paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`（`localization-dub` 真实实机验收仅调用用户本机回环 Muse2API 翻译 1 次，仍为 `paidCalls:false`）。远端模型/素材/TTS 需显式审批、预算与授权。
- 遥测：T59 诊断仅本机聚合，`externalTransmission:false`、`paidCalls:false`、`remoteCalls:0`，无默认外发；诊断输出经脱敏，不含绝对路径、项目标题或文件名。
- 隐私：敏感文本（密钥、邮箱、手机号、证件号、用户目录等）在导入/UI/数据库/工作区自动脱敏并仅保留计数；验收证据均为虚构/匿名/合成内容，真实 MP4 与报告不含本机绝对路径或用户数据。
- 安全审查：[T56 COMMANDS](evidence/T56/COMMANDS.md) 与 [audit-report.json](evidence/T56/audit-report.json)：`pnpm audit` 与 `pnpm audit --prod` 均为 0 漏洞；依赖版本固定；项目删除拒绝运行中项目并清理工作区；路径/SSRF/权限/敏感字段校验有测试覆盖。
- 许可：插件 MIT；npm 包不含 OpenMontage AGPL-3.0 引擎/Bridge 源码、Python venv、隔离 Node、模型权重、FFmpeg/Remotion 二进制或 `.woff2` 字体；Remotion 双重许可与 Company License 条件、FFmpeg GPLv3 外部边界、字体 OFL-1.1 及完整 `OFL.txt`/`LICENSES.md` 已在 [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) 说明（工程审查，不构成法律意见）。

## 6. 已知限制与后续事项

1. 跨平台：仅 Windows x64 实机验证；macOS arm64 / Linux x64 为实验性未实机验证；其他平台仅禁用隔离引擎安装，不阻塞既有插件功能。
2. 未支持/禁用能力见 2.3；若未来要开放 3D、HyperFrames、数字人、远程媒体供应商、商业配额/远程 Worker 或捆绑 AGPL/FFmpeg/字体/模型，须补齐真实能力验证、授权与许可审查并更新 SBOM/声明后重新验收。
3. 干净安装为同机隔离 profile 验收，非全新物理机；模型后端按隐私/费用要求未配置真实生产密钥，本地渲染链路由 T54/T55/T59 与各流水线真实验收覆盖。
4. 各流水线真实样片验收后已从运行中的 Harness 清理（避免在用户数据库/工作区残留测试项目）；规格、大小、SHA-256 与操作步骤保留在对应 `COMMANDS.md`；仓库保留 T54/T55 真实 MP4 与 T32 真实截图作为可分发证据。
5. 候选包 `.artifacts/dsh-paipiange-0.5.3.tgz` 未发布 npm、未 push/tag/Release；是否发布由用户确认后执行（需先 bump 版本，因为 0.5.3 已存在下游发布流程约束请按发布规范处理）。

## 7. 交接入口

- 用户上手：[USER_GUIDE.md](USER_GUIDE.md)（准备环境 → 安装插件/引擎 → 配置后端 → 流水线使用 → 升级/备份/卸载 → 故障排查）
- 逐任务实现与测试细节：[PROGRESS.md](PROGRESS.md) 与 `docs/openmontage/evidence/T02`–`T60`
- 最终自动核验：[evidence/T60/verify_t60.mjs](evidence/T60/verify_t60.mjs) 与 [evidence/T60/acceptance-report.json](evidence/T60/acceptance-report.json)
