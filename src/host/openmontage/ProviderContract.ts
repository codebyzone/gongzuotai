/**
 * Unified provider cost, output and operation contract shared by asset runners
 * and the asset stage ledger. Keeps operation IDs deterministic (never
 * containing secrets), classifies unknown remote billing instead of treating
 * it as $0, and validates runner-declared MIME/hash/size/resolution metadata
 * against the real output bytes.
 */

import { createHash } from 'node:crypto'
import { canonicalJsonForCost } from './CostProtection'
import type { AssetToolResult } from './AssetTools'

export type ProviderCostStatus = 'known' | 'local-zero' | 'unknown'

export const PROVIDER_OUTPUT_MIME: Readonly<Record<string, string>> = {
  png: 'image/png',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
}

const SECRET_KEY_PATTERN = /api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|passwd|authorization|cookie|private[_-]?key|credential/i

export function providerOutputMime(format: string): string | null {
  return PROVIDER_OUTPUT_MIME[format.trim().toLowerCase()] ?? null
}

export function normalizeMimeType(value: string): string {
  const base = value.split(';')[0].trim().toLowerCase()
  if (base === 'audio/x-wav' || base === 'audio/wave' || base === 'audio/vnd.wave') return 'audio/wav'
  if (base === 'audio/mp3') return 'audio/mpeg'
  if (base === 'image/jpg') return 'image/jpeg'
  return base
}

export function safeOperationSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
  return cleaned || 'asset'
}

export function stripProviderInputSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripProviderInputSecrets)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(key)) continue
      out[key] = stripProviderInputSecrets(item)
    }
    return out
  }
  return value
}

export function providerInputHash(value: unknown): string {
  return createHash('sha256')
    .update(canonicalJsonForCost(stripProviderInputSecrets(value)), 'utf8')
    .digest('hex')
}

export function buildProviderOperationId(input: {
  projectId: string
  stageKey: string
  stageRevision: number
  assetId: string
  provider: string
  inputHash: string
}): string {
  return `asset:${safeOperationSegment(input.projectId)}:${input.stageKey}:r${input.stageRevision}:${safeOperationSegment(input.assetId)}:${safeOperationSegment(input.provider)}:${input.inputHash}`
}

export interface NormalizedProviderCost {
  costStatus: ProviderCostStatus
  ledgerStatus: 'succeeded' | 'unknown'
  costUsd: number
  actualMinor: number | null
  remoteJobId: string | null
  costNote: string | null
  networkUsed: boolean
  billingUncertain: boolean
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 256) : null
}

const DEFAULT_UNKNOWN_COST_NOTE = 'provider 未返回可核实的费用/用量，真实费用未知，不得视为 $0'

/**
 * Classify a successful runner result for the cost ledger. Unknown or
 * unverifiable remote cost stays 'unknown' (never silently settled as $0);
 * local computation with no charge is 'local-zero'; positive declared cost is
 * 'known'. Remote job IDs come from runner metadata.
 */
export function resolveProviderCost(result: AssetToolResult): NormalizedProviderCost {
  const metadata = isPlainObject(result.metadata) ? result.metadata : {}
  const rawCost = Number(result.costUsd)
  const costValid = Number.isFinite(rawCost) && rawCost >= 0
  const costUsd = costValid ? rawCost : 0
  const declaredRaw = typeof metadata.costStatus === 'string' ? metadata.costStatus.trim() : ''
  const declared = declaredRaw === 'unknown' || declaredRaw === 'local-zero' || declaredRaw === 'known' ? declaredRaw : null
  const networkUsed = result.networkUsed === true || metadata.networkUsed === true
  const remoteJobId = nonEmptyString(metadata.remoteJobId) ?? nonEmptyString(metadata.remoteTaskId)
  const costNote = nonEmptyString(metadata.costNote) ?? (declared === 'unknown' || !costValid ? DEFAULT_UNKNOWN_COST_NOTE : null)
  let costStatus: ProviderCostStatus
  if (!costValid || declared === 'unknown') {
    costStatus = 'unknown'
  } else if (declared === 'local-zero') {
    costStatus = costUsd === 0 ? 'local-zero' : 'unknown'
  } else if (costUsd > 0) {
    costStatus = 'known'
  } else if (networkUsed) {
    costStatus = 'unknown'
  } else {
    costStatus = 'local-zero'
  }
  const unknown = costStatus === 'unknown'
  return {
    costStatus,
    ledgerStatus: unknown ? 'unknown' : 'succeeded',
    costUsd: unknown ? 0 : costUsd,
    actualMinor: unknown ? null : Math.round(costUsd * 100),
    remoteJobId,
    costNote: costNote ?? (unknown ? DEFAULT_UNKNOWN_COST_NOTE : null),
    networkUsed: networkUsed || unknown,
    billingUncertain: unknown,
  }
}

export class ProviderContractViolation extends Error {
  constructor(readonly reason: string, message: string) {
    super(message)
    this.name = 'ProviderContractViolation'
  }
}

