# T37 ComfyUI 图片/视频与资源调度 — 实施与验证记录

## 实施摘要

- 工作流与后端支持 `src/host/openmontage/ComfyUiWorkflowSupport.ts`：
  - 仅使用已配置的 ComfyUI 后端（优先 backend 列表，兼容旧版单 ComfyUI 配置回退为 `default` 后端）。
  - provider 固定为 `comfyui:<backendId>:<workflowId>`，只允许已启用、已验证、后端匹配且输出类型匹配的已配置工作流。
  - 实时检查 `/system_stats`（排除 CPU 设备的 GPU 检测）与 `/object_info`（节点类型、loader 下拉选项中的模型名；兼容 `[[...], {}]` 与 `['COMBO', { options }]` 两种格式）。
  - 未连接、无 GPU、缺节点、缺模型、未配置工作流均产生明确中文运行时警告，不静默降级为其他供应商。
- 能力探测 `src/host/openmontage/ComfyUiCapabilityProbe.ts`：
  - 叠加本地 ComfyUI image/video workflow provider；探测失败只追加警告并保持已有能力（云端 Muse 路线可独立继续使用）。
  - `video_selector` 标记 `cancelSupported: false` 和明确取消说明，并写入能力警告。
- 资产运行器 `src/host/openmontage/ComfyUiAssetToolRunner.ts`：
  - `ComfyUiResourceScheduler` 按规范化服务器 URL 使用 FIFO 串行锁，排队等待可取消；执行至输出落盘全程串行。
  - 提交前再次实时检查 GPU/节点/模型；拒绝未经授权/私有参考素材输入（如 `images`、`image_*`、reference/style/character 字段）且不会调用 `/upload/image`。
  - 仅映射已配置节点（提示词、负向提示词、宽高、seed、steps、cfg、denoise、frameCount、fps）；图片输出校验 PNG/JPEG/WebP 后映射 PNG；视频支持单 MP4 或同格式 PNG/JPEG 帧序列经真实 FFmpeg 合成，校验 `ftyp`、时长和尺寸。
  - 超时不再重复提交（retryable=true）；用户取消返回明确说明（retryable=false，不声称中断远端推理）；错误信息脱敏；本地 `costUsd: 0`、`networkUsed: false`、`costStatus: 'local-zero'` 与许可/模型/后端/工作流/prompt_id/seed 元数据。
- 映射持久化增强 `src/shared/comic/types.ts`、`src/host/imagegen/ComfyUIProvider.ts`、`src/host/comicgen/ComicGenService.ts`：
  - 支持 `outputKind`、`fps` 与 `frameCount`/`fps` 输入节点映射；保存和重载保持字段并校验合法范围（`outputKind` 仅 image/video，`0 < fps <= 240`）；既有映射保持兼容。
- provider 路由修复 `src/host/openmontage/AssetTools.ts`、`Asset.ts`、`MuseImageAssetToolRunner.ts`、`MuseVideoAssetToolRunner.ts`：
  - `supports(toolName, provider?)` 感知 provider，复合 runner 按 provider 选择正确执行器，避免 Muse 与 ComfyUI 竞争同一工具。
- Host 接线 `src/host/index.ts`：
  - 能力探测链接入 `ComfyUiCapabilityProbe`，资产运行器组合接入 `ComfyUiAssetToolRunner` 与 `ComfyUiResourceScheduler`。
- MP4 帧率元数据修复 `src/host/muse/MuseMediaService.ts`：
  - `probeMp4` 解析 `mdhd` 媒体 timescale 计算 `stts` 帧率（真实 24fps 输出不再误报），无 `mdhd` 时保留毫秒回退。
