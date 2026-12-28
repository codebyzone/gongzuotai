import type { IncomingMessage, ServerResponse } from 'node:http'
import { error, json, type ApiDeps, type RegisterRoute } from './shared'
import {
  OpenMontageApiError,
  OpenMontageApiService,
  buildOpenMontageSnapshot,
  httpStatusForOpenMontageCode,
  sanitizeForOutput,
} from '../../openmontage/OpenMontageApiService'
import { OpenMontageStageError } from '../../openmontage/OpenMontageStageQueue'
import { GzhVideoImportError } from '../../openmontage/GzhVideoImport'
import { HotspotVideoImportError } from '../../openmontage/HotspotVideoImport'
import { ComicVideoImportError } from '../../openmontage/ComicVideoImport'
import { ComicMotionError } from '../../openmontage/ComicMotionRenderer'
import { StorybookVideoImportError } from '../../openmontage/StorybookVideoImport'
import { StorybookMotionError } from '../../openmontage/StorybookMotionRenderer'
import { GithubPromoImportError } from '../../openmontage/GithubPromoImport'
import { GithubPromoError } from '../../openmontage/GithubPromoRenderer'
import { ReferenceAnalysisError } from '../../openmontage/ReferenceAnalysisService'
import { ScreenDemoError } from '../../openmontage/ScreenDemoImport'
import { AnimationError } from '../../openmontage/AnimationImport'
import { SpokespersonError } from '../../openmontage/SpokespersonPipelineImport'
import { LocalizationDubError } from '../../openmontage/LocalizationDubImport'
import { ResearchError } from '../../openmontage/ResearchBrief'
import { ProposalError } from '../../openmontage/Proposal'
import { ScriptError } from '../../openmontage/Script'
import { ScenePlanError } from '../../openmontage/ScenePlan'
import { AssetError } from '../../openmontage/Asset'
import { EditError } from '../../openmontage/Edit'
import { ComposeError } from '../../openmontage/Compose'
import { DeliveryError, type DeliveryMediaResult } from '../../openmontage/Delivery'
import { BatchProductionError } from '../../openmontage/BatchProductionService'
import { RenderOutputError } from '../../openmontage/RenderOutputService'
import { OpenMontageLifecycleFailure } from '../../openmontage/OpenMontageLifecycleService'
import { OpenMontageBackupError } from '../../openmontage/OpenMontageBackupService'
import { redactBridgeText } from '../../openmontage/BridgeClient'
import { startSse } from '../../textgen/sse'
import { VideoProjectRepositoryError, type VideoProjectRepository } from '../../storage/videoProjectRepository'
import { OpenMontageObservabilityError, OpenMontageResourceError } from '../../openmontage/OpenMontageObservability'
import { LocalAsrError, LocalAsrService } from '../../openmontage/LocalAsrService'

type JsonObject = Record<string, unknown>
type FetchHandler = (request: Request) => Promise<Response> | Response