export interface ProviderOutputContract {
  format: string
  mimeType: string
  sha256: string
  sizeBytes: number
  resolution?: string
  durationSeconds?: number
  license: string
  licenseStatus: 'declared' | 'not_declared'
}

export function validateProviderOutputContract(input: {
  format: string
  actualSha256: string
  actualSizeBytes: number
  actualResolution?: string
  actualDurationSeconds?: number
  result: AssetToolResult
  fallbackLicense: string
}): ProviderOutputContract {
  const { format, result } = input
  const mimeType = providerOutputMime(format)
  if (!mimeType) {
    throw new ProviderContractViolation('unsupported_format', `不支持的素材输出格式 ${format}`)
  }
  const declaredFormat = typeof result.format === 'string' ? result.format.trim().toLowerCase() : ''
  if (declaredFormat && declaredFormat !== format) {
    throw new ProviderContractViolation('format_mismatch', `provider 声明的输出格式 ${declaredFormat} 与实际格式 ${format} 不一致`)
  }
  const declaredMime = typeof result.mimeType === 'string' && result.mimeType.trim() ? result.mimeType : ''
  if (declaredMime && normalizeMimeType(declaredMime) !== normalizeMimeType(mimeType)) {
    throw new ProviderContractViolation('mime_mismatch', `provider 声明的 MIME ${declaredMime} 与实际输出类型 ${mimeType} 不一致`)
  }
  const declaredSha = typeof result.sha256 === 'string' && result.sha256.trim() ? result.sha256.trim().toLowerCase() : ''
  if (declaredSha && declaredSha !== input.actualSha256.toLowerCase()) {
    throw new ProviderContractViolation('sha256_mismatch', 'provider 声明的输出 SHA-256 与实际文件哈希不一致')
  }
  if (result.sizeBytes !== undefined) {
    if (!Number.isInteger(result.sizeBytes) || result.sizeBytes < 0 || result.sizeBytes !== input.actualSizeBytes) {
      throw new ProviderContractViolation('size_mismatch', 'provider 声明的输出大小与实际文件大小不一致')
    }
  }
  const declaredResolution = typeof result.resolution === 'string' && result.resolution.trim() ? result.resolution.trim() : ''
  if (declaredResolution && input.actualResolution && declaredResolution !== input.actualResolution) {
    throw new ProviderContractViolation(
      'resolution_mismatch',
      `provider 声明的分辨率 ${declaredResolution} 与实际输出 ${input.actualResolution} 不一致`,
    )
  }
  if (typeof result.durationSeconds === 'number' && Number.isFinite(result.durationSeconds) && result.durationSeconds >= 0
    && input.actualDurationSeconds !== undefined && Number.isFinite(input.actualDurationSeconds)) {
    const tolerance = Math.max(0.25, input.actualDurationSeconds * 0.05)
    if (Math.abs(result.durationSeconds - input.actualDurationSeconds) > tolerance) {
      throw new ProviderContractViolation(
        'duration_mismatch',
        `provider 声明的时长 ${result.durationSeconds}s 与实际输出 ${input.actualDurationSeconds}s 不一致`,
      )
    }
  }
  const declaredLicense = typeof result.license === 'string' && result.license.trim() ? result.license.trim() : ''
  const metadata = result.metadata && typeof result.metadata === 'object' && !Array.isArray(result.metadata)
    ? result.metadata as Record<string, unknown>
    : {}
  const licenseStatus: ProviderOutputContract['licenseStatus'] = declaredLicense ? 'declared' : 'not_declared'
  return {
    format,
    mimeType,
    sha256: input.actualSha256.toLowerCase(),
    sizeBytes: input.actualSizeBytes,
    ...(input.actualResolution ? { resolution: input.actualResolution } : {}),
    ...(input.actualDurationSeconds !== undefined ? { durationSeconds: input.actualDurationSeconds } : {}),
    license: declaredLicense || input.fallbackLicense,
    licenseStatus: metadata.licenseStatus === 'not_declared' || metadata.licenseStatus === 'declared'
      ? metadata.licenseStatus
      : licenseStatus,
  }
}

export interface ProviderErrorContract {
  billingUncertain: boolean
  remoteJobId: string | null
  authRevoked: boolean
  retryable: boolean
}

export function resolveProviderErrorContract(cause: unknown): ProviderErrorContract {
  const error = cause && typeof cause === 'object'
    ? cause as { retryable?: unknown; billingUncertain?: unknown; remoteJobId?: unknown; authRevoked?: unknown; result?: unknown }
    : {}
  const details = error.result && typeof error.result === 'object' && !Array.isArray(error.result)
    ? error.result as Record<string, unknown>
    : {}
  const billingUncertain = error.billingUncertain === true || details.billingUncertain === true
  const authRevoked = error.authRevoked === true || details.authRevoked === true
  const remoteJobId = nonEmptyString(error.remoteJobId) ?? nonEmptyString(details.remoteJobId) ?? nonEmptyString(details.remoteTaskId)
  return {
    billingUncertain,
    remoteJobId,
    authRevoked,
    retryable: error.retryable === true && !billingUncertain && !authRevoked,
  }
}
