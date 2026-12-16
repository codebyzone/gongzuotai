import { FilmStrip, Plus, Trash, UploadSimple, X } from '@phosphor-icons/react'
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react'
import {
  HostError,
  importOpenMontageAnimationProject,
  uploadAsset,
  type OpenMontageAnimationActionInput,
  type OpenMontageAnimationCharacterInput,
  type OpenMontageAnimationPipeline,
  type OpenMontageAnimationSceneInput,
} from '../hostClient'
import type { ToastState } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const PLAYBOOK_OPTIONS: Record<OpenMontageAnimationPipeline, string[]> = {
  animation: ['flat-motion-graphics', 'anime-ghibli', 'clean-professional', 'minimalist-diagram'],
  'character-animation': ['flat-motion-graphics', 'clean-professional', 'minimalist-diagram'],
}
const CAMERA_OPTIONS = ['static', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'tilt_up', 'tilt_down'] as const
const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

type ActionDraft = {
  characterId: string
  action: string
  pose: string
  emotion: string
  atSec: string
  durationSec: string
}

type SceneDraft = {
  id: string
  title: string
  description: string
  startSec: string
  endSec: string
  camera: string
  dimension: '2d' | '3d'
  narrationText: string
  actions: ActionDraft[]
}

type CharacterDraft = {
  id: string
  role: string
  bodyType: string
  displayName: string
  palette: string
  requiredEmotions: string
  requiredActions: string
  referenceAssetId: string
  referenceName: string
}

function newScene(index: number): SceneDraft {
  const start = index * 3
  return {
    id: `shot-${String(index + 1).padStart(2, '0')}`,
    title: '',
    description: '',
    startSec: String(start),
    endSec: String(start + 3),
    camera: 'zoom_in',
    dimension: '2d',
    narrationText: '',
    actions: [],
  }
}

function newCharacter(index: number): CharacterDraft {
  return {
    id: index === 0 ? 'hero' : `friend-${index + 1}`,
    role: index === 0 ? '主角' : '伙伴',
    bodyType: index === 0 ? 'mouse' : 'bird',
    displayName: index === 0 ? '小主角' : '小伙伴',
    palette: '',
    requiredEmotions: 'neutral, happy, surprised',
    requiredActions: 'idle, wave, jump',
    referenceAssetId: '',
    referenceName: '',
  }
}

function parseNumber(value: string, label: string): number {
  const parsed = Number(value.trim())
  if (!value.trim() || !Number.isFinite(parsed)) throw new Error(`${label} 必须是有限数字`)
  return parsed
}

function splitList(value: string): string[] {
  return value.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean)
}

function isImageFile(file: File): boolean {
  if (file.type && (IMAGE_MIME_TYPES as readonly string[]).includes(file.type.toLowerCase())) return true
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  return ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)
}

