import { ArrowClockwise, Plus, SpinnerGap, WarningCircle, X } from '@phosphor-icons/react'
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import {
  OPENMONTAGE_LIBRARY_ASSET_KINDS,
  libraryAssetKindLabel,
  libraryCostPolicyLabel,
  type OpenMontageLibraryAsset,
  type OpenMontageLibraryAssetKind,
  type OpenMontageLibraryCatalog,
  type OpenMontageLibraryTemplate,
  type OpenMontageLibraryTemplateCostPolicy,
  type OpenMontageLibraryTemplateSettings,
} from '../../../shared/openmontage/library'
import {
  createOpenMontageLibraryAsset,
  createOpenMontageLibrarySeries,
  createOpenMontageLibraryTemplate,
  updateOpenMontageLibraryAsset,
  updateOpenMontageLibrarySeries,
  updateOpenMontageLibraryTemplate,
  type OpenMontagePipelineSummary,
} from '../hostClient'
import { createClientRequestId } from './videoStudioModel'

type LibraryTab = 'series' | 'asset' | 'template'

interface SeriesFormState {
  id: string | null
  name: string
  description: string
}

interface AssetFormState {
  id: string | null
  kind: OpenMontageLibraryAssetKind
  name: string
  description: string
  source: string
  license: string
  licenseUrl: string
  attribution: string
  authorized: boolean
  prompt: string
  referenceAssetIds: string
  consistencyNotes: string
  voiceId: string
  language: string
  provider: string
  notes: string
  palette: string
  typography: string
}

interface TemplateFormState {
  id: string | null
  name: string
  pipeline: string
  description: string
  language: string
  durationSec: string
  aspectRatio: string
  fps: string
  costPolicy: OpenMontageLibraryTemplateCostPolicy
}

const EMPTY_SERIES_FORM: SeriesFormState = { id: null, name: '', description: '' }
const EMPTY_ASSET_FORM: AssetFormState = {
  id: null,
  kind: 'character',
  name: '',
  description: '',
  source: '',
  license: '',
  licenseUrl: '',
  attribution: '',
  authorized: false,
  prompt: '',
  referenceAssetIds: '',
  consistencyNotes: '',
  voiceId: '',
  language: '',
  provider: '',
  notes: '',
  palette: '',
  typography: '',
}

function defaultTemplateForm(pipelines: OpenMontagePipelineSummary[]): TemplateFormState {
  const preferred = pipelines.find((item) => item.valid && item.available) ?? pipelines.find((item) => item.valid)
  return {
    id: null,
    name: '',
    pipeline: preferred?.name ?? '',
    description: '',
    language: 'zh-CN',
    durationSec: '36',
    aspectRatio: '9:16',
    fps: '30',
    costPolicy: 'no_paid_calls',
  }
}

function assetFormFrom(asset: OpenMontageLibraryAsset): AssetFormState {
  const payload = asset.payload ?? {}
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  const list = (value: unknown) => (Array.isArray(value) ? value.map((item) => String(item)).join(', ') : '')
  return {
    id: asset.assetId,
    kind: asset.kind,
    name: asset.name,
    description: asset.description,
    source: asset.source,
    license: asset.license,
    licenseUrl: asset.licenseUrl ?? '',
    attribution: asset.attribution,
    authorized: true,
    prompt: text(payload.prompt),
    referenceAssetIds: list(payload.referenceAssetIds),
    consistencyNotes: text(payload.consistencyNotes),
    voiceId: text(payload.voiceId),
    language: text(payload.language),
    provider: text(payload.provider),
    notes: text(payload.notes),
    palette: text(payload.palette),
    typography: text(payload.typography),
  }
}

function templateFormFrom(template: OpenMontageLibraryTemplate): TemplateFormState {
  const settings = template.settings ?? {}
  return {
    id: template.templateId,
    name: template.name,
    pipeline: template.pipeline,
    description: template.description,
    language: settings.language ?? '',
    durationSec: typeof settings.durationSec === 'number' ? String(settings.durationSec) : '',
    aspectRatio: settings.aspectRatio ?? '',
    fps: typeof settings.fps === 'number' ? String(settings.fps) : '',
    costPolicy: template.costPolicy,
  }
}

