# T54｜自动化测试与 CI 门禁 — 验收记录

## 实现范围

- 离线/mock CI 门禁：
  - 新增 `src/test/offlineGuard.ts`：当 `PAIPIANGE_OFFLINE=1` 时替换测试进程 `globalThis.fetch`，阻断所有非回环 `http:`/`https:` 请求（放行 `localhost`、`127.0.0.1`、`::1`、`[::1]`、`::ffff:127.0.0.1`）。
  - 新增 `src/test/offlineGuard.test.ts`：验证外部请求与 `Request` 对象被拒绝且不会到达基础 fetch，回环地址放行。
  - 修改 `vitest.config.ts`：仅在 `PAIPIANGE_OFFLINE=1` 时挂载离线守卫，本地普通测试行为不变。
  - 修改 `.github/workflows/ci.yml`：顶层设置 `PAIPIANGE_OFFLINE: '1'`（不引入任何生产密钥）；增加 Python 3.11、`jsonschema>=4.19,<5`、主仓库 bridge 协议夹具测试、FFmpeg/FFprobe 缺失时安装步骤；保留 `pnpm typecheck`、`pnpm test`、`pnpm build`、单 chunk 契约与 `npm pack --dry-run`。
- 跨平台测试适配：
  - 新增 `src/host/openmontage/testEnvironment.ts`：探测本机 `ffmpeg`/`ffprobe` 与 Windows SAPI 可用性。
  - 修改 `src/host/openmontage/RenderOutput.e2e.test.ts`、`src/host/openmontage/LocalizationDub.e2e.test.ts`、`src/host/openmontage/ScreenDemo.e2e.test.ts`：将原来缺 FFmpeg/Windows SAPI 时抛错改为 `skipIf`，使 Linux CI 可跳过平台专属真实音视频用例而不是失败；其他已有平台条件用例保持原有 skip 策略。
- Bridge Python tests / schema fixtures：
  - 新增 `docs/openmontage/protocol/fixtures/` 12 个虚构脱敏 JSON 夹具：5 个合法 request/reply/event，7 个非法方法/版本/额外字段/result+error 并存/错误码格式/event seq/时间戳。
  - 新增 `tests/bridge/test_bridge_protocol_fixtures.py`：使用 `jsonschema` `Draft202012Validator` + `FormatChecker` 校验 schema 本身、15 个 method、合法/非法夹具、超长错误消息与过短 requestId。
  - 修改 `.gitignore`：忽略 `__pycache__/` 与 `*.pyc`，避免 Python 测试缓存进入仓库。
- 独立 opt-in 实机测试脚本：
  - 新增 `scripts/test-real.mjs` 与 `package.json` 的 `test:real`：不会被 `pnpm test` 或 CI 自动调用；支持 `--list`、`--dry-run`、`--suite/--only id[,id]`。
  - 套件：`protocol`（主仓库协议夹具）、`bridge-unit`（可选本地 AGPL bridge 单元测试，不回拷主仓库）、`render`、`render-evidence`、`media`、`engine`、`bridge-real`；缺失引擎/bridge 时明确 SKIP；所有 Vitest 子进程带 `PAIPIANGE_OFFLINE=1` 防止误发外部/付费请求。
  - 新增 `docs/openmontage/evidence/T54/verify_real_render.real.ts` 与 `docs/openmontage/evidence/T54/vitest.real.config.ts`：临时 SQLite + 虚构项目 + 本机 FFmpeg 合成源视频，验证运行时目录、预览、预览复用、9:16 输出、ffprobe 尺寸/编码与 SHA-256，独立保存真实 MP4 与脱敏报告。

## 自动化验证命令与结果（本机 Windows，均无付费/外部网络调用）

- `pnpm typecheck`：退出码 0。
- `pnpm build`：退出码 0（仅既有 chunk 体积警告）；`lib/client.js`、`lib/index.js`、`lib/index.d.ts` 存在，`lib/client.js` 无动态 `import(` 拆分，footer 保持 `return { name, inject, apply }`（单 chunk 契约检查 PASS）。
- `python -X utf8 -m unittest discover -s tests/bridge -p "test_*.py" -v`：5 tests OK。
- `PAIPIANGE_OFFLINE=1 pnpm vitest run src/test/offlineGuard.test.ts`：1 file / 2 tests passed。
- `PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot`：退出码 0；Test Files `208 passed | 1 skipped (209)`，Tests `1582 passed | 2 skipped (1584)`，耗时 358.01s；无失败。跳过项与改动前基线一致（1 个跳过文件 / 2 个跳过测试，均为既有平台/条件用例）。
- 核心回归聚焦：`pnpm vitest run src/host/openmontage/BatchProduction.e2e.test.ts src/host/openmontage/HostApi.e2e.test.ts src/host/openmontage/OpenMontageSecurity.test.ts src/host/openmontage/CostProtection.test.ts src/host/openmontage/CheckpointSync.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts src/host/storage/videoProjectProductionRepository.test.ts`：7 files / 84 tests passed。
- `node scripts/test-real.mjs --list` 与 `--dry-run --suite protocol,bridge-unit,render,render-evidence,media,engine,bridge-real`：列出/解析 7 个套件正常。
- `node scripts/test-real.mjs --suite protocol,render-evidence`：PASS（协议 5 tests；生成真实 MP4 证据与报告）。
- `node scripts/test-real.mjs --suite bridge-unit,render`：PASS（本地 bridge redact 2 tests + protocol/cost-gate 8 tests；RenderOutput E2E 2 tests，6.69s）。
- `node scripts/test-real.mjs --suite engine,bridge-real`：PASS（engine：Workflow E2E 1 file / 2 tests，274.5s；bridge-real：T09 真实 bridge 1 test，62.3s，生成脱敏报告 `docs/openmontage/evidence/T54/real-bridge-report.json`）。
- `npm pack --dry-run` 退出码 0；`npm pack --dry-run --ignore-scripts --json` 检查 203 个文件（打包 21,141,260 B / 解包 40,363,326 B），未包含 `.env`、数据库、日志、`__pycache__`、venv 或本地敏感文件名。

