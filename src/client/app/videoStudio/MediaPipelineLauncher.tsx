import { FilmStrip, Plus, Trash, UploadSimple, X } from '@phosphor-icons/react'
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageMediaPipelineTemplates,
  importOpenMontageMediaPipelineProject,
  uploadAsset,
  type OpenMontageMediaBeatInput,
  type OpenMontageMediaMaterialRole,
  type OpenMontageMediaMusicPlanInput,
  type OpenMontageMediaPipeline,
  type OpenMontageMediaTemplateAvailability,
} from '../hostClient'
import type { ToastState } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const PIPELINE_OPTIONS: Array<{ value: OpenMontageMediaPipeline; label: string }> = [
  { value: 'cinematic', label: 'cinematic（电影短片）' },
  { value: 'hybrid', label: 'hybrid（混合素材）' },
  { value: 'documentary-montage', label: 'documentary-montage（纪录片蒙太奇）' },
]
const FALLBACK_PLAYBOOKS = ['flat-motion-graphics', 'clean-professional', 'minimalist-diagram']
const ROLE_OPTIONS: Array<{ value: OpenMontageMediaMaterialRole; label: string }> = [
  { value: 'footage', label: 'footage（视频画面）' },
  { value: 'still', label: 'still（图片）' },
  { value: 'music', label: 'music（背景音乐）' },
]
const SHOT_TYPES = ['establishing', 'hero', 'detail', 'broll', 'interview', 'text_card'] as const
const TRANSITIONS = ['cut', 'fade', 'dissolve'] as const

type MaterialDraft = {
  assetId: string
  name: string
  mimeType: string
  sizeBytes: number
  role: OpenMontageMediaMaterialRole
  license: string
  author: string
  licenseUrl: string
  usageNotes: string
}

type BeatDraft = {
  title: string
  narration: string
  durationSec: string
  materialId: string
  shotType: string
  transition: string
  continuityNote: string
  hero: boolean
}

function newBeat(index: number, materialId = ''): BeatDraft {
  return {
    title: index === 0 ? '开场建立主视觉' : `镜头 ${index + 1}`,
    narration: '',
    durationSec: '1.5',
    materialId,
    shotType: index === 0 ? 'establishing' : 'broll',
    transition: 'cut',
    continuityNote: '',
    hero: false,
  }
}

function detectRole(mimeType: string, fileName: string): OpenMontageMediaMaterialRole | null {
  const mime = mimeType.toLowerCase()
  const ext = fileName.toLowerCase().split('.').pop() ?? ''
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv'].includes(ext)) return 'footage'
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return 'still'
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'].includes(ext)) return 'music'
  return null
}

function playbookOptionsFor(template: OpenMontageMediaTemplateAvailability | undefined): string[] {
  const options = [...(template?.playbooks.recommended ?? []), ...(template?.playbooks.alsoWorks ?? [])]
  if (options.length === 0) return FALLBACK_PLAYBOOKS
  return [...new Set(options)]
}

