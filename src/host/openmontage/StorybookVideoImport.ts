import type { StorybookDetail, StorybookPageAudio, StorybookPageTranslation } from '../../shared/storybook/types'
import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import type {
  OpenMontageStorybookAudioRef,
  OpenMontageStorybookCharacter,
  OpenMontageStorybookExtraction,
  OpenMontageStorybookMotionSpec,
  OpenMontageStorybookPage,
  OpenMontageStorybookTranslationRef,
} from '../../shared/openmontage/storybookImport'
import { buildSpokenText } from '../storybook/StorybookNarrationService'

const MAX_SNAPSHOT_BODY_LENGTH = 200_000
const MAX_TITLE_LENGTH = 400
const MAX_SNAPSHOT_ASSETS = 100
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

export type StorybookVideoImportErrorCode =
  | 'STORYBOOK_PROJECT_NOT_FOUND'
  | 'STORYBOOK_PROJECT_NOT_READY'
  | 'STORYBOOK_PROJECT_INVALID'

export class StorybookVideoImportError extends Error {
  constructor(
    readonly code: StorybookVideoImportErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'StorybookVideoImportError'
  }
}

export interface StorybookImportAssetLookup {
  id: string
  name: string
  kind: string
  mimeType: string
  contentSha256: string | null
  sizeBytes: number
  deleted: boolean
  privateBookId: string | null
  privatePurpose: string | null
  readable: boolean
}

export interface BuildStorybookVideoImportOptions {
  lookupAsset?: (assetId: string) => StorybookImportAssetLookup | null
}

export interface StorybookVideoImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageStorybookExtraction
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
  return Math.max(2.5, Math.min(14, Math.round((chars / 4 + 0.9) * 10) / 10))
}

export function deterministicStorybookMotion(index: number): OpenMontageStorybookMotionSpec {
  switch (index % 4) {
    case 1:
      return { zoomFrom: 1.04, zoomTo: 1.12, panFromX: 0.5, panFromY: 0.5, panToX: 0.52, panToY: 0.49 }
    case 2:
      return { zoomFrom: 1.12, zoomTo: 1.04, panFromX: 0.52, panFromY: 0.48, panToX: 0.48, panToY: 0.5 }
    case 3:
      return { zoomFrom: 1.04, zoomTo: 1.1, panFromX: 0.49, panFromY: 0.52, panToX: 0.51, panToY: 0.48 }
    default:
      return { zoomFrom: 1.05, zoomTo: 1.12, panFromX: 0.5, panFromY: 0.48, panToX: 0.5, panToY: 0.5 }
  }
}

export function assertStorybookProjectReady(detail: StorybookDetail | null): StorybookDetail {
  if (!detail || !detail.book || detail.book.deletedAt) {
    throw new StorybookVideoImportError('STORYBOOK_PROJECT_NOT_FOUND', '童话书作品不存在或已删除，无法生成动画故事')
  }
  const pages = Array.isArray(detail.pages) ? detail.pages : []
  if (pages.length === 0) {
    throw new StorybookVideoImportError('STORYBOOK_PROJECT_NOT_READY', '童话书作品尚未生成故事页面，请先生成并确认故事分镜后再生成动画故事', {
      reason: 'missing_pages',
      revision: detail.book.revision,
    })
  }
  const running = pages.filter((page) => page.imageStatus === 'queued' || page.imageStatus === 'running')
  if (running.length > 0) {
    throw new StorybookVideoImportError('STORYBOOK_PROJECT_NOT_READY', '童话书仍有页面正在生成插图，请等待当前生成完成后再生成动画故事', {
      reason: 'still_running',
      runningPages: running.map((page) => page.pageNo),
    })
  }
  return detail
}

function resolvePrivateAsset(
  lookup: ((assetId: string) => StorybookImportAssetLookup | null) | undefined,
  bookId: string,
  assetId: string,
  expectedKind: string,
  expectedPurpose: string,
): { valid: boolean; asset: StorybookImportAssetLookup | null } {
  if (!lookup || !assetId) return { valid: false, asset: null }
  const asset = lookup(assetId)
  if (!asset) return { valid: false, asset: null }
  const valid = !asset.deleted
    && asset.readable
    && asset.privateBookId === bookId
    && asset.privatePurpose === expectedPurpose
    && asset.kind === expectedKind
  return { valid, asset }
}

