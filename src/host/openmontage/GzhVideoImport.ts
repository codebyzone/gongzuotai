import type { ArticleBlock, GzhArticleVersion, GzhFact, GzhProjectDetail, GzhSource } from '../../shared/gzh/types'
import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import type {
  OpenMontageGzhExtraction,
  OpenMontageGzhFactReference,
  OpenMontageGzhImageReference,
  OpenMontageGzhNarrationSegment,
  OpenMontageGzhSourceReference,
  OpenMontageGzhStoryboardScene,
} from '../../shared/openmontage/gzhImport'
import { normalizeResearchSources } from './ResearchBrief'

const MAX_IMPORT_BODY_LENGTH = 200_000
const MAX_IMPORT_SUMMARY_LENGTH = 4000
const MAX_IMPORT_TITLE_LENGTH = 400
const MIN_RESEARCH_SOURCES = 5
const MIN_RESEARCH_FACTS = 3
const MIN_RESEARCH_QUESTIONS = 3
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,127}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,127}$/
const EXTERNAL_URL_PATTERN = /^https?:\/\//i
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

export type GzhVideoImportErrorCode = 'GZH_PROJECT_NOT_FOUND' | 'GZH_ARTICLE_NOT_APPROVED' | 'GZH_ARTICLE_INVALID'

export class GzhVideoImportError extends Error {
  constructor(
    readonly code: GzhVideoImportErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'GzhVideoImportError'
  }
}

export interface GzhImportAssetLookup {
  id: string
  name: string
  mimeType: string
  contentSha256: string | null
  sizeBytes: number
  deleted: boolean
  private: boolean
}

export interface BuildGzhVideoImportOptions {
  lookupAsset?: (assetId: string) => GzhImportAssetLookup | null
}

export interface GzhVideoImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageGzhExtraction
  researchSources: Record<string, unknown>[]
}

interface DraftScene {
  title: string
  segments: OpenMontageGzhNarrationSegment[]
  imageRefs: string[]
}

interface ResearchSourceDraft {
  id: string
  title: string
  url: string
  sourceType: string
  reliability: string
  summary: string
  content: string
  gap: string
  uncertainty: string
  facts: Array<{ claim: string; credibility: string }>
  questions: string[]
}

export function assertApprovedGzhArticle(detail: GzhProjectDetail | null): GzhProjectDetail {
  if (!detail) {
    throw new GzhVideoImportError('GZH_PROJECT_NOT_FOUND', '公众号文章不存在或已删除，无法生成视频')
  }
  if (!detail.article) {
    throw new GzhVideoImportError('GZH_ARTICLE_NOT_APPROVED', '公众号文章尚未定稿，请先完成审核定稿再生成视频', {
      reason: 'missing_article',
      status: detail.status,
    })
  }
  if (detail.status !== 'ready') {
    throw new GzhVideoImportError('GZH_ARTICLE_NOT_APPROVED', '公众号文章尚未审核通过，请先定稿并确保状态为已就绪', {
      reason: 'not_ready',
      status: detail.status,
      currentRevision: detail.currentRevision,
    })
  }
  if (!detail.quality) {
    throw new GzhVideoImportError('GZH_ARTICLE_NOT_APPROVED', '公众号文章缺少质检报告，请先完成审核定稿再生成视频', {
      reason: 'missing_quality',
      status: detail.status,
      currentRevision: detail.currentRevision,
    })
  }
  if (detail.quality.passed !== true) {
    throw new GzhVideoImportError('GZH_ARTICLE_NOT_APPROVED', '公众号文章质检未通过，请先修复质检问题并重新审核定稿', {
      reason: 'quality_not_passed',
      status: detail.status,
      currentRevision: detail.currentRevision,
      hardFails: detail.quality.hardFails,
      warnings: detail.quality.warnings,
    })
  }
  return detail
}

