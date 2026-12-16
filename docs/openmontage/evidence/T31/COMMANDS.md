# T31 成片预览、导出及素材库 — 实施与验证记录

## 实施摘要

- 成片交付后端：
  - `src/host/openmontage/Delivery.ts`：汇总已验证 compose 产物（视频/音频/封面/字幕），校验文件大小、SHA-256、时长/分辨率/字幕线索等质量项；支持成片 MP4、字幕 SRT、封面 PNG、项目 ZIP 导出（同一 bundle hash 与幂等键复用既有记录，不重复生成文件）；项目 ZIP 使用安全相对路径，仅包含 `manifest.json` 与成片文件；素材库无损导入按内容 SHA-256 去重并记录来源 `sourceType/sourceProjectId/sourceRevision/sourceArtifactId/sourceDeliverable`；媒体响应支持 HTTP Range（206/Content-Range）与下载附件头。
  - 修改 `src/host/openmontage/Compose.ts`、`src/host/openmontage/Asset.ts`、`src/host/openmontage/OpenMontageApiService.ts`：提供交付检查、导出、导入与媒体读取所需服务方法，质检失败、待审批、驳回、过期与项目越权均返回对应阻断错误。
  - 修改 `src/host/api/routes/openmontage.ts`：新增 Host 认证路由 `project.delivery`、`project.delivery.export`、`project.delivery.import-assets`、`project.delivery.media` 与 `project.delivery.download`，复用现有 Host 认证，不暴露本机绝对路径或密钥。
  - 修改 `src/host/storage/migrations.ts`：新增迁移 v24（`openmontage-delivery-and-asset-provenance`），为交付导出记录与素材来源字段建表/加列。
  - 修改 `src/host/storage/videoProjectRepository.ts`、`src/host/storage/assetRepository.ts`：持久化交付导出记录、素材库来源与软删除恢复，文件路径仅存数据目录相对路径。
- 客户端交付面板：
  - 新增 `src/client/app/videoStudio/deliveryPanelModel.ts`、`deliveryPanelModel.test.ts`：把交付检查结果映射为状态、可预览/可导出判断、问题列表、导出与素材库条目、下载 URL。
  - 新增 `src/client/app/videoStudio/DeliveryPanel.tsx`、`deliveryPanel.css`、`deliveryPanelUi.test.tsx`：真实 `<video>`/`<audio>`/`<img>` 与字幕线索预览、导出与无损导入按钮、失败/审批/质检/驳回/过期阻断状态与禁用原因、幂等命中提示；暖棕金样式、容器查询窄屏布局、44px 按钮、减少动画降级。
  - 浏览器 seek 兼容：宿主媒体响应未返回 Content-Length 时 direct 流 `seekable` 为空/零范围，`DeliveryPanel` 在 `loadedmetadata` 检测 `canSeekMediaElement` 为 false 后以同源认证 fetch 取回 Blob URL 切换播放源，支持真实拖动/seek，并处理中止与 URL 释放；失败时显示明确提示。
  - 幂等交互修复：导出/导入成功提示同时识别顶层 `duplicate` 与逐项 `duplicate/reused`；操作成功后清理幂等请求跟踪键，使后续显式点击发送新的幂等请求，从而可恢复软删除素材并正确显示“幂等命中”提示。
  - 修改 `src/client/app/hostClient/openmontage.ts`、`src/client/app/hostClient/openmontage.test.ts`：新增交付检查/导出/导入/媒体 URL 封装与错误映射测试。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：在 AI 视频工坊接入成片交付面板，刷新/导出/导入调用真实 Host API。
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增成片交付端到端测试，覆盖真实导出、ZIP 内容与安全路径、幂等重导出、无损素材库导入与失败质检阻断。

## 实机验证（脱敏）

- 部署：关闭本机 Harness 后两次执行 `bash scripts/deploy.sh`，完成 Electron 44.11.5 / ABI 149 的 better-sqlite3 重编译、插件覆盖与自校验；验证结束后恢复不带调试端口的普通 Harness 启动（主进程命令行无调试参数，9222 端口关闭）。
- 为实机验收在本机 Harness 数据目录临时注入虚构项目与离线合成产物（不调用任何付费 API、不调用外部生成服务），仅使用临时最小 compose 夹具；验收完成后已全部清理并恢复验收前 SQLite 备份。
- 真实成片预览：
  - 就绪项目面板显示“成片交付、预览与素材库”与“已验证，可预览导出”，`<video>` 自动从 direct 切换为同源 Blob 源，`duration=28.752`、尺寸 1080×1920、`seekable=[[0,28.752]]`；播放进度前进到 0.56 秒，暂停后 seek 到 12 秒（实际 currentTime=12），继续播放到 12.855 秒，无媒体错误。
  - 音频 `<audio>` 同源 Blob 源 `duration=28.752`，可正常播放与 seek；封面 `<img>` 与两条字幕线索真实渲染。
