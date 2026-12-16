import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { ComposeError, type ComposeArtifactBundle, type ComposeDeliveryCheck, type ComposeService } from './Compose'
import { EditError, type EditArtifactBundle, type EditService } from './Edit'
import type { AssetRecord, AssetRepository } from '../storage/assetRepository'
import type { ProjectWorkspaceService } from './ProjectWorkspace'
import type {
  VideoDeliveryKind,
  VideoDeliveryRecord,
  VideoProjectRecord,
  VideoProjectRepository,
} from '../storage/videoProjectRepository'

type JsonObject = Record<string, unknown>
type EffectiveApproval = 'not_required' | 'pending' | 'approved' | 'rejected'

const COMPOSE_STAGE_KEY = 'compose'
const MAX_VIDEO_BYTES = 512 * 1024 * 1024
const MAX_AUDIO_BYTES = 256 * 1024 * 1024
const MAX_SUBTITLE_BYTES = 4 * 1024 * 1024
const MAX_COVER_BYTES = 20 * 1024 * 1024
const MAX_COVER_SOURCE_DIMENSION = 8192
const MAX_SERIALIZED_CUES = 2000
const MAX_CUE_TEXT_LENGTH = 1000
const DELIVERABLE_ORDER: VideoDeliveryKind[] = ['video', 'subtitles', 'cover', 'project_zip']
const MAX_ZIP_ENTRIES = 200
const MAX_ZIP_ENTRY_BYTES = 256 * 1024 * 1024
const MAX_ZIP_TOTAL_BYTES = 512 * 1024 * 1024
const MAX_ZIP_NAME_BYTES = 512
const ZIP_FLAG_UTF8 = 0x0800
const ZIP_DOS_TIME = 0
const ZIP_DOS_DATE = 0x0021
const ZIP_VERSION = 20
const ZIP_METHOD_STORE = 0

const MIME_TYPES: Record<VideoDeliveryKind, string> = {
  video: 'video/mp4',
  subtitles: 'application/x-subrip',
  cover: 'image/png',
  project_zip: 'application/zip',
}
const FORMATS: Record<VideoDeliveryKind, string> = {
  video: 'mp4',
  subtitles: 'srt',
  cover: 'png',
  project_zip: 'zip',
}

export type DeliveryErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'DELIVERY_ARTIFACT_NOT_FOUND'
  | 'DELIVERY_MEDIA_NOT_FOUND'
  | 'DELIVERY_EXPORT_NOT_FOUND'
  | 'DELIVERY_NOT_READY'
  | 'DELIVERY_QC_FAILED'
  | 'DELIVERY_APPROVAL_REQUIRED'
  | 'DELIVERY_REJECTED'
  | 'DELIVERY_STALE'
  | 'DELIVERY_STAGE_NOT_SUCCEEDED'
  | 'DELIVERY_INVALID_INPUT'
  | 'DELIVERY_DELIVERABLE_UNAVAILABLE'
  | 'DELIVERY_PATH_UNSAFE'
  | 'DELIVERY_ARTIFACT_INVALID'
  | 'DELIVERY_WORKSPACE_UNAVAILABLE'
  | 'DELIVERY_COVER_FAILED'
  | 'DELIVERY_EXPORT_FAILED'
  | 'DELIVERY_LIBRARY_FAILED'
  | 'DELIVERY_LIBRARY_INTEGRITY'
  | 'DELIVERY_ZIP_UNSAFE'
  | 'DELIVERY_ZIP_INVALID'
  | 'DELIVERY_RANGE_INVALID'
  | 'DELIVERY_SERVICE_UNAVAILABLE'

export class DeliveryError extends Error {
  constructor(
    readonly code: DeliveryErrorCode,
    message: string,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'DeliveryError'
  }
}

export type DeliveryStatus =
  | 'ready'
  | 'pending_approval'
  | 'qc_failed'
  | 'rejected'
  | 'stale'
  | 'stage_not_succeeded'
  | 'blocked'
  | 'not_ready'

export interface DeliveryIssue {
  code: string
  message: string
  blocking: boolean
  details?: JsonObject
}

export interface DeliveryComposeSummary {
  artifactId: string
  composeRevision: number
  bundleHash: string
  inputHash: string | null
  qcPassed: boolean
  approvalStatus: EffectiveApproval
  renderRuntime: string
  rendererFamily: string
  stageStatus: string | null
  stageRevision: number | null
  checkpointHashMatched: boolean
  inputHashFresh: boolean
}

export interface DeliveryVideoInfo {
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

export interface DeliveryAudioInfo {
  format: 'wav'
  mimeType: string
  sizeBytes: number
  sha256: string
  durationSeconds: number
  sampleRate: number
  channels: number
  hasAudio: true
}

export interface DeliveryCue {
  index: number
  startMs: number
  endMs: number
  startTime: string
  endTime: string
  text: string
}

export interface DeliverySubtitleInfo {
  format: 'srt'
  mimeType: string
  sizeBytes: number
  sha256: string
  cueCount: number
  cues: DeliveryCue[]
}

export interface DeliveryCoverInfo {
  format: 'png'
  mimeType: string
  sizeBytes: number
  sha256: string
  width: number
  height: number
}

export interface DeliveryExportView {
  id: string
  projectId: string
  composeArtifactId: string
  composeRevision: number
  bundleHash: string
  deliverable: VideoDeliveryKind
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

export interface DeliveryLibraryImportView {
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

export interface DeliveryInspection {
  projectId: string
  title: string
  pipeline: string
  status: DeliveryStatus
  ready: boolean
  previewable: boolean
  exportable: boolean
  approvalStatus: EffectiveApproval
  issues: DeliveryIssue[]
  compose: DeliveryComposeSummary | null
  video: DeliveryVideoInfo | null
  audio: DeliveryAudioInfo | null
  subtitles: DeliverySubtitleInfo | null
  cover: DeliveryCoverInfo | null
  exports: DeliveryExportView[]
  libraryImports: DeliveryLibraryImportView[]
  networkUsed: false
  paidCalls: false
}

export interface DeliveryExportResult {
  projectId: string
  compose: DeliveryComposeSummary
  exports: DeliveryExportView[]
  networkUsed: false
  paidCalls: false
}

export interface DeliveryImportEntry {
  deliverable: VideoDeliveryKind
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
  sourceDeliverable: VideoDeliveryKind
}

export interface DeliveryImportResult {
  projectId: string
  compose: DeliveryComposeSummary
  imports: DeliveryImportEntry[]
  libraryImports: DeliveryLibraryImportView[]
  networkUsed: false
  paidCalls: false
}

export interface DeliveryRangeSelection {
  status: 200 | 206 | 416
  start: number
  end: number
  length: number
  total: number
  body: Buffer
  headers: Record<string, string>
}

export interface DeliveryMediaResult {
  status: number
  headers: Record<string, string>
  body: Buffer
}

export interface DeliveryServiceOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  compose: ComposeService
  edit?: EditService
  assets?: AssetRepository
  exportsRoot: string
  ffmpegPath?: string
  now?: () => Date
}

interface LoadedVideo {
  info: DeliveryVideoInfo
  relativePath: string
}

interface LoadedAudio {
  info: DeliveryAudioInfo
  relativePath: string
}

interface LoadedSubtitle {
  info: DeliverySubtitleInfo
  relativePath: string
}

interface LoadedCover {
  info: DeliveryCoverInfo
  relativePath: string
}

interface LoadedDelivery {
  project: VideoProjectRecord
  check: ComposeDeliveryCheck
  bundle: ComposeArtifactBundle
  editBundle: EditArtifactBundle | null
  effectiveApproval: EffectiveApproval
  status: DeliveryStatus
  issues: DeliveryIssue[]
  previewable: boolean
  exportable: boolean
  projectRoot: string
  video: LoadedVideo | null
  audio: LoadedAudio | null
  subtitles: LoadedSubtitle | null
  cover: LoadedCover | null
}

interface InspectInternalResult {
  inspection: DeliveryInspection
  ctx: LoadedDelivery | null
}

export interface ZipEntryInput {
  name: string
  data: Buffer
}

export interface ZipEntryRead {
  name: string
  data: Buffer
  crc32: number
  sizeBytes: number
}

export interface MediaRequestOptions {
  artifactId?: string
  rangeHeader?: string | null
  download?: boolean
  head?: boolean
}

export interface ExportOptions {
  deliverables?: VideoDeliveryKind[]
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff
  for (let index = 0; index < buffer.length; index += 1) {
    crc = CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function sha256Buffer(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function isPlainObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isPathInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith(`..${'/'}`) && rel !== '..' && !rel.startsWith('..\\') && !isAbsolute(rel))
}

function normalizeSlash(value: string): string {
  return value.replace(/\\/g, '/')
}

function validatePathSegments(relativePath: string, label: string): string[] {
  if (typeof relativePath !== 'string' || !relativePath.trim() || relativePath.length > 1024) {
    throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}路径无效`)
  }
  if (/[\x00-\x1f\x7f\\]/.test(relativePath) || relativePath.startsWith('/') || /^[A-Za-z]:/.test(relativePath) || relativePath.includes(':')) {
    throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}路径不安全`)
  }
  const segments = relativePath.split('/')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.endsWith('.') || segment.endsWith(' ')) {
      throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}路径包含不安全片段`)
    }
  }
  return segments
}

function resolveExistingFileInsideRoot(root: string, relativePath: string, label: string): string {
  const segments = validatePathSegments(relativePath, label)
  if (!existsSync(root)) throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}根目录不存在`)
  const rootStat = lstatSync(root)
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}根目录不安全`)
  }
  const realRoot = realpathSync(root)
  let current = realRoot
  for (let index = 0; index < segments.length; index += 1) {
    const next = resolve(current, segments[index])
    if (!isPathInside(realRoot, next) || next === realRoot) {
      throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}路径超出允许目录`)
    }
    if (!existsSync(next)) throw new DeliveryError('DELIVERY_MEDIA_NOT_FOUND', `${label}文件不存在`)
    const stat = lstatSync(next)
    if (stat.isSymbolicLink()) throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}路径不能包含符号链接`)
    if (index < segments.length - 1) {
      if (!stat.isDirectory()) throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}目录结构无效`)
      current = realpathSync(next)
      if (!isPathInside(realRoot, current)) throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}目录超出允许范围`)
    } else {
      if (!stat.isFile()) throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}必须是普通文件`)
      const realTarget = realpathSync(next)
      if (!isPathInside(realRoot, realTarget)) throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}路径超出允许目录`)
      return next
    }
  }
  throw new DeliveryError('DELIVERY_PATH_UNSAFE', `${label}路径无效`)
}

function ensureExportsRoot(exportsRoot: string): string {
  const absRoot = resolve(exportsRoot)
  if (existsSync(absRoot)) {
    const stat = lstatSync(absRoot)
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new DeliveryError('DELIVERY_PATH_UNSAFE', '导出目录不安全')
    return realpathSync(absRoot)
  }
  try {
    mkdirSync(absRoot, { recursive: true })
  } catch {
    throw new DeliveryError('DELIVERY_EXPORT_FAILED', '无法创建导出目录', true)
  }
  const stat = lstatSync(absRoot)
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new DeliveryError('DELIVERY_PATH_UNSAFE', '导出目录不安全')
  return realpathSync(absRoot)
}

function ensureSafeDirectory(root: string, segments: string[]): string {
  const realRoot = ensureExportsRoot(root)
  let current = realRoot
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || /[\x00-\x1f\x7f\\/:]/.test(segment) || segment.endsWith('.') || segment.endsWith(' ')) {
      throw new DeliveryError('DELIVERY_PATH_UNSAFE', '导出子目录名称不安全')
    }
    const next = resolve(current, segment)
    if (!isPathInside(realRoot, next) || next === realRoot) throw new DeliveryError('DELIVERY_PATH_UNSAFE', '导出目录超出允许范围')
    if (!existsSync(next)) {
      try {
        mkdirSync(next)
      } catch {
        throw new DeliveryError('DELIVERY_EXPORT_FAILED', '无法创建导出子目录', true)
      }
    }
    const stat = lstatSync(next)
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new DeliveryError('DELIVERY_PATH_UNSAFE', '导出目录不能是符号链接')
    const real = realpathSync(next)
    if (!isPathInside(realRoot, real) || real === realRoot) throw new DeliveryError('DELIVERY_PATH_UNSAFE', '导出目录解析后超出允许范围')
    current = real
  }
  return current
}

function safeProjectDirectoryName(projectId: string): string {
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(projectId) && !projectId.endsWith('.')) return projectId
  return `p-${sha256Text(projectId).slice(0, 24)}`
}

function safeFileToken(projectId: string): string {
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(projectId) && !projectId.endsWith('.')) return projectId
  return `p-${sha256Text(projectId).slice(0, 24)}`
}

function deliveryFileNames(projectId: string, revision: number): Record<VideoDeliveryKind, string> {
  const token = safeFileToken(projectId)
  return {
    video: `paipiange-${token}-r${revision}.mp4`,
    subtitles: `paipiange-${token}-r${revision}.srt`,
    cover: `paipiange-${token}-r${revision}-cover.png`,
    project_zip: `paipiange-${token}-r${revision}.zip`,
  }
}

function coverRelativePath(revision: number, bundleHash: string): string {
  return `renders/covers/cover.r${revision}.${bundleHash.slice(0, 16)}.png`
}

function exportsRelativeDirectory(projectId: string, revision: number, bundleHash: string): string[] {
  return ['openmontage', safeProjectDirectoryName(projectId), `r${revision}`, bundleHash.slice(0, 16)]
}

function sanitizeText(text: string, roots: string[]): string {
  let output = text
  for (const root of roots) {
    if (!root) continue
    output = output.split(root).join('[private]')
    output = output.split(normalizeSlash(root)).join('[private]')
  }
  output = output.replace(/[A-Za-z]:\\[^\s"'`]+/g, '[private]')
  return output.slice(0, 500)
}

