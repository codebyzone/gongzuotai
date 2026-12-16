import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { redactBridgeText } from './BridgeClient'
import { isPrivateOrReservedAddress } from './OpenMontageSecurity'
import { PipelineServiceError, validateJsonSchema, type PipelineService } from './PipelineService'
import { ProjectWorkspaceError, type ProjectWorkspaceService } from './ProjectWorkspace'
import type { VideoArtifactRecord, VideoProjectRecord, VideoProjectRepository } from '../storage/videoProjectRepository'

type JsonObject = Record<string, unknown>

const ENGINE_SCHEMA_RELATIVE_PATH = 'schemas/artifacts/research_brief.schema.json'
const MAX_SOURCES = 50
const MAX_FACTS_PER_SOURCE = 50
const MAX_QUESTIONS_PER_SOURCE = 50
const MAX_MISCONCEPTIONS_PER_SOURCE = 30
const MAX_SCHEMA_BYTES = 512 * 1024
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024
const MIN_SOURCES = 5
const MIN_EXISTING_CONTENT = 3
const MIN_DATA_POINTS = 3
const MIN_COMMON_QUESTIONS = 3
const MIN_ANGLES = 3
const ARTIFACT_TYPE = 'research_brief'
const STAGE_KEY = 'research'

export type ResearchErrorCode =
  | 'RESEARCH_SOURCES_INVALID'
  | 'RESEARCH_BLOCKED'
  | 'RESEARCH_STAGE_UNAVAILABLE'
  | 'RESEARCH_SCHEMA_UNAVAILABLE'
  | 'RESEARCH_SCHEMA_INVALID'
  | 'RESEARCH_SOURCE_UNAUTHORIZED'
  | 'RESEARCH_CITATION_MISSING'
  | 'RESEARCH_QUALITY_INSUFFICIENT'
  | 'RESEARCH_ARTIFACT_NOT_FOUND'
  | 'RESEARCH_ARTIFACT_INVALID'
  | 'RESEARCH_ARTIFACT_WRITE_FAILED'
  | 'RESEARCH_WORKSPACE_UNAVAILABLE'
  | 'REVISION_CONFLICT'
  | 'PROJECT_NOT_FOUND'

export class ResearchError extends Error {
  constructor(
    readonly code: ResearchErrorCode,
    message: string,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ResearchError'
  }
}

export type ResearchReliability = 'primary' | 'secondary' | 'anecdotal'
export type ResearchCredibility = 'primary_source' | 'secondary_source' | 'anecdotal'
export type ResearchSurpriseFactor = 'expected' | 'notable' | 'surprising' | 'counterintuitive'

export interface ResearchFactSource {
  claim: string
  credibility?: ResearchCredibility
  surpriseFactor?: ResearchSurpriseFactor
  usableAs?: string
}

export interface ResearchMisconceptionSource {
  myth: string
  reality: string
}

export interface AuthorizedResearchSource {
  id: string
  title: string
  url: string
  sourceType?: string
  reliability?: ResearchReliability
  summary?: string
  gap?: string
  uncertainty?: string
  content?: string
  publishedAt?: string
  facts: ResearchFactSource[]
  questions: string[]
  misconceptions: ResearchMisconceptionSource[]
}

export interface AuthorizedSourceSummary {
  id: string
  title: string
  url: string
  sourceType: string | null
  reliability: ResearchReliability | null
  summary: string | null
}

export interface ResearchBriefArtifactResult {
  artifact: VideoArtifactRecord
  brief: JsonObject
  networkUsed: false
}

const SOURCE_KEYS = new Set([
  'id',
  'title',
  'url',
  'sourceType',
  'reliability',
  'summary',
  'gap',
  'uncertainty',
  'content',
  'publishedAt',
  'facts',
  'questions',
  'misconceptions',
])
const FACT_KEYS = new Set(['claim', 'credibility', 'surpriseFactor', 'usableAs'])
const MISCONCEPTION_KEYS = new Set(['myth', 'reality'])
const RELIABILITY_VALUES: readonly ResearchReliability[] = ['primary', 'secondary', 'anecdotal']
const CREDIBILITY_VALUES: readonly ResearchCredibility[] = ['primary_source', 'secondary_source', 'anecdotal']
const SURPRISE_VALUES: readonly ResearchSurpriseFactor[] = ['expected', 'notable', 'surprising', 'counterintuitive']
const GROUNDING_PREFIX_PATTERN = /^(数据点|误区|常见问题|未满足缺口|现有内容|来源|证据|专家观点|趋势信号|视觉参考|用户研究|访谈|观察)[：:]\s*/

export function normalizeResearchSources(value: unknown): AuthorizedResearchSource[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw researchInvalid('researchSources 必须是数组')
  if (value.length > MAX_SOURCES) throw researchInvalid(`researchSources 数量超过 ${MAX_SOURCES}`)
  const seenUrls = new Set<string>()
  const seenIds = new Set<string>()
  const sources: AuthorizedResearchSource[] = []
  value.forEach((raw, index) => {
    const field = `researchSources[${index}]`
    const source = normalizeSource(raw, field)
    if (seenUrls.has(source.url)) throw researchInvalid(`${field}.url 与其他来源重复`)
    seenUrls.add(source.url)
    let id = source.id
    if (!id) {
      let suffix = index + 1
      id = `source-${suffix}`
      while (seenIds.has(id)) {
        suffix += 1
        id = `source-${suffix}`
      }
    }
    if (seenIds.has(id)) throw researchInvalid(`${field}.id 与其他来源重复`)
    seenIds.add(id)
    sources.push({ ...source, id })
  })
  return sources
}

export function summarizeResearchSources(value: unknown): AuthorizedSourceSummary[] {
  return normalizeResearchSources(value).map((source) => ({
    id: source.id,
    title: source.title,
    url: source.url,
    sourceType: source.sourceType ?? null,
    reliability: source.reliability ?? null,
    summary: source.summary ? truncate(source.summary, 400) : null,
  }))
}

