# T56｜安全、隐私、开源和商用发布审查 — 验收记录

- 审核人：Paipiange Codex
- 审核日期：2026-12-17
- 结论：当前发行形态（MIT 插件仓库与 npm 包）下无已知未处置的阻塞级漏洞/许可证风险；相关许可、源码边界与第三方通知满足发行形式要求。本文档为工程审查记录，不构成法律意见。

## 实现范围

- 依赖扫描与版本固定：
  - `package.json`：`vitest` 升级 `3.2.4` → `4.1.12`；增加 `pnpm.overrides` 固定 `ws@<8.23.0 → 8.23.2`、`cross-spawn@<7.1.2 → 7.1.2`、`semver@>=7.0.0 <7.8.6 → 7.8.6`、`tar@<8.1.9 → 8.1.9`；刷新 `pnpm-lock.yaml`。
  - 最终 `pnpm audit --json` 与 `pnpm audit --prod --json` 均退出码 0，漏洞计数为 0（全量 506 依赖 / 生产 305 依赖）。
- SBOM 与机器可读清单：
  - 新增 `scripts/generate-sbom.mjs`：从 `package.json` + `pnpm licenses list --prod --json` 生成确定性 CycloneDX 1.5 JSON，不含本机绝对路径；非标准 Remotion 许可元数据保守归类为 `Remotion License` 并保留原始声明；额外记录 12 个内嵌/外部审计组件（AGPL 引擎/Bridge、FFmpeg、Node、HyperFrames、OFL 字体、vendored videoEngine/better-sqlite3、khazix、gzh-pipeline、StoryDiffusion）；支持 `--check`。
  - 新增 `SBOM.json`：267 个组件（255 个生产 npm 包 + 12 个审计组件），SHA-256 `31e7680558403de119f281500425473f9fa720f6f0cad9a3caeb07d631780bc1`。
  - 修改 `package.json`：新增 `sbom` / `sbom:check` 脚本；`SBOM.json` 加入 `files`；`prepack`、`prepublishOnly`、`release` 与 CI/发布 workflow 加入 `pnpm sbom:check` 门禁。
  - 修改 `src/host/package.test.ts`：打包白名单契约测试加入 `SBOM.json`。
- 许可证、AGPL 与商用审查：
  - 重写 `THIRD_PARTY_NOTICES.md`：记录审核人/日期、发行范围、267 组件许可证分布、生产依赖清单、Remotion License 双重许可与 Company License 条件（含 `@remotion/effects` 的 `UNLICENSED` 元数据说明）、OpenMontage/Bridge AGPL-3.0 隔离与源码提供义务、FFmpeg GPLv3/Node/HyperFrames 外部不打包边界、vendored `dsh-video-workbench`/khazix/gzh-pipeline/StoryDiffusion、Lemo 本地参考不跟踪不分发、RedFox 外部 API、字体 OFL 与运行时下载许可。
  - 修正字体许可分发：新增 `src/host/videoEngine/packages/shared/fonts/OFL.txt`（SIL OFL 1.1 全文）；更新 `LICENSES.md`；修改 `src/host/videogen/remotionEngine.ts`，运行时下载字体时同步下载 `LICENSES.md` 与 `OFL.txt`，四个文件（两份 woff2 + 两份许可）均校验 SHA-256；npm tarball 不含 `.woff2`，`lib/videoEngine/packages/shared/fonts/` 保留两份许可文本。
  - 更新 `docs/openmontage/adr/0001-integration-boundary.md` §4/§5/§6：记录 T56 处置与当前发行边界，外部 AGPL/商用捆绑/网络服务形态仍需法务复核。
  - 更新 `README.md` 指向 SBOM 与安全策略。
- 安全、隐私、数据删除与远端外发：
  - 修改 `src/host/openmontage/ProjectWorkspace.ts`：新增 `deleteProjectWorkspace(projectId): boolean`，校验项目目录非符号链接且真实路径位于项目根内后删除；`discardNewProject` 复用。
  - 修改 `src/host/openmontage/OpenMontageApiService.ts`：`mode: delete` 在删除 SQLite 记录前清理项目工作区并返回 `workspaceRemoved`；拒绝运行中状态；设置 API 接受并校验 `ttsVoiceId`（≤200 字符、trim）与 `ttsRemoteConsent`（布尔）。
  - 修改 `src/client/app/hostClient/openmontage.ts`、`src/client/app/videoStudio/projectReviewModel.ts`、`ProjectEditorPanel.tsx`：项目编辑表单新增音色 ID 与「远程 TTS 外发授权」显式勾选（默认关闭、附说明），提交 payload 与校验同步。
  - 修改/新增测试：`ProjectWorkspace.test.ts`、`HostApi.e2e.test.ts`、`projectReviewModel.test.ts`、`projectReviewUi.test.tsx` 覆盖工作区清理、`workspaceRemoved`、TTS 授权字段校验与界面文案。
  - 重写 `SECURITY.md`：支持版本更新为 0.5.x，记录 Host 侧密钥、本地数据、删除语义、远端外发/付费保护、OpenMontage 隔离、供应链门禁与已知限制。
- 测试稳定性：
  - 修改 `src/host/openmontage/RenderOutput.e2e.test.ts`：为真实 FFmpeg 多比例转码重型用例显式设置 `120_000ms` 超时，避免全量并发下超过默认 5s 超时。

## 发行包与隐私检查

