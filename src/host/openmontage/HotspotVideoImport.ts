import type { HotFavorite, HotSource, RadarTopic } from '../../shared/hotspot/types'
import { HOT_PLATFORM_LABELS } from '../../shared/hotspot/types'
import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import type {
  OpenMontageHotspotExtraction,
  OpenMontageHotspotFact,
  OpenMontageHotspotFactSummary,
  OpenMontageHotspotNarrationSegment,
  OpenMontageHotspotSource,
  OpenMontageHotspotStoryboardShot,
} from '../../shared/openmontage/hotspotImport'
import { sanitizeUrl } from '../redfox/normalize'
import { normalizeResearchSources } from './ResearchBrief'

const MAX_TITLE_LENGTH = 400
const MAX_SOURCE_TITLE_LENGTH = 300
const MAX_TEXT_LENGTH = 20_000
const MIN_RESEARCH_SOURCES = 5
const MIN_RESEARCH_FACTS = 3
const MIN_RESEARCH_QUESTIONS = 3
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

export type HotspotVideoImportErrorCode =
  | 'HOTSPOT_TOPIC_INVALID'
  | 'HOTSPOT_TOPIC_NOT_FOUND'
  | 'HOTSPOT_IMPORT_NOT_FOUND'
  | 'HOTSPOT_APPROVAL_REQUIRED'
  | 'HOTSPOT_APPROVAL_INVALID'
  | 'HOTSPOT_SERVICE_UNAVAILABLE'

export class HotspotVideoImportError extends Error {
  constructor(
    readonly code: HotspotVideoImportErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'HotspotVideoImportError'
  }
}

export interface CachedHotspotSnapshot {
  topic: RadarTopic
  origin: 'favorite' | 'cache'
  favorite: HotFavorite | null
}

export interface HotspotVideoImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageHotspotExtraction
  researchSources: Record<string, unknown>[]
}

function printableText(value: unknown): string {
  return typeof value === 'string' ? value.replace(CONTROL_CHAR_PATTERN, '') : ''
}

function printableTitle(value: unknown, max = MAX_TITLE_LENGTH): string {
  return printableText(value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function safeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
}

function platformLabel(platform: string): string {
  return HOT_PLATFORM_LABELS[platform as keyof typeof HOT_PLATFORM_LABELS] ?? platform
}

function roundDuration(value: number): number {
  return Math.round(value * 10) / 10
}

function durationForText(text: string): number {
  const chars = Array.from(text.replace(/\s+/g, '')).length
  return Math.max(2, Math.min(12, roundDuration(chars / 4)))
}

function safeRank(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

function safeHeat(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.round(value))
  if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 64)
  return null
}

function buildSource(source: HotSource, index: number, fetchedAt: string, warnings: string[]): OpenMontageHotspotSource {
  const platform = printableTitle(source.platform, 40) || 'unknown'
  const label = platformLabel(platform)
  const title = printableTitle(source.title, MAX_SOURCE_TITLE_LENGTH) || `来源 ${index + 1}`
  const safeUrl = sanitizeUrl(source.url) ?? null
  const linkState = safeUrl ? 'link_available' : 'link_missing'
  const verification = safeUrl ? 'needs_review' : 'unverified'
  const notes: string[] = []
  if (!safeUrl) {
    notes.push('快照中没有可访问的 http/https 原始链接，来源与事实待核实。')
    warnings.push(`来源「${title.slice(0, 32)}」缺少可访问的原始链接，已标记为待核实。`)
  } else {
    notes.push('原始链接来自本地缓存快照，需人工打开核对内容与表述。')
  }
  notes.push(`榜单记录时间为 ${fetchedAt}，排名与热度仅为上游榜单相对参考。`)
  return {
    sourceId: printableTitle(source.id, 120) || `hotspot-source-${index + 1}`,
    platform,
    platformLabel: label,
    title,
    url: safeUrl,
    rank: safeRank(source.rank),
    rankKind: printableTitle(source.rankKind, 32) || null,
    heat: safeHeat(source.heat),
    heatKind: printableTitle(source.heatKind, 32) || null,
    firstRankAt: safeTimestamp(source.firstRankAt),
    latestRankAt: safeTimestamp(source.latestRankAt),
    linkState,
    verification,
    notes,
  }
}