export interface ResearchBriefServiceOptions {
  repo: VideoProjectRepository
  pipeline: PipelineService
  workspace: ProjectWorkspaceService
  now?: () => Date
}

export class ResearchBriefService {
  private readonly repo: VideoProjectRepository
  private readonly pipeline: PipelineService
  private readonly workspace: ProjectWorkspaceService
  private readonly now: () => Date

  constructor(options: ResearchBriefServiceOptions) {
    this.repo = options.repo
    this.pipeline = options.pipeline
    this.workspace = options.workspace
    this.now = options.now ?? (() => new Date())
  }

  async generate(projectId: string): Promise<ResearchBriefArtifactResult> {
    const project = this.requireProject(projectId)
    const schema = this.loadResearchSchema(project)
    this.assertResearchStage(project)
    const sources = this.authorizedSources(project)
    const brief = this.buildOfflineBrief(project, schema.schema, sources)
    this.validateBriefInternal(brief, schema.schema, sources)
    const existing = this.repo.listArtifacts(projectId, { type: ARTIFACT_TYPE })
    const nextRevision = nextArtifactRevision(existing)
    const written = await this.writeArtifact(projectId, nextRevision, brief)
    const created = this.persistArtifact(project, {
      artifactRevision: written.artifactRevision,
      relativePath: written.relativePath,
      sha256: written.sha256,
      sizeBytes: written.sizeBytes,
      metadata: {
        topic: typeof brief.topic === 'string' ? brief.topic : project.title,
        researchDate: typeof brief.research_date === 'string' ? brief.research_date : null,
        generationMode: 'offline-grounded-sources',
        networkUsed: false,
        sourceCount: sources.length,
        dataPointCount: Array.isArray((brief as JsonObject).data_points) ? ((brief as JsonObject).data_points as unknown[]).length : 0,
        angleCount: Array.isArray((brief as JsonObject).angles_discovered) ? ((brief as JsonObject).angles_discovered as unknown[]).length : 0,
        schemaHash: schema.sha256,
      },
      eventType: 'research.generated',
      eventPayload: {
        artifactRevision: written.artifactRevision,
        relativePath: written.relativePath,
        sha256: written.sha256,
        networkUsed: false,
        sourceCount: sources.length,
      },
    }, written.relativePath)
    return { artifact: created, brief, networkUsed: false }
  }

  async read(projectId: string, artifactId?: string): Promise<ResearchBriefArtifactResult> {
    const project = this.requireProject(projectId)
    let artifact: VideoArtifactRecord | null = null
    if (artifactId) {
      artifact = this.repo.getArtifact(artifactId)
      if (!artifact || artifact.projectId !== project.id || artifact.type !== ARTIFACT_TYPE) {
        throw new ResearchError('RESEARCH_ARTIFACT_NOT_FOUND', '研究简报产物不存在')
      }
    } else {
      const artifacts = this.repo.listArtifacts(project.id, { type: ARTIFACT_TYPE })
      artifact = artifacts[0] ?? null
      if (!artifact) throw new ResearchError('RESEARCH_ARTIFACT_NOT_FOUND', '项目尚无研究简报产物')
    }
    const brief = await this.readArtifactFile(project, artifact)
    return { artifact, brief, networkUsed: false }
  }

  async revise(
    projectId: string,
    artifactId: string,
    briefInput: unknown,
    options: { expectedArtifactRevision?: number } = {},
  ): Promise<ResearchBriefArtifactResult & { previousArtifactId: string }> {
    const project = this.requireProject(projectId)
    const target = this.repo.getArtifact(artifactId)
    if (!target || target.projectId !== project.id || target.type !== ARTIFACT_TYPE) {
      throw new ResearchError('RESEARCH_ARTIFACT_NOT_FOUND', '研究简报产物不存在')
    }
    if (!isPlainObject(briefInput)) {
      throw new ResearchError('RESEARCH_SCHEMA_INVALID', 'brief 必须是 JSON 对象')
    }
    const schema = this.loadResearchSchema(project)
    this.assertResearchStage(project)
    const sources = this.authorizedSources(project)
    const brief = briefInput as JsonObject
    this.validateBriefInternal(brief, schema.schema, sources)
    const existing = this.repo.listArtifacts(projectId, { type: ARTIFACT_TYPE })
    const latestRevision = existing.reduce((max, item) => Math.max(max, item.artifactRevision), 0)
    if (target.artifactRevision !== latestRevision) {
      throw new ResearchError('REVISION_CONFLICT', '只能基于最新研究简报版本进行修改', false, {
        artifactRevision: target.artifactRevision,
        latestRevision,
      })
    }
    if (options.expectedArtifactRevision !== undefined && options.expectedArtifactRevision !== target.artifactRevision) {
      throw new ResearchError('REVISION_CONFLICT', 'expectedArtifactRevision 已过期', false, {
        expectedArtifactRevision: options.expectedArtifactRevision,
        artifactRevision: target.artifactRevision,
      })
    }
    const nextRevision = nextArtifactRevision(existing)
    const written = await this.writeArtifact(projectId, nextRevision, brief)
    const created = this.persistArtifact(project, {
      artifactRevision: written.artifactRevision,
      relativePath: written.relativePath,
      sha256: written.sha256,
      sizeBytes: written.sizeBytes,
      metadata: {
        topic: typeof brief.topic === 'string' ? brief.topic : project.title,
        researchDate: typeof brief.research_date === 'string' ? brief.research_date : null,
        generationMode: 'user-edited',
        networkUsed: false,
        previousArtifactId: target.id,
        previousArtifactRevision: target.artifactRevision,
        sourceCount: sources.length,
        schemaHash: schema.sha256,
      },
      eventType: 'research.updated',
      eventPayload: {
        artifactRevision: written.artifactRevision,
        previousArtifactId: target.id,
        previousArtifactRevision: target.artifactRevision,
        relativePath: written.relativePath,
        sha256: written.sha256,
        networkUsed: false,
      },
    }, written.relativePath)
    return { artifact: created, brief, networkUsed: false, previousArtifactId: target.id }
  }

