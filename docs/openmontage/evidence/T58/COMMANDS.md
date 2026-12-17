# T58｜文档、使用教程与发行包 — 验收记录

## 实现范围

- 使用教程与文档：
  - 新增 `docs/openmontage/USER_GUIDE.md`：覆盖适用版本与平台、干净机器准备、插件安装（含 Harness pnpm 11 实测步骤）、隔离引擎安装、模型/供应商复用、AI 视频工坊操作、跨工坊入口、高级渲染/批量/模板库、升级/回滚/备份/恢复/卸载、费用与许可、真实截图与真实 demo/证据链接、故障排查。
  - 更新 `README.md`：版本钉定 `0.5.3`、`dsh plugin --profile desktop add` 命令、pnpm 11 `allowBuilds: esbuild` 与 `dsh.profile.bundles` 说明、OpenMontage 视频工坊章节、真实截图展示、费用/许可边界与 FAQ。
  - 更新 `docs/install.md`：版本钉定 `0.5.3`、候选包构建（`pnpm release` / `pnpm sbom:check`）、干净的 Windows x64 安装步骤、发行包内容审查、pnpm 11 esbuild 构建允许与 bundle 启用步骤，并修复既有相对链接。
  - 更新 `docs/troubleshooting.md`：新增 OpenMontage 插件/引擎安装失败、平台不支持/实验性、能力与模型分组、生命周期阻止/恢复失败、成片预览/导出问题；补充 `ERR_PNPM_IGNORED_BUILDS` 与 bundle 未启用排查。
  - 更新 `CHANGELOG.md`：整理未发布版本 OpenMontage 新增/变更/修复条目。
  - 真实截图：从 T32 实机验收证据精选 6 张脱敏虚构项目截图/抽帧到 `docs/screenshots/openmontage/`（`edit-compose-r4-1280.png`、`delivery-ready-1280.png`、`delivery-exported-1280.png`、`delivery-390.png`、`rendered-frame-01-hook.jpg`、`rendered-frame-04-climax.jpg`）。
- 发行包与审查证据：
  - 新增 `docs/openmontage/evidence/T58/package-audit.json`、`package-files.txt`、`clean-install-report.json`。
  - 候选包仅输出到 `.artifacts/dsh-paipiange-0.5.3.tgz`，未发布 npm、未打 tag、未 push。
  - 修改 `IMPLEMENTATION.md` 仅将 T58 复选框改为 `[x]`；更新 `docs/openmontage/PROGRESS.md` 总览与 T58 记录。

## 发行包清单审查

- 构建命令：`pnpm build`（`pnpm typecheck && pnpm build:preview && pnpm build:plugin`）退出码 0；`lib/client.js` 12,539.49 kB、`lib/index.js` 4,021.89 kB、`lib/index.d.ts` 200.25 kB（仅既有 chunk 体积警告）。
- 清单命令：`npm pack --dry-run --json --ignore-scripts` 与 `npm pack --pack-destination .artifacts --ignore-scripts`；tarball 解包到 `.artifacts/t58-unpacked/package` 后检查文件名、扩展名、文本内容。
- 结果：
  - `dsh-paipiange@0.5.3`：205 个文件，packed 21,184,598 B，unpacked 40,663,797 B；tarball SHA-256 `327d3131a3bf01fa8eb981a4c36f262630c676726dc5b48ea4c4752f03d4a69e`。
  - 入口 SHA-256：`lib/index.js` `d8d31e140af550e86b1ad69aa0fd9bd01f1359bec7d3b89ad37f9fd3095bee29`，`lib/client.js` `a6ee4b04f028036bb15590d1311efffa1ca5873a5543b0de47163c10ed15c1f6`，`lib/index.d.ts` `6c2d26e5f2baaaf10a7c809cbd1760d9115a2573b6d8ee018b11f0cc5f037652`，`package.json` `3c47fc3a96bf944b0c4ca5f3f13ae9b4a4ab971410b3ebd0347218c654e7199b`。
  - 顶层只包含 `CHANGELOG.md`、`LICENSE`、`README.md`、`SBOM.json`、`THIRD_PARTY_NOTICES.md`、`cordis.patch.yml`、`engines/`、`lib/`、`locale/`、`package.json`。
  - 不含：`.env`/`.env.*`、SQLite 数据库、日志、OpenMontage 引擎/Bridge 源码、Python venv、`node_modules`、`__pycache__`/`.pyc`、`.woff2` 字体、本机用户绝对路径；未发现真实 API Key/Token/私钥。
  - 敏感模式扫描仅命中 `lib/videoEngine/scripts/self-test.mjs` 的测试夹具（`sk-mock-secret-987654321`、`secret-test-key-9988`），非真实凭证。
  - 包内 `lib/videoEngine/` 为既有的 vendored 本地视频引擎资源（含两份旧本地 TTS Python helper 脚本与 `lib/native` 下的 better-sqlite3 预编译二进制）；不属于 OpenMontage AGPL 引擎或 Bridge 源码。`lib/index.js` / `lib/index.d.ts` 中的 OpenMontage 字样为编译后的协议标识/声明。
  - 包内包含 `THIRD_PARTY_NOTICES.md`、`SBOM.json`、khazix `LICENSE`/`NOTICE`、字体 `LICENSES.md`/`OFL.txt`。

## 自动化验证命令及结果（Windows x64）