- `npm pack --dry-run --json --ignore-scripts`：205 个文件，packed 21,161,510 B，unpacked 40,553,696 B。
- 包内包含：`SBOM.json`、`THIRD_PARTY_NOTICES.md`、`LICENSE`、`README.md`、`CHANGELOG.md`、`engines/writing-styles/khazix/{LICENSE,NOTICE}`、`lib/videoEngine/packages/shared/fonts/{LICENSES.md,OFL.txt}`。
- 包内不含：`.woff2` 字体、`.env`、SQLite 数据库、日志、venv/`node_modules`、`__pycache__`/`.pyc`、OpenMontage 引擎/Bridge 源码。
- 变更文件敏感信息扫描（API Key/Token/私钥/本机绝对路径等模式）：未命中；staged diff 在提交前再次检查。

## 自动化与实机验证命令及结果（Windows x64）

- 审计与 SBOM：
  - `pnpm audit --json`：退出码 0，`vulnerabilities` 全 0，`dependencies=506`。
  - `pnpm audit --prod --json`：退出码 0，`vulnerabilities` 全 0，`dependencies=305`。
  - `pnpm sbom:check` / `node scripts/generate-sbom.mjs --check`：PASS；255 npm 生产包 + 12 审计组件 = 267。
- 类型检查与构建：
  - `pnpm typecheck`：退出码 0。
  - `pnpm build`：退出码 0（仅既有 chunk 体积警告）；`lib/client.js` 12,494.57 kB、`lib/index.js` 3,966.98 kB、`lib/index.d.ts` 199.29 kB。
- 聚焦回归：
  - `PAIPIANGE_OFFLINE=1 pnpm exec vitest run src/host/openmontage/ProjectWorkspace.test.ts src/host/openmontage/OpenMontageSecurity.test.ts src/client/app/videoStudio/projectReviewModel.test.ts src/client/app/videoStudio/projectReviewUi.test.tsx --reporter=dot`：4 files / 37 tests passed。
  - `PAIPIANGE_OFFLINE=1 pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts --retry 0 --reporter=dot -t "supports project CRUD"`：1 passed | 18 skipped。
  - `PAIPIANGE_OFFLINE=1 pnpm exec vitest run src/host/package.test.ts --reporter=dot`：1 file / 4 tests passed。
  - `PAIPIANGE_OFFLINE=1 pnpm exec vitest run src/host/openmontage/RenderOutput.e2e.test.ts --retry 0 --reporter=dot`：1 file / 2 tests passed（8.12s）。
- 全量离线测试：
  - `PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot`
  - 结果：退出码 0；Test Files `209 passed | 1 skipped (210)`，Tests `1588 passed | 2 skipped (1590)`，耗时 607.89s；无失败，跳过项与 T55 基线一致。
- 真实 Windows Harness Electron 部署：
  - `bash scripts/deploy.sh`：退出码 0，7 阶段完成。
  - Electron 44.11.5 / ABI 149；重新编译 better-sqlite3；实机校验输出 `[verify] better-sqlite3 OK, result = 42`、`[verify] dsh-paipiange OK, version = 0.5.3`；本地 better-sqlite3 已恢复标准 Node ABI（Node 直接查询成功）。
  - 部署包与本地构建一致：`lib/client.js` SHA-256 `ad8cfd88f44b0823bd709a169f5e75e0edaa68d21e0405228d2ab366acda28a7`；`lib/index.js` SHA-256 `b5ba00e313a818043b11b03b961637b1222f3e198e2e355ae12e28ff080e92a3`。
  - Harness 已按普通模式重启（4 个进程运行），未保留调试端口。

## 脱敏、数据删除与远端外发说明

- 远端 TTS：Host 仅在项目 `ttsRemoteConsent === true` 时发送旁白文本；项目编辑 UI 新增显式勾选与说明（默认关闭，本地 TTS 无需授权，参考图与配音文件不会因此外发）。`ttsVoiceId` 最长 200 字符并 trim。
- 远程图像/视频：导入审核界面已有逐项勾选确认；未确认不发送素材到远端模型。
- 项目删除：必须显式 `confirm: true` 且 `expectedRevision` 匹配；运行中任务拒绝删除；`delete` 模式先安全删除工作区再删数据库记录并返回 `workspaceRemoved`，`archive` 保留工作区；路径越界/符号链接拒绝。
- 日志与证据：使用虚构/合成数据，不包含本机绝对路径、用户名或用户创作内容。

## 审核结论、限制与费用说明

- 阻塞级漏洞：无（两套 audit 均 0 vulnerabilities）。
- 阻塞级许可证风险（当前发行形态）：无未处置项；MIT 插件包不分发 AGPL 引擎/Bridge、Remotion 源码/二进制、FFmpeg GPLv3 二进制、HyperFrames 或字体文件；所有外部组件义务已记录。
- 非阻塞/后续注意：
  - 超过 3 人的营利性使用方使用 Remotion 视频渲染需自行评估/购买 Company License；`@remotion/effects@4.0.542` package.json 元数据为 `UNLICENSED`，SBOM 保守归入 Remotion License，商业使用如有疑问需向 Remotion 官方确认。
  - 对外分发 OpenMontage 引擎/Bridge 或其修改版时须履行 AGPL-3.0 许可与完整对应源码提供义务；如向网络用户提供修改版服务须评估 AGPL §13。
  - FFmpeg GPLv3 二进制由用户环境提供，不随包分发；HyperFrames 当前禁用且不打包。
  - 本审查不是法律意见；若改变发行形态（捆绑上述组件、对外网络服务、内置素材/模型），需重新法务审查并更新 `SBOM.json`/`THIRD_PARTY_NOTICES.md`。
- 费用与远端任务：未调用任何付费 API、未发起付费生成任务、未使用生产密钥、未发布 npm/Git；`pnpm audit` 仅查询 npm 公共漏洞库；部署仅针对本机 Harness。
- 下一可执行任务：T57（升级、回滚、备份与卸载）。
- 未做 git push，未发布正式版本或 npm 包。