  validateResearchBrief(projectId: string, briefInput: unknown): void {
    const project = this.requireProject(projectId)
    if (!isPlainObject(briefInput)) {
      throw new ResearchError('RESEARCH_SCHEMA_INVALID', 'brief 必须是 JSON 对象')
    }
    const schema = this.loadResearchSchema(project)
    this.assertResearchStage(project)
    const sources = this.authorizedSources(project)
    this.validateBriefInternal(briefInput, schema.schema, sources)
  }

  private requireProject(projectId: string): VideoProjectRecord {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new ResearchError('PROJECT_NOT_FOUND', '视频项目不存在')
    }
    const project = this.repo.getProject(projectId)
    if (!project) throw new ResearchError('PROJECT_NOT_FOUND', '视频项目不存在')
    return project
  }

  private authorizedSources(project: VideoProjectRecord): AuthorizedResearchSource[] {
    try {
      return normalizeResearchSources(project.settings.researchSources)
    } catch (cause) {
      if (cause instanceof ResearchError) throw cause
      throw new ResearchError('RESEARCH_SOURCES_INVALID', '项目授权的资料来源无效')
    }
  }

  private assertResearchStage(project: VideoProjectRecord): void {
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch (cause) {
      const reason = cause instanceof PipelineServiceError ? cause.code : 'PIPELINE_UNAVAILABLE'
      throw new ResearchError('RESEARCH_STAGE_UNAVAILABLE', '无法读取项目流水线 manifest，研究阶段不可用', false, { reason })
    }
    const stage = loaded.view.stages.find((item) => item.name === STAGE_KEY)
    if (!stage || !Array.isArray(stage.produces) || !stage.produces.includes(ARTIFACT_TYPE)) {
      throw new ResearchError('RESEARCH_STAGE_UNAVAILABLE', '项目流水线不包含产出 research_brief 的 research 阶段')
    }
  }

  private loadResearchSchema(project: VideoProjectRecord): { schema: JsonObject; sha256: string } {
    void project
    const repoDir = this.pipeline.getRepoDir() ?? this.workspace.getRepoDir()
    if (!repoDir || !isDirectory(repoDir)) {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '未找到 OpenMontage 引擎仓库，无法读取研究产物 schema')
    }
    const repoRoot = realpathSync(repoDir)
    const target = resolve(repoRoot, ...ENGINE_SCHEMA_RELATIVE_PATH.split('/'))
    if (!isPathInside(repoRoot, target)) {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '研究产物 schema 路径超出引擎仓库范围')
    }
    if (!existsSync(target)) {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '缺少研究产物 schema 文件')
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '无法读取研究产物 schema 文件')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '研究产物 schema 必须是引擎仓库内的普通文件')
    }
    if (stat.size > MAX_SCHEMA_BYTES) {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '研究产物 schema 文件超过大小上限')
    }
    let realTarget: string
    try {
      realTarget = realpathSync(target)
    } catch {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '无法解析研究产物 schema 文件')
    }
    if (!isPathInside(repoRoot, realTarget)) {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '研究产物 schema 解析后超出引擎仓库范围')
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '读取研究产物 schema 文件失败')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '研究产物 schema 不是有效 JSON')
    }
    if (!isPlainObject(parsed) || parsed.type !== 'object' || !isPlainObject(parsed.properties)) {
      throw new ResearchError('RESEARCH_SCHEMA_UNAVAILABLE', '研究产物 schema 结构不受支持')
    }
    return { schema: parsed, sha256: createHash('sha256').update(raw).digest('hex') }
  }

  private buildOfflineBrief(project: VideoProjectRecord, schema: JsonObject, sources: AuthorizedResearchSource[]): JsonObject {
    const minSources = schemaMinItems(schema, ['sources'], MIN_SOURCES)
    const minExisting = schemaMinItems(schema, ['landscape', 'existing_content'], MIN_EXISTING_CONTENT)
    const minDataPoints = schemaMinItems(schema, ['data_points'], MIN_DATA_POINTS)
    const minQuestions = schemaMinItems(schema, ['audience_insights', 'common_questions'], MIN_COMMON_QUESTIONS)
    const minAngles = schemaMinItems(schema, ['angles_discovered'], MIN_ANGLES)

    const blockingReasons: string[] = []
    if (sources.length < minSources) blockingReasons.push(`至少需要 ${minSources} 个授权来源（当前 ${sources.length} 个）`)
    if (sources.length < minExisting) blockingReasons.push(`至少需要 ${minExisting} 条现有内容分析（当前授权来源 ${sources.length} 个）`)

    const facts: Array<{ source: AuthorizedResearchSource; fact: ResearchFactSource }> = []
    const seenClaims = new Set<string>()
    for (const source of sources) {
      for (const fact of source.facts) {
        const key = normalizeComparableText(fact.claim)
        if (!key || seenClaims.has(key)) continue
        seenClaims.add(key)
        facts.push({ source, fact })
      }
    }
    if (facts.length < minDataPoints) blockingReasons.push(`至少需要 ${minDataPoints} 条有来源的可验证数据点（当前 ${facts.length} 条）`)

    const questions: Array<{ source: AuthorizedResearchSource; question: string }> = []
    const seenQuestions = new Set<string>()
    for (const source of sources) {
      for (const question of source.questions) {
        const key = normalizeComparableText(question)
        if (!key || seenQuestions.has(key)) continue
        seenQuestions.add(key)
        questions.push({ source, question })
      }
    }
    if (questions.length < minQuestions) blockingReasons.push(`至少需要 ${minQuestions} 个来源中的常见问题（当前 ${questions.length} 个）`)

    if (facts.length < minAngles) blockingReasons.push(`至少需要 ${minAngles} 条不同证据来支撑 ${minAngles} 个角度（当前 ${facts.length} 条）`)

    const misconceptions = sources.flatMap((source) => source.misconceptions.map((item) => ({ source, item })))
    const gapEntries: Array<{ source: AuthorizedResearchSource | null; gap: string }> = []
    for (const source of sources) {
      if (source.gap) gapEntries.push({ source, gap: source.gap })
      else if (source.uncertainty) gapEntries.push({ source, gap: source.uncertainty })
    }
    if (gapEntries.length === 0) {
      gapEntries.push({ source: null, gap: '授权离线资料未包含现有内容空白分析，需后续联网检索或补充来源后确认。' })
    }

    if (blockingReasons.length > 0) {
      throw new ResearchError('RESEARCH_BLOCKED', `授权资料不足，无法生成满足 manifest 的研究简报：${blockingReasons.join('；')}`, false, {
        blockingReasons,
        networkUsed: false,
      })
    }

    const topic = typeof project.settings.topic === 'string' && project.settings.topic.trim()
      ? project.settings.topic.trim()
      : project.title
    const researchDate = formatDate(this.now())
    const gaps = dedupeStrings(gapEntries.map((entry) => entry.gap))
    const uncertainties = sources
      .filter((source) => source.uncertainty || source.gap)
      .map((source) => ({
        source_id: source.id,
        url: source.url,
        uncertainty: source.uncertainty ?? source.gap ?? '',
      }))

    const existingContent = sources.map((source) => ({
      title: source.title,
      url: source.url,
      source: source.sourceType ?? 'authorized_source',
      angle: source.summary ? truncate(source.summary, 120) : `授权资料：${source.title}`,
      what_it_covers: source.summary ?? source.content ?? source.title,
      what_it_misses: source.gap ?? source.uncertainty ?? '授权资料未说明与既有内容的差异',
    }))

    const dataPoints = facts.map(({ source, fact }) => {
      const point: JsonObject = {
        claim: fact.claim,
        source_url: source.url,
        source_name: source.title,
        credibility: fact.credibility ?? credibilityFromReliability(source.reliability),
      }
      if (fact.surpriseFactor) point.surprise_factor = fact.surpriseFactor
      if (fact.usableAs) point.usable_as = fact.usableAs
      return point
    })

    const commonQuestions = questions.map((entry) => entry.question)
    const audienceMisconceptions = misconceptions.map(({ source, item }) => ({
      myth: item.myth,
      reality: item.reality,
      source: source.title,
    }))

    const angles = buildAngles(facts, questions, misconceptions, gaps, minAngles)

    const bibliography = sources.map((source) => ({
      url: source.url,
      title: source.title,
      used_for: usedForFor(source),
      reliability: source.reliability ?? 'secondary',
    }))

    const primarySourceCount = bibliography.filter((source) => source.reliability === 'primary').length
    return {
      version: '1.0',
      topic,
      research_date: researchDate,
      landscape: {
        existing_content: existingContent,
        saturated_angles: [],
        underserved_gaps: gaps,
      },
      data_points: dataPoints,
      audience_insights: {
        common_questions: commonQuestions,
        misconceptions: audienceMisconceptions,
        knowledge_level: '仅基于用户提供的授权离线资料整理；资料未包含独立受众知识水平调研结论，需在人工审核时确认。',
      },
      angles_discovered: angles,
      sources: bibliography,
      research_summary: `离线研究简报：仅基于用户提供的 ${sources.length} 份授权来源离线整理，未进行联网检索或外部抓取。共提取 ${dataPoints.length} 条有出处数据点、${commonQuestions.length} 个来源问题与 ${angles.length} 个候选角度；资料中的不确定性与空白已保留在对应字段及 metadata.uncertainties 中。`,
      metadata: {
        generationMode: 'offline-grounded-sources',
        networkUsed: false,
        generatedAt: this.now().toISOString(),
        scopeNote: '仅基于用户提供的授权资料离线生成，未联网检索；不代表外部事实核验。',
        primarySourceCount,
        authorizedSourceCount: sources.length,
        uncertainties,
        gaps,
      },
    }
  }

  private validateBriefInternal(brief: JsonObject, schema: JsonObject, authorizedSources: AuthorizedResearchSource[]): void {
    const schemaErrors = validateJsonSchema(brief, schema, '$')
    if (brief.version !== '1.0') schemaErrors.push('$.version: 必须为 "1.0"')
    if (typeof brief.research_date !== 'string' || !isValidDateString(brief.research_date)) {
      schemaErrors.push('$.research_date: 必须为 YYYY-MM-DD 格式的有效日期')
    }
    if (schemaErrors.length > 0) {
      throw new ResearchError('RESEARCH_SCHEMA_INVALID', `research_brief 未通过 schema 校验：${schemaErrors.slice(0, 5).join('；')}`, false, {
        errors: schemaErrors.slice(0, 20),
      })
    }

    const counts = validateMinimumCounts(brief)
    if (counts.length > 0) {
      throw new ResearchError('RESEARCH_QUALITY_INSUFFICIENT', `research_brief 未满足研究阶段数量要求：${counts.join('；')}`, false, {
        requirements: counts,
      })
    }

    const authorizedMap = new Map(authorizedSources.map((source) => [source.url, source]))
    const urlEntries = collectUrlEntries(brief)
    const bibliography = new Set<string>()
    for (const entry of urlEntries) {
      let parsed: URL
      try {
        parsed = parseSourceUrl(entry.url, entry.path)
      } catch (cause) {
        throw new ResearchError('RESEARCH_SCHEMA_INVALID', cause instanceof Error ? cause.message : 'URL 无效', false, { path: entry.path })
      }
      const canonical = canonicalizeUrl(parsed)
      if (!authorizedMap.has(canonical)) {
        throw new ResearchError('RESEARCH_SOURCE_UNAUTHORIZED', `研究简报引用了未授权的来源：${truncate(canonical, 160)}`, false, {
          path: entry.path,
          url: canonical,
        })
      }
    }
    for (const entry of collectFieldUrls(brief, 'sources', 'url')) {
      const canonical = canonicalizeUrl(new URL(entry.url))
      if (authorizedMap.has(canonical)) bibliography.add(canonical)
    }

    const dataPoints = Array.isArray(brief.data_points) ? brief.data_points : []
    dataPoints.forEach((item, index) => {
      if (!isPlainObject(item) || typeof item.source_url !== 'string') return
      const canonical = canonicalizeUrl(new URL(item.source_url))
      if (!bibliography.has(canonical)) {
        throw new ResearchError('RESEARCH_CITATION_MISSING', `第 ${index + 1} 条数据点的来源未列入 sources 参考文献`, false, {
          path: `$.data_points[${index}].source_url`,
          url: canonical,
        })
      }
    })

    const evidenceTexts = collectEvidenceTexts(brief)
    const angles = Array.isArray(brief.angles_discovered) ? brief.angles_discovered : []
    angles.forEach((angle, index) => {
      if (!isPlainObject(angle)) return
      const grounded = Array.isArray(angle.grounded_in)
        ? angle.grounded_in.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : []
      if (grounded.length === 0) {
        throw new ResearchError('RESEARCH_CITATION_MISSING', `第 ${index + 1} 个角度缺少 grounded_in 引用`, false, {
          path: `$.angles_discovered[${index}].grounded_in`,
        })
      }
      const hasMatch = grounded.some((item) => groundsEvidence(item, evidenceTexts))
      if (!hasMatch) {
        throw new ResearchError('RESEARCH_CITATION_MISSING', `第 ${index + 1} 个角度的 grounded_in 未引用研究证据`, false, {
          path: `$.angles_discovered[${index}].grounded_in`,
        })
      }
    })
  }

  private async writeArtifact(
    projectId: string,
    revision: number,
    brief: JsonObject,
  ): Promise<{ artifactRevision: number; relativePath: string; sha256: string; sizeBytes: number; targetPath: string }> {
    const projectDir = await this.readProjectDir(projectId)
    const projectRoot = realpathSync(projectDir)
    const artifactsDir = resolve(projectRoot, 'artifacts')
    if (!isPathInside(projectRoot, artifactsDir)) {
      throw new ResearchError('RESEARCH_ARTIFACT_WRITE_FAILED', '研究产物目录不在项目目录内')
    }
    try {
      if (existsSync(artifactsDir)) {
        const dirStat = lstatSync(artifactsDir)
        if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
          throw new ResearchError('RESEARCH_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录不安全')
        }
      } else {
        mkdirSync(artifactsDir, { recursive: true })
      }
    } catch (cause) {
      if (cause instanceof ResearchError) throw cause
      throw new ResearchError('RESEARCH_ARTIFACT_WRITE_FAILED', `无法准备研究产物目录：${redactBridgeText(errorMessage(cause))}`)
    }
    const artifactsReal = realpathSync(artifactsDir)
    if (!isPathInside(projectRoot, artifactsReal)) {
      throw new ResearchError('RESEARCH_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录解析后超出项目目录')
    }
    let chosenRevision = revision
    let relativePath = `artifacts/research_brief.r${chosenRevision}.json`
    let targetPath = resolve(artifactsReal, ...relativePath.split('/').slice(1))
    while (existsSync(targetPath) && chosenRevision < revision + 1000) {
      chosenRevision += 1
      relativePath = `artifacts/research_brief.r${chosenRevision}.json`
      targetPath = resolve(artifactsReal, ...relativePath.split('/').slice(1))
    }
    if (!isPathInside(artifactsReal, targetPath)) {
      throw new ResearchError('RESEARCH_ARTIFACT_WRITE_FAILED', '研究产物路径超出项目 artifacts 目录')
    }
    if (existsSync(targetPath)) {
      throw new ResearchError('RESEARCH_ARTIFACT_WRITE_FAILED', '研究产物目标文件已存在')
    }
    const content = `${JSON.stringify(brief, null, 2)}\n`
    const tempPath = resolve(artifactsReal, `.research-${randomUUID()}.tmp`)
    try {
      writeFileSync(tempPath, content, { encoding: 'utf8', flag: 'wx' })
      renameSync(tempPath, targetPath)
    } catch (cause) {
      try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
      throw new ResearchError('RESEARCH_ARTIFACT_WRITE_FAILED', `写入研究简报失败：${redactBridgeText(errorMessage(cause))}`)
    }
    return {
      artifactRevision: chosenRevision,
      relativePath,
      sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      targetPath,
    }
  }

  private persistArtifact(
    project: VideoProjectRecord,
    input: {
      artifactRevision: number
      relativePath: string
      sha256: string
      sizeBytes: number
      metadata: JsonObject
      eventType: string
      eventPayload: JsonObject
    },
    targetPath: string,
  ): VideoArtifactRecord {
    try {
      return this.repo.runInTransaction(() => {
        const artifact = this.repo.createArtifact({
          projectId: project.id,
          stageKey: STAGE_KEY,
          type: ARTIFACT_TYPE,
          artifactRevision: input.artifactRevision,
          relativePath: input.relativePath,
          sha256: input.sha256,
          mime: 'application/json',
          sizeBytes: input.sizeBytes,
          metadata: input.metadata,
        })
        this.repo.appendEvent({
          projectId: project.id,
          eventType: input.eventType,
          payload: {
            artifactId: artifact.id,
            ...input.eventPayload,
          },
        })
        return artifact
      })
    } catch (cause) {
      try { rmSync(targetPath, { force: true }) } catch { /* best effort */ }
      throw new ResearchError(
        cause instanceof ResearchError ? cause.code : 'RESEARCH_ARTIFACT_WRITE_FAILED',
        `保存研究简报产物失败：${redactBridgeText(errorMessage(cause))}`,
      )
    }
  }

  private async readArtifactFile(project: VideoProjectRecord, artifact: VideoArtifactRecord): Promise<JsonObject> {
    const projectDir = await this.readProjectDir(project.id)
    const projectRoot = realpathSync(projectDir)
    const segments = artifact.relativePath.split('/')
    if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '研究简报产物路径不安全')
    }
    const target = resolve(projectRoot, ...segments)
    if (!isPathInside(projectRoot, target)) {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '研究简报产物路径超出项目目录')
    }
    if (!existsSync(target)) {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '研究简报文件不存在')
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '无法读取研究简报文件')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '研究简报文件必须是普通文件')
    }
    if (stat.size > MAX_ARTIFACT_BYTES) {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '研究简报文件超过大小上限')
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '读取研究简报文件失败')
    }
    const digest = createHash('sha256').update(raw).digest('hex')
    if (digest !== artifact.sha256.toLowerCase()) {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '研究简报文件哈希与记录不一致')
    }
    if (stat.size !== artifact.sizeBytes && artifact.sizeBytes > 0) {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '研究简报文件大小与记录不一致')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '研究简报文件不是有效 JSON')
    }
    if (!isPlainObject(parsed)) {
      throw new ResearchError('RESEARCH_ARTIFACT_INVALID', '研究简报文件结构无效')
    }
    return parsed
  }

  private async readProjectDir(projectId: string): Promise<string> {
    try {
      const snapshot = await this.workspace.readProject(projectId)
      return snapshot.projectDir
    } catch (cause) {
      if (cause instanceof ProjectWorkspaceError) {
        if (cause.code === 'PROJECT_ID_INVALID') {
          throw new ResearchError('RESEARCH_ARTIFACT_INVALID', redactBridgeText(cause.message))
        }
        throw new ResearchError('RESEARCH_WORKSPACE_UNAVAILABLE', redactBridgeText(cause.message), cause.retryable)
      }
      throw new ResearchError('RESEARCH_WORKSPACE_UNAVAILABLE', redactBridgeText(errorMessage(cause)))
    }
  }
}

