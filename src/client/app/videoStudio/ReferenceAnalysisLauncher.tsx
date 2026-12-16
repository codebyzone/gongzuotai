import { FilmStrip, Plus, SpinnerGap, Trash, UploadSimple, WarningCircle, X } from '@phosphor-icons/react'
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react'
import {
  HostError,
  importOpenMontageReferenceProject,
  uploadAsset,
  type OpenMontagePipelineSummary,
} from '../hostClient'
import type { ToastState } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const VIDEO_MIME_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'] as const

type ReferenceVideoDraft = {
  assetId: string
  name: string
  mimeType: string
}

function inferVideoMime(file: File): string | null {
  if (file.type && (VIDEO_MIME_TYPES as readonly string[]).includes(file.type)) return file.type
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  const byExt: Record<string, string> = {
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
  }
  const inferred = byExt[ext]
  if (inferred && (VIDEO_MIME_TYPES as readonly string[]).includes(inferred)) return inferred
  return file.type || null
}

export function ReferenceAnalysisLauncher({
  pipelines,
  pipelinesLoading,
  onImported,
  onToast,
}: {
  pipelines: OpenMontagePipelineSummary[]
  pipelinesLoading: boolean
  onImported: (projectId: string) => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}) {
  const [open, setOpen] = useState(false)
  const [sourceMode, setSourceMode] = useState<'asset' | 'url'>('asset')
  const [video, setVideo] = useState<ReferenceVideoDraft | null>(null)
  const [sourceUrl, setSourceUrl] = useState('')
  const [sourceLabel, setSourceLabel] = useState('')
  const [rightsConfirmed, setRightsConfirmed] = useState(false)
  const [rightsNote, setRightsNote] = useState('')
  const [brief, setBrief] = useState('')
  const [transcriptText, setTranscriptText] = useState('')
  const [license, setLicense] = useState('')
  const [attribution, setAttribution] = useState('')
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')
  const [pipeline, setPipeline] = useState('')
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reuseProjectId, setReuseProjectId] = useState<string | null>(null)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const busy = uploading || submitting

  const resetForm = () => {
    setSourceMode('asset')
    setVideo(null)
    setSourceUrl('')
    setSourceLabel('')
    setRightsConfirmed(false)
    setRightsNote('')
    setBrief('')
    setTranscriptText('')
    setLicense('')
    setAttribution('')
    setTitle('')
    setNotes('')
    setError(null)
    setReuseProjectId(null)
    requestRef.current = null
  }

  const openModal = () => {
    resetForm()
    setOpen(true)
  }

  const closeModal = () => {
    if (busy) return
    setOpen(false)
    triggerRef.current?.focus()
  }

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
    if (!pipeline && pipelines.length > 0) setPipeline(pipelines[0].name)
  }, [open, pipeline, pipelines])

  const uploadVideo = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setError(null)
    setReuseProjectId(null)
    setUploading(true)
    try {
      const mime = inferVideoMime(file)
      if (!mime) {
        throw new Error(`「${file.name}」不是支持的视频格式，请上传 MP4、WebM 或 MOV 视频。`)
      }
      const upload = mime === file.type ? file : new File([file], file.name, { type: mime })
      const asset = await uploadAsset(upload)
      setVideo({ assetId: asset.id, name: asset.name || file.name, mimeType: mime })
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : '上传参考视频失败，请重试')
    } finally {
      setUploading(false)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError(null)
    setReuseProjectId(null)
    if (pipelinesLoading) {
      setError('正在读取真实流水线，请稍候再试。')
      return
    }
    if (!pipeline) {
      setError('请选择可用的 OpenMontage 流水线；若列表为空，请先到设置中心配置流水线。')
      return
    }
    if (sourceMode === 'asset' && !video) {
      setError('请先上传你拥有分析授权的本地参考视频。')
      return
    }
    if (sourceMode === 'url') {
      const trimmed = sourceUrl.trim()
      if (!/^https:\/\//i.test(trimmed)) {
        setError('授权链接必须是 https:// 开头的可访问视频地址。')
        return
      }
    }
    if (!rightsConfirmed) {
      setError('必须先确认已获得该参考视频的分析授权；授权失败或未授权时不下载、不分析。')
      return
    }
    if (!rightsNote.trim()) {
      setError('请填写授权说明（例如授权来源、范围或记录链接），用于分析报告留痕。')
      return
    }
    if (!brief.trim()) {
      setError('请填写参考分析用途与创意 brief，例如目标主题、受众与希望借鉴的节奏方向。')
      return
    }
    const payload = {
      pipeline: pipeline.trim(),
      sourceMode,
      ...(sourceMode === 'asset' ? { assetId: video?.assetId } : { sourceUrl: sourceUrl.trim() }),
      sourceLabel: sourceLabel.trim() || undefined,
      sourceRightsConfirmed: true,
      rightsNote: rightsNote.trim(),
      sourceLicense: license.trim() || undefined,
      sourceAttribution: attribution.trim() || undefined,
      brief: brief.trim(),
      transcriptText: transcriptText.trim() || undefined,
      notes: notes.trim() || undefined,
      title: title.trim() || undefined,
    }
    const fingerprint = JSON.stringify(payload)
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    setSubmitting(true)
    try {
      const result = await importOpenMontageReferenceProject({
        ...payload,
        clientRequestId: requestRef.current.id,
      })
      const projectId = String(result.project.id ?? '')
      if (!projectId) throw new Error('导入成功但未返回项目 ID，请刷新列表查看。')
      requestRef.current = null
      setSubmitting(false)
      setOpen(false)
      const conceptCount = Array.isArray(result.extraction?.concepts) ? result.extraction.concepts.length : 0
      onToast(`参考视频分析草稿已创建（${conceptCount} 个差异化概念，零付费）`, 'success')
      onImported(projectId)
    } catch (cause) {
      setSubmitting(false)
      if (cause instanceof HostError && cause.code === 'IMPORT_VERSION_EXISTS') {
        const existingId = typeof cause.details?.existingProjectId === 'string' ? cause.details.existingProjectId : null
        setReuseProjectId(existingId)
        setError(existingId
          ? '该参考视频已经分析过，可直接打开已有草稿继续查看报告与预览，无需重复导入。'
          : '该参考视频已经分析过，请刷新项目列表查找已有草稿。')
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '导入参考视频分析失败，请检查输入后重试。')
      }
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
        data-testid="reference-analysis-launcher-button"
      >
        <FilmStrip aria-hidden="true" size={17} />参考视频分析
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
            className="pa-vstudio__modal pa-ref-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pa-ref-launcher-title"
            data-testid="reference-analysis-launcher-modal"
          >
            <header className="pa-vstudio__modal-head">
              <div>
                <span className="pa-vstudio__eyebrow">REFERENCE VIDEO ANALYSIS</span>
                <h2 id="pa-ref-launcher-title">从授权参考视频创建分析草稿</h2>
              </div>
              <button
                type="button"
                className="pa-vstudio__icon-btn"
                aria-label="关闭参考视频分析导入"
                onClick={closeModal}
                disabled={busy}
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            <form className="pa-vstudio__form" onSubmit={submit} noValidate>
              <p className="pa-vstudio__form-note">
                只分析你拥有授权的本地视频或可访问 https 链接，使用本机 FFprobe/FFmpeg 提取镜头、节奏、关键帧与转录（内嵌字幕或你提供的文本）；全程零付费、不调用付费视觉/语音模型，未授权或访问失败时不下载、不分析，也不提供逐帧复制。
              </p>

              <div className="pa-vstudio__field-grid">
                <label className="pa-vstudio__field">
                  <span>参考视频来源<em aria-hidden="true">*</em></span>
                  <select
                    value={sourceMode}
                    onChange={(event) => {
                      setSourceMode(event.target.value === 'url' ? 'url' : 'asset')
                      setError(null)
                    }}
                    disabled={busy}
                    data-testid="reference-source-mode"
                  >
                    <option value="asset">本地视频（先上传到本机素材库）</option>
                    <option value="url">授权 https 链接（仅授权后下载到临时目录分析）</option>
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>流水线<em aria-hidden="true">*</em></span>
                  <select
                    value={pipeline}
                    onChange={(event) => { setPipeline(event.target.value); setError(null) }}
                    disabled={busy || pipelinesLoading || pipelines.length === 0}
                    required
                    data-testid="reference-pipeline"
                  >
                    {pipelines.length === 0 && (
                      <option value="">{pipelinesLoading ? '正在读取真实流水线…' : '没有可用的流水线'}</option>
                    )}
                    {pipelines.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.name}{item.version ? ` · v${item.version}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {sourceMode === 'asset' ? (
                <section className="pa-vstudio__field" aria-labelledby="pa-ref-video-label">
                  <span id="pa-ref-video-label">本地参考视频<em aria-hidden="true">*</em></span>
                  <div className="pa-vstudio__inline-note">
                    <label className="pa-vstudio__btn" data-disabled={busy}>
                      <UploadSimple aria-hidden="true" size={16} />
                      {video ? '更换参考视频' : '上传参考视频'}
                      <input
                        type="file"
                        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                        onChange={uploadVideo}
                        disabled={busy}
                        style={{ display: 'none' }}
                        data-testid="reference-video-file"
                      />
                    </label>
                    {video && (
                      <>
                        <span>{video.name}</span>
                        <button
                          type="button"
                          className="pa-vstudio__btn"
                          onClick={() => setVideo(null)}
                          disabled={busy}
                        >
                          <Trash aria-hidden="true" size={15} />移除
                        </button>
                      </>
                    )}
                  </div>
                </section>
              ) : (
                <label className="pa-vstudio__field">
                  <span>授权参考视频链接（https）<em aria-hidden="true">*</em></span>
                  <input
                    type="url"
                    value={sourceUrl}
                    maxLength={2000}
                    onChange={(event) => { setSourceUrl(event.target.value); setError(null) }}
                    placeholder="https://example.com/authorized-reference.mp4"
                    disabled={busy}
                    data-testid="reference-source-url"
                  />
                </label>
              )}

              <div className="pa-vstudio__field-grid">
                <label className="pa-vstudio__field">
                  <span>来源名称 / 标题（可选）</span>
                  <input
                    type="text"
                    value={sourceLabel}
                    maxLength={200}
                    onChange={(event) => setSourceLabel(event.target.value)}
                    placeholder="例如 示例品牌 15 秒竖屏参考片"
                    disabled={busy}
                    data-testid="reference-source-label"
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>项目标题（可选）</span>
                  <input
                    type="text"
                    value={title}
                    maxLength={200}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="默认使用来源名称或视频文件名"
                    disabled={busy}
                    data-testid="reference-title"
                  />
                </label>
              </div>

              <div className="pa-vstudio__field-grid">
                <label className="pa-vstudio__field">
                  <span>许可证（可选）</span>
                  <input
                    type="text"
                    value={license}
                    maxLength={200}
                    onChange={(event) => setLicense(event.target.value)}
                    placeholder="例如 CC-BY-4.0 / 自有版权"
                    disabled={busy}
                    data-testid="reference-license"
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>授权署名（可选）</span>
                  <input
                    type="text"
                    value={attribution}
                    maxLength={500}
                    onChange={(event) => setAttribution(event.target.value)}
                    placeholder="例如 经版权方授权用于风格分析"
                    disabled={busy}
                    data-testid="reference-attribution"
                  />
                </label>
              </div>

              <label className="pa-vstudio__field">
                <span>授权说明<em aria-hidden="true">*</em></span>
                <input
                  type="text"
                  value={rightsNote}
                  maxLength={1000}
                  onChange={(event) => { setRightsNote(event.target.value); setError(null) }}
                  placeholder="例如 已取得版权方书面授权，仅用于本地节奏与结构分析"
                  disabled={busy}
                  required
                  data-testid="reference-authorization-note"
                />
              </label>

              <label className="pa-vstudio__field pa-ref-check">
                <span className="pa-ref-check__box">
                  <input
                    type="checkbox"
                    checked={rightsConfirmed}
                    onChange={(event) => {
                      setRightsConfirmed(event.target.checked)
                      setError(null)
                    }}
                    disabled={busy}
                    data-testid="reference-authorization-confirm"
                  />
                  <span>我确认已获得该参考视频用于本地分析的授权；授权失败或未授权时将拒绝下载</span>
                </span>
              </label>

              <label className="pa-vstudio__field">
                <span>分析用途与创意 brief<em aria-hidden="true">*</em></span>
                <textarea
                  value={brief}
                  rows={3}
                  maxLength={4000}
                  onChange={(event) => { setBrief(event.target.value); setError(null) }}
                  placeholder="例如：为新品发布做 30 秒短视频，希望借鉴参考片的快切节奏，但换成完全不同的主题与视觉"
                  disabled={busy}
                  required
                  data-testid="reference-brief"
                />
              </label>

              <label className="pa-vstudio__field">
                <span>转录文本（可选；视频无内嵌字幕时使用，支持 SRT/VTT 或纯文本）</span>
                <textarea
                  value={transcriptText}
                  rows={4}
                  maxLength={200000}
                  onChange={(event) => setTranscriptText(event.target.value)}
                  placeholder="粘贴你已取得授权的 SRT/VTT 字幕或逐行转录文本；留空且无内嵌字幕时将如实标注转录不可用"
                  disabled={busy}
                  data-testid="reference-transcript-text"
                />
              </label>

              <label className="pa-vstudio__field">
                <span>备注（可选）</span>
                <textarea
                  value={notes}
                  rows={2}
                  maxLength={1000}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="记录参考片来源、授权范围或人工核对事项"
                  disabled={busy}
                  data-testid="reference-notes"
                />
              </label>

              {uploading && (
                <div className="pa-vstudio__inline-note" role="status">
                  <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" />
                  <span>正在上传参考视频到本地素材库…</span>
                </div>
              )}

              {error && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="reference-analysis-launcher-error">
                  <WarningCircle aria-hidden="true" size={19} />
                  <div>
                    <strong>无法创建参考视频分析</strong>
                    <p>{error}</p>
                  </div>
                  {reuseProjectId && (
                    <button type="button" className="pa-vstudio__btn" onClick={openReuse}>
                      打开已有草稿
                    </button>
                  )}
                </div>
              )}

              <p className="pa-vstudio__form-note">
                导入会立即在本地运行 FFprobe/FFmpeg 分析并生成分析报告、真实关键帧、联系表、至少 3 个差异化创意与 12 秒预览方案；不会自动渲染预览或产生费用，预览需在项目详情中确认后再渲染。
              </p>

              <div className="pa-vstudio__form-actions">
                <button type="button" className="pa-vstudio__btn" onClick={closeModal} disabled={busy}>取消</button>
                <button
                  type="submit"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={busy || pipelinesLoading || pipelines.length === 0}
                  data-testid="reference-analysis-launcher-submit"
                >
                  {submitting ? <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" /> : <Plus aria-hidden="true" size={17} />}
                  {submitting ? '正在本地分析…' : '分析并创建草稿'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
