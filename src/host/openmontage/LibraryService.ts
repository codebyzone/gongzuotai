import { createHash, randomUUID } from 'node:crypto'
import {
  OPENMONTAGE_LIBRARY_ASSET_KINDS,
  OPENMONTAGE_LIBRARY_ASSET_PAYLOAD_KEYS,
  OPENMONTAGE_LIBRARY_TEMPLATE_COST_POLICIES,
  type OpenMontageLibraryAsset,
  type OpenMontageLibraryAssetKind,
  type OpenMontageLibraryAssetRefInput,
  type OpenMontageLibraryCatalog,
  type OpenMontageLibrarySeries,
  type OpenMontageLibraryTemplate,
  type OpenMontageLibraryTemplateCostPolicy,
  type OpenMontageLibraryTemplateSettings,
  type OpenMontageProjectLibraryBindingSnapshot,
} from '../../shared/openmontage/library'
import type {
  OpenMontageProjectAssetAttachment,
  OpenMontageProjectSeriesAttachment,
  OpenMontageProjectTemplateAttachment,
} from '../../shared/openmontage/library'
import type { VideoProjectLibraryBindingRecord } from '../storage/videoProjectRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'

export class LibraryError extends Error {
  readonly code: string
  readonly details?: Record<string, unknown>

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'LibraryError'
    this.code = code
    this.details = details
  }
}

type JsonObject = Record<string, unknown>

export interface LibraryBindingInput {
  seriesId?: string
  templateId?: string
  templateVersion?: number
  libraryAssets?: OpenMontageLibraryAssetRefInput[]
}

export interface ResolvedLibraryBinding {
  binding: OpenMontageProjectLibraryBindingSnapshot
  hash: string
}

export interface LibraryAssetCreateFields {
  kind: OpenMontageLibraryAssetKind
  name: string
  description?: string
  source: string
  license: string
  licenseUrl?: string | null
  attribution?: string
  authorized: boolean
  payload?: JsonObject
}

export interface LibraryAssetUpdateFields {
  name?: string
  description?: string
  source?: string
  license?: string
  licenseUrl?: string | null
  attribution?: string
  authorized?: boolean
  payload?: JsonObject
}

export interface LibraryTemplateCreateFields {
  name: string
  pipeline: string
  description?: string
  settings?: OpenMontageLibraryTemplateSettings
  costPolicy?: OpenMontageLibraryTemplateCostPolicy
}

export interface LibraryTemplateUpdateFields {
  name?: string
  pipeline?: string
  description?: string
  settings?: OpenMontageLibraryTemplateSettings
  costPolicy?: OpenMontageLibraryTemplateCostPolicy
}

const SECRET_KEY_PATTERN = /(api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|passwd|authorization|cookie|private[_-]?key|credential)/i
const PIPELINE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/
const ASPECT_RATIO_PATTERN = /^([1-9]\d?):([1-9]\d?)$/
const MAX_TEXT_LENGTH = 4000
const MAX_PAYLOAD_ITEMS = 24

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as JsonObject
    const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
  }
  return 'null'
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireText(value: unknown, field: string, maxLength = MAX_TEXT_LENGTH): string {
  if (typeof value !== 'string') throw new LibraryError('LIBRARY_INVALID', `${field} 必须是字符串`)
  const trimmed = value.trim()
  if (!trimmed) throw new LibraryError('LIBRARY_INVALID', `${field} 不能为空`)
  if (trimmed.length > maxLength) throw new LibraryError('LIBRARY_INVALID', `${field} 不能超过 ${maxLength} 个字符`)
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) {
    throw new LibraryError('LIBRARY_INVALID', `${field} 包含不支持的控制字符`)
  }
  return trimmed
}

function optionalText(value: unknown, field: string, maxLength = MAX_TEXT_LENGTH): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new LibraryError('LIBRARY_INVALID', `${field} 必须是字符串`)
  const trimmed = value.trim()
  if (trimmed.length > maxLength) throw new LibraryError('LIBRARY_INVALID', `${field} 不能超过 ${maxLength} 个字符`)
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) {
    throw new LibraryError('LIBRARY_INVALID', `${field} 包含不支持的控制字符`)
  }
  return trimmed
}