export function buildGzhVideoImport(
  detail: GzhProjectDetail | null,
  options: BuildGzhVideoImportOptions = {},
): GzhVideoImportBundle {
  const approved = assertApprovedGzhArticle(detail)
  const article = approved.article as GzhArticleVersion
  const warnings: string[] = []

  const articleTitle = printableTitle(article.title) || printableTitle(approved.title)
  if (!articleTitle) {
    throw new GzhVideoImportError('GZH_ARTICLE_INVALID', '文章缺少可用标题，无法导入视频项目')
  }
  const blocks = Array.isArray(article.blocks) ? article.blocks : []
  const body = buildBodyText(article, blocks)
  if (!body) {
    throw new GzhVideoImportError('GZH_ARTICLE_INVALID', '文章正文为空，无法提取口播与分镜')
  }
  if (body.length > MAX_IMPORT_BODY_LENGTH) {
    throw new GzhVideoImportError('GZH_ARTICLE_INVALID', `文章正文超过 ${MAX_IMPORT_BODY_LENGTH} 字符的导入快照上限，请精简后再导入`)
  }

  const extractionImages = buildImages(approved, blocks, options.lookupAsset, warnings)
  const snapshotAssets: NonNullable<OpenMontageImportSourceInput['assets']> = extractionImages
    .filter((item) => item.assetState !== 'missing' || item.assetId !== null || item.externalUrl !== null)
    .filter((item) => item.name.trim().length > 0)
    .map((item) => ({
      ref: item.ref,
      ...(item.assetId !== null ? { assetId: item.assetId } : {}),
      kind: item.kind,
      name: item.name,
      ...(item.mimeType !== null ? { mimeType: item.mimeType } : {}),
      ...(item.sha256 !== null ? { sha256: item.sha256 } : {}),
      ...(item.sizeBytes !== null ? { sizeBytes: item.sizeBytes } : {}),
      licenseStatus: item.licenseStatus,
      ...(item.license !== null ? { license: item.license } : {}),
      ...(item.attribution !== null ? { attribution: item.attribution } : {}),
    }))
  if (snapshotAssets.length === 0) {
    warnings.push('文章没有可用的真实配图，已仅保留文字快照。')
  }

  const narration = buildNarration(blocks)
  if (narration.length === 0) {
    throw new GzhVideoImportError('GZH_ARTICLE_INVALID', '文章正文没有可提取的口播内容')
  }
  const storyboard = buildStoryboard(articleTitle, blocks, narration, extractionImages)
  const sources = approved.sources.map((source) => mapSource(source))
  const facts = buildFacts(approved.facts, sources, narration, storyboard, warnings)
  const estimatedDurationSec = roundDuration(narration.reduce((sum, item) => sum + item.estimatedDurationSec, 0))

  const research = buildResearchSources(approved, blocks, narration, facts, sources, warnings)
  const articleUpdatedAt = safeTimestamp(article.updatedAt) ?? safeTimestamp(approved.updatedAt) ?? new Date().toISOString()
  const summary = buildSummary(article, narration)
  const articleDigest = printableText(article.digest).slice(0, MAX_IMPORT_SUMMARY_LENGTH)
  const usageNotes = '公众号文章与配图的再许可未在工坊中声明；沿用原作品来源信息，发布前需确认授权。'

  const extraction: OpenMontageGzhExtraction = {
    version: '1.0',
    sourceProjectId: approved.id,
    sourceTitle: printableTitle(approved.title),
    sourceRevision: article.revision,
    articleTitle,
    articleDigest,
    articleAuthor: printableText(article.author),
    articleWordCount: article.wordCount,
    articleUpdatedAt,
    narration,
    storyboard,
    images: extractionImages,
    facts,
    sources,
    warnings,
    estimatedDurationSec,
    paidCalls: false,
  }

  const source: OpenMontageImportSourceInput = {
    type: 'gzh',
    id: approved.id,
    revision: article.revision,
    title: articleTitle.slice(0, MAX_IMPORT_TITLE_LENGTH),
    status: 'available',
    capturedAt: articleUpdatedAt,
    text: {
      title: articleTitle.slice(0, MAX_IMPORT_TITLE_LENGTH),
      summary,
      body,
      language: 'zh-CN',
    },
    assets: snapshotAssets,
    license: {
      licenseStatus: 'not_declared',
      usageNotes,
    },
  }

  return { source, extraction, researchSources: research }
}

