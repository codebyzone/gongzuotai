import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  normalizeResearchSources,
  ResearchBriefService,
  ResearchError,
  summarizeResearchSources,
} from './ResearchBrief'
import {
  RESEARCH_BRIEF_SYNTHETIC_SCHEMA,
  RESEARCH_DEMO_MANIFEST,
  RESEARCH_MANIFEST_SCHEMA,
  syntheticResearchSources,
} from './ResearchBrief.fixtures'
import { PipelineService } from './PipelineService'
import { ProjectWorkspaceService } from './ProjectWorkspace'
import { SyntheticProjectInitializer } from './ProjectWorkspace.fixtures'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository, type VideoProjectRecord } from '../storage/videoProjectRepository'

const roots: string[] = []
const storages: Array<{ close: () => void }> = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const REAL_ENGINE_ROOT = join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT)
const REAL_ENGINE_REPO = join(REAL_ENGINE_ROOT, 'repo')
const REAL_PYTHON = join(REAL_ENGINE_ROOT, 'venv', 'Scripts', 'python.exe')
const hasRealEngine = existsSync(join(REAL_ENGINE_REPO, 'lib', 'checkpoint.py')) && existsSync(REAL_PYTHON)
const FIXED_NOW = new Date('2026-12-15T08:00:00.000Z')