function optionalUrl(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new LibraryError('LIBRARY_INVALID', `${field} 必须是字符串`)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > 500) throw new LibraryError('LIBRARY_INVALID', `${field} 不能超过 500 个字符`)
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) throw new LibraryError('LIBRARY_INVALID', `${field} 不能包含空白或控制字符`)
  return trimmed
}

function requireAssetKind(value: unknown): OpenMontageLibraryAssetKind {
  if (typeof value !== 'string' || !(OPENMONTAGE_LIBRARY_ASSET_KINDS as readonly string[]).includes(value)) {
    throw new LibraryError('LIBRARY_INVALID', 'kind 必须为 character、voice 或 style')
  }
  return value as OpenMontageLibraryAssetKind
}

function normalizeCostPolicy(value: unknown, fallback: OpenMontageLibraryTemplateCostPolicy = 'no_paid_calls'): OpenMontageLibraryTemplateCostPolicy {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'string' || !(OPENMONTAGE_LIBRARY_TEMPLATE_COST_POLICIES as readonly string[]).includes(value)) {
    throw new LibraryError('LIBRARY_INVALID', 'costPolicy 必须为 no_paid_calls 或 paid_approval_required')
  }
  return value as OpenMontageLibraryTemplateCostPolicy
}

function normalizeAssetPayload(kind: OpenMontageLibraryAssetKind, value: unknown): JsonObject {
  if (value === undefined || value === null) return {}
  if (!isPlainObject(value)) throw new LibraryError('LIBRARY_INVALID', 'payload 必须是 JSON 对象')
  const allowed = new Set(OPENMONTAGE_LIBRARY_ASSET_PAYLOAD_KEYS[kind])
  const entries = Object.entries(value)
  if (entries.length > MAX_PAYLOAD_ITEMS) throw new LibraryError('LIBRARY_INVALID', 'payload 字段过多')
  const out: JsonObject = {}
  for (const [key, raw] of entries) {
    if (SECRET_KEY_PATTERN.test(key)) throw new LibraryError('LIBRARY_INVALID', `payload 不能包含敏感字段: ${key}`)
    if (!allowed.has(key)) throw new LibraryError('LIBRARY_INVALID', `${kind} 资产不支持 payload 字段: ${key}`)
    if (raw === undefined) continue
    if (typeof raw === 'string') {
      out[key] = optionalText(raw, `payload.${key}`, 2000)
      continue
    }
    if (Array.isArray(raw)) {
      if (raw.length > 20) throw new LibraryError('LIBRARY_INVALID', `payload.${key} 数量不能超过 20`)
      out[key] = raw.map((item, index) => requireText(item, `payload.${key}[${index}]`, 200))
      continue
    }
    throw new LibraryError('LIBRARY_INVALID', `payload.${key} 必须是字符串或字符串数组`)
  }
  return out
}