## 覆盖矩阵（对应 T54 验收项）

- 恢复：`HostApi.e2e.test.ts`（取消/恢复/幂等重放）、`CheckpointSync.test.ts`、`OpenMontageStageQueue.test.ts`、`Workflow.e2e.test.ts`、`ProjectWorkspace.test.ts`、`src/host/storage/videoProjectRepository.test.ts`、`videoProjectProductionRepository.test.ts`、`src/host/storage/storage.test.ts`。
- 审核：`src/client/app/videoStudio/projectReviewModel.test.ts`、`projectReviewUi.test.tsx`、各流水线 `*ReviewUi.test.tsx`（animation/clip/comic/github/gzh/hotspot/library/localization/media/reference/screen/spokesperson/storybook）、`HostApi.e2e.test.ts`、`BatchProduction.e2e.test.ts`、`Workflow.e2e.test.ts`。
- 预算：`CostProtection.test.ts`、`BatchProduction.e2e.test.ts`、`videoProjectProductionRepository.test.ts`、`src/client/app/videoStudio/costPanelModel.test.ts`、`costPanelUi.test.tsx`、`productionModel.test.ts`、`productionClient.test.ts`。
- 权限：`OpenMontageSecurity.test.ts`、`HostApi.e2e.test.ts`、`CheckpointSync.test.ts`、`OpenMontageStageQueue.test.ts`、`OpenMontageInstaller.test.ts`、`src/host/api/routes/*.test.ts`。
- 产物：`RenderOutput.e2e.test.ts`、`docs/openmontage/evidence/T54/verify_real_render.real.ts`、`docs/openmontage/evidence/T54/real-mp4/`、`Delivery.test.ts`、`Library.e2e.test.ts`、`Workflow.e2e.test.ts` 及各媒体管线 E2E（LocalizationDub/ScreenDemo/Spokesperson/ClipPipeline/MediaPipeline/ReferenceAnalysis/Animation/ComicMotion/StorybookMotion/GithubPromo/HotspotImport）。
- 旧功能：全量离线套件覆盖既有公众号（`src/host/gzh/*.test.ts`）、Muse（`src/host/muse/*.test.ts`、`src/client/app/museStudio/**`）、提示词库（`src/client/app/promptLibrary/*.test.ts`）、工具羊毛（`src/client/app/toolWelfare/*.test.ts`）、RedFox（`src/host/redfox/*.test.ts`）、视频生成/音乐（`src/host/videogen/*.test.ts`）、Storybook/Comic/Publish/Storage/Queue 等 208 个测试文件。

## 真实 MP4 证据（独立保存）

- 目录：`docs/openmontage/evidence/T54/real-mp4/`
- `preview-320x180.mp4`：H.264 + AAC，320×180，1.509s，46,897 B，SHA-256 `55f937cd76645d9b43c4d43a6681c0ffd66329e197bd62acd377dbbfd990b2b2`。
- `aspect-9x16-720x1280.mp4`：H.264 + AAC，720×1280，1.509s，119,677 B，SHA-256 `400cbf1bfe00d054677804df6ffe30c156785aa2d9656fe3b15c41b85885ef79`。
- 合成源：`renders/source-t54-synthetic.mp4`，320×180，1.5s，124,453 B，SHA-256 `bd782212b1f1c997fdc5153c146fcba1438cc900455477eb87e8207ce2ff725b`。
- `real-render-report.json`：`result: PASS`、`synthetic: true`、runtime 目录仅 `local-ffmpeg` 可选、`hyperframes`/`3d` 未验证禁用、`previewReusedOnRepeat: true`、`paidCalls: false`、`remoteCalls: 0`、`networkUsed: false`，无本机绝对路径。
- `real-bridge-report.json`：T09 真实 bridge 握手/工具/检查点证据，`result: PASS`，路径已脱敏（`proj-t09/...` 相对路径），无本机绝对路径。

## 费用与远端任务记录

- 全程未调用付费 API、未发起付费或远端任务、未使用生产密钥、未发起外部网络请求；仅使用本机 Node/Python/FFmpeg/FFprobe、本地 SQLite、已安装本地引擎/本地 bridge 与虚构合成数据。
- GitHub Actions 远端运行未触发（本任务不 push、不发布）；本地连续执行了与 CI 工作流等价的全部门禁步骤且全部通过。
- 未做 git push，未发布正式版本或 npm 包。
