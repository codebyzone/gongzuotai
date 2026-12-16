# T05 provider 扩展机制与合成运行时验证

日期：2026-12-15
OpenMontage commit：`f8caaff1a75e4ebd231748890d311dd7bed89e41`
验证脚本：`verify_provider_extension.py`
样例自定义工具：`custom_tool_sample.py`（本仓库自有代码，不是上游副本）
验证结果：**PASS**（`verify-report.json`，22 项检查全部通过）

> 所有私有工作目录与运行产物保留在 `<private>/openmontage/poc/T05`，不进入仓库；下列 `$POC`、`$ENGINE`、`$REPO` 为占位路径。

## 1. 上游机制核对结论

核对文件：
- `tools/tool_registry.py`（`ToolRegistry.register`、`register_module`、`discover(package_name="tools")`、`ensure_discovered`、`support_envelope`、`provider_menu`、`provider_menu_summary`、`capability_coverage`、`find_fallback`、全局单例 `registry`）
- `tools/base_tool.py`（`BaseTool` 契约、`get_status`、`get_info`、`estimate_cost`、`estimate_runtime`、`dry_run`、`execute` 包装器、`ToolResult`）
- `tools/provider_routing.py`（`filter_explicit_route`：按 `preferred_tool`/`hosting_provider`/模型/操作筛选候选）
- `tools/provider_pricing.py`（仅定义 `PriceQuoteRequired(ValueError)`）
- `tools/provider_contracts/`（仅有 7 个 JSON 目录：`atlas_refresh.json`、`bfl_flux3.json`、`fal_models.json`、`heygen_catalog.json`、`ltx_refresh.json`、`pika_h3_flex.json`、`replicate_refresh.json`，无 `.py`）
- `tools/cost_tracker.py`（`estimate`、`reserve`、`reconcile`、`refund`、`cost_snapshot`）
- `tools/audio/tts_selector.py`（`_providers()` 从全局 `registry.get_by_capability("tts")` 自动发现；`provider_matrix`/`fallback_tools`/`get_status` 动态构建）
- `lib/scoring.py`（`rank_providers`/`score_provider` 读取 `get_info()`、`get_status()`、`estimate_cost()`、`supports` 等字段）

确认的扩展方式：
1. **进程内编程注册**：`ToolRegistry.register(instance)`、`register_module(module)`、`discover(package_name="...")`；`discover()` 通过 `pkgutil.walk_packages` 遍历给定包，默认只遍历内置 `tools` 包。
2. **selector 自动发现**：selector 按 `capability` 从全局 registry 查找 provider，无需修改 selector（如 TTS provider 声明 `capability="tts"` 即可被 `tts_selector` 发现）。
3. **存在的限制**：未发现 entry point / 环境变量 / 配置文件形式的外部工具自动加载器；默认 `discover()` 不会加载引擎目录外的包。外部 provider 必须在引擎 Python 进程内显式注册，或通过私有 fork/overlay 放入 `tools/` 树（不修改现有 provider）。
4. **provider contracts** 是各具体工具模块读取的 JSON 静态目录，不是通用外部契约加载器；成本声明由每个工具的 `estimate_cost()` + `dry_run()` + `CostTracker` 负责，`PriceQuoteRequired` 表示需要人工询价。
5. **参数声明** 是 `BaseTool.input_schema`（JSON Schema 风格 dict）。`BaseTool.execute` 本身不做集中 schema 校验；自定义工具/适配层需自行校验必填参数并返回结构化失败。

## 2. 最小自定义工具注册与调用验证

脚本在私有 `$POC/ext_pkg/openmontage_t05_ext/` 中写入 `__init__.py`，把仓库样例工具复制为 `synthetic.py`，随后在隔离进程执行：
```bash
export PYTHONUTF8=1 PYTHONIOENCODING=utf-8
export OPENMONTAGE_PROJECTS_DIR="$(cygpath -w "$POC/projects")"
"$ENGINE/venv/Scripts/python.exe" \
  "$(cygpath -w "$REPO/docs/openmontage/evidence/T05/verify_provider_extension.py")" \
  --engine-repo "$(cygpath -w "$ENGINE/repo")" \
  --poc-dir "$(cygpath -w "$POC")" \
  --report "$(cygpath -w "$REPO/docs/openmontage/evidence/T05/verify-report.json")"
# EXIT=0，22 checks PASS（报告见 verify-report.json）
```