function buildAssetPayload(form: AssetFormState): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  const setText = (key: string, value: string) => {
    const trimmed = value.trim()
    if (trimmed) payload[key] = trimmed
  }
  if (form.kind === 'character') {
    setText('prompt', form.prompt)
    const ids = form.referenceAssetIds.split(/[\n,，]/).map((item) => item.trim()).filter(Boolean)
    if (ids.length > 0) payload.referenceAssetIds = ids
    setText('consistencyNotes', form.consistencyNotes)
  } else if (form.kind === 'voice') {
    setText('voiceId', form.voiceId)
    setText('language', form.language)
    setText('provider', form.provider)
    setText('notes', form.notes)
  } else {
    setText('prompt', form.prompt)
    setText('palette', form.palette)
    setText('typography', form.typography)
    setText('notes', form.notes)
  }
  return payload
}

function buildTemplateSettings(
  form: TemplateFormState,
  base: OpenMontageLibraryTemplateSettings,
): { ok: true; settings: OpenMontageLibraryTemplateSettings } | { ok: false; error: string } {
  const settings: OpenMontageLibraryTemplateSettings = { ...base }
  const language = form.language.trim()
  if (language) {
    if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)) {
      return { ok: false, error: '模板语言格式不合法，例如 zh-CN 或 en-US' }
    }
    settings.language = language
  } else {
    delete settings.language
  }
  if (form.durationSec.trim()) {
    const duration = Number(form.durationSec)
    if (!Number.isFinite(duration) || duration <= 0 || duration > 7200) {
      return { ok: false, error: '模板时长必须是 0 到 7200 秒之间的数字' }
    }
    settings.durationSec = duration
  } else {
    delete settings.durationSec
  }
  if (form.aspectRatio.trim()) {
    if (!/^[1-9]\d?:[1-9]\d?$/.test(form.aspectRatio.trim())) {
      return { ok: false, error: '模板画面比例格式不合法，例如 9:16' }
    }
    settings.aspectRatio = form.aspectRatio.trim()
  } else {
    delete settings.aspectRatio
  }
  if (form.fps.trim()) {
    const fps = Number(form.fps)
    if (!Number.isInteger(fps) || fps < 1 || fps > 120) {
      return { ok: false, error: '模板帧率必须是 1 到 120 之间的整数' }
    }
    settings.fps = fps
  } else {
    delete settings.fps
  }
  return { ok: true, settings }
}