function buildBodyText(article: GzhArticleVersion, blocks: ArticleBlock[]): string {
  const markdown = printableText(article.markdown).trim()
  if (markdown) return markdown
  const lines: string[] = []
  for (const block of blocks) {
    const text = blockText(block)
    if (!text) continue
    if (block.kind === 'h2' || block.kind === 'h3') {
      lines.push(`${block.kind === 'h2' ? '##' : '###'} ${text}`)
    } else {
      lines.push(text)
    }
  }
  return lines.join('\n\n').trim()
}

function buildSummary(article: GzhArticleVersion, narration: OpenMontageGzhNarrationSegment[]): string {
  const digest = printableText(article.digest).trim()
  if (digest) return digest.slice(0, MAX_IMPORT_SUMMARY_LENGTH)
  const first = narration[0]?.text ?? ''
  return first.slice(0, Math.min(200, MAX_IMPORT_SUMMARY_LENGTH))
}

function buildNarration(blocks: ArticleBlock[]): OpenMontageGzhNarrationSegment[] {
  let sectionTitle: string | null = null
  const segments: OpenMontageGzhNarrationSegment[] = []
  for (const block of blocks) {
    if (block.kind === 'h2' || block.kind === 'h3') {
      const heading = printableText(block.text).trim()
      if (heading) sectionTitle = heading
      continue
    }
    if (!isNarrationKind(block.kind)) continue
    const text = blockText(block)
    if (!text) continue
    const index = segments.length + 1
    segments.push({
      id: `seg-${index}`,
      order: index,
      sectionTitle,
      kind: block.kind,
      text,
      sourceBlockIds: [printableText(block.id) || `block-${index}`],
      estimatedDurationSec: estimateDurationSec(text),
    })
  }
  return segments
}

function buildStoryboard(
  articleTitle: string,
  blocks: ArticleBlock[],
  narration: OpenMontageGzhNarrationSegment[],
  images: OpenMontageGzhImageReference[],
): OpenMontageGzhStoryboardScene[] {
  const imagesByBlock = new Map<string, string[]>()
  const coverImages = images.filter((item) => item.role === 'cover').map((item) => item.ref)
  for (const image of images) {
    if (!image.blockId) continue
    const list = imagesByBlock.get(image.blockId) ?? []
    list.push(image.ref)
    imagesByBlock.set(image.blockId, list)
  }

  const drafts: DraftScene[] = []
  let current: DraftScene = { title: articleTitle, segments: [], imageRefs: [] }
  let narrationIndex = 0
  for (const block of blocks) {
    if (block.kind === 'h2' || block.kind === 'h3') {
      const heading = printableText(block.text).trim()
      if (!heading) continue
      if (current.segments.length > 0 || current.imageRefs.length > 0) {
        drafts.push(current)
      }
      current = { title: heading, segments: [], imageRefs: [] }
      continue
    }
    if (isNarrationKind(block.kind)) {
      const text = blockText(block)
      if (text) {
        const segment = narration[narrationIndex]
        narrationIndex += 1
        if (segment) current.segments.push(segment)
      }
      continue
    }
    if (block.kind === 'img') {
      const blockId = printableText(block.id)
      const refs = imagesByBlock.get(blockId) ?? []
      for (const ref of refs) {
        if (!current.imageRefs.includes(ref)) current.imageRefs.push(ref)
      }
    }
  }
  if (current.segments.length > 0 || current.imageRefs.length > 0) drafts.push(current)
  const coverRef = coverImages[0]
  if (coverRef) {
    const first = drafts[0]
    if (first) {
      if (!first.imageRefs.includes(coverRef)) first.imageRefs.unshift(coverRef)
    } else {
      drafts.push({ title: articleTitle, segments: [], imageRefs: [coverRef] })
    }
  }

  const storyboard: OpenMontageGzhStoryboardScene[] = []
  for (const draft of drafts) {
    if (draft.segments.length === 0 && draft.imageRefs.length === 0) continue
    const index = storyboard.length + 1
    storyboard.push({
      id: `scene-${index}`,
      order: index,
      sectionTitle: draft.title,
      narration: draft.segments.map((item) => item.text).join('\n'),
      segmentIds: draft.segments.map((item) => item.id),
      imageRefs: draft.imageRefs,
      factIds: [],
      estimatedDurationSec: roundDuration(draft.segments.reduce((sum, item) => sum + item.estimatedDurationSec, 0)),
    })
  }
  return storyboard
}

