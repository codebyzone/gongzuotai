/**
 * OpenMontage Host API client: status probe, pipeline preflight, project
 * list/create/detail. All routes require the Harness-authenticated Host.
 */

import { BASE, HostError, apiFetch } from './client'
import type {
  OpenMontageBatchBudget,
  OpenMontageBatchAllocation,
  OpenMontageProductionBatchView,
} from '../../../shared/openmontage/batch'
import type {
  OpenMontageRenderAspect,
  OpenMontageRenderOutput,
  OpenMontageRenderRuntimeCatalog,
  OpenMontageRenderRuntimeId,
  OpenMontageRenderSourceSummary,
} from '../../../shared/openmontage/batch'
import type { OpenMontagePlatformSupport } from '../../../shared/openmontage/platformSupport'
import type { OpenMontageDiagnosticsResponse } from '../../../shared/openmontage/observability'

export type { OpenMontagePlatformSupport, OpenMontagePlatformSupportStatus } from '../../../shared/openmontage/platformSupport'
export type {
  OpenMontageCacheStats,
  OpenMontageCommercialReservation,
  OpenMontageCostSummary as OpenMontageDiagnosticsCostSummary,
  OpenMontageDiagnosticsResponse,
  OpenMontageOperationMetric,
  OpenMontageResourceGuardStats,
  OpenMontageResourceIssue,
  OpenMontageResourcePolicy,
  OpenMontageResourceSnapshot,
  OpenMontageStagePerformance,
  OpenMontageStorageStats,
  OpenMontageTokenUsageSummary,
} from '../../../shared/openmontage/observability'

