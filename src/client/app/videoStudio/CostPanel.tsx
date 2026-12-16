import {
  ArrowClockwise,
  Check,
  Copy,
  WarningCircle,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { OpenMontageSnapshot } from '../hostClient'
import type { ToastState } from '../primitives'
import { copyTextToClipboard } from './PipelineTimelinePanel'
import { buildCostPanelModel, type CostPanelModel } from './costPanelModel'

export interface CostPanelProps {
  snapshot: OpenMontageSnapshot
  onToast?: (message: string, tone?: ToastState['tone']) => void
  onRefresh?: () => void
}

export function CostPanel({ snapshot, onToast, onRefresh }: CostPanelProps) {
  const model = useMemo(() => buildCostPanelModel(snapshot), [snapshot])
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])
  const handleCopy = async () => {
    const ok = await copyTextToClipboard(model.copyText)
    if (!ok) {
      onToast?.('复制费用摘要失败，请手动选择文本复制。', 'warning')
      return
    }
    setCopied(true)
    onToast?.('已复制脱敏费用摘要。', 'success')
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 2000)
  }
  return (
    <CostPanelView
      model={model}
      copied={copied}
      onCopy={() => void handleCopy()}
      onRefresh={onRefresh}
    />
  )
}

export interface CostPanelViewProps {
  model: CostPanelModel
  copied?: boolean
  onCopy?: () => void
  onRefresh?: () => void
}

