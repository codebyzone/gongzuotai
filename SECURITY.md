# 安全策略（Security Policy）

感谢你对拍片哥工作台（paipiange）安全性的关注。我们非常重视安全问题，并会尽快响应与修复。

- 最近审查：2026-12-17（T56 安全、隐私、开源与商用发布审查）
- 审核人：Paipiange Codex

## 支持的版本

我们仅为**最新版本**提供安全更新。历史版本的安全问题请先升级到最新版后再确认是否仍存在。

| 版本 | 支持状态 |
| --- | --- |
| 0.5.x（最新） | ✅ 支持 |
| < 0.5.0 | ❌ 不支持 |

## 如何报告漏洞

如果你发现了安全漏洞，请**不要**在公开 issue 中披露，请通过以下私密渠道联系我们：

- **GitHub 私密安全通告（推荐）**：在仓库页面进入 **Security → Report a vulnerability**，或直接访问
  `https://github.com/paipiange2/gongzuotai/security/advisories/new`
- **邮件**：`security@paipiange.dev`（如该地址暂不可用，请改用 GitHub 私密通告）

请在报告中尽量包含：

1. 受影响的功能 / 模块 / 版本；
2. 复现步骤或 PoC；
3. 潜在影响（如数据泄露、越权访问、远程代码执行等）；
4. 如已有修复建议或补丁，欢迎一并提供。

## 响应承诺

- 收到报告后，我们会在 **7 个工作日内**确认收到；
- 对确认的漏洞，会在 **90 天内**提供修复或给出缓解方案；
- 修复会通过新版本发布，并在发布说明中致谢报告者（除非你要求匿名）。

## 安全模型与边界

拍片哥工作台是**本地优先**的桌面插件，不提供云端账号体系或远程托管服务：

- **密钥与凭证**：API Key 仅保存在本机 Host 侧存储，前端 bundle、渲染日志与仓库均不包含明文；`.env.example` 仅提供占位符。Host 不绕过 Harness 认证/连接/模型服务直接暴露私有 API 或供应商凭证。
- **本地数据**：创作数据只保存本机 SQLite 与本地项目目录，不默认上传云端，不启用遥测。发布到微信公众号仅同步草稿箱，最终群发由用户手动确认。
- **数据删除**：删除项目必须携带 `confirm: true` 与 `expectedRevision`，且拒绝运行中（queued/running/paused）项目；`mode: delete` 会在删除数据库记录前安全清理项目工作区目录（返回 `workspaceRemoved`），`mode: archive` 保留工作区。工作区路径校验拒绝符号链接与目录穿越，防止误删项目根目录之外的路径。
- **远端外发与付费保护**：
  - 远程 TTS 默认关闭，项目必须显式设置 `ttsRemoteConsent: true`（设置面板提供「远程 TTS 外发授权」勾选与说明）才会发送旁白文本；本地 TTS 不需要授权，参考图与配音文件不会因该选项外发。
  - 远程图像/视频生成在导入审核界面提供独立确认勾选，未确认时不发送素材到远端模型。
  - OpenMontage 付费工具受预算与显著批准机制约束，未知状态不当作成功或零成本；默认离线测试禁止非回环网络请求。
- **OpenMontage 隔离**：引擎默认不安装，由用户显式触发安装到独立目录并使用隔离 Node/Python；固定上游 commit 与校验和，不自动跟随 `main`。MIT 主仓库与 npm 包不含 OpenMontage AGPL 源码、Bridge Python 实现、venv 或引擎数据。未安装引擎时插件既有功能照常可用。
- **本地渲染与进程**：HTML/Remotion 渲染输入来自受控项目工作区；取消任务终止完整进程树；外部 `ffmpeg`/`ffprobe`/Node 由用户环境或引擎安装器提供。证据与日志使用合成/虚构数据，Bridge 日志脱敏，不记录密钥与完整用户内容。
- **供应链**：依赖锁定在 `pnpm-lock.yaml`，安全修复通过 `pnpm.overrides` 固定（`ws`、`cross-spawn`、`semver`、`tar`）；`pnpm audit` 与 `pnpm audit --prod` 当前均为 0 vulnerabilities；`SBOM.json` 为确定性 CycloneDX 1.5 清单并由 `pnpm sbom:check` 在预打包、CI 与发布流程中校验；许可证与发行边界见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

## 不在处理范围与已知限制

- 与本插件无关的云端服务、账号体系或远程服务器假设不适用于本项目；但本地越权访问、任意文件读写、命令注入、明文密钥泄露仍属于处理范围。
- 第三方浏览器/FFmpeg/Node/Python 自身的 0-day 与解析器漏洞无法完全消除，只能通过固定版本、缩小权限与隔离运行降低风险。
- 用户自行配置的模型、素材、外部 API（Muse2API、ComfyUI、TTS、RedFox 等）的可用性与合规条款由用户与服务商约定。
- 通过用户已授权的远程服务发送的内容仍会离开本机；请在界面中确认外发范围后再启用。

## 参考

- 隐私与提交安全规范见 [AGENTS.md](./AGENTS.md)
- 第三方许可见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)
- 软件物料清单见 [SBOM.json](./SBOM.json)
- OpenMontage 边界与许可见 [docs/openmontage/adr/0001-integration-boundary.md](./docs/openmontage/adr/0001-integration-boundary.md)
