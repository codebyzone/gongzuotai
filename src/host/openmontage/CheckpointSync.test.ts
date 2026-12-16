import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { CheckpointSync, CheckpointSyncError } from './CheckpointSync'

const STAGE_ORDER = ['research', 'proposal', 'script', 'scene_plan', 'assets', 'edit', 'compose', 'publish']
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

interface Harness {
  root: string
  projectsRoot: string
  storage: PaipiangeDatabase
  repo: VideoProjectRepository
  sync: CheckpointSync
  close(): void
}

async function createHarness(options: { maxCheckpointBytes?: number; maxEventPayloadBytes?: number } = {}): Promise<Harness> {
  const root = mkdtempSync(join(tmpdir(), 'paipiange-checkpoint-sync-'))
  roots.push(root)
  const projectsRoot = join(root, 'projects')
  mkdirSync(projectsRoot, { recursive: true })
  const storage = await PaipiangeDatabase.open({ dataRoot: join(root, 'data'), seedBuiltin: false })
  const repo = new VideoProjectRepository(storage.db)
  const sync = new CheckpointSync({ repo, projectsRoot, ...options })
  let closed = false
  return {
    root,
    projectsRoot,
    storage,
    repo,
    sync,
    close() {
      if (closed) return
      closed = true
      storage.close()
    },
  }
}

function createProject(harness: Harness, id = 'proj-1', stageKeys: string[] = ['research', 'proposal', 'script']) {
  harness.repo.createProject({
    id,
    title: '匿名合成视频项目',
    pipeline: 'animated-explainer',
    engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
  })
  for (const stageKey of stageKeys) harness.repo.ensureStage(id, stageKey, 1)
}

function createRun(harness: Harness, projectId = 'proj-1', stageKey = 'research', stageRevision = 1, runId = 'run-1') {
  return harness.repo.acquireRun({
    runId,
    projectId,
    stageKey,
    stageRevision,
    leaseOwner: 'fixture-worker',
    leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  })
}

function checkpointDoc(projectId: string, stage: string, overrides: Record<string, unknown> = {}) {
  return {
    version: '1.0',
    project_id: projectId,
    pipeline_type: 'animated-explainer',
    stage,
    status: 'completed',
    timestamp: '2026-12-15T12:00:00.000Z',
    artifacts: {
      research_brief: {
        topic: '合成测试话题',
        facts: ['虚构事实'],
        pages: [{ page_no: 1, page_type: 'cover', title: '封面页', visual_brief: '合成插画' }],
      },
    },
    metadata: { revision: 1 },
    ...overrides,
  }
}

function writeCheckpoint(projectsRoot: string, projectId: string, stage: string, doc: unknown, fileName = `checkpoint_${stage}.json`) {
  const dir = join(projectsRoot, projectId)
  mkdirSync(dir, { recursive: true })
  const abs = join(dir, fileName)
  const raw = typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2)
  writeFileSync(abs, raw, 'utf8')
  return { abs, ref: `${projectId}/${fileName}`, raw }
}

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) out[key] = canonicalize((value as Record<string, unknown>)[key])
    return out
  }
  return value
}

