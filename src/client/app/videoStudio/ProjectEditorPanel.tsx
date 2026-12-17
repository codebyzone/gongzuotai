import {
  ArrowClockwise,
  ArrowCounterClockwise,
  FloppyDisk,
  Plus,
  SpinnerGap,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react'
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import type { OpenMontageSnapshot } from '../hostClient'
import { updateOpenMontageProject } from '../hostClient'
import {
  IdempotencyKeyCache,
  aspectRatioLabel,
  buildUpdateProjectPayload,
  createEmptySourceRow,
  defaultProjectEditForm,
  describeOpenMontageError,
  projectEditBlockedReason,
  stableStringify,
  validateProjectEditForm,
  type OpenMontageErrorInfo,
  type ProjectEditForm,
  type ProjectSourceRow,
} from './projectReviewModel'
import { ASPECT_RATIO_OPTIONS } from './videoStudioModel'

export type ProjectEditableTextField = Exclude<keyof ProjectEditForm, 'sources' | 'budgetRequirePaidApproval' | 'ttsRemoteConsent'>

export interface ProjectEditorViewProps {
  form: ProjectEditForm
  disabled: boolean
  readOnlyReason: string | null
  awaitingApproval: boolean
  saving: boolean
  dirty: boolean
  notice: string | null
  error: OpenMontageErrorInfo | null
  onFieldChange: (field: ProjectEditableTextField, value: string) => void
  onBudgetApprovalChange: (value: boolean) => void
  onTtsRemoteConsentChange: (value: boolean) => void
  onSourceChange: (key: string, field: 'title' | 'url' | 'sourceType' | 'summary', value: string) => void
  onAddSource: () => void
  onRemoveSource: (key: string) => void
  onSubmit: () => void
  onReset: () => void
  onRefresh: () => void
}

export function ProjectEditorView({
  form,
  disabled,
  readOnlyReason,
  awaitingApproval,
  saving,
  dirty,
  notice,
  error,
  onFieldChange,
  onBudgetApprovalChange,
  onTtsRemoteConsentChange,
  onSourceChange,
  onAddSource,
  onRemoveSource,
  onSubmit,
  onReset,
  onRefresh,
}: ProjectEditorViewProps) {
  const controlsDisabled = disabled || saving
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit()
  }
  return (
    <section className="pa-vstudio__panel pa-review__panel" aria-labelledby="pa-review-edit-title" id="pa-project-editor">
      <div className="pa-review__panel-head">
        <div>
          <h2 id="pa-review-edit-title">项目配置与来源</h2>
          <p className="pa-review__sub">编辑主题、授权来源、画幅、语言、时长、帧率与预算；保存时使用乐观锁 expectedRevision。</p>
        </div>
        <button type="button" className="pa-vstudio__btn" onClick={onRefresh} disabled={saving}>
          <ArrowClockwise aria-hidden="true" size={16} />刷新最新项目
        </button>
      </div>

      {readOnlyReason && (
        <div className="pa-review__note" role="status" data-tone="warning">{readOnlyReason}</div>
      )}
      {awaitingApproval && !readOnlyReason && (
        <div className="pa-review__note" role="status" data-tone="warning">
          当前有方案等待审批：修改项目设置会使对应审批失效并让项目回到草稿，需要重新生成方案后才能再次审批。
        </div>
      )}
      {notice && (
        <div className="pa-review__note" role="status" data-tone="success">{notice}</div>
      )}
      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone={error.isRevisionConflict ? 'warning' : 'danger'}>
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>{error.title}{error.code ? `（${error.code}）` : ''}</strong>
            <p>{error.message}</p>
            {error.hint && <p>{error.hint}</p>}
          </div>
          {error.requiresRefresh && (
            <button type="button" className="pa-vstudio__btn" onClick={onRefresh} disabled={saving}>刷新项目</button>
          )}
        </div>
      )}

      <form className="pa-vstudio__form pa-review__form" onSubmit={submit} noValidate>
        <div className="pa-vstudio__field-grid">
          <label className="pa-vstudio__field">
            <span>项目标题<em aria-hidden="true">*</em></span>
            <input
              type="text"
              value={form.title}
              maxLength={200}
              disabled={controlsDisabled}
              onChange={(event) => onFieldChange('title', event.target.value)}
              placeholder="项目标题"
            />
          </label>
          <label className="pa-vstudio__field">
            <span>语言</span>
            <input
              type="text"
              value={form.language}
              maxLength={35}
              disabled={controlsDisabled}
              onChange={(event) => onFieldChange('language', event.target.value)}
              placeholder="zh-CN"
            />
          </label>
        </div>

        <label className="pa-vstudio__field">
          <span>主题 / 内容方向</span>
          <textarea
            value={form.topic}
            maxLength={4000}
            rows={3}
            disabled={controlsDisabled}
            onChange={(event) => onFieldChange('topic', event.target.value)}
            placeholder="描述虚构或公开主题、目标观众与核心观点；修改后旧方案审批会失效"
          />
        </label>

        <div className="pa-vstudio__field-grid pa-review__field-grid-4">
          <label className="pa-vstudio__field">
            <span>画面比例</span>
            <select
              value={form.aspectRatio}
              disabled={controlsDisabled}
              onChange={(event) => onFieldChange('aspectRatio', event.target.value)}
            >
              {!ASPECT_RATIO_OPTIONS.some((option) => option.value === form.aspectRatio) && (
                <option value={form.aspectRatio}>{form.aspectRatio}</option>
              )}
              {ASPECT_RATIO_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="pa-vstudio__field">
            <span>时长（秒）</span>
            <input
              type="number"
              value={form.durationSec}
              min={1}
              max={7200}
              step={1}
              disabled={controlsDisabled}
              onChange={(event) => onFieldChange('durationSec', event.target.value)}
            />
          </label>
          <label className="pa-vstudio__field">
            <span>帧率（fps）</span>
            <input
              type="number"
              value={form.fps}
              min={1}
              max={120}
              step={1}
              disabled={controlsDisabled}
              onChange={(event) => onFieldChange('fps', event.target.value)}
            />
          </label>
          <label className="pa-vstudio__field">
            <span>当前规格</span>
            <output className="pa-review__readout">{aspectRatioLabel(form.aspectRatio)} · {form.durationSec} 秒 · {form.fps} fps</output>
          </label>
        </div>

        <fieldset className="pa-review__fieldset">
          <legend>预算</legend>
          <div className="pa-vstudio__field-grid pa-review__budget-grid">
            <label className="pa-vstudio__field">
              <span>币种（3 位大写字母）</span>
              <input
                type="text"
                value={form.budgetCurrency}
                maxLength={3}
                disabled={controlsDisabled}
                onChange={(event) => onFieldChange('budgetCurrency', event.target.value.toUpperCase())}
                placeholder="USD"
              />
            </label>
            <label className="pa-vstudio__field">
              <span>预算上限（主币种金额，两位小数）</span>
              <input
                type="text"
                inputMode="decimal"
                value={form.budgetCap}
                disabled={controlsDisabled}
                onChange={(event) => onFieldChange('budgetCap', event.target.value)}
                placeholder="留空表示不设置上限，例如 10.00"
              />
            </label>
          </div>
          <label className="pa-review__checkbox">
            <input
              type="checkbox"
              checked={form.budgetRequirePaidApproval}
              disabled={controlsDisabled}
              onChange={(event) => onBudgetApprovalChange(event.target.checked)}
            />
            <span>付费调用前必须人工批准</span>
          </label>
          <p className="pa-vstudio__form-note">金额会按两位小数换算为最小货币单位（例如 10.00 USD = 1000），避免浮点累加误差。</p>
        </fieldset>

        <fieldset className="pa-review__fieldset">
          <legend>远程 TTS 外发授权</legend>
          <label className="pa-vstudio__field">
            <span>音色 ID（可选）</span>
            <input
              type="text"
              value={form.ttsVoiceId}
              maxLength={200}
              disabled={controlsDisabled}
              onChange={(event) => onFieldChange('ttsVoiceId', event.target.value)}
              placeholder="留空则由当前 TTS 工具使用默认音色"
            />
          </label>
          <label className="pa-review__checkbox">
            <input
              type="checkbox"
              checked={form.ttsRemoteConsent}
              disabled={controlsDisabled}
              onChange={(event) => onTtsRemoteConsentChange(event.target.checked)}
            />
            <span>允许将旁白文本发送到已配置的远程 TTS 服务</span>
          </label>
          <p className="pa-vstudio__form-note">默认关闭。只有当前旁白工具为远程服务且勾选此项时，Host 才会把旁白文本外发给该服务；本地 TTS 无需勾选，参考图与配音文件不会因此外发。</p>
        </fieldset>

        <fieldset className="pa-review__fieldset">
          <legend>授权来源（{form.sources.length}）</legend>
          <p className="pa-vstudio__form-note">研究简报离线生成仅基于这些授权来源；可验证事实、问题与误区等扩展字段会原样保留。</p>
          {form.sources.length === 0 && (
            <p className="pa-vstudio__hint">还没有授权来源。添加标题与 URL 后可生成研究简报。</p>
          )}
          <div className="pa-review__source-list">
            {form.sources.map((row, index) => (
              <SourceRowEditor
                key={row.key}
                row={row}
                index={index}
                disabled={controlsDisabled}
                onChange={onSourceChange}
                onRemove={() => onRemoveSource(row.key)}
              />
            ))}
          </div>
          <div>
            <button type="button" className="pa-vstudio__btn" onClick={onAddSource} disabled={controlsDisabled || form.sources.length >= 50}>
              <Plus aria-hidden="true" size={16} />添加来源
            </button>
          </div>
        </fieldset>

        <div className="pa-vstudio__form-actions">
          <button type="button" className="pa-vstudio__btn" onClick={onReset} disabled={!dirty || saving}>
            <ArrowCounterClockwise aria-hidden="true" size={16} />撤销未保存修改
          </button>
          <button type="submit" className="pa-vstudio__btn" data-primary="true" disabled={!dirty || disabled || saving}>
            {saving ? <SpinnerGap aria-hidden="true" size={17} className="pa-vstudio__spin" /> : <FloppyDisk aria-hidden="true" size={17} />}
            {saving ? '正在保存…' : '保存项目设置'}
          </button>
        </div>
      </form>
    </section>
  )
}

