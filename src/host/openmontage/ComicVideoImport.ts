import type {
  ComicCharacter,
  ComicDialogue,
  ComicPanelRecord,
  ComicProjectRecord,
  ComicStoryboardPage,
} from '../../shared/comic/types'
import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import type {
  OpenMontageComicCharacterReference,
  OpenMontageComicDialogueLine,
  OpenMontageComicExtraction,
  OpenMontageComicMotionSpec,
  OpenMontageComicShot,
  OpenMontageComicStyleReference,
} from '../../shared/openmontage/comicImport'

const MAX_SNAPSHOT_BODY_LENGTH = 200_000
const MAX_TITLE_LENGTH = 400
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

export type ComicVideoImportErrorCode =
  | 'COMIC_PROJECT_NOT_FOUND'
  | 'COMIC_PROJECT_NOT_READY'
  | 'COMIC_PROJECT_INVALID'

export class ComicVideoImportError extends Error {
  constructor(
    readonly code: ComicVideoImportErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ComicVideoImportError'
  }
}

export interface ComicImportAssetLookup {
  id: string
  name: string
  mimeType: string
  contentSha256: string | null
  sizeBytes: number
  deleted: boolean
  private: boolean
}

export interface BuildComicVideoImportOptions {
  lookupAsset?: (assetId: string) => ComicImportAssetLookup | null
}

export interface ComicVideoImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageComicExtraction
}

function printableText(value: unknown): string {
  return typeof value === 'string' ? value.replace(CONTROL_CHAR_PATTERN, '').trim() : ''
}

function printableTitle(value: unknown): string {
  return printableText(value).slice(0, MAX_TITLE_LENGTH)
}

function roundDuration(value: number): number {
  return Math.round(value * 10) / 10
}

function normalizeAssetName(raw: string, fallback: string): string {
  const cleaned = printableText(raw).replace(/[\\/]+/g, '_').slice(0, 200)
  return cleaned || fallback
}

function normalizeMime(value: string | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim().toLowerCase()
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,127}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,127}$/.test(trimmed) ? trimmed : null
}

function normalizeSha(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim().toLowerCase()
  return /^[a-f0-9]{64}$/.test(trimmed) ? trimmed : null
}

function estimateDurationSec(text: string): number {
  const chars = Array.from(text.replace(/\s+/g, '')).length
  if (chars === 0) return 3
  return Math.max(2.5, Math.min(10, Math.round((chars / 4 + 0.7) * 10) / 10))
}

export function deterministicComicMotion(index: number): OpenMontageComicMotionSpec {
  switch (index % 4) {
    case 1:
      return { zoomFrom: 1.1, zoomTo: 1.03, panFromX: 0.52, panFromY: 0.49, panToX: 0.49, panToY: 0.5 }
    case 2:
      return { zoomFrom: 1.03, zoomTo: 1.1, panFromX: 0.48, panFromY: 0.5, panToX: 0.52, panToY: 0.5 }
    case 3:
      return { zoomFrom: 1.1, zoomTo: 1.04, panFromX: 0.5, panFromY: 0.52, panToX: 0.5, panToY: 0.48 }
    default:
      return { zoomFrom: 1.03, zoomTo: 1.11, panFromX: 0.5, panFromY: 0.5, panToX: 0.48, panToY: 0.49 }
  }
}