describe('T12 CheckpointSync', () => {
  it('applies a schema-valid checkpoint, indexes inline artifacts, persists an event and is idempotent', async () => {
    const harness = await createHarness()
    try {
      createProject(harness)
      createRun(harness)
      const doc = checkpointDoc('proj-1', 'research', { metadata: { revision: 1, runId: 'run-1' } })
      const file = writeCheckpoint(harness.projectsRoot, 'proj-1', 'research', doc)
      const originalBytes = readFileSync(file.abs)

      const result = harness.sync.syncCheckpoint({
        projectId: 'proj-1',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: file.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(result.status).toBe('applied')
      expect(result.code).toBeNull()
      expect(result.checkpointSha256).toBe(sha256(originalBytes))
      expect(result.stage).toMatchObject({
        projectId: 'proj-1',
        stageKey: 'research',
        stageRevision: 1,
        status: 'succeeded',
        checkpointRef: file.ref,
        checkpointHash: sha256(originalBytes),
        errorCode: null,
      })
      expect(result.artifacts).toHaveLength(1)
      const artifact = result.artifacts[0]
      expect(artifact).toMatchObject({
        projectId: 'proj-1',
        stageKey: 'research',
        type: 'research_brief',
        artifactRevision: 1,
        relativePath: file.ref,
        mime: 'application/json',
      })
      expect(artifact.sha256).toBe(sha256(JSON.stringify(canonicalize(doc.artifacts.research_brief))))
      expect(artifact.sha256).not.toBe(result.checkpointSha256)
      expect(artifact.metadata).toMatchObject({
        source: 'checkpoint',
        inline: true,
        artifactName: 'research_brief',
        checkpointRef: file.ref,
        checkpointSha256: sha256(originalBytes),
        stageKey: 'research',
        stageRevision: 1,
      })
      expect(result.artifactsSkipped).toBe(0)
      expect(result.event).toMatchObject({
        projectId: 'proj-1',
        runId: 'run-1',
        eventType: 'checkpoint.synced',
        payload: {
          source: 'checkpoint',
          stageKey: 'research',
          stageRevision: 1,
          checkpointRef: file.ref,
          checkpointSha256: sha256(originalBytes),
          checkpointStatus: 'completed',
          runId: 'run-1',
          artifactsIndexed: 1,
          artifactsSkipped: 0,
        },
      })

      const stage = harness.repo.getStage('proj-1', 'research', 1)
      expect(stage?.status).toBe('succeeded')
      expect(harness.repo.listArtifacts('proj-1')).toHaveLength(1)
      expect(harness.repo.listEvents('proj-1')).toHaveLength(1)

      const duplicate = harness.sync.syncCheckpoint({
        projectId: 'proj-1',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: file.ref,
        stageOrder: STAGE_ORDER,
        runId: 'run-1',
      })
      expect(duplicate).toMatchObject({ status: 'duplicate', code: null, artifacts: [], artifactsSkipped: 0, event: null })
      expect(harness.repo.listArtifacts('proj-1')).toHaveLength(1)
      expect(harness.repo.listEvents('proj-1')).toHaveLength(1)
      expect(readFileSync(file.abs).equals(originalBytes)).toBe(true)
    } finally {
      harness.close()
    }
  })

  it('recovers a crash snapshot after reopen and retries cleanly after a SQLite transaction failure', async () => {
    const harness = await createHarness()
    try {
      createProject(harness, 'proj-crash')
      createRun(harness, 'proj-crash', 'research', 1, 'run-crash')
      const file = writeCheckpoint(harness.projectsRoot, 'proj-crash', 'research', checkpointDoc('proj-crash', 'research'))
      // Simulate a crash after the upstream file was written but before SQLite sync.
      harness.close()
      const storage = await PaipiangeDatabase.open({ dataRoot: join(harness.root, 'data'), seedBuiltin: false })
      const repo = new VideoProjectRepository(storage.db)
      const sync = new CheckpointSync({ repo, projectsRoot: harness.projectsRoot })
      try {
        const result = sync.syncCheckpoint({
          projectId: 'proj-crash',
          stageKey: 'research',
          stageRevision: 1,
          checkpointRef: file.ref,
          stageOrder: STAGE_ORDER,
        })
        expect(result.status).toBe('applied')
        expect(repo.listArtifacts('proj-crash')).toHaveLength(1)
        expect(repo.listEvents('proj-crash')).toHaveLength(1)
        expect(sync.syncCheckpoint({
          projectId: 'proj-crash',
          stageKey: 'research',
          stageRevision: 1,
          checkpointRef: file.ref,
          stageOrder: STAGE_ORDER,
        }).status).toBe('duplicate')
      } finally {
        storage.close()
      }
    } finally {
      harness.close()
    }

    const dbHarness = await createHarness()
    try {
      createProject(dbHarness, 'proj-db')
      createRun(dbHarness, 'proj-db', 'research', 1, 'run-db')
      const file = writeCheckpoint(dbHarness.projectsRoot, 'proj-db', 'research', checkpointDoc('proj-db', 'research'))
      dbHarness.storage.db.exec(`
        CREATE TRIGGER fail_checkpoint_artifact_insert
        BEFORE INSERT ON video_project_artifacts
        BEGIN
          SELECT RAISE(ABORT, 'injected artifact failure');
        END;
      `)
      let thrown: unknown
      try {
        dbHarness.sync.syncCheckpoint({
          projectId: 'proj-db',
          stageKey: 'research',
          stageRevision: 1,
          checkpointRef: file.ref,
          stageOrder: STAGE_ORDER,
        })
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(CheckpointSyncError)
      expect(thrown).toMatchObject({ code: 'SQLITE_SYNC_FAILED', retryable: true })
      expect(dbHarness.repo.getStage('proj-db', 'research', 1)).toMatchObject({ status: 'pending', checkpointRef: null, checkpointHash: null })
      expect(dbHarness.repo.listArtifacts('proj-db')).toEqual([])
      expect(dbHarness.repo.listEvents('proj-db')).toEqual([])

      dbHarness.storage.db.exec('DROP TRIGGER fail_checkpoint_artifact_insert')
      const retried = dbHarness.sync.syncCheckpoint({
        projectId: 'proj-db',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: file.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(retried.status).toBe('applied')
      expect(dbHarness.repo.listArtifacts('proj-db')).toHaveLength(1)
      expect(dbHarness.repo.listEvents('proj-db')).toHaveLength(1)
    } finally {
      dbHarness.close()
    }
  })

  it('treats missing checkpoint files as retryable read failures and applies after the file appears', async () => {
    const harness = await createHarness()
    try {
      createProject(harness)
      createRun(harness)
      const ref = 'proj-1/checkpoint_research.json'
      let thrown: unknown
      try {
        harness.sync.syncCheckpoint({ projectId: 'proj-1', stageKey: 'research', stageRevision: 1, checkpointRef: ref, stageOrder: STAGE_ORDER })
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(CheckpointSyncError)
      expect(thrown).toMatchObject({ code: 'CHECKPOINT_READ_FAILED', retryable: true })
      expect(harness.repo.getStage('proj-1', 'research', 1)?.status).toBe('pending')

      writeCheckpoint(harness.projectsRoot, 'proj-1', 'research', checkpointDoc('proj-1', 'research'))
      const retried = harness.sync.syncCheckpoint({ projectId: 'proj-1', stageKey: 'research', stageRevision: 1, checkpointRef: ref, stageOrder: STAGE_ORDER })
      expect(retried.status).toBe('applied')
    } finally {
      harness.close()
    }
  })

  it('reports corrupt, schema-invalid, hash-mismatched and identity-conflicted checkpoints without touching files or stage state', async () => {
    const harness = await createHarness()
    try {
      createProject(harness)
      createRun(harness)
      const base = { projectId: 'proj-1', stageKey: 'research', stageRevision: 1, stageOrder: STAGE_ORDER }
      const assertUntouched = (fileBytes: Buffer, fileAbs: string) => {
        expect(readFileSync(fileAbs).equals(fileBytes)).toBe(true)
        expect(harness.repo.getStage('proj-1', 'research', 1)).toMatchObject({
          status: 'pending',
          checkpointRef: null,
          checkpointHash: null,
        })
        expect(harness.repo.listArtifacts('proj-1')).toEqual([])
      }

      const corrupt = writeCheckpoint(harness.projectsRoot, 'proj-1', 'research', '{truncated-json', 'corrupt.json')
      const corruptBytes = readFileSync(corrupt.abs)
      const corruptResult = harness.sync.syncCheckpoint({ ...base, checkpointRef: corrupt.ref })
      expect(corruptResult).toMatchObject({
        status: 'corrupt',
        code: 'CHECKPOINT_CORRUPT',
        retryable: true,
        checkpointSha256: sha256(corruptBytes),
      })
      expect(corruptResult.event?.eventType).toBe('checkpoint.corrupt')
      assertUntouched(corruptBytes, corrupt.abs)

      const invalidDoc = checkpointDoc('proj-1', 'research', { status: 'unknown-status' })
      const invalid = writeCheckpoint(harness.projectsRoot, 'proj-1', 'research', invalidDoc, 'invalid.json')
      const invalidBytes = readFileSync(invalid.abs)
      const invalidResult = harness.sync.syncCheckpoint({ ...base, checkpointRef: invalid.ref })
      expect(invalidResult).toMatchObject({ status: 'corrupt', code: 'CHECKPOINT_SCHEMA_INVALID', retryable: false })
      expect(invalidResult.event?.eventType).toBe('checkpoint.corrupt')
      assertUntouched(invalidBytes, invalid.abs)

      const extraKey = writeCheckpoint(
        harness.projectsRoot,
        'proj-1',
        'research',
        checkpointDoc('proj-1', 'research', { unexpected: true }),
        'extra-key.json',
      )
      expect(harness.sync.syncCheckpoint({ ...base, checkpointRef: extraKey.ref })).toMatchObject({
        status: 'corrupt',
        code: 'CHECKPOINT_SCHEMA_INVALID',
      })

      const wrongProject = writeCheckpoint(harness.projectsRoot, 'proj-1', 'research', checkpointDoc('other-project', 'research'), 'wrong-project.json')
      const wrongProjectResult = harness.sync.syncCheckpoint({ ...base, checkpointRef: wrongProject.ref })
      expect(wrongProjectResult).toMatchObject({ status: 'conflict', code: 'CHECKPOINT_PROJECT_MISMATCH' })
      expect(wrongProjectResult.event?.eventType).toBe('checkpoint.conflict')

      const wrongPipeline = writeCheckpoint(
        harness.projectsRoot,
        'proj-1',
        'research',
        checkpointDoc('proj-1', 'research', { pipeline_type: 'other-pipeline' }),
        'wrong-pipeline.json',
      )
      expect(harness.sync.syncCheckpoint({ ...base, checkpointRef: wrongPipeline.ref })).toMatchObject({
        status: 'conflict',
        code: 'CHECKPOINT_PIPELINE_MISMATCH',
      })

      const wrongStage = writeCheckpoint(harness.projectsRoot, 'proj-1', 'research', checkpointDoc('proj-1', 'proposal'), 'wrong-stage.json')
      expect(harness.sync.syncCheckpoint({ ...base, checkpointRef: wrongStage.ref })).toMatchObject({
        status: 'conflict',
        code: 'CHECKPOINT_STAGE_MISMATCH',
      })

      const valid = writeCheckpoint(harness.projectsRoot, 'proj-1', 'research', checkpointDoc('proj-1', 'research'), 'valid.json')
      const validBytes = readFileSync(valid.abs)
      const mismatch = harness.sync.syncCheckpoint({ ...base, checkpointRef: valid.ref, expectedSha256: '0'.repeat(64) })
      expect(mismatch).toMatchObject({
        status: 'hash_mismatch',
        code: 'CHECKPOINT_HASH_MISMATCH',
        retryable: true,
        checkpointSha256: sha256(validBytes),
      })
      assertUntouched(validBytes, valid.abs)

      const hashed = harness.sync.syncCheckpoint({ ...base, checkpointRef: valid.ref, expectedSha256: sha256(validBytes).toUpperCase() })
      expect(hashed.status).toBe('applied')

      for (const badRef of ['../outside.json', 'C:/outside.json', '/etc/passwd', 'proj-1/../outside.json']) {
        expect(() => harness.sync.syncCheckpoint({ ...base, checkpointRef: badRef })).toThrowError(CheckpointSyncError)
      }

      const small = new CheckpointSync({ repo: harness.repo, projectsRoot: harness.projectsRoot, maxCheckpointBytes: 16 })
      const oversized = writeCheckpoint(harness.projectsRoot, 'proj-1', 'research', checkpointDoc('proj-1', 'research'), 'oversized.json')
      const oversizedBytes = readFileSync(oversized.abs)
      const oversizedResult = small.syncCheckpoint({ ...base, checkpointRef: oversized.ref })
      expect(oversizedResult).toMatchObject({ status: 'corrupt', code: 'CHECKPOINT_TOO_LARGE', retryable: false })
      expect(readFileSync(oversized.abs).equals(oversizedBytes)).toBe(true)
    } finally {
      harness.close()
    }
  })

  it('never lets an older stage revision overwrite newer stage state or artifacts', async () => {
    const harness = await createHarness()
    try {
      createProject(harness, 'proj-stale', ['research'])
      harness.repo.ensureStage('proj-stale', 'research', 2)
      createRun(harness, 'proj-stale', 'research', 2, 'run-rev2')
      const rev2Doc = checkpointDoc('proj-stale', 'research', {
        artifacts: { research_brief: { topic: '新版本话题', facts: ['新版本'] } },
      })
      const rev2 = writeCheckpoint(harness.projectsRoot, 'proj-stale', 'research', rev2Doc, 'checkpoint_research_rev2.json')
      const applied = harness.sync.syncCheckpoint({
        projectId: 'proj-stale',
        stageKey: 'research',
        stageRevision: 2,
        checkpointRef: rev2.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(applied.status).toBe('applied')
      expect(applied.artifacts[0].artifactRevision).toBe(2)
      const rev2StageBefore = harness.repo.getStage('proj-stale', 'research', 2)
      const rev2ArtifactBefore = harness.repo.listArtifacts('proj-stale')[0]

      const rev1Doc = checkpointDoc('proj-stale', 'research', {
        artifacts: { research_brief: { topic: '旧版本话题', facts: ['旧版本'] } },
      })
      const rev1 = writeCheckpoint(harness.projectsRoot, 'proj-stale', 'research', rev1Doc, 'checkpoint_research_rev1.json')
      const rev1Bytes = readFileSync(rev1.abs)
      const stale = harness.sync.syncCheckpoint({
        projectId: 'proj-stale',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: rev1.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(stale).toMatchObject({ status: 'stale', code: 'CHECKPOINT_STALE_REVISION' })
      expect(stale.event?.eventType).toBe('checkpoint.stale')
      expect(harness.repo.getStage('proj-stale', 'research', 1)).toMatchObject({ status: 'pending', checkpointRef: null })
      expect(harness.repo.getStage('proj-stale', 'research', 2)).toEqual(rev2StageBefore)
      expect(harness.repo.listArtifacts('proj-stale')).toEqual([rev2ArtifactBefore])
      expect(readFileSync(rev1.abs).equals(rev1Bytes)).toBe(true)
    } finally {
      harness.close()
    }

    const artifactHarness = await createHarness()
    try {
      createProject(artifactHarness, 'proj-art')
      createRun(artifactHarness, 'proj-art', 'research', 1, 'run-art')
      const existing = artifactHarness.repo.createArtifact({
        projectId: 'proj-art',
        stageKey: 'research',
        type: 'research_brief',
        artifactRevision: 2,
        relativePath: 'proj-art/checkpoint_research.json',
        sha256: 'a'.repeat(64),
        mime: 'application/json',
        sizeBytes: 10,
        metadata: { synthetic: true },
      })
      const file = writeCheckpoint(artifactHarness.projectsRoot, 'proj-art', 'research', checkpointDoc('proj-art', 'research'))
      const result = artifactHarness.sync.syncCheckpoint({
        projectId: 'proj-art',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: file.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(result).toMatchObject({ status: 'stale', code: 'CHECKPOINT_STALE_ARTIFACT' })
      expect(artifactHarness.repo.listArtifacts('proj-art')).toEqual([existing])
      expect(artifactHarness.repo.getStage('proj-art', 'research', 1)?.status).toBe('pending')
    } finally {
      artifactHarness.close()
    }
  })

  it('detects external edits to an applied checkpoint or indexed artifact without overwriting anything', async () => {
    const harness = await createHarness()
    try {
      createProject(harness)
      createRun(harness)
      const doc = checkpointDoc('proj-1', 'research', { artifacts: { research_brief: { topic: '原始话题' } } })
      const file = writeCheckpoint(harness.projectsRoot, 'proj-1', 'research', doc)
      const input = { projectId: 'proj-1', stageKey: 'research', stageRevision: 1, checkpointRef: file.ref, stageOrder: STAGE_ORDER }
      expect(harness.sync.syncCheckpoint(input).status).toBe('applied')
      const stageBefore = harness.repo.getStage('proj-1', 'research', 1)
      const artifactBefore = harness.repo.listArtifacts('proj-1')

      const editedBytes = Buffer.from(JSON.stringify(checkpointDoc('proj-1', 'research', { artifacts: { research_brief: { topic: '外部编辑话题' } } }), null, 2))
      writeFileSync(file.abs, editedBytes)
      const conflict = harness.sync.syncCheckpoint(input)
      expect(conflict).toMatchObject({ status: 'conflict', code: 'CHECKPOINT_EXTERNAL_EDIT' })
      expect(conflict.event?.eventType).toBe('checkpoint.external_edit')
      expect(harness.repo.getStage('proj-1', 'research', 1)).toEqual(stageBefore)
      expect(harness.repo.listArtifacts('proj-1')).toEqual(artifactBefore)
      expect(readFileSync(file.abs).equals(editedBytes)).toBe(true)

      // Restore the original file: exact same hash is treated as an idempotent duplicate.
      writeFileSync(file.abs, file.raw, 'utf8')
      expect(harness.sync.syncCheckpoint(input).status).toBe('duplicate')
    } finally {
      harness.close()
    }

    const artifactHarness = await createHarness()
    try {
      createProject(artifactHarness, 'proj-conflict')
      createRun(artifactHarness, 'proj-conflict', 'research', 1, 'run-conflict')
      const doc = checkpointDoc('proj-conflict', 'research', { artifacts: { research_brief: { topic: '冲突话题' } } })
      const file = writeCheckpoint(artifactHarness.projectsRoot, 'proj-conflict', 'research', doc)
      artifactHarness.repo.createArtifact({
        projectId: 'proj-conflict',
        stageKey: 'research',
        type: 'research_brief',
        artifactRevision: 1,
        relativePath: file.ref,
        sha256: 'b'.repeat(64),
        mime: 'application/json',
        sizeBytes: 1,
        metadata: { synthetic: true },
      })
      const result = artifactHarness.sync.syncCheckpoint({
        projectId: 'proj-conflict',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: file.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(result).toMatchObject({ status: 'conflict', code: 'CHECKPOINT_ARTIFACT_CONFLICT' })
      expect(result.event?.eventType).toBe('checkpoint.external_edit')
      expect(artifactHarness.repo.getStage('proj-conflict', 'research', 1)?.status).toBe('pending')
      expect(artifactHarness.repo.listArtifacts('proj-conflict')).toHaveLength(1)
    } finally {
      artifactHarness.close()
    }
  })

  it('enforces stage order for prerequisites and rejects late checkpoints after later stages advanced', async () => {
    const harness = await createHarness()
    try {
      createProject(harness, 'proj-order')
      createRun(harness, 'proj-order', 'proposal', 1, 'run-order')
      const proposalDoc = checkpointDoc('proj-order', 'proposal', { artifacts: { proposal_packet: { concept: '合成方案' } } })
      const proposalFile = writeCheckpoint(harness.projectsRoot, 'proj-order', 'proposal', proposalDoc)
      const proposalInput = {
        projectId: 'proj-order',
        stageKey: 'proposal',
        stageRevision: 1,
        checkpointRef: proposalFile.ref,
        stageOrder: STAGE_ORDER,
      }
      const early = harness.sync.syncCheckpoint(proposalInput)
      expect(early).toMatchObject({ status: 'out_of_order', code: 'CHECKPOINT_OUT_OF_ORDER' })
      expect(early.event?.eventType).toBe('checkpoint.out_of_order')
      expect(harness.repo.getStage('proj-order', 'proposal', 1)?.status).toBe('pending')

      harness.repo.transitionStage({ projectId: 'proj-order', stageKey: 'research', stageRevision: 1, status: 'succeeded' })
      expect(harness.sync.syncCheckpoint(proposalInput).status).toBe('applied')

      const researchDoc = checkpointDoc('proj-order', 'research', { artifacts: { research_brief: { topic: '迟到话题' } } })
      const researchFile = writeCheckpoint(harness.projectsRoot, 'proj-order', 'research', researchDoc)
      const late = harness.sync.syncCheckpoint({
        projectId: 'proj-order',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: researchFile.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(late).toMatchObject({ status: 'out_of_order', code: 'CHECKPOINT_OUT_OF_ORDER' })
      expect(harness.repo.getStage('proj-order', 'research', 1)).toMatchObject({ status: 'succeeded', checkpointRef: null })
      expect(harness.repo.getStage('proj-order', 'proposal', 1)?.status).toBe('succeeded')
    } finally {
      harness.close()
    }
  })

  it('maps awaiting_human/in_progress/failed statuses and validates runId ownership', async () => {
    const harness = await createHarness()
    try {
      createProject(harness, 'proj-status', ['research', 'proposal', 'script'])
      createRun(harness, 'proj-status', 'research', 1, 'run-research')

      const awaiting = writeCheckpoint(
        harness.projectsRoot,
        'proj-status',
        'research',
        checkpointDoc('proj-status', 'research', { status: 'awaiting_human', metadata: { runId: 'run-research' } }),
        'checkpoint_awaiting.json',
      )
      const awaitingResult = harness.sync.syncCheckpoint({
        projectId: 'proj-status',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: awaiting.ref,
        stageOrder: STAGE_ORDER,
        runId: 'run-research',
      })
      expect(awaitingResult.status).toBe('applied')
      expect(awaitingResult.stage?.status).toBe('awaiting_approval')
      expect(awaitingResult.event?.runId).toBe('run-research')
      expect(awaitingResult.artifacts).toHaveLength(1)

      harness.repo.completeRun('run-research', 'succeeded')
      createRunForSecondStage(harness, 'proj-status', 'proposal', 1, 'run-proposal')
      const inProgressProject = checkpointDoc('proj-status', 'proposal', { status: 'in_progress', artifacts: {}, metadata: { runId: 'run-proposal' } })
      const inProgressFile = writeCheckpoint(harness.projectsRoot, 'proj-status', 'proposal', inProgressProject, 'checkpoint_proposal.json')
      const inProgress = harness.sync.syncCheckpoint({
        projectId: 'proj-status',
        stageKey: 'proposal',
        stageRevision: 1,
        checkpointRef: inProgressFile.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(inProgress.status).toBe('applied')
      expect(inProgress.stage?.status).toBe('running')
      expect(inProgress.artifacts).toEqual([])

      const failedFile = writeCheckpoint(
        harness.projectsRoot,
        'proj-status',
        'script',
        checkpointDoc('proj-status', 'script', { status: 'failed', error: 'synthetic failure', artifacts: {} }),
        'checkpoint_script_failed.json',
      )
      const failed = harness.sync.syncCheckpoint({
        projectId: 'proj-status',
        stageKey: 'script',
        stageRevision: 1,
        checkpointRef: failedFile.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(failed.status).toBe('applied')
      expect(failed.stage).toMatchObject({ status: 'failed', errorCode: 'CHECKPOINT_FAILED' })
      expect(failed.artifacts).toEqual([])

      const runInputMismatch = writeCheckpoint(
        harness.projectsRoot,
        'proj-status',
        'research',
        checkpointDoc('proj-status', 'research', { status: 'completed', metadata: { runId: 'run-proposal' } }),
        'checkpoint_run_mismatch.json',
      )
      const mismatch = harness.sync.syncCheckpoint({
        projectId: 'proj-status',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: runInputMismatch.ref,
        stageOrder: STAGE_ORDER,
        runId: 'run-research',
      })
      expect(mismatch).toMatchObject({ status: 'conflict', code: 'CHECKPOINT_RUN_MISMATCH' })
      expect(mismatch.event?.eventType).toBe('checkpoint.conflict')

      const noRun = writeCheckpoint(
        harness.projectsRoot,
        'proj-status',
        'script',
        checkpointDoc('proj-status', 'script', { metadata: { runId: 'run-missing' } }),
        'checkpoint_missing_run.json',
      )
      const noRunResult = harness.sync.syncCheckpoint({
        projectId: 'proj-status',
        stageKey: 'script',
        stageRevision: 1,
        checkpointRef: noRun.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(noRunResult).toMatchObject({ status: 'conflict', code: 'RUN_NOT_FOUND' })

      expect(() => harness.sync.syncCheckpoint({
        projectId: 'proj-status',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: runInputMismatch.ref,
        stageOrder: STAGE_ORDER,
        runId: 'run-not-there',
      })).toThrowError(expect.objectContaining({ code: 'RUN_NOT_FOUND' }))
    } finally {
      harness.close()
    }
  })

  it('indexes referenced artifact files with real hashes and blocks path escapes and missing artifact files', async () => {
    const harness = await createHarness()
    try {
      createProject(harness, 'proj-files')
      createRun(harness, 'proj-files', 'research', 1, 'run-files')
      const projectDir = join(harness.projectsRoot, 'proj-files')
      mkdirSync(join(projectDir, 'artifacts'), { recursive: true })
      const scriptBytes = Buffer.from(JSON.stringify({ title: '合成脚本', shots: [{ id: 's1', duration: 3 }] }), 'utf8')
      writeFileSync(join(projectDir, 'artifacts', 'script.json'), scriptBytes)
      const doc = checkpointDoc('proj-files', 'research', {
        artifacts: {
          script: 'artifacts/script.json',
          research_brief: { topic: '合成话题' },
        },
      })
      const file = writeCheckpoint(harness.projectsRoot, 'proj-files', 'research', doc)
      const result = harness.sync.syncCheckpoint({
        projectId: 'proj-files',
        stageKey: 'research',
        stageRevision: 1,
        checkpointRef: file.ref,
        stageOrder: STAGE_ORDER,
      })
      expect(result.status).toBe('applied')
      expect(result.artifacts).toHaveLength(2)
      const script = result.artifacts.find((item) => item.type === 'script')
      const brief = result.artifacts.find((item) => item.type === 'research_brief')
      expect(script).toMatchObject({
        relativePath: 'proj-files/artifacts/script.json',
        sha256: sha256(scriptBytes),
        mime: 'application/json',
        sizeBytes: scriptBytes.length,
      })
      expect(script?.metadata).toMatchObject({ source: 'artifact-file', inline: false, artifactName: 'script' })
      expect(brief?.relativePath).toBe(file.ref)
      expect(brief?.metadata).toMatchObject({ source: 'checkpoint', inline: true })
      expect(readFileSync(join(projectDir, 'artifacts', 'script.json')).equals(scriptBytes)).toBe(true)

      const escapeDoc = checkpointDoc('proj-files', 'proposal', { artifacts: { script: '../outside.json' } })
      const escape = writeCheckpoint(harness.projectsRoot, 'proj-files', 'proposal', escapeDoc, 'checkpoint_escape.json')
      expect(() => harness.sync.syncCheckpoint({
        projectId: 'proj-files',
        stageKey: 'proposal',
        stageRevision: 1,
        checkpointRef: escape.ref,
        stageOrder: STAGE_ORDER,
      })).toThrowError(expect.objectContaining({ code: 'CHECKPOINT_PATH_ESCAPE' }))

      const missingDoc = checkpointDoc('proj-files', 'proposal', { artifacts: { script: 'artifacts/missing.json' } })
      const missing = writeCheckpoint(harness.projectsRoot, 'proj-files', 'proposal', missingDoc, 'checkpoint_missing_artifact.json')
      expect(() => harness.sync.syncCheckpoint({
        projectId: 'proj-files',
        stageKey: 'proposal',
        stageRevision: 1,
        checkpointRef: missing.ref,
        stageOrder: STAGE_ORDER,
      })).toThrowError(expect.objectContaining({ code: 'CHECKPOINT_READ_FAILED', retryable: true }))
    } finally {
      harness.close()
    }
  })

  it('persists bridge events idempotently in sequence order with redacted payloads', async () => {
    const harness = await createHarness()
    try {
      createProject(harness, 'proj-events', ['research'])
      createProject(harness, 'proj-other', ['research'])
      createRun(harness, 'proj-events', 'research', 1, 'run-events')
      createRun(harness, 'proj-other', 'research', 1, 'run-other')
      const event = {
        projectId: 'proj-events',
        runId: 'run-events',
        seq: 1,
        type: 'tool.started',
        ts: '2026-12-15T12:00:00.000Z',
        payload: {
          toolName: 'video_trimmer',
          apiKey: 'unit-test-secret-value',
          note: 'C:\\Users\\fixtureuser\\private.txt /home/fixtureuser/secret',
          long: 'x'.repeat(3000),
          nested: { authorization: 'Bearer fixture-token-value' },
        },
      }
      const first = harness.sync.persistBridgeEvent(event)
      expect(first.status).toBe('persisted')
      expect(first.event).toMatchObject({
        projectId: 'proj-events',
        runId: 'run-events',
        seq: 1,
        eventType: 'bridge.tool.started',
        payload: {
          source: 'bridge',
          bridgeSeq: 1,
          bridgeType: 'tool.started',
          bridgeTs: '2026-12-15T12:00:00.000Z',
          truncated: true,
        },
      })
      const data = first.event?.payload.data as Record<string, unknown>
      expect(data.toolName).toBe('video_trimmer')
      expect(data.apiKey).toBe('[REDACTED]')
      expect(data.note).toContain('[USER]')
      expect(String(data.note)).not.toContain('fixtureuser')
      expect(String(data.long).length).toBeLessThan(2100)
      expect(data.nested).toEqual({ authorization: '[REDACTED]' })
      const serialized = JSON.stringify(first.event)
      expect(serialized).not.toContain('unit-test-secret-value')
      expect(serialized).not.toContain('fixture-token-value')
      expect(serialized).not.toContain('fixtureuser')

      expect(harness.sync.persistBridgeEvent(event)).toEqual({ status: 'duplicate', event: null })
      expect(harness.repo.listEvents('proj-events')).toHaveLength(1)

      const seq3 = harness.sync.persistBridgeEvent({
        projectId: 'proj-events',
        runId: 'run-events',
        seq: 3,
        type: 'tool.finished',
        ts: '2026-12-15T12:00:02.000Z',
        payload: { toolName: 'video_trimmer', success: true },
      })
      expect(seq3.status).toBe('persisted')
      const late = harness.sync.persistBridgeEvent({
        projectId: 'proj-events',
        runId: 'run-events',
        seq: 2,
        type: 'tool.progress',
        ts: '2026-12-15T12:00:01.000Z',
        payload: { step: 'late' },
      })
      expect(late).toEqual({ status: 'stale', event: null })
      const rows = harness.repo.listEvents('proj-events')
      expect(rows.map((row) => row.payload.bridgeSeq)).toEqual([1, 3])
      expect(rows.map((row) => row.seq)).toEqual([1, 2])
      expect(harness.repo.maxBridgeEventSeq('proj-events', 'run-events')).toBe(3)
      expect(harness.repo.hasBridgeEvent('proj-events', 'run-events', 1)).toBe(true)
      expect(harness.repo.hasBridgeEvent('proj-events', 'run-events', 2)).toBe(false)

      expect(() => harness.sync.persistBridgeEvent({ ...event, payload: 'not-object' } as never)).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      expect(() => harness.sync.persistBridgeEvent({ ...event, projectId: 'missing-project' })).toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))
      expect(() => harness.sync.persistBridgeEvent({ ...event, runId: 'run-missing' })).toThrowError(expect.objectContaining({ code: 'RUN_NOT_FOUND' }))
      expect(() => harness.sync.persistBridgeEvent({ ...event, runId: 'run-other' })).toThrowError(expect.objectContaining({ code: 'RUN_PROJECT_MISMATCH' }))

      const tiny = new CheckpointSync({ repo: harness.repo, projectsRoot: harness.projectsRoot, maxEventPayloadBytes: 120 })
      const oversized = tiny.persistBridgeEvent({
        projectId: 'proj-events',
        runId: 'run-events',
        seq: 4,
        type: 'artifact.ready',
        ts: '2026-12-15T12:00:03.000Z',
        payload: { blob: 'y'.repeat(500) },
      })
      expect(oversized.status).toBe('persisted')
      expect(oversized.event?.payload).toMatchObject({
        source: 'bridge',
        bridgeSeq: 4,
        data: '[PAYLOAD_TOO_LARGE]',
        truncated: true,
      })
      expect(oversized.event?.payload.payloadSha256).toMatch(/^[a-f0-9]{64}$/)
    } finally {
      harness.close()
    }
  })
})

function createRunForSecondStage(harness: Harness, projectId: string, stageKey: string, stageRevision: number, runId: string) {
  return harness.repo.acquireRun({
    runId,
    projectId,
    stageKey,
    stageRevision,
    leaseOwner: 'fixture-worker-2',
    leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  })
}