实际结果（22/22 通过）：
- 内置 `ToolRegistry.discover("tools")` 发现 166 个上游工具，含 `video_compose`、`hyperframes_compose`、`tts_selector`。
- 外部 `openmontage_t05_ext` 不会被默认 `tools` 发现自动加载；`register_module(custom_module)` 注册成功，返回 `["t05_quote_only","t05_synthetic_tts"]`。
- `register(instance)` 在全新 registry 上成功；`discover("openmontage_t05_ext")` 能从可导入的外部包树发现并注册两个自定义工具。
- 自定义工具 `t05_synthetic_tts` 的契约字段：
  - `capability="tts"`、`provider="t05_synthetic"`、`tier=voice`、`stability=beta`、`determinism=deterministic`、`runtime=local`
  - `input_schema.required=["text","output_path"]`，`properties={"text","output_path"}`
  - `module_path="openmontage_t05_ext.synthetic"`、`status="available"`
  - `estimate_cost()` 返回合成测试成本 `0.00042`（仅用于验证成本声明与事件记录，不代表真实供应商定价）
  - `dry_run()` 返回 `estimated_cost_usd=0.00042`、`cost_status="estimated"`、`estimated_runtime_seconds=0.05`、`would_execute=true`
- 自定义工具 `t05_quote_only` 的 `estimate_cost()` 抛出 `PriceQuoteRequired`，`dry_run()` 返回 `estimated_cost_usd=null`、`cost_status="quote_required"`、原因包含 `quote-only`。
- 真实执行 `t05_synthetic_tts`（文本 `T05 synthetic offline voice contract test.`，输出到私有项目 `renders/t05-direct.wav`）：
  - 返回 `success=true`、`cost_usd=0.00042`、`model="t05-sine-v1"`、`artifacts=[...t05-direct.wav]`、`sample_count=172`
  - 生成真实 WAV 文件，RIFF/WAVE 头校验通过，大小 > 44 字节
  - 缺少 `output_path` 时返回结构化失败 `ToolResult(success=false, error=...required...)`，不抛异常
- `BaseTool.execute` 自动事件包装在私有项目 `events.jsonl` 中写入 `tool=t05_synthetic_tts` 的 `start`/`finish` 事件，`finish` 携带 `success=true`、`cost_usd=0.00042`。
- selector 集成（清理并注入全局 registry 后）：
  - `TTSSelector._providers()` 自动发现 `t05_quote_only`、`t05_synthetic_tts`；selector 状态 `available`，`fallback_tools` 动态包含两者。
  - 指定 `preferred_tool="t05_synthetic_tts"` 调用 `execute` 成功路由到自定义 provider：`selected_tool="t05_synthetic_tts"`、`selected_provider="t05_synthetic"`、`cost_usd=0.00042`、输出文件存在、返回 `selection_reason`。
  - `events.jsonl` 同时记录 `tts_selector` 与 `t05_synthetic_tts`（嵌套深度 `depth=1`）事件。
- provider contract 清单：7 个 JSON 目录、0 个 Python 契约模块；`provider_pricing` 公开符号仅 `PriceQuoteRequired`；`CostTracker` 具备上述 5 个方法。

结论：**存在受支持的进程内扩展机制**；最小自定义工具可被 registry 发现、调用、通过 selector 路由。生产复用建议见 `verify-report.json` 的 `extensionMechanism.recommendation`：Bridge 自持私有 fork/overlay，或在引擎进程内调用 `register_module()`/`discover()` 后再走 selector；不改上游 provider，不把 AGPL 源码复制进 MIT 主仓库。T06 ADR 需在 stdio/HTTP 边界、Agent 策略与部署形态上做最终决定。

## 3. 合成运行时真实能力检测

### 3.1 FFmpeg（真实编码成功）

- 本机命令：`which ffmpeg` / `ffmpeg -version`（FFmpeg 7.1-full_build-www.gyan.dev）
- 实测编码命令（私有 POC 输出 `$POC/renders/ffmpeg-t05.mp4`）：
  ```bash
  ffmpeg -y -hide_banner -loglevel error \
    -f lavfi -i testsrc2=size=320x180:rate=15 \
    -f lavfi -i sine=frequency=440:sample_rate=48000 \
    -t 1 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest <ffmpeg-t05.mp4>
  ```
- 结果：退出码 0；ffprobe 读到视频 `h264 / 320x180 / duration=1.0s` 与音频 `aac / duration=1.0s`；文件 33,526 bytes。
- 构建配置含 `--enable-gpl --enable-version3`（大量外部库静态启用），见许可记录。

### 3.2 Remotion（真实渲染成功，需显式浏览器）

- 引擎目录已安装 `remotion-composer/node_modules`，`remotion` 版本 `4.0.484`；隔离 Node 为 `v22.23.4`（本机 PATH 另有 `v24.16.0`）。
- 实测渲染命令：
  ```bash
  "<ENGINE>/node/node-v22.23.4-win-x64/node.exe" \
    "<ENGINE>/repo/remotion-composer/node_modules/@remotion/cli/remotion-cli.js" \
    render src/index.tsx EndTag <remotion-endtag.mp4> \
    --frames=0-4 --scale=0.25 --concurrency=1 --log=error \
    --browser-executable=<local chrome-headless-shell.exe>
  ```
  （`--browser-executable` 使用本机已有 Playwright `chromium_headless_shell-1255` 的 `chrome-headless-shell.exe`。）
