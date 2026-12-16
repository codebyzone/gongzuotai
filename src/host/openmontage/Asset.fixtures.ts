import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { deflateSync } from 'node:zlib'
import { AssetToolError, type AssetToolRequest, type AssetToolResult, type AssetToolRunner } from './AssetTools'
import { ttsRateForPace } from './ScriptTts'

const stringArray = { type: 'array', items: { type: 'string' } }

/** Self-authored synthetic asset_manifest schema for tests; real runs read the installed upstream schema. */
export const ASSET_MANIFEST_SYNTHETIC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/artifacts/asset_manifest',
  title: 'Synthetic Asset Manifest Fixture',
  type: 'object',
  required: ['version', 'assets'],
  properties: {
    version: { type: 'string', const: '1.0' },
    assets: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'type', 'path', 'source_tool', 'scene_id'],
        properties: {
          id: { type: 'string' },
          type: {
            type: 'string',
            enum: ['image', 'video', 'audio', 'narration', 'music', 'sfx', 'diagram', 'animation', '3d_asset', '3d_world', 'code_snippet', 'subtitle', 'font', 'lut'],
          },
          path: { type: 'string' },
          source_tool: { type: 'string' },
          scene_id: { type: 'string' },
          prompt: { type: 'string' },
          seed: { type: 'integer' },
          model: { type: 'string' },
          cost_usd: { type: 'number', minimum: 0 },
          duration_seconds: { type: 'number', minimum: 0 },
          resolution: { type: 'string' },
          format: { type: 'string' },
          quality_score: { type: 'number', minimum: 0, maximum: 1 },
          subtype: { type: 'string' },
          generation_summary: { type: 'string' },
          provider: { type: 'string' },
          license: { type: 'string' },
          original_url: { type: 'string' },
          voice_performance: {
            type: 'object',
            additionalProperties: false,
            properties: {
              source_section_id: { type: 'string' },
              delivery_cues_applied: { type: 'boolean' },
              provider_text_used: { type: 'boolean' },
              provider_settings: { type: 'object', additionalProperties: true },
              sample_approved: { type: 'boolean' },
              sample_path: { type: 'string' },
              review_notes: { type: 'string' },
            },
          },
        },
        additionalProperties: false,
      },
    },
    total_cost_usd: { type: 'number', minimum: 0 },
    metadata: { type: 'object' },
  },
  additionalProperties: false,
}

export interface SyntheticAssetToolRunnerOptions {
  costUsdByTool?: Record<string, number>
  failTools?: string[]
  failWith?: (request: AssetToolRequest) => Error | null
  providerByTool?: Record<string, string>
  secondsPerChineseChar?: number
  secondsPerEnglishWord?: number
  visualDimensionsByTool?: Record<string, { width: number; height: number }>
  musicDurationCapSeconds?: number
  networkUsedByTool?: Record<string, boolean>
  metadataByTool?: Record<string, Record<string, unknown>>
}

export interface SyntheticAssetCall {
  toolName: string
  assetId: string
  outputPath: string
  inputs: Record<string, unknown>
}

export interface SyntheticAssetToolRunner extends AssetToolRunner {
  readonly calls: SyntheticAssetCall[]
  resetCalls(): void
  setFailTools(tools: string[]): void
  setFailWith(handler: ((request: AssetToolRequest) => Error | null) | undefined): void
  setCosts(costs: Record<string, number>): void
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBytes = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0)
  return Buffer.concat([length, typeBytes, data, crc])
}

/** Computes the proportional fit dimensions used by createTinyPng (max side 512). */
export function tinyPngDimensions(width: number, height: number): { width: number; height: number } {
  const safeWidth = Math.max(1, Math.round(width))
  const safeHeight = Math.max(1, Math.round(height))
  const scale = Math.min(1, 512 / Math.max(safeWidth, safeHeight))
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  }
}

