import { createHash } from 'node:crypto'
import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import {
  OPENMONTAGE_SCREEN_DEMO_NARRATION_LANGUAGES,
  type OpenMontageScreenDemoCapture,
  type OpenMontageScreenDemoExtraction,
  type OpenMontageScreenDemoManifestInfo,
  type OpenMontageScreenDemoManifestMode,
  type OpenMontageScreenDemoManifestStage,
  type OpenMontageScreenDemoMaskStyle,
  type OpenMontageScreenDemoNarrationLanguage,
  type OpenMontageScreenDemoRecording,
  type OpenMontageScreenDemoRedaction,
  type OpenMontageScreenDemoRedactionInput,
  type OpenMontageScreenDemoRegion,
  type OpenMontageScreenDemoStep,
  type OpenMontageScreenDemoStepInput,
} from '../../shared/openmontage/screenDemo'

export type ScreenDemoErrorCode =
  | 'SCREEN_DEMO_INVALID'
  | 'SCREEN_DEMO_MANIFEST_INVALID'
  | 'SCREEN_DEMO_CAPTURE_PERMISSION_REQUIRED'
  | 'SCREEN_DEMO_ASSET_INVALID'
  | 'SCREEN_DEMO_RECORDING_MISSING'
  | 'SCREEN_DEMO_PLAN_NOT_APPROVED'
  | 'SCREEN_DEMO_NARRATION_UNAVAILABLE'
  | 'SCREEN_DEMO_RENDER_FAILED'
  | 'SCREEN_DEMO_STATE_NOT_FOUND'
  | 'SCREEN_DEMO_IMPORT_NOT_FOUND'
  | 'SCREEN_DEMO_SERVICE_UNAVAILABLE'

export class ScreenDemoError extends Error {
  constructor(
    readonly code: ScreenDemoErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ScreenDemoError'
  }
}

const MAX_STEPS = 12
const MAX_REDACTIONS = 12
const MAX_TOTAL_DURATION_SEC = 300
const MAX_TITLE_LENGTH = 120
const MAX_INSTRUCTION_LENGTH = 500
const MAX_NARRATION_LENGTH = 1000
const MAX_NOTES_LENGTH = 1000
const VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])
const CAPTURE_MODES = new Set(['manual_upload', 'approved_tool'])
const MASK_STYLES = new Set(['solid', 'blur'])
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

export interface ScreenDemoAssetInfo {
  id: string
  name: string
  kind: string
  mimeType: string
  contentSha256: string | null
  sizeBytes: number
  deleted: boolean
  readable: boolean
}

export interface ScreenDemoRecordingProbe extends OpenMontageScreenDemoRecording {
  probeSource: 'ffprobe'
}

export interface BuildScreenDemoImportInput {
  pipeline: string
  title?: string
  manifest: {
    name: string
    version: string
    manifestHash: string
    manifest: Record<string, unknown>
  }
  assetId: string
  captureMode: string
  captureTool?: string | null
  capturePermission?: boolean | null
  steps: OpenMontageScreenDemoStepInput[]
  redactions?: OpenMontageScreenDemoRedactionInput[]
  narrationEnabled?: boolean
  narrationLanguage?: string
  notes?: string
  recording: ScreenDemoRecordingProbe
  capturedAt?: string | null
}

export interface ScreenDemoImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageScreenDemoExtraction
}

export interface ScreenDemoImportOptions {
  lookupAsset: (assetId: string) => ScreenDemoAssetInfo | null
}

export interface TextRedactionResult {
  text: string
  count: number
  categories: string[]
}