- 测试与文档：
  - 新增 `src/host/openmontage/ComfyUiCapabilityProbe.test.ts`（7 tests）、`src/host/openmontage/ComfyUiAssetToolRunner.test.ts`（11 tests）。
  - 修改 `src/host/comicgen/ComicGenService.test.ts` 覆盖映射持久化，修改 `src/host/muse/MuseMediaService.test.ts` 覆盖真实 MP4 时间刻度解析。
  - 更新 `docs/openmontage/PROGRESS.md`；`IMPLEMENTATION.md` 仅将 T37 复选框 `[ ]` 改为 `[x]`。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- 聚焦测试：
  - `pnpm vitest run src/host/openmontage/ComfyUiCapabilityProbe.test.ts src/host/openmontage/ComfyUiAssetToolRunner.test.ts --maxWorkers 2 --retry 0 --reporter=dot`：2 files / 18 tests passed，退出码 0。
  - `pnpm vitest run src/host/comicgen/ComicGenService.test.ts -t "persists outputKind" --maxWorkers 1 --retry 0 --reporter=verbose`：1 passed，退出码 0。
  - `pnpm vitest run src/host/muse/MuseMediaService.test.ts src/host/openmontage/ComfyUiAssetToolRunner.test.ts src/host/openmontage/ComfyUiCapabilityProbe.test.ts --maxWorkers 2 --retry 0 --reporter=dot`：3 files / 33 tests passed，退出码 0。
- 回归测试：`pnpm vitest run src/host/openmontage src/host/muse src/host/comicgen src/host/imagegen --maxWorkers 2 --retry 0 --reporter=dot`：41 files / 408 tests passed，1 skipped，退出码 0（约 452s）。
- 真实本机 ComfyUI（RTX 4080 SUPER 16GB / 32GB RAM）验收（临时测试，运行后已删除）：
  - 真实 `/system_stats` + `/object_info` 探测：可用工作流返回 `video_selector.available=true`、`provider=comfyui:<backendId>:<workflowId>`、`runtime=host-comfyui-gateway`、`cancelSupported=false` 与取消说明，并输出取消支持警告。
  - 缺模型提示：将工作流模型改为 `missing-model.safetensors` 并启用/验证后，探测明确输出 `ComfyUI 工作流「H3 缺模型工作流」 缺少模型：missing-model.safetensors（节点 2 UNETLoader.unet_name）`；未提交生成任务。
  - 真实生成：使用本机已安装的公开 H3 Lite 工作流作为验收配置（针对本机内存压力将 `ClipProjLoader` 调整为 `device=cpu`、`mode=dynamic`，ComfyUI 启动加 `--fast-disk`），经 `ComfyUiAssetToolRunner` 生成 640×352、124 帧、24fps 视频；输出 `assets/h3-real-t37.mp4`，461,972 bytes；ffprobe 验证 `h264 640x352 + aac`、时长 5.167s；runner 元数据 `fps=24`、`frameCount=124`、`costUsd=0`、`networkUsed=false`、`costStatus=local-zero`。
  - 进入成片验证：将真实生成 MP4 通过真实 FFmpeg concat 输出 `final-with-real-clip.mp4`，退出码 0；ffprobe 验证 `h264 640x352 + aac`、时长 5.199s。
  - 真实故障提示：本机内存/显存压力下默认配置曾触发 `hostbuf_file_reader_read failed` / `HostBuffer.read_file_slice failed`，runner 返回明确中文“显存或系统虚拟内存不足”提示且标记可重试；未输出伪造产物。
  - 验收结束后已停止本次启动的 ComfyUI 进程并清理临时项目目录与临时测试文件；未使用付费 API，无远端生成请求。
- `pnpm build`：退出码 0（Vite 构建成功，tsdown ESM 28 files、`lib/client.js`）。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过；本地与部署产物一致：
  - `lib/index.js` SHA-256：`15f53fe0733e35d9dd860ead626ecb76c2268b1d7ea1111c574614ead26d43cd`
  - `lib/client.js` SHA-256：`6bf0d8ae3a3488ffdc938bec57c833094911860ce616097601d5cd23004f4e90`
- `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/restart-dsh.ps1`：重启后 dsh 5 个进程运行中。

## 费用与远端任务记录

- T37 验收期间未调用付费 API，无远端生成任务；真实生成全部在本机 ComfyUI 完成，成本 `$0`。
- 已提交到本地 Git（T01–T37 整体提交）；未做 git push，未发布正式版本。

## 已知限制与后续事项

- 当前 ComfyUI runner 不支持上传授权素材做图生图/图生视频；检测到私有参考输入会在任何 HTTP 请求前拒绝。
- 已提交至 ComfyUI 本地队列的任务无法安全取消远端推理；取消只停止本地等待并明确说明限制。
- 本机 H3 模型在 16GB 显存/32GB 内存条件下对内存压力敏感，需要按本机环境配置 ClipProj CPU/dynamic 与 ComfyUI `--fast-disk`。
- T38（统一 provider 成本与素材契约）为下一可执行任务。