function normalizeSource(raw: unknown, field: string): AuthorizedResearchSource {
  if (!isPlainObject(raw)) throw researchInvalid(`${field} 必须是 JSON 对象`)
  assertAllowedKeys(raw, SOURCE_KEYS, field)
  const id = optString(raw.id, `${field}.id`, 100)
  const title = requireString(raw.title, `${field}.title`, 300)
  const url = canonicalizeUrl(parseSourceUrl(raw.url, `${field}.url`))
  const sourceType = optString(raw.sourceType, `${field}.sourceType`, 40)
  const reliability = raw.reliability === undefined ? undefined : parseEnum(raw.reliability, RELIABILITY_VALUES, `${field}.reliability`)
  const summary = optString(raw.summary, `${field}.summary`, 4000)
  const gap = optString(raw.gap, `${field}.gap`, 2000)
  const uncertainty = optString(raw.uncertainty, `${field}.uncertainty`, 2000)
  const content = optString(raw.content, `${field}.content`, 8000)
  const publishedAt = optString(raw.publishedAt, `${field}.publishedAt`, 40)

  const facts: ResearchFactSource[] = []
  if (raw.facts !== undefined) {
    if (!Array.isArray(raw.facts)) throw researchInvalid(`${field}.facts 必须是数组`)
    if (raw.facts.length > MAX_FACTS_PER_SOURCE) throw researchInvalid(`${field}.facts 数量超过 ${MAX_FACTS_PER_SOURCE}`)
    raw.facts.forEach((item, index) => {
      const itemField = `${field}.facts[${index}]`
      if (!isPlainObject(item)) throw researchInvalid(`${itemField} 必须是对象`)
      assertAllowedKeys(item, FACT_KEYS, itemField)
      const fact: ResearchFactSource = { claim: requireString(item.claim, `${itemField}.claim`, 2000) }
      if (item.credibility !== undefined) fact.credibility = parseEnum(item.credibility, CREDIBILITY_VALUES, `${itemField}.credibility`)
      if (item.surpriseFactor !== undefined) fact.surpriseFactor = parseEnum(item.surpriseFactor, SURPRISE_VALUES, `${itemField}.surpriseFactor`)
      if (item.usableAs !== undefined) fact.usableAs = requireString(item.usableAs, `${itemField}.usableAs`, 80)
      facts.push(fact)
    })
  }

  const questions: string[] = []
  if (raw.questions !== undefined) {
    if (!Array.isArray(raw.questions)) throw researchInvalid(`${field}.questions 必须是数组`)
    if (raw.questions.length > MAX_QUESTIONS_PER_SOURCE) throw researchInvalid(`${field}.questions 数量超过 ${MAX_QUESTIONS_PER_SOURCE}`)
    raw.questions.forEach((item, index) => {
      questions.push(requireString(item, `${field}.questions[${index}]`, 500))
    })
  }

  const misconceptions: ResearchMisconceptionSource[] = []
  if (raw.misconceptions !== undefined) {
    if (!Array.isArray(raw.misconceptions)) throw researchInvalid(`${field}.misconceptions 必须是数组`)
    if (raw.misconceptions.length > MAX_MISCONCEPTIONS_PER_SOURCE) {
      throw researchInvalid(`${field}.misconceptions 数量超过 ${MAX_MISCONCEPTIONS_PER_SOURCE}`)
    }
    raw.misconceptions.forEach((item, index) => {
      const itemField = `${field}.misconceptions[${index}]`
      if (!isPlainObject(item)) throw researchInvalid(`${itemField} 必须是对象`)
      assertAllowedKeys(item, MISCONCEPTION_KEYS, itemField)
      misconceptions.push({
        myth: requireString(item.myth, `${itemField}.myth`, 1000),
        reality: requireString(item.reality, `${itemField}.reality`, 1000),
      })
    })
  }

  return {
    id: id ?? '',
    title,
    url,
    ...(sourceType !== undefined ? { sourceType } : {}),
    ...(reliability !== undefined ? { reliability } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(gap !== undefined ? { gap } : {}),
    ...(uncertainty !== undefined ? { uncertainty } : {}),
    ...(content !== undefined ? { content } : {}),
    ...(publishedAt !== undefined ? { publishedAt } : {}),
    facts,
    questions,
    misconceptions,
  }
}

function parseSourceUrl(raw: unknown, field: string): URL {
  if (typeof raw !== 'string') throw researchInvalid(`${field} 必须是字符串 URL`)
  const value = raw.trim()
  if (!value || value.length > 2000) throw researchInvalid(`${field} 长度必须在 1-2000 之间`)
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw researchInvalid(`${field} 不是有效 URL`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw researchInvalid(`${field} 仅支持 http/https URL`)
  }
  if (url.username || url.password) {
    throw researchInvalid(`${field} 不能包含凭据`)
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    !host
    || host === 'localhost'
    || host === 'metadata'
    || host === 'instance-data'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host.endsWith('.home.arpa')
    || (isIP(host) !== 0 && isPrivateOrReservedAddress(host))
  ) {
    throw researchInvalid(`${field} 不能指向本机或私有/保留网络地址`)
  }
  return url
}

function canonicalizeUrl(url: URL): string {
  const copy = new URL(url.toString())
  copy.hash = ''
  return copy.toString()
}

function researchInvalid(message: string): ResearchError {
  return new ResearchError('RESEARCH_SOURCES_INVALID', message)
}

function assertAllowedKeys(value: JsonObject, allowed: Set<string>, field: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw researchInvalid(`${field} 包含不支持的字段: ${redactBridgeText(key)}`)
  }
}

