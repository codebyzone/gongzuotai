import { FilmStrip, UploadSimple, X } from '@phosphor-icons/react'
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageSpokespersonTemplates,
  importOpenMontageSpokespersonProject,
  uploadAsset,
  type OpenMontageSpokespersonAuthorizationInput,
  type OpenMontageSpokespersonPipeline,
  type OpenMontageSpokespersonSourceVideoInput,
  type OpenMontageSpokespersonTemplateAvailability,
} from '../hostClient'
import type { ToastState } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const PIPELINE_OPTIONS: Array<{ value: OpenMontageSpokespersonPipeline; label: string }> = [
  { value: 'talking-head', label: 'talking-head（已授权真人口播素材剪辑）' },
  { value: 'avatar-spokesperson', label: 'avatar-spokesperson（数字人出镜口播，需供应商）' },
]
const FALLBACK_PLAYBOOKS = ['clean-professional', 'flat-motion-graphics']

type TranscriptMode = 'pasted' | 'asset' | 'embedded'

type UploadedFileDraft = {
  assetId: string
  name: string
  mimeType: string
  sizeBytes: number
}

type TemplateWithLabel = OpenMontageSpokespersonTemplateAvailability & { label?: string }

function playbookOptionsFor(template: TemplateWithLabel | undefined): string[] {
  const options = [...(template?.playbooks.recommended ?? []), ...(template?.playbooks.alsoWorks ?? [])]
  if (options.length === 0) return FALLBACK_PLAYBOOKS
  return [...new Set(options)]
}

