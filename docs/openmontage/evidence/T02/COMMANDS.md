# T02 最小渲染 PoC 验证命令与结果

日期：2026-12-15
OpenMontage commit：`f8caaff1a75e4ebd231748890d311dd7bed89e41`

## 1. 独立目录与环境

私有引擎根目录（不在仓库内）：`~/.dsh/paipiange/openmontage/engines/<commit>/`

| 组件 | 路径/版本 | 说明 |
|---|---|---|
| Python venv | `engines/<commit>/venv` | `uv venv --python 3.11`，CPython 3.11.15；pip 26.3.1 |
| Python 依赖 | `requirements.txt` + `requirements-dev.txt` + `piper-tts 1.9.1` | 全部安装成功 |
| Node | `engines/<commit>/node/node-v22.23.4-win-x64` | 官方 zip，SHA-256 校验通过（`cbc74b5e...a1ce5f20`）；与主仓库/系统 Node 隔离 |
| Remotion composer 依赖 | `repo/remotion-composer/node_modules` | Node 22.23.4 / npm 10.9.9 安装，约 310 MB；`npm audit` 报 15 个漏洞，留待 T56 审查 |
| `.env` | `repo/.env` | 从 `.env.example` 复制，所有 key 为空，无任何凭证 |

说明：`make setup` 的步骤在 Windows 上等价执行（未安装 make）；未执行 GPU 依赖与任何付费 API。

## 2. 依赖安装命令（脱敏）

```bash
export ENGINE=~/.dsh/paipiange/openmontage/engines/f8caaff1a75e4ebd231748890d311dd7bed89e41
uv venv --python 3.11 "$ENGINE/venv"
uv pip install --python "$ENGINE/venv/Scripts/python.exe" "pip>=26.2.2"
"$ENGINE/venv/Scripts/python.exe" -m pip install -r requirements.txt -r requirements-dev.txt
"$ENGINE/venv/Scripts/python.exe" -m pip install piper-tts
cp .env.example .env

export PATH="$ENGINE/node/node-v22.23.4-win-x64:$PATH"
cd "$ENGINE/repo/remotion-composer" && npm install
```

关键输出：
- `node.exe -v` → `v22.23.4`，`npm.cmd -v` → `10.9.9`
- `python.exe --version` → `Python 3.11.15`；pip `26.3.1`
- `Successfully installed ... piper-tts-1.9.1 ...`

## 3. Registry discovery（真实工具发现）

需要将 venv 与隔离 Node 加入 PATH（模拟激活环境），并设置 `PYTHONUTF8=1` 以避免 Windows GBK 解码子进程输出：

```bash
export PATH="$ENGINE/venv/Scripts:$ENGINE/node/node-v22.23.4-win-x64:$PATH"
export PYTHONUTF8=1 PYTHONIOENCODING=utf-8
cd "$ENGINE/repo"
python -c "from tools.tool_registry import registry; import json; registry.discover(); print(json.dumps(registry.support_envelope(), indent=2))"
python -c "from tools.tool_registry import registry; import json; registry.discover(); print(json.dumps(registry.provider_menu(), indent=2))"
python -c "from tools.tool_registry import registry; import json; registry.discover(); print(json.dumps(registry.provider_menu_summary(), indent=2))"
```

结果摘要（详见同目录 `capabilities-summary.json`）：
- 注册工具 166 个：`available=44`、`unavailable=120`、`degraded=2`
- 合成运行时：`ffmpeg=true`、`remotion=true`、`hyperframes=true`
- 关键工具：`video_compose` available（`cmd:ffmpeg`）、`audio_mixer` available、`hyperframes_compose` available（`cmd:npx`/`cmd:ffmpeg`）、`tts_selector`/`image_selector`/`video_selector` available；将 venv 加入 PATH 后 `piper_tts` available（`cmd:piper`）
- 运行时告警：Mermaid CLI（`mmdc`）不可用；ComfyUI 资源上限提示

补充验证：上游离线合约测试子集