function requireString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim()) throw researchInvalid(`${field} 必须是非空字符串`)
  const trimmed = value.trim()
  if (trimmed.length > maxLength) throw researchInvalid(`${field} 长度超过 ${maxLength}`)
  return trimmed
}

function optString(value: unknown, field: string, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw researchInvalid(`${field} 必须是字符串`)
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (trimmed.length > maxLength) throw researchInvalid(`${field} 长度超过 ${maxLength}`)
  return trimmed
}

function parseEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw researchInvalid(`${field} 必须是以下值之一: ${allowed.join(', ')}`)
  }
  return value as T
}

function credibilityFromReliability(reliability?: ResearchReliability): ResearchCredibility {
  if (reliability === 'primary') return 'primary_source'
  if (reliability === 'anecdotal') return 'anecdotal'
  return 'secondary_source'
}

function usedForFor(source: AuthorizedResearchSource): string {
  const parts: string[] = []
  if (source.facts.length > 0) parts.push(`data_points（${source.facts.length} 条事实）`)
  parts.push('landscape.existing_content')
  if (source.questions.length > 0) parts.push('audience_insights.common_questions')
  if (source.misconceptions.length > 0) parts.push('audience_insights.misconceptions')
  if (source.gap || source.uncertainty) parts.push('landscape.underserved_gaps 与不确定性')
  return parts.join('；')
}