- 结果：退出码 0；输出 12,657 bytes；ffprobe 读到 `h264 / 480x270 / nb_frames=5 / duration=0.166667s` 与 `aac / duration=0.213333s`。
- **遇到的问题**：不传 `--browser-executable` 时，`remotion-composer/node_modules/.remotion/chrome-headless-shell/` 下只有 9.8MB 的 `chrome-headless-shell-win64.zip`，没有解压出的 `chrome-headless-shell.exe`；直接 render 挂起超过 240s（等待/下载浏览器），已终止该测试进程。改为显式传入已有浏览器后数秒完成。Bridge 接入 Remotion 时必须自带/固定浏览器可执行文件或完成可验证的浏览器安装，不应依赖隐式自动下载。
- 引擎工具 `video_compose.get_info().render_engines` 报告 `ffmpeg=true, remotion=true, hyperframes=true`（只验证本地存在性，不等价于真实 render 成功）。

### 3.3 HyperFrames（真实 doctor 成功，未做完整 render）

- 通过 `HyperFramesCompose().execute({"operation":"doctor"})` 真实执行：
  - `runtime_check`: `runtime_available=true`、`node_major=24`、`ffmpeg_available=true`、`npx_available=true`、`npm_package="hyperframes"`、`npm_package_version="0.10.46"`、`cli_probe_status="ok"`、`reasons=[]`
  - `cli_doctor.exit_code=0`，CLI 自检输出 `Version 0.10.46`、`CLI binary npx / bunx (temporary cache)`
- npm 元数据：`name="hyperframes"`、`version="0.10.46"`、`license="Apache-2.0"`；仓库 `git+https://github.com/heygen-com/hyperframes.git`。
- 限制：`hyperframes doctor` 会通过 `npx --yes hyperframes doctor` 访问 npm/临时缓存目录；首次需要网络。本轮未执行完整 `hyperframes render`（需要生成并校验完整工作区，属于后续流水线任务）；这不等同于已验证任意 HyperFrames 合成可渲染。`npx hyperframes` 路径与缓存策略需在 Bridge 预检中固定。

## 4. 许可记录

| 组件 | 版本/来源 | 许可与义务记录 | 状态 |
|---|---|---|---|
| OpenMontage 引擎 | commit `f8caaff...`，独立浅克隆 | 仓库 `LICENSE` 为 GNU AFFERO GENERAL PUBLIC LICENSE Version 3（AGPL-3.0）；不得把源码复制进 MIT 主仓库；通过网络/分发提供修改版时的源码提供义务需评估 | 未完全确认商业分发边界 → T06 |
| FFmpeg | 本机 7.1-full_build-www.gyan.dev | 构建标志 `--enable-gpl --enable-version3`，为本机 GPL/version3 构建；若随产品分发二进制需按 GPL 条款提供对应源码/许可，不能视为可随意内嵌 | 需在打包/分发前复核 → T06/T56 |
| Remotion | 4.0.484（remotion-composer） | `package.json` 许可字段 `SEE LICENSE IN LICENSE.md`；README 明确说明 Remotion 有特殊许可、部分情况需购买 company license；已安装包内未见完整 LICENSE.md 文本 | 商用条款未解决，仅限内部测试 → T06 |
| HyperFrames | npm `hyperframes@0.10.46` | npm 元数据 `license=Apache-2.0`；通过 `npx` 临时缓存调用 | 已记录；分发/缓存方式待 T06 |
| Node.js | 引擎 `v22.23.4`，PATH `v24.16.0` | MIT | 已记录 |

## 5. 限制与后续事项

- 外部工具没有自动 entry point 加载器；如果 Bridge 以子进程方式调用上游 CLI/脚本，`register_module()` 不会跨进程自动生效。需要在 Bridge 托管进程内注册，或维护带专用适配工具的私有 fork/overlay（不改上游现有 provider）。
- `BaseTool.input_schema` 不会在 `execute()` 自动校验；Bridge/适配层必须做请求白名单、参数校验、路径边界检查和输出 schema 校验。
- 自定义工具的 `cost_usd=0.00042` 是合成测试值，仅用于验证 `estimate_cost`/`dry_run`/事件/selector 传递，不代表任何真实价格；未调用付费 API。
- Remotion 默认浏览器下载不可靠且已观察到挂起；需在环境准备/引擎探测中提供固定浏览器路径并验证。
- HyperFrames 首轮 `npx`/`npm view` 依赖网络与临时缓存；生产预检需缓存探测结果与离线可用性检查；本轮仅验证 doctor，实际 render 留待下游任务。
- 本轮未修改引擎仓库任何文件；样例工具位于仓库证据目录，运行时复制到私有 POC 外部包路径；未复制上游 AGPL 源码到主仓库；未做 git commit / push。
