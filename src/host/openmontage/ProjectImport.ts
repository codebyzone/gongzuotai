import { createHash } from 'node:crypto'
import {
  OPENMONTAGE_IMPORT_RETENTION_POLICIES,
  OPENMONTAGE_IMPORT_SOURCE_TYPES,
  type OpenMontageImportAssetKind,
  type OpenMontageImportAssetSnapshot,
  type OpenMontageImportLicenseSnapshot,
  type OpenMontageImportLicenseStatus,
  type OpenMontageImportRetentionPolicy,
  type OpenMontageImportSourceStatus,
  type OpenMontageImportSourceType,
  type OpenMontageImportTextSnapshot,
  type OpenMontageProjectImportDetail,
  type OpenMontageProjectImportSummary,
} from '../../shared/openmontage/import'
import { redactBridgeText } from './BridgeClient'
import type { VideoProjectImportRecord } from '../storage/videoProjectRepository'

const MAX_SOURCE_ID_LENGTH = 200
const MAX_TITLE_LENGTH = 400
const MAX_SUMMARY_LENGTH = 4000
const MAX_BODY_LENGTH = 200_000
const MAX_ASSET_REFS = 100
const MAX_LICENSE_LENGTH = 200
const LICENSE_STATUSES: readonly OpenMontageImportLicenseStatus[] = ['declared', 'not_declared']
const ASSET_KINDS: readonly OpenMontageImportAssetKind[] = ['image', 'audio', 'video', 'document', 'other']
const SOURCE_STATUSES: readonly OpenMontageImportSourceStatus[] = ['available', 'deleted']
const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/
const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,127}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,127}$/
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/

type JsonObject = Record<string, unknown>

export class ProjectImportError extends Error {
  constructor(
    readonly code: 'VALIDATION_ERROR',
    message: string,
  ) {
    super(message)
    this.name = 'ProjectImportError'
  }
}

export interface NormalizedProjectImportSource {
  type: OpenMontageImportSourceType
  id: string
  revision: number
  title: string
  status: OpenMontageImportSourceStatus
  capturedAt: string | null
  text: OpenMontageImportTextSnapshot
  assets: OpenMontageImportAssetSnapshot[]
  license: OpenMontageImportLicenseSnapshot
  snapshotHash: string
}

export function isImportSourceType(value: unknown): value is OpenMontageImportSourceType {
  return typeof value === 'string' && (OPENMONTAGE_IMPORT_SOURCE_TYPES as readonly string[]).includes(value)
}