function SourceRowEditor({
  row,
  index,
  disabled,
  onChange,
  onRemove,
}: {
  row: ProjectSourceRow
  index: number
  disabled: boolean
  onChange: (key: string, field: 'title' | 'url' | 'sourceType' | 'summary', value: string) => void
  onRemove: () => void
}) {
  return (
    <div className="pa-review__source-row">
      <div className="pa-review__source-head">
        <strong>来源 {index + 1}</strong>
        {row.id && <span className="pa-vstudio__mono">{row.id}</span>}
        <button
          type="button"
          className="pa-vstudio__icon-btn"
          aria-label={`移除来源 ${index + 1}`}
          onClick={onRemove}
          disabled={disabled}
        >
          <Trash aria-hidden="true" size={17} />
        </button>
      </div>
      <div className="pa-vstudio__field-grid">
        <label className="pa-vstudio__field">
          <span>标题<em aria-hidden="true">*</em></span>
          <input
            type="text"
            value={row.title}
            maxLength={300}
            disabled={disabled}
            onChange={(event) => onChange(row.key, 'title', event.target.value)}
            placeholder="来源标题"
          />
        </label>
        <label className="pa-vstudio__field">
          <span>URL<em aria-hidden="true">*</em></span>
          <input
            type="url"
            value={row.url}
            disabled={disabled}
            onChange={(event) => onChange(row.key, 'url', event.target.value)}
            placeholder="https://example.com/source"
          />
        </label>
        <label className="pa-vstudio__field">
          <span>来源类型</span>
          <input
            type="text"
            value={row.sourceType}
            maxLength={40}
            disabled={disabled}
            onChange={(event) => onChange(row.key, 'sourceType', event.target.value)}
            placeholder="例如 report / interview"
          />
        </label>
        <label className="pa-vstudio__field">
          <span>摘要</span>
          <input
            type="text"
            value={row.summary}
            maxLength={4000}
            disabled={disabled}
            onChange={(event) => onChange(row.key, 'summary', event.target.value)}
            placeholder="可选：简述来源内容"
          />
        </label>
      </div>
    </div>
  )
}