function normalizeTemplateSettings(value: unknown, base: OpenMontageLibraryTemplateSettings = {}): OpenMontageLibraryTemplateSettings {
  if (value === undefined || value === null) return deepClone(base)
  if (!isPlainObject(value)) throw new LibraryError('LIBRARY_INVALID', 'settings 必须是 JSON 对象')
  const allowed = new Set(['language', 'durationSec', 'aspectRatio', 'fps', 'budget', 'providerPreferences', 'researchSources'])
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new LibraryError('LIBRARY_INVALID', `模板不支持设置字段: ${key}`)
    if (SECRET_KEY_PATTERN.test(key)) throw new LibraryError('LIBRARY_INVALID', `模板设置不能包含敏感字段: ${key}`)
  }
  const settings: OpenMontageLibraryTemplateSettings = deepClone(base)
  if (value.language !== undefined) {
    if (typeof value.language !== 'string' || !LANGUAGE_PATTERN.test(value.language.trim())) {
      throw new LibraryError('LIBRARY_INVALID', 'language 必须为合法的语言标记，例如 zh-CN')
    }
    settings.language = value.language.trim()
  }
  if (value.durationSec !== undefined) {
    const duration = value.durationSec
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || duration > 7200) {
      throw new LibraryError('LIBRARY_INVALID', 'durationSec 必须是 0 到 7200 之间的有限正数')
    }
    settings.durationSec = duration
  }
  if (value.aspectRatio !== undefined) {
    if (typeof value.aspectRatio !== 'string' || !ASPECT_RATIO_PATTERN.test(value.aspectRatio.trim())) {
      throw new LibraryError('LIBRARY_INVALID', 'aspectRatio 必须为 宽:高 形式，例如 9:16')
    }
    settings.aspectRatio = value.aspectRatio.trim()
  }
  if (value.fps !== undefined) {
    if (typeof value.fps !== 'number' || !Number.isInteger(value.fps) || value.fps < 1 || value.fps > 120) {
      throw new LibraryError('LIBRARY_INVALID', 'fps 必须是 1 到 120 之间的整数')
    }
    settings.fps = value.fps
  }
  if (value.budget !== undefined) {
    if (!isPlainObject(value.budget)) throw new LibraryError('LIBRARY_INVALID', 'budget 必须是 JSON 对象')
    const budget = value.budget
    for (const key of Object.keys(budget)) {
      if (!['currency', 'capMinor', 'requirePaidApproval'].includes(key)) {
        throw new LibraryError('LIBRARY_INVALID', `budget 不支持字段: ${key}`)
      }
    }
    if (typeof budget.currency !== 'string' || !/^[A-Z]{3}$/.test(budget.currency)) {
      throw new LibraryError('LIBRARY_INVALID', 'budget.currency 必须是 3 位大写货币代码')
    }
    if (typeof budget.capMinor !== 'number' || !Number.isInteger(budget.capMinor) || budget.capMinor < 0) {
      throw new LibraryError('LIBRARY_INVALID', 'budget.capMinor 必须是非负整数最小货币单位')
    }
    const requirePaidApproval = budget.requirePaidApproval === undefined ? true : budget.requirePaidApproval
    if (typeof requirePaidApproval !== 'boolean') {
      throw new LibraryError('LIBRARY_INVALID', 'budget.requirePaidApproval 必须是布尔值')
    }
    settings.budget = { currency: budget.currency, capMinor: budget.capMinor, requirePaidApproval }
  }
  if (value.providerPreferences !== undefined) {
    if (!isPlainObject(value.providerPreferences)) throw new LibraryError('LIBRARY_INVALID', 'providerPreferences 必须是 JSON 对象')
    const prefs: Record<string, unknown> = {}
    const entries = Object.entries(value.providerPreferences)
    if (entries.length > 50) throw new LibraryError('LIBRARY_INVALID', 'providerPreferences 字段过多')
    for (const [key, raw] of entries) {
      if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(key)) throw new LibraryError('LIBRARY_INVALID', `providerPreferences 键名不合法: ${key}`)
      if (SECRET_KEY_PATTERN.test(key)) throw new LibraryError('LIBRARY_INVALID', `providerPreferences 不能包含敏感字段: ${key}`)
      prefs[key] = requireText(raw, `providerPreferences.${key}`, 200)
    }
    settings.providerPreferences = prefs
  }
  if (value.researchSources !== undefined) {
    if (!Array.isArray(value.researchSources) || value.researchSources.length > 50) {
      throw new LibraryError('LIBRARY_INVALID', 'researchSources 必须是不超过 50 项的数组')
    }
    try {
      JSON.stringify(value.researchSources)
    } catch {
      throw new LibraryError('LIBRARY_INVALID', 'researchSources 必须是可序列化的 JSON')
    }
    settings.researchSources = deepClone(value.researchSources)
  }
  return settings
}

export function buildLibrarySettingsAttachment(binding: OpenMontageProjectLibraryBindingSnapshot): {
  series?: OpenMontageProjectSeriesAttachment
  template?: OpenMontageProjectTemplateAttachment
  libraryAssets?: OpenMontageProjectAssetAttachment[]
} {
  return {
    ...(binding.series ? { series: { id: binding.series.id, name: binding.series.name } } : {}),
    ...(binding.template
      ? {
          template: {
            id: binding.template.id,
            version: binding.template.version,
            name: binding.template.name,
            pipeline: binding.template.pipeline,
            contentHash: binding.template.contentHash,
          },
        }
      : {}),
    ...(binding.assets.length > 0
      ? {
          libraryAssets: binding.assets.map((asset) => ({
            id: asset.assetId,
            version: asset.version,
            kind: asset.kind,
            name: asset.name,
            source: asset.source,
            license: asset.license,
          })),
        }
      : {}),
  }
}