function buildImages(
  detail: GzhProjectDetail,
  blocks: ArticleBlock[],
  lookupAsset: BuildGzhVideoImportOptions['lookupAsset'],
  warnings: string[],
): OpenMontageGzhImageReference[] {
  const images: OpenMontageGzhImageReference[] = []
  const seenRefs = new Set<string>()
  let inlineCount = 0

  const addAssetImage = (
    ref: string,
    role: 'cover' | 'inline',
    blockId: string | null,
    assetIdRaw: string,
    alt: string,
    caption: string | null,
    externalUrl: string | null,
  ): OpenMontageGzhImageReference | null => {
    if (seenRefs.has(ref)) return null
    const assetId = printableText(assetIdRaw).slice(0, 200)
    if (!assetId) return null
    const looked = lookupAsset ? lookupAsset(assetId) : null
    if (looked?.private) {
      warnings.push(`${role === 'cover' ? '封面' : '配图'}引用了私有素材（${assetId}），未纳入导入快照。`)
      const image: OpenMontageGzhImageReference = {
        ref,
        role,
        blockId,
        assetId: null,
        kind: 'image',
        name: normalizeAssetName(looked.name, alt, caption, role, ref),
        alt,
        caption,
        mimeType: null,
        sha256: null,
        sizeBytes: null,
        externalUrl,
        assetState: externalUrl ? 'snapshot_only' : 'missing',
        licenseStatus: 'not_declared',
        license: null,
        attribution: null,
      }
      images.push(image)
      seenRefs.add(ref)
      return image
    }
    if (lookupAsset && !looked) {
      warnings.push(`${role === 'cover' ? '封面' : '配图'}素材引用缺失：${assetId}。`)
    }
    if (looked?.deleted) {
      warnings.push(`${role === 'cover' ? '封面' : '配图'}素材已软删除：${assetId}，快照保留原始引用信息。`)
    }
    const mimeType = normalizeMime(looked?.mimeType)
    const sha256 = normalizeSha(looked?.contentSha256)
    const sizeBytes = normalizeSize(looked?.sizeBytes)
    const image: OpenMontageGzhImageReference = {
      ref,
      role,
      blockId,
      assetId,
      kind: 'image',
      name: normalizeAssetName(looked?.name ?? '', alt, caption, role, ref),
      alt,
      caption,
      mimeType,
      sha256,
      sizeBytes,
      externalUrl,
      assetState: looked ? (looked.deleted ? 'missing' : 'present') : 'missing',
      licenseStatus: 'not_declared',
      license: null,
      attribution: null,
    }
    images.push(image)
    seenRefs.add(ref)
    return image
  }

  const coverAssetId = printableText(detail.coverAssetId).trim()
  if (coverAssetId) {
    addAssetImage('cover', 'cover', null, coverAssetId, '', null, null)
  } else {
    warnings.push('文章未设置封面素材，导入快照不包含封面引用。')
  }

  for (const block of blocks) {
    if (block.kind !== 'img') continue
    inlineCount += 1
    const ref = `inline-${inlineCount}`
    const blockId = printableText(block.id) || null
    const alt = printableText(block.alt).trim()
    const caption = block.caption === undefined || block.caption === null ? null : printableText(block.caption).trim() || null
    const externalUrl = block.src && EXTERNAL_URL_PATTERN.test(block.src.trim()) ? block.src.trim() : null
    const assetIdRaw = printableText(block.assetId).trim()
    if (assetIdRaw) {
      addAssetImage(ref, 'inline', blockId, assetIdRaw, alt, caption, externalUrl)
      continue
    }
    if (externalUrl) {
      const image: OpenMontageGzhImageReference = {
        ref,
        role: 'inline',
        blockId,
        assetId: null,
        kind: 'image',
        name: normalizeAssetName('', alt, caption, 'inline', ref),
        alt,
        caption,
        mimeType: null,
        sha256: null,
        sizeBytes: null,
        externalUrl,
        assetState: 'snapshot_only',
        licenseStatus: 'not_declared',
        license: null,
        attribution: null,
      }
      images.push(image)
      seenRefs.add(ref)
      continue
    }
    warnings.push(`第 ${inlineCount} 张配图缺少本地素材与外链地址，未纳入素材快照。`)
    images.push({
      ref,
      role: 'inline',
      blockId,
      assetId: null,
      kind: 'image',
      name: normalizeAssetName('', alt, caption, 'inline', ref),
      alt,
      caption,
      mimeType: null,
      sha256: null,
      sizeBytes: null,
      externalUrl: null,
      assetState: 'missing',
      licenseStatus: 'not_declared',
      license: null,
      attribution: null,
    })
    seenRefs.add(ref)
  }
  return images
}

