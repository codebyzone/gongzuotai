# T30 费用面板与付费保护 UI — 实施与验证记录

## 实施摘要

- 后端费用保护：
  - 修改 `src/host/openmontage/CostProtection.ts`：将存在远端未对账（`remoteUnreconciledCount > 0`，含 `submitted` 远端任务）的币种纳入 `COST_RECONCILIATION_REQUIRED` 问题并列出未对账操作详情与 `submittedRemoteCount`；`REMOTE_UNRECONCILED` 不再被未知价格问题抑制，在待对账项目状态、活跃远端运行或存在远端未对账操作时均发出后端阻止问题。金额保持整数最小货币单位安全运算（`isMinorAmount`/`requireMinorAmount`/`addMinorAmounts`/`sumMinorAmounts`），预算/provider 偏好使用 sha256 哈希校验。
  - 既有 `Proposal.ts`、`OpenMontageApiService.ts`、`Asset.ts` 的预算/未对账/重复付费/方案批准保护与 `costAuthorization` 批准元数据继续生效，本轮通过测试固化其行为。
- 客户端费用模型与面板：
  - 既有 `src/client/app/videoStudio/costPanelModel.ts`：`buildCostPanelModel` 优先使用 Host `snapshot.costSummary`，缺失时由 `deriveFallbackCostSummary` 同步推导；`formatMinorExact` 使用 BigInt 精确格式化最小货币单位，安全处理 `Number.MAX_SAFE_INTEGER`，非法值返回 `—`；问题消息与复制摘要执行脱敏。
  - 修改 `src/client/app/videoStudio/CostPanel.tsx`、`src/client/app/videoStudio/costPanel.css`：方案成本模型表格工具列展示估价备注（`.pa-cost__row-note`），完整呈现状态网格、后端阻止/需要批准问题、按币种卡片、按 provider 表格、方案成本模型/付费工具/未知价格项与费用流水；复制脱敏摘要与刷新；容器查询断点与窄屏表格卡片化（`data-label` 防横向滚动）、44px 按钮、可见焦点与 `prefers-reduced-motion` 降级。
  - 修改 `src/client/app/videoStudio/VideoStudioPage.tsx`：在方案审核与剧本编辑器之间接入费用面板，数据来自真实 Host 快照。
- 测试：
  - 新增 `src/host/openmontage/CostProtection.test.ts`：覆盖整数运算/溢出/严格预算/哈希、预算追加超限、unknown 与 submitted 远端对账拦截、完整费用汇总与 provider/问题、非法预算与待对账、方案付费工具/未知价格/预算与 provider 变更、授权工具提取与缺失/越权/供应商不匹配检查。
  - 修改 `src/host/openmontage/Proposal.test.ts`：补充批准元数据 `costAuthorization`（`approvalId`、`budgetHash`、`providerPreferencesHash`、未知价格确认、`authorizedTools`）断言与预算变化 `budget_changed`、provider 偏好变化 `provider_changed`、输入变化 `input_changed` 错误原因断言。
  - 修改 `src/host/openmontage/HostApi.e2e.test.ts`：新增精确整数费用汇总与后端阻断端到端测试，覆盖超预算 run/approve/resume/retry 返回 409 `BUDGET_EXCEEDED` 及详情、unknown 返回 `COST_RECONCILIATION_REQUIRED` 及操作/金额详情、submitted 远端任务待对账与 `REMOTE_UNRECONCILED`、`needs_reconciliation` 项目状态阻断、重复预留同一操作被幂等拒绝、失败零实际费用可重试与成功/失败/未知状态计数。
  - 新增 `src/client/app/videoStudio/costPanelModel.test.ts`、`costPanelUi.test.tsx`：覆盖 BigInt 精确金额、Host/fallback 汇总、脱敏、完整面板渲染、复制状态与空态、新增费用错误码中文映射与刷新指引。

## 实机验证（脱敏）