export function AnimationLauncher({
  onImported,
  onToast,
}: {
  onImported: (projectId: string) => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}) {
  const [open, setOpen] = useState(false)
  const [pipeline, setPipeline] = useState<OpenMontageAnimationPipeline>('character-animation')
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [playbook, setPlaybook] = useState('flat-motion-graphics')
  const [aspectRatio, setAspectRatio] = useState('16:9')
  const [fps, setFps] = useState('24')
  const [scenes, setScenes] = useState<SceneDraft[]>([newScene(0)])
  const [characters, setCharacters] = useState<CharacterDraft[]>([newCharacter(0)])
  const [uploadingIndex, setUploadingIndex] = useState<number | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reuseProjectId, setReuseProjectId] = useState<string | null>(null)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const busy = submitting || uploadingIndex !== null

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

  const openModal = () => {
    setError(null)
    setReuseProjectId(null)
    setOpen(true)
  }

  const closeModal = () => {
    if (busy) return
    setOpen(false)
    triggerRef.current?.focus()
  }

  const selectPipeline = (next: OpenMontageAnimationPipeline) => {
    setPipeline(next)
    setPlaybook(PLAYBOOK_OPTIONS[next][0])
    setError(null)
    if (next === 'animation') {
      setScenes((current) => current.map((scene) => ({
        ...scene,
        dimension: '2d',
        actions: [],
      })))
    }
    if (next === 'character-animation' && characters.length === 0) {
      setCharacters([newCharacter(0)])
    }
  }

  const updateScene = (index: number, patch: Partial<SceneDraft>) => {
    setScenes((current) => current.map((scene, i) => (i === index ? { ...scene, ...patch } : scene)))
    setError(null)
  }

  const updateCharacter = (index: number, patch: Partial<CharacterDraft>) => {
    setCharacters((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)))
    setError(null)
  }

  const updateAction = (sceneIndex: number, actionIndex: number, patch: Partial<ActionDraft>) => {
    setScenes((current) => current.map((scene, i) => (
      i === sceneIndex
        ? { ...scene, actions: scene.actions.map((action, j) => (j === actionIndex ? { ...action, ...patch } : action)) }
        : scene
    )))
    setError(null)
  }

  const handleReferenceUpload = async (index: number, event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setError(null)
    setReuseProjectId(null)
    if (!isImageFile(file)) {
      setError(`「${file.name}」不是支持的参考图格式，请上传 PNG、JPEG、WebP 或 GIF 图片。`)
      return
    }
    setUploadingIndex(index)
    try {
      const asset = await uploadAsset(file)
      updateCharacter(index, { referenceAssetId: asset.id, referenceName: asset.name || file.name })
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : '上传角色参考图失败，请重试')
    } finally {
      setUploadingIndex(null)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError(null)
    setReuseProjectId(null)
    const parsedFps = Number(fps)
    if (!Number.isFinite(parsedFps) || parsedFps < 12 || parsedFps > 60) {
      setError('帧率 fps 必须是 12–60 之间的数字。')
      return
    }
    if (scenes.length === 0) {
      setError('至少需要 1 个镜头。')
      return
    }
    let normalizedScenes: OpenMontageAnimationSceneInput[]
    try {
      normalizedScenes = scenes.map((scene, index) => {
        if (!scene.title.trim()) throw new Error(`镜头 ${index + 1} 缺少标题。`)
        if (!scene.description.trim()) throw new Error(`镜头 ${index + 1} 缺少画面描述。`)
        const startSec = parseNumber(scene.startSec, `镜头 ${index + 1} 开始时间`)
        const endSec = parseNumber(scene.endSec, `镜头 ${index + 1} 结束时间`)
        if (startSec < 0) throw new Error(`镜头 ${index + 1} 开始时间不能小于 0。`)
        if (endSec <= startSec) throw new Error(`镜头 ${index + 1} 结束时间必须大于开始时间。`)
        const duration = endSec - startSec
        if (duration < 0.5 || duration > 30) throw new Error(`镜头 ${index + 1} 时长需在 0.5–30 秒之间。`)
        const actions: OpenMontageAnimationActionInput[] = []
        if (pipeline === 'character-animation') {
          scene.actions.forEach((action, actionIndex) => {
            if (!action.characterId.trim()) throw new Error(`镜头 ${index + 1} 动作 ${actionIndex + 1} 缺少角色。`)
            if (!action.action.trim()) throw new Error(`镜头 ${index + 1} 动作 ${actionIndex + 1} 缺少动作名称。`)
            const atSec = action.atSec.trim() ? parseNumber(action.atSec, `镜头 ${index + 1} 动作 ${actionIndex + 1} 开始时间`) : 0
            const durationSec = action.durationSec.trim()
              ? parseNumber(action.durationSec, `镜头 ${index + 1} 动作 ${actionIndex + 1} 持续时长`)
              : Math.min(1.2, duration)
            actions.push({
              characterId: action.characterId.trim().toLowerCase(),
              action: action.action.trim(),
              pose: action.pose.trim() || 'idle',
              emotion: action.emotion.trim() || 'neutral',
              atSec,
              durationSec,
            })
          })
        }
        return {
          id: scene.id.trim() || undefined,
          title: scene.title.trim(),
          description: scene.description.trim(),
          startSec,
          endSec,
          camera: { move: scene.camera, intensity: 1 },
          dimension: scene.dimension,
          narrationText: scene.narrationText.trim() || undefined,
          actions,
        }
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '镜头参数无效，请检查后重试。')
      return
    }
    let normalizedCharacters: OpenMontageAnimationCharacterInput[] | undefined
    if (pipeline === 'character-animation') {
      if (characters.length === 0) {
        setError('角色动画至少需要 1 个角色 spec。')
        return
      }
      normalizedCharacters = []
      for (let i = 0; i < characters.length; i += 1) {
        const character = characters[i]
        if (!character.id.trim()) {
          setError(`角色 ${i + 1} 缺少 id。`)
          return
        }
        if (!character.role.trim()) {
          setError(`角色 ${i + 1} 缺少 role。`)
          return
        }
        if (!character.bodyType.trim()) {
          setError(`角色 ${i + 1} 缺少 bodyType。`)
          return
        }
        const palette = splitList(character.palette)
        for (const color of palette) {
          if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
            setError(`角色 ${i + 1} 色板颜色必须是 #RRGGBB 格式。`)
            return
          }
        }
        normalizedCharacters.push({
          id: character.id.trim().toLowerCase(),
          role: character.role.trim(),
          bodyType: character.bodyType.trim(),
          displayName: character.displayName.trim() || undefined,
          palette: palette.length > 0 ? palette : undefined,
          requiredEmotions: splitList(character.requiredEmotions),
          requiredActions: splitList(character.requiredActions),
          referenceAssetId: character.referenceAssetId.trim() || undefined,
        })
      }
    }
    const payload = {
      pipeline,
      title: title.trim() || undefined,
      brief: brief.trim() || undefined,
      playbook,
      aspectRatio,
      fps: parsedFps,
      scenes: normalizedScenes,
      characters: normalizedCharacters,
    }
    const fingerprint = JSON.stringify(payload)
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    setSubmitting(true)
    try {
      const result = await importOpenMontageAnimationProject({
        ...payload,
        clientRequestId: requestRef.current.id,
      })
      const projectId = String(result.project.id ?? '')
      if (!projectId) throw new Error('导入成功但未返回项目 ID，请刷新列表查看。')
      requestRef.current = null
      setSubmitting(false)
      setOpen(false)
      onToast(`动画草稿已创建（${result.extraction.manifest.name} · ${result.extraction.scenes.length} 镜头 · 仅 2D · 零付费）`, 'success')
      onImported(projectId)
    } catch (cause) {
      setSubmitting(false)
      if (cause instanceof HostError && cause.code === 'IMPORT_VERSION_EXISTS') {
        const existingId = typeof cause.details?.existingProjectId === 'string' ? cause.details.existingProjectId : null
        setReuseProjectId(existingId)
        setError(existingId
          ? '相同的动画方案已经导入过，可直接打开已有草稿继续核对与渲染。'
          : '相同的动画方案已经导入过，请刷新项目列表查找已有草稿。')
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '导入动画项目失败，请检查输入后重试。')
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
        disabled={busy}
        data-testid="animation-launcher-button"
      >
        <FilmStrip aria-hidden="true" size={17} />动画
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
            className="pa-vstudio__modal pa-anim-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pa-anim-launcher-title"
            data-testid="animation-launcher-modal"
          >
            <header className="pa-vstudio__modal-head">
              <div>
                <span className="pa-vstudio__eyebrow">ANIMATION · 2D VECTOR</span>
                <h2 id="pa-anim-launcher-title">创建动画项目</h2>
              </div>
              <button
                type="button"
                className="pa-vstudio__icon-btn"
                aria-label="关闭动画导入"
                onClick={closeModal}
                disabled={busy}
              >
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            <form className="pa-vstudio__form" onSubmit={submit} noValidate>
              <p className="pa-vstudio__form-note">
                动态读取上游 animation / character-animation manifest，区分 2D 与 3D 实际能力：本机仅开放 2D 确定性矢量软件光栅化 + FFmpeg 渲染，3D 镜头会被明确拒绝而不是伪造。全程零付费、零远端、零网络。
              </p>
              {error && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="animation-error">
                  <span>{error}</span>
                  {reuseProjectId && (
                    <button type="button" className="pa-vstudio__btn" onClick={openReuse}>打开已有草稿</button>
                  )}
                </div>
              )}

              <div className="pa-vstudio__field-grid pa-anim__grid-3">
                <label className="pa-vstudio__field">
                  <span>动画流水线<em aria-hidden="true">*</em></span>
                  <select
                    value={pipeline}
                    onChange={(event) => selectPipeline(event.target.value as OpenMontageAnimationPipeline)}
                    data-testid="animation-pipeline-select"
                  >
                    <option value="character-animation">character-animation（角色动画）</option>
                    <option value="animation">animation（动态图形）</option>
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>风格 playbook<em aria-hidden="true">*</em></span>
                  <select value={playbook} onChange={(event) => setPlaybook(event.target.value)} data-testid="animation-playbook-select">
                    {PLAYBOOK_OPTIONS[pipeline].map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>画面比例</span>
                  <select value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value)} data-testid="animation-aspect-select">
                    <option value="16:9">16:9（1280×720）</option>
                    <option value="9:16">9:16（720×1280）</option>
                  </select>
                </label>
              </div>
              <div className="pa-vstudio__field-grid pa-anim__grid-2">
                <label className="pa-vstudio__field">
                  <span>项目标题</span>
                  <input
                    type="text"
                    value={title}
                    maxLength={200}
                    placeholder="例如：小老鼠的森林冒险"
                    onChange={(event) => setTitle(event.target.value)}
                    data-testid="animation-title-input"
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>帧率 fps</span>
                  <input
                    type="number"
                    min={12}
                    max={60}
                    value={fps}
                    onChange={(event) => setFps(event.target.value)}
                    data-testid="animation-fps-input"
                  />
                </label>
              </div>
              <label className="pa-vstudio__field">
                <span>创作简报</span>
                <textarea
                  value={brief}
                  rows={2}
                  maxLength={4000}
                  placeholder="描述故事或要表达的内容（可选）"
                  onChange={(event) => setBrief(event.target.value)}
                  data-testid="animation-brief-input"
                />
              </label>

              {pipeline === 'character-animation' && (
                <section className="pa-anim__section" aria-labelledby="pa-anim-characters-label">
                  <div className="pa-anim__section-head">
                    <h3 id="pa-anim-characters-label">角色 spec 与参考图（1–4 个）</h3>
                    <button
                      type="button"
                      className="pa-vstudio__btn"
                      disabled={characters.length >= 4}
                      onClick={() => setCharacters((current) => [...current, newCharacter(current.length)])}
                      data-testid="animation-add-character"
                    >
                      <Plus aria-hidden="true" size={15} />添加角色
                    </button>
                  </div>
                  {characters.map((character, index) => (
                    <div className="pa-anim__card" key={index} data-testid={`animation-character-${index}`}>
                      <div className="pa-anim__card-head">
                        <strong>角色 {index + 1}</strong>
                        <button
                          type="button"
                          className="pa-vstudio__btn"
                          disabled={characters.length <= 1}
                          onClick={() => setCharacters((current) => current.filter((_, i) => i !== index))}
                        >
                          <Trash aria-hidden="true" size={14} />移除
                        </button>
                      </div>
                      <div className="pa-vstudio__field-grid pa-anim__grid-4">
                        <label className="pa-vstudio__field">
                          <span>角色 id<em aria-hidden="true">*</em></span>
                          <input
                            type="text"
                            value={character.id}
                            onChange={(event) => updateCharacter(index, { id: event.target.value })}
                            data-testid={`animation-character-id-${index}`}
                          />
                        </label>
                        <label className="pa-vstudio__field">
                          <span>角色定位 role<em aria-hidden="true">*</em></span>
                          <input
                            type="text"
                            value={character.role}
                            onChange={(event) => updateCharacter(index, { role: event.target.value })}
                            data-testid={`animation-character-role-${index}`}
                          />
                        </label>
                        <label className="pa-vstudio__field">
                          <span>身形/物种 bodyType<em aria-hidden="true">*</em></span>
                          <input
                            type="text"
                            value={character.bodyType}
                            onChange={(event) => updateCharacter(index, { bodyType: event.target.value })}
                            data-testid={`animation-character-body-${index}`}
                          />
                        </label>
                        <label className="pa-vstudio__field">
                          <span>展示名</span>
                          <input
                            type="text"
                            value={character.displayName}
                            onChange={(event) => updateCharacter(index, { displayName: event.target.value })}
                          />
                        </label>
                      </div>
                      <div className="pa-vstudio__field-grid pa-anim__grid-2">
                        <label className="pa-vstudio__field">
                          <span>色板（逗号分隔 #RRGGBB，可留空用默认）</span>
                          <input
                            type="text"
                            value={character.palette}
                            placeholder="#f2a65a, #8c4a2f, #ffe8c2, #2f2a26"
                            onChange={(event) => updateCharacter(index, { palette: event.target.value })}
                          />
                        </label>
                        <label className="pa-vstudio__field">
                          <span>角色参考图（可选，PNG/JPEG/WebP/GIF，不上传则无参考）</span>
                          <div className="pa-anim__upload">
                            <label className="pa-vstudio__btn pa-anim__upload-btn">
                              <UploadSimple aria-hidden="true" size={15} />
                              {uploadingIndex === index ? '上传中…' : '选择参考图'}
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/gif"
                                disabled={busy}
                                onChange={(event) => void handleReferenceUpload(index, event)}
                                data-testid={`animation-character-reference-${index}`}
                              />
                            </label>
                            <span className="pa-anim__upload-name">
                              {character.referenceName ? `已关联：${character.referenceName}` : '未关联参考图'}
                            </span>
                            {character.referenceAssetId && (
                              <button
                                type="button"
                                className="pa-vstudio__btn"
                                onClick={() => updateCharacter(index, { referenceAssetId: '', referenceName: '' })}
                              >
                                清除
                              </button>
                            )}
                          </div>
                        </label>
                      </div>
                      <div className="pa-vstudio__field-grid pa-anim__grid-2">
                        <label className="pa-vstudio__field">
                          <span>所需表情（逗号分隔）</span>
                          <input
                            type="text"
                            value={character.requiredEmotions}
                            onChange={(event) => updateCharacter(index, { requiredEmotions: event.target.value })}
                          />
                        </label>
                        <label className="pa-vstudio__field">
                          <span>所需动作（逗号分隔）</span>
                          <input
                            type="text"
                            value={character.requiredActions}
                            onChange={(event) => updateCharacter(index, { requiredActions: event.target.value })}
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              <section className="pa-anim__section" aria-labelledby="pa-anim-scenes-label">
                <div className="pa-anim__section-head">
                  <h3 id="pa-anim-scenes-label">镜头（1–8 个，总时长不超过 120 秒）</h3>
                  <button
                    type="button"
                    className="pa-vstudio__btn"
                    disabled={scenes.length >= 8}
                    onClick={() => setScenes((current) => [...current, newScene(current.length)])}
                    data-testid="animation-add-scene"
                  >
                    <Plus aria-hidden="true" size={15} />添加镜头
                  </button>
                </div>
                {scenes.map((scene, index) => (
                  <div className="pa-anim__card" key={index} data-testid={`animation-scene-${index}`}>
                    <div className="pa-anim__card-head">
                      <strong>镜头 {index + 1}</strong>
                      <button
                        type="button"
                        className="pa-vstudio__btn"
                        disabled={scenes.length <= 1}
                        onClick={() => setScenes((current) => current.filter((_, i) => i !== index))}
                      >
                        <Trash aria-hidden="true" size={14} />移除
                      </button>
                    </div>
                    <div className="pa-vstudio__field-grid pa-anim__grid-2">
                      <label className="pa-vstudio__field">
                        <span>镜头标题<em aria-hidden="true">*</em></span>
                        <input
                          type="text"
                          value={scene.title}
                          placeholder="例如：小老鼠登场"
                          onChange={(event) => updateScene(index, { title: event.target.value })}
                          data-testid={`animation-scene-title-${index}`}
                        />
                      </label>
                      <label className="pa-vstudio__field">
                        <span>镜头 id</span>
                        <input
                          type="text"
                          value={scene.id}
                          onChange={(event) => updateScene(index, { id: event.target.value })}
                          data-testid={`animation-scene-id-${index}`}
                        />
                      </label>
                    </div>
                    <label className="pa-vstudio__field">
                      <span>画面描述<em aria-hidden="true">*</em></span>
                      <textarea
                        value={scene.description}
                        rows={2}
                        placeholder="描述镜头里发生的事"
                        onChange={(event) => updateScene(index, { description: event.target.value })}
                        data-testid={`animation-scene-description-${index}`}
                      />
                    </label>
                    <div className="pa-vstudio__field-grid pa-anim__grid-4">
                      <label className="pa-vstudio__field">
                        <span>开始秒<em aria-hidden="true">*</em></span>
                        <input
                          type="number"
                          step="0.1"
                          value={scene.startSec}
                          onChange={(event) => updateScene(index, { startSec: event.target.value })}
                          data-testid={`animation-scene-start-${index}`}
                        />
                      </label>
                      <label className="pa-vstudio__field">
                        <span>结束秒<em aria-hidden="true">*</em></span>
                        <input
                          type="number"
                          step="0.1"
                          value={scene.endSec}
                          onChange={(event) => updateScene(index, { endSec: event.target.value })}
                          data-testid={`animation-scene-end-${index}`}
                        />
                      </label>
                      <label className="pa-vstudio__field">
                        <span>镜头运动</span>
                        <select
                          value={scene.camera}
                          onChange={(event) => updateScene(index, { camera: event.target.value })}
                          data-testid={`animation-scene-camera-${index}`}
                        >
                          {CAMERA_OPTIONS.map((move) => <option key={move} value={move}>{move}</option>)}
                        </select>
                      </label>
                      <label className="pa-vstudio__field">
                        <span>维度（3D 未接入）</span>
                        <select
                          value={scene.dimension}
                          onChange={(event) => updateScene(index, { dimension: event.target.value as '2d' | '3d' })}
                          data-testid={`animation-scene-dimension-${index}`}
                        >
                          <option value="2d">2D（本机已开放）</option>
                          <option value="3d">3D（未接入，会拒绝）</option>
                        </select>
                      </label>
                    </div>
                    <label className="pa-vstudio__field">
                      <span>旁白/字幕文案（可选）</span>
                      <input
                        type="text"
                        value={scene.narrationText}
                        onChange={(event) => updateScene(index, { narrationText: event.target.value })}
                        data-testid={`animation-scene-narration-${index}`}
                      />
                    </label>
                    {pipeline === 'character-animation' && (
                      <div className="pa-anim__actions">
                        <div className="pa-anim__section-head">
                          <span className="pa-anim__actions-label">角色动作时间轴（留空则自动补 idle）</span>
                          <button
                            type="button"
                            className="pa-vstudio__btn"
                            disabled={characters.length === 0}
                            onClick={() => updateScene(index, {
                              actions: [
                                ...scene.actions,
                                {
                                  characterId: characters[0]?.id ?? 'hero',
                                  action: 'wave',
                                  pose: 'idle',
                                  emotion: 'happy',
                                  atSec: '0',
                                  durationSec: '1.2',
                                },
                              ],
                            })}
                            data-testid={`animation-add-action-${index}`}
                          >
                            <Plus aria-hidden="true" size={14} />添加动作
                          </button>
                        </div>
                        {scene.actions.map((action, actionIndex) => (
                          <div className="pa-vstudio__field-grid pa-anim__grid-6" key={actionIndex}>
                            <label className="pa-vstudio__field">
                              <span>角色</span>
                              <select
                                value={action.characterId}
                                onChange={(event) => updateAction(index, actionIndex, { characterId: event.target.value })}
                              >
                                {characters.map((character) => (
                                  <option key={character.id} value={character.id}>{character.id || '（未命名）'}</option>
                                ))}
                              </select>
                            </label>
                            <label className="pa-vstudio__field">
                              <span>动作</span>
                              <input
                                type="text"
                                value={action.action}
                                onChange={(event) => updateAction(index, actionIndex, { action: event.target.value })}
                              />
                            </label>
                            <label className="pa-vstudio__field">
                              <span>姿态</span>
                              <input
                                type="text"
                                value={action.pose}
                                onChange={(event) => updateAction(index, actionIndex, { pose: event.target.value })}
                              />
                            </label>
                            <label className="pa-vstudio__field">
                              <span>情绪</span>
                              <input
                                type="text"
                                value={action.emotion}
                                onChange={(event) => updateAction(index, actionIndex, { emotion: event.target.value })}
                              />
                            </label>
                            <label className="pa-vstudio__field">
                              <span>开始秒</span>
                              <input
                                type="number"
                                step="0.1"
                                value={action.atSec}
                                onChange={(event) => updateAction(index, actionIndex, { atSec: event.target.value })}
                              />
                            </label>
                            <div className="pa-anim__action-remove">
                              <label className="pa-vstudio__field">
                                <span>持续秒</span>
                                <input
                                  type="number"
                                  step="0.1"
                                  value={action.durationSec}
                                  onChange={(event) => updateAction(index, actionIndex, { durationSec: event.target.value })}
                                />
                              </label>
                              <button
                                type="button"
                                className="pa-vstudio__icon-btn"
                                aria-label={`移除动作 ${actionIndex + 1}`}
                                onClick={() => updateScene(index, { actions: scene.actions.filter((_, j) => j !== actionIndex) })}
                              >
                                <Trash aria-hidden="true" size={15} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </section>

              <footer className="pa-vstudio__modal-foot">
                <button type="button" className="pa-vstudio__btn" onClick={closeModal} disabled={busy}>取消</button>
                <button
                  type="submit"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={busy}
                  data-testid="animation-submit"
                >
                  {submitting ? '正在创建动画草稿…' : uploadingIndex !== null ? '正在上传参考图…' : '创建动画草稿'}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