- `pnpm typecheck`：退出码 0。
- `pnpm sbom:check`：PASS（255 个 npm 生产包 + 12 个审计外部/内嵌组件 = 267）。
- `PAIPIANGE_OFFLINE=1 pnpm exec vitest run src/host/package.test.ts --reporter=dot`：1 file / 4 tests passed（打包白名单、exports、inject、无 better-sqlite3 运行时依赖契约）。
- `PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot`：退出码 0；Test Files `211 passed | 1 skipped (212)`，Tests `1600 passed | 2 skipped (1602)`，耗时 391.81s；无失败，跳过项与 T57 基线一致。
- 文档相对链接检查（README / CHANGELOG / install / troubleshooting / USER_GUIDE）：全部本地链接存在。
- 具体命令、计数与哈希见 `package-audit.json`、`package-files.txt`、`clean-install-report.json`。

## 干净机器/隔离 profile 安装验证（Windows x64，候选 tarball）

在既有 Windows 主机上创建独立纯 ASCII 临时 `DSH_HOME` 与独立 Electron `user-data-dir`，模拟干净 profile（不读取真实 profile 的插件、配置或密钥），按教程步骤执行：

1. 启动并退出一次隔离 Harness 初始化 `desktop` profile（生成默认 `package.json`、`pnpm-workspace.yaml` 等）。
2. 首次用 Harness 内置 CLI 安装候选 tarball：`dsh plugin --profile desktop add <候选tgz>`。
   - 实际结果：退出码 1，报 `ERR_PNPM_IGNORED_BUILDS`（`esbuild@0.28.1` 构建脚本被 pnpm 11 默认拦截）；包已下载但命令失败、bundle 未加入。已据此更新安装教程与故障排查。
3. 在隔离 profile 的 `pnpm-workspace.yaml` 追加 `allowBuilds:\n  esbuild: true` 后重试同一安装命令：退出码 0，`node_modules/esbuild postinstall: Done`，安装 `dsh-paipiange 0.5.3`。
4. 确认 CLI 只转发 pnpm，不会自动修改 `dsh.profile.bundles`；按教程把 `"dsh-paipiange"` 加入隔离 profile 的 `dsh.profile.bundles` 后重启隔离 Harness。
5. 通过隔离 Harness 页面验证：
   - 侧栏出现「拍片哥工作台」；工作台首页渲染；左侧可见「AI 视频工坊」；
   - 设置中心出现「OpenMontage 引擎与供应商」「平台支持：Windows x64 · 首版支持」；
   - 未安装引擎时显示真实缺口与「确认安装引擎」，不伪造就绪。
6. 在隔离 profile 设置面板点击「确认安装引擎」并确认：安装任务依次完成 7 个阶段（获取固定 commit 仓库、准备隔离 Node、创建隔离 Python 环境、安装 Python 依赖、安装合成器依赖、校验版本与依赖、激活已验证引擎），最终界面显示 `已完成 / 100%`。
   - 引擎诊断显示：`已就绪`、引擎状态 `已安装并就绪`、渲染依赖 `FFmpeg / ffprobe 就绪`、Agent 运行器 `可用`；隔离 Python 3.11.15、隔离 Node v22.23.4、ffmpeg/ffprobe 7.1、仓库 commit 匹配且 `正常`；已安装版本 1 个，活动版本 `f8caaff1a75e4ebd231748890d311dd7bed89e41`。
   - 真实能力快照显示引擎/渲染依赖/Agent 可用，付费生成明确显示「付费生成供应商尚未接入」；干净 profile 无模型配置（未填写任何真实密钥）。
   - 脱敏报告：`docs/openmontage/evidence/T58/clean-install-report.json`。
7. 验证结束后关闭隔离 Harness 并删除临时隔离目录与 Electron 数据，恢复本机普通模式 Harness；调试端口 9223 已关闭，未写入真实用户项目或密钥。

## 费用与隐私说明

- 全程未调用付费 API、未发起付费生成任务、未使用生产密钥、未发布 npm、未推送 git、未打 tag。
- 干净 profile 安装仅使用公开依赖源/GitHub/Node.js 分发站与本机 git/uv/ffmpeg；不触碰真实 profile 数据。
- 证据仅保存脱敏计数、布尔值、哈希与文件清单，不含用户名、绝对路径、会话内容或用户素材；截图来自 T32 虚构项目，已人工检查无敏感信息。
- 临时验证脚本与隔离目录已清理；`.artifacts` 为未跟踪构建输出。

## 已知限制与后续事项

- 干净安装验证是在既有 Windows 主机上用独立 `DSH_HOME` + 独立 Electron 数据目录模拟干净 profile，并非全新物理机；真实全新机器仍需按 `docs/install.md` 准备 Harness、Git、uv/Python 3.11、FFmpeg/ffprobe 与网络。
- 为避免写入真实密钥与付费调用，隔离干净 profile 未配置模型后端；已验证引擎/渲染/Agent 就绪并可进入项目阶段，真实本地渲染流水线由 T55 实机工作流验证覆盖；正式使用时按教程在「后端管理」配置模型。
- 候选包仅输出 `.artifacts/dsh-paipiange-0.5.3.tgz`；由于用户未授权，未执行 npm publish 或 git tag/push。
- 下一可执行任务：T59（性能、可观测性与商业化预留）。
- 未做 git push，未发布正式版本。
