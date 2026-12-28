import { Translate, UploadSimple, X } from '@phosphor-icons/react'
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageLocalizationDubTemplates,
  importOpenMontageLocalizationDubProject,
  uploadAsset,
  type OpenMontageDubConsentInput,
  type OpenMontageDubLanguage,
  type OpenMontageDubSourceVideoInput,
  type OpenMontageDubTemplateAvailability,
} from '../hostClient'
import type { ToastState } from '../primitives'
import { createClientRequestId } from './videoStudioModel'
import { LocalAsrExtractBar } from './LocalAsrExtractBar'

const FALLBACK_PLAYBOOKS = ['clean-professional', 'flat-motion-graphics']

type TranscriptMode = 'pasted' | 'asset' | 'embedded'

type UploadedFileDraft = {
  assetId: string
  name: string
  mimeType: string
  sizeBytes: number
}

type TemplateWithLabel = OpenMontageDubTemplateAvailability & { label?: string }

const LANGUAGE_OPTIONS: Array<{ value: OpenMontageDubLanguage; label: string }> = [
  { value: 'en-US', label: 'English（en-US）' },
  { value: 'zh-CN', label: '中文（zh-CN）' },
]

function playbookOptionsFor(template: TemplateWithLabel | undefined): string[] {
  const options = [...(template?.playbooks.recommended ?? []), ...(template?.playbooks.alsoWorks ?? [])]
  if (options.length === 0) return FALLBACK_PLAYBOOKS
  return [...new Set(options)]
}