export function LibraryManager({
  open,
  catalog,
  loading,
  error,
  pipelines,
  onRefresh,
  onClose,
  onToast,
}: {
  open: boolean
  catalog: OpenMontageLibraryCatalog | null
  loading: boolean
  error: string | null
  pipelines: OpenMontagePipelineSummary[]
  onRefresh: () => Promise<void> | void
  onClose: () => void
  onToast: (message: string, tone?: 'success' | 'warning' | 'info') => void
}) {
  const [tab, setTab] = useState<LibraryTab>('series')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const [seriesForm, setSeriesForm] = useState<SeriesFormState>(EMPTY_SERIES_FORM)
  const [assetForm, setAssetForm] = useState<AssetFormState>(EMPTY_ASSET_FORM)
  const [templateForm, setTemplateForm] = useState<TemplateFormState>(() => defaultTemplateForm(pipelines))
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    setActionError(null)
    setActionNotice(null)
    const timer = window.setTimeout(() => closeButtonRef.current?.focus(), 0)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, busy, onClose])

  useEffect(() => {
    if (templateForm.id || templateForm.pipeline.trim() || pipelines.length === 0) return
    setTemplateForm((current) => ({ ...current, pipeline: defaultTemplateForm(pipelines).pipeline }))
  }, [pipelines, templateForm.id, templateForm.pipeline])

  const pipelineNames = useMemo(() => {
    const names = pipelines.filter((item) => item.valid).map((item) => item.name)
    if (templateForm.pipeline && !names.includes(templateForm.pipeline)) names.unshift(templateForm.pipeline)
    return names
  }, [pipelines, templateForm.pipeline])

  if (!open) return null

  const runAction = async (action: () => Promise<string>) => {
    if (busy) return
    setBusy(true)
    setActionError(null)
    setActionNotice(null)
    try {
      const notice = await action()
      await onRefresh()
      setActionNotice(notice)
      onToast(notice, 'success')
    } catch (cause) {
      const message = cause instanceof Error && cause.message ? cause.message : '操作失败，请检查输入后重试'
      setActionError(message)
      onToast(message, 'warning')
    } finally {
      setBusy(false)
    }
  }

  const submitSeries = (event: FormEvent) => {
    event.preventDefault()
    void runAction(async () => {
      const name = seriesForm.name.trim()
      if (!name) throw new Error('请填写系列名称')
      if (seriesForm.id) {
        const result = await updateOpenMontageLibrarySeries({
          clientRequestId: createClientRequestId(),
          id: seriesForm.id,
          name,
          description: seriesForm.description,
        })
        setSeriesForm(EMPTY_SERIES_FORM)
        return `系列「${result.series.name}」已更新`
      }
      const result = await createOpenMontageLibrarySeries({
        clientRequestId: createClientRequestId(),
        name,
        description: seriesForm.description,
      })
      setSeriesForm(EMPTY_SERIES_FORM)
      return `系列「${result.series.name}」已创建`
    })
  }

  const submitAsset = (event: FormEvent) => {
    event.preventDefault()
    void runAction(async () => {
      const name = assetForm.name.trim()
      const source = assetForm.source.trim()
      const license = assetForm.license.trim()
      if (!name) throw new Error('请填写资产名称')
      if (!source) throw new Error('请填写资产来源（作者、站点或生成方式）')
      if (!license) throw new Error('请填写资产许可，例如 CC-BY-4.0 或自有版权')
      if (!assetForm.authorized) throw new Error('请先勾选确认已获得该资产的可复用授权')
      const payload = buildAssetPayload(assetForm)
      if (assetForm.id) {
        const result = await updateOpenMontageLibraryAsset({
          clientRequestId: createClientRequestId(),
          id: assetForm.id,
          name,
          description: assetForm.description,
          source,
          license,
          licenseUrl: assetForm.licenseUrl.trim(),
          attribution: assetForm.attribution,
          payload,
        })
        setAssetForm(EMPTY_ASSET_FORM)
        return `资产「${result.asset.name}」已更新为 v${result.asset.currentVersion}`
      }
      const result = await createOpenMontageLibraryAsset({
        clientRequestId: createClientRequestId(),
        kind: assetForm.kind,
        name,
        description: assetForm.description,
        source,
        license,
        licenseUrl: assetForm.licenseUrl.trim() || undefined,
        attribution: assetForm.attribution,
        authorized: true,
        payload,
      })
      setAssetForm(EMPTY_ASSET_FORM)
      return `${libraryAssetKindLabel(result.asset.kind)}资产「${result.asset.name}」已创建`
    })
  }

  const submitTemplate = (event: FormEvent) => {
    event.preventDefault()
    void runAction(async () => {
      const name = templateForm.name.trim()
      const pipeline = templateForm.pipeline.trim()
      if (!name) throw new Error('请填写模板名称')
      if (!pipeline) throw new Error('请选择模板绑定的流水线')
      const existing = templateForm.id
        ? catalog?.templates.find((item) => item.templateId === templateForm.id) ?? null
        : null
      const built = buildTemplateSettings(templateForm, existing?.settings ?? {})
      if (!built.ok) throw new Error(built.error)
      if (templateForm.id) {
        const result = await updateOpenMontageLibraryTemplate({
          clientRequestId: createClientRequestId(),
          id: templateForm.id,
          name,
          pipeline,
          description: templateForm.description,
          settings: built.settings,
          costPolicy: templateForm.costPolicy,
        })
        setTemplateForm(defaultTemplateForm(pipelines))
        return `模板「${result.template.name}」已保存为 v${result.template.currentVersion}（旧项目绑定不受影响）`
      }
      const result = await createOpenMontageLibraryTemplate({
        clientRequestId: createClientRequestId(),
        name,
        pipeline,
        description: templateForm.description,
        settings: built.settings,
        costPolicy: templateForm.costPolicy,
      })
      setTemplateForm(defaultTemplateForm(pipelines))
      return `模板「${result.template.name}」v${result.template.currentVersion} 已创建`
    })
  }

  const series = catalog?.series ?? []
  const assets = catalog?.assets ?? []
  const templates = catalog?.templates ?? []

  return (
    <div
      className="pa-vstudio__modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <section
        className="pa-vstudio__modal pa-library-manager"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pa-library-manager-title"
        data-testid="library-manager"
      >
        <header className="pa-vstudio__modal-head">
          <div>
            <span className="pa-vstudio__eyebrow">OPENMONTAGE LIBRARY</span>
            <h2 id="pa-library-manager-title">系列、复用资产与模板库</h2>
          </div>
          <div className="pa-library-manager__head-actions">
            <button
              type="button"
              className="pa-vstudio__icon-btn"
              aria-label="刷新库数据"
              onClick={() => void onRefresh()}
              disabled={busy || loading}
            >
              <ArrowClockwise aria-hidden="true" size={18} />
            </button>
            <button
              ref={closeButtonRef}
              type="button"
              className="pa-vstudio__icon-btn"
              aria-label="关闭系列与模板库"
              onClick={onClose}
              disabled={busy}
            >
              <X aria-hidden="true" size={19} />
            </button>
          </div>
        </header>

        <div className="pa-library-manager__tabs" role="tablist" aria-label="库分类">
          {([
            ['series', `系列（${series.length}）`],
            ['asset', `角色/音色/风格（${assets.length}）`],
            ['template', `模板（${templates.length}）`],
          ] as Array<[LibraryTab, string]>).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              className="pa-library-manager__tab"
              data-active={tab === value ? 'true' : undefined}
              onClick={() => {
                setTab(value)
                setActionError(null)
                setActionNotice(null)
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="pa-library-manager__body">
          {(loading || error) && (
            <div className="pa-vstudio__inline-note" role="status">
              <span>{error ?? '正在读取真实库数据…'}</span>
              <button type="button" className="pa-vstudio__link-btn" onClick={() => void onRefresh()} disabled={loading || busy}>
                重新加载
              </button>
            </div>
          )}
          {actionError && (
            <div className="pa-vstudio__alert" role="alert" data-tone="danger">
              <WarningCircle aria-hidden="true" size={18} />
              <div><strong>操作未完成</strong><p>{actionError}</p></div>
            </div>
          )}
          {actionNotice && (
            <div className="pa-vstudio__alert" role="status" data-tone="success">
              <div><strong>{actionNotice}</strong></div>
            </div>
          )}

          {tab === 'series' && (
            <div className="pa-library-manager__layout">
              <form className="pa-vstudio__form pa-library-manager__form" onSubmit={submitSeries} noValidate>
                <h3>{seriesForm.id ? '编辑系列' : '新建系列'}</h3>
                <label className="pa-vstudio__field">
                  <span>系列名称<em aria-hidden="true">*</em></span>
                  <input
                    type="text"
                    value={seriesForm.name}
                    maxLength={200}
                    onChange={(event) => setSeriesForm((current) => ({ ...current, name: event.target.value }))}
                    placeholder="例如：虚构茶文化短片系列"
                    disabled={busy}
                    required
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>系列说明</span>
                  <textarea
                    value={seriesForm.description}
                    maxLength={2000}
                    rows={3}
                    onChange={(event) => setSeriesForm((current) => ({ ...current, description: event.target.value }))}
                    placeholder="说明系列定位、风格与复用约定"
                    disabled={busy}
                  />
                </label>
                <div className="pa-vstudio__form-actions">
                  {seriesForm.id && (
                    <button type="button" className="pa-vstudio__btn" onClick={() => setSeriesForm(EMPTY_SERIES_FORM)} disabled={busy}>
                      取消编辑
                    </button>
                  )}
                  <button type="submit" className="pa-vstudio__btn" data-primary="true" disabled={busy}>
                    {busy ? <SpinnerGap aria-hidden="true" size={17} className="pa-vstudio__spin" /> : <Plus aria-hidden="true" size={17} />}
                    {seriesForm.id ? '保存系列' : '新建系列'}
                  </button>
                </div>
              </form>
              <div className="pa-library-manager__list">
                <h3>已有系列</h3>
                {series.length === 0 ? (
                  <p className="pa-vstudio__hint">还没有系列。同系列项目共享系列信息，但每个项目的设置和绑定快照互相独立。</p>
                ) : (
                  <ul>
                    {series.map((item) => (
                      <li key={item.id}>
                        <div className="pa-library-manager__item-head">
                          <strong>{item.name}</strong>
                          <button
                            type="button"
                            className="pa-vstudio__link-btn"
                            onClick={() => setSeriesForm({ id: item.id, name: item.name, description: item.description })}
                            disabled={busy}
                          >
                            编辑
                          </button>
                        </div>
                        {item.description && <p>{item.description}</p>}
                        <span className="pa-vstudio__mono">{item.id}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {tab === 'asset' && (
            <div className="pa-library-manager__layout">
              <form className="pa-vstudio__form pa-library-manager__form" onSubmit={submitAsset} noValidate>
                <h3>{assetForm.id ? '编辑复用资产（将生成新版本）' : '新建角色 / 音色 / 风格资产'}</h3>
                <div className="pa-vstudio__field-grid">
                  <label className="pa-vstudio__field">
                    <span>资产类型<em aria-hidden="true">*</em></span>
                    <select
                      value={assetForm.kind}
                      onChange={(event) => setAssetForm((current) => ({
                        ...EMPTY_ASSET_FORM,
                        id: current.id,
                        kind: event.target.value as OpenMontageLibraryAssetKind,
                        name: current.name,
                        description: current.description,
                        source: current.source,
                        license: current.license,
                        licenseUrl: current.licenseUrl,
                        attribution: current.attribution,
                        authorized: current.authorized,
                      }))}
                      disabled={busy || Boolean(assetForm.id)}
                    >
                      {OPENMONTAGE_LIBRARY_ASSET_KINDS.map((kind) => (
                        <option key={kind} value={kind}>{libraryAssetKindLabel(kind)}</option>
                      ))}
                    </select>
                  </label>
                  <label className="pa-vstudio__field">
                    <span>资产名称<em aria-hidden="true">*</em></span>
                    <input
                      type="text"
                      value={assetForm.name}
                      maxLength={200}
                      onChange={(event) => setAssetForm((current) => ({ ...current, name: event.target.value }))}
                      placeholder="例如：虚构旁白音色·清朗"
                      disabled={busy}
                      required
                    />
                  </label>
                </div>
                <label className="pa-vstudio__field">
                  <span>资产说明</span>
                  <textarea
                    value={assetForm.description}
                    maxLength={2000}
                    rows={2}
                    onChange={(event) => setAssetForm((current) => ({ ...current, description: event.target.value }))}
                    placeholder="描述角色外观、音色特点或视觉风格约定"
                    disabled={busy}
                  />
                </label>
                <div className="pa-vstudio__field-grid">
                  <label className="pa-vstudio__field">
                    <span>来源<em aria-hidden="true">*</em></span>
                    <input
                      type="text"
                      value={assetForm.source}
                      maxLength={300}
                      onChange={(event) => setAssetForm((current) => ({ ...current, source: event.target.value }))}
                      placeholder="例如：团队原创 / 公开素材站名称"
                      disabled={busy}
                      required
                    />
                  </label>
                  <label className="pa-vstudio__field">
                    <span>许可<em aria-hidden="true">*</em></span>
                    <input
                      type="text"
                      value={assetForm.license}
                      maxLength={300}
                      onChange={(event) => setAssetForm((current) => ({ ...current, license: event.target.value }))}
                      placeholder="例如：CC-BY-4.0 / 自有版权"
                      disabled={busy}
                      required
                    />
                  </label>
                  <label className="pa-vstudio__field">
                    <span>许可链接</span>
                    <input
                      type="url"
                      value={assetForm.licenseUrl}
                      maxLength={500}
                      onChange={(event) => setAssetForm((current) => ({ ...current, licenseUrl: event.target.value }))}
                      placeholder="可选的公开许可说明链接"
                      disabled={busy}
                    />
                  </label>
                  <label className="pa-vstudio__field">
                    <span>署名</span>
                    <input
                      type="text"
                      value={assetForm.attribution}
                      maxLength={500}
                      onChange={(event) => setAssetForm((current) => ({ ...current, attribution: event.target.value }))}
                      placeholder="可选的作者或团队署名"
                      disabled={busy}
                    />
                  </label>
                </div>

                {assetForm.kind === 'character' && (
                  <>
                    <label className="pa-vstudio__field">
                      <span>角色提示词</span>
                      <textarea
                        value={assetForm.prompt}
                        maxLength={2000}
                        rows={2}
                        onChange={(event) => setAssetForm((current) => ({ ...current, prompt: event.target.value }))}
                        placeholder="用于保持角色一致性的外观描述"
                        disabled={busy}
                      />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>参考资产 ID（逗号或换行分隔）</span>
                      <input
                        type="text"
                        value={assetForm.referenceAssetIds}
                        onChange={(event) => setAssetForm((current) => ({ ...current, referenceAssetIds: event.target.value }))}
                        placeholder="可选，填写已有素材或资产编号"
                        disabled={busy}
                      />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>一致性备注</span>
                      <input
                        type="text"
                        value={assetForm.consistencyNotes}
                        maxLength={2000}
                        onChange={(event) => setAssetForm((current) => ({ ...current, consistencyNotes: event.target.value }))}
                        placeholder="例如：发型、服装与配饰不可变化"
                        disabled={busy}
                      />
                    </label>
                  </>
                )}
                {assetForm.kind === 'voice' && (
                  <div className="pa-vstudio__field-grid">
                    <label className="pa-vstudio__field">
                      <span>音色 ID</span>
                      <input
                        type="text"
                        value={assetForm.voiceId}
                        maxLength={2000}
                        onChange={(event) => setAssetForm((current) => ({ ...current, voiceId: event.target.value }))}
                        placeholder="本地 TTS 或参考音色编号（非密钥）"
                        disabled={busy}
                      />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>语言</span>
                      <input
                        type="text"
                        value={assetForm.language}
                        maxLength={2000}
                        onChange={(event) => setAssetForm((current) => ({ ...current, language: event.target.value }))}
                        placeholder="例如：zh-CN"
                        disabled={busy}
                      />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>提供方说明</span>
                      <input
                        type="text"
                        value={assetForm.provider}
                        maxLength={2000}
                        onChange={(event) => setAssetForm((current) => ({ ...current, provider: event.target.value }))}
                        placeholder="例如：本机 TTS / 自有声库"
                        disabled={busy}
                      />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>使用备注</span>
                      <input
                        type="text"
                        value={assetForm.notes}
                        maxLength={2000}
                        onChange={(event) => setAssetForm((current) => ({ ...current, notes: event.target.value }))}
                        placeholder="例如：语速、情绪与适用场景"
                        disabled={busy}
                      />
                    </label>
                  </div>
                )}
                {assetForm.kind === 'style' && (
                  <>
                    <label className="pa-vstudio__field">
                      <span>风格提示词</span>
                      <textarea
                        value={assetForm.prompt}
                        maxLength={2000}
                        rows={2}
                        onChange={(event) => setAssetForm((current) => ({ ...current, prompt: event.target.value }))}
                        placeholder="视觉风格关键词与画面气质"
                        disabled={busy}
                      />
                    </label>
                    <div className="pa-vstudio__field-grid">
                      <label className="pa-vstudio__field">
                        <span>色彩</span>
                        <input
                          type="text"
                          value={assetForm.palette}
                          maxLength={2000}
                          onChange={(event) => setAssetForm((current) => ({ ...current, palette: event.target.value }))}
                          placeholder="例如：暖棕、米金、深墨"
                          disabled={busy}
                        />
                      </label>
                      <label className="pa-vstudio__field">
                        <span>字体与排版</span>
                        <input
                          type="text"
                          value={assetForm.typography}
                          maxLength={2000}
                          onChange={(event) => setAssetForm((current) => ({ ...current, typography: event.target.value }))}
                          placeholder="例如：宋体标题 + 衬线正文"
                          disabled={busy}
                        />
                      </label>
                    </div>
                    <label className="pa-vstudio__field">
                      <span>使用备注</span>
                      <input
                        type="text"
                        value={assetForm.notes}
                        maxLength={2000}
                        onChange={(event) => setAssetForm((current) => ({ ...current, notes: event.target.value }))}
                        placeholder="例如：避免高饱和霓虹色"
                        disabled={busy}
                      />
                    </label>
                  </>
                )}

                <label className="pa-library-manager__check">
                  <input
                    type="checkbox"
                    checked={assetForm.authorized}
                    onChange={(event) => setAssetForm((current) => ({ ...current, authorized: event.target.checked }))}
                    disabled={busy}
                  />
                  <span>我确认已获得该角色/音色/风格的可授权复用权利，并同意在系列与模板库中登记来源与许可</span>
                </label>
                <p className="pa-vstudio__form-note">库中只保存来源、许可与创作参数，不保存 API Key、Cookie 或任何凭据；更新资产会生成新版本，已绑定旧版本的项目保持不变。</p>

                <div className="pa-vstudio__form-actions">
                  {assetForm.id && (
                    <button type="button" className="pa-vstudio__btn" onClick={() => setAssetForm(EMPTY_ASSET_FORM)} disabled={busy}>
                      取消编辑
                    </button>
                  )}
                  <button type="submit" className="pa-vstudio__btn" data-primary="true" disabled={busy}>
                    {busy ? <SpinnerGap aria-hidden="true" size={17} className="pa-vstudio__spin" /> : <Plus aria-hidden="true" size={17} />}
                    {assetForm.id ? '保存为新版本' : '新建资产'}
                  </button>
                </div>
              </form>
              <div className="pa-library-manager__list">
                <h3>已有复用资产</h3>
                {assets.length === 0 ? (
                  <p className="pa-vstudio__hint">还没有角色、音色或风格资产。创建时须声明来源与许可并确认授权。</p>
                ) : (
                  <ul>
                    {assets.map((asset) => (
                      <li key={asset.assetId}>
                        <div className="pa-library-manager__item-head">
                          <strong>
                            <span className="pa-library-panel__kind">{libraryAssetKindLabel(asset.kind)}</span>
                            {asset.name} · v{asset.currentVersion}
                          </strong>
                          <button
                            type="button"
                            className="pa-vstudio__link-btn"
                            onClick={() => setAssetForm(assetFormFrom(asset))}
                            disabled={busy}
                          >
                            编辑
                          </button>
                        </div>
                        <p>来源：{asset.source} · 许可：{asset.license}</p>
                        {asset.description && <p>{asset.description}</p>}
                        <span className="pa-vstudio__mono">{asset.assetId}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {tab === 'template' && (
            <div className="pa-library-manager__layout">
              <form className="pa-vstudio__form pa-library-manager__form" onSubmit={submitTemplate} noValidate>
                <h3>{templateForm.id ? '编辑模板（将生成新版本）' : '新建版本化模板'}</h3>
                <div className="pa-vstudio__field-grid">
                  <label className="pa-vstudio__field">
                    <span>模板名称<em aria-hidden="true">*</em></span>
                    <input
                      type="text"
                      value={templateForm.name}
                      maxLength={200}
                      onChange={(event) => setTemplateForm((current) => ({ ...current, name: event.target.value }))}
                      placeholder="例如：竖屏知识短视频·36 秒"
                      disabled={busy}
                      required
                    />
                  </label>
                  <label className="pa-vstudio__field">
                    <span>绑定流水线<em aria-hidden="true">*</em></span>
                    <select
                      value={templateForm.pipeline}
                      onChange={(event) => setTemplateForm((current) => ({ ...current, pipeline: event.target.value }))}
                      disabled={busy || pipelineNames.length === 0}
                      required
                    >
                      {pipelineNames.length === 0 && <option value="">没有可用流水线</option>}
                      {pipelineNames.map((name) => (
                        <option key={name} value={name}>{name}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="pa-vstudio__field">
                  <span>模板说明</span>
                  <textarea
                    value={templateForm.description}
                    maxLength={2000}
                    rows={2}
                    onChange={(event) => setTemplateForm((current) => ({ ...current, description: event.target.value }))}
                    placeholder="说明适用场景与默认规格"
                    disabled={busy}
                  />
                </label>
                <div className="pa-vstudio__field-grid">
                  <label className="pa-vstudio__field">
                    <span>默认语言</span>
                    <input
                      type="text"
                      value={templateForm.language}
                      maxLength={35}
                      onChange={(event) => setTemplateForm((current) => ({ ...current, language: event.target.value }))}
                      placeholder="zh-CN"
                      disabled={busy}
                    />
                  </label>
                  <label className="pa-vstudio__field">
                    <span>默认时长（秒）</span>
                    <input
                      type="number"
                      value={templateForm.durationSec}
                      min={1}
                      max={7200}
                      step={1}
                      onChange={(event) => setTemplateForm((current) => ({ ...current, durationSec: event.target.value }))}
                      disabled={busy}
                    />
                  </label>
                  <label className="pa-vstudio__field">
                    <span>默认画面比例</span>
                    <select
                      value={templateForm.aspectRatio}
                      onChange={(event) => setTemplateForm((current) => ({ ...current, aspectRatio: event.target.value }))}
                      disabled={busy}
                    >
                      <option value="">不设置默认比例</option>
                      {['9:16', '16:9', '1:1', '4:5', '4:3'].map((ratio) => (
                        <option key={ratio} value={ratio}>{ratio}</option>
                      ))}
                    </select>
                  </label>
                  <label className="pa-vstudio__field">
                    <span>默认帧率（fps）</span>
                    <input
                      type="number"
                      value={templateForm.fps}
                      min={1}
                      max={120}
                      step={1}
                      onChange={(event) => setTemplateForm((current) => ({ ...current, fps: event.target.value }))}
                      disabled={busy}
                    />
                  </label>
                </div>
                <label className="pa-vstudio__field">
                  <span>费用策略</span>
                  <select
                    value={templateForm.costPolicy}
                    onChange={(event) => setTemplateForm((current) => ({
                      ...current,
                      costPolicy: event.target.value as OpenMontageLibraryTemplateCostPolicy,
                    }))}
                    disabled={busy}
                  >
                    {(['no_paid_calls', 'paid_approval_required'] as OpenMontageLibraryTemplateCostPolicy[]).map((policy) => (
                      <option key={policy} value={policy}>{libraryCostPolicyLabel(policy)}</option>
                    ))}
                  </select>
                </label>
                <p className="pa-vstudio__form-note">
                  更新模板会生成更高版本号；已创建的项目继续保留原版本绑定与哈希。批量新建默认只创建草稿，不启动运行或付费调用。
                </p>
                <div className="pa-vstudio__form-actions">
                  {templateForm.id && (
                    <button type="button" className="pa-vstudio__btn" onClick={() => setTemplateForm(defaultTemplateForm(pipelines))} disabled={busy}>
                      取消编辑
                    </button>
                  )}
                  <button type="submit" className="pa-vstudio__btn" data-primary="true" disabled={busy || pipelineNames.length === 0}>
                    {busy ? <SpinnerGap aria-hidden="true" size={17} className="pa-vstudio__spin" /> : <Plus aria-hidden="true" size={17} />}
                    {templateForm.id ? '保存为新版本' : '新建模板'}
                  </button>
                </div>
              </form>
              <div className="pa-library-manager__list">
                <h3>已有模板</h3>
                {templates.length === 0 ? (
                  <p className="pa-vstudio__hint">还没有模板。模板会记录绑定流水线、默认规格与费用策略，并通过版本号保持旧项目稳定。</p>
                ) : (
                  <ul>
                    {templates.map((template) => (
                      <li key={template.templateId}>
                        <div className="pa-library-manager__item-head">
                          <strong>{template.name} · v{template.currentVersion}</strong>
                          <button
                            type="button"
                            className="pa-vstudio__link-btn"
                            onClick={() => setTemplateForm(templateFormFrom(template))}
                            disabled={busy}
                          >
                            编辑
                          </button>
                        </div>
                        <p>管线：{template.pipeline} · {libraryCostPolicyLabel(template.costPolicy)}</p>
                        {template.description && <p>{template.description}</p>}
                        <span className="pa-vstudio__mono" title={template.contentHash}>{template.templateId} · {template.contentHash.slice(0, 12)}…</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