export function projectLibraryView(record: VideoProjectLibraryBindingRecord | null) {
  if (!record) return null
  return {
    hash: record.hash,
    binding: deepClone(record.binding),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    immutable: true as const,
  }
}

export class LibraryService {
  constructor(private readonly repo: VideoProjectRepository) {}

  getCatalog(): OpenMontageLibraryCatalog {
    return {
      series: this.repo.listLibrarySeries(),
      assets: this.repo.listLibraryAssets(),
      templates: this.repo.listLibraryTemplates(),
      paidCalls: false,
    }
  }

  createSeries(input: { name: unknown; description?: unknown }): OpenMontageLibrarySeries {
    return this.repo.createLibrarySeries({
      name: requireText(input.name, 'name', 200),
      description: optionalText(input.description, 'description', 2000),
    })
  }

  updateSeries(id: string, patch: { name?: unknown; description?: unknown }): OpenMontageLibrarySeries {
    const seriesId = requireText(id, 'id', 200)
    if (!this.repo.getLibrarySeries(seriesId)) {
      throw new LibraryError('LIBRARY_SERIES_NOT_FOUND', '系列不存在')
    }
    if (patch.name === undefined && patch.description === undefined) {
      throw new LibraryError('LIBRARY_INVALID', '没有可修改的系列字段')
    }
    return this.repo.updateLibrarySeries(seriesId, {
      ...(patch.name !== undefined ? { name: requireText(patch.name, 'name', 200) } : {}),
      ...(patch.description !== undefined ? { description: optionalText(patch.description, 'description', 2000) } : {}),
    })
  }

  createAsset(input: LibraryAssetCreateFields): OpenMontageLibraryAsset {
    const kind = requireAssetKind(input.kind)
    if (input.authorized !== true) {
      throw new LibraryError('LIBRARY_AUTHORIZATION_REQUIRED', '复用角色、音色或风格资产需要显式确认授权（authorized: true）')
    }
    const name = requireText(input.name, 'name', 200)
    const description = optionalText(input.description, 'description', 2000)
    const source = requireText(input.source, 'source', 300)
    if (typeof input.license !== 'string' || !input.license.trim()) {
      throw new LibraryError('LIBRARY_LICENSE_REQUIRED', '可复用资产必须声明许可')
    }
    const license = requireText(input.license, 'license', 300)
    const licenseUrl = optionalUrl(input.licenseUrl, 'licenseUrl')
    const attribution = optionalText(input.attribution, 'attribution', 500)
    const payload = normalizeAssetPayload(kind, input.payload)
    const contentHash = sha256Hex(canonicalJson({ kind, name, description, source, license, licenseUrl, attribution, payload }))
    return this.repo.createLibraryAsset({
      kind,
      name,
      description,
      source,
      license,
      licenseUrl,
      attribution,
      payload,
      contentHash,
    })
  }

