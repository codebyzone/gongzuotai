import { MonitorPlay, Plus, Trash, UploadSimple, X } from '@phosphor-icons/react'
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react'
import {
  HostError,
  importOpenMontageScreenDemoProject,
  uploadAsset,
  type OpenMontageScreenDemoRedactionInput,
  type OpenMontageScreenDemoStepInput,
} from '../hostClient'
import type { ToastState } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const VIDEO_MIME_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'] as const
const CAPTURE_TOOLS = ['screen_recorder', 'cap_recorder', 'playwright-recording'] as const
type CaptureTool = (typeof CAPTURE_TOOLS)[number]
type CaptureMode = 'manual_upload' | 'approved_tool'
type NarrationLanguage = 'zh-CN' | 'en-US'

type RecordingDraft = {
  assetId: string
  name: string
  mimeType: string
}

type StepDraft = {
  title: string
  instruction: string
  startSec: string
  endSec: string
  narrationText: string
  zoomEnabled: boolean
  zoomX: string
  zoomY: string
  zoomW: string
  zoomH: string
  highlightEnabled: boolean
  highlightX: string
  highlightY: string
  highlightW: string
  highlightH: string
}

type RedactionDraft = {
  startSec: string
  endSec: string
  x: string
  y: string
  width: string
  height: string
  style: 'solid' | 'blur'
  reason: string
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

function newStep(): StepDraft {
  return {
    title: '',
    instruction: '',
    startSec: '0',
    endSec: '3',
    narrationText: '',
    zoomEnabled: false,
    zoomX: '0.25',
    zoomY: '0.25',
    zoomW: '0.5',
    zoomH: '0.5',
    highlightEnabled: false,
    highlightX: '0.4',
    highlightY: '0.4',
    highlightW: '0.2',
    highlightH: '0.2',
  }
}

function newRedaction(): RedactionDraft {
  return {
    startSec: '',
    endSec: '',
    x: '0.6',
    y: '0.05',
    width: '0.35',
    height: '0.2',
    style: 'solid',
    reason: '',
  }
}

function parseOptionalNumber(value: string, label: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed)) throw new Error(`${label} 必须是有限数字`)
  return parsed
}