/** Builds a real, valid PNG with deterministic high-contrast pattern so motion QC observes real animation. */
export function createTinyPng(width: number, height: number): Buffer {
  const { width: safeWidth, height: safeHeight } = tinyPngDimensions(width, height)
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(safeWidth, 0)
  ihdr.writeUInt32BE(safeHeight, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const stride = 1 + safeWidth * 3
  const raw = Buffer.alloc(stride * safeHeight)
  for (let y = 0; y < safeHeight; y += 1) {
    let cursor = y * stride
    raw[cursor] = 0
    cursor += 1
    for (let x = 0; x < safeWidth; x += 1) {
      const cell = (Math.floor(x / 24) + Math.floor(y / 24)) % 2
      const stripe = (x + y) % 64 < 32
      const gx = Math.floor((x / Math.max(1, safeWidth - 1)) * 88)
      const gy = Math.floor((y / Math.max(1, safeHeight - 1)) * 64)
      raw[cursor] = cell ? 220 : 28 + gx
      raw[cursor + 1] = cell ? 168 + gy : 44 + Math.floor(gy / 2)
      raw[cursor + 2] = stripe ? 128 + gx : 36 + gy
      cursor += 3
    }
  }
  const idat = deflateSync(raw)
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/** Builds a real PCM WAV buffer of silence with the requested duration. */
export function createSilentWav(durationSeconds: number, sampleRate = 8000): Buffer {
  const seconds = Math.max(0.05, durationSeconds)
  const sampleCount = Math.max(1, Math.round(seconds * sampleRate))
  const dataSize = sampleCount * 2
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + dataSize, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(dataSize, 40)
  return Buffer.concat([header, Buffer.alloc(dataSize)])
}

function createToneWav(durationSeconds: number, sampleRate = 16000): Buffer {
  const seconds = Math.max(0.05, durationSeconds)
  const sampleCount = Math.max(1, Math.round(seconds * sampleRate))
  const dataSize = sampleCount * 2
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + dataSize, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(dataSize, 40)
  const pcm = Buffer.alloc(dataSize)
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = Math.sin((2 * Math.PI * 330 * i) / sampleRate) * 0.18
    pcm.writeInt16LE(Math.round(sample * 32767), i * 2)
  }
  return Buffer.concat([header, pcm])
}

function syntheticTtsDurationSeconds(text: string, pace: string | undefined, secondsPerChinese: number, secondsPerEnglishWord: number): number {
  const trimmed = text.trim()
  const isEnglish = /^[A-Za-z0-9\s.,!?'"():;%+-]+$/.test(trimmed) && /[A-Za-z]{2,}/.test(trimmed)
  const units = isEnglish
    ? trimmed.split(/\s+/).filter(Boolean).length
    : trimmed.replace(/\s+/g, '').length
  const rawSeconds = isEnglish ? units * secondsPerEnglishWord : units * secondsPerChinese
  const rate = ttsRateForPace(pace)
  return Math.round(Math.max(0.5, rawSeconds / rate) * 1000) / 1000
}

function runFfmpegFixture(tempPrefix: string, extension: string, argsPrefix: string[]): Buffer {
  const tempDir = join(tmpdir(), `paipiange-om-ff-${tempPrefix}-${randomUUID()}`)
  mkdirSync(tempDir, { recursive: true })
  const output = join(tempDir, `fixture.${extension}`)
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...argsPrefix, '-y', output], {
      timeout: 30000,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    return readFileSync(output)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

function videoDimensionsForAspect(aspect: string): { width: number; height: number } {
  switch (aspect) {
    case '9:16': return { width: 360, height: 640 }
    case '1:1': return { width: 480, height: 480 }
    case '4:5': return { width: 432, height: 540 }
    case '4:3': return { width: 640, height: 480 }
    case '16:9':
    default:
      return { width: 640, height: 360 }
  }
}

function safeWrite(projectRoot: string, relativePath: string, data: Buffer): void {
  if (!relativePath || isAbsolute(relativePath) || relativePath.includes('\\')) {
    throw new AssetToolError('ASSET_TOOL_FAILED', '合成素材输出路径必须为相对路径')
  }
  const segments = relativePath.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new AssetToolError('ASSET_TOOL_FAILED', '合成素材输出路径非法')
  }
  const root = resolve(projectRoot)
  const target = resolve(root, ...segments)
  const rel = relative(root, target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new AssetToolError('ASSET_TOOL_FAILED', '合成素材输出路径超出项目目录')
  }
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
}

/**
 * Deterministic synthetic runner used only by unit/API tests. It writes valid
 * local PNG/WAV fixture bytes so no production path can mistake it for a real
 * upstream tool; real-tool tests use LocalSapiAssetToolRunner and BridgeAssetToolRunner.
 */
export function createSyntheticAssetToolRunner(options: SyntheticAssetToolRunnerOptions = {}): SyntheticAssetToolRunner {
  const secondsPerChinese = options.secondsPerChineseChar ?? 0.19
  const secondsPerEnglishWord = options.secondsPerEnglishWord ?? 0.32
  const calls: SyntheticAssetCall[] = []
  let failTools = new Set(options.failTools ?? [])
  let failWith = options.failWith
  let costs = { ...(options.costUsdByTool ?? {}) }
  const providers = { ...(options.providerByTool ?? {}) }

  const runner: SyntheticAssetToolRunner = {
    id: 'synthetic-asset-fixture',
    calls,
    resetCalls() { calls.length = 0 },
    setFailTools(tools: string[]) { failTools = new Set(tools) },
    setFailWith(handler) { failWith = handler },
    setCosts(next) { costs = { ...next } },
    supports(toolName: string): boolean {
      return ['tts_selector', 'diagram_gen', 'code_snippet', 'image_selector', 'video_selector', 'music_gen'].includes(toolName)
    },
    async execute(request: AssetToolRequest): Promise<AssetToolResult> {
      calls.push({ toolName: request.toolName, assetId: request.assetId, outputPath: request.outputPath, inputs: { ...request.inputs } })
      if (failTools.has(request.toolName)) {
        throw new AssetToolError('ASSET_TOOL_FAILED', `synthetic failure for ${request.toolName}`, true)
      }
      if (failWith) {
        const failure = failWith(request)
        if (failure) throw failure
      }
      const costUsd = costs[request.toolName] ?? 0
      const provider = providers[request.toolName] ?? request.provider
      if (request.toolName === 'tts_selector') {
        const text = String(request.inputs.text ?? '')
        const pace = typeof request.inputs.pace === 'string' ? request.inputs.pace : undefined
        const durationSeconds = syntheticTtsDurationSeconds(text, pace, secondsPerChinese, secondsPerEnglishWord)
        safeWrite(request.projectRoot, request.outputPath, createToneWav(durationSeconds))
        return {
          outputPath: request.outputPath,
          artifacts: [request.outputPath],
          costUsd,
          durationSeconds,
          model: 'System.Speech',
          provider,
          license: 'Synthetic local test narration fixture',
          format: 'wav',
          generationSummary: `Synthetic fixture narration (${provider})`,
          metadata: {
            voiceId: 'synthetic-voice',
            language: String(request.inputs.language ?? 'zh-CN'),
            rate: ttsRateForPace(pace),
            pace: pace ?? 'conversational',
            isLocal: true,
          },
        }
      }
      if (request.toolName === 'diagram_gen' || request.toolName === 'code_snippet' || request.toolName === 'image_selector') {
        const override = options.visualDimensionsByTool?.[request.toolName]
        const width = override?.width ?? (typeof request.inputs.width === 'number' ? request.inputs.width : request.toolName === 'image_selector' ? 256 : 320)
        const height = override?.height ?? (typeof request.inputs.height === 'number' ? request.inputs.height : request.toolName === 'image_selector' ? 256 : 180)
        const actual = tinyPngDimensions(width, height)
        safeWrite(request.projectRoot, request.outputPath, createTinyPng(width, height))
        const extraMetadata = options.metadataByTool?.[request.toolName]
        const baseMetadata = request.toolName === 'diagram_gen' ? { method: 'synthetic-fixture' } : undefined
        const metadata = extraMetadata ? { ...(baseMetadata ?? {}), ...extraMetadata } : baseMetadata
        return {
          outputPath: request.outputPath,
          artifacts: [request.outputPath],
          costUsd,
          ...(options.networkUsedByTool?.[request.toolName] === true ? { networkUsed: true } : {}),
          model: request.toolName === 'image_selector' ? 'synthetic-image' : request.toolName,
          provider,
          license: 'Synthetic local test visual fixture',
          format: 'png',
          resolution: `${actual.width}x${actual.height}`,
          generationSummary: `Synthetic fixture ${request.toolName} PNG (${provider})`,
          metadata,
        }
      }
      if (request.toolName === 'video_selector') {
        const aspect = typeof request.inputs.aspect_ratio === 'string' ? request.inputs.aspect_ratio : '16:9'
        const dims = videoDimensionsForAspect(aspect)
        const rawDuration = typeof request.inputs.duration === 'string' ? Number(request.inputs.duration) : Number(request.inputs.duration_seconds)
        const durationSeconds = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.min(10, rawDuration) : 3
        const mp4 = runFfmpegFixture('video', 'mp4', [
          '-f', 'lavfi', '-i', `color=c=0x1A120B:s=${dims.width}x${dims.height}:r=24:d=${durationSeconds}`,
          '-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=44100:duration=${durationSeconds}`,
          '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-shortest', '-movflags', '+faststart',
        ])
        safeWrite(request.projectRoot, request.outputPath, mp4)
        return {
          outputPath: request.outputPath,
          artifacts: [request.outputPath],
          costUsd,
          durationSeconds,
          provider,
          license: 'Synthetic local test video fixture',
          format: 'mp4',
          resolution: `${dims.width}x${dims.height}`,
          generationSummary: `Synthetic fixture video (${provider})`,
        }
      }
      if (request.toolName === 'music_gen') {
        const rawDuration = typeof request.inputs.duration_seconds === 'number' ? request.inputs.duration_seconds : 3
        const cap = options.musicDurationCapSeconds
        const durationSeconds = Math.max(0.5, typeof cap === 'number' && Number.isFinite(cap) ? Math.min(rawDuration, cap) : rawDuration)
        const mp3 = runFfmpegFixture('music', 'mp3', [
          '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=44100:duration=${durationSeconds}`,
          '-c:a', 'libmp3lame', '-b:a', '128k',
        ])
        safeWrite(request.projectRoot, request.outputPath, mp3)
        return {
          outputPath: request.outputPath,
          artifacts: [request.outputPath],
          costUsd,
          durationSeconds,
          provider,
          license: 'Synthetic local test music fixture',
          format: 'mp3',
          generationSummary: `Synthetic fixture music (${provider})`,
        }
      }
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `Synthetic fixture runner does not support ${request.toolName}`)
    },
  }
  return runner
}
