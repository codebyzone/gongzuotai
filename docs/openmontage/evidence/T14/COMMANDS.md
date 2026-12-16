# T14 权限、密钥、路径与进程隔离 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/ProcessTree.ts`：跨平台进程树终止（Windows `taskkill /T /F` 绝对路径、POSIX 进程组 TERM→KILL 与 PID 存活等待），供 BridgeClient 复用并在 `OpenMontageSecurity` 重导出。
- 修改 `src/host/openmontage/BridgeClient.ts`：子进程终止改为 `await terminateProcessTree(...)`；新增可选 `logWriter`，将已脱敏的 stderr 日志行写入轮转日志器。
- 修改 `src/host/openmontage/OpenMontageInstaller.ts`：安装/更新子进程环境改为 `buildBridgeEnv` 最小化 env（剥离父进程密钥变量）；`.zip` 归档改为经 `extractZipSafely` 安全解包，失败返回 `NODE_EXTRACT_FAILED`。
- 新增 `src/host/openmontage/OpenMontageSecurity.ts`：
  - 环境与启动隔离：env 白名单、密钥键识别、`buildIsolatedAgentEnv`（HOME/TEMP/TMP/TMPDIR/DSH_HOME 指向工作区 `.pa-agent/` 子目录，拒绝密钥或未知覆盖）、`createIsolatedAgentLaunch`（可执行文件绝对路径校验、拒绝 shell 元字符、`shell: false`）。
  - 路径沙箱：`WorkspaceSandbox` 规范化相对路径、拒绝 `..`/绝对路径/盘符/控制字符/反斜杠逃逸；逐段 `lstat` 检查符号链接与 junction；`realpath` 根目录包含校验；区分只读与可写范围。
  - 工具与预算：`DEFAULT_AGENT_TOOL_ALLOWLIST`、`AgentToolGuard`（阻止 shell/命令类工具 `COMMAND_INJECTION_BLOCKED`、未知工具 `TOOL_NOT_ALLOWED`、敏感/命令参数键、读写路径经沙箱校验）、`ToolBudgetGuard`（整数最小货币单位、预留/提交/释放、`BUDGET_EXCEEDED`）。
  - 网络与供应商：`NetworkGuard`（协议/凭据校验、私有/回环/链路本地/元数据/IPv4 变体/IPv6 映射与 ULA 判定、DNS 解析结果检查、重定向降级检查）、`ProviderGuard`（供应商端点白名单与授权映射）。
  - Prompt 安全边界：`assertPromptSafe` 阻断要求读取/泄露密钥的中英文指令（支持否定语义豁免）、检测已知密钥字面量泄露；`buildGuardedAgentPrompt` 注入安全边界包裹用户 brief。
  - 归档与媒体：自实现 ZIP 中央目录解析与安全解包，拒绝路径穿越、绝对路径/盘符、符号链接/特殊文件、加密条目、多卷/ZIP64、重复条目、超限与压缩炸弹（压缩比/总大小/条目数），校验 CRC32 并在失败时清理已写文件；`validateMediaFile` 检查扩展名、魔数、符号链接、realpath 越界与分类大小上限。
  - 日志与导出：`SecureLogWriter`（脱敏、去控制字符、单行截断、大小轮转 `.1`…、符号链接防护）；`sanitizeForExport` 递归脱敏敏感键/密钥模式并按深度/长度/条数截断。
