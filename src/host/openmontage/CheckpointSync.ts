import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { isBridgeEvent, type BridgeEvent } from '../../shared/openmontage/protocol'
import type {
  VideoArtifactRecord,
  VideoEventRecord,
  VideoProjectRecord,
  VideoProjectRepository,
  VideoStageRecord,
  VideoStageStatus,
} from '../storage/videoProjectRepository'
import { redactBridgeText } from './BridgeClient'

const CHECKPOINT_STATUSES = ['completed', 'failed', 'awaiting_human', 'in_progress'] as const
type CheckpointStatus = (typeof CHECKPOINT_STATUSES)[number]

const CHECKPOINT_KEYS = new Set([
  'version',
  'project_id',
  'pipeline_type',
  'stage',
  'status',
  'timestamp',
  'artifacts',
  'style_playbook',
  'checkpoint_policy',
  'human_approval_required',
  'human_approved',
  'review',
  'cost_snapshot',
  'error',
  'metadata',
])
const COST_SNAPSHOT_KEYS = new Set(['total_spent_usd', 'total_reserved_usd', 'budget_remaining_usd'])
const SECRET_KEY_PATTERN = /(api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|passwd|authorization|cookie|private[_-]?key|credential)/i
const ARTIFACT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SHA256_PATTERN = /^[a-f0-9]{64}$/i
const DEFAULT_MAX_CHECKPOINT_BYTES = 4 * 1024 * 1024
const DEFAULT_MAX_EVENT_PAYLOAD_BYTES = 64 * 1024
const MAX_STRING_LENGTH = 2000

const STAGE_STATUS_BY_CHECKPOINT: Record<CheckpointStatus, VideoStageStatus> = {
  completed: 'succeeded',
  failed: 'failed',
  awaiting_human: 'awaiting_approval',
  in_progress: 'running',
}

const MIME_BY_EXTENSION: Record<string, string> = {
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

export class CheckpointSyncError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'CheckpointSyncError'
  }
}

export interface CheckpointSyncOptions {
  repo: VideoProjectRepository
  projectsRoot: string
  maxCheckpointBytes?: number
  maxEventPayloadBytes?: number
}

export interface SyncCheckpointInput {
  projectId: string
  stageKey: string
  stageRevision: number
  checkpointRef: string
  stageOrder: string[]
  runId?: string | null
  expectedSha256?: string
}

export type CheckpointSyncStatus = 'applied' | 'duplicate' | 'stale' | 'conflict' | 'corrupt' | 'out_of_order' | 'hash_mismatch'

export interface CheckpointSyncResult {
  status: CheckpointSyncStatus
  retryable: boolean
  code: string | null
  message: string
  checkpointRef: string
  checkpointSha256: string | null
  stageKey: string
  stageRevision: number
  stage: VideoStageRecord | null
  artifacts: VideoArtifactRecord[]
  artifactsSkipped: number
  event: VideoEventRecord | null
}

export type BridgeEventPersistStatus = 'persisted' | 'duplicate' | 'stale'

export interface PersistBridgeEventResult {
  status: BridgeEventPersistStatus
  event: VideoEventRecord | null
}

interface CheckpointDocument {
  version: '1.0'
  project_id: string
  pipeline_type: string
  stage: string
  status: CheckpointStatus
  timestamp: string
  artifacts: Record<string, unknown>
  metadata?: Record<string, unknown>
}

interface ResolvedProjectFile {
  absPath: string
  relPath: string
  sizeBytes: number
  realRoot: string
  realBase: string
}

interface ArtifactPlan {
  type: string
  relativePath: string
  sha256: string
  mime: string
  sizeBytes: number
  metadata: Record<string, unknown>
  duplicate: boolean
}

export class CheckpointSync {
  private readonly repo: VideoProjectRepository
  private readonly projectsRoot: string
  private readonly maxCheckpointBytes: number
  private readonly maxEventPayloadBytes: number

  constructor(options: CheckpointSyncOptions) {
    if (!options.projectsRoot || !isAbsolute(options.projectsRoot)) {
      throw new CheckpointSyncError('VALIDATION_ERROR', 'projectsRoot 必须为绝对路径')
    }
    this.repo = options.repo
    this.projectsRoot = options.projectsRoot
    this.maxCheckpointBytes = options.maxCheckpointBytes ?? DEFAULT_MAX_CHECKPOINT_BYTES
    this.maxEventPayloadBytes = options.maxEventPayloadBytes ?? DEFAULT_MAX_EVENT_PAYLOAD_BYTES
  }