function buildAngles(
  facts: Array<{ source: AuthorizedResearchSource; fact: ResearchFactSource }>,
  questions: Array<{ source: AuthorizedResearchSource; question: string }>,
  misconceptions: Array<{ source: AuthorizedResearchSource; item: ResearchMisconceptionSource }>,
  gaps: string[],
  minAngles: number,
): JsonObject[] {
  const count = Math.max(MIN_ANGLES, minAngles)
  const types: Array<'data_driven' | 'contrarian' | 'evergreen' | 'narrative' | 'trending'> = [
    'data_driven',
    'contrarian',
    'evergreen',
    'narrative',
    'trending',
  ]
  const labels: Record<string, string> = {
    data_driven: '数据切口',
    contrarian: '反直觉切口',
    evergreen: '常青追问',
    narrative: '叙事切口',
    trending: '当下切口',
  }
  const angles: JsonObject[] = []
  for (let index = 0; index < count; index += 1) {
    const entry = facts[index]
    const type = types[index % types.length]
    const claim = truncate(entry.fact.claim, 80)
    const grounded: string[] = [`数据点：${entry.fact.claim}`]
    if (index === 1 && misconceptions.length > 0) {
      grounded.push(`误区：${misconceptions[0].item.myth}`)
    } else if (questions.length > 0) {
      grounded.push(`常见问题：${questions[index % questions.length].question}`)
    }
    if (gaps.length > 0) grounded.push(`未满足缺口：${gaps[index % gaps.length]}`)
    const angleName = `${labels[type]}：${truncate(entry.fact.claim, 18)}（${index + 1}）`
    let hook: string
    if (type === 'data_driven') {
      hook = `先看这组授权资料里的数字：${truncate(entry.fact.claim, 52)}`
    } else if (type === 'contrarian') {
      hook = `别急着下结论——${truncate(entry.fact.claim, 52)}`
    } else if (type === 'evergreen') {
      const question = questions.length > 0 ? `关于“${truncate(questions[index % questions.length].question, 32)}”` : '关于这个主题'
      hook = `${question}，答案藏在：${truncate(entry.fact.claim, 44)}`
    } else if (type === 'narrative') {
      hook = `如果把授权资料串成一个故事，转折点就是：${truncate(entry.fact.claim, 42)}`
    } else {
      hook = `现在重新看这个主题：${truncate(entry.fact.claim, 52)}`
    }
    angles.push({
      name: angleName,
      hook,
      type,
      why_now: `授权来源《${entry.source.title}》记录了：${entry.fact.claim}；该角度直接引用已提供的证据，未引入外部假设。`,
      grounded_in: grounded,
    })
  }
  return angles
}