export function ScreenDemoLauncher({
  onImported,
  onToast,
}: {
  onImported: (projectId: string) => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}) {
  const [open, setOpen] = useState(false)
  const [video, setVideo] = useState<RecordingDraft | null>(null)
  const [captureMode, setCaptureMode] = useState<CaptureMode>('manual_upload')
  const [captureTool, setCaptureTool] = useState<CaptureTool>('screen_recorder')
  const [capturePermission, setCapturePermission] = useState(false)
  const [steps, setSteps] = useState<StepDraft[]>([newStep()])
  const [redactions, setRedactions] = useState<RedactionDraft[]>([])
  const [narrationEnabled, setNarrationEnabled] = useState(true)
  const [narrationLanguage, setNarrationLanguage] = useState<NarrationLanguage>('zh-CN')
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reuseProjectId, setReuseProjectId] = useState<string | null>(null)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const busy = uploading || submitting

  const resetForm = () => {
    setVideo(null)
    setCaptureMode('manual_upload')
    setCaptureTool('screen_recorder')
    setCapturePermission(false)
    setSteps([newStep()])
    setRedactions([])
    setNarrationEnabled(true)
    setNarrationLanguage('zh-CN')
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
        throw new Error(`「${file.name}」不是支持的录屏格式，请上传 MP4、WebM 或 MOV 视频。`)
      }
      const upload = mime === file.type ? file : new File([file], file.name, { type: mime })
      const asset = await uploadAsset(upload)
      setVideo({ assetId: asset.id, name: asset.name || file.name, mimeType: mime })
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : '上传真实录屏失败，请重试')
    } finally {
      setUploading(false)
    }
  }

  const updateStep = (index: number, patch: Partial<StepDraft>) => {
    setSteps((current) => current.map((step, i) => (i === index ? { ...step, ...patch } : step)))
    setError(null)
  }

  const updateRedaction = (index: number, patch: Partial<RedactionDraft>) => {
    setRedactions((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)))
    setError(null)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError(null)
    setReuseProjectId(null)
    if (!video) {
      setError('请先上传真实软件录屏（MP4、WebM 或 MOV）。工作台不会伪造或模拟界面录屏。')
      return
    }
    if (captureMode === 'approved_tool') {
      if (!CAPTURE_TOOLS.includes(captureTool)) {
        setError('请选择 manifest 允许的捕获工具；无权限时请改用「手动上传录屏」。')
        return
      }
      if (!capturePermission) {
        setError('未确认屏幕录制权限：请先勾选已获授权，或改用「手动上传录屏」继续。')
        return
      }
    }
    if (steps.length === 0) {
      setError('至少需要 1 个操作步骤，用于展示录屏中的真实操作说明。')
      return
    }
    const normalizedSteps: OpenMontageScreenDemoStepInput[] = []
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i]
      const titleText = step.title.trim()
      const instructionText = step.instruction.trim()
      if (!titleText) {
        setError(`步骤 ${i + 1} 缺少标题。`)
        return
      }
      if (!instructionText) {
        setError(`步骤 ${i + 1} 缺少操作说明。`)
        return
      }
      try {
        const startSec = parseOptionalNumber(step.startSec, `步骤 ${i + 1} 开始时间`)
        const endSec = parseOptionalNumber(step.endSec, `步骤 ${i + 1} 结束时间`)
        if (startSec === undefined || endSec === undefined) {
          throw new Error(`步骤 ${i + 1} 需要填写开始与结束时间（秒）。`)
        }
        const payload: OpenMontageScreenDemoStepInput = {
          title: titleText,
          instruction: instructionText,
          startSec,
          endSec,
        }
        if (step.narrationText.trim()) payload.narrationText = step.narrationText.trim()
        if (step.zoomEnabled) {
          payload.zoom = {
            x: parseOptionalNumber(step.zoomX, `步骤 ${i + 1} 放大 x`) ?? 0,
            y: parseOptionalNumber(step.zoomY, `步骤 ${i + 1} 放大 y`) ?? 0,
            width: parseOptionalNumber(step.zoomW, `步骤 ${i + 1} 放大宽`) ?? 0.5,
            height: parseOptionalNumber(step.zoomH, `步骤 ${i + 1} 放大高`) ?? 0.5,
          }
        }
        if (step.highlightEnabled) {
          payload.highlight = {
            x: parseOptionalNumber(step.highlightX, `步骤 ${i + 1} 标注 x`) ?? 0,
            y: parseOptionalNumber(step.highlightY, `步骤 ${i + 1} 标注 y`) ?? 0,
            width: parseOptionalNumber(step.highlightW, `步骤 ${i + 1} 标注宽`) ?? 0.2,
            height: parseOptionalNumber(step.highlightH, `步骤 ${i + 1} 标注高`) ?? 0.2,
          }
        }
        normalizedSteps.push(payload)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '步骤时间或区域数值无效')
        return
      }
    }
    const normalizedRedactions: OpenMontageScreenDemoRedactionInput[] = []
    for (let i = 0; i < redactions.length; i += 1) {
      const item = redactions[i]
      try {
        const payload: OpenMontageScreenDemoRedactionInput = {
          startSec: parseOptionalNumber(item.startSec, `遮蔽 ${i + 1} 开始时间`) ?? 0,
          x: parseOptionalNumber(item.x, `遮蔽 ${i + 1} x`) ?? 0,
          y: parseOptionalNumber(item.y, `遮蔽 ${i + 1} y`) ?? 0,
          width: parseOptionalNumber(item.width, `遮蔽 ${i + 1} 宽`) ?? 0,
          height: parseOptionalNumber(item.height, `遮蔽 ${i + 1} 高`) ?? 0,
          style: item.style,
        }
        const endSec = parseOptionalNumber(item.endSec, `遮蔽 ${i + 1} 结束时间`)
        if (endSec !== undefined) payload.endSec = endSec
        if (item.reason.trim()) payload.reason = item.reason.trim()
        normalizedRedactions.push(payload)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '遮蔽区域数值无效')
        return
      }
    }
    const payload = {
      pipeline: 'screen-demo',
      assetId: video.assetId,
      captureMode,
      captureTool: captureMode === 'approved_tool' ? captureTool : undefined,
      capturePermission: captureMode === 'approved_tool' ? true : false,
      steps: normalizedSteps,
      redactions: normalizedRedactions.length > 0 ? normalizedRedactions : undefined,
      narrationEnabled,
      narrationLanguage,
      title: title.trim() || undefined,
      notes: notes.trim() || undefined,
    }
    const fingerprint = JSON.stringify(payload)
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    setSubmitting(true)
    try {
      const result = await importOpenMontageScreenDemoProject({
        ...payload,
        clientRequestId: requestRef.current.id,
      })
      const projectId = String(result.project.id ?? '')
      if (!projectId) throw new Error('导入成功但未返回项目 ID，请刷新列表查看。')
      requestRef.current = null
      setSubmitting(false)
      setOpen(false)
      onToast(`产品演示草稿已创建（${result.extraction.steps.length} 个步骤，零付费）`, 'success')
      onImported(projectId)
    } catch (cause) {
      setSubmitting(false)
      if (cause instanceof HostError && cause.code === 'IMPORT_VERSION_EXISTS') {
        const existingId = typeof cause.details?.existingProjectId === 'string' ? cause.details.existingProjectId : null
        setReuseProjectId(existingId)
        setError(existingId
          ? '该录屏与步骤方案已经导入过，可直接打开已有草稿继续核对与渲染，无需重复导入。'
          : '该录屏与步骤方案已经导入过，请刷新项目列表查找已有草稿。')
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '导入产品演示失败，请检查输入后重试。')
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
        data-testid="screen-demo-launcher-button"
      >
        <MonitorPlay aria-hidden="true" size={17} />产品演示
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
            className="pa-vstudio__modal pa-sdemo-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pa-sdemo-launcher-title"
            data-testid="screen-demo-launcher-modal"
          >
            <header className="pa-vstudio__modal-head">
              <div>
                <span className="pa-vstudio__eyebrow">SCREEN DEMO · REAL CAPTURE</span>
                <h2 id="pa-sdemo-launcher-title">从真实软件录屏创建产品演示</h2>
              </div>
              <button
                type="button"
                className="pa-vstudio__icon-btn"
                aria-label="关闭产品演示导入"
                onClick={closeModal}
                disabled={busy}
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            <form className="pa-vstudio__form" onSubmit={submit} noValidate>
              <p className="pa-vstudio__form-note">
                使用真实 screen-demo manifest 的 real_capture 模式：只处理你上传的真实软件录屏，自动生成步骤标题、标注放大与本机 Windows SAPI 旁白，并烧录敏感区域遮蔽；不使用 AI 模拟界面，也不开放 synthetic_terminal，全程零付费、零网络。
              </p>

              <section className="pa-vstudio__field" aria-labelledby="pa-sdemo-video-label">
                <span id="pa-sdemo-video-label">真实软件录屏<em aria-hidden="true">*</em></span>
                <div className="pa-vstudio__inline-note">
                  <label className="pa-vstudio__btn" data-disabled={busy}>
                    <UploadSimple aria-hidden="true" size={16} />
                    {video ? '更换录屏文件' : '上传录屏文件'}
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                      onChange={uploadVideo}
                      disabled={busy}
                      style={{ display: 'none' }}
                      data-testid="screen-demo-file"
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
                <small className="pa-vstudio__form-note">
                  支持 MP4、WebM、MOV。录屏中的原始音轨不会混入成片，旁白由本机 SAPI 重新合成。
                </small>
              </section>

              <div className="pa-vstudio__field-grid">
                <label className="pa-vstudio__field">
                  <span>捕获方式<em aria-hidden="true">*</em></span>
                  <select
                    value={captureMode}
                    onChange={(event) => {
                      const next = event.target.value === 'approved_tool' ? 'approved_tool' : 'manual_upload'
                      setCaptureMode(next)
                      setError(null)
                    }}
                    disabled={busy}
                    data-testid="screen-demo-capture-mode"
                  >
                    <option value="manual_upload">手动上传录屏（无需额外权限）</option>
                    <option value="approved_tool">已批准的捕获工具（需确认权限）</option>
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>旁白语言</span>
                  <select
                    value={narrationLanguage}
                    onChange={(event) => {
                      setNarrationLanguage(event.target.value === 'en-US' ? 'en-US' : 'zh-CN')
                      setError(null)
                    }}
                    disabled={busy || !narrationEnabled}
                    data-testid="screen-demo-narration-language"
                  >
                    <option value="zh-CN">中文（zh-CN）</option>
                    <option value="en-US">英文（en-US）</option>
                  </select>
                </label>
              </div>

              {captureMode === 'approved_tool' && (
                <section className="pa-sdemo__capture" aria-label="已批准捕获工具">
                  <div className="pa-vstudio__field-grid">
                    <label className="pa-vstudio__field">
                      <span>已批准的捕获工具<em aria-hidden="true">*</em></span>
                      <select
                        value={captureTool}
                        onChange={(event) => {
                          const value = CAPTURE_TOOLS.includes(event.target.value as CaptureTool)
                            ? event.target.value as CaptureTool
                            : 'screen_recorder'
                          setCaptureTool(value)
                          setError(null)
                        }}
                        disabled={busy}
                        data-testid="screen-demo-capture-tool"
                      >
                        {CAPTURE_TOOLS.map((tool) => (
                          <option key={tool} value={tool}>{tool}</option>
                        ))}
                      </select>
                    </label>
                    <label className="pa-sdemo__check">
                      <input
                        type="checkbox"
                        checked={capturePermission}
                        onChange={(event) => {
                          setCapturePermission(event.target.checked)
                          setError(null)
                        }}
                        disabled={busy}
                        data-testid="screen-demo-capture-permission"
                      />
                      <span>我已确认该捕获工具的屏幕录制权限，并自行上传其录制的真实文件</span>
                    </label>
                  </div>
                  <p className="pa-vstudio__form-note">
                    工作台不会静默启动捕获工具；未获权限或未确认时请切换到「手动上传录屏」。
                  </p>
                </section>
              )}

              <div className="pa-vstudio__field-grid">
                <label className="pa-vstudio__field">
                  <span>项目标题（可选）</span>
                  <input
                    type="text"
                    value={title}
                    maxLength={120}
                    onChange={(event) => { setTitle(event.target.value); setError(null) }}
                    placeholder="例如 示例软件 30 秒快速上手演示"
                    disabled={busy}
                    data-testid="screen-demo-title"
                  />
                </label>
                <label className="pa-sdemo__check">
                  <input
                    type="checkbox"
                    checked={narrationEnabled}
                    onChange={(event) => { setNarrationEnabled(event.target.checked); setError(null) }}
                    disabled={busy}
                    data-testid="screen-demo-narration-enabled"
                  />
                  <span>使用本机 Windows SAPI 自动生成旁白（无语音包时可关闭）</span>
                </label>
              </div>

              <section className="pa-sdemo__section" aria-labelledby="pa-sdemo-steps-label">
                <div className="pa-sdemo__section-head">
                  <h3 id="pa-sdemo-steps-label">操作步骤（最多 12 步，时间需与真实录屏对应）</h3>
                  <button
                    type="button"
                    className="pa-vstudio__btn"
                    onClick={() => { setSteps((current) => [...current, newStep()]); setError(null) }}
                    disabled={busy || steps.length >= 12}
                    data-testid="screen-demo-steps-add"
                  >
                    <Plus aria-hidden="true" size={15} />添加步骤
                  </button>
                </div>
                {steps.map((step, index) => (
                  <div className="pa-sdemo__card" key={index} data-testid={`screen-demo-step-${index}`}>
                    <div className="pa-sdemo__card-head">
                      <strong>步骤 {index + 1}</strong>
                      <button
                        type="button"
                        className="pa-vstudio__btn"
                        onClick={() => { setSteps((current) => current.filter((_, i) => i !== index)); setError(null) }}
                        disabled={busy || steps.length <= 1}
                        data-testid={`screen-demo-step-${index}-remove`}
                      >
                        <Trash aria-hidden="true" size={14} />移除步骤
                      </button>
                    </div>
                    <div className="pa-vstudio__field-grid">
                      <label className="pa-vstudio__field">
                        <span>步骤标题<em aria-hidden="true">*</em></span>
                        <input
                          type="text"
                          value={step.title}
                          maxLength={120}
                          onChange={(event) => updateStep(index, { title: event.target.value })}
                          placeholder="例如 打开设置页"
                          disabled={busy}
                          data-testid={`screen-demo-step-${index}-title`}
                        />
                      </label>
                      <label className="pa-vstudio__field">
                        <span>操作说明<em aria-hidden="true">*</em></span>
                        <input
                          type="text"
                          value={step.instruction}
                          maxLength={500}
                          onChange={(event) => updateStep(index, { instruction: event.target.value })}
                          placeholder="例如 在侧边栏点击设置并找到导出选项"
                          disabled={busy}
                          data-testid={`screen-demo-step-${index}-instruction`}
                        />
                      </label>
                    </div>
                    <div className="pa-vstudio__field-grid pa-sdemo__grid-4">
                      <label className="pa-vstudio__field">
                        <span>开始（秒）<em aria-hidden="true">*</em></span>
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={step.startSec}
                          onChange={(event) => updateStep(index, { startSec: event.target.value })}
                          disabled={busy}
                          data-testid={`screen-demo-step-${index}-start`}
                        />
                      </label>
                      <label className="pa-vstudio__field">
                        <span>结束（秒）<em aria-hidden="true">*</em></span>
                        <input
                          type="number"
                          min={0.2}
                          step={0.1}
                          value={step.endSec}
                          onChange={(event) => updateStep(index, { endSec: event.target.value })}
                          disabled={busy}
                          data-testid={`screen-demo-step-${index}-end`}
                        />
                      </label>
                      <label className="pa-vstudio__field pa-sdemo__span-2">
                        <span>旁白文本（可选，留空自动使用「标题。说明」）</span>
                        <input
                          type="text"
                          value={step.narrationText}
                          maxLength={1000}
                          onChange={(event) => updateStep(index, { narrationText: event.target.value })}
                          placeholder="例如 首先打开设置页面"
                          disabled={busy}
                          data-testid={`screen-demo-step-${index}-narration`}
                        />
                      </label>
                    </div>
                    <div className="pa-sdemo__toggles">
                      <label className="pa-sdemo__check">
                        <input
                          type="checkbox"
                          checked={step.zoomEnabled}
                          onChange={(event) => updateStep(index, { zoomEnabled: event.target.checked })}
                          disabled={busy}
                          data-testid={`screen-demo-step-${index}-zoom-toggle`}
                        />
                        <span>局部放大（归一化区域 0–1）</span>
                      </label>
                      <label className="pa-sdemo__check">
                        <input
                          type="checkbox"
                          checked={step.highlightEnabled}
                          onChange={(event) => updateStep(index, { highlightEnabled: event.target.checked })}
                          disabled={busy}
                          data-testid={`screen-demo-step-${index}-highlight-toggle`}
                        />
                        <span>金色标注框（归一化区域 0–1）</span>
                      </label>
                    </div>
                    {step.zoomEnabled && (
                      <div className="pa-vstudio__field-grid pa-sdemo__grid-4">
                        <label className="pa-vstudio__field"><span>x</span><input type="number" step={0.01} min={0} max={1} value={step.zoomX} onChange={(event) => updateStep(index, { zoomX: event.target.value })} disabled={busy} /></label>
                        <label className="pa-vstudio__field"><span>y</span><input type="number" step={0.01} min={0} max={1} value={step.zoomY} onChange={(event) => updateStep(index, { zoomY: event.target.value })} disabled={busy} /></label>
                        <label className="pa-vstudio__field"><span>宽</span><input type="number" step={0.01} min={0.1} max={1} value={step.zoomW} onChange={(event) => updateStep(index, { zoomW: event.target.value })} disabled={busy} /></label>
                        <label className="pa-vstudio__field"><span>高</span><input type="number" step={0.01} min={0.1} max={1} value={step.zoomH} onChange={(event) => updateStep(index, { zoomH: event.target.value })} disabled={busy} /></label>
                      </div>
                    )}
                    {step.highlightEnabled && (
                      <div className="pa-vstudio__field-grid pa-sdemo__grid-4">
                        <label className="pa-vstudio__field"><span>x</span><input type="number" step={0.01} min={0} max={1} value={step.highlightX} onChange={(event) => updateStep(index, { highlightX: event.target.value })} disabled={busy} /></label>
                        <label className="pa-vstudio__field"><span>y</span><input type="number" step={0.01} min={0} max={1} value={step.highlightY} onChange={(event) => updateStep(index, { highlightY: event.target.value })} disabled={busy} /></label>
                        <label className="pa-vstudio__field"><span>宽</span><input type="number" step={0.01} min={0.01} max={1} value={step.highlightW} onChange={(event) => updateStep(index, { highlightW: event.target.value })} disabled={busy} /></label>
                        <label className="pa-vstudio__field"><span>高</span><input type="number" step={0.01} min={0.01} max={1} value={step.highlightH} onChange={(event) => updateStep(index, { highlightH: event.target.value })} disabled={busy} /></label>
                      </div>
                    )}
                  </div>
                ))}
              </section>

              <section className="pa-sdemo__section" aria-labelledby="pa-sdemo-redactions-label">
                <div className="pa-sdemo__section-head">
                  <h3 id="pa-sdemo-redactions-label">敏感区域烧录遮蔽（可选，最多 12 个）</h3>
                  <button
                    type="button"
                    className="pa-vstudio__btn"
                    onClick={() => { setRedactions((current) => [...current, newRedaction()]); setError(null) }}
                    disabled={busy || redactions.length >= 12}
                    data-testid="screen-demo-redactions-add"
                  >
                    <Plus aria-hidden="true" size={15} />添加遮蔽
                  </button>
                </div>
                <p className="pa-vstudio__form-note">
                  坐标按录屏画面归一化（0–1）；另会自动识别步骤说明、旁白与备注中的 API Key、Token、路径、邮箱与手机号并替换为占位符，只保留计数。
                </p>
                {redactions.map((item, index) => (
                  <div className="pa-sdemo__card" key={index} data-testid={`screen-demo-redaction-${index}`}>
                    <div className="pa-sdemo__card-head">
                      <strong>遮蔽 {index + 1}</strong>
                      <button
                        type="button"
                        className="pa-vstudio__btn"
                        onClick={() => { setRedactions((current) => current.filter((_, i) => i !== index)); setError(null) }}
                        disabled={busy}
                        data-testid={`screen-demo-redaction-${index}-remove`}
                      >
                        <Trash aria-hidden="true" size={14} />移除
                      </button>
                    </div>
                    <div className="pa-vstudio__field-grid pa-sdemo__grid-4">
                      <label className="pa-vstudio__field"><span>开始（秒，可选）</span><input type="number" min={0} step={0.1} value={item.startSec} onChange={(event) => updateRedaction(index, { startSec: event.target.value })} placeholder="默认 0" disabled={busy} /></label>
                      <label className="pa-vstudio__field"><span>结束（秒，可选）</span><input type="number" min={0} step={0.1} value={item.endSec} onChange={(event) => updateRedaction(index, { endSec: event.target.value })} placeholder="默认为结尾" disabled={busy} /></label>
                      <label className="pa-vstudio__field">
                        <span>样式</span>
                        <select value={item.style} onChange={(event) => updateRedaction(index, { style: event.target.value === 'blur' ? 'blur' : 'solid' })} disabled={busy} data-testid={`screen-demo-redaction-${index}-style`}>
                          <option value="solid">实色覆盖 solid</option>
                          <option value="blur">模糊 blur</option>
                        </select>
                      </label>
                      <label className="pa-vstudio__field"><span>理由（可选）</span><input type="text" maxLength={120} value={item.reason} onChange={(event) => updateRedaction(index, { reason: event.target.value })} placeholder="例如 遮盖账号信息" disabled={busy} /></label>
                    </div>
                    <div className="pa-vstudio__field-grid pa-sdemo__grid-4">
                      <label className="pa-vstudio__field"><span>x</span><input type="number" step={0.01} min={0} max={1} value={item.x} onChange={(event) => updateRedaction(index, { x: event.target.value })} disabled={busy} /></label>
                      <label className="pa-vstudio__field"><span>y</span><input type="number" step={0.01} min={0} max={1} value={item.y} onChange={(event) => updateRedaction(index, { y: event.target.value })} disabled={busy} /></label>
                      <label className="pa-vstudio__field"><span>宽</span><input type="number" step={0.01} min={0.01} max={1} value={item.width} onChange={(event) => updateRedaction(index, { width: event.target.value })} disabled={busy} /></label>
                      <label className="pa-vstudio__field"><span>高</span><input type="number" step={0.01} min={0.01} max={1} value={item.height} onChange={(event) => updateRedaction(index, { height: event.target.value })} disabled={busy} /></label>
                    </div>
                  </div>
                ))}
              </section>

              <label className="pa-vstudio__field">
                <span>备注（可选，敏感文本会自动遮蔽）</span>
                <input
                  type="text"
                  value={notes}
                  maxLength={1000}
                  onChange={(event) => { setNotes(event.target.value); setError(null) }}
                  placeholder="例如 示例软件演示，内部测试数据为虚构内容"
                  disabled={busy}
                  data-testid="screen-demo-notes"
                />
              </label>

              {error && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="screen-demo-error">
                  <span>{error}</span>
                  {reuseProjectId && (
                    <button type="button" className="pa-vstudio__btn" onClick={openReuse}>
                      打开已有草稿
                    </button>
                  )}
                </div>
              )}

              <footer className="pa-vstudio__modal-foot">
                <button type="button" className="pa-vstudio__btn" onClick={closeModal} disabled={busy}>取消</button>
                <button
                  type="submit"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={busy}
                  data-testid="screen-demo-submit"
                >
                  {submitting ? '正在创建草稿…' : uploading ? '正在上传录屏…' : '创建产品演示草稿'}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