  syncCheckpoint(input: SyncCheckpointInput): CheckpointSyncResult {
    const projectId = requireNonEmptyString(input.projectId, 'projectId')
    const stageKey = requireNonEmptyString(input.stageKey, 'stageKey')
    const stageRevision = requirePositiveInteger(input.stageRevision, 'stageRevision')
    const checkpointRef = normalizeRelativeRef(input.checkpointRef, 'checkpointRef')
    const stageOrder = validateStageOrder(input.stageOrder, stageKey)
    const expectedSha256 = input.expectedSha256 === undefined
      ? undefined
      : normalizeSha256(input.expectedSha256, 'expectedSha256')

    const project = this.repo.getProject(projectId)
    if (!project) throw new CheckpointSyncError('PROJECT_NOT_FOUND', 'Video project not found')
    if (project.archivedAt) throw new CheckpointSyncError('PROJECT_ARCHIVED', 'Video project is archived')
    const stage = this.repo.getStage(projectId, stageKey, stageRevision)
    if (!stage) throw new CheckpointSyncError('STAGE_NOT_FOUND', 'Video stage not found')
    if (stage.status === 'cancelled') {
      return this.result('conflict', false, 'CHECKPOINT_STAGE_CANCELLED', '阶段已取消，不接受检查点回写', checkpointRef, null, stage, [], 0, null)
    }

    let runId: string | null = null
    if (input.runId !== undefined && input.runId !== null) {
      runId = requireNonEmptyString(input.runId, 'runId')
      const runError = this.checkRun(runId, projectId, stageKey, stageRevision)
      if (runError) throw runError
    }

    let resolved: ResolvedProjectFile
    try {
      resolved = resolveFileInsideRoot(this.projectsRoot, checkpointRef, this.projectsRoot)
    } catch (error) {
      if (error instanceof CheckpointSyncError) throw error
      throw new CheckpointSyncError('CHECKPOINT_READ_FAILED', `无法读取检查点文件: ${redactBridgeText(errorMessage(error))}`, true)
    }
    if (resolved.sizeBytes > this.maxCheckpointBytes) {
      const message = `检查点文件超过 ${this.maxCheckpointBytes} 字节上限`
      const event = this.recordDiagnostic(projectId, runId, 'checkpoint.corrupt', {
        code: 'CHECKPOINT_TOO_LARGE',
        message,
        checkpointRef,
        sizeBytes: resolved.sizeBytes,
      })
      return this.result('corrupt', false, 'CHECKPOINT_TOO_LARGE', message, checkpointRef, null, stage, [], 0, event)
    }

    let bytes: Buffer
    try {
      bytes = readFileSync(resolved.absPath)
    } catch (error) {
      throw new CheckpointSyncError('CHECKPOINT_READ_FAILED', `无法读取检查点文件: ${redactBridgeText(errorMessage(error))}`, true)
    }
    const checkpointSha256 = sha256Hex(bytes)

    if (expectedSha256 && expectedSha256 !== checkpointSha256) {
      const message = '检查点文件哈希与预期不一致'
      const event = this.recordDiagnostic(projectId, runId, 'checkpoint.hash_mismatch', {
        code: 'CHECKPOINT_HASH_MISMATCH',
        expectedSha256,
        actualSha256: checkpointSha256,
        checkpointRef,
      })
      return this.result('hash_mismatch', true, 'CHECKPOINT_HASH_MISMATCH', message, checkpointRef, checkpointSha256, stage, [], 0, event)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(bytes.toString('utf8'))
    } catch (error) {
      const message = `检查点 JSON 解析失败: ${redactBridgeText(errorMessage(error))}`
      const event = this.recordDiagnostic(projectId, runId, 'checkpoint.corrupt', {
        code: 'CHECKPOINT_CORRUPT',
        message,
        checkpointRef,
        checkpointSha256,
      })
      return this.result('corrupt', true, 'CHECKPOINT_CORRUPT', message, checkpointRef, checkpointSha256, stage, [], 0, event)
    }
    const validated = validateCheckpointDocument(parsed)
    if (!validated.ok) {
      const event = this.recordDiagnostic(projectId, runId, 'checkpoint.corrupt', {
        code: 'CHECKPOINT_SCHEMA_INVALID',
        message: validated.message,
        checkpointRef,
        checkpointSha256,
      })
      return this.result('corrupt', false, 'CHECKPOINT_SCHEMA_INVALID', validated.message, checkpointRef, checkpointSha256, stage, [], 0, event)
    }
    const doc = validated.value

    const identityConflict = validateCheckpointIdentity(doc, project, stageKey)
    if (identityConflict) {
      const event = this.recordDiagnostic(projectId, runId, 'checkpoint.conflict', {
        code: identityConflict.code,
        message: identityConflict.message,
        checkpointRef,
        checkpointSha256,
      })
      return this.result('conflict', false, identityConflict.code, identityConflict.message, checkpointRef, checkpointSha256, stage, [], 0, event)
    }

    const metadataRunId = typeof doc.metadata?.runId === 'string' && doc.metadata.runId.length > 0
      ? doc.metadata.runId
      : null
    if (metadataRunId) {
      if (runId && metadataRunId !== runId) {
        const message = '检查点 metadata.runId 与当前 run 不一致'
        const event = this.recordDiagnostic(projectId, runId, 'checkpoint.conflict', {
          code: 'CHECKPOINT_RUN_MISMATCH',
          expectedRunId: runId,
          metadataRunId,
          checkpointRef,
          checkpointSha256,
        })
        return this.result('conflict', false, 'CHECKPOINT_RUN_MISMATCH', message, checkpointRef, checkpointSha256, stage, [], 0, event)
      }
      if (!runId) {
        const runError = this.checkRun(metadataRunId, projectId, stageKey, stageRevision)
        if (runError) {
          const event = this.recordDiagnostic(projectId, metadataRunId, 'checkpoint.conflict', {
            code: runError.code,
            message: runError.message,
            checkpointRef,
            checkpointSha256,
          })
          return this.result('conflict', false, runError.code, runError.message, checkpointRef, checkpointSha256, stage, [], 0, event)
        }
        runId = metadataRunId
      }
    }

    if (stage.checkpointHash) {
      if (stage.checkpointHash.toLowerCase() === checkpointSha256) {
        return this.result('duplicate', false, null, '检查点已同步，无需重复写入', checkpointRef, checkpointSha256, stage, [], 0, null)
      }
      const message = '同一 stage revision 的检查点哈希发生变化，检测到外部编辑'
      const event = this.recordDiagnostic(projectId, runId, 'checkpoint.external_edit', {
        code: 'CHECKPOINT_EXTERNAL_EDIT',
        storedCheckpointHash: stage.checkpointHash,
        actualCheckpointHash: checkpointSha256,
        checkpointRef,
        stageKey,
        stageRevision,
      })
      return this.result('conflict', false, 'CHECKPOINT_EXTERNAL_EDIT', message, checkpointRef, checkpointSha256, stage, [], 0, event)
    }

    const allStages = this.repo.listStages(projectId)
    const newerStage = allStages.find((item) => (
      item.stageKey === stageKey
      && item.stageRevision > stageRevision
      && (item.checkpointRef !== null || item.checkpointHash !== null || item.status === 'succeeded' || item.status === 'awaiting_approval')
    ))
    if (newerStage) {
      const message = `存在更新的 stage revision ${newerStage.stageRevision}，旧 revision 不会覆盖新状态或产物`
      const event = this.recordDiagnostic(projectId, runId, 'checkpoint.stale', {
        code: 'CHECKPOINT_STALE_REVISION',
        checkpointRef,
        stageKey,
        stageRevision,
        newerStageRevision: newerStage.stageRevision,
      })
      return this.result('stale', false, 'CHECKPOINT_STALE_REVISION', message, checkpointRef, checkpointSha256, stage, [], 0, event)
    }

    if (doc.status === 'completed' || doc.status === 'awaiting_human') {
      const orderIssue = checkStageOrder(allStages, doc.status, stageOrder, stageKey, stageRevision)
      if (orderIssue) {
        const event = this.recordDiagnostic(projectId, runId, 'checkpoint.out_of_order', {
          code: orderIssue.code,
          message: orderIssue.message,
          checkpointRef,
          checkpointSha256,
          stageKey,
          stageRevision,
          stageOrder,
        })
        return this.result('out_of_order', false, orderIssue.code, orderIssue.message, checkpointRef, checkpointSha256, stage, [], 0, event)
      }
    }

    const artifactPlans = doc.status === 'completed' || doc.status === 'awaiting_human'
      ? this.planArtifacts(projectId, stageKey, stageRevision, checkpointRef, checkpointSha256, doc, resolved)
      : []
    const existingArtifacts = this.repo.listArtifacts(projectId)
    for (let index = 0; index < artifactPlans.length; index++) {
      const plan = artifactPlans[index]
      const sameType = existingArtifacts.filter((item) => item.type === plan.type)
      if (sameType.some((item) => item.artifactRevision > stageRevision)) {
        const message = `产物 ${plan.type} 已存在更高 revision，旧 revision 不会覆盖`
        const event = this.recordDiagnostic(projectId, runId, 'checkpoint.stale', {
          code: 'CHECKPOINT_STALE_ARTIFACT',
          checkpointRef,
          stageKey,
          stageRevision,
          artifactType: plan.type,
        })
        return this.result('stale', false, 'CHECKPOINT_STALE_ARTIFACT', message, checkpointRef, checkpointSha256, stage, [], 0, event)
      }
      const sameRevision = sameType.filter((item) => item.artifactRevision === stageRevision)
      if (sameRevision.length > 0) {
        const exact = sameRevision.find((item) => item.relativePath === plan.relativePath && item.sha256 === plan.sha256)
        if (exact) {
          artifactPlans[index] = { ...plan, duplicate: true }
          continue
        }
        const message = `产物 ${plan.type} 在相同 revision 已存在不同内容，检测到外部编辑`
        const event = this.recordDiagnostic(projectId, runId, 'checkpoint.external_edit', {
          code: 'CHECKPOINT_ARTIFACT_CONFLICT',
          checkpointRef,
          checkpointSha256,
          stageKey,
          stageRevision,
          artifactType: plan.type,
        })
        return this.result('conflict', false, 'CHECKPOINT_ARTIFACT_CONFLICT', message, checkpointRef, checkpointSha256, stage, [], 0, event)
      }
    }

    const toCreate = artifactPlans.filter((plan) => !plan.duplicate)
    const skipped = artifactPlans.length - toCreate.length
    let applied: { stage: VideoStageRecord; artifacts: VideoArtifactRecord[]; event: VideoEventRecord }
    try {
      applied = this.repo.runInTransaction(() => {
        const current = this.repo.getStage(projectId, stageKey, stageRevision)
        if (!current) throw new CheckpointSyncError('STAGE_NOT_FOUND', 'Video stage not found')
        if (current.checkpointHash && current.checkpointHash.toLowerCase() !== checkpointSha256) {
          throw new CheckpointSyncError('CHECKPOINT_EXTERNAL_EDIT', '同一 stage revision 的检查点哈希发生变化，检测到外部编辑')
        }
        if (current.status === 'cancelled') {
          throw new CheckpointSyncError('CHECKPOINT_STAGE_CANCELLED', '阶段已取消，不接受检查点回写')
        }
        const created: VideoArtifactRecord[] = []
        for (const plan of toCreate) {
          created.push(this.repo.createArtifact({
            projectId,
            stageKey,
            type: plan.type,
            artifactRevision: stageRevision,
            relativePath: plan.relativePath,
            sha256: plan.sha256,
            mime: plan.mime,
            sizeBytes: plan.sizeBytes,
            metadata: plan.metadata,
          }))
        }
        const updatedStage = this.repo.transitionStage({
          projectId,
          stageKey,
          stageRevision,
          status: STAGE_STATUS_BY_CHECKPOINT[doc.status],
          checkpointRef,
          checkpointHash: checkpointSha256,
          errorCode: doc.status === 'failed' ? 'CHECKPOINT_FAILED' : null,
        })
        const event = this.repo.appendEvent({
          projectId,
          runId,
          eventType: 'checkpoint.synced',
          payload: {
            source: 'checkpoint',
            stageKey,
            stageRevision,
            checkpointRef,
            checkpointSha256,
            checkpointStatus: doc.status,
            runId,
            artifactsIndexed: created.length,
            artifactsSkipped: skipped,
          },
        })
        return { stage: updatedStage, artifacts: created, event }
      })
    } catch (error) {
      if (error instanceof CheckpointSyncError) {
        if (error.code === 'CHECKPOINT_STAGE_CANCELLED') {
          const event = this.recordDiagnostic(projectId, runId, 'checkpoint.conflict', {
            code: error.code,
            message: error.message,
            checkpointRef,
            checkpointSha256,
          })
          return this.result('conflict', false, error.code, error.message, checkpointRef, checkpointSha256, stage, [], 0, event)
        }
        if (error.code === 'CHECKPOINT_EXTERNAL_EDIT') {
          const event = this.recordDiagnostic(projectId, runId, 'checkpoint.external_edit', {
            code: error.code,
            message: error.message,
            checkpointRef,
            checkpointSha256,
          })
          return this.result('conflict', false, error.code, error.message, checkpointRef, checkpointSha256, stage, [], 0, event)
        }
        throw error
      }
      throw new CheckpointSyncError('SQLITE_SYNC_FAILED', `SQLite 同步失败: ${redactBridgeText(errorMessage(error))}`, true)
    }

    return this.result(
      'applied',
      false,
      null,
      '检查点已同步',
      checkpointRef,
      checkpointSha256,
      applied.stage,
      applied.artifacts,
      skipped,
      applied.event,
    )
  }

