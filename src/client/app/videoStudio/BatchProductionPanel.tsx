import { ArrowClockwise, Plus, SpinnerGap, WarningCircle, X } from '@phosphor-icons/react'
import { FormEvent, RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createOpenMontageProductionBatch,
  getOpenMontageProductionBatch,
  listOpenMontageProductionBatches,
  listOpenMontageProjects,
  startOpenMontageProductionBatch,
  type OpenMontageProductionBatchItemView,
  type OpenMontageProductionBatchView,
  type OpenMontageProjectRecord,
} from '../hostClient'
import { formatLocalTime } from '../primitives'
import { createClientRequestId, projectStatusLabel } from './videoStudioModel'
import { describeOpenMontageError, type OpenMontageErrorInfo } from './projectReviewModel'
import {
  EMPTY_BATCH_PRODUCTION_FORM,
  batchItemStatusView,
  batchStatusView,
  formatBatchMinor,
  validateBatchProductionForm,
  type BatchProductionFormState,
} from './productionModel'

export interface BatchProductionViewProps {
  batches: OpenMontageProductionBatchView[]
  projects: OpenMontageProjectRecord[]
  loading: boolean
  error: string | null
  form: BatchProductionFormState
  formError: string | null
  actionError: OpenMontageErrorInfo | null
  notice: string | null
  creating: boolean
  startingBatchId: string | null
  onClose: () => void
  onRefresh: () => void
  onFormChange: (patch: Partial<BatchProductionFormState>) => void
  onToggleProject: (projectId: string, checked: boolean) => void
  onAllocationChange: (projectId: string, value: string) => void
  onCreate: (event: FormEvent) => void
  onStart: (batchId: string) => void
  onOpenProject: (projectId: string) => void
  closeButtonRef?: RefObject<HTMLButtonElement>
}

function projectTitle(project: OpenMontageProjectRecord | undefined, fallbackId: string): string {
  const title = project?.title?.trim()
  return title ? title : fallbackId
}

function BatchItemCard({
  item,
  projectTitleText,
  busy,
  onOpenProject,
}: {
  item: OpenMontageProductionBatchItemView
  projectTitleText: string
  busy: boolean
  onOpenProject: (projectId: string) => void
}) {
  const statusView = batchItemStatusView(item.status)
  return (
    <li className="pa-prod-manager__item" data-testid={`batch-item-${item.projectId}`}>
      <div className="pa-prod-manager__item-head">
        <div>
          <strong>{projectTitleText}</strong>
          <span className="pa-prod-manager__mono">{item.projectId}</span>
        </div>
        <span className="pa-prod-manager__badge" data-tone={statusView.tone}>{statusView.label}</span>
      </div>
      <dl className="pa-prod-manager__item-facts">
        <div><dt>项目状态</dt><dd>{item.projectStatus ? projectStatusLabel(item.projectStatus as never) : '未知'}{item.projectRevision !== null ? ` · r${item.projectRevision}` : ''}</dd></div>
        <div><dt>当前阶段</dt><dd>{item.stageKey ? `${item.stageKey}${item.stageRevision !== null ? ` r${item.stageRevision}` : ''}` : item.currentStage ?? '未开始'}</dd></div>
        <div><dt>预算上限</dt><dd>{formatBatchMinor(item.budgetCapMinor, item.budgetCurrency)}</dd></div>
        <div><dt>已占用</dt><dd>{formatBatchMinor(item.committedMinor, item.budgetCurrency)}</dd></div>
        <div><dt>剩余预算</dt><dd>{formatBatchMinor(item.remainingMinor, item.budgetCurrency)}</dd></div>
        <div><dt>调度步骤</dt><dd>{item.step}</dd></div>
      </dl>
      {item.taskId && (
        <p className="pa-prod-manager__meta-line">任务 <span className="pa-prod-manager__mono">{item.taskId}</span>{item.startedAt ? ` · 开始于 ${formatLocalTime(item.startedAt)}` : ''}</p>
      )}
      {(item.needsApproval || item.status === 'awaiting_approval') && (
        <p className="pa-prod-manager__approval-note" role="status">
          该项目独立等待人工审批：请在项目内批准或拒绝后，返回本批次点击「继续调度」。
        </p>
      )}
      {item.errorMessage && (
        <p className="pa-prod-manager__item-error" role="alert">
          {item.errorCode ? `${item.errorCode}：` : ''}{item.errorMessage}
        </p>
      )}
      <div className="pa-prod-manager__item-actions">
        <button
          type="button"
          className="pa-prod-manager__btn"
          onClick={() => onOpenProject(item.projectId)}
          disabled={busy}
          data-testid={`batch-open-project-${item.projectId}`}
        >
          打开项目
        </button>
      </div>
    </li>
  )
}

