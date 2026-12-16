import { describe, expect, it } from 'vitest'
import {
  buildProviderOperationId,
  normalizeMimeType,
  providerInputHash,
  providerOutputMime,
  resolveProviderCost,
  resolveProviderErrorContract,
  ProviderContractViolation,
  validateProviderOutputContract,
} from './ProviderContract'
import type { AssetToolResult } from './AssetTools'

const baseResult = (overrides: Partial<AssetToolResult> = {}): AssetToolResult => ({
  outputPath: 'assets/out.mp4',
  costUsd: 0,
  ...overrides,
})

describe('ProviderContract operation identity', () => {
  it('builds deterministic, filesystem-safe operation IDs without secrets', () => {
    const input = {
      projectId: 'project/with space',
      stageKey: 'assets',
      stageRevision: 3,
      assetId: 'hero_shot/1',
      provider: 'muse2api video',
      inputHash: 'abc123',
    }
    const a = buildProviderOperationId(input)
    const b = buildProviderOperationId(input)
    expect(a).toBe(b)
    expect(a).toBe('asset:project-with-space:assets:r3:hero_shot-1:muse2api-video:abc123')
    expect(a).not.toMatch(/api[_-]?key|token|secret|password/i)
    expect(buildProviderOperationId({ ...input, stageRevision: 4 })).not.toBe(a)
    expect(buildProviderOperationId({ ...input, provider: 'other' })).not.toBe(a)
  })

  it('hashes normalized input while ignoring secret-bearing keys', () => {
    const withSecrets = {
      prompt: 'a warm lantern street',
      nested: { apiKey: 'sk-live-secret', access_token: 'tok', Authorization: 'Bearer x', voice: 'narrator' },
      credentials: { password: 'p' },
    }
    const withoutSecrets = {
      prompt: 'a warm lantern street',
      nested: { voice: 'narrator' },
    }
    const h1 = providerInputHash(withSecrets)
    const h2 = providerInputHash(withoutSecrets)
    expect(h1).toBe(h2)
    expect(h1).toHaveLength(64)
    expect(providerInputHash({ prompt: 'different' })).not.toBe(h1)
  })
})

describe('ProviderContract cost classification', () => {
  it('classifies known positive cost', () => {
    const cost = resolveProviderCost(baseResult({ costUsd: 0.42, networkUsed: true, metadata: { remoteJobId: 'job-9' } }))
    expect(cost.costStatus).toBe('known')
    expect(cost.ledgerStatus).toBe('succeeded')
    expect(cost.actualMinor).toBe(42)
    expect(cost.remoteJobId).toBe('job-9')
    expect(cost.billingUncertain).toBe(false)
  })

  it('classifies local zero without network as local-zero', () => {
    const cost = resolveProviderCost(baseResult({ costUsd: 0, networkUsed: false, metadata: { costStatus: 'local-zero' } }))
    expect(cost.costStatus).toBe('local-zero')
    expect(cost.ledgerStatus).toBe('succeeded')
    expect(cost.actualMinor).toBe(0)
    expect(cost.networkUsed).toBe(false)
  })

  it('treats unknown or invalid remote cost as unknown, never $0', () => {
    const unknownDeclared = resolveProviderCost(baseResult({
      costUsd: 0,
      networkUsed: true,
      metadata: { costStatus: 'unknown', remoteJobId: 'job-unknown' },
    }))
    expect(unknownDeclared.costStatus).toBe('unknown')
    expect(unknownDeclared.ledgerStatus).toBe('unknown')
    expect(unknownDeclared.actualMinor).toBeNull()
    expect(unknownDeclared.billingUncertain).toBe(true)
    expect(unknownDeclared.remoteJobId).toBe('job-unknown')
    expect(unknownDeclared.costNote).toBeTruthy()

    const invalid = resolveProviderCost(baseResult({ costUsd: Number.NaN, metadata: {} }))
    expect(invalid.costStatus).toBe('unknown')
    expect(invalid.ledgerStatus).toBe('unknown')

    const networkWithoutCost = resolveProviderCost(baseResult({ costUsd: 0, networkUsed: true, metadata: {} }))
    expect(networkWithoutCost.costStatus).toBe('unknown')
    expect(networkWithoutCost.ledgerStatus).toBe('unknown')
  })
})