function parsePngDimensions(data: Buffer): { width: number; height: number } | null {
  if (data.length < 33) return null
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let index = 0; index < signature.length; index += 1) {
    if (data[index] !== signature[index]) return null
  }
  if (data.toString('ascii', 12, 16) !== 'IHDR') return null
  const width = data.readUInt32BE(16)
  const height = data.readUInt32BE(20)
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null
  if (width > MAX_COVER_SOURCE_DIMENSION || height > MAX_COVER_SOURCE_DIMENSION) return null
  return { width, height }
}

function parseDeliverablesInput(value: unknown): VideoDeliveryKind[] {
  if (value === undefined) return [...DELIVERABLE_ORDER]
  if (!Array.isArray(value) || value.length === 0) {
    throw new DeliveryError('DELIVERY_INVALID_INPUT', '导出或导入项必须是非空数组')
  }
  const unique: VideoDeliveryKind[] = []
  for (const item of value) {
    if (typeof item !== 'string' || !(DELIVERABLE_ORDER as string[]).includes(item)) {
      throw new DeliveryError('DELIVERY_INVALID_INPUT', '包含不支持的交付物类型')
    }
    if (!unique.includes(item as VideoDeliveryKind)) unique.push(item as VideoDeliveryKind)
  }
  return DELIVERABLE_ORDER.filter((item) => unique.includes(item))
}

function validateZipEntryName(name: string): string {
  if (typeof name !== 'string' || !name) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目名称不能为空')
  if (Buffer.byteLength(name, 'utf8') > MAX_ZIP_NAME_BYTES) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目名称超过长度上限')
  if (/[\x00-\x1f\x7f\\]/.test(name) || name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目名称不安全')
  }
  if (name.endsWith('/')) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 中不允许目录条目')
  const segments = name.split('/')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.endsWith('.') || segment.endsWith(' ') || /[<>:"|?*]/.test(segment)) {
      throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目名称包含不安全片段')
    }
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(segment)) {
      throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目名称包含保留设备名')
    }
  }
  return name
}

function zipDuplicateKey(name: string): string {
  return name.normalize('NFC').toLowerCase()
}

function assertZipEntryLimits(entries: ZipEntryInput[]): void {
  if (entries.length === 0 || entries.length > MAX_ZIP_ENTRIES) {
    throw new DeliveryError('DELIVERY_ZIP_UNSAFE', `ZIP 条目数量必须在 1 到 ${MAX_ZIP_ENTRIES} 之间`)
  }
  const seen = new Set<string>()
  let total = 0
  for (const entry of entries) {
    validateZipEntryName(entry.name)
    const key = zipDuplicateKey(entry.name)
    if (seen.has(key)) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 包含重复条目名称')
    seen.add(key)
    if (!Buffer.isBuffer(entry.data)) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 条目数据无效')
    if (entry.data.length > MAX_ZIP_ENTRY_BYTES) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 单条目超过大小上限')
    total += entry.data.length
    if (total > MAX_ZIP_TOTAL_BYTES) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 总大小超过上限')
  }
}