function audioStateLabel(input: {
  record: StorybookPageAudio
  valid: boolean
  revisionMatches: boolean
}): OpenMontageStorybookAudioRef['state'] {
  const { record, valid, revisionMatches } = input
  if (valid) return 'available'
  if (!revisionMatches) return 'stale'
  if (!record.audioAssetId || record.status === 'idle' || record.status === 'cancelled') return 'missing'
  return 'unavailable'
}

export function buildStorybookVideoImport(
  detailInput: StorybookDetail | null,
  options: BuildStorybookVideoImportOptions = {},
): StorybookVideoImportBundle {
  const detail = assertStorybookProjectReady(detailInput)
  const book = detail.book
  const settings = book.settings
  const warnings: string[] = []
  const snapshotAssets: NonNullable<OpenMontageImportSourceInput['assets']> = []
  let snapshotAssetCount = 0
  let truncatedAssets = 0
  const seenRefs = new Set<string>()

  const addSnapshotAsset = (
    ref: string,
    assetId: string,
    kind: 'image' | 'audio',
    fallbackName: string,
    asset: StorybookImportAssetLookup,
  ): void => {
    if (seenRefs.has(ref)) return
    seenRefs.add(ref)
    if (snapshotAssetCount >= MAX_SNAPSHOT_ASSETS) {
      truncatedAssets += 1
      return
    }
    snapshotAssetCount += 1
    const mimeType = normalizeMime(asset.mimeType)
    const sha256 = normalizeSha(asset.contentSha256)
    snapshotAssets.push({
      ref,
      assetId,
      kind,
      name: normalizeAssetName(asset.name || '', fallbackName),
      ...(mimeType ? { mimeType } : {}),
      ...(sha256 ? { sha256 } : {}),
      ...(asset.sizeBytes >= 0 ? { sizeBytes: asset.sizeBytes } : {}),
      licenseStatus: 'not_declared',
    })
  }

  const pagesRaw = [...detail.pages].sort((a, b) => a.pageNo - b.pageNo)
  const bookTitle = printableTitle(book.title) || '未命名童话书'
  const bookSummary = printableText(settings.description) || bookTitle
  const protagonistName = printableText(settings.protagonistName) || '主角'
  const aspectRatio = settings.pageLayout === 'square' ? '1:1' : '4:5'

  const translations = Array.isArray(detail.translations) ? detail.translations : []
  const audioRecords = Array.isArray(detail.audio) ? detail.audio : []
  const findTranslation = (pageId: string): StorybookPageTranslation | null =>
    translations.find((item) => item.pageId === pageId && item.language === 'en-US') ?? null
  const findAudio = (pageId: string, language: 'zh-CN' | 'en-US'): StorybookPageAudio | null =>
    audioRecords.find((item) => item.pageId === pageId && item.language === language) ?? null

  const characterRef = resolvePrivateAsset(
    options.lookupAsset,
    book.id,
    printableText(detail.character?.referenceAssetId),
    'image',
    'reference',
  )

  let presentPages = 0
  let referenceImages = 0
  let existingZhPages = 0
  let existingEnPages = 0
  const pages: OpenMontageStorybookPage[] = []
  const bodySections: string[] = []
  const missingEnPages: number[] = []
  const missingPageImages: number[] = []

  for (let index = 0; index < pagesRaw.length; index += 1) {
    const page = pagesRaw[index]
    const pageNo = page.pageNo
    const title = printableTitle(page.title)
    const text = printableText(page.text)
    const visualBrief = printableText(page.visualBrief)
    const scene = printableText(page.scene)
    const composition = printableText(page.composition)
    const imageRef = `page-${pageNo}-image`
    const rawImageAssetId = printableText(page.imageAssetId)
    const imageResolved = rawImageAssetId
      ? resolvePrivateAsset(options.lookupAsset, book.id, rawImageAssetId, 'image', 'illustration')
      : { valid: false, asset: null }
    const imageState: 'present' | 'missing' = imageResolved.valid ? 'present' : 'missing'
    if (imageState === 'present') {
      presentPages += 1
      addSnapshotAsset(imageRef, rawImageAssetId, 'image', `${bookTitle}-第${pageNo}页`, imageResolved.asset!)
    } else {
      missingPageImages.push(pageNo)
      if (page.imageStatus === 'failed' || page.imageStatus === 'stale' || page.imageStatus === 'paused') {
        warnings.push(`第 ${pageNo} 页插图状态为 ${page.imageStatus}，渲染动画故事前需先补全该页画面。`)
      } else {
        warnings.push(`第 ${pageNo} 页缺少可用插图素材，渲染动画故事前需先补全该页画面。`)
      }
    }

    const translationRecord = findTranslation(page.id)
    let translation: OpenMontageStorybookTranslationRef
    if (!translationRecord) {
      translation = { state: 'missing', title: '', text: '', translationRevision: null, sourceTextRevision: null }
    } else {
      const trTitle = printableTitle(translationRecord.title)
      const trText = printableText(translationRecord.text)
      const revisionMatches = translationRecord.sourceTextRevision === page.textRevision
      const available = translationRecord.status === 'success' && revisionMatches && (trTitle.length > 0 || trText.length > 0)
      translation = {
        state: available ? 'available' : revisionMatches ? 'missing' : 'stale',
        title: trTitle,
        text: trText,
        translationRevision: Number.isInteger(translationRecord.translationRevision) ? translationRecord.translationRevision : null,
        sourceTextRevision: Number.isInteger(translationRecord.sourceTextRevision) ? translationRecord.sourceTextRevision : null,
      }
    }
    const translationAvailable = translation.state === 'available'
    if (!translationAvailable) {
      missingEnPages.push(pageNo)
      warnings.push(`第 ${pageNo} 页缺少与当前中文正文一致的英文翻译，英文或双语版本动画故事暂不可用该页。`)
    }

    const resolveAudio = (language: 'zh-CN' | 'en-US'): OpenMontageStorybookAudioRef | null => {
      const record = findAudio(page.id, language)
      if (!record) return null
      const expectedRevision = language === 'zh-CN' ? page.textRevision : translation.translationRevision
      const revisionMatches = expectedRevision !== null && record.sourceTextRevision === expectedRevision
      const rawAssetId = printableText(record.audioAssetId)
      const resolved = rawAssetId
        ? resolvePrivateAsset(options.lookupAsset, book.id, rawAssetId, 'file', 'audio')
        : { valid: false, asset: null }
      const valid = record.status === 'success' && revisionMatches && (language === 'zh-CN' || translationAvailable) && resolved.valid
      if (valid && rawAssetId) {
        addSnapshotAsset(`page-${pageNo}-audio-${language === 'zh-CN' ? 'zh' : 'en'}`, rawAssetId, 'audio', `${bookTitle}-第${pageNo}页配音-${language}`, resolved.asset!)
      }
      return {
        language,
        voiceKey: printableText(record.voiceKey),
        assetId: rawAssetId || null,
        durationMs: Number.isFinite(record.durationMs) && record.durationMs > 0 ? Math.round(record.durationMs) : null,
        sourceTextRevision: Number.isInteger(record.sourceTextRevision) ? record.sourceTextRevision : null,
        state: audioStateLabel({ record, valid, revisionMatches }),
      }
    }
    const zhAudio = resolveAudio('zh-CN')
    const enAudio = resolveAudio('en-US')
    if (zhAudio?.state === 'available') existingZhPages += 1
    if (enAudio?.state === 'available') existingEnPages += 1

    const narrationZh = buildSpokenText(title, text, 'zh-CN')
    const narrationEn = translationAvailable ? buildSpokenText(translation.title, translation.text, 'en-US') : null
    const zhDuration = zhAudio?.state === 'available' && zhAudio.durationMs && zhAudio.durationMs > 0
      ? roundDuration(zhAudio.durationMs / 1000)
      : null
    const durationSec = zhDuration ?? estimateDurationSec(narrationZh || narrationEn || bookTitle)

    pages.push({
      id: `page-${pageNo}`,
      order: index + 1,
      pageNo,
      pageType: printableText(page.pageType) || 'story',
      title,
      text,
      visualBrief,
      scene,
      composition,
      characterIds: Array.isArray(page.characterIds) ? page.characterIds.map((id) => printableText(id)).filter(Boolean) : [],
      characterNames: [],
      imageRef,
      imageAssetId: rawImageAssetId || null,
      imageState,
      imagePrivate: true,
      mimeType: imageState === 'present' ? normalizeMime(imageResolved.asset?.mimeType) : null,
      imageRevision: Number.isInteger(page.imageRevision) ? page.imageRevision : 0,
      textRevision: Number.isInteger(page.textRevision) ? page.textRevision : 0,
      translation,
      audio: { zh: zhAudio, en: enAudio },
      durationSec,
      narrationZh,
      narrationEn,
      motion: deterministicStorybookMotion(index),
    })

    const sectionLines = [
      `## 第 ${pageNo} 页${title ? ` · ${title}` : ''}`,
      ...(text ? [text] : []),
      ...(translationAvailable ? [`[EN] ${translation.title ? `${translation.title}. ` : ''}${translation.text}`] : []),
    ]
    bodySections.push(sectionLines.join('\n'))
  }

  if (pages.length === 0) {
    throw new StorybookVideoImportError('STORYBOOK_PROJECT_NOT_READY', '童话书没有可用故事页面，无法生成动画故事')
  }
  if (presentPages === 0) {
    throw new StorybookVideoImportError('STORYBOOK_PROJECT_NOT_READY', '童话书尚未生成任何可用插图，请先完成页面插图后再生成动画故事', {
      reason: 'no_page_images',
      pageCount: pages.length,
    })
  }
  if (missingPageImages.length > 0) {
    warnings.push(`共 ${pages.length} 页故事，其中 ${missingPageImages.length} 页缺少可用插图，渲染动画故事前需先补全。`)
  }
  if (existingZhPages === 0) {
    warnings.push('尚未生成现有中文配音，中文版本将在本地渲染时使用本机语音合成朗读故事。')
  }

  const characters: OpenMontageStorybookCharacter[] = []
  const bibleCharacters = Array.isArray(book.storyBible?.characters) ? book.storyBible!.characters : []
  const protagonistCharacter = bibleCharacters.find((character) => printableText(character.name) === protagonistName)
    ?? bibleCharacters[0]
    ?? null
  const addReferenceAsset = (characterId: string, characterName: string): void => {
    if (!characterRef.valid || !characterRef.asset) return
    const rawAssetId = printableText(detail.character?.referenceAssetId)
    if (!rawAssetId) return
    const ref = `character-${characterId}-reference`
    addSnapshotAsset(ref, rawAssetId, 'image', `${characterName}-角色参考图`, characterRef.asset)
    referenceImages += 1
  }

  if (bibleCharacters.length === 0) {
    const id = 'hero'
    const name = protagonistName
    const description = printableText(settings.description)
    const hasReference = Boolean(characterRef.valid)
    if (hasReference) addReferenceAsset(id, name)
    characters.push({
      id,
      name,
      description,
      referenceRef: hasReference ? `character-${id}-reference` : null,
      referenceAssetId: hasReference ? printableText(detail.character?.referenceAssetId) : null,
      referenceState: hasReference ? 'present' : 'none',
      private: true,
    })
  } else {
    for (const character of bibleCharacters) {
      const id = printableText(character.id) || 'hero'
      const name = printableText(character.name) || '角色'
      const isMain = protagonistCharacter !== null && character === protagonistCharacter
      const hasReference = isMain && Boolean(characterRef.valid)
      if (hasReference) addReferenceAsset(id, name)
      characters.push({
        id,
        name,
        description: printableText(character.appearance),
        referenceRef: hasReference ? `character-${id}-reference` : null,
        referenceAssetId: hasReference ? printableText(detail.character?.referenceAssetId) : null,
        referenceState: hasReference ? 'present' : 'none',
        private: true,
      })
    }
  }
  const characterNameById = new Map(characters.map((character) => [character.id, character.name]))
  for (const page of pages) {
    page.characterNames = page.characterIds.map((id) => characterNameById.get(id) ?? id)
  }
  if (detail.character?.referenceAssetId && !characterRef.valid) {
    warnings.push('角色参考图素材缺失或不可用，动画故事将仅使用页面插图；私有参考图默认不会外发。')
  }
  const hasReferenceRecord = Boolean(printableText(detail.character?.referenceAssetId))
  if (!hasReferenceRecord) {
    warnings.push('童话书未配置角色参考图，动画故事将沿用页面插图中已绘制的角色形象。')
  }

  const audioAssets = existingZhPages + existingEnPages
  const allPagesHaveEn = missingEnPages.length === 0
  const allPagesHaveZh = pages.every((page) => page.narrationZh.trim().length > 0)
  const languages = {
    zh: { available: allPagesHaveZh, pageCount: pages.filter((page) => page.narrationZh.trim().length > 0).length },
    en: { available: allPagesHaveEn, pageCount: pages.length - missingEnPages.length, missingPages: [...missingEnPages] },
    bilingual: { available: allPagesHaveEn && allPagesHaveZh, missingPages: [...missingEnPages] },
  }
  if (!languages.zh.available) {
    warnings.push('部分页面缺少中文标题与正文，中文版本可能只朗读可用页面文本。')
  }

  const bodyRaw = bodySections.join('\n\n')
  if (bodyRaw.length > MAX_SNAPSHOT_BODY_LENGTH) {
    throw new StorybookVideoImportError('STORYBOOK_PROJECT_INVALID', `童话书正文与翻译超过 ${MAX_SNAPSHOT_BODY_LENGTH} 字符的导入快照上限，请精简后再导入`)
  }
  if (truncatedAssets > 0) {
    warnings.push(`素材引用超过 ${MAX_SNAPSHOT_ASSETS} 个快照上限，已省略 ${truncatedAssets} 个私有素材引用。`)
  }

  const estimatedDurationSec = roundDuration(pages.reduce((sum, page) => sum + page.durationSec, 0))
  const revision = Math.max(1, Math.trunc(book.revision || 1))
  const settingsStyle = printableText(settings.style)
  const palette = Array.isArray(book.storyBible?.palette) ? book.storyBible!.palette.map((value) => printableText(value)).filter(Boolean) : []
  const continuityRules = Array.isArray(book.storyBible?.continuityRules) ? book.storyBible!.continuityRules.map((value) => printableText(value)).filter(Boolean) : []

  const extraction: OpenMontageStorybookExtraction = {
    version: '1.0',
    sourceProjectId: book.id,
    sourceTitle: bookTitle,
    sourceRevision: revision,
    bookTitle,
    bookSummary: bookSummary.slice(0, 4000),
    protagonistName,
    ageBand: printableText(settings.ageBand),
    aspectRatio,
    pageCount: pages.length,
    characterCount: characters.length,
    style: {
      style: printableText(book.storyBible?.style) || settingsStyle,
      palette: palette.join('、'),
      continuityRules: continuityRules.join('；'),
    },
    characters,
    pages,
    languages,
    audioSummary: { existingZhPages, existingEnPages },
    privateMaterial: {
      pageImages: presentPages,
      referenceImages,
      audioAssets,
      policy: 'local_only_by_default',
    },
    warnings,
    estimatedDurationSec,
    paidCalls: false,
  }

  const source: OpenMontageImportSourceInput = {
    type: 'storybook',
    id: book.id,
    revision,
    title: bookTitle,
    status: 'available',
    capturedAt: book.updatedAt || new Date().toISOString(),
    text: {
      title: bookTitle,
      summary: bookSummary.slice(0, 4000),
      body: bodyRaw,
      language: 'zh-CN',
    },
    assets: snapshotAssets,
    license: {
      licenseStatus: 'not_declared',
      usageNotes: '童话书页图、角色参考图与配音属于私有素材，再许可未在工坊中声明；默认仅本地渲染，导出或发送到远端前需确认授权，发布前需确认作品权利。',
    },
  }

  return { source, extraction }
}