afterEach(() => {
  for (const storage of storages.splice(0).reverse()) {
    try { storage.close() } catch { /* ignore */ }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function makeTempRoot(prefix: string): string {
  const root = join(tmpdir(), `paipiange-om-${prefix}-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function writeSyntheticEngineRepo(repoDir: string): void {
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  mkdirSync(join(repoDir, 'skills', 'pipelines', 'research'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'research-demo.yaml'), RESEARCH_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), RESEARCH_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(
    join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'),
    JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2),
    'utf8',
  )
  writeFileSync(join(repoDir, 'skills', 'pipelines', 'research', 'research-director.md'), '# Research Director\n\nSynthetic fixture skill.\n', 'utf8')
}

async function createFixture(options: { sources?: unknown; topic?: string } = {}) {
  const root = makeTempRoot('research')
  const dataRoot = join(root, 'data')
  const repoDir = join(root, 'engine', 'repo')
  const projectsRoot = join(root, 'projects')
  writeSyntheticEngineRepo(repoDir)
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  storages.push(storage)
  const repo = new VideoProjectRepository(storage.db)
  const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
  const pipeline = new PipelineService({ repoDir })
  const settings = {
    topic: options.topic ?? '虚构主题：固定时段排练如何提升到场率',
    language: 'zh-CN',
    durationSec: 30,
    aspectRatio: '9:16',
    fps: 24,
    researchSources: options.sources === undefined ? syntheticResearchSources() : options.sources,
  }
  const manifestHash = pipeline.loadManifest('research-demo').manifestHash
  const project = repo.createProject({
    id: randomUUID(),
    title: '虚构研究测试项目',
    pipeline: 'research-demo',
    engineCommit: ENGINE_COMMIT,
    manifestHash,
    settings,
  })
  await workspace.syncProject({
    id: project.id,
    title: project.title,
    pipeline: project.pipeline,
    engineCommit: project.engineCommit,
    manifestHash,
    manifestVersion: '1.0',
    revision: 1,
    settings,
  })
  const service = new ResearchBriefService({ repo, pipeline, workspace, now: () => FIXED_NOW })
  return { root, dataRoot, repoDir, projectsRoot, storage, repo, workspace, pipeline, project, service }
}

async function expectResearchError(promise: Promise<unknown>, code: string): Promise<ResearchError> {
  try {
    await promise
  } catch (cause) {
    expect(cause).toBeInstanceOf(ResearchError)
    expect((cause as ResearchError).code).toBe(code)
    return cause as ResearchError
  }
  throw new Error(`Expected ResearchError ${code}`)
}

function expectResearchErrorSync(fn: () => unknown, code: string): ResearchError {
  try {
    fn()
  } catch (cause) {
    expect(cause).toBeInstanceOf(ResearchError)
    expect((cause as ResearchError).code).toBe(code)
    return cause as ResearchError
  }
  throw new Error(`Expected ResearchError ${code}`)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

describe('ResearchBriefService', () => {
  it('generates a schema-valid grounded research brief offline, persists artifact/event and reads it back', async () => {
    const fixture = await createFixture()
    const result = await fixture.service.generate(fixture.project.id)

    expect(result.networkUsed).toBe(false)
    expect(result.artifact).toMatchObject({
      projectId: fixture.project.id,
      stageKey: 'research',
      type: 'research_brief',
      artifactRevision: 1,
      relativePath: 'artifacts/research_brief.r1.json',
      mime: 'application/json',
    })
    expect(result.artifact.metadata).toMatchObject({
      generationMode: 'offline-grounded-sources',
      networkUsed: false,
      sourceCount: 5,
    })
    const brief = result.brief as Record<string, any>
    expect(brief.version).toBe('1.0')
    expect(brief.research_date).toBe('2026-12-15')
    expect(brief.topic).toBe('虚构主题：固定时段排练如何提升到场率')
    expect(brief.sources.length).toBeGreaterThanOrEqual(5)
    expect(brief.data_points.length).toBeGreaterThanOrEqual(3)
    expect(brief.angles_discovered.length).toBeGreaterThanOrEqual(3)
    expect(brief.landscape.existing_content.length).toBeGreaterThanOrEqual(3)
    expect(brief.audience_insights.common_questions.length).toBeGreaterThanOrEqual(3)
    expect(brief.metadata).toMatchObject({
      generationMode: 'offline-grounded-sources',
      networkUsed: false,
    })
    expect(brief.metadata.scopeNote).toContain('未联网')
    expect(brief.metadata.uncertainties.length).toBeGreaterThanOrEqual(1)
    expect(brief.metadata.uncertainties[0]).toMatchObject({ source_id: expect.any(String), url: expect.any(String) })

    const bibliographyUrls = new Set<string>(brief.sources.map((source: { url: string }) => new URL(source.url).toString()))
    for (const point of brief.data_points as Array<{ source_url: string }>) {
      expect(bibliographyUrls.has(new URL(point.source_url).toString())).toBe(true)
    }
    for (const angle of brief.angles_discovered as Array<{ grounded_in: string[] }>) {
      expect(angle.grounded_in.length).toBeGreaterThan(0)
    }
    expect(new Set(brief.angles_discovered.map((angle: { type: string }) => angle.type)).size).toBeGreaterThanOrEqual(2)

    const filePath = join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'research_brief.r1.json')
    expect(existsSync(filePath)).toBe(true)
    const fileRaw = readFileSync(filePath)
    expect(createHash('sha256').update(fileRaw).digest('hex')).toBe(result.artifact.sha256)
    expect(fileRaw.length).toBe(result.artifact.sizeBytes)
    expect(JSON.parse(fileRaw.toString('utf8'))).toEqual(brief)

    fixture.service.validateResearchBrief(fixture.project.id, brief)
    const read = await fixture.service.read(fixture.project.id)
    expect(read.artifact.id).toBe(result.artifact.id)
    expect(read.brief).toEqual(brief)
    const readExplicit = await fixture.service.read(fixture.project.id, result.artifact.id)
    expect(readExplicit.brief).toEqual(brief)

    const events = fixture.repo.listEvents(fixture.project.id)
    const generatedEvent = events.find((event) => event.eventType === 'research.generated')
    expect(generatedEvent?.payload).toMatchObject({
      artifactId: result.artifact.id,
      artifactRevision: 1,
      relativePath: 'artifacts/research_brief.r1.json',
      networkUsed: false,
    })
    expect(fixture.repo.listCosts(fixture.project.id)).toEqual([])
    expect(fixture.repo.listRuns(fixture.project.id)).toEqual([])
    expect(fixture.repo.listStages(fixture.project.id)).toEqual([])
    expect(fixture.repo.getProject(fixture.project.id)?.revision).toBe(1)
  })

  it('blocks with explicit reasons when authorized sources are missing or insufficient, without writing artifacts', async () => {
    const empty = await createFixture({ sources: [] })
    const emptyError = await expectResearchError(empty.service.generate(empty.project.id), 'RESEARCH_BLOCKED')
    expect(emptyError.details).toMatchObject({ networkUsed: false })
    expect(Array.isArray(emptyError.details?.blockingReasons)).toBe(true)
    expect((emptyError.details?.blockingReasons as string[]).join(' ')).toContain('授权来源')
    expect(empty.repo.listArtifacts(empty.project.id)).toEqual([])
    expect(empty.repo.listEvents(empty.project.id).some((event) => event.eventType === 'research.generated')).toBe(false)
    expect(existsSync(join(empty.projectsRoot, empty.project.id, 'artifacts', 'research_brief.r1.json'))).toBe(false)

    const fourSources = syntheticResearchSources().slice(0, 4)
    const insufficient = await createFixture({ sources: fourSources })
    const insufficientError = await expectResearchError(insufficient.service.generate(insufficient.project.id), 'RESEARCH_BLOCKED')
    expect((insufficientError.details?.blockingReasons as string[]).join(' ')).toContain('5 个授权来源')

    const noFacts = syntheticResearchSources().map((source) => ({ ...source, facts: [] }))
    const noFactsFixture = await createFixture({ sources: noFacts })
    const noFactsError = await expectResearchError(noFactsFixture.service.generate(noFactsFixture.project.id), 'RESEARCH_BLOCKED')
    expect((noFactsError.details?.blockingReasons as string[]).join(' ')).toContain('数据点')
    expect(noFactsFixture.repo.listArtifacts(noFactsFixture.project.id)).toEqual([])
  })

  it('rejects unauthorized sources, missing citations and fabricated grounding during validation and edits', async () => {
    const sources = syntheticResearchSources(true)
    const fixture = await createFixture({ sources })
    const generated = await fixture.service.generate(fixture.project.id)
    const baseBrief = generated.brief as Record<string, any>

    const fakeSource = clone(baseBrief)
    fakeSource.sources[0].url = 'https://untrusted.example.net/fabricated'
    const fakeError = expectResearchErrorSync(
      () => fixture.service.validateResearchBrief(fixture.project.id, fakeSource),
      'RESEARCH_SOURCE_UNAUTHORIZED',
    )
    expect(fakeError.details?.path).toBe('$.sources[0].url')

    const fakeExisting = clone(baseBrief)
    fakeExisting.landscape.existing_content[0].url = 'https://untrusted.example.net/existing'
    expectResearchErrorSync(
      () => fixture.service.validateResearchBrief(fixture.project.id, fakeExisting),
      'RESEARCH_SOURCE_UNAUTHORIZED',
    )

    const missingFromBibliography = clone(baseBrief)
    const extraUrl = sources[5].url as string
    missingFromBibliography.sources = missingFromBibliography.sources.filter((source: { url: string }) => source.url !== extraUrl)
    missingFromBibliography.data_points[0].source_url = extraUrl
    const citationError = expectResearchErrorSync(
      () => fixture.service.validateResearchBrief(fixture.project.id, missingFromBibliography),
      'RESEARCH_CITATION_MISSING',
    )
    expect(citationError.details?.path).toBe('$.data_points[0].source_url')

    const fabricatedGrounding = clone(baseBrief)
    fabricatedGrounding.angles_discovered[0].grounded_in = ['数据点：完全虚构且授权资料中不存在的断言 987654321']
    expectResearchErrorSync(
      () => fixture.service.validateResearchBrief(fixture.project.id, fabricatedGrounding),
      'RESEARCH_CITATION_MISSING',
    )

    const emptyGrounding = clone(baseBrief)
    emptyGrounding.angles_discovered[1].grounded_in = []
    expectResearchErrorSync(
      () => fixture.service.validateResearchBrief(fixture.project.id, emptyGrounding),
      'RESEARCH_CITATION_MISSING',
    )

    const tooFewPoints = clone(baseBrief)
    tooFewPoints.data_points = tooFewPoints.data_points.slice(0, 2)
    expectResearchErrorSync(
      () => fixture.service.validateResearchBrief(fixture.project.id, tooFewPoints),
      'RESEARCH_SCHEMA_INVALID',
    )

    const badDate = clone(baseBrief)
    badDate.research_date = '2026-13-99'
    expectResearchErrorSync(
      () => fixture.service.validateResearchBrief(fixture.project.id, badDate),
      'RESEARCH_SCHEMA_INVALID',
    )

    const badVersion = clone(baseBrief)
    badVersion.version = '2.0'
    expectResearchErrorSync(
      () => fixture.service.validateResearchBrief(fixture.project.id, badVersion),
      'RESEARCH_SCHEMA_INVALID',
    )

    const reviseResult = await expectResearchError(
      fixture.service.revise(fixture.project.id, generated.artifact.id, fakeSource),
      'RESEARCH_SOURCE_UNAUTHORIZED',
    )
    expect(reviseResult.message).toContain('未授权')
    expect(fixture.repo.listArtifacts(fixture.project.id)).toHaveLength(1)
  })

  it('validates authorized source settings and rejects unsafe/private URLs or unsupported fields', () => {
    expect(normalizeResearchSources(undefined)).toEqual([])
    expect(() => normalizeResearchSources('not-an-array')).toThrow(ResearchError)
    const invalidCases: unknown[] = [
      [{ title: 'x', url: 'http://127.0.0.1/internal' }],
      [{ title: 'x', url: 'http://localhost:8080/private' }],
      [{ title: 'x', url: 'http://[::1]/private' }],
      [{ title: 'x', url: 'http://10.0.0.8/internal' }],
      [{ title: 'x', url: 'https://user:pass@example.org/private' }],
      [{ title: 'x', url: 'javascript:alert(1)' }],
      [{ title: 'x', url: 'https://example.org/a', apiKey: 'secret-value' }],
      [{ title: 'x', url: 'https://example.org/a', facts: [{ claim: 'c', extra: true }] }],
      [{ title: 'x', url: 'https://example.org/a', reliability: 'unknown' }],
      [{ title: '', url: 'https://example.org/a' }],
    ]
    for (const value of invalidCases) {
      expectResearchErrorSync(() => normalizeResearchSources(value), 'RESEARCH_SOURCES_INVALID')
    }
    const normalized = normalizeResearchSources(syntheticResearchSources())
    expect(normalized).toHaveLength(5)
    expect(normalized[0].url).toBe('https://example.org/studies/synthetic-rehearsal-a')
    const summary = summarizeResearchSources(syntheticResearchSources())
    expect(summary[0]).toMatchObject({
      id: 'src-a',
      title: '虚构社区排练观察报告 A',
      url: 'https://example.org/studies/synthetic-rehearsal-a',
      reliability: 'primary',
    })
    expect(JSON.stringify(summary)).not.toContain('虚构社区 A 在四周内完成')
  })

  it('lets users revise a research brief into a new artifact revision while preserving old versions and enforcing conflict/read integrity', async () => {
    const fixture = await createFixture()
    const generated = await fixture.service.generate(fixture.project.id)
    const edited = clone(generated.brief) as Record<string, any>
    edited.research_summary = `${edited.research_summary} 人工复核补充：优先验证虚构社区 A 的到场率数据。`
    edited.angles_discovered[0].name = '人工修订角度名称'

    const revised = await fixture.service.revise(fixture.project.id, generated.artifact.id, edited, { expectedArtifactRevision: 1 })
    expect(revised.artifact).toMatchObject({
      projectId: fixture.project.id,
      stageKey: 'research',
      type: 'research_brief',
      artifactRevision: 2,
      relativePath: 'artifacts/research_brief.r2.json',
    })
    expect(revised.previousArtifactId).toBe(generated.artifact.id)
    expect(revised.artifact.metadata).toMatchObject({
      generationMode: 'user-edited',
      networkUsed: false,
      previousArtifactId: generated.artifact.id,
      previousArtifactRevision: 1,
    })
    expect((revised.brief as Record<string, unknown>).research_summary).toContain('人工复核补充')

    const oldFile = join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'research_brief.r1.json')
    const newFile = join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'research_brief.r2.json')
    expect(existsSync(oldFile)).toBe(true)
    expect(existsSync(newFile)).toBe(true)
    expect(createHash('sha256').update(readFileSync(oldFile)).digest('hex')).toBe(generated.artifact.sha256)
    expect(createHash('sha256').update(readFileSync(newFile)).digest('hex')).toBe(revised.artifact.sha256)

    const oldRead = await fixture.service.read(fixture.project.id, generated.artifact.id)
    expect((oldRead.brief as Record<string, unknown>).research_summary).toBe((generated.brief as Record<string, unknown>).research_summary)
    const latestRead = await fixture.service.read(fixture.project.id)
    expect(latestRead.artifact.id).toBe(revised.artifact.id)
    expect((latestRead.brief as Record<string, unknown>).research_summary).toBe(edited.research_summary)

    const updateEvent = fixture.repo.listEvents(fixture.project.id).find((event) => event.eventType === 'research.updated')
    expect(updateEvent?.payload).toMatchObject({
      artifactId: revised.artifact.id,
      previousArtifactId: generated.artifact.id,
      artifactRevision: 2,
      relativePath: 'artifacts/research_brief.r2.json',
    })

    await expectResearchError(
      fixture.service.revise(fixture.project.id, generated.artifact.id, edited),
      'REVISION_CONFLICT',
    )
    await expectResearchError(
      fixture.service.revise(fixture.project.id, revised.artifact.id, edited, { expectedArtifactRevision: 1 }),
      'REVISION_CONFLICT',
    )

    writeFileSync(newFile, '{"tampered":true}\n', 'utf8')
    const corruptError = await expectResearchError(fixture.service.read(fixture.project.id, revised.artifact.id), 'RESEARCH_ARTIFACT_INVALID')
    expect(corruptError.message).toContain('哈希')
  })

  it('reports missing artifacts and missing research stage with stable codes', async () => {
    const fixture = await createFixture()
    await expectResearchError(fixture.service.read(fixture.project.id), 'RESEARCH_ARTIFACT_NOT_FOUND')

    fixture.repo.updateProject(fixture.project.id, 1, { pipeline: 'missing-pipeline' })
    await expectResearchError(fixture.service.generate(fixture.project.id), 'RESEARCH_STAGE_UNAVAILABLE')
  })

  it.skipIf(!hasRealEngine)('generates a schema-valid brief against the real installed pipeline manifest and schema', async () => {
    const root = makeTempRoot('research-real')
    const dataRoot = join(root, 'data')
    const projectsRoot = join(root, 'projects')
    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    storages.push(storage)
    const repo = new VideoProjectRepository(storage.db)
    const workspace = new ProjectWorkspaceService({
      repoDir: REAL_ENGINE_REPO,
      projectsRoot,
      pythonPath: REAL_PYTHON,
      timeoutMs: 30_000,
    })
    const pipeline = new PipelineService({ repoDir: REAL_ENGINE_REPO })
    const manifestHash = pipeline.loadManifest('animated-explainer').manifestHash
    const settings = {
      topic: '真实上游 schema 验证：虚构社区排练',
      language: 'zh-CN',
      durationSec: 30,
      aspectRatio: '16:9',
      fps: 24,
      researchSources: syntheticResearchSources(),
    }
    const project = repo.createProject({
      id: randomUUID(),
      title: '真实上游研究简报项目',
      pipeline: 'animated-explainer',
      engineCommit: ENGINE_COMMIT,
      manifestHash,
      settings,
    })
    await workspace.syncProject({
      id: project.id,
      title: project.title,
      pipeline: project.pipeline,
      engineCommit: project.engineCommit,
      manifestHash,
      manifestVersion: '2.0',
      revision: 1,
      settings,
    })
    const service = new ResearchBriefService({ repo, pipeline, workspace, now: () => FIXED_NOW })
    const result = await service.generate(project.id)
    const brief = result.brief as Record<string, any>
    expect(brief.sources.length).toBeGreaterThanOrEqual(5)
    expect(brief.data_points.length).toBeGreaterThanOrEqual(3)
    expect(brief.angles_discovered.length).toBeGreaterThanOrEqual(3)
    expect(brief.landscape.existing_content.length).toBeGreaterThanOrEqual(3)
    expect(brief.metadata.networkUsed).toBe(false)
    service.validateResearchBrief(project.id, brief)
    expect(existsSync(join(projectsRoot, project.id, 'artifacts', 'research_brief.r1.json'))).toBe(true)
  }, 45_000)
})