  persistBridgeEvent(event: BridgeEvent): PersistBridgeEventResult {
    if (!isBridgeEvent(event)) {
      throw new CheckpointSyncError('VALIDATION_ERROR', 'Bridge 事件不符合协议 schema')
    }
    if (!this.repo.getProject(event.projectId)) {
      throw new CheckpointSyncError('PROJECT_NOT_FOUND', 'Video project not found')
    }
    const run = this.repo.getRun(event.runId)
    if (!run) throw new CheckpointSyncError('RUN_NOT_FOUND', 'Video run not found')
    if (run.projectId !== event.projectId) {
      throw new CheckpointSyncError('RUN_PROJECT_MISMATCH', 'Bridge 事件 runId 不属于该项目')
    }
    const payload = this.sanitizeBridgePayload(event)
    try {
      return this.repo.runInTransaction(() => {
        if (this.repo.hasBridgeEvent(event.projectId, event.runId, event.seq)) {
          return { status: 'duplicate', event: null }
        }
        const maxSeq = this.repo.maxBridgeEventSeq(event.projectId, event.runId)
        if (event.seq <= maxSeq) {
          return { status: 'stale', event: null }
        }
        const record = this.repo.appendEvent({
          projectId: event.projectId,
          runId: event.runId,
          eventType: `bridge.${event.type}`,
          payload,
        })
        return { status: 'persisted', event: record }
      })
    } catch (error) {
      throw new CheckpointSyncError('SQLITE_SYNC_FAILED', `Bridge 事件持久化失败: ${redactBridgeText(errorMessage(error))}`, true)
    }
  }

