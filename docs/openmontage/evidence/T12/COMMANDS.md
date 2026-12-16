# T12 检查点同步与产物索引 — 实施与验证记录

## 实施摘要

- 新增 `src/host/openmontage/CheckpointSync.ts`：
  - `CheckpointSync.syncCheckpoint` 读取项目目录内 schema-valid 检查点文件，校验顶层/字段 schema、项目/流水线/阶段身份、可选 runId 归属、SHA-256 预期哈希、stage revision、产物 revision 与阶段顺序。
  - 支持 `completed`、`failed`、`awaiting_human`、`in_progress` 到 `succeeded`、`failed`、`awaiting_approval`、`running` 的状态映射；失败状态写入 `CHECKPOINT_FAILED`。
  - 产物索引支持内联 JSON 与项目内文件引用两种形式；内联产物按规范化 JSON 计算 SHA-256，文件产物按真实文件内容计算 SHA-256 并识别 MIME；拒绝绝对路径、路径遍历、空段、符号链接与越界真实路径。
  - 同一 stage revision 已同步同哈希时幂等返回 `duplicate`，不新增事件/产物；不同哈希识别为外部编辑冲突并写入诊断事件，不覆盖数据库状态与上游文件。
  - 旧 stage revision 或旧产物 revision 不会覆盖较新 revision；不满足前置阶段或迟到检查点返回 `out_of_order` 并写诊断事件。
  - 产物索引、阶段转换与 `checkpoint.synced` 事件在单个 SQLite 事务中原子提交；文件读取失败返回 `CHECKPOINT_READ_FAILED`（可重试），SQLite 失败返回 `SQLITE_SYNC_FAILED`（可重试）并整体回滚。
  - 不写入或修改任何上游检查点/产物文件。
  - `CheckpointSync.persistBridgeEvent` 校验 Bridge 事件与 run 归属，按 `(projectId, runId, bridgeSeq)` 幂等去重、按最大序号拒绝迟到事件，持久化前对 payload 做敏感字段/文本脱敏与大小截断。
- 修改 `src/host/storage/videoProjectRepository.ts`：新增 `hasBridgeEvent(projectId, runId, bridgeSeq)` 与 `maxBridgeEventSeq(projectId, runId)` 查询方法。
- 新增 `src/host/openmontage/CheckpointSync.test.ts`（10 个真实文件 + 真实临时 SQLite 测试）。

## 实际测试命令与结果

- `pnpm typecheck`：退出码 0，无类型错误。
- `pnpm vitest run src/host/openmontage/CheckpointSync.test.ts`：`1 file / 10 tests passed`。
- `pnpm vitest run src/host/openmontage/CheckpointSync.test.ts src/host/storage/videoProjectRepository.test.ts src/host/openmontage/OpenMontageStageQueue.test.ts`：`3 files / 40 tests passed`。
- `pnpm test`：退出码 0；`Test Files 103 passed | 1 skipped (104)`，`Tests 1015 passed | 2 skipped (1017)`，耗时 144.28s。
- `pnpm build`：退出码 0；`pnpm typecheck` 通过；Vite 预览构建完成；tsdown ESM（28 files，1653.37 kB）与 CJS（client.js，10620.80 kB）构建完成。

## 测试覆盖

- schema-valid `completed` 检查点同步、内联产物索引、`checkpoint.synced` 事件持久化、重复同步幂等；上游文件字节保持不变。
- 模拟写入文件后进程中断、重新打开同一 SQLite 数据目录后成功同步并恢复幂等；注入 SQLite 产物插入失败时阶段/产物/事件整体回滚，移除故障后重试成功。
- 缺失检查点文件返回可重试 `CHECKPOINT_READ_FAILED`，文件出现后重试成功。
- 损坏 JSON、schema 非法、未知顶层字段、超限文件、预期哈希不匹配、项目/流水线/阶段身份冲突均返回明确状态且不推进阶段、不写产物、不改上游文件、记录诊断事件。
- 旧 stage revision 与旧产物 revision 不覆盖新状态/新产物；外部编辑同一检查点与同 revision 产物冲突检测。
- 前置阶段未完成与迟到检查点被拒绝；前置完成后重试同步成功。
- `awaiting_human`/`in_progress`/`failed` 状态映射与 runId 归属校验。
- 检查点引用项目内产物文件时读取真实字节并计算哈希/MIME；路径遍历、绝对路径与缺失产物文件被拒绝。
- Bridge 事件持久化：重复序号幂等、乱序迟到拒绝、单调序号、敏感键/文本脱敏、嵌套字段脱敏、超长字符串与超限 payload 截断/哈希替代、非法事件与 run 归属错误。

## 已知限制

- 本轮为纯后端同步与持久化模块，未新增 UI 或 Host 路由；`CheckpointSync` 尚未接入后续 T13/T16 的运行时流程。
- 阶段顺序校验针对 `completed` 与 `awaiting_human` 推进型检查点；`failed`/`in_progress` 允许记录当前状态。
- 未做 git commit / push；未调用付费 API。