  updateAsset(id: string, patch: LibraryAssetUpdateFields): OpenMontageLibraryAsset {
    const assetId = requireText(id, 'id', 200)
    const current = this.repo.getLibraryAsset(assetId)
    if (!current) throw new LibraryError('LIBRARY_ASSET_NOT_FOUND', '复用资产不存在')
    if (patch.authorized !== undefined && patch.authorized !== true) {
      throw new LibraryError('LIBRARY_AUTHORIZATION_REQUIRED', '资产必须保持授权状态才能用于项目')
    }
    if (
      patch.name === undefined
      && patch.description === undefined
      && patch.source === undefined
      && patch.license === undefined
      && patch.licenseUrl === undefined
      && patch.attribution === undefined
      && patch.payload === undefined
    ) {
      throw new LibraryError('LIBRARY_INVALID', '没有可修改的资产字段')
    }
    const name = patch.name === undefined ? current.name : requireText(patch.name, 'name', 200)
    const description = patch.description === undefined ? current.description : optionalText(patch.description, 'description', 2000)
    const source = patch.source === undefined ? current.source : requireText(patch.source, 'source', 300)
    const license = patch.license === undefined ? current.license : requireText(patch.license, 'license', 300)
    const licenseUrl = patch.licenseUrl === undefined ? current.licenseUrl : optionalUrl(patch.licenseUrl, 'licenseUrl')
    const attribution = patch.attribution === undefined ? current.attribution : optionalText(patch.attribution, 'attribution', 500)
    const payload = patch.payload === undefined ? deepClone(current.payload) : normalizeAssetPayload(current.kind, patch.payload)
    const contentHash = sha256Hex(canonicalJson({
      kind: current.kind,
      name,
      description,
      source,
      license,
      licenseUrl,
      attribution,
      payload,
    }))
    if (contentHash === current.contentHash) return deepClone(current)
    return this.repo.updateLibraryAsset(assetId, {
      kind: current.kind,
      name,
      description,
      source,
      license,
      licenseUrl,
      attribution,
      payload,
      contentHash,
    })
  }

  createTemplate(input: LibraryTemplateCreateFields): OpenMontageLibraryTemplate {
    const name = requireText(input.name, 'name', 200)
    const pipeline = requireText(input.pipeline, 'pipeline', 100)
    if (!PIPELINE_PATTERN.test(pipeline)) throw new LibraryError('LIBRARY_INVALID', 'pipeline 包含不支持的字符')
    const description = optionalText(input.description, 'description', 2000)
    const settings = normalizeTemplateSettings(input.settings)
    const costPolicy = normalizeCostPolicy(input.costPolicy)
    const contentHash = sha256Hex(canonicalJson({ name, pipeline, description, settings, costPolicy }))
    return this.repo.createLibraryTemplate({
      name,
      pipeline,
      description,
      settings,
      costPolicy,
      contentHash,
    })
  }

  updateTemplate(id: string, patch: LibraryTemplateUpdateFields): OpenMontageLibraryTemplate {
    const templateId = requireText(id, 'id', 200)
    const current = this.repo.getLibraryTemplate(templateId)
    if (!current) throw new LibraryError('LIBRARY_TEMPLATE_NOT_FOUND', '模板不存在')
    if (
      patch.name === undefined
      && patch.pipeline === undefined
      && patch.description === undefined
      && patch.settings === undefined
      && patch.costPolicy === undefined
    ) {
      throw new LibraryError('LIBRARY_INVALID', '没有可修改的模板字段')
    }
    const name = patch.name === undefined ? current.name : requireText(patch.name, 'name', 200)
    const pipeline = patch.pipeline === undefined ? current.pipeline : requireText(patch.pipeline, 'pipeline', 100)
    if (!PIPELINE_PATTERN.test(pipeline)) throw new LibraryError('LIBRARY_INVALID', 'pipeline 包含不支持的字符')
    const description = patch.description === undefined ? current.description : optionalText(patch.description, 'description', 2000)
    const settings = patch.settings === undefined ? deepClone(current.settings) : normalizeTemplateSettings(patch.settings)
    const costPolicy = patch.costPolicy === undefined ? current.costPolicy : normalizeCostPolicy(patch.costPolicy)
    const contentHash = sha256Hex(canonicalJson({ name, pipeline, description, settings, costPolicy }))
    if (contentHash === current.contentHash) return deepClone(current)
    return this.repo.updateLibraryTemplate(templateId, {
      name,
      pipeline,
      description,
      settings,
      costPolicy,
      contentHash,
    })
  }