export type {
  OpenMontageBatchStatus,
  OpenMontageBatchItemStatus,
  OpenMontageBatchBudget,
  OpenMontageBatchAllocation,
  OpenMontageProductionBatchItem,
  OpenMontageProductionBatchItemView,
  OpenMontageProductionBatchSummary,
  OpenMontageProductionBatchView,
  OpenMontageRenderRuntimeId,
  OpenMontageRenderRuntimeStatus,
  OpenMontageRenderRuntimeCatalog,
  OpenMontageRenderAspect,
  OpenMontageRenderOutputKind,
  OpenMontageRenderOutput,
  OpenMontageRenderSourceSummary,
} from '../../../shared/openmontage/batch'
import type {
  OpenMontageImportRetentionPolicy,
  OpenMontageImportSourceInput,
  OpenMontageImportSourceStatus,
  OpenMontageImportSourceType,
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from '../../../shared/openmontage/import'
import type {
  ImportOpenMontageGzhProjectInput,
  ImportOpenMontageGzhProjectResult,
  OpenMontageGzhImportDetail,
} from '../../../shared/openmontage/gzhImport'
import type {
  ImportOpenMontageComicProjectInput,
  ImportOpenMontageComicProjectResult,
  OpenMontageComicImportDetail,
  OpenMontageComicMotionState,
  RenderOpenMontageComicMotionInput,
  RenderOpenMontageComicMotionResult,
} from '../../../shared/openmontage/comicImport'
import type {
  ApproveOpenMontageHotspotImportInput,
  ApproveOpenMontageHotspotImportResult,
  ImportOpenMontageHotspotProjectInput,
  ImportOpenMontageHotspotProjectResult,
  OpenMontageHotspotImportDetail,
} from '../../../shared/openmontage/hotspotImport'
import type {
  ImportOpenMontageStorybookProjectInput,
  ImportOpenMontageStorybookProjectResult,
  OpenMontageStorybookImportDetail,
  OpenMontageStorybookMotionState,
  RenderOpenMontageStorybookMotionInput,
  RenderOpenMontageStorybookMotionResult,
} from '../../../shared/openmontage/storybookImport'
import type {
  ImportOpenMontageGithubPromoProjectInput,
  ImportOpenMontageGithubPromoProjectResult,
  OpenMontageGithubPromoImportDetail,
  OpenMontageGithubPromoRenderState,
  RenderOpenMontageGithubPromoInput,
  RenderOpenMontageGithubPromoResult,
} from '../../../shared/openmontage/githubPromo'
import type {
  ImportOpenMontageReferenceProjectInput,
  ImportOpenMontageReferenceProjectResult,
  OpenMontageReferenceImportDetail,
  OpenMontageReferencePreviewState,
  RenderOpenMontageReferencePreviewInput,
  RenderOpenMontageReferencePreviewResult,
} from '../../../shared/openmontage/referenceAnalysis'
import type {
  ImportOpenMontageScreenDemoProjectInput,
  ImportOpenMontageScreenDemoProjectResult,
  OpenMontageScreenDemoImportDetail,
  OpenMontageScreenDemoRenderState,
  RenderOpenMontageScreenDemoInput,
  RenderOpenMontageScreenDemoResult,
} from '../../../shared/openmontage/screenDemo'

import type {
  ImportOpenMontageAnimationProjectInput,
  ImportOpenMontageAnimationProjectResult,
  OpenMontageAnimationImportDetail,
  OpenMontageAnimationRenderState,
  RedoOpenMontageAnimationShotInput,
  RedoOpenMontageAnimationShotResult,
  RenderOpenMontageAnimationInput,
  RenderOpenMontageAnimationResult,
} from '../../../shared/openmontage/animation'
import type {
  ImportOpenMontageMediaPipelineProjectInput,
  ImportOpenMontageMediaPipelineResult,
  OpenMontageMediaPipelineImportDetail,
  OpenMontageMediaPipelineRenderState,
  RenderOpenMontageMediaPipelineInput,
  RenderOpenMontageMediaPipelineResult,
} from '../../../shared/openmontage/mediaPipeline'
import type {
  ImportOpenMontageClipPipelineProjectInput,
  ImportOpenMontageClipPipelineResult,
  OpenMontageClipPipelineImportDetail,
  OpenMontageClipPipelineRenderState,
  RenderOpenMontageClipPipelineInput,
  RenderOpenMontageClipPipelineResult,
} from '../../../shared/openmontage/clipPipeline'
import type {
  ImportOpenMontageSpokespersonProjectInput,
  OpenMontageSpokespersonImportDetail,
  OpenMontageSpokespersonImportResult,
  RenderOpenMontageSpokespersonInput,
  RenderOpenMontageSpokespersonResult,
} from '../../../shared/openmontage/spokespersonPipeline'
import type {
  ImportOpenMontageLocalizationDubProjectInput,
  OpenMontageLocalizationDubImportDetail,
  OpenMontageLocalizationDubImportResult,
  RenderOpenMontageLocalizationDubInput,
  RenderOpenMontageLocalizationDubResult,
} from '../../../shared/openmontage/localizationDub'
import type {
  CreateOpenMontageLibraryAssetInput,
  CreateOpenMontageLibrarySeriesInput,
  CreateOpenMontageLibraryTemplateInput,
  CreateOpenMontageProjectsBatchInput,
  OpenMontageLibraryAssetRefInput,
  OpenMontageLibraryCatalog,
  OpenMontageProjectAssetAttachment,
  OpenMontageProjectLibraryBindingView,
  OpenMontageProjectSeriesAttachment,
  OpenMontageProjectTemplateAttachment,
  UpdateOpenMontageLibraryAssetInput,
  UpdateOpenMontageLibrarySeriesInput,
  UpdateOpenMontageLibraryTemplateInput,
} from '../../../shared/openmontage/library'

export type {
  CreateOpenMontageLibraryAssetInput,
  CreateOpenMontageLibrarySeriesInput,
  CreateOpenMontageLibraryTemplateInput,
  CreateOpenMontageProjectsBatchInput,
  OpenMontageLibraryAsset,
  OpenMontageLibraryAssetKind,
  OpenMontageLibraryAssetRefInput,
  OpenMontageLibraryAssetVersion,
  OpenMontageLibraryCatalog,
  OpenMontageLibrarySeries,
  OpenMontageLibraryTemplate,
  OpenMontageLibraryTemplateCostPolicy,
  OpenMontageLibraryTemplateSettings,
  OpenMontageLibraryTemplateVersion,
  OpenMontageProjectAssetAttachment,
  OpenMontageProjectLibraryBindingSnapshot,
  OpenMontageProjectLibraryBindingView,
  OpenMontageProjectSeriesAttachment,
  OpenMontageProjectTemplateAttachment,
  UpdateOpenMontageLibraryAssetInput,
  UpdateOpenMontageLibrarySeriesInput,
  UpdateOpenMontageLibraryTemplateInput,
} from '../../../shared/openmontage/library'

export type {
  ImportOpenMontageMediaPipelineProjectInput,
  ImportOpenMontageMediaPipelineResult,
  OpenMontageMediaBeat,
  OpenMontageMediaBeatInput,
  OpenMontageMediaBudgetPlan,
  OpenMontageMediaLicenseRecord,
  OpenMontageMediaManifestInfo,
  OpenMontageMediaMaterial,
  OpenMontageMediaMaterialInput,
  OpenMontageMediaMaterialRole,
  OpenMontageMediaMusicPlan,
  OpenMontageMediaMusicPlanInput,
  OpenMontageMediaPipeline,
  OpenMontageMediaPipelineCapabilities,
  OpenMontageMediaPipelineExtraction,
  OpenMontageMediaPipelineImportDetail,
  OpenMontageMediaPipelineRenderOutput,
  OpenMontageMediaPipelineRenderState,
  OpenMontageMediaProviderStatus,
  OpenMontageMediaRenderOptions,
  OpenMontageMediaStory,
  OpenMontageMediaTemplateAvailability,
  RenderOpenMontageMediaPipelineInput,
  RenderOpenMontageMediaPipelineResult,
} from '../../../shared/openmontage/mediaPipeline'

export type {
  ImportOpenMontageClipPipelineProjectInput,
  ImportOpenMontageClipPipelineResult,
  OpenMontageClipAspectRatio,
  OpenMontageClipCandidate,
  OpenMontageClipCandidateRenderOutput,
  OpenMontageClipLanguage,
  OpenMontageClipLicenseRecord,
  OpenMontageClipPipeline,
  OpenMontageClipPipelineCapabilities,
  OpenMontageClipPipelineExtraction,
  OpenMontageClipPipelineImportDetail,
  OpenMontageClipPipelineRenderOutput,
  OpenMontageClipPipelineRenderState,
  OpenMontageClipProviderStatus,
  OpenMontageClipRenderOptions,
  OpenMontageClipSourceVideo,
  OpenMontageClipSourceVideoInput,
  OpenMontageClipSubtitleLine,
  OpenMontageClipSubtitlePolicy,
  OpenMontageClipTemplateAvailability,
  OpenMontageClipTranscript,
  OpenMontageClipTranscriptInput,
  OpenMontageClipTranscriptOrigin,
  OpenMontageClipTranscriptSegment,
  RenderOpenMontageClipPipelineInput,
  RenderOpenMontageClipPipelineResult,
} from '../../../shared/openmontage/clipPipeline'

export type {
  ImportOpenMontageSpokespersonProjectInput,
  OpenMontageSpokespersonAspectRatio,
  OpenMontageSpokespersonAuthorization,
  OpenMontageSpokespersonAuthorizationInput,
  OpenMontageSpokespersonAvatarProviderProbe,
  OpenMontageSpokespersonCapabilities,
  OpenMontageSpokespersonEditPlan,
  OpenMontageSpokespersonEditSegment,
  OpenMontageSpokespersonExtraction,
  OpenMontageSpokespersonImportDetail,
  OpenMontageSpokespersonImportResult,
  OpenMontageSpokespersonLipSyncCapability,
  OpenMontageSpokespersonLipSyncReview,
  OpenMontageSpokespersonPath,
  OpenMontageSpokespersonPipeline,
  OpenMontageSpokespersonProviderStatus,
  OpenMontageSpokespersonRenderOptions,
  OpenMontageSpokespersonRenderOutput,
  OpenMontageSpokespersonRenderState,
  OpenMontageSpokespersonSourceVideoInput,
  OpenMontageSpokespersonTemplateAvailability,
  OpenMontageSpokespersonTranscriptInput,
  RenderOpenMontageSpokespersonInput,
  RenderOpenMontageSpokespersonResult,
} from '../../../shared/openmontage/spokespersonPipeline'

export type {
  ImportOpenMontageLocalizationDubProjectInput,
  ImportOpenMontageLocalizationDubResult,
  OpenMontageDubAlignmentPlan,
  OpenMontageDubAlignmentSegment,
  OpenMontageDubAspectRatio,
  OpenMontageDubCapabilities,
  OpenMontageDubConsent,
  OpenMontageDubConsentInput,
  OpenMontageDubLanguage,
  OpenMontageDubLipSyncCapability,
  OpenMontageDubProviderStatus,
  OpenMontageDubRenderOutput,
  OpenMontageDubReview,
  OpenMontageDubSegmentRenderResult,
  OpenMontageDubSourceVideoInput,
  OpenMontageDubTemplateAvailability,
  OpenMontageDubTranscriptInput,
  OpenMontageDubTranslation,
  OpenMontageDubTranslationBackendInfo,
  OpenMontageDubTranslationSegment,
  OpenMontageDubTtsProviderOption,
  OpenMontageDubTtsVoice,
  OpenMontageLocalizationDubExtraction,
  OpenMontageLocalizationDubImportDetail,
  OpenMontageLocalizationDubImportResult,
  OpenMontageLocalizationDubRenderOptions,
  OpenMontageLocalizationDubRenderState,
  RenderOpenMontageLocalizationDubInput,
  RenderOpenMontageLocalizationDubResult,
} from '../../../shared/openmontage/localizationDub'

export type {
  ImportOpenMontageAnimationProjectInput,
  OpenMontageAnimationActionInput,
  OpenMontageAnimationCameraInput,
  OpenMontageAnimationCameraMove,
  OpenMontageAnimationDimension,
  OpenMontageAnimationPipeline,
  OpenMontageAnimationAspectRatio,
  ImportOpenMontageAnimationProjectResult,
  OpenMontageAnimationActionTimeline,
  OpenMontageAnimationArtifacts,
  OpenMontageAnimationCapabilities,
  OpenMontageAnimationCharacterDesign,
  OpenMontageAnimationCharacterInput,
  OpenMontageAnimationCharacterReference,
  OpenMontageAnimationCharacterSpec,
  OpenMontageAnimationExtraction,
  OpenMontageAnimationImportDetail,
  OpenMontageAnimationManifestInfo,
  OpenMontageAnimationManifestPlaybooks,
  OpenMontageAnimationManifestStage,
  OpenMontageAnimationPoseLibrary,
  OpenMontageAnimationQAReport,
  OpenMontageAnimationRenderOptions,
  OpenMontageAnimationRenderOutput,
  OpenMontageAnimationRenderState,
  OpenMontageAnimationRigPlan,
  OpenMontageAnimationScene,
  OpenMontageAnimationSceneInput,
  OpenMontageAnimationShotActionOverride,
  OpenMontageAnimationShotAttempt,
  OpenMontageAnimationShotState,
  OpenMontageAnimationShotTweak,
  RedoOpenMontageAnimationShotInput,
  RedoOpenMontageAnimationShotResult,
  RenderOpenMontageAnimationInput,
  RenderOpenMontageAnimationResult,
} from '../../../shared/openmontage/animation'

export type {
  ImportOpenMontageGzhProjectInput,
  ImportOpenMontageGzhProjectResult,
  OpenMontageGzhExtraction,
  OpenMontageGzhImageReference,
  OpenMontageGzhImportDetail,
  OpenMontageGzhNarrationSegment,
  OpenMontageGzhSourceReference,
  OpenMontageGzhStoryboardScene,
} from '../../../shared/openmontage/gzhImport'

export type {
  ImportOpenMontageComicProjectInput,
  ImportOpenMontageComicProjectResult,
  OpenMontageComicCharacterReference,
  OpenMontageComicDialogueLine,
  OpenMontageComicExtraction,
  OpenMontageComicImportDetail,
  OpenMontageComicMotionAttempt,
  OpenMontageComicMotionMode,
  OpenMontageComicMotionOutput,
  OpenMontageComicMotionShotState,
  OpenMontageComicMotionSpec,
  OpenMontageComicMotionState,
  OpenMontageComicShot,
  OpenMontageComicStyleReference,
  RenderOpenMontageComicMotionInput,
  RenderOpenMontageComicMotionResult,
} from '../../../shared/openmontage/comicImport'

export type {
  ApproveOpenMontageHotspotImportInput,
  ApproveOpenMontageHotspotImportResult,
  ImportOpenMontageHotspotProjectInput,
  ImportOpenMontageHotspotProjectResult,
  OpenMontageHotspotExtraction,
  OpenMontageHotspotFact,
  OpenMontageHotspotFactSummary,
  OpenMontageHotspotImportDetail,
  OpenMontageHotspotNarrationSegment,
  OpenMontageHotspotSource,
  OpenMontageHotspotStoryboardShot,
  OpenMontageHotspotVerificationState,
} from '../../../shared/openmontage/hotspotImport'

export type {
  ImportOpenMontageStorybookProjectInput,
  ImportOpenMontageStorybookProjectResult,
  OpenMontageStorybookAudioRef,
  OpenMontageStorybookAudioSummary,
  OpenMontageStorybookCharacter,
  OpenMontageStorybookExtraction,
  OpenMontageStorybookImportDetail,
  OpenMontageStorybookLanguages,
  OpenMontageStorybookMotionAttempt,
  OpenMontageStorybookMotionMode,
  OpenMontageStorybookMotionOutput,
  OpenMontageStorybookMotionPageState,
  OpenMontageStorybookMotionSpec,
  OpenMontageStorybookMotionState,
  OpenMontageStorybookPage,
  OpenMontageStorybookPrivateMaterial,
  OpenMontageStorybookStyle,
  OpenMontageStorybookTranslationRef,
  OpenMontageStorybookVariant,
  RenderOpenMontageStorybookMotionInput,
  RenderOpenMontageStorybookMotionResult,
} from '../../../shared/openmontage/storybookImport'

export type {
  ImportOpenMontageGithubPromoProjectInput,
  ImportOpenMontageGithubPromoProjectResult,
  OpenMontageGithubPromoAspectRatio,
  OpenMontageGithubPromoExtraction,
  OpenMontageGithubPromoFeature,
  OpenMontageGithubPromoFeatureSource,
  OpenMontageGithubPromoImportDetail,
  OpenMontageGithubPromoLanguageAvailability,
  OpenMontageGithubPromoLicense,
  OpenMontageGithubPromoReadmeInfo,
  OpenMontageGithubPromoRenderOptions,
  OpenMontageGithubPromoRenderOutput,
  OpenMontageGithubPromoRenderState,
  OpenMontageGithubPromoRepoRef,
  OpenMontageGithubPromoScript,
  OpenMontageGithubPromoScriptScene,
  OpenMontageGithubPromoSubtitleLanguage,
  OpenMontageGithubPromoVisual,
  OpenMontageGithubPromoVisualInput,
  RenderOpenMontageGithubPromoInput,
  RenderOpenMontageGithubPromoResult,
} from '../../../shared/openmontage/githubPromo'

export type {
  ImportOpenMontageReferenceProjectInput,
  ImportOpenMontageReferenceProjectResult,
  OpenMontageReferenceAnalysisReport,
  OpenMontageReferenceConcept,
  OpenMontageReferenceConceptId,
  OpenMontageReferenceContactSheet,
  OpenMontageReferenceExtraction,
  OpenMontageReferenceFiveAspect,
  OpenMontageReferenceImportDetail,
  OpenMontageReferenceKeyframe,
  OpenMontageReferenceMediaInfo,
  OpenMontageReferencePreviewOptions,
  OpenMontageReferencePreviewOutput,
  OpenMontageReferencePreviewState,
  OpenMontageReferenceRhythmInfo,
  OpenMontageReferenceShot,
  OpenMontageReferenceShotsInfo,
  OpenMontageReferenceSourceInfo,
  OpenMontageReferenceTranscriptInfo,
  OpenMontageReferenceTranscriptSegment,
  RenderOpenMontageReferencePreviewInput,
  RenderOpenMontageReferencePreviewResult,
} from '../../../shared/openmontage/referenceAnalysis'

export type {
  ImportOpenMontageScreenDemoProjectInput,
  ImportOpenMontageScreenDemoProjectResult,
  OpenMontageScreenDemoCapture,
  OpenMontageScreenDemoCaptureMode,
  OpenMontageScreenDemoCaptureTool,
  OpenMontageScreenDemoExtraction,
  OpenMontageScreenDemoImportDetail,
  OpenMontageScreenDemoManifestInfo,
  OpenMontageScreenDemoManifestMode,
  OpenMontageScreenDemoManifestStage,
  OpenMontageScreenDemoMaskStyle,
  OpenMontageScreenDemoNarration,
  OpenMontageScreenDemoNarrationLanguage,
  OpenMontageScreenDemoPrivacy,
  OpenMontageScreenDemoRecording,
  OpenMontageScreenDemoRedaction,
  OpenMontageScreenDemoRedactionInput,
  OpenMontageScreenDemoRegion,
  OpenMontageScreenDemoRegionInput,
  OpenMontageScreenDemoRenderOptions,
  OpenMontageScreenDemoRenderOutput,
  OpenMontageScreenDemoRenderState,
  OpenMontageScreenDemoStep,
  OpenMontageScreenDemoStepInput,
  RenderOpenMontageScreenDemoInput,
  RenderOpenMontageScreenDemoResult,
} from '../../../shared/openmontage/screenDemo'

export type OpenMontageProjectStatus =
  | 'draft'
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'paused'
  | 'needs_reconciliation'
  | 'failed'
  | 'cancelling'
  | 'cancelled'
  | 'succeeded'

export interface OpenMontageBudget {
  currency?: string
  capMinor?: number
  requirePaidApproval?: boolean
}

export interface OpenMontageProjectSettings {
  topic?: string
  language?: string
  durationSec?: number
  aspectRatio?: string
  fps?: number
  budget?: OpenMontageBudget
  sourceAssetIds?: string[]
  providerPreferences?: Record<string, unknown>
  researchSources?: unknown[]
  ttsVoiceId?: string
  ttsRemoteConsent?: boolean
  series?: OpenMontageProjectSeriesAttachment
  template?: OpenMontageProjectTemplateAttachment
  libraryAssets?: OpenMontageProjectAssetAttachment[]
}

export interface OpenMontageProjectRecord {
  id: string
  title: string
  pipeline: string
  engineCommit: string
  manifestHash: string
  agentKind: string
  revision: number
  status: OpenMontageProjectStatus
  currentStage: string | null
  sourceType: string | null
  sourceId: string | null
  sourceRevision: number | null
  settings: OpenMontageProjectSettings
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export interface OpenMontageStageRecord {
  projectId: string
  stageKey: string
  stageRevision: number
  status: string
  taskId: string | null
  checkpointRef: string | null
  checkpointHash: string | null
  attempt: number
  errorCode: string | null
  updatedAt: string
}

export interface OpenMontageArtifactRecord {
  id: string
  projectId: string
  stageKey: string
  type: string
  artifactRevision: number
  relativePath: string
  sha256: string
  mime: string
  sizeBytes: number
  metadata: Record<string, unknown>
  assetId: string | null
  createdAt: string
}

export interface OpenMontageApprovalRecord {
  id: string
  projectId: string
  stageKey: string
  stageRevision: number
  decision: string
  actor: string
  artifactHash: string
  budgetHash: string
  comment: string
  approvedAt: string
}

export interface OpenMontageCostRecord {
  id: string
  projectId: string
  operationId: string
  provider: string
  currency: string
  estimatedMinor: number
  reservedMinor: number
  actualMinor: number | null
  status: string
  remoteJobId: string | null
  createdAt: string
  updatedAt: string
}

export interface OpenMontageRunRecord {
  runId: string
  projectId: string
  stageKey: string
  stageRevision: number
  taskId: string | null
  leaseOwner: string | null
  leaseExpiresAt: string | null
  status: string
  remoteRef: string | null
  createdAt: string
  updatedAt: string
}

export interface OpenMontageStrictCostBudget {
  currency: string
  capMinor: number
  requirePaidApproval: boolean
}

export interface OpenMontageCostOperationProtection {
  operationId: string
  provider: string
  currency: string
  status: string
  estimatedMinor: number
  reservedMinor: number
  actualMinor: number | null
  remoteJobId: string | null
  active: boolean
  unknown: boolean
  duplicateRetryBlocked: boolean
  retryableAfterFailure: boolean
  remoteUnreconciled: boolean
}

export interface OpenMontageCostProviderSummary {
  provider: string
  currency: string
  estimatedMinor: number
  reservedMinor: number
  confirmedMinor: number
  unknownMinor: number
  committedMinor: number
  entryCount: number
  activeCount: number
  unknownCount: number
  remoteUnreconciledCount: number
  duplicateRetryBlockedCount: number
}

export interface OpenMontageCostCurrencySummary {
  currency: string
  estimatedMinor: number
  reservedMinor: number
  confirmedMinor: number
  unknownMinor: number
  committedMinor: number
  budgetCapMinor: number | null
  remainingMinor: number | null
  overByMinor: number
  overBudget: boolean
  entryCount: number
  activeCount: number
  unknownCount: number
  remoteUnreconciledCount: number
  duplicateRetryBlockedCount: number
  statusCounts: Record<string, number>
  providers: OpenMontageCostProviderSummary[]
}

export interface OpenMontagePlannedCostItem {
  stage: string
  tool: string
  operation: string
  provider: string
  currency: string
  estimatedMinor: number
  priceStatus: string
  quantity: number | null
  note: string | null
}

export interface OpenMontagePlannedUnknownCostItem {
  stage: string
  tool: string
  operation: string
  provider: string
  priceStatus: string
  reason: string
}

export interface OpenMontagePlannedPaidTool {
  tool: string
  provider: string
  priceStatus: string
  currency: string | null
  estimatedMinor: number
}

export interface OpenMontagePlannedCostSummary {
  artifactId: string | null
  artifactRevision: number | null
  artifactStageKey: string | null
  approved: boolean
  approvalId: string | null
  costModelPresent: boolean
  costModelCurrency: string | null
  pricedItems: OpenMontagePlannedCostItem[]
  unknownItems: OpenMontagePlannedUnknownCostItem[]
  estimatedByCurrency: Array<{ currency: string; estimatedMinor: number; itemCount: number }>
  unknownPriceCount: number
  paidTools: OpenMontagePlannedPaidTool[]
  budgetHash: string | null
  providerPreferencesHash: string | null
  inputHash: string | null
}

export interface OpenMontageCostProtectionIssue {
  code: string
  severity: 'block' | 'approval_required' | 'warning'
  title: string
  message: string
  details: Record<string, unknown>
}

export interface OpenMontageCostProtectionState {
  blocked: boolean
  requiresApproval: boolean
  issues: OpenMontageCostProtectionIssue[]
  budgetChanged: boolean
  providerChanged: boolean
  paidToolsPendingApproval: OpenMontagePlannedPaidTool[]
  approvedPaidToolCount: number
  approvedUnknownPriceCount: number
}

export interface OpenMontageCostSummary {
  budget: OpenMontageStrictCostBudget | null
  budgetInvalid: boolean
  currencies: OpenMontageCostCurrencySummary[]
  primaryCurrency: string | null
  operations: OpenMontageCostOperationProtection[]
  statusCounts: Record<string, number>
  planned: OpenMontagePlannedCostSummary | null
  protections: OpenMontageCostProtectionState
}

export interface OpenMontageSnapshot {
  project: OpenMontageProjectRecord
  revision: number
  stages: OpenMontageStageRecord[]
  artifacts: OpenMontageArtifactRecord[]
  approvals: OpenMontageApprovalRecord[]
  costs: OpenMontageCostRecord[]
  runs: OpenMontageRunRecord[]
  activeRun: OpenMontageRunRecord | null
  costSummary?: OpenMontageCostSummary
  import?: OpenMontageProjectImportSummary
  library?: OpenMontageProjectLibraryBindingView
  lastEventSeq: number
  paidCalls?: false
}

export interface OpenMontagePipelineStage {
  name: string
  requiredArtifactsIn?: string[]
  optionalArtifactsIn?: string[]
  produces?: string[]
  requiredTools?: string[]
  optionalTools?: string[]
  humanApprovalDefault?: boolean
}

export interface OpenMontagePipelineSummary {
  name: string
  version: string | null
  description: string | null
  category: string | null
  stability: string | null
  manifestHash: string | null
  valid: boolean
  available: boolean
  errors: string[]
  disabledReasons: string[]
  stages: OpenMontagePipelineStage[]
  requiredTools: string[]
  optionalTools: string[]
  paidCalls?: false
}

export interface OpenMontagePipelineList {
  available: boolean
  reason: string | null
  pipelines: OpenMontagePipelineSummary[]
  engine?: { engineReady: boolean; renderReady: boolean; issues: string[] } | null
  agent?: { available: boolean; reason: string | null } | null
  runtimeWarnings?: string[]
  paidCalls?: false
}

export type OpenMontageStatusEngine =
  | OpenMontageEngineDiagnostics
  | { engineReady?: boolean; renderReady?: boolean; agentReady?: boolean; issues?: string[] }

export interface OpenMontageStatus {
  engine: OpenMontageStatusEngine | null
  install: OpenMontageInstallProgress | null
  engineConfigs: unknown[]
  agentRunner: { available: boolean; reason?: string | null }
  paidCalls: false
}

export interface OpenMontageProjectListResult {
  projects: OpenMontageProjectRecord[]
  pagination: { limit: number; offset: number; count: number; hasMore: boolean; nextOffset: number | null }
  paidCalls?: false
}

export interface CreateOpenMontageProjectInput {
  clientRequestId: string
  title: string
  pipeline?: string
  topic?: string
  language?: string
  durationSec?: number
  aspectRatio?: string
  fps?: number
  budget?: OpenMontageBudget
  seriesId?: string
  templateId?: string
  templateVersion?: number
  libraryAssets?: OpenMontageLibraryAssetRefInput[]
}

export interface CreateOpenMontageProjectResult {
  project: OpenMontageProjectRecord
  snapshot: OpenMontageSnapshot
  duplicate?: boolean
  paidCalls?: false
}

export interface CreateOpenMontageProjectsBatchResult {
  batchId: string
  count: number
  projects: OpenMontageProjectRecord[]
  runStarted: false
  library: {
    hash: string
    seriesId: string | null
    templateId: string
    templateVersion: number
    assetCount: number
  }
  duplicate?: boolean
  paidCalls?: false
}

export interface OpenMontageLibrarySeriesResult {
  series: import('../../../shared/openmontage/library').OpenMontageLibrarySeries
  duplicate?: boolean
  paidCalls?: false
}

export interface OpenMontageLibraryAssetResult {
  asset: import('../../../shared/openmontage/library').OpenMontageLibraryAsset
  duplicate?: boolean
  paidCalls?: false
}

export interface OpenMontageLibraryTemplateResult {
  template: import('../../../shared/openmontage/library').OpenMontageLibraryTemplate
  duplicate?: boolean
  paidCalls?: false
}

export function getOpenMontageStatus(): Promise<OpenMontageStatus> {
  return apiFetch<OpenMontageStatus>('.openmontage.status')
}

export function listOpenMontagePipelines(refresh = false): Promise<OpenMontagePipelineList> {
  return apiFetch<OpenMontagePipelineList>(`.openmontage.pipelines${refresh ? '?refresh=true' : ''}`)
}

export function listOpenMontageProjects(input?: {
  status?: OpenMontageProjectStatus | ''
  includeArchived?: boolean
  limit?: number
  offset?: number
}): Promise<OpenMontageProjectListResult> {
  const params = new URLSearchParams()
  if (input?.status) params.set('status', input.status)
  if (input?.includeArchived) params.set('includeArchived', 'true')
  if (input?.limit !== undefined) params.set('limit', String(input.limit))
  if (input?.offset !== undefined) params.set('offset', String(input.offset))
  const query = params.toString()
  return apiFetch<OpenMontageProjectListResult>(`.openmontage.projects${query ? `?${query}` : ''}`)
}

export function createOpenMontageProject(input: CreateOpenMontageProjectInput): Promise<CreateOpenMontageProjectResult> {
  return postOpenMontageWithClientRequestId<CreateOpenMontageProjectResult>('.openmontage.projects', input)
}

export function createOpenMontageProjectsBatch(
  input: CreateOpenMontageProjectsBatchInput,
): Promise<CreateOpenMontageProjectsBatchResult> {
  return postOpenMontageWithClientRequestId<CreateOpenMontageProjectsBatchResult>('.openmontage.projects.batch', input)
}

export function getOpenMontageLibrary(): Promise<OpenMontageLibraryCatalog & { paidCalls?: false }> {
  return apiFetch<OpenMontageLibraryCatalog & { paidCalls?: false }>('.openmontage.library')
}

export function createOpenMontageLibrarySeries(
  input: CreateOpenMontageLibrarySeriesInput,
): Promise<OpenMontageLibrarySeriesResult> {
  return postOpenMontageWithClientRequestId<OpenMontageLibrarySeriesResult>('.openmontage.library.series', input)
}

export function updateOpenMontageLibrarySeries(
  input: UpdateOpenMontageLibrarySeriesInput,
): Promise<OpenMontageLibrarySeriesResult> {
  return postOpenMontageWithClientRequestId<OpenMontageLibrarySeriesResult>('.openmontage.library.series.update', input)
}

export function createOpenMontageLibraryAsset(
  input: CreateOpenMontageLibraryAssetInput,
): Promise<OpenMontageLibraryAssetResult> {
  return postOpenMontageWithClientRequestId<OpenMontageLibraryAssetResult>('.openmontage.library.asset', input)
}

export function updateOpenMontageLibraryAsset(
  input: UpdateOpenMontageLibraryAssetInput,
): Promise<OpenMontageLibraryAssetResult> {
  return postOpenMontageWithClientRequestId<OpenMontageLibraryAssetResult>('.openmontage.library.asset.update', input)
}

export function createOpenMontageLibraryTemplate(
  input: CreateOpenMontageLibraryTemplateInput,
): Promise<OpenMontageLibraryTemplateResult> {
  return postOpenMontageWithClientRequestId<OpenMontageLibraryTemplateResult>('.openmontage.library.template', input)
}

export function updateOpenMontageLibraryTemplate(
  input: UpdateOpenMontageLibraryTemplateInput,
): Promise<OpenMontageLibraryTemplateResult> {
  return postOpenMontageWithClientRequestId<OpenMontageLibraryTemplateResult>('.openmontage.library.template.update', input)
}

function postOpenMontageWithClientRequestId<T>(path: string, input: { clientRequestId: string }): Promise<T> {
  const record = input as unknown as Record<string, unknown>
  const { clientRequestId, ...fields } = record
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<T>(path, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageProject(projectId: string): Promise<OpenMontageSnapshot> {
  return apiFetch<OpenMontageSnapshot>(`.openmontage.project?id=${encodeURIComponent(projectId)}`)
}

export interface ImportOpenMontageProjectInput {
  clientRequestId: string
  pipeline: string
  title?: string
  topic?: string
  language?: string
  durationSec?: number
  aspectRatio?: string
  fps?: number
  budget?: OpenMontageBudget
  sourceAssetIds?: string[]
  providerPreferences?: Record<string, unknown>
  researchSources?: unknown[]
  newVersion?: boolean
  retentionPolicy?: OpenMontageImportRetentionPolicy
  source: OpenMontageImportSourceInput
}

export interface ImportOpenMontageProjectResult {
  project: OpenMontageProjectRecord
  snapshot: OpenMontageSnapshot
  import: OpenMontageProjectImportSummary
  duplicate?: boolean
  paidCalls?: false
}

export function importOpenMontageProject(
  input: ImportOpenMontageProjectInput,
): Promise<ImportOpenMontageProjectResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageProjectResult>('.openmontage.project.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageProjectImport(projectId: string): Promise<OpenMontageProjectImportDetail> {
  return apiFetch<OpenMontageProjectImportDetail>(`.openmontage.project.import?id=${encodeURIComponent(projectId)}`)
}

export function importOpenMontageGzhProject(
  input: ImportOpenMontageGzhProjectInput,
): Promise<ImportOpenMontageGzhProjectResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageGzhProjectResult>('.openmontage.gzh.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageGzhImport(projectId: string): Promise<OpenMontageGzhImportDetail> {
  return apiFetch<OpenMontageGzhImportDetail>(`.openmontage.gzh.import?id=${encodeURIComponent(projectId)}`)
}

export function importOpenMontageHotspotProject(
  input: ImportOpenMontageHotspotProjectInput,
): Promise<ImportOpenMontageHotspotProjectResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageHotspotProjectResult>('.openmontage.hotspot.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageHotspotImport(projectId: string): Promise<OpenMontageHotspotImportDetail> {
  return apiFetch<OpenMontageHotspotImportDetail>(`.openmontage.hotspot.import?id=${encodeURIComponent(projectId)}`)
}

export function approveOpenMontageHotspotImport(
  projectId: string,
  input: ApproveOpenMontageHotspotImportInput,
): Promise<ApproveOpenMontageHotspotImportResult> {
  const body: Record<string, unknown> = { confirm: input.confirm }
  if (input.clientRequestId !== undefined) body.clientRequestId = input.clientRequestId
  if (input.note !== undefined) body.note = input.note
  return apiFetch<ApproveOpenMontageHotspotImportResult>(`.openmontage.hotspot.approve?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function importOpenMontageComicProject(
  input: ImportOpenMontageComicProjectInput,
): Promise<ImportOpenMontageComicProjectResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageComicProjectResult>('.openmontage.comic.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageComicImport(projectId: string): Promise<OpenMontageComicImportDetail> {
  return apiFetch<OpenMontageComicImportDetail>(`.openmontage.comic.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageComicMotion(
  projectId: string,
  input: RenderOpenMontageComicMotionInput,
): Promise<RenderOpenMontageComicMotionResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<RenderOpenMontageComicMotionResult>(`.openmontage.comic.motion?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageComicMotion(projectId: string): Promise<{
  projectId: string
  motion: OpenMontageComicMotionState
  paidCalls: boolean
  remoteCalls: number
  networkUsed: boolean
}> {
  return apiFetch(`.openmontage.comic.motion?id=${encodeURIComponent(projectId)}`)
}

export function openMontageComicMotionMediaUrl(projectId: string, download = false): string {
  return `${BASE}.openmontage.comic.motion.media?id=${encodeURIComponent(projectId)}${download ? '&download=1' : ''}`
}


export function importOpenMontageStorybookProject(
  input: ImportOpenMontageStorybookProjectInput,
): Promise<ImportOpenMontageStorybookProjectResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageStorybookProjectResult>('.openmontage.storybook.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageStorybookImport(projectId: string): Promise<OpenMontageStorybookImportDetail> {
  return apiFetch<OpenMontageStorybookImportDetail>(`.openmontage.storybook.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageStorybookMotion(
  projectId: string,
  input: RenderOpenMontageStorybookMotionInput,
): Promise<RenderOpenMontageStorybookMotionResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<RenderOpenMontageStorybookMotionResult>(`.openmontage.storybook.motion?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageStorybookMotion(projectId: string): Promise<{
  projectId: string
  motion: OpenMontageStorybookMotionState
  paidCalls: boolean
  remoteCalls: number
  networkUsed: boolean
  privateAssetsExported: boolean
}> {
  return apiFetch(`.openmontage.storybook.motion?id=${encodeURIComponent(projectId)}`)
}

export function openMontageStorybookMotionMediaUrl(projectId: string, download = false, version?: string): string {
  const suffix = version ? `&v=${encodeURIComponent(version.slice(0, 12))}` : ''
  return `${BASE}.openmontage.storybook.motion.media?id=${encodeURIComponent(projectId)}${download ? '&download=1' : ''}${suffix}`
}

export function importOpenMontageGithubPromoProject(
  input: ImportOpenMontageGithubPromoProjectInput,
): Promise<ImportOpenMontageGithubPromoProjectResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageGithubPromoProjectResult>('.openmontage.github.promo.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageGithubPromoImport(projectId: string): Promise<OpenMontageGithubPromoImportDetail> {
  return apiFetch<OpenMontageGithubPromoImportDetail>(`.openmontage.github.promo.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageGithubPromo(
  projectId: string,
  input: RenderOpenMontageGithubPromoInput,
): Promise<RenderOpenMontageGithubPromoResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<RenderOpenMontageGithubPromoResult>(`.openmontage.github.promo.render?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function openMontageGithubPromoMediaUrl(projectId: string, download = false, version?: string): string {
  const suffix = version ? `&v=${encodeURIComponent(version.slice(0, 12))}` : ''
  return `${BASE}.openmontage.github.promo.render.media?id=${encodeURIComponent(projectId)}${download ? '&download=1' : ''}${suffix}`
}

export function importOpenMontageReferenceProject(
  input: ImportOpenMontageReferenceProjectInput,
): Promise<ImportOpenMontageReferenceProjectResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageReferenceProjectResult>('.openmontage.reference.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageReferenceImport(projectId: string): Promise<OpenMontageReferenceImportDetail> {
  return apiFetch<OpenMontageReferenceImportDetail>(`.openmontage.reference.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageReferencePreview(
  projectId: string,
  input: RenderOpenMontageReferencePreviewInput,
): Promise<RenderOpenMontageReferencePreviewResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<RenderOpenMontageReferencePreviewResult>(`.openmontage.reference.preview?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function openMontageReferencePreviewMediaUrl(projectId: string, download = false, version?: string): string {
  const suffix = version ? `&v=${encodeURIComponent(version.slice(0, 12))}` : ''
  return `${BASE}.openmontage.reference.preview.media?id=${encodeURIComponent(projectId)}${download ? '&download=1' : ''}${suffix}`
}

export function openMontageReferenceAssetUrl(projectId: string, fileName: string): string {
  return `${BASE}.openmontage.reference.asset?id=${encodeURIComponent(projectId)}&name=${encodeURIComponent(fileName)}`
}

export function importOpenMontageAnimationProject(
  input: ImportOpenMontageAnimationProjectInput,
): Promise<ImportOpenMontageAnimationProjectResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageAnimationProjectResult>('.openmontage.animation.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageAnimationImport(projectId: string): Promise<OpenMontageAnimationImportDetail> {
  return apiFetch<OpenMontageAnimationImportDetail>(`.openmontage.animation.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageAnimation(
  projectId: string,
  input: RenderOpenMontageAnimationInput,
): Promise<RenderOpenMontageAnimationResult> {
  const body: Record<string, unknown> = { clientRequestId: input.clientRequestId, approvePlan: input.approvePlan }
  return apiFetch<RenderOpenMontageAnimationResult>(`.openmontage.animation.render?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function redoOpenMontageAnimationShot(
  projectId: string,
  input: RedoOpenMontageAnimationShotInput,
): Promise<RedoOpenMontageAnimationShotResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<RedoOpenMontageAnimationShotResult>(`.openmontage.animation.shot.redo?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function openMontageAnimationMediaUrl(projectId: string, download = false, version?: string): string {
  const suffix = version ? `&v=${encodeURIComponent(version.slice(0, 12))}` : ''
  return `${BASE}.openmontage.animation.render.media?id=${encodeURIComponent(projectId)}${download ? '&download=1' : ''}${suffix}`
}

export function getOpenMontageMediaPipelineTemplates(): Promise<{
  templates: import('../../../shared/openmontage/mediaPipeline').OpenMontageMediaTemplateAvailability[]
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}> {
  return apiFetch('.openmontage.media.templates')
}

export function importOpenMontageMediaPipelineProject(
  input: ImportOpenMontageMediaPipelineProjectInput,
): Promise<ImportOpenMontageMediaPipelineResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageMediaPipelineResult>('.openmontage.media.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageMediaPipelineImport(projectId: string): Promise<OpenMontageMediaPipelineImportDetail> {
  return apiFetch<OpenMontageMediaPipelineImportDetail>(`.openmontage.media.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageMediaPipeline(
  projectId: string,
  input: RenderOpenMontageMediaPipelineInput,
): Promise<RenderOpenMontageMediaPipelineResult> {
  return apiFetch<RenderOpenMontageMediaPipelineResult>(`.openmontage.media.render?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId: input.clientRequestId, approvePlan: input.approvePlan }),
  })
}

export function openMontageMediaPipelineMediaUrl(projectId: string, download = false, version?: string): string {
  const suffix = version ? `&v=${encodeURIComponent(version.slice(0, 12))}` : ''
  return `${BASE}.openmontage.media.render.media?id=${encodeURIComponent(projectId)}${download ? '&download=1' : ''}${suffix}`
}

export function getOpenMontageClipPipelineTemplates(): Promise<{
  templates: import('../../../shared/openmontage/clipPipeline').OpenMontageClipTemplateAvailability[]
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  transcriptMode: 'embedded_or_provided_only'
}> {
  return apiFetch('.openmontage.clip.templates')
}

export function importOpenMontageClipPipelineProject(
  input: ImportOpenMontageClipPipelineProjectInput,
): Promise<ImportOpenMontageClipPipelineResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageClipPipelineResult>('.openmontage.clip.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageClipPipelineImport(projectId: string): Promise<OpenMontageClipPipelineImportDetail> {
  return apiFetch<OpenMontageClipPipelineImportDetail>(`.openmontage.clip.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageClipPipeline(
  projectId: string,
  input: RenderOpenMontageClipPipelineInput,
): Promise<RenderOpenMontageClipPipelineResult> {
  return apiFetch<RenderOpenMontageClipPipelineResult>(`.openmontage.clip.render?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId: input.clientRequestId, approvePlan: input.approvePlan }),
  })
}

export function openMontageClipPipelineMediaUrl(
  projectId: string,
  candidateId?: string,
  download = false,
  version?: string,
): string {
  const params = new URLSearchParams({ id: projectId })
  if (candidateId) params.set('candidate', candidateId)
  if (download) params.set('download', '1')
  if (version) params.set('v', version.slice(0, 12))
  return `${BASE}.openmontage.clip.render.media?${params.toString()}`
}

export function getOpenMontageSpokespersonTemplates(): Promise<{
  templates: Array<import('../../../shared/openmontage/spokespersonPipeline').OpenMontageSpokespersonTemplateAvailability & { label?: string }>
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  transcriptMode: 'embedded_or_provided_only'
  realtimeConversation: false
}> {
  return apiFetch('.openmontage.spokesperson.templates')
}

export function importOpenMontageSpokespersonProject(
  input: ImportOpenMontageSpokespersonProjectInput,
): Promise<OpenMontageSpokespersonImportResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<OpenMontageSpokespersonImportResult>('.openmontage.spokesperson.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageSpokespersonImport(projectId: string): Promise<OpenMontageSpokespersonImportDetail> {
  return apiFetch<OpenMontageSpokespersonImportDetail>(`.openmontage.spokesperson.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageSpokesperson(
  projectId: string,
  input: RenderOpenMontageSpokespersonInput,
): Promise<RenderOpenMontageSpokespersonResult> {
  return apiFetch<RenderOpenMontageSpokespersonResult>(`.openmontage.spokesperson.render?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({
      clientRequestId: input.clientRequestId,
      approvePlan: input.approvePlan,
      lipSyncReviewConfirmed: input.lipSyncReviewConfirmed,
    }),
  })
}

export function openMontageSpokespersonMediaUrl(projectId: string, download = false, version?: string): string {
  const suffix = version ? `&v=${encodeURIComponent(version.slice(0, 12))}` : ''
  return `${BASE}.openmontage.spokesperson.render.media?id=${encodeURIComponent(projectId)}${download ? '&download=1' : ''}${suffix}`
}

export function getOpenMontageLocalizationDubTemplates(): Promise<{
  templates: Array<import('../../../shared/openmontage/localizationDub').OpenMontageDubTemplateAvailability & { label?: string }>
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  transcriptMode: 'embedded_or_provided_only'
  localOnly: true
}> {
  return apiFetch('.openmontage.localization.templates')
}

export function importOpenMontageLocalizationDubProject(
  input: ImportOpenMontageLocalizationDubProjectInput,
): Promise<OpenMontageLocalizationDubImportResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<OpenMontageLocalizationDubImportResult>('.openmontage.localization.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageLocalizationDubImport(projectId: string): Promise<OpenMontageLocalizationDubImportDetail> {
  return apiFetch<OpenMontageLocalizationDubImportDetail>(`.openmontage.localization.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageLocalizationDub(
  projectId: string,
  input: RenderOpenMontageLocalizationDubInput,
): Promise<RenderOpenMontageLocalizationDubResult> {
  return apiFetch<RenderOpenMontageLocalizationDubResult>(`.openmontage.localization.render?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({
      clientRequestId: input.clientRequestId,
      approvePlan: input.approvePlan,
      translationReviewConfirmed: input.translationReviewConfirmed,
      timingReviewConfirmed: input.timingReviewConfirmed,
      pronunciationReviewConfirmed: input.pronunciationReviewConfirmed,
    }),
  })
}

export function openMontageLocalizationDubMediaUrl(
  projectId: string,
  track: 'dub' | 'original' = 'dub',
  download = false,
  version?: string,
): string {
  const params = new URLSearchParams({ id: projectId, track })
  if (download) params.set('download', '1')
  if (version) params.set('v', version.slice(0, 12))
  return `${BASE}.openmontage.localization.render.media?${params.toString()}`
}

export function importOpenMontageScreenDemoProject(
  input: ImportOpenMontageScreenDemoProjectInput,
): Promise<ImportOpenMontageScreenDemoProjectResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ImportOpenMontageScreenDemoProjectResult>('.openmontage.screen.demo.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getOpenMontageScreenDemoImport(projectId: string): Promise<OpenMontageScreenDemoImportDetail> {
  return apiFetch<OpenMontageScreenDemoImportDetail>(`.openmontage.screen.demo.import?id=${encodeURIComponent(projectId)}`)
}

export function renderOpenMontageScreenDemo(
  projectId: string,
  input: RenderOpenMontageScreenDemoInput,
): Promise<RenderOpenMontageScreenDemoResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<RenderOpenMontageScreenDemoResult>(`.openmontage.screen.demo.render?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function openMontageScreenDemoMediaUrl(projectId: string, download = false, version?: string): string {
  const suffix = version ? `&v=${encodeURIComponent(version.slice(0, 12))}` : ''
  return `${BASE}.openmontage.screen.demo.render.media?id=${encodeURIComponent(projectId)}${download ? '&download=1' : ''}${suffix}`
}

export interface SyncOpenMontageImportSourceStatusInput {
  clientRequestId: string
  sourceType: OpenMontageImportSourceType
  sourceId: string
  sourceRevision?: number
  status: OpenMontageImportSourceStatus
}

export interface SyncOpenMontageImportSourceStatusResult {
  updated: number
  sourceType: OpenMontageImportSourceType
  sourceId: string
  sourceRevision: number | null
  status: OpenMontageImportSourceStatus
  snapshotsRetained: true
  matched?: boolean
  duplicate?: boolean
  paidCalls?: false
}

export function syncOpenMontageImportSourceStatus(
  input: SyncOpenMontageImportSourceStatusInput,
): Promise<SyncOpenMontageImportSourceStatusResult> {
  const { clientRequestId, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<SyncOpenMontageImportSourceStatusResult>('.openmontage.import.source-status', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface UpdateOpenMontageProjectInput {
  clientRequestId: string
  expectedRevision: number
  title?: string
  topic?: string
  language?: string
  durationSec?: number
  aspectRatio?: string
  fps?: number
  budget?: OpenMontageBudget
  sourceAssetIds?: string[]
  providerPreferences?: Record<string, unknown>
  researchSources?: unknown[]
  ttsVoiceId?: string
  ttsRemoteConsent?: boolean
}

export interface UpdateOpenMontageProjectResult {
  project: OpenMontageProjectRecord
  snapshot: OpenMontageSnapshot
  duplicate?: boolean
  paidCalls?: false
}

export function updateOpenMontageProject(
  projectId: string,
  input: UpdateOpenMontageProjectInput,
): Promise<UpdateOpenMontageProjectResult> {
  const { clientRequestId, expectedRevision, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId, expectedRevision }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<UpdateOpenMontageProjectResult>(`.openmontage.project?id=${encodeURIComponent(projectId)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export interface GenerateOpenMontageResearchResult {
  artifact: OpenMontageArtifactRecord
  artifactId: string
  brief: Record<string, unknown>
  networkUsed: false
  paidCalls: false
  duplicate?: boolean
  snapshot: OpenMontageSnapshot
}

export function generateOpenMontageResearch(
  projectId: string,
  clientRequestId: string,
): Promise<GenerateOpenMontageResearchResult> {
  return apiFetch<GenerateOpenMontageResearchResult>(`.openmontage.project.research?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId }),
  })
}

export interface OpenMontageResearchArtifactResponse {
  artifact: OpenMontageArtifactRecord
  artifactId: string
  brief: Record<string, unknown>
  networkUsed?: false
  paidCalls?: false
}

export function getOpenMontageResearchArtifact(
  projectId: string,
  artifactId?: string,
): Promise<OpenMontageResearchArtifactResponse> {
  const params = new URLSearchParams({ id: projectId })
  if (artifactId) params.set('artifactId', artifactId)
  return apiFetch<OpenMontageResearchArtifactResponse>(`.openmontage.project.artifact?${params.toString()}`)
}

export interface OpenMontageProposalResponse {
  artifact: OpenMontageArtifactRecord
  decisionArtifact: OpenMontageArtifactRecord
  artifactId: string
  decisionArtifactId: string
  artifactHash: string
  proposalRevision: number
  packet: Record<string, unknown>
  decisionLog: Record<string, unknown>
  approvalRequired?: boolean
  networkUsed?: false
  paidCalls?: false
  duplicate?: boolean
  stale?: boolean
  staleReason?: string | null
  snapshot?: OpenMontageSnapshot
}

export function getOpenMontageProposal(projectId: string, artifactId?: string): Promise<OpenMontageProposalResponse> {
  const params = new URLSearchParams({ id: projectId })
  if (artifactId) params.set('artifactId', artifactId)
  return apiFetch<OpenMontageProposalResponse>(`.openmontage.project.proposal?${params.toString()}`)
}

export function generateOpenMontageProposal(
  projectId: string,
  clientRequestId: string,
): Promise<OpenMontageProposalResponse> {
  return apiFetch<OpenMontageProposalResponse>(`.openmontage.project.proposal?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId }),
  })
}

export interface ApproveOpenMontageProjectInput {
  clientRequestId: string
  expectedRevision: number
  stageKey: string
  stageRevision?: number
  comment?: string
  actor?: string
  artifactHash?: string
  budgetHash?: string
  renderRuntime?: string
}

export interface OpenMontageReservedCost {
  operationId: string
  provider: string
  currency: string
  estimatedMinor: number
}

export interface ApproveOpenMontageProjectResult {
  approval: OpenMontageApprovalRecord
  artifact?: OpenMontageArtifactRecord
  decisionArtifact?: OpenMontageArtifactRecord
  artifactId?: string
  decisionArtifactId?: string
  proposalRevision?: number
  reviewedArtifactHash?: string
  approvedArtifactHash?: string
  approvedBundleHash?: string
  script?: Record<string, unknown>
  scriptRevision?: number
  scenePlan?: Record<string, unknown>
  scenePlanRevision?: number
  assetManifest?: Record<string, unknown>
  assetManifestRevision?: number
  renderRuntime?: string
  reservedCosts?: OpenMontageReservedCost[]
  unknownPriceCount?: number
  networkUsed?: false
  paidCalls?: false
  duplicate?: boolean
  snapshot: OpenMontageSnapshot
}

export function approveOpenMontageProject(
  projectId: string,
  input: ApproveOpenMontageProjectInput,
): Promise<ApproveOpenMontageProjectResult> {
  const { clientRequestId, expectedRevision, stageKey, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId, expectedRevision, stageKey }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<ApproveOpenMontageProjectResult>(`.openmontage.project.approve?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface RejectOpenMontageProjectInput {
  clientRequestId: string
  expectedRevision: number
  stageKey: string
  stageRevision?: number
  comment: string
  reason?: string
  actor?: string
  artifactHash?: string
  budgetHash?: string
}

export interface RejectOpenMontageProjectResult {
  approval: OpenMontageApprovalRecord
  networkUsed?: false
  paidCalls?: false
  duplicate?: boolean
  snapshot: OpenMontageSnapshot
}

export function rejectOpenMontageProject(
  projectId: string,
  input: RejectOpenMontageProjectInput,
): Promise<RejectOpenMontageProjectResult> {
  const { clientRequestId, expectedRevision, stageKey, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId, expectedRevision, stageKey }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<RejectOpenMontageProjectResult>(`.openmontage.project.reject?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface OpenMontageScriptResponse {
  artifact: OpenMontageArtifactRecord
  artifactId: string
  script: Record<string, unknown>
  scriptRevision: number
  artifactHash: string
  approvalStatus: string
  approvalRequired?: boolean
  targetDurationSeconds?: number
  ttsMeasurement?: Record<string, unknown>
  previousArtifactId?: string
  previousArtifactRevision?: number
  networkUsed?: false
  paidCalls?: false
  duplicate?: boolean
  snapshot?: OpenMontageSnapshot
}

export function getOpenMontageScript(projectId: string, artifactId?: string): Promise<OpenMontageScriptResponse> {
  const params = new URLSearchParams({ id: projectId })
  if (artifactId) params.set('artifactId', artifactId)
  return apiFetch<OpenMontageScriptResponse>(`.openmontage.project.script?${params.toString()}`)
}

export function generateOpenMontageScript(projectId: string, clientRequestId: string): Promise<OpenMontageScriptResponse> {
  return apiFetch<OpenMontageScriptResponse>(`.openmontage.project.script?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId }),
  })
}

export interface UpdateOpenMontageScriptInput {
  clientRequestId: string
  expectedArtifactRevision?: number
  script: Record<string, unknown>
}

export function updateOpenMontageScript(
  projectId: string,
  artifactId: string,
  input: UpdateOpenMontageScriptInput,
): Promise<OpenMontageScriptResponse> {
  const { clientRequestId, expectedArtifactRevision, script } = input
  const params = new URLSearchParams({ id: projectId, artifactId })
  const body: Record<string, unknown> = { clientRequestId, script }
  if (expectedArtifactRevision !== undefined) body.expectedArtifactRevision = expectedArtifactRevision
  return apiFetch<OpenMontageScriptResponse>(`.openmontage.project.script?${params.toString()}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export interface OpenMontageScenePlanResponse {
  artifact: OpenMontageArtifactRecord
  artifactId: string
  scenePlan: Record<string, unknown>
  scenePlanRevision: number
  artifactHash: string
  approvalStatus: string
  approvalRequired?: boolean
  targetDurationSeconds?: number
  variation?: Record<string, unknown>
  cueCoverage?: Record<string, unknown>
  previousArtifactId?: string
  previousArtifactRevision?: number
  networkUsed?: false
  paidCalls?: false
  duplicate?: boolean
  snapshot?: OpenMontageSnapshot
}

export function getOpenMontageScenePlan(
  projectId: string,
  options?: { artifactId?: string; sceneId?: string },
): Promise<OpenMontageScenePlanResponse> {
  const params = new URLSearchParams({ id: projectId })
  if (options?.artifactId) params.set('artifactId', options.artifactId)
  if (options?.sceneId) params.set('sceneId', options.sceneId)
  return apiFetch<OpenMontageScenePlanResponse>(`.openmontage.project.scene-plan?${params.toString()}`)
}

export function generateOpenMontageScenePlan(projectId: string, clientRequestId: string): Promise<OpenMontageScenePlanResponse> {
  return apiFetch<OpenMontageScenePlanResponse>(`.openmontage.project.scene-plan?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId }),
  })
}

export interface UpdateOpenMontageScenePlanInput {
  clientRequestId: string
  expectedArtifactRevision?: number
  scenePlan: Record<string, unknown>
}

export function updateOpenMontageScenePlan(
  projectId: string,
  artifactId: string,
  input: UpdateOpenMontageScenePlanInput,
): Promise<OpenMontageScenePlanResponse> {
  const { clientRequestId, expectedArtifactRevision, scenePlan } = input
  const params = new URLSearchParams({ id: projectId, artifactId })
  const body: Record<string, unknown> = { clientRequestId, scenePlan }
  if (expectedArtifactRevision !== undefined) body.expectedArtifactRevision = expectedArtifactRevision
  return apiFetch<OpenMontageScenePlanResponse>(`.openmontage.project.scene-plan?${params.toString()}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export interface OpenMontageAssetsResponse {
  artifact: OpenMontageArtifactRecord
  artifactId: string
  assetManifest: Record<string, unknown>
  assetManifestRevision: number
  artifactHash: string
  approvalStatus: string
  approvalRequired?: boolean
  assetCount?: number
  totalCostUsd?: number
  cachedHits?: number
  generatedCount?: number
  deferredCount?: number
  samples?: Record<string, unknown>
  previousArtifactId?: string
  previousArtifactRevision?: number
  sceneId?: string
  regeneratedAssetIds?: string[]
  preservedAssetIds?: string[]
  networkUsed?: false
  paidCalls?: boolean
  duplicate?: boolean
  snapshot?: OpenMontageSnapshot
}

export function getOpenMontageAssets(
  projectId: string,
  options?: { artifactId?: string; assetId?: string },
): Promise<OpenMontageAssetsResponse> {
  const params = new URLSearchParams({ id: projectId })
  if (options?.artifactId) params.set('artifactId', options.artifactId)
  if (options?.assetId) params.set('assetId', options.assetId)
  return apiFetch<OpenMontageAssetsResponse>(`.openmontage.project.assets?${params.toString()}`)
}

export function generateOpenMontageAssets(projectId: string, clientRequestId: string): Promise<OpenMontageAssetsResponse> {
  return apiFetch<OpenMontageAssetsResponse>(`.openmontage.project.assets?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId }),
  })
}

export interface RegenerateOpenMontageSceneAssetsInput {
  clientRequestId: string
  sceneId: string
  expectedArtifactRevision?: number
}

export function regenerateOpenMontageSceneAssets(
  projectId: string,
  input: RegenerateOpenMontageSceneAssetsInput,
): Promise<OpenMontageAssetsResponse> {
  const { clientRequestId, sceneId, expectedArtifactRevision } = input
  const body: Record<string, unknown> = { clientRequestId, sceneId }
  if (expectedArtifactRevision !== undefined) body.expectedArtifactRevision = expectedArtifactRevision
  return apiFetch<OpenMontageAssetsResponse>(
    `.openmontage.project.assets.regenerate?id=${encodeURIComponent(projectId)}`,
    { method: 'POST', body: JSON.stringify(body) },
  )
}

export interface OpenMontageProjectEvent {
  seq: number
  projectId: string
  runId: string | null
  eventType: string
  payload: Record<string, unknown>
  createdAt: string
}

export interface OpenMontageSnapshotFrame extends OpenMontageSnapshot {
  cursor?: number
  resumedFrom?: number | null
}

export interface OpenMontageResetEvent {
  reason: string
  cursor: number
  snapshot?: OpenMontageSnapshotFrame
}

export interface OpenMontageSseFrame {
  event: string
  data: string
}

export interface OpenMontageProjectEventsOptions {
  cursor?: number
  signal?: AbortSignal
  onOpen?: () => void
  onSnapshot?: (snapshot: OpenMontageSnapshotFrame) => void
  onEvent?: (event: OpenMontageProjectEvent) => void
  onReset?: (event: OpenMontageResetEvent) => void
  onError?: (error: HostError) => void
}

export function parseOpenMontageSseBlock(block: string): OpenMontageSseFrame | null {
  let event = 'message'
  const dataLines: string[] = []
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (!line || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') event = value
    else if (field === 'data') dataLines.push(value)
  }
  if (dataLines.length === 0) return null
  return { event, data: dataLines.join('\n') }
}

export async function streamOpenMontageProjectEvents(
  projectId: string,
  options: OpenMontageProjectEventsOptions = {},
): Promise<void> {
  const params = new URLSearchParams({ id: projectId })
  if (options.cursor !== undefined && Number.isSafeInteger(options.cursor) && options.cursor >= 0) {
    params.set('cursor', String(options.cursor))
  }
  let response: Response
  try {
    response = await fetch(`${BASE}.openmontage.project.events?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
      signal: options.signal,
    })
  } catch (cause) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    throw new HostError(`无法连接到本地服务: ${cause instanceof Error ? cause.message : String(cause)}`, 0)
  }
  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? ''
    const body = (contentType.includes('json') ? await response.json().catch(() => null) : null) as {
      error?: string
      code?: string
      details?: Record<string, unknown>
    } | null
    throw new HostError(
      body?.error ?? `实时事件流请求失败 (HTTP ${response.status})`,
      response.status,
      typeof body?.code === 'string' ? body.code : undefined,
      body?.details && typeof body.details === 'object' ? body.details : undefined,
    )
  }
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('text/event-stream') || !response.body) {
    throw new HostError('实时事件流响应异常（可能插件 Host 未启用）。', response.status)
  }
  options.onOpen?.()
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const dispatch = (block: string) => {
    const frame = parseOpenMontageSseBlock(block)
    if (!frame) return
    if (frame.event === 'snapshot') {
      const parsed = JSON.parse(frame.data) as OpenMontageSnapshotFrame
      options.onSnapshot?.(parsed)
      return
    }
    if (frame.event === 'project-event') {
      const parsed = JSON.parse(frame.data) as OpenMontageProjectEvent
      options.onEvent?.(parsed)
      return
    }
    if (frame.event === 'reset') {
      const parsed = JSON.parse(frame.data) as OpenMontageResetEvent
      options.onReset?.(parsed)
      return
    }
    if (frame.event === 'error') {
      const parsed = JSON.parse(frame.data) as { message?: string; code?: string; error?: string; details?: Record<string, unknown> }
      const error = new HostError(
        parsed.message ?? parsed.error ?? '实时事件流返回错误',
        0,
        typeof parsed.code === 'string' ? parsed.code : undefined,
        parsed.details && typeof parsed.details === 'object' ? parsed.details : undefined,
      )
      options.onError?.(error)
      throw error
    }
  }
  try {
    while (true) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let match = /\r?\n\r?\n/.exec(buffer)
      while (match) {
        const block = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        dispatch(block)
        match = /\r?\n\r?\n/.exec(buffer)
      }
    }
    buffer += decoder.decode()
    if (buffer.trim()) {
      dispatch(buffer)
    }
  } catch (cause) {
    if (cause instanceof SyntaxError) {
      throw new HostError('实时事件帧无法解析', 0)
    }
    throw cause
  } finally {
    try { await reader.cancel() } catch { /* stream already closed */ }
  }
}

export interface RunOpenMontageProjectInput {
  clientRequestId: string
  expectedRevision: number
  stageKey?: string
  stageRevision?: number
  priority?: number
  maxAttempts?: number
}

export interface RunOpenMontageProjectResult {
  taskId: string
  taskDuplicate?: boolean
  duplicate?: boolean
  projectId: string
  stageKey: string
  stageRevision: number
  snapshot: OpenMontageSnapshot
  paidCalls?: false
}

export function runOpenMontageProject(
  projectId: string,
  input: RunOpenMontageProjectInput,
): Promise<RunOpenMontageProjectResult> {
  const { clientRequestId, expectedRevision, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId, expectedRevision }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<RunOpenMontageProjectResult>(`.openmontage.project.run?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface PauseOpenMontageProjectInput {
  clientRequestId: string
  expectedRevision: number
  reason?: string
}

export interface PauseOpenMontageProjectResult {
  requested: boolean
  taskId: string | null
  reason?: string
  duplicate?: boolean
  snapshot: OpenMontageSnapshot
}

export function pauseOpenMontageProject(
  projectId: string,
  input: PauseOpenMontageProjectInput,
): Promise<PauseOpenMontageProjectResult> {
  const { clientRequestId, expectedRevision, reason } = input
  const body: Record<string, unknown> = { clientRequestId, expectedRevision }
  if (reason !== undefined) body.reason = reason
  return apiFetch<PauseOpenMontageProjectResult>(`.openmontage.project.pause?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface ResumeOpenMontageProjectInput {
  clientRequestId: string
  expectedRevision: number
}

export interface ResumeOpenMontageProjectResult {
  resumed: boolean
  taskId: string
  duplicate?: boolean
  snapshot: OpenMontageSnapshot
}

export function resumeOpenMontageProject(
  projectId: string,
  input: ResumeOpenMontageProjectInput,
): Promise<ResumeOpenMontageProjectResult> {
  return apiFetch<ResumeOpenMontageProjectResult>(`.openmontage.project.resume?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export interface CancelOpenMontageProjectInput {
  clientRequestId: string
  expectedRevision: number
  reason?: string
}

export interface CancelOpenMontageProjectResult {
  cancelled: boolean
  taskId: string | null
  costReconciliation: { cancelled: number; unknown: number; needsReconciliation: boolean }
  duplicate?: boolean
  snapshot: OpenMontageSnapshot
}

export function cancelOpenMontageProject(
  projectId: string,
  input: CancelOpenMontageProjectInput,
): Promise<CancelOpenMontageProjectResult> {
  const { clientRequestId, expectedRevision, reason } = input
  const body: Record<string, unknown> = { clientRequestId, expectedRevision }
  if (reason !== undefined) body.reason = reason
  return apiFetch<CancelOpenMontageProjectResult>(`.openmontage.project.cancel?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface ReconcileOpenMontageCostInput {
  clientRequestId: string
  expectedRevision: number
  operationId: string
  actualMinor: number
  remoteJobId?: string
  note?: string
}

export interface ReconcileOpenMontageCostResult {
  reconciled: boolean
  operationId: string
  cost: OpenMontageCostRecord
  remainingUnreconciled: number
  projectStatus: string
  duplicate?: boolean
  snapshot: OpenMontageSnapshot
}

export function reconcileOpenMontageCost(
  projectId: string,
  input: ReconcileOpenMontageCostInput,
): Promise<ReconcileOpenMontageCostResult> {
  const { clientRequestId, expectedRevision, operationId, actualMinor, remoteJobId, note } = input
  const body: Record<string, unknown> = { clientRequestId, expectedRevision, operationId, actualMinor }
  if (remoteJobId !== undefined) body.remoteJobId = remoteJobId
  if (note !== undefined) body.note = note
  return apiFetch<ReconcileOpenMontageCostResult>(`.openmontage.project.cost.reconcile?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface RetryOpenMontageProjectInput {
  clientRequestId: string
  expectedRevision: number
  stageKey?: string
  stageRevision?: number
  artifactId?: string
  priority?: number
  maxAttempts?: number
}

export interface RetryOpenMontageProjectResult {
  taskId: string
  taskDuplicate?: boolean
  duplicate?: boolean
  projectId: string
  stageKey: string
  stageRevision: number
  artifactId?: string | null
  snapshot: OpenMontageSnapshot
  paidCalls?: false
}

export function retryOpenMontageProject(
  projectId: string,
  input: RetryOpenMontageProjectInput,
): Promise<RetryOpenMontageProjectResult> {
  const { clientRequestId, expectedRevision, ...fields } = input
  const body: Record<string, unknown> = { clientRequestId, expectedRevision }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) body[key] = value
  }
  return apiFetch<RetryOpenMontageProjectResult>(`.openmontage.project.retry?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export type OpenMontageInstallStage =
  | 'queued'
  | 'fetching-repo'
  | 'installing-node'
  | 'creating-venv'
  | 'installing-python'
  | 'installing-composer'
  | 'validating'
  | 'activating'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface OpenMontageInstallProgress {
  jobId: string
  commit: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  stage: OpenMontageInstallStage
  completedStages: string[]
  progress: number
  message: string
  resumed: boolean
  alreadyInstalled: boolean
  startedAt: string
  updatedAt: string
  finishedAt: string | null
  error: { code: string; message: string } | null
  warnings: string[]
}

export interface OpenMontageToolProbe {
  status: string
  executable: string | null
  version: string | null
  expected: string
  message: string
  hint?: string
}

export interface OpenMontageEngineDiagnostics {
  generatedAt: string
  platform: string
  platformSupport?: OpenMontagePlatformSupport
  commit: string
  featureFlag?: { name: string; enabled: boolean }
  policy?: { installMode: string; autoInstall: boolean; modifiesGlobalPath: boolean }
  directories?: Record<string, string>
  probes: {
    repo: {
      status: string
      path: string
      expectedCommit: string
      actualCommit: string | null
      message: string
    }
    python: OpenMontageToolProbe
    node: OpenMontageToolProbe
    ffmpeg: OpenMontageToolProbe
    ffprobe: OpenMontageToolProbe
    agent: OpenMontageToolProbe
  }
  engineReady: boolean
  renderReady: boolean
  agentReady: boolean
  ready: boolean
  status: string
  issues: string[]
  notes: string[]
}

export interface OpenMontageCapabilityItem {
  name: string
  available: boolean
  reason: string | null
}

export interface OpenMontageCapabilitySummaryItem {
  capability: string
  configured: number
  total: number
  availableProviders: string[]
  unavailableProviders: string[]
}

export interface OpenMontageToolStatus {
  available: boolean
  status: string
  provider?: string | null
  capability?: string | null
  runtime?: string | null
  cancelSupported?: boolean
  cancelNote?: string | null
  requiresConsent?: boolean
}

export interface OpenMontageCapabilitiesResponse {
  capabilities: OpenMontageCapabilityItem[]
  engineReady: boolean
  renderReady: boolean
  agentReady: boolean
  issues: string[]
  notes: string[]
  capabilitySource?: string | null
  capabilityGeneratedAt?: string | null
  capabilityCached?: boolean
  renderers?: { ffmpeg: boolean; remotion: boolean; hyperframes: boolean }
  tools?: Record<string, OpenMontageToolStatus>
  capabilitySummary?: OpenMontageCapabilitySummaryItem[]
  runtimeWarnings?: string[]
  paidCalls?: false
}

export interface OpenMontageEngineResponse {
  engine: OpenMontageEngineDiagnostics | null
}

export interface OpenMontageInstallResponse {
  install: OpenMontageInstallProgress | null
}

export function getOpenMontageEngine(): Promise<OpenMontageEngineResponse> {
  return apiFetch<OpenMontageEngineResponse>('.openmontage.engine')
}

export function getOpenMontageInstall(): Promise<OpenMontageInstallResponse> {
  return apiFetch<OpenMontageInstallResponse>('.openmontage.install')
}

export function startOpenMontageInstall(input: { confirm: true; reinstall?: boolean }): Promise<OpenMontageInstallResponse> {
  const body: Record<string, unknown> = { confirm: input.confirm === true }
  if (input.reinstall === true) body.reinstall = true
  return apiFetch<OpenMontageInstallResponse>('.openmontage.install', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function cancelOpenMontageInstall(): Promise<OpenMontageInstallResponse> {
  return apiFetch<OpenMontageInstallResponse>('.openmontage.install.cancel', {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function getOpenMontageCapabilities(): Promise<OpenMontageCapabilitiesResponse> {
  return apiFetch<OpenMontageCapabilitiesResponse>('.openmontage.capabilities')
}

export interface OpenMontageEngineVersion {
  commit: string
  path: string
  active: boolean
  previous: boolean
  usable: boolean
  repoCommit: string | null
  pythonVersion: string | null
  nodeVersion: string | null
  installedAt: string | null
  installStatus: string | null
}

export interface OpenMontageLifecycleOperation {
  jobId: string
  kind: 'upgrade' | 'rollback'
  status: 'running' | 'completed' | 'failed'
  targetCommit: string
  previousCommit: string | null
  stage: 'queued' | 'installing' | 'validating' | 'activating' | 'rollback' | 'completed' | 'failed'
  message: string
  progress: number
  startedAt: string
  updatedAt: string
  finishedAt: string | null
  error: { code: string; message: string } | null
  install: OpenMontageInstallProgress | null
}

export interface OpenMontageVersionsSnapshot {
  storageAvailable: boolean
  activeCommit: string
  previousCommit: string | null
  versions: OpenMontageEngineVersion[]
  install: OpenMontageInstallProgress | null
  operation: OpenMontageLifecycleOperation | null
  canRollback: boolean
  notes: string[]
}

export interface OpenMontageRollbackResult {
  activeCommit: string
  previousCommit: string | null
  rolledBackFrom: string
  versions: OpenMontageEngineVersion[]
}

export interface OpenMontageUninstallInput {
  confirm: true
  removeEngines?: boolean
  removeProjects?: boolean
  removeExports?: boolean
  removeLogs?: boolean
  removeBackups?: boolean
}

export interface OpenMontageUninstallResult {
  removed: {
    engines: number
    engineBackups: boolean
    projects: number
    exports: boolean
    logs: boolean
    backups: boolean
  }
  preserved: {
    userProjects: number
    sourceAssets: true
    exportedFiles: number
  }
  activeCommit: string | null
  registryReset: boolean
}

export interface OpenMontageProjectBackupSummary {
  id: string
  projectId: string
  title: string
  pipeline: string
  engineCommit: string
  projectRevision: number
  createdAt: string
  label: string | null
  counts: {
    files: number
    totalBytes: number
    artifacts: number
    stages: number
    renderOutputs: number
    mp4Files: number
    checkpointFiles: number
  }
}

export interface OpenMontageProjectRestoreResult {
  backupId: string
  projectId: string
  projectRevision: number
  restoredFiles: number
  restoredRows: number
  integrityVerified: true
  preRestoreBackupId: string | null
  restartRequired: false
}

export interface OpenMontageVersionsResponse {
  versions: OpenMontageVersionsSnapshot
}

export interface OpenMontageUpgradeResponse {
  operation: OpenMontageLifecycleOperation
  versions: OpenMontageVersionsSnapshot
}

export interface OpenMontageRollbackResponse {
  result: OpenMontageRollbackResult
  versions: OpenMontageVersionsSnapshot
}

export interface OpenMontageUninstallResponse {
  result: OpenMontageUninstallResult
  versions: OpenMontageVersionsSnapshot
}

export interface OpenMontageProjectBackupListResponse {
  backups: OpenMontageProjectBackupSummary[]
}

export interface OpenMontageProjectBackupResponse {
  backup: OpenMontageProjectBackupSummary
}

export interface OpenMontageProjectRestoreResponse {
  result: OpenMontageProjectRestoreResult
}

export function getOpenMontageVersions(): Promise<OpenMontageVersionsResponse> {
  return apiFetch<OpenMontageVersionsResponse>('.openmontage.versions')
}

export function startOpenMontageUpgrade(input: { targetCommit: string; confirm: true }): Promise<OpenMontageUpgradeResponse> {
  return apiFetch<OpenMontageUpgradeResponse>('.openmontage.upgrade', {
    method: 'POST',
    body: JSON.stringify({ targetCommit: input.targetCommit, confirm: input.confirm === true }),
  })
}

export function rollbackOpenMontage(input: { confirm: true; targetCommit?: string }): Promise<OpenMontageRollbackResponse> {
  const body: Record<string, unknown> = { confirm: input.confirm === true }
  if (input.targetCommit) body.targetCommit = input.targetCommit
  return apiFetch<OpenMontageRollbackResponse>('.openmontage.rollback', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function uninstallOpenMontage(input: OpenMontageUninstallInput): Promise<OpenMontageUninstallResponse> {
  const body: Record<string, unknown> = { confirm: input.confirm === true }
  for (const key of ['removeEngines', 'removeProjects', 'removeExports', 'removeLogs', 'removeBackups'] as const) {
    if (input[key] !== undefined) body[key] = input[key]
  }
  return apiFetch<OpenMontageUninstallResponse>('.openmontage.uninstall', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function listOpenMontageProjectBackups(projectId?: string): Promise<OpenMontageProjectBackupListResponse> {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''
  return apiFetch<OpenMontageProjectBackupListResponse>(`.openmontage.project.backups${query}`)
}

export function createOpenMontageProjectBackup(input: { projectId: string; label?: string }): Promise<OpenMontageProjectBackupResponse> {
  const body: Record<string, unknown> = { projectId: input.projectId }
  if (input.label?.trim()) body.label = input.label.trim()
  return apiFetch<OpenMontageProjectBackupResponse>('.openmontage.project.backup', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function restoreOpenMontageProjectBackup(input: { backupId: string }): Promise<OpenMontageProjectRestoreResponse> {
  return apiFetch<OpenMontageProjectRestoreResponse>('.openmontage.project.restore', {
    method: 'POST',
    body: JSON.stringify({ backupId: input.backupId }),
  })
}

export type OpenMontageDeliveryKind = 'video' | 'audio' | 'subtitles' | 'cover' | 'project_zip'
export type OpenMontageDeliverableKind = 'video' | 'subtitles' | 'cover' | 'project_zip'
export type OpenMontageDeliveryStatus =
  | 'ready'
  | 'pending_approval'
  | 'qc_failed'
  | 'rejected'
  | 'stale'
  | 'stage_not_succeeded'
  | 'blocked'
  | 'not_ready'
export type OpenMontageDeliveryApprovalStatus = 'not_required' | 'pending' | 'approved' | 'rejected'

export interface OpenMontageDeliveryIssue {
  code: string
  message: string
  blocking: boolean
  details?: Record<string, unknown>
}

export interface OpenMontageDeliveryComposeSummary {
  artifactId: string
  composeRevision: number
  bundleHash: string
  inputHash: string | null
  qcPassed: boolean
  approvalStatus: OpenMontageDeliveryApprovalStatus
  renderRuntime: string
  rendererFamily: string
  stageStatus: string | null
  stageRevision: number | null
  checkpointHashMatched: boolean
  inputHashFresh: boolean
}

export interface OpenMontageDeliveryVideoInfo {
  format: 'mp4'
  mimeType: string
  sizeBytes: number
  sha256: string
  width: number
  height: number
  fps: number
  durationSeconds: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
}

export interface OpenMontageDeliveryAudioInfo {
  format: 'wav'
  mimeType: string
  sizeBytes: number
  sha256: string
  durationSeconds: number
  sampleRate: number
  channels: number
  hasAudio: true
}

export interface OpenMontageDeliveryCue {
  index: number
  startMs: number
  endMs: number
  startTime: string
  endTime: string
  text: string
}

export interface OpenMontageDeliverySubtitleInfo {
  format: 'srt'
  mimeType: string
  sizeBytes: number
  sha256: string
  cueCount: number
  cues: OpenMontageDeliveryCue[]
}

export interface OpenMontageDeliveryCoverInfo {
  format: 'png'
  mimeType: string
  sizeBytes: number
  sha256: string
  width: number
  height: number
}

export interface OpenMontageDeliveryExportView {
  id: string
  projectId: string
  composeArtifactId: string
  composeRevision: number
  bundleHash: string
  deliverable: OpenMontageDeliverableKind
  format: string
  fileName: string
  mimeType: string
  sizeBytes: number
  sha256: string
  createdAt: string
  updatedAt: string
  downloadAvailable: boolean
  duplicate?: boolean
}

export interface OpenMontageDeliveryLibraryImportView {
  id: string
  kind: string
  name: string
  mimeType: string
  sizeBytes: number
  contentSha256: string | null
  sourceType: string | null
  sourceProjectId: string | null
  sourceRevision: number | null
  sourceArtifactId: string | null
  sourceDeliverable: string | null
  tags: string[]
  createdAt: string
}

export interface OpenMontageEditResponse {
  artifact: OpenMontageArtifactRecord
  artifactId: string
  editDecisions: Record<string, unknown>
  editDecisionsRevision: number
  artifactHash: string
  approvalStatus: string
  approvalRequired?: boolean
  timeline?: Record<string, unknown>
  subtitles?: Record<string, unknown>
  audioMix?: Record<string, unknown>
  runtimeCards?: Array<Record<string, unknown>>
  cutCount?: number
  narrationSegmentCount?: number
  musicUsed?: boolean
  renderRuntime?: string
  networkUsed?: false
  paidCalls?: boolean
  duplicate?: boolean
  snapshot?: OpenMontageSnapshot
}

export function getOpenMontageEdit(projectId: string, artifactId?: string): Promise<OpenMontageEditResponse> {
  const params = new URLSearchParams({ id: projectId })
  if (artifactId) params.set('artifactId', artifactId)
  return apiFetch<OpenMontageEditResponse>(`.openmontage.project.edit?${params.toString()}`)
}

export function generateOpenMontageEdit(projectId: string, clientRequestId: string): Promise<OpenMontageEditResponse> {
  return apiFetch<OpenMontageEditResponse>(`.openmontage.project.edit?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId }),
  })
}

export interface OpenMontageComposeQc {
  passed?: boolean
  issues?: string[]
  checks?: Record<string, unknown>
}

export interface OpenMontageComposeOutput {
  path?: string
  sha256?: string
  sizeBytes?: number
  width?: number
  height?: number
  fps?: number
  durationSeconds?: number
  videoCodec?: string
  audioCodec?: string
  hasAudio?: boolean
}

export interface OpenMontageComposeResponse {
  artifact: OpenMontageArtifactRecord
  artifactId: string
  renderReportArtifactId?: string
  finalReviewArtifactId?: string | null
  finalReviewArtifact?: OpenMontageArtifactRecord | null
  renderReport: Record<string, unknown>
  finalReview: Record<string, unknown>
  composeRevision: number
  bundleHash: string
  approvalStatus: string
  approvalRequired?: boolean
  qcPassed: boolean
  qc: OpenMontageComposeQc
  output: OpenMontageComposeOutput | null
  renderRuntime?: string
  rendererFamily?: string
  attempt?: number
  networkUsed?: false
  paidCalls?: boolean
  duplicate?: boolean
  snapshot?: OpenMontageSnapshot
}

export function getOpenMontageCompose(projectId: string, artifactId?: string): Promise<OpenMontageComposeResponse> {
  const params = new URLSearchParams({ id: projectId })
  if (artifactId) params.set('artifactId', artifactId)
  return apiFetch<OpenMontageComposeResponse>(`.openmontage.project.compose?${params.toString()}`)
}

export function generateOpenMontageCompose(projectId: string, clientRequestId: string): Promise<OpenMontageComposeResponse> {
  return apiFetch<OpenMontageComposeResponse>(`.openmontage.project.compose?id=${encodeURIComponent(projectId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId }),
  })
}

export interface OpenMontageComposeJobError {
  error: string
  code: string
  details?: Record<string, unknown>
}

export interface OpenMontageComposeJobView {
  projectId: string
  clientRequestId: string
  state: 'running' | 'succeeded' | 'failed'
  startedAt: string
  finishedAt: string | null
  status?: number
  response?: OpenMontageComposeResponse
  error?: OpenMontageComposeJobError
}

export interface OpenMontageComposeStartResponse {
  accepted: boolean
  job: OpenMontageComposeJobView
}

export function startOpenMontageCompose(projectId: string, clientRequestId: string): Promise<OpenMontageComposeStartResponse> {
  return apiFetch<OpenMontageComposeStartResponse>(`.openmontage.project.compose?id=${encodeURIComponent(projectId)}&background=1`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId }),
  })
}

export function getOpenMontageComposeJob(projectId: string): Promise<{ job: OpenMontageComposeJobView }> {
  return apiFetch<{ job: OpenMontageComposeJobView }>(`.openmontage.project.compose.job?id=${encodeURIComponent(projectId)}`)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function waitForOpenMontageCompose(
  projectId: string,
  options: { pollIntervalMs?: number } = {},
): Promise<OpenMontageComposeResponse> {
  const pollIntervalMs = Math.max(100, options.pollIntervalMs ?? 2000)
  let transientFailures = 0
  for (;;) {
    let job: OpenMontageComposeJobView
    try {
      job = (await getOpenMontageComposeJob(projectId)).job
      transientFailures = 0
    } catch (cause) {
      if (cause instanceof HostError && cause.status === 404) {
        throw new HostError('成片渲染任务状态已丢失（Host 可能已重启），请刷新项目后重试。', 409, 'COMPOSE_JOB_LOST')
      }
      transientFailures += 1
      if (transientFailures >= 3) throw cause
      await delay(pollIntervalMs)
      continue
    }
    if (job.state === 'succeeded' && job.response) return job.response
    if (job.state === 'failed') {
      const failure = job.error
      throw new HostError(
        failure?.error ?? '成片渲染失败，请刷新项目后重试',
        job.status ?? 500,
        failure?.code,
        failure?.details,
      )
    }
    await delay(pollIntervalMs)
  }
}

export interface OpenMontageDeliveryInspection {
  projectId: string
  title: string
  pipeline: string
  status: OpenMontageDeliveryStatus
  ready: boolean
  previewable: boolean
  exportable: boolean
  approvalStatus: OpenMontageDeliveryApprovalStatus
  issues: OpenMontageDeliveryIssue[]
  compose: OpenMontageDeliveryComposeSummary | null
  video: OpenMontageDeliveryVideoInfo | null
  audio: OpenMontageDeliveryAudioInfo | null
  subtitles: OpenMontageDeliverySubtitleInfo | null
  cover: OpenMontageDeliveryCoverInfo | null
  exports: OpenMontageDeliveryExportView[]
  libraryImports: OpenMontageDeliveryLibraryImportView[]
  networkUsed: false
  paidCalls: false
}

export interface OpenMontageDeliveryResponse extends OpenMontageDeliveryInspection {
  duplicate?: boolean
  snapshot?: OpenMontageSnapshot
}

export interface OpenMontageDeliveryExportResult {
  projectId: string
  compose: OpenMontageDeliveryComposeSummary
  exports: OpenMontageDeliveryExportView[]
  networkUsed: false
  paidCalls: false
}

export interface OpenMontageDeliveryExportResponse extends OpenMontageDeliveryExportResult {
  duplicate?: boolean
  snapshot?: OpenMontageSnapshot
}

export interface OpenMontageDeliveryImportEntry {
  deliverable: OpenMontageDeliverableKind
  assetId: string
  kind: string
  name: string
  mimeType: string
  sizeBytes: number
  sha256: string
  duplicate: boolean
  reused: boolean
  sourceType: 'openmontage'
  sourceProjectId: string
  sourceRevision: number
  sourceArtifactId: string
  sourceDeliverable: OpenMontageDeliverableKind
}

export interface OpenMontageDeliveryImportResult {
  projectId: string
  compose: OpenMontageDeliveryComposeSummary
  imports: OpenMontageDeliveryImportEntry[]
  libraryImports: OpenMontageDeliveryLibraryImportView[]
  networkUsed: false
  paidCalls: false
}

export interface OpenMontageDeliveryImportResponse extends OpenMontageDeliveryImportResult {
  duplicate?: boolean
  snapshot?: OpenMontageSnapshot
}

export interface OpenMontageDeliveryMutationInput {
  clientRequestId: string
  deliverables?: OpenMontageDeliverableKind[]
}

export function getOpenMontageDelivery(projectId: string, artifactId?: string): Promise<OpenMontageDeliveryResponse> {
  const params = new URLSearchParams({ id: projectId })
  if (artifactId) params.set('artifactId', artifactId)
  return apiFetch<OpenMontageDeliveryResponse>(`.openmontage.project.delivery?${params.toString()}`)
}

export function exportOpenMontageDelivery(
  projectId: string,
  input: OpenMontageDeliveryMutationInput,
): Promise<OpenMontageDeliveryExportResponse> {
  const params = new URLSearchParams({ id: projectId })
  const body: Record<string, unknown> = { clientRequestId: input.clientRequestId }
  if (input.deliverables && input.deliverables.length > 0) body.deliverables = input.deliverables
  return apiFetch<OpenMontageDeliveryExportResponse>(`.openmontage.project.delivery.export?${params.toString()}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function importOpenMontageDeliveryAssets(
  projectId: string,
  input: OpenMontageDeliveryMutationInput,
): Promise<OpenMontageDeliveryImportResponse> {
  const params = new URLSearchParams({ id: projectId })
  const body: Record<string, unknown> = { clientRequestId: input.clientRequestId }
  if (input.deliverables && input.deliverables.length > 0) body.deliverables = input.deliverables
  return apiFetch<OpenMontageDeliveryImportResponse>(`.openmontage.project.delivery.import-assets?${params.toString()}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function openMontageDeliveryMediaUrl(
  projectId: string,
  kind: OpenMontageDeliveryKind,
  options?: { artifactId?: string; download?: boolean },
): string {
  const params = new URLSearchParams({ id: projectId, kind })
  if (options?.artifactId) params.set('artifactId', options.artifactId)
  if (options?.download) params.set('download', '1')
  return `${BASE}.openmontage.project.delivery.media?${params.toString()}`
}

export function openMontageDeliveryDownloadUrl(projectId: string, exportId: string): string {
  const params = new URLSearchParams({ id: projectId, exportId })
  return `${BASE}.openmontage.project.delivery.download?${params.toString()}`
}

export interface CreateOpenMontageProductionBatchInput {
  clientRequestId: string
  name: string
  projectIds: string[]
  concurrencyLimit: number
  budget: OpenMontageBatchBudget
  allocations?: OpenMontageBatchAllocation[]
}

export function listOpenMontageProductionBatches(): Promise<{
  batches: OpenMontageProductionBatchView[]
  paidCalls: false
}> {
  return apiFetch<{ batches: OpenMontageProductionBatchView[]; paidCalls: false }>('.openmontage.batches')
}

export function getOpenMontageProductionBatch(batchId: string): Promise<{
  batch: OpenMontageProductionBatchView
  paidCalls: false
}> {
  const params = new URLSearchParams({ batchId })
  return apiFetch<{ batch: OpenMontageProductionBatchView; paidCalls: false }>(`.openmontage.batch?${params.toString()}`)
}

export function createOpenMontageProductionBatch(input: CreateOpenMontageProductionBatchInput): Promise<{
  batch: OpenMontageProductionBatchView
  paidCalls: false
}> {
  const { clientRequestId, name, projectIds, concurrencyLimit, budget, allocations } = input
  const body: Record<string, unknown> = {
    clientRequestId,
    name,
    projectIds,
    concurrencyLimit,
    budget,
  }
  if (allocations) body.allocations = allocations
  return apiFetch<{ batch: OpenMontageProductionBatchView; paidCalls: false }>('.openmontage.batch', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function startOpenMontageProductionBatch(batchId: string, clientRequestId: string): Promise<{
  batch: OpenMontageProductionBatchView
  paidCalls: false
}> {
  const params = new URLSearchParams({ batchId })
  return apiFetch<{ batch: OpenMontageProductionBatchView; paidCalls: false }>(`.openmontage.batch.start?${params.toString()}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId }),
  })
}

export function getOpenMontageRenderRuntimes(): Promise<OpenMontageRenderRuntimeCatalog> {
  return apiFetch<OpenMontageRenderRuntimeCatalog>('.openmontage.render.runtimes')
}

export interface OpenMontageRenderOutputsResponse {
  projectId: string
  runtimes: OpenMontageRenderRuntimeCatalog['runtimes']
  defaultRuntime: OpenMontageRenderRuntimeId | null
  outputs: OpenMontageRenderOutput[]
  source: OpenMontageRenderSourceSummary | null
  sourceAvailable: boolean
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export function getOpenMontageRenderOutputs(projectId: string): Promise<OpenMontageRenderOutputsResponse> {
  const params = new URLSearchParams({ projectId })
  return apiFetch<OpenMontageRenderOutputsResponse>(`.openmontage.project.render.outputs?${params.toString()}`)
}

export interface CreateOpenMontageRenderPreviewInput {
  clientRequestId: string
  runtime?: OpenMontageRenderRuntimeId
}

export interface OpenMontageRenderCreateResponse {
  output: OpenMontageRenderOutput
  reused: boolean
  source: OpenMontageRenderSourceSummary
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export function createOpenMontageRenderPreview(
  projectId: string,
  input: CreateOpenMontageRenderPreviewInput,
): Promise<OpenMontageRenderCreateResponse> {
  const params = new URLSearchParams({ id: projectId })
  const body: Record<string, unknown> = { clientRequestId: input.clientRequestId }
  if (input.runtime) body.runtime = input.runtime
  return apiFetch<OpenMontageRenderCreateResponse>(`.openmontage.project.render.preview?${params.toString()}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface CreateOpenMontageRenderAspectInput {
  clientRequestId: string
  aspect: OpenMontageRenderAspect
  runtime?: OpenMontageRenderRuntimeId
}

export function createOpenMontageRenderAspect(
  projectId: string,
  input: CreateOpenMontageRenderAspectInput,
): Promise<OpenMontageRenderCreateResponse> {
  const params = new URLSearchParams({ id: projectId })
  const body: Record<string, unknown> = {
    clientRequestId: input.clientRequestId,
    aspect: input.aspect,
  }
  if (input.runtime) body.runtime = input.runtime
  return apiFetch<OpenMontageRenderCreateResponse>(`.openmontage.project.render.aspect?${params.toString()}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function openMontageRenderOutputMediaUrl(
  projectId: string,
  outputId: string,
  options?: { download?: boolean },
): string {
  const params = new URLSearchParams({ projectId, outputId })
  if (options?.download) params.set('download', '1')
  return `${BASE}.openmontage.project.render.media?${params.toString()}`
}

export function getOpenMontageDiagnostics(projectId?: string): Promise<OpenMontageDiagnosticsResponse> {
  const params = projectId ? new URLSearchParams({ projectId }) : null
  return apiFetch<OpenMontageDiagnosticsResponse>(`.openmontage.diagnostics${params ? `?${params.toString()}` : ''}`)
}

export interface OpenMontageLocalAsrBackendProbe {
  kind: 'faster-whisper' | 'whisper-cli' | 'whisper-cli-python'
  label: string
  available: boolean
  detail: string
}

export interface OpenMontageLocalAsrInstallCommand {
  key: string
  label: string
  command: string
}

export interface OpenMontageLocalAsrStatus {
  available: boolean
  activeBackend: 'faster-whisper' | 'whisper-cli' | 'whisper-cli-python' | null
  backends: OpenMontageLocalAsrBackendProbe[]
  offlineOnly: true
  paidCalls: false
  installHint: string
  installCommands?: OpenMontageLocalAsrInstallCommand[]
}

export interface OpenMontageLocalAsrTranscribeResult {
  srt: string
  segmentCount: number
  backend: 'faster-whisper' | 'whisper-cli' | 'whisper-cli-python'
  language: string
  model: string
  durationMs: number
  offlineOnly: true
  paidCalls: false
}

export function getOpenMontageLocalAsrStatus(): Promise<OpenMontageLocalAsrStatus> {
  return apiFetch<OpenMontageLocalAsrStatus>('.openmontage.asr.status')
}

export function transcribeAssetWithLocalAsr(input: {
  assetId: string
  language?: string
  model?: string
}): Promise<OpenMontageLocalAsrTranscribeResult> {
  return apiFetch<OpenMontageLocalAsrTranscribeResult>('.openmontage.asr.transcribe', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}
