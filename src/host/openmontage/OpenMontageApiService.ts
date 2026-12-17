import { createHash, randomUUID } from 'node:crypto'
import { OPENMONTAGE_ENGINE_COMMIT, type OpenMontageEngineDiagnostics } from '../../shared/openmontage/types'
import type {
  OpenMontageImportRetentionPolicy,
  OpenMontageImportSourceStatus,
  OpenMontageImportSourceType,
} from '../../shared/openmontage/import'
import { isPrivateAsset, type AssetRepository } from '../storage/assetRepository'
import type { TaskRecord, TaskRepository } from '../storage/taskRepository'
import {
  VideoProjectRepositoryError,
  type VideoArtifactRecord,
  type VideoProjectImportRecord,
  type VideoProjectRecord,
  type VideoProjectRepository,
  type VideoProjectStatus,
  type VideoStageRecord,
} from '../storage/videoProjectRepository'
import { redactBridgeText } from './BridgeClient'
import {
  GzhVideoImportError,
  assertApprovedGzhArticle,
  buildGzhVideoImport,
} from './GzhVideoImport'
import type { GzhPipelineService } from '../gzh/GzhPipelineService'
import type { HotSpotService } from '../hotspot/HotSpotService'
import { HotspotVideoImportError, buildHotspotVideoImport } from './HotspotVideoImport'
import { ComicVideoImportError, buildComicVideoImport } from './ComicVideoImport'
import { ComicMotionError, type ComicMotionRenderer } from './ComicMotionRenderer'
import type { ComicRepository } from '../storage/comicRepository'
import { StorybookError } from '../../shared/storybook/types'
import type { StorybookService } from '../storybook/StorybookService'
import { StorybookVideoImportError, buildStorybookVideoImport } from './StorybookVideoImport'
import { StorybookMotionError, type StorybookMotionRenderer } from './StorybookMotionRenderer'
import { GithubPromoImportError, buildGithubPromoImport, type GithubPromoAssetInfo } from './GithubPromoImport'
import { GithubPromoError, type GithubPromoRenderer } from './GithubPromoRenderer'
import { ReferenceAnalysisError, type ReferenceAnalysisService } from './ReferenceAnalysisService'
import { ScreenDemoError, buildScreenDemoImport, redactSensitiveText } from './ScreenDemoImport'
import type { ScreenDemoRenderer } from './ScreenDemoRenderer'
import { AnimationError, buildAnimationImport, computeAnimationSourceHash } from './AnimationImport'
import type { AnimationRenderer } from './AnimationRenderer'
import {
  MediaPipelineError,
  buildMediaPipelineImport,
  buildMediaTemplateAvailability,
  computeMediaSourceHash,
  isOpenMontageMediaPipeline,
  type ResolvedMediaMaterialInput,
} from './MediaPipelineImport'
import type { MediaPipelineRenderer } from './MediaPipelineRenderer'
import {
  ClipPipelineError,
  buildClipPipelineImport,
  buildClipTemplateAvailability,
  computeClipSourceHash,
  isOpenMontageClipPipeline,
  parseClipTranscript,
  type ClipTranscriptSourceInput,
} from './ClipPipelineImport'
import type { ClipPipelineRenderer } from './ClipPipelineRenderer'
import {
  SpokespersonError,
  buildSpokespersonImport,
  buildSpokespersonTemplateAvailability,
  computeSpokespersonSourceHash,
  isOpenMontageSpokespersonPipeline,
} from './SpokespersonPipelineImport'
import type { SpokespersonRenderer } from './SpokespersonRenderer'
import {
  LocalizationDubError,
  buildLocalizationDubImport,
  buildLocalizationDubTemplateAvailability,
  computeLocalizationDubSourceHash,
  isOpenMontageLocalizationDubPipeline,
  preflightLocalizationDubImport,
  type LocalizationDubManifestInput,
} from './LocalizationDubImport'
import type { LocalizationDubRenderer } from './LocalizationDubRenderer'
import {
  LibraryError,
  LibraryService,
  buildLibrarySettingsAttachment,
  projectLibraryView,
  type LibraryBindingInput,
  type ResolvedLibraryBinding,
} from './LibraryService'
import type { GenerationQueue } from '../queue/GenerationQueue'
import { BatchProductionError, BatchProductionService } from './BatchProductionService'
import { RenderOutputError, RenderOutputService } from './RenderOutputService'
import type {
  OpenMontageLibraryAssetKind,
  OpenMontageLibraryAssetRefInput,
  OpenMontageLibraryTemplateCostPolicy,
  OpenMontageLibraryTemplateSettings,
  OpenMontageProjectLibraryBindingSnapshot,
} from '../../shared/openmontage/library'
import {
  OPENMONTAGE_DUB_LANGUAGE_LABELS,
  OPENMONTAGE_LOCALIZATION_DUB_LABEL,
  OPENMONTAGE_LOCALIZATION_DUB_PIPELINE,
  OPENMONTAGE_LOCALIZATION_DUB_SOURCE_TYPE,
  type OpenMontageDubCapabilities,
  type OpenMontageDubConsentInput,
} from '../../shared/openmontage/localizationDub'
import {
  OPENMONTAGE_SPOKESPERSON_PIPELINES,
  OPENMONTAGE_SPOKESPERSON_SOURCE_TYPE,
  OPENMONTAGE_SPOKESPERSON_PIPELINE_LABELS,
  type OpenMontageSpokespersonAuthorizationInput,
} from '../../shared/openmontage/spokespersonPipeline'
import {
  OPENMONTAGE_CLIP_PIPELINES,
  OPENMONTAGE_CLIP_PIPELINE_SOURCE_TYPE,
  type OpenMontageClipPipeline,
  type OpenMontageClipTranscriptOrigin,
} from '../../shared/openmontage/clipPipeline'
import {
  OPENMONTAGE_MEDIA_PIPELINES,
  OPENMONTAGE_MEDIA_PIPELINE_SOURCE_TYPE,
  type OpenMontageMediaBeatInput,
  type OpenMontageMediaMusicPlanInput,
  type OpenMontageMediaPipeline,
} from '../../shared/openmontage/mediaPipeline'
import type {
  OpenMontageAnimationCharacterInput,
  OpenMontageAnimationSceneInput,
  OpenMontageAnimationShotActionOverride,
  OpenMontageAnimationShotTweak,
} from '../../shared/openmontage/animation'
import {
  OPENMONTAGE_SCREEN_DEMO_PIPELINE,
  type OpenMontageScreenDemoRedactionInput,
  type OpenMontageScreenDemoStepInput,
} from '../../shared/openmontage/screenDemo'
import {
  OPENMONTAGE_GITHUB_PROMO_ASPECT_RATIOS,
  OPENMONTAGE_GITHUB_PROMO_SUBTITLE_LANGUAGES,
  type OpenMontageGithubPromoAspectRatio,
  type OpenMontageGithubPromoSubtitleLanguage,
  type OpenMontageGithubPromoVisualInput,
} from '../../shared/openmontage/githubPromo'
import {
  OPENMONTAGE_REFERENCE_CONCEPT_IDS,
  OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC,
  type OpenMontageReferenceConceptId,
} from '../../shared/openmontage/referenceAnalysis'
import {
  ProjectImportError,
  buildProjectImportDetail,
  buildProjectImportSummary,
  isImportSourceType,
  normalizeImportRetentionPolicy,
  normalizeImportSourceStatus,
  normalizeProjectImportSource,
  redactImportStrings,
} from './ProjectImport'
import {
  CostProtectionError,
  assertBudgetAllowsAdditional,
  assertNoUnreconciledCosts,
  buildCostSummary,
  parseStrictBudget,
} from './CostProtection'
import type { EngineManager } from './EngineManager'
import type { OpenMontageInstaller } from './OpenMontageInstaller'
import { OpenMontageStageError, OpenMontageStageQueue } from './OpenMontageStageQueue'
import { PipelineServiceError, type PipelinePreflight, type PipelineService } from './PipelineService'
import { ProjectWorkspaceError, type ProjectWorkspaceProjectInput, type ProjectWorkspaceService } from './ProjectWorkspace'
import { normalizeResearchSources, ResearchError, type ResearchBriefService } from './ResearchBrief'
import { ProposalError, type ProposalService } from './Proposal'
import { ScriptError, type ScriptService } from './Script'
import { ScenePlanError, type ScenePlanService } from './ScenePlan'
import { AssetError, type AssetService } from './Asset'
import { EditError, type EditService } from './Edit'
import { ComposeError, type ComposeService } from './Compose'
import { DeliveryError, type DeliveryService } from './Delivery'

const SECRET_KEY_PATTERN = /(api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|passwd|authorization|cookie|private[_-]?key|credential)/i
const MAX_STRING_LENGTH = 4000
const MAX_CLIENT_REQUEST_ID_LENGTH = 200
const PROJECT_STATUSES: readonly VideoProjectStatus[] = [
  'draft',
  'queued',
  'running',
  'awaiting_approval',
  'paused',
  'needs_reconciliation',
  'failed',
  'cancelling',
  'cancelled',
  'succeeded',
]
const EDITABLE_PROJECT_STATUSES: readonly VideoProjectStatus[] = [
  'draft',
  'awaiting_approval',
  'paused',
  'failed',
  'needs_reconciliation',
  'cancelled',
]
const LOCKED_PROJECT_STATUSES: readonly VideoProjectStatus[] = ['queued', 'running', 'cancelling']
const CREATE_KEYS = new Set([
  'clientRequestId',
  'title',
  'topic',
  'pipeline',
  'language',
  'durationSec',
  'aspectRatio',
  'fps',
  'budget',
  'sourceAssetIds',
  'providerPreferences',
  'researchSources',
  'ttsVoiceId',
  'ttsRemoteConsent',
])
const UPDATE_KEYS = new Set([
  'clientRequestId',
  'expectedRevision',
  'title',
  'topic',
  'language',
  'durationSec',
  'aspectRatio',
  'fps',
  'budget',
  'sourceAssetIds',
  'providerPreferences',
  'researchSources',
  'ttsVoiceId',
  'ttsRemoteConsent',
  'settings',
])
const CREATE_LIBRARY_KEYS = ['seriesId', 'templateId', 'templateVersion', 'libraryAssets'] as const
const CREATE_WITH_LIBRARY_KEYS = new Set([
  ...CREATE_KEYS,
  ...CREATE_LIBRARY_KEYS,
])
const BATCH_KEYS = new Set([
  'clientRequestId',
  'templateId',
  'templateVersion',
  'seriesId',
  'libraryAssets',
  'topic',
  'items',
])
const BATCH_ITEM_KEYS = new Set(['title', 'topic'])
const LIBRARY_REF_KEYS = new Set(['id', 'version'])
const LIBRARY_SERIES_CREATE_KEYS = new Set(['clientRequestId', 'name', 'description'])
const LIBRARY_SERIES_UPDATE_KEYS = new Set(['clientRequestId', 'id', 'name', 'description'])
const LIBRARY_ASSET_CREATE_KEYS = new Set([
  'clientRequestId',
  'kind',
  'name',
  'description',
  'source',
  'license',
  'licenseUrl',
  'attribution',
  'authorized',
  'payload',
])
const LIBRARY_ASSET_UPDATE_KEYS = new Set([
  'clientRequestId',
  'id',
  'name',
  'description',
  'source',
  'license',
  'licenseUrl',
  'attribution',
  'authorized',
  'payload',
])
const LIBRARY_TEMPLATE_CREATE_KEYS = new Set([
  'clientRequestId',
  'name',
  'pipeline',
  'description',
  'settings',
  'costPolicy',
])
const LIBRARY_TEMPLATE_UPDATE_KEYS = new Set([
  'clientRequestId',
  'id',
  'name',
  'pipeline',
  'description',
  'settings',
  'costPolicy',
])
const SETTINGS_KEYS = new Set([
  'topic',
  'language',
  'durationSec',
  'aspectRatio',
  'fps',
  'budget',
  'sourceAssetIds',
  'providerPreferences',
  'researchSources',
  'ttsVoiceId',
  'ttsRemoteConsent',
])
const BUDGET_KEYS = new Set(['currency', 'capMinor', 'requirePaidApproval'])
const IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'newVersion',
  'retentionPolicy',
  'source',
])
const IMPORT_SOURCE_STATUS_KEYS = new Set([
  'clientRequestId',
  'sourceType',
  'sourceId',
  'sourceRevision',
  'status',
])
const GZH_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'gzhProjectId',
  'newVersion',
  'retentionPolicy',
])
const COMIC_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'comicProjectId',
  'newVersion',
  'retentionPolicy',
])
const COMIC_MOTION_KEYS = new Set([
  'clientRequestId',
  'mode',
  'approvePlan',
  'allowRemoteAssets',
  'maxRetries',
  'retryFailedOnly',
])
const STORYBOOK_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'storybookProjectId',
  'newVersion',
  'retentionPolicy',
])
const HOTSPOT_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'topicId',
  'newVersion',
  'retentionPolicy',
])
const HOTSPOT_APPROVAL_KEYS = new Set([
  'clientRequestId',
  'confirm',
  'note',
])
const STORYBOOK_MOTION_KEYS = new Set([
  'clientRequestId',
  'mode',
  'variant',
  'approvePlan',
  'allowRemoteAssets',
  'maxRetries',
  'retryFailedOnly',
])
const GITHUB_PROMO_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'repoUrl',
  'version',
  'license',
  'licenseAttribution',
  'readme',
  'readmeSourceName',
  'readmeEn',
  'screenshots',
  'recording',
  'notes',
  'newVersion',
  'retentionPolicy',
])
const GITHUB_PROMO_RENDER_KEYS = new Set([
  'clientRequestId',
  'aspectRatio',
  'subtitleLanguage',
  'approvePlan',
])
const SCREEN_DEMO_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'assetId',
  'captureMode',
  'captureTool',
  'capturePermission',
  'steps',
  'redactions',
  'narrationEnabled',
  'narrationLanguage',
  'notes',
  'newVersion',
  'retentionPolicy',
])
const SCREEN_DEMO_RENDER_KEYS = new Set([
  'clientRequestId',
  'approvePlan',
])
const ANIMATION_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'brief',
  'playbook',
  'scenes',
  'characters',
  'notes',
  'newVersion',
  'retentionPolicy',
])
const ANIMATION_RENDER_KEYS = new Set([
  'clientRequestId',
  'approvePlan',
])
const ANIMATION_SHOT_REDO_KEYS = new Set([
  'clientRequestId',
  'shotId',
  'reason',
  'characterTweaks',
  'actionOverrides',
])
const MEDIA_PIPELINE_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'brief',
  'playbook',
  'notes',
  'newVersion',
  'retentionPolicy',
  'requestedProvider',
  'materials',
  'beats',
  'musicPlan',
])
const MEDIA_PIPELINE_RENDER_KEYS = new Set([
  'clientRequestId',
  'approvePlan',
])
const CLIP_PIPELINE_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'brief',
  'playbook',
  'notes',
  'newVersion',
  'retentionPolicy',
  'requestedProvider',
  'candidateCount',
  'minClipDurationSec',
  'maxClipDurationSec',
  'sourceVideo',
  'transcript',
])
const CLIP_PIPELINE_RENDER_KEYS = new Set([
  'clientRequestId',
  'approvePlan',
])
const SPOKESPERSON_PIPELINE_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'brief',
  'playbook',
  'notes',
  'newVersion',
  'retentionPolicy',
  'requestedProvider',
  'maxDurationSec',
  'selectedSegmentIds',
  'sourceVideo',
  'consent',
  'transcript',
])
const SPOKESPERSON_PIPELINE_RENDER_KEYS = new Set([
  'clientRequestId',
  'approvePlan',
  'lipSyncReviewConfirmed',
])
const SPOKESPERSON_CONSENT_KEYS = new Set([
  'footageAuthorized',
  'voiceAuthorized',
  'avatarAuthorized',
  'authorizedAvatarName',
  'authorizedVoiceName',
  'consentNotes',
  'costConfirmed',
])
const LOCALIZATION_DUB_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'brief',
  'playbook',
  'notes',
  'newVersion',
  'retentionPolicy',
  'requestedProvider',
  'requestedTranslationBackendId',
  'requestedTtsProvider',
  'requestedVoiceId',
  'targetLanguage',
  'sourceLanguage',
  'sourceVideo',
  'transcript',
  'consent',
])
const LOCALIZATION_DUB_RENDER_KEYS = new Set([
  'clientRequestId',
  'approvePlan',
  'translationReviewConfirmed',
  'timingReviewConfirmed',
  'pronunciationReviewConfirmed',
])
const LOCALIZATION_DUB_CONSENT_KEYS = new Set([
  'sourceRightsAuthorized',
  'translationAuthorized',
  'voiceSynthesisAuthorized',
  'consentNotes',
  'costConfirmed',
])
const REFERENCE_IMPORT_KEYS = new Set([
  ...CREATE_KEYS,
  'sourceMode',
  'assetId',
  'sourceUrl',
  'sourceLabel',
  'sourceRightsConfirmed',
  'rightsNote',
  'sourceLicense',
  'sourceAttribution',
  'brief',
  'transcriptText',
  'notes',
  'newVersion',
  'retentionPolicy',
])
const REFERENCE_PREVIEW_KEYS = new Set([
  'clientRequestId',
  'conceptId',
  'approvePlan',
])

export class OpenMontageApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number = httpStatusForOpenMontageCode(code),
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'OpenMontageApiError'
  }
}

export interface OpenMontageApiServiceOptions {
  repo: VideoProjectRepository
  tasks: TaskRepository
  stageQueue: OpenMontageStageQueue
  queue?: GenerationQueue
  batchProduction?: BatchProductionService
  renderOutputs?: RenderOutputService
  assets?: AssetRepository
  engine?: EngineManager
  installer?: OpenMontageInstaller
  pipeline?: PipelineService
  workspace?: ProjectWorkspaceService
  research?: ResearchBriefService
  proposal?: ProposalService
  script?: ScriptService
  scenePlan?: ScenePlanService
  assetService?: AssetService
  editService?: EditService
  composeService?: ComposeService
  delivery?: DeliveryService
  gzh?: GzhPipelineService
  hotspot?: HotSpotService
  comicRepo?: ComicRepository
  comicMotion?: ComicMotionRenderer
  storybookService?: StorybookService
  storybookMotion?: StorybookMotionRenderer
  githubPromo?: GithubPromoRenderer
  referenceAnalysis?: ReferenceAnalysisService
  screenDemo?: ScreenDemoRenderer
  animation?: AnimationRenderer
  mediaPipeline?: MediaPipelineRenderer
  clipPipeline?: ClipPipelineRenderer
  spokesperson?: SpokespersonRenderer
  localizationDub?: LocalizationDubRenderer
}

export interface OpenMontageApiResult {
  status: number
  response: Record<string, unknown>
}

interface OperationExecution extends OpenMontageApiResult {
  projectId?: string | null
}

type JsonObject = Record<string, unknown>

export function httpStatusForOpenMontageCode(code: string): number {
  if (code === 'INSUFFICIENT_RESOURCES') return 507
  if (code === 'BATCH_INVALID' || code === 'BATCH_BUDGET_INVALID' || code === 'RENDER_INVALID_INPUT' || code === 'RENDER_INVALID_ASPECT' || code === 'RENDER_RUNTIME_UNVERIFIED' || code === 'RENDER_RUNTIME_UNKNOWN') return 422
  if (code === 'BATCH_NOT_FOUND' || code === 'RENDER_OUTPUT_NOT_FOUND' || code === 'RENDER_OUTPUT_FILE_MISSING') return 404
  if (code === 'BATCH_PROJECT_CONFLICT' || code === 'BATCH_BUDGET_CONFLICT' || code === 'BATCH_PROJECT_UNAVAILABLE' || code === 'RENDER_OUTPUT_NOT_READY') return 409
  if (code === 'RENDER_PATH_UNSAFE') return 403
  if (code === 'RENDER_PREVIEW_FAILED' || code === 'RENDER_ASPECT_FAILED') return 502
  if (code === 'RENDER_RUNTIME_UNAVAILABLE' || code === 'RENDER_WORKSPACE_UNAVAILABLE' || code === 'RENDER_SERVICE_UNAVAILABLE' || code === 'BATCH_SERVICE_UNAVAILABLE') return 503
  if (code === 'VALIDATION_ERROR' || code === 'INVALID_BODY' || code === 'INVALID_SETTINGS' || code === 'PIPELINE_INVALID' || code === 'GZH_ARTICLE_INVALID' || code === 'HOTSPOT_TOPIC_INVALID' || code === 'HOTSPOT_APPROVAL_INVALID' || code === 'COMIC_PROJECT_INVALID' || code === 'COMIC_MOTION_INVALID' || code === 'STORYBOOK_PROJECT_INVALID' || code === 'STORYBOOK_MOTION_INVALID' || code === 'GITHUB_PROMO_INVALID' || code === 'GITHUB_PROMO_VISUAL_REQUIRED' || code === 'REFERENCE_INVALID' || code === 'REFERENCE_SOURCE_INVALID' || code === 'SCREEN_DEMO_INVALID' || code === 'SCREEN_DEMO_MANIFEST_INVALID' || code === 'SCREEN_DEMO_ASSET_INVALID' || code === 'SCREEN_DEMO_NARRATION_UNAVAILABLE' || code === 'GITHUB_PROMO_ASSET_INVALID' || code === 'DELIVERY_INVALID_INPUT' || code === 'DELIVERY_ZIP_UNSAFE' || code === 'DELIVERY_ZIP_INVALID' || code === 'DELIVERY_RANGE_INVALID' || code === 'DELIVERY_PATH_UNSAFE' || code === 'DELIVERY_COVER_FAILED' || code === 'DELIVERY_EXPORT_FAILED' || code === 'DELIVERY_LIBRARY_FAILED') {
    if (code === 'DELIVERY_COVER_FAILED' || code === 'DELIVERY_EXPORT_FAILED' || code === 'DELIVERY_LIBRARY_FAILED') return 502
    return 422
  }
  if (code === 'PROJECT_NOT_FOUND' || code === 'STAGE_NOT_FOUND' || code === 'ARTIFACT_NOT_FOUND' || code === 'RUN_NOT_FOUND' || code === 'PIPELINE_NOT_FOUND' || code === 'GZH_PROJECT_NOT_FOUND' || code === 'HOTSPOT_TOPIC_NOT_FOUND' || code === 'HOTSPOT_IMPORT_NOT_FOUND' || code === 'COMIC_PROJECT_NOT_FOUND' || code === 'COMIC_MOTION_STATE_NOT_FOUND' || code === 'STORYBOOK_PROJECT_NOT_FOUND' || code === 'STORYBOOK_MOTION_STATE_NOT_FOUND' || code === 'GITHUB_PROMO_IMPORT_NOT_FOUND' || code === 'GITHUB_PROMO_STATE_NOT_FOUND' || code === 'REFERENCE_IMPORT_NOT_FOUND' || code === 'REFERENCE_STATE_NOT_FOUND' || code === 'REFERENCE_CONCEPT_NOT_FOUND' || code === 'REFERENCE_KEYFRAME_MISSING' || code === 'SCREEN_DEMO_RECORDING_MISSING' || code === 'SCREEN_DEMO_STATE_NOT_FOUND' || code === 'SCREEN_DEMO_IMPORT_NOT_FOUND' || code === 'DELIVERY_ARTIFACT_NOT_FOUND' || code === 'DELIVERY_MEDIA_NOT_FOUND' || code === 'DELIVERY_EXPORT_NOT_FOUND' || code === 'DELIVERY_DELIVERABLE_UNAVAILABLE' || code === 'PROJECT_IMPORT_NOT_FOUND') return 404
  if (code === 'FORBIDDEN' || code === 'UNAUTHORIZED' || code === 'PROJECT_ARCHIVED_SCOPE' || code === 'REFERENCE_SOURCE_UNAUTHORIZED' || code === 'SCREEN_DEMO_CAPTURE_PERMISSION_REQUIRED') return 403
  if (
    code === 'REVISION_CONFLICT'
    || code === 'IDEMPOTENCY_CONFLICT'
    || code === 'OPERATION_CONFLICT'
    || code === 'CLIENT_REQUEST_CONFLICT'
    || code === 'ACTIVE_STAGE_CONFLICT'
    || code === 'ACTIVE_RUN_CONFLICT'
    || code === 'STAGE_TRANSITION_CONFLICT'
    || code === 'INVALID_STATE'
    || code === 'INVALID_PROJECT_STATUS'
    || code === 'INVALID_STAGE_STATUS'
    || code === 'PROJECT_ARCHIVED'
    || code === 'PROJECT_LOCKED'
    || code === 'APPROVAL_REQUIRED'
    || code === 'BUDGET_EXCEEDED'
    || code === 'COST_RECONCILIATION_REQUIRED'
    || code === 'COST_APPROVAL_REQUIRED'
    || code === 'COST_LEDGER_INVALID'
    || code === 'ASSET_COST_RECONCILIATION_REQUIRED'
    || code === 'ARTIFACT_INVALID'
    || code === 'ARTIFACT_DUPLICATE'
    || code === 'REMOTE_STATUS_UNKNOWN'
    || code === 'NO_LEGAL_STAGE'
    || code === 'DELIVERY_NOT_READY'
    || code === 'DELIVERY_QC_FAILED'
    || code === 'DELIVERY_APPROVAL_REQUIRED'
    || code === 'DELIVERY_REJECTED'
    || code === 'DELIVERY_STALE'
    || code === 'DELIVERY_STAGE_NOT_SUCCEEDED'
    || code === 'DELIVERY_ARTIFACT_INVALID'
    || code === 'DELIVERY_LIBRARY_INTEGRITY'
    || code === 'IMPORT_VERSION_EXISTS'
    || code === 'SOURCE_REFERENCE_MISSING'
    || code === 'GZH_ARTICLE_NOT_APPROVED'
    || code === 'HOTSPOT_APPROVAL_REQUIRED'
    || code === 'COMIC_PROJECT_NOT_READY'
    || code === 'COMIC_MOTION_PLAN_NOT_APPROVED'
    || code === 'COMIC_REMOTE_ASSET_CONSENT_REQUIRED'
    || code === 'COMIC_MOTION_IMAGE_MISSING'
    || code === 'STORYBOOK_PROJECT_NOT_READY'
    || code === 'STORYBOOK_MOTION_PLAN_NOT_APPROVED'
    || code === 'STORYBOOK_PRIVATE_ASSET_CONSENT_REQUIRED'
    || code === 'STORYBOOK_PRIVATE_ASSET_REJECTED'
    || code === 'STORYBOOK_MOTION_IMAGE_MISSING'
    || code === 'STORYBOOK_MOTION_VARIANT_UNAVAILABLE'
    || code === 'GITHUB_PROMO_PLAN_NOT_APPROVED'
    || code === 'GITHUB_PROMO_VARIANT_UNAVAILABLE'
    || code === 'GITHUB_PROMO_VISUAL_MISSING'
    || code === 'REFERENCE_PLAN_NOT_APPROVED'
    || code === 'SCREEN_DEMO_PLAN_NOT_APPROVED'
  ) return 409
  if (
    code === 'RESEARCH_SOURCES_INVALID'
    || code === 'RESEARCH_SCHEMA_INVALID'
    || code === 'RESEARCH_SOURCE_UNAUTHORIZED'
    || code === 'RESEARCH_CITATION_MISSING'
    || code === 'RESEARCH_QUALITY_INSUFFICIENT'
    || code === 'PROPOSAL_SCHEMA_INVALID'
    || code === 'PROPOSAL_QUALITY_INSUFFICIENT'
    || code === 'PROPOSAL_CITATION_MISSING'
    || code === 'PROPOSAL_RUNTIME_SELECTION_INVALID'
    || code === 'PROPOSAL_APPROVAL_INVALID'
    || code === 'APPROVAL_RUNTIME_REQUIRED'
    || code === 'SCRIPT_SCHEMA_INVALID'
    || code === 'SCRIPT_QUALITY_INSUFFICIENT'
    || code === 'SCRIPT_CITATION_MISSING'
    || code === 'SCRIPT_APPROVAL_INVALID'
    || code === 'SCENE_PLAN_SCHEMA_INVALID'
    || code === 'SCENE_PLAN_QUALITY_INSUFFICIENT'
    || code === 'SCENE_PLAN_TIMELINE_INVALID'
    || code === 'SCENE_PLAN_VARIETY_INSUFFICIENT'
    || code === 'SCENE_PLAN_UNKNOWN_REFERENCE'
    || code === 'SCENE_PLAN_PROVIDER_UNAVAILABLE'
    || code === 'SCENE_PLAN_APPROVAL_INVALID'
    || code === 'ASSET_SCHEMA_INVALID'
    || code === 'ASSET_QUALITY_INSUFFICIENT'
    || code === 'ASSET_UNKNOWN_REFERENCE'
    || code === 'ASSET_PROVIDER_UNAVAILABLE'
    || code === 'ASSET_APPROVAL_INVALID'
    || code === 'ASSET_TOOL_COST_REQUIRED'
    || code === 'EDIT_SCHEMA_INVALID'
    || code === 'EDIT_QUALITY_INSUFFICIENT'
    || code === 'EDIT_UNKNOWN_REFERENCE'
    || code === 'EDIT_SUBTITLE_OUT_OF_BOUNDS'
    || code === 'EDIT_SUBTITLE_INVALID'
    || code === 'EDIT_RUNTIME_MISMATCH'
    || code === 'EDIT_RESOLUTION_MISMATCH'
    || code === 'EDIT_MEDIA_DURATION_MISMATCH'
    || code === 'EDIT_AUDIO_MISSING'
    || code === 'EDIT_MEDIA_MISSING'
    || code === 'EDIT_APPROVAL_INVALID'
    || code === 'COMPOSE_SCHEMA_INVALID'
    || code === 'COMPOSE_QC_FAILED'
    || code === 'COMPOSE_REPAIR_LIMIT'
    || code === 'COMPOSE_APPROVAL_INVALID'
  ) return 422
  if (
    code === 'RESEARCH_BLOCKED'
    || code === 'RESEARCH_ARTIFACT_INVALID'
    || code === 'PROPOSAL_BLOCKED'
    || code === 'PROPOSAL_ARTIFACT_INVALID'
    || code === 'PROPOSAL_STALE'
    || code === 'SCRIPT_BLOCKED'
    || code === 'SCRIPT_APPROVAL_REQUIRED'
    || code === 'SCRIPT_ARTIFACT_INVALID'
    || code === 'SCRIPT_STALE'
    || code === 'SCENE_PLAN_BLOCKED'
    || code === 'SCENE_PLAN_APPROVAL_REQUIRED'
    || code === 'SCENE_PLAN_ARTIFACT_INVALID'
    || code === 'SCENE_PLAN_STALE'
    || code === 'ASSET_BLOCKED'
    || code === 'ASSET_APPROVAL_REQUIRED'
    || code === 'ASSET_ARTIFACT_INVALID'
    || code === 'ASSET_STALE'
    || code === 'EDIT_BLOCKED'
    || code === 'EDIT_APPROVAL_REQUIRED'
    || code === 'EDIT_ARTIFACT_INVALID'
    || code === 'EDIT_STALE'
    || code === 'EDIT_MEDIA_INVALID'
    || code === 'COMPOSE_BLOCKED'
    || code === 'COMPOSE_APPROVAL_REQUIRED'
    || code === 'COMPOSE_ARTIFACT_INVALID'
    || code === 'COMPOSE_STALE'
    || code === 'APPROVAL_HASH_MISMATCH'
  ) return 409
  if (code === 'ASSET_GENERATION_FAILED' || code === 'ASSET_TOOL_FAILED' || code === 'EDIT_PROBE_FAILED' || code === 'EDIT_MIX_FAILED' || code === 'COMPOSE_RENDER_FAILED' || code === 'COMIC_MOTION_RENDER_FAILED' || code === 'STORYBOOK_MOTION_RENDER_FAILED' || code === 'GITHUB_PROMO_RENDER_FAILED' || code === 'REFERENCE_RENDER_FAILED' || code === 'REFERENCE_SOURCE_AUTH_FAILED') return 502
  if (code === 'RESEARCH_ARTIFACT_NOT_FOUND' || code === 'PROPOSAL_ARTIFACT_NOT_FOUND' || code === 'SCRIPT_ARTIFACT_NOT_FOUND' || code === 'SCENE_PLAN_ARTIFACT_NOT_FOUND' || code === 'ASSET_ARTIFACT_NOT_FOUND' || code === 'EDIT_ARTIFACT_NOT_FOUND' || code === 'COMPOSE_ARTIFACT_NOT_FOUND') return 404
  if (
    code === 'ENGINE_MISSING'
    || code === 'AGENT_UNAVAILABLE'
    || code === 'CAPABILITY_UNAVAILABLE'
    || code === 'RESEARCH_STAGE_UNAVAILABLE'
    || code === 'RESEARCH_SCHEMA_UNAVAILABLE'
    || code === 'RESEARCH_ARTIFACT_WRITE_FAILED'
    || code === 'RESEARCH_WORKSPACE_UNAVAILABLE'
    || code === 'RESEARCH_SERVICE_UNAVAILABLE'
    || code === 'PROPOSAL_STAGE_UNAVAILABLE'
    || code === 'PROPOSAL_SCHEMA_UNAVAILABLE'
    || code === 'PROPOSAL_ARTIFACT_WRITE_FAILED'
    || code === 'PROPOSAL_WORKSPACE_UNAVAILABLE'
    || code === 'PROPOSAL_SERVICE_UNAVAILABLE'
    || code === 'SCRIPT_STAGE_UNAVAILABLE'
    || code === 'SCRIPT_SCHEMA_UNAVAILABLE'
    || code === 'SCRIPT_ARTIFACT_WRITE_FAILED'
    || code === 'SCRIPT_WORKSPACE_UNAVAILABLE'
    || code === 'SCRIPT_SERVICE_UNAVAILABLE'
    || code === 'SCRIPT_TTS_UNAVAILABLE'
    || code === 'SCRIPT_TTS_FAILED'
    || code === 'SCENE_PLAN_STAGE_UNAVAILABLE'
    || code === 'SCENE_PLAN_SCHEMA_UNAVAILABLE'
    || code === 'SCENE_PLAN_ARTIFACT_WRITE_FAILED'
    || code === 'SCENE_PLAN_WORKSPACE_UNAVAILABLE'
    || code === 'SCENE_PLAN_SERVICE_UNAVAILABLE'
    || code === 'ASSET_STAGE_UNAVAILABLE'
    || code === 'ASSET_SCHEMA_UNAVAILABLE'
    || code === 'ASSET_TOOL_UNAVAILABLE'
    || code === 'ASSET_ARTIFACT_WRITE_FAILED'
    || code === 'ASSET_WORKSPACE_UNAVAILABLE'
    || code === 'ASSET_SERVICE_UNAVAILABLE'
    || code === 'EDIT_STAGE_UNAVAILABLE'
    || code === 'EDIT_SCHEMA_UNAVAILABLE'
    || code === 'EDIT_ARTIFACT_WRITE_FAILED'
    || code === 'EDIT_WORKSPACE_UNAVAILABLE'
    || code === 'EDIT_SERVICE_UNAVAILABLE'
    || code === 'COMPOSE_STAGE_UNAVAILABLE'
    || code === 'COMPOSE_SCHEMA_UNAVAILABLE'
    || code === 'COMPOSE_ARTIFACT_WRITE_FAILED'
    || code === 'COMPOSE_WORKSPACE_UNAVAILABLE'
    || code === 'COMPOSE_SERVICE_UNAVAILABLE'
    || code === 'COMPOSE_TOOL_UNAVAILABLE'
    || code === 'DELIVERY_WORKSPACE_UNAVAILABLE'
    || code === 'DELIVERY_SERVICE_UNAVAILABLE'
    || code === 'COMIC_SERVICE_UNAVAILABLE'
    || code === 'COMIC_MOTION_SERVICE_UNAVAILABLE'
    || code === 'COMIC_MUSE_UNAVAILABLE'
    || code === 'STORYBOOK_SERVICE_UNAVAILABLE'
    || code === 'STORYBOOK_MOTION_SERVICE_UNAVAILABLE'
    || code === 'HOTSPOT_SERVICE_UNAVAILABLE'
    || code === 'STORYBOOK_MUSE_UNAVAILABLE'
    || code === 'GITHUB_PROMO_SERVICE_UNAVAILABLE'
    || code === 'REFERENCE_SERVICE_UNAVAILABLE'
    || code === 'SCREEN_DEMO_SERVICE_UNAVAILABLE'
  ) return 503
  if (code === 'ANIMATION_INVALID' || code === 'ANIMATION_MANIFEST_INVALID' || code === 'ANIMATION_3D_UNSUPPORTED' || code === 'ANIMATION_ASSET_INVALID') return 422
  if (code === 'ANIMATION_IMPORT_NOT_FOUND' || code === 'ANIMATION_STATE_NOT_FOUND' || code === 'ANIMATION_SHOT_NOT_FOUND') return 404
  if (code === 'ANIMATION_PLAN_NOT_APPROVED') return 409
  if (code === 'ANIMATION_SERVICE_UNAVAILABLE') return 503
  if (code === 'ANIMATION_RENDER_FAILED' || code === 'ANIMATION_QA_FAILED') return 500
  if (code === 'MEDIA_PIPELINE_INVALID' || code === 'MEDIA_PIPELINE_MANIFEST_INVALID' || code === 'MEDIA_PIPELINE_TEMPLATE_UNAVAILABLE' || code === 'MEDIA_PIPELINE_PROVIDER_UNAVAILABLE' || code === 'MEDIA_PIPELINE_MATERIAL_INVALID' || code === 'MEDIA_PIPELINE_LICENSE_REQUIRED' || code === 'MEDIA_PIPELINE_MUSIC_REQUIRED') return 422
  if (code === 'MEDIA_PIPELINE_IMPORT_NOT_FOUND' || code === 'MEDIA_PIPELINE_STATE_NOT_FOUND') return 404
  if (code === 'MEDIA_PIPELINE_PLAN_NOT_APPROVED') return 409
  if (code === 'MEDIA_PIPELINE_SERVICE_UNAVAILABLE') return 503
  if (code === 'MEDIA_PIPELINE_RENDER_FAILED') return 500
  if (code === 'CLIP_PIPELINE_INVALID' || code === 'CLIP_PIPELINE_MANIFEST_INVALID' || code === 'CLIP_PIPELINE_TEMPLATE_UNAVAILABLE' || code === 'CLIP_PIPELINE_PROVIDER_UNAVAILABLE' || code === 'CLIP_PIPELINE_SOURCE_INVALID' || code === 'CLIP_PIPELINE_LICENSE_REQUIRED' || code === 'CLIP_PIPELINE_TRANSCRIPT_REQUIRED' || code === 'CLIP_PIPELINE_TRANSCRIPT_INVALID') return 422
  if (code === 'CLIP_PIPELINE_IMPORT_NOT_FOUND' || code === 'CLIP_PIPELINE_STATE_NOT_FOUND') return 404
  if (code === 'CLIP_PIPELINE_PLAN_NOT_APPROVED') return 409
  if (code === 'CLIP_PIPELINE_SERVICE_UNAVAILABLE') return 503
  if (code === 'CLIP_PIPELINE_RENDER_FAILED') return 500
  if (code === 'SPOKESPERSON_INVALID' || code === 'SPOKESPERSON_MANIFEST_INVALID' || code === 'SPOKESPERSON_TEMPLATE_UNAVAILABLE' || code === 'SPOKESPERSON_PROVIDER_UNAVAILABLE' || code === 'SPOKESPERSON_SOURCE_INVALID' || code === 'SPOKESPERSON_LICENSE_REQUIRED' || code === 'SPOKESPERSON_AUTHORIZATION_REQUIRED' || code === 'SPOKESPERSON_COST_NOT_CONFIRMED' || code === 'SPOKESPERSON_TRANSCRIPT_REQUIRED' || code === 'SPOKESPERSON_TRANSCRIPT_INVALID') return 422
  if (code === 'SPOKESPERSON_IMPORT_NOT_FOUND' || code === 'SPOKESPERSON_STATE_NOT_FOUND') return 404
  if (code === 'SPOKESPERSON_PLAN_NOT_APPROVED' || code === 'SPOKESPERSON_LIPSYNC_REVIEW_REQUIRED') return 409
  if (code === 'SPOKESPERSON_SERVICE_UNAVAILABLE') return 503
  if (code === 'SPOKESPERSON_RENDER_FAILED') return 500
  if (
    code === 'LOCALIZATION_DUB_INVALID'
    || code === 'LOCALIZATION_DUB_MANIFEST_INVALID'
    || code === 'LOCALIZATION_DUB_TEMPLATE_UNAVAILABLE'
    || code === 'LOCALIZATION_DUB_PROVIDER_UNAVAILABLE'
    || code === 'LOCALIZATION_DUB_SOURCE_INVALID'
    || code === 'LOCALIZATION_DUB_LICENSE_REQUIRED'
    || code === 'LOCALIZATION_DUB_CONSENT_REQUIRED'
    || code === 'LOCALIZATION_DUB_COST_NOT_CONFIRMED'
    || code === 'LOCALIZATION_DUB_TRANSCRIPT_REQUIRED'
    || code === 'LOCALIZATION_DUB_TRANSCRIPT_INVALID'
    || code === 'LOCALIZATION_DUB_LANGUAGE_INVALID'
    || code === 'LOCALIZATION_DUB_TRANSLATION_UNAVAILABLE'
    || code === 'LOCALIZATION_DUB_TRANSLATION_FAILED'
    || code === 'LOCALIZATION_DUB_TRANSLATION_INVALID'
  ) return 422
  if (code === 'LOCALIZATION_DUB_IMPORT_NOT_FOUND' || code === 'LOCALIZATION_DUB_STATE_NOT_FOUND') return 404
  if (code === 'LOCALIZATION_DUB_PLAN_NOT_APPROVED' || code === 'LOCALIZATION_DUB_REVIEW_REQUIRED') return 409
  if (code === 'LOCALIZATION_DUB_SERVICE_UNAVAILABLE') return 503
  if (code === 'LOCALIZATION_DUB_RENDER_FAILED') return 500
  if (code === 'COST_NOT_FOUND') return 404
  if (code === 'COST_OPERATION_CONFLICT') return 409
  if (code === 'SCREEN_DEMO_RENDER_FAILED') return 500
  if (
    code === 'LIBRARY_INVALID'
    || code === 'LIBRARY_AUTHORIZATION_REQUIRED'
    || code === 'LIBRARY_LICENSE_REQUIRED'
    || code === 'LIBRARY_TEMPLATE_PIPELINE_MISMATCH'
    || code === 'LIBRARY_BATCH_INVALID'
  ) return 422
  if (
    code === 'LIBRARY_SERIES_NOT_FOUND'
    || code === 'LIBRARY_ASSET_NOT_FOUND'
    || code === 'LIBRARY_ASSET_VERSION_NOT_FOUND'
    || code === 'LIBRARY_TEMPLATE_NOT_FOUND'
    || code === 'LIBRARY_TEMPLATE_VERSION_NOT_FOUND'
  ) return 404
  return 500
}

export class OpenMontageApiService {
  private readonly repo: VideoProjectRepository
  private readonly tasks: TaskRepository
  private readonly stageQueue: OpenMontageStageQueue
  private readonly assets?: AssetRepository
  private readonly engine?: EngineManager
  private readonly installer?: OpenMontageInstaller
  private readonly pipeline?: PipelineService
  private readonly workspace?: ProjectWorkspaceService
  private readonly research?: ResearchBriefService
  private readonly proposal?: ProposalService
  private readonly script?: ScriptService
  private readonly scenePlan?: ScenePlanService
  private readonly assetService?: AssetService
  private readonly editService?: EditService
  private readonly composeService?: ComposeService
  private readonly delivery?: DeliveryService
  private readonly gzh?: GzhPipelineService
  private readonly hotspot?: HotSpotService
  private readonly comicRepo?: ComicRepository
  private readonly comicMotion?: ComicMotionRenderer
  private readonly storybookService?: StorybookService
  private readonly storybookMotion?: StorybookMotionRenderer
  private readonly githubPromo?: GithubPromoRenderer
  private readonly referenceAnalysis?: ReferenceAnalysisService
  private readonly screenDemo?: ScreenDemoRenderer
  private readonly animation?: AnimationRenderer
  private readonly mediaPipeline?: MediaPipelineRenderer
  private readonly clipPipeline?: ClipPipelineRenderer
  private readonly spokesperson?: SpokespersonRenderer
  private readonly localizationDub?: LocalizationDubRenderer
  private readonly library: LibraryService
  private readonly batchProduction: BatchProductionService
  private readonly renderOutputs?: RenderOutputService
  private readonly inFlightOperations = new Map<string, { requestHash: string; promise: Promise<OperationExecution> }>()

  constructor(options: OpenMontageApiServiceOptions) {
    this.repo = options.repo
    this.tasks = options.tasks
    this.stageQueue = options.stageQueue
    this.assets = options.assets
    this.engine = options.engine
    this.installer = options.installer
    this.pipeline = options.pipeline
    this.workspace = options.workspace
    this.research = options.research
    this.proposal = options.proposal
    this.script = options.script
    this.scenePlan = options.scenePlan
    this.assetService = options.assetService
    this.editService = options.editService
    this.composeService = options.composeService
    this.delivery = options.delivery
    this.gzh = options.gzh
    this.hotspot = options.hotspot
    this.comicRepo = options.comicRepo
    this.comicMotion = options.comicMotion
    this.storybookService = options.storybookService
    this.storybookMotion = options.storybookMotion
    this.githubPromo = options.githubPromo
    this.referenceAnalysis = options.referenceAnalysis
    this.screenDemo = options.screenDemo
    this.animation = options.animation
    this.mediaPipeline = options.mediaPipeline
    this.clipPipeline = options.clipPipeline
    this.spokesperson = options.spokesperson
    this.localizationDub = options.localizationDub
    this.library = new LibraryService(this.repo)
    this.batchProduction = options.batchProduction ?? new BatchProductionService(this.repo, {
      runProject: (projectId, body, clientRequestId) => this.runProject(projectId, body, clientRequestId),
    })
    if (options.queue) this.batchProduction.attach(options.queue)
    this.renderOutputs = options.renderOutputs ?? (this.workspace
      ? new RenderOutputService({ repo: this.repo, workspace: this.workspace })
      : undefined)
  }

  async getStatus(): Promise<OpenMontageApiResult> {
    const engine = this.engine ? await this.engine.diagnose() : null
    const install = this.installer?.getStatus() ?? null
    const agentRunner = await this.stageQueue.probeRunner()
    const response = sanitizeForOutput({
      engine,
      install,
      engineConfigs: this.repo.listEngineConfigs(),
      agentRunner,
      paidCalls: false,
    }) as JsonObject
    return { status: 200, response }
  }

  async getCapabilities(): Promise<OpenMontageApiResult> {
    const engine: OpenMontageEngineDiagnostics | null = this.engine ? await this.engine.diagnose() : null
    const agentRunner = await this.stageQueue.probeRunner()
    const issues = engine?.issues ?? ['未启用 OpenMontage 引擎诊断']
    const engineReady = Boolean(engine?.engineReady)
    const renderReady = Boolean(engine?.renderReady)
    let snapshot: Awaited<ReturnType<PipelineService['getCapabilities']>> | null = null
    if (this.pipeline) {
      try {
        snapshot = await this.pipeline.getCapabilities()
      } catch {
        snapshot = null
      }
    }
    const snapshotValue = snapshot?.snapshot ?? null
    const effectiveEngineReady = snapshotValue ? snapshotValue.engineReady : engineReady
    const effectiveRenderReady = snapshotValue ? snapshotValue.renderReady : renderReady
    const effectiveAgent = snapshotValue ? snapshotValue.agent : { available: agentRunner.available, reason: agentRunner.available ? null : agentRunner.reason ?? 'Agent 不可用' }
    const capabilitySource = snapshotValue?.source ?? null
    const capabilities = [
      {
        name: 'engine',
        available: effectiveEngineReady,
        reason: effectiveEngineReady ? null : issues.join('；') || '引擎未就绪',
      },
      {
        name: 'render',
        available: effectiveRenderReady,
        reason: effectiveRenderReady ? null : '渲染依赖未就绪',
      },
      {
        name: 'agent',
        available: effectiveAgent.available,
        reason: effectiveAgent.available ? null : effectiveAgent.reason ?? 'Agent 不可用',
      },
      {
        name: 'paid_generation',
        available: false,
        reason: '付费生成供应商尚未接入；当前读取与预检接口不会发起付费调用',
      },
    ]
    const response = sanitizeForOutput({
      capabilities,
      engineReady: effectiveEngineReady,
      renderReady: effectiveRenderReady,
      agentReady: effectiveAgent.available,
      issues: snapshotValue?.issues ?? issues,
      notes: engine?.notes ?? [],
      ...(snapshotValue
        ? {
            capabilitySource,
            capabilityGeneratedAt: snapshotValue.generatedAt,
            capabilityCached: snapshot?.cached ?? false,
            renderers: snapshotValue.renderers,
            tools: snapshotValue.tools,
            capabilitySummary: snapshotValue.capabilitySummary,
            runtimeWarnings: snapshotValue.runtimeWarnings,
          }
        : {}),
      paidCalls: false,
    }) as JsonObject
    return { status: 200, response }
  }

  async listPipelines(options: { refresh?: boolean } = {}): Promise<OpenMontageApiResult> {
    if (!this.pipeline) {
      return {
        status: 200,
        response: sanitizeForOutput({
          pipelines: [],
          available: false,
          reason: '流水线 manifest 解析尚未接入（T15）；当前不虚构流水线列表',
          paidCalls: false,
        }) as JsonObject,
      }
    }
    const result = await this.pipeline.listPipelines({ refresh: options.refresh })
    return {
      status: 200,
      response: sanitizeForOutput(result) as JsonObject,
    }
  }

  async getPipeline(name: string, options: { refresh?: boolean } = {}): Promise<OpenMontageApiResult> {
    if (!this.pipeline) {
      throw new OpenMontageApiError('PIPELINE_NOT_FOUND', '流水线 manifest 解析尚未接入')
    }
    try {
      const pipeline = await this.pipeline.getPipeline(name, { refresh: options.refresh })
      return {
        status: 200,
        response: sanitizeForOutput({ pipeline, paidCalls: false }) as JsonObject,
      }
    } catch (cause) {
      throw this.mapPipelineError(cause)
    }
  }

  private mapPipelineError(cause: unknown): unknown {
    if (!(cause instanceof PipelineServiceError)) return cause
    const status = cause.code === 'PIPELINE_NOT_FOUND' ? 404 : 422
    const apiCode = cause.code === 'PIPELINE_NOT_FOUND' ? 'PIPELINE_NOT_FOUND' : 'PIPELINE_INVALID'
    return new OpenMontageApiError(apiCode, cause.message, status, { reason: cause.code })
  }

  private mapWorkspaceError(cause: unknown): unknown {
    if (!(cause instanceof ProjectWorkspaceError)) return cause
    const message = redactBridgeText(cause.message)
    if (cause.code === 'PROJECT_ID_INVALID' || cause.code === 'WORKSPACE_PATH_UNSAFE') {
      const apiCode = cause.code === 'WORKSPACE_PATH_UNSAFE' ? 'FORBIDDEN' : 'VALIDATION_ERROR'
      return new OpenMontageApiError(apiCode, message, cause.code === 'WORKSPACE_PATH_UNSAFE' ? 403 : 422, { reason: cause.code })
    }
    const apiCode = cause.code === 'WORKSPACE_UNAVAILABLE' ? 'ENGINE_MISSING' : 'CAPABILITY_UNAVAILABLE'
    return new OpenMontageApiError(apiCode, message, 503, { reason: cause.code })
  }

  private async requireExecutionPreflight(pipelineName: string, stageKey: string): Promise<PipelinePreflight | null> {
    if (!this.pipeline) return null
    let preflight: PipelinePreflight
    try {
      preflight = await this.pipeline.getPipeline(pipelineName, { refresh: true })
    } catch (cause) {
      const mapped = this.mapPipelineError(cause)
      if (mapped instanceof OpenMontageApiError) throw mapped
      throw cause
    }
    if (!preflight.valid) {
      throw new OpenMontageApiError(
        'CAPABILITY_UNAVAILABLE',
        `流水线 ${pipelineName} 的 manifest 无效：${preflight.errors.join('；') || '未知错误'}`,
        503,
        { pipeline: pipelineName, manifestHash: preflight.manifestHash, errors: preflight.errors, disabledReasons: preflight.disabledReasons },
      )
    }
    if (!preflight.stages.some((stage) => stage.name === stageKey)) {
      throw new OpenMontageApiError(
        'STAGE_NOT_FOUND',
        `流水线 ${pipelineName} 未定义阶段 ${stageKey}`,
        404,
        { pipeline: pipelineName, stageKey, stages: preflight.stages.map((stage) => stage.name) },
      )
    }
    if (!preflight.available) {
      const reasons = [...preflight.disabledReasons]
      if (reasons.length === 0) reasons.push('能力预检未通过')
      throw new OpenMontageApiError(
        'CAPABILITY_UNAVAILABLE',
        `流水线 ${pipelineName} 当前不可执行：${reasons.join('；')}`,
        503,
        {
          pipeline: preflight.name,
          stageKey,
          manifestHash: preflight.manifestHash,
          disabledReasons: preflight.disabledReasons,
          capabilityGaps: preflight.capabilityGaps,
          agent: preflight.agent,
          renderers: preflight.renderers,
          engine: preflight.engine,
          capabilitySource: preflight.capabilitySource,
          capabilityGeneratedAt: preflight.capabilityGeneratedAt,
        },
      )
    }
    return preflight
  }

  listProjects(query: { status?: string | null; includeArchived?: string | null; limit?: string | null; offset?: string | null }): OpenMontageApiResult {
    const status = query.status?.trim() || undefined
    if (status && !PROJECT_STATUSES.includes(status as VideoProjectStatus)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', `不支持的项目状态: ${status}`)
    }
    const includeArchived = parseBooleanQuery(query.includeArchived, 'includeArchived') ?? false
    const limit = parseIntegerQuery(query.limit, 'limit', 50, 1, 200)
    const offset = parseIntegerQuery(query.offset, 'offset', 0, 0, 100_000)
    const rows = this.repo.listProjects({
      ...(status ? { status: status as VideoProjectStatus } : {}),
      includeArchived,
      limit: limit + 1,
      offset,
    })
    const hasMore = rows.length > limit
    const projects = rows.slice(0, limit).map((project) => sanitizeForOutput(project))
    return {
      status: 200,
      response: sanitizeForOutput({
        projects,
        pagination: { limit, offset, count: projects.length, hasMore, nextOffset: hasMore ? offset + projects.length : null },
        paidCalls: false,
      }) as JsonObject,
    }
  }

  getProject(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    return {
      status: 200,
      response: { ...buildOpenMontageSnapshot(this.repo, project.id), paidCalls: false },
    }
  }

  getLibraryCatalog(): OpenMontageApiResult {
    return {
      status: 200,
      response: sanitizeForOutput({ ...this.library.getCatalog(), paidCalls: false }) as JsonObject,
    }
  }

  createLibrarySeries(body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, LIBRARY_SERIES_CREATE_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    return this.runIdempotent('library.series.create', key, stripClientRequestId(allowed), undefined, () => {
      try {
        const series = this.library.createSeries({
          name: allowed.name,
          description: allowed.description,
        })
        return { status: 201, response: { series: sanitizeForOutput(series), paidCalls: false } }
      } catch (cause) {
        throw mapLibraryError(cause)
      }
    })
  }

  updateLibrarySeries(body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, LIBRARY_SERIES_UPDATE_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const id = requireNonEmptyString(allowed.id, 'id', 200)
    return this.runIdempotent('library.series.update', key, stripClientRequestId(allowed), undefined, () => {
      try {
        const series = this.library.updateSeries(id, {
          ...(allowed.name !== undefined ? { name: allowed.name } : {}),
          ...(allowed.description !== undefined ? { description: allowed.description } : {}),
        })
        return { status: 200, response: { series: sanitizeForOutput(series), paidCalls: false } }
      } catch (cause) {
        throw mapLibraryError(cause)
      }
    })
  }

  createLibraryAsset(body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, LIBRARY_ASSET_CREATE_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    return this.runIdempotent('library.asset.create', key, stripClientRequestId(allowed), undefined, () => {
      try {
        const asset = this.library.createAsset({
          kind: allowed.kind as OpenMontageLibraryAssetKind,
          name: allowed.name as string,
          description: allowed.description as string | undefined,
          source: allowed.source as string,
          license: allowed.license as string,
          licenseUrl: allowed.licenseUrl as string | null | undefined,
          attribution: allowed.attribution as string | undefined,
          authorized: allowed.authorized as boolean,
          payload: allowed.payload as Record<string, unknown> | undefined,
        })
        return { status: 201, response: { asset: sanitizeForOutput(asset), paidCalls: false } }
      } catch (cause) {
        throw mapLibraryError(cause)
      }
    })
  }

  updateLibraryAsset(body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, LIBRARY_ASSET_UPDATE_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const id = requireNonEmptyString(allowed.id, 'id', 200)
    return this.runIdempotent('library.asset.update', key, stripClientRequestId(allowed), undefined, () => {
      try {
        const asset = this.library.updateAsset(id, {
          ...(allowed.name !== undefined ? { name: allowed.name as string } : {}),
          ...(allowed.description !== undefined ? { description: allowed.description as string } : {}),
          ...(allowed.source !== undefined ? { source: allowed.source as string } : {}),
          ...(allowed.license !== undefined ? { license: allowed.license as string } : {}),
          ...(allowed.licenseUrl !== undefined ? { licenseUrl: allowed.licenseUrl as string | null } : {}),
          ...(allowed.attribution !== undefined ? { attribution: allowed.attribution as string } : {}),
          ...(allowed.authorized !== undefined ? { authorized: allowed.authorized as boolean } : {}),
          ...(allowed.payload !== undefined ? { payload: allowed.payload as Record<string, unknown> } : {}),
        })
        return { status: 200, response: { asset: sanitizeForOutput(asset), paidCalls: false } }
      } catch (cause) {
        throw mapLibraryError(cause)
      }
    })
  }

  createLibraryTemplate(body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, LIBRARY_TEMPLATE_CREATE_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    return this.runIdempotent('library.template.create', key, stripClientRequestId(allowed), undefined, () => {
      try {
        const template = this.library.createTemplate({
          name: allowed.name as string,
          pipeline: allowed.pipeline as string,
          description: allowed.description as string | undefined,
          settings: allowed.settings as OpenMontageLibraryTemplateSettings | undefined,
          costPolicy: allowed.costPolicy as OpenMontageLibraryTemplateCostPolicy | undefined,
        })
        return { status: 201, response: { template: sanitizeForOutput(template), paidCalls: false } }
      } catch (cause) {
        throw mapLibraryError(cause)
      }
    })
  }

  updateLibraryTemplate(body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, LIBRARY_TEMPLATE_UPDATE_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const id = requireNonEmptyString(allowed.id, 'id', 200)
    return this.runIdempotent('library.template.update', key, stripClientRequestId(allowed), undefined, () => {
      try {
        const template = this.library.updateTemplate(id, {
          ...(allowed.name !== undefined ? { name: allowed.name as string } : {}),
          ...(allowed.pipeline !== undefined ? { pipeline: allowed.pipeline as string } : {}),
          ...(allowed.description !== undefined ? { description: allowed.description as string } : {}),
          ...(allowed.settings !== undefined ? { settings: allowed.settings as OpenMontageLibraryTemplateSettings } : {}),
          ...(allowed.costPolicy !== undefined ? { costPolicy: allowed.costPolicy as OpenMontageLibraryTemplateCostPolicy } : {}),
        })
        return { status: 200, response: { template: sanitizeForOutput(template), paidCalls: false } }
      } catch (cause) {
        throw mapLibraryError(cause)
      }
    })
  }

  async createProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, CREATE_WITH_LIBRARY_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const title = requireNonEmptyString(allowed.title, 'title', 200)
    const bodyPipeline = allowed.pipeline === undefined
      ? undefined
      : requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (bodyPipeline !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(bodyPipeline)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
    }
    const libraryInput = this.parseLibraryBindingInput(allowed)
    const bodySettings = this.buildSettingsPatch(allowed, {})
    this.validateSourceAssets(bodySettings.sourceAssetIds)
    const requestPayload = {
      title,
      pipeline: bodyPipeline ?? null,
      settings: bodySettings,
      library: libraryInput ?? null,
    }
    return this.runIdempotentAsync('project.create', key, requestPayload, undefined, async () => {
      const resolved = this.resolveLibraryBinding(libraryInput)
      const template = resolved?.binding.template ?? null
      const pipeline = bodyPipeline ?? template?.pipeline
      if (!pipeline) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 不能为空（也可以先选择带运行管线的模板）')
      }
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pipeline)) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
      }
      if (bodyPipeline && template && template.pipeline !== bodyPipeline) {
        throw new OpenMontageApiError('LIBRARY_TEMPLATE_PIPELINE_MISMATCH', `所选模板绑定的 pipeline 为 ${template.pipeline}，与提交的 ${bodyPipeline} 不一致`)
      }
      const templateSettings = template
        ? this.buildSettingsPatch(deepCloneJson(template.settings) as unknown as JsonObject, {})
        : {}
      const settings = this.mergeProjectSettings(templateSettings, bodySettings, resolved?.binding ?? null)
      const { manifestHash, manifestVersion } = this.resolvePipelineMeta(pipeline)
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            manifestVersion,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let project
      try {
        project = this.repo.runInTransaction(() => {
          const created = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            settings,
          })
          if (resolved) {
            this.repo.createProjectLibraryBinding({
              projectId: created.id,
              binding: resolved.binding,
              hash: resolved.hash,
            })
          }
          this.repo.appendEvent({
            projectId: created.id,
            eventType: 'project.created',
            payload: {
              title: created.title,
              pipeline: created.pipeline,
              manifestHash: created.manifestHash,
              revision: created.revision,
              workspaceInitialized,
              ...(resolved
                ? {
                    libraryBindingHash: resolved.hash,
                    seriesId: resolved.binding.series?.id ?? null,
                    templateId: resolved.binding.template?.id ?? null,
                    templateVersion: resolved.binding.template?.version ?? null,
                    libraryAssetCount: resolved.binding.assets.length,
                  }
                : {}),
            },
          })
          return created
        })
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // Keep original DB error; workspace cleanup is best-effort.
          }
        }
        throw cause
      }
      return {
        status: 201,
        projectId: project.id,
        response: {
          project: sanitizeForOutput(project),
          snapshot: buildOpenMontageSnapshot(this.repo, project.id),
        },
      }
    })
  }

  async createProjectsBatch(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, BATCH_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const templateId = requireNonEmptyString(allowed.templateId, 'templateId', 200)
    const templateVersion = allowed.templateVersion === undefined
      ? undefined
      : requirePositiveInteger(allowed.templateVersion, 'templateVersion')
    const libraryInput = this.parseLibraryBindingInput({
      seriesId: allowed.seriesId,
      templateId,
      ...(templateVersion !== undefined ? { templateVersion } : {}),
      libraryAssets: allowed.libraryAssets,
    })
    const rawItems = allowed.items
    if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 50) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'items 必须包含 1 到 50 个待创建项目')
    }
    const defaultTopic = allowed.topic === undefined
      ? undefined
      : requireNonEmptyString(allowed.topic, 'topic', 4000)
    const items = rawItems.map((raw, index) => {
      const item = assertAllowedObject(raw, BATCH_ITEM_KEYS, `items[${index}]`)
      const title = requireNonEmptyString(item.title, `items[${index}].title`, 200)
      const topic = item.topic === undefined
        ? undefined
        : requireNonEmptyString(item.topic, `items[${index}].topic`, 4000)
      return {
        title,
        ...(topic !== undefined ? { topic } : {}),
      }
    })
    const requestPayload = {
      templateId,
      templateVersion: templateVersion ?? null,
      seriesId: libraryInput?.seriesId ?? null,
      libraryAssets: libraryInput?.libraryAssets ?? [],
      topic: defaultTopic ?? null,
      items,
    }
    return this.runIdempotentAsync('project.batch', key, requestPayload, undefined, async () => {
      const resolved = this.resolveLibraryBinding(libraryInput)
      if (!resolved || !resolved.binding.template) {
        throw new OpenMontageApiError('LIBRARY_TEMPLATE_NOT_FOUND', '批量创建需要选择有效的模板')
      }
      const template = resolved.binding.template
      const { manifestHash, manifestVersion } = this.resolvePipelineMeta(template.pipeline)
      const templateSettings = this.buildSettingsPatch(deepCloneJson(template.settings) as unknown as JsonObject, {})
      const batchId = randomUUID()
      const plans = items.map((item) => {
        const topic = item.topic ?? defaultTopic
        const bodySettings = this.buildSettingsPatch(
          topic !== undefined ? { topic } : {},
          {},
        )
        const settings = this.mergeProjectSettings(templateSettings, bodySettings, resolved.binding)
        return { id: randomUUID(), title: item.title, settings }
      })
      const initialized: string[] = []
      if (this.workspace) {
        try {
          for (const plan of plans) {
            await this.workspace.syncProject({
              id: plan.id,
              title: plan.title,
              pipeline: template.pipeline,
              engineCommit: this.currentEngineCommit(),
              manifestHash,
              manifestVersion,
              revision: 1,
              settings: plan.settings,
            })
            initialized.push(plan.id)
          }
        } catch (cause) {
          for (const id of initialized) {
            try {
              this.workspace.discardNewProject(id)
            } catch {
              // Best-effort cleanup before surfacing the workspace error.
            }
          }
          throw this.mapWorkspaceError(cause)
        }
      }
      let projects: VideoProjectRecord[]
      try {
        projects = this.repo.runInTransaction(() => {
          const createdList: VideoProjectRecord[] = []
          for (const plan of plans) {
            const created = this.repo.createProject({
              id: plan.id,
              title: plan.title,
              pipeline: template.pipeline,
              engineCommit: this.currentEngineCommit(),
              manifestHash,
              agentKind: 'harness-headless',
              status: 'draft',
              settings: plan.settings,
            })
            this.repo.createProjectLibraryBinding({
              projectId: created.id,
              binding: resolved.binding,
              hash: resolved.hash,
            })
            this.repo.appendEvent({
              projectId: created.id,
              eventType: 'project.created',
              payload: {
                title: created.title,
                pipeline: created.pipeline,
                manifestHash: created.manifestHash,
                revision: created.revision,
                workspaceInitialized: Boolean(this.workspace),
                batchId,
                libraryBindingHash: resolved.hash,
                seriesId: resolved.binding.series?.id ?? null,
                templateId: template.id,
                templateVersion: template.version,
                libraryAssetCount: resolved.binding.assets.length,
              },
            })
            createdList.push(created)
          }
          return createdList
        })
      } catch (cause) {
        for (const id of initialized) {
          try {
            this.workspace?.discardNewProject(id)
          } catch {
            // Best-effort cleanup after DB failure.
          }
        }
        throw cause
      }
      return {
        status: 201,
        response: {
          batchId,
          count: projects.length,
          projects: sanitizeForOutput(projects),
          runStarted: false,
          library: sanitizeForOutput({
            hash: resolved.hash,
            seriesId: resolved.binding.series?.id ?? null,
            templateId: template.id,
            templateVersion: template.version,
            assetCount: resolved.binding.assets.length,
          }),
          paidCalls: false,
        },
      }
    })
  }

  private parseLibraryBindingInput(source: JsonObject): LibraryBindingInput | null {
    const input: LibraryBindingInput = {}
    if (source.seriesId !== undefined) {
      input.seriesId = requireNonEmptyString(source.seriesId, 'seriesId', 200)
    }
    if (source.templateId !== undefined) {
      input.templateId = requireNonEmptyString(source.templateId, 'templateId', 200)
    }
    if (source.templateVersion !== undefined) {
      if (input.templateId === undefined) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'templateVersion 需要同时提供 templateId')
      }
      input.templateVersion = requirePositiveInteger(source.templateVersion, 'templateVersion')
    }
    if (source.libraryAssets !== undefined) {
      if (!Array.isArray(source.libraryAssets)) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'libraryAssets 必须是数组')
      }
      if (source.libraryAssets.length > 50) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'libraryAssets 数量不能超过 50')
      }
      const refs: OpenMontageLibraryAssetRefInput[] = source.libraryAssets.map((raw, index) => {
        const ref = assertAllowedObject(raw, LIBRARY_REF_KEYS, `libraryAssets[${index}]`)
        const id = requireNonEmptyString(ref.id, `libraryAssets[${index}].id`, 200)
        if (ref.version === undefined) return { id }
        return { id, version: requirePositiveInteger(ref.version, `libraryAssets[${index}].version`) }
      })
      input.libraryAssets = refs
    }
    if (
      input.seriesId === undefined
      && input.templateId === undefined
      && (input.libraryAssets === undefined || input.libraryAssets.length === 0)
    ) {
      return null
    }
    return input
  }

  private resolveLibraryBinding(input: LibraryBindingInput | null): ResolvedLibraryBinding | null {
    if (!input) return null
    try {
      return this.library.resolveBinding(input)
    } catch (cause) {
      throw mapLibraryError(cause)
    }
  }

  private mergeProjectSettings(
    templateSettings: JsonObject,
    bodySettings: JsonObject,
    binding: OpenMontageProjectLibraryBindingSnapshot | null,
  ): JsonObject {
    const merged: JsonObject = { ...templateSettings, ...bodySettings }
    if (isPlainObject(templateSettings.providerPreferences) && isPlainObject(bodySettings.providerPreferences)) {
      merged.providerPreferences = {
        ...templateSettings.providerPreferences,
        ...bodySettings.providerPreferences,
      }
    }
    if (binding) {
      Object.assign(merged, buildLibrarySettingsAttachment(binding))
    }
    assertNoSecretKeys(merged, 'settings')
    return merged
  }

  private currentEngineCommit(): string {
    return this.engine?.getActiveCommit() ?? OPENMONTAGE_ENGINE_COMMIT
  }

  private resolvePipelineMeta(pipeline: string): { manifestHash: string; manifestVersion: string | null } {
    let manifestHash = ''
    let manifestVersion: string | null = null
    if (this.pipeline) {
      try {
        const loaded = this.pipeline.loadManifest(pipeline)
        manifestHash = loaded.manifestHash
        manifestVersion = loaded.view.version
      } catch (cause) {
        if (cause instanceof PipelineServiceError) {
          if (cause.code === 'PIPELINE_NOT_FOUND') {
            throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422, { reason: cause.code })
          }
          throw this.mapPipelineError(cause)
        }
        throw cause
      }
    }
    return { manifestHash, manifestVersion }
  }

  async importProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const source = parseProjectImportSource(allowed.source)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pipeline)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
    }
    const title = allowed.title === undefined
      ? requireNonEmptyString(source.title, 'title', 200)
      : requireNonEmptyString(allowed.title, 'title', 200)
    let manifestHash = ''
    let manifestVersion: string | null = null
    if (this.pipeline) {
      try {
        const loaded = this.pipeline.loadManifest(pipeline)
        manifestHash = loaded.manifestHash
        manifestVersion = loaded.view.version
      } catch (cause) {
        if (cause instanceof PipelineServiceError) {
          if (cause.code === 'PIPELINE_NOT_FOUND') {
            throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422, { reason: cause.code })
          }
          throw this.mapPipelineError(cause)
        }
        throw cause
      }
    }
    const settings = this.buildSettingsPatch(allowed, {})
    this.validateSourceAssets(settings.sourceAssetIds)
    const requestPayload = {
      title,
      pipeline,
      newVersion,
      retentionPolicy,
      settings,
      source,
    }
    return this.runIdempotentAsync('project.import', key, requestPayload, undefined, async () => {
      if (source.status === 'deleted' && retentionPolicy === 'require_source') {
        throw new OpenMontageApiError(
          'SOURCE_REFERENCE_MISSING',
          '来源作品已删除或引用缺失，按 require_source 策略拒绝导入；可改用 retain_snapshot 保留合法快照',
          409,
          {
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            retentionPolicy,
          },
        )
      }
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            manifestVersion,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // Keep original DB error; workspace cleanup is best-effort.
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (assetId) => this.repo.assetReferenceAvailability(assetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          paidCalls: false,
        },
      }
    })
  }

  async importGzhProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, GZH_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const gzhProjectId = requireNonEmptyString(allowed.gzhProjectId, 'gzhProjectId', 200)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pipeline)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
    }
    let manifestHash = ''
    let manifestVersion: string | null = null
    if (this.pipeline) {
      try {
        const loaded = this.pipeline.loadManifest(pipeline)
        manifestHash = loaded.manifestHash
        manifestVersion = loaded.view.version
      } catch (cause) {
        if (cause instanceof PipelineServiceError) {
          if (cause.code === 'PIPELINE_NOT_FOUND') {
            throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422, { reason: cause.code })
          }
          throw this.mapPipelineError(cause)
        }
        throw cause
      }
    }
    if (!this.gzh) {
      throw new OpenMontageApiError('GZH_SERVICE_UNAVAILABLE', '公众号工坊服务不可用，无法读取已审核文章', 503)
    }
    const detail = this.gzh.getDetail(gzhProjectId)
    let bundle: ReturnType<typeof buildGzhVideoImport>
    try {
      const approved = assertApprovedGzhArticle(detail)
      bundle = buildGzhVideoImport(approved, {
        lookupAsset: this.assets
          ? (assetId) => {
              const asset = this.assets!.getById(assetId)
              if (!asset) return null
              return {
                id: asset.id,
                name: asset.name,
                mimeType: asset.mimeType,
                contentSha256: asset.contentSha256,
                sizeBytes: asset.sizeBytes,
                deleted: asset.deletedAt !== null,
                private: isPrivateAsset(asset),
              }
            }
          : undefined,
      })
    } catch (cause) {
      if (cause instanceof GzhVideoImportError) {
        throw new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
      }
      throw cause
    }
    let source: ReturnType<typeof normalizeProjectImportSource>
    try {
      source = normalizeProjectImportSource(bundle.source)
    } catch (cause) {
      if (cause instanceof ProjectImportError) {
        throw new OpenMontageApiError('GZH_ARTICLE_INVALID', `文章快照校验失败：${cause.message}`, 422)
      }
      throw cause
    }
    const defaultTitle = source.title.length > 200 ? source.title.slice(0, 200) : source.title
    const title = allowed.title === undefined
      ? requireNonEmptyString(defaultTitle, 'title', 200)
      : requireNonEmptyString(allowed.title, 'title', 200)
    const defaultTopic = source.title.length > 4000 ? source.title.slice(0, 4000) : source.title
    const defaults: JsonObject = {
      topic: defaultTopic,
      language: 'zh-CN',
      durationSec: 36,
      aspectRatio: '9:16',
      fps: 30,
      budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
      researchSources: bundle.researchSources,
    }
    const settings = {
      ...defaults,
      ...this.buildSettingsPatch(allowed, defaults),
    }
    this.validateSourceAssets(settings.sourceAssetIds)
    const requestPayload = {
      gzhProjectId,
      gzhRevision: source.revision,
      sourceHash: source.snapshotHash,
      title,
      pipeline,
      newVersion,
      retentionPolicy,
      settings,
    }
    return this.runIdempotentAsync('project.gzh.import', key, requestPayload, undefined, async () => {
      if (source.status === 'deleted' && retentionPolicy === 'require_source') {
        throw new OpenMontageApiError(
          'SOURCE_REFERENCE_MISSING',
          '来源作品已删除或引用缺失，按 require_source 策略拒绝导入；可改用 retain_snapshot 保留合法快照',
          409,
          {
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            retentionPolicy,
          },
        )
      }
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            manifestVersion,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectGzhImport({
            projectId: project.id,
            sourceProjectId: source.id,
            sourceRevision: source.revision,
            extraction: bundle.extraction,
            researchSources: bundle.researchSources,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
              },
              gzhExtraction: {
                sourceProjectId: bundle.extraction.sourceProjectId,
                sourceRevision: bundle.extraction.sourceRevision,
                narrationCount: bundle.extraction.narration.length,
                sceneCount: bundle.extraction.storyboard.length,
                imageCount: bundle.extraction.images.length,
                factCount: bundle.extraction.facts.length,
                sourceCount: bundle.extraction.sources.length,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // Keep original DB error; workspace cleanup is best-effort.
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (assetId) => this.repo.assetReferenceAvailability(assetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(bundle.extraction) as unknown as JsonObject,
          paidCalls: false,
        },
      }
    })
  }

  getGzhImport(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'gzh') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从公众号工坊导入的，没有公众号提取记录')
    }
    const gzhRecord = this.repo.getProjectGzhImport(project.id)
    if (!gzhRecord) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该公众号导入项目缺少口播与分镜提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: gzhRecord.extraction,
      }) as unknown as JsonObject,
    }
  }

  async importHotspotProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, HOTSPOT_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const topicId = requireNonEmptyString(allowed.topicId, 'topicId', 200)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pipeline)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
    }
    let manifestHash = ''
    let manifestVersion: string | null = null
    if (this.pipeline) {
      try {
        const loaded = this.pipeline.loadManifest(pipeline)
        manifestHash = loaded.manifestHash
        manifestVersion = loaded.view.version
      } catch (cause) {
        if (cause instanceof PipelineServiceError) {
          if (cause.code === 'PIPELINE_NOT_FOUND') {
            throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422, { reason: cause.code })
          }
          throw this.mapPipelineError(cause)
        }
        throw cause
      }
    }
    if (!this.hotspot) {
      throw new OpenMontageApiError('HOTSPOT_SERVICE_UNAVAILABLE', '热点服务不可用，无法读取本地热点缓存', 503)
    }
    const cached = this.hotspot.getCachedTopicSnapshot(topicId)
    if (!cached) {
      throw new OpenMontageApiError('HOTSPOT_TOPIC_NOT_FOUND', '本地收藏与缓存中没有该热点；本接口不会自动刷新或调用 RedFox，请先在热点页刷新缓存后重试', 404, {
        topicId,
        remoteRefreshUsed: false,
        paidCalls: false,
      })
    }
    let bundle: ReturnType<typeof buildHotspotVideoImport>
    try {
      bundle = buildHotspotVideoImport(cached)
    } catch (cause) {
      if (cause instanceof HotspotVideoImportError) {
        throw new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
      }
      throw cause
    }
    let source: ReturnType<typeof normalizeProjectImportSource>
    try {
      source = normalizeProjectImportSource(bundle.source)
    } catch (cause) {
      if (cause instanceof ProjectImportError) {
        throw new OpenMontageApiError('HOTSPOT_TOPIC_INVALID', `热点快照校验失败：${cause.message}`, 422)
      }
      throw cause
    }
    const defaultTitle = source.title.length > 200 ? source.title.slice(0, 200) : source.title
    const title = allowed.title === undefined
      ? requireNonEmptyString(defaultTitle, 'title', 200)
      : requireNonEmptyString(allowed.title, 'title', 200)
    const defaultTopic = source.title.length > 4000 ? source.title.slice(0, 4000) : source.title
    const defaults: JsonObject = {
      topic: defaultTopic,
      language: 'zh-CN',
      durationSec: Math.max(15, Math.min(300, Math.ceil(bundle.extraction.estimatedDurationSec))),
      aspectRatio: '9:16',
      fps: 30,
      budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
      researchSources: bundle.researchSources,
    }
    const settings = {
      ...defaults,
      ...this.buildSettingsPatch(allowed, defaults),
    }
    this.validateSourceAssets(settings.sourceAssetIds)
    const requestPayload = {
      topicId,
      topicRevision: source.revision,
      sourceHash: source.snapshotHash,
      topicOrigin: cached.origin,
      title,
      pipeline,
      newVersion,
      retentionPolicy,
      settings,
    }
    return this.runIdempotentAsync('project.hotspot.import', key, requestPayload, undefined, async () => {
      if (source.status === 'deleted' && retentionPolicy === 'require_source') {
        throw new OpenMontageApiError(
          'SOURCE_REFERENCE_MISSING',
          '来源热点已删除或引用缺失，按 require_source 策略拒绝导入；可改用 retain_snapshot 保留合法快照',
          409,
          {
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            retentionPolicy,
          },
        )
      }
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            manifestVersion,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectHotspotImport({
            projectId: project.id,
            sourceTopicId: source.id,
            sourceRevision: source.revision,
            sourceOrigin: cached.origin,
            extraction: bundle.extraction,
            researchSources: bundle.researchSources,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
                remoteRefreshUsed: false,
              },
              hotspotExtraction: {
                sourceTopicId: bundle.extraction.topicId,
                snapshotOrigin: bundle.extraction.snapshotOrigin,
                sourceCount: bundle.extraction.sources.length,
                factCount: bundle.extraction.facts.length,
                sourceState: bundle.extraction.sourceState,
                requiresApproval: true,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // Keep original DB error; workspace cleanup is best-effort.
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (assetId) => this.repo.assetReferenceAvailability(assetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(bundle.extraction) as unknown as JsonObject,
          paidCalls: false,
          remoteRefreshUsed: false,
        },
      }
    })
  }

  getHotspotImport(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'hotspot') {
      throw new OpenMontageApiError('HOTSPOT_IMPORT_NOT_FOUND', '该项目不是从热点选题导入的，没有热点提取记录')
    }
    const hotspotRecord = this.repo.getProjectHotspotImport(project.id)
    if (!hotspotRecord) {
      throw new OpenMontageApiError('HOTSPOT_IMPORT_NOT_FOUND', '该热点导入项目缺少来源与事实审查提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: hotspotRecord.extraction,
        approval: {
          approvedAt: hotspotRecord.approvedAt,
          approvalNote: hotspotRecord.approvalNote,
        },
        paidCalls: false,
        remoteRefreshUsed: false,
      }) as unknown as JsonObject,
    }
  }

  async approveHotspotImport(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, HOTSPOT_APPROVAL_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (allowed.confirm !== true) {
      throw new OpenMontageApiError('HOTSPOT_APPROVAL_INVALID', '生成前必须先确认已核对来源与事实（confirm 必须为 true）', 422)
    }
    const note = allowed.note === undefined ? null : requireOptionalString(allowed.note, 'note', 2000).trim() || null
    const requestPayload = { projectId, confirm: true, note }
    return this.runIdempotentAsync('project.hotspot.approve', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      const record = this.repo.getProjectImport(project.id)
      if (!record || record.snapshot.sourceType !== 'hotspot') {
        throw new OpenMontageApiError('HOTSPOT_IMPORT_NOT_FOUND', '该项目不是从热点选题导入的，无法执行热点生成前批准')
      }
      const current = this.repo.getProjectHotspotImport(project.id)
      if (!current) throw new OpenMontageApiError('HOTSPOT_IMPORT_NOT_FOUND', '该热点导入项目缺少来源与事实审查提取记录')
      const alreadyApproved = current.approvedAt !== null
      const updated = alreadyApproved ? current : this.repo.approveProjectHotspotImport(project.id, note)
      if (!alreadyApproved) {
        this.repo.appendEvent({
          projectId: project.id,
          eventType: 'hotspot.import.approved',
          payload: {
            topicId: updated.sourceTopicId,
            approvedAt: updated.approvedAt,
            approvalNote: updated.approvalNote,
            sourceState: updated.extraction.sourceState,
            factSummary: updated.extraction.factSummary,
            paidCalls: false,
            remoteRefreshUsed: false,
          },
        })
      }
      return {
        status: 200,
        projectId: project.id,
        response: {
          projectId: project.id,
          approval: {
            approvedAt: updated.approvedAt,
            approvalNote: updated.approvalNote,
          },
          alreadyApproved,
          paidCalls: false,
          remoteRefreshUsed: false,
        },
      }
    })
  }

  private assertHotspotGenerationApproved(project: VideoProjectRecord, operation: string): void {
    if (project.sourceType !== 'hotspot') return
    const record = this.repo.getProjectHotspotImport(project.id)
    if (!record || record.approvedAt) return
    throw new OpenMontageApiError(
      'HOTSPOT_APPROVAL_REQUIRED',
      `热点导入项目需先完成生成前批准：请核对来源与事实后再${operation}`,
      409,
      {
        projectId: project.id,
        topicId: record.sourceTopicId,
        sourceState: record.extraction.sourceState,
        factSummary: record.extraction.factSummary,
        remoteRefreshUsed: false,
        paidCalls: false,
      },
    )
  }

  async importComicProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, COMIC_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const comicProjectId = requireNonEmptyString(allowed.comicProjectId, 'comicProjectId', 200)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pipeline)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
    }
    let manifestHash = ''
    let manifestVersion: string | null = null
    if (this.pipeline) {
      try {
        const loaded = this.pipeline.loadManifest(pipeline)
        manifestHash = loaded.manifestHash
        manifestVersion = loaded.view.version
      } catch (cause) {
        if (cause instanceof PipelineServiceError) {
          if (cause.code === 'PIPELINE_NOT_FOUND') {
            throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422, { reason: cause.code })
          }
          throw this.mapPipelineError(cause)
        }
        throw cause
      }
    }
    if (!this.comicRepo) {
      throw new OpenMontageApiError('COMIC_SERVICE_UNAVAILABLE', '手绘漫画工坊服务不可用，无法读取漫画作品', 503)
    }
    const comic = this.comicRepo.getProject(comicProjectId)
    let bundle: ReturnType<typeof buildComicVideoImport>
    try {
      bundle = buildComicVideoImport(comic, {
        lookupAsset: this.assets
          ? (assetId) => {
              const asset = this.assets!.getById(assetId)
              if (!asset) return null
              return {
                id: asset.id,
                name: asset.name,
                mimeType: asset.mimeType,
                contentSha256: asset.contentSha256,
                sizeBytes: asset.sizeBytes,
                deleted: asset.deletedAt !== null,
                private: isPrivateAsset(asset),
              }
            }
          : undefined,
      })
    } catch (cause) {
      if (cause instanceof ComicVideoImportError) {
        throw new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
      }
      throw cause
    }
    let source: ReturnType<typeof normalizeProjectImportSource>
    try {
      source = normalizeProjectImportSource(bundle.source)
    } catch (cause) {
      if (cause instanceof ProjectImportError) {
        throw new OpenMontageApiError('COMIC_PROJECT_INVALID', `漫画快照校验失败：${cause.message}`, 422)
      }
      throw cause
    }
    const defaultTitle = source.title.length > 200 ? source.title.slice(0, 200) : source.title
    const title = allowed.title === undefined
      ? requireNonEmptyString(defaultTitle, 'title', 200)
      : requireNonEmptyString(allowed.title, 'title', 200)
    const defaultTopic = source.title.length > 4000 ? source.title.slice(0, 4000) : source.title
    const estimated = Math.max(4, Math.min(600, Math.round(bundle.extraction.estimatedDurationSec || 4)))
    const defaults: JsonObject = {
      topic: defaultTopic,
      language: 'zh-CN',
      durationSec: estimated,
      aspectRatio: bundle.extraction.aspectRatio || '3:4',
      fps: 30,
      budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
    }
    const settings = {
      ...defaults,
      ...this.buildSettingsPatch(allowed, defaults),
    }
    this.validateSourceAssets(settings.sourceAssetIds)
    const requestPayload = {
      comicProjectId,
      comicRevision: source.revision,
      sourceHash: source.snapshotHash,
      title,
      pipeline,
      newVersion,
      retentionPolicy,
      settings,
    }
    return this.runIdempotentAsync('project.comic.import', key, requestPayload, undefined, async () => {
      if (source.status === 'deleted' && retentionPolicy === 'require_source') {
        throw new OpenMontageApiError(
          'SOURCE_REFERENCE_MISSING',
          '来源漫画已删除或引用缺失，按 require_source 策略拒绝导入；可改用 retain_snapshot 保留合法快照',
          409,
          {
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            retentionPolicy,
          },
        )
      }
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            manifestVersion,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectComicImport({
            projectId: project.id,
            sourceProjectId: source.id,
            sourceRevision: source.revision,
            extraction: bundle.extraction,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
              },
              comicExtraction: {
                sourceProjectId: bundle.extraction.sourceProjectId,
                sourceRevision: bundle.extraction.sourceRevision,
                pageCount: bundle.extraction.pageCount,
                shotCount: bundle.extraction.shots.length,
                dialogueCount: bundle.extraction.dialogueCount,
                characterCount: bundle.extraction.characters.length,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // Keep original DB error; workspace cleanup is best-effort.
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (assetId) => this.repo.assetReferenceAvailability(assetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(bundle.extraction) as unknown as JsonObject,
          paidCalls: false,
        },
      }
    })
  }

  getComicImport(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'comic') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从漫画工坊导入的，没有漫画提取记录')
    }
    const comicRecord = this.repo.getProjectComicImport(project.id)
    if (!comicRecord) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该漫画导入项目缺少分镜与角色提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const motionRecord = this.repo.getProjectComicMotion(project.id)
    const motionOptions = this.comicMotion?.getMotionOptions() ?? {
      staticMotionAvailable: false,
      staticMotionReason: '动态漫画渲染服务不可用',
      museAvailable: false,
      museReason: '动态漫画渲染服务不可用',
    }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: comicRecord.extraction,
        motion: motionRecord?.state ?? null,
        motionOptions,
      }) as unknown as JsonObject,
    }
  }

  async renderComicMotion(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, COMIC_MOTION_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const mode = allowed.mode === 'static_motion' || allowed.mode === 'muse_image_to_video' ? allowed.mode : null
    if (!mode) {
      throw new OpenMontageApiError('COMIC_MOTION_INVALID', 'mode 必须为 static_motion 或 muse_image_to_video')
    }
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('COMIC_MOTION_PLAN_NOT_APPROVED', '需要先显式确认动态漫画方案（approvePlan: true）后才能开始渲染')
    }
    if (allowed.allowRemoteAssets !== undefined && typeof allowed.allowRemoteAssets !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'allowRemoteAssets 必须是布尔值')
    }
    let maxRetries = 1
    if (allowed.maxRetries !== undefined) {
      if (
        typeof allowed.maxRetries !== 'number'
        || !Number.isInteger(allowed.maxRetries)
        || allowed.maxRetries < 0
        || allowed.maxRetries > 3
      ) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'maxRetries 必须是 0 到 3 之间的整数')
      }
      maxRetries = allowed.maxRetries
    }
    if (allowed.retryFailedOnly !== undefined && typeof allowed.retryFailedOnly !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'retryFailedOnly 必须是布尔值')
    }
    const retryFailedOnly = allowed.retryFailedOnly === true
    const allowRemoteAssets = allowed.allowRemoteAssets === true
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许渲染动态漫画`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'comic') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从漫画工坊导入的，无法渲染动态漫画')
    }
    const comicRecord = this.repo.getProjectComicImport(project.id)
    if (!comicRecord) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该漫画导入项目缺少漫画提取记录')
    }
    if (!this.comicMotion) {
      throw new OpenMontageApiError('COMIC_MOTION_SERVICE_UNAVAILABLE', '未配置动态漫画渲染服务', 503)
    }
    const planHash = this.comicMotion.computePlanHash(comicRecord.extraction, mode, maxRetries, allowRemoteAssets)
    const requestPayload = {
      projectId,
      planHash,
      mode,
      approvePlan: true,
      allowRemoteAssets,
      maxRetries,
      retryFailedOnly,
    }
    return this.runIdempotentAsync('project.comic.motion', key, requestPayload, projectId, async () => {
      try {
        const motion = await this.comicMotion!.render({
          projectId,
          extraction: comicRecord.extraction,
          mode,
          approved: true,
          allowRemoteAssets,
          maxRetries,
          retryFailedOnly,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'comic.motion.rendered',
          payload: {
            mode,
            status: motion.status,
            planHash: motion.planHash,
            succeededShots: motion.succeededShots,
            failedShots: motion.failedShots,
            outputPath: motion.output?.path ?? null,
            paidCalls: motion.paidCalls,
            remoteCalls: motion.remoteCalls,
            networkUsed: motion.networkUsed,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            motion: redactImportStrings(motion) as unknown as JsonObject,
            paidCalls: motion.paidCalls,
            remoteCalls: motion.remoteCalls,
            networkUsed: motion.networkUsed,
          },
        }
      } catch (cause) {
        throw this.mapComicMotionError(cause)
      }
    })
  }

  getComicMotion(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectComicMotion(project.id)
    if (!record) {
      throw new OpenMontageApiError('COMIC_MOTION_STATE_NOT_FOUND', '该视频项目尚未渲染动态漫画')
    }
    return {
      status: 200,
      response: redactImportStrings({
        projectId,
        motion: record.state,
        paidCalls: record.state.paidCalls,
        remoteCalls: record.state.remoteCalls,
        networkUsed: record.state.networkUsed,
      }) as unknown as JsonObject,
    }
  }

  getComicMotionMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ) {
    this.requireProject(projectId)
    if (!this.comicMotion) {
      throw new OpenMontageApiError('COMIC_MOTION_SERVICE_UNAVAILABLE', '未配置动态漫画渲染服务', 503)
    }
    try {
      return this.comicMotion.getMotionMedia(projectId, options)
    } catch (cause) {
      throw this.mapComicMotionError(cause)
    }
  }

  private mapComicMotionError(cause: unknown): unknown {
    if (cause instanceof ComicMotionError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async importStorybookProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, STORYBOOK_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const storybookProjectId = requireNonEmptyString(allowed.storybookProjectId, 'storybookProjectId', 200)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pipeline)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
    }
    let manifestHash = ''
    let manifestVersion: string | null = null
    if (this.pipeline) {
      try {
        const loaded = this.pipeline.loadManifest(pipeline)
        manifestHash = loaded.manifestHash
        manifestVersion = loaded.view.version
      } catch (cause) {
        if (cause instanceof PipelineServiceError) {
          if (cause.code === 'PIPELINE_NOT_FOUND') {
            throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422, { reason: cause.code })
          }
          throw this.mapPipelineError(cause)
        }
        throw cause
      }
    }
    if (!this.storybookService) {
      throw new OpenMontageApiError('STORYBOOK_SERVICE_UNAVAILABLE', '童话书工坊服务不可用，无法读取童话书作品', 503)
    }
    let detail: ReturnType<StorybookService['detail']>
    try {
      detail = this.storybookService.detail(storybookProjectId)
    } catch (cause) {
      if (cause instanceof StorybookError) {
        if (cause.status === 404) {
          throw new OpenMontageApiError('STORYBOOK_PROJECT_NOT_FOUND', '童话书作品不存在或已删除，无法生成动画故事', 404)
        }
        throw new OpenMontageApiError('STORYBOOK_PROJECT_INVALID', cause.message, 422)
      }
      throw cause
    }
    let bundle: ReturnType<typeof buildStorybookVideoImport>
    try {
      bundle = buildStorybookVideoImport(detail, {
        lookupAsset: this.assets
          ? (assetId) => {
              const asset = this.assets!.getById(assetId)
              if (!asset) return null
              const deleted = asset.deletedAt !== null
              const readable = !deleted && this.assets!.readVerifiedContent(assetId) !== null
              return {
                id: asset.id,
                name: asset.name,
                kind: asset.kind,
                mimeType: asset.mimeType,
                contentSha256: asset.contentSha256,
                sizeBytes: asset.sizeBytes,
                deleted,
                privateBookId: asset.privateBookId,
                privatePurpose: asset.privatePurpose,
                readable,
              }
            }
          : undefined,
      })
    } catch (cause) {
      if (cause instanceof StorybookVideoImportError) {
        throw new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
      }
      throw cause
    }
    let source: ReturnType<typeof normalizeProjectImportSource>
    try {
      source = normalizeProjectImportSource(bundle.source)
    } catch (cause) {
      if (cause instanceof ProjectImportError) {
        throw new OpenMontageApiError('STORYBOOK_PROJECT_INVALID', `童话书快照校验失败：${cause.message}`, 422)
      }
      throw cause
    }
    const defaultTitle = source.title.length > 200 ? source.title.slice(0, 200) : source.title
    const title = allowed.title === undefined
      ? requireNonEmptyString(defaultTitle, 'title', 200)
      : requireNonEmptyString(allowed.title, 'title', 200)
    const defaultTopic = source.title.length > 4000 ? source.title.slice(0, 4000) : source.title
    const estimated = Math.max(4, Math.min(600, Math.round(bundle.extraction.estimatedDurationSec || 4)))
    const defaults: JsonObject = {
      topic: defaultTopic,
      language: 'zh-CN',
      durationSec: estimated,
      aspectRatio: bundle.extraction.aspectRatio || '4:5',
      fps: 30,
      budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
    }
    const settings = {
      ...defaults,
      ...this.buildSettingsPatch(allowed, defaults),
    }
    this.validateSourceAssets(settings.sourceAssetIds)
    const requestPayload = {
      storybookProjectId,
      storybookRevision: source.revision,
      sourceHash: source.snapshotHash,
      title,
      pipeline,
      newVersion,
      retentionPolicy,
      settings,
    }
    return this.runIdempotentAsync('project.storybook.import', key, requestPayload, undefined, async () => {
      if (source.status === 'deleted' && retentionPolicy === 'require_source') {
        throw new OpenMontageApiError(
          'SOURCE_REFERENCE_MISSING',
          '来源童话书已删除或引用缺失，按 require_source 策略拒绝导入；可改用 retain_snapshot 保留合法快照',
          409,
          {
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            retentionPolicy,
          },
        )
      }
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            manifestVersion,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectStorybookImport({
            projectId: project.id,
            sourceProjectId: source.id,
            sourceRevision: source.revision,
            extraction: bundle.extraction,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
              },
              storybookExtraction: {
                sourceProjectId: bundle.extraction.sourceProjectId,
                sourceRevision: bundle.extraction.sourceRevision,
                pageCount: bundle.extraction.pageCount,
                characterCount: bundle.extraction.characterCount,
                languages: bundle.extraction.languages,
                audioSummary: bundle.extraction.audioSummary,
                privateMaterial: bundle.extraction.privateMaterial,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // Keep original DB error; workspace cleanup is best-effort.
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (assetId) => this.repo.assetReferenceAvailability(assetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(bundle.extraction) as unknown as JsonObject,
          paidCalls: false,
        },
      }
    })
  }

  getStorybookImport(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'storybook') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从童话书工坊导入的，没有童话书提取记录')
    }
    const storybookRecord = this.repo.getProjectStorybookImport(project.id)
    if (!storybookRecord) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该童话书导入项目缺少页面与角色提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const motionRecord = this.repo.getProjectStorybookMotion(project.id)
    const motionOptions = this.storybookMotion?.getMotionOptions() ?? {
      localMotionAvailable: false,
      localMotionReason: '动画故事渲染服务不可用',
      museAvailable: false,
      museReason: '动画故事渲染服务不可用',
    }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: storybookRecord.extraction,
        motion: motionRecord?.state ?? null,
        motionOptions,
      }) as unknown as JsonObject,
    }
  }

  async renderStorybookMotion(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, STORYBOOK_MOTION_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const mode = allowed.mode === 'local_page_motion' || allowed.mode === 'muse_image_to_video' ? allowed.mode : null
    if (!mode) {
      throw new OpenMontageApiError('STORYBOOK_MOTION_INVALID', 'mode 必须为 local_page_motion 或 muse_image_to_video')
    }
    const variant = allowed.variant === 'zh-CN' || allowed.variant === 'en-US' || allowed.variant === 'bilingual' ? allowed.variant : null
    if (!variant) {
      throw new OpenMontageApiError('STORYBOOK_MOTION_INVALID', 'variant 必须为 zh-CN、en-US 或 bilingual')
    }
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('STORYBOOK_MOTION_PLAN_NOT_APPROVED', '需要先显式确认动画故事方案（approvePlan: true）后才能开始渲染')
    }
    if (allowed.allowRemoteAssets !== undefined && typeof allowed.allowRemoteAssets !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'allowRemoteAssets 必须是布尔值')
    }
    let maxRetries = 1
    if (allowed.maxRetries !== undefined) {
      if (
        typeof allowed.maxRetries !== 'number'
        || !Number.isInteger(allowed.maxRetries)
        || allowed.maxRetries < 0
        || allowed.maxRetries > 3
      ) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'maxRetries 必须是 0 到 3 之间的整数')
      }
      maxRetries = allowed.maxRetries
    }
    if (allowed.retryFailedOnly !== undefined && typeof allowed.retryFailedOnly !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'retryFailedOnly 必须是布尔值')
    }
    const retryFailedOnly = allowed.retryFailedOnly === true
    const allowRemoteAssets = allowed.allowRemoteAssets === true
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许渲染动画故事`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'storybook') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从童话书工坊导入的，无法渲染动画故事')
    }
    const storybookRecord = this.repo.getProjectStorybookImport(project.id)
    if (!storybookRecord) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该童话书导入项目缺少动画故事提取记录')
    }
    if (!this.storybookMotion) {
      throw new OpenMontageApiError('STORYBOOK_MOTION_SERVICE_UNAVAILABLE', '未配置动画故事渲染服务', 503)
    }
    const planHash = this.storybookMotion.computePlanHash(storybookRecord.extraction, mode, variant, maxRetries, allowRemoteAssets)
    const requestPayload = {
      projectId,
      planHash,
      mode,
      variant,
      approvePlan: true,
      allowRemoteAssets,
      maxRetries,
      retryFailedOnly,
    }
    return this.runIdempotentAsync('project.storybook.motion', key, requestPayload, projectId, async () => {
      try {
        const motion = await this.storybookMotion!.render({
          projectId,
          extraction: storybookRecord.extraction,
          mode,
          variant,
          approved: true,
          allowRemoteAssets,
          maxRetries,
          retryFailedOnly,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'storybook.motion.rendered',
          payload: {
            mode,
            variant,
            status: motion.status,
            planHash: motion.planHash,
            succeededPages: motion.succeededPages,
            failedPages: motion.failedPages,
            outputPath: motion.output?.path ?? null,
            paidCalls: motion.paidCalls,
            remoteCalls: motion.remoteCalls,
            networkUsed: motion.networkUsed,
            privateAssetsExported: motion.privateAssetsExported,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            motion: redactImportStrings(motion) as unknown as JsonObject,
            paidCalls: motion.paidCalls,
            remoteCalls: motion.remoteCalls,
            networkUsed: motion.networkUsed,
            privateAssetsExported: motion.privateAssetsExported,
          },
        }
      } catch (cause) {
        throw this.mapStorybookMotionError(cause)
      }
    })
  }

  getStorybookMotion(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectStorybookMotion(project.id)
    if (!record) {
      throw new OpenMontageApiError('STORYBOOK_MOTION_STATE_NOT_FOUND', '该视频项目尚未渲染动画故事')
    }
    return {
      status: 200,
      response: redactImportStrings({
        projectId,
        motion: record.state,
        paidCalls: record.state.paidCalls,
        remoteCalls: record.state.remoteCalls,
        networkUsed: record.state.networkUsed,
        privateAssetsExported: record.state.privateAssetsExported,
      }) as unknown as JsonObject,
    }
  }

  getStorybookMotionMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ) {
    this.requireProject(projectId)
    if (!this.storybookMotion) {
      throw new OpenMontageApiError('STORYBOOK_MOTION_SERVICE_UNAVAILABLE', '未配置动画故事渲染服务', 503)
    }
    try {
      return this.storybookMotion.getMotionMedia(projectId, options)
    } catch (cause) {
      throw this.mapStorybookMotionError(cause)
    }
  }

  private mapStorybookMotionError(cause: unknown): unknown {
    if (cause instanceof StorybookMotionError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async importGithubPromoProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, GITHUB_PROMO_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pipeline)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
    }
    const repoUrl = requireNonEmptyString(allowed.repoUrl, 'repoUrl', 300)
    const version = requireNonEmptyString(allowed.version, 'version', 64)
    if (typeof allowed.readme !== 'string' || !allowed.readme.trim()) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'readme 必须是非空字符串')
    }
    if (allowed.readme.length > 200_000) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'readme 长度超过 200000')
    }
    const license = requireOptionalString(allowed.license, 'license', 120)
    const licenseAttribution = requireOptionalString(allowed.licenseAttribution, 'licenseAttribution', 200)
    const readmeSourceName = requireOptionalString(allowed.readmeSourceName, 'readmeSourceName', 120)
    const readmeEn = requireOptionalString(allowed.readmeEn, 'readmeEn', 200_000)
    const notes = requireOptionalString(allowed.notes, 'notes', 1000)
    const titleInput = allowed.title === undefined ? undefined : requireNonEmptyString(allowed.title, 'title', 200)
    let screenshots: OpenMontageGithubPromoVisualInput[] = []
    if (allowed.screenshots !== undefined) {
      if (!Array.isArray(allowed.screenshots)) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'screenshots 必须是数组')
      }
      screenshots = allowed.screenshots as OpenMontageGithubPromoVisualInput[]
    }
    let recording: OpenMontageGithubPromoVisualInput | null = null
    if (allowed.recording !== undefined && allowed.recording !== null) {
      if (!isPlainObject(allowed.recording)) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'recording 必须是包含 assetId 的对象')
      }
      recording = allowed.recording as unknown as OpenMontageGithubPromoVisualInput
    }
    let manifestHash = ''
    let manifestVersion: string | null = null
    if (this.pipeline) {
      try {
        const loaded = this.pipeline.loadManifest(pipeline)
        manifestHash = loaded.manifestHash
        manifestVersion = loaded.view.version
      } catch (cause) {
        if (cause instanceof PipelineServiceError) {
          if (cause.code === 'PIPELINE_NOT_FOUND') {
            throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422, { reason: cause.code })
          }
          throw this.mapPipelineError(cause)
        }
        throw cause
      }
    }
    let bundle: ReturnType<typeof buildGithubPromoImport>
    try {
      bundle = buildGithubPromoImport(
        {
          repoUrl,
          version,
          license: license || undefined,
          licenseAttribution: licenseAttribution || undefined,
          readme: allowed.readme,
          readmeSourceName: readmeSourceName || undefined,
          readmeEn: readmeEn || undefined,
          screenshots,
          recording,
          notes: notes || undefined,
          title: titleInput,
        },
        {
          lookupAsset: (assetId) => {
            if (!this.assets) return null
            const asset = this.assets.getById(assetId)
            if (!asset) return null
            const deleted = asset.deletedAt !== null
            const readable = !deleted && this.assets.readVerifiedContent(assetId) !== null
            return {
              id: asset.id,
              name: asset.name,
              kind: asset.kind,
              mimeType: asset.mimeType,
              contentSha256: asset.contentSha256,
              sizeBytes: asset.sizeBytes,
              deleted,
              readable,
              width: null,
              height: null,
            }
          },
        },
      )
    } catch (cause) {
      if (cause instanceof GithubPromoImportError) {
        throw new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
      }
      throw cause
    }
    let source: ReturnType<typeof normalizeProjectImportSource>
    try {
      source = normalizeProjectImportSource(bundle.source)
    } catch (cause) {
      if (cause instanceof ProjectImportError) {
        throw new OpenMontageApiError('GITHUB_PROMO_INVALID', `GitHub 宣传片来源快照校验失败：${cause.message}`, 422)
      }
      throw cause
    }
    const defaultTitle = bundle.extraction.projectTitle.length > 200
      ? bundle.extraction.projectTitle.slice(0, 200)
      : bundle.extraction.projectTitle
    const title = titleInput ?? requireNonEmptyString(defaultTitle, 'title', 200)
    const defaultTopic = `${bundle.extraction.repo.fullName} v${bundle.extraction.projectVersion} GitHub 项目宣传片`.slice(0, 4000)
    const estimated = Math.max(10, Math.min(120, Math.ceil(bundle.extraction.estimatedDurationSec)))
    const defaults: JsonObject = {
      topic: defaultTopic,
      language: bundle.extraction.readme.language,
      durationSec: estimated,
      aspectRatio: '16:9',
      fps: 30,
      budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
    }
    const settings = {
      ...defaults,
      ...this.buildSettingsPatch(allowed, defaults),
    }
    this.validateSourceAssets(settings.sourceAssetIds)
    const requestPayload = {
      repoUrl: bundle.extraction.repo.repoUrl,
      version: bundle.extraction.projectVersion,
      sourceHash: source.snapshotHash,
      title,
      pipeline,
      newVersion,
      retentionPolicy,
      settings,
    }
    return this.runIdempotentAsync('project.github.promo.import', key, requestPayload, undefined, async () => {
      if (source.status === 'deleted' && retentionPolicy === 'require_source') {
        throw new OpenMontageApiError(
          'SOURCE_REFERENCE_MISSING',
          '来源 GitHub 快照引用缺失，按 require_source 策略拒绝导入；可改用 retain_snapshot 保留合法快照',
          409,
          {
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            retentionPolicy,
          },
        )
      }
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            manifestVersion,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectGithubPromoImport({
            projectId: project.id,
            sourceRepo: source.id,
            sourceRevision: source.revision,
            extraction: bundle.extraction,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
                remoteFetchUsed: false,
                aiSimulatedUiUsed: false,
              },
              githubPromoExtraction: {
                repo: bundle.extraction.repo,
                projectVersion: bundle.extraction.projectVersion,
                license: bundle.extraction.license,
                featureCount: bundle.extraction.features.length,
                visualSummary: bundle.extraction.visualSummary,
                languages: bundle.extraction.languages,
                scriptSceneCount: bundle.extraction.script.scenes.length,
                realVisualsOnly: true,
                aiSimulatedUiUsed: false,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // Keep original DB error; workspace cleanup is best-effort.
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (assetId) => this.repo.assetReferenceAvailability(assetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(bundle.extraction) as unknown as JsonObject,
          paidCalls: false,
          remoteFetchUsed: false,
          aiSimulatedUiUsed: false,
        },
      }
    })
  }

  getGithubPromoImport(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'github') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从 GitHub 项目宣传片导入的，没有宣传片提取记录')
    }
    const githubRecord = this.repo.getProjectGithubPromoImport(project.id)
    if (!githubRecord) {
      throw new OpenMontageApiError('GITHUB_PROMO_IMPORT_NOT_FOUND', '该 GitHub 宣传片项目缺少 README、功能与视觉提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const renderRecord = this.repo.getProjectGithubPromoRender(project.id)
    const renderOptions = this.githubPromo?.getRenderOptions() ?? {
      rendererAvailable: false,
      rendererReason: 'GitHub 宣传片渲染服务未配置',
      aspectRatios: [...OPENMONTAGE_GITHUB_PROMO_ASPECT_RATIOS],
      subtitleLanguages: [...OPENMONTAGE_GITHUB_PROMO_SUBTITLE_LANGUAGES],
    }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: githubRecord.extraction,
        render: renderRecord?.state ?? null,
        renderOptions,
      }) as unknown as JsonObject,
    }
  }

  async renderGithubPromo(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, GITHUB_PROMO_RENDER_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const aspectRatio = typeof allowed.aspectRatio === 'string'
      && (OPENMONTAGE_GITHUB_PROMO_ASPECT_RATIOS as readonly string[]).includes(allowed.aspectRatio)
      ? (allowed.aspectRatio as OpenMontageGithubPromoAspectRatio)
      : null
    if (!aspectRatio) {
      throw new OpenMontageApiError('GITHUB_PROMO_INVALID', 'aspectRatio 必须为 16:9 或 9:16')
    }
    const subtitleLanguage = typeof allowed.subtitleLanguage === 'string'
      && (OPENMONTAGE_GITHUB_PROMO_SUBTITLE_LANGUAGES as readonly string[]).includes(allowed.subtitleLanguage)
      ? (allowed.subtitleLanguage as OpenMontageGithubPromoSubtitleLanguage)
      : null
    if (!subtitleLanguage) {
      throw new OpenMontageApiError('GITHUB_PROMO_INVALID', 'subtitleLanguage 必须为 zh-CN、en-US 或 bilingual')
    }
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('GITHUB_PROMO_PLAN_NOT_APPROVED', '需要先核对脚本、素材来源与版本并显式确认渲染方案（approvePlan: true）')
    }
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许渲染 GitHub 宣传片`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'github') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从 GitHub 项目宣传片导入的，无法渲染宣传片')
    }
    const githubRecord = this.repo.getProjectGithubPromoImport(project.id)
    if (!githubRecord) {
      throw new OpenMontageApiError('GITHUB_PROMO_IMPORT_NOT_FOUND', '该 GitHub 宣传片项目缺少 README、功能与视觉提取记录')
    }
    if (!this.githubPromo) {
      throw new OpenMontageApiError('GITHUB_PROMO_SERVICE_UNAVAILABLE', '未配置 GitHub 宣传片渲染服务', 503)
    }
    const planHash = this.githubPromo.computePlanHash(githubRecord.extraction, aspectRatio, subtitleLanguage)
    const requestPayload = {
      projectId,
      planHash,
      aspectRatio,
      subtitleLanguage,
      approvePlan: true,
    }
    return this.runIdempotentAsync('project.github.promo.render', key, requestPayload, projectId, async () => {
      try {
        const render = await this.githubPromo!.render({
          projectId,
          extraction: githubRecord.extraction,
          aspectRatio,
          subtitleLanguage,
          approved: true,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'github.promo.rendered',
          payload: {
            aspectRatio,
            subtitleLanguage,
            status: render.status,
            planHash: render.planHash,
            sceneCount: render.sceneCount,
            outputPath: render.output?.path ?? null,
            outputSha256: render.output?.sha256 ?? null,
            sourcesPath: render.output?.sourcesPath ?? null,
            projectVersion: render.output?.projectVersion ?? null,
            license: render.output?.license ?? null,
            visualCount: render.output?.visualCount ?? null,
            screenshotCount: render.output?.screenshotCount ?? null,
            recordingCount: render.output?.recordingCount ?? null,
            realVisualsOnly: true,
            aiSimulatedUiUsed: false,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            render: redactImportStrings(render) as unknown as JsonObject,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
            aiSimulatedUiUsed: false,
          },
        }
      } catch (cause) {
        throw this.mapGithubPromoError(cause)
      }
    })
  }

  getGithubPromoMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ) {
    this.requireProject(projectId)
    if (!this.githubPromo) {
      throw new OpenMontageApiError('GITHUB_PROMO_SERVICE_UNAVAILABLE', '未配置 GitHub 宣传片渲染服务', 503)
    }
    try {
      return this.githubPromo.getPromoMedia(projectId, options)
    } catch (cause) {
      throw this.mapGithubPromoError(cause)
    }
  }

  private mapGithubPromoError(cause: unknown): unknown {
    if (cause instanceof GithubPromoError || cause instanceof GithubPromoImportError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async importReferenceProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, REFERENCE_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pipeline)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
    }
    const sourceMode = typeof allowed.sourceMode === 'string' ? allowed.sourceMode : ''
    if (sourceMode !== 'asset' && sourceMode !== 'url') {
      throw new OpenMontageApiError('REFERENCE_SOURCE_INVALID', 'sourceMode 必须为 asset 或 url')
    }
    if (allowed.sourceRightsConfirmed !== true) {
      throw new OpenMontageApiError('REFERENCE_SOURCE_UNAUTHORIZED', '必须确认已获得参考视频的分析授权后才能继续')
    }
    const rightsNote = requireNonEmptyString(allowed.rightsNote, 'rightsNote', 1000)
    const brief = requireNonEmptyString(allowed.brief, 'brief', 4000)
    const assetId = requireOptionalString(allowed.assetId, 'assetId', 200)
    const sourceUrl = requireOptionalString(allowed.sourceUrl, 'sourceUrl', 2000)
    if (sourceMode === 'asset' && !assetId) {
      throw new OpenMontageApiError('REFERENCE_SOURCE_INVALID', '本地视频模式需要提供 assetId')
    }
    if (sourceMode === 'url' && !sourceUrl) {
      throw new OpenMontageApiError('REFERENCE_SOURCE_INVALID', '授权链接模式需要提供 sourceUrl')
    }
    const sourceLabel = requireOptionalString(allowed.sourceLabel, 'sourceLabel', 200)
    const sourceLicense = requireOptionalString(allowed.sourceLicense, 'sourceLicense', 200)
    const sourceAttribution = requireOptionalString(allowed.sourceAttribution, 'sourceAttribution', 500)
    const transcriptText = requireOptionalString(allowed.transcriptText, 'transcriptText', 200_000)
    const notes = requireOptionalString(allowed.notes, 'notes', 1000)
    const titleInput = allowed.title === undefined ? undefined : requireNonEmptyString(allowed.title, 'title', 200)
    if (!this.referenceAnalysis) {
      throw new OpenMontageApiError('REFERENCE_SERVICE_UNAVAILABLE', '未配置参考视频分析服务', 503)
    }
    let manifestHash = ''
    let manifestVersion: string | null = null
    if (this.pipeline) {
      try {
        const loaded = this.pipeline.loadManifest(pipeline)
        manifestHash = loaded.manifestHash
        manifestVersion = loaded.view.version
      } catch (cause) {
        if (cause instanceof PipelineServiceError) {
          if (cause.code === 'PIPELINE_NOT_FOUND') {
            throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422, { reason: cause.code })
          }
          throw this.mapPipelineError(cause)
        }
        throw cause
      }
    }
    return this.runIdempotentAsync('project.reference.import', key, {
      pipeline,
      sourceMode,
      assetId: assetId ?? null,
      sourceUrl: sourceUrl ?? null,
      sourceLabel: sourceLabel ?? null,
      sourceLicense: sourceLicense ?? null,
      sourceAttribution: sourceAttribution ?? null,
      transcriptText: transcriptText ?? null,
      notes: notes ?? null,
      brief,
      rightsNote,
      retentionPolicy,
      newVersion,
      title: titleInput ?? null,
      settings: {
        topic: allowed.topic ?? null,
        language: allowed.language ?? null,
        durationSec: allowed.durationSec ?? null,
        aspectRatio: allowed.aspectRatio ?? null,
        fps: allowed.fps ?? null,
        budget: allowed.budget ?? null,
        sourceAssetIds: allowed.sourceAssetIds ?? null,
        providerPreferences: allowed.providerPreferences ?? null,
        researchSources: allowed.researchSources ?? null,
      },
    }, undefined, async () => {
      const analyzeTitle = titleInput ?? sourceLabel ?? '参考视频分析'
      let analyzed: Awaited<ReturnType<ReferenceAnalysisService['analyze']>>
      try {
        analyzed = await this.referenceAnalysis!.analyze({
          projectTitle: analyzeTitle,
          briefText: brief,
          sourceMode,
          assetId: sourceMode === 'asset' ? assetId ?? null : null,
          sourceUrl: sourceMode === 'url' ? sourceUrl ?? null : null,
          sourceLabel: sourceLabel ?? analyzeTitle,
          rightsNote,
          sourceLicense: sourceLicense ?? null,
          sourceAttribution: sourceAttribution ?? null,
          transcriptText: transcriptText ?? null,
          notes: notes ?? null,
        })
      } catch (cause) {
        throw this.mapReferenceError(cause)
      }
      const { extraction, files } = analyzed
      const title = titleInput ?? (extraction.source.label.length > 200 ? extraction.source.label.slice(0, 200) : extraction.source.label)
      const licenseDeclared = Boolean(extraction.source.rights.license)
      const source = {
        type: 'reference',
        id: `reference:${extraction.source.sha256.slice(0, 16)}`,
        revision: 1,
        title,
        status: 'available',
        capturedAt: extraction.generatedAt,
        text: {
          title,
          summary: brief.slice(0, 2000),
          body: [
            `参考视频：${extraction.source.fileName}（${extraction.source.sha256}）`,
            `授权说明：${extraction.source.rights.note}`,
            `分析用途：${brief}`,
            `技术规格：${extraction.report.media.width}x${extraction.report.media.height}，${extraction.report.media.durationSec}s，${extraction.report.media.fps}fps`,
            `镜头：${extraction.report.shots.count} 个，平均 ${extraction.report.shots.averageSec}s；关键帧 ${extraction.report.keyframes.length} 张`,
            `转录：${extraction.report.transcript.status === 'extracted' ? `${extraction.report.transcript.segmentCount} 段（${extraction.report.transcript.origin}）` : '不可用'}`,
          ].join('\n'),
          language: extraction.report.transcript.language === 'en-US' ? 'en-US' : 'zh-CN',
        },
        assets: [{
          ref: 'reference-video',
          ...(extraction.source.assetId ? { assetId: extraction.source.assetId } : {}),
          kind: 'video',
          name: extraction.source.fileName,
          mimeType: extraction.source.mimeType,
          sha256: extraction.source.sha256,
          sizeBytes: extraction.source.sizeBytes,
          ...(licenseDeclared
            ? { licenseStatus: 'declared', license: extraction.source.rights.license ?? undefined }
            : {}),
          ...(extraction.source.rights.attribution ? { attribution: extraction.source.rights.attribution } : {}),
        }],
        license: {
          licenseStatus: licenseDeclared ? 'declared' : 'not_declared',
          ...(licenseDeclared ? { license: extraction.source.rights.license ?? undefined } : {}),
          ...(extraction.source.rights.attribution ? { attribution: extraction.source.rights.attribution } : {}),
          usageNotes: extraction.source.rights.note,
        },
      }
      let normalizedSource: ReturnType<typeof normalizeProjectImportSource>
      try {
        normalizedSource = normalizeProjectImportSource(source)
      } catch (cause) {
        if (cause instanceof ProjectImportError) {
          throw new OpenMontageApiError('REFERENCE_INVALID', `参考视频来源快照校验失败：${cause.message}`, 422)
        }
        throw cause
      }
      const defaultTopic = `${title} 参考视频分析`.slice(0, 4000)
      const aspectRatio = extraction.report.media.aspectRatio === '16:9' || extraction.report.media.aspectRatio === '9:16'
        ? extraction.report.media.aspectRatio
        : '16:9'
      const defaults: JsonObject = {
        topic: defaultTopic,
        language: extraction.report.transcript.language === 'en-US' ? 'en-US' : 'zh-CN',
        durationSec: OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC,
        aspectRatio,
        fps: 30,
        budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
      }
      const settings = {
        ...defaults,
        ...this.buildSettingsPatch(allowed, defaults),
      }
      this.validateSourceAssets(settings.sourceAssetIds)
      return this.runReferenceImportTransaction({
        key,
        pipeline,
        manifestHash,
        manifestVersion,
        title,
        source: normalizedSource,
        extraction,
        files,
        retentionPolicy,
        newVersion,
        settings,
      })
    })
  }

  private async runReferenceImportTransaction(input: {
    key: string
    pipeline: string
    manifestHash: string
    manifestVersion: string | null
    title: string
    source: ReturnType<typeof normalizeProjectImportSource>
    extraction: Awaited<ReturnType<ReferenceAnalysisService['analyze']>>['extraction']
    files: Map<string, Buffer>
    retentionPolicy: OpenMontageImportRetentionPolicy
    newVersion: boolean
    settings: JsonObject
  }): Promise<OperationExecution> {
    const { pipeline, manifestHash, manifestVersion, title, source, extraction, files, retentionPolicy, newVersion, settings } = input
    if (source.status === 'deleted' && retentionPolicy === 'require_source') {
      throw new OpenMontageApiError(
        'SOURCE_REFERENCE_MISSING',
        '来源参考视频快照引用缺失，按 require_source 策略拒绝导入',
        409,
        { sourceType: source.type, sourceId: source.id, sourceRevision: source.revision, retentionPolicy },
      )
    }
    const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
    if (conflict) throw conflict
    const projectId = randomUUID()
    let workspaceInitialized = false
    if (this.workspace) {
      try {
        await this.workspace.syncProject({
          id: projectId,
          title,
          pipeline,
          engineCommit: this.currentEngineCommit(),
          manifestHash,
          manifestVersion,
          revision: 1,
          settings,
        })
        workspaceInitialized = true
      } catch (cause) {
        throw this.mapWorkspaceError(cause)
      }
    }
    try {
      this.referenceAnalysis!.materialize(projectId, extraction, files)
    } catch (cause) {
      if (workspaceInitialized && this.workspace) {
        try {
          this.workspace.discardNewProject(projectId)
        } catch {
          // best effort
        }
      }
      throw new OpenMontageApiError(
        'REFERENCE_INVALID',
        `写入参考分析文件失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
        422,
      )
    }
    let createdProject: VideoProjectRecord
    let importRecord: VideoProjectImportRecord
    try {
      const committed = this.repo.runInTransaction(() => {
        const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
        if (txConflict) throw txConflict
        const snapshot = this.repo.ensureImportSnapshot({
          sourceType: source.type,
          sourceId: source.id,
          sourceRevision: source.revision,
          snapshotHash: source.snapshotHash,
          title: source.title,
          text: source.text,
          assets: source.assets,
          license: source.license,
          sourceStatus: source.status,
          capturedAt: source.capturedAt,
        })
        const project = this.repo.createProject({
          id: projectId,
          title,
          pipeline,
          engineCommit: this.currentEngineCommit(),
          manifestHash,
          agentKind: 'harness-headless',
          status: 'draft',
          sourceType: source.type,
          sourceId: source.id,
          sourceRevision: source.revision,
          settings,
        })
        const link = this.repo.createProjectImportLink({
          projectId: project.id,
          snapshotId: snapshot.id,
          retentionPolicy,
        })
        this.repo.saveProjectReferenceAnalysis({
          projectId: project.id,
          sourceKey: source.id,
          sourceHash: extraction.source.sha256,
          extraction,
        })
        this.repo.appendEvent({
          projectId: project.id,
          eventType: 'project.created',
          payload: {
            title: project.title,
            pipeline: project.pipeline,
            manifestHash: project.manifestHash,
            revision: project.revision,
            workspaceInitialized,
            import: {
              snapshotId: snapshot.id,
              sourceType: source.type,
              sourceId: source.id,
              sourceRevision: source.revision,
              snapshotHash: source.snapshotHash,
              importVersion: link.importVersion,
              retentionPolicy,
              snapshotRetained: true,
              paidCalls: false,
            },
            referenceAnalysis: {
              sourceMode: extraction.source.mode,
              sourceSha256: extraction.source.sha256,
              downloaded: extraction.source.downloaded,
              remoteCalls: extraction.remoteCalls,
              networkUsed: extraction.networkUsed,
              shotCount: extraction.report.shots.count,
              keyframeCount: extraction.report.keyframes.length,
              transcriptStatus: extraction.report.transcript.status,
              conceptCount: extraction.concepts.length,
              previewDurationSec: extraction.preview.durationSec,
              paidCalls: false,
              noFrameByFrameCopy: true,
            },
          },
        })
        return { project, link }
      })
      createdProject = committed.project
      importRecord = committed.link
    } catch (cause) {
      if (workspaceInitialized && this.workspace) {
        try {
          this.workspace.discardNewProject(projectId)
        } catch {
          // Keep original DB error; workspace cleanup is best-effort.
        }
      }
      throw cause
    }
    const importSummary = buildProjectImportSummary(
      importRecord,
      (linkedAssetId) => this.repo.assetReferenceAvailability(linkedAssetId),
    )
    return {
      status: 201,
      projectId: createdProject.id,
      response: {
        project: sanitizeForOutput(createdProject),
        snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
        import: importSummary,
        extraction: redactImportStrings(extraction) as unknown as JsonObject,
        paidCalls: false,
        remoteFetchUsed: extraction.remoteFetchUsed,
        remoteCalls: extraction.remoteCalls,
        networkUsed: extraction.networkUsed,
      },
    }
  }

  getReferenceImport(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'reference') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是参考视频分析导入的项目')
    }
    const referenceRecord = this.repo.getProjectReferenceAnalysis(project.id)
    if (!referenceRecord) {
      throw new OpenMontageApiError('REFERENCE_IMPORT_NOT_FOUND', '该参考视频项目缺少分析记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const previewRecord = this.repo.getProjectReferencePreview(project.id)
    const previewOptions = this.referenceAnalysis?.getPreviewOptions() ?? {
      rendererAvailable: false,
      rendererReason: '参考视频预览渲染服务未配置',
      conceptIds: [...OPENMONTAGE_REFERENCE_CONCEPT_IDS],
      previewDurationSec: OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC,
    }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: referenceRecord.extraction,
        preview: previewRecord?.state ?? null,
        previewOptions,
        previewDurationSec: OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC,
      }) as unknown as JsonObject,
    }
  }

  async renderReferencePreview(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, REFERENCE_PREVIEW_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const conceptId = typeof allowed.conceptId === 'string'
      && (OPENMONTAGE_REFERENCE_CONCEPT_IDS as readonly string[]).includes(allowed.conceptId)
      ? (allowed.conceptId as OpenMontageReferenceConceptId)
      : null
    if (!conceptId) {
      throw new OpenMontageApiError('REFERENCE_INVALID', `conceptId 必须为 ${OPENMONTAGE_REFERENCE_CONCEPT_IDS.join('/')} 之一`)
    }
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('REFERENCE_PLAN_NOT_APPROVED', '需要先核对概念与关键帧来源并显式确认预览方案（approvePlan: true）')
    }
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许渲染参考预览`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'reference') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是参考视频分析导入的项目')
    }
    const referenceRecord = this.repo.getProjectReferenceAnalysis(project.id)
    if (!referenceRecord) {
      throw new OpenMontageApiError('REFERENCE_IMPORT_NOT_FOUND', '该参考视频项目缺少分析记录')
    }
    if (!this.referenceAnalysis) {
      throw new OpenMontageApiError('REFERENCE_SERVICE_UNAVAILABLE', '未配置参考视频分析服务', 503)
    }
    const planHash = this.referenceAnalysis.computePlanHash(referenceRecord.extraction, conceptId)
    return this.runIdempotentAsync('project.reference.preview', key, {
      projectId,
      conceptId,
      planHash,
      approvePlan: true,
    }, projectId, async () => {
      try {
        const preview = await this.referenceAnalysis!.renderPreview({
          projectId,
          extraction: referenceRecord.extraction,
          conceptId,
          approved: true,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'reference.preview.rendered',
          payload: {
            conceptId,
            status: preview.status,
            planHash: preview.planHash,
            outputPath: preview.output?.path ?? null,
            outputSha256: preview.output?.sha256 ?? null,
            sourcesPath: preview.output?.sourcesPath ?? null,
            durationSeconds: preview.output?.durationSeconds ?? null,
            width: preview.output?.width ?? null,
            height: preview.output?.height ?? null,
            keyframeCount: preview.output?.keyframeCount ?? null,
            noFrameByFrameCopy: true,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            preview: redactImportStrings(preview) as unknown as JsonObject,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
            noFrameByFrameCopy: true,
          },
        }
      } catch (cause) {
        throw this.mapReferenceError(cause)
      }
    })
  }

  getReferencePreviewMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ) {
    this.requireProject(projectId)
    if (!this.referenceAnalysis) {
      throw new OpenMontageApiError('REFERENCE_SERVICE_UNAVAILABLE', '未配置参考视频分析服务', 503)
    }
    try {
      return this.referenceAnalysis.getPreviewMedia(projectId, options)
    } catch (cause) {
      throw this.mapReferenceError(cause)
    }
  }

  getReferenceAsset(projectId: string, fileName: string, options: { head?: boolean } = {}) {
    this.requireProject(projectId)
    if (!this.referenceAnalysis) {
      throw new OpenMontageApiError('REFERENCE_SERVICE_UNAVAILABLE', '未配置参考视频分析服务', 503)
    }
    try {
      return this.referenceAnalysis.getReferenceAsset(projectId, fileName, options)
    } catch (cause) {
      throw this.mapReferenceError(cause)
    }
  }

  private mapReferenceError(cause: unknown): unknown {
    if (cause instanceof ReferenceAnalysisError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async importScreenDemoProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, SCREEN_DEMO_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pipeline)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'pipeline 包含不支持的字符')
    }
    if (pipeline !== OPENMONTAGE_SCREEN_DEMO_PIPELINE) {
      throw new OpenMontageApiError('SCREEN_DEMO_INVALID', '产品演示只能使用真实 screen-demo 流水线')
    }
    const assetId = requireNonEmptyString(allowed.assetId, 'assetId', 200)
    const titleInput = allowed.title === undefined ? undefined : requireNonEmptyString(allowed.title, 'title', 200)
    const notes = requireOptionalString(allowed.notes, 'notes', 1000)
    const narrationEnabled = allowed.narrationEnabled
    if (narrationEnabled !== undefined && typeof narrationEnabled !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'narrationEnabled 必须是布尔值')
    }
    const narrationLanguage = requireOptionalString(allowed.narrationLanguage, 'narrationLanguage', 16)
    if (!this.screenDemo) {
      throw new OpenMontageApiError('SCREEN_DEMO_SERVICE_UNAVAILABLE', '未配置产品演示渲染服务', 503)
    }
    if (!this.pipeline) {
      throw new OpenMontageApiError('SCREEN_DEMO_SERVICE_UNAVAILABLE', '流水线 manifest 服务不可用，无法读取真实 screen-demo manifest', 503)
    }
    let loadedManifest: ReturnType<PipelineService['loadManifest']>
    try {
      loadedManifest = this.pipeline.loadManifest(pipeline)
    } catch (cause) {
      if (cause instanceof PipelineServiceError) {
        if (cause.code === 'PIPELINE_NOT_FOUND') {
          throw new OpenMontageApiError('SCREEN_DEMO_MANIFEST_INVALID', cause.message, 422, { reason: cause.code })
        }
        throw this.mapPipelineError(cause)
      }
      throw cause
    }
    const manifestVersion = typeof loadedManifest.manifest.version === 'string' ? loadedManifest.manifest.version : '0'
    return this.runIdempotentAsync('project.screen.demo.import', key, {
      pipeline,
      assetId,
      captureMode: allowed.captureMode ?? null,
      captureTool: allowed.captureTool ?? null,
      capturePermission: allowed.capturePermission ?? null,
      steps: allowed.steps ?? null,
      redactions: allowed.redactions ?? null,
      narrationEnabled: narrationEnabled ?? null,
      narrationLanguage: narrationLanguage ?? null,
      notes: notes ?? null,
      title: titleInput ?? null,
      retentionPolicy,
      newVersion,
      settings: {
        topic: allowed.topic ?? null,
        language: allowed.language ?? null,
        durationSec: allowed.durationSec ?? null,
        aspectRatio: allowed.aspectRatio ?? null,
        fps: allowed.fps ?? null,
        budget: allowed.budget ?? null,
        sourceAssetIds: allowed.sourceAssetIds ?? null,
        providerPreferences: allowed.providerPreferences ?? null,
        researchSources: allowed.researchSources ?? null,
      },
    }, undefined, async () => {
      let recording: Awaited<ReturnType<ScreenDemoRenderer['probeRecording']>>
      try {
        recording = await this.screenDemo!.probeRecording(assetId)
      } catch (cause) {
        throw this.mapScreenDemoError(cause)
      }
      let bundle: ReturnType<typeof buildScreenDemoImport>
      try {
        bundle = buildScreenDemoImport(
          {
            pipeline,
            title: titleInput,
            manifest: {
              name: loadedManifest.name,
              version: manifestVersion,
              manifestHash: loadedManifest.manifestHash,
              manifest: loadedManifest.manifest,
            },
            assetId,
            captureMode: typeof allowed.captureMode === 'string' ? allowed.captureMode : '',
            captureTool: typeof allowed.captureTool === 'string' ? allowed.captureTool : null,
            capturePermission: typeof allowed.capturePermission === 'boolean' ? allowed.capturePermission : null,
            steps: (Array.isArray(allowed.steps) ? allowed.steps : []) as OpenMontageScreenDemoStepInput[],
            redactions: Array.isArray(allowed.redactions)
              ? allowed.redactions as OpenMontageScreenDemoRedactionInput[]
              : undefined,
            narrationEnabled: narrationEnabled as boolean | undefined,
            narrationLanguage: narrationLanguage || undefined,
            notes: notes || undefined,
            recording,
          },
          {
            lookupAsset: (candidateId) => {
              if (!this.assets) return null
              const asset = this.assets.getById(candidateId)
              if (!asset) return null
              const deleted = asset.deletedAt !== null
              const readable = !deleted && this.assets.readVerifiedContent(candidateId) !== null
              return {
                id: asset.id,
                name: asset.name,
                kind: asset.kind,
                mimeType: asset.mimeType,
                contentSha256: asset.contentSha256,
                sizeBytes: asset.sizeBytes,
                deleted,
                readable,
              }
            },
          },
        )
      } catch (cause) {
        throw this.mapScreenDemoError(cause)
      }
      const extraction = bundle.extraction
      let source: ReturnType<typeof normalizeProjectImportSource>
      try {
        source = normalizeProjectImportSource(bundle.source)
      } catch (cause) {
        if (cause instanceof ProjectImportError) {
          throw new OpenMontageApiError('SCREEN_DEMO_INVALID', `产品演示来源快照校验失败：${cause.message}`, 422)
        }
        throw cause
      }
      const defaultTitle = extraction.projectTitle.slice(0, 200) || '产品演示'
      const title = (redactSensitiveText(titleInput ?? defaultTitle).text.trim().slice(0, 200)) || '产品演示'
      const estimated = Math.max(1, Math.min(300, Math.ceil(extraction.estimatedDurationSec)))
      const defaults: JsonObject = {
        topic: `${title} 产品演示`.slice(0, 4000),
        language: extraction.narration.language,
        durationSec: estimated,
        aspectRatio: '16:9',
        fps: 30,
        budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
      }
      const settings = {
        ...defaults,
        ...this.buildSettingsPatch(allowed, defaults),
      }
      this.validateSourceAssets(settings.sourceAssetIds)
      if (source.status === 'deleted' && retentionPolicy === 'require_source') {
        throw new OpenMontageApiError(
          'SOURCE_REFERENCE_MISSING',
          '来源录屏快照引用缺失，按 require_source 策略拒绝导入',
          409,
          { sourceType: source.type, sourceId: source.id, sourceRevision: source.revision, retentionPolicy },
        )
      }
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            manifestVersion: loadedManifest.view.version,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectScreenDemoImport({
            projectId: project.id,
            sourceKey: source.id,
            sourceHash: extraction.recording.sha256,
            extraction,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
                aiSimulatedUiUsed: false,
              },
              screenDemoExtraction: {
                manifestName: extraction.manifest.name,
                manifestVersion: extraction.manifest.version,
                manifestHash: extraction.manifest.manifestHash,
                captureMode: extraction.capture.mode,
                captureTool: extraction.capture.tool,
                permissionGranted: extraction.capture.permissionGranted,
                recordingSha256: extraction.recording.sha256,
                recordingDurationSec: extraction.recording.durationSec,
                stepCount: extraction.steps.length,
                redactionCount: extraction.redactions.length,
                textRedactionCount: extraction.privacy.textRedactionCount,
                narrationEnabled: extraction.narration.enabled,
                narrationLanguage: extraction.narration.language,
                realUserRecordingOnly: true,
                aiSimulatedUiUsed: false,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // best effort
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (linkedAssetId) => this.repo.assetReferenceAvailability(linkedAssetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(extraction) as unknown as JsonObject,
          paidCalls: false,
          remoteCalls: 0,
          networkUsed: false,
          aiSimulatedUiUsed: false,
        },
      }
    })
  }

  async getScreenDemoImport(projectId: string): Promise<OpenMontageApiResult> {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'screen_demo') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从产品演示录屏导入的，没有演示提取记录')
    }
    const screenDemoRecord = this.repo.getProjectScreenDemoImport(project.id)
    if (!screenDemoRecord) {
      throw new OpenMontageApiError('SCREEN_DEMO_IMPORT_NOT_FOUND', '该产品演示项目缺少录屏与步骤提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const renderRecord = this.repo.getProjectScreenDemoRender(project.id)
    const renderOptions = this.screenDemo
      ? await this.screenDemo.getRenderOptions()
      : {
          rendererAvailable: false,
          rendererReason: '产品演示渲染服务未配置',
          narrationAvailable: false,
          narrationReason: '产品演示渲染服务未配置',
          narrationProvider: 'windows-sapi' as const,
          narrationLanguages: ['zh-CN', 'en-US'],
        }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: screenDemoRecord.extraction,
        render: renderRecord?.state ?? null,
        renderOptions,
      }) as unknown as JsonObject,
    }
  }

  async renderScreenDemo(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, SCREEN_DEMO_RENDER_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('SCREEN_DEMO_PLAN_NOT_APPROVED', '需要先核对真实录屏、步骤说明、遮蔽区域与旁白方案并显式确认渲染（approvePlan: true）')
    }
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许渲染产品演示`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'screen_demo') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从产品演示录屏导入的，无法渲染产品演示')
    }
    const screenDemoRecord = this.repo.getProjectScreenDemoImport(project.id)
    if (!screenDemoRecord) {
      throw new OpenMontageApiError('SCREEN_DEMO_IMPORT_NOT_FOUND', '该产品演示项目缺少录屏与步骤提取记录')
    }
    if (!this.screenDemo) {
      throw new OpenMontageApiError('SCREEN_DEMO_SERVICE_UNAVAILABLE', '未配置产品演示渲染服务', 503)
    }
    const planHash = this.screenDemo.computePlanHash(screenDemoRecord.extraction)
    return this.runIdempotentAsync('project.screen.demo.render', key, {
      projectId,
      planHash,
      approvePlan: true,
    }, projectId, async () => {
      try {
        const render = await this.screenDemo!.render({
          projectId,
          extraction: screenDemoRecord.extraction,
          approved: true,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'screen.demo.rendered',
          payload: {
            status: render.status,
            planHash: render.planHash,
            stepCount: render.stepCount,
            redactionCount: render.redactionCount,
            outputPath: render.output?.path ?? null,
            outputSha256: render.output?.sha256 ?? null,
            sourcesPath: render.output?.sourcesPath ?? null,
            durationSeconds: render.output?.durationSeconds ?? null,
            width: render.output?.width ?? null,
            height: render.output?.height ?? null,
            narrationEnabled: render.output?.narrationEnabled ?? false,
            realRecordingOnly: true,
            aiSimulatedUiUsed: false,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            render: redactImportStrings(render) as unknown as JsonObject,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
            aiSimulatedUiUsed: false,
          },
        }
      } catch (cause) {
        throw this.mapScreenDemoError(cause)
      }
    })
  }

  getScreenDemoMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ) {
    this.requireProject(projectId)
    if (!this.screenDemo) {
      throw new OpenMontageApiError('SCREEN_DEMO_SERVICE_UNAVAILABLE', '未配置产品演示渲染服务', 503)
    }
    try {
      return this.screenDemo.getDemoMedia(projectId, options)
    } catch (cause) {
      throw this.mapScreenDemoError(cause)
    }
  }

  private mapScreenDemoError(cause: unknown): unknown {
    if (cause instanceof ScreenDemoError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async importAnimationProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, ANIMATION_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (pipeline !== 'animation' && pipeline !== 'character-animation') {
      throw new OpenMontageApiError('ANIMATION_INVALID', '仅支持 animation 与 character-animation 两种真实动画流水线', 422)
    }
    const titleInput = allowed.title === undefined ? undefined : requireNonEmptyString(allowed.title, 'title', 200)
    const brief = requireOptionalString(allowed.brief, 'brief', 4000)
    const playbook = requireOptionalString(allowed.playbook, 'playbook', 80)
    const aspectRatio = requireOptionalString(allowed.aspectRatio, 'aspectRatio', 16)
    const notes = requireOptionalString(allowed.notes, 'notes', 1000)
    const fps = allowed.fps === undefined ? undefined : Number(allowed.fps)
    if (fps !== undefined && (!Number.isFinite(fps) || fps < 12 || fps > 60)) {
      throw new OpenMontageApiError('ANIMATION_INVALID', 'fps 必须在 12–60 之间', 422)
    }
    if (!this.animation) {
      throw new OpenMontageApiError('ANIMATION_SERVICE_UNAVAILABLE', '未配置动画渲染服务', 503)
    }
    if (!this.pipeline) {
      throw new OpenMontageApiError('ANIMATION_SERVICE_UNAVAILABLE', '流水线 manifest 服务不可用，无法读取真实动画 manifest', 503)
    }
    let loadedManifest: ReturnType<PipelineService['loadManifest']>
    try {
      loadedManifest = this.pipeline.loadManifest(pipeline)
    } catch (cause) {
      if (cause instanceof PipelineServiceError) {
        if (cause.code === 'PIPELINE_NOT_FOUND') {
          throw new OpenMontageApiError('ANIMATION_MANIFEST_INVALID', cause.message, 422, { reason: cause.code })
        }
        throw this.mapPipelineError(cause)
      }
      throw cause
    }
    const manifestVersion = typeof loadedManifest.manifest.version === 'string' ? loadedManifest.manifest.version : '0'
    return this.runIdempotentAsync('project.animation.import', key, {
      pipeline,
      title: titleInput ?? null,
      brief: brief || null,
      playbook: playbook || null,
      aspectRatio: aspectRatio || null,
      fps: fps ?? null,
      scenes: allowed.scenes ?? null,
      characters: allowed.characters ?? null,
      notes: notes || null,
      retentionPolicy,
      newVersion,
      settings: {
        topic: allowed.topic ?? null,
        language: allowed.language ?? null,
        durationSec: allowed.durationSec ?? null,
        budget: allowed.budget ?? null,
        sourceAssetIds: allowed.sourceAssetIds ?? null,
        providerPreferences: allowed.providerPreferences ?? null,
        researchSources: allowed.researchSources ?? null,
      },
    }, undefined, async () => {
      let bundle: ReturnType<typeof buildAnimationImport>
      try {
        bundle = buildAnimationImport(
          {
            pipeline,
            title: titleInput,
            brief: brief || undefined,
            playbook: playbook || undefined,
            aspectRatio: aspectRatio || undefined,
            fps,
            manifest: {
              name: loadedManifest.name,
              version: manifestVersion,
              manifestHash: loadedManifest.manifestHash,
              manifest: loadedManifest.manifest,
            },
            scenes: (Array.isArray(allowed.scenes) ? allowed.scenes : []) as OpenMontageAnimationSceneInput[],
            characters: Array.isArray(allowed.characters)
              ? allowed.characters as OpenMontageAnimationCharacterInput[]
              : undefined,
          },
          {
            lookupAsset: (candidateId) => {
              if (!this.assets) return null
              const asset = this.assets.getById(candidateId)
              if (!asset) return null
              const deleted = asset.deletedAt !== null
              const readable = !deleted && this.assets.readVerifiedContent(candidateId) !== null
              return {
                id: asset.id,
                name: asset.name,
                kind: asset.kind,
                mimeType: asset.mimeType,
                contentSha256: asset.contentSha256,
                sizeBytes: asset.sizeBytes,
                deleted,
                readable,
              }
            },
          },
        )
      } catch (cause) {
        throw this.mapAnimationError(cause)
      }
      const extraction = bundle.extraction
      let source: ReturnType<typeof normalizeProjectImportSource>
      try {
        source = normalizeProjectImportSource(bundle.source)
      } catch (cause) {
        if (cause instanceof ProjectImportError) {
          throw new OpenMontageApiError('ANIMATION_INVALID', `动画来源快照校验失败：${cause.message}`, 422)
        }
        throw cause
      }
      const defaultTitle = extraction.projectTitle.slice(0, 200) || '动画项目'
      const title = (redactSensitiveText(titleInput ?? defaultTitle).text.trim().slice(0, 200)) || '动画项目'
      const estimated = Math.max(1, Math.min(300, Math.ceil(extraction.estimatedDurationSec)))
      const defaults: JsonObject = {
        topic: `${title} 动画`.slice(0, 4000),
        language: 'zh-CN',
        durationSec: estimated,
        aspectRatio: extraction.capabilities.output.aspectRatio,
        fps: extraction.capabilities.output.fps,
        budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
      }
      const settings = {
        ...defaults,
        ...this.buildSettingsPatch(allowed, defaults),
      }
      this.validateSourceAssets(settings.sourceAssetIds)
      if (source.status === 'deleted' && retentionPolicy === 'require_source') {
        throw new OpenMontageApiError(
          'SOURCE_REFERENCE_MISSING',
          '来源动画素材快照引用缺失，按 require_source 策略拒绝导入',
          409,
          { sourceType: source.type, sourceId: source.id, sourceRevision: source.revision, retentionPolicy },
        )
      }
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            manifestVersion: loadedManifest.view.version,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectAnimationImport({
            projectId: project.id,
            pipeline: extraction.pipeline,
            sourceKey: source.id,
            sourceHash: computeAnimationSourceHash(extraction),
            extraction,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
              animationExtraction: {
                manifestName: extraction.manifest.name,
                manifestVersion: extraction.manifest.version,
                manifestHash: extraction.manifest.manifestHash,
                detectedPipeline: extraction.manifest.detectedPipeline,
                playbook: extraction.playbook,
                aspectRatio: extraction.capabilities.output.aspectRatio,
                fps: extraction.capabilities.output.fps,
                sceneCount: extraction.scenes.length,
                characterCount: extraction.characters.length,
                dimensions: [...new Set(extraction.scenes.map((scene) => scene.dimension))],
                twoDSupported: true,
                threeDSupported: false,
                declared3DTools: extraction.capabilities.threeD.declaredTools,
                localVectorRenderOnly: true,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // best effort
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (linkedAssetId) => this.repo.assetReferenceAvailability(linkedAssetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(extraction) as unknown as JsonObject,
          paidCalls: false,
          remoteCalls: 0,
          networkUsed: false,
          aiSimulatedUiUsed: false,
          twoDOnly: true,
          threeDUsed: false,
        },
      }
    })
  }

  async getAnimationImport(projectId: string): Promise<OpenMontageApiResult> {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'animation') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从动画流水线导入的，没有动画提取记录')
    }
    const animationRecord = this.repo.getProjectAnimationImport(project.id)
    if (!animationRecord) {
      throw new OpenMontageApiError('ANIMATION_IMPORT_NOT_FOUND', '该动画项目缺少 manifest、角色与镜头提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const renderRecord = this.repo.getProjectAnimationRender(project.id)
    const renderOptions = this.animation
      ? await this.animation.getRenderOptions()
      : {
          rendererAvailable: false,
          rendererReason: '动画渲染服务未配置',
          twoDAvailable: false,
          threeDAvailable: false,
          threeDReason: '动画渲染服务未配置',
          browserPreviewAvailable: false,
          browserPreviewNote: '动画渲染服务未配置',
        }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: animationRecord.extraction,
        render: renderRecord?.state ?? null,
        renderOptions,
      }) as unknown as JsonObject,
    }
  }

  async renderAnimation(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, ANIMATION_RENDER_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('ANIMATION_PLAN_NOT_APPROVED', '需要先核对流水线 manifest、playbook、角色/镜头动作与 2D/3D 能力并显式确认渲染（approvePlan: true）')
    }
    const project = this.requireAnimationProject(projectId, '渲染动画')
    if (!this.animation) {
      throw new OpenMontageApiError('ANIMATION_SERVICE_UNAVAILABLE', '未配置动画渲染服务', 503)
    }
    const animationRecord = this.repo.getProjectAnimationImport(project.id)
    if (!animationRecord) {
      throw new OpenMontageApiError('ANIMATION_IMPORT_NOT_FOUND', '该动画项目缺少 manifest、角色与镜头提取记录')
    }
    const planHash = this.animation.computePlanHash(animationRecord.extraction)
    return this.runIdempotentAsync('project.animation.render', key, {
      projectId,
      planHash,
      approvePlan: true,
    }, projectId, async () => {
      try {
        const render = await this.animation!.render({
          projectId,
          extraction: animationRecord.extraction,
          approved: true,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'animation.rendered',
          payload: {
            status: render.status,
            pipeline: render.pipeline,
            planHash: render.planHash,
            shotCount: render.shots.length,
            outputPath: render.output?.path ?? null,
            outputSha256: render.output?.sha256 ?? null,
            outputDurationSeconds: render.output?.durationSeconds ?? null,
            outputWidth: render.output?.width ?? null,
            outputHeight: render.output?.height ?? null,
            qaStatus: render.qa?.status ?? null,
            qaMotionRatio: render.qa?.metadata.motion_ratio ?? null,
            recommendedAction: render.qa?.recommended_action ?? null,
            previewPath: render.output?.previewPath ?? null,
            artifactsPath: render.output?.artifactsPath ?? null,
            qaReportPath: render.output?.qaReportPath ?? null,
            sourcesPath: render.output?.sourcesPath ?? null,
            twoDOnly: true,
            threeDUsed: false,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            render: redactImportStrings(render) as unknown as JsonObject,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
            twoDOnly: true,
            threeDUsed: false,
          },
        }
      } catch (cause) {
        throw this.mapAnimationError(cause)
      }
    })
  }

  async redoAnimationShot(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, ANIMATION_SHOT_REDO_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const shotId = requireNonEmptyString(allowed.shotId, 'shotId', 80)
    const rawReason = requireNonEmptyString(allowed.reason, 'reason', 500)
    const reason = redactSensitiveText(rawReason).text.trim()
    if (!reason) throw new OpenMontageApiError('ANIMATION_INVALID', '单镜头重做原因脱敏后为空', 422)
    if (allowed.characterTweaks !== undefined && !Array.isArray(allowed.characterTweaks)) {
      throw new OpenMontageApiError('ANIMATION_INVALID', 'characterTweaks 必须是数组', 422)
    }
    if (allowed.actionOverrides !== undefined && !Array.isArray(allowed.actionOverrides)) {
      throw new OpenMontageApiError('ANIMATION_INVALID', 'actionOverrides 必须是数组', 422)
    }
    const characterTweaks = (allowed.characterTweaks ?? []) as OpenMontageAnimationShotTweak[]
    const actionOverrides = (allowed.actionOverrides ?? []) as OpenMontageAnimationShotActionOverride[]
    const project = this.requireAnimationProject(projectId, '单镜头重做')
    if (!this.animation) {
      throw new OpenMontageApiError('ANIMATION_SERVICE_UNAVAILABLE', '未配置动画渲染服务', 503)
    }
    const animationRecord = this.repo.getProjectAnimationImport(project.id)
    if (!animationRecord) {
      throw new OpenMontageApiError('ANIMATION_IMPORT_NOT_FOUND', '该动画项目缺少 manifest、角色与镜头提取记录')
    }
    const planHash = this.animation.computePlanHash(animationRecord.extraction)
    return this.runIdempotentAsync('project.animation.shot.redo', key, {
      projectId,
      planHash,
      shotId,
      reason,
      characterTweaks,
      actionOverrides,
    }, projectId, async () => {
      try {
        const render = await this.animation!.redoShot({
          projectId,
          extraction: animationRecord.extraction,
          shotId,
          reason,
          characterTweaks,
          actionOverrides,
        })
        const shot = render.shots.find((item) => item.sceneId === shotId) ?? null
        this.repo.appendEvent({
          projectId,
          eventType: 'animation.shot.redone',
          payload: {
            shotId,
            reason,
            status: render.status,
            redoCount: shot?.redoCount ?? null,
            shotSha256: shot?.sha256 ?? null,
            attemptCount: shot?.attempts.length ?? null,
            outputPath: render.output?.path ?? null,
            outputSha256: render.output?.sha256 ?? null,
            qaStatus: render.qa?.status ?? null,
            twoDOnly: true,
            threeDUsed: false,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            shotId,
            shot,
            render: redactImportStrings(render) as unknown as JsonObject,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
            twoDOnly: true,
            threeDUsed: false,
          },
        }
      } catch (cause) {
        throw this.mapAnimationError(cause)
      }
    })
  }

  getAnimationMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ) {
    this.requireProject(projectId)
    if (!this.animation) {
      throw new OpenMontageApiError('ANIMATION_SERVICE_UNAVAILABLE', '未配置动画渲染服务', 503)
    }
    try {
      return this.animation.getAnimationMedia(projectId, options)
    } catch (cause) {
      throw this.mapAnimationError(cause)
    }
  }

  private requireAnimationProject(projectId: string, actionLabel: string): VideoProjectRecord {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许${actionLabel}`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== 'animation') {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', `该项目不是从动画流水线导入的，无法${actionLabel}`)
    }
    return project
  }

  private mapAnimationError(cause: unknown): unknown {
    if (cause instanceof AnimationError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async getMediaPipelineTemplates(): Promise<OpenMontageApiResult> {
    const mediaPipeline = this.mediaPipeline
    const capabilities = mediaPipeline
      ? await mediaPipeline.getCapabilities()
      : {
          localRenderAvailable: false,
          localRenderReason: '素材短片渲染服务未配置',
          ffmpegPath: 'ffmpeg',
          ffprobePath: 'ffprobe',
        }
    const templates = OPENMONTAGE_MEDIA_PIPELINES.map((pipeline) => {
      let manifest: { name: string; version: string; manifestHash: string; manifest: Record<string, unknown> } | null = null
      let manifestError: string | null = null
      if (!this.pipeline) {
        manifestError = '流水线 manifest 服务不可用，无法读取真实模板 manifest'
      } else {
        try {
          const loaded = this.pipeline.loadManifest(pipeline)
          manifest = {
            name: loaded.name,
            version: typeof loaded.manifest.version === 'string' ? loaded.manifest.version : '0',
            manifestHash: loaded.manifestHash,
            manifest: loaded.manifest,
          }
        } catch (cause) {
          manifestError = cause instanceof Error
            ? redactBridgeText(cause.message)
            : `无法读取真实 ${pipeline} manifest`
        }
      }
      return buildMediaTemplateAvailability({
        pipeline,
        manifest,
        manifestError,
        capabilities,
      })
    })
    return {
      status: 200,
      response: {
        templates,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
      },
    }
  }

  async importMediaPipelineProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, MEDIA_PIPELINE_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!isOpenMontageMediaPipeline(pipeline)) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_INVALID', '仅支持 cinematic、hybrid、documentary-montage 三种素材流水线', 422)
    }
    const titleInput = allowed.title === undefined ? undefined : requireNonEmptyString(allowed.title, 'title', 200)
    const brief = requireOptionalString(allowed.brief, 'brief', 4000)
    const playbook = requireOptionalString(allowed.playbook, 'playbook', 80)
    const notes = requireOptionalString(allowed.notes, 'notes', 1000)
    const requestedProvider = requireOptionalString(allowed.requestedProvider, 'requestedProvider', 80)
    const aspectRatio = requireOptionalString(allowed.aspectRatio, 'aspectRatio', 16)
    const fps = allowed.fps === undefined ? undefined : Number(allowed.fps)
    if (fps !== undefined && (!Number.isFinite(fps) || fps < 12 || fps > 30)) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_INVALID', 'fps 必须在 12–30 之间', 422)
    }
    if (!Array.isArray(allowed.materials) || allowed.materials.length === 0) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_MATERIAL_INVALID', '至少需要上传 1 个真实素材（footage/still/music）', 422)
    }
    if (allowed.materials.length > 12) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_MATERIAL_INVALID', '素材数量不能超过 12 个', 422)
    }
    if (!Array.isArray(allowed.beats) || allowed.beats.length === 0) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_INVALID', '故事结构至少需要 1 个镜头', 422)
    }
    if (!this.mediaPipeline) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_SERVICE_UNAVAILABLE', '未配置素材短片渲染服务', 503)
    }
    if (!this.pipeline) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_SERVICE_UNAVAILABLE', '流水线 manifest 服务不可用，无法读取真实素材模板 manifest', 503)
    }
    let loadedManifest: ReturnType<PipelineService['loadManifest']>
    try {
      loadedManifest = this.pipeline.loadManifest(pipeline)
    } catch (cause) {
      if (cause instanceof PipelineServiceError) {
        if (cause.code === 'PIPELINE_NOT_FOUND') {
          throw new OpenMontageApiError('MEDIA_PIPELINE_MANIFEST_INVALID', cause.message, 422, { reason: cause.code })
        }
        throw this.mapPipelineError(cause)
      }
      throw cause
    }
    const manifestVersion = typeof loadedManifest.manifest.version === 'string' ? loadedManifest.manifest.version : '0'
    const manifestInput = {
      name: loadedManifest.name,
      version: manifestVersion,
      manifestHash: loadedManifest.manifestHash,
      manifest: loadedManifest.manifest,
    }
    const capabilities = await this.mediaPipeline.getCapabilities()
    const availability = buildMediaTemplateAvailability({
      pipeline,
      manifest: manifestInput,
      manifestError: null,
      capabilities,
    })
    if (!availability.available) {
      throw new OpenMontageApiError(
        'MEDIA_PIPELINE_TEMPLATE_UNAVAILABLE',
        `模板 ${pipeline} 当前不可用：${availability.disabledReasons.join('；')}`,
        422,
        { disabledReasons: availability.disabledReasons },
      )
    }
    return this.runIdempotentAsync('project.media.pipeline.import', key, {
      pipeline,
      title: titleInput ?? null,
      brief: brief || null,
      playbook: playbook || null,
      aspectRatio: aspectRatio || null,
      fps: fps ?? null,
      notes: notes || null,
      requestedProvider: requestedProvider || null,
      materials: allowed.materials,
      beats: allowed.beats,
      musicPlan: allowed.musicPlan ?? null,
      budget: allowed.budget ?? null,
      retentionPolicy,
      newVersion,
      settings: {
        sourceAssetIds: allowed.sourceAssetIds ?? null,
      },
    }, undefined, async () => {
      const resolvedMaterials: ResolvedMediaMaterialInput[] = []
      const rawMaterials = allowed.materials as Array<Record<string, unknown>>
      for (let index = 0; index < rawMaterials.length; index += 1) {
        const raw = rawMaterials[index]
        if (!isPlainObject(raw)) {
          throw new OpenMontageApiError('MEDIA_PIPELINE_MATERIAL_INVALID', `materials[${index}] 必须是对象`, 422)
        }
        const assetId = requireNonEmptyString(raw.assetId, `materials[${index}].assetId`, 200)
        let probed: Awaited<ReturnType<MediaPipelineRenderer['probeMaterial']>>
        try {
          probed = await this.mediaPipeline!.probeMaterial(assetId)
        } catch (cause) {
          throw this.mapMediaPipelineError(cause)
        }
        resolvedMaterials.push({
          assetId,
          role: typeof raw.role === 'string' ? raw.role : '',
          sourceKind: typeof raw.sourceKind === 'string' ? raw.sourceKind : undefined,
          author: typeof raw.author === 'string' ? raw.author : undefined,
          license: typeof raw.license === 'string' ? raw.license : '',
          licenseUrl: typeof raw.licenseUrl === 'string' ? raw.licenseUrl : undefined,
          usageNotes: typeof raw.usageNotes === 'string' ? raw.usageNotes : undefined,
          probe: probed.probe,
          resolved: probed.resolved,
        } satisfies ResolvedMediaMaterialInput)
      }
      let bundle: ReturnType<typeof buildMediaPipelineImport>
      try {
        const rawBudget = isPlainObject(allowed.budget) ? allowed.budget : undefined
        const rawMusicPlan = isPlainObject(allowed.musicPlan) ? allowed.musicPlan as OpenMontageMediaMusicPlanInput : undefined
        bundle = buildMediaPipelineImport({
          pipeline: pipeline as OpenMontageMediaPipeline,
          title: titleInput,
          brief: brief || undefined,
          playbook: playbook || undefined,
          aspectRatio: aspectRatio || undefined,
          fps,
          notes: notes || undefined,
          requestedProvider: requestedProvider || undefined,
          manifest: manifestInput,
          materials: resolvedMaterials,
          beats: allowed.beats as OpenMontageMediaBeatInput[],
          musicPlan: rawMusicPlan,
          budget: rawBudget
            ? {
                currency: typeof rawBudget.currency === 'string' ? rawBudget.currency : undefined,
                capMinor: rawBudget.capMinor === undefined ? undefined : Number(rawBudget.capMinor),
              }
            : undefined,
          capabilities,
        })
      } catch (cause) {
        throw this.mapMediaPipelineError(cause)
      }
      const extraction = bundle.extraction
      let source: ReturnType<typeof normalizeProjectImportSource>
      try {
        source = normalizeProjectImportSource(bundle.source)
      } catch (cause) {
        if (cause instanceof ProjectImportError) {
          throw new OpenMontageApiError('MEDIA_PIPELINE_INVALID', `素材短片来源快照校验失败：${cause.message}`, 422)
        }
        throw cause
      }
      const defaultTitle = extraction.projectTitle.slice(0, 200) || '真实素材短片'
      const title = (redactSensitiveText(titleInput ?? defaultTitle).text.trim().slice(0, 200)) || '真实素材短片'
      const estimated = Math.max(1, Math.min(120, Math.ceil(extraction.story.totalDurationSec)))
      const defaults: JsonObject = {
        topic: `${title} 真实素材短片`.slice(0, 4000),
        language: 'zh-CN',
        durationSec: estimated,
        aspectRatio: extraction.aspectRatio,
        fps: extraction.fps,
        budget: { currency: extraction.budget.currency, capMinor: extraction.budget.capMinor, requirePaidApproval: true },
      }
      const settings = {
        ...defaults,
        ...this.buildSettingsPatch(allowed, defaults),
      }
      this.validateSourceAssets(settings.sourceAssetIds)
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            manifestVersion: loadedManifest.view.version,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectMediaPipelineImport({
            projectId: project.id,
            pipeline: extraction.pipeline,
            sourceKey: source.id,
            sourceHash: computeMediaSourceHash(extraction),
            extraction,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
              mediaPipelineExtraction: {
                template: extraction.pipeline,
                manifestName: extraction.manifest.name,
                manifestVersion: extraction.manifest.version,
                manifestHash: extraction.manifest.manifestHash,
                playbook: extraction.playbook,
                materialCount: extraction.materials.length,
                licenseCount: extraction.licenses.length,
                beatCount: extraction.story.beats.length,
                heroBeatCount: extraction.story.heroBeatCount,
                totalDurationSec: extraction.story.totalDurationSec,
                musicMode: extraction.musicPlan.mode,
                provider: extraction.provider.activeProvider,
                budgetCapMinor: extraction.budget.capMinor,
                estimatedCostMinor: 0,
                redactionCount: extraction.redactionCount,
                disabledTools: extraction.provider.tools.filter((tool) => !tool.available).map((tool) => tool.name),
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // best effort
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (linkedAssetId) => this.repo.assetReferenceAvailability(linkedAssetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(extraction) as unknown as JsonObject,
          paidCalls: false,
          remoteCalls: 0,
          networkUsed: false,
        },
      }
    })
  }

  async getMediaPipelineImport(projectId: string): Promise<OpenMontageApiResult> {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== OPENMONTAGE_MEDIA_PIPELINE_SOURCE_TYPE) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从电影短片/混合素材/纪录片流水线导入的，没有素材提取记录')
    }
    const mediaRecord = this.repo.getProjectMediaPipelineImport(project.id)
    if (!mediaRecord) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_IMPORT_NOT_FOUND', '该素材短片项目缺少 manifest、素材、故事结构与许可提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const renderRecord = this.repo.getProjectMediaPipelineRender(project.id)
    const renderOptions = this.mediaPipeline
      ? await this.mediaPipeline.getRenderOptions()
      : {
          rendererAvailable: false,
          rendererReason: '素材短片渲染服务未配置',
          ffmpegStageNote: '素材短片渲染服务未配置',
        }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: mediaRecord.extraction,
        render: renderRecord?.state ?? null,
        renderOptions,
      }) as unknown as JsonObject,
    }
  }

  async renderMediaPipeline(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, MEDIA_PIPELINE_RENDER_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_PLAN_NOT_APPROVED', '需要先核对真实素材、故事结构、视频 provider、许可与预算并显式确认渲染（approvePlan: true）')
    }
    const project = this.requireMediaPipelineProject(projectId, '渲染素材短片')
    if (!this.mediaPipeline) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_SERVICE_UNAVAILABLE', '未配置素材短片渲染服务', 503)
    }
    const mediaRecord = this.repo.getProjectMediaPipelineImport(project.id)
    if (!mediaRecord) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_IMPORT_NOT_FOUND', '该素材短片项目缺少 manifest、素材、故事结构与许可提取记录')
    }
    const planHash = this.mediaPipeline.computePlanHash(mediaRecord.extraction)
    return this.runIdempotentAsync('project.media.pipeline.render', key, {
      projectId,
      planHash,
      approvePlan: true,
    }, projectId, async () => {
      try {
        const render = await this.mediaPipeline!.render({
          projectId,
          extraction: mediaRecord.extraction,
          approved: true,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'media.pipeline.rendered',
          payload: {
            status: render.status,
            pipeline: render.pipeline,
            planHash: render.planHash,
            outputPath: render.output?.path ?? null,
            outputSha256: render.output?.sha256 ?? null,
            outputDurationSeconds: render.output?.durationSeconds ?? null,
            outputWidth: render.output?.width ?? null,
            outputHeight: render.output?.height ?? null,
            beatCount: render.output?.beatCount ?? null,
            licenseCount: render.output?.licenseCount ?? null,
            musicMode: render.output?.musicMode ?? null,
            musicMixed: render.output?.musicMixed ?? null,
            budgetCostMinor: 0,
            sourcesPath: render.output?.sourcesPath ?? null,
            manifestPath: render.output?.manifestPath ?? null,
            licensesPath: render.output?.licensesPath ?? null,
            budgetPath: render.output?.budgetPath ?? null,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            render: redactImportStrings(render) as unknown as JsonObject,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        }
      } catch (cause) {
        throw this.mapMediaPipelineError(cause)
      }
    })
  }

  getMediaPipelineMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ) {
    this.requireProject(projectId)
    if (!this.mediaPipeline) {
      throw new OpenMontageApiError('MEDIA_PIPELINE_SERVICE_UNAVAILABLE', '未配置素材短片渲染服务', 503)
    }
    try {
      return this.mediaPipeline.getMedia(projectId, options)
    } catch (cause) {
      throw this.mapMediaPipelineError(cause)
    }
  }

  private requireMediaPipelineProject(projectId: string, actionLabel: string): VideoProjectRecord {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许${actionLabel}`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== OPENMONTAGE_MEDIA_PIPELINE_SOURCE_TYPE) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', `该项目不是从电影短片/混合素材/纪录片流水线导入的，无法${actionLabel}`)
    }
    return project
  }

  private mapMediaPipelineError(cause: unknown): unknown {
    if (cause instanceof MediaPipelineError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async getClipPipelineTemplates(): Promise<OpenMontageApiResult> {
    const clipPipeline = this.clipPipeline
    const capabilities = clipPipeline
      ? await clipPipeline.getCapabilities()
      : {
          localRenderAvailable: false,
          localRenderReason: '切片渲染服务未配置',
          ffmpegPath: 'ffmpeg',
          ffprobePath: 'ffprobe',
        }
    const templates = OPENMONTAGE_CLIP_PIPELINES.map((pipeline) => {
      let manifest: { name: string; version: string; manifestHash: string; manifest: Record<string, unknown> } | null = null
      let manifestError: string | null = null
      if (!this.pipeline) {
        manifestError = '流水线 manifest 服务不可用，无法读取真实模板 manifest'
      } else {
        try {
          const loaded = this.pipeline.loadManifest(pipeline)
          manifest = {
            name: loaded.name,
            version: typeof loaded.manifest.version === 'string' ? loaded.manifest.version : '0',
            manifestHash: loaded.manifestHash,
            manifest: loaded.manifest,
          }
        } catch (cause) {
          manifestError = cause instanceof Error
            ? redactBridgeText(cause.message)
            : `无法读取真实 ${pipeline} manifest`
        }
      }
      return buildClipTemplateAvailability({
        pipeline,
        manifest,
        manifestError,
        capabilities,
      })
    })
    return {
      status: 200,
      response: {
        templates,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        transcriptMode: 'embedded_or_provided_only',
      },
    }
  }

  async importClipPipelineProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, CLIP_PIPELINE_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!isOpenMontageClipPipeline(pipeline)) {
      throw new OpenMontageApiError('CLIP_PIPELINE_INVALID', '仅支持 clip-factory、podcast-repurpose 两种切片流水线', 422)
    }
    const titleInput = allowed.title === undefined ? undefined : requireNonEmptyString(allowed.title, 'title', 200)
    const brief = requireOptionalString(allowed.brief, 'brief', 4000)
    const playbook = requireOptionalString(allowed.playbook, 'playbook', 80)
    const notes = requireOptionalString(allowed.notes, 'notes', 1000)
    const requestedProvider = requireOptionalString(allowed.requestedProvider, 'requestedProvider', 80)
    const aspectRatio = requireOptionalString(allowed.aspectRatio, 'aspectRatio', 16)
    const numeric = (value: unknown, name: string): number | undefined => {
      if (value === undefined || value === null || value === '') return undefined
      const parsed = Number(value)
      if (!Number.isFinite(parsed)) {
        throw new OpenMontageApiError('CLIP_PIPELINE_INVALID', `${name} 必须是数字`, 422)
      }
      return parsed
    }
    const fps = numeric(allowed.fps, 'fps')
    const candidateCount = numeric(allowed.candidateCount, 'candidateCount')
    const minClipDurationSec = numeric(allowed.minClipDurationSec, 'minClipDurationSec')
    const maxClipDurationSec = numeric(allowed.maxClipDurationSec, 'maxClipDurationSec')
    if (!isPlainObject(allowed.sourceVideo)) {
      throw new OpenMontageApiError('CLIP_PIPELINE_SOURCE_INVALID', 'sourceVideo 必须是包含 assetId 与授权许可的对象', 422)
    }
    const rawSource = allowed.sourceVideo
    const sourceAssetId = requireNonEmptyString(rawSource.assetId, 'sourceVideo.assetId', 200)
    if (!isPlainObject(allowed.transcript)) {
      if (allowed.transcript !== undefined && allowed.transcript !== null) {
        throw new OpenMontageApiError('CLIP_PIPELINE_TRANSCRIPT_INVALID', 'transcript 必须是包含 assetId 或 text 的对象', 422)
      }
    }
    const rawTranscript = isPlainObject(allowed.transcript) ? allowed.transcript : {}
    const transcriptAssetId = typeof rawTranscript.assetId === 'string' ? rawTranscript.assetId.trim() : ''
    const transcriptText = typeof rawTranscript.text === 'string' ? rawTranscript.text : ''
    const transcriptMode = typeof rawTranscript.mode === 'string' ? rawTranscript.mode.trim() : ''
    if (!this.clipPipeline) {
      throw new OpenMontageApiError('CLIP_PIPELINE_SERVICE_UNAVAILABLE', '未配置切片渲染服务', 503)
    }
    if (!this.pipeline) {
      throw new OpenMontageApiError('CLIP_PIPELINE_SERVICE_UNAVAILABLE', '流水线 manifest 服务不可用，无法读取真实切片模板 manifest', 503)
    }
    if (!this.assets) {
      throw new OpenMontageApiError('CLIP_PIPELINE_SERVICE_UNAVAILABLE', '素材库服务不可用，无法读取源视频与转录文件', 503)
    }
    let loadedManifest: ReturnType<PipelineService['loadManifest']>
    try {
      loadedManifest = this.pipeline.loadManifest(pipeline)
    } catch (cause) {
      if (cause instanceof PipelineServiceError) {
        if (cause.code === 'PIPELINE_NOT_FOUND') {
          throw new OpenMontageApiError('CLIP_PIPELINE_MANIFEST_INVALID', cause.message, 422, { reason: cause.code })
        }
        throw this.mapPipelineError(cause)
      }
      throw cause
    }
    const manifestVersion = typeof loadedManifest.manifest.version === 'string' ? loadedManifest.manifest.version : '0'
    const manifestInput = {
      name: loadedManifest.name,
      version: manifestVersion,
      manifestHash: loadedManifest.manifestHash,
      manifest: loadedManifest.manifest,
    }
    const capabilities = await this.clipPipeline.getCapabilities()
    const availability = buildClipTemplateAvailability({
      pipeline,
      manifest: manifestInput,
      manifestError: null,
      capabilities,
    })
    if (!availability.available) {
      throw new OpenMontageApiError(
        'CLIP_PIPELINE_TEMPLATE_UNAVAILABLE',
        `模板 ${pipeline} 当前不可用：${availability.disabledReasons.join('；')}`,
        422,
        { disabledReasons: availability.disabledReasons },
      )
    }
    return this.runIdempotentAsync('project.clip.pipeline.import', key, {
      pipeline,
      title: titleInput ?? null,
      brief: brief || null,
      playbook: playbook || null,
      aspectRatio: aspectRatio || null,
      fps: fps ?? null,
      candidateCount: candidateCount ?? null,
      minClipDurationSec: minClipDurationSec ?? null,
      maxClipDurationSec: maxClipDurationSec ?? null,
      notes: notes || null,
      requestedProvider: requestedProvider || null,
      sourceVideo: allowed.sourceVideo,
      transcript: allowed.transcript ?? null,
      retentionPolicy,
      newVersion,
      settings: {
        sourceAssetIds: allowed.sourceAssetIds ?? null,
      },
    }, undefined, async () => {
      let probedSource: Awaited<ReturnType<ClipPipelineRenderer['probeSource']>>
      try {
        probedSource = await this.clipPipeline!.probeSource(sourceAssetId)
      } catch (cause) {
        throw this.mapClipPipelineError(cause)
      }
      let transcriptSource: ClipTranscriptSourceInput | null = null
      try {
        if (transcriptText.trim()) {
          const trimmed = transcriptText.trimStart()
          const origin: OpenMontageClipTranscriptOrigin = /^WEBVTT\b/i.test(trimmed)
            ? 'provided_vtt'
            : /^\[\s*\d/.test(trimmed)
              ? 'provided_timed'
              : 'provided_srt'
          transcriptSource = {
            originHint: origin,
            sourceName: '用户粘贴时间码转录',
            sourceAssetId: null,
            sourceSha256: createHash('sha256').update(transcriptText, 'utf8').digest('hex'),
            text: transcriptText,
          }
        } else if (transcriptAssetId) {
          transcriptSource = this.clipPipeline!.readTranscriptAsset(transcriptAssetId)
        } else if (transcriptMode !== 'none') {
          transcriptSource = await this.clipPipeline!.extractEmbeddedSubtitle(sourceAssetId)
        }
      } catch (cause) {
        throw this.mapClipPipelineError(cause)
      }
      if (!transcriptSource) {
        throw new OpenMontageApiError(
          'CLIP_PIPELINE_TRANSCRIPT_REQUIRED',
          '需要提供带时间码的转录文本/SRT/VTT 文件，或源视频内嵌字幕；本机未配置离线 ASR，不虚构说话内容',
          422,
        )
      }
      let bundle: ReturnType<typeof buildClipPipelineImport>
      try {
        const rawBudget = isPlainObject(allowed.budget) ? allowed.budget : undefined
        bundle = buildClipPipelineImport({
          pipeline,
          title: titleInput,
          brief: brief || undefined,
          playbook: playbook || undefined,
          aspectRatio: aspectRatio || undefined,
          fps,
          candidateCount,
          minClipDurationSec,
          maxClipDurationSec,
          notes: notes || undefined,
          requestedProvider: requestedProvider || undefined,
          manifest: manifestInput,
          sourceVideo: {
            assetId: sourceAssetId,
            license: typeof rawSource.license === 'string' ? rawSource.license : '',
            licenseUrl: typeof rawSource.licenseUrl === 'string' ? rawSource.licenseUrl : undefined,
            author: typeof rawSource.author === 'string' ? rawSource.author : undefined,
            usageNotes: typeof rawSource.usageNotes === 'string' ? rawSource.usageNotes : undefined,
            sourceKind: typeof rawSource.sourceKind === 'string' ? rawSource.sourceKind : undefined,
            probe: probedSource.probe,
            resolved: probedSource.resolved,
          },
          transcriptSource,
          budget: rawBudget
            ? {
                currency: typeof rawBudget.currency === 'string' ? rawBudget.currency : undefined,
                capMinor: rawBudget.capMinor === undefined ? undefined : Number(rawBudget.capMinor),
              }
            : undefined,
          capabilities,
        })
      } catch (cause) {
        throw this.mapClipPipelineError(cause)
      }
      const extraction = bundle.extraction
      let source: ReturnType<typeof normalizeProjectImportSource>
      try {
        source = normalizeProjectImportSource(bundle.source)
      } catch (cause) {
        if (cause instanceof ProjectImportError) {
          throw new OpenMontageApiError('CLIP_PIPELINE_INVALID', `切片来源快照校验失败：${cause.message}`, 422)
        }
        throw cause
      }
      const defaultTitle = extraction.projectTitle.slice(0, 200) || '真实长视频切片'
      const title = (redactSensitiveText(titleInput ?? defaultTitle).text.trim().slice(0, 200)) || '真实长视频切片'
      const estimated = Math.max(1, Math.min(3600, Math.ceil(extraction.sourceVideo.probe.durationSec)))
      const defaults: JsonObject = {
        topic: `${title} 授权长视频切片`.slice(0, 4000),
        language: extraction.transcript.language === 'unknown' ? 'zh-CN' : extraction.transcript.language,
        durationSec: estimated,
        aspectRatio: extraction.aspectRatio,
        fps: extraction.fps,
        budget: { currency: extraction.budget.currency, capMinor: extraction.budget.capMinor, requirePaidApproval: true },
      }
      const settings = {
        ...defaults,
        ...this.buildSettingsPatch(allowed, defaults),
      }
      this.validateSourceAssets(settings.sourceAssetIds)
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            manifestVersion: loadedManifest.view.version,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectClipPipelineImport({
            projectId: project.id,
            pipeline: extraction.pipeline,
            sourceKey: source.id,
            sourceHash: computeClipSourceHash(extraction),
            extraction,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
              clipPipelineExtraction: {
                template: extraction.pipeline,
                manifestName: extraction.manifest.name,
                manifestVersion: extraction.manifest.version,
                manifestHash: extraction.manifest.manifestHash,
                playbook: extraction.playbook,
                aspectRatio: extraction.aspectRatio,
                candidateCount: extraction.candidates.length,
                transcriptOrigin: extraction.transcript.origin,
                transcriptSegmentCount: extraction.transcript.segmentCount,
                sourceDurationSec: extraction.sourceVideo.probe.durationSec,
                provider: extraction.provider.activeProvider,
                budgetCapMinor: extraction.budget.capMinor,
                estimatedCostMinor: 0,
                redactionCount: extraction.redactionCount,
                disabledTools: extraction.provider.tools.filter((tool) => !tool.available).map((tool) => tool.name),
                noFabricatedSpeech: true,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // best effort
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (linkedAssetId) => this.repo.assetReferenceAvailability(linkedAssetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(extraction) as unknown as JsonObject,
          paidCalls: false,
          remoteCalls: 0,
          networkUsed: false,
        },
      }
    })
  }

  async getClipPipelineImport(projectId: string): Promise<OpenMontageApiResult> {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== OPENMONTAGE_CLIP_PIPELINE_SOURCE_TYPE) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从长视频切片/播客切片流水线导入的，没有切片提取记录')
    }
    const clipRecord = this.repo.getProjectClipPipelineImport(project.id)
    if (!clipRecord) {
      throw new OpenMontageApiError('CLIP_PIPELINE_IMPORT_NOT_FOUND', '该切片项目缺少转录、候选片段、源视频与许可提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const renderRecord = this.repo.getProjectClipPipelineRender(project.id)
    const renderOptions = this.clipPipeline
      ? await this.clipPipeline.getRenderOptions()
      : {
          rendererAvailable: false,
          rendererReason: '切片渲染服务未配置',
          ffmpegStageNote: '切片渲染服务未配置',
        }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: clipRecord.extraction,
        render: renderRecord?.state ?? null,
        renderOptions,
      }) as unknown as JsonObject,
    }
  }

  async renderClipPipeline(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, CLIP_PIPELINE_RENDER_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('CLIP_PIPELINE_PLAN_NOT_APPROVED', '需要先核对源视频、转录时间码、候选片段、字幕策略、许可与预算并显式确认渲染（approvePlan: true）')
    }
    const project = this.requireClipPipelineProject(projectId, '渲染切片候选')
    if (!this.clipPipeline) {
      throw new OpenMontageApiError('CLIP_PIPELINE_SERVICE_UNAVAILABLE', '未配置切片渲染服务', 503)
    }
    const clipRecord = this.repo.getProjectClipPipelineImport(project.id)
    if (!clipRecord) {
      throw new OpenMontageApiError('CLIP_PIPELINE_IMPORT_NOT_FOUND', '该切片项目缺少转录、候选片段、源视频与许可提取记录')
    }
    const planHash = this.clipPipeline.computePlanHash(clipRecord.extraction)
    return this.runIdempotentAsync('project.clip.pipeline.render', key, {
      projectId,
      planHash,
      approvePlan: true,
    }, projectId, async () => {
      try {
        const render = await this.clipPipeline!.render({
          projectId,
          extraction: clipRecord.extraction,
          approved: true,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'clip.pipeline.rendered',
          payload: {
            status: render.status,
            pipeline: render.pipeline,
            planHash: render.planHash,
            outputPath: render.output?.path ?? null,
            candidateCount: render.output?.candidateCount ?? null,
            totalDurationSeconds: render.output?.totalDurationSeconds ?? null,
            transcriptOrigin: render.output?.transcriptOrigin ?? null,
            candidates: render.output?.candidates.map((candidate) => ({
              candidateId: candidate.candidateId,
              path: candidate.path,
              sha256: candidate.sha256,
              durationSeconds: candidate.durationSeconds,
              width: candidate.width,
              height: candidate.height,
              sourceStartTimecode: candidate.sourceStartTimecode,
              sourceEndTimecode: candidate.sourceEndTimecode,
            })) ?? [],
            budgetCostMinor: 0,
            transcriptPath: render.output?.transcriptPath ?? null,
            candidatesPath: render.output?.candidatesPath ?? null,
            licensesPath: render.output?.licensesPath ?? null,
            budgetPath: render.output?.budgetPath ?? null,
            sourcesPath: render.output?.sourcesPath ?? null,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            render: redactImportStrings(render) as unknown as JsonObject,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        }
      } catch (cause) {
        throw this.mapClipPipelineError(cause)
      }
    })
  }

  getClipPipelineMedia(
    projectId: string,
    options: { candidateId?: string | null; rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ) {
    this.requireProject(projectId)
    if (!this.clipPipeline) {
      throw new OpenMontageApiError('CLIP_PIPELINE_SERVICE_UNAVAILABLE', '未配置切片渲染服务', 503)
    }
    try {
      return this.clipPipeline.getMedia(projectId, options)
    } catch (cause) {
      throw this.mapClipPipelineError(cause)
    }
  }

  private requireClipPipelineProject(projectId: string, actionLabel: string): VideoProjectRecord {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许${actionLabel}`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== OPENMONTAGE_CLIP_PIPELINE_SOURCE_TYPE) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', `该项目不是从长视频切片/播客切片流水线导入的，无法${actionLabel}`)
    }
    return project
  }

  private mapClipPipelineError(cause: unknown): unknown {
    if (cause instanceof ClipPipelineError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async getSpokespersonTemplates(): Promise<OpenMontageApiResult> {
    const spokesperson = this.spokesperson
    const capabilities = spokesperson
      ? await spokesperson.getCapabilities()
      : {
          localRenderAvailable: false,
          localRenderReason: '口播渲染服务未配置',
          ffmpegPath: 'ffmpeg',
          ffprobePath: 'ffprobe',
        }
    const templates = OPENMONTAGE_SPOKESPERSON_PIPELINES.map((pipeline) => {
      let manifest: { name: string; version: string; manifestHash: string; manifest: Record<string, unknown> } | null = null
      let manifestError: string | null = null
      if (!this.pipeline) {
        manifestError = '流水线 manifest 服务不可用，无法读取真实模板 manifest'
      } else {
        try {
          const loaded = this.pipeline.loadManifest(pipeline)
          manifest = {
            name: loaded.name,
            version: typeof loaded.manifest.version === 'string' ? loaded.manifest.version : '0',
            manifestHash: loaded.manifestHash,
            manifest: loaded.manifest,
          }
        } catch (cause) {
          manifestError = cause instanceof Error
            ? redactBridgeText(cause.message)
            : `无法读取真实 ${pipeline} manifest`
        }
      }
      return {
        ...buildSpokespersonTemplateAvailability({
          pipeline,
          manifest,
          manifestError,
          capabilities,
        }),
        label: OPENMONTAGE_SPOKESPERSON_PIPELINE_LABELS[pipeline],
      }
    })
    return {
      status: 200,
      response: {
        templates,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        transcriptMode: 'embedded_or_provided_only',
        realtimeConversation: false,
      },
    }
  }

  async importSpokespersonProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, SPOKESPERSON_PIPELINE_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const consentField = allowed.consent
    if (consentField !== undefined && consentField !== null) {
      if (!isPlainObject(consentField)) {
        throw new OpenMontageApiError('SPOKESPERSON_AUTHORIZATION_REQUIRED', 'consent 必须是包含授权与成本确认字段的对象', 422)
      }
      assertAllowedObject(consentField, SPOKESPERSON_CONSENT_KEYS, 'consent')
    }
    const key = requireClientRequestId(clientRequestId)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!isOpenMontageSpokespersonPipeline(pipeline)) {
      throw new OpenMontageApiError('SPOKESPERSON_INVALID', '仅支持 talking-head、avatar-spokesperson 两种口播/数字人流水线', 422)
    }
    const titleInput = allowed.title === undefined ? undefined : requireNonEmptyString(allowed.title, 'title', 200)
    const brief = requireOptionalString(allowed.brief, 'brief', 4000)
    const playbook = requireOptionalString(allowed.playbook, 'playbook', 80)
    const notes = requireOptionalString(allowed.notes, 'notes', 1000)
    const requestedProvider = requireOptionalString(allowed.requestedProvider, 'requestedProvider', 80)
    const aspectRatio = requireOptionalString(allowed.aspectRatio, 'aspectRatio', 16)
    const numeric = (value: unknown, name: string): number | undefined => {
      if (value === undefined || value === null || value === '') return undefined
      const parsed = Number(value)
      if (!Number.isFinite(parsed)) {
        throw new OpenMontageApiError('SPOKESPERSON_INVALID', `${name} 必须是数字`, 422)
      }
      return parsed
    }
    const fps = numeric(allowed.fps, 'fps')
    const maxDurationSec = numeric(allowed.maxDurationSec, 'maxDurationSec')
    if (!isPlainObject(allowed.sourceVideo)) {
      throw new OpenMontageApiError('SPOKESPERSON_SOURCE_INVALID', 'sourceVideo 必须是包含 assetId 与授权许可的对象', 422)
    }
    const rawSource = allowed.sourceVideo
    const sourceAssetId = requireNonEmptyString(rawSource.assetId, 'sourceVideo.assetId', 200)
    if (!isPlainObject(allowed.transcript)) {
      if (allowed.transcript !== undefined && allowed.transcript !== null) {
        throw new OpenMontageApiError('SPOKESPERSON_TRANSCRIPT_INVALID', 'transcript 必须是包含 assetId 或 text 的对象', 422)
      }
    }
    const rawTranscript = isPlainObject(allowed.transcript) ? allowed.transcript : {}
    const transcriptAssetId = typeof rawTranscript.assetId === 'string' ? rawTranscript.assetId.trim() : ''
    const transcriptText = typeof rawTranscript.text === 'string' ? rawTranscript.text : ''
    const transcriptMode = typeof rawTranscript.mode === 'string' ? rawTranscript.mode.trim() : ''
    if (!this.spokesperson) {
      throw new OpenMontageApiError('SPOKESPERSON_SERVICE_UNAVAILABLE', '未配置口播渲染服务', 503)
    }
    if (!this.pipeline) {
      throw new OpenMontageApiError('SPOKESPERSON_SERVICE_UNAVAILABLE', '流水线 manifest 服务不可用，无法读取真实口播模板 manifest', 503)
    }
    if (!this.assets) {
      throw new OpenMontageApiError('SPOKESPERSON_SERVICE_UNAVAILABLE', '素材库服务不可用，无法读取源视频与转录文件', 503)
    }
    let loadedManifest: ReturnType<PipelineService['loadManifest']>
    try {
      loadedManifest = this.pipeline.loadManifest(pipeline)
    } catch (cause) {
      if (cause instanceof PipelineServiceError) {
        if (cause.code === 'PIPELINE_NOT_FOUND') {
          throw new OpenMontageApiError('SPOKESPERSON_MANIFEST_INVALID', cause.message, 422, { reason: cause.code })
        }
        throw this.mapPipelineError(cause)
      }
      throw cause
    }
    const manifestVersion = typeof loadedManifest.manifest.version === 'string' ? loadedManifest.manifest.version : '0'
    const manifestInput = {
      name: loadedManifest.name,
      version: manifestVersion,
      manifestHash: loadedManifest.manifestHash,
      manifest: loadedManifest.manifest,
    }
    const capabilities = await this.spokesperson.getCapabilities()
    const availability = buildSpokespersonTemplateAvailability({
      pipeline,
      manifest: manifestInput,
      manifestError: null,
      capabilities,
    })
    if (!availability.available) {
      if (pipeline === 'avatar-spokesperson') {
        throw new OpenMontageApiError(
          'SPOKESPERSON_PROVIDER_UNAVAILABLE',
          `数字人流水线当前不可用：${availability.disabledReasons.join('；')}`,
          422,
          { disabledReasons: availability.disabledReasons },
        )
      }
      throw new OpenMontageApiError(
        'SPOKESPERSON_TEMPLATE_UNAVAILABLE',
        `模板 ${pipeline} 当前不可用：${availability.disabledReasons.join('；')}`,
        422,
        { disabledReasons: availability.disabledReasons },
      )
    }
    const selectedSegmentIds = Array.isArray(allowed.selectedSegmentIds)
      ? allowed.selectedSegmentIds as string[]
      : undefined
    return this.runIdempotentAsync('project.spokesperson.pipeline.import', key, {
      pipeline,
      title: titleInput ?? null,
      brief: brief || null,
      playbook: playbook || null,
      aspectRatio: aspectRatio || null,
      fps: fps ?? null,
      maxDurationSec: maxDurationSec ?? null,
      selectedSegmentIds: selectedSegmentIds ?? null,
      notes: notes || null,
      requestedProvider: requestedProvider || null,
      sourceVideo: allowed.sourceVideo,
      consent: consentField ?? null,
      transcript: allowed.transcript ?? null,
      retentionPolicy,
      newVersion,
      settings: {
        sourceAssetIds: allowed.sourceAssetIds ?? null,
      },
    }, undefined, async () => {
      let probedSource: Awaited<ReturnType<SpokespersonRenderer['probeSource']>>
      try {
        probedSource = await this.spokesperson!.probeSource(sourceAssetId)
      } catch (cause) {
        throw this.mapSpokespersonError(cause)
      }
      let transcriptSource: ClipTranscriptSourceInput | null = null
      try {
        if (transcriptText.trim()) {
          const trimmed = transcriptText.trimStart()
          const origin: OpenMontageClipTranscriptOrigin = /^WEBVTT\b/i.test(trimmed)
            ? 'provided_vtt'
            : /^\[\s*\d/.test(trimmed)
              ? 'provided_timed'
              : 'provided_srt'
          transcriptSource = {
            originHint: origin,
            sourceName: '用户粘贴时间码转录',
            sourceAssetId: null,
            sourceSha256: createHash('sha256').update(transcriptText, 'utf8').digest('hex'),
            text: transcriptText,
          }
        } else if (transcriptAssetId) {
          transcriptSource = this.spokesperson!.readTranscriptAsset(transcriptAssetId)
        } else if (transcriptMode !== 'none') {
          transcriptSource = await this.spokesperson!.extractEmbeddedSubtitle(sourceAssetId)
        }
      } catch (cause) {
        throw this.mapSpokespersonError(cause)
      }
      if (!transcriptSource) {
        throw new OpenMontageApiError(
          'SPOKESPERSON_TRANSCRIPT_REQUIRED',
          '需要提供带时间码的转录文本/SRT/VTT 文件，或源视频内嵌字幕；本机未配置离线 ASR，不虚构说话内容',
          422,
        )
      }
      let bundle: ReturnType<typeof buildSpokespersonImport>
      try {
        const rawBudget = isPlainObject(allowed.budget) ? allowed.budget : undefined
        const rawConsent = isPlainObject(consentField)
          ? consentField as OpenMontageSpokespersonAuthorizationInput
          : {}
        bundle = buildSpokespersonImport({
          pipeline,
          title: titleInput,
          brief: brief || undefined,
          playbook: playbook || undefined,
          aspectRatio: aspectRatio || undefined,
          fps,
          maxDurationSec,
          selectedSegmentIds,
          notes: notes || undefined,
          requestedProvider: requestedProvider || undefined,
          manifest: manifestInput,
          sourceVideo: {
            assetId: sourceAssetId,
            license: typeof rawSource.license === 'string' ? rawSource.license : '',
            licenseUrl: typeof rawSource.licenseUrl === 'string' ? rawSource.licenseUrl : undefined,
            author: typeof rawSource.author === 'string' ? rawSource.author : undefined,
            usageNotes: typeof rawSource.usageNotes === 'string' ? rawSource.usageNotes : undefined,
            sourceKind: typeof rawSource.sourceKind === 'string' ? rawSource.sourceKind : undefined,
            presenterName: typeof rawSource.presenterName === 'string' ? rawSource.presenterName : undefined,
            probe: probedSource.probe,
            resolved: probedSource.resolved,
          },
          transcriptSource,
          consent: rawConsent,
          budget: rawBudget
            ? {
                currency: typeof rawBudget.currency === 'string' ? rawBudget.currency : undefined,
                capMinor: rawBudget.capMinor === undefined ? undefined : Number(rawBudget.capMinor),
              }
            : undefined,
          capabilities,
        })
      } catch (cause) {
        throw this.mapSpokespersonError(cause)
      }
      const extraction = bundle.extraction
      let source: ReturnType<typeof normalizeProjectImportSource>
      try {
        source = normalizeProjectImportSource(bundle.source)
      } catch (cause) {
        if (cause instanceof ProjectImportError) {
          throw new OpenMontageApiError('SPOKESPERSON_INVALID', `口播来源快照校验失败：${cause.message}`, 422)
        }
        throw cause
      }
      const defaultTitle = extraction.projectTitle.slice(0, 200) || '真实口播短片'
      const title = (redactSensitiveText(titleInput ?? defaultTitle).text.trim().slice(0, 200)) || '真实口播短片'
      const estimated = Math.max(1, Math.min(3600, Math.ceil(extraction.editPlan.totalDurationSec)))
      const defaults: JsonObject = {
        topic: `${title} 授权口播短片`.slice(0, 4000),
        language: extraction.transcript.language === 'unknown' ? 'zh-CN' : extraction.transcript.language,
        durationSec: estimated,
        aspectRatio: extraction.aspectRatio,
        fps: extraction.fps,
        budget: { currency: extraction.budget.currency, capMinor: extraction.budget.capMinor, requirePaidApproval: true },
      }
      const settings = {
        ...defaults,
        ...this.buildSettingsPatch(allowed, defaults),
      }
      this.validateSourceAssets(settings.sourceAssetIds)
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            manifestVersion: loadedManifest.view.version,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectSpokespersonImport({
            projectId: project.id,
            pipeline: extraction.pipeline,
            sourceKey: source.id,
            sourceHash: computeSpokespersonSourceHash(extraction),
            extraction,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
              spokespersonExtraction: {
                template: extraction.pipeline,
                path: extraction.path,
                manifestName: extraction.manifest.name,
                manifestVersion: extraction.manifest.version,
                manifestHash: extraction.manifest.manifestHash,
                playbook: extraction.playbook,
                aspectRatio: extraction.aspectRatio,
                editSegmentCount: extraction.editPlan.segments.length,
                totalDurationSec: extraction.editPlan.totalDurationSec,
                transcriptOrigin: extraction.transcript.origin,
                transcriptSegmentCount: extraction.transcript.segmentCount,
                sourceDurationSec: extraction.sourceVideo.probe.durationSec,
                provider: extraction.provider.activeProvider,
                avatarProvidersAvailable: extraction.provider.avatarProvidersAvailable,
                lipSyncMode: extraction.lipSync.mode,
                manualLipSyncReviewRequired: true,
                budgetCapMinor: extraction.budget.capMinor,
                estimatedCostMinor: 0,
                redactionCount: extraction.redactionCount,
                disabledTools: extraction.provider.tools.filter((tool) => !tool.available).map((tool) => tool.name),
                noFabricatedSpeech: true,
                realtimeConversation: false,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // best effort
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (linkedAssetId) => this.repo.assetReferenceAvailability(linkedAssetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(extraction) as unknown as JsonObject,
          paidCalls: false,
          remoteCalls: 0,
          networkUsed: false,
        },
      }
    })
  }

  async getSpokespersonImport(projectId: string): Promise<OpenMontageApiResult> {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== OPENMONTAGE_SPOKESPERSON_SOURCE_TYPE) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从口播/数字人流水线导入的，没有口播提取记录')
    }
    const spokespersonRecord = this.repo.getProjectSpokespersonImport(project.id)
    if (!spokespersonRecord) {
      throw new OpenMontageApiError('SPOKESPERSON_IMPORT_NOT_FOUND', '该项目缺少源视频、转录、授权、许可与剪辑计划提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const renderRecord = this.repo.getProjectSpokespersonRender(project.id)
    const renderOptions = this.spokesperson
      ? await this.spokesperson.getRenderOptions()
      : {
          rendererAvailable: false,
          rendererReason: '口播渲染服务未配置',
          ffmpegStageNote: '口播渲染服务未配置',
          lipSyncReviewRequired: true as const,
          realtimeConversation: false as const,
        }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: spokespersonRecord.extraction,
        render: renderRecord?.state ?? null,
        renderOptions,
      }) as unknown as JsonObject,
    }
  }

  async renderSpokesperson(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, SPOKESPERSON_PIPELINE_RENDER_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('SPOKESPERSON_PLAN_NOT_APPROVED', '需要先核对源视频、转录时间码、剪辑计划、字幕策略、授权、许可与预算并显式确认渲染（approvePlan: true）')
    }
    if (allowed.lipSyncReviewConfirmed !== true) {
      throw new OpenMontageApiError('SPOKESPERSON_LIPSYNC_REVIEW_REQUIRED', '渲染前需要人工复核口型与原始语音同步质量并显式确认（lipSyncReviewConfirmed: true）')
    }
    const project = this.requireSpokespersonProject(projectId, '渲染口播短片')
    if (!this.spokesperson) {
      throw new OpenMontageApiError('SPOKESPERSON_SERVICE_UNAVAILABLE', '未配置口播渲染服务', 503)
    }
    const spokespersonRecord = this.repo.getProjectSpokespersonImport(project.id)
    if (!spokespersonRecord) {
      throw new OpenMontageApiError('SPOKESPERSON_IMPORT_NOT_FOUND', '该项目缺少源视频、转录、授权、许可与剪辑计划提取记录')
    }
    const planHash = this.spokesperson.computePlanHash(spokespersonRecord.extraction)
    return this.runIdempotentAsync('project.spokesperson.pipeline.render', key, {
      projectId,
      planHash,
      approvePlan: true,
      lipSyncReviewConfirmed: true,
    }, projectId, async () => {
      try {
        const render = await this.spokesperson!.render({
          projectId,
          extraction: spokespersonRecord.extraction,
          approved: true,
          lipSyncReviewConfirmed: true,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'spokesperson.pipeline.rendered',
          payload: {
            status: render.status,
            pipeline: render.pipeline,
            planHash: render.planHash,
            outputPath: render.output?.path ?? null,
            durationSeconds: render.output?.durationSeconds ?? null,
            width: render.output?.width ?? null,
            height: render.output?.height ?? null,
            fps: render.output?.fps ?? null,
            cutCount: render.output?.cutCount ?? null,
            editSegmentCount: render.output?.editSegments.length ?? null,
            subtitleEventCount: render.output?.subtitleEventCount ?? null,
            subtitleLineCount: render.output?.subtitleLineCount ?? null,
            lipSyncReviewConfirmed: render.lipSyncReviewConfirmed,
            lipSyncMode: render.lipSyncReview?.method ?? null,
            budgetCostMinor: 0,
            subtitlePath: render.output?.subtitlePath ?? null,
            subtitleSrtPath: render.output?.subtitleSrtPath ?? null,
            transcriptPath: render.output?.transcriptPath ?? null,
            editPlanPath: render.output?.editPlanPath ?? null,
            licensesPath: render.output?.licensesPath ?? null,
            consentPath: render.output?.consentPath ?? null,
            budgetPath: render.output?.budgetPath ?? null,
            sourcesPath: render.output?.sourcesPath ?? null,
            voiceCloned: false,
            avatarSynthesized: false,
            providerLipSyncUsed: false,
            realtimeConversation: false,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            render: redactImportStrings(render) as unknown as JsonObject,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        }
      } catch (cause) {
        throw this.mapSpokespersonError(cause)
      }
    })
  }

  getSpokespersonMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ) {
    this.requireProject(projectId)
    if (!this.spokesperson) {
      throw new OpenMontageApiError('SPOKESPERSON_SERVICE_UNAVAILABLE', '未配置口播渲染服务', 503)
    }
    try {
      return this.spokesperson.getMedia(projectId, options)
    } catch (cause) {
      throw this.mapSpokespersonError(cause)
    }
  }

  private requireSpokespersonProject(projectId: string, actionLabel: string): VideoProjectRecord {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许${actionLabel}`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== OPENMONTAGE_SPOKESPERSON_SOURCE_TYPE) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', `该项目不是从口播/数字人流水线导入的，无法${actionLabel}`)
    }
    return project
  }

  private mapSpokespersonError(cause: unknown): unknown {
    if (cause instanceof SpokespersonError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  private fallbackLocalizationDubCapabilities(): OpenMontageDubCapabilities {
    return {
      localRenderAvailable: false,
      localRenderReason: '视频翻译渲染服务未配置',
      ffmpegPath: 'ffmpeg',
      ffprobePath: 'ffprobe',
      transcriptMode: 'embedded_or_provided_only',
      translationAvailable: false,
      translationProvider: null,
      translationReason: '视频翻译渲染服务未配置',
      ttsAvailable: false,
      ttsReason: '视频翻译渲染服务未配置',
      ttsProviders: [],
      lipSyncAvailable: false,
      activeProvider: 'local-ffmpeg-dub',
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      missingTools: [],
      note: '视频翻译渲染服务未配置',
    }
  }

  private loadLocalizationDubManifest(): { manifest: LocalizationDubManifestInput; loaded: ReturnType<PipelineService['loadManifest']> } {
    if (!this.pipeline) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_SERVICE_UNAVAILABLE', '流水线 manifest 服务不可用，无法读取真实 localization-dub manifest', 503)
    }
    let loaded: ReturnType<PipelineService['loadManifest']>
    try {
      loaded = this.pipeline.loadManifest(OPENMONTAGE_LOCALIZATION_DUB_PIPELINE)
    } catch (cause) {
      if (cause instanceof PipelineServiceError) {
        if (cause.code === 'PIPELINE_NOT_FOUND') {
          throw new OpenMontageApiError('LOCALIZATION_DUB_MANIFEST_INVALID', cause.message, 422, { reason: cause.code })
        }
        throw this.mapPipelineError(cause)
      }
      throw cause
    }
    const manifestVersion = typeof loaded.manifest.version === 'string' ? loaded.manifest.version : '0'
    return {
      loaded,
      manifest: {
        name: loaded.name,
        version: manifestVersion,
        manifestHash: loaded.manifestHash,
        manifest: loaded.manifest,
      },
    }
  }

  async getLocalizationDubTemplates(): Promise<OpenMontageApiResult> {
    let manifest: LocalizationDubManifestInput | null = null
    let manifestError: string | null = null
    try {
      manifest = this.loadLocalizationDubManifest().manifest
    } catch (cause) {
      manifestError = cause instanceof Error ? redactBridgeText(cause.message) : '无法读取真实 localization-dub manifest'
    }
    const capabilities = this.localizationDub
      ? await this.localizationDub.getCapabilities()
      : this.fallbackLocalizationDubCapabilities()
    const template = buildLocalizationDubTemplateAvailability({ manifest, manifestError, capabilities })
    return {
      status: 200,
      response: {
        templates: [{
          ...template,
          label: OPENMONTAGE_LOCALIZATION_DUB_LABEL,
          languages: Object.entries(OPENMONTAGE_DUB_LANGUAGE_LABELS).map(([value, label]) => ({ value, label })),
        }],
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        transcriptMode: 'embedded_or_provided_only',
        localOnly: true,
      },
    }
  }

  async importLocalizationDubProject(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, LOCALIZATION_DUB_IMPORT_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const consentField = allowed.consent
    if (consentField !== undefined && consentField !== null) {
      if (!isPlainObject(consentField)) {
        throw new OpenMontageApiError('LOCALIZATION_DUB_CONSENT_REQUIRED', 'consent 必须是包含翻译与配音授权及成本确认字段的对象', 422)
      }
      assertAllowedObject(consentField, LOCALIZATION_DUB_CONSENT_KEYS, 'consent')
    }
    const key = requireClientRequestId(clientRequestId)
    const retentionPolicy = parseProjectImportRetentionPolicy(allowed.retentionPolicy)
    if (allowed.newVersion !== undefined && typeof allowed.newVersion !== 'boolean') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'newVersion 必须是布尔值')
    }
    const newVersion = allowed.newVersion === true
    const pipeline = requireNonEmptyString(allowed.pipeline, 'pipeline', 100)
    if (!isOpenMontageLocalizationDubPipeline(pipeline)) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_INVALID', '仅支持 localization-dub 视频翻译流水线', 422)
    }
    const targetLanguage = requireNonEmptyString(allowed.targetLanguage, 'targetLanguage', 20)
    const sourceLanguage = requireOptionalString(allowed.sourceLanguage, 'sourceLanguage', 20)
    const titleInput = allowed.title === undefined ? undefined : requireNonEmptyString(allowed.title, 'title', 200)
    const brief = requireOptionalString(allowed.brief, 'brief', 4000)
    const playbook = requireOptionalString(allowed.playbook, 'playbook', 80)
    const notes = requireOptionalString(allowed.notes, 'notes', 1000)
    const requestedProvider = requireOptionalString(allowed.requestedProvider, 'requestedProvider', 80)
    const requestedTranslationBackendId = requireOptionalString(allowed.requestedTranslationBackendId, 'requestedTranslationBackendId', 100)
    const requestedTtsProvider = requireOptionalString(allowed.requestedTtsProvider, 'requestedTtsProvider', 80)
    const requestedVoiceId = requireOptionalString(allowed.requestedVoiceId, 'requestedVoiceId', 120)
    if (!isPlainObject(allowed.sourceVideo)) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_SOURCE_INVALID', 'sourceVideo 必须是包含 assetId 与许可授权的对象', 422)
    }
    const rawSource = allowed.sourceVideo
    const sourceAssetId = requireNonEmptyString(rawSource.assetId, 'sourceVideo.assetId', 200)
    if (!isPlainObject(allowed.transcript)) {
      if (allowed.transcript !== undefined && allowed.transcript !== null) {
        throw new OpenMontageApiError('LOCALIZATION_DUB_TRANSCRIPT_INVALID', 'transcript 必须是包含 assetId 或 text 的对象', 422)
      }
    }
    const rawTranscript = isPlainObject(allowed.transcript) ? allowed.transcript : {}
    const transcriptAssetId = typeof rawTranscript.assetId === 'string' ? rawTranscript.assetId.trim() : ''
    const transcriptText = typeof rawTranscript.text === 'string' ? rawTranscript.text : ''
    const transcriptMode = typeof rawTranscript.mode === 'string' ? rawTranscript.mode.trim() : ''
    if (!this.localizationDub) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_SERVICE_UNAVAILABLE', '未配置视频翻译渲染服务', 503)
    }
    if (!this.pipeline) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_SERVICE_UNAVAILABLE', '流水线 manifest 服务不可用，无法读取真实 localization-dub manifest', 503)
    }
    if (!this.assets) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_SERVICE_UNAVAILABLE', '素材库服务不可用，无法读取源视频与转录文件', 503)
    }
    const { manifest: manifestInput, loaded: loadedManifest } = this.loadLocalizationDubManifest()
    const capabilities = await this.localizationDub.getCapabilities({
      requestedTranslationBackendId: requestedTranslationBackendId || undefined,
    })
    const availability = buildLocalizationDubTemplateAvailability({
      manifest: manifestInput,
      manifestError: null,
      capabilities,
    })
    if (!availability.available) {
      throw new OpenMontageApiError(
        'LOCALIZATION_DUB_TEMPLATE_UNAVAILABLE',
        `模板 localization-dub 当前不可用：${availability.disabledReasons.join('；')}`,
        422,
        { disabledReasons: availability.disabledReasons },
      )
    }
    const rawBudget = isPlainObject(allowed.budget) ? allowed.budget : undefined
    return this.runIdempotentAsync('project.localization.dub.import', key, {
      pipeline,
      title: titleInput ?? null,
      brief: brief || null,
      playbook: playbook || null,
      notes: notes || null,
      targetLanguage,
      sourceLanguage: sourceLanguage || null,
      requestedProvider: requestedProvider || null,
      requestedTranslationBackendId: requestedTranslationBackendId || null,
      requestedTtsProvider: requestedTtsProvider || null,
      requestedVoiceId: requestedVoiceId || null,
      sourceVideo: allowed.sourceVideo,
      consent: consentField ?? null,
      transcript: allowed.transcript ?? null,
      budget: allowed.budget ?? null,
      retentionPolicy,
      newVersion,
      settings: {
        sourceAssetIds: allowed.sourceAssetIds ?? null,
      },
    }, undefined, async () => {
      let probedSource: Awaited<ReturnType<LocalizationDubRenderer['probeSource']>>
      try {
        probedSource = await this.localizationDub!.probeSource(sourceAssetId)
      } catch (cause) {
        throw this.mapLocalizationDubError(cause)
      }
      let transcriptSource: ClipTranscriptSourceInput | null = null
      try {
        if (transcriptText.trim()) {
          const trimmed = transcriptText.trimStart()
          const origin: OpenMontageClipTranscriptOrigin = /^WEBVTT\b/i.test(trimmed)
            ? 'provided_vtt'
            : /^\[\s*\d/.test(trimmed)
              ? 'provided_timed'
              : 'provided_srt'
          transcriptSource = {
            originHint: origin,
            sourceName: '用户粘贴时间码转录',
            sourceAssetId: null,
            sourceSha256: createHash('sha256').update(transcriptText, 'utf8').digest('hex'),
            text: transcriptText,
          }
        } else if (transcriptAssetId) {
          transcriptSource = this.localizationDub!.readTranscriptAsset(transcriptAssetId)
        } else if (transcriptMode !== 'none') {
          transcriptSource = await this.localizationDub!.extractEmbeddedSubtitle(sourceAssetId)
        }
      } catch (cause) {
        throw this.mapLocalizationDubError(cause)
      }
      if (!transcriptSource) {
        throw new OpenMontageApiError(
          'LOCALIZATION_DUB_TRANSCRIPT_REQUIRED',
          '需要提供带时间码的转录文本/SRT/VTT 文件，或源视频内嵌字幕；本机未配置离线 ASR，不虚构说话内容',
          422,
        )
      }
      let parsedTranscript: ReturnType<typeof parseClipTranscript>
      try {
        parsedTranscript = parseClipTranscript({
          ...transcriptSource,
          sourceDurationSec: probedSource.probe.durationSec,
        })
      } catch (cause) {
        if (cause instanceof ClipPipelineError) {
          const code = cause.code === 'CLIP_PIPELINE_TRANSCRIPT_REQUIRED'
            ? 'LOCALIZATION_DUB_TRANSCRIPT_REQUIRED'
            : 'LOCALIZATION_DUB_TRANSCRIPT_INVALID'
          throw new OpenMontageApiError(code, cause.message, 422, cause.details)
        }
        throw cause
      }
      let translation: Awaited<ReturnType<LocalizationDubRenderer['translate']>>
      try {
        preflightLocalizationDubImport({
          targetLanguage,
          sourceLanguage,
          requestedProvider: requestedProvider || undefined,
          requestedTtsProvider: requestedTtsProvider || undefined,
          requestedVoiceId: requestedVoiceId || undefined,
          manifest: manifestInput,
          sourceVideo: {
            assetId: sourceAssetId,
            license: typeof rawSource.license === 'string' ? rawSource.license : '',
            licenseUrl: typeof rawSource.licenseUrl === 'string' ? rawSource.licenseUrl : undefined,
            author: typeof rawSource.author === 'string' ? rawSource.author : undefined,
            usageNotes: typeof rawSource.usageNotes === 'string' ? rawSource.usageNotes : undefined,
            sourceKind: typeof rawSource.sourceKind === 'string' ? rawSource.sourceKind : undefined,
            probe: probedSource.probe,
            resolved: probedSource.resolved,
          },
          transcript: parsedTranscript,
          consent: isPlainObject(consentField) ? consentField as OpenMontageDubConsentInput : {},
          budget: rawBudget
            ? {
                currency: typeof rawBudget.currency === 'string' ? rawBudget.currency : undefined,
                capMinor: rawBudget.capMinor === undefined ? undefined : Number(rawBudget.capMinor),
              }
            : undefined,
          capabilities,
        })
      } catch (cause) {
        throw this.mapLocalizationDubError(cause)
      }
      try {
        translation = await this.localizationDub!.translate({
          transcript: parsedTranscript,
          sourceLanguage: sourceLanguage || 'auto',
          targetLanguage,
          requestedTranslationBackendId: requestedTranslationBackendId || undefined,
        })
      } catch (cause) {
        throw this.mapLocalizationDubError(cause)
      }
      let bundle: ReturnType<typeof buildLocalizationDubImport>
      try {
        const rawConsent = isPlainObject(consentField)
          ? consentField as OpenMontageDubConsentInput
          : {}
        bundle = buildLocalizationDubImport({
          title: titleInput,
          brief: brief || undefined,
          playbook: playbook || undefined,
          targetLanguage,
          sourceLanguage: sourceLanguage || undefined,
          requestedProvider: requestedProvider || undefined,
          requestedTtsProvider: requestedTtsProvider || undefined,
          requestedVoiceId: requestedVoiceId || undefined,
          notes: notes || undefined,
          manifest: manifestInput,
          sourceVideo: {
            assetId: sourceAssetId,
            license: typeof rawSource.license === 'string' ? rawSource.license : '',
            licenseUrl: typeof rawSource.licenseUrl === 'string' ? rawSource.licenseUrl : undefined,
            author: typeof rawSource.author === 'string' ? rawSource.author : undefined,
            usageNotes: typeof rawSource.usageNotes === 'string' ? rawSource.usageNotes : undefined,
            sourceKind: typeof rawSource.sourceKind === 'string' ? rawSource.sourceKind : undefined,
            probe: probedSource.probe,
            resolved: probedSource.resolved,
          },
          transcriptSource,
          translation,
          consent: rawConsent,
          budget: rawBudget
            ? {
                currency: typeof rawBudget.currency === 'string' ? rawBudget.currency : undefined,
                capMinor: rawBudget.capMinor === undefined ? undefined : Number(rawBudget.capMinor),
              }
            : undefined,
          capabilities,
        })
      } catch (cause) {
        throw this.mapLocalizationDubError(cause)
      }
      const extraction = bundle.extraction
      let source: ReturnType<typeof normalizeProjectImportSource>
      try {
        source = normalizeProjectImportSource(bundle.source)
      } catch (cause) {
        if (cause instanceof ProjectImportError) {
          throw new OpenMontageApiError('LOCALIZATION_DUB_INVALID', `视频翻译来源快照校验失败：${cause.message}`, 422)
        }
        throw cause
      }
      const defaultTitle = extraction.projectTitle.slice(0, 200) || OPENMONTAGE_LOCALIZATION_DUB_LABEL
      const title = (redactSensitiveText(titleInput ?? defaultTitle).text.trim().slice(0, 200)) || OPENMONTAGE_LOCALIZATION_DUB_LABEL
      const estimated = Math.max(1, Math.min(3600, Math.ceil(extraction.alignmentPlan.totalDurationSec)))
      const defaults: JsonObject = {
        topic: `${title} 视频翻译与配音`.slice(0, 4000),
        language: extraction.targetLanguage,
        durationSec: estimated,
        aspectRatio: extraction.aspectRatio,
        fps: extraction.fps,
        budget: { currency: extraction.budget.currency, capMinor: extraction.budget.capMinor, requirePaidApproval: true },
      }
      const settings = {
        ...defaults,
        ...this.buildSettingsPatch(allowed, defaults),
      }
      this.validateSourceAssets(settings.sourceAssetIds)
      const conflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
      if (conflict) throw conflict
      const projectId = randomUUID()
      let workspaceInitialized = false
      if (this.workspace) {
        try {
          await this.workspace.syncProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            manifestVersion: loadedManifest.view.version,
            revision: 1,
            settings,
          })
          workspaceInitialized = true
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      let createdProject: VideoProjectRecord
      let importRecord: VideoProjectImportRecord
      try {
        const committed = this.repo.runInTransaction(() => {
          const txConflict = this.importVersionConflictError(source, newVersion, this.repo.findLatestProjectImport(source.type, source.id, source.revision))
          if (txConflict) throw txConflict
          const snapshot = this.repo.ensureImportSnapshot({
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            snapshotHash: source.snapshotHash,
            title: source.title,
            text: source.text,
            assets: source.assets,
            license: source.license,
            sourceStatus: source.status,
            capturedAt: source.capturedAt,
          })
          const project = this.repo.createProject({
            id: projectId,
            title,
            pipeline,
            engineCommit: this.currentEngineCommit(),
            manifestHash: loadedManifest.manifestHash,
            agentKind: 'harness-headless',
            status: 'draft',
            sourceType: source.type,
            sourceId: source.id,
            sourceRevision: source.revision,
            settings,
          })
          const link = this.repo.createProjectImportLink({
            projectId: project.id,
            snapshotId: snapshot.id,
            retentionPolicy,
          })
          this.repo.saveProjectLocalizationDubImport({
            projectId: project.id,
            pipeline: extraction.pipeline,
            sourceKey: source.id,
            sourceHash: computeLocalizationDubSourceHash(extraction),
            extraction,
          })
          this.repo.appendEvent({
            projectId: project.id,
            eventType: 'project.created',
            payload: {
              title: project.title,
              pipeline: project.pipeline,
              manifestHash: project.manifestHash,
              revision: project.revision,
              workspaceInitialized,
              import: {
                snapshotId: snapshot.id,
                sourceType: source.type,
                sourceId: source.id,
                sourceRevision: source.revision,
                snapshotHash: source.snapshotHash,
                importVersion: link.importVersion,
                retentionPolicy,
                snapshotRetained: true,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
              localizationDubExtraction: {
                template: extraction.pipeline,
                manifestName: extraction.manifest.name,
                manifestVersion: extraction.manifest.version,
                manifestHash: extraction.manifest.manifestHash,
                playbook: extraction.playbook,
                sourceLanguage: extraction.sourceLanguage,
                targetLanguage: extraction.targetLanguage,
                sourceDurationSec: extraction.sourceVideo.probe.durationSec,
                transcriptOrigin: extraction.transcript.origin,
                transcriptSegmentCount: extraction.transcript.segmentCount,
                translationBackendKind: extraction.translation.backend.backendKind,
                translationBackendModel: extraction.translation.backend.model,
                translationCallCount: extraction.translation.callCount,
                ttsProviderId: extraction.provider.ttsProviderId,
                ttsVoiceId: extraction.provider.ttsVoiceId,
                lipSyncMode: extraction.provider.lipSync.mode,
                budgetCapMinor: extraction.budget.capMinor,
                estimatedCostMinor: 0,
                redactionCount: extraction.redactionCount,
                disabledTools: extraction.provider.tools.filter((tool) => !tool.available).map((tool) => tool.name),
                manualReviewRequired: true,
                paidCalls: false,
                remoteCalls: 0,
                networkUsed: false,
              },
            },
          })
          return { project, link }
        })
        createdProject = committed.project
        importRecord = committed.link
      } catch (cause) {
        if (workspaceInitialized && this.workspace) {
          try {
            this.workspace.discardNewProject(projectId)
          } catch {
            // best effort
          }
        }
        throw cause
      }
      const importSummary = buildProjectImportSummary(
        importRecord,
        (linkedAssetId) => this.repo.assetReferenceAvailability(linkedAssetId),
      )
      return {
        status: 201,
        projectId: createdProject.id,
        response: {
          project: sanitizeForOutput(createdProject),
          snapshot: buildOpenMontageSnapshot(this.repo, createdProject.id),
          import: importSummary,
          extraction: redactImportStrings(extraction) as unknown as JsonObject,
          paidCalls: false,
          remoteCalls: 0,
          networkUsed: false,
        },
      }
    })
  }

  async getLocalizationDubImport(projectId: string): Promise<OpenMontageApiResult> {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== OPENMONTAGE_LOCALIZATION_DUB_SOURCE_TYPE) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从视频翻译与配音流水线导入的，没有翻译提取记录')
    }
    const dubRecord = this.repo.getProjectLocalizationDubImport(project.id)
    if (!dubRecord) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_IMPORT_NOT_FOUND', '该项目缺少源视频、转录、译文、对齐计划与授权许可提取记录')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    const renderRecord = this.repo.getProjectLocalizationDubRender(project.id)
    const renderOptions = this.localizationDub
      ? await this.localizationDub.getRenderOptions(dubRecord.extraction)
      : {
          rendererAvailable: false,
          rendererReason: '视频翻译渲染服务未配置',
          ffmpegStageNote: '视频翻译渲染服务未配置',
          reviewRequired: true as const,
          lipSyncAvailable: false as const,
        }
    return {
      status: 200,
      response: redactImportStrings({
        ...detail,
        extraction: dubRecord.extraction,
        render: renderRecord?.state ?? null,
        renderOptions,
      }) as unknown as JsonObject,
    }
  }

  async renderLocalizationDub(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, LOCALIZATION_DUB_RENDER_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (allowed.approvePlan !== true) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_PLAN_NOT_APPROVED', '需要先核对源视频、转录、译文、对齐计划、字幕、授权、许可与预算并显式确认渲染（approvePlan: true）')
    }
    if (allowed.translationReviewConfirmed !== true) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_REVIEW_REQUIRED', '渲染前需要人工复核逐段译文语义与误差并显式确认（translationReviewConfirmed: true）')
    }
    if (allowed.timingReviewConfirmed !== true) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_REVIEW_REQUIRED', '渲染前需要人工复核原视频时序对齐并显式确认（timingReviewConfirmed: true）')
    }
    if (allowed.pronunciationReviewConfirmed !== true) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_REVIEW_REQUIRED', '渲染前需要人工复核目标语发音与听感并显式确认（pronunciationReviewConfirmed: true）')
    }
    const project = this.requireLocalizationDubProject(projectId, '渲染视频翻译配音')
    if (!this.localizationDub) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_SERVICE_UNAVAILABLE', '未配置视频翻译渲染服务', 503)
    }
    const dubRecord = this.repo.getProjectLocalizationDubImport(project.id)
    if (!dubRecord) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_IMPORT_NOT_FOUND', '该项目缺少源视频、转录、译文、对齐计划与授权许可提取记录')
    }
    const planHash = this.localizationDub.computePlanHash(dubRecord.extraction)
    return this.runIdempotentAsync('project.localization.dub.render', key, {
      projectId,
      planHash,
      approvePlan: true,
      translationReviewConfirmed: true,
      timingReviewConfirmed: true,
      pronunciationReviewConfirmed: true,
    }, projectId, async () => {
      try {
        const render = await this.localizationDub!.render({
          projectId,
          extraction: dubRecord.extraction,
          approved: true,
          translationReviewConfirmed: true,
          timingReviewConfirmed: true,
          pronunciationReviewConfirmed: true,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'localization.dub.rendered',
          payload: {
            status: render.status,
            pipeline: render.pipeline,
            planHash: render.planHash,
            outputPath: render.output?.path ?? null,
            originalPath: render.output?.originalPath ?? null,
            durationSeconds: render.output?.durationSeconds ?? null,
            width: render.output?.width ?? null,
            height: render.output?.height ?? null,
            fps: render.output?.fps ?? null,
            segmentCount: render.output?.segmentCount ?? null,
            sourceLanguage: render.output?.sourceLanguage ?? null,
            targetLanguage: render.output?.targetLanguage ?? null,
            translationBackendKind: render.output?.translationBackend.backendKind ?? null,
            translationBackendModel: render.output?.translationBackend.model ?? null,
            ttsProviderId: render.output?.ttsProviderId ?? null,
            ttsVoiceId: render.output?.ttsVoiceId ?? null,
            subtitleEventCount: render.output?.subtitleEventCount ?? null,
            subtitleLineCount: render.output?.subtitleLineCount ?? null,
            targetSubtitleSrtPath: render.output?.targetSubtitleSrtPath ?? null,
            originalSubtitleSrtPath: render.output?.originalSubtitleSrtPath ?? null,
            subtitlePath: render.output?.subtitlePath ?? null,
            planPath: render.output?.planPath ?? null,
            licensesPath: render.output?.licensesPath ?? null,
            consentPath: render.output?.consentPath ?? null,
            budgetPath: render.output?.budgetPath ?? null,
            sourcesPath: render.output?.sourcesPath ?? null,
            translationReviewConfirmed: render.translationReviewConfirmed,
            timingReviewConfirmed: render.timingReviewConfirmed,
            pronunciationReviewConfirmed: render.pronunciationReviewConfirmed,
            budgetCostMinor: 0,
            voiceCloned: false,
            providerLipSyncUsed: false,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        })
        return {
          status: 200,
          projectId,
          response: {
            projectId,
            render: redactImportStrings(render) as unknown as JsonObject,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
          },
        }
      } catch (cause) {
        throw this.mapLocalizationDubError(cause)
      }
    })
  }

  getLocalizationDubMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean; track?: string | null } = {},
  ) {
    this.requireProject(projectId)
    if (!this.localizationDub) {
      throw new OpenMontageApiError('LOCALIZATION_DUB_SERVICE_UNAVAILABLE', '未配置视频翻译渲染服务', 503)
    }
    try {
      return this.localizationDub.getMedia(projectId, options)
    } catch (cause) {
      throw this.mapLocalizationDubError(cause)
    }
  }

  private requireLocalizationDubProject(projectId: string, actionLabel: string): VideoProjectRecord {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
    if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许${actionLabel}`)
    }
    const record = this.repo.getProjectImport(project.id)
    if (!record || record.snapshot.sourceType !== OPENMONTAGE_LOCALIZATION_DUB_SOURCE_TYPE) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', `该项目不是从视频翻译与配音流水线导入的，无法${actionLabel}`)
    }
    return project
  }

  private mapLocalizationDubError(cause: unknown): unknown {
    if (cause instanceof LocalizationDubError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    if (cause instanceof ClipPipelineError) {
      return new OpenMontageApiError('LOCALIZATION_DUB_TRANSCRIPT_INVALID', cause.message, 422, cause.details)
    }
    return cause
  }

  getProjectImport(projectId: string): OpenMontageApiResult {
    const project = this.requireProject(projectId)
    const record = this.repo.getProjectImport(project.id)
    if (!record) {
      throw new OpenMontageApiError('PROJECT_IMPORT_NOT_FOUND', '该项目不是从其他工坊作品导入的，没有导入快照')
    }
    const detail = buildProjectImportDetail(
      record,
      (assetId) => this.repo.assetReferenceAvailability(assetId),
    )
    return {
      status: 200,
      response: redactImportStrings(detail) as unknown as JsonObject,
    }
  }

  syncImportSourceStatus(body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, IMPORT_SOURCE_STATUS_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!isImportSourceType(allowed.sourceType)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'sourceType 不是支持的来源工坊类型')
    }
    const sourceType = allowed.sourceType
    const sourceId = requireNonEmptyString(allowed.sourceId, 'sourceId', 200)
    let sourceRevision: number | null = null
    if (allowed.sourceRevision !== undefined && allowed.sourceRevision !== null) {
      if (
        typeof allowed.sourceRevision !== 'number'
        || !Number.isSafeInteger(allowed.sourceRevision)
        || allowed.sourceRevision < 0
      ) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'sourceRevision 必须是非负整数')
      }
      sourceRevision = allowed.sourceRevision
    }
    let status: OpenMontageImportSourceStatus
    if (allowed.status === undefined || allowed.status === null) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'status 必须为 available 或 deleted')
    }
    try {
      status = normalizeImportSourceStatus(allowed.status, 'status')
    } catch (cause) {
      if (cause instanceof ProjectImportError) {
        throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422)
      }
      throw cause
    }
    const requestPayload = { sourceType, sourceId, sourceRevision, status }
    return this.runIdempotent('project.import.source-status', key, requestPayload, undefined, () => {
      const updated = this.repo.setImportSourceStatus(sourceType, sourceId, sourceRevision, status)
      return {
        status: 200,
        response: {
          updated,
          sourceType,
          sourceId,
          sourceRevision,
          status,
          snapshotsRetained: true,
          ...(updated === 0 ? { matched: false } : {}),
          paidCalls: false,
        },
      }
    })
  }

  private importVersionConflictError(
    source: { type: OpenMontageImportSourceType; id: string; revision: number },
    newVersion: boolean,
    existing: ReturnType<VideoProjectRepository['findLatestProjectImport']>,
  ): OpenMontageApiError | null {
    if (!existing || newVersion) return null
    return new OpenMontageApiError(
      'IMPORT_VERSION_EXISTS',
      '同一来源作品版本已导入；如需显式创建新版本请设置 newVersion: true，或更新 source.revision',
      409,
      {
        existingProjectId: existing.projectId,
        existingImportVersion: existing.importVersion,
        sourceType: source.type,
        sourceId: source.id,
        sourceRevision: source.revision,
      },
    )
  }

  async updateProject(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, UPDATE_KEYS, 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    const nestedSettings = allowed.settings === undefined
      ? {}
      : assertAllowedObject(allowed.settings, SETTINGS_KEYS, 'settings')
    const merged = { ...nestedSettings }
    for (const field of SETTINGS_KEYS) {
      if (allowed[field] !== undefined) merged[field] = allowed[field]
    }
    const hasTitle = allowed.title !== undefined
    if (!hasTitle && Object.keys(merged).length === 0) {
      throw new OpenMontageApiError('VALIDATION_ERROR', '没有可修改的字段')
    }
    const title = hasTitle ? requireNonEmptyString(allowed.title, 'title', 200) : undefined
    const settingsPatch = this.buildSettingsPatch(merged, {})
    if (settingsPatch.sourceAssetIds !== undefined) this.validateSourceAssets(settingsPatch.sourceAssetIds)
    const requestPayload = {
      projectId,
      expectedRevision,
      title,
      settingsPatch,
    }
    return this.runIdempotentAsync('project.update', key, requestPayload, projectId, async () => {
      const current = this.requireProject(projectId)
      if (current.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (!EDITABLE_PROJECT_STATUSES.includes(current.status)) {
        throw new OpenMontageApiError('PROJECT_LOCKED', `项目状态 ${current.status} 不允许修改设置`)
      }
      if (current.revision !== expectedRevision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${current.revision}`)
      }
      const nextSettings = { ...current.settings, ...settingsPatch }
      assertNoSecretKeys(nextSettings, 'settings')
      if (this.workspace) {
        let manifestVersion: string | null = null
        if (this.pipeline) {
          try {
            manifestVersion = this.pipeline.loadManifest(current.pipeline).view.version
          } catch {
            manifestVersion = null
          }
        }
        try {
          await this.workspace.syncProject({
            id: current.id,
            title: title ?? current.title,
            pipeline: current.pipeline,
            engineCommit: current.engineCommit,
            manifestHash: current.manifestHash,
            manifestVersion,
            revision: expectedRevision + 1,
            settings: nextSettings,
          })
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      const updated = this.repo.runInTransaction(() => {
        const invalidatedStages = current.status === 'awaiting_approval'
          ? this.repo.listStages(projectId).filter((stage) => stage.status === 'awaiting_approval')
          : []
        for (const stage of invalidatedStages) {
          this.repo.transitionStage({
            projectId,
            stageKey: stage.stageKey,
            stageRevision: stage.stageRevision,
            status: 'stale',
            fromStatus: 'awaiting_approval',
          })
        }
        const next = this.repo.updateProject(projectId, expectedRevision, {
          ...(title !== undefined ? { title } : {}),
          ...(current.status === 'awaiting_approval' ? { status: 'draft' } : {}),
          settings: nextSettings,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'project.updated',
          payload: {
            revision: next.revision,
            changedFields: [
              ...(title !== undefined ? ['title'] : []),
              ...Object.keys(settingsPatch),
            ],
            ...(invalidatedStages.length > 0
              ? { invalidatedApprovalStages: invalidatedStages.map((stage) => stage.stageKey) }
              : {}),
          },
        })
        return next
      })
      return {
        status: 200,
        projectId,
        response: {
          project: sanitizeForOutput(updated),
          snapshot: buildOpenMontageSnapshot(this.repo, projectId),
        },
      }
    })
  }

  deleteProject(projectId: string, body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, new Set(['clientRequestId', 'expectedRevision', 'confirm', 'mode']), 'body')
    const key = requireClientRequestId(clientRequestId)
    if (allowed.confirm !== true) {
      throw new OpenMontageApiError('VALIDATION_ERROR', '删除或归档项目需要显式确认（confirm: true）')
    }
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    const mode = allowed.mode === undefined ? 'archive' : allowed.mode
    if (mode !== 'archive' && mode !== 'delete') {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'mode 必须为 archive 或 delete')
    }
    const requestPayload = { projectId, expectedRevision, confirm: true, mode }
    return this.runIdempotent('project.delete', key, requestPayload, undefined, () => {
      const current = this.requireProject(projectId)
      if (expectedRevision !== current.revision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${current.revision}`)
      }
      if (LOCKED_PROJECT_STATUSES.includes(current.status)) {
        throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${current.status} 正在运行，不能归档或删除`)
      }
      if (this.repo.getActiveRun(projectId)) {
        throw new OpenMontageApiError('INVALID_STATE', '项目存在活跃运行，不能归档或删除')
      }
      if (this.findActiveStageTask(projectId)) {
        throw new OpenMontageApiError('INVALID_STATE', '项目存在排队或暂停的任务，不能归档或删除')
      }
      if (mode === 'archive') {
        const archived = this.repo.archiveProject(projectId, expectedRevision)
        return {
          status: 200,
          projectId,
          response: {
            mode: 'archive',
            project: sanitizeForOutput(archived),
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      }
      let workspaceRemoved = false
      if (this.workspace) {
        try {
          workspaceRemoved = this.workspace.deleteProjectWorkspace(projectId)
        } catch (cause) {
          throw this.mapWorkspaceError(cause)
        }
      }
      const deleted = this.repo.deleteProject(projectId, expectedRevision)
      if (!deleted) throw new OpenMontageApiError('PROJECT_NOT_FOUND', '视频项目不存在')
      return {
        status: 200,
        projectId: null,
        response: {
          deleted: true,
          mode: 'delete',
          projectId,
          workspaceRemoved,
        },
      }
    })
  }

  async runProject(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'expectedRevision',
      'stageKey',
      'stageRevision',
      'priority',
      'maxAttempts',
    ]), 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    const requestedStageKey = allowed.stageKey === undefined
      ? undefined
      : requireNonEmptyString(allowed.stageKey, 'stageKey', 100)
    const requestedStageRevision = allowed.stageRevision === undefined
      ? undefined
      : requirePositiveInteger(allowed.stageRevision, 'stageRevision')
    const priority = allowed.priority === undefined ? undefined : requirePriority(allowed.priority)
    const maxAttempts = allowed.maxAttempts === undefined ? undefined : requirePositiveInteger(allowed.maxAttempts, 'maxAttempts')
    const requestPayload = {
      projectId,
      expectedRevision,
      stageKey: requestedStageKey ?? null,
      stageRevision: requestedStageRevision ?? null,
      priority: priority ?? null,
      maxAttempts: maxAttempts ?? null,
    }
    return this.runIdempotentAsync('project.run', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(project, '运行项目')
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (project.revision !== expectedRevision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${project.revision}`)
      }
      if (project.status === 'awaiting_approval') {
        throw new OpenMontageApiError('APPROVAL_REQUIRED', '当前阶段等待人工审批，批准后才能继续执行')
      }
      if (project.status === 'succeeded') {
        throw new OpenMontageApiError('INVALID_STATE', '项目已完成，不能继续执行')
      }
      if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
        const idleQueued = project.status === 'queued'
          && !this.findActiveStageTask(projectId)
          && !this.repo.getActiveRun(projectId)
        if (!idleQueued) {
          throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 已在运行`)
        }
      }
      this.assertCostProtectionAllows(project)
      const stage = requestedStageKey
        ? this.requireStage(projectId, requestedStageKey, requestedStageRevision ?? 1)
        : this.pickLegalStage(projectId, project.currentStage)
      if (this.proposal) {
        try {
          await this.proposal.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapProposalError(cause)
        }
      }
      if (this.script) {
        try {
          await this.script.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapScriptError(cause)
        }
      }
      if (this.scenePlan) {
        try {
          await this.scenePlan.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapScenePlanError(cause)
        }
      }
      if (this.assetService) {
        try {
          await this.assetService.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapAssetError(cause)
        }
      }
      if (this.editService) {
        try {
          await this.editService.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapEditError(cause)
        }
      }
      if (this.composeService) {
        try {
          await this.composeService.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapComposeError(cause)
        }
      }
      await this.requireExecutionPreflight(project.pipeline, stage.stageKey)
      const result = this.stageQueue.enqueueStage({
        projectId,
        stageKey: stage.stageKey,
        stageRevision: stage.stageRevision,
        clientRequestId: key,
        ...(priority !== undefined ? { priority } : {}),
        ...(maxAttempts !== undefined ? { maxAttempts } : {}),
      })
      return {
        status: 202,
        projectId,
        response: {
          taskId: result.task.id,
          taskDuplicate: result.duplicate,
          projectId,
          stageKey: stage.stageKey,
          stageRevision: stage.stageRevision,
          snapshot: buildOpenMontageSnapshot(this.repo, projectId),
        },
      }
    })
  }

  async reconcileProjectCost(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'expectedRevision',
      'operationId',
      'actualMinor',
      'remoteJobId',
      'note',
    ]), 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    const operationId = requireNonEmptyString(allowed.operationId, 'operationId', 500)
    if (typeof allowed.actualMinor !== 'number' || !Number.isInteger(allowed.actualMinor) || allowed.actualMinor < 0) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'actualMinor 必须是非负整数最小货币单位')
    }
    const actualMinor = allowed.actualMinor
    const remoteJobId = allowed.remoteJobId === undefined || allowed.remoteJobId === null
      ? undefined
      : requireNonEmptyString(allowed.remoteJobId, 'remoteJobId', 256)
    const note = requireOptionalString(allowed.note, 'note', 1000)
    const requestPayload = {
      projectId,
      expectedRevision,
      operationId,
      actualMinor,
      remoteJobId: remoteJobId ?? null,
      note,
    }
    return this.runIdempotentAsync('project.cost.reconcile', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (project.revision !== expectedRevision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${project.revision}`)
      }
      const cost = this.repo.getCostByOperationId(operationId)
      if (!cost || cost.projectId !== projectId) {
        throw new OpenMontageApiError('COST_NOT_FOUND', '费用记录不存在或不属于当前项目', 404, { operationId })
      }
      if (cost.status !== 'unknown' && cost.status !== 'submitted') {
        throw new OpenMontageApiError(
          'INVALID_STATE',
          `费用记录状态为 ${cost.status}，仅 unknown 或 submitted 状态可人工对账`,
          409,
          { operationId, status: cost.status },
        )
      }
      let settled
      try {
        settled = this.repo.settleCost(operationId, {
          status: 'reconciled',
          actualMinor,
          ...(remoteJobId !== undefined ? { remoteJobId } : {}),
        })
      } catch (cause) {
        if (cause instanceof VideoProjectRepositoryError) {
          throw new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), { operationId })
        }
        throw cause
      }
      const latest = this.repo.runInTransaction(() => {
        const remaining = this.repo.listCosts(projectId)
          .filter((item) => item.status === 'unknown' || item.status === 'submitted')
        let latestProject = this.repo.getProject(projectId) ?? project
        if (remaining.length === 0 && latestProject.status === 'needs_reconciliation') {
          latestProject = this.repo.updateProject(projectId, latestProject.revision, { status: 'paused' })
        }
        this.repo.appendEvent({
          projectId,
          eventType: 'project.cost_reconciled',
          payload: {
            costId: settled.id,
            operationId,
            actualMinor,
            remoteJobId: settled.remoteJobId,
            note: note || null,
            remainingUnreconciled: remaining.length,
            projectStatus: latestProject.status,
            projectRevision: latestProject.revision,
          },
        })
        return { remaining, project: latestProject }
      })
      return {
        status: 200,
        projectId,
        response: {
          reconciled: true,
          operationId,
          cost: sanitizeForOutput(settled),
          remainingUnreconciled: latest.remaining.length,
          projectStatus: latest.project.status,
          snapshot: buildOpenMontageSnapshot(this.repo, projectId),
        },
      }
    })
  }

  async approveProject(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'expectedRevision',
      'stageKey',
      'stageRevision',
      'comment',
      'actor',
      'artifactHash',
      'budgetHash',
      'renderRuntime',
    ]), 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    const stageKey = requireNonEmptyString(allowed.stageKey, 'stageKey', 100)
    const stageRevision = requirePositiveInteger(allowed.stageRevision ?? 1, 'stageRevision')
    const comment = allowed.comment === undefined ? '' : requireOptionalString(allowed.comment, 'comment', 2000)
    const actor = allowed.actor === undefined ? 'local-user' : requireNonEmptyString(allowed.actor, 'actor', 100)
    const renderRuntime = allowed.renderRuntime === undefined
      ? undefined
      : requireNonEmptyString(allowed.renderRuntime, 'renderRuntime', 50)
    const requestPayload = {
      projectId,
      expectedRevision,
      stageKey,
      stageRevision,
      comment,
      actor,
      artifactHash: allowed.artifactHash ?? null,
      budgetHash: allowed.budgetHash ?? null,
      renderRuntime: renderRuntime ?? null,
    }
    return this.runIdempotentAsync('project.approve', key, requestPayload, projectId, async () => {
      const approvalProject = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(approvalProject, '审批项目')
      if (!approvalProject.archivedAt) this.assertCostProtectionAllows(approvalProject)
      if (this.script && stageKey === 'script' && this.isScriptStageManaged(projectId)) {
        try {
          const result = await this.script.finalizeApproval({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(result.approval),
              artifact: sanitizeForOutput(result.artifact),
              artifactId: result.artifact.id,
              script: sanitizeForOutput(result.script),
              scriptRevision: result.scriptRevision,
              reviewedArtifactHash: result.reviewedArtifactHash,
              approvedArtifactHash: result.approvedArtifactHash,
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapScriptError(cause)
        }
      }
      if (this.scenePlan && stageKey === 'scene_plan' && this.isScenePlanStageManaged(projectId)) {
        try {
          const result = await this.scenePlan.finalizeApproval({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(result.approval),
              artifact: sanitizeForOutput(result.artifact),
              artifactId: result.artifact.id,
              scenePlan: sanitizeForOutput(result.scenePlan),
              scenePlanRevision: result.scenePlanRevision,
              reviewedArtifactHash: result.reviewedArtifactHash,
              approvedArtifactHash: result.approvedArtifactHash,
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapScenePlanError(cause)
        }
      }
      if (this.assetService && stageKey === 'assets' && this.isAssetStageManaged(projectId)) {
        try {
          const result = await this.assetService.finalizeApproval({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(result.approval),
              artifact: sanitizeForOutput(result.artifact),
              artifactId: result.artifact.id,
              assetManifest: sanitizeForOutput(result.assetManifest),
              assetManifestRevision: result.assetManifestRevision,
              reviewedArtifactHash: result.reviewedArtifactHash,
              approvedArtifactHash: result.approvedArtifactHash,
              networkUsed: result.networkUsed,
              paidCalls: result.paidCalls,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapAssetError(cause)
        }
      }
      if (this.composeService && stageKey === 'compose' && this.isComposeStageManaged(projectId)) {
        try {
          const result = await this.composeService.finalizeApproval({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(result.approval),
              artifact: sanitizeForOutput(result.artifact),
              artifactId: result.artifact.id,
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapComposeError(cause)
        }
      }
      if (this.editService && stageKey === 'edit' && this.isEditStageManaged(projectId)) {
        try {
          const result = await this.editService.finalizeApproval({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(result.approval),
              artifact: sanitizeForOutput(result.artifact),
              artifactId: result.artifact.id,
              editDecisions: sanitizeForOutput(result.editDecisions),
              editDecisionsRevision: result.editDecisionsRevision,
              reviewedArtifactHash: result.reviewedArtifactHash,
              approvedArtifactHash: result.approvedArtifactHash,
              networkUsed: result.networkUsed,
              paidCalls: result.paidCalls,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapEditError(cause)
        }
      }
      if (this.proposal && stageKey === 'proposal') {
        try {
          const result = await this.proposal.finalizeApprovedProposal({            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
            ...(renderRuntime !== undefined ? { renderRuntime } : {}),
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(result.approval),
              artifact: sanitizeForOutput(result.artifact),
              decisionArtifact: sanitizeForOutput(result.decisionArtifact),
              proposalRevision: result.proposalRevision,
              reviewedArtifactHash: result.reviewedArtifactHash,
              approvedBundleHash: result.approvedBundleHash,
              renderRuntime: result.renderRuntime,
              reservedCosts: sanitizeForOutput(result.reservedCosts),
              unknownPriceCount: result.unknownPriceCount,
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapProposalError(cause)
        }
      }
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (project.revision !== expectedRevision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${project.revision}`)
      }
      if (project.status !== 'awaiting_approval') {
        throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不在等待审批`)
      }
      const stage = this.requireStage(projectId, stageKey, stageRevision)
      if (stage.status !== 'awaiting_approval') {
        throw new OpenMontageApiError('INVALID_STATE', `阶段状态 ${stage.status} 不在等待审批`)
      }
      const artifactHash = this.resolveArtifactHash(projectId, stage, allowed.artifactHash)
      const budgetHash = this.resolveBudgetHash(project, allowed.budgetHash)
      this.assertBudgetAvailable(project)
      const approval = this.repo.recordApproval({
        projectId,
        stageKey,
        stageRevision,
        decision: 'approved',
        actor,
        artifactHash,
        budgetHash,
        comment,
        expectedProjectRevision: expectedRevision,
      })
      return {
        status: 200,
        projectId,
        response: {
          approval: sanitizeForOutput(approval),
          networkUsed: false,
          paidCalls: false,
          snapshot: buildOpenMontageSnapshot(this.repo, projectId),
        },
      }
    })
  }

  async rejectProject(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'expectedRevision',
      'stageKey',
      'stageRevision',
      'comment',
      'reason',
      'actor',
      'artifactHash',
      'budgetHash',
    ]), 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    const stageKey = requireNonEmptyString(allowed.stageKey, 'stageKey', 100)
    const stageRevision = requirePositiveInteger(allowed.stageRevision ?? 1, 'stageRevision')
    const rawComment = allowed.comment ?? allowed.reason
    const comment = requireNonEmptyString(rawComment, 'comment', 2000)
    const actor = allowed.actor === undefined ? 'local-user' : requireNonEmptyString(allowed.actor, 'actor', 100)
    const requestPayload = {
      projectId,
      expectedRevision,
      stageKey,
      stageRevision,
      comment,
      actor,
      artifactHash: allowed.artifactHash ?? null,
      budgetHash: allowed.budgetHash ?? null,
    }
    return this.runIdempotentAsync('project.reject', key, requestPayload, projectId, async () => {
      if (this.script && stageKey === 'script' && this.isScriptStageManaged(projectId)) {
        try {
          const approval = await this.script.rejectScript({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(approval),
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapScriptError(cause)
        }
      }
      if (this.scenePlan && stageKey === 'scene_plan' && this.isScenePlanStageManaged(projectId)) {
        try {
          const approval = await this.scenePlan.rejectPlan({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(approval),
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapScenePlanError(cause)
        }
      }
      if (this.assetService && stageKey === 'assets' && this.isAssetStageManaged(projectId)) {
        try {
          const approval = await this.assetService.rejectAssetManifest({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(approval),
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapAssetError(cause)
        }
      }
      if (this.composeService && stageKey === 'compose' && this.isComposeStageManaged(projectId)) {
        try {
          const approval = await this.composeService.rejectCompose({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(approval),
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapComposeError(cause)
        }
      }
      if (this.editService && stageKey === 'edit' && this.isEditStageManaged(projectId)) {
        try {
          const approval = await this.editService.rejectEditDecisions({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(approval),
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapEditError(cause)
        }
      }
      if (this.proposal && stageKey === 'proposal') {
        try {
          const approval = await this.proposal.rejectProposal({
            projectId,
            stageKey,
            stageRevision,
            expectedProjectRevision: expectedRevision,
            actor,
            comment,
            artifactHash: allowed.artifactHash,
            budgetHash: allowed.budgetHash,
          })
          return {
            status: 200,
            projectId,
            response: {
              approval: sanitizeForOutput(approval),
              networkUsed: false,
              paidCalls: false,
              snapshot: buildOpenMontageSnapshot(this.repo, projectId),
            },
          }
        } catch (cause) {
          throw this.mapProposalError(cause)
        }
      }
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (project.revision !== expectedRevision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${project.revision}`)
      }
      if (project.status !== 'awaiting_approval') {
        throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不在等待审批`)
      }
      const stage = this.requireStage(projectId, stageKey, stageRevision)
      if (stage.status !== 'awaiting_approval') {
        throw new OpenMontageApiError('INVALID_STATE', `阶段状态 ${stage.status} 不在等待审批`)
      }
      const artifactHash = this.resolveArtifactHash(projectId, stage, allowed.artifactHash)
      const budgetHash = this.resolveBudgetHash(project, allowed.budgetHash)
      const approval = this.repo.recordApproval({
        projectId,
        stageKey,
        stageRevision,
        decision: 'rejected',
        actor,
        artifactHash,
        budgetHash,
        comment,
        expectedProjectRevision: expectedRevision,
      })
      return {
        status: 200,
        projectId,
        response: {
          approval: sanitizeForOutput(approval),
          networkUsed: false,
          paidCalls: false,
          snapshot: buildOpenMontageSnapshot(this.repo, projectId),
        },
      }
    })
  }

  pauseProject(projectId: string, body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, new Set(['clientRequestId', 'expectedRevision', 'reason']), 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    const reason = allowed.reason === undefined ? null : requireOptionalString(allowed.reason, 'reason', 500)
    return this.runIdempotent('project.pause', key, { projectId, expectedRevision, reason }, projectId, () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (project.revision !== expectedRevision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${project.revision}`)
      }
      const task = this.findActiveStageTask(projectId)
      if (!task) {
        if (project.status === 'paused') {
          return {
            status: 200,
            projectId,
            response: { requested: true, taskId: null, snapshot: buildOpenMontageSnapshot(this.repo, projectId) },
          }
        }
        if (!['queued', 'running'].includes(project.status)) {
          throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不能暂停`)
        }
        const updated = this.repo.updateProject(projectId, project.revision, { status: 'paused' })
        this.repo.appendEvent({
          projectId,
          eventType: 'project.paused',
          payload: { revision: updated.revision },
        })
        return {
          status: 200,
          projectId,
          response: { requested: true, taskId: null, snapshot: buildOpenMontageSnapshot(this.repo, projectId) },
        }
      }
      if (task.status === 'paused') {
        return {
          status: 200,
          projectId,
          response: { requested: true, taskId: task.id, snapshot: buildOpenMontageSnapshot(this.repo, projectId) },
        }
      }
      if (!['queued', 'running'].includes(task.status)) {
        throw new OpenMontageApiError('INVALID_STATE', `任务状态 ${task.status} 不能暂停`)
      }
      const paused = this.stageQueue.pauseTask(task.id)
      if (!paused) throw new OpenMontageApiError('INVALID_STATE', '暂停请求未被队列接受')
      this.stageQueue.reconcileTask(task.id)
      return {
        status: 200,
        projectId,
        response: { requested: true, taskId: task.id, reason, snapshot: buildOpenMontageSnapshot(this.repo, projectId) },
      }
    })
  }

  async resumeProject(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set(['clientRequestId', 'expectedRevision']), 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    return this.runIdempotentAsync('project.resume', key, { projectId, expectedRevision }, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (project.revision !== expectedRevision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${project.revision}`)
      }
      if (project.status === 'awaiting_approval') {
        throw new OpenMontageApiError('APPROVAL_REQUIRED', '当前阶段等待人工审批，不能直接恢复执行')
      }
      if (['queued', 'running'].includes(project.status)) {
        throw new OpenMontageApiError('ACTIVE_RUN_CONFLICT', `项目状态 ${project.status} 已在运行`)
      }
      if (!['paused', 'needs_reconciliation'].includes(project.status)) {
        throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不能恢复`)
      }
      this.assertCostProtectionAllows(project)
      const pausedStages = this.repo.listStages(projectId).filter((stage) => stage.status === 'paused')
      const activeTask = this.findActiveStageTask(projectId)
      const preflightStageKey = (activeTask ? taskPayloadStageKey(activeTask) : null)
        ?? pausedStages[0]?.stageKey
        ?? project.currentStage
      if (preflightStageKey) {
        if (this.proposal) {
          try {
            await this.proposal.assertStageAllowed(projectId, preflightStageKey)
          } catch (cause) {
            throw this.mapProposalError(cause)
          }
        }
        if (this.script) {
          try {
            await this.script.assertStageAllowed(projectId, preflightStageKey)
          } catch (cause) {
            throw this.mapScriptError(cause)
          }
        }
        if (this.scenePlan) {
          try {
            await this.scenePlan.assertStageAllowed(projectId, preflightStageKey)
          } catch (cause) {
            throw this.mapScenePlanError(cause)
          }
        }
        if (this.assetService) {
          try {
            await this.assetService.assertStageAllowed(projectId, preflightStageKey)
          } catch (cause) {
            throw this.mapAssetError(cause)
          }
        }
        if (this.editService) {
          try {
            await this.editService.assertStageAllowed(projectId, preflightStageKey)
          } catch (cause) {
            throw this.mapEditError(cause)
          }
        }
        if (this.composeService) {
          try {
            await this.composeService.assertStageAllowed(projectId, preflightStageKey)
          } catch (cause) {
            throw this.mapComposeError(cause)
          }
        }
        await this.requireExecutionPreflight(project.pipeline, preflightStageKey)
      }
      this.repo.expireStaleRuns(new Date())
      const activeRun = this.repo.getActiveRun(projectId)
      if (activeRun) {
        throw new OpenMontageApiError('REMOTE_STATUS_UNKNOWN', '存在未过期或状态未对账的活跃运行，暂不能恢复')
      }
      if (activeTask?.status === 'running') {
        throw new OpenMontageApiError('ACTIVE_RUN_CONFLICT', '阶段仍在运行，暂不能恢复')
      }
      if (activeTask?.status === 'paused') {
        if (project.status === 'needs_reconciliation') {
          this.repo.updateProject(projectId, project.revision, { status: 'paused' })
        }
        const changed = this.stageQueue.resumeTask(activeTask.id)
        if (!changed) throw new OpenMontageApiError('INVALID_STATE', '恢复请求未被队列接受')
        this.stageQueue.reconcileTask(activeTask.id)
        return {
          status: 202,
          projectId,
          response: { resumed: true, taskId: activeTask.id, snapshot: buildOpenMontageSnapshot(this.repo, projectId) },
        }
      }
      if (activeTask?.status === 'queued') {
        this.stageQueue.reconcileTask(activeTask.id)
        return {
          status: 202,
          projectId,
          response: { resumed: true, taskId: activeTask.id, snapshot: buildOpenMontageSnapshot(this.repo, projectId) },
        }
      }
      if (pausedStages.length === 0) {
        throw new OpenMontageApiError('INVALID_STATE', '没有可恢复的暂停阶段')
      }
      if (project.status === 'needs_reconciliation') {
        this.repo.updateProject(projectId, project.revision, { status: 'paused' })
      }
      const stage = pausedStages[0]
      const result = this.stageQueue.enqueueStage({
        projectId,
        stageKey: stage.stageKey,
        stageRevision: stage.stageRevision,
      })
      return {
        status: 202,
        projectId,
        response: { resumed: true, taskId: result.task.id, snapshot: buildOpenMontageSnapshot(this.repo, projectId) },
      }
    })
  }

  cancelProject(projectId: string, body: JsonObject, clientRequestId: string): OpenMontageApiResult {
    const allowed = assertAllowedObject(body, new Set(['clientRequestId', 'expectedRevision', 'reason']), 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    const reason = allowed.reason === undefined ? null : requireOptionalString(allowed.reason, 'reason', 500)
    return this.runIdempotent('project.cancel', key, { projectId, expectedRevision, reason }, projectId, () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (project.revision !== expectedRevision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${project.revision}`)
      }
      if (project.status === 'succeeded') {
        throw new OpenMontageApiError('INVALID_STATE', '项目已完成，不能取消')
      }
      const activeTask = this.findActiveStageTask(projectId)
      if (activeTask) {
        const changed = this.stageQueue.cancelTask(activeTask.id)
        if (!changed && activeTask.status !== 'cancelled') {
          throw new OpenMontageApiError('INVALID_STATE', '取消请求未被队列接受')
        }
        this.stageQueue.reconcileTask(activeTask.id)
      }
      const costReconciliation = this.reconcileCancelledCosts(projectId)
      const latestAfterQueue = this.requireProject(projectId)
      if (!activeTask && latestAfterQueue.status !== 'cancelled') {
        if (!['draft', 'queued', 'running', 'paused', 'needs_reconciliation', 'awaiting_approval', 'cancelling', 'failed'].includes(latestAfterQueue.status)) {
          throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${latestAfterQueue.status} 不能取消`)
        }
        this.repo.runInTransaction(() => {
          const updated = this.repo.updateProject(projectId, latestAfterQueue.revision, { status: 'cancelled' })
          this.repo.appendEvent({
            projectId,
            eventType: 'project.cancelled',
            payload: { revision: updated.revision, reason },
          })
        })
      }
      return {
        status: 200,
        projectId,
        response: {
          cancelled: true,
          taskId: activeTask?.id ?? null,
          costReconciliation,
          snapshot: buildOpenMontageSnapshot(this.repo, projectId),
        },
      }
    })
  }

  async retryProject(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'expectedRevision',
      'stageKey',
      'stageRevision',
      'artifactId',
      'priority',
      'maxAttempts',
    ]), 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedRevision = requirePositiveInteger(allowed.expectedRevision, 'expectedRevision')
    const artifactId = allowed.artifactId === undefined
      ? undefined
      : requireNonEmptyString(allowed.artifactId, 'artifactId', 200)
    const requestedStageKey = allowed.stageKey === undefined
      ? undefined
      : requireNonEmptyString(allowed.stageKey, 'stageKey', 100)
    const requestedStageRevision = allowed.stageRevision === undefined
      ? undefined
      : requirePositiveInteger(allowed.stageRevision, 'stageRevision')
    const priority = allowed.priority === undefined ? undefined : requirePriority(allowed.priority)
    const maxAttempts = allowed.maxAttempts === undefined ? undefined : requirePositiveInteger(allowed.maxAttempts, 'maxAttempts')
    const requestPayload = {
      projectId,
      expectedRevision,
      artifactId: artifactId ?? null,
      stageKey: requestedStageKey ?? null,
      stageRevision: requestedStageRevision ?? null,
      priority: priority ?? null,
      maxAttempts: maxAttempts ?? null,
    }
    return this.runIdempotentAsync('project.retry', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (project.revision !== expectedRevision) {
        throw new OpenMontageApiError('REVISION_CONFLICT', `expectedRevision ${expectedRevision} 已过期，当前 revision 为 ${project.revision}`)
      }
      if (project.status === 'awaiting_approval') {
        throw new OpenMontageApiError('APPROVAL_REQUIRED', '等待审批的项目不能直接重试执行')
      }
      this.assertCostProtectionAllows(project)
      let artifact: VideoArtifactRecord | null = null
      let stageKey = requestedStageKey
      let stageRevision = requestedStageRevision
      if (artifactId) {
        artifact = this.repo.getArtifact(artifactId)
        if (!artifact || artifact.projectId !== projectId) {
          throw new OpenMontageApiError('ARTIFACT_NOT_FOUND', '视频产物不存在')
        }
        if (stageKey && stageKey !== artifact.stageKey) {
          throw new OpenMontageApiError('VALIDATION_ERROR', 'artifactId 与 stageKey 不匹配')
        }
        stageKey = artifact.stageKey
        if (stageRevision === undefined) {
          stageRevision = this.latestStageRevision(projectId, stageKey)
        }
      }
      if (!stageKey) {
        throw new OpenMontageApiError('VALIDATION_ERROR', '缺少 stageKey 或 artifactId')
      }
      if (stageRevision === undefined) {
        stageRevision = this.latestStageRevision(projectId, stageKey)
      }
      const stage = this.requireStage(projectId, stageKey, stageRevision)
      if (this.proposal) {
        try {
          await this.proposal.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapProposalError(cause)
        }
      }
      if (this.script) {
        try {
          await this.script.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapScriptError(cause)
        }
      }
      if (this.scenePlan) {
        try {
          await this.scenePlan.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapScenePlanError(cause)
        }
      }
      if (this.assetService) {
        try {
          await this.assetService.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapAssetError(cause)
        }
      }
      if (this.editService) {
        try {
          await this.editService.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapEditError(cause)
        }
      }
      if (this.composeService) {
        try {
          await this.composeService.assertStageAllowed(projectId, stage.stageKey)
        } catch (cause) {
          throw this.mapComposeError(cause)
        }
      }
      await this.requireExecutionPreflight(project.pipeline, stage.stageKey)
      const result = this.stageQueue.enqueueStage({
        projectId,
        stageKey: stage.stageKey,
        stageRevision: stage.stageRevision,
        clientRequestId: key,
        ...(priority !== undefined ? { priority } : {}),
        ...(maxAttempts !== undefined ? { maxAttempts } : {}),
      })
      return {
        status: 202,
        projectId,
        response: {
          taskId: result.task.id,
          taskDuplicate: result.duplicate,
          projectId,
          stageKey: stage.stageKey,
          stageRevision: stage.stageRevision,
          artifactId: artifact?.id ?? null,
          snapshot: buildOpenMontageSnapshot(this.repo, projectId),
        },
      }
    })
  }

  listProductionBatches(): OpenMontageApiResult {
    try {
      const batches = this.batchProduction.listBatches()
      return {
        status: 200,
        response: sanitizeForOutput({ batches, paidCalls: false }) as JsonObject,
      }
    } catch (cause) {
      throw this.mapBatchError(cause)
    }
  }

  async getProductionBatch(batchId: string): Promise<OpenMontageApiResult> {
    const id = requireNonEmptyString(batchId, 'batchId', 200)
    try {
      const batch = await this.batchProduction.refreshBatch(id)
      return {
        status: 200,
        response: sanitizeForOutput({ batch, paidCalls: false }) as JsonObject,
      }
    } catch (cause) {
      throw this.mapBatchError(cause)
    }
  }

  async createProductionBatch(body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'name',
      'projectIds',
      'concurrencyLimit',
      'budget',
      'allocations',
    ]), 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const requestPayload = {
      name: allowed.name ?? null,
      projectIds: allowed.projectIds ?? null,
      concurrencyLimit: allowed.concurrencyLimit ?? null,
      budget: allowed.budget ?? null,
      allocations: allowed.allocations ?? null,
    }
    try {
      return await this.runIdempotentAsync('batch.create', key, requestPayload, undefined, async () => {
        const batch = this.batchProduction.createBatch(allowed)
        return {
          status: 201,
          response: {
            batch: sanitizeForOutput(batch) as JsonObject,
            paidCalls: false,
          },
        }
      })
    } catch (cause) {
      throw this.mapBatchError(cause)
    }
  }

  async startProductionBatch(batchId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    assertAllowedObject(body, new Set(['clientRequestId']), 'body')
    const id = requireNonEmptyString(batchId, 'batchId', 200)
    requireClientRequestId(clientRequestId)
    try {
      const batch = await this.batchProduction.startBatch(id)
      return {
        status: 200,
        response: sanitizeForOutput({ batch, paidCalls: false }) as JsonObject,
      }
    } catch (cause) {
      throw this.mapBatchError(cause)
    }
  }

  async getRenderRuntimes(): Promise<OpenMontageApiResult> {
    if (!this.renderOutputs) {
      const checkedAt = new Date().toISOString()
      return {
        status: 200,
        response: {
          runtimes: [
            {
              id: 'local-ffmpeg',
              label: '本地 FFmpeg 转码',
              kind: 'video',
              implemented: true,
              verified: false,
              selectable: false,
              reason: '项目工作区未配置，无法进行本地渲染输出',
              checkedAt,
            },
            {
              id: 'hyperframes',
              label: 'HyperFrames 渲染',
              kind: 'video',
              implemented: false,
              verified: false,
              selectable: false,
              reason: 'HyperFrames runtime 尚未完成端到端验证，未开放选择',
              checkedAt,
            },
            {
              id: '3d',
              label: '3D 渲染',
              kind: '3d',
              implemented: false,
              verified: false,
              selectable: false,
              reason: '3D 渲染 runtime 尚未完成端到端验证，未开放选择',
              checkedAt,
            },
          ],
          defaultRuntime: null,
          paidCalls: false,
          remoteCalls: 0,
          networkUsed: false,
        },
      }
    }
    try {
      const catalog = await this.renderOutputs.getRuntimeCatalog()
      return { status: 200, response: sanitizeForOutput(catalog) as JsonObject }
    } catch (cause) {
      throw this.mapRenderError(cause)
    }
  }

  async listRenderOutputs(projectId: string): Promise<OpenMontageApiResult> {
    if (!this.renderOutputs) {
      throw new OpenMontageApiError('RENDER_SERVICE_UNAVAILABLE', '未配置本地渲染输出服务', 503)
    }
    try {
      const result = await this.renderOutputs.listProjectRenderOutputs(projectId)
      return {
        status: 200,
        response: sanitizeForOutput({
          projectId: result.projectId,
          runtimes: result.catalog.runtimes,
          defaultRuntime: result.catalog.defaultRuntime,
          outputs: result.outputs,
          source: result.source,
          sourceAvailable: result.source !== null,
          paidCalls: false,
          remoteCalls: 0,
          networkUsed: false,
        }) as JsonObject,
      }
    } catch (cause) {
      throw this.mapRenderError(cause)
    }
  }

  async createRenderPreview(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set(['clientRequestId', 'runtime']), 'body')
    const key = requireClientRequestId(clientRequestId)
    const projectKey = requireNonEmptyString(projectId, 'projectId', 200)
    const requestPayload = {
      projectId: projectKey,
      runtime: allowed.runtime === undefined || allowed.runtime === null ? 'local-ffmpeg' : allowed.runtime,
    }
    try {
      return await this.runIdempotentAsync('project.render.preview', key, requestPayload, projectKey, async () => {
        if (!this.renderOutputs) {
          throw new OpenMontageApiError('RENDER_SERVICE_UNAVAILABLE', '未配置本地渲染输出服务', 503)
        }
        try {
          const result = await this.renderOutputs.createPreview(projectKey, { runtime: allowed.runtime })
          return {
            status: 201,
            projectId: projectKey,
            response: {
              output: sanitizeForOutput(result.output) as JsonObject,
              reused: result.reused,
              source: sanitizeForOutput(result.source) as JsonObject,
              paidCalls: false,
              remoteCalls: 0,
              networkUsed: false,
            },
          }
        } catch (cause) {
          throw this.mapRenderError(cause)
        }
      })
    } catch (cause) {
      throw this.mapRenderError(cause)
    }
  }

  async createRenderAspectOutput(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set(['clientRequestId', 'runtime', 'aspect']), 'body')
    const key = requireClientRequestId(clientRequestId)
    const projectKey = requireNonEmptyString(projectId, 'projectId', 200)
    const requestPayload = {
      projectId: projectKey,
      runtime: allowed.runtime === undefined || allowed.runtime === null ? 'local-ffmpeg' : allowed.runtime,
      aspect: allowed.aspect ?? null,
    }
    try {
      return await this.runIdempotentAsync('project.render.aspect', key, requestPayload, projectKey, async () => {
        if (!this.renderOutputs) {
          throw new OpenMontageApiError('RENDER_SERVICE_UNAVAILABLE', '未配置本地渲染输出服务', 503)
        }
        try {
          const result = await this.renderOutputs.createAspectOutput(projectKey, {
            runtime: allowed.runtime,
            aspect: allowed.aspect,
          })
          return {
            status: 201,
            projectId: projectKey,
            response: {
              output: sanitizeForOutput(result.output) as JsonObject,
              reused: result.reused,
              source: sanitizeForOutput(result.source) as JsonObject,
              paidCalls: false,
              remoteCalls: 0,
              networkUsed: false,
            },
          }
        } catch (cause) {
          throw this.mapRenderError(cause)
        }
      })
    } catch (cause) {
      throw this.mapRenderError(cause)
    }
  }

  getRenderOutputMedia(
    projectId: string,
    outputId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ): ReturnType<RenderOutputService['getRenderMedia']> {
    if (!this.renderOutputs) {
      throw new OpenMontageApiError('RENDER_SERVICE_UNAVAILABLE', '未配置本地渲染输出服务', 503)
    }
    try {
      return this.renderOutputs.getRenderMedia(projectId, outputId, options)
    } catch (cause) {
      throw this.mapRenderError(cause)
    }
  }

  private mapBatchError(cause: unknown): unknown {
    if (cause instanceof BatchProductionError) {
      return new OpenMontageApiError(
        cause.code,
        cause.message,
        httpStatusForOpenMontageCode(cause.code),
        cause.details,
      )
    }
    return cause
  }

  private mapRenderError(cause: unknown): unknown {
    if (cause instanceof RenderOutputError) {
      const code = cause.code === 'RENDER_PROJECT_NOT_FOUND' ? 'PROJECT_NOT_FOUND' : cause.code
      return new OpenMontageApiError(
        code,
        cause.message,
        httpStatusForOpenMontageCode(code),
        cause.details,
      )
    }
    return cause
  }

  private runIdempotent(
    scope: string,
    clientRequestId: string,
    requestPayload: unknown,
    projectId: string | null | undefined,
    execute: () => OperationExecution,
  ): OpenMontageApiResult {
    const requestHash = sha256Hex(canonicalJson(requestPayload))
    const existing = this.repo.getOperation(scope, clientRequestId)
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new OpenMontageApiError('IDEMPOTENCY_CONFLICT', 'clientRequestId 已用于不同的请求内容')
      }
      return {
        status: existing.statusCode,
        response: {
          ...(sanitizeForOutput(existing.response) as JsonObject),
          duplicate: true,
        },
      }
    }
    const execution = execute()
    const response = sanitizeForOutput(execution.response) as JsonObject
    this.repo.recordOperation({
      scope,
      clientRequestId,
      projectId: execution.projectId === undefined ? projectId ?? null : execution.projectId,
      requestHash,
      statusCode: execution.status,
      response,
    })
    return {
      status: execution.status,
      response: { ...response, duplicate: false },
    }
  }

  async generateResearchBrief(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    assertAllowedObject(body, new Set(['clientRequestId']), 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!this.research) {
      throw new OpenMontageApiError('RESEARCH_SERVICE_UNAVAILABLE', '未配置研究简报服务', 503)
    }
    const requestPayload = { projectId }
    return this.runIdempotentAsync('project.research', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(project, '生成研究简报')
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
        throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许生成研究简报`)
      }
      try {
        const result = await this.research!.generate(projectId)
        return {
          status: 201,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            brief: sanitizeForOutput(result.brief),
            networkUsed: false,
            paidCalls: false,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapResearchError(cause)
      }
    })
  }

  async getResearchArtifact(projectId: string, artifactId?: string): Promise<OpenMontageApiResult> {
    this.requireProject(projectId)
    if (!this.research) {
      throw new OpenMontageApiError('RESEARCH_SERVICE_UNAVAILABLE', '未配置研究简报服务', 503)
    }
    try {
      const result = await this.research.read(projectId, artifactId)
      return {
        status: 200,
        response: {
          artifact: sanitizeForOutput(result.artifact),
          artifactId: result.artifact.id,
          brief: sanitizeForOutput(result.brief),
          networkUsed: false,
          paidCalls: false,
        },
      }
    } catch (cause) {
      throw this.mapResearchError(cause)
    }
  }

  async updateResearchArtifact(
    projectId: string,
    artifactId: string,
    body: JsonObject,
    clientRequestId: string,
  ): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set(['clientRequestId', 'expectedArtifactRevision', 'brief']), 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedArtifactRevision = allowed.expectedArtifactRevision === undefined
      ? undefined
      : requirePositiveInteger(allowed.expectedArtifactRevision, 'expectedArtifactRevision')
    if (!isPlainObject(allowed.brief)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'brief 必须是 JSON 对象')
    }
    if (!this.research) {
      throw new OpenMontageApiError('RESEARCH_SERVICE_UNAVAILABLE', '未配置研究简报服务', 503)
    }
    const requestPayload = {
      projectId,
      artifactId,
      expectedArtifactRevision: expectedArtifactRevision ?? null,
      brief: allowed.brief,
    }
    return this.runIdempotentAsync('project.artifact.update', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
        throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许修改研究简报`)
      }
      try {
        const result = await this.research!.revise(projectId, artifactId, allowed.brief, {
          ...(expectedArtifactRevision !== undefined ? { expectedArtifactRevision } : {}),
        })
        return {
          status: 200,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            previousArtifactId: result.previousArtifactId,
            brief: sanitizeForOutput(result.brief),
            networkUsed: false,
            paidCalls: false,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapResearchError(cause)
      }
    })
  }

  private mapResearchError(cause: unknown): unknown {
    if (cause instanceof ResearchError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async generateProposal(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    assertAllowedObject(body, new Set(['clientRequestId']), 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!this.proposal) {
      throw new OpenMontageApiError('PROPOSAL_SERVICE_UNAVAILABLE', '未配置 AI 创意方案服务', 503)
    }
    const requestPayload = { projectId }
    return this.runIdempotentAsync('project.proposal', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(project, '生成创意方案')
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
        throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许生成创意方案`)
      }
      try {
        const result = await this.proposal!.generate(projectId)
        return {
          status: 201,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            decisionArtifact: sanitizeForOutput(result.decisionArtifact),
            artifactId: result.artifact.id,
            decisionArtifactId: result.decisionArtifact.id,
            artifactHash: result.artifactHash,
            proposalRevision: result.proposalRevision,
            packet: sanitizeForOutput(result.packet),
            decisionLog: sanitizeForOutput(result.decisionLog),
            approvalRequired: true,
            networkUsed: false,
            paidCalls: false,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapProposalError(cause)
      }
    })
  }

  async getProposal(projectId: string, artifactId?: string): Promise<OpenMontageApiResult> {
    this.requireProject(projectId)
    if (!this.proposal) {
      throw new OpenMontageApiError('PROPOSAL_SERVICE_UNAVAILABLE', '未配置 AI 创意方案服务', 503)
    }
    try {
      const result = await this.proposal.read(projectId, artifactId)
      let stale = false
      let staleReason: string | null = null
      try {
        await this.proposal.resolveApprovalContext(projectId, 'proposal')
      } catch (cause) {
        if (cause instanceof ProposalError && cause.code === 'PROPOSAL_STALE') {
          stale = true
          staleReason = cause.message
        }
      }
      return {
        status: 200,
        response: {
          artifact: sanitizeForOutput(result.artifact),
          decisionArtifact: sanitizeForOutput(result.decisionArtifact),
          artifactId: result.artifact.id,
          decisionArtifactId: result.decisionArtifact.id,
          artifactHash: result.artifactHash,
          proposalRevision: result.proposalRevision,
          packet: sanitizeForOutput(result.packet),
          decisionLog: sanitizeForOutput(result.decisionLog),
          networkUsed: false,
          paidCalls: false,
          stale,
          staleReason,
        },
      }
    } catch (cause) {
      throw this.mapProposalError(cause)
    }
  }

  async updateProposal(
    projectId: string,
    artifactId: string,
    body: JsonObject,
    clientRequestId: string,
  ): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'expectedArtifactRevision',
      'packet',
      'decisionLog',
    ]), 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedArtifactRevision = allowed.expectedArtifactRevision === undefined
      ? undefined
      : requirePositiveInteger(allowed.expectedArtifactRevision, 'expectedArtifactRevision')
    if (allowed.packet === undefined && allowed.decisionLog === undefined) {
      throw new OpenMontageApiError('VALIDATION_ERROR', '至少需要提供 packet 或 decisionLog')
    }
    if (allowed.packet !== undefined && !isPlainObject(allowed.packet)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'packet 必须是 JSON 对象')
    }
    if (allowed.decisionLog !== undefined && !isPlainObject(allowed.decisionLog)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'decisionLog 必须是 JSON 对象')
    }
    if (!this.proposal) {
      throw new OpenMontageApiError('PROPOSAL_SERVICE_UNAVAILABLE', '未配置 AI 创意方案服务', 503)
    }
    const requestPayload = {
      projectId,
      artifactId,
      expectedArtifactRevision: expectedArtifactRevision ?? null,
      packet: allowed.packet ?? null,
      decisionLog: allowed.decisionLog ?? null,
    }
    return this.runIdempotentAsync('project.proposal.update', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      if (LOCKED_PROJECT_STATUSES.includes(project.status)) {
        throw new OpenMontageApiError('INVALID_STATE', `项目状态 ${project.status} 不允许修改创意方案`)
      }
      try {
        const result = await this.proposal!.revise(
          projectId,
          artifactId,
          {
            ...(allowed.packet !== undefined ? { packet: allowed.packet } : {}),
            ...(allowed.decisionLog !== undefined ? { decisionLog: allowed.decisionLog } : {}),
          },
          { ...(expectedArtifactRevision !== undefined ? { expectedArtifactRevision } : {}) },
        )
        return {
          status: 200,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            decisionArtifact: sanitizeForOutput(result.decisionArtifact),
            artifactId: result.artifact.id,
            decisionArtifactId: result.decisionArtifact.id,
            previousArtifactId: result.previousArtifactId,
            previousArtifactRevision: result.previousArtifactRevision,
            artifactHash: result.artifactHash,
            proposalRevision: result.proposalRevision,
            packet: sanitizeForOutput(result.packet),
            decisionLog: sanitizeForOutput(result.decisionLog),
            networkUsed: false,
            paidCalls: false,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapProposalError(cause)
      }
    })
  }

  async generateScript(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    assertAllowedObject(body, new Set(['clientRequestId']), 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!this.script) {
      throw new OpenMontageApiError('SCRIPT_SERVICE_UNAVAILABLE', '未配置 AI 剧本服务', 503)
    }
    const requestPayload = { projectId }
    return this.runIdempotentAsync('project.script', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(project, '生成脚本')
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.script!.generate(projectId)
        return {
          status: 201,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            script: sanitizeForOutput(result.script),
            scriptRevision: result.scriptRevision,
            artifactHash: result.artifactHash,
            approvalStatus: result.approvalStatus,
            approvalRequired: true,
            targetDurationSeconds: result.targetDurationSeconds,
            ttsMeasurement: sanitizeForOutput(result.ttsMeasurement),
            networkUsed: false,
            paidCalls: false,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapScriptError(cause)
      }
    })
  }

  async getScript(projectId: string, artifactId?: string): Promise<OpenMontageApiResult> {
    this.requireProject(projectId)
    if (!this.script) {
      throw new OpenMontageApiError('SCRIPT_SERVICE_UNAVAILABLE', '未配置 AI 剧本服务', 503)
    }
    try {
      const result = await this.script.read(projectId, artifactId)
      return {
        status: 200,
        response: {
          artifact: sanitizeForOutput(result.artifact),
          artifactId: result.artifact.id,
          script: sanitizeForOutput(result.script),
          scriptRevision: result.scriptRevision,
          artifactHash: result.artifactHash,
          approvalStatus: result.approvalStatus,
          networkUsed: false,
          paidCalls: false,
        },
      }
    } catch (cause) {
      throw this.mapScriptError(cause)
    }
  }

  async updateScript(
    projectId: string,
    artifactId: string,
    body: JsonObject,
    clientRequestId: string,
  ): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'expectedArtifactRevision',
      'script',
    ]), 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedArtifactRevision = allowed.expectedArtifactRevision === undefined
      ? undefined
      : requirePositiveInteger(allowed.expectedArtifactRevision, 'expectedArtifactRevision')
    if (!isPlainObject(allowed.script)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'script 必须是 JSON 对象')
    }
    if (!this.script) {
      throw new OpenMontageApiError('SCRIPT_SERVICE_UNAVAILABLE', '未配置 AI 剧本服务', 503)
    }
    const requestPayload = {
      projectId,
      artifactId,
      expectedArtifactRevision: expectedArtifactRevision ?? null,
      script: allowed.script,
    }
    return this.runIdempotentAsync('project.script.update', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.script!.revise(
          projectId,
          artifactId,
          allowed.script,
          { ...(expectedArtifactRevision !== undefined ? { expectedArtifactRevision } : {}) },
        )
        return {
          status: 200,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            previousArtifactId: result.previousArtifactId,
            previousArtifactRevision: result.previousArtifactRevision,
            script: sanitizeForOutput(result.script),
            scriptRevision: result.scriptRevision,
            artifactHash: result.artifactHash,
            approvalStatus: result.approvalStatus,
            targetDurationSeconds: result.targetDurationSeconds,
            ttsMeasurement: sanitizeForOutput(result.ttsMeasurement),
            networkUsed: false,
            paidCalls: false,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapScriptError(cause)
      }
    })
  }

  async generateScenePlan(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    assertAllowedObject(body, new Set(['clientRequestId']), 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!this.scenePlan) {
      throw new OpenMontageApiError('SCENE_PLAN_SERVICE_UNAVAILABLE', '未配置 AI 分镜规划服务', 503)
    }
    const requestPayload = { projectId }
    return this.runIdempotentAsync('project.scene-plan', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(project, '生成分镜方案')
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.scenePlan!.generate(projectId)
        return {
          status: 201,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            scenePlan: sanitizeForOutput(result.scenePlan),
            scenePlanRevision: result.scenePlanRevision,
            artifactHash: result.artifactHash,
            approvalStatus: result.approvalStatus,
            approvalRequired: true,
            targetDurationSeconds: result.targetDurationSeconds,
            variation: sanitizeForOutput(result.variation),
            cueCoverage: sanitizeForOutput(result.cueCoverage),
            networkUsed: false,
            paidCalls: false,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapScenePlanError(cause)
      }
    })
  }

  async getScenePlan(projectId: string, artifactId?: string, sceneId?: string): Promise<OpenMontageApiResult> {
    this.requireProject(projectId)
    if (!this.scenePlan) {
      throw new OpenMontageApiError('SCENE_PLAN_SERVICE_UNAVAILABLE', '未配置 AI 分镜规划服务', 503)
    }
    try {
      const result = await this.scenePlan.read(projectId, artifactId, sceneId)
      const response: JsonObject = {
        artifact: sanitizeForOutput(result.artifact),
        artifactId: result.artifact.id,
        scenePlan: sanitizeForOutput(result.scenePlan),
        scenePlanRevision: result.scenePlanRevision,
        artifactHash: result.artifactHash,
        approvalStatus: result.approvalStatus,
        networkUsed: false,
        paidCalls: false,
      }
      if (result.sceneId !== undefined) {
        response.sceneId = result.sceneId
        response.scene = sanitizeForOutput(result.scene)
        response.sceneIndex = result.sceneIndex
        response.sceneCount = result.sceneCount
      }
      return { status: 200, response }
    } catch (cause) {
      throw this.mapScenePlanError(cause)
    }
  }

  async updateScenePlan(
    projectId: string,
    artifactId: string,
    body: JsonObject,
    clientRequestId: string,
  ): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'expectedArtifactRevision',
      'scenePlan',
    ]), 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const expectedArtifactRevision = allowed.expectedArtifactRevision === undefined
      ? undefined
      : requirePositiveInteger(allowed.expectedArtifactRevision, 'expectedArtifactRevision')
    if (!isPlainObject(allowed.scenePlan)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', 'scenePlan 必须是 JSON 对象')
    }
    if (!this.scenePlan) {
      throw new OpenMontageApiError('SCENE_PLAN_SERVICE_UNAVAILABLE', '未配置 AI 分镜规划服务', 503)
    }
    const requestPayload = {
      projectId,
      artifactId,
      expectedArtifactRevision: expectedArtifactRevision ?? null,
      scenePlan: allowed.scenePlan,
    }
    return this.runIdempotentAsync('project.scene-plan.update', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.scenePlan!.revise(
          projectId,
          artifactId,
          allowed.scenePlan,
          { ...(expectedArtifactRevision !== undefined ? { expectedArtifactRevision } : {}) },
        )
        return {
          status: 200,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            previousArtifactId: result.previousArtifactId,
            previousArtifactRevision: result.previousArtifactRevision,
            scenePlan: sanitizeForOutput(result.scenePlan),
            scenePlanRevision: result.scenePlanRevision,
            artifactHash: result.artifactHash,
            approvalStatus: result.approvalStatus,
            targetDurationSeconds: result.targetDurationSeconds,
            variation: sanitizeForOutput(result.variation),
            cueCoverage: sanitizeForOutput(result.cueCoverage),
            networkUsed: false,
            paidCalls: false,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapScenePlanError(cause)
      }
    })
  }

  async generateAssets(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    assertAllowedObject(body, new Set(['clientRequestId']), 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!this.assetService) {
      throw new OpenMontageApiError('ASSET_SERVICE_UNAVAILABLE', '未配置 AI 素材生成服务', 503)
    }
    const requestPayload = { projectId }
    return this.runIdempotentAsync('project.assets', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(project, '生成素材')
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.assetService!.generate(projectId)
        return {
          status: 201,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            assetManifest: sanitizeForOutput(result.assetManifest),
            assetManifestRevision: result.assetManifestRevision,
            artifactHash: result.artifactHash,
            approvalStatus: result.approvalStatus,
            approvalRequired: result.approvalRequired,
            assetCount: result.assetCount,
            totalCostUsd: result.totalCostUsd,
            cachedHits: result.cachedHits,
            generatedCount: result.generatedCount,
            deferredCount: result.deferredCount,
            samples: sanitizeForOutput(result.samples),
            networkUsed: false,
            paidCalls: result.paidCalls,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapAssetError(cause)
      }
    })
  }

  async regenerateSceneAssets(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const allowed = assertAllowedObject(body, new Set([
      'clientRequestId',
      'expectedArtifactRevision',
      'sceneId',
    ]), 'body')
    assertNoSecretKeys(allowed, 'body')
    const key = requireClientRequestId(clientRequestId)
    const sceneId = requireNonEmptyString(allowed.sceneId, 'sceneId', 200)
    const expectedArtifactRevision = allowed.expectedArtifactRevision === undefined
      ? undefined
      : requirePositiveInteger(allowed.expectedArtifactRevision, 'expectedArtifactRevision')
    if (!this.assetService) {
      throw new OpenMontageApiError('ASSET_SERVICE_UNAVAILABLE', '未配置 AI 素材生成服务', 503)
    }
    const requestPayload = {
      projectId,
      sceneId,
      expectedArtifactRevision: expectedArtifactRevision ?? null,
    }
    return this.runIdempotentAsync('project.assets.regenerate', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(project, '重新生成素材')
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.assetService!.regenerateScene(
          projectId,
          sceneId,
          expectedArtifactRevision !== undefined ? { expectedArtifactRevision } : {},
        )
        return {
          status: 201,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            previousArtifactId: result.previousArtifactId,
            previousArtifactRevision: result.previousArtifactRevision,
            sceneId: result.sceneId,
            regeneratedAssetIds: result.regeneratedAssetIds,
            preservedAssetIds: result.preservedAssetIds,
            assetManifest: sanitizeForOutput(result.assetManifest),
            assetManifestRevision: result.assetManifestRevision,
            artifactHash: result.artifactHash,
            approvalStatus: result.approvalStatus,
            approvalRequired: result.approvalRequired,
            assetCount: result.assetCount,
            totalCostUsd: result.totalCostUsd,
            cachedHits: result.cachedHits,
            generatedCount: result.generatedCount,
            deferredCount: result.deferredCount,
            samples: sanitizeForOutput(result.samples),
            networkUsed: false,
            paidCalls: result.paidCalls,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapAssetError(cause)
      }
    })
  }

  async getAssets(projectId: string, artifactId?: string, assetId?: string): Promise<OpenMontageApiResult> {
    this.requireProject(projectId)
    if (!this.assetService) {
      throw new OpenMontageApiError('ASSET_SERVICE_UNAVAILABLE', '未配置 AI 素材生成服务', 503)
    }
    try {
      const result = await this.assetService.read(projectId, artifactId, assetId)
      const response: JsonObject = {
        artifact: sanitizeForOutput(result.artifact),
        artifactId: result.artifact.id,
        assetManifest: sanitizeForOutput(result.assetManifest),
        assetManifestRevision: result.assetManifestRevision,
        artifactHash: result.artifactHash,
        approvalStatus: result.approvalStatus,
        networkUsed: false,
        paidCalls: result.paidCalls,
      }
      if (result.assetId !== undefined) {
        response.assetId = result.assetId
        response.asset = sanitizeForOutput(result.asset)
        response.assetIndex = result.assetIndex
        response.assetCount = result.assetCount
      }
      return { status: 200, response }
    } catch (cause) {
      throw this.mapAssetError(cause)
    }
  }

  async generateEdit(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    assertAllowedObject(body, new Set(['clientRequestId']), 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!this.editService) {
      throw new OpenMontageApiError('EDIT_SERVICE_UNAVAILABLE', '未配置 AI 剪辑服务', 503)
    }
    const requestPayload = { projectId }
    return this.runIdempotentAsync('project.edit', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(project, '生成剪辑')
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.editService!.generate(projectId)
        return {
          status: 201,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            editDecisions: sanitizeForOutput(result.editDecisions),
            editDecisionsRevision: result.editDecisionsRevision,
            artifactHash: result.artifactHash,
            approvalStatus: result.approvalStatus,
            approvalRequired: result.approvalRequired,
            timeline: sanitizeForOutput(result.timeline),
            subtitles: sanitizeForOutput(result.subtitles),
            audioMix: sanitizeForOutput(result.audioMix),
            runtimeCards: sanitizeForOutput(result.runtimeCards),
            cutCount: result.cutCount,
            narrationSegmentCount: result.narrationSegmentCount,
            musicUsed: result.musicUsed,
            renderRuntime: result.renderRuntime,
            networkUsed: false,
            paidCalls: result.paidCalls,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapEditError(cause)
      }
    })
  }

  async getEdit(projectId: string, artifactId?: string): Promise<OpenMontageApiResult> {
    this.requireProject(projectId)
    if (!this.editService) {
      throw new OpenMontageApiError('EDIT_SERVICE_UNAVAILABLE', '未配置 AI 剪辑服务', 503)
    }
    try {
      const result = await this.editService.read(projectId, artifactId)
      return {
        status: 200,
        response: {
          artifact: sanitizeForOutput(result.artifact),
          artifactId: result.artifact.id,
          editDecisions: sanitizeForOutput(result.editDecisions),
          editDecisionsRevision: result.editDecisionsRevision,
          artifactHash: result.artifactHash,
          approvalStatus: result.approvalStatus,
          timeline: sanitizeForOutput(result.timeline),
          subtitles: sanitizeForOutput(result.subtitles),
          audioMix: sanitizeForOutput(result.audioMix),
          runtimeCards: sanitizeForOutput(result.runtimeCards),
          cutCount: result.cutCount,
          narrationSegmentCount: result.narrationSegmentCount,
          musicUsed: result.musicUsed,
          renderRuntime: result.renderRuntime,
          networkUsed: false,
          paidCalls: result.paidCalls,
        },
      }
    } catch (cause) {
      throw this.mapEditError(cause)
    }
  }

  private isEditStageManaged(projectId: string): boolean {
    const project = this.repo.getProject(projectId)
    if (!project) return true
    try {
      const loaded = this.pipeline?.loadManifest(project.pipeline)
      if (loaded) {
        const hasEdit = loaded.view.stages.some((stage) => stage.name === 'edit' && stage.produces.includes('edit_decisions'))
        if (!hasEdit) return false
        if (loaded.view.stages.some((stage) => ['proposal', 'script', 'scene_plan', 'assets'].includes(stage.name))) return true
      }
    } catch {
      return true
    }
    return this.repo.listArtifacts(projectId, { type: 'edit_decisions' }).length > 0
  }

  private mapEditError(cause: unknown): unknown {
    if (cause instanceof EditError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async generateCompose(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    assertAllowedObject(body, new Set(['clientRequestId']), 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!this.composeService) {
      throw new OpenMontageApiError('COMPOSE_SERVICE_UNAVAILABLE', '未配置成片渲染服务', 503)
    }
    const requestPayload = { projectId }
    return this.runIdempotentAsync('project.compose', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      this.assertHotspotGenerationApproved(project, '合成成片')
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.composeService!.generate(projectId)
        return {
          status: 201,
          projectId,
          response: {
            artifact: sanitizeForOutput(result.artifact),
            artifactId: result.artifact.id,
            renderReportArtifactId: result.renderReportArtifactId,
            finalReviewArtifactId: result.finalReviewArtifactId,
            finalReviewArtifact: result.finalReviewArtifact ? sanitizeForOutput(result.finalReviewArtifact) : null,
            renderReport: sanitizeForOutput(result.renderReport),
            finalReview: sanitizeForOutput(result.finalReview),
            composeRevision: result.composeRevision,
            bundleHash: result.bundleHash,
            approvalStatus: result.approvalStatus,
            approvalRequired: result.approvalRequired,
            qcPassed: result.qcPassed,
            qc: sanitizeForOutput(result.qc),
            output: sanitizeForOutput(result.output),
            renderRuntime: result.renderRuntime,
            rendererFamily: result.rendererFamily,
            attempt: result.attempt,
            networkUsed: false,
            paidCalls: result.paidCalls,
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapComposeError(cause)
      }
    })
  }

  async getCompose(projectId: string, artifactId?: string): Promise<OpenMontageApiResult> {
    this.requireProject(projectId)
    if (!this.composeService) {
      throw new OpenMontageApiError('COMPOSE_SERVICE_UNAVAILABLE', '未配置成片渲染服务', 503)
    }
    try {
      const result = await this.composeService.read(projectId, artifactId)
      return {
        status: 200,
        response: {
          artifact: sanitizeForOutput(result.artifact),
          artifactId: result.artifact.id,
          renderReportArtifactId: result.artifact.id,
          finalReviewArtifactId: result.finalReviewArtifact?.id ?? null,
          finalReviewArtifact: result.finalReviewArtifact ? sanitizeForOutput(result.finalReviewArtifact) : null,
          renderReport: sanitizeForOutput(result.renderReport),
          finalReview: sanitizeForOutput(result.finalReview),
          composeRevision: result.composeRevision,
          bundleHash: result.bundleHash,
          approvalStatus: result.approvalStatus,
          qcPassed: result.qcPassed,
          qc: sanitizeForOutput(result.qc),
          output: sanitizeForOutput(result.output),
          renderRuntime: result.renderRuntime,
          rendererFamily: result.rendererFamily,
          attempt: result.attempt,
          networkUsed: false,
          paidCalls: result.paidCalls,
        },
      }
    } catch (cause) {
      throw this.mapComposeError(cause)
    }
  }

  private isComposeStageManaged(projectId: string): boolean {
    const project = this.repo.getProject(projectId)
    if (!project) return true
    try {
      const loaded = this.pipeline?.loadManifest(project.pipeline)
      if (loaded) {
        const hasCompose = loaded.view.stages.some((stage) => stage.name === 'compose' && stage.produces.includes('render_report'))
        if (!hasCompose) return false
        if (loaded.view.stages.some((stage) => ['proposal', 'script', 'scene_plan', 'assets', 'edit'].includes(stage.name))) return true
      }
    } catch {
      return true
    }
    return this.repo.listArtifacts(projectId, { type: 'render_report' }).length > 0
  }

  private mapComposeError(cause: unknown): unknown {
    if (cause instanceof ComposeError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  private mapDeliveryError(cause: unknown): unknown {
    if (cause instanceof DeliveryError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  async getDelivery(projectId: string, artifactId?: string): Promise<OpenMontageApiResult> {
    this.requireProject(projectId)
    if (!this.delivery) {
      throw new OpenMontageApiError('DELIVERY_SERVICE_UNAVAILABLE', '未配置成片交付服务', 503)
    }
    try {
      const inspection = await this.delivery.inspect(projectId, artifactId)
      return {
        status: 200,
        response: {
          ...(sanitizeForOutput(inspection) as JsonObject),
          snapshot: buildOpenMontageSnapshot(this.repo, projectId),
        },
      }
    } catch (cause) {
      throw this.mapDeliveryError(cause)
    }
  }

  async exportDelivery(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const parsed = assertAllowedObject(body, new Set(['clientRequestId', 'deliverables']), 'body')
    assertNoSecretKeys(parsed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!this.delivery) {
      throw new OpenMontageApiError('DELIVERY_SERVICE_UNAVAILABLE', '未配置成片交付服务', 503)
    }
    const deliverables = parsed.deliverables
    const requestPayload = { projectId, deliverables: deliverables ?? null }
    return this.runIdempotentAsync('project.delivery.export', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.delivery!.exportDeliverables(projectId, Array.isArray(deliverables)
          ? { deliverables: deliverables as import('../storage/videoProjectRepository').VideoDeliveryKind[] }
          : {})
        return {
          status: 201,
          projectId,
          response: {
            ...(sanitizeForOutput(result) as JsonObject),
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapDeliveryError(cause)
      }
    })
  }

  async importDeliveryAssets(projectId: string, body: JsonObject, clientRequestId: string): Promise<OpenMontageApiResult> {
    const parsed = assertAllowedObject(body, new Set(['clientRequestId', 'deliverables']), 'body')
    assertNoSecretKeys(parsed, 'body')
    const key = requireClientRequestId(clientRequestId)
    if (!this.delivery) {
      throw new OpenMontageApiError('DELIVERY_SERVICE_UNAVAILABLE', '未配置成片交付服务', 503)
    }
    const deliverables = parsed.deliverables
    const requestPayload = { projectId, deliverables: deliverables ?? null }
    return this.runIdempotentAsync('project.delivery.import', key, requestPayload, projectId, async () => {
      const project = this.requireProject(projectId)
      if (project.archivedAt) throw new OpenMontageApiError('PROJECT_ARCHIVED', '视频项目已归档')
      try {
        const result = await this.delivery!.importToLibrary(projectId, Array.isArray(deliverables)
          ? { deliverables: deliverables as import('../storage/videoProjectRepository').VideoDeliveryKind[] }
          : {})
        return {
          status: 201,
          projectId,
          response: {
            ...(sanitizeForOutput(result) as JsonObject),
            snapshot: buildOpenMontageSnapshot(this.repo, projectId),
          },
        }
      } catch (cause) {
        throw this.mapDeliveryError(cause)
      }
    })
  }

  private isScriptStageManaged(projectId: string): boolean {
    const project = this.repo.getProject(projectId)
    if (!project) return true
    try {
      const loaded = this.pipeline?.loadManifest(project.pipeline)
      if (loaded?.view.stages.some((stage) => stage.name === 'proposal')) return true
    } catch {
      return true
    }
    return this.repo.listArtifacts(projectId, { type: 'script' }).length > 0
  }

  private isScenePlanStageManaged(projectId: string): boolean {
    const project = this.repo.getProject(projectId)
    if (!project) return true
    try {
      const loaded = this.pipeline?.loadManifest(project.pipeline)
      if (loaded) {
        const hasScenePlan = loaded.view.stages.some((stage) => stage.name === 'scene_plan')
        if (!hasScenePlan) return false
        if (loaded.view.stages.some((stage) => stage.name === 'proposal' || stage.name === 'script')) return true
      }
    } catch {
      return true
    }
    return this.repo.listArtifacts(projectId, { type: 'scene_plan' }).length > 0
  }

  private isAssetStageManaged(projectId: string): boolean {
    const project = this.repo.getProject(projectId)
    if (!project) return true
    try {
      const loaded = this.pipeline?.loadManifest(project.pipeline)
      if (loaded) {
        const hasAssets = loaded.view.stages.some((stage) => stage.name === 'assets' && stage.produces.includes('asset_manifest'))
        if (!hasAssets) return false
        if (loaded.view.stages.some((stage) => stage.name === 'proposal' || stage.name === 'script' || stage.name === 'scene_plan')) return true
      }
    } catch {
      return true
    }
    return this.repo.listArtifacts(projectId, { type: 'asset_manifest' }).length > 0
  }

  private mapScenePlanError(cause: unknown): unknown {
    if (cause instanceof ScenePlanError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  private mapAssetError(cause: unknown): unknown {
    if (cause instanceof AssetError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  private mapScriptError(cause: unknown): unknown {
    if (cause instanceof ScriptError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  private mapProposalError(cause: unknown): unknown {
    if (cause instanceof ProposalError) {
      return new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
    }
    return cause
  }

  private async runIdempotentAsync(
    scope: string,
    clientRequestId: string,
    requestPayload: unknown,
    projectId: string | null | undefined,
    execute: () => Promise<OperationExecution>,
  ): Promise<OpenMontageApiResult> {
    const requestHash = sha256Hex(canonicalJson(requestPayload))
    const existing = this.repo.getOperation(scope, clientRequestId)
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new OpenMontageApiError('IDEMPOTENCY_CONFLICT', 'clientRequestId 已用于不同的请求内容')
      }
      return {
        status: existing.statusCode,
        response: {
          ...(sanitizeForOutput(existing.response) as JsonObject),
          duplicate: true,
        },
      }
    }
    const operationKey = JSON.stringify([scope, clientRequestId])
    const pending = this.inFlightOperations.get(operationKey)
    if (pending) {
      if (pending.requestHash !== requestHash) {
        throw new OpenMontageApiError('IDEMPOTENCY_CONFLICT', 'clientRequestId 已用于不同的请求内容')
      }
      const execution = await pending.promise
      return {
        status: execution.status,
        response: {
          ...(sanitizeForOutput(execution.response) as JsonObject),
          duplicate: true,
        },
      }
    }
    const promise = execute()
    this.inFlightOperations.set(operationKey, { requestHash, promise })
    try {
      const execution = await promise
      const response = sanitizeForOutput(execution.response) as JsonObject
      this.repo.recordOperation({
        scope,
        clientRequestId,
        projectId: execution.projectId === undefined ? projectId ?? null : execution.projectId,
        requestHash,
        statusCode: execution.status,
        response,
      })
      return {
        status: execution.status,
        response: { ...response, duplicate: false },
      }
    } finally {
      const current = this.inFlightOperations.get(operationKey)
      if (current?.promise === promise) this.inFlightOperations.delete(operationKey)
    }
  }

  private buildSettingsPatch(source: JsonObject, existing: JsonObject): JsonObject {
    const patch: JsonObject = {}
    if (source.topic !== undefined) patch.topic = requireNonEmptyString(source.topic, 'topic', 4000)
    if (source.language !== undefined) {
      const language = requireNonEmptyString(source.language, 'language', 35)
      if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'language 必须为合法的语言标记，例如 zh-CN')
      }
      patch.language = language
    }
    if (source.durationSec !== undefined) {
      const duration = source.durationSec
      if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || duration > 7200) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'durationSec 必须是 0 到 7200 之间的有限正数')
      }
      patch.durationSec = duration
    }
    if (source.aspectRatio !== undefined) {
      const ratio = requireNonEmptyString(source.aspectRatio, 'aspectRatio', 20)
      const match = /^([1-9]\d?):([1-9]\d?)$/.exec(ratio)
      if (!match) throw new OpenMontageApiError('VALIDATION_ERROR', 'aspectRatio 必须为 宽:高 形式，例如 9:16')
      patch.aspectRatio = ratio
    }
    if (source.fps !== undefined) {
      const fps = source.fps
      if (typeof fps !== 'number' || !Number.isInteger(fps) || fps < 1 || fps > 120) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'fps 必须是 1 到 120 之间的整数')
      }
      patch.fps = fps
    }
    if (source.budget !== undefined) {
      patch.budget = parseBudget(source.budget)
    }
    if (source.sourceAssetIds !== undefined) {
      patch.sourceAssetIds = parseSourceAssetIds(source.sourceAssetIds)
    }
    if (source.providerPreferences !== undefined) {
      patch.providerPreferences = parseProviderPreferences(source.providerPreferences)
    }
    if (source.researchSources !== undefined) {
      patch.researchSources = parseResearchSources(source.researchSources)
    }
    if (source.ttsVoiceId !== undefined) {
      if (typeof source.ttsVoiceId !== 'string' || source.ttsVoiceId.length > 200) {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'ttsVoiceId 必须是不超过 200 个字符的字符串')
      }
      patch.ttsVoiceId = source.ttsVoiceId.trim()
    }
    if (source.ttsRemoteConsent !== undefined) {
      if (typeof source.ttsRemoteConsent !== 'boolean') {
        throw new OpenMontageApiError('VALIDATION_ERROR', 'ttsRemoteConsent 必须是布尔值')
      }
      patch.ttsRemoteConsent = source.ttsRemoteConsent
    }
    assertNoSecretKeys(patch, 'settings')
    void existing
    return patch
  }

  private validateSourceAssets(value: unknown): void {
    if (!Array.isArray(value) || !this.assets) return
    for (const item of value) {
      if (typeof item !== 'string') continue
      const asset = this.assets.getById(item)
      if (!asset || asset.deletedAt) {
        throw new OpenMontageApiError('VALIDATION_ERROR', `引用的素材不存在: ${redactBridgeText(item)}`)
      }
      if (isPrivateAsset(asset)) {
        throw new OpenMontageApiError('FORBIDDEN', '私有素材不能引用到视频项目')
      }
    }
  }

  private resolveArtifactHash(projectId: string, stage: VideoStageRecord, provided: unknown): string {
    const expected = stage.checkpointHash && stage.checkpointHash.trim()
      ? stage.checkpointHash.trim()
      : this.computeStageArtifactsHash(projectId, stage)
    if (provided !== undefined) {
      const hash = requireNonEmptyString(provided, 'artifactHash', 128)
      if (hash !== expected) {
        throw new OpenMontageApiError('APPROVAL_HASH_MISMATCH', '审批产物哈希与当前待审批产物不一致', 409, { field: 'artifactHash' })
      }
    }
    return expected
  }

  private computeStageArtifactsHash(projectId: string, stage: VideoStageRecord): string {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: stage.stageKey })
      .filter((item) => item.artifactRevision === stage.stageRevision || stage.stageRevision > 0)
    if (!stage.checkpointRef && artifacts.length === 0) {
      throw new OpenMontageApiError('ARTIFACT_INVALID', '阶段尚无可批准的检查点或产物哈希')
    }
    return sha256Hex(canonicalJson({
      stageKey: stage.stageKey,
      stageRevision: stage.stageRevision,
      checkpointRef: stage.checkpointRef,
      artifacts: artifacts
        .map((item) => ({
          type: item.type,
          artifactRevision: item.artifactRevision,
          relativePath: item.relativePath,
          sha256: item.sha256,
        }))
        .sort((a, b) => `${a.type}:${a.relativePath}`.localeCompare(`${b.type}:${b.relativePath}`)),
    }))
  }

  private resolveBudgetHash(project: VideoProjectRecord, provided: unknown): string {
    const expected = sha256Hex(canonicalJson(project.settings.budget ?? null))
    if (provided !== undefined) {
      const hash = requireNonEmptyString(provided, 'budgetHash', 128)
      if (hash !== expected) {
        throw new OpenMontageApiError('APPROVAL_HASH_MISMATCH', '审批预算哈希与当前项目预算不一致', 409, { field: 'budgetHash' })
      }
    }
    return expected
  }

  private assertBudgetAvailable(project: VideoProjectRecord): void {
    this.assertCostProtectionAllows(project)
  }

  private assertCostProtectionAllows(project: VideoProjectRecord): void {
    if (project.status === 'needs_reconciliation') {
      throw new OpenMontageApiError(
        'COST_RECONCILIATION_REQUIRED',
        '项目处于待对账状态，禁止继续执行、恢复、重试或审批；请先核对远端任务与费用记录',
        409,
        { projectStatus: project.status },
      )
    }
    const costs = this.repo.listCosts(project.id)
    try {
      assertNoUnreconciledCosts(costs)
      const budget = parseStrictBudget(project.settings.budget)
      if (budget) assertBudgetAllowsAdditional(costs, budget)
    } catch (cause) {
      if (cause instanceof CostProtectionError) {
        throw new OpenMontageApiError(cause.code, cause.message, httpStatusForOpenMontageCode(cause.code), cause.details)
      }
      throw cause
    }
  }

  private reconcileCancelledCosts(projectId: string): { cancelled: number; unknown: number; needsReconciliation: boolean } {
    let cancelled = 0
    let unknown = 0
    for (const cost of this.repo.listCosts(projectId)) {
      if (cost.status === 'reserved') {
        this.repo.settleCost(cost.operationId, { status: 'cancelled' })
        cancelled += 1
      } else if (cost.status === 'submitted') {
        this.repo.settleCost(cost.operationId, { status: 'unknown' })
        unknown += 1
      }
    }
    return { cancelled, unknown, needsReconciliation: unknown > 0 }
  }

  private pickLegalStage(projectId: string, currentStage: string | null): VideoStageRecord {
    const stages = this.repo.listStages(projectId)
    const latestByKey = new Map<string, VideoStageRecord>()
    for (const stage of stages) {
      const existing = latestByKey.get(stage.stageKey)
      if (!existing || stage.stageRevision > existing.stageRevision) latestByKey.set(stage.stageKey, stage)
    }
    const legal = [...latestByKey.values()].filter((stage) => (
      ['pending', 'approved', 'failed', 'paused', 'cancelled'].includes(stage.status)
    ))
    if (legal.length === 0) {
      throw new OpenMontageApiError('NO_LEGAL_STAGE', '项目没有可执行的合法阶段')
    }
    if (currentStage) {
      const preferred = legal.find((stage) => stage.stageKey === currentStage)
      if (preferred) return preferred
    }
    return legal[0]
  }

  private latestStageRevision(projectId: string, stageKey: string): number {
    const stages = this.repo.listStages(projectId).filter((stage) => stage.stageKey === stageKey)
    if (stages.length === 0) throw new OpenMontageApiError('STAGE_NOT_FOUND', '视频阶段不存在')
    return stages.reduce((max, stage) => Math.max(max, stage.stageRevision), 0)
  }

  private requireProject(projectId: string): VideoProjectRecord {
    const id = requireNonEmptyString(projectId, 'projectId', 200)
    const project = this.repo.getProject(id)
    if (!project) throw new OpenMontageApiError('PROJECT_NOT_FOUND', '视频项目不存在')
    return project
  }

  private requireStage(projectId: string, stageKey: string, stageRevision: number): VideoStageRecord {
    const stage = this.repo.getStage(projectId, stageKey, stageRevision)
    if (!stage) throw new OpenMontageApiError('STAGE_NOT_FOUND', '视频阶段不存在')
    return stage
  }

  private findActiveStageTask(projectId: string): TaskRecord | null {
    const active = this.tasks.listActiveByKind('openmontage-stage')
      .filter((task) => taskPayloadProjectId(task) === projectId)
    return active[0] ?? null
  }
}

export function buildOpenMontageSnapshot(repo: VideoProjectRepository, projectId: string): JsonObject {
  const project = repo.getProject(projectId)
  if (!project) throw new OpenMontageApiError('PROJECT_NOT_FOUND', '视频项目不存在')
  const bounds = repo.eventSeqBounds(projectId)
  const stages = repo.listStages(projectId)
  const artifacts = repo.listArtifacts(projectId)
  const costs = repo.listCosts(projectId)
  const runs = repo.listRuns(projectId)
  const activeRun = repo.getActiveRun(projectId)
  const costSummary = buildCostSummary({ project, costs, artifacts, activeRun })
  const importRecord = repo.getProjectImport(projectId)
  const projectImport = importRecord
    ? buildProjectImportSummary(importRecord, (assetId) => repo.assetReferenceAvailability(assetId))
    : null
  const library = projectLibraryView(repo.getProjectLibraryBinding(projectId))
  const snapshot = {
    project,
    revision: project.revision,
    stages,
    artifacts,
    approvals: repo.listApprovals(projectId),
    costs,
    runs,
    activeRun,
    costSummary,
    ...(projectImport ? { import: projectImport } : {}),
    ...(library ? { library } : {}),
    lastEventSeq: bounds.latest,
  }
  return sanitizeForOutput(snapshot) as JsonObject
}

function stripClientRequestId(body: JsonObject): JsonObject {
  const { clientRequestId: _ignored, ...rest } = body
  void _ignored
  return rest
}

function deepCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function mapLibraryError(cause: unknown): unknown {
  if (cause instanceof LibraryError) {
    return new OpenMontageApiError(
      cause.code,
      cause.message,
      httpStatusForOpenMontageCode(cause.code),
      cause.details,
    )
  }
  return cause
}

function parseProjectImportSource(value: unknown) {
  try {
    return normalizeProjectImportSource(value)
  } catch (cause) {
    if (cause instanceof ProjectImportError) {
      throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422)
    }
    throw cause
  }
}

function parseProjectImportRetentionPolicy(value: unknown): OpenMontageImportRetentionPolicy {
  try {
    return normalizeImportRetentionPolicy(value)
  } catch (cause) {
    if (cause instanceof ProjectImportError) {
      throw new OpenMontageApiError('VALIDATION_ERROR', cause.message, 422)
    }
    throw cause
  }
}

export function sanitizeForOutput(value: unknown, depth = 0, state: { truncated: boolean } = { truncated: false }): unknown {
  if (typeof value === 'string') {
    const redacted = redactBridgeText(value)
    if (redacted.length > MAX_STRING_LENGTH) {
      state.truncated = true
      return `${redacted.slice(0, MAX_STRING_LENGTH)}…`
    }
    return redacted
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'boolean' || value === null || value === undefined) return value ?? null
  if (Array.isArray(value)) {
    if (value.length > 500) state.truncated = true
    return value.slice(0, 500).map((item) => sanitizeForOutput(item, depth + 1, state))
  }
  if (isPlainObject(value)) {
    if (depth >= 8) {
      state.truncated = true
      return '[TRUNCATED]'
    }
    const out: JsonObject = {}
    const keys = Object.keys(value)
    if (keys.length > 200) state.truncated = true
    for (const key of keys.slice(0, 200)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]'
        continue
      }
      out[key] = sanitizeForOutput(value[key], depth + 1, state)
    }
    if (state.truncated) out.truncated = true
    return out
  }
  return String(value)
}

function assertAllowedObject(value: unknown, allowedKeys: Set<string>, field: string): JsonObject {
  if (!isPlainObject(value)) throw new OpenMontageApiError('INVALID_BODY', `${field} 必须是 JSON 对象`)
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 包含不支持的字段: ${redactBridgeText(key)}`)
    }
  }
  return value
}

function assertNoSecretKeys(value: unknown, field: string): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecretKeys(item, `${field}[${index}]`))
    return
  }
  if (!isPlainObject(value)) return
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEY_PATTERN.test(key)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 不能包含敏感字段: ${redactBridgeText(key)}`)
    }
    assertNoSecretKeys(child, `${field}.${key}`)
  }
}

function requireClientRequestId(value: string): string {
  if (typeof value !== 'string') {
    throw new OpenMontageApiError('VALIDATION_ERROR', '缺少 clientRequestId 或 Idempotency-Key')
  }
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_CLIENT_REQUEST_ID_LENGTH || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new OpenMontageApiError('VALIDATION_ERROR', `clientRequestId 必须是 1-${MAX_CLIENT_REQUEST_ID_LENGTH} 个可打印字符`)
  }
  return trimmed
}

function requireNonEmptyString(value: unknown, field: string, maxLength = MAX_STRING_LENGTH): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 必须是非空字符串`)
  }
  const trimmed = value.trim()
  if (trimmed.length > maxLength) {
    throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 长度超过 ${maxLength}`)
  }
  return trimmed
}

function requireOptionalString(value: unknown, field: string, maxLength = MAX_STRING_LENGTH): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 必须是字符串`)
  const trimmed = value.trim()
  if (trimmed.length > maxLength) {
    throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 长度超过 ${maxLength}`)
  }
  return trimmed
}

function requirePositiveInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 必须是正整数`)
  }
  return value
}

function requirePriority(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < -100 || value > 100) {
    throw new OpenMontageApiError('VALIDATION_ERROR', 'priority 必须是 -100 到 100 之间的整数')
  }
  return value
}

function parseBudget(value: unknown): JsonObject {
  const budget = assertAllowedObject(value, BUDGET_KEYS, 'budget')
  assertNoSecretKeys(budget, 'budget')
  const currency = requireNonEmptyString(budget.currency, 'budget.currency', 3)
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new OpenMontageApiError('VALIDATION_ERROR', 'budget.currency 必须是 3 位大写货币代码')
  }
  if (typeof budget.capMinor !== 'number' || !Number.isInteger(budget.capMinor) || budget.capMinor < 0) {
    throw new OpenMontageApiError('VALIDATION_ERROR', 'budget.capMinor 必须是非负整数最小货币单位')
  }
  const requirePaidApproval = budget.requirePaidApproval === undefined ? true : budget.requirePaidApproval
  if (typeof requirePaidApproval !== 'boolean') {
    throw new OpenMontageApiError('VALIDATION_ERROR', 'budget.requirePaidApproval 必须是布尔值')
  }
  return { currency, capMinor: budget.capMinor, requirePaidApproval }
}

function parseSourceAssetIds(value: unknown): string[] {
  if (!Array.isArray(value)) throw new OpenMontageApiError('VALIDATION_ERROR', 'sourceAssetIds 必须是数组')
  if (value.length > 200) throw new OpenMontageApiError('VALIDATION_ERROR', 'sourceAssetIds 数量超过 200')
  const ids: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const id = requireNonEmptyString(item, 'sourceAssetIds[]', 200)
    if (!seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  return ids
}

function parseProviderPreferences(value: unknown): JsonObject {
  if (!isPlainObject(value)) throw new OpenMontageApiError('VALIDATION_ERROR', 'providerPreferences 必须是 JSON 对象')
  assertNoSecretKeys(value, 'providerPreferences')
  const entries = Object.entries(value)
  if (entries.length > 50) throw new OpenMontageApiError('VALIDATION_ERROR', 'providerPreferences 字段过多')
  const out: JsonObject = {}
  for (const [key, raw] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(key)) {
      throw new OpenMontageApiError('VALIDATION_ERROR', `providerPreferences 键名不合法: ${redactBridgeText(key)}`)
    }
    out[key] = requireNonEmptyString(raw, `providerPreferences.${key}`, 200)
  }
  return out
}

function parseResearchSources(value: unknown): JsonObject[] {
  try {
    return normalizeResearchSources(value) as unknown as JsonObject[]
  } catch (cause) {
    if (cause instanceof ResearchError) {
      throw new OpenMontageApiError('RESEARCH_SOURCES_INVALID', cause.message, 422, cause.details)
    }
    throw cause
  }
}

function parseBooleanQuery(value: string | null | undefined, field: string): boolean | undefined {
  if (value === null || value === undefined || value.trim() === '') return undefined
  const normalized = value.trim().toLowerCase()
  if (['1', 'true'].includes(normalized)) return true
  if (['0', 'false'].includes(normalized)) return false
  throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 必须是 true 或 false`)
}

function parseIntegerQuery(
  value: string | null | undefined,
  field: string,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === null || value === undefined || value.trim() === '') return fallback
  if (!/^\d+$/.test(value.trim())) throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 必须是非负整数`)
  const parsed = Number(value.trim())
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new OpenMontageApiError('VALIDATION_ERROR', `${field} 超出允许范围`)
  }
  return parsed
}

function taskPayloadProjectId(task: TaskRecord): string | null {
  const payload = task.queuePayload
  if (!isPlainObject(payload)) return null
  return typeof payload.projectId === 'string' ? payload.projectId : null
}

function taskPayloadStageKey(task: TaskRecord): string | null {
  const payload = task.queuePayload
  if (!isPlainObject(payload)) return null
  return typeof payload.stageKey === 'string' ? payload.stageKey : null
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return 'null'
}
