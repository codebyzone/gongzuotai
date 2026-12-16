import type {
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export const OPENMONTAGE_GITHUB_PROMO_ASPECT_RATIOS = ['16:9', '9:16'] as const
export type OpenMontageGithubPromoAspectRatio = (typeof OPENMONTAGE_GITHUB_PROMO_ASPECT_RATIOS)[number]

export const OPENMONTAGE_GITHUB_PROMO_SUBTITLE_LANGUAGES = ['zh-CN', 'en-US', 'bilingual'] as const
export type OpenMontageGithubPromoSubtitleLanguage = (typeof OPENMONTAGE_GITHUB_PROMO_SUBTITLE_LANGUAGES)[number]

export interface OpenMontageGithubPromoVisualInput {
  assetId: string
  source?: string
  caption?: string
}

export interface ImportOpenMontageGithubPromoProjectInput {
  clientRequestId: string
  pipeline: string
  title?: string
  topic?: string
  language?: string
  durationSec?: number
  aspectRatio?: string
  fps?: number
  budget?: Record<string, unknown>
  sourceAssetIds?: string[]
  providerPreferences?: Record<string, unknown>
  researchSources?: unknown[]
  newVersion?: boolean
  retentionPolicy?: 'retain_snapshot' | 'require_source'
  repoUrl: string
  version: string
  license?: string
  licenseAttribution?: string
  readme: string
  readmeSourceName?: string
  readmeEn?: string
  screenshots?: OpenMontageGithubPromoVisualInput[]
  recording?: OpenMontageGithubPromoVisualInput | null
  notes?: string
}

export interface ImportOpenMontageGithubPromoProjectResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageGithubPromoExtraction
  duplicate?: boolean
  paidCalls?: false
}

export interface OpenMontageGithubPromoRepoRef {
  repoUrl: string
  owner: string
  name: string
  fullName: string
}

export interface OpenMontageGithubPromoLicense {
  licenseStatus: 'declared' | 'not_declared'
  license: string | null
  attribution: string | null
  usageNotes: string
  detectedFrom: 'input' | 'readme' | 'not_found'
}

export interface OpenMontageGithubPromoReadmeInfo {
  sourceName: string
  title: string | null
  summaryZh: string | null
  summaryEn: string | null
  language: 'zh-CN' | 'en-US'
  lineCount: number
  featureSection: string | null
  englishProvided: boolean
}

export interface OpenMontageGithubPromoFeatureSource {
  line: number
  section: string | null
  kind: 'bullet' | 'heading'
  quote: string
  englishLine: number | null
  englishQuote: string | null
}

export interface OpenMontageGithubPromoFeature {
  id: string
  order: number
  textZh: string | null
  textEn: string | null
  source: OpenMontageGithubPromoFeatureSource
}

export interface OpenMontageGithubPromoVisual {
  id: string
  role: 'screenshot' | 'screen_recording'
  assetId: string
  name: string
  mimeType: string
  sizeBytes: number
  sha256: string
  source: string
  caption: string
  isRealScreenshot: boolean
  isUserRecording: boolean
  aiSimulatedUi: false
}

export interface OpenMontageGithubPromoScriptScene {
  id: string
  order: number
  kind: 'intro' | 'feature' | 'recording' | 'outro'
  titleZh: string | null
  titleEn: string | null
  subtitleZh: string | null
  subtitleEn: string | null
  sourceFeatureIds: string[]
  sourceQuote: string | null
  visualId: string
  visualRole: 'screenshot' | 'screen_recording'
  durationSec: number
  sourceRef: string
}

export interface OpenMontageGithubPromoScript {
  title: string
  titleEn: string
  scenes: OpenMontageGithubPromoScriptScene[]
  totalDurationSec: number
}

export interface OpenMontageGithubPromoLanguageAvailability {
  available: boolean
  missingSceneIds: string[]
}

export interface OpenMontageGithubPromoExtraction {
  version: '1.0'
  repo: OpenMontageGithubPromoRepoRef
  projectTitle: string
  projectTitleEn: string | null
  projectVersion: string
  versionSource: 'user_input'
  license: OpenMontageGithubPromoLicense
  readme: OpenMontageGithubPromoReadmeInfo
  visualPolicy: 'real_screenshots_or_user_recording_only'
  visualSummary: {
    screenshotCount: number
    recordingCount: number
    totalCount: number
    allRealAssets: true
    aiSimulatedUiUsed: false
  }
  visuals: OpenMontageGithubPromoVisual[]
  features: OpenMontageGithubPromoFeature[]
  featureSource: 'readme_features_section' | 'readme_list_fallback'
  script: OpenMontageGithubPromoScript
  languages: {
    zh: OpenMontageGithubPromoLanguageAvailability
    en: OpenMontageGithubPromoLanguageAvailability
    bilingual: OpenMontageGithubPromoLanguageAvailability
  }
  supportedAspectRatios: OpenMontageGithubPromoAspectRatio[]
  warnings: string[]
  notes: string | null
  estimatedDurationSec: number
  paidCalls: false
  remoteFetchUsed: false
  aiSimulatedUiUsed: false
}

export interface OpenMontageGithubPromoRenderOutput {
  path: string
  fileName: string
  mimeType: 'video/mp4'
  sizeBytes: number
  sha256: string
  durationSeconds: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
  aspectRatio: OpenMontageGithubPromoAspectRatio
  subtitleLanguage: OpenMontageGithubPromoSubtitleLanguage
  sceneCount: number
  featureCount: number
  projectVersion: string
  license: string | null
  visualCount: number
  screenshotCount: number
  recordingCount: number
  realVisualsOnly: true
  aiSimulatedUiUsed: false
  subtitlesBurnedIn: true
  sourcesPath: string
  createdAt: string
}

export interface OpenMontageGithubPromoRenderState {
  projectId: string
  aspectRatio: OpenMontageGithubPromoAspectRatio
  subtitleLanguage: OpenMontageGithubPromoSubtitleLanguage
  status: 'rendering' | 'succeeded' | 'failed'
  approved: boolean
  approvedAt: string | null
  planHash: string
  sceneCount: number
  output: OpenMontageGithubPromoRenderOutput | null
  warnings: string[]
  error: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  aiSimulatedUiUsed: false
  createdAt: string
  updatedAt: string
}

export interface OpenMontageGithubPromoRenderOptions {
  rendererAvailable: boolean
  rendererReason: string | null
  aspectRatios: OpenMontageGithubPromoAspectRatio[]
  subtitleLanguages: OpenMontageGithubPromoSubtitleLanguage[]
}

export interface OpenMontageGithubPromoImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageGithubPromoExtraction
  render: OpenMontageGithubPromoRenderState | null
  renderOptions: OpenMontageGithubPromoRenderOptions
}

export interface RenderOpenMontageGithubPromoInput {
  clientRequestId: string
  aspectRatio: OpenMontageGithubPromoAspectRatio
  subtitleLanguage: OpenMontageGithubPromoSubtitleLanguage
  approvePlan: true
}

export interface RenderOpenMontageGithubPromoResult {
  projectId: string
  render: OpenMontageGithubPromoRenderState
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  aiSimulatedUiUsed: false
}