  private planArtifacts(
    projectId: string,
    stageKey: string,
    stageRevision: number,
    checkpointRef: string,
    checkpointSha256: string,
    doc: CheckpointDocument,
    resolved: ResolvedProjectFile,
  ): ArtifactPlan[] {
    const plans: ArtifactPlan[] = []
    const checkpointDir = dirname(resolved.absPath)
    const baseMetadata = {
      source: 'checkpoint',
      artifactName: '',
      stageKey,
      stageRevision,
      checkpointRef,
      checkpointSha256,
    }
    for (const name of Object.keys(doc.artifacts).sort()) {
      if (!ARTIFACT_NAME_PATTERN.test(name)) {
        throw new CheckpointSyncError('CHECKPOINT_ARTIFACT_INVALID', `检查点产物名称不合法: ${redactBridgeText(name)}`)
      }
      const value = doc.artifacts[name]
      const metadata = { ...baseMetadata, artifactName: name }
      if (typeof value === 'string' && looksLikeFileReference(value)) {
        const artifactRef = normalizeRelativeRef(value, `artifacts.${name}`)
        const file = resolveFileInsideRoot(checkpointDir, artifactRef, resolved.realRoot)
        if (file.sizeBytes > this.maxCheckpointBytes) {
          throw new CheckpointSyncError('CHECKPOINT_TOO_LARGE', `产物文件超过 ${this.maxCheckpointBytes} 字节上限`)
        }
        let bytes: Buffer
        try {
          bytes = readFileSync(file.absPath)
        } catch (error) {
          throw new CheckpointSyncError('CHECKPOINT_READ_FAILED', `无法读取产物文件: ${redactBridgeText(errorMessage(error))}`, true)
        }
        plans.push({
          type: name,
          relativePath: file.relPath,
          sha256: sha256Hex(bytes),
          mime: mimeForPath(file.absPath),
          sizeBytes: bytes.length,
          metadata: { ...metadata, source: 'artifact-file', inline: false },
          duplicate: false,
        })
        continue
      }
      const canonical = Buffer.from(JSON.stringify(canonicalize(value)), 'utf8')
      plans.push({
        type: name,
        relativePath: checkpointRef,
        sha256: sha256Hex(canonical),
        mime: 'application/json',
        sizeBytes: canonical.length,
        metadata: { ...metadata, inline: true },
        duplicate: false,
      })
    }
    void projectId
    return plans
  }