function buildFacts(
  topicTitle: string,
  order: number,
  platforms: string[],
  fetchedAt: string,
  origin: 'favorite' | 'cache',
  sources: OpenMontageHotspotSource[],
): { facts: OpenMontageHotspotFact[]; summary: OpenMontageHotspotFactSummary } {
  const facts: OpenMontageHotspotFact[] = []
  const platformText = platforms.map(platformLabel).join('、') || '未知平台'
  const snapshotBasis = `${origin === 'favorite' ? '已收藏热点快照' : '本地 RedFox 缓存快照'}，抓取时间 ${fetchedAt}`
  const allSourceIds = sources.map((source) => source.sourceId)

  facts.push({
    factId: 'fact-snapshot-order',
    statement: `截至缓存时间，该热点在聚合榜单中位列第 ${order} 名，覆盖平台：${platformText}。`,
    status: 'snapshot_record',
    basis: snapshotBasis,
    sourceIds: allSourceIds,
    note: '仅为上游缓存榜单记录，不等同于全网绝对热度或独立事实核实。',
  })

  sources.forEach((source, index) => {
    const rank = source.rank !== null ? `位列第 ${source.rank} 名` : '排名未记录'
    const heat = source.heat ? `，热度值 ${source.heat}` : ''
    facts.push({
      factId: `fact-source-${index + 1}-rank`,
      statement: `来源「${source.title.slice(0, 80)}」（${source.platformLabel}）在榜单记录中${rank}${heat}。`,
      status: 'snapshot_record',
      basis: `${snapshotBasis}，来源 ID ${source.sourceId}`,
      sourceIds: [source.sourceId],
      note: '榜单排名与热度为上游返回记录，未抓取原文正文。',
    })
  })

  const linkedSources = sources.filter((source) => source.linkState === 'link_available')
  if (linkedSources.length > 0) {
    facts.push({
      factId: 'fact-source-links',
      statement: `有 ${linkedSources.length} 条原始来源链接可供人工核对。`,
      status: 'needs_review',
      basis: '链接来自本地缓存快照，尚未在此步骤访问或核实。',
      sourceIds: linkedSources.map((source) => source.sourceId),
      note: '请人工打开原始链接核对事件经过、时间与数字。',
    })
  } else {
    facts.push({
      factId: 'fact-source-links',
      statement: '快照中缺少可打开核对的原始来源链接。',
      status: 'unverified',
      basis: '缓存快照仅包含标题与榜单字段。',
      sourceIds: [],
      note: '无法直接追溯原文，请补充原始来源后再批准生成。',
    })
  }

  const titleStatus: OpenMontageHotspotFact['status'] = linkedSources.length > 0 ? 'needs_review' : 'unverified'
  facts.push({
    factId: 'fact-topic-claim',
    statement: `标题「${topicTitle}」所述事件或话题尚未经过独立事实核实。`,
    status: titleStatus,
    basis: linkedSources.length > 0 ? '存在可核对来源链接，但未打开验证内容。' : '没有原始来源链接可供追溯。',
    sourceIds: linkedSources.map((source) => source.sourceId),
    note: linkedSources.length > 0
      ? '请在生成前人工核对标题表述是否与原始来源一致。'
      : '无来源时按“待核实”处理，生成前必须补充来源并人工确认。',
  })

  const summary: OpenMontageHotspotFactSummary = {
    total: facts.length,
    snapshotRecord: facts.filter((fact) => fact.status === 'snapshot_record').length,
    needsReview: facts.filter((fact) => fact.status === 'needs_review').length,
    unverified: facts.filter((fact) => fact.status === 'unverified').length,
  }
  return { facts, summary }
}