const TEXT_REDACTION_RULES: Array<{ category: string; pattern: RegExp; replacement: string }> = [
  { category: 'api_key', pattern: /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}\b/g, replacement: '[密钥已遮蔽]' },
  { category: 'github_token', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/gi, replacement: '[令牌已遮蔽]' },
  { category: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g, replacement: '[令牌已遮蔽]' },
  { category: 'credential_pair', pattern: /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd)\s*[:=]\s*[^\s,;，；]+/gi, replacement: '[凭据已遮蔽]' },
  { category: 'email', pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, replacement: '[邮箱已遮蔽]' },
  { category: 'user_path', pattern: /(?:[A-Za-z]:\\Users\\)[^\\\s]+|\/(?:Users|home)\/[^/\s]+/g, replacement: '[用户目录已遮蔽]' },
  { category: 'phone', pattern: /(?<!\d)1[3-9]\d{9}(?!\d)/g, replacement: '[手机号已遮蔽]' },
  { category: 'id_card', pattern: /(?<!\d)\d{17}[\dXx](?!\d)/g, replacement: '[证件号已遮蔽]' },
]

export function redactSensitiveText(value: string): TextRedactionResult {
  let text = typeof value === 'string' ? value : ''
  let count = 0
  const categories = new Set<string>()
  for (const rule of TEXT_REDACTION_RULES) {
    const replaced = text.replace(rule.pattern, () => {
      count += 1
      categories.add(rule.category)
      return rule.replacement
    })
    text = replaced
  }
  return { text, count, categories: [...categories] }
}

function printable(value: string): string {
  return value.replace(CONTROL_CHAR_PATTERN, '').replace(/\r\n?/g, '\n')
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
}

function parseManifest(
  manifest: BuildScreenDemoImportInput['manifest'],
): OpenMontageScreenDemoManifestInfo {
  if (!manifest || manifest.name !== 'screen-demo') {
    throw new ScreenDemoError('SCREEN_DEMO_MANIFEST_INVALID', 'screen-demo 产品演示必须接入真实的 screen-demo manifest')
  }
  const version = typeof manifest.version === 'string' ? manifest.version.trim() : ''
  if (!version) {
    throw new ScreenDemoError('SCREEN_DEMO_MANIFEST_INVALID', '真实 screen-demo manifest 缺少版本号')
  }
  if (!manifest.manifestHash || !/^[a-f0-9]{64}$/i.test(manifest.manifestHash)) {
    throw new ScreenDemoError('SCREEN_DEMO_MANIFEST_INVALID', '真实 screen-demo manifest 缺少有效 SHA-256 摘要')
  }
  const raw = manifest.manifest && typeof manifest.manifest === 'object' ? manifest.manifest : {}
  const rawModes = Array.isArray(raw.production_modes) ? raw.production_modes : []
  const productionModes: OpenMontageScreenDemoManifestMode[] = []
  for (const item of rawModes) {
    if (!item || typeof item !== 'object') continue
    const mode = item as Record<string, unknown>
    if (typeof mode.name !== 'string' || !mode.name.trim()) continue
    productionModes.push({
      name: mode.name.trim(),
      description: typeof mode.description === 'string' ? mode.description.trim() : '',
      requiredTools: stringArray(mode.required_tools),
      optionalTools: stringArray(mode.optional_tools),
    })
  }
  const realCapture = productionModes.find((mode) => mode.name === 'real_capture')
  if (!realCapture) {
    throw new ScreenDemoError('SCREEN_DEMO_MANIFEST_INVALID', '真实 screen-demo manifest 缺少 real_capture 生产模式')
  }
  const topDescription = typeof raw.description === 'string' ? raw.description : ''
  const captureToolSet = new Set([
    ...realCapture.requiredTools,
    ...realCapture.optionalTools,
  ])
  if (/playwright-recording/i.test(`${topDescription} ${realCapture.description}`)) {
    captureToolSet.add('playwright-recording')
  }
  const captureTools = [...captureToolSet]
  if (captureTools.length === 0) {
    throw new ScreenDemoError('SCREEN_DEMO_MANIFEST_INVALID', '真实 screen-demo manifest 的 real_capture 模式没有声明任何捕获工具')
  }
  const rawStages = Array.isArray(raw.stages) ? raw.stages : []
  const stages: OpenMontageScreenDemoManifestStage[] = []
  for (const item of rawStages) {
    if (!item || typeof item !== 'object') continue
    const stage = item as Record<string, unknown>
    if (typeof stage.name !== 'string' || !stage.name.trim()) continue
    stages.push({
      name: stage.name.trim(),
      requiredTools: stringArray(stage.required_tools),
      optionalTools: stringArray(stage.optional_tools),
      checkpointRequired: stage.checkpoint_required === true,
    })
  }
  if (stages.length === 0) {
    throw new ScreenDemoError('SCREEN_DEMO_MANIFEST_INVALID', '真实 screen-demo manifest 缺少阶段定义')
  }
  const playbooksRaw = raw.compatible_playbooks && typeof raw.compatible_playbooks === 'object'
    ? raw.compatible_playbooks as Record<string, unknown>
    : {}
  return {
    name: 'screen-demo',
    version,
    manifestHash: manifest.manifestHash.toLowerCase(),
    productionMode: 'real_capture',
    productionModes,
    stages,
    requiredSkills: stringArray(raw.required_skills),
    compatiblePlaybooks: {
      recommended: stringArray(playbooksRaw.recommended),
      alsoWorks: stringArray(playbooksRaw.also_works),
    },
    captureTools,
    syntheticModeAvailable: false,
    syntheticModeNote: '本次仅开放真实录屏 real_capture；synthetic_terminal（Remotion TerminalScene）尚未接入，不提供按钮或虚假终端画面。',
  }
}

function finiteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field} 必须是有限数字`)
  }
  return value
}

function parseRegion(value: unknown, field: string, minSize: number): OpenMontageScreenDemoRegion {
  if (!value || typeof value !== 'object') {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field} 必须包含 x、y、width、height`)
  }
  const raw = value as Record<string, unknown>
  const x = finiteNumber(raw.x, `${field}.x`)
  const y = finiteNumber(raw.y, `${field}.y`)
  const width = finiteNumber(raw.width, `${field}.width`)
  const height = finiteNumber(raw.height, `${field}.height`)
  if (x < 0 || y < 0 || width < minSize || height < minSize || x + width > 1.0001 || y + height > 1.0001) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field} 必须位于 0–1 归一化画面内且宽高不小于 ${minSize}`)
  }
  return { x, y, width, height }
}

function normalizeAssetInfo(asset: ScreenDemoAssetInfo, recording: ScreenDemoRecordingProbe): void {
  if (!asset || asset.deleted || !asset.readable) {
    throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材不存在、已删除或无法读取；请重新上传真实录屏')
  }
  if (asset.kind !== 'file' || !VIDEO_MIME_TYPES.has(asset.mimeType.toLowerCase())) {
    throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材必须是 MP4、WebM 或 MOV 视频文件')
  }
  if (asset.contentSha256 && asset.contentSha256.toLowerCase() !== recording.sha256) {
    throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材内容与 SHA-256 记录不一致，已拒绝导入')
  }
  if (asset.sizeBytes !== recording.sizeBytes) {
    throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材大小与探测结果不一致，已拒绝导入')
  }
  if (!recording.durationSec || recording.durationSec <= 0 || !recording.width || !recording.height) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', '录屏视频缺少有效时长或分辨率，无法生成产品演示')
  }
}

function buildCapture(
  captureModeRaw: string,
  captureToolRaw: string | null | undefined,
  capturePermissionRaw: boolean | null | undefined,
  manifest: OpenMontageScreenDemoManifestInfo,
): OpenMontageScreenDemoCapture {
  if (!CAPTURE_MODES.has(captureModeRaw)) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', 'captureMode 必须为 manual_upload 或 approved_tool')
  }
  if (captureModeRaw === 'manual_upload') {
    return {
      mode: 'manual_upload',
      tool: null,
      permissionGranted: null,
      note: '手动上传真实录屏：无需屏幕录制权限，工作台不自动启动任何捕获工具。',
    }
  }
  const tool = typeof captureToolRaw === 'string' ? captureToolRaw.trim() : ''
  if (!tool) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', `使用批准的捕获工具时必须指定 captureTool（可选：${manifest.captureTools.join('、')}）`)
  }
  if (!manifest.captureTools.includes(tool)) {
    throw new ScreenDemoError(
      'SCREEN_DEMO_INVALID',
      `捕获工具 ${tool} 不在真实 screen-demo manifest 的 real_capture 工具列表中（可选：${manifest.captureTools.join('、')}）`,
    )
  }
  if (capturePermissionRaw !== true) {
    throw new ScreenDemoError(
      'SCREEN_DEMO_CAPTURE_PERMISSION_REQUIRED',
      `未确认已授予捕获工具 ${tool} 屏幕录制权限。请先授予权限并勾选确认，或改用「手动上传录屏」。`,
      { captureTool: tool, fallbackMode: 'manual_upload' },
    )
  }
  return {
    mode: 'approved_tool',
    tool,
    permissionGranted: true,
    note: `已批准的捕获工具 ${tool}（已确认屏幕录制权限）；录屏文件仍由用户提供并上传，工作台不静默启动捕获工具。`,
  }
}

export function buildScreenDemoImport(
  input: BuildScreenDemoImportInput,
  options: ScreenDemoImportOptions,
): ScreenDemoImportBundle {
  if (!input || typeof input !== 'object') {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', '缺少 screen-demo 产品演示导入参数')
  }
  if (input.pipeline !== 'screen-demo') {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', 'screen-demo 产品演示只能使用真实 screen-demo 流水线')
  }
  const manifest = parseManifest(input.manifest)
  const recordingProbe = input.recording
  if (!recordingProbe || typeof recordingProbe.assetId !== 'string' || !recordingProbe.assetId.trim()) {
    throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '缺少真实录屏素材')
  }
  if (input.assetId !== recordingProbe.assetId) {
    throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', 'assetId 与录屏探测素材不一致')
  }
  const asset = options.lookupAsset(input.assetId)
  if (!asset) {
    throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材不存在，请先上传真实软件录屏文件')
  }
  normalizeAssetInfo(asset, recordingProbe)
  if (!VIDEO_MIME_TYPES.has(recordingProbe.mimeType.toLowerCase())) {
    throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材必须是 MP4、WebM 或 MOV 视频文件')
  }
  const recording: OpenMontageScreenDemoRecording = {
    assetId: recordingProbe.assetId,
    name: recordingProbe.name,
    mimeType: recordingProbe.mimeType.toLowerCase(),
    sizeBytes: recordingProbe.sizeBytes,
    sha256: recordingProbe.sha256.toLowerCase(),
    durationSec: Math.round(recordingProbe.durationSec * 1000) / 1000,
    width: Math.trunc(recordingProbe.width),
    height: Math.trunc(recordingProbe.height),
    fps: Math.round(recordingProbe.fps * 100) / 100,
    hasAudio: recordingProbe.hasAudio === true,
    isUserRecording: true,
    aiSimulatedUi: false,
  }
  const capture = buildCapture(
    typeof input.captureMode === 'string' ? input.captureMode : '',
    input.captureTool,
    input.capturePermission,
    manifest,
  )

  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', '至少需要提供 1 个操作步骤，且步骤时间必须对应真实录屏中的操作')
  }
  if (input.steps.length > MAX_STEPS) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', `操作步骤最多 ${MAX_STEPS} 个`)
  }
  if (input.redactions !== undefined && !Array.isArray(input.redactions)) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', 'redactions 必须是数组')
  }
  if ((input.redactions?.length ?? 0) > MAX_REDACTIONS) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', `敏感信息遮蔽区域最多 ${MAX_REDACTIONS} 个`)
  }
  if (input.narrationLanguage !== undefined && !OPENMONTAGE_SCREEN_DEMO_NARRATION_LANGUAGES.includes(input.narrationLanguage as OpenMontageScreenDemoNarrationLanguage)) {
    throw new ScreenDemoError('SCREEN_DEMO_INVALID', 'narrationLanguage 必须为 zh-CN 或 en-US')
  }
  const narrationLanguage = (input.narrationLanguage ?? 'zh-CN') as OpenMontageScreenDemoNarrationLanguage
  const narrationEnabled = input.narrationEnabled !== false
  const durationLimit = Math.min(recording.durationSec + 0.05, MAX_TOTAL_DURATION_SEC)
  const steps: OpenMontageScreenDemoStep[] = []
  const warnings: string[] = []
  let textRedactionCount = 0
  let autoNarrationUsed = false
  let previousEnd = 0
  for (let index = 0; index < input.steps.length; index += 1) {
    const raw = input.steps[index]
    const field = `steps[${index}]`
    if (!raw || typeof raw !== 'object') throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field} 必须是对象`)
    const titleRaw = typeof raw.title === 'string' ? printable(raw.title).trim() : ''
    if (!titleRaw) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.title 必须是非空字符串`)
    if (titleRaw.length > MAX_TITLE_LENGTH) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.title 长度超过 ${MAX_TITLE_LENGTH}`)
    const instructionRaw = typeof raw.instruction === 'string' ? printable(raw.instruction).trim() : ''
    if (!instructionRaw) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.instruction 必须是非空字符串`)
    if (instructionRaw.length > MAX_INSTRUCTION_LENGTH) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.instruction 长度超过 ${MAX_INSTRUCTION_LENGTH}`)
    const startSec = finiteNumber(raw.startSec, `${field}.startSec`)
    const endRaw = finiteNumber(raw.endSec, `${field}.endSec`)
    if (startSec < 0) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.startSec 不能小于 0`)
    if (endRaw <= startSec) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.endSec 必须大于 startSec`)
    if (endRaw > durationLimit + 0.05) {
      throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.endSec 超出录屏时长限制（录屏 ${recording.durationSec}s，最长演示片段 ${MAX_TOTAL_DURATION_SEC}s）`)
    }
    if (startSec < previousEnd - 0.0001) {
      throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.startSec 与上一步骤时间重叠或顺序错误，请按时间升序且不重叠`)
    }
    const endSec = Math.min(endRaw, recording.durationSec)
    if (endSec - startSec < 0.2) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field} 时长至少 0.2 秒`)
    const titleRedacted = redactSensitiveText(titleRaw)
    const instructionRedacted = redactSensitiveText(instructionRaw)
    const rawNarration = typeof raw.narrationText === 'string' && raw.narrationText.trim()
      ? printable(raw.narrationText).trim()
      : ''
    if (rawNarration.length > MAX_NARRATION_LENGTH) {
      throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.narrationText 长度超过 ${MAX_NARRATION_LENGTH}`)
    }
    let narrationText: string
    let stepTextRedactionCount = titleRedacted.count + instructionRedacted.count
    if (rawNarration) {
      const narrationRedacted = redactSensitiveText(rawNarration)
      narrationText = narrationRedacted.text
      stepTextRedactionCount += narrationRedacted.count
    } else {
      autoNarrationUsed = true
      narrationText = `${titleRedacted.text}。${instructionRedacted.text}`
    }
    textRedactionCount += stepTextRedactionCount
    const zoom = raw.zoom === undefined || raw.zoom === null
      ? null
      : parseRegion(raw.zoom, `${field}.zoom`, 0.1)
    const highlight = raw.highlight === undefined || raw.highlight === null
      ? null
      : parseRegion(raw.highlight, `${field}.highlight`, 0.01)
    steps.push({
      id: `step-${String(index + 1).padStart(2, '0')}`,
      order: index + 1,
      title: titleRedacted.text,
      instruction: instructionRedacted.text,
      narrationText,
      startSec: Math.round(startSec * 1000) / 1000,
      endSec: Math.round(endSec * 1000) / 1000,
      durationSec: Math.round((endSec - startSec) * 1000) / 1000,
      zoom,
      highlight,
      textRedactionCount: stepTextRedactionCount,
    })
    previousEnd = endSec
  }
  const estimatedDurationSec = Math.round((steps[steps.length - 1]?.endSec ?? 0) * 1000) / 1000
  const redactions: OpenMontageScreenDemoRedaction[] = (input.redactions ?? []).map((raw, index) => {
    const field = `redactions[${index}]`
    if (!raw || typeof raw !== 'object') throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field} 必须是对象`)
    const region = parseRegion(raw, field, 0.01)
    const styleRaw = raw.style === undefined ? 'solid' : raw.style
    if (typeof styleRaw !== 'string' || !MASK_STYLES.has(styleRaw)) {
      throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.style 必须为 solid 或 blur`)
    }
    const startRaw = raw.startSec === undefined ? 0 : finiteNumber(raw.startSec, `${field}.startSec`)
    const endRaw = raw.endSec === undefined ? estimatedDurationSec : finiteNumber(raw.endSec, `${field}.endSec`)
    if (startRaw < 0 || endRaw <= startRaw) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field} 时间范围无效`)
    if (endRaw > estimatedDurationSec + 0.05) {
      throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.endSec 超出演示片段范围（${estimatedDurationSec}s）`)
    }
    const reasonRaw = typeof raw.reason === 'string' ? printable(raw.reason).trim() : ''
    if (reasonRaw.length > 120) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `${field}.reason 长度超过 120`)
    const reasonRedacted = redactSensitiveText(reasonRaw || '敏感信息遮蔽')
    textRedactionCount += reasonRedacted.count
    return {
      id: `mask-${String(index + 1).padStart(2, '0')}`,
      startSec: Math.max(0, Math.min(startRaw, estimatedDurationSec)),
      endSec: Math.min(endRaw, estimatedDurationSec),
      ...region,
      style: (styleRaw === 'blur' ? 'blur' : 'solid') as OpenMontageScreenDemoMaskStyle,
      reason: reasonRedacted.text,
    }
  })
  const solidRedactionCount = redactions.filter((item) => item.style === 'solid').length
  const blurRedactionCount = redactions.filter((item) => item.style === 'blur').length
  const notesRaw = typeof input.notes === 'string' ? printable(input.notes).trim() : ''
  if (notesRaw.length > MAX_NOTES_LENGTH) throw new ScreenDemoError('SCREEN_DEMO_INVALID', `notes 长度超过 ${MAX_NOTES_LENGTH}`)
  const notesRedacted = redactSensitiveText(notesRaw)
  textRedactionCount += notesRedacted.count
  const titleCandidateInput = typeof input.title === 'string' ? printable(input.title).trim() : ''
  const titleCandidate = titleCandidateInput
    ? redactSensitiveText(titleCandidateInput)
    : null
  if (titleCandidate) {
    if (titleCandidate.text.length > 200) throw new ScreenDemoError('SCREEN_DEMO_INVALID', 'title 长度超过 200')
    textRedactionCount += titleCandidate.count
  }
  const projectTitle = titleCandidate?.text
    || `产品演示：${recording.name.replace(/\.[A-Za-z0-9]+$/, '').slice(0, 80)}`
  if (capture.mode === 'manual_upload') {
    warnings.push('手动上传录屏：无需屏幕录制权限；工作台不会自动启动任何捕获工具。')
  } else {
    warnings.push(`已记录捕获工具 ${capture.tool} 与权限确认；工作台仅处理本次上传的本地录屏，不会自动启动捕获工具或使用 AI 模拟界面。`)
  }
  if (redactions.length === 0) {
    warnings.push('未配置画面遮蔽区域；若录屏包含密钥、账号、通知或个人信息，请在上传前或导入时添加遮蔽区域。')
  }
  if (!narrationEnabled) {
    warnings.push('已关闭自动旁白：成片仅包含静音音轨，不调用任何语音服务。')
  }
  if (recording.hasAudio) {
    warnings.push('成片默认不混入原始录屏音频，仅使用本机自动旁白（关闭旁白时为静音音轨），避免键盘声或敏感语音泄露。')
  }
  if (textRedactionCount > 0) {
    warnings.push(`已在步骤与旁白文本中自动遮蔽 ${textRedactionCount} 处疑似敏感信息，原始值不会保存或送入语音合成。`)
  }
  const planHash = createHash('sha256').update(JSON.stringify({
    manifestHash: manifest.manifestHash,
    recordingSha256: recording.sha256,
    capture,
    steps,
    redactions,
    narrationEnabled,
    narrationLanguage,
  })).digest('hex')
  const sourceId = `screen-demo:${recording.sha256.slice(0, 12)}:${planHash.slice(0, 12)}`
  const extraction: OpenMontageScreenDemoExtraction = {
    version: '1.0',
    pipeline: 'screen-demo',
    manifest,
    projectTitle,
    recording,
    capture,
    steps,
    redactions,
    narration: {
      enabled: narrationEnabled,
      language: narrationLanguage,
      provider: 'windows-sapi',
      autoGenerated: autoNarrationUsed || !narrationEnabled,
      textRedactionCount,
      note: narrationEnabled
        ? '自动旁白默认使用本机 Windows SAPI 离线语音，逐步骤按时间对齐合成；不调用付费或在线 TTS。'
        : '自动旁白已关闭，渲染时生成静音音轨。',
    },
    privacy: {
      regionRedactionCount: redactions.length,
      solidRedactionCount,
      blurRedactionCount,
      textRedactionCount,
      sensitiveValuesStored: false,
      note: '画面遮蔽区域在渲染时烧录到成片；文本中的疑似密钥、令牌、邮箱、手机号、证件号和用户目录已替换为占位符，原始值不写入项目或旁白。',
    },
    visualPolicy: 'real_user_recording_only',
    aiSimulatedUiUsed: false,
    estimatedDurationSec,
    warnings,
    notes: notesRedacted.text || null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }
  const source: OpenMontageImportSourceInput = {
    type: 'screen_demo',
    id: sourceId,
    revision: 1,
    title: projectTitle,
    status: 'available',
    ...(input.capturedAt ? { capturedAt: input.capturedAt } : {}),
    text: {
      title: projectTitle,
      summary: `真实软件录屏 ${recording.durationSec}s · ${steps.length} 个步骤 · 遮蔽区域 ${redactions.length} 个 · 自动旁白${narrationEnabled ? '开启' : '关闭'}`,
      body: steps.map((step) => `步骤 ${step.order}（${step.startSec.toFixed(2)}s–${step.endSec.toFixed(2)}s）${step.title}：${step.instruction}`).join('\n'),
      language: narrationLanguage,
    },
    assets: [{
      ref: 'recording-01',
      assetId: recording.assetId,
      kind: 'video',
      name: recording.name,
      mimeType: recording.mimeType,
      sha256: recording.sha256,
      sizeBytes: recording.sizeBytes,
      licenseStatus: 'not_declared',
      attribution: capture.mode === 'approved_tool' && capture.tool ? capture.tool : 'user_upload',
    }],
    license: {
      licenseStatus: 'not_declared',
      usageNotes: '用户提供的真实软件录屏，仅在本机用于产品演示剪辑；网络与付费调用均为零。',
    },
  }
  return { source, extraction }
}