function buildFacts(
  rawFacts: GzhFact[],
  sources: OpenMontageGzhSourceReference[],
  narration: OpenMontageGzhNarrationSegment[],
  storyboard: OpenMontageGzhStoryboardScene[],
  warnings: string[],
): OpenMontageGzhFactReference[] {
  const sourceById = new Map(sources.map((source) => [source.sourceId, source]))
  const facts: OpenMontageGzhFactReference[] = []
  for (const raw of rawFacts) {
    const claim = printableText(raw.claim).trim().slice(0, 500)
    if (!claim) continue
    const factId = printableText(raw.id).trim() || `fact-${facts.length + 1}`
    const sourceRefs = resolveFactSourceIds(raw.sourceIds, sources)
    const claimNormalized = normalizeComparable(claim)
    const clauses = claim
      .split(/[，,。；;：:]/)
      .map((part) => normalizeComparable(part))
      .filter((part) => part.length >= 4)
    const usedSegments = narration.filter((segment) => {
      const text = normalizeComparable(segment.text)
      if (!text || !claimNormalized) return false
      if (text.includes(claimNormalized)) return true
      return claimNormalized.length >= 8 && clauses.some((clause) => text.includes(clause))
    })
    const segmentIds = usedSegments.map((segment) => segment.id)
    const sceneIds = storyboard.filter((scene) => scene.segmentIds.some((id) => segmentIds.includes(id))).map((scene) => scene.id)
    const status = raw.status ?? 'unverified'
    const verified = status === 'verified'
    const refs = sourceRefs.filter((id) => sourceById.has(id))
    if (!verified) {
      warnings.push(`事实引用「${claim.slice(0, 32)}」状态为 ${status}，未作为已核实事实用于授权研究资料。`)
    }
    facts.push({
      factId,
      claim,
      status,
      verified,
      sourceIds: Array.isArray(raw.sourceIds) ? raw.sourceIds.filter((id) => typeof id === 'string') : [],
      sourceRefs: refs,
      usedInSegmentIds: segmentIds,
      sceneIds,
    })
  }
  for (const scene of storyboard) {
    scene.factIds = facts.filter((fact) => fact.sceneIds.includes(scene.id)).map((fact) => fact.factId)
  }
  return facts
}

