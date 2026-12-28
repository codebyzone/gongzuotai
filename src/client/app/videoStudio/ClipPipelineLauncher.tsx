import { Scissors, UploadSimple, X } from '@phosphor-icons/react'
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageClipPipelineTemplates,
  importOpenMontageClipPipelineProject,
  uploadAsset,
  type OpenMontageClipPipeline,
  type OpenMontageClipSourceVideoInput,
  type OpenMontageClipTemplateAvailability,
} from '../hostClient'
import type { ToastState } from '../primitives'
import { createClientRequestId } from './videoStudioModel'
import { LocalAsrExtractBar } from './LocalAsrExtractBar'

const PIPELINE_OPTIONS: Array<{ value: OpenMontageClipPipeline; label: string }> = [
  { value: 'clip-factory', label: 'clip-factory（长视频精彩切片）' },
  { value: 'podcast-repurpose', label: 'podcast-repurpose（播客切片再利用）' },
]
const FALLBACK_PLAYBOOKS = ['clean-professional', 'flat-motion-graphics']

type TranscriptMode = 'pasted' | 'asset' | 'embedded'

type UploadedFileDraft = {
  assetId: string
  name: string
  mimeType: string
  sizeBytes: number
}

function playbookOptionsFor(template: OpenMontageClipTemplateAvailability | undefined): string[] {
  const options = [...(template?.playbooks.recommended ?? []), ...(template?.playbooks.alsoWorks ?? [])]
  if (options.length === 0) return FALLBACK_PLAYBOOKS
  return [...new Set(options)]
}