  private checkRun(runId: string, projectId: string, stageKey: string, stageRevision: number): CheckpointSyncError | null {
    const run = this.repo.getRun(runId)
    if (!run) return new CheckpointSyncError('RUN_NOT_FOUND', 'Video run not found')
    if (run.projectId !== projectId) return new CheckpointSyncError('RUN_MISMATCH', 'Video run does not belong to this project')
    if (run.stageKey !== stageKey || run.stageRevision !== stageRevision) {
      return new CheckpointSyncError('RUN_MISMATCH', 'Video run does not belong to this stage revision')
    }
    return null
  }

  private sanitizeBridgePayload(event: BridgeEvent): Record<string, unknown> {
    const state = { truncated: false }
    const data = sanitizeValue(event.payload, 0, state) as Record<string, unknown>
    let payload: Record<string, unknown> = {
      source: 'bridge',
      bridgeSeq: event.seq,
      bridgeType: event.type,
      bridgeTs: event.ts,
      data,
    }
    if (state.truncated) payload.truncated = true
    const bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8')
    if (bytes > this.maxEventPayloadBytes) {
      const canonical = Buffer.from(JSON.stringify(canonicalize(event.payload)), 'utf8')
      payload = {
        source: 'bridge',
        bridgeSeq: event.seq,
        bridgeType: event.type,
        bridgeTs: event.ts,
        data: '[PAYLOAD_TOO_LARGE]',
        truncated: true,
        payloadSha256: sha256Hex(canonical),
      }
    }
    return payload
  }

