# T60｜最终总验收与交接 — 验收记录

## 验收范围

- 对照 `IMPLEMENTATION.md` 检查 T01–T60 全部复选框与每项交付证据；确认无未勾选承诺项。
- 汇总已实现、实验性、未支持/禁用能力与每个已开放流水线的真实证据（详见 `docs/openmontage/ACCEPTANCE.md`）。
- 检查版本一致性（`0.5.3`）、候选发行包、许可证/SBOM、真实 MP4/截图/报告、自动化回归与本机部署状态。
- 仅创建最终交付文档、核验脚本与本地提交；未 push、未发布 npm、未创建 Git tag/Release。

## 交付文档与脚本

- 新增 `docs/openmontage/ACCEPTANCE.md`：最终验收与交接矩阵（交付物、成熟度边界、18 项流水线/模板状态、回归结果、可复现命令、安全/许可/费用、限制与交接入口）。
- 新增 `docs/openmontage/evidence/T60/verify_t60.mjs`：无第三方依赖的离线核验脚本，核对版本/许可文档、T01–T60 勾选、证据数量、截图签名、真实 MP4 的 ffprobe/SHA、T54/T55/T59 脱敏报告、SBOM 门禁、候选 tarball 清单/入口哈希/禁止文件/敏感模式与脱敏报告输出。
- 新增 `docs/openmontage/evidence/T60/acceptance-report.json`：上述脚本生成的最终机读报告（不含本机绝对路径）。
- 新增本记录 `docs/openmontage/evidence/T60/COMMANDS.md`。
- 修改 `README.md`、`docs/openmontage/USER_GUIDE.md`、`CHANGELOG.md`：补充最终验收/交接文档与 T59/T60 证据链接。
- 修改 `docs/openmontage/PROGRESS.md`：总览更新为 T01–T60 全部完成，追加 T60 记录。
- 仅将 `IMPLEMENTATION.md` T60 复选框改为 `[x]`。

## 实际测试命令

- `pnpm sbom:check`
- `pnpm build`（包含 `pnpm typecheck`、`pnpm build:preview`、`pnpm build:plugin`）
- `npm pack --pack-destination .artifacts --ignore-scripts`
- `node docs/openmontage/evidence/T60/verify_t60.mjs`
- `bash scripts/deploy.sh`；重启本机 Harness
- `git diff --cached --check`；待提交文件敏感模式扫描

## 测试结果

- `pnpm sbom:check`：退出码 0，PASS（255 npm 生产包 + 12 审计外部/内嵌组件 = 267）。
- `pnpm typecheck`：退出码 0。
- `pnpm build`：退出码 0（仅既有 chunk 体积警告）；`lib/client.js` 12,593.88 kB、`lib/index.js` 4,063.12 kB、`lib/index.d.ts` 202.91 kB。
- 候选包 `npm pack --pack-destination .artifacts --ignore-scripts`：退出码 0；`dsh-paipiange-0.5.3.tgz`，205 个文件，21,202,180 bytes，SHA-256 `8084252f0e0323c0a880d8f2251ef7f4891139da9ec1550350e237ef9fc5a787`；顶层仅 `CHANGELOG.md / LICENSE / README.md / SBOM.json / THIRD_PARTY_NOTICES.md / cordis.patch.yml / engines / lib / locale / package.json`；`lib/index.js`、`lib/client.js`、`lib/index.d.ts` 哈希与本地构建一致；不含 `.env`、SQLite、日志、`__pycache__`、venv、`node_modules`、`.woff2` 或 OpenMontage 引擎源码；敏感模式仅命中既有 `lib/videoEngine/scripts/self-test.mjs` 模拟夹具。
- `node docs/openmontage/evidence/T60/verify_t60.mjs`：退出码 0，`result: PASS`；全部检查项为 true（版本/许可一致、T01–T60 与 M0–M7 勾选、文档与 58 份 COMMANDS 证据及 T06 ADR 存在、验收矩阵覆盖全部流水线、6 张真实截图签名与大小、T54/T55 4 个真实 MP4 ffprobe（h264/aac/尺寸/大小）与 SHA 匹配报告、T54/T55/T59 报告检查通过、SBOM 通过、候选包校验通过、交接文档完整）。
- 全量离线回归：`PAIPIANGE_OFFLINE=1 pnpm test -- --reporter=dot` 退出码 0；Test Files `213 passed | 1 skipped (214)`，Tests `1611 passed | 2 skipped (1613)`，耗时 389.22s；跳过项与既有基线一致。
- 最终部署（T59 后）：`bash scripts/deploy.sh` 退出码 0；Electron 44.11.5 / ABI 149，`[verify] better-sqlite3 OK, result = 42`、`[verify] dsh-paipiange OK, version = 0.5.3`，本地 Node ABI 已恢复；Harness 已重启（5 个进程）。

## 真实产物/报告相对路径

- `docs/openmontage/ACCEPTANCE.md`
- `docs/openmontage/evidence/T60/verify_t60.mjs`
- `docs/openmontage/evidence/T60/acceptance-report.json`
- `docs/openmontage/evidence/T60/COMMANDS.md`
- 候选包（未入库）：`.artifacts/dsh-paipiange-0.5.3.tgz`

## 费用与远端任务记录

- 全程未调用付费 API、未发起付费或远端任务、未使用真实密钥、未发布 npm、未 push/tag/Release；核验仅读取本地文件、本机 FFmpeg/FFprobe 与 SBOM 检查脚本。

## 已知限制与后续事项

- 仅 Windows x64 实机验证；macOS arm64 / Linux x64 为实验性未实机验证；其他平台不支持安装隔离引擎但既有功能正常。
- `avatar-spokesperson`、3D 动画、HyperFrames/3D 渲染、`synthetic_terminal`、离线 ASR、Mimi 唇同步、远程素材生成/付费供应商保持禁用或未接入，界面展示真实禁用理由。
- 候选包仅输出到 `.artifacts/`；发布/推送需用户明确授权，并按发布规范处理版本号与发布门禁。
- 各流水线真实验收样片验收后已从运行 Harness 清理，仅保留规格/SHA 记录在对应 `COMMANDS.md`；仓库保留 T54/T55 真实 MP4、T32 真实截图与 T59 脱敏基准/布局报告。