export function buildSafeZip(entries: ZipEntryInput[]): Buffer {
  assertZipEntryLimits(entries)
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const entry of sorted) {
    const nameBytes = Buffer.from(entry.name, 'utf8')
    const data = entry.data
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(ZIP_VERSION, 4)
    local.writeUInt16LE(ZIP_FLAG_UTF8, 6)
    local.writeUInt16LE(ZIP_METHOD_STORE, 8)
    local.writeUInt16LE(ZIP_DOS_TIME, 10)
    local.writeUInt16LE(ZIP_DOS_DATE, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(ZIP_VERSION, 4)
    central.writeUInt16LE(ZIP_VERSION, 6)
    central.writeUInt16LE(ZIP_FLAG_UTF8, 8)
    central.writeUInt16LE(ZIP_METHOD_STORE, 10)
    central.writeUInt16LE(ZIP_DOS_TIME, 12)
    central.writeUInt16LE(ZIP_DOS_DATE, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    localParts.push(local, nameBytes, data)
    centralParts.push(central, nameBytes)
    offset += local.length + nameBytes.length + data.length
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  if (offset > 0xffffffff || centralSize > 0xffffffff || offset + centralSize + 22 > 0xffffffff) {
    throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 超出格式大小上限')
  }
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(sorted.length, 8)
  eocd.writeUInt16LE(sorted.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, ...centralParts, eocd])
}

export function readZipEntries(buffer: Buffer): ZipEntryRead[] {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 文件过短或无效')
  const minEocd = Math.max(0, buffer.length - 22 - 0xffff)
  let eocdOffset = -1
  for (let index = buffer.length - 22; index >= minEocd; index -= 1) {
    if (buffer.readUInt32LE(index) !== 0x06054b50) continue
    const commentLength = buffer.readUInt16LE(index + 20)
    if (index + 22 + commentLength === buffer.length) {
      eocdOffset = index
      break
    }
  }
  if (eocdOffset < 0) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 缺少有效的中央目录结束记录')
  const diskNumber = buffer.readUInt16LE(eocdOffset + 4)
  const centralDisk = buffer.readUInt16LE(eocdOffset + 6)
  const entriesOnDisk = buffer.readUInt16LE(eocdOffset + 8)
  const entriesTotal = buffer.readUInt16LE(eocdOffset + 10)
  const centralSize = buffer.readUInt32LE(eocdOffset + 12)
  const centralOffset = buffer.readUInt32LE(eocdOffset + 16)
  const commentLength = buffer.readUInt16LE(eocdOffset + 20)
  if (commentLength !== 0) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 注释不受支持')
  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entriesTotal) {
    throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '不支持分卷 ZIP')
  }
  if (entriesTotal > MAX_ZIP_ENTRIES) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目数量超过上限')
  if (entriesTotal === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '不支持 ZIP64 扩展格式')
  }
  if (centralOffset + centralSize !== eocdOffset) {
    throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 中央目录边界不一致')
  }
  const entries: ZipEntryRead[] = []
  const seen = new Set<string>()
  const ranges: Array<{ start: number; end: number }> = []
  let totalBytes = 0
  let position = centralOffset
  for (let index = 0; index < entriesTotal; index += 1) {
    if (position + 46 > eocdOffset) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 中央目录条目越界')
    if (buffer.readUInt32LE(position) !== 0x02014b50) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 中央目录条目签名无效')
    const flags = buffer.readUInt16LE(position + 8)
    const method = buffer.readUInt16LE(position + 10)
    const crc = buffer.readUInt32LE(position + 16)
    const compressedSize = buffer.readUInt32LE(position + 20)
    const uncompressedSize = buffer.readUInt32LE(position + 24)
    const nameLength = buffer.readUInt16LE(position + 28)
    const extraLength = buffer.readUInt16LE(position + 30)
    const entryCommentLength = buffer.readUInt16LE(position + 32)
    const diskStart = buffer.readUInt16LE(position + 34)
    const externalAttrs = buffer.readUInt32LE(position + 38)
    const localOffset = buffer.readUInt32LE(position + 42)
    if ((flags & 0x0001) !== 0 || (flags & 0x0020) !== 0 || (flags & 0x0040) !== 0) {
      throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '不支持加密 ZIP 条目')
    }
    if ((flags & ~ZIP_FLAG_UTF8) !== 0) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目使用了不支持的标志位')
    if (method !== ZIP_METHOD_STORE) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目仅支持无压缩存储方式')
    if (diskStart !== 0) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目磁盘编号无效')
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '不支持 ZIP64 扩展格式')
    }
    if (compressedSize !== uncompressedSize) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 存储条目大小不一致')
    let unixMode = 0
    const madeBy = buffer.readUInt16LE(position + 4)
    if ((madeBy >> 8) === 3) unixMode = (externalAttrs >>> 16) & 0xffff
    if ((unixMode & 0xf000) === 0xa000) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 不允许符号链接条目')
    if ((unixMode & 0xf000) === 0x4000 || (externalAttrs & 0x10) !== 0) {
      throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 不允许目录条目')
    }
    if (compressedSize > MAX_ZIP_ENTRY_BYTES) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 单条目超过大小上限')
    totalBytes += uncompressedSize
    if (totalBytes > MAX_ZIP_TOTAL_BYTES) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 总解压大小超过上限')
    const nameStart = position + 46
    if (nameStart + nameLength + extraLength + entryCommentLength > eocdOffset) {
      throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 中央目录名称越界')
    }
    const nameBytes = buffer.subarray(nameStart, nameStart + nameLength)
    const name = validateZipEntryName(nameBytes.toString('utf8'))
    if (!Buffer.from(name, 'utf8').equals(nameBytes)) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 条目名称编码无效')
    const key = zipDuplicateKey(name)
    if (seen.has(key)) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 包含重复条目名称')
    seen.add(key)
    if (localOffset + 30 > centralOffset) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 本地文件头越界')
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 本地文件头签名无效')
    const localFlags = buffer.readUInt16LE(localOffset + 6)
    const localMethod = buffer.readUInt16LE(localOffset + 8)
    const localCrc = buffer.readUInt32LE(localOffset + 14)
    const localCompressed = buffer.readUInt32LE(localOffset + 18)
    const localUncompressed = buffer.readUInt32LE(localOffset + 22)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    if (localFlags !== flags || localMethod !== method || localNameLength !== nameLength) {
      throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 本地文件头与中央目录不一致')
    }
    if (localCrc !== crc || localCompressed !== compressedSize || localUncompressed !== uncompressedSize) {
      throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 本地文件头校验信息不一致')
    }
    if ((localFlags & 0x0008) !== 0) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 数据描述符不受支持')
    const localNameStart = localOffset + 30
    const localNameEnd = localNameStart + localNameLength
    const dataStart = localNameEnd + localExtraLength
    const dataEnd = dataStart + compressedSize
    if (localNameEnd > centralOffset || dataEnd > centralOffset) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 本地条目越界')
    if (!buffer.subarray(localNameStart, localNameEnd).equals(nameBytes)) {
      throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 本地条目名称与中央目录不一致')
    }
    const data = Buffer.from(buffer.subarray(dataStart, dataEnd))
    if (crc32(data) !== crc) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 条目 CRC 校验失败')
    ranges.push({ start: localOffset, end: dataEnd })
    entries.push({ name, data, crc32: crc, sizeBytes: data.length })
    position = nameStart + nameLength + extraLength + entryCommentLength
  }
  if (position !== eocdOffset) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 中央目录包含多余数据')
  ranges.sort((a, b) => a.start - b.start)
  let cursor = 0
  for (const range of ranges) {
    if (range.start !== cursor || range.end < range.start) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 条目区间重叠或存在隐藏数据')
    cursor = range.end
  }
  if (cursor !== centralOffset) throw new DeliveryError('DELIVERY_ZIP_INVALID', 'ZIP 数据区存在隐藏字节')
  return entries
}

export function extractZipSafely(
  buffer: Buffer,
  targetDir: string,
  options: { allowOverwrite?: boolean } = {},
): { entries: Array<{ name: string; sizeBytes: number }> } {
  const entries = readZipEntries(buffer)
  const absTarget = resolve(targetDir)
  if (existsSync(absTarget)) {
    const stat = lstatSync(absTarget)
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压目标目录不安全')
  } else {
    mkdirSync(absTarget, { recursive: true })
  }
  const rootStat = lstatSync(absTarget)
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压目标目录不安全')
  const realRoot = realpathSync(absTarget)
  for (const entry of entries) {
    const segments = validatePathSegments(entry.name, 'ZIP 条目')
    let current = realRoot
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]
      const next = resolve(current, segment)
      if (!isPathInside(realRoot, next) || next === realRoot) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', 'ZIP 条目路径超出解压目录')
      const isFinal = index === segments.length - 1
      if (!existsSync(next)) {
        if (isFinal) {
          const tempPath = resolve(current, `.unzip-${randomUUID()}.tmp`)
          try {
            writeFileSync(tempPath, entry.data, { flag: 'wx' })
            renameSync(tempPath, next)
          } catch {
            try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
            throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压写入失败', true)
          }
        } else {
          mkdirSync(next)
          const dirStat = lstatSync(next)
          if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压目录不安全')
          current = realpathSync(next)
          if (!isPathInside(realRoot, current)) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压目录超出允许范围')
          continue
        }
      } else {
        const stat = lstatSync(next)
        if (stat.isSymbolicLink()) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压路径不能包含符号链接')
        if (!isFinal) {
          if (!stat.isDirectory()) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压目录结构冲突')
          current = realpathSync(next)
          if (!isPathInside(realRoot, current)) throw new DeliveryError('DELIVERY_PATH_UNSAFE', '解压目录超出允许范围')
          continue
        }
        if (!stat.isFile()) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压目标不是普通文件')
        if (options.allowOverwrite !== true) throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压目标文件已存在')
        const tempPath = resolve(current, `.unzip-${randomUUID()}.tmp`)
        try {
          writeFileSync(tempPath, entry.data, { flag: 'wx' })
          renameSync(tempPath, next)
        } catch {
          try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
          throw new DeliveryError('DELIVERY_ZIP_UNSAFE', '解压覆盖失败', true)
        }
      }
    }
  }
  return { entries: entries.map((entry) => ({ name: entry.name, sizeBytes: entry.sizeBytes })) }
}