describe('ProviderContract output validation', () => {
  const actualSha = 'a'.repeat(64)

  it('maps formats and normalizes MIME types', () => {
    expect(providerOutputMime('PNG')).toBe('image/png')
    expect(providerOutputMime('mp4')).toBe('video/mp4')
    expect(providerOutputMime('wav')).toBe('audio/wav')
    expect(providerOutputMime('unknown')).toBeNull()
    expect(normalizeMimeType('Audio/X-WAV; charset=utf-8')).toBe('audio/wav')
    expect(normalizeMimeType('audio/mp3')).toBe('audio/mpeg')
  })

  it('accepts matching declared output contract and falls back for undeclared license', () => {
    const contract = validateProviderOutputContract({
      format: 'mp4',
      actualSha256: actualSha,
      actualSizeBytes: 1024,
      actualResolution: '1280x720',
      actualDurationSeconds: 5,
      fallbackLicense: 'unknown-license',
      result: baseResult({
        format: 'mp4',
        mimeType: 'video/mp4',
        sha256: actualSha.toUpperCase(),
        sizeBytes: 1024,
        resolution: '1280x720',
        durationSeconds: 5.1,
        license: 'CC-BY-4.0',
      }),
    })
    expect(contract).toEqual({
      format: 'mp4',
      mimeType: 'video/mp4',
      sha256: actualSha,
      sizeBytes: 1024,
      resolution: '1280x720',
      durationSeconds: 5,
      license: 'CC-BY-4.0',
      licenseStatus: 'declared',
    })
  })

  it('marks missing license as not_declared', () => {
    const contract = validateProviderOutputContract({
      format: 'png',
      actualSha256: actualSha,
      actualSizeBytes: 10,
      fallbackLicense: 'unknown-license',
      result: baseResult({ format: 'png', mimeType: 'image/png', sha256: actualSha, sizeBytes: 10 }),
    })
    expect(contract.licenseStatus).toBe('not_declared')
    expect(contract.license).toBe('unknown-license')
  })

  it('rejects MIME, hash, size, format, resolution and duration mismatches', () => {
    const cases: Array<[
      string,
      Partial<AssetToolResult>,
      { format: string; actualSha256: string; actualSizeBytes: number; actualResolution?: string; actualDurationSeconds?: number },
    ]> = [
      ['mime_mismatch', { format: 'png', mimeType: 'video/mp4', sha256: actualSha, sizeBytes: 10 }, { format: 'png', actualSha256: actualSha, actualSizeBytes: 10 }],
      ['sha256_mismatch', { format: 'png', mimeType: 'image/png', sha256: 'b'.repeat(64), sizeBytes: 10 }, { format: 'png', actualSha256: actualSha, actualSizeBytes: 10 }],
      ['size_mismatch', { format: 'png', mimeType: 'image/png', sha256: actualSha, sizeBytes: 11 }, { format: 'png', actualSha256: actualSha, actualSizeBytes: 10 }],
      ['format_mismatch', { format: 'wav', mimeType: 'image/png', sha256: actualSha, sizeBytes: 10 }, { format: 'png', actualSha256: actualSha, actualSizeBytes: 10 }],
      ['resolution_mismatch', { format: 'png', mimeType: 'image/png', sha256: actualSha, sizeBytes: 10, resolution: '1920x1080' }, { format: 'png', actualSha256: actualSha, actualSizeBytes: 10, actualResolution: '1280x720' }],
      ['duration_mismatch', { format: 'mp4', mimeType: 'video/mp4', sha256: actualSha, sizeBytes: 10, durationSeconds: 10 }, { format: 'mp4', actualSha256: actualSha, actualSizeBytes: 10, actualDurationSeconds: 2 }],
    ]
    for (const [reason, overrides, input] of cases) {
      try {
        validateProviderOutputContract({
          ...input,
          fallbackLicense: 'unknown-license',
          result: baseResult(overrides),
        })
        throw new Error(`expected ${reason}`)
      } catch (error) {
        expect(error).toBeInstanceOf(ProviderContractViolation)
        expect((error as ProviderContractViolation).reason).toBe(reason)
      }
    }
  })
})

describe('ProviderContract error classification', () => {
  it('makes billing-uncertain and auth-revoked errors non-retryable', () => {
    expect(resolveProviderErrorContract({ retryable: true, billingUncertain: true, remoteJobId: 'job-1' })).toEqual({
      billingUncertain: true,
      remoteJobId: 'job-1',
      authRevoked: false,
      retryable: false,
    })
    expect(resolveProviderErrorContract({ retryable: true, authRevoked: true })).toEqual({
      billingUncertain: false,
      remoteJobId: null,
      authRevoked: true,
      retryable: false,
    })
    expect(resolveProviderErrorContract({ retryable: true, result: { remoteTaskId: 'job-2' } })).toEqual({
      billingUncertain: false,
      remoteJobId: 'job-2',
      authRevoked: false,
      retryable: true,
    })
  })
})
