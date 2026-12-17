/** T52 系列、可授权复用资产与版本化模板的共享契约。 */

export const OPENMONTAGE_LIBRARY_ASSET_KINDS = ['character', 'voice', 'style'] as const
export type OpenMontageLibraryAssetKind = (typeof OPENMONTAGE_LIBRARY_ASSET_KINDS)[number]

export const OPENMONTAGE_LIBRARY_ASSET_KIND_LABELS: Record<OpenMontageLibraryAssetKind, string> = {
  character: '角色',
  voice: '音色',
  style: '风格',
}

export const OPENMONTAGE_LIBRARY_TEMPLATE_COST_POLICIES = ['no_paid_calls', 'paid_approval_required'] as const
export type OpenMontageLibraryTemplateCostPolicy = (typeof OPENMONTAGE_LIBRARY_TEMPLATE_COST_POLICIES)[number]

export const OPENMONTAGE_LIBRARY_TEMPLATE_COST_POLICY_LABELS: Record<OpenMontageLibraryTemplateCostPolicy, string> = {
  no_paid_calls: '不发起付费调用',
  paid_approval_required: '付费前需审批',
}

export const OPENMONTAGE_LIBRARY_ASSET_PAYLOAD_KEYS: Record<OpenMontageLibraryAssetKind, readonly string[]> = {
  character: ['description', 'prompt', 'referenceAssetIds', 'consistencyNotes'],
  voice: ['voiceId', 'language', 'provider', 'notes'],
  style: ['prompt', 'palette', 'typography', 'notes'],
}

export interface OpenMontageLibrarySeries {
  id: string
  name: string
  description: string
  createdAt: string
  updatedAt: string
}

export interface OpenMontageLibraryAssetVersion {
  assetId: string
  version: number
  kind: OpenMontageLibraryAssetKind
  name: string
  description: string
  source: string
  license: string
  licenseUrl: string | null
  attribution: string
  authorized: true
  payload: Record<string, unknown>
  contentHash: string
  createdAt: string
}

export interface OpenMontageLibraryAsset extends OpenMontageLibraryAssetVersion {
  currentVersion: number
  updatedAt: string
  versions: OpenMontageLibraryAssetVersion[]
}

export interface OpenMontageLibraryTemplateBudget {
  currency: string
  capMinor: number
  requirePaidApproval: boolean
}

export interface OpenMontageLibraryTemplateSettings {
  language?: string
  durationSec?: number
  aspectRatio?: string
  fps?: number
  budget?: OpenMontageLibraryTemplateBudget
  providerPreferences?: Record<string, unknown>
  researchSources?: unknown[]
}

export interface OpenMontageLibraryTemplateVersion {
  templateId: string
  version: number
  name: string
  pipeline: string
  description: string
  settings: OpenMontageLibraryTemplateSettings
  costPolicy: OpenMontageLibraryTemplateCostPolicy
  contentHash: string
  createdAt: string
}

export interface OpenMontageLibraryTemplate extends OpenMontageLibraryTemplateVersion {
  currentVersion: number
  updatedAt: string
  versions: OpenMontageLibraryTemplateVersion[]
}

export interface OpenMontageLibraryCatalog {
  series: OpenMontageLibrarySeries[]
  assets: OpenMontageLibraryAsset[]
  templates: OpenMontageLibraryTemplate[]
  paidCalls: false
}

export interface OpenMontageLibraryAssetRefInput {
  id: string
  version?: number
}

export interface OpenMontageProjectLibraryBindingSnapshot {
  series: {
    id: string
    name: string
    description: string
  } | null
  template: {
    id: string
    version: number
    name: string
    pipeline: string
    description: string
    settings: OpenMontageLibraryTemplateSettings
    costPolicy: OpenMontageLibraryTemplateCostPolicy
    contentHash: string
  } | null
  assets: OpenMontageLibraryAssetVersion[]
}

export interface OpenMontageProjectLibraryBindingView {
  hash: string
  binding: OpenMontageProjectLibraryBindingSnapshot
  createdAt: string
  updatedAt: string
  immutable: true
}

export interface CreateOpenMontageLibrarySeriesInput {
  clientRequestId: string
  name: string
  description?: string
}

export interface UpdateOpenMontageLibrarySeriesInput {
  clientRequestId: string
  id: string
  name?: string
  description?: string
}

export interface CreateOpenMontageLibraryAssetInput {
  clientRequestId: string
  kind: OpenMontageLibraryAssetKind
  name: string
  description?: string
  source: string
  license: string
  licenseUrl?: string
  attribution?: string
  authorized: true
  payload?: Record<string, unknown>
}

export interface UpdateOpenMontageLibraryAssetInput {
  clientRequestId: string
  id: string
  name?: string
  description?: string
  source?: string
  license?: string
  licenseUrl?: string
  attribution?: string
  payload?: Record<string, unknown>
}

export interface CreateOpenMontageLibraryTemplateInput {
  clientRequestId: string
  name: string
  pipeline: string
  description?: string
  settings?: OpenMontageLibraryTemplateSettings
  costPolicy?: OpenMontageLibraryTemplateCostPolicy
}

export interface UpdateOpenMontageLibraryTemplateInput {
  clientRequestId: string
  id: string
  name?: string
  pipeline?: string
  description?: string
  settings?: OpenMontageLibraryTemplateSettings
  costPolicy?: OpenMontageLibraryTemplateCostPolicy
}

export interface OpenMontageBatchProjectItemInput {
  title: string
  topic?: string
}

export interface CreateOpenMontageProjectsBatchInput {
  clientRequestId: string
  templateId: string
  templateVersion?: number
  seriesId?: string
  libraryAssets?: OpenMontageLibraryAssetRefInput[]
  topic?: string
  items: OpenMontageBatchProjectItemInput[]
}

export interface OpenMontageProjectSeriesAttachment {
  id: string
  name: string
}

export interface OpenMontageProjectTemplateAttachment {
  id: string
  version: number
  name: string
  pipeline: string
  contentHash: string
}

export interface OpenMontageProjectAssetAttachment {
  id: string
  version: number
  kind: OpenMontageLibraryAssetKind
  name: string
  source: string
  license: string
}

export function libraryAssetKindLabel(kind: OpenMontageLibraryAssetKind): string {
  return OPENMONTAGE_LIBRARY_ASSET_KIND_LABELS[kind] ?? kind
}

export function libraryCostPolicyLabel(policy: OpenMontageLibraryTemplateCostPolicy): string {
  return OPENMONTAGE_LIBRARY_TEMPLATE_COST_POLICY_LABELS[policy] ?? policy
}