export function assertComicProjectReady(comic: ComicProjectRecord | null): ComicProjectRecord {
  if (!comic || comic.deletedAt) {
    throw new ComicVideoImportError('COMIC_PROJECT_NOT_FOUND', '漫画作品不存在或已删除，无法生成动态漫画')
  }
  if (!comic.storyboard || !Array.isArray(comic.storyboard.pages) || comic.storyboard.pages.length === 0) {
    throw new ComicVideoImportError('COMIC_PROJECT_NOT_READY', '漫画作品尚未完成分镜，请先生成并确认分镜后再生成动态漫画', {
      reason: 'missing_storyboard',
      status: comic.status,
      stage: comic.stage,
    })
  }
  if (comic.status === 'queued' || comic.status === 'running') {
    throw new ComicVideoImportError('COMIC_PROJECT_NOT_READY', '漫画作品仍在生成中，请等待当前生成完成后再生成动态漫画', {
      reason: 'still_running',
      status: comic.status,
      stage: comic.stage,
    })
  }
  if (comic.status === 'failed' || comic.status === 'cancelled') {
    throw new ComicVideoImportError('COMIC_PROJECT_NOT_READY', '漫画作品生成失败或已取消，请先修复并完成画面后再生成动态漫画', {
      reason: 'failed_or_cancelled',
      status: comic.status,
      stage: comic.stage,
    })
  }
  return comic
}

function resolvePanel(comic: ComicProjectRecord, page: ComicStoryboardPage): ComicPanelRecord | null {
  const index = Number.isInteger(page.index) ? page.index : 0
  return comic.panels.find((panel) => panel.panelIndex === index) ?? null
}

function resolveSpeakers(
  dialogues: ComicDialogue[] | undefined,
  characters: ComicCharacter[],
): OpenMontageComicDialogueLine[] {
  const nameById = new Map(characters.map((character) => [character.id, printableText(character.name) || '角色']))
  const lines: OpenMontageComicDialogueLine[] = []
  for (const dialogue of Array.isArray(dialogues) ? dialogues : []) {
    const text = printableText(dialogue?.text)
    if (!text) continue
    const speakerId = printableText(dialogue.speakerId) || 'narrator'
    lines.push({
      speakerId,
      speakerName: nameById.get(speakerId) ?? (speakerId === 'narrator' ? '旁白' : '角色'),
      text,
    })
  }
  return lines
}