export function normalizeImportSourceStatus(value: unknown, field = 'status'): OpenMontageImportSourceStatus {
  if (value === undefined || value === null) return 'available'
  if (typeof value !== 'string' || !(SOURCE_STATUSES as readonly string[]).includes(value)) {
    throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须为 available 或 deleted`)
  }
  return value as OpenMontageImportSourceStatus
}

export function normalizeImportRetentionPolicy(value: unknown): OpenMontageImportRetentionPolicy {
  if (value === undefined || value === null) return 'retain_snapshot'
  if (typeof value !== 'string' || !(OPENMONTAGE_IMPORT_RETENTION_POLICIES as readonly string[]).includes(value)) {
    throw new ProjectImportError('VALIDATION_ERROR', 'retentionPolicy 必须为 retain_snapshot 或 require_source')
  }
  return value as OpenMontageImportRetentionPolicy
}

export function normalizeProjectImportSource(value: unknown): NormalizedProjectImportSource {
  const source = plainObject(value, 'source', new Set([
    'type', 'id', 'revision', 'title', 'status', 'capturedAt', 'text', 'assets', 'license',
  ]))
  const type = source.type
  if (!isImportSourceType(type)) {
    throw new ProjectImportError('VALIDATION_ERROR', `source.type 必须为 ${OPENMONTAGE_IMPORT_SOURCE_TYPES.join('/')} 之一`)
  }
  const id = printableString(source.id, 'source.id', MAX_SOURCE_ID_LENGTH)
  const revision = nonNegativeInteger(source.revision, 'source.revision')
  const title = printableString(source.title, 'source.title', MAX_TITLE_LENGTH)
  const status = normalizeImportSourceStatus(source.status, 'source.status')
  const capturedAt = optionalTimestamp(source.capturedAt, 'source.capturedAt')
  const text = normalizeTextSnapshot(source.text, title)
  const assets = normalizeAssetSnapshots(source.assets)
  const license = normalizeLicenseSnapshot(source.license, 'source.license')
  const snapshotHash = createHash('sha256')
    .update(stableStringify({
      sourceType: type,
      sourceId: id,
      sourceRevision: revision,
      title,
      capturedAt,
      text,
      assets,
      license,
    }))
    .digest('hex')
  return {
    type,
    id,
    revision,
    title,
    status,
    capturedAt,
    text,
    assets,
    license,
    snapshotHash,
  }
}

export function buildProjectImportSummary(
  record: VideoProjectImportRecord,
  assetAvailability: (assetId: string) => 'present' | 'missing',
): OpenMontageProjectImportSummary {
  const { snapshot } = record
  const missingAssetRefs: string[] = []
  for (const asset of snapshot.assets) {
    if (asset.assetId === null) continue
    if (assetAvailability(asset.assetId) === 'missing') missingAssetRefs.push(asset.ref)
  }
  const warnings = buildImportWarnings(snapshot, missingAssetRefs)
  const sourceReferenceState = snapshot.sourceStatus === 'deleted' || missingAssetRefs.length > 0
    ? 'missing'
    : 'available'
  return {
    projectId: record.projectId,
    snapshotId: snapshot.id,
    sourceType: snapshot.sourceType,
    sourceId: snapshot.sourceId,
    sourceRevision: snapshot.sourceRevision,
    snapshotHash: snapshot.snapshotHash,
    importVersion: record.importVersion,
    retentionPolicy: record.retentionPolicy,
    sourceStatus: snapshot.sourceStatus,
    sourceReferenceState,
    snapshotRetained: true,
    capturedAt: snapshot.capturedAt,
    license: snapshot.license,
    assetCount: snapshot.assets.length,
    missingAssetCount: missingAssetRefs.length,
    warnings,
    createdAt: record.createdAt,
  }
}

export function buildProjectImportDetail(
  record: VideoProjectImportRecord,
  assetAvailability: (assetId: string) => 'present' | 'missing',
): OpenMontageProjectImportDetail {
  const summary = buildProjectImportSummary(record, assetAvailability)
  const { snapshot } = record
  return {
    projectId: record.projectId,
    importVersion: record.importVersion,
    retentionPolicy: record.retentionPolicy,
    snapshot: {
      ...snapshot,
      text: { ...snapshot.text },
      license: { ...snapshot.license },
      assets: snapshot.assets.map((asset) => ({
        ...asset,
        referenceState: asset.assetId === null
          ? 'snapshot_only'
          : assetAvailability(asset.assetId),
      })),
    },
    sourceReference: {
      state: summary.sourceReferenceState,
      sourceType: snapshot.sourceType,
      sourceId: snapshot.sourceId,
      sourceRevision: snapshot.sourceRevision,
      snapshotRetained: true,
      missingAssetRefs: snapshot.assets
        .filter((asset) => asset.assetId !== null && assetAvailability(asset.assetId) === 'missing')
        .map((asset) => asset.ref),
      warnings: summary.warnings,
    },
    paidCalls: false,
  }
}

export function redactImportStrings<T>(value: T): T {
  if (typeof value === 'string') return redactBridgeText(value) as T
  if (Array.isArray(value)) return value.map((item) => redactImportStrings(item)) as T
  if (value && typeof value === 'object') {
    const out: JsonObject = {}
    for (const [key, child] of Object.entries(value as JsonObject)) {
      out[key] = redactImportStrings(child)
    }
    return out as T
  }
  return value
}

function buildImportWarnings(snapshot: VideoProjectImportRecord['snapshot'], missingAssetRefs: string[]): string[] {
  const warnings: string[] = []
  if (snapshot.sourceStatus === 'deleted') {
    warnings.push(`来源作品（${snapshot.sourceType}:${snapshot.sourceId} 版本 ${snapshot.sourceRevision}）已删除，保留导入时的合法快照。`)
  }
  if (snapshot.license.licenseStatus === 'not_declared') {
    warnings.push('来源许可未声明，许可快照按原样保留，发布前需人工确认授权。')
  }
  if (missingAssetRefs.length > 0) {
    const shown = missingAssetRefs.slice(0, 10).join('、')
    const suffix = missingAssetRefs.length > 10 ? ` 等 ${missingAssetRefs.length} 项` : ''
    warnings.push(`素材引用缺失：${shown}${suffix}；快照正文与许可仍保留，可重新关联素材。`)
  }
  return warnings
}

function normalizeTextSnapshot(value: unknown, fallbackTitle: string): OpenMontageImportTextSnapshot {
  const text = plainObject(value, 'source.text', new Set(['title', 'summary', 'body', 'language']))
  const title = text.title === undefined
    ? fallbackTitle
    : printableString(text.title, 'source.text.title', MAX_TITLE_LENGTH)
  const summary = text.summary === undefined || text.summary === null
    ? ''
    : textString(text.summary, 'source.text.summary', MAX_SUMMARY_LENGTH, true)
  const body = textString(text.body, 'source.text.body', MAX_BODY_LENGTH, false)
  if (!body.trim()) throw new ProjectImportError('VALIDATION_ERROR', 'source.text.body 不能为空')
  let language: string | null = null
  if (text.language !== undefined && text.language !== null && text.language !== '') {
    if (typeof text.language !== 'string' || !LANGUAGE_PATTERN.test(text.language.trim())) {
      throw new ProjectImportError('VALIDATION_ERROR', 'source.text.language 必须为合法的语言标记，例如 zh-CN')
    }
    language = text.language.trim()
  }
  return { title, summary, body, language }
}

function normalizeAssetSnapshots(value: unknown): OpenMontageImportAssetSnapshot[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new ProjectImportError('VALIDATION_ERROR', 'source.assets 必须是数组')
  if (value.length > MAX_ASSET_REFS) {
    throw new ProjectImportError('VALIDATION_ERROR', `source.assets 数量超过 ${MAX_ASSET_REFS}`)
  }
  const seen = new Set<string>()
  return value.map((raw, index) => {
    const field = `source.assets[${index}]`
    const asset = plainObject(raw, field, new Set([
      'ref', 'assetId', 'kind', 'name', 'mimeType', 'sha256', 'sizeBytes',
      'licenseStatus', 'license', 'attribution',
    ]))
    const ref = printableString(asset.ref, `${field}.ref`, MAX_SOURCE_ID_LENGTH)
    if (seen.has(ref)) throw new ProjectImportError('VALIDATION_ERROR', `${field}.ref 重复: ${ref}`)
    seen.add(ref)
    const kind = asset.kind === undefined || asset.kind === null ? 'other' : asset.kind
    if (typeof kind !== 'string' || !(ASSET_KINDS as readonly string[]).includes(kind)) {
      throw new ProjectImportError('VALIDATION_ERROR', `${field}.kind 必须为 ${ASSET_KINDS.join('/')} 之一`)
    }
    const name = printableString(asset.name, `${field}.name`, MAX_TITLE_LENGTH)
    let assetId: string | null = null
    if (asset.assetId !== undefined && asset.assetId !== null && asset.assetId !== '') {
      assetId = printableString(asset.assetId, `${field}.assetId`, MAX_SOURCE_ID_LENGTH)
    }
    let mimeType: string | null = null
    if (asset.mimeType !== undefined && asset.mimeType !== null && asset.mimeType !== '') {
      if (typeof asset.mimeType !== 'string') throw new ProjectImportError('VALIDATION_ERROR', `${field}.mimeType 必须是字符串`)
      mimeType = asset.mimeType.trim().toLowerCase()
      if (!MIME_PATTERN.test(mimeType)) throw new ProjectImportError('VALIDATION_ERROR', `${field}.mimeType 不是合法的 MIME 类型`)
    }
    let sha256: string | null = null
    if (asset.sha256 !== undefined && asset.sha256 !== null && asset.sha256 !== '') {
      if (typeof asset.sha256 !== 'string' || !SHA256_PATTERN.test(asset.sha256.toLowerCase())) {
        throw new ProjectImportError('VALIDATION_ERROR', `${field}.sha256 必须是 64 位十六进制摘要`)
      }
      sha256 = asset.sha256.toLowerCase()
    }
    let sizeBytes: number | null = null
    if (asset.sizeBytes !== undefined && asset.sizeBytes !== null) {
      if (typeof asset.sizeBytes !== 'number' || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 0) {
        throw new ProjectImportError('VALIDATION_ERROR', `${field}.sizeBytes 必须是非负整数`)
      }
      sizeBytes = asset.sizeBytes
    }
    const licenseStatusRaw = asset.licenseStatus === undefined || asset.licenseStatus === null
      ? 'not_declared'
      : asset.licenseStatus
    if (typeof licenseStatusRaw !== 'string' || !(LICENSE_STATUSES as readonly string[]).includes(licenseStatusRaw)) {
      throw new ProjectImportError('VALIDATION_ERROR', `${field}.licenseStatus 必须为 declared 或 not_declared`)
    }
    const licenseStatus = licenseStatusRaw as OpenMontageImportLicenseStatus
    let license: string | null = null
    if (licenseStatus === 'declared') {
      license = printableString(asset.license, `${field}.license`, MAX_LICENSE_LENGTH)
    } else if (asset.license !== undefined && asset.license !== null && asset.license !== '') {
      printableString(asset.license, `${field}.license`, MAX_LICENSE_LENGTH)
    }
    const attribution = optionalPrintableString(asset.attribution, `${field}.attribution`, 500)
    return {
      ref,
      assetId,
      kind: kind as OpenMontageImportAssetKind,
      name,
      mimeType,
      sha256,
      sizeBytes,
      licenseStatus,
      license,
      attribution,
    }
  })
}

function normalizeLicenseSnapshot(value: unknown, field: string): OpenMontageImportLicenseSnapshot {
  if (value === undefined || value === null) {
    return { licenseStatus: 'not_declared', license: null, attribution: null, usageNotes: null }
  }
  const license = plainObject(value, field, new Set(['licenseStatus', 'license', 'attribution', 'usageNotes']))
  const statusRaw = license.licenseStatus === undefined || license.licenseStatus === null
    ? 'not_declared'
    : license.licenseStatus
  if (typeof statusRaw !== 'string' || !(LICENSE_STATUSES as readonly string[]).includes(statusRaw)) {
    throw new ProjectImportError('VALIDATION_ERROR', `${field}.licenseStatus 必须为 declared 或 not_declared`)
  }
  const licenseStatus = statusRaw as OpenMontageImportLicenseStatus
  let licenseValue: string | null = null
  if (licenseStatus === 'declared') {
    licenseValue = printableString(license.license, `${field}.license`, MAX_LICENSE_LENGTH)
  } else if (license.license !== undefined && license.license !== null && license.license !== '') {
    printableString(license.license, `${field}.license`, MAX_LICENSE_LENGTH)
  }
  return {
    licenseStatus,
    license: licenseValue,
    attribution: optionalPrintableString(license.attribution, `${field}.attribution`, 500),
    usageNotes: optionalTextString(license.usageNotes, `${field}.usageNotes`, 2000),
  }
}

function plainObject(value: unknown, field: string, allowedKeys: Set<string>): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须是 JSON 对象`)
  }
  const object = value as JsonObject
  for (const key of Object.keys(object)) {
    if (!allowedKeys.has(key)) {
      throw new ProjectImportError('VALIDATION_ERROR', `${field} 包含不支持的字段: ${redactBridgeText(key)}`)
    }
  }
  return object
}