export function ClipPipelineLauncher({
  onImported,
  onToast,
}: {
  onImported: (projectId: string) => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}) {
  const [open, setOpen] = useState(false)
  const [templates, setTemplates] = useState<OpenMontageClipTemplateAvailability[]>([])
  const [templatesLoading, setTemplatesLoading] = useState(false)
  const [templatesError, setTemplatesError] = useState<string | null>(null)
  const [pipeline, setPipeline] = useState<OpenMontageClipPipeline>('clip-factory')
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [playbook, setPlaybook] = useState('clean-professional')
  const [aspectRatio, setAspectRatio] = useState('9:16')
  const [fps, setFps] = useState('24')
  const [candidateCount, setCandidateCount] = useState('2')
  const [minClipDurationSec, setMinClipDurationSec] = useState('3')
  const [maxClipDurationSec, setMaxClipDurationSec] = useState('20')
  const [notes, setNotes] = useState('')
  const [requestedProvider, setRequestedProvider] = useState('local-ffmpeg-clips')
  const [budgetCapMinor, setBudgetCapMinor] = useState('1000')
  const [sourceVideo, setSourceVideo] = useState<UploadedFileDraft | null>(null)
  const [license, setLicense] = useState('owner-produced')
  const [licenseUrl, setLicenseUrl] = useState('')
  const [author, setAuthor] = useState('')
  const [usageNotes, setUsageNotes] = useState('')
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
    void getOpenMontageClipPipelineTemplates()
      .then((result) => {
        if (cancelled) return
        setTemplates(result.templates)
        const selected = result.templates.find((item) => item.pipeline === pipeline)
        const options = playbookOptionsFor(selected)
        setPlaybook((current) => options.includes(current) ? current : options[0])
      })
      .catch((cause) => {
        if (cancelled) return
        setTemplatesError(cause instanceof Error && cause.message ? cause.message : '读取真实切片模板可用性失败')
      })
      .finally(() => {
        if (!cancelled) setTemplatesLoading(false)
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const selectPipeline = (next: OpenMontageClipPipeline) => {
    setPipeline(next)
    setError(null)
    setReuseProjectId(null)
    const found = templates.find((item) => item.pipeline === next)
    const options = playbookOptionsFor(found)
    setPlaybook(options[0])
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
      setError(`「${file.name}」不是支持的视频格式，请上传 MP4/WebM/MOV/MKV 授权源视频。`)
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
      setError(cause instanceof Error && cause.message ? cause.message : '上传授权源视频失败，请重试')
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
      setError(templatesLoading ? '正在读取模板可用性，请稍候。' : (templatesError || '尚未读取到真实切片模板信息。'))
      return
    }
    if (!template.available) {
      setError(`模板 ${pipeline} 当前不可用：${template.disabledReasons.join('；')}`)
      return
    }
    if (!sourceVideo) {
      setError('请先上传授权的真实长视频/播客源文件（需同时包含有效画面与音频流）。')
      return
    }
    if (!license.trim()) {
      setError('源视频必须声明授权许可（如 owner-produced、CC-BY-4.0）。')
      return
    }
    const parsedFps = Number(fps)
    if (!Number.isInteger(parsedFps) || parsedFps < 12 || parsedFps > 30) {
      setError('帧率 fps 必须是 12–30 之间的整数。')
      return
    }
    const parsedCount = Number(candidateCount)
    if (!Number.isInteger(parsedCount) || parsedCount < 2 || parsedCount > 4) {
      setError('候选片段数量必须是 2–4 的整数。')
      return
    }
    const parsedMin = Number(minClipDurationSec)
    const parsedMax = Number(maxClipDurationSec)
    if (!Number.isFinite(parsedMin) || !Number.isFinite(parsedMax) || parsedMin < 2 || parsedMax > 30 || parsedMin > parsedMax) {
      setError('切片时长范围需满足 2 ≤ 最短 ≤ 最长 ≤ 30 秒。')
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
        setError('请粘贴带时间码的转录文本（SRT 未编号片段、WEBVTT 或 [00:00:00.000] 行），不虚构说话内容。')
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
    const sourceVideoInput: OpenMontageClipSourceVideoInput = {
      assetId: sourceVideo.assetId,
      license: license.trim(),
      licenseUrl: licenseUrl.trim() || undefined,
      author: author.trim() || undefined,
      usageNotes: usageNotes.trim() || undefined,
      sourceKind: 'user-upload',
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
        candidateCount: parsedCount,
        minClipDurationSec: parsedMin,
        maxClipDurationSec: parsedMax,
        notes: notes.trim() || undefined,
        requestedProvider,
        sourceVideo: sourceVideoInput,
        transcript,
        budget: { currency: 'CNY', capMinor: parsedCap },
        sourceAssetIds,
      }
      const fingerprint = JSON.stringify(payload)
      if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
        requestRef.current = { fingerprint, id: createClientRequestId() }
      }
      const result = await importOpenMontageClipPipelineProject({
        clientRequestId: requestRef.current.id,
        ...payload,
      })
      const projectId = typeof result.project?.id === 'string' ? result.project.id : ''
      if (!projectId) throw new Error('Host 未返回新建项目 ID')
      setOpen(false)
      onToast(`${template.manifestName} ${template.manifestVersion} 切片草稿已创建（${result.extraction.candidates.length} 候选 · ${result.extraction.transcript.origin} · 零付费）`, 'success')
      onImported(projectId)
    } catch (cause) {
      if (cause instanceof HostError && cause.code === 'IMPORT_VERSION_EXISTS') {
        const existingId = typeof cause.details?.existingProjectId === 'string' ? cause.details.existingProjectId : null
        setReuseProjectId(existingId)
        setError(existingId
          ? '完全相同的切片方案已经导入过，可直接打开已有草稿继续核对与渲染。'
          : '完全相同的切片方案已经导入过，请刷新项目列表查找已有草稿。')
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '导入切片项目失败，请检查输入后重试。')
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
        data-testid="clip-launcher-button"
      >
        <Scissors aria-hidden="true" size={17} />长视频/播客切片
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
            aria-labelledby="pa-clip-launcher-title"
            data-testid="clip-launcher-modal"
          >
            <header className="pa-vstudio__modal-head">
              <div>
                <span className="pa-vstudio__eyebrow">CLIP FACTORY · PODCAST REPURPOSE</span>
                <h2 id="pa-clip-launcher-title">创建授权长视频切片</h2>
              </div>
              <button
                type="button"
                className="pa-vstudio__icon-btn"
                aria-label="关闭长视频切片导入"
                onClick={closeModal}
                disabled={busy}
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            <form className="pa-vstudio__form" onSubmit={submit} noValidate>
              <p className="pa-vstudio__form-note">
                动态读取上游 clip-factory / podcast-repurpose manifest，从授权长视频与带时间码转录中抽取多段候选切片，保留原时间码、说话人与字幕文本。仅本机 FFmpeg 真实裁切与字幕烧录，零付费、零远端、零网络；本机未配置离线 ASR，转录必须来自用户提供时间码文本/文件或源视频内嵌字幕，不虚构说话内容。
              </p>
              {error && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="clip-error">
                  <span>{error}</span>
                  {reuseProjectId && (
                    <button type="button" className="pa-vstudio__btn" onClick={openReuse}>打开已有草稿</button>
                  )}
                </div>
              )}
              {templatesError && (
                <div className="pa-vstudio__alert" role="alert" data-tone="warning" data-testid="clip-templates-error">
                  <span>{templatesError}</span>
                </div>
              )}
              {template && !template.available && (
                <div className="pa-vstudio__alert" role="alert" data-tone="warning" data-testid="clip-disabled-reasons">
                  <span>模板不可用：{template.disabledReasons.join('；')}</span>
                </div>
              )}

              <div className="pa-vstudio__field-grid pa-media__grid-3">
                <label className="pa-vstudio__field">
                  <span>切片模板<em aria-hidden="true">*</em></span>
                  <select
                    value={pipeline}
                    onChange={(event) => selectPipeline(event.target.value as OpenMontageClipPipeline)}
                    data-testid="clip-pipeline-select"
                  >
                    {PIPELINE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>风格 playbook<em aria-hidden="true">*</em></span>
                  <select value={playbook} onChange={(event) => setPlaybook(event.target.value)} data-testid="clip-playbook-select">
                    {playbookOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>画面比例（竖屏裁切）</span>
                  <select value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value)} data-testid="clip-aspect-select">
                    <option value="9:16">9:16（720×1280）</option>
                    <option value="1:1">1:1（1080×1080）</option>
                    <option value="16:9">16:9（1280×720）</option>
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>切片 provider<em aria-hidden="true">*</em></span>
                  <select
                    value={requestedProvider}
                    onChange={(event) => setRequestedProvider(event.target.value)}
                    data-testid="clip-provider-select"
                  >
                    {(template?.providerOptions ?? [{ value: 'local-ffmpeg-clips', label: '本机 FFmpeg 真实切片', available: false, reason: '模板信息未加载' }])
                      .map((option) => (
                        <option key={option.value} value={option.value} disabled={!option.available && option.value !== 'local-ffmpeg-clips'}>
                          {option.label}{option.available ? '' : '（不可用）'}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>帧率 fps</span>
                  <input type="number" min={12} max={30} value={fps} onChange={(event) => setFps(event.target.value)} data-testid="clip-fps-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>候选片段数（2–4）</span>
                  <input type="number" min={2} max={4} value={candidateCount} onChange={(event) => setCandidateCount(event.target.value)} data-testid="clip-count-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>最短时长（秒）</span>
                  <input type="number" min={2} max={30} step={0.5} value={minClipDurationSec} onChange={(event) => setMinClipDurationSec(event.target.value)} data-testid="clip-min-duration-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>最长时长（秒）</span>
                  <input type="number" min={2} max={30} step={0.5} value={maxClipDurationSec} onChange={(event) => setMaxClipDurationSec(event.target.value)} data-testid="clip-max-duration-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>预算上限（最小货币单位）</span>
                  <input type="number" min={0} value={budgetCapMinor} onChange={(event) => setBudgetCapMinor(event.target.value)} data-testid="clip-budget-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>项目标题</span>
                  <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="可选，默认按模板命名" data-testid="clip-title-input" />
                </label>
                <label className="pa-vstudio__field pa-media__span-2">
                  <span>切片简报</span>
                  <textarea rows={2} value={brief} onChange={(event) => setBrief(event.target.value)} placeholder="可选：想保留的主题、亮点与目标受众" data-testid="clip-brief-input" />
                </label>
              </div>

              {template && (
                <div className="pa-media__summary" data-testid="clip-template-summary">
                  <span>manifest：{template.manifestName ?? '缺失'} v{template.manifestVersion ?? '—'}</span>
                  <span>必需工具：{template.requiredTools.join('、') || '—'}</span>
                  <span>本地可用工具：{template.localTools.join('、') || '—'}</span>
                  <span>远端/生成工具（禁用）：{template.remoteTools.length} 个</span>
                </div>
              )}

              <div className="pa-media__section-head">
                <h3>授权源视频与许可</h3>
                <label className="pa-vstudio__btn pa-media__upload-btn">
                  <UploadSimple aria-hidden="true" size={16} />{uploading ? '上传中…' : sourceVideo ? '更换源视频' : '上传源视频'}
                  <input
                    type="file"
                    accept="video/*"
                    onChange={(event) => void uploadSource(event)}
                    disabled={busy}
                    data-testid="clip-source-upload"
                    className="pa-media__file-input"
                  />
                </label>
              </div>
              <p className="pa-vstudio__form-note">
                源视频必须是用户拥有授权/许可的真实长视频或播客录像（MP4/WebM/MOV/MKV，同时包含有效画面与音频流），并声明许可（如 owner-produced / CC-BY-4.0）。
              </p>
              {!sourceVideo && (
                <div className="pa-media__empty" data-testid="clip-source-empty">还没有上传源视频；请上传 1 个授权长视频。</div>
              )}
              {sourceVideo && (
                <div className="pa-media__card" data-testid="clip-source-card">
                  <div className="pa-media__card-head">
                    <strong>{sourceVideo.name}</strong>
                    <span className="pa-media__meta">{sourceVideo.mimeType} · {(sourceVideo.sizeBytes / 1024).toFixed(1)} KB</span>
                  </div>
                  <div className="pa-media__grid-3">
                    <label className="pa-vstudio__field">
                      <span>许可声明<em aria-hidden="true">*</em></span>
                      <input value={license} onChange={(event) => setLicense(event.target.value)} placeholder="owner-produced / CC-BY-4.0" data-testid="clip-license-input" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>作者/署名</span>
                      <input value={author} onChange={(event) => setAuthor(event.target.value)} placeholder="可选" data-testid="clip-author-input" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>许可链接</span>
                      <input value={licenseUrl} onChange={(event) => setLicenseUrl(event.target.value)} placeholder="可选 https://…" data-testid="clip-license-url-input" />
                    </label>
                    <label className="pa-vstudio__field pa-media__span-2">
                      <span>使用说明/授权范围</span>
                      <input value={usageNotes} onChange={(event) => setUsageNotes(event.target.value)} placeholder="可选：来源与授权范围说明" data-testid="clip-usage-notes-input" />
                    </label>
                  </div>
                </div>
              )}

              <div className="pa-media__section-head">
                <h3>带时间码的转录（禁止虚构说话内容）</h3>
              </div>
              <LocalAsrExtractBar
                open={open}
                assetId={sourceVideo?.assetId ?? null}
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
                  <select value={transcriptMode} onChange={(event) => { setTranscriptMode(event.target.value as TranscriptMode); setError(null); setReuseProjectId(null) }} data-testid="clip-transcript-mode-select">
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
                      data-testid="clip-transcript-upload"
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
                      placeholder={'[00:00:00.000] 说话人A：这是来自原视频的真实字幕文本。\n或粘贴 SRT / WEBVTT 片段（每段必须含 --> 时间码）'}
                      data-testid="clip-transcript-text"
                    />
                  </label>
                )}
              </div>
              {transcriptMode === 'asset' && (
                <div className="pa-media__card" data-testid="clip-transcript-card">
                  {transcriptAsset
                    ? <><strong>{transcriptAsset.name}</strong><span className="pa-media__meta"> · {transcriptAsset.mimeType} · {(transcriptAsset.sizeBytes / 1024).toFixed(1)} KB</span></>
                    : <span className="pa-media__hint">尚未上传转录文件（.srt / .vtt / .txt，必须包含时间码）。</span>}
                </div>
              )}
              {transcriptMode === 'embedded' && (
                <p className="pa-media__hint">导入时将用本机 FFmpeg 提取源视频第一条内嵌字幕流；若没有内嵌字幕会明确报错，不会伪造转录或调用远端 ASR。</p>
              )}
              {pipeline === 'podcast-repurpose' && (
                <p className="pa-media__hint">podcast-repurpose 要求每段转录都带明确说话人标注（如「说话人A：」或 VTT &lt;v 说话人A&gt;）；未标注时不会自动猜测或编造说话人。</p>
              )}

              <label className="pa-vstudio__field">
                <span>备注</span>
                <textarea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="可选：写入项目提取记录的补充说明" data-testid="clip-notes-input" />
              </label>

              <div className="pa-vstudio__form-actions">
                <button type="button" className="pa-vstudio__btn" onClick={closeModal} disabled={busy}>取消</button>
                <button
                  type="submit"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={busy || templatesLoading || !template || !template.available}
                  data-testid="clip-submit"
                >
                  {submitting ? '导入中…' : uploading ? '上传文件中…' : '创建切片草稿'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