```bash
python -m pytest tests/contracts/test_phase0_contracts.py tests/lib/test_checkpoint_prerequisites.py -q
# 43 passed in 36.79s
```

## 4. 最小零密钥渲染（上游 Remotion demo）

上游 `render_demo.py` 会调用 `npx remotion render`，默认会下载 Chrome Headless Shell。本机下载速度仅约 20 KB/s（预计 1 小时以上），因此改用本机已有的 Playwright Chrome Headless Shell，并通过 Remotion 官方 `--browser-executable` 参数指定，未修改上游源码：

```bash
export PATH="$ENGINE/node/node-v22.23.4-win-x64:$PATH"
BROWSER_WIN=$(cygpath -w "$HOME/AppData/Local/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe")
cd "$ENGINE/repo/remotion-composer"
npx remotion render src/index.tsx Explainer ../projects/demos/renders/world-in-numbers.mp4 \
  --props public/demo-props/world-in-numbers.json --codec h264 \
  --browser-executable "$BROWSER_WIN"
```

结果：
- 真实渲染成功，退出码 0，`Rendered 690/690`、`Encoded 690/690`
- 产物：`~/.dsh/paipiange/openmontage/engines/<commit>/repo/projects/demos/renders/world-in-numbers.mp4`（4.3 MB，未提交进仓库）
- `ffprobe`（见同目录 `ffprobe.json`）：`duration=23.061333s`、`h264 1920x1080`、`r_frame_rate=30/1`、`aac 2ch 48000Hz`、`size=4314882`、`bit_rate=1496836`
- `ffmpeg -v error -i <mp4> -f null -` 退出码 0、无错误输出
- 关键帧：`keyframes/frame-start.jpg`、`keyframes/frame-mid.jpg`、`keyframes/frame-end.jpg`（中帧已人工查看为正常图表画面，非黑屏）
- 音频：demo 自带静音音轨（`mean_volume=-91.0 dB`），属于纯视觉零密钥演示，不代表最终生产工作流；T02 不做配音验收

## 5. Windows 中文/空格路径验证

将引擎工作副本复制到含中文与空格的目录（私有目录内）：

```text
~/.dsh/paipiange/openmontage/engines/<commit>/中文 路径测试/repo
```

在其中执行：

```bash
cd "$ENGINE/中文 路径测试/repo"
"$ENGINE/venv/Scripts/python.exe" render_demo.py --list
cd "$ENGINE/中文 路径测试/repo/remotion-composer"
npx remotion render src/index.tsx Explainer "../渲染 输出/中文 测试.mp4" \
  --props public/demo-props/stop-procrastinating-with-this-1-hack.json --codec h264 \
  --browser-executable "$BROWSER_WIN"
```

结果：
- 退出码 0，`Rendered 630/630`、`Encoded 630/630`
- 产物：`.../中文 路径测试/repo/渲染 输出/中文 测试.mp4`（2.7 MB）
- `ffprobe`（见同目录 `cn-render-ffprobe.json`）：`duration=21.056s`、`h264 1920x1080`、`30fps`、`aac`、`size=2703256`

## 6. 结论与已知限制

- T02 验收项全部通过：真实可播放 MP4、ffprobe JSON、关键帧、运行命令、Windows 中文/空格路径验证均完成。
- 仅使用零密钥、无付费、无 GPU 依赖的官方 Remotion demo；未调用任何外部生成 API。
- 网络限制：Remotion 默认浏览器下载极慢；后续安装器（T08）需支持复用已有浏览器/可配置浏览器路径/可恢复下载。
- Windows 控制台需 UTF-8 环境变量，否则工具发现中的子进程输出会触发 GBK 解码异常（已在命令中使用 `PYTHONUTF8=1` 规避，后续 Bridge 实现需显式设置）。
- 未激活 venv 时 `piper_tts` 因 `cmd:piper` 不在 PATH 显示 unavailable；Bridge 启动子进程时应使用 venv 绝对路径并补充 PATH。
