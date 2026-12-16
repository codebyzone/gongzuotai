# T23 渲染与质检 — 实施与验证记录

## 实施摘要

- 完成真实上游 compose/reviewer 接入：`ComposeService` 调用真实引擎 `video_compose`（`operation=render`），将已批准 `edit_decisions`、`asset_manifest`、`scene_plan`、`proposal_packet`、字幕与运行时参数交给上游；Remotion 渲染所需旁白混音在运行时 `edit_decisions.audio.narration.src` 中嵌入（不传上游外部 `audio_path`），避免上游 ffmpeg 外部混音卡死，同时保留真实音频轨。
- 修复成片质量门禁：`buildRuntimeEditDecisions` 在 Remotion 运行时关闭上游默认 1 秒尾部静止填充，避免片尾静止画面触发 `freezedetect`；`EditService` 按剧本 `delivery_cues.pause_before_seconds` / `pause_after_seconds` 保留段落停顿，旁白按停顿偏移混音、字幕仅覆盖语音、镜头与时间轴覆盖完整时段，使成片时长与已批准剧本实测时长一致并满足目标 ±10% 容差。
- 真实质检：执行 `ffprobe` 校验容器、H.264/AAC、分辨率、帧率、时长偏差；执行 `ffmpeg` 黑帧/冻结检测（`blackdetect` + `freezedetect`，合并解析冻结事件并覆盖 EOF 冻结）与 10/35/65/90% 四帧抽样；执行 `volumedetect` 检查意外静音、削波与音频覆盖；解析 SRT 检查字幕非空/单调/不重叠/不越界/覆盖率；检查中文字体可用；合并并校验上游 `final_review`，对真实上游问题/失败状态阻断，仅忽略非阻断 `transcript_comparison skipped` 提示并保留其记录。
- 修复次数与防篡改：按输入哈希统计历史 `compose.qc_failed`，默认每输入最多修复 1 次，超限抛出 `COMPOSE_REPAIR_LIMIT`；保留旧产物/哈希/revision 校验；质检失败阻止阶段标记 `succeeded`。
- 更新真实引擎测试素材：合成 PNG 改为确定性高对比图案以让 Ken Burns 动画在真实冻结检测中可观测；合成旁白改为可听音调 WAV 以验证音频分析；`EditService` 静帧镜头始终使用运动动画避免误判冻结。
- 修改 `src/host/openmontage/ComposeTools.ts` 选择可用的 Chromium headless shell，排查 Remotion 浏览器路径。
- 清理调试临时目录与测试内临时保留开关，测试结束自动清理临时根目录。

## 真实上游结果（脱敏）

- 已安装真实引擎 commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`（路径 `~/.dsh/paipiange/openmontage/engines/<commit>/repo`），真实私有 bridge 协议调用 `video_compose` 白名单工具。
- 真实链路：虚构中文主题 36 秒 `animated-explainer` 项目 → 研究/方案/剧本（Windows SAPI 实测时长，含停顿 33.65s，-6.5% 在 ±10% 内）→ 分镜 → 素材（私有 bridge 本地 Pillow 生成真实 PNG、Windows SAPI 真实旁白 WAV）→ 剪辑（含真实 SRT 与 ffmpeg 混音）→ Remotion 真实渲染 MP4 → 上游 reviewer + 本地 ffprobe/ffmpeg QC。
- 真实用例断言通过：`qcPassed=true`、`qc.issues=[]`、`finalReview.status=pass`、输出 MP4 为 1080×1920 / 30fps±1 / H.264 / AAC / 含音轨 / 时长 30–60 秒、4 帧抽样、报告包含 `video_compose`/`ffprobe`/`ffmpeg` 真实命令记录、阶段 `compose` 为 `succeeded` 且 `publish` 阶段守卫放行、render_report/final_review 文件落盘。
- 全程 `networkUsed: false`、`paidCalls: false`，未调用付费 API、未读取真实引擎 `.env`；测试使用虚构主题与来源，产物写入临时目录并在测试后清理。

## 实际测试命令与结果

- `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误。
- `pnpm exec vitest run src/host/openmontage/Compose.test.ts --retry 0 -t "renders a real 30-60s"`：`1 passed | 4 skipped`，耗时约 233s（真实 Remotion + 上游 compose/reviewer + ffprobe/ffmpeg QC）。
- `pnpm exec vitest run src/host/openmontage/Compose.test.ts --retry 0 -t "renders a synthetic|blocks succeeded|limits repair|requires approval"`：4 个合成用例全部通过（约 94s；长同步 ffmpeg 测试结束后出现既有 Vitest worker `onTaskUpdate` 超时提示，测试本身均为 passed）。
- `pnpm exec vitest run src/host/openmontage/Edit.test.ts --retry 0`：`1 file / 6 tests passed`（约 94s，含真实引擎/真实 SAPI/ffmpeg 混音与停顿时间轴修正）。
- `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "compose" --retry 0`：2 个相关用例通过；全量 `HostApi.e2e.test.ts --maxWorkers=1`：`1 file / 13 tests passed`（约 87s）。
- `pnpm build`：退出码 0；Vite 预览构建与 tsdown ESM（28 files，约 2602.60 kB）/ CJS（`lib/client.js`，约 10620.80 kB）构建完成。

## 测试覆盖

- 合成渲染：真实 ffprobe/ffmpeg QC 全通过并写入 schema-valid render_report/final_review，阶段成功；黑帧、冻结、错误字幕、错误音轨/时长等失败模式均阻止 `succeeded`；同一输入哈希修复次数超限被拒；过期/篡改产物被拒；需人工审批时等待审批。
- 真实渲染：真实 Remotion MP4 30–60 秒中文成片，目标画幅/帧率/编码/音轨、帧抽样、音频分析、字幕检查、中文字体与上游 final_review 均通过；命令与报告落盘。
- Host API：渲染、查询质检报告、审批/驳回与下游 publish 守卫通过；既有 T13–T22 路由回归通过。

## 已知限制

- 真实测试依赖本机已安装上游引擎、私有 bridge、Remotion Node/Chromium、Windows SAPI 与 ffmpeg；环境缺失时真实用例自动跳过。
- 真实 Remotion 渲染耗时约 4 分钟（233s），仍受测试超时配置保护；未做远程/付费渲染或付费 API 调用。
- 合成 fixture 仅用于单元/API 契约验证，不复制上游 AGPL 内容；真实引擎 schema 在运行时读取。
- 未调用付费 API、未发布正式版本；未做 git commit / push。