export function buildComicVideoImport(
  comicInput: ComicProjectRecord | null,
  options: BuildComicVideoImportOptions = {},
): ComicVideoImportBundle {
  const comic = assertComicProjectReady(comicInput)
  const storyboard = comic.storyboard!
  const warnings: string[] = []
  const charactersSource = Array.isArray(storyboard.characters) ? storyboard.characters : []
  const comicTitle = printableTitle(storyboard.title) || printableTitle(comic.title)
  if (!comicTitle) {
    throw new ComicVideoImportError('COMIC_PROJECT_INVALID', '漫画作品缺少可用标题，无法导入视频项目')
  }
  const comicDescription = printableText(storyboard.description) || printableText(comic.description)
  const revision = Math.max(1, Math.trunc(comic.version || 1))

  const snapshotAssets: NonNullable<OpenMontageImportSourceInput['assets']> = []
  const seenAssetRef = new Set<string>()
  const presentAssetRefs = new Set<string>()
  const addSnapshotAsset = (
    ref: string,
    assetId: string,
    fallbackName: string,
  ): { assetId: string; state: 'present' | 'missing'; mimeType: string | null } => {
    if (seenAssetRef.has(ref)) {
      const existing = snapshotAssets.find((item) => item.ref === ref)
      const id = existing?.assetId ?? assetId
      return { assetId: id, state: presentAssetRefs.has(ref) ? 'present' : 'missing', mimeType: existing?.mimeType ?? null }
    }
    seenAssetRef.add(ref)
    const looked = options.lookupAsset ? options.lookupAsset(assetId) : null
    if (looked?.private) {
      warnings.push(`${ref} 引用了私有素材（${assetId}），未纳入导入快照。`)
      return { assetId, state: 'missing', mimeType: null }
    }
    if (options.lookupAsset && !looked) {
      warnings.push(`${ref} 素材引用缺失：${assetId}。`)
    }
    if (looked?.deleted) {
      warnings.push(`${ref} 素材已软删除：${assetId}，快照保留原始引用信息。`)
    }
    const mimeType = normalizeMime(looked?.mimeType)
    const sha256 = normalizeSha(looked?.contentSha256)
    const sizeBytes = looked && looked.sizeBytes >= 0 ? looked.sizeBytes : null
    const present = Boolean(looked && !looked.deleted)
    if (present) presentAssetRefs.add(ref)
    snapshotAssets.push({
      ref,
      assetId,
      kind: 'image',
      name: normalizeAssetName(looked?.name ?? '', fallbackName),
      ...(mimeType ? { mimeType } : {}),
      ...(sha256 ? { sha256 } : {}),
      ...(sizeBytes !== null ? { sizeBytes } : {}),
      licenseStatus: 'not_declared',
    })
    return { assetId, state: present ? 'present' : 'missing', mimeType }
  }

  const characters: OpenMontageComicCharacterReference[] = []
  for (const character of charactersSource) {
    const id = printableText(character.id)
    const name = printableText(character.name) || '角色'
    if (!id) continue
    const refs: string[] = []
    const refAssetIds: string[] = []
    const assetIds = Array.isArray(character.referenceAssetIds) ? character.referenceAssetIds : []
    assetIds.forEach((rawAssetId, index) => {
      const assetId = printableText(rawAssetId)
      if (!assetId) return
      const ref = `character-${id}-ref-${index + 1}`
      const resolved = addSnapshotAsset(ref, assetId, `${name}-角色参考-${index + 1}`)
      if (resolved.state === 'present') {
        refs.push(ref)
        refAssetIds.push(assetId)
      } else {
        refs.push(ref)
        refAssetIds.push(assetId)
      }
    })
    const presentCount = refs.filter((ref) => presentAssetRefs.has(ref)).length
    const allPresent = presentCount === refs.length && refs.length > 0
    characters.push({
      id,
      name,
      description: printableText(character.description),
      referenceRefs: refs,
      referenceAssetIds: refAssetIds,
      referenceState: refs.length === 0 ? 'none' : allPresent ? 'present' : 'missing',
    })
    if (refs.length === 0) {
      warnings.push(`角色「${name}」未配置参考图，动态漫画将沿用漫画页面中已绘制的角色形象。`)
    }
  }

  const styleSource = comic.styleSnapshot
  const style: OpenMontageComicStyleReference = {
    id: printableText(styleSource?.id),
    name: printableText(styleSource?.name) || '未命名画风',
    category: printableText(styleSource?.category),
    description: printableText(styleSource?.description),
    colors: printableText(styleSource?.colors),
    lines: printableText(styleSource?.lines),
    characterProportion: printableText(styleSource?.characterProportion),
    positivePrompt: printableText(styleSource?.prompts?.positive).slice(0, 2000),
    negativePrompt: printableText(styleSource?.prompts?.negative).slice(0, 2000),
  }
  if (!style.id && !style.positivePrompt) {
    warnings.push('漫画作品缺少画风快照，动态漫画将仅使用页面图片与对白。')
  }

  const pages = [...storyboard.pages].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
  const shots: OpenMontageComicShot[] = []
  const bodySections: string[] = []
  let dialogueCount = 0
  let presentPanels = 0

  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index]
    const panelIndex = Number.isInteger(page.index) ? page.index : index + 1
    const panel = resolvePanel(comic, page)
    const scene = printableText(panel?.scene) || printableText(page.scene)
    const caption = printableText(panel?.caption) || printableText(page.caption)
    const rawDialogues = panel && panel.dialogues.length > 0 ? panel.dialogues : page.dialogues
    const dialogues = resolveSpeakers(rawDialogues, charactersSource)
    dialogueCount += dialogues.length
    const characterIds = (panel && panel.characterIds.length > 0 ? panel.characterIds : page.characterIds) ?? []
    const characterNames = characterIds.map((id) => {
      const found = charactersSource.find((character) => character.id === id)
      return printableText(found?.name) || id
    })
    const imageAssetId = printableText(panel?.composedAssetId) || printableText(panel?.rawAssetId)
    const imageRef = `panel-${panelIndex}`
    let assetId: string | null = null
    let imageState: 'present' | 'missing' = 'missing'
    let mimeType: string | null = null
    if (imageAssetId) {
      const resolved = addSnapshotAsset(imageRef, imageAssetId, `${comicTitle}-第${panelIndex}页`)
      assetId = resolved.assetId
      imageState = resolved.state
      mimeType = resolved.mimeType
    } else {
      warnings.push(`第 ${panelIndex} 页缺少已生成的漫画画面，导入后需先补全画面再渲染动态漫画。`)
    }
    if (imageState === 'present') presentPanels += 1
    else if (imageAssetId) warnings.push(`第 ${panelIndex} 页漫画画面素材不可用（${imageAssetId}），渲染前需恢复素材。`)

    const narrationText = dialogues.length > 0
      ? dialogues.map((line) => line.text).join('\n')
      : (caption || scene || comicTitle)
    const durationSec = estimateDurationSec(narrationText)
    shots.push({
      id: `shot-${panelIndex}`,
      order: shots.length + 1,
      panelIndex,
      scene,
      caption,
      dialogues,
      imageRef,
      assetId,
      imageState,
      mimeType,
      characterIds: [...characterIds],
      characterNames,
      durationSec,
      narrationText,
      motion: deterministicComicMotion(index),
    })

    const sectionLines = [
      `## 第 ${panelIndex} 页${scene ? ` · ${scene}` : ''}`,
      ...(caption ? [caption] : []),
      ...dialogues.map((line) => `${line.speakerName}：${line.text}`),
    ]
    bodySections.push(sectionLines.join('\n'))
  }

  if (shots.length === 0) {
    throw new ComicVideoImportError('COMIC_PROJECT_NOT_READY', '漫画作品分镜没有可用页面，无法生成动态漫画')
  }
  if (presentPanels === 0) {
    throw new ComicVideoImportError('COMIC_PROJECT_NOT_READY', '漫画作品尚未生成任何可用漫画画面，请先完成画面绘制后再生成动态漫画', {
      reason: 'no_panel_images',
      pageCount: pages.length,
    })
  }
  if (presentPanels < shots.length) {
    warnings.push(`共 ${shots.length} 页分镜，其中 ${shots.length - presentPanels} 页缺少可用画面，渲染动态漫画前需先补全。`)
  }

  const bodyRaw = bodySections.join('\n\n')
  if (bodyRaw.length > MAX_SNAPSHOT_BODY_LENGTH) {
    throw new ComicVideoImportError('COMIC_PROJECT_INVALID', `漫画对白与旁白超过 ${MAX_SNAPSHOT_BODY_LENGTH} 字符的导入快照上限，请精简后再导入`)
  }
  const summary = comicDescription || shots[0]?.scene || comicTitle
  const estimatedDurationSec = roundDuration(shots.reduce((sum, shot) => sum + shot.durationSec, 0))

  const extraction: OpenMontageComicExtraction = {
    version: '1.0',
    sourceProjectId: comic.id,
    sourceTitle: printableTitle(comic.title),
    sourceRevision: revision,
    comicTitle,
    comicDescription,
    aspectRatio: printableText(comic.settings?.aspectRatio) || '3:4',
    pageCount: shots.length,
    characters,
    style,
    shots,
    warnings,
    dialogueCount,
    estimatedDurationSec,
    paidCalls: false,
  }

  const source: OpenMontageImportSourceInput = {
    type: 'comic',
    id: comic.id,
    revision,
    title: comicTitle,
    status: 'available',
    capturedAt: printableText(comic.updatedAt) || new Date().toISOString(),
    text: {
      title: comicTitle,
      summary: summary.slice(0, 4000),
      body: bodyRaw,
      language: 'zh-CN',
    },
    assets: snapshotAssets,
    license: {
      licenseStatus: 'not_declared',
      usageNotes: '漫画作品的角色参考、画风与页面图片的再许可未在工坊中声明；沿用原作品来源信息，发布前需确认授权。',
    },
  }

  return { source, extraction }
}