function buildResearchSources(
  detail: GzhProjectDetail,
  blocks: ArticleBlock[],
  narration: OpenMontageGzhNarrationSegment[],
  facts: OpenMontageGzhFactReference[],
  sources: OpenMontageGzhSourceReference[],
  warnings: string[],
): Record<string, unknown>[] {
  const drafts = new Map<string, ResearchSourceDraft>()
  for (const [index, source] of detail.sources.entries()) {
    if (source.status !== 'retrieved') {
      warnings.push(`来源「${printableText(source.title) || source.url}」状态为 ${source.status}，未纳入授权离线研究资料。`)
      continue
    }
    const title = truncateText(printableText(source.title).trim() || printableText(source.siteName).trim() || source.url, 300)
    const excerpt = truncateText(printableText(source.excerpt).trim() || title, 4000)
    const candidate: ResearchSourceDraft = {
      id: `gzh-${printableText(source.id) || `source-${index + 1}`}`.slice(0, 100),
      title,
      url: source.url,
      sourceType: 'gzh_source',
      reliability: 'secondary',
      summary: excerpt,
      content: truncateText(printableText(source.excerpt).trim() || excerpt, 8000),
      gap: '公众号来源仅提供抓取摘要，未包含独立外部核验与反方观点，需人工审核确认。',
      uncertainty: '来源内容来自公众号文章引用的抓取资料，未经独立外部核验。',
      facts: [],
      questions: [],
    }
    try {
      normalizeResearchSources([candidate])
    } catch {
      warnings.push(`来源「${title}」的链接或信息不符合授权离线研究来源要求（需为公开 http/https 地址且字段合法），已跳过。`)
      continue
    }
    drafts.set(source.id, candidate)
  }

  const validSources = sources.filter((source) => drafts.has(source.sourceId))
  const draftList = validSources.map((source) => drafts.get(source.sourceId) as ResearchSourceDraft)

  const seenClaims = new Set<string>()
  for (const fact of facts) {
    if (!fact.verified) continue
    const claim = truncateText(fact.claim, 2000)
    const claimKey = normalizeComparable(claim)
    if (!claimKey || seenClaims.has(claimKey)) continue
    const targetId = fact.sourceRefs.find((id) => drafts.has(id))
    if (!targetId) {
      warnings.push(`已核实事实「${claim.slice(0, 32)}」缺少可用的已抓取公开来源，未纳入授权离线研究资料。`)
      continue
    }
    seenClaims.add(claimKey)
    const target = drafts.get(targetId) as ResearchSourceDraft
    if (target.facts.length < 50) target.facts.push({ claim, credibility: 'secondary_source' })
  }

  const seenQuestions = new Set<string>()
  const pushQuestion = (question: string, targetId: string | null): void => {
    const normalized = question.trim().slice(0, 500)
    const key = normalizeComparable(normalized)
    if (!key || seenQuestions.has(key)) return
    const target = (targetId ? drafts.get(targetId) : null) ?? draftList[0]
    if (!target || target.questions.length >= 50) return
    seenQuestions.add(key)
    target.questions.push(normalized)
  }
  const firstValidSourceId = validSources[0]?.sourceId ?? null
  for (const block of blocks) {
    if (block.kind !== 'h2' && block.kind !== 'h3') continue
    const heading = printableText(block.text).trim()
    if (!heading) continue
    pushQuestion(`关于「${truncateText(heading, 60)}」，原文有哪些核心要点？`, firstValidSourceId)
  }
  for (const fact of facts) {
    if (!fact.verified) continue
    const targetId = fact.sourceRefs.find((id) => drafts.has(id)) ?? null
    pushQuestion(`原文事实「${truncateText(fact.claim, 60)}」的依据是什么？`, targetId)
  }
  if (seenQuestions.size > 0 && draftList.length > 0) {
    warnings.push('授权离线研究问题由文章小标题与已核实事实派生，用于离线整理，并非真实用户调研结论。')
  }
  if (draftList.length === 0) {
    warnings.push('没有可用于授权离线研究的公开来源；视频生成的研究阶段可能被阻断。')
  }

  const researchFactCount = draftList.reduce((sum, item) => sum + item.facts.length, 0)
  const researchQuestionCount = draftList.reduce((sum, item) => sum + item.questions.length, 0)
  if (draftList.length < MIN_RESEARCH_SOURCES) {
    warnings.push(`可用于授权离线研究的公开来源不足 ${MIN_RESEARCH_SOURCES} 个（当前 ${draftList.length} 个）；草稿可正常导入，生成阶段可能被阻断。`)
  }
  if (researchFactCount < MIN_RESEARCH_FACTS) {
    warnings.push(`已核实且能关联公开来源的事实不足 ${MIN_RESEARCH_FACTS} 条（当前 ${researchFactCount} 条）；生成阶段可能被阻断。`)
  }
  if (researchQuestionCount < MIN_RESEARCH_QUESTIONS) {
    warnings.push(`可用于离线研究的派生问题不足 ${MIN_RESEARCH_QUESTIONS} 个（当前 ${researchQuestionCount} 个）；生成阶段可能被阻断。`)
  }

  try {
    return normalizeResearchSources(draftList) as unknown as Record<string, unknown>[]
  } catch {
    warnings.push('授权离线研究资料未能通过校验，已置空；可在视频项目中手动补充来源。')
    return []
  }
}