export function ProjectEditorPanel({
  snapshot,
  onSnapshotChange,
  onRefresh,
}: {
  snapshot: OpenMontageSnapshot
  onSnapshotChange: (snapshot: OpenMontageSnapshot) => void
  onRefresh: () => void
}) {
  const [form, setForm] = useState<ProjectEditForm>(() => defaultProjectEditForm(snapshot))
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<OpenMontageErrorInfo | null>(null)
  const tracker = useRef(new IdempotencyKeyCache())

  useEffect(() => {
    setForm(defaultProjectEditForm(snapshot))
    setError(null)
    setSaving(false)
  }, [snapshot.project.id, snapshot.project.revision])

  const dirty = useMemo(
    () => stableStringify(form) !== stableStringify(defaultProjectEditForm(snapshot)),
    [form, snapshot],
  )
  const readOnlyReason = projectEditBlockedReason(snapshot.project)
  const awaitingApproval = snapshot.project.status === 'awaiting_approval'

  const updateField = (field: ProjectEditableTextField, value: string) => {
    setForm((current) => ({ ...current, [field]: value }))
    setError(null)
    setNotice(null)
  }
  const updateSource = (key: string, field: 'title' | 'url' | 'sourceType' | 'summary', value: string) => {
    setForm((current) => ({
      ...current,
      sources: current.sources.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    }))
    setError(null)
    setNotice(null)
  }
  const addSource = () => {
    setForm((current) => ({
      ...current,
      sources: [...current.sources, createEmptySourceRow([...current.sources.map((row) => row.id), ...current.sources.map((row) => row.key)])],
    }))
    setError(null)
    setNotice(null)
  }
  const removeSource = (key: string) => {
    setForm((current) => ({ ...current, sources: current.sources.filter((row) => row.key !== key) }))
    setError(null)
    setNotice(null)
  }
  const resetForm = () => {
    setForm(defaultProjectEditForm(snapshot))
    setError(null)
    setNotice(null)
  }

  const submit = async () => {
    if (saving) return
    if (readOnlyReason) {
      setError({ code: 'PROJECT_LOCKED', title: '项目当前状态不允许修改', message: readOnlyReason, hint: null, isRevisionConflict: false, isStaleProposal: false, requiresRefresh: true, blockingReasons: [] })
      return
    }
    const validation = validateProjectEditForm(snapshot, form)
    if (validation) {
      setError({ code: null, title: '请检查项目设置', message: validation, hint: null, isRevisionConflict: false, isStaleProposal: false, requiresRefresh: false, blockingReasons: [] })
      return
    }
    const payloadBase = buildUpdateProjectPayload(snapshot, form, 'fingerprint')
    const fingerprint = stableStringify(payloadBase)
    const clientRequestId = tracker.current.key('project-update', fingerprint)
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const result = await updateOpenMontageProject(snapshot.project.id, { ...payloadBase, clientRequestId })
      setSaving(false)
      const message = result.duplicate
        ? 'Host 返回了原提交的保存结果（幂等），没有重复修改项目。'
        : awaitingApproval
          ? `项目设置已保存为 r${result.project.revision}；原待审批方案已失效并回到草稿，请重新生成方案后再审批。`
          : `项目设置已保存为 r${result.project.revision}。`
      setNotice(message)
      onSnapshotChange(result.snapshot)
    } catch (cause) {
      setSaving(false)
      setError(describeOpenMontageError(cause, '保存项目设置失败，请稍后重试'))
    }
  }

  return (
    <ProjectEditorView
      form={form}
      disabled={Boolean(readOnlyReason)}
      readOnlyReason={readOnlyReason}
      awaitingApproval={awaitingApproval}
      saving={saving}
      dirty={dirty}
      notice={notice}
      error={error}
      onFieldChange={updateField}
      onBudgetApprovalChange={(value) => {
        setForm((current) => ({ ...current, budgetRequirePaidApproval: value }))
        setError(null)
        setNotice(null)
      }}
      onTtsRemoteConsentChange={(value) => {
        setForm((current) => ({ ...current, ttsRemoteConsent: value }))
        setError(null)
        setNotice(null)
      }}
      onSourceChange={updateSource}
      onAddSource={addSource}
      onRemoveSource={removeSource}
      onSubmit={() => void submit()}
      onReset={resetForm}
      onRefresh={onRefresh}
    />
  )
}