  private recordDiagnostic(projectId: string, runId: string | null, eventType: string, payload: Record<string, unknown>): VideoEventRecord | null {
    try {
      return this.repo.appendEvent({ projectId, runId, eventType, payload })
    } catch {
      return null
    }
  }

  private result(
    status: CheckpointSyncStatus,
    retryable: boolean,
    code: string | null,
    message: string,
    checkpointRef: string,
    checkpointSha256: string | null,
    stage: VideoStageRecord | null,
    artifacts: VideoArtifactRecord[],
    artifactsSkipped: number,
    event: VideoEventRecord | null,
  ): CheckpointSyncResult {
    return {
      status,
      retryable,
      code,
      message,
      checkpointRef,
      checkpointSha256,
      stageKey: stage?.stageKey ?? '',
      stageRevision: stage?.stageRevision ?? 0,
      stage,
      artifacts,
      artifactsSkipped,
      event,
    }
  }
}

function validateCheckpointDocument(value: unknown): { ok: true; value: CheckpointDocument } | { ok: false; message: string } {
  if (!isPlainObject(value)) return { ok: false, message: '检查点顶层必须是 JSON 对象' }
  for (const key of Object.keys(value)) {
    if (!CHECKPOINT_KEYS.has(key)) return { ok: false, message: `检查点包含未知字段: ${redactBridgeText(key)}` }
  }
  if (value.version !== '1.0') return { ok: false, message: '检查点 version 必须为 1.0' }
  if (!isNonEmptyString(value.project_id)) return { ok: false, message: '检查点 project_id 无效' }
  if (!isNonEmptyString(value.pipeline_type)) return { ok: false, message: '检查点 pipeline_type 无效' }
  if (!isNonEmptyString(value.stage)) return { ok: false, message: '检查点 stage 无效' }
  if (typeof value.status !== 'string' || !(CHECKPOINT_STATUSES as readonly string[]).includes(value.status)) {
    return { ok: false, message: '检查点 status 不在允许枚举内' }
  }
  if (typeof value.timestamp !== 'string' || Number.isNaN(Date.parse(value.timestamp))) {
    return { ok: false, message: '检查点 timestamp 无效' }
  }
  if (!isPlainObject(value.artifacts)) return { ok: false, message: '检查点 artifacts 必须是对象' }
  if (value.style_playbook !== undefined && typeof value.style_playbook !== 'string') {
    return { ok: false, message: '检查点 style_playbook 必须是字符串' }
  }
  if (value.checkpoint_policy !== undefined && !['guided', 'manual_all', 'auto_noncreative'].includes(String(value.checkpoint_policy))) {
    return { ok: false, message: '检查点 checkpoint_policy 无效' }
  }
  if (value.human_approval_required !== undefined && typeof value.human_approval_required !== 'boolean') {
    return { ok: false, message: '检查点 human_approval_required 必须是布尔值' }
  }
  if (value.human_approved !== undefined && typeof value.human_approved !== 'boolean') {
    return { ok: false, message: '检查点 human_approved 必须是布尔值' }
  }
  if (value.review !== undefined && !isPlainObject(value.review)) {
    return { ok: false, message: '检查点 review 必须是对象' }
  }
  if (value.cost_snapshot !== undefined) {
    if (!isPlainObject(value.cost_snapshot)) return { ok: false, message: '检查点 cost_snapshot 必须是对象' }
    for (const key of Object.keys(value.cost_snapshot)) {
      if (!COST_SNAPSHOT_KEYS.has(key)) return { ok: false, message: `cost_snapshot 包含未知字段: ${redactBridgeText(key)}` }
    }
    if (typeof value.cost_snapshot.total_spent_usd !== 'number' || !Number.isFinite(value.cost_snapshot.total_spent_usd)) {
      return { ok: false, message: 'cost_snapshot.total_spent_usd 必须是数字' }
    }
    for (const key of ['total_reserved_usd', 'budget_remaining_usd'] as const) {
      const field = value.cost_snapshot[key]
      if (field !== undefined && (typeof field !== 'number' || !Number.isFinite(field))) {
        return { ok: false, message: `cost_snapshot.${key} 必须是数字` }
      }
    }
  }
  if (value.error !== undefined && typeof value.error !== 'string') return { ok: false, message: '检查点 error 必须是字符串' }
  if (value.metadata !== undefined && !isPlainObject(value.metadata)) return { ok: false, message: '检查点 metadata 必须是对象' }
  return {
    ok: true,
    value: {
      version: '1.0',
      project_id: value.project_id,
      pipeline_type: value.pipeline_type,
      stage: value.stage,
      status: value.status as CheckpointStatus,
      timestamp: value.timestamp,
      artifacts: value.artifacts,
      metadata: isPlainObject(value.metadata) ? value.metadata : undefined,
    },
  }
}