export function selectByteRange(buffer: Buffer, rangeHeader?: string | null): DeliveryRangeSelection {
  const total = buffer.length
  if (rangeHeader === undefined || rangeHeader === null || rangeHeader.trim() === '') {
    return {
      status: 200,
      start: 0,
      end: total > 0 ? total - 1 : 0,
      length: total,
      total,
      body: buffer,
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Length': String(total),
      },
    }
  }
  const header = rangeHeader.trim()
  const unsupported = (): DeliveryRangeSelection => {
    const headers: Record<string, string> = { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${total}`, 'Content-Length': '0' }
    return { status: 416, start: 0, end: 0, length: 0, total, body: Buffer.alloc(0), headers }
  }
  if (!header.toLowerCase().startsWith('bytes=')) return unsupported()
  const spec = header.slice(6).trim()
  if (!spec || spec.includes(',')) return unsupported()
  const match = /^(\d*)-(\d*)$/.exec(spec)
  if (!match) return unsupported()
  const startRaw = match[1]
  const endRaw = match[2]
  if (!startRaw && !endRaw) return unsupported()
  if (total === 0) return unsupported()
  let start: number
  let end: number
  if (!startRaw) {
    const suffix = Number(endRaw)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return unsupported()
    if (suffix >= total) {
      start = 0
      end = total - 1
    } else {
      start = total - suffix
      end = total - 1
    }
  } else {
    const parsedStart = Number(startRaw)
    if (!Number.isSafeInteger(parsedStart) || parsedStart < 0 || parsedStart >= total) return unsupported()
    start = parsedStart
    if (!endRaw) {
      end = total - 1
    } else {
      const parsedEnd = Number(endRaw)
      if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) return unsupported()
      end = Math.min(parsedEnd, total - 1)
    }
  }
  const length = end - start + 1
  const body = buffer.subarray(start, end + 1)
  return {
    status: 206,
    start,
    end,
    length,
    total,
    body,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(length),
    },
  }
}

export class DeliveryService {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly compose: ComposeService
  private readonly edit?: EditService
  private readonly assets?: AssetRepository
  private readonly exportsRoot: string
  private readonly ffmpegPath: string

  constructor(options: DeliveryServiceOptions) {
    this.repo = options.repo
    this.workspace = options.workspace
    this.compose = options.compose
    this.edit = options.edit
    this.assets = options.assets
    this.exportsRoot = resolve(options.exportsRoot)
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
  }

  async inspect(projectId: string, artifactId?: string): Promise<DeliveryInspection> {
    const result = await this.inspectInternal(projectId, artifactId)
    return result.inspection
  }

  async getMedia(projectId: string, kind: string, options: MediaRequestOptions = {}): Promise<DeliveryMediaResult> {
    if (!['video', 'audio', 'subtitles', 'cover'].includes(kind)) {
      throw new DeliveryError('DELIVERY_INVALID_INPUT', '不支持的媒体预览类型')
    }
    const result = await this.inspectInternal(projectId, options.artifactId)
    const ctx = result.ctx
    if (!ctx) throw this.errorForStatus(result.inspection)
    if (!ctx.previewable) throw this.errorForStatus(result.inspection)
    if (!ctx.video) throw new DeliveryError('DELIVERY_DELIVERABLE_UNAVAILABLE', '成片视频尚不可用', false, { deliverable: 'video' })
    const mediaKind = kind as 'video' | 'audio' | 'subtitles' | 'cover'
    let bytes: Buffer
    let mimeType: string
    let fileName: string
    const names = deliveryFileNames(projectId, ctx.bundle.composeRevision)
    if (mediaKind === 'video') {
      bytes = this.readProjectVideoBytes(ctx)
      mimeType = 'video/mp4'
      fileName = names.video
    } else if (mediaKind === 'subtitles') {
      if (!ctx.subtitles) throw new DeliveryError('DELIVERY_DELIVERABLE_UNAVAILABLE', '字幕文件尚不可用', false, { deliverable: 'subtitles' })
      bytes = this.readProjectSubtitleBytes(ctx, ctx.subtitles)
      mimeType = MIME_TYPES.subtitles
      fileName = names.subtitles
    } else if (mediaKind === 'audio') {
      if (!ctx.audio) throw new DeliveryError('DELIVERY_DELIVERABLE_UNAVAILABLE', '混合音频尚不可用', false, { deliverable: 'audio' })
      bytes = this.readProjectAudioBytes(ctx, ctx.audio)
      mimeType = 'audio/wav'
      fileName = names.video.replace(/\.mp4$/, '.wav')
    } else {
      const cover = await this.ensureCover(ctx)
      bytes = cover.bytes
      mimeType = MIME_TYPES.cover
      fileName = names.cover
    }
    return this.buildMediaResponse(bytes, mimeType, fileName, {
      rangeHeader: options.rangeHeader,
      attachment: options.download === true,
      head: options.head === true,
    })
  }

  async getExportMedia(projectId: string, exportId: string, options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {}): Promise<DeliveryMediaResult> {
    if (typeof exportId !== 'string' || !exportId.trim()) throw new DeliveryError('DELIVERY_EXPORT_NOT_FOUND', '导出记录不存在')
    const record = this.repo.getDeliveryById(exportId)
    if (!record || record.projectId !== projectId) throw new DeliveryError('DELIVERY_EXPORT_NOT_FOUND', '导出记录不存在')
    const bytes = this.readVerifiedExportBytes(record)
    return this.buildMediaResponse(bytes, record.mimeType, record.fileName, {
      rangeHeader: options.rangeHeader,
      attachment: options.download !== false,
      head: options.head === true,
    })
  }

  async exportDeliverables(projectId: string, options: ExportOptions = {}): Promise<DeliveryExportResult> {
    const requested = parseDeliverablesInput(options.deliverables)
    const result = await this.inspectInternal(projectId)
    const inspection = result.inspection
    const ctx = result.ctx
    if (!ctx || !inspection.exportable) {
      throw this.errorForStatus(inspection)
    }
    const names = deliveryFileNames(projectId, ctx.bundle.composeRevision)
    const videoBytes = this.readProjectVideoBytes(ctx)
    let subtitleBytes: Buffer | null = null
    if (ctx.subtitles) {
      subtitleBytes = this.readProjectSubtitleBytes(ctx, ctx.subtitles)
    } else if (requested.includes('subtitles')) {
      throw new DeliveryError('DELIVERY_DELIVERABLE_UNAVAILABLE', '字幕文件尚不可用', false, { deliverable: 'subtitles' })
    }
    const requestedCover = requested.includes('cover') || requested.includes('project_zip')
    let cover: { bytes: Buffer; info: DeliveryCoverInfo } | null = null
    if (requestedCover) {
      if (!ctx.video) throw new DeliveryError('DELIVERY_DELIVERABLE_UNAVAILABLE', '成片视频尚不可用', false, { deliverable: 'video' })
      cover = await this.ensureCover(ctx)
    }
    const exports: DeliveryExportView[] = []
    for (const deliverable of requested) {
      let bytes: Buffer
      let metadata: JsonObject
      if (deliverable === 'video') {
        bytes = videoBytes
        metadata = {
          composeArtifactId: ctx.bundle.artifact.id,
          composeRevision: ctx.bundle.composeRevision,
          bundleHash: ctx.bundle.bundleHash,
          width: ctx.video?.info.width ?? 0,
          height: ctx.video?.info.height ?? 0,
          durationSeconds: ctx.video?.info.durationSeconds ?? 0,
        }
      } else if (deliverable === 'subtitles') {
        if (!subtitleBytes || !ctx.subtitles) {
          throw new DeliveryError('DELIVERY_DELIVERABLE_UNAVAILABLE', '字幕文件尚不可用', false, { deliverable: 'subtitles' })
        }
        bytes = subtitleBytes
        metadata = {
          composeArtifactId: ctx.bundle.artifact.id,
          composeRevision: ctx.bundle.composeRevision,
          bundleHash: ctx.bundle.bundleHash,
          cueCount: ctx.subtitles.info.cueCount,
        }
      } else if (deliverable === 'cover') {
        if (!cover) throw new DeliveryError('DELIVERY_DELIVERABLE_UNAVAILABLE', '封面尚不可用', false, { deliverable: 'cover' })
        bytes = cover.bytes
        metadata = {
          composeArtifactId: ctx.bundle.artifact.id,
          composeRevision: ctx.bundle.composeRevision,
          bundleHash: ctx.bundle.bundleHash,
          width: cover.info.width,
          height: cover.info.height,
        }
      } else {
        const zipEntries = this.buildProjectZipEntries(ctx, names, videoBytes, subtitleBytes, cover)
        bytes = buildSafeZip(zipEntries)
        readZipEntries(bytes)
        metadata = {
          composeArtifactId: ctx.bundle.artifact.id,
          composeRevision: ctx.bundle.composeRevision,
          bundleHash: ctx.bundle.bundleHash,
          entries: zipEntries.map((entry) => entry.name).sort(),
        }
      }
      const committed = this.commitExport(ctx, deliverable, names[deliverable], bytes, metadata)
      exports.push(committed)
    }
    return {
      projectId,
      compose: inspection.compose as DeliveryComposeSummary,
      exports,
      networkUsed: false,
      paidCalls: false,
    }
  }

  async importToLibrary(projectId: string, options: ExportOptions = {}): Promise<DeliveryImportResult> {
    if (!this.assets) throw new DeliveryError('DELIVERY_SERVICE_UNAVAILABLE', '素材库服务不可用', true)
    const requested = parseDeliverablesInput(options.deliverables)
    const exported = await this.exportDeliverables(projectId, { deliverables: requested })
    const ctxResult = await this.inspectInternal(projectId)
    const ctx = ctxResult.ctx
    if (!ctx) throw this.errorForStatus(ctxResult.inspection)
    const imports: DeliveryImportEntry[] = []
    for (const view of exported.exports) {
      const record = this.repo.getDeliveryById(view.id)
      if (!record) throw new DeliveryError('DELIVERY_EXPORT_NOT_FOUND', '导出记录不存在')
      const bytes = this.readVerifiedExportBytes(record)
      const digest = sha256Buffer(bytes)
      if (digest !== record.sha256) throw new DeliveryError('DELIVERY_LIBRARY_INTEGRITY', '导出文件哈希与索引不一致')
      const asset = this.importExportToLibrary(ctx, record, bytes)
      imports.push({
        deliverable: record.deliverable,
        assetId: asset.record.id,
        kind: asset.record.kind,
        name: asset.record.name,
        mimeType: asset.record.mimeType,
        sizeBytes: asset.record.sizeBytes,
        sha256: digest,
        duplicate: asset.duplicate,
        reused: asset.reused,
        sourceType: 'openmontage',
        sourceProjectId: projectId,
        sourceRevision: record.composeRevision,
        sourceArtifactId: record.composeArtifactId,
        sourceDeliverable: record.deliverable,
      })
    }
    return {
      projectId,
      compose: exported.compose,
      imports,
      libraryImports: this.listLibraryImports(projectId),
      networkUsed: false,
      paidCalls: false,
    }
  }

  private async inspectInternal(projectId: string, artifactId?: string): Promise<InspectInternalResult> {
    const project = this.repo.getProject(projectId)
    if (!project) throw new DeliveryError('PROJECT_NOT_FOUND', '视频项目不存在')
    const baseInspection: DeliveryInspection = {
      projectId: project.id,
      title: project.title,
      pipeline: project.pipeline,
      status: 'not_ready',
      ready: false,
      previewable: false,
      exportable: false,
      approvalStatus: 'pending',
      issues: [],
      compose: null,
      video: null,
      audio: null,
      subtitles: null,
      cover: null,
      exports: this.listExports(projectId),
      libraryImports: this.listLibraryImports(projectId),
      networkUsed: false,
      paidCalls: false,
    }
    if (project.archivedAt) {
      baseInspection.status = 'blocked'
      baseInspection.issues = [{ code: 'DELIVERY_PROJECT_ARCHIVED', message: '项目已归档，不能预览或导出成片', blocking: true }]
      return { inspection: baseInspection, ctx: null }
    }
    let check: ComposeDeliveryCheck
    try {
      check = await this.compose.verifyDelivery(projectId, artifactId)
    } catch (cause) {
      if (cause instanceof ComposeError) {
        if (cause.code === 'PROJECT_NOT_FOUND') throw new DeliveryError('PROJECT_NOT_FOUND', '视频项目不存在')
        if (cause.code === 'COMPOSE_ARTIFACT_NOT_FOUND') {
          if (artifactId) throw new DeliveryError('DELIVERY_ARTIFACT_NOT_FOUND', '指定的渲染产物不存在')
          baseInspection.status = 'not_ready'
          baseInspection.issues = [{ code: 'DELIVERY_ARTIFACT_MISSING', message: '尚未生成成片渲染产物', blocking: true }]
          return { inspection: baseInspection, ctx: null }
        }
        const code = cause.code === 'COMPOSE_WORKSPACE_UNAVAILABLE'
          ? 'DELIVERY_WORKSPACE_UNAVAILABLE'
          : cause.code === 'COMPOSE_ARTIFACT_INVALID'
            ? 'DELIVERY_ARTIFACT_INVALID'
            : 'DELIVERY_NOT_READY'
        baseInspection.status = 'blocked'
        baseInspection.issues = [{
          code,
          message: sanitizeText(cause.message, [this.exportsRoot]),
          blocking: true,
          details: { causeCode: cause.code },
        }]
        return { inspection: baseInspection, ctx: null }
      }
      throw new DeliveryError('DELIVERY_ARTIFACT_INVALID', `读取成片渲染产物失败：${sanitizeText(cause instanceof Error ? cause.message : String(cause), [this.exportsRoot])}`)
    }
    let projectRoot: string
    try {
      const snapshot = await this.workspace.readProject(projectId)
      projectRoot = realpathSync(snapshot.projectDir)
    } catch (cause) {
      const code = cause instanceof Error && 'code' in cause && cause.code === 'WORKSPACE_UNAVAILABLE'
        ? 'DELIVERY_WORKSPACE_UNAVAILABLE'
        : 'DELIVERY_ARTIFACT_INVALID'
      baseInspection.status = 'blocked'
      baseInspection.issues = [{
        code,
        message: sanitizeText(cause instanceof Error ? cause.message : String(cause), [this.exportsRoot]),
        blocking: true,
      }]
      return { inspection: baseInspection, ctx: null }
    }
    const bundle = check.bundle
    const meta = isPlainObject(bundle.artifact.metadata) ? bundle.artifact.metadata : {}
    const issues: DeliveryIssue[] = []
    const qcOk = bundle.qcPassed === true && bundle.qc.passed === true && bundle.finalReview.status === 'pass' && bundle.qc.issues.length === 0
    if (!qcOk) {
      issues.push({
        code: 'DELIVERY_QC_FAILED',
        message: '成片质检未通过，不能预览、导出或导入素材库',
        blocking: true,
        details: { issues: bundle.qc.issues.slice(0, 20) },
      })
    }
    const stage = check.stage
    const stageAllowed = stage !== null && ['succeeded', 'approved', 'awaiting_approval'].includes(stage.status)
    const stageCheckpointMatched = stage !== null && stage.checkpointHash === bundle.bundleHash
    if (stage !== null && stage.checkpointHash !== null && stage.checkpointHash !== bundle.bundleHash) {
      issues.push({
        code: 'DELIVERY_STALE',
        message: '成片渲染阶段记录与当前产物不一致，请重新生成或选择最新产物',
        blocking: true,
        details: { reason: 'checkpoint_mismatch' },
      })
    }
    if (!stageAllowed) {
      issues.push({
        code: 'DELIVERY_STAGE_NOT_SUCCEEDED',
        message: '成片渲染阶段尚未成功完成，不能导出',
        blocking: true,
        details: { stageStatus: stage?.status ?? null },
      })
    }
    if (!stageCheckpointMatched && stage !== null && stage.checkpointHash === null) {
      issues.push({
        code: 'DELIVERY_STALE',
        message: '成片渲染阶段缺少产物校验摘要',
        blocking: true,
        details: { reason: 'checkpoint_missing' },
      })
    }
    const effectiveApproval = this.resolveEffectiveApproval(projectId, bundle, meta)
    if (effectiveApproval === 'rejected') {
      issues.push({
        code: 'DELIVERY_REJECTED',
        message: '成片审批已被驳回，请重新生成后再导出',
        blocking: true,
      })
    } else if (effectiveApproval === 'pending') {
      const approvalInvalid = meta.approvalStatus === 'approved'
      issues.push({
        code: 'DELIVERY_APPROVAL_REQUIRED',
        message: approvalInvalid ? '成片审批记录缺失或与当前产物不匹配，需重新批准' : '成片需先完成人工批准后才能导出或导入素材库，预览不受影响',
        blocking: true,
        details: { reason: approvalInvalid ? 'approval_invalid' : 'approval_required' },
      })
    }
    if (!check.inputHashFresh) {
      issues.push({
        code: 'DELIVERY_STALE',
        message: '项目设置或上游产物已变化，当前成片已过期，不能导出',
        blocking: true,
        details: { reason: 'input_changed' },
      })
    }
    const video = this.loadVideoInfo(projectRoot, bundle)
    if (!video && qcOk) {
      issues.push({
        code: 'DELIVERY_DELIVERABLE_UNAVAILABLE',
        message: '成片视频文件尚不可用',
        blocking: true,
        details: { deliverable: 'video' },
      })
    }
    let editBundle: EditArtifactBundle | null = null
    if (this.edit) {
      try {
        editBundle = await this.edit.read(projectId)
      } catch (cause) {
        if (!(cause instanceof EditError)) {
          editBundle = null
        } else {
          editBundle = null
        }
      }
    }
    const audio = editBundle ? this.loadAudioInfo(editBundle) : null
    const subtitles = editBundle ? this.loadSubtitleInfo(editBundle) : null
    const cover = this.loadExistingCover(projectRoot, bundle)
    const status = this.chooseStatus(issues, qcOk, effectiveApproval, stageAllowed, check.inputHashFresh)
    const previewable = status === 'ready' || status === 'pending_approval'
    const exportable = status === 'ready'
    const projectMeta = {
      artifactId: bundle.artifact.id,
      composeRevision: bundle.composeRevision,
      bundleHash: bundle.bundleHash,
      inputHash: check.inputHash,
      qcPassed: bundle.qcPassed,
      approvalStatus: effectiveApproval,
      renderRuntime: bundle.renderRuntime,
      rendererFamily: bundle.rendererFamily,
      stageStatus: stage?.status ?? null,
      stageRevision: stage?.stageRevision ?? null,
      checkpointHashMatched: stageCheckpointMatched,
      inputHashFresh: check.inputHashFresh,
    }
    const inspection: DeliveryInspection = {
      ...baseInspection,
      status,
      ready: status === 'ready',
      previewable,
      exportable,
      approvalStatus: effectiveApproval,
      issues,
      compose: projectMeta,
      video: video?.info ?? null,
      audio: audio?.info ?? null,
      subtitles: subtitles?.info ?? null,
      cover: cover?.info ?? null,
      exports: this.listExports(projectId),
      libraryImports: this.listLibraryImports(projectId),
    }
    const ctx: LoadedDelivery = {
      project,
      check,
      bundle,
      editBundle,
      effectiveApproval,
      status,
      issues,
      previewable,
      exportable,
      projectRoot,
      video,
      audio,
      subtitles,
      cover,
    }
    return { inspection, ctx }
  }

  private chooseStatus(
    issues: DeliveryIssue[],
    qcOk: boolean,
    approval: EffectiveApproval,
    stageAllowed: boolean,
    inputHashFresh: boolean,
  ): DeliveryStatus {
    if (!qcOk) return 'qc_failed'
    if (approval === 'rejected') return 'rejected'
    const stale = issues.some((issue) => issue.code === 'DELIVERY_STALE') || !inputHashFresh
    if (stale) return 'stale'
    if (!stageAllowed) return 'stage_not_succeeded'
    if (issues.some((issue) => issue.code === 'DELIVERY_DELIVERABLE_UNAVAILABLE')) return 'blocked'
    if (approval === 'pending') return 'pending_approval'
    if (issues.some((issue) => issue.blocking)) return 'blocked'
    return 'ready'
  }

  private resolveEffectiveApproval(projectId: string, bundle: ComposeArtifactBundle, meta: JsonObject): EffectiveApproval {
    if (meta.approvalStatus === 'not_required') return 'not_required'
    const approvals = this.repo.listApprovals(projectId, { stageKey: COMPOSE_STAGE_KEY })
    const matched = approvals.find((item) => item.artifactHash === bundle.bundleHash)
    if (matched) return matched.decision === 'rejected' ? 'rejected' : 'approved'
    return 'pending'
  }

  private loadVideoInfo(projectRoot: string, bundle: ComposeArtifactBundle): LoadedVideo | null {
    const output = bundle.output
    if (!output) return null
    try {
      const bytes = this.readProjectFile(projectRoot, output.path, {
        label: '成片视频',
        maxBytes: MAX_VIDEO_BYTES,
        expectedSha256: output.sha256,
        expectedSizeBytes: output.sizeBytes > 0 ? output.sizeBytes : undefined,
      })
      return {
        info: {
          format: 'mp4',
          mimeType: MIME_TYPES.video,
          sizeBytes: bytes.length,
          sha256: sha256Buffer(bytes),
          width: output.width,
          height: output.height,
          fps: output.fps,
          durationSeconds: output.durationSeconds,
          videoCodec: output.videoCodec,
          audioCodec: output.audioCodec,
          hasAudio: output.hasAudio,
        },
        relativePath: output.path,
      }
    } catch {
      return null
    }
  }

  private loadAudioInfo(editBundle: EditArtifactBundle): LoadedAudio | null {
    const meta = isPlainObject(editBundle.audioMix) ? editBundle.audioMix : null
    if (!meta || meta.hasAudio !== true || typeof meta.path !== 'string' || typeof meta.sha256 !== 'string' || typeof meta.sizeBytes !== 'number') return null
    try {
      validatePathSegments(meta.path, '混合音频')
      return {
        info: {
          format: 'wav',
          mimeType: 'audio/wav',
          sizeBytes: meta.sizeBytes,
          sha256: meta.sha256.toLowerCase(),
          durationSeconds: typeof meta.durationSeconds === 'number' ? meta.durationSeconds : 0,
          sampleRate: typeof meta.sampleRate === 'number' ? meta.sampleRate : 0,
          channels: typeof meta.channels === 'number' ? meta.channels : 0,
          hasAudio: true,
        },
        relativePath: meta.path,
      }
    } catch {
      return null
    }
  }

  private loadSubtitleInfo(editBundle: EditArtifactBundle): LoadedSubtitle | null {
    const meta = isPlainObject(editBundle.subtitles) ? editBundle.subtitles : null
    if (!meta || meta.enabled !== true || typeof meta.path !== 'string' || typeof meta.sha256 !== 'string' || typeof meta.sizeBytes !== 'number') return null
    const cuesRaw = Array.isArray(meta.cues) ? meta.cues : []
    const cues: DeliveryCue[] = []
    for (const raw of cuesRaw.slice(0, MAX_SERIALIZED_CUES)) {
      if (!isPlainObject(raw)) continue
      const index = Number(raw.index)
      const startMs = Number(raw.startMs)
      const endMs = Number(raw.endMs)
      if (!Number.isFinite(index) || !Number.isFinite(startMs) || !Number.isFinite(endMs)) continue
      const text = typeof raw.text === 'string' ? raw.text.slice(0, MAX_CUE_TEXT_LENGTH).trim() : ''
      cues.push({
        index,
        startMs,
        endMs,
        startTime: typeof raw.startTime === 'string' ? raw.startTime : '',
        endTime: typeof raw.endTime === 'string' ? raw.endTime : '',
        text,
      })
    }
    try {
      validatePathSegments(meta.path, '字幕')
      return {
        info: {
          format: 'srt',
          mimeType: MIME_TYPES.subtitles,
          sizeBytes: meta.sizeBytes,
          sha256: meta.sha256.toLowerCase(),
          cueCount: typeof meta.cueCount === 'number' ? meta.cueCount : cues.length,
          cues,
        },
        relativePath: meta.path,
      }
    } catch {
      return null
    }
  }

  private loadExistingCover(projectRoot: string, bundle: ComposeArtifactBundle): LoadedCover | null {
    const rel = coverRelativePath(bundle.composeRevision, bundle.bundleHash)
    try {
      const bytes = readFileSync(resolveExistingFileInsideRoot(projectRoot, rel, '封面'))
      if (bytes.length > MAX_COVER_BYTES) return null
      const dims = parsePngDimensions(bytes)
      if (!dims) return null
      const record = this.repo.getDeliveryByKey({
        projectId: bundle.artifact.projectId,
        composeArtifactId: bundle.artifact.id,
        bundleHash: bundle.bundleHash,
        deliverable: 'cover',
      })
      const digest = sha256Buffer(bytes)
      if (record && (record.sha256 !== digest || record.sizeBytes !== bytes.length)) return null
      return {
        info: {
          format: 'png',
          mimeType: MIME_TYPES.cover,
          sizeBytes: bytes.length,
          sha256: digest,
          width: dims.width,
          height: dims.height,
        },
        relativePath: rel,
      }
    } catch {
      return null
    }
  }

  private readProjectVideoBytes(ctx: LoadedDelivery): Buffer {
    if (!ctx.video) throw new DeliveryError('DELIVERY_DELIVERABLE_UNAVAILABLE', '成片视频尚不可用', false, { deliverable: 'video' })
    return this.readProjectFile(ctx.projectRoot, ctx.video.relativePath, {
      label: '成片视频',
      maxBytes: MAX_VIDEO_BYTES,
      expectedSha256: ctx.video.info.sha256,
      expectedSizeBytes: ctx.video.info.sizeBytes,
    })
  }

  private readProjectAudioBytes(ctx: LoadedDelivery, audio: LoadedAudio): Buffer {
    const meta = ctx.editBundle && isPlainObject(ctx.editBundle.audioMix) ? ctx.editBundle.audioMix : {}
    const expectedSha = typeof meta.sha256 === 'string' ? meta.sha256 : audio.info.sha256
    const expectedSize = typeof meta.sizeBytes === 'number' ? meta.sizeBytes : audio.info.sizeBytes
    return this.readProjectFile(ctx.projectRoot, audio.relativePath, {
      label: '混合音频',
      maxBytes: MAX_AUDIO_BYTES,
      expectedSha256: expectedSha,
      expectedSizeBytes: expectedSize,
    })
  }

  private readProjectSubtitleBytes(ctx: LoadedDelivery, subtitle: LoadedSubtitle): Buffer {
    const meta = ctx.editBundle && isPlainObject(ctx.editBundle.subtitles) ? ctx.editBundle.subtitles : {}
    const expectedSha = typeof meta.sha256 === 'string' ? meta.sha256 : subtitle.info.sha256
    const expectedSize = typeof meta.sizeBytes === 'number' ? meta.sizeBytes : subtitle.info.sizeBytes
    return this.readProjectFile(ctx.projectRoot, subtitle.relativePath, {
      label: '字幕文件',
      maxBytes: MAX_SUBTITLE_BYTES,
      expectedSha256: expectedSha,
      expectedSizeBytes: expectedSize,
    })
  }

  private readProjectFile(
    projectRoot: string,
    relativePath: string,
    expected: { label: string; maxBytes: number; expectedSha256?: string; expectedSizeBytes?: number },
  ): Buffer {
    try {
      const abs = resolveExistingFileInsideRoot(projectRoot, relativePath, expected.label)
      const stat = lstatSync(abs)
      if (stat.size > expected.maxBytes) throw new DeliveryError('DELIVERY_ARTIFACT_INVALID', `${expected.label}超过大小上限`)
      if (expected.expectedSizeBytes !== undefined && stat.size !== expected.expectedSizeBytes) {
        throw new DeliveryError('DELIVERY_ARTIFACT_INVALID', `${expected.label}大小与索引记录不一致`)
      }
      const bytes = readFileSync(abs)
      const digest = sha256Buffer(bytes)
      if (expected.expectedSha256 && digest !== expected.expectedSha256.toLowerCase()) {
        throw new DeliveryError('DELIVERY_ARTIFACT_INVALID', `${expected.label}哈希与索引记录不一致`)
      }
      return bytes
    } catch (cause) {
      if (cause instanceof DeliveryError) throw cause
      throw new DeliveryError('DELIVERY_ARTIFACT_INVALID', `${expected.label}读取失败：${sanitizeText(cause instanceof Error ? cause.message : String(cause), [projectRoot])}`)
    }
  }

  private async ensureCover(ctx: LoadedDelivery): Promise<{ bytes: Buffer; info: DeliveryCoverInfo; relativePath: string }> {
    if (ctx.cover) {
      try {
        const bytes = this.readProjectFile(ctx.projectRoot, ctx.cover.relativePath, {
          label: '封面',
          maxBytes: MAX_COVER_BYTES,
          expectedSha256: ctx.cover.info.sha256,
          expectedSizeBytes: ctx.cover.info.sizeBytes,
        })
        return { bytes, info: ctx.cover.info, relativePath: ctx.cover.relativePath }
      } catch {
        // regenerate below
      }
    }
    const videoBytes = this.readProjectVideoBytes(ctx)
    const videoSha = sha256Buffer(videoBytes)
    if (videoSha !== (ctx.bundle.output?.sha256 ?? '')) {
      throw new DeliveryError('DELIVERY_ARTIFACT_INVALID', '成片视频哈希与渲染记录不一致')
    }
    const rel = coverRelativePath(ctx.bundle.composeRevision, ctx.bundle.bundleHash)
    const coversDir = ensureSafeDirectory(ctx.projectRoot, ['renders', 'covers'])
    const target = resolve(coversDir, `cover.r${ctx.bundle.composeRevision}.${ctx.bundle.bundleHash.slice(0, 16)}.png`)
    if (!isPathInside(coversDir, target) || dirname(target) !== coversDir) {
      throw new DeliveryError('DELIVERY_PATH_UNSAFE', '封面输出路径不安全')
    }
    if (existsSync(target)) {
      const stat = lstatSync(target)
      if (stat.isSymbolicLink() || !stat.isFile()) throw new DeliveryError('DELIVERY_PATH_UNSAFE', '封面文件不安全')
    }
    const tempPath = resolve(coversDir, `.cover.${randomUUID()}.tmp.png`)
    const videoAbs = resolveExistingFileInsideRoot(ctx.projectRoot, ctx.video?.relativePath ?? '', '成片视频')
    const seekSeconds = Math.min(0.5, Math.max(0, (ctx.video?.info.durationSeconds ?? 0) / 2))
    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-ss', seekSeconds.toFixed(3),
      '-i', videoAbs,
      '-frames:v', '1',
      '-vf', 'scale=720:-2',
      '-y',
      tempPath,
    ]
    try {
      execFileSync(this.ffmpegPath, args, {
        cwd: ctx.projectRoot,
        stdio: 'ignore',
        timeout: 60_000,
        windowsHide: true,
      })
      const generated = readFileSync(tempPath)
      const dims = parsePngDimensions(generated)
      if (!dims || generated.length > MAX_COVER_BYTES) throw new Error('cover_invalid')
      renameSync(tempPath, target)
      const bytes = readFileSync(target)
      const verifiedDims = parsePngDimensions(bytes)
      if (!verifiedDims || bytes.length !== generated.length) throw new Error('cover_verify_failed')
      const info: DeliveryCoverInfo = {
        format: 'png',
        mimeType: MIME_TYPES.cover,
        sizeBytes: bytes.length,
        sha256: sha256Buffer(bytes),
        width: verifiedDims.width,
        height: verifiedDims.height,
      }
      ctx.cover = { info, relativePath: rel }
      return { bytes, info, relativePath: rel }
    } catch (cause) {
      try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
      if (cause instanceof DeliveryError) throw cause
      throw new DeliveryError('DELIVERY_COVER_FAILED', `生成成片封面失败：${sanitizeText(cause instanceof Error ? cause.message : String(cause), [ctx.projectRoot])}`, true)
    }
  }

  private buildProjectZipEntries(
    ctx: LoadedDelivery,
    names: Record<VideoDeliveryKind, string>,
    videoBytes: Buffer,
    subtitleBytes: Buffer | null,
    cover: { bytes: Buffer; info: DeliveryCoverInfo } | null,
  ): ZipEntryInput[] {
    const entries: ZipEntryInput[] = []
    const entrySummaries: Array<{ name: string; sizeBytes: number; sha256: string }> = []
    entries.push({ name: names.video, data: videoBytes })
    entrySummaries.push({ name: names.video, sizeBytes: videoBytes.length, sha256: sha256Buffer(videoBytes) })
    if (subtitleBytes) {
      entries.push({ name: names.subtitles, data: subtitleBytes })
      entrySummaries.push({ name: names.subtitles, sizeBytes: subtitleBytes.length, sha256: sha256Buffer(subtitleBytes) })
    }
    if (cover) {
      entries.push({ name: names.cover, data: cover.bytes })
      entrySummaries.push({ name: names.cover, sizeBytes: cover.bytes.length, sha256: sha256Buffer(cover.bytes) })
    }
    entrySummaries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    const manifest = {
      schemaVersion: 1,
      generator: 'paipiange-openmontage-delivery',
      project: {
        id: ctx.project.id,
        title: ctx.project.title,
        pipeline: ctx.project.pipeline,
      },
      compose: {
        artifactId: ctx.bundle.artifact.id,
        composeRevision: ctx.bundle.composeRevision,
        bundleHash: ctx.bundle.bundleHash,
        inputHash: ctx.check.artifactInputHash,
        qcPassed: true,
        approvalStatus: ctx.effectiveApproval,
        renderRuntime: ctx.bundle.renderRuntime,
        rendererFamily: ctx.bundle.rendererFamily,
      },
      video: ctx.video ? {
        file: names.video,
        format: ctx.video.info.format,
        mimeType: ctx.video.info.mimeType,
        sizeBytes: ctx.video.info.sizeBytes,
        sha256: ctx.video.info.sha256,
        width: ctx.video.info.width,
        height: ctx.video.info.height,
        fps: ctx.video.info.fps,
        durationSeconds: ctx.video.info.durationSeconds,
        videoCodec: ctx.video.info.videoCodec,
        audioCodec: ctx.video.info.audioCodec,
        hasAudio: ctx.video.info.hasAudio,
      } : null,
      subtitles: ctx.subtitles && subtitleBytes ? {
        file: names.subtitles,
        format: ctx.subtitles.info.format,
        mimeType: ctx.subtitles.info.mimeType,
        sizeBytes: subtitleBytes.length,
        sha256: sha256Buffer(subtitleBytes),
        cueCount: ctx.subtitles.info.cueCount,
      } : null,
      cover: cover ? {
        file: names.cover,
        format: cover.info.format,
        mimeType: cover.info.mimeType,
        sizeBytes: cover.bytes.length,
        sha256: cover.info.sha256,
        width: cover.info.width,
        height: cover.info.height,
      } : null,
      audio: ctx.audio ? {
        format: ctx.audio.info.format,
        mimeType: ctx.audio.info.mimeType,
        sizeBytes: ctx.audio.info.sizeBytes,
        sha256: ctx.audio.info.sha256,
        durationSeconds: ctx.audio.info.durationSeconds,
        sampleRate: ctx.audio.info.sampleRate,
        channels: ctx.audio.info.channels,
        hasAudio: ctx.audio.info.hasAudio,
      } : null,
      manifestFile: 'manifest.json',
      entries: entrySummaries,
    }
    entries.push({ name: 'manifest.json', data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8') })
    return entries
  }

  private commitExport(
    ctx: LoadedDelivery,
    deliverable: VideoDeliveryKind,
    fileName: string,
    bytes: Buffer,
    metadata: JsonObject,
  ): DeliveryExportView {
    const projectId = ctx.project.id
    const revision = ctx.bundle.composeRevision
    const bundleHash = ctx.bundle.bundleHash
    const digest = sha256Buffer(bytes)
    const segments = [...exportsRelativeDirectory(projectId, revision, bundleHash), fileName]
    const relativePath = segments.join('/')
    const format = FORMATS[deliverable]
    const mimeType = MIME_TYPES[deliverable]
    const existing = this.repo.getDeliveryByKey({
      projectId,
      composeArtifactId: ctx.bundle.artifact.id,
      bundleHash,
      deliverable,
    })
    let duplicate = false
    if (existing
      && existing.sha256 === digest
      && existing.sizeBytes === bytes.length
      && existing.relativePath === relativePath
      && this.exportFileMatches(existing)) {
      duplicate = true
      return { ...this.toExportView(existing), duplicate }
    }
    try {
      const directory = ensureSafeDirectory(this.exportsRoot, segments.slice(0, -1))
      const target = resolve(directory, fileName)
      if (!isPathInside(directory, target) || dirname(target) !== directory) {
        throw new DeliveryError('DELIVERY_PATH_UNSAFE', '导出文件路径不安全')
      }
      if (existsSync(target)) {
        const existingStat = lstatSync(target)
        if (existingStat.isSymbolicLink() || !existingStat.isFile()) throw new DeliveryError('DELIVERY_PATH_UNSAFE', '导出文件路径不安全')
      }
      const tempPath = resolve(directory, `.export-${randomUUID()}.tmp`)
      writeFileSync(tempPath, bytes, { flag: 'wx' })
      try {
        renameSync(tempPath, target)
      } catch (cause) {
        try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
        throw cause
      }
      const written = readFileSync(target)
      if (written.length !== bytes.length || sha256Buffer(written) !== digest) {
        throw new DeliveryError('DELIVERY_EXPORT_FAILED', '导出文件写入后校验不一致', true)
      }
      const record = this.repo.recordDelivery({
        projectId,
        composeArtifactId: ctx.bundle.artifact.id,
        composeRevision: revision,
        bundleHash,
        deliverable,
        format,
        fileName,
        relativePath,
        mimeType,
        sizeBytes: bytes.length,
        sha256: digest,
        metadata,
      })
      return { ...this.toExportView(record), duplicate }
    } catch (cause) {
      if (cause instanceof DeliveryError) throw cause
      throw new DeliveryError('DELIVERY_EXPORT_FAILED', `写入导出文件失败：${sanitizeText(cause instanceof Error ? cause.message : String(cause), [this.exportsRoot])}`, true)
    }
  }

  private exportFileMatches(record: VideoDeliveryRecord): boolean {
    try {
      const abs = resolveExistingFileInsideRoot(this.exportsRoot, record.relativePath, '导出文件')
      const stat = lstatSync(abs)
      if (stat.size !== record.sizeBytes) return false
      const bytes = readFileSync(abs)
      return bytes.length === record.sizeBytes && sha256Buffer(bytes) === record.sha256
    } catch {
      return false
    }
  }

  private isExportFilePresent(record: VideoDeliveryRecord): boolean {
    try {
      const abs = resolveExistingFileInsideRoot(this.exportsRoot, record.relativePath, '导出文件')
      const stat = lstatSync(abs)
      return stat.isFile() && stat.size === record.sizeBytes
    } catch {
      return false
    }
  }

  private readVerifiedExportBytes(record: VideoDeliveryRecord): Buffer {
    try {
      const abs = resolveExistingFileInsideRoot(this.exportsRoot, record.relativePath, '导出文件')
      const stat = lstatSync(abs)
      if (stat.size !== record.sizeBytes) throw new DeliveryError('DELIVERY_EXPORT_NOT_FOUND', '导出文件已损坏或大小不一致')
      if (stat.size > MAX_ZIP_TOTAL_BYTES) throw new DeliveryError('DELIVERY_EXPORT_NOT_FOUND', '导出文件超过大小上限')
      const bytes = readFileSync(abs)
      if (bytes.length !== record.sizeBytes || sha256Buffer(bytes) !== record.sha256) {
        throw new DeliveryError('DELIVERY_EXPORT_NOT_FOUND', '导出文件哈希与索引不一致')
      }
      return bytes
    } catch (cause) {
      if (cause instanceof DeliveryError) {
        if (cause.code === 'DELIVERY_EXPORT_NOT_FOUND') throw cause
        throw new DeliveryError('DELIVERY_EXPORT_NOT_FOUND', '导出文件不存在或不可访问')
      }
      throw new DeliveryError('DELIVERY_EXPORT_NOT_FOUND', '导出文件不存在或不可访问')
    }
  }

  private importExportToLibrary(
    ctx: LoadedDelivery,
    record: VideoDeliveryRecord,
    bytes: Buffer,
  ): { record: AssetRecord; duplicate: boolean; reused: boolean } {
    const assets = this.assets
    if (!assets) throw new DeliveryError('DELIVERY_SERVICE_UNAVAILABLE', '素材库服务不可用', true)
    const digest = sha256Buffer(bytes)
    const existing = assets.findBySource({
      sourceType: 'openmontage',
      sourceProjectId: ctx.project.id,
      sourceRevision: record.composeRevision,
      sourceDeliverable: record.deliverable,
      includeDeleted: true,
    })
    if (existing) {
      if (existing.deletedAt === null) {
        const verified = assets.readVerifiedContent(existing.id)
        if (!verified || sha256Buffer(verified) !== digest) {
          throw new DeliveryError('DELIVERY_LIBRARY_INTEGRITY', '素材库引用与导出文件内容不一致', false, {
            assetId: existing.id,
            deliverable: record.deliverable,
          })
        }
        return { record: existing, duplicate: true, reused: true }
      }
      const restoredContent = assets.readVerifiedContent(existing.id)
      if (restoredContent && sha256Buffer(restoredContent) === digest && assets.restore(existing.id)) {
        const restored = assets.getById(existing.id)
        if (restored) return { record: restored, duplicate: true, reused: true }
      }
    }
    const kind = record.deliverable === 'cover' ? 'image' : 'file'
    const width = record.deliverable === 'cover' && typeof record.metadata.width === 'number' ? record.metadata.width : null
    const height = record.deliverable === 'cover' && typeof record.metadata.height === 'number' ? record.metadata.height : null
    try {
      const saved = assets.save({
        kind,
        name: record.fileName,
        mimeType: record.mimeType,
        data: bytes,
        width,
        height,
        tags: ['openmontage', 'delivery', record.deliverable],
        contentSha256: digest,
        sourceType: 'openmontage',
        sourceProjectId: ctx.project.id,
        sourceRevision: record.composeRevision,
        sourceArtifactId: record.composeArtifactId,
        sourceDeliverable: record.deliverable,
      })
      const verified = assets.readVerifiedContent(saved.id)
      if (!verified || verified.length !== bytes.length || sha256Buffer(verified) !== digest) {
        try { assets.hardDelete(saved.id) } catch { /* best effort */ }
        throw new DeliveryError('DELIVERY_LIBRARY_INTEGRITY', '素材库写入后内容校验不一致')
      }
      return { record: saved, duplicate: false, reused: false }
    } catch (cause) {
      if (cause instanceof DeliveryError) throw cause
      const raced = assets.findBySource({
        sourceType: 'openmontage',
        sourceProjectId: ctx.project.id,
        sourceRevision: record.composeRevision,
        sourceDeliverable: record.deliverable,
        includeDeleted: false,
      })
      if (raced) {
        const verified = assets.readVerifiedContent(raced.id)
        if (verified && sha256Buffer(verified) === digest) return { record: raced, duplicate: true, reused: true }
      }
      throw new DeliveryError('DELIVERY_LIBRARY_FAILED', `导入素材库失败：${sanitizeText(cause instanceof Error ? cause.message : String(cause), [this.exportsRoot, ctx.projectRoot])}`, true)
    }
  }

  private buildMediaResponse(
    bytes: Buffer,
    mimeType: string,
    fileName: string,
    options: { rangeHeader?: string | null; attachment: boolean; head: boolean },
  ): DeliveryMediaResult {
    const selection = selectByteRange(bytes, options.rangeHeader)
    const headers: Record<string, string> = {
      ...selection.headers,
      'Content-Type': selection.status === 416 ? 'application/json; charset=utf-8' : mimeType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (options.attachment && selection.status !== 416) {
      const safeName = fileName.replace(/["\\\r\n]/g, '_')
      headers['Content-Disposition'] = `attachment; filename="${safeName}"`
    }
    if (selection.status === 416) {
      const body = options.head ? Buffer.alloc(0) : Buffer.from(JSON.stringify({ error: '请求的字节范围无效', totalBytes: selection.total }), 'utf8')
      headers['Content-Length'] = String(body.length)
      return { status: 416, headers, body }
    }
    return {
      status: selection.status,
      headers,
      body: options.head ? Buffer.alloc(0) : selection.body,
    }
  }

  private listExports(projectId: string): DeliveryExportView[] {
    return this.repo.listDeliveries(projectId).map((record) => this.toExportView(record))
  }

  private toExportView(record: VideoDeliveryRecord): DeliveryExportView {
    return {
      id: record.id,
      projectId: record.projectId,
      composeArtifactId: record.composeArtifactId,
      composeRevision: record.composeRevision,
      bundleHash: record.bundleHash,
      deliverable: record.deliverable,
      format: record.format,
      fileName: record.fileName,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      sha256: record.sha256,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      downloadAvailable: this.isExportFilePresent(record),
    }
  }

  private listLibraryImports(projectId: string): DeliveryLibraryImportView[] {
    if (!this.assets) return []
    return this.assets.listBySourceProject(projectId, 'openmontage').map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      name: asset.name,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      contentSha256: asset.contentSha256,
      sourceType: asset.sourceType,
      sourceProjectId: asset.sourceProjectId,
      sourceRevision: asset.sourceRevision,
      sourceArtifactId: asset.sourceArtifactId,
      sourceDeliverable: asset.sourceDeliverable,
      tags: asset.tags,
      createdAt: asset.createdAt,
    }))
  }

  private errorForStatus(inspection: DeliveryInspection): DeliveryError {
    const issues = inspection.issues.map((issue) => ({ code: issue.code, message: issue.message }))
    const details: JsonObject = {
      status: inspection.status,
      issues,
      ...(inspection.compose ? {
        composeArtifactId: inspection.compose.artifactId,
        composeRevision: inspection.compose.composeRevision,
        bundleHash: inspection.compose.bundleHash,
      } : {}),
    }
    if (inspection.status === 'qc_failed') {
      return new DeliveryError('DELIVERY_QC_FAILED', '成片质检未通过，不能预览、导出或导入素材库', false, details)
    }
    if (inspection.status === 'rejected') {
      return new DeliveryError('DELIVERY_REJECTED', '成片审批已被驳回，不能导出', false, details)
    }
    if (inspection.status === 'pending_approval') {
      return new DeliveryError('DELIVERY_APPROVAL_REQUIRED', '成片尚未完成人工批准，暂不能导出或导入素材库', false, details)
    }
    if (inspection.status === 'stale') {
      return new DeliveryError('DELIVERY_STALE', '成片已过期或与项目当前状态不一致，请重新生成', false, details)
    }
    if (inspection.status === 'stage_not_succeeded') {
      return new DeliveryError('DELIVERY_STAGE_NOT_SUCCEEDED', '成片渲染阶段尚未成功完成，不能导出', false, details)
    }
    if (!inspection.previewable && inspection.status === 'blocked' && inspection.compose === null && inspection.video === null) {
      const workspaceUnavailable = inspection.issues.some((issue) => issue.code === 'DELIVERY_WORKSPACE_UNAVAILABLE')
      if (workspaceUnavailable) return new DeliveryError('DELIVERY_WORKSPACE_UNAVAILABLE', '项目目录或渲染产物暂不可用', true, details)
    }
    return new DeliveryError('DELIVERY_NOT_READY', '成片尚未达到可预览或可导出状态', false, details)
  }
}
