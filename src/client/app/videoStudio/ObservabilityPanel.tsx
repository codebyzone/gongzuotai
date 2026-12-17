import {
  ArrowClockwise,
  Check,
  Copy,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OpenMontageDiagnosticsResponse } from '../hostClient'
import { getOpenMontageDiagnostics } from '../hostClient'
import type { ToastState } from '../primitives'
import { copyTextToClipboard } from './PipelineTimelinePanel'
import { describeOpenMontageError } from './projectReviewModel'
import { buildObservabilityPanelModel, type ObservabilityPanelModel } from './observabilityPanelModel'

export interface ObservabilityPanelProps {
  projectId?: string
  onToast?: (message: string, tone?: ToastState['tone']) => void
}

export function ObservabilityPanel({ projectId, onToast }: ObservabilityPanelProps) {
  const [diagnostics, setDiagnostics] = useState<OpenMontageDiagnosticsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const requestSeq = useRef(0)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    const seq = ++requestSeq.current
    setLoading(true)
    setError(null)
    try {
      const next = await getOpenMontageDiagnostics(projectId)
      if (seq !== requestSeq.current) return
      setDiagnostics(next)
    } catch (cause) {
      if (seq !== requestSeq.current) return
      setError(describeOpenMontageError(cause, '读取本地诊断失败').message)
    } finally {
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    setCopied(false)
    void load()
    return () => {
      requestSeq.current += 1
    }
  }, [load])

  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current)
  }, [])

  const model = useMemo(() => (diagnostics ? buildObservabilityPanelModel(diagnostics) : null), [diagnostics])

  const handleCopy = async () => {
    if (!model) return
    const ok = await copyTextToClipboard(model.copyText)
    if (!ok) {
      onToast?.('复制本地诊断摘要失败，请手动选择文本复制。', 'warning')
      return
    }
    setCopied(true)
    onToast?.('已复制脱敏本地诊断摘要。', 'success')
    if (copiedTimer.current) clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section className="pa-observability" aria-labelledby="pa-observability-title">
      <header className="pa-observability__head">
        <div>
          <span className="pa-observability__eyebrow">LOCAL OBSERVABILITY</span>
          <h2 id="pa-observability-title">性能、资源与本地诊断</h2>
          <p className="pa-observability__hint">
            记录真实阶段耗时、排队、缓存命中、磁盘占用与 token/费用；诊断完全在本机读取与聚合，默认不外发遥测，不发起付费或远程调用。
          </p>
        </div>
        <div className="pa-observability__head-actions">
          <button
            type="button"
            className="pa-observability__btn"
            onClick={() => void handleCopy()}
            disabled={!model || loading}
          >
            {copied ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
            {copied ? '已复制摘要' : '复制脱敏诊断摘要'}
          </button>
          <button
            type="button"
            className="pa-observability__btn"
            onClick={() => void load()}
            disabled={loading}
          >
            <ArrowClockwise aria-hidden="true" size={16} />
            {loading ? '正在刷新诊断' : '刷新本地诊断'}
          </button>
        </div>
      </header>

      <div className="pa-observability__telemetry" data-external-transmission="false" role="status">
        <span className="pa-observability__pill" data-tone="success">无外部遥测</span>
        <span>{model?.telemetryLabel ?? '仅本机聚合 · 默认不外发遥测'}</span>
      </div>

      {loading && !model && (
        <p className="pa-observability__state" role="status" aria-live="polite">正在读取本地性能与资源诊断…</p>
      )}

      {error && (
        <div className="pa-observability__error" role="alert">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>无法读取本地诊断</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-observability__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {!loading && !error && !model && (
        <p className="pa-observability__empty">暂无可展示的本地诊断数据。</p>
      )}

      {model && diagnostics && (
        <ObservabilityPanelView
          model={model}
          diagnostics={diagnostics}
          refreshing={loading}
        />
      )}
    </section>
  )
}

export interface ObservabilityPanelViewProps {
  model: ObservabilityPanelModel
  diagnostics: OpenMontageDiagnosticsResponse
  refreshing?: boolean
}

export function ObservabilityPanelView({ model, diagnostics, refreshing = false }: ObservabilityPanelViewProps) {
  return (
    <div className="pa-observability__body" aria-busy={refreshing}>
      <div className="pa-observability__status-grid" aria-label="本地可观测性状态">
        {model.stats.map((stat) => (
          <div key={stat.key} className="pa-observability__stat" data-tone={stat.tone}>
            <span>{stat.label}</span>
            <strong>{stat.value}</strong>
            <small>{stat.hint}</small>
          </div>
        ))}
      </div>

      <div className="pa-observability__banner" data-tone={model.resourceTone}>
        <div className="pa-observability__banner-top">
          <span className="pa-observability__pill" data-tone={model.resourceTone === 'danger' ? 'danger' : model.resourceTone === 'warning' ? 'warning' : 'success'}>
            {model.resourceLabel}
          </span>
          <span className="pa-observability__meta">阈值来自环境变量或默认策略，可随时调整</span>
        </div>
        <p>{model.resourceHint}</p>
        {model.resourceIssues.length > 0 && (
          <ul className="pa-observability__issue-list">
            {model.resourceIssues.map((issue) => (
              <li key={issue.code}>
                <code>{issue.code}</code>
                <span>{issue.message}</span>
                <span className="pa-observability__pill" data-tone={issue.blocking ? 'danger' : 'warning'}>
                  {issue.blocking ? '阻止重操作' : '仅提示'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="pa-observability__section" aria-label="阶段耗时与排队">
        <div className="pa-observability__section-head">
          <h3>阶段生成耗时与排队</h3>
          <span className="pa-observability__meta">来源：阶段事件持久化，不依赖外部遥测</span>
        </div>
        <dl className="pa-observability__detail-grid">
          {model.stageDetail.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
        {model.recentStageRows.length === 0 ? (
          <p className="pa-observability__empty">当前范围尚无阶段运行记录。运行阶段后会记录排队等待、执行耗时与 Agent token。</p>
        ) : (
          <div className="pa-observability__table-wrap">
            <table className="pa-observability__table">
              <thead>
                <tr>
                  <th scope="col">阶段</th>
                  <th scope="col">状态</th>
                  <th scope="col">排队</th>
                  <th scope="col">耗时</th>
                  <th scope="col">Tokens</th>
                </tr>
              </thead>
              <tbody>
                {model.recentStageRows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row" data-label="阶段">{row.stageKey} · {row.revision}</th>
                    <td data-label="状态"><span className="pa-observability__pill" data-tone={row.status === 'failed' ? 'danger' : row.status === 'completed' ? 'success' : 'info'}>{row.statusLabel}</span></td>
                    <td data-label="排队">{row.queueWait}</td>
                    <td data-label="耗时">{row.duration}</td>
                    <td data-label="Tokens">{row.tokens}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="pa-observability__section" aria-label="缓存与费用">
        <div className="pa-observability__section-head">
          <h3>缓存命中与费用摘要</h3>
          <span className="pa-observability__meta">预算与未知费用仍受后端费用保护</span>
        </div>
        <div className="pa-observability__cache-grid">
          {model.cacheCards.map((card) => (
            <article key={card.label} className="pa-observability__card">
              <span>{card.label}</span>
              <strong>{card.value}</strong>
              <small>{card.hint}</small>
            </article>
          ))}
        </div>
        {model.costRows.length === 0 ? (
          <p className="pa-observability__empty">{model.costEmptyText}</p>
        ) : (
          <div className="pa-observability__table-wrap">
            <table className="pa-observability__table">
              <thead>
                <tr>
                  <th scope="col">币种</th>
                  <th scope="col">已占用</th>
                  <th scope="col">预算上限</th>
                  <th scope="col">剩余</th>
                  <th scope="col">未知待对账</th>
                  <th scope="col">记录</th>
                </tr>
              </thead>
              <tbody>
                {model.costRows.map((row) => (
                  <tr key={row.currency}>
                    <th scope="row" data-label="币种">{row.currency}</th>
                    <td data-label="已占用" data-tone={row.overBudget ? 'danger' : undefined}>{row.committed}</td>
                    <td data-label="预算上限">{row.budget}</td>
                    <td data-label="剩余">{row.remaining}</td>
                    <td data-label="未知待对账" data-tone={row.unknownCount > 0 ? 'danger' : undefined}>{row.unknownCount}</td>
                    <td data-label="记录">{row.entryCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="pa-observability__section" aria-label="Token 用量">
        <div className="pa-observability__section-head">
          <h3>Token 用量</h3>
          <span className="pa-observability__meta">{model.tokenNote}</span>
        </div>
        <div className="pa-observability__table-wrap">
          <table className="pa-observability__table">
            <thead>
              <tr>
                <th scope="col">来源</th>
                <th scope="col">调用</th>
                <th scope="col">输入</th>
                <th scope="col">输出</th>
                <th scope="col">缓存读 / 写</th>
                <th scope="col">合计</th>
              </tr>
            </thead>
            <tbody>
              {model.tokenRows.map((row) => (
                <tr key={row.key}>
                  <th scope="row" data-label="来源">{row.source}</th>
                  <td data-label="调用">{row.calls}</td>
                  <td data-label="输入">{row.input}</td>
                  <td data-label="输出">{row.output}</td>
                  <td data-label="缓存读 / 写">{row.cache}</td>
                  <td data-label="合计">{row.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!diagnostics.tokens.textAdapter.logAvailable && (
          <p className="pa-observability__empty">尚未发现本地文字适配器用量日志；产生真实文字模型调用后会从本机日志读取，不会外发。</p>
        )}
      </div>

      <div className="pa-observability__section" aria-label="操作耗时与资源中止记录">
        <div className="pa-observability__section-head">
          <h3>操作耗时与资源中止记录</h3>
          <span className="pa-observability__meta">
            已阻止 {diagnostics.resourceGuard.blockedCount} 次 · 记录上限 {diagnostics.limits.maxOperationRows} 项
          </span>
        </div>
        {model.operationRows.length === 0 ? (
          <p className="pa-observability__empty">尚无重操作性能记录。执行渲染、合成、导出或阶段运行后会记录脱敏耗时与结果。</p>
        ) : (
          <div className="pa-observability__table-wrap">
            <table className="pa-observability__table">
              <thead>
                <tr>
                  <th scope="col">操作</th>
                  <th scope="col">次数</th>
                  <th scope="col">成功 / 失败</th>
                  <th scope="col">缓存复用</th>
                  <th scope="col">平均</th>
                  <th scope="col">最长</th>
                  <th scope="col">最近</th>
                </tr>
              </thead>
              <tbody>
                {model.operationRows.map((row) => (
                  <tr key={row.operation}>
                    <th scope="row" data-label="操作"><code>{row.operation}</code></th>
                    <td data-label="次数">{row.count}{row.blockedCount > 0 ? `（中止 ${row.blockedCount}）` : ''}</td>
                    <td data-label="成功 / 失败">{row.okCount} / {row.failureCount}</td>
                    <td data-label="缓存复用">{row.cachedCount}</td>
                    <td data-label="平均">{row.avg}</td>
                    <td data-label="最长">{row.max}</td>
                    <td data-label="最近">{row.lastAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {model.resourceBlockRows.length > 0 && (
          <ul className="pa-observability__block-list">
            {model.resourceBlockRows.map((row) => (
              <li key={row.key}>
                <code>{row.operation}</code>
                <span className="pa-observability__pill" data-tone="danger">{row.issueLabel}</span>
                <span className="pa-observability__meta">{row.createdAt}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="pa-observability__section" aria-label="磁盘占用与本地存储">
        <div className="pa-observability__section-head">
          <h3>磁盘占用与本地存储</h3>
          <span className="pa-observability__meta">
            {model.storageTruncated ? '达到扫描上限，结果为下限估计' : '有界异步扫描，不跟随符号链接'}
          </span>
        </div>
        <div className="pa-observability__storage-list">
          {model.storageRows.map((row) => (
            <div key={row.key} className="pa-observability__storage-row">
              <strong>{row.label}</strong>
              <span>{row.bytes}</span>
              <small>{row.files}{row.truncated ? ' · 已截断' : ''}</small>
            </div>
          ))}
        </div>
        <p className="pa-observability__foot">{model.limitsNote}</p>
      </div>

      <div className="pa-observability__section" aria-label="批量、配额与远程 Worker 预留">
        <div className="pa-observability__section-head">
          <h3>商业化与扩展预留（不强制云化）</h3>
          <span className="pa-observability__meta">仅本机执行，不外发任务</span>
        </div>
        <div className="pa-observability__commercial-grid">
          {model.commercializationRows.map((row) => (
            <article key={row.key} className="pa-observability__card" data-active={row.active ? 'true' : 'false'}>
              <header>
                <strong>{row.label}</strong>
                <span className="pa-observability__pill" data-tone={row.active ? 'success' : 'info'}>{row.stateLabel}</span>
              </header>
              <p>{row.description}</p>
            </article>
          ))}
        </div>
      </div>

      <div className="pa-observability__section" aria-label="运行环境与隐私">
        <div className="pa-observability__section-head">
          <h3>真实运行环境与隐私</h3>
          <span className="pa-observability__meta">诊断生成于 {model.environmentRows.length > 0 ? diagnostics.generatedAt.replace('T', ' ').slice(0, 19) : '—'}</span>
        </div>
        <dl className="pa-observability__detail-grid">
          {model.environmentRows.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
        <p className="pa-observability__foot">{model.telemetryNote}</p>
        <p className="pa-observability__foot">{model.privacyNote}</p>
      </div>
    </div>
  )
}