- 部署：关闭本机 Harness 后执行 `bash scripts/deploy.sh`，完成 Electron 44.11.5 / ABI 149 的 better-sqlite3 重编译、插件覆盖与自校验；验证结束后恢复不带调试端口的正常 Harness 启动（主进程命令行无调试参数，9222 端口关闭）。
- 实机 Harness 费用面板：
  - 备份本机 Harness SQLite 后注入虚构 T30 验收项目（不调用付费 API、不发起真实远端任务）：状态 `needs_reconciliation`，预算上限 USD 9.00，费用流水 5 条（muse succeeded 600/550、local-tts reserved 150、remote-video unknown 300 带虚构远端任务 ID、local-tts failed 100/0、remote-video submitted 80 带虚构远端任务 ID），方案产物 `t30-demo-art-proposal` 含已知估价 TTS 2.50 与 Muse 图像 1.20、未知价格 video_gen。
  - 打开 AI 视频工坊 → 该虚构项目，费用面板显示“已阻止继续执行”“预算上限 USD 9.00”“付费工具需先批准：是”“费用操作 5 项”“工具授权 3 个付费/未知工具 待批准 3 项”；问题卡片显示 `UNKNOWN_PRICE`、`COST_APPROVAL_REQUIRED`、`BUDGET_EXCEEDED`、`COST_RECONCILIATION_REQUIRED`（未知 1 项、已提交远端 1 项）、`COST_DUPLICATE_RETRY`（4 项受保护）与 `REMOTE_UNRECONCILED`；所有问题金额以整数最小货币单位精确展示。
  - 按币种 USD 卡片显示估价 USD 11.30、预留/已提交 USD 2.30、已确认 USD 5.50、未知 USD 3.00、已占用 USD 10.80、预算上限 USD 9.00、超出 USD 1.80、剩余 USD 0.00；按 provider 表格显示 local-tts（估价 1.50/已占用 1.50/2 条）、muse（估价 6.00/已确认 5.50/已占用 5.50/1 条）、remote-video（估价 3.80/预留 0.80/未知 3.00/已占用 3.80/2 条且远端未对账 2）；方案成本模型显示已知合计 USD 3.70、未知价格项 1、付费/未知工具 3（image/muse、tts/local-tts、video_gen/remote-video 均标注“首次使用需先批准方案”）；费用流水逐条显示状态、金额、远端任务与“失败且零实际费用，可重试/禁止同操作重复付费/未知费用待人工对账/远端任务未对账”标记。
  - 点击“复制脱敏费用摘要”后按钮变为“已复制摘要”并出现 toast，读取剪贴板确认包含预算上限 USD 9.00、各币种与 provider 精确金额、超出 USD 1.80 与操作状态摘要，无敏感信息。
  - 通过页面同源真实 Host API 验证后端阻断：对上述项目 `run`、`approve`、`resume`、`retry` 均返回 409 `COST_RECONCILIATION_REQUIRED`（`projectStatus: needs_reconciliation`）；另注入两个虚构项目分别验证纯超预算项目 `run` 返回 409 `BUDGET_EXCEEDED`（`committedMinor: 550`、`capMinor: 500`、`overByMinor: 50`），以及仅存在 unknown 费用项目 `run` 返回 409 `COST_RECONCILIATION_REQUIRED`（列出操作 ID、`unknownMinorByCurrency: { USD: 120 }` 与状态 `unknown`）。界面上“执行下一阶段”按钮在待对账状态下禁用并显示“远端状态需要人工对账，暂不能直接执行”。
  - 响应式与可达性：实机 1280×774、768×774、600×774、390×844 四个视口下文档、`.pa-root` 与 `.pa-cost` 均无横向溢出；宽度 ≤600px 时状态网格/方案工具网格单列、表格切换为带 `data-label` 的卡片堆叠；两个操作按钮高度均 44px、可聚焦、焦点轮廓可见；`prefers-reduced-motion: reduce` 下按钮过渡时长近似 0。768px 探测仅侧栏抽屉位于屏幕外的负坐标元素，不产生横向滚动（复测文档宽等于视口宽）。
- 数据与清理：验收后删除三个注入的虚构项目与关联费用、删除临时备份与本地 CDP 探测脚本，确认本机无剩余 `t30-` 项目/费用；未调用付费 API、无真实远端任务、未发起正式发布。恢复普通 Harness 启动成功。

## 实际测试命令与结果

- `pnpm exec tsc --noEmit -p tsconfig.json`：退出码 0，无类型错误。
- `pnpm exec vitest run src/host/openmontage/CostProtection.test.ts`：`7 tests passed`。
- `pnpm exec vitest run src/host/openmontage/Proposal.test.ts`：`10 tests passed`；`src/host/openmontage/Asset.test.ts`：`10 tests passed`。
- `pnpm exec vitest run src/host/openmontage/HostApi.e2e.test.ts -t "exposes exact integer cost summary and blocks over-budget, unknown, submitted remote and unreconciled"`：新增费用保护端到端测试通过；随后该文件全量 `16 tests passed`。
- `pnpm exec vitest run src/client/app/videoStudio src/client/app/hostClient/openmontage.test.ts --maxWorkers 4 --retry 0`：`13 files / 67 tests passed`。
- `pnpm exec vitest run src/host/openmontage --maxWorkers 4 --retry 0 --reporter=dot`：20 files / 182 tests passed（1 skipped），退出码 1 仅因长进程出现 2 条 Vitest worker `onTaskUpdate` 内部 RPC 超时 unhandled error，无业务测试失败；相关目标测试均单独干净通过。
- `pnpm build`：退出码 0；Vite 预览构建 4718 modules，CSS 176.24 kB、JS 9,457.55 kB；tsdown ESM 28 files 约 2661.37 kB、CJS `lib/client.js` 约 11266.43 kB。
- `bash scripts/deploy.sh`：退出码 0；Electron 44.11.5 / ABI 149；better-sqlite3 重编译同步与插件加载自校验通过（实机 Electron 自校验 better-sqlite3 OK、dsh-paipiange 0.5.3 OK）；随后本地 better-sqlite3 恢复标准 Node ABI。
- 实机 Harness（CDP 驱动）：完成费用面板展示、复制脱敏摘要、真实 Host API 409 阻断验证、四视口响应式、44px 按钮与减少动画检查；验证后清理测试数据与临时脚本并恢复普通启动。

## 费用与远端任务记录

- 全程零付费 API 调用；无真实远端任务；实机 fixture 中的 unknown/submitted 远端任务 ID 与费用记录均为虚构验收数据，仅写入本机 Harness SQLite 用于验证面板与后端拦截，验证后已删除。
- 未做 git commit / push，未发布正式版本。