  resolveBinding(input: LibraryBindingInput): ResolvedLibraryBinding | null {
    if (input.seriesId === undefined && input.templateId === undefined && (input.libraryAssets === undefined || input.libraryAssets.length === 0)) {
      return null
    }
    let series: OpenMontageProjectLibraryBindingSnapshot['series'] = null
    if (input.seriesId !== undefined) {
      const seriesId = requireText(input.seriesId, 'seriesId', 200)
      const record = this.repo.getLibrarySeries(seriesId)
      if (!record) throw new LibraryError('LIBRARY_SERIES_NOT_FOUND', '系列不存在')
      series = { id: record.id, name: record.name, description: record.description }
    }
    let template: OpenMontageProjectLibraryBindingSnapshot['template'] = null
    if (input.templateId !== undefined) {
      const templateId = requireText(input.templateId, 'templateId', 200)
      if (input.templateVersion !== undefined && input.templateVersion !== null) {
        if (typeof input.templateVersion !== 'number' || !Number.isInteger(input.templateVersion) || input.templateVersion < 1) {
          throw new LibraryError('LIBRARY_INVALID', 'templateVersion 必须是正整数')
        }
      }
      const record = this.repo.getLibraryTemplate(templateId)
      if (!record) throw new LibraryError('LIBRARY_TEMPLATE_NOT_FOUND', '模板不存在')
      const version = input.templateVersion ?? record.currentVersion
      const versionRecord = record.versions.find((item) => item.version === version)
      if (!versionRecord) throw new LibraryError('LIBRARY_TEMPLATE_VERSION_NOT_FOUND', `模板版本 v${version} 不存在`)
      template = {
        id: record.templateId,
        version: versionRecord.version,
        name: versionRecord.name,
        pipeline: versionRecord.pipeline,
        description: versionRecord.description,
        settings: deepClone(versionRecord.settings),
        costPolicy: versionRecord.costPolicy,
        contentHash: versionRecord.contentHash,
      }
    }
    const assets: OpenMontageProjectLibraryBindingSnapshot['assets'] = []
    if (input.libraryAssets !== undefined) {
      if (!Array.isArray(input.libraryAssets)) throw new LibraryError('LIBRARY_INVALID', 'libraryAssets 必须是数组')
      if (input.libraryAssets.length > 50) throw new LibraryError('LIBRARY_INVALID', 'libraryAssets 数量不能超过 50')
      const seen = new Set<string>()
      for (const ref of input.libraryAssets) {
        if (!isPlainObject(ref)) throw new LibraryError('LIBRARY_INVALID', 'libraryAssets 每项必须是对象')
        for (const key of Object.keys(ref)) {
          if (key !== 'id' && key !== 'version') throw new LibraryError('LIBRARY_INVALID', `libraryAssets 不支持字段: ${key}`)
        }
        const assetId = requireText(ref.id, 'libraryAssets[].id', 200)
        if (seen.has(assetId)) throw new LibraryError('LIBRARY_INVALID', `不能重复引用同一资产: ${assetId}`)
        seen.add(assetId)
        const record = this.repo.getLibraryAsset(assetId)
        if (!record) throw new LibraryError('LIBRARY_ASSET_NOT_FOUND', `复用资产不存在: ${assetId}`)
        let version = record.currentVersion
        if (ref.version !== undefined && ref.version !== null) {
          if (typeof ref.version !== 'number' || !Number.isInteger(ref.version) || ref.version < 1) {
            throw new LibraryError('LIBRARY_INVALID', 'libraryAssets[].version 必须是正整数')
          }
          version = ref.version
        }
        const versionRecord = record.versions.find((item) => item.version === version)
        if (!versionRecord) throw new LibraryError('LIBRARY_ASSET_VERSION_NOT_FOUND', `资产 ${record.name} 的 v${version} 版本不存在`)
        if (versionRecord.authorized !== true) {
          throw new LibraryError('LIBRARY_AUTHORIZATION_REQUIRED', `资产 ${record.name} 未确认授权，不能复用`)
        }
        assets.push(deepClone(versionRecord))
      }
    }
    const binding: OpenMontageProjectLibraryBindingSnapshot = { series, template, assets }
    return { binding, hash: sha256Hex(canonicalJson(binding)) }
  }
}

export function libraryTemplateContentHash(
  fields: {
    name: string
    pipeline: string
    description: string
    settings: OpenMontageLibraryTemplateSettings
    costPolicy: OpenMontageLibraryTemplateCostPolicy
  },
): string {
  return sha256Hex(canonicalJson(fields))
}

export function newLibraryId(): string {
  return randomUUID()
}