- Range 与下载：
  - 认证媒体路由：视频完整响应 200 `video/mp4` 1,815,638 字节；`Range: bytes=100-199` 返回 206 与 `Content-Range: bytes 100-199/1815638`；下载路由返回附件头与正确文件名；音频 200 `audio/wav` 5,520,462 字节；字幕 200 `application/x-subrip`；封面 200 `image/png`。
  - 通过同源认证请求下载 4 项导出产物到本地临时目录并逐一核对：视频 1,815,638 字节（SHA-256 前缀 `5765b28d` / 后缀 `94e7`，MP4 `ftyp` 头，Range 206）、字幕 735 字节（`c547427d` / `9838`，Range 206）、封面 111,360 字节（`7b738c8d` / `3235`，PNG 头，Range 206）、项目 ZIP 1,930,938 字节（`4e1f4908` / `5159`，PK 头，Range 206），大小与 SHA-256 均与数据库/API 返回一致。
  - ZIP 使用系统 `unzip -t` 校验通过；条目仅为 `manifest.json` 与项目成片封面/视频/字幕三个文件，无路径穿越、绝对路径或多余条目；解压后文件大小与 manifest 一致，manifest 记录项目、compose、视频/字幕/封面/音频及条目哈希。
- 导出与素材库幂等：
  - 通过真实界面点击导出生成 4 项导出记录；重新部署后再次点击导出，提示“幂等命中：沿用既有 4 项导出记录，未生成重复文件。”，4 项 ID、SHA-256 与 createdAt 均保持不变，数据库仍为 4 条。
  - 通过真实界面导入素材库生成 4 项素材（MP4、SRT、封面图、ZIP）；逐一通过 `/api/paipiange.asset?id=` 读取字节，SHA-256 与大小与 `contentSha256`/`sizeBytes` 完全一致（无损）；标签包含 `openmontage/delivery/<deliverable>`，来源类型为 `openmontage` 且项目/修订/产物/交付物字段正确；数据库 `relative_path` 均为受控相对路径，正则检查无绝对路径与密钥字段。
  - 软删除封面素材后素材库列表少 1 项；再次点击导入后恢复为同一组 4 个 ID，封面 `deletedAt` 清空，提示“幂等命中：沿用既有素材库导入结果（4 项）。”。
- 阻断状态：
  - 待审批项目面板显示“待审批”“允许预览”“禁止导出与入库”，视频/音频仍可预览与 seek；导出/导入按钮禁用且标题为 `DELIVERY_APPROVAL_REQUIRED`；直接 POST 导出/导入返回 409 `DELIVERY_APPROVAL_REQUIRED`，未产生导出/导入记录。
  - 质检失败项目显示“质检未通过”“禁止预览”“禁止导出与入库”，无 `<video>`/`<audio>`/`<img>` 或字幕线索，按钮禁用并给出 `DELIVERY_QC_FAILED` 原因；直接 POST 导出/导入返回 409 `DELIVERY_QC_FAILED`，媒体路由返回 409。
  - 已驳回与过期项目同样无媒体预览、按钮禁用，直接 POST 导出返回 409 `DELIVERY_REJECTED` / `DELIVERY_STALE`。
- 响应式与可达性：1280×774、768×774、600×774、390×844 四个视口下文档、`.pa-root` 与交付面板均无横向溢出；窄容器下预览网格单列、表格转为卡片；按钮最小高度 44px；`prefers-reduced-motion: reduce` 下过渡近似 0、旋转动画为 none。
- 清理与恢复：停止调试实例后恢复验收前 SQLite 备份，删除注入的虚构项目目录、导出目录、素材文件与临时夹具/脚本/下载文件，删除临时引擎清单；确认仅保留原有 5 个项目、无夹具素材/导出；普通 Harness 启动成功，数据库迁移至 v24（`video_project_deliveries` 表存在），9222 端口关闭。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm test -- src/client/app/videoStudio/deliveryPanelUi.test.tsx src/client/app/videoStudio/deliveryPanelModel.test.ts src/client/app/hostClient/openmontage.test.ts`：3 files / 21 tests passed。
- `pnpm exec vitest run src/host/openmontage/Delivery.test.ts src/host/storage/videoProjectRepository.test.ts --maxWorkers 4 --retry 0`：2 files / 17 tests passed。
- `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "renders, quality-checks, approves and gates compose reports through Host API" --maxWorkers 4 --retry 0`：1 passed（15 skipped），覆盖真实导出、Range/下载、ZIP 安全解包、幂等与失败质检阻断。
- `pnpm build`：退出码 0；Vite 4721 modules，CSS 176.24 kB、JS 约 9,511 kB；tsdown ESM 28 files 与 `lib/client.js`。
- `bash scripts/deploy.sh`：退出码 0（两次）；Electron 44.11.5 / ABI 149，better-sqlite3 与插件 0.5.3 自校验通过。
- 实机 Harness（CDP 驱动）：完成真实 MP4 播放/拖动/继续播放、音频与封面预览、媒体 Range/下载路由、ZIP 安全解包、重导出/重导入幂等、无损素材库引用与软删除恢复、待审批/质检失败/驳回/过期阻断、四视口响应式、44px 按钮与减少动画检查；验证后清理数据并恢复普通启动。

## 费用与远端任务记录

- 全程零付费 API 调用；无真实远端任务；实机验收使用本机离线合成虚构夹具，验证后已全部删除并恢复备份。
- 未做 git commit / push，未发布正式版本。
