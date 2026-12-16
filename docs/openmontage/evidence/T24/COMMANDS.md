# T24 首条工作流端到端与崩溃恢复 — 实施与验证记录

## 实施摘要

- 完成真实中文知识视频端到端用例：使用真实上游引擎固定 commit `f8caaff1a75e4ebd231748890d311dd7bed89e41`（`~/.dsh/paipiange/openmontage/engines/<commit>/repo`）、私有 bridge（`../paipiange-openmontage-bridge`）白名单工具、Windows SAPI 旁白、真实 ffmpeg/ffprobe 与本地 Remotion，依次完成研究、方案、剧本、分镜、素材、剪辑与渲染阶段，生成 36 秒虚构中文知识视频。
- 崩溃恢复覆盖：方案、剧本、分镜、素材、剪辑、渲染阶段均通过关闭 SQLite 数据库与全部服务并基于同一 `dataRoot` / `projectsRoot` 重建运行时模拟进程重启；重启后读取同一项目目录，校验 `project.json` 标记、`project_context.json`、已批准状态、approval ID、产物 hash 与费用记录保持一致。
- 素材中断与不重复付费：素材运行器在首个素材成功后注入失败模拟进程中断；恢复时命中素材缓存 1 项、仅补生成剩余素材，恢复调用不包含已缓存素材；素材清单 `metadata.assetHashes` 与缓存 hash 一致、`metadata.assetDetails.operationId` 与缓存 operation ID 一致；历史失败素材重试通过确定性 operation ID 的 `:attempt:2` 后缀执行；费用记录含各素材 operation ID、唯一且实际费用为 0，无重复计费。
- 确定性 operation ID 与对账：`AssetService` 以项目/阶段/revision/素材 ID/供应商/规范化输入缓存键生成稳定 operation ID 并持久化到缓存、清单与费用表；若缓存丢失但已有成功/已结算记录，阻止自动重复付费并抛出 `ASSET_COST_RECONCILIATION_REQUIRED`；仅当历史记录全部为失败/取消/释放且实际费用为 0 时允许尝试序号递增重试。
- 渲染中断与 revision 恢复：第一次渲染在输出路径写入不完整文件后注入失败，断言 `COMPOSE_RENDER_FAILED`（可重试）、录得 `compose.render_failed` 事件、compose 阶段失败、项目状态回退 draft、费用不变；重启后自动选择新 revision，成功输出 `renders/render.r2.mp4`，`qcPassed=true`、`qc.issues=[]`、`finalReview.status=pass`、1080×1920 / 30fps±1 / H.264 / AAC / 含音轨 / 30–60 秒。
- 质检误报修复：真实浅色流程图大面积白底在慢速 Ken Burns 下被 `freezedetect=n=0.003` 误判为冻结；实测真实 Pillow 流程图在慢速缩放平移下 `n=0.003` 触发冻结事件，而 ffmpeg 默认 `n=0.001` 无误报且仍能检出纯色静止视频。`ComposeService` 将噪声阈值调整为 `n=0.001`、持续 `d=0.5` 不变，合成冻结失败模式回归仍被阻断。
- 旧功能独立运行：在同一运行时中通过既有 `TaskRepository` 与 `GenerationQueue` 注册 `video` 任务 handler，入队虚构旧视频任务并执行成功；断言旧任务结果正确且未改变 OpenMontage 成片 hash、阶段状态与费用记录。
- 完整项目目录验收：断言项目目录包含 `artifacts`、`assets/images`、`assets/video`、`assets/audio`、`assets/music`、`renders`，最终 MP4、render_report、final_review、字幕与 manifest 文件存在，全部数据库产物的磁盘 SHA-256 与记录一致，全部清单素材文件存在。

## 真实上游结果（脱敏）

- 真实链路：虚构主题“固定时段排练如何提升到场率”36 秒 9:16 知识视频，`animated-explainer` 流水线，真实引擎 schema 校验、真实 bridge `diagram_gen` 生成 1080×1920 PNG、Windows SAPI 真实旁白 WAV、真实 ffmpeg 混音、真实 Remotion 渲染、上游 reviewer 与本地 ffprobe/ffmpeg 质检。
- 真实用例断言通过：最终 MP4 1080×1920 / 30fps±1 / H.264 / AAC / 含音轨 / 30–60 秒；`qcPassed=true`、`qc.issues=[]`、`finalReview.status=pass`；render report 记录 4 帧抽样与 `video_compose`/`ffprobe`/`ffmpeg` 真实命令；输出位于 revision 2；compose 阶段 succeeded 且 publish 阶段守卫放行。
- 费用与网络：全程 `networkUsed: false`、`paidCalls: false`，未调用付费 API、未读取真实引擎 `.env`；测试使用虚构主题与虚构来源，临时项目根目录测试后自动清理，费用记录在隔离 SQLite 数据库与临时项目中验证。
- 旧队列独立性：既有 `video` 任务队列执行成功，OpenMontage compose 产物 hash、阶段状态与费用前后一致。

## 实际测试命令与结果

- `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误。
- `pnpm exec vitest run src/host/openmontage/Workflow.e2e.test.ts --retry 0 --reporter=dot`：`1 passed`，耗时约 135.36s。
- `pnpm exec vitest run src/host/openmontage/Compose.test.ts --retry 0 -t "blocks succeeded on each QC failure mode"`：`1 passed | 4 skipped`，耗时约 23.13s（黑帧/冻结/错误字幕/音轨时长/分辨率等失败模式仍阻断成功）。
- `pnpm exec vitest run src/host/openmontage/Asset.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts --retry 0`：`2 files / 29 tests passed`，耗时约 21.07s（素材确定性 operation ID、缓存消失防重复付费、重试 `:attempt:2`、真实引擎/bridge/SAPI 素材用例与阶段队列通过）。
- `pnpm exec vitest run src/host/queue/GenerationQueue.test.ts src/host/storage/taskRepository.test.ts --retry 0`：`2 files / 32 tests passed`，耗时约 1.68s。
- `pnpm build`：退出码 0；Vite 预览构建成功（4697 modules），tsdown ESM（28 files，约 2604.77 kB）与 CJS（`lib/client.js`，约 10620.80 kB）构建完成。
- 质检阈值实测：对真实 Pillow 浅色流程图 6 秒 1080×1920 慢速缩放平移视频执行 `freezedetect`，`n=0.003` 报冻结事件，`n=0.001` 无冻结；纯色静止合成视频仍触发冻结并被 Compose 失败模式测试阻断。

## 测试覆盖

- 真实端到端：阶段生成/读取/审批/重启持久化、审批与预算哈希校验、素材与渲染中断恢复、operation ID 与缓存复用、费用不重复、真实 MP4 与完整项目目录、产物 SHA-256 校验、旧任务队列独立执行。
- 素材：确定性 operation ID、缓存丢失防重复付费、失败隔离与重试、预算上限、篡改/缺失文件校验、真实引擎 schema 与真实本地工具。
- 渲染：真实 Remotion 成片与上游 reviewer、合成质检失败模式、revision 恢复、失败事件与阶段状态、真实命令记录。
- 旧功能：既有任务仓库与生成队列回归通过。

## 已知限制

- 真实端到端测试依赖本机已安装上游引擎、私有 bridge、Remotion Node/Chromium、Windows SAPI 与 ffmpeg；环境缺失时自动跳过。
- 中断通过测试包装运行器在真实调用边界注入故障模拟进程崩溃；真实素材生成、渲染、质检与持久化均使用真实实现。
- 临时项目目录测试后自动清理，不作为仓库产物提交；未调用付费 API、未发布、未做 git commit / push。
