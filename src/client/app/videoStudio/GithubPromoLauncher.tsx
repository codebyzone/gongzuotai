import { GithubLogo, Plus, SpinnerGap, Trash, UploadSimple, WarningCircle, X } from '@phosphor-icons/react'
import { FormEvent, ChangeEvent, useEffect, useRef, useState } from 'react'
import {
  HostError,
  importOpenMontageGithubPromoProject,
  uploadAsset,
  type OpenMontageGithubPromoVisualInput,
  type OpenMontagePipelineSummary,
} from '../hostClient'
import type { ToastState } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const SCREENSHOT_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
const RECORDING_MIME_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'] as const
const MAX_SCREENSHOTS = 8

type PromoVisualDraft = {
  assetId: string
  name: string
  mimeType: string
  source: string
  caption: string
}

function inferMimeType(file: File, allowed: readonly string[]): string | null {
  if (file.type && allowed.includes(file.type)) return file.type
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  const byExt: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
  }
  const inferred = byExt[ext]
  if (inferred && allowed.includes(inferred)) return inferred
  return file.type || null
}

function shortHash(value: string): string {
  return value.length > 16 ? `${value.slice(0, 16)}…` : value
}

export function GithubPromoLauncher({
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
  const [repoUrl, setRepoUrl] = useState('')
  const [version, setVersion] = useState('')
  const [pipeline, setPipeline] = useState('')
  const [title, setTitle] = useState('')
  const [license, setLicense] = useState('')
  const [licenseAttribution, setLicenseAttribution] = useState('')
  const [readmeSourceName, setReadmeSourceName] = useState('README.md')
  const [readme, setReadme] = useState('')
  const [readmeEn, setReadmeEn] = useState('')
  const [notes, setNotes] = useState('')
  const [screenshots, setScreenshots] = useState<PromoVisualDraft[]>([])
  const [recording, setRecording] = useState<PromoVisualDraft | null>(null)
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reuseProjectId, setReuseProjectId] = useState<string | null>(null)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const repoInputRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const busy = uploading || submitting

  const resetForm = () => {
    setRepoUrl('')
    setVersion('')
    setPipeline(pipelines[0]?.name ?? '')
    setTitle('')
    setLicense('')
    setLicenseAttribution('')
    setReadmeSourceName('README.md')
    setReadme('')
    setReadmeEn('')
    setNotes('')
    setScreenshots([])
    setRecording(null)
    setError(null)
    setReuseProjectId(null)
    requestRef.current = null
  }

  const openModal = () => {
    resetForm()
    setPipeline(pipelines[0]?.name ?? '')
    setOpen(true)
  }

  const closeModal = () => {
    if (busy) return
    setOpen(false)
    window.setTimeout(() => triggerRef.current?.focus(), 0)
  }

  useEffect(() => {
    if (!open) return
    repoInputRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        setOpen(false)
        window.setTimeout(() => triggerRef.current?.focus(), 0)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy])

  useEffect(() => {
    if (!open) return
    if (!pipeline && pipelines.length > 0) setPipeline(pipelines[0].name)
  }, [open, pipeline, pipelines])

  const uploadScreenshot = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (files.length === 0) return
    setError(null)
    setReuseProjectId(null)
    if (screenshots.length + files.length > MAX_SCREENSHOTS) {
      setError(`真实截图最多上传 ${MAX_SCREENSHOTS} 张，当前已有 ${screenshots.length} 张。`)
      return
    }
    setUploading(true)
    try {
      const added: PromoVisualDraft[] = []
      for (const file of files) {
        const mime = inferMimeType(file, SCREENSHOT_MIME_TYPES)
        if (!mime) {
          throw new Error(`「${file.name}」不是支持的截图格式，请上传 PNG、JPEG 或 WebP 真实截图。`)
        }
        const upload = mime === file.type ? file : new File([file], file.name, { type: mime })
        const asset = await uploadAsset(upload)
        added.push({ assetId: asset.id, name: asset.name || file.name, mimeType: mime, source: '', caption: '' })
      }
      setScreenshots((current) => [...current, ...added])
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : '上传真实截图失败，请重试')
    } finally {
      setUploading(false)
    }
  }

  const uploadRecording = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setError(null)
    setReuseProjectId(null)
    setUploading(true)
    try {
      const mime = inferMimeType(file, RECORDING_MIME_TYPES)
      if (!mime) {
        throw new Error(`「${file.name}」不是支持的录屏格式，请上传 MP4、WebM 或 MOV 真实录屏。`)
      }
      const upload = mime === file.type ? file : new File([file], file.name, { type: mime })
      const asset = await uploadAsset(upload)
      setRecording({ assetId: asset.id, name: asset.name || file.name, mimeType: mime, source: '', caption: '' })
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : '上传真实录屏失败，请重试')
    } finally {
      setUploading(false)
    }
  }

  const updateScreenshot = (index: number, field: 'source' | 'caption', value: string) => {
    setScreenshots((current) => current.map((item, i) => (i === index ? { ...item, [field]: value } : item)))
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
    const trimmedRepo = repoUrl.trim()
    const trimmedVersion = version.trim()
    const trimmedReadme = readme.trim()
    if (!/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+/i.test(trimmedRepo)) {
      setError('请填写有效的 GitHub 仓库地址，例如 https://github.com/owner/repo。')
      return
    }
    if (!trimmedVersion) {
      setError('请填写项目版本号，例如 0.5.3；脚本与素材对照会以此为准。')
      return
    }
    if (!pipeline) {
      setError('请选择可用的 OpenMontage 流水线；若列表为空，请先到设置中心配置流水线。')
      return
    }
    if (!trimmedReadme) {
      setError('请粘贴真实 README 内容，功能要点只会从 README 已有小节与列表提取。')
      return
    }
    if (screenshots.length === 0 && !recording) {
      setError('至少需要上传 1 张真实截图或 1 段真实录屏；禁止使用 AI 模拟 UI 冒充实机画面。')
      return
    }
    const screenshotInputs: OpenMontageGithubPromoVisualInput[] = screenshots.map((item) => ({
      assetId: item.assetId,
      source: item.source.trim() || undefined,
      caption: item.caption.trim() || undefined,
    }))
    const recordingInput: OpenMontageGithubPromoVisualInput | null = recording
      ? {
          assetId: recording.assetId,
          source: recording.source.trim() || undefined,
          caption: recording.caption.trim() || undefined,
        }
      : null
    const payload = {
      pipeline: pipeline.trim(),
      repoUrl: trimmedRepo,
      version: trimmedVersion,
      title: title.trim() || undefined,
      license: license.trim() || undefined,
      licenseAttribution: licenseAttribution.trim() || undefined,
      readme: readme,
      readmeSourceName: readmeSourceName.trim() || undefined,
      readmeEn: readmeEn.trim() || undefined,
      screenshots: screenshotInputs,
      recording: recordingInput,
      notes: notes.trim() || undefined,
    }
    const fingerprint = JSON.stringify(payload)
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    setSubmitting(true)
    try {
      const result = await importOpenMontageGithubPromoProject({
        ...payload,
        clientRequestId: requestRef.current.id,
      })
      const projectId = String(result.project.id ?? '')
      if (!projectId) throw new Error('导入成功但未返回项目 ID，请刷新列表查看。')
      requestRef.current = null
      setSubmitting(false)
      setOpen(false)
      onToast(`GitHub 宣传片草稿已创建（v${trimmedVersion}，零付费、零网络）`, 'success')
      onImported(projectId)
    } catch (cause) {
      setSubmitting(false)
      if (cause instanceof HostError && cause.code === 'IMPORT_VERSION_EXISTS') {
        const existingId = typeof cause.details?.existingProjectId === 'string' ? cause.details.existingProjectId : null
        setReuseProjectId(existingId)
        setError(existingId
          ? '该仓库与此版本已经导入过草稿，可直接打开已有草稿继续使用，无需重复导入。'
          : '该仓库与此版本已经导入过草稿，请刷新项目列表查找已有草稿。')
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '导入 GitHub 宣传片草稿失败，请检查输入后重试。')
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
        data-testid="github-promo-launcher-button"
      >
        <GithubLogo aria-hidden="true" size={17} />GitHub 宣传片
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
            className="pa-vstudio__modal pa-gpromo-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pa-gpromo-launcher-title"
            data-testid="github-promo-launcher-modal"
          >
            <header className="pa-vstudio__modal-head">
              <div>
                <span className="pa-vstudio__eyebrow">GITHUB PROMO TEMPLATE</span>
                <h2 id="pa-gpromo-launcher-title">从 GitHub 仓库创建宣传片草稿</h2>
              </div>
              <button
                type="button"
                className="pa-vstudio__icon-btn"
                aria-label="关闭 GitHub 宣传片导入"
                onClick={closeModal}
                disabled={busy}
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            <form className="pa-vstudio__form" onSubmit={submit} noValidate>
              <p className="pa-vstudio__form-note">
                只读取你粘贴的 README、版本与上传的真实截图或录屏，在本地生成宣传片草稿；功能要点只从 README 提取并保留行号引用，导入阶段零网络、零付费、不调用 AI 生成 UI。
              </p>

              <div className="pa-vstudio__field-grid">
                <label className="pa-vstudio__field">
                  <span>GitHub 仓库地址<em aria-hidden="true">*</em></span>
                  <input
                    ref={repoInputRef}
                    type="url"
                    value={repoUrl}
                    onChange={(event) => { setRepoUrl(event.target.value); setError(null) }}
                    placeholder="https://github.com/owner/repo"
                    disabled={busy}
                    required
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>项目版本号<em aria-hidden="true">*</em></span>
                  <input
                    type="text"
                    value={version}
                    maxLength={64}
                    onChange={(event) => { setVersion(event.target.value); setError(null) }}
                    placeholder="例如 0.5.3（与 README / package.json 对齐）"
                    disabled={busy}
                    required
                  />
                </label>
              </div>

              <div className="pa-vstudio__field-grid">
                <label className="pa-vstudio__field">
                  <span>项目标题（可选）</span>
                  <input
                    type="text"
                    value={title}
                    maxLength={200}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="默认使用 README 一级标题"
                    disabled={busy}
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>流水线<em aria-hidden="true">*</em></span>
                  <select
                    value={pipeline}
                    onChange={(event) => { setPipeline(event.target.value); setError(null) }}
                    disabled={busy || pipelinesLoading || pipelines.length === 0}
                    required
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

              <div className="pa-vstudio__field-grid">
                <label className="pa-vstudio__field">
                  <span>许可证（可选，留空从 README 识别）</span>
                  <input
                    type="text"
                    value={license}
                    maxLength={120}
                    onChange={(event) => setLicense(event.target.value)}
                    placeholder="例如 MIT / Apache-2.0"
                    disabled={busy}
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>授权署名（可选）</span>
                  <input
                    type="text"
                    value={licenseAttribution}
                    maxLength={400}
                    onChange={(event) => setLicenseAttribution(event.target.value)}
                    placeholder="例如 Copyright (c) 2026 项目作者"
                    disabled={busy}
                  />
                </label>
              </div>

              <label className="pa-vstudio__field">
                <span>README 文件名（可选）</span>
                <input
                  type="text"
                  value={readmeSourceName}
                  maxLength={200}
                  onChange={(event) => setReadmeSourceName(event.target.value)}
                  placeholder="README.md"
                  disabled={busy}
                />
              </label>

              <label className="pa-vstudio__field">
                <span>真实 README 内容<em aria-hidden="true">*</em></span>
                <textarea
                  value={readme}
                  rows={8}
                  maxLength={200000}
                  onChange={(event) => { setReadme(event.target.value); setError(null) }}
                  placeholder="粘贴仓库 README 原文；中文字幕使用其中文功能小节，英文/双语字幕需要提供英文要点"
                  disabled={busy}
                  required
                />
              </label>

              <label className="pa-vstudio__field">
                <span>英文功能要点（可选，用于英文 / 双语字幕）</span>
                <textarea
                  value={readmeEn}
                  rows={5}
                  maxLength={200000}
                  onChange={(event) => { setReadmeEn(event.target.value); setError(null) }}
                  placeholder="粘贴 README 英文原文或与中文功能逐条对应的英文列表；缺失时英文 / 双语字幕将显示不可用"
                  disabled={busy}
                />
              </label>

              <section className="pa-gpromo-upload" aria-labelledby="pa-gpromo-screenshots-title">
                <div className="pa-gpromo-upload__head">
                  <div>
                    <h3 id="pa-gpromo-screenshots-title">真实截图（{screenshots.length} / {MAX_SCREENSHOTS}）</h3>
                    <p>仅接受 PNG / JPEG / WebP 真实界面截图，可补充来源与说明用于素材对照。</p>
                  </div>
                  <label className="pa-gpromo-upload__btn" data-disabled={busy || screenshots.length >= MAX_SCREENSHOTS}>
                    <UploadSimple aria-hidden="true" size={15} />
                    上传真实截图
                    <input
                      type="file"
                      accept={SCREENSHOT_MIME_TYPES.join(',')}
                      multiple
                      onChange={(event) => void uploadScreenshot(event)}
                      disabled={busy || screenshots.length >= MAX_SCREENSHOTS}
                      data-testid="github-promo-screenshots-input"
                    />
                  </label>
                </div>
                {screenshots.length > 0 && (
                  <ul className="pa-gpromo-upload__list">
                    {screenshots.map((item, index) => (
                      <li key={`${item.assetId}-${index}`} className="pa-gpromo-upload__item">
                        <div className="pa-gpromo-upload__item-head">
                          <strong>{item.name}</strong>
                          <span className="pa-gpromo__badge" data-state="approved">真实截图</span>
                          <span className="pa-gpromo-upload__mono" title={item.assetId}>{shortHash(item.assetId)}</span>
                          <button
                            type="button"
                            className="pa-gpromo-upload__remove"
                            onClick={() => setScreenshots((current) => current.filter((_, i) => i !== index))}
                            disabled={busy}
                            aria-label={`移除截图 ${item.name}`}
                          >
                            <Trash aria-hidden="true" size={14} />移除
                          </button>
                        </div>
                        <div className="pa-vstudio__field-grid">
                          <label className="pa-vstudio__field">
                            <span>来源说明（可选）</span>
                            <input
                              type="text"
                              value={item.source}
                              maxLength={400}
                              onChange={(event) => updateScreenshot(index, 'source', event.target.value)}
                              placeholder="例如 工作台首页实拍（v0.5.3）"
                              disabled={busy}
                            />
                          </label>
                          <label className="pa-vstudio__field">
                            <span>画面说明（可选）</span>
                            <input
                              type="text"
                              value={item.caption}
                              maxLength={400}
                              onChange={(event) => updateScreenshot(index, 'caption', event.target.value)}
                              placeholder="例如 首页入口与工具导航"
                              disabled={busy}
                            />
                          </label>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="pa-gpromo-upload" aria-labelledby="pa-gpromo-recording-title">
                <div className="pa-gpromo-upload__head">
                  <div>
                    <h3 id="pa-gpromo-recording-title">真实录屏（可选，1 段）</h3>
                    <p>仅接受 MP4 / WebM / MOV 真实录屏；若只提供截图，宣传片会以静态截图分镜呈现。</p>
                  </div>
                  <label className="pa-gpromo-upload__btn" data-disabled={busy}>
                    <UploadSimple aria-hidden="true" size={15} />
                    {recording ? '更换真实录屏' : '上传真实录屏'}
                    <input
                      type="file"
                      accept={RECORDING_MIME_TYPES.join(',')}
                      onChange={(event) => void uploadRecording(event)}
                      disabled={busy}
                      data-testid="github-promo-recording-input"
                    />
                  </label>
                </div>
                {recording && (
                  <div className="pa-gpromo-upload__item">
                    <div className="pa-gpromo-upload__item-head">
                      <strong>{recording.name}</strong>
                      <span className="pa-gpromo__badge" data-state="approved">真实录屏</span>
                      <span className="pa-gpromo-upload__mono" title={recording.assetId}>{shortHash(recording.assetId)}</span>
                      <button
                        type="button"
                        className="pa-gpromo-upload__remove"
                        onClick={() => setRecording(null)}
                        disabled={busy}
                        aria-label={`移除录屏 ${recording.name}`}
                      >
                        <Trash aria-hidden="true" size={14} />移除
                      </button>
                    </div>
                    <div className="pa-vstudio__field-grid">
                      <label className="pa-vstudio__field">
                        <span>录屏来源（可选）</span>
                        <input
                          type="text"
                          value={recording.source}
                          maxLength={400}
                          onChange={(event) => setRecording((current) => (current ? { ...current, source: event.target.value } : current))}
                          placeholder="例如 本机实机操作录屏"
                          disabled={busy}
                        />
                      </label>
                      <label className="pa-vstudio__field">
                        <span>录屏说明（可选）</span>
                        <input
                          type="text"
                          value={recording.caption}
                          maxLength={400}
                          onChange={(event) => setRecording((current) => (current ? { ...current, caption: event.target.value } : current))}
                          placeholder="例如 从首页进入视频工坊"
                          disabled={busy}
                        />
                      </label>
                    </div>
                  </div>
                )}
              </section>

              <label className="pa-vstudio__field">
                <span>备注（可选）</span>
                <textarea
                  value={notes}
                  rows={2}
                  maxLength={2000}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="记录版本来源、素材授权或人工核对事项"
                  disabled={busy}
                />
              </label>

              {uploading && (
                <div className="pa-vstudio__inline-note" role="status">
                  <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" />
                  <span>正在上传真实素材到本地素材库…</span>
                </div>
              )}

              {error && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="github-promo-launcher-error">
                  <WarningCircle aria-hidden="true" size={19} />
                  <div>
                    <strong>无法导入 GitHub 宣传片</strong>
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
                导入只创建草稿并保存来源快照（README 行号、许可证、真实素材 SHA-256），不会自动渲染或扣费；渲染需在项目详情中明确确认方案。真实截图或录屏至少需要 1 项。
              </p>

              <div className="pa-vstudio__form-actions">
                <button type="button" className="pa-vstudio__btn" onClick={closeModal} disabled={busy}>取消</button>
                <button
                  type="submit"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={busy || pipelinesLoading || pipelines.length === 0}
                  data-testid="github-promo-launcher-submit"
                >
                  {submitting ? <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" /> : <Plus aria-hidden="true" size={17} />}
                  {submitting ? '正在创建草稿…' : '导入为宣传片草稿'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