function mapSource(source: GzhSource): OpenMontageGzhSourceReference {
  return {
    sourceId: printableText(source.id),
    url: printableText(source.url),
    title: printableText(source.title),
    siteName: printableText(source.siteName),
    status: source.status,
    excerpt: printableText(source.excerpt),
    publishedAt: source.publishedAt ?? null,
    license: source.license ?? null,
    error: source.error ?? null,
    retrievedAt: source.retrievedAt ?? null,
  }
}

function resolveFactSourceIds(rawIds: unknown, sources: OpenMontageGzhSourceReference[]): string[] {
  if (!Array.isArray(rawIds)) return []
  const byId = new Map(sources.map((source) => [source.sourceId, source.sourceId]))
  const resolved: string[] = []
  for (const raw of rawIds) {
    if (typeof raw !== 'string') continue
    const token = raw.trim()
    if (!token) continue
    if (byId.has(token)) {
      if (!resolved.includes(token)) resolved.push(token)
      continue
    }
    const match = /^(?:来源|source|s)\s*[-_#:]?\s*(\d+)$/i.exec(token)
    if (match) {
      const index = Number(match[1]) - 1
      const source = sources[index]
      if (source && !resolved.includes(source.sourceId)) resolved.push(source.sourceId)
    }
  }
  return resolved
}

function isNarrationKind(kind: ArticleBlock['kind']): kind is 'p' | 'list' | 'quote' | 'callout' | 'table' {
  return kind === 'p' || kind === 'list' || kind === 'quote' || kind === 'callout' || kind === 'table'
}

function blockText(block: ArticleBlock): string {
  if (block.kind === 'list') {
    const items = Array.isArray(block.items)
      ? block.items.map((item) => printableText(item).trim()).filter(Boolean)
      : []
    if (items.length > 0) {
      const joined = items.join('；')
      return /[。！？!?；;]$/.test(joined) ? joined : `${joined}。`
    }
  }
  const text = printableText(block.text).trim()
  if (text) return text
  if (Array.isArray(block.items)) {
    return block.items.map((item) => printableText(item).trim()).filter(Boolean).join('；')
  }
  return ''
}

function estimateDurationSec(text: string): number {
  const chars = Array.from(text.replace(/\s+/g, '')).length
  return Math.max(2, Math.round((chars / 4) * 10) / 10)
}

function roundDuration(value: number): number {
  return Math.round(value * 10) / 10
}

function normalizeComparable(value: string): string {
  return value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function printableText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(CONTROL_CHAR_PATTERN, '')
}

function printableTitle(value: unknown): string {
  return printableText(value).replace(/\s+/g, ' ').trim()
}

function truncateText(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max)
}

function normalizeAssetName(assetName: string, alt: string, caption: string | null, role: 'cover' | 'inline', ref: string): string {
  const raw = printableTitle(assetName) || printableTitle(alt) || printableTitle(caption) || (role === 'cover' ? '封面素材' : `文章配图 ${ref}`)
  return raw.slice(0, MAX_IMPORT_TITLE_LENGTH)
}

function normalizeMime(value: string | undefined): string | null {
  if (typeof value !== 'string') return null
  const mime = value.trim().toLowerCase()
  return MIME_PATTERN.test(mime) ? mime : null
}

function normalizeSha(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const sha = value.trim().toLowerCase()
  return SHA256_PATTERN.test(sha) ? sha : null
}

function normalizeSize(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function safeTimestamp(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
}