export function LocalizationDubLauncher({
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
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [playbook, setPlaybook] = useState('clean-professional')
  const [targetLanguage, setTargetLanguage] = useState<OpenMontageDubLanguage>('en-US')
  const [sourceLanguage, setSourceLanguage] = useState('auto')
  const [requestedVoiceId, setRequestedVoiceId] = useState('')
  const [budgetCapMinor, setBudgetCapMinor] = useState('1000')
  const [notes, setNotes] = useState('')
  const [sourceVideo, setSourceVideo] = useState<UploadedFileDraft | null>(null)
  const [license, setLicense] = useState('owner-produced')
  const [licenseUrl, setLicenseUrl] = useState('')
  const [author, setAuthor] = useState('')
  const [usageNotes, setUsageNotes] = useState('')
  const [sourceRightsAuthorized, setSourceRightsAuthorized] = useState(false)
  const [translationAuthorized, setTranslationAuthorized] = useState(false)
  const [voiceSynthesisAuthorized, setVoiceSynthesisAuthorized] = useState(false)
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
  const template = templates[0]
  const playbookOptions = playbookOptionsFor(template)
  const ttsProvider = template?.ttsProviders[0]
  const voiceOptions = (ttsProvider?.voices ?? []).filter((voice) => voice.language === targetLanguage)
  const effectiveVoiceId = voiceOptions.some((voice) => voice.id === requestedVoiceId)
    ? requestedVoiceId
    : (voiceOptions[0]?.id ?? '')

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
    void getOpenMontageLocalizationDubTemplates()
      .then((result) => {
        if (cancelled) return
        setTemplates(result.templates)
        const options = playbookOptionsFor(result.templates[0])
        setPlaybook((current) => options.includes(current) ? current : options[0])
      })
      .catch((cause) => {
        if (cancelled) return
        setTemplatesError(cause instanceof Error && cause.message ? cause.message : '读取视频翻译模板可用性失败')
      })
      .finally(() => {
        if (!cancelled) setTemplatesLoading(false)
      })
    return () => { cancelled = true }
  }, [open])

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
      setError(`「${file.name}」不是支持的视频格式，请上传 MP4/WebM/MOV/MKV 源视频。`)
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
      setError(cause instanceof Error && cause.message ? cause.message : '上传源视频失败，请重试')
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
      setError(templatesLoading ? '正在读取模板可用性，请稍候。' : (templatesError || '尚未读取到真实视频翻译模板信息。'))
      return
    }
    if (!template.available) {
      setError(`模板 ${template.pipeline} 当前不可用：${template.disabledReasons.join('；')}`)
      return
    }
    if (sourceLanguage !== 'auto' && sourceLanguage === targetLanguage) {
      setError('源语言与目标语言不能相同，请在核对转录后选择另一目标语言。')
      return
    }
    if (!sourceVideo) {
      setError('请先上传真实源视频（需同时包含有效画面与音频流）。')
      return
    }
    if (!license.trim()) {
      setError('源视频必须声明授权许可（如 owner-produced、CC-BY-4.0）。')
      return
    }
    if (!sourceRightsAuthorized) {
      setError('必须确认已获得该源视频画面与声音的翻译、配音及发布授权（sourceRightsAuthorized）。')
      return
    }
    if (!translationAuthorized) {
      setError('必须确认已获授权将源视频转录内容交给本机翻译模型处理（translationAuthorized）。')
      return
    }
    if (!voiceSynthesisAuthorized) {
      setError('必须确认已获授权使用本机 TTS 合成目标语配音（voiceSynthesisAuthorized）。')
      return
    }
    if (!costConfirmed) {
      setError('必须确认已了解成本范围（costConfirmed）；当前视频翻译仅本机翻译/TTS/FFmpeg，零付费。')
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
        setError('请粘贴带时间码的原语转录文本（SRT / WEBVTT / [00:00:00.000] 行），不虚构说话内容。')
        return
      }
      transcript = { text: transcriptText }
    } else if (transcriptMode === 'asset') {
      if (!transcriptAsset) {
        setError('请上传带时间码的原语转录文件（.srt / .vtt / .txt）。')
        return
      }
      transcript = { assetId: transcriptAsset.assetId }
    } else {
      transcript = { mode: 'embedded' }
    }
    const sourceVideoInput: OpenMontageDubSourceVideoInput = {
      assetId: sourceVideo.assetId,
      license: license.trim(),
      licenseUrl: licenseUrl.trim() || undefined,
      author: author.trim() || undefined,
      usageNotes: usageNotes.trim() || undefined,
      sourceKind: 'user-upload',
    }
    const consent: OpenMontageDubConsentInput = {
      sourceRightsAuthorized,
      translationAuthorized,
      voiceSynthesisAuthorized,
      consentNotes: consentNotes.trim() || undefined,
      costConfirmed,
    }
    const sourceAssetIds = [sourceVideo.assetId]
    if (transcriptMode === 'asset' && transcriptAsset) sourceAssetIds.push(transcriptAsset.assetId)
    const requestedProvider = template.providerOptions[0]?.value ?? 'local-ffmpeg-dub'
    setSubmitting(true)
    try {
      const payload = {
        pipeline: template.pipeline,
        title: title.trim() || undefined,
        brief: brief.trim() || undefined,
        playbook,
        targetLanguage,
        sourceLanguage,
        notes: notes.trim() || undefined,
        requestedProvider,
        requestedTtsProvider: ttsProvider?.value,
        requestedVoiceId: effectiveVoiceId || undefined,
        sourceVideo: sourceVideoInput,
        consent,
        transcript,
        budget: { currency: 'CNY', capMinor: parsedCap },
        sourceAssetIds,
      }
      const fingerprint = JSON.stringify(payload)
      if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
        requestRef.current = { fingerprint, id: createClientRequestId() }
      }
      const result = await importOpenMontageLocalizationDubProject({
        clientRequestId: requestRef.current.id,
        ...payload,
      })
      const projectId = typeof result.project?.id === 'string' ? result.project.id : ''
      if (!projectId) throw new Error('Host 未返回新建项目 ID')
      setOpen(false)
      onToast(`${result.extraction.sourceLanguage} → ${result.extraction.targetLanguage} 视频翻译草稿已创建（${result.extraction.translation.segments.length} 段译文 · ${result.extraction.translation.backend.backendKind} 本机翻译 · 零付费）`, 'success')
      onImported(projectId)
    } catch (cause) {
      if (cause instanceof HostError && cause.code === 'IMPORT_VERSION_EXISTS') {
        const existingId = typeof cause.details?.existingProjectId === 'string' ? cause.details.existingProjectId : null
        setReuseProjectId(existingId)
        setError(existingId
          ? '完全相同的视频翻译方案已经导入过，可直接打开已有草稿继续核对与渲染。'
          : '完全相同的视频翻译方案已经导入过，请刷新项目列表查找已有草稿。')
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '导入视频翻译项目失败，请检查输入后重试。')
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
        data-testid="localization-dub-launcher-button"
      >
        <Translate aria-hidden="true" size={17} />视频翻译与配音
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
            aria-labelledby="pa-localization-dub-launcher-title"
            data-testid="localization-dub-launcher-modal"
          >
            <header className="pa-vstudio__modal-head">
              <div>
                <span className="pa-vstudio__eyebrow">LOCALIZATION DUB · LOCAL TRANSLATION / TTS / FFMPEG</span>
                <h2 id="pa-localization-dub-launcher-title">创建视频翻译与配音</h2>
              </div>
              <button
                type="button"
                className="pa-vstudio__icon-btn"
                aria-label="关闭视频翻译与配音导入"
                onClick={closeModal}
                disabled={busy}
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            <form className="pa-vstudio__form" onSubmit={submit} noValidate>
              <p className="pa-vstudio__form-note">
                仅使用本机已配置的回环翻译后端（Muse2API / llm-text）与 Windows SAPI 本地 TTS 对带时间码转录逐段翻译配音，并用本机 FFmpeg 保留原视频时序与画面，烧录目标语字幕、输出独立原语版本与目标语配音版本。不调用付费 API、不伪造转录或译文、不克隆声音、不做 provider 唇同步。
              </p>
              {error && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="localization-dub-error">
                  <span>{error}</span>
                  {reuseProjectId && (
                    <button type="button" className="pa-vstudio__btn" onClick={openReuse}>打开已有草稿</button>
                  )}
                </div>
              )}
              {templatesError && (
                <div className="pa-vstudio__alert" role="alert" data-tone="warning" data-testid="localization-dub-templates-error">
                  <span>{templatesError}</span>
                </div>
              )}
              {template && !template.available && (
                <div className="pa-vstudio__alert" role="alert" data-tone="warning" data-testid="localization-dub-disabled-reasons">
                  <span>模板不可用：{template.disabledReasons.join('；')}</span>
                </div>
              )}

              <div className="pa-vstudio__field-grid pa-media__grid-3">
                <label className="pa-vstudio__field">
                  <span>目标语言<em aria-hidden="true">*</em></span>
                  <select
                    value={targetLanguage}
                    onChange={(event) => {
                      setTargetLanguage(event.target.value as OpenMontageDubLanguage)
                      setRequestedVoiceId('')
                      setError(null)
                      setReuseProjectId(null)
                    }}
                    data-testid="localization-target-language-select"
                  >
                    {LANGUAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>源语言</span>
                  <select value={sourceLanguage} onChange={(event) => setSourceLanguage(event.target.value)} data-testid="localization-source-language-select">
                    <option value="auto">自动识别（按转录文本）</option>
                    <option value="zh-CN">中文（zh-CN）</option>
                    <option value="en-US">English（en-US）</option>
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>风格 playbook<em aria-hidden="true">*</em></span>
                  <select value={playbook} onChange={(event) => setPlaybook(event.target.value)} data-testid="localization-playbook-select">
                    {playbookOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>本地配音音色</span>
                  <select
                    value={effectiveVoiceId}
                    onChange={(event) => setRequestedVoiceId(event.target.value)}
                    data-testid="localization-voice-select"
                  >
                    {voiceOptions.length === 0 && <option value="">目标语言暂无本地音色</option>}
                    {voiceOptions.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}（{voice.id}）</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>预算上限（最小货币单位）</span>
                  <input type="number" min={0} value={budgetCapMinor} onChange={(event) => setBudgetCapMinor(event.target.value)} data-testid="localization-budget-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>项目标题</span>
                  <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="可选，默认按语言对命名" data-testid="localization-title-input" />
                </label>
                <label className="pa-vstudio__field pa-media__span-2">
                  <span>翻译简报</span>
                  <textarea rows={2} value={brief} onChange={(event) => setBrief(event.target.value)} placeholder="可选：受众与语气要求（不改变原意）" data-testid="localization-brief-input" />
                </label>
              </div>

              {template && (
                <div className="pa-media__summary" data-testid="localization-template-summary">
                  <span>manifest：{template.manifestName ?? '缺失'} v{template.manifestVersion ?? '—'}</span>
                  <span>必需工具：{template.requiredTools.join('、') || '—'}</span>
                  <span>本地可用工具：{template.supportedLocalTools.join('、') || '—'}</span>
                  <span>不可用工具：{template.unsupportedTools.length} 个</span>
                  <span>翻译后端：{template.translationProvider ? `${template.translationProvider.backendKind} · ${template.translationProvider.model}` : (template.translationReason || '未配置')}</span>
                  <span>本地 TTS：{template.ttsAvailable ? (template.ttsProviders.map((item) => item.label).join('、') || '可用') : (template.ttsReason || '不可用')}</span>
                  <span>唇同步：{template.lipSyncMode}</span>
                </div>
              )}

              <div className="pa-media__section-head">
                <h3>源视频与许可</h3>
                <label className="pa-vstudio__btn pa-media__upload-btn">
                  <UploadSimple aria-hidden="true" size={16} />{uploading ? '上传中…' : sourceVideo ? '更换源视频' : '上传源视频'}
                  <input
                    type="file"
                    accept="video/*"
                    onChange={(event) => void uploadSource(event)}
                    disabled={busy}
                    data-testid="localization-source-upload"
                    className="pa-media__file-input"
                  />
                </label>
              </div>
              <p className="pa-vstudio__form-note">
                源视频必须是用户有权翻译、配音与发布的真实视频（MP4/WebM/MOV/MKV，同时包含有效画面与音频流），并声明许可（如 owner-produced / CC-BY-4.0）。
              </p>
              {!sourceVideo && (
                <div className="pa-media__empty" data-testid="localization-source-empty">还没有上传源视频；请上传 1 个真实源视频。</div>
              )}
              {sourceVideo && (
                <div className="pa-media__card" data-testid="localization-source-card">
                  <div className="pa-media__card-head">
                    <strong>{sourceVideo.name}</strong>
                    <span className="pa-media__meta">{sourceVideo.mimeType} · {(sourceVideo.sizeBytes / 1024).toFixed(1)} KB</span>
                  </div>
                  <div className="pa-media__grid-3">
                    <label className="pa-vstudio__field">
                      <span>许可声明<em aria-hidden="true">*</em></span>
                      <input value={license} onChange={(event) => setLicense(event.target.value)} placeholder="owner-produced / CC-BY-4.0" data-testid="localization-license-input" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>作者/版权方</span>
                      <input value={author} onChange={(event) => setAuthor(event.target.value)} placeholder="可选" data-testid="localization-author-input" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>许可链接</span>
                      <input value={licenseUrl} onChange={(event) => setLicenseUrl(event.target.value)} placeholder="可选 https://…" data-testid="localization-license-url-input" />
                    </label>
                    <label className="pa-vstudio__field pa-media__span-2">
                      <span>使用说明/授权范围</span>
                      <input value={usageNotes} onChange={(event) => setUsageNotes(event.target.value)} placeholder="可选：来源与授权范围说明" data-testid="localization-usage-notes-input" />
                    </label>
                  </div>
                </div>
              )}

              <div className="pa-media__section-head">
                <h3>授权与成本确认（必须显式勾选）</h3>
              </div>
              <div className="pa-media__grid-2" data-testid="localization-consent-fields">
                <label className="pa-media__approve">
                  <input
                    type="checkbox"
                    checked={sourceRightsAuthorized}
                    onChange={(event) => { setSourceRightsAuthorized(event.target.checked); setError(null); setReuseProjectId(null) }}
                    data-testid="localization-source-rights-checkbox"
                  />
                  <span>我已确认：该源视频的画面、声音与内容已获得权利人授权用于翻译、配音与发布。</span>
                </label>
                <label className="pa-media__approve">
                  <input
                    type="checkbox"
                    checked={translationAuthorized}
                    onChange={(event) => { setTranslationAuthorized(event.target.checked); setError(null); setReuseProjectId(null) }}
                    data-testid="localization-translation-auth-checkbox"
                  />
                  <span>我已确认：允许将带时间码转录文本发送到本机回环翻译后端进行逐段翻译，不调用付费或远端 API。</span>
                </label>
                <label className="pa-media__approve">
                  <input
                    type="checkbox"
                    checked={voiceSynthesisAuthorized}
                    onChange={(event) => { setVoiceSynthesisAuthorized(event.target.checked); setError(null); setReuseProjectId(null) }}
                    data-testid="localization-voice-auth-checkbox"
                  />
                  <span>我已确认：允许使用本机 TTS 音色合成目标语配音，不做声音克隆、不冒充真人原声。</span>
                </label>
                <label className="pa-media__approve">
                  <input
                    type="checkbox"
                    checked={costConfirmed}
                    onChange={(event) => { setCostConfirmed(event.target.checked); setError(null); setReuseProjectId(null) }}
                    data-testid="localization-cost-checkbox"
                  />
                  <span>我已确认成本范围：当前方案仅本机回环翻译、本地 SAPI TTS 与 FFmpeg 渲染，零付费调用；不会自动触发任何付费 API。</span>
                </label>
                <label className="pa-vstudio__field pa-media__span-2">
                  <span>授权/同意备注</span>
                  <input value={consentNotes} onChange={(event) => setConsentNotes(event.target.value)} placeholder="可选：授权范围、期限与凭证说明" data-testid="localization-consent-notes-input" />
                </label>
              </div>

              <div className="pa-media__section-head">
                <h3>带时间码的原语转录（禁止虚构说话内容）</h3>
              </div>
              <LocalAsrExtractBar
                open={open}
                assetId={sourceVideo?.assetId ?? null}
                language={sourceLanguage}
                disabled={busy}
                onExtracted={(srt) => {
                  setTranscriptMode('pasted')
                  setTranscriptText(srt)
                  setError(null)
                }}
                onToast={onToast}
              />
              <div className="pa-media__grid-3">
                <label className="pa-vstudio__field">
                  <span>转录来源<em aria-hidden="true">*</em></span>
                  <select value={transcriptMode} onChange={(event) => { setTranscriptMode(event.target.value as TranscriptMode); setError(null); setReuseProjectId(null) }} data-testid="localization-transcript-mode-select">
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
                      data-testid="localization-transcript-upload"
                      className="pa-media__file-input"
                    />
                  </label>
                )}
                {transcriptMode === 'pasted' && (
                  <label className="pa-vstudio__field pa-media__span-2">
                    <span>带时间码原语转录文本<em aria-hidden="true">*</em></span>
                    <textarea
                      rows={5}
                      value={transcriptText}
                      onChange={(event) => setTranscriptText(event.target.value)}
                      placeholder={'[00:00:00.000] 这是来自原视频的真实字幕文本。\n或粘贴 SRT / WEBVTT 片段（每段必须含 --> 时间码）'}
                      data-testid="localization-transcript-text"
                    />
                  </label>
                )}
              </div>
              {transcriptMode === 'asset' && (
                <div className="pa-media__card" data-testid="localization-transcript-card">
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
                <textarea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="可选：写入项目提取记录的补充说明" data-testid="localization-notes-input" />
              </label>

              <div className="pa-vstudio__form-actions">
                <button type="button" className="pa-vstudio__btn" onClick={closeModal} disabled={busy}>取消</button>
                <button
                  type="submit"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={busy || templatesLoading || !template || !template.available}
                  data-testid="localization-submit"
                >
                  {submitting ? '正在本机翻译…' : uploading ? '上传文件中…' : '翻译并创建草稿'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