function schemaMinItems(schema: JsonObject, path: string[], fallback: number): number {
  let current: unknown = schema
  for (const key of path) {
    if (!isPlainObject(current) || !isPlainObject(current.properties)) return fallback
    current = current.properties[key]
  }
  if (isPlainObject(current) && typeof current.minItems === 'number' && Number.isInteger(current.minItems) && current.minItems > 1) {
    return current.minItems
  }
  return fallback
}

function validateMinimumCounts(brief: JsonObject): string[] {
  const failures: string[] = []
  const landscape = isPlainObject(brief.landscape) ? brief.landscape : {}
  const audience = isPlainObject(brief.audience_insights) ? brief.audience_insights : {}
  const existing = Array.isArray(landscape.existing_content) ? landscape.existing_content.length : 0
  const gaps = Array.isArray(landscape.underserved_gaps) ? landscape.underserved_gaps.length : 0
  const dataPoints = Array.isArray(brief.data_points) ? brief.data_points.length : 0
  const questions = Array.isArray(audience.common_questions) ? audience.common_questions.length : 0
  const angles = Array.isArray(brief.angles_discovered) ? brief.angles_discovered.length : 0
  const sources = Array.isArray(brief.sources) ? brief.sources.length : 0
  if (sources < MIN_SOURCES) failures.push(`sources 至少 ${MIN_SOURCES} 条（当前 ${sources}）`)
  if (existing < MIN_EXISTING_CONTENT) failures.push(`landscape.existing_content 至少 ${MIN_EXISTING_CONTENT} 条（当前 ${existing}）`)
  if (gaps < 1) failures.push('landscape.underserved_gaps 至少 1 条')
  if (dataPoints < MIN_DATA_POINTS) failures.push(`data_points 至少 ${MIN_DATA_POINTS} 条（当前 ${dataPoints}）`)
  if (questions < MIN_COMMON_QUESTIONS) failures.push(`audience_insights.common_questions 至少 ${MIN_COMMON_QUESTIONS} 条（当前 ${questions}）`)
  if (angles < MIN_ANGLES) failures.push(`angles_discovered 至少 ${MIN_ANGLES} 个（当前 ${angles}）`)
  return failures
}