function failurePayload(cause: unknown): { status: number; body: { error: string; code: string; details?: Record<string, unknown> } } {
  if (cause instanceof OpenMontageApiError) {
    return {
      status: cause.status,
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof LocalAsrError) {
    return {
      status: cause.status,
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof OpenMontageResourceError) {
    return {
      status: 507,
      body: { error: cause.message, code: cause.code, details: cause.details },
    }
  }
  if (cause instanceof OpenMontageObservabilityError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code },
    }
  }
  if (cause instanceof GzhVideoImportError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof HotspotVideoImportError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof ComicVideoImportError || cause instanceof ComicMotionError || cause instanceof StorybookVideoImportError || cause instanceof StorybookMotionError || cause instanceof GithubPromoImportError || cause instanceof GithubPromoError || cause instanceof ReferenceAnalysisError || cause instanceof ScreenDemoError || cause instanceof AnimationError || cause instanceof SpokespersonError || cause instanceof LocalizationDubError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof VideoProjectRepositoryError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code },
    }
  }
  if (cause instanceof OpenMontageStageError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code },
    }
  }
  if (cause instanceof ResearchError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof ProposalError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof ScriptError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof ScenePlanError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof AssetError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof EditError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof ComposeError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof DeliveryError) {
    return {
      status: httpStatusForOpenMontageCode(cause.code),
      body: { error: cause.message, code: cause.code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  if (cause instanceof OpenMontageLifecycleFailure) {
    const statusMap: Record<string, number> = {
      CONFIRMATION_REQUIRED: 422,
      INVALID_COMMIT: 422,
      SAME_VERSION: 422,
      ROLLBACK_TARGET_UNAVAILABLE: 422,
      ROLLBACK_TARGET_NOT_FOUND: 404,
      INSTALL_IN_PROGRESS: 409,
      ACTIVE_WORK: 409,
      PROJECT_DELETE_FAILED: 409,
      PATH_UNSAFE: 422,
    }
    return {
      status: statusMap[cause.code] ?? 500,
      body: { error: cause.message, code: cause.code },
    }
  }
  if (cause instanceof OpenMontageBackupError) {
    const statusMap: Record<string, number> = {
      PROJECT_NOT_FOUND: 404,
      BACKUP_NOT_FOUND: 404,
      BACKUP_PATH_UNSAFE: 422,
      BACKUP_ID_INVALID: 422,
      PROJECT_ID_INVALID: 422,
      BACKUP_MANIFEST_INVALID: 422,
      BACKUP_INTEGRITY_FAILED: 422,
      PROJECT_ACTIVE: 409,
      BACKUP_IN_PROGRESS: 409,
      RESTORE_FAILED: 500,
    }
    return {
      status: statusMap[cause.code] ?? 500,
      body: { error: cause.message, code: cause.code },
    }
  }
  if (cause instanceof BatchProductionError || cause instanceof RenderOutputError) {
    const code = cause.code === 'RENDER_PROJECT_NOT_FOUND' ? 'PROJECT_NOT_FOUND' : cause.code
    return {
      status: httpStatusForOpenMontageCode(code),
      body: { error: cause.message, code, ...(cause.details ? { details: cause.details } : {}) },
    }
  }
  const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
  return { status: 500, body: { error: message || 'OpenMontage 请求失败', code: 'INTERNAL_ERROR' } }
}

interface ComposeJobRecord {
  projectId: string
  clientRequestId: string
  state: 'running' | 'succeeded' | 'failed'
  startedAt: string
  finishedAt: string | null
  status: number | null
  response: JsonObject | null
  error: { error: string; code: string; details?: Record<string, unknown> } | null
}

function composeJobView(job: ComposeJobRecord) {
  return {
    projectId: job.projectId,
    clientRequestId: job.clientRequestId,
    state: job.state,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    ...(job.status !== null ? { status: job.status } : {}),
    ...(job.response ? { response: job.response } : {}),
    ...(job.error ? { error: job.error } : {}),
  }
}

function failureResponse(cause: unknown): Response {
  const failure = failurePayload(cause)
  return json(failure.body, failure.status)
}

async function readJsonBody(request: Request): Promise<JsonObject> {
  const raw = await request.text()
  if (!raw.trim()) throw new OpenMontageApiError('INVALID_BODY', '请求体必须为 JSON 对象')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new OpenMontageApiError('INVALID_BODY', '请求体不是有效的 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new OpenMontageApiError('INVALID_BODY', '请求体必须为 JSON 对象')
  }
  return parsed as JsonObject
}

function requestKey(request: Request, body: JsonObject): string {
  const fromBody = body.clientRequestId
  if (fromBody !== undefined) return typeof fromBody === 'string' ? fromBody : ''
  const headerKey = request.headers.get('idempotency-key') ?? request.headers.get('x-idempotency-key')
  return headerKey ?? ''
}

function requireProjectId(url: URL): string {
  const id = (url.searchParams.get('id') ?? url.searchParams.get('projectId') ?? '').trim()
  if (!id) throw new OpenMontageApiError('VALIDATION_ERROR', '缺少项目 ID')
  if (id.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', '项目 ID 过长')
  return id
}

function requireBatchId(url: URL): string {
  const id = (url.searchParams.get('id') ?? url.searchParams.get('batchId') ?? '').trim()
  if (!id) throw new OpenMontageApiError('VALIDATION_ERROR', '缺少批量生产 ID')
  if (id.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', '批量生产 ID 过长')
  return id
}

const HEAVY_POST_OPERATIONS: Record<string, string> = {
  '/api/paipiange.openmontage.project.render.preview': 'project.render.preview',
  '/api/paipiange.openmontage.project.render.aspect': 'project.render.aspect',
  '/api/paipiange.openmontage.project.compose': 'project.compose',
  '/api/paipiange.openmontage.project.delivery.export': 'project.delivery.export',
  '/api/paipiange.openmontage.project.delivery.import-assets': 'project.delivery.import-assets',
  '/api/paipiange.openmontage.project.run': 'project.run',
  '/api/paipiange.openmontage.project.retry': 'project.retry',
  '/api/paipiange.openmontage.project.research': 'project.research',
  '/api/paipiange.openmontage.project.proposal': 'project.proposal',
  '/api/paipiange.openmontage.project.script': 'project.script',
  '/api/paipiange.openmontage.project.scene-plan': 'project.scene-plan',
  '/api/paipiange.openmontage.project.assets': 'project.assets',
  '/api/paipiange.openmontage.project.assets.regenerate': 'project.assets.regenerate',
  '/api/paipiange.openmontage.project.edit': 'project.edit',
  '/api/paipiange.openmontage.project.backup': 'project.backup',
  '/api/paipiange.openmontage.project.restore': 'project.restore',
  '/api/paipiange.openmontage.batch.start': 'batch.start',
  '/api/paipiange.openmontage.comic.motion': 'comic.motion',
  '/api/paipiange.openmontage.storybook.motion': 'storybook.motion',
  '/api/paipiange.openmontage.github.promo.render': 'github.promo.render',
  '/api/paipiange.openmontage.reference.preview': 'reference.preview',
  '/api/paipiange.openmontage.screen.demo.render': 'screen.demo.render',
  '/api/paipiange.openmontage.animation.render': 'animation.render',
  '/api/paipiange.openmontage.animation.shot.redo': 'animation.shot.redo',
  '/api/paipiange.openmontage.media.render': 'media.render',
  '/api/paipiange.openmontage.clip.render': 'clip.render',
  '/api/paipiange.openmontage.spokesperson.render': 'spokesperson.render',
  '/api/paipiange.openmontage.localization.render': 'localization.render',
}

function recordPerformanceEvent(
  repo: VideoProjectRepository,
  projectId: string,
  eventType: 'performance.operation' | 'performance.resource_blocked',
  payload: Record<string, unknown>,
): void {
  if (!projectId) return
  try {
    if (!repo.getProject(projectId)) return
    repo.appendEvent({ projectId, eventType, payload })
  } catch {
    // Observability projection must never break the API response.
  }
}

async function extractCachedFlag(operation: string, response: Response): Promise<boolean> {
  if (operation !== 'project.render.preview' && operation !== 'project.render.aspect') return false
  if (!response.ok) return false
  try {
    const body = await response.clone().json() as { reused?: unknown }
    return body?.reused === true
  } catch {
    return false
  }
}

function wrapHandler(handler: (request: Request, url: URL) => Promise<Response> | Response): FetchHandler {
  return async (request) => {
    try {
      return await handler(request, new URL(request.url))
    } catch (cause) {
      return failureResponse(cause)
    }
  }
}

export function registerOpenMontageRoutes(deps: ApiDeps, register: RegisterRoute) {
  const engine = deps.openmontageEngine
  const installer = deps.openmontageInstaller

  if (engine) {
    register('/api/paipiange.openmontage.engine', ['GET'], async () => json({ engine: await engine.diagnose() }))
  }
  if (engine && installer) {
    register('/api/paipiange.openmontage.install', ['GET', 'POST'], async (request) => {
      if (request.method === 'GET') return json({ install: installer.getStatus() })
      const body = await request.json().catch(() => null) as { confirm?: unknown; reinstall?: unknown } | null
      if (!body || body.confirm !== true) return error('需要显式确认后才能安装 OpenMontage 引擎（confirm: true）', 422)
      try {
        const install = installer.startInstall({ confirm: true, reinstall: body.reinstall === true })
        return json({ install }, 202)
      } catch (cause) {
        const code = (cause as { code?: string }).code
        const message = cause instanceof Error ? cause.message : String(cause)
        if (code === 'INSTALL_IN_PROGRESS') return error(message, 409)
        if (code === 'CONFIRMATION_REQUIRED') return error(message, 422)
        return error(message, 500)
      }
    })

    register('/api/paipiange.openmontage.install.cancel', ['POST'], async () => {
      try {
        const install = await installer.cancel()
        return json({ install })
      } catch (cause) {
        return error(cause instanceof Error ? cause.message : String(cause), 500)
      }
    })
  }

  const repo = deps.openmontageRepo
  const stageQueue = deps.openmontageStageQueue
  if (!repo || !stageQueue) return

  const api = new OpenMontageApiService({
    repo,
    tasks: deps.tasks,
    stageQueue,
    queue: deps.queue,
    assets: deps.assets,
    engine,
    installer,
    pipeline: deps.openmontagePipeline,
    workspace: deps.openmontageWorkspace,
    research: deps.openmontageResearch,
    proposal: deps.openmontageProposal,
    script: deps.openmontageScript,
    scenePlan: deps.openmontageScenePlan,
    assetService: deps.openmontageAssets,
    editService: deps.openmontageEdit,
    composeService: deps.openmontageCompose,
    delivery: deps.openmontageDelivery,
    gzh: deps.gzh,
    hotspot: deps.hotspot,
    comicRepo: deps.comicRepo,
    comicMotion: deps.openmontageComicMotion,
    storybookService: deps.storybooks,
    storybookMotion: deps.openmontageStorybookMotion,
    githubPromo: deps.openmontageGithubPromo,
    referenceAnalysis: deps.openmontageReferenceAnalysis,
    screenDemo: deps.openmontageScreenDemo,
    animation: deps.openmontageAnimation,
    mediaPipeline: deps.openmontageMediaPipeline,
    clipPipeline: deps.openmontageClipPipeline,
    spokesperson: deps.openmontageSpokesperson,
    localizationDub: deps.openmontageLocalizationDub,
  })

  const pipeline = deps.openmontagePipeline
  const route = (
    path: string,
    methods: string[],
    handler: (request: Request, url: URL) => Promise<Response> | Response,
  ) => register(path, methods, wrapHandler(async (request, url) => {
    const projectId = (url.searchParams.get('projectId') ?? url.searchParams.get('id') ?? '').trim()
    const operation = request.method === 'POST' ? HEAVY_POST_OPERATIONS[path] : undefined
    const runHandler = async (): Promise<Response> => {
      if (pipeline && projectId) {
        const project = repo.getProject(projectId)
        if (project && /^[0-9a-f]{40}$/i.test(project.engineCommit)) {
          return await pipeline.withEngineCommit(project.engineCommit, async () => await handler(request, url))
        }
      }
      return await handler(request, url)
    }
    if (!operation) return await runHandler()
    const startedAt = Date.now()
    const resourceGuard = deps.openmontageResourceGuard
    if (resourceGuard) {
      try {
        await resourceGuard.assertAvailable(operation)
      } catch (cause) {
        if (cause instanceof OpenMontageResourceError) {
          recordPerformanceEvent(repo, projectId, 'performance.resource_blocked', {
            operation,
            issues: cause.issues.map((issue) => ({ ...issue })),
          })
        }
        throw cause
      }
    }
    try {
      const response = await runHandler()
      const cached = await extractCachedFlag(operation, response)
      recordPerformanceEvent(repo, projectId, 'performance.operation', {
        operation,
        durationMs: Math.max(0, Date.now() - startedAt),
        ok: response.ok,
        status: response.status,
        cached,
      })
      return response
    } catch (cause) {
      const failure = failurePayload(cause)
      recordPerformanceEvent(repo, projectId, 'performance.operation', {
        operation,
        durationMs: Math.max(0, Date.now() - startedAt),
        ok: false,
        status: failure.status,
        cached: false,
      })
      throw cause
    }
  }))

  const lifecycle = deps.openmontageLifecycle
  if (lifecycle) {
    route('/api/paipiange.openmontage.versions', ['GET'], () => json({ versions: lifecycle.getVersionsSnapshot() }))

    route('/api/paipiange.openmontage.upgrade', ['POST'], async (request) => {
      const body = await readJsonBody(request)
      const targetCommit = typeof body.targetCommit === 'string' ? body.targetCommit.trim() : ''
      const operation = lifecycle.upgrade(targetCommit, { confirm: body.confirm === true })
      return json({ operation, versions: lifecycle.getVersionsSnapshot() }, 202)
    })

    route('/api/paipiange.openmontage.rollback', ['POST'], async (request) => {
      const body = await readJsonBody(request)
      const targetCommit = typeof body.targetCommit === 'string' && body.targetCommit.trim() ? body.targetCommit.trim() : undefined
      const result = await lifecycle.rollback({ confirm: body.confirm === true, ...(targetCommit ? { targetCommit } : {}) })
      return json({ result, versions: lifecycle.getVersionsSnapshot() })
    })

    route('/api/paipiange.openmontage.uninstall', ['POST'], async (request) => {
      const body = await readJsonBody(request)
      const result = lifecycle.uninstall({
        confirm: body.confirm === true ? true : false,
        ...(body.removeEngines === false ? { removeEngines: false } : {}),
        ...(body.removeProjects === true ? { removeProjects: true } : {}),
        ...(body.removeExports === true ? { removeExports: true } : {}),
        ...(body.removeLogs === true ? { removeLogs: true } : {}),
        ...(body.removeBackups === true ? { removeBackups: true } : {}),
      } as Parameters<typeof lifecycle.uninstall>[0])
      return json({ result, versions: lifecycle.getVersionsSnapshot() })
    })
  }

  const backups = deps.openmontageBackups
  if (backups) {
    route('/api/paipiange.openmontage.project.backups', ['GET'], (_request, url) => {
      const projectId = (url.searchParams.get('projectId') ?? url.searchParams.get('id') ?? '').trim()
      return json({ backups: backups.listBackups(projectId || undefined) })
    })

    route('/api/paipiange.openmontage.project.backup', ['POST'], async (request) => {
      const body = await readJsonBody(request)
      const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : (typeof body.id === 'string' ? body.id.trim() : '')
      if (!projectId) throw new OpenMontageBackupError('PROJECT_ID_INVALID', '缺少项目 ID')
      const label = typeof body.label === 'string' ? body.label : undefined
      const backup = await backups.createBackup(projectId, label !== undefined ? { label } : {})
      return json({ backup }, 201)
    })

    route('/api/paipiange.openmontage.project.restore', ['POST'], async (request) => {
      const body = await readJsonBody(request)
      const backupId = typeof body.backupId === 'string' ? body.backupId.trim() : ''
      if (!backupId) throw new OpenMontageBackupError('BACKUP_ID_INVALID', '缺少备份 ID')
      const result = await backups.restoreBackup(backupId)
      return json({ result })
    })
  }

  const composeJobs = new Map<string, ComposeJobRecord>()

  route('/api/paipiange.openmontage.status', ['GET'], async () => {
    const result = await api.getStatus()
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.capabilities', ['GET'], async () => {
    const result = await api.getCapabilities()
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.diagnostics', ['GET'], async (_request, url) => {
    const diagnostics = deps.openmontageDiagnostics
    if (!diagnostics) {
      throw new OpenMontageApiError('OBSERVABILITY_UNAVAILABLE', 'OpenMontage 本地诊断服务不可用', 503)
    }
    const rawProjectId = (url.searchParams.get('projectId') ?? url.searchParams.get('id') ?? '').trim()
    if (rawProjectId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', '项目 ID 过长')
    const result = await diagnostics.diagnose(rawProjectId || undefined)
    return json(sanitizeForOutput(result), 200)
  })

  route('/api/paipiange.openmontage.pipelines', ['GET'], async (_request, url) => {
    const refresh = parseRefresh(url)
    const result = await api.listPipelines({ refresh })
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.pipeline', ['GET'], async (_request, url) => {
    const name = (url.searchParams.get('name') ?? '').trim()
    if (!name) throw new OpenMontageApiError('VALIDATION_ERROR', '缺少流水线名称')
    const result = await api.getPipeline(name, { refresh: parseRefresh(url) })
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.projects', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const result = api.listProjects({
        status: url.searchParams.get('status'),
        includeArchived: url.searchParams.get('includeArchived'),
        limit: url.searchParams.get('limit'),
        offset: url.searchParams.get('offset'),
      })
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.createProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.projects.batch', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const result = await api.createProjectsBatch(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.library', ['GET'], () => {
    const result = api.getLibraryCatalog()
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.library.series', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const result = api.createLibrarySeries(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.library.series.update', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const result = api.updateLibrarySeries(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.library.asset', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const result = api.createLibraryAsset(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.library.asset.update', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const result = api.updateLibraryAsset(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.library.template', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const result = api.createLibraryTemplate(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.library.template.update', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const result = api.updateLibraryTemplate(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = api.getProjectImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.gzh.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = api.getGzhImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importGzhProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.hotspot.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = api.getHotspotImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importHotspotProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.hotspot.approve', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.approveHotspotImport(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.import.source-status', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const result = api.syncImportSourceStatus(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.comic.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = api.getComicImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importComicProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.comic.motion', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = api.getComicMotion(projectId)
      return json(result.response, result.status)
    }
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderComicMotion(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.comic.motion.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getComicMotionMedia(projectId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.storybook.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = api.getStorybookImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importStorybookProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.storybook.motion', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = api.getStorybookMotion(projectId)
      return json(result.response, result.status)
    }
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderStorybookMotion(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.storybook.motion.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getStorybookMotionMedia(projectId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.github.promo.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = api.getGithubPromoImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importGithubPromoProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.github.promo.render', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderGithubPromo(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.github.promo.render.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getGithubPromoMedia(projectId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.reference.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = api.getReferenceImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importReferenceProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.reference.preview', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderReferencePreview(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.reference.preview.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getReferencePreviewMedia(projectId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.reference.asset', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const name = (url.searchParams.get('name') ?? '').trim()
    if (!name || name.length > 200) {
      throw new OpenMontageApiError('REFERENCE_INVALID', '缺少有效的关键帧文件名 name', 422)
    }
    const head = request.method === 'HEAD'
    const asset = api.getReferenceAsset(projectId, name, { head })
    return new Response(head ? null : new Uint8Array(asset.body), {
      status: asset.status,
      headers: asset.headers,
    })
  })

  route('/api/paipiange.openmontage.screen.demo.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = await api.getScreenDemoImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importScreenDemoProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.screen.demo.render', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderScreenDemo(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.screen.demo.render.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getScreenDemoMedia(projectId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.animation.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = await api.getAnimationImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importAnimationProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.animation.render', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderAnimation(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.animation.shot.redo', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.redoAnimationShot(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.animation.render.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getAnimationMedia(projectId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.media.templates', ['GET'], async () => {
    const result = await api.getMediaPipelineTemplates()
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.media.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = await api.getMediaPipelineImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importMediaPipelineProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.media.render', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderMediaPipeline(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.media.render.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getMediaPipelineMedia(projectId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.clip.templates', ['GET'], async () => {
    const result = await api.getClipPipelineTemplates()
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.clip.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = await api.getClipPipelineImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importClipPipelineProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.clip.render', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderClipPipeline(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.clip.render.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getClipPipelineMedia(projectId, {
      candidateId: url.searchParams.get('candidate'),
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.spokesperson.templates', ['GET'], async () => {
    const result = await api.getSpokespersonTemplates()
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.spokesperson.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = await api.getSpokespersonImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importSpokespersonProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.spokesperson.render', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderSpokesperson(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.spokesperson.render.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getSpokespersonMedia(projectId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.localization.templates', ['GET'], async () => {
    const result = await api.getLocalizationDubTemplates()
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.localization.import', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const projectId = requireProjectId(url)
      const result = await api.getLocalizationDubImport(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.importLocalizationDubProject(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.localization.render', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.renderLocalizationDub(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.localization.render.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const head = request.method === 'HEAD'
    const media = api.getLocalizationDubMedia(projectId, {
      track: url.searchParams.get('track'),
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.project', ['GET', 'PATCH', 'DELETE'], async (request, url) => {
    const projectId = requireProjectId(url)
    if (request.method === 'GET') {
      const result = api.getProject(projectId)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const key = requestKey(request, body)
    const result = request.method === 'PATCH'
      ? await api.updateProject(projectId, body, key)
      : api.deleteProject(projectId, body, key)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.batches', ['GET'], async () => {
    const result = api.listProductionBatches()
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.batch', ['GET', 'POST'], async (request, url) => {
    if (request.method === 'GET') {
      const result = await api.getProductionBatch(requireBatchId(url))
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const result = await api.createProductionBatch(body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.batch.start', ['POST'], async (request, url) => {
    const batchId = requireBatchId(url)
    const body = await readJsonBody(request)
    const result = await api.startProductionBatch(batchId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.render.runtimes', ['GET'], async () => {
    const result = await api.getRenderRuntimes()
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.render.outputs', ['GET'], async (_request, url) => {
    const projectId = requireProjectId(url)
    const result = await api.listRenderOutputs(projectId)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.render.preview', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.createRenderPreview(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.render.aspect', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.createRenderAspectOutput(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.render.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const outputId = (url.searchParams.get('outputId') ?? '').trim()
    if (!outputId) throw new OpenMontageApiError('VALIDATION_ERROR', '缺少 outputId')
    if (outputId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'outputId 过长')
    const head = request.method === 'HEAD'
    const media = api.getRenderOutputMedia(projectId, outputId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.project.run', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.runProject(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.approve', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.approveProject(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.cost.reconcile', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.reconcileProjectCost(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.reject', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.rejectProject(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.pause', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = api.pauseProject(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.resume', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.resumeProject(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.cancel', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = api.cancelProject(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.retry', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.retryProject(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.research', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.generateResearchBrief(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.artifact', ['GET', 'PATCH'], async (request, url) => {
    const projectId = requireProjectId(url)
    const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
    if (request.method === 'GET') {
      if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
      const result = await api.getResearchArtifact(projectId, artifactId || undefined)
      return json(result.response, result.status)
    }
    if (!artifactId) throw new OpenMontageApiError('VALIDATION_ERROR', '缺少 artifactId')
    if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
    const body = await readJsonBody(request)
    const result = await api.updateResearchArtifact(projectId, artifactId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.proposal', ['GET', 'POST', 'PATCH'], async (request, url) => {
    const projectId = requireProjectId(url)
    if (request.method === 'GET') {
      const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
      if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
      const result = await api.getProposal(projectId, artifactId || undefined)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const key = requestKey(request, body)
    if (request.method === 'POST') {
      const result = await api.generateProposal(projectId, body, key)
      return json(result.response, result.status)
    }
    const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
    if (!artifactId) throw new OpenMontageApiError('VALIDATION_ERROR', '缺少 artifactId')
    if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
    const result = await api.updateProposal(projectId, artifactId, body, key)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.script', ['GET', 'POST', 'PATCH'], async (request, url) => {
    const projectId = requireProjectId(url)
    if (request.method === 'GET') {
      const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
      if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
      const result = await api.getScript(projectId, artifactId || undefined)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const key = requestKey(request, body)
    if (request.method === 'POST') {
      const result = await api.generateScript(projectId, body, key)
      return json(result.response, result.status)
    }
    const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
    if (!artifactId) throw new OpenMontageApiError('VALIDATION_ERROR', '缺少 artifactId')
    if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
    const result = await api.updateScript(projectId, artifactId, body, key)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.scene-plan', ['GET', 'POST', 'PATCH'], async (request, url) => {
    const projectId = requireProjectId(url)
    if (request.method === 'GET') {
      const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
      if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
      const sceneId = (url.searchParams.get('sceneId') ?? '').trim()
      if (sceneId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'sceneId 过长')
      const result = await api.getScenePlan(projectId, artifactId || undefined, sceneId || undefined)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const key = requestKey(request, body)
    if (request.method === 'POST') {
      const result = await api.generateScenePlan(projectId, body, key)
      return json(result.response, result.status)
    }
    const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
    if (!artifactId) throw new OpenMontageApiError('VALIDATION_ERROR', '缺少 artifactId')
    if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
    const result = await api.updateScenePlan(projectId, artifactId, body, key)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.assets', ['GET', 'POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    if (request.method === 'GET') {
      const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
      if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
      const assetId = (url.searchParams.get('assetId') ?? '').trim()
      if (assetId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'assetId 过长')
      const result = await api.getAssets(projectId, artifactId || undefined, assetId || undefined)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const key = requestKey(request, body)
    const result = await api.generateAssets(projectId, body, key)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.assets.regenerate', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const key = requestKey(request, body)
    const result = await api.regenerateSceneAssets(projectId, body, key)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.edit', ['GET', 'POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    if (request.method === 'GET') {
      const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
      if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
      const result = await api.getEdit(projectId, artifactId || undefined)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const key = requestKey(request, body)
    const result = await api.generateEdit(projectId, body, key)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.compose', ['GET', 'POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    if (request.method === 'GET') {
      const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
      if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
      const result = await api.getCompose(projectId, artifactId || undefined)
      return json(result.response, result.status)
    }
    const body = await readJsonBody(request)
    const key = requestKey(request, body)
    if (url.searchParams.get('background') === '1') {
      const existing = composeJobs.get(projectId)
      if (existing?.state === 'running') {
        if (existing.clientRequestId !== key) {
          throw new OpenMontageApiError('OPERATION_CONFLICT', '成片渲染正在进行中，请等待完成后再试', 409)
        }
        return json({ accepted: true, job: composeJobView(existing) }, 202)
      }
      const job: ComposeJobRecord = {
        projectId,
        clientRequestId: key,
        state: 'running',
        startedAt: new Date().toISOString(),
        finishedAt: null,
        status: null,
        response: null,
        error: null,
      }
      composeJobs.set(projectId, job)
      void api.generateCompose(projectId, body, key).then(
        (result) => {
          job.state = 'succeeded'
          job.status = result.status
          job.response = result.response
          job.finishedAt = new Date().toISOString()
        },
        (cause: unknown) => {
          const failure = failurePayload(cause)
          job.state = 'failed'
          job.status = failure.status
          job.error = failure.body
          job.finishedAt = new Date().toISOString()
        },
      )
      return json({ accepted: true, job: composeJobView(job) }, 202)
    }
    const result = await api.generateCompose(projectId, body, key)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.compose.job', ['GET'], async (_request, url) => {
    const projectId = requireProjectId(url)
    const job = composeJobs.get(projectId)
    if (!job) throw new OpenMontageApiError('COMPOSE_JOB_NOT_FOUND', '当前没有进行中或最近一次的成片渲染任务', 404)
    return json({ job: composeJobView(job) })
  })

  route('/api/paipiange.openmontage.project.delivery', ['GET'], async (_request, url) => {
    const projectId = requireProjectId(url)
    const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
    if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
    const result = await api.getDelivery(projectId, artifactId || undefined)
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.delivery.export', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.exportDelivery(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.delivery.import-assets', ['POST'], async (request, url) => {
    const projectId = requireProjectId(url)
    const body = await readJsonBody(request)
    const result = await api.importDeliveryAssets(projectId, body, requestKey(request, body))
    return json(result.response, result.status)
  })

  route('/api/paipiange.openmontage.project.delivery.media', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const delivery = deps.openmontageDelivery
    if (!delivery) throw new OpenMontageApiError('DELIVERY_SERVICE_UNAVAILABLE', '未配置成片交付服务', 503)
    const kind = (url.searchParams.get('kind') ?? '').trim()
    const artifactId = (url.searchParams.get('artifactId') ?? '').trim()
    if (artifactId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 过长')
    const head = request.method === 'HEAD'
    const media = await delivery.getMedia(projectId, kind, {
      artifactId: artifactId || undefined,
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') === '1',
      head,
    })
    return mediaResponse(media, head)
  })

  route('/api/paipiange.openmontage.project.delivery.download', ['GET', 'HEAD'], async (request, url) => {
    const projectId = requireProjectId(url)
    const delivery = deps.openmontageDelivery
    if (!delivery) throw new OpenMontageApiError('DELIVERY_SERVICE_UNAVAILABLE', '未配置成片交付服务', 503)
    const exportId = (url.searchParams.get('exportId') ?? '').trim()
    if (!exportId) throw new OpenMontageApiError('VALIDATION_ERROR', '缺少 exportId')
    if (exportId.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'exportId 过长')
    const head = request.method === 'HEAD'
    const media = await delivery.getExportMedia(projectId, exportId, {
      rangeHeader: request.headers.get('range'),
      download: url.searchParams.get('download') !== '0',
      head,
    })
    return mediaResponse(media, head)
  })

  const localAsr = new LocalAsrService()

  route('/api/paipiange.openmontage.asr.status', ['GET'], async () => {
    const status = await localAsr.probe()
    return json(status)
  })

  route('/api/paipiange.openmontage.asr.transcribe', ['POST'], async (request) => {
    const body = (await request.json().catch(() => null)) as JsonObject | null
    if (!body || typeof body !== 'object') {
      throw new LocalAsrError('LOCAL_ASR_INVALID_INPUT', '请求体必须为 JSON 对象', 400)
    }
    const result = await localAsr.transcribeAsset(deps.assets, {
      assetId: typeof body.assetId === 'string' ? body.assetId : '',
      language: typeof body.language === 'string' ? body.language : undefined,
      model: typeof body.model === 'string' ? body.model : undefined,
    })
    return json(result)
  })
}

function mediaResponse(media: DeliveryMediaResult, head: boolean): Response {
  return new Response(head ? null : new Uint8Array(media.body), {
    status: media.status,
    headers: media.headers,
  })
}

function parseRefresh(url: URL): boolean {
  const raw = (url.searchParams.get('refresh') ?? '').trim().toLowerCase()
  return raw === '1' || raw === 'true'
}

function sendNodeJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) {
    try { res.end() } catch { /* connection already closed */ }
    return
  }
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

export interface OpenMontageEventsHandlerOptions {
  repo: VideoProjectRepository
  pollIntervalMs?: number
}

export function createOpenMontageEventsHandler(
  options: OpenMontageEventsHandlerOptions,
): (req: IncomingMessage, res: ServerResponse) => void {
  const { repo } = options
  const pollIntervalMs = Math.max(50, options.pollIntervalMs ?? 250)

  return (req, res) => {
    if (req.method !== 'GET') {
      sendNodeJson(res, 405, { error: '方法不允许', code: 'METHOD_NOT_ALLOWED' })
      return
    }
    let url: URL
    try {
      url = new URL(req.url ?? '/', `http://${req.headers.host || 'localhost'}`)
    } catch {
      sendNodeJson(res, 400, { error: '请求地址无效', code: 'INVALID_URL' })
      return
    }
    let projectId: string
    try {
      projectId = requireProjectId(url)
    } catch (cause) {
      const failure = failurePayload(cause)
      sendNodeJson(res, failure.status, failure.body)
      return
    }

    const rawQueryCursor = url.searchParams.get('cursor')
    const headerCursorValue = req.headers['last-event-id']
    const headerCursor = Array.isArray(headerCursorValue) ? headerCursorValue[0] : headerCursorValue
    const rawCursor = rawQueryCursor !== null ? rawQueryCursor : headerCursor
    let parsedCursor: number | null = null
    if (rawCursor !== null && rawCursor !== undefined && rawCursor.trim() !== '') {
      const trimmed = rawCursor.trim()
      if (!/^\d+$/.test(trimmed)) {
        sendNodeJson(res, 422, { error: 'cursor 必须为非负整数', code: 'VALIDATION_ERROR' })
        return
      }
      const value = Number(trimmed)
      if (!Number.isSafeInteger(value)) {
        sendNodeJson(res, 422, { error: 'cursor 超出范围', code: 'VALIDATION_ERROR' })
        return
      }
      parsedCursor = value
    }

    try {
      if (!repo.getProject(projectId)) {
        sendNodeJson(res, 404, { error: '视频项目不存在', code: 'PROJECT_NOT_FOUND' })
        return
      }
      const initialSnapshot = buildOpenMontageSnapshot(repo, projectId)
      const send = startSse(res)
      const initialLatest = Number(initialSnapshot.lastEventSeq ?? 0)
      let cursor = parsedCursor ?? initialLatest
      let closed = false
      let timer: ReturnType<typeof setInterval> | null = null

      const stop = () => {
        if (closed) return
        closed = true
        if (timer) {
          clearInterval(timer)
          timer = null
        }
        try { res.off('close', stop) } catch { /* ignore */ }
        try { res.off('error', stop) } catch { /* ignore */ }
      }

      const flush = () => {
        if (closed || res.writableEnded) {
          stop()
          return
        }
        const project = repo.getProject(projectId)
        if (!project) {
          cursor = 0
          send('reset', { reason: 'project_deleted', cursor: 0 })
          stop()
          try { res.end() } catch { /* ignore */ }
          return
        }
        const bounds = repo.eventSeqBounds(projectId)
        let resetReason: string | null = null
        if (cursor > bounds.latest) {
          resetReason = 'cursor_out_of_range'
        } else if (bounds.count > 0 && cursor < bounds.oldest - 1) {
          resetReason = 'cursor_before_retention'
        }
        if (resetReason) {
          const fresh = buildOpenMontageSnapshot(repo, projectId)
          cursor = Number(fresh.lastEventSeq ?? 0)
          send('reset', {
            reason: resetReason,
            cursor,
            snapshot: { ...fresh, cursor },
          })
          return
        }
        for (let page = 0; page < 20; page += 1) {
          const events = repo.listEvents(projectId, { afterSeq: cursor, limit: 200 })
          if (events.length === 0) break
          for (const event of events) {
            send('project-event', sanitizeForOutput({
              seq: event.seq,
              projectId: event.projectId,
              runId: event.runId,
              eventType: event.eventType,
              payload: event.payload,
              createdAt: event.createdAt,
            }))
            cursor = event.seq
          }
          if (events.length < 200) break
        }
      }

      res.on('close', stop)
      res.on('error', stop)
      send('snapshot', { ...initialSnapshot, cursor, resumedFrom: parsedCursor })
      flush()
      if (closed) return
      timer = setInterval(() => {
        try {
          flush()
        } catch (cause) {
          const failure = failurePayload(cause)
          try {
            send('error', { message: failure.body.error, code: failure.body.code })
          } catch {
            // stream already closed
          }
          stop()
          try { res.end() } catch { /* ignore */ }
        }
      }, pollIntervalMs)
      const unrefable = timer as unknown as { unref?: () => void }
      unrefable.unref?.()
    } catch (cause) {
      const failure = failurePayload(cause)
      sendNodeJson(res, failure.status, failure.body)
    }
  }
}