export function BatchProductionView({
  batches,
  projects,
  loading,
  error,
  form,
  formError,
  actionError,
  notice,
  creating,
  startingBatchId,
  onClose,
  onRefresh,
  onFormChange,
  onToggleProject,
  onAllocationChange,
  onCreate,
  onStart,
  onOpenProject,
  closeButtonRef,
}: BatchProductionViewProps) {
  const busy = creating || startingBatchId !== null
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])
  const eligibleProjects = useMemo(() => projects.filter((project) => (
    !project.archivedAt
    && !['running', 'awaiting_approval', 'needs_reconciliation', 'succeeded'].includes(project.status)
  )), [projects])
  const selectedProjects = form.selectedProjectIds
    .map((projectId) => ({ projectId, project: projectById.get(projectId) }))
  const canClose = !busy

  return (
    <div
      className="pa-vstudio__modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && canClose) onClose()
      }}
    >
      <section
        className="pa-vstudio__modal pa-prod-manager"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pa-prod-manager-title"
        data-testid="batch-production"
      >
        <header className="pa-vstudio__modal-head">
          <div>
            <span className="pa-vstudio__eyebrow">OPENMONTAGE BATCH PRODUCTION</span>
            <h2 id="pa-prod-manager-title">批量生产与预算调度</h2>
          </div>
          <div className="pa-prod-manager__head-actions">
            <button
              type="button"
              className="pa-vstudio__icon-btn"
              aria-label="刷新批次与项目"
              onClick={onRefresh}
              disabled={loading || busy}
            >
              <ArrowClockwise aria-hidden="true" size={18} />
            </button>
            <button
              type="button"
              className="pa-vstudio__icon-btn"
              aria-label="关闭批量生产"
              onClick={onClose}
              disabled={!canClose}
              ref={closeButtonRef}
              data-testid="batch-production-close"
            >
              <X aria-hidden="true" size={19} />
            </button>
          </div>
        </header>

        <div className="pa-prod-manager__body">
          {error && (
            <div className="pa-vstudio__alert" role="alert" data-tone="danger">
              <WarningCircle aria-hidden="true" size={18} />
              <div><strong>批量生产数据加载失败</strong><p>{error}</p></div>
              <button type="button" className="pa-prod-manager__btn" onClick={onRefresh} disabled={loading || busy}>重试</button>
            </div>
          )}
          {actionError && (
            <div className="pa-vstudio__alert" role="alert" data-tone="danger">
              <WarningCircle aria-hidden="true" size={18} />
              <div>
                <strong>{actionError.title}</strong>
                <p>{actionError.message}{actionError.hint ? ` ${actionError.hint}` : ''}</p>
              </div>
            </div>
          )}
          {notice && (
            <div className="pa-vstudio__alert" role="status" data-tone="success">
              <div><strong>{notice}</strong></div>
            </div>
          )}

          <div className="pa-prod-manager__layout">
            <form className="pa-prod-manager__form" onSubmit={onCreate} noValidate aria-label="创建批量生产批次">
              <h3>新建批次</h3>
              <p className="pa-prod-manager__hint">批次只做本地调度、预算隔离与人工审批阻塞；不自动批准付费能力，也不并发超过设定上限。</p>
              <label className="pa-vstudio__field">
                <span>批次名称<em aria-hidden="true">*</em></span>
                <input
                  type="text"
                  value={form.name}
                  maxLength={200}
                  placeholder="例如：虚构示例批量生产甲"
                  onChange={(event) => onFormChange({ name: event.target.value })}
                  disabled={busy}
                  data-testid="batch-name-input"
                />
              </label>
              <div className="pa-prod-manager__form-grid">
                <label className="pa-vstudio__field">
                  <span>并发上限（1–8）<em aria-hidden="true">*</em></span>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    step={1}
                    value={form.concurrencyLimit}
                    onChange={(event) => onFormChange({ concurrencyLimit: event.target.value })}
                    disabled={busy}
                    data-testid="batch-concurrency-input"
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>货币代码<em aria-hidden="true">*</em></span>
                  <input
                    type="text"
                    value={form.currency}
                    maxLength={3}
                    placeholder="CNY"
                    onChange={(event) => onFormChange({ currency: event.target.value.toUpperCase().slice(0, 3) })}
                    disabled={busy}
                    data-testid="batch-currency-input"
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>总预算上限（主单位）<em aria-hidden="true">*</em></span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.totalCap}
                    placeholder="例如 10 或 10.50"
                    onChange={(event) => onFormChange({ totalCap: event.target.value })}
                    disabled={busy}
                    data-testid="batch-total-cap-input"
                  />
                </label>
              </div>
              <label className="pa-prod-manager__check">
                <input
                  type="checkbox"
                  checked={form.requirePaidApproval}
                  onChange={(event) => onFormChange({ requirePaidApproval: event.target.checked })}
                  disabled={busy}
                  data-testid="batch-require-approval-input"
                />
                <span>付费调用前必须人工审批（推荐保持勾选）</span>
              </label>

              <fieldset className="pa-prod-manager__projects">
                <legend>选择项目（已选 {form.selectedProjectIds.length}）</legend>
                {loading && projects.length === 0 ? (
                  <p className="pa-prod-manager__hint">正在读取可加入批次的项目…</p>
                ) : eligibleProjects.length === 0 ? (
                  <p className="pa-prod-manager__hint">当前没有可加入批次的草稿、暂停、失败或待继续项目。</p>
                ) : (
                  <div className="pa-prod-manager__project-list">
                    {eligibleProjects.map((project) => {
                      const checked = form.selectedProjectIds.includes(project.id)
                      return (
                        <label key={project.id} className="pa-prod-manager__project-option">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(event) => onToggleProject(project.id, event.target.checked)}
                            disabled={busy}
                            data-testid={`batch-project-${project.id}`}
                          />
                          <span>
                            <strong>{projectTitle(project, project.id)}</strong>
                            <em>{projectStatusLabel(project.status)} · {project.pipeline} · r{project.revision}</em>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </fieldset>

              {selectedProjects.length > 0 && (
                <fieldset className="pa-prod-manager__projects">
                  <legend>每项目预算分配（可全部留空自动均分）</legend>
                  <div className="pa-prod-manager__allocation-list">
                    {selectedProjects.map(({ projectId, project }) => (
                      <label key={projectId} className="pa-vstudio__field">
                        <span>{projectTitle(project, projectId)} 分配上限（{form.currency || 'CNY'}）</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={form.allocations[projectId] ?? ''}
                          placeholder="留空则均分"
                          onChange={(event) => onAllocationChange(projectId, event.target.value)}
                          disabled={busy}
                          data-testid={`batch-allocation-${projectId}`}
                        />
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              {formError && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger">
                  <WarningCircle aria-hidden="true" size={18} />
                  <div><strong>无法创建批次</strong><p>{formError}</p></div>
                </div>
              )}

              <div className="pa-vstudio__form-actions">
                <button
                  type="button"
                  className="pa-prod-manager__btn"
                  onClick={() => onFormChange({ ...EMPTY_BATCH_PRODUCTION_FORM })}
                  disabled={busy}
                >
                  重置表单
                </button>
                <button type="submit" className="pa-prod-manager__btn" data-primary="true" disabled={busy} data-testid="batch-create-submit">
                  {creating ? <SpinnerGap aria-hidden="true" size={17} className="pa-vstudio__spin" /> : <Plus aria-hidden="true" size={17} />}
                  {creating ? '正在创建批次…' : '创建批次'}
                </button>
              </div>
            </form>

            <div className="pa-prod-manager__list">
              <div className="pa-prod-manager__list-head">
                <h3>批次列表（{batches.length}）</h3>
                <button type="button" className="pa-prod-manager__btn" onClick={onRefresh} disabled={loading || busy}>
                  <ArrowClockwise aria-hidden="true" size={16} />{loading ? '刷新中…' : '刷新批次'}
                </button>
              </div>
              {batches.length === 0 && !loading ? (
                <p className="pa-prod-manager__hint">还没有批量生产批次。从左侧选择多个项目并设置并发与预算后创建。</p>
              ) : (
                <div className="pa-prod-manager__cards">
                  {batches.map((batch) => {
                    const statusView = batchStatusView(batch.status)
                    const startBusy = startingBatchId === batch.id
                    const terminal = batch.status === 'completed' || batch.status === 'cancelled'
                    const startLabel = batch.status === 'draft'
                      ? '开始批量生产'
                      : batch.status === 'completed'
                        ? '已完成'
                        : batch.status === 'cancelled'
                          ? '已取消'
                          : '继续调度'
                    return (
                      <article key={batch.id} className="pa-prod-manager__card" data-testid={`batch-card-${batch.id}`}>
                        <header className="pa-prod-manager__card-head">
                          <div>
                            <strong>{batch.name}</strong>
                            <span className="pa-prod-manager__mono">{batch.id}</span>
                          </div>
                          <span className="pa-prod-manager__badge" data-tone={statusView.tone}>{statusView.label}</span>
                        </header>
                        <dl className="pa-prod-manager__batch-facts">
                          <div><dt>并发上限</dt><dd>{batch.concurrencyLimit}</dd></div>
                          <div><dt>总预算上限</dt><dd>{formatBatchMinor(batch.budget.totalCapMinor, batch.budget.currency)}</dd></div>
                          <div><dt>已分配</dt><dd>{formatBatchMinor(batch.allocatedMinor, batch.budget.currency)}</dd></div>
                          <div><dt>已占用</dt><dd>{formatBatchMinor(batch.committedMinor, batch.budget.currency)}</dd></div>
                          <div><dt>付费审批</dt><dd>{batch.budget.requirePaidApproval ? '需人工审批' : '无需审批'}</dd></div>
                          <div><dt>更新</dt><dd>{formatLocalTime(batch.updatedAt)}</dd></div>
                        </dl>
                        <div className="pa-prod-manager__summary" aria-label="批次项目状态统计">
                          <span>待调度 {batch.summary.pending}</span>
                          <span>排队 {batch.summary.queued}</span>
                          <span>运行 {batch.summary.running}</span>
                          <span>待审批 {batch.summary.awaitingApproval}</span>
                          <span>受阻 {batch.summary.blocked}</span>
                          <span>完成 {batch.summary.succeeded}</span>
                          <span>失败 {batch.summary.failed}</span>
                          <span>取消 {batch.summary.cancelled}</span>
                        </div>
                        <div className="pa-prod-manager__card-actions">
                          <button
                            type="button"
                            className="pa-prod-manager__btn"
                            data-primary="true"
                            onClick={() => onStart(batch.id)}
                            disabled={busy || terminal}
                            data-testid={`batch-start-${batch.id}`}
                          >
                            {startBusy ? <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" /> : null}
                            {startBusy ? '正在调度…' : startLabel}
                          </button>
                        </div>
                        <ul className="pa-prod-manager__items">
                          {batch.items.map((item) => (
                            <BatchItemCard
                              key={item.projectId}
                              item={item}
                              projectTitleText={projectTitle(projectById.get(item.projectId), item.projectTitle?.trim() || item.projectId)}
                              busy={busy}
                              onOpenProject={onOpenProject}
                            />
                          ))}
                        </ul>
                      </article>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}

export function BatchProductionPanel({
  open,
  onClose,
  onOpenProject,
  onToast,
}: {
  open: boolean
  onClose: () => void
  onOpenProject: (projectId: string) => void
  onToast: (message: string, tone?: 'success' | 'warning' | 'info') => void
}) {
  const [batches, setBatches] = useState<OpenMontageProductionBatchView[]>([])
  const [projects, setProjects] = useState<OpenMontageProjectRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState<BatchProductionFormState>({ ...EMPTY_BATCH_PRODUCTION_FORM })
  const [formError, setFormError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<OpenMontageErrorInfo | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [startingBatchId, setStartingBatchId] = useState<string | null>(null)
  const createRequestRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const loadSeq = useRef(0)

  const loadAll = useCallback(async (silent = false) => {
    const seq = ++loadSeq.current
    if (!silent) {
      setLoading(true)
      setError(null)
    }
    try {
      const [batchResult, projectResult] = await Promise.all([
        listOpenMontageProductionBatches(),
        listOpenMontageProjects({ limit: 200 }),
      ])
      if (seq !== loadSeq.current) return
      setBatches(batchResult.batches)
      setProjects(projectResult.projects)
    } catch (cause) {
      if (seq !== loadSeq.current) return
      if (!silent) setError(describeOpenMontageError(cause, '批量生产数据加载失败，请重试').message)
    } finally {
      if (!silent && seq === loadSeq.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setFormError(null)
    setActionError(null)
    setNotice(null)
    void loadAll()
  }, [open, loadAll])

  const busy = creating || startingBatchId !== null

  useEffect(() => {
    if (!open) return
    const focusTimer = window.setTimeout(() => closeButtonRef.current?.focus(), 0)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, busy, onClose])

  useEffect(() => {
    if (!open) return
    const active = batches.some((batch) => batch.status === 'running' || batch.status === 'awaiting_approval')
    if (!active) return
    const timer = window.setInterval(() => void loadAll(true), 2500)
    return () => window.clearInterval(timer)
  }, [open, batches, loadAll])

  const start = async (batchId: string) => {
    if (busy) return
    setStartingBatchId(batchId)
    setActionError(null)
    setNotice(null)
    try {
      const result = await startOpenMontageProductionBatch(batchId, createClientRequestId())
      setBatches((current) => current.map((batch) => (batch.id === result.batch.id ? result.batch : batch)))
      const message = result.batch.status === 'completed'
        ? `批次「${result.batch.name}」已完成调度`
        : '批量生产已调度，正在按并发上限执行；遇到项目审批会单独停下等待人工处理。'
      setNotice(message)
      onToast(message, 'success')
    } catch (cause) {
      setActionError(describeOpenMontageError(cause, '启动批量生产失败，请刷新后重试'))
    } finally {
      setStartingBatchId(null)
    }
  }

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const validation = validateBatchProductionForm(form)
    if (validation.value === null) {
      setFormError(validation.error)
      return
    }
    const payload = validation.value
    const fingerprint = JSON.stringify(payload)
    if (!createRequestRef.current || createRequestRef.current.fingerprint !== fingerprint) {
      createRequestRef.current = { fingerprint, id: createClientRequestId() }
    }
    setCreating(true)
    setFormError(null)
    setActionError(null)
    setNotice(null)
    try {
      const result = await createOpenMontageProductionBatch({
        ...payload,
        clientRequestId: createRequestRef.current.id,
      })
      createRequestRef.current = null
      setBatches((current) => [result.batch, ...current.filter((batch) => batch.id !== result.batch.id)])
      setForm({ ...EMPTY_BATCH_PRODUCTION_FORM })
      const message = `批次「${result.batch.name}」已创建（草稿，未启动调度），预算分配已写入项目设置。`
      setNotice(message)
      onToast(message, 'success')
      void refreshBatchSilently(result.batch.id)
    } catch (cause) {
      setFormError(describeOpenMontageError(cause, '创建批次失败，请检查项目与预算后重试').message)
    } finally {
      setCreating(false)
    }
  }

  const refreshBatchSilently = async (batchId: string) => {
    try {
      const result = await getOpenMontageProductionBatch(batchId)
      setBatches((current) => current.map((batch) => (batch.id === result.batch.id ? result.batch : batch)))
    } catch {
      // 后台刷新失败不覆盖已确认的创建结果，下一次轮询会再次尝试。
    }
  }

  if (!open) return null

  return (
    <BatchProductionView
      batches={batches}
      projects={projects}
      loading={loading}
      error={error}
      form={form}
      formError={formError}
      actionError={actionError}
      notice={notice}
      creating={creating}
      startingBatchId={startingBatchId}
      onClose={onClose}
      onRefresh={() => void loadAll()}
      onFormChange={(patch) => {
        setForm((current) => ({ ...current, ...patch }))
        if (formError) setFormError(null)
      }}
      onToggleProject={(projectId, checked) => {
        setForm((current) => {
          const selected = new Set(current.selectedProjectIds)
          const allocations = { ...current.allocations }
          if (checked) {
            selected.add(projectId)
          } else {
            selected.delete(projectId)
            delete allocations[projectId]
          }
          return { ...current, selectedProjectIds: Array.from(selected), allocations }
        })
        if (formError) setFormError(null)
      }}
      onAllocationChange={(projectId, value) => {
        setForm((current) => ({ ...current, allocations: { ...current.allocations, [projectId]: value } }))
        if (formError) setFormError(null)
      }}
      onCreate={(event) => void create(event)}
      onStart={(batchId) => void start(batchId)}
      onOpenProject={(projectId) => {
        onOpenProject(projectId)
        onClose()
      }}
      closeButtonRef={closeButtonRef}
    />
  )
}