function printableString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string') throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须是非空字符串`)
  const trimmed = value.trim()
  if (!trimmed) throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须是非空字符串`)
  if (trimmed.length > maxLength) throw new ProjectImportError('VALIDATION_ERROR', `${field} 长度超过 ${maxLength}`)
  if (CONTROL_CHAR_PATTERN.test(trimmed)) throw new ProjectImportError('VALIDATION_ERROR', `${field} 不能包含控制字符`)
  return trimmed
}

function optionalPrintableString(value: unknown, field: string, maxLength: number): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须是字符串`)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLength) throw new ProjectImportError('VALIDATION_ERROR', `${field} 长度超过 ${maxLength}`)
  if (CONTROL_CHAR_PATTERN.test(trimmed)) throw new ProjectImportError('VALIDATION_ERROR', `${field} 不能包含控制字符`)
  return trimmed
}

function textString(value: unknown, field: string, maxLength: number, trim: boolean): string {
  if (typeof value !== 'string') throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须是字符串`)
  const out = trim ? value.trim() : value
  if (out.length > maxLength) throw new ProjectImportError('VALIDATION_ERROR', `${field} 长度超过 ${maxLength}`)
  return out
}

function optionalTextString(value: unknown, field: string, maxLength: number): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须是字符串`)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLength) throw new ProjectImportError('VALIDATION_ERROR', `${field} 长度超过 ${maxLength}`)
  return trimmed
}

function nonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须是非负整数`)
  }
  return value
}

function optionalTimestamp(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !value.trim()) {
    throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须是合法的时间字符串`)
  }
  const parsed = Date.parse(value.trim())
  if (Number.isNaN(parsed)) throw new ProjectImportError('VALIDATION_ERROR', `${field} 必须是合法的时间字符串`)
  return new Date(parsed).toISOString()
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`
  const entries = Object.entries(value as JsonObject)
    .filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`).join(',')}}`
}