function validateCheckpointIdentity(
  doc: CheckpointDocument,
  project: VideoProjectRecord,
  stageKey: string,
): { code: string; message: string } | null {
  if (doc.project_id !== project.id) {
    return { code: 'CHECKPOINT_PROJECT_MISMATCH', message: '检查点 project_id 与项目不一致' }
  }
  if (doc.pipeline_type !== project.pipeline) {
    return { code: 'CHECKPOINT_PIPELINE_MISMATCH', message: '检查点 pipeline_type 与项目流水线不一致' }
  }
  if (doc.stage !== stageKey) {
    return { code: 'CHECKPOINT_STAGE_MISMATCH', message: '检查点 stage 与目标阶段不一致' }
  }
  return null
}

function checkStageOrder(
  allStages: VideoStageRecord[],
  status: CheckpointStatus,
  stageOrder: string[],
  stageKey: string,
  stageRevision: number,
): { code: string; message: string } | null {
  void status
  const index = stageOrder.indexOf(stageKey)
  for (let i = 0; i < index; i++) {
    const prerequisite = stageOrder[i]
    const rows = allStages
      .filter((item) => item.stageKey === prerequisite && item.stageRevision <= stageRevision)
      .sort((left, right) => right.stageRevision - left.stageRevision)
    if (!rows[0] || rows[0].status !== 'succeeded') {
      return { code: 'CHECKPOINT_OUT_OF_ORDER', message: `前置阶段 ${prerequisite} 尚未完成，不能推进 ${stageKey}` }
    }
  }
  for (let i = index + 1; i < stageOrder.length; i++) {
    const laterKey = stageOrder[i]
    const later = allStages.find((item) => (
      item.stageKey === laterKey
      && item.stageRevision >= stageRevision
      && ['succeeded', 'awaiting_approval', 'running'].includes(item.status)
    ))
    if (later) {
      return { code: 'CHECKPOINT_OUT_OF_ORDER', message: `后续阶段 ${laterKey} 已经推进，迟到检查点 ${stageKey} 不会应用` }
    }
  }
  return null
}

function validateStageOrder(value: unknown, stageKey: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new CheckpointSyncError('VALIDATION_ERROR', 'stageOrder 必须是非空阶段数组')
  }
  const order = value.map((item, index) => requireNonEmptyString(item, `stageOrder[${index}]`))
  if (new Set(order).size !== order.length) {
    throw new CheckpointSyncError('VALIDATION_ERROR', 'stageOrder 不能包含重复阶段')
  }
  if (!order.includes(stageKey)) {
    throw new CheckpointSyncError('STAGE_NOT_IN_ORDER', `阶段 ${stageKey} 不在 stageOrder 中`)
  }
  return order
}