export function MediaPipelineLauncher({
  onImported,
  onToast,
}: {
  onImported: (projectId: string) => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}) {
  const [open, setOpen] = useState(false)
  const [templates, setTemplates] = useState<OpenMontageMediaTemplateAvailability[]>([])
  const [templatesLoading, setTemplatesLoading] = useState(false)
  const [templatesError, setTemplatesError] = useState<string | null>(null)
  const [pipeline, setPipeline] = useState<OpenMontageMediaPipeline>('cinematic')
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [playbook, setPlaybook] = useState('flat-motion-graphics')
  const [aspectRatio, setAspectRatio] = useState('16:9')
  const [fps, setFps] = useState('24')
  const [notes, setNotes] = useState('')
  const [requestedProvider, setRequestedProvider] = useState('local-ffmpeg-assets')
  const [budgetCapMinor, setBudgetCapMinor] = useState('1000')
  const [materials, setMaterials] = useState<MaterialDraft[]>([])
  const [beats, setBeats] = useState<BeatDraft[]>([newBeat(0)])
  const [musicMode, setMusicMode] = useState<'uploaded_licensed_audio' | 'silent_opt_out'>('uploaded_licensed_audio')
  const [musicAssetId, setMusicAssetId] = useState('')
  const [silentOptOutReason, setSilentOptOutReason] = useState('')
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reuseProjectId, setReuseProjectId] = useState<string | null>(null)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const busy = submitting || uploading
  const template = templates.find((item) => item.pipeline === pipeline)
  const playbookOptions = playbookOptionsFor(template)
  const musicMaterials = materials.filter((material) => material.role === 'music')
  const visualMaterials = materials.filter((material) => material.role !== 'music')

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
    void getOpenMontageMediaPipelineTemplates()
      .then((result) => {
        if (cancelled) return
        setTemplates(result.templates)
        const selected = result.templates.find((item) => item.pipeline === pipeline)
        const options = playbookOptionsFor(selected)
        setPlaybook((current) => options.includes(current) ? current : options[0])
      })
      .catch((cause) => {
        if (cancelled) return
        setTemplatesError(cause instanceof Error && cause.message ? cause.message : '读取真实素材模板可用性失败')
      })
      .finally(() => {
        if (!cancelled) setTemplatesLoading(false)
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const selectPipeline = (next: OpenMontageMediaPipeline) => {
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

  const addMaterial = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setError(null)
    setReuseProjectId(null)
    const role = detectRole(file.type, file.name)
    if (!role) {
      setError(`「${file.name}」不是支持的素材格式，请上传视频（MP4/WebM/MOV）、图片（PNG/JPEG/WebP/GIF）或音频（MP3/WAV/OGG/M4A）。`)
      return
    }
    setUploading(true)
    try {
      const asset = await uploadAsset(file)
      const next: MaterialDraft = {
        assetId: asset.id,
        name: asset.name || file.name,
        mimeType: asset.mimeType || file.type || 'application/octet-stream',
        sizeBytes: asset.sizeBytes ?? file.size,
        role,
        license: role === 'music' ? 'CC0-1.0' : 'owner-produced',
        author: '',
        licenseUrl: '',
        usageNotes: '',
      }
      setMaterials((current) => [...current, next])
      if (role === 'music') {
        setMusicAssetId((current) => current || asset.id)
        setMusicMode('uploaded_licensed_audio')
      } else {
        setBeats((current) => current.map((beat) => beat.materialId ? beat : { ...beat, materialId: asset.id }))
      }
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : '上传真实素材失败，请重试')
    } finally {
      setUploading(false)
    }
  }

  const updateMaterial = (assetId: string, patch: Partial<MaterialDraft>) => {
    setMaterials((current) => current.map((material) => material.assetId === assetId ? { ...material, ...patch } : material))
    setError(null)
  }

  const removeMaterial = (assetId: string) => {
    setMaterials((current) => current.filter((material) => material.assetId !== assetId))
    setBeats((current) => current.map((beat) => beat.materialId === assetId ? { ...beat, materialId: '' } : beat))
    if (musicAssetId === assetId) setMusicAssetId('')
    setError(null)
  }

  const updateBeat = (index: number, patch: Partial<BeatDraft>) => {
    setBeats((current) => current.map((beat, i) => i === index ? { ...beat, ...patch } : beat))
    setError(null)
  }

  const addBeat = () => {
    if (beats.length >= 8) return
    setBeats((current) => [...current, newBeat(current.length, visualMaterials[0]?.assetId ?? '')])
  }

  const removeBeat = (index: number) => {
    if (beats.length <= 1) return
    setBeats((current) => current.filter((_, i) => i !== index))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError(null)
    setReuseProjectId(null)
    if (!template) {
      setError(templatesLoading ? '正在读取模板可用性，请稍候。' : (templatesError || '尚未读取到真实素材模板信息。'))
      return
    }
    if (!template.available) {
      setError(`模板 ${pipeline} 当前不可用：${template.disabledReasons.join('；')}`)
      return
    }
    if (materials.length === 0) {
      setError('至少需要上传 1 个真实素材（视频/图片，以及已声明许可的背景音乐或显式无音乐 opt-out）。')
      return
    }
    const parsedFps = Number(fps)
    if (!Number.isInteger(parsedFps) || parsedFps < 12 || parsedFps > 30) {
      setError('帧率 fps 必须是 12–30 之间的整数。')
      return
    }
    const parsedCap = Number(budgetCapMinor)
    if (!Number.isInteger(parsedCap) || parsedCap < 0 || parsedCap > 1_000_000) {
      setError('预算上限 capMinor 必须是 0–1000000 的整数（最小货币单位，例如 1000 = ¥10.00）。')
      return
    }
    if (visualMaterials.length === 0) {
      setError('至少需要 1 个 footage 视频或 still 图片画面素材。')
      return
    }
    for (let index = 0; index < materials.length; index += 1) {
      if (!materials[index].license.trim()) {
        setError(`素材「${materials[index].name}」缺少许可声明。`)
        return
      }
    }
    if (beats.length === 0) {
      setError('故事结构至少需要 1 个镜头。')
      return
    }
    const normalizedBeats: OpenMontageMediaBeatInput[] = []
    for (let index = 0; index < beats.length; index += 1) {
      const beat = beats[index]
      if (!beat.title.trim()) {
        setError(`镜头 ${index + 1} 缺少标题。`)
        return
      }
      if (!beat.materialId) {
        setError(`镜头 ${index + 1} 需要选择画面素材。`)
        return
      }
      const duration = Number(beat.durationSec)
      if (!Number.isFinite(duration) || duration < 0.5 || duration > 30) {
        setError(`镜头 ${index + 1} 时长需在 0.5–30 秒之间。`)
        return
      }
      normalizedBeats.push({
        title: beat.title.trim(),
        narration: beat.narration.trim(),
        durationSec: duration,
        materialId: beat.materialId,
        shotType: beat.hero ? 'hero' : beat.shotType,
        transition: index === 0 ? 'cut' : beat.transition,
        continuityNote: beat.continuityNote.trim(),
        hero: beat.hero,
      })
    }
    let musicPlan: OpenMontageMediaMusicPlanInput
    if (musicMode === 'silent_opt_out') {
      if (!silentOptOutReason.trim()) {
        setError('选择无音乐静音方案时必须填写明确的 opt-out 理由。')
        return
      }
      musicPlan = { mode: 'silent_opt_out', silentOptOutReason: silentOptOutReason.trim() }
    } else {
      const selectedMusic = musicAssetId || musicMaterials[0]?.assetId || ''
      if (!selectedMusic || !musicMaterials.some((material) => material.assetId === selectedMusic)) {
        setError('请上传已声明许可的背景音乐素材，或切换为无音乐 opt-out 方案并填写理由。')
        return
      }
      musicPlan = { mode: 'uploaded_licensed_audio', assetId: selectedMusic }
    }
    setSubmitting(true)
    try {
      const payload = {
        pipeline,
        title: title.trim() || undefined,
        brief: brief.trim() || undefined,
        playbook,
        aspectRatio,
        fps: parsedFps,
        notes: notes.trim() || undefined,
        requestedProvider,
        materials: materials.map((material) => ({
          assetId: material.assetId,
          role: material.role,
          sourceKind: 'user-upload',
          author: material.author.trim() || undefined,
          license: material.license.trim(),
          licenseUrl: material.licenseUrl.trim() || undefined,
          usageNotes: material.usageNotes.trim() || undefined,
        })),
        beats: normalizedBeats,
        musicPlan,
        budget: { currency: 'CNY', capMinor: parsedCap },
        sourceAssetIds: materials.map((material) => material.assetId),
      }
      const fingerprint = JSON.stringify(payload)
      if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
        requestRef.current = { fingerprint, id: createClientRequestId() }
      }
      const result = await importOpenMontageMediaPipelineProject({
        clientRequestId: requestRef.current.id,
        ...payload,
      })
      const projectId = typeof result.project?.id === 'string' ? result.project.id : ''
      if (!projectId) throw new Error('Host 未返回新建项目 ID')
      setOpen(false)
      onToast(`${template.manifestName} ${template.manifestVersion} 素材草稿已创建（${result.extraction.story.beats.length} 镜头 · ${result.extraction.licenses.length} 项许可 · 零付费）`, 'success')
      onImported(projectId)
    } catch (cause) {
      if (cause instanceof HostError && cause.code === 'IMPORT_VERSION_EXISTS') {
        const existingId = typeof cause.details?.existingProjectId === 'string' ? cause.details.existingProjectId : null
        setReuseProjectId(existingId)
        setError(existingId
          ? '完全相同的素材短片方案已经导入过，可直接打开已有草稿继续核对与渲染。'
          : '完全相同的素材短片方案已经导入过，请刷新项目列表查找已有草稿。')
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '导入素材短片项目失败，请检查输入后重试。')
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
        data-testid="media-launcher-button"
      >
        <FilmStrip aria-hidden="true" size={17} />电影短片/混合/纪录片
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
            aria-labelledby="pa-media-launcher-title"
            data-testid="media-launcher-modal"
          >
            <header className="pa-vstudio__modal-head">
              <div>
                <span className="pa-vstudio__eyebrow">CINEMATIC · HYBRID · DOCUMENTARY</span>
                <h2 id="pa-media-launcher-title">创建真实素材短片</h2>
              </div>
              <button
                type="button"
                className="pa-vstudio__icon-btn"
                aria-label="关闭素材短片导入"
                onClick={closeModal}
                disabled={busy}
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            <form className="pa-vstudio__form" onSubmit={submit} noValidate>
              <p className="pa-vstudio__form-note">
                动态读取上游 cinematic / hybrid / documentary-montage manifest，管理真实上传素材、故事结构、视频 provider、镜头连续性与音乐许可。仅本机 FFmpeg 合成，零付费、零远端、零网络；无可用工具或 provider 时只展示禁用理由并拒绝导入。
              </p>
              {error && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="media-error">
                  <span>{error}</span>
                  {reuseProjectId && (
                    <button type="button" className="pa-vstudio__btn" onClick={openReuse}>打开已有草稿</button>
                  )}
                </div>
              )}
              {templatesError && (
                <div className="pa-vstudio__alert" role="alert" data-tone="warning" data-testid="media-templates-error">
                  <span>{templatesError}</span>
                </div>
              )}
              {template && !template.available && (
                <div className="pa-vstudio__alert" role="alert" data-tone="warning" data-testid="media-disabled-reasons">
                  <span>模板不可用：{template.disabledReasons.join('；')}</span>
                </div>
              )}

              <div className="pa-vstudio__field-grid pa-media__grid-3">
                <label className="pa-vstudio__field">
                  <span>素材模板<em aria-hidden="true">*</em></span>
                  <select
                    value={pipeline}
                    onChange={(event) => selectPipeline(event.target.value as OpenMontageMediaPipeline)}
                    data-testid="media-pipeline-select"
                  >
                    {PIPELINE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>风格 playbook<em aria-hidden="true">*</em></span>
                  <select value={playbook} onChange={(event) => setPlaybook(event.target.value)} data-testid="media-playbook-select">
                    {playbookOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>画面比例</span>
                  <select value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value)} data-testid="media-aspect-select">
                    <option value="16:9">16:9（1280×720）</option>
                    <option value="9:16">9:16（720×1280）</option>
                    <option value="1:1">1:1（1080×1080）</option>
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>视频 provider<em aria-hidden="true">*</em></span>
                  <select
                    value={requestedProvider}
                    onChange={(event) => setRequestedProvider(event.target.value)}
                    data-testid="media-provider-select"
                  >
                    {(template?.providerOptions ?? [{ value: 'local-ffmpeg-assets', label: '本机 FFmpeg 真实素材合成', available: false, reason: '模板信息未加载' }])
                      .map((option) => (
                        <option key={option.value} value={option.value} disabled={!option.available && option.value !== 'local-ffmpeg-assets'}>
                          {option.label}{option.available ? '' : '（不可用）'}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>帧率 fps</span>
                  <input type="number" min={12} max={30} value={fps} onChange={(event) => setFps(event.target.value)} data-testid="media-fps-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>预算上限（最小货币单位）</span>
                  <input type="number" min={0} value={budgetCapMinor} onChange={(event) => setBudgetCapMinor(event.target.value)} data-testid="media-budget-input" />
                </label>
                <label className="pa-vstudio__field">
                  <span>项目标题</span>
                  <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="可选，默认按模板命名" data-testid="media-title-input" />
                </label>
                <label className="pa-vstudio__field pa-media__span-2">
                  <span>创意简报</span>
                  <textarea rows={2} value={brief} onChange={(event) => setBrief(event.target.value)} placeholder="可选：短样片主题、节奏、情绪与叙事目标" data-testid="media-brief-input" />
                </label>
              </div>

              {template && (
                <div className="pa-media__summary" data-testid="media-template-summary">
                  <span>manifest：{template.manifestName ?? '缺失'} v{template.manifestVersion ?? '—'}</span>
                  <span>compose 必需工具：{template.requiredComposeTools.join('、') || '—'}</span>
                  <span>本地可用工具：{template.localTools.join('、') || '—'}</span>
                  <span>远端/生成工具（禁用）：{template.remoteTools.length} 个</span>
                </div>
              )}

              <div className="pa-media__section-head">
                <h3>真实素材与许可</h3>
                <label className="pa-vstudio__btn pa-media__upload-btn">
                  <UploadSimple aria-hidden="true" size={16} />{uploading ? '上传中…' : '上传真实素材'}
                  <input
                    type="file"
                    accept="video/*,image/*,audio/*"
                    onChange={(event) => void addMaterial(event)}
                    disabled={busy}
                    data-testid="media-material-upload"
                    className="pa-media__file-input"
                  />
                </label>
              </div>
              <p className="pa-vstudio__form-note">
                每个素材都必须声明真实许可（如 owner-produced / CC0-1.0 / CC-BY-4.0）；音乐素材可单独作为背景音乐，若无法提供已声明许可音乐可显式选择无音乐 opt-out。
              </p>
              {materials.length === 0 && (
                <div className="pa-media__empty" data-testid="media-materials-empty">还没有上传真实素材；请至少上传 1 个视频或图片。</div>
              )}
              {materials.map((material, index) => (
                <div className="pa-media__card" key={material.assetId} data-testid={`media-material-${index}`}>
                  <div className="pa-media__card-head">
                    <strong>{material.name}</strong>
                    <span className="pa-media__meta">{material.mimeType} · {(material.sizeBytes / 1024).toFixed(1)} KB</span>
                    <button type="button" className="pa-vstudio__icon-btn" aria-label={`移除素材 ${material.name}`} onClick={() => removeMaterial(material.assetId)} disabled={busy}>
                      <Trash aria-hidden="true" size={16} />
                    </button>
                  </div>
                  <div className="pa-media__grid-3">
                    <label className="pa-vstudio__field">
                      <span>素材角色</span>
                      <select value={material.role} onChange={(event) => updateMaterial(material.assetId, { role: event.target.value as OpenMontageMediaMaterialRole })} data-testid={`media-material-role-${index}`}>
                        {ROLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>
                    <label className="pa-vstudio__field">
                      <span>许可声明<em aria-hidden="true">*</em></span>
                      <input value={material.license} onChange={(event) => updateMaterial(material.assetId, { license: event.target.value })} placeholder="CC0-1.0 / owner-produced" data-testid={`media-material-license-${index}`} />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>作者/署名</span>
                      <input value={material.author} onChange={(event) => updateMaterial(material.assetId, { author: event.target.value })} placeholder="可选" data-testid={`media-material-author-${index}`} />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>许可链接</span>
                      <input value={material.licenseUrl} onChange={(event) => updateMaterial(material.assetId, { licenseUrl: event.target.value })} placeholder="可选 https://…" data-testid={`media-material-license-url-${index}`} />
                    </label>
                    <label className="pa-vstudio__field pa-media__span-2">
                      <span>使用说明/来源</span>
                      <input value={material.usageNotes} onChange={(event) => updateMaterial(material.assetId, { usageNotes: event.target.value })} placeholder="可选：拍摄/制作来源与授权范围" data-testid={`media-material-notes-${index}`} />
                    </label>
                  </div>
                </div>
              ))}

              <div className="pa-media__section-head">
                <h3>故事结构与镜头连续性</h3>
                <button type="button" className="pa-vstudio__btn" onClick={addBeat} disabled={busy || beats.length >= 8} data-testid="media-add-beat">
                  <Plus aria-hidden="true" size={16} />添加镜头（{beats.length}/8）
                </button>
              </div>
              {beats.map((beat, index) => (
                <div className="pa-media__card" key={index} data-testid={`media-beat-${index}`}>
                  <div className="pa-media__card-head">
                    <strong>镜头 {index + 1}</strong>
                    <button type="button" className="pa-vstudio__icon-btn" aria-label={`移除镜头 ${index + 1}`} onClick={() => removeBeat(index)} disabled={busy || beats.length <= 1}>
                      <Trash aria-hidden="true" size={16} />
                    </button>
                  </div>
                  <div className="pa-media__grid-3">
                    <label className="pa-vstudio__field">
                      <span>镜头标题<em aria-hidden="true">*</em></span>
                      <input value={beat.title} onChange={(event) => updateBeat(index, { title: event.target.value })} data-testid={`media-beat-title-${index}`} />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>画面素材<em aria-hidden="true">*</em></span>
                      <select value={beat.materialId} onChange={(event) => updateBeat(index, { materialId: event.target.value })} data-testid={`media-beat-material-${index}`}>
                        <option value="">请选择画面素材</option>
                        {visualMaterials.map((material) => <option key={material.assetId} value={material.assetId}>{material.name}（{material.role}）</option>)}
                      </select>
                    </label>
                    <label className="pa-vstudio__field">
                      <span>时长（秒）<em aria-hidden="true">*</em></span>
                      <input type="number" min={0.5} max={30} step={0.1} value={beat.durationSec} onChange={(event) => updateBeat(index, { durationSec: event.target.value })} data-testid={`media-beat-duration-${index}`} />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>镜头类型</span>
                      <select value={beat.shotType} onChange={(event) => updateBeat(index, { shotType: event.target.value })} disabled={beat.hero} data-testid={`media-beat-shot-type-${index}`}>
                        {SHOT_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
                      </select>
                    </label>
                    <label className="pa-vstudio__field">
                      <span>转场</span>
                      <select value={index === 0 ? 'cut' : beat.transition} onChange={(event) => updateBeat(index, { transition: event.target.value })} disabled={index === 0} data-testid={`media-beat-transition-${index}`}>
                        {TRANSITIONS.map((item) => <option key={item} value={item}>{item}</option>)}
                      </select>
                    </label>
                    <label className="pa-vstudio__field pa-media__check">
                      <input type="checkbox" checked={beat.hero} onChange={(event) => updateBeat(index, { hero: event.target.checked, shotType: event.target.checked ? 'hero' : beat.shotType === 'hero' ? 'broll' : beat.shotType })} data-testid={`media-beat-hero-${index}`} />
                      <span>Hero 镜头（documentary-montage 至少 2 个）</span>
                    </label>
                    <label className="pa-vstudio__field pa-media__span-2">
                      <span>旁白/字幕</span>
                      <textarea rows={1} value={beat.narration} onChange={(event) => updateBeat(index, { narration: event.target.value })} placeholder="可选：该镜头字幕文本" data-testid={`media-beat-narration-${index}`} />
                    </label>
                    <label className="pa-vstudio__field pa-media__span-2">
                      <span>连续性说明</span>
                      <input value={beat.continuityNote} onChange={(event) => updateBeat(index, { continuityNote: event.target.value })} placeholder="可选：与上一镜头的色调/主体朝向/运动衔接说明" data-testid={`media-beat-continuity-${index}`} />
                    </label>
                  </div>
                </div>
              ))}

              <div className="pa-media__card">
                <div className="pa-media__card-head"><strong>音乐许可方案</strong></div>
                <div className="pa-media__grid-3">
                  <label className="pa-vstudio__field">
                    <span>音乐方案<em aria-hidden="true">*</em></span>
                    <select value={musicMode} onChange={(event) => { setMusicMode(event.target.value as typeof musicMode); setError(null) }} data-testid="media-music-mode-select">
                      <option value="uploaded_licensed_audio">上传已声明许可的背景音乐</option>
                      <option value="silent_opt_out">无音乐静音（显式 opt-out）</option>
                    </select>
                  </label>
                  {musicMode === 'uploaded_licensed_audio' ? (
                    <label className="pa-vstudio__field pa-media__span-2">
                      <span>背景音乐素材<em aria-hidden="true">*</em></span>
                      <select value={musicAssetId} onChange={(event) => setMusicAssetId(event.target.value)} data-testid="media-music-asset-select">
                        <option value="">请选择已上传的音乐素材</option>
                        {musicMaterials.map((material) => <option key={material.assetId} value={material.assetId}>{material.name}（{material.license}）</option>)}
                      </select>
                    </label>
                  ) : (
                    <label className="pa-vstudio__field pa-media__span-2">
                      <span>无音乐 opt-out 理由<em aria-hidden="true">*</em></span>
                      <input value={silentOptOutReason} onChange={(event) => setSilentOptOutReason(event.target.value)} placeholder="例如：素材仅含现场同期声，暂无授权音乐" data-testid="media-silent-reason-input" />
                    </label>
                  )}
                </div>
              </div>

              <label className="pa-vstudio__field">
                <span>备注</span>
                <textarea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="可选：写入项目提取记录的补充说明" data-testid="media-notes-input" />
              </label>

              <div className="pa-vstudio__form-actions">
                <button type="button" className="pa-vstudio__btn" onClick={closeModal} disabled={busy}>取消</button>
                <button
                  type="submit"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={busy || templatesLoading || !template || !template.available}
                  data-testid="media-submit"
                >
                  {submitting ? '导入中…' : uploading ? '上传素材中…' : '创建素材短片草稿'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