function buildResearchSources(
  sources: OpenMontageHotspotSource[],
  facts: OpenMontageHotspotFact[],
  topicTitle: string,
  fetchedAt: string,
  warnings: string[],
): Record<string, unknown>[] {
  const drafts: Record<string, unknown>[] = []
  const seenUrls = new Set<string>()
  for (const source of sources) {
    if (source.linkState !== 'link_available' || !source.url || seenUrls.has(source.url)) continue
    seenUrls.add(source.url)
    const relatedFacts = facts
      .filter((fact) => fact.status === 'snapshot_record' && fact.sourceIds.includes(source.sourceId))
      .map((fact) => ({
        claim: fact.statement.slice(0, 300),
        credibility: 'secondary_source' as const,
      }))
    drafts.push({
      id: `hotspot-${source.sourceId}`.slice(0, 100),
      title: source.title.slice(0, 300),
      url: source.url,
      sourceType: 'hotspot_snapshot',
      reliability: 'secondary',
      summary: `RedFox 榜单缓存来源：${source.platformLabel}，${source.rank !== null ? `第 ${source.rank} 名` : '排名未记录'}${source.heat ? `，热度 ${source.heat}` : ''}。`,
      gap: '仅包含榜单缓存字段，未抓取原文正文，需人工打开原始链接核对。',
      uncertainty: `榜单快照时间 ${fetchedAt}；排名与热度仅为上游相对参考，不等同于事实核实。`,
      content: `标题：${source.title}；平台：${source.platformLabel}；主题：${topicTitle}`,
      facts: relatedFacts,
      questions: [
        `原始来源如何描述「${source.title.slice(0, 40)}」？`,
        '榜单数据的时间范围与统计口径是什么？',
        '是否有其他独立来源可以交叉印证？',
      ],
    })
  }
  const researchFactCount = drafts.reduce((sum, source) => sum + ((source.facts as unknown[])?.length ?? 0), 0)
  const researchQuestionCount = drafts.reduce((sum, source) => sum + ((source.questions as unknown[])?.length ?? 0), 0)
  if (drafts.length < MIN_RESEARCH_SOURCES) {
    warnings.push(`可直接用于授权离线研究的带链接来源不足 ${MIN_RESEARCH_SOURCES} 个（当前 ${drafts.length} 个）；草稿可正常导入，生成阶段可能被阻断。`)
  }
  if (researchFactCount < MIN_RESEARCH_FACTS) {
    warnings.push(`快照记录事实不足 ${MIN_RESEARCH_FACTS} 条（当前 ${researchFactCount} 条）；生成阶段可能被阻断。`)
  }
  if (researchQuestionCount < MIN_RESEARCH_QUESTIONS) {
    warnings.push(`可用于离线研究的派生问题不足 ${MIN_RESEARCH_QUESTIONS} 个（当前 ${researchQuestionCount} 个）；生成阶段可能被阻断。`)
  }
  try {
    return normalizeResearchSources(drafts) as unknown as Record<string, unknown>[]
  } catch {
    warnings.push('授权离线研究资料未能通过校验，已置空；可在视频项目中手动补充来源。')
    return []
  }
}