function resolveFileInsideRoot(baseDirInput: string, ref: string, rootInput: string): ResolvedProjectFile {
  let realRoot: string
  try {
    realRoot = realpathSync(rootInput)
  } catch (error) {
    throw new CheckpointSyncError('CHECKPOINT_READ_FAILED', `项目根目录不可用: ${redactBridgeText(errorMessage(error))}`, true)
  }
  let realBase: string
  try {
    realBase = realpathSync(baseDirInput)
  } catch (error) {
    throw new CheckpointSyncError('CHECKPOINT_READ_FAILED', `目标目录不可用: ${redactBridgeText(errorMessage(error))}`, true)
  }
  if (!isInsideOrSame(realRoot, realBase)) {
    throw new CheckpointSyncError('CHECKPOINT_PATH_ESCAPE', '目标目录不在项目根目录内')
  }
  const candidate = resolve(realBase, ...ref.split('/'))
  if (!isInside(realRoot, candidate) || !isInside(realBase, candidate)) {
    throw new CheckpointSyncError('CHECKPOINT_PATH_ESCAPE', '路径越界，拒绝读取项目目录之外的文件')
  }
  let linkStat
  try {
    linkStat = lstatSync(candidate)
  } catch (error) {
    throw new CheckpointSyncError('CHECKPOINT_READ_FAILED', `无法访问文件: ${redactBridgeText(errorMessage(error))}`, true)
  }
  if (linkStat.isSymbolicLink()) {
    throw new CheckpointSyncError('CHECKPOINT_PATH_ESCAPE', '拒绝读取符号链接文件')
  }
  if (!linkStat.isFile()) {
    throw new CheckpointSyncError('CHECKPOINT_READ_FAILED', '目标路径不是普通文件', true)
  }
  let realFile: string
  try {
    realFile = realpathSync(candidate)
  } catch (error) {
    throw new CheckpointSyncError('CHECKPOINT_READ_FAILED', `无法解析文件真实路径: ${redactBridgeText(errorMessage(error))}`, true)
  }
  if (!isInside(realRoot, realFile) || !isInside(realBase, realFile)) {
    throw new CheckpointSyncError('CHECKPOINT_PATH_ESCAPE', '文件真实路径越界')
  }
  const relPath = relative(realRoot, realFile).split(sep).join('/')
  return {
    absPath: realFile,
    relPath,
    sizeBytes: linkStat.size,
    realRoot,
    realBase,
  }
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel.length > 0 && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

function isInsideOrSame(root: string, candidate: string): boolean {
  return relative(root, candidate).length === 0 || isInside(root, candidate)
}

function normalizeRelativeRef(value: unknown, field: string): string {
  const raw = requireNonEmptyString(value, field)
  if (raw.length > 512 || raw.includes('\0')) {
    throw new CheckpointSyncError('VALIDATION_ERROR', `${field} 无效`)
  }
  const normalized = raw.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.startsWith('//')) {
    throw new CheckpointSyncError('CHECKPOINT_PATH_ESCAPE', `${field} 必须是项目相对路径`)
  }
  const segments = normalized.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new CheckpointSyncError('CHECKPOINT_PATH_ESCAPE', `${field} 不能包含空段或路径遍历`)
  }
  return segments.join('/')
}

function looksLikeFileReference(value: string): boolean {
  if (value.length > 512 || value.includes('\0')) return false
  if (/[\\/]/.test(value)) return true
  return /\.(json|md|txt|csv|png|jpe?g|webp|mp3|wav|mp4|webm)$/i.test(value)
}

function mimeForPath(path: string): string {
  const lower = path.toLowerCase()
  const dot = lower.lastIndexOf('.')
  if (dot < 0) return 'application/octet-stream'
  return MIME_BY_EXTENSION[lower.slice(dot)] ?? 'application/octet-stream'
}

function sanitizeValue(value: unknown, depth: number, state: { truncated: boolean }): unknown {
  if (typeof value === 'string') {
    const redacted = redactBridgeText(value)
    if (redacted.length > MAX_STRING_LENGTH) {
      state.truncated = true
      return `${redacted.slice(0, MAX_STRING_LENGTH)}…`
    }
    return redacted
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'boolean' || value === null) return value
  if (Array.isArray(value)) {
    const maxItems = 100
    if (value.length > maxItems) state.truncated = true
    return value.slice(0, maxItems).map((item) => sanitizeValue(item, depth + 1, state))
  }
  if (isPlainObject(value)) {
    if (depth >= 6) {
      state.truncated = true
      return '[TRUNCATED]'
    }
    const out: Record<string, unknown> = {}
    const keys = Object.keys(value)
    if (keys.length > 100) state.truncated = true
    for (const key of keys.slice(0, 100)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]'
        continue
      }
      out[key] = sanitizeValue(value[key], depth + 1, state)
    }
    return out
  }
  return String(value)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new CheckpointSyncError('VALIDATION_ERROR', `${field} 必须是非空字符串`)
  }
  return value.trim()
}

function requirePositiveInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new CheckpointSyncError('VALIDATION_ERROR', `${field} 必须是正整数`)
  }
  return value
}

function normalizeSha256(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SHA256_PATTERN.test(value)) {
    throw new CheckpointSyncError('VALIDATION_ERROR', `${field} 必须是 64 位十六进制 SHA-256`)
  }
  return value.toLowerCase()
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key])
    return out
  }
  return value
}

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