export function CostPanelView({ model, copied = false, onCopy, onRefresh }: CostPanelViewProps) {
  const { summary, planned, plannedApproved } = model
  const budget = summary.budget
  return (
    <section className="pa-cost" aria-labelledby="pa-cost-title">
      <header className="pa-cost__head">
        <div>
          <span className="pa-cost__eyebrow">COST PROTECTION</span>
          <h2 id="pa-cost-title">费用面板与付费保护</h2>
          <p className="pa-cost__hint">
            金额统一以整数最小货币单位展示与计算；未知价格不会按 0 处理。超预算、未知费用、重复付费与远端未对账会由后端阻止继续执行、恢复、重试或审批。
          </p>
        </div>
        <div className="pa-cost__head-actions">
          <button type="button" className="pa-cost__btn" onClick={onCopy} disabled={!onCopy}>
            {copied ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
            {copied ? '已复制摘要' : '复制脱敏费用摘要'}
          </button>
          <button type="button" className="pa-cost__btn" onClick={onRefresh} disabled={!onRefresh}>
            <ArrowClockwise aria-hidden="true" size={16} />刷新费用状态
          </button>
        </div>
      </header>

      <div className="pa-cost__status-grid" aria-label="费用保护状态">
        <div className="pa-cost__stat" data-tone={model.blocked ? 'danger' : 'success'}>
          <span>后端保护状态</span>
          <strong>{model.blocked ? '已阻止继续执行' : model.requiresApproval ? '继续前需要批准' : '允许执行'}</strong>
          <small>
            {model.blocked
              ? '存在阻塞项，后端会拒绝运行、恢复、重试或审批'
              : model.requiresApproval
                ? '需要人工审批费用范围或支付工具'
                : '当前没有阻塞或待批准的付费保护项'}
          </small>
        </div>
        <div className="pa-cost__stat" data-tone={model.budgetInvalid ? 'danger' : budget ? 'info' : 'muted'}>
          <span>预算上限</span>
          <strong>{model.budgetInvalid ? '预算配置无效' : model.budgetCapText ?? '未设置预算上限'}</strong>
          <small>
            {budget
              ? `付费工具需先批准：${budget.requirePaidApproval ? '是' : '否'}`
              : model.budgetInvalid
                ? '预算必须是非负整数最小货币单位与三位大写币种'
                : '未设置上限时仍逐项登记费用并阻止未知费用'}
          </small>
        </div>
        <div className="pa-cost__stat" data-tone={model.summary.operations.length > 0 ? 'info' : 'muted'}>
          <span>费用操作</span>
          <strong>{model.summary.operations.length} 项</strong>
          <small>预留、已确认、未知与失败记录均来自 Host SQLite 账本</small>
        </div>
        <div className="pa-cost__stat" data-tone={summary.protections.approvedPaidToolCount > 0 ? 'success' : 'muted'}>
          <span>工具授权</span>
          <strong>{model.paidToolRows.length} 个付费/未知工具</strong>
          <small>
            {plannedApproved
              ? `已批准方案授权，未知价格确认 ${summary.protections.approvedUnknownPriceCount} 项`
              : summary.protections.paidToolsPendingApproval.length > 0
                ? `待批准 ${summary.protections.paidToolsPendingApproval.length} 项`
                : '尚未生成方案成本模型'}
          </small>
        </div>
      </div>

      {model.issueRows.length > 0 && (
        <div className="pa-cost__issues" aria-label="付费保护问题">
          <h3>付费保护提示</h3>
          <div className="pa-cost__issue-list">
            {model.issueRows.map((issue) => (
              <article
                key={`${issue.code}-${issue.title}-${issue.message.slice(0, 24)}`}
                className="pa-cost__issue"
                data-tone={issue.tone}
                data-code={issue.code}
              >
                <div className="pa-cost__issue-top">
                  <WarningCircle aria-hidden="true" size={17} />
                  <span className="pa-cost__pill" data-tone={issue.tone}>{issue.severityLabel}</span>
                  <code>{issue.code}</code>
                </div>
                <strong>{issue.title}</strong>
                <p>{issue.message}</p>
              </article>
            ))}
          </div>
        </div>
      )}

      <div className="pa-cost__section" aria-label="按币种费用汇总">
        <div className="pa-cost__section-head">
          <h3>按币种费用汇总</h3>
          <span className="pa-cost__meta">
            {summary.primaryCurrency ? `主币种 ${summary.primaryCurrency}` : '尚无币种记录'}
          </span>
        </div>
        {model.currencyCards.length === 0 ? (
          <p className="pa-cost__empty">
            暂无费用记录。任何新付费调用都会先写入预留记录并接受预算校验；预算变化或 provider 切换需要重新批准方案。
          </p>
        ) : (
          <div className="pa-cost__currency-grid">
            {model.currencyCards.map((card) => (
              <article key={card.currency} className="pa-cost__currency-card" data-over={card.overBudget ? 'true' : 'false'}>
                <header>
                  <strong>{card.currency}</strong>
                  <span className="pa-cost__pill" data-tone={card.overBudget ? 'danger' : card.unknownCount > 0 ? 'warning' : 'success'}>
                    {card.overBudget
                      ? `超预算 ${card.overBudgetText}`
                      : card.unknownCount > 0
                        ? `${card.unknownCount} 项未知待对账`
                        : '账本状态正常'}
                  </span>
                </header>
                <dl className="pa-cost__amounts">
                  <div><dt>估价</dt><dd>{card.estimatedText}</dd></div>
                  <div><dt>预留 / 已提交</dt><dd>{card.reservedText}</dd></div>
                  <div><dt>已确认</dt><dd>{card.confirmedText}</dd></div>
                  <div><dt>未知费用</dt><dd data-tone={card.unknownCount > 0 ? 'danger' : undefined}>{card.unknownText}</dd></div>
                  <div><dt>已占用合计</dt><dd>{card.committedText}</dd></div>
                  <div><dt>预算上限</dt><dd>{card.budgetCapText ?? '未设置'}</dd></div>
                  <div><dt>剩余预算</dt><dd>{card.remainingText ?? '—'}</dd></div>
                  <div><dt>记录数</dt><dd>{card.entryCount}</dd></div>
                </dl>
                {card.statusRows.length > 0 && (
                  <div className="pa-cost__status-row" aria-label={`${card.currency} 状态分布`}>
                    {card.statusRows.map((row) => (
                      <span key={row.status} className="pa-cost__pill" data-tone={row.tone}>
                        {row.label} {row.count}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>

      {model.providerRows.length > 0 && (
        <div className="pa-cost__section" aria-label="按 Provider 费用">
          <div className="pa-cost__section-head">
            <h3>按 Provider 费用</h3>
            <span className="pa-cost__meta">{model.providerRows.length} 个 provider / 币种组合</span>
          </div>
          <div className="pa-cost__table-wrap">
            <table className="pa-cost__table">
              <thead>
                <tr>
                  <th scope="col">Provider</th>
                  <th scope="col">币种</th>
                  <th scope="col">估价</th>
                  <th scope="col">预留</th>
                  <th scope="col">已确认</th>
                  <th scope="col">未知</th>
                  <th scope="col">已占用</th>
                  <th scope="col">记录</th>
                </tr>
              </thead>
              <tbody>
                {model.providerRows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row" data-label="Provider">{row.provider}</th>
                    <td data-label="币种">{row.currency}</td>
                    <td data-label="估价">{row.estimatedText}</td>
                    <td data-label="预留">{row.reservedText}</td>
                    <td data-label="已确认">{row.confirmedText}</td>
                    <td data-label="未知" data-tone={row.unknownCount > 0 ? 'danger' : undefined}>{row.unknownText}</td>
                    <td data-label="已占用">{row.committedText}</td>
                    <td data-label="记录">
                      {row.entryCount}
                      {row.duplicateRetryBlockedCount > 0 ? ` · 重复付费受保护 ${row.duplicateRetryBlockedCount}` : ''}
                      {row.remoteUnreconciledCount > 0 ? ` · 远端未对账 ${row.remoteUnreconciledCount}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="pa-cost__section" aria-label="方案成本模型与工具授权">
        <div className="pa-cost__section-head">
          <h3>方案成本模型与首次付费工具授权</h3>
          <span className="pa-cost__meta">
            {planned
              ? `${model.plannedArtifactLabel ?? '方案产物'} · ${plannedApproved ? '已批准' : '待审批'}`
              : '尚未生成方案成本模型'}
          </span>
        </div>
        {!planned ? (
          <p className="pa-cost__empty">尚未读取到方案成本模型；生成方案后会列出已知估价、未知价格项与需要首次批准的付费工具。</p>
        ) : (
          <div className="pa-cost__planned">
            <div className="pa-cost__planned-summary">
              <span className="pa-cost__pill" data-tone={plannedApproved ? 'success' : 'warning'}>
                {plannedApproved ? '方案已批准，工具范围已确认' : '方案未批准，首次付费工具需批准'}
              </span>
              <span>已知估价合计：<strong>{model.plannedEstimatedText}</strong></span>
              <span>未知价格项：<strong>{planned.unknownPriceCount}</strong></span>
              <span>付费/未知工具：<strong>{model.paidToolRows.length}</strong></span>
              {plannedApproved && (
                <span>已批准付费工具 {model.approvedPaidToolCount} 项，已确认未知价格 {model.approvedUnknownPriceCount} 项</span>
              )}
            </div>
            {model.paidToolRows.length > 0 && (
              <div className="pa-cost__tool-grid">
                {model.paidToolRows.map((tool) => (
                  <article key={tool.key} className="pa-cost__tool-card" data-pending={summary.protections.paidToolsPendingApproval.some((item) => item.tool === tool.tool && item.provider === tool.provider) ? 'true' : 'false'}>
                    <strong>{tool.tool}</strong>
                    <span>{tool.provider}</span>
                    <span className="pa-cost__pill" data-tone={tool.priceStatus === 'unknown' ? 'warning' : 'info'}>{tool.priceStatusLabel}</span>
                    <span>{tool.estimatedText}</span>
                    <small>
                      {plannedApproved
                        ? tool.priceStatus === 'unknown'
                          ? '未知价格已随方案审批确认，仍不按 0 计费'
                          : '已在批准方案的授权工具范围内'
                        : budget?.requirePaidApproval
                          ? '首次使用需先批准方案'
                          : '批准方案后才会执行付费调用'}
                    </small>
                  </article>
                ))}
              </div>
            )}
            {model.plannedPricedRows.length > 0 && (
              <div className="pa-cost__table-wrap">
                <table className="pa-cost__table">
                  <thead>
                    <tr>
                      <th scope="col">阶段</th>
                      <th scope="col">工具</th>
                      <th scope="col">Provider</th>
                      <th scope="col">操作</th>
                      <th scope="col">价格状态</th>
                      <th scope="col">估价</th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.plannedPricedRows.map((row) => (
                      <tr key={row.key}>
                        <td data-label="阶段">{row.stage}</td>
                        <th scope="row" data-label="工具">
                          {row.tool}
                          {row.reason && <small className="pa-cost__row-note">{row.reason}</small>}
                        </th>
                        <td data-label="Provider">{row.provider}</td>
                        <td data-label="操作">{row.operation}</td>
                        <td data-label="价格状态">{row.priceStatusLabel}</td>
                        <td data-label="估价">{row.estimatedText}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {model.plannedUnknownRows.length > 0 && (
              <div className="pa-cost__unknown-list">
                <h4>未知价格项（不按 0 元处理）</h4>
                <ul>
                  {model.plannedUnknownRows.map((row) => (
                    <li key={row.key}>
                      <code>{row.stage}</code>
                      <strong>{row.tool}</strong>
                      <span>{row.provider}</span>
                      <span className="pa-cost__pill" data-tone="warning">{row.estimatedText}</span>
                      <span>{row.reason || '未配置供应商价格'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="pa-cost__section" aria-label="费用流水">
        <div className="pa-cost__section-head">
          <h3>费用流水与阻止状态</h3>
          <span className="pa-cost__meta">{model.operationRows.length} 条记录</span>
        </div>
        {model.operationRows.length === 0 ? (
          <p className="pa-cost__empty">暂无费用流水记录。</p>
        ) : (
          <ul className="pa-cost__ops">
            {model.operationRows.map((operation) => (
              <li key={operation.key} className="pa-cost__op">
                <div className="pa-cost__op-top">
                  <span className="pa-cost__pill" data-tone={operation.statusTone}>{operation.statusLabel}</span>
                  <code>{operation.operationId}</code>
                </div>
                <div className="pa-cost__op-meta">
                  <span>Provider：{operation.provider}</span>
                  <span>币种：{operation.currency}</span>
                  <span>估价：{operation.estimatedText}</span>
                  <span>预留：{operation.reservedText}</span>
                  <span>实际：{operation.actualText}</span>
                  {operation.remoteJobId && <span>远端任务：{operation.remoteJobId}</span>}
                </div>
                {operation.flags.length > 0 && (
                  <div className="pa-cost__op-flags">
                    {operation.flags.map((flag) => (
                      <span key={flag} className="pa-cost__pill" data-tone={flag.includes('禁止') || flag.includes('未知') || flag.includes('未对账') ? 'danger' : 'info'}>{flag}</span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="pa-cost__foot">
        金额展示示例：{model.primaryCurrency ? `${model.primaryCurrency} ` : ''}12.34 表示 1234 最小货币单位，全程整数运算；未知费用既不计为 0，也不会被自动重试绕过预算或审批。
      </p>
    </section>
  )
}