function collectUrlEntries(brief: JsonObject): Array<{ path: string; url: string }> {
  const out: Array<{ path: string; url: string }> = []
  const visit = (value: unknown, path: string, fieldName: string | null): void => {
    if (typeof value === 'string') {
      if (fieldName && isUrlField(fieldName)) out.push({ path, url: value })
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`, null))
      return
    }
    if (!isPlainObject(value)) return
    for (const [key, child] of Object.entries(value)) {
      if (key === 'metadata') continue
      visit(child, path ? `${path}.${key}` : key, key)
    }
  }
  visit(brief, '$', null)
  return out
}

function collectFieldUrls(brief: JsonObject, arrayField: string, urlField: string): Array<{ path: string; url: string }> {
  const list = brief[arrayField]
  if (!Array.isArray(list)) return []
  const out: Array<{ path: string; url: string }> = []
  list.forEach((item, index) => {
    if (!isPlainObject(item)) return
    const value = item[urlField]
    if (typeof value === 'string') out.push({ path: `$.${arrayField}[${index}].${urlField}`, url: value })
  })
  return out
}

function isUrlField(key: string): boolean {
  if (key === 'topic_or_url') return false
  return key === 'url' || key.endsWith('_url')
}

function collectEvidenceTexts(brief: JsonObject): string[] {
  const texts: string[] = []
  const push = (value: unknown): void => {
    if (typeof value === 'string' && value.trim()) texts.push(value.trim())
  }
  if (Array.isArray(brief.data_points)) {
    for (const item of brief.data_points) {
      if (isPlainObject(item)) push(item.claim)
    }
  }
  if (isPlainObject(brief.audience_insights)) {
    const audience = brief.audience_insights
    if (Array.isArray(audience.common_questions)) audience.common_questions.forEach(push)
    if (Array.isArray(audience.misconceptions)) {
      for (const item of audience.misconceptions) {
        if (isPlainObject(item)) {
          push(item.myth)
          push(item.reality)
        }
      }
    }
  }
  if (isPlainObject(brief.landscape)) {
    const landscape = brief.landscape
    if (Array.isArray(landscape.underserved_gaps)) landscape.underserved_gaps.forEach(push)
    if (Array.isArray(landscape.saturated_angles)) landscape.saturated_angles.forEach(push)
    if (Array.isArray(landscape.existing_content)) {
      for (const item of landscape.existing_content) {
        if (isPlainObject(item)) {
          push(item.title)
          push(item.angle)
          push(item.what_it_covers)
          push(item.what_it_misses)
        }
      }
    }
  }
  return texts
}

function groundsEvidence(grounded: string, evidenceTexts: string[]): boolean {
  const cleaned = grounded.replace(GROUNDING_PREFIX_PATTERN, '').trim()
  const normalized = normalizeComparableText(cleaned)
  if (normalized.length < 2) return false
  const claimBigrams = toBigrams(normalized)
  for (const evidenceText of evidenceTexts) {
    const evidence = normalizeComparableText(evidenceText)
    if (!evidence) continue
    if (evidence.includes(normalized) || normalized.includes(evidence)) return true
    const evidenceBigrams = toBigrams(evidence)
    let overlap = 0
    for (const gram of claimBigrams) {
      if (evidenceBigrams.has(gram)) overlap += 1
    }
    const threshold = Math.max(3, Math.ceil(Math.min(claimBigrams.size, evidenceBigrams.size) * 0.5))
    if (overlap >= threshold) return true
  }
  return false
}

function normalizeComparableText(value: string): string {
  return value.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
}

function toBigrams(value: string): Set<string> {
  const grams = new Set<string>()
  if (value.length === 1) grams.add(value)
  for (let index = 0; index < value.length - 1; index += 1) {
    grams.add(value.slice(index, index + 2))
  }
  return grams
}

function dedupeStrings(values: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const key = normalizeComparableText(value)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(value)
  }
  return out
}

function nextArtifactRevision(artifacts: VideoArtifactRecord[]): number {
  return artifacts.reduce((max, item) => Math.max(max, item.artifactRevision), 0) + 1
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, Math.max(0, maxLength - 1))}…`
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function isPlainObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isPathInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}