export function SpokespersonLauncher({
  onImported,
  onToast,
}: {
  onImported: (projectId: string) => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}) {
  const [open, setOpen] = useState(false)
  const [templates, setTemplates] = useState<TemplateWithLabel[]>([])
  const [templatesLoading, setTemplatesLoading] = useState(false)
  const [templatesError, setTemplatesError] = useState<string | null>(null)
  const [pipeline, setPipeline] = useState<OpenMontageSpokespersonPipeline>('talking-head')
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [playbook, setPlaybook] = useState('clean-professional')
  const [aspectRatio, setAspectRatio] = useState('9:16')
  const [fps, setFps] = useState('24')
  const [maxDurationSec, setMaxDurationSec] = useState('20')
  const [notes, setNotes] = useState('')
  const [requestedProvider, setRequestedProvider] = useState('local-ffmpeg-talking-head')
  const [budgetCapMinor, setBudgetCapMinor] = useState('1000')
  const [sourceVideo, setSourceVideo] = useState<UploadedFileDraft | null>(null)
  const [license, setLicense] = useState('owner-produced')
  const [licenseUrl, setLicenseUrl] = useState('')
  const [author, setAuthor] = useState('')
  const [usageNotes, setUsageNotes] = useState('')
  const [presenterName, setPresenterName] = useState('')
  const [footageAuthorized, setFootageAuthorized] = useState(false)
  const [voiceAuthorized, setVoiceAuthorized] = useState(false)
  const [avatarAuthorized, setAvatarAuthorized] = useState(false)
  const [authorizedAvatarName, setAuthorizedAvatarName] = useState('')
  const [authorizedVoiceName, setAuthorizedVoiceName] = useState('')
  const [consentNotes, setConsentNotes] = useState('')
  const [costConfirmed, setCostConfirmed] = useState(false)
  const [transcriptMode, setTranscriptMode] = useState<TranscriptMode>('pasted')
  const [transcriptText, setTranscriptText] = useState('')
  const [transcriptAsset, setTranscriptAsset] = useState<UploadedFileDraft | null>(null)
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reuseProjectId, setReuseProjectId] = useState<string | null>(null)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const busy = submitting || uploading
  const template = templates.find((item) => item.pipeline === pipeline)
  const playbookOptions = playbookOptionsFor(template)
  const isAvatarPipeline = pipeline === 'avatar-spokesperson'

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setTemplatesLoading(true)
    setTemplatesError(null)
    void getOpenMontageSpokespersonTemplates()
      .then((result) => {
        if (cancelled) return
        setTemplates(result.templates)
        const selected = result.templates.find((item) => item.pipeline === pipeline)
        const options = playbookOptionsFor(selected)
        setPlaybook((current) => options.includes(current) ? current : options[0])
      })
      .catch((cause) => {
        if (cancelled) return
        setTemplatesError(cause instanceof Error && cause.message ? cause.message : '读取真实口播模板可用性失败')
      })
      .finally(() => {
        if (!cancelled) setTemplatesLoading(false)
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const selectPipeline = (next: OpenMontageSpokespersonPipeline) => {
    setPipeline(next)
    setError(null)
    setReuseProjectId(null)
    const found = templates.find((item) => item.pipeline === next)
    const options = playbookOptionsFor(found)
    setPlaybook(options[0])
    setRequestedProvider(next === 'avatar-spokesperson'
      ? 'avatar-provider'
      : 'local-ffmpeg-talking-head')
  }

  const openModal = () => {
    setError(null)
    setReuseProjectId(null)
    setTemplatesError(null)
    setOpen(true)
  }

  const closeModal = () => {
    if (busy) return
    setOpen(false)
    triggerRef.current?.focus()
  }

  const uploadSource = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setError(null)
    setReuseProjectId(null)
    const ext = (file.name.toLowerCase().split('.').pop() ?? '')
    if (!file.type.toLowerCase().startsWith('video/') && !['mp4', 'webm', 'mov', 'mkv'].includes(ext)) {
      setError(`「${file.name}」不是支持的视频格式，请上传 MP4/WebM/MOV/MKV 已授权口播源视频。`)
      return
    }
    setUploading(true)
    try {
      const asset = await uploadAsset(file)
      setSourceVideo({
        assetId: asset.id,
        name: asset.name || file.name,
        mimeType: asset.mimeType || file.type || 'video/mp4',
        sizeBytes: asset.sizeBytes ?? file.size,
      })
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : '上传授权口播源视频失败，请重试')
    } finally {
      setUploading(false)
    }
  }

  const uploadTranscriptAsset = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setError(null)
    setReuseProjectId(null)
    const ext = (file.name.toLowerCase().split('.').pop() ?? '')
    if (!['srt', 'vtt', 'txt'].includes(ext) && !file.type.toLowerCase().startsWith('text/')) {
      setError(`「${file.name}」不是带时间码的转录文本，请上传 SRT/VTT/TXT。`)
      return
    }
    setUploading(true)
    try {
      const asset = await uploadAsset(file)
      setTranscriptAsset({
        assetId: asset.id,
        name: asset.name || file.name,
        mimeType: asset.mimeType || file.type || 'text/plain',
        sizeBytes: asset.sizeBytes ?? file.size,
      })
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : '上传转录文本失败，请重试')
    } finally {
      setUploading(false)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError(null)
    setReuseProjectId(null)
    if (!template) {
      setError(templatesLoading ? '正在读取模板可用性，请稍候。' : (templatesError || '尚未读取到真实口播模板信息。'))
      return
    }
    if (!template.available) {
      setError(`模板 ${pipeline} 当前不可用：${template.disabledReasons.join('；')}`)
      return
    }
    if (!sourceVideo) {
      setError('请先上传已获授权的真实口播源视频（需同时包含有效画面与音频流）。')
      return
    }
    if (!license.trim()) {
      setError('口播源视频必须声明授权许可（如 owner-produced、CC-BY-4.0）。')
      return
    }
    if (!footageAuthorized) {
      setError('必须确认已获得该口播视频画面的使用授权（footageAuthorized）。')
      return
    }
    if (!voiceAuthorized) {
      setError('必须确认已获得该口播视频声音/语音的使用授权（voiceAuthorized）。')
      return
    }
    if (isAvatarPipeline && (!avatarAuthorized || !authorizedAvatarName.trim() || !authorizedVoiceName.trim())) {
      setError('数字人出镜必须确认已授权头像与声音，并填写已授权的头像名称与音色名称。')
      return
    }
    if (!costConfirmed) {
      setError('必须确认已了解成本范围（costConfirmed）；当前真实素材剪辑仅本机 FFmpeg，零付费。')
      return
    }
    const parsedFps = Number(fps)
    if (!Number.isInteger(parsedFps) || parsedFps < 12 || parsedFps > 30) {
      setError('帧率 fps 必须是 12–30 之间的整数。')
      return
    }
    const parsedDuration = Number(maxDurationSec)
    if (!Number.isFinite(parsedDuration) || parsedDuration < 3 || parsedDuration > 60) {
      setError('最长口播时长 maxDurationSec 必须在 3–60 秒之间。')
      return
    }
    const parsedCap = Number(budgetCapMinor)
    if (!Number.isInteger(parsedCap) || parsedCap < 0 || parsedCap > 1_000_000) {
      setError('预算上限 capMinor 必须是 0–1000000 的整数（最小货币单位）。')
      return
    }
    let transcript: { text?: string; assetId?: string; mode?: string }
    if (transcriptMode === 'pasted') {
      if (!transcriptText.trim()) {
        setError('请粘贴带时间码的转录文本（SRT / WEBVTT / [00:00:00.000] 行），不虚构说话内容。')
        return
      }
      transcript = { text: transcriptText }
    } else if (transcriptMode === 'asset') {
      if (!transcriptAsset) {
        setError('请上传带时间码的转录文件（.srt / .vtt / .txt）。')
        return
      }
      transcript = { assetId: transcriptAsset.assetId }
    } else {
      transcript = { mode: 'embedded' }
    }
    const sourceVideoInput: OpenMontageSpokespersonSourceVideoInput = {
      assetId: sourceVideo.assetId,
      license: license.trim(),
      licenseUrl: licenseUrl.trim() || undefined,
      author: author.trim() || undefined,
      usageNotes: usageNotes.trim() || undefined,
      sourceKind: 'user-upload',
      presenterName: presenterName.trim() || undefined,
    }
    const authorization: OpenMontageSpokespersonAuthorizationInput = {
      footageAuthorized,
      voiceAuthorized,
      avatarAuthorized,
      authorizedAvatarName: authorizedAvatarName.trim() || undefined,
      authorizedVoiceName: authorizedVoiceName.trim() || undefined,
      consentNotes: consentNotes.trim() || undefined,
      costConfirmed,
    }
    const sourceAssetIds = [sourceVideo.assetId]
    if (transcriptMode === 'asset' && transcriptAsset) sourceAssetIds.push(transcriptAsset.assetId)
    setSubmitting(true)
    try {
      const payload = {
        pipeline,
        title: title.trim() || undefined,
        brief: brief.trim() || undefined,
        playbook,
        aspectRatio,
        fps: parsedFps,
        maxDurationSec: parsedDuration,
        notes: notes.trim() || undefined,
        requestedProvider,
        sourceVideo: sourceVideoInput,
        consent: authorization,
        transcript,
        budget: { currency: 'CNY', capMinor: parsedCap },
        sourceAssetIds,
      }
      const fingerprint = JSON.stringify(payload)
      if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
        requestRef.current = { fingerprint, id: createClientRequestId() }
      }
      const result = await importOpenMontageSpokespersonProject({
        clientRequestId: requestRef.current.id,
        ...payload,
      })
      const projectId = typeof result.project?.id === 'string' ? result.project.id : ''
      if (!projectId) throw new Error('Host 未返回新建项目 ID')
      setOpen(false)
      onToast(`${template.manifestName} ${template.manifestVersion} 口播草稿已创建（${result.extraction.editPlan.segments.length} 段剪辑 · ${result.extraction.transcript.origin} · 零付费）`, 'success')
      onImported(projectId)
    } catch (cause) {
      if (cause instanceof HostError && cause.code === 'IMPORT_VERSION_EXISTS') {
        const existingId = typeof cause.details?.existingProjectId === 'string' ? cause.details.existingProjectId : null
        setReuseProjectId(existingId)
        setError(existingId
          ? '完全相同的口播方案已经导入过，可直接打开已有草稿继续核对与渲染。'
          : '完全相同的口播方案已经导入过，请刷新项目列表查找已有草稿。')
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '导入口播项目失败，请检查输入后重试。')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const openReuse = () => {
    if (!reuseProjectId) return
    setOpen(false)
    onImported(reuseProjectId)
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="pa-vstudio__btn"
        onClick={openModal}
        disabled={busy}
        data-testid="spokesperson-launcher-button"
      >
        <FilmStrip aria-hidden="true" size={17} />口播/数字人
      </button>

      {open && (
        <div
          className="pa-vstudio__modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal()
          }}
        >
          <section
            className="pa-vstudio__modal pa-media-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pa-spokesperson-launcher-title"
            data-testid="spokesperson-launcher-modal"
          >
            <header className="pa-vstudio__modal-head">
              <div>
                <span className="pa-vstudio__eyebrow">TALKING HEAD · AVATAR SPOKESPERSON</span>
                <h2 id="pa-spokesperson-launcher-title">创建授权口播短片</h2>
              </div>
              <button
                type="button"
                className="pa-vstudio__icon-btn"
                aria-label="关闭口播/数字人导入"
                onClick={closeModal}
                disabled={busy}
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            <form className="pa-vstudio__form" onSubmit={submit} noValidate>
              <p className="pa-vstudio__form-note">
                区分「已授权真人口播素材剪辑」与「数字人供应商」：talking-head 仅本机 FFmpeg 按带时间码转录逐段裁切用户授权源视频，保留原始画面/口型/声音并烧录逐字字幕；不克隆声音、不合成数字人、不冒充实时视频通话。avatar-spokesperson 需要已验证的数字人供应商接口、授权头像与声音，本机未接入时保持禁用。
              </p>
              {error && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="spokesperson-error">
                  <span>{error}</span>
                  {reuseProjectId && (
                    <button type="button" className="pa-vstudio__btn" onClick={openReuse}>打开已有草稿</button>
                  )}
                </div>
              )}
              {templatesError && (
                <div className="pa-vstudio__alert" role="alert" data-tone="warning" data-testid="spokesperson-templates-error">
                  <span>{templatesError}</span>
                </div>
              )}
              {template && !template.available && (
                <div className="pa-vstudio__alert" role="alert" data-tone="warning" data-testid="spokesperson-disabled-reasons">
                  <span>模板不可用：{template.disabledReasons.join('；')}</span>
                </div>
              )}

              <div className="pa-vstudio__field-grid pa-media__grid-3">
                <label className="pa-vstudio__field">
                  <span>口播模板<em aria-hidden="true">*</em></span>
                  <select
                    value={pipeline}
                    onChange={(event) => selectPipeline(event.target.value as OpenMontageSpokespersonPipeline)}
                    data-testid="spokesperson-pipeline-select"
                  >
                    {PIPELINE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>风格 playbook<em aria-hidden="true">*</em></span>
                  <select value={playbook} onChange={(event) => setPlaybook(event.target.value)} data-testid="spokesperson-playbook-select">
                    {playbookOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>画面比例</span>
                  <select value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value)} data-testid="spokesperson-aspect-select">
                    <option value="9:16">9:16（720×1280）</option>
                    <option value="1:1">1:1（1080×1080）</option>
                    <option value="16:9">16:9（1280×720）</option>
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>口播 provider<em aria-hidden="true">*</em></span>
                  <select
                    value={requestedProvider}
                    onChange={(event) => setRequestedProvider(event.target.value)}
                    data-testid="spokesperson-provider-select"
                  >
                    {(template?.providerOptions ?? [{ value: 'local-ffmpeg-talking-head', label: '本机 FFmpeg 真实口播剪辑', available: false, reason: '模板信息未加载' }])
                      .map((option) => (
                        <option key={option.value} value={option.value} disabled={!option.available && option.value !== 'local-ffmpeg-talking-head'}>
                          {option.label}{option.available ? '' : '（不可用）'}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>帧率 fps</span>
                  <input type="number" min={12} max={30} value={fps} onChange={(event) => setFps(event.target.value)} data-testid="spokesperson-fps-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>最长时长（3–60 秒）</span>
                  <input type="number" min={3} max={60} value={maxDurationSec} onChange={(event) => setMaxDurationSec(event.target.value)} data-testid="spokesperson-max-duration-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>预算上限（最小货币单位）</span>
                  <input type="number" min={0} value={budgetCapMinor} onChange={(event) => setBudgetCapMinor(event.target.value)} data-testid="spokesperson-budget-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>项目标题</span>
                  <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="可选，默认按模板命名" data-testid="spokesperson-title-input" />
                </label>
                <label className="pa-vstudio__field pa-media__span-2">
                  <span>口播简报</span>
                  <textarea rows={2} value={brief} onChange={(event) => setBrief(event.target.value)} placeholder="可选：主题、受众与剪辑目标" data-testid="spokesperson-brief-input" />
                </label>
              </div>

              {template && (
                <div className="pa-media__summary" data-testid="spokesperson-template-summary">
                  <span>manifest：{template.manifestName ?? '缺失'} v{template.manifestVersion ?? '—'}</span>
                  <span>必需工具：{template.requiredTools.join('、') || '—'}</span>
                  <span>本地可用工具：{template.supportedLocalTools.join('、') || '—'}</span>
                  <span>不可用工具：{template.unsupportedTools.length} 个</span>
                  <span>唇同步模式：{template.lipSyncMode}</span>
                </div>
              )}

              <div className="pa-media__section-head">
                <h3>授权口播源视频与许可</h3>
                <label className="pa-vstudio__btn pa-media__upload-btn">
                  <UploadSimple aria-hidden="true" size={16} />{uploading ? '上传中…' : sourceVideo ? '更换源视频' : '上传源视频'}
                  <input
                    type="file"
                    accept="video/*"
                    onChange={(event) => void uploadSource(event)}
                    disabled={busy}
                    data-testid="spokesperson-source-upload"
                    className="pa-media__file-input"
                  />
                </label>
              </div>
              <p className="pa-vstudio__form-note">
                源视频必须是用户拥有画面与声音授权的真实口播录像（MP4/WebM/MOV/MKV，同时包含有效画面与音频流），并声明许可（如 owner-produced / CC-BY-4.0）。
              </p>
              {!sourceVideo && (
                <div className="pa-media__empty" data-testid="spokesperson-source-empty">还没有上传源视频；请上传 1 个已授权口播源视频。</div>
              )}
              {sourceVideo && (
                <div className="pa-media__card" data-testid="spokesperson-source-card">
                  <div className="pa-media__card-head">
                    <strong>{sourceVideo.name}</strong>
                    <span className="pa-media__meta">{sourceVideo.mimeType} · {(sourceVideo.sizeBytes / 1024).toFixed(1)} KB</span>
                  </div>
                  <div className="pa-media__grid-3">
                    <label className="pa-vstudio__field">
                      <span>许可声明<em aria-hidden="true">*</em></span>
                      <input value={license} onChange={(event) => setLicense(event.target.value)} placeholder="owner-produced / CC-BY-4.0" data-testid="spokesperson-license-input" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>出镜人/作者署名</span>
                      <input value={presenterName} onChange={(event) => setPresenterName(event.target.value)} placeholder="可选：已获授权的出镜人标识" data-testid="spokesperson-presenter-input" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>作者/版权方</span>
                      <input value={author} onChange={(event) => setAuthor(event.target.value)} placeholder="可选" data-testid="spokesperson-author-input" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>许可链接</span>
                      <input value={licenseUrl} onChange={(event) => setLicenseUrl(event.target.value)} placeholder="可选 https://…" data-testid="spokesperson-license-url-input" />
                    </label>
                    <label className="pa-vstudio__field pa-media__span-2">
                      <span>使用说明/授权范围</span>
                      <input value={usageNotes} onChange={(event) => setUsageNotes(event.target.value)} placeholder="可选：来源与授权范围说明" data-testid="spokesperson-usage-notes-input" />
                    </label>
                  </div>
                </div>
              )}

              <div className="pa-media__section-head">
                <h3>授权与成本确认（必须显式勾选）</h3>
              </div>
              <div className="pa-media__grid-2" data-testid="spokesperson-auth-fields">
                <label className="pa-media__approve">
                  <input
                    type="checkbox"
                    checked={footageAuthorized}
                    onChange={(event) => { setFootageAuthorized(event.target.checked); setError(null); setReuseProjectId(null) }}
                    data-testid="spokesperson-footage-auth-checkbox"
                  />
                  <span>我已确认：该口播源视频的画面已获得出镜人/权利人授权用于本项目剪辑。</span>
                </label>
                <label className="pa-media__approve">
                  <input
                    type="checkbox"
                    checked={voiceAuthorized}
                    onChange={(event) => { setVoiceAuthorized(event.target.checked); setError(null); setReuseProjectId(null) }}
                    data-testid="spokesperson-voice-auth-checkbox"
                  />
                  <span>我已确认：该口播源视频中的原始声音/语音已获得授权，不做声音克隆。</span>
                </label>
                <label className="pa-media__approve">
                  <input
                    type="checkbox"
                    checked={costConfirmed}
                    onChange={(event) => { setCostConfirmed(event.target.checked); setError(null); setReuseProjectId(null) }}
                    data-testid="spokesperson-cost-checkbox"
                  />
                  <span>我已确认成本范围：当前方案仅本机 FFmpeg 剪辑，零付费调用；不会自动触发任何付费 API。</span>
                </label>
                <label className="pa-media__approve">
                  <input
                    type="checkbox"
                    checked={avatarAuthorized}
                    onChange={(event) => setAvatarAuthorized(event.target.checked)}
                    data-testid="spokesperson-avatar-auth-checkbox"
                  />
                  <span>若使用数字人出镜：已获得授权头像/形象与音色（供应商未接入时仍禁用）。</span>
                </label>
                <label className="pa-vstudio__field">
                  <span>已授权头像/形象名称（数字人）</span>
                  <input value={authorizedAvatarName} onChange={(event) => setAuthorizedAvatarName(event.target.value)} placeholder="talking-head 可不填" data-testid="spokesperson-avatar-name-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>已授权音色/声音名称（数字人）</span>
                  <input value={authorizedVoiceName} onChange={(event) => setAuthorizedVoiceName(event.target.value)} placeholder="talking-head 可不填" data-testid="spokesperson-voice-name-input" />
                </label>
                <label className="pa-vstudio__field pa-media__span-2">
                  <span>授权/同意备注</span>
                  <input value={consentNotes} onChange={(event) => setConsentNotes(event.target.value)} placeholder="可选：授权范围、期限与凭证说明" data-testid="spokesperson-consent-notes-input" />
                </label>
              </div>

              <div className="pa-media__section-head">
                <h3>带时间码的转录（禁止虚构说话内容）</h3>
              </div>
              <div className="pa-media__grid-3">
                <label className="pa-vstudio__field">
                  <span>转录来源<em aria-hidden="true">*</em></span>
                  <select value={transcriptMode} onChange={(event) => { setTranscriptMode(event.target.value as TranscriptMode); setError(null); setReuseProjectId(null) }} data-testid="spokesperson-transcript-mode-select">
                    <option value="pasted">粘贴带时间码文本（SRT/WEBVTT/[时码] 行）</option>
                    <option value="asset">上传转录文件（.srt / .vtt / .txt）</option>
                    <option value="embedded">源视频内嵌字幕（FFmpeg 提取）</option>
                  </select>
                </label>
                {transcriptMode === 'asset' && (
                  <label className="pa-vstudio__btn pa-media__upload-btn">
                    <UploadSimple aria-hidden="true" size={16} />{transcriptAsset ? '更换转录文件' : '上传转录文件'}
                    <input
                      type="file"
                      accept=".srt,.vtt,.txt,text/plain"
                      onChange={(event) => void uploadTranscriptAsset(event)}
                      disabled={busy}
                      data-testid="spokesperson-transcript-upload"
                      className="pa-media__file-input"
                    />
                  </label>
                )}
                {transcriptMode === 'pasted' && (
                  <label className="pa-vstudio__field pa-media__span-2">
                    <span>带时间码转录文本<em aria-hidden="true">*</em></span>
                    <textarea
                      rows={5}
                      value={transcriptText}
                      onChange={(event) => setTranscriptText(event.target.value)}
                      placeholder={'[00:00:00.000] 出镜人：这是来自原视频的真实口播字幕文本。\n或粘贴 SRT / WEBVTT 片段（每段必须含 --> 时间码）'}
                      data-testid="spokesperson-transcript-text"
                    />
                  </label>
                )}
              </div>
              {transcriptMode === 'asset' && (
                <div className="pa-media__card" data-testid="spokesperson-transcript-card">
                  {transcriptAsset
                    ? <><strong>{transcriptAsset.name}</strong><span className="pa-media__meta"> · {transcriptAsset.mimeType} · {(transcriptAsset.sizeBytes / 1024).toFixed(1)} KB</span></>
                    : <span className="pa-media__hint">尚未上传转录文件（.srt / .vtt / .txt，必须包含时间码）。</span>}
                </div>
              )}
              {transcriptMode === 'embedded' && (
                <p className="pa-media__hint">导入时将用本机 FFmpeg 提取源视频第一条内嵌字幕流；若没有内嵌字幕会明确报错，不会伪造转录或调用远端 ASR。</p>
              )}

              <label className="pa-vstudio__field">
                <span>备注</span>
                <textarea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="可选：写入项目提取记录的补充说明" data-testid="spokesperson-notes-input" />
              </label>

              <div className="pa-vstudio__form-actions">
                <button type="button" className="pa-vstudio__btn" onClick={closeModal} disabled={busy}>取消</button>
                <button
                  type="submit"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={busy || templatesLoading || !template || !template.available}
                  data-testid="spokesperson-submit"
                >
                  {submitting ? '导入中…' : uploading ? '上传文件中…' : '创建口播草稿'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