export function buildHotspotVideoImport(snapshot: CachedHotspotSnapshot): HotspotVideoImportBundle {
  const { topic, origin, favorite } = snapshot
  if (!topic || typeof topic !== 'object' || typeof topic.id !== 'string' || !topic.id.trim()) {
    throw new HotspotVideoImportError('HOTSPOT_TOPIC_INVALID', '热点缓存快照无效，无法创建解说视频草稿')
  }
  const topicId = printableTitle(topic.id, 120)
  const topicTitle = printableTitle(topic.title, MAX_TITLE_LENGTH)
  if (!topicId || !topicTitle) {
    throw new HotspotVideoImportError('HOTSPOT_TOPIC_INVALID', '热点缺少有效标题，无法创建解说视频草稿')
  }
  const fetchedAt = safeTimestamp(topic.fetchedAt) ?? new Date(0).toISOString()
  const order = safeRank(topic.order) ?? 1
  const topicKind = topic.kind === 'platform' ? 'platform' : 'aggregate'
  const platforms = Array.isArray(topic.platforms)
    ? topic.platforms.map((name) => printableTitle(name, 40)).filter(Boolean)
    : []
  const rawSources = Array.isArray(topic.sources) ? topic.sources : []
  const warnings: string[] = []

  if (origin === 'cache') {
    warnings.push('未收藏该热点，已直接读取本地 RedFox 缓存快照创建草稿；不会自动刷新或调用 RedFox。')
  } else {
    warnings.push('已优先使用本地收藏快照创建草稿；不会在后台刷新或调用 RedFox。')
  }
  warnings.push('本导入全程零付费（paidCalls: false），未发起任何 RedFox 请求。')

  const sources = rawSources.map((source, index) => buildSource(source, index, fetchedAt, warnings))
  if (sources.length === 0) {
    warnings.push('该热点快照没有任何来源，来源与事实均标记为“待核实”，请在生成前补充并人工核对。')
  }
  if (rawSources.length > 0 && sources.every((source) => source.linkState === 'link_missing')) {
    warnings.push('该热点的所有来源均缺少可访问链接，全部标记为“待核实”。')
  }
  const sourceState = sources.some((source) => source.linkState === 'link_available') ? 'sources_available' : 'needs_verification'
  const { facts, summary: factSummary } = buildFacts(topicTitle, order, platforms, fetchedAt, origin, sources)
  warnings.push('榜单排名、热度与标题均来自缓存快照，不等同于已核实事实；批准生成前请人工核对原始来源。')

  const platformText = platforms.map(platformLabel).join('、') || '多个平台'
  const linkedCount = sources.filter((source) => source.linkState === 'link_available').length
  const segmentTexts: Array<{ kind: OpenMontageHotspotNarrationSegment['kind']; title: string; text: string }> = [
    {
      kind: 'hook',
      title: '开场钩子',
      text: `最近在${platformText}榜单上，「${topicTitle}」进入大家的视野。先别急着下结论，这条视频只基于本地缓存快照，带你看清来源与待核实之处。`,
    },
    {
      kind: 'ranking',
      title: '榜单与热度',
      text: sources.length > 0
        ? `缓存记录显示，该热点在聚合榜单中排第 ${order} 名，共关联 ${sources.length} 条来源：${sources.slice(0, 6).map((source) => `${source.platformLabel}${source.rank !== null ? `第 ${source.rank} 名` : '榜单条目'}${source.heat ? `、热度 ${source.heat}` : ''}`).join('；')}${sources.length > 6 ? ' 等' : ''}。`
        : `缓存记录显示，该热点在聚合榜单中排第 ${order} 名，但快照里没有关联来源记录。`,
    },
    {
      kind: 'evidence',
      title: '来源与事实核对',
      text: linkedCount > 0
        ? `快照中有 ${linkedCount} 条来源带有原始链接可供核对，其余 ${sources.length - linkedCount} 条缺少链接。需要提醒的是，榜单排名和热度只是上游记录，标题所述事件仍需打开原始来源逐项核实。`
        : `快照中没有可打开核对的原始来源链接，因此本选题的来源与事实目前均按“待核实”处理，请先补充原始来源后再生成。`,
    },
    {
      kind: 'confirmation',
      title: '生成前确认',
      text: `这条解说视频草稿不会自动扣费，也不会后台刷新 RedFox。请先人工核对全部来源链接与事实表述，完成生成前批准后再继续制作。`,
    },
  ]
  const narrationSegments: OpenMontageHotspotNarrationSegment[] = segmentTexts.map((segment, index) => ({
    id: `segment-${index + 1}`,
    order: index + 1,
    kind: segment.kind,
    title: segment.title,
    text: segment.text,
    estimatedDurationSec: durationForText(segment.text),
  }))
  const shots: OpenMontageHotspotStoryboardShot[] = narrationSegments.map((segment, index) => ({
    id: `shot-${index + 1}`,
    order: index + 1,
    kind: segment.kind,
    title: segment.title,
    visualBrief: segment.kind === 'hook'
      ? `竖屏开场：突出热点标题「${topicTitle.slice(0, 60)}」与榜单名次，暖棕金国风卡片。`
      : segment.kind === 'ranking'
        ? '榜单信息图：展示平台、排名与热度，标注“缓存快照”。'
        : segment.kind === 'evidence'
          ? `来源核对清单：链接可用 ${linkedCount} 条、缺少链接 ${sources.length - linkedCount} 条，醒目标注“待核实”。`
          : '生成前确认页：列出零付费、未刷新与人工批准说明。',
    narrationSegmentIds: [segment.id],
    estimatedDurationSec: segment.estimatedDurationSec,
  }))
  const estimatedDurationSec = roundDuration(narrationSegments.reduce((sum, segment) => sum + segment.estimatedDurationSec, 0))
  const researchSources = buildResearchSources(sources, facts, topicTitle, fetchedAt, warnings)

  const extraction: OpenMontageHotspotExtraction = {
    version: '1.0',
    topicId,
    topicTitle,
    topicKind,
    order,
    platforms,
    fetchedAt,
    snapshotOrigin: origin,
    favoriteStatus: favorite?.status ?? null,
    sources,
    sourceState,
    facts,
    factSummary,
    narration: {
      title: `热点解说草稿：${topicTitle}`.slice(0, MAX_TITLE_LENGTH),
      segments: narrationSegments,
    },
    storyboard: {
      aspectRatio: '9:16',
      shots,
    },
    warnings,
    estimatedDurationSec,
    requiresApproval: true,
    paidCalls: false,
    remoteRefreshUsed: false,
  }

  const body = narrationSegments.map((segment) => segment.text).join('\n\n').slice(0, MAX_TEXT_LENGTH)
  const source: OpenMontageImportSourceInput = {
    type: 'hotspot',
    id: topicId,
    revision: 1,
    title: topicTitle,
    status: 'available',
    capturedAt: fetchedAt,
    text: {
      title: topicTitle,
      summary: `RedFox 缓存热点解说草稿（${platformText}，榜单第 ${order} 名），来源与事实需人工核对后批准生成。`.slice(0, 1000),
      body,
      language: 'zh-CN',
    },
    assets: [],
    license: {
      licenseStatus: 'not_declared',
      usageNotes: '热点来源于 RedFox 缓存快照，原始内容版权归对应平台与作者所有；引用前请核对并注明来源。',
    },
  }
  return { source, extraction, researchSources }
}