- 新增 `src/host/openmontage/OpenMontageSecurity.test.ts`（18 个测试）。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/host/openmontage/OpenMontageSecurity.test.ts --reporter=dot`：`1 file / 18 tests passed`。
- `pnpm test -- src/host/openmontage --reporter=dot`：`Test Files 7 passed | 1 skipped (8)`，`Tests 81 passed | 1 skipped (82)`（含 BridgeClient、EngineManager、Installer、Installer resume、HostApi e2e、StageQueue、CheckpointSync 回归）。
- `pnpm test -- --reporter=dot`：退出码 0；`Test Files 105 passed | 1 skipped (106)`，`Tests 1037 passed | 2 skipped (1039)`，耗时 141.67s。
- `pnpm build`：退出码 0；Vite 预览构建、tsdown ESM（28 files，1731.80 kB）与 CJS（client.js，10620.80 kB）完成。

## 测试覆盖

- 隔离环境：仅保留白名单变量，父进程 `*_API_KEY`/Token 不泄露；覆盖 `OPENAI_API_KEY` 等被拒绝 `ENV_OVERRIDE_BLOCKED`；HOME/TEMP/DSH_HOME 指向工作区隔离目录；启动描述拒绝相对路径、shell 元字符与 `shell: true`。
- 路径安全：`..`、URL 编码/变体、绝对路径、盘符、反斜杠、NUL/控制字符、越界绝对路径读写均阻断；工作区外符号链接读取/写入、工作区内部符号链接、目录 junction 逃逸均阻断且不产生外部文件。
- 工具/命令注入：`shell.exec`、`bash`、`terminal.run` 等命令类工具被 `COMMAND_INJECTION_BLOCKED`；未知工具 `TOOL_NOT_ALLOWED`；敏感参数键阻断；合法工具返回校验后的读写路径与 URL。
- 预算：非整数/负数/超限配置 `INVALID_BUDGET`；单次与累计超限 `BUDGET_EXCEEDED`；预留、提交实际金额（多退少补）、释放与重复提交错误。
- 网络/SSRF：http/file/ftp/gopher、URL 凭据、后缀伪造域名、未列入白名单域名被阻断；localhost、127.0.0.1、169.254.169.254、10/192.168 私网、IPv6 回环/映射/ULA/链路本地、云元数据域名、十进制 IP 变体均 `SSRF_BLOCKED`；DNS 解析到私网地址阻断；https→http 重定向降级阻断；可注入 DNS 解析用于离线测试。
- 供应商：未授权 provider `PROVIDER_NOT_ALLOWED`；provider 私有地址保留 `SSRF_BLOCKED`；授权 provider 端点放行。
- Prompt：中英文要求读取/输出 API Key/密钥/`.env` 被 `PROMPT_SECRET_ACCESS_BLOCKED`；否定表述（do not reveal / 不要输出）放行；包含已知密钥字面量 `PROMPT_SECRET_LEAK_BLOCKED`；超长/空 prompt `INVALID_PROMPT`；`buildGuardedAgentPrompt` 包含安全边界与用户 brief。
- ZIP：正常多级目录解包成功且内容一致；路径穿越/绝对路径/反斜杠条目在解包前整体拒绝且无落盘；符号链接模式、加密标记 `ZIP_ENCRYPTED`、不支持压缩方法、CRC 不匹配均拒绝并清理；高压缩比 `ZIP_BOMB`；条目数/单条大小/总大小/归档大小上限；重复条目、不安全目标目录拒绝。
- 媒体：合法 png/jpg/mp4 通过并返回 MIME；魔数不匹配、未知扩展名、超大小、根目录外路径、junction 目录逃逸与文件符号链接（可用时）均拒绝。
- 进程树：Windows 下真实拉起父子进程并通过 `terminateProcessTree` 确认父进程退出且子进程 PID 不再存活；POSIX 路径由实现分支覆盖（当前平台为 win32）。
- 日志/导出：日志行脱敏已知密钥与常见令牌格式，超长截断并去控制字符，跨阈值轮转并保留指定数量文件；`sanitizeForExport` 递归脱敏嵌套对象/数组中的敏感键与字符串内密钥，并对深度/长度/数组条数截断。

## 已知限制

- Windows 非管理员/未开启开发者模式下无法创建文件符号链接，相关测试在可用时断言；目录 junction 逃逸路径始终覆盖。POSIX 进程组终止分支及符号链接路径由实现提供，但本机为 Windows，仅真实执行了 Windows 进程树用例。
- `OpenMontageInstaller` 的 `.zip` 解包仅支持无加密、单卷、非 ZIP64 的 store/deflate 条目；当前 Node 官方 Windows 归档与既有安装器测试均通过。
- 工具/网络/预算 guard 为独立安全组件，真实 Agent Runner 与供应商执行链路由 T16+ 接入时调用；当前未触发任何付费调用。
- 未做 git commit / push；未调用任何付费 API。
