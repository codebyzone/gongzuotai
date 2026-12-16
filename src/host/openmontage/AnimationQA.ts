import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { promisify } from 'node:util'
import type {
  OpenMontageAnimationExtraction,
  OpenMontageAnimationQAReport,
} from '../../shared/openmontage/animation'

const execFileAsync = promisify(execFile)

export function validateCharacterDesignShape(value: unknown): string[] {
  const issues: string[] = []
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['character_design 必须是对象']
  const record = value as Record<string, unknown>
  const allowed = new Set(['version', 'style', 'characters'])
  for (const key of Object.keys(record)) if (!allowed.has(key)) issues.push(`character_design 不允许字段 ${key}`)
  if (record.version !== '1.0') issues.push('character_design.version 必须为 1.0')
  if (!Array.isArray(record.characters) || record.characters.length === 0) {
    issues.push('character_design.characters 至少需要 1 个角色')
    return issues
  }
  record.characters.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issues.push(`character_design.characters[${index}] 必须是对象`)
      return
    }
    const character = item as Record<string, unknown>
    for (const key of ['id', 'role', 'body_type', 'style', 'required_emotions', 'required_actions']) {
      if (character[key] === undefined) issues.push(`character_design.characters[${index}] 缺少 ${key}`)
    }
  })
  return issues
}

export function validateRigPlanShape(value: unknown): string[] {
  const issues: string[] = []
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['rig_plan 必须是对象']
  const record = value as Record<string, unknown>
  const allowedRoot = new Set(['version', 'characters', 'metadata'])
  for (const key of Object.keys(record)) if (!allowedRoot.has(key)) issues.push(`rig_plan 不允许字段 ${key}`)
  if (record.version !== '1.0') issues.push('rig_plan.version 必须为 1.0')
  if (!Array.isArray(record.characters) || record.characters.length === 0) {
    issues.push('rig_plan.characters 至少需要 1 个角色')
    return issues
  }
  record.characters.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issues.push(`rig_plan.characters[${index}] 必须是对象`)
      return
    }
    const character = item as Record<string, unknown>
    const allowed = new Set(['character_id', 'rig_type', 'parts', 'joints', 'layers', 'views', 'required_poses', 'required_actions', 'risks'])
    for (const key of Object.keys(character)) if (!allowed.has(key)) issues.push(`rig_plan.characters[${index}] 不允许字段 ${key}`)
    for (const key of ['character_id', 'parts', 'joints', 'layers', 'required_poses']) {
      if (character[key] === undefined) issues.push(`rig_plan.characters[${index}] 缺少 ${key}`)
    }
    if (character.rig_type !== undefined && !['svg_rig', 'canvas_procedural', 'lottie', 'hybrid'].includes(String(character.rig_type))) {
      issues.push(`rig_plan.characters[${index}].rig_type 无效`)
    }
    if (Array.isArray(character.parts)) {
      character.parts.forEach((part, partIndex) => {
        if (!part || typeof part !== 'object' || Array.isArray(part)) {
          issues.push(`rig_plan.characters[${index}].parts[${partIndex}] 必须是对象`)
          return
        }
        const p = part as Record<string, unknown>
        for (const key of ['id', 'kind', 'layer']) if (p[key] === undefined) issues.push(`rig_plan.characters[${index}].parts[${partIndex}] 缺少 ${key}`)
        if (typeof p.layer !== 'number' || !Number.isInteger(p.layer)) issues.push(`rig_plan.characters[${index}].parts[${partIndex}].layer 必须是整数`)
      })
    }
    if (character.joints && typeof character.joints === 'object' && !Array.isArray(character.joints)) {
      for (const [jointName, jointValue] of Object.entries(character.joints as Record<string, unknown>)) {
        if (!jointValue || typeof jointValue !== 'object' || Array.isArray(jointValue)) {
          issues.push(`rig_plan.characters[${index}].joints.${jointName} 必须是对象`)
          continue
        }
        const joint = jointValue as Record<string, unknown>
        if (!Array.isArray(joint.pivot) || joint.pivot.length !== 2 || !joint.pivot.every((n) => typeof n === 'number')) {
          issues.push(`rig_plan.characters[${index}].joints.${jointName}.pivot 必须是两个数字`)
        }
      }
    }
  })
  return issues
}

export function validatePoseLibraryShape(value: unknown): string[] {
  const issues: string[] = []
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['pose_library 必须是对象']
  const record = value as Record<string, unknown>
  const allowedRoot = new Set(['version', 'characters', 'metadata'])
  for (const key of Object.keys(record)) if (!allowedRoot.has(key)) issues.push(`pose_library 不允许字段 ${key}`)
  if (record.version !== '1.0') issues.push('pose_library.version 必须为 1.0')
  if (!Array.isArray(record.characters) || record.characters.length === 0) {
    issues.push('pose_library.characters 至少需要 1 个角色')
    return issues
  }
  record.characters.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issues.push(`pose_library.characters[${index}] 必须是对象`)
      return
    }
    const character = item as Record<string, unknown>
    const allowed = new Set(['character_id', 'poses', 'mouth_shapes', 'action_cycles'])
    for (const key of Object.keys(character)) if (!allowed.has(key)) issues.push(`pose_library.characters[${index}] 不允许字段 ${key}`)
    if (typeof character.character_id !== 'string' || !character.character_id) issues.push(`pose_library.characters[${index}] 缺少 character_id`)
    if (!character.poses || typeof character.poses !== 'object' || Array.isArray(character.poses) || Object.keys(character.poses as Record<string, unknown>).length === 0) {
      issues.push(`pose_library.characters[${index}].poses 必须是非空对象`)
    }
  })
  return issues
}

export function validateActionTimelineShape(value: unknown): string[] {
  const issues: string[] = []
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['action_timeline 必须是对象']
  const record = value as Record<string, unknown>
  const allowedRoot = new Set(['version', 'fps', 'scenes', 'metadata'])
  for (const key of Object.keys(record)) if (!allowedRoot.has(key)) issues.push(`action_timeline 不允许字段 ${key}`)
  if (record.version !== '1.0') issues.push('action_timeline.version 必须为 1.0')
  if (record.fps !== undefined && (typeof record.fps !== 'number' || record.fps < 1)) issues.push('action_timeline.fps 必须 >= 1')
  if (!Array.isArray(record.scenes) || record.scenes.length === 0) {
    issues.push('action_timeline.scenes 至少需要 1 个场景')
    return issues
  }
  record.scenes.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issues.push(`action_timeline.scenes[${index}] 必须是对象`)
      return
    }
    const scene = item as Record<string, unknown>
    const allowed = new Set(['scene_id', 'start_seconds', 'end_seconds', 'camera', 'background', 'effects', 'actions'])
    for (const key of Object.keys(scene)) if (!allowed.has(key)) issues.push(`action_timeline.scenes[${index}] 不允许字段 ${key}`)
    for (const key of ['scene_id', 'start_seconds', 'end_seconds', 'actions']) {
      if (scene[key] === undefined) issues.push(`action_timeline.scenes[${index}] 缺少 ${key}`)
    }
    if (typeof scene.start_seconds !== 'number' || scene.start_seconds < 0) issues.push(`action_timeline.scenes[${index}].start_seconds 无效`)
    if (typeof scene.end_seconds !== 'number' || scene.end_seconds < 0) issues.push(`action_timeline.scenes[${index}].end_seconds 无效`)
    if (Array.isArray(scene.actions)) {
      scene.actions.forEach((action, actionIndex) => {
        if (!action || typeof action !== 'object' || Array.isArray(action)) {
          issues.push(`action_timeline.scenes[${index}].actions[${actionIndex}] 必须是对象`)
          return
        }
        const a = action as Record<string, unknown>
        const allowedAction = new Set(['at_seconds', 'duration_seconds', 'character_id', 'action', 'pose', 'emotion', 'target', 'easing', 'notes'])
        for (const key of Object.keys(a)) if (!allowedAction.has(key)) issues.push(`action_timeline.scenes[${index}].actions[${actionIndex}] 不允许字段 ${key}`)
        for (const key of ['at_seconds', 'character_id', 'action']) {
          if (a[key] === undefined) issues.push(`action_timeline.scenes[${index}].actions[${actionIndex}] 缺少 ${key}`)
        }
        if (typeof a.at_seconds !== 'number' || a.at_seconds < 0) issues.push(`action_timeline.scenes[${index}].actions[${actionIndex}].at_seconds 无效`)
        if (a.duration_seconds !== undefined && (typeof a.duration_seconds !== 'number' || a.duration_seconds < 0)) {
          issues.push(`action_timeline.scenes[${index}].actions[${actionIndex}].duration_seconds 无效`)
        }
      })
    }
  })
  return issues
}

export function validateCharacterQaReportShape(value: unknown): string[] {
  const issues: string[] = []
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['character_qa_report 必须是对象']
  const record = value as Record<string, unknown>
  if (record.version !== '1.0') issues.push('character_qa_report.version 必须为 1.0')
  if (!['pass', 'revise', 'fail'].includes(String(record.status))) issues.push('character_qa_report.status 无效')
  const checks = record.checks
  if (!checks || typeof checks !== 'object' || Array.isArray(checks)) {
    issues.push('character_qa_report.checks 必须是对象')
  } else {
    const c = checks as Record<string, unknown>
    for (const key of [
      'schema_valid', 'assets_exist', 'pivots_defined', 'poses_defined', 'actions_timed',
      'motion_detected', 'browser_preview_checked', 'frame_samples_checked',
    ]) {
      if (typeof c[key] !== 'boolean') issues.push(`character_qa_report.checks.${key} 必须是布尔值`)
    }
  }
  if (!Array.isArray(record.issues) || !record.issues.every((item) => typeof item === 'string')) {
    issues.push('character_qa_report.issues 必须是字符串数组')
  }
  if (!['present_to_user', 'fix_rig', 'fix_assets', 'fix_timeline', 'block'].includes(String(record.recommended_action))) {
    issues.push('character_qa_report.recommended_action 无效')
  }
  if (!record.metadata || typeof record.metadata !== 'object' || Array.isArray(record.metadata)) {
    issues.push('character_qa_report.metadata 必须是对象')
  }
  return issues
}

export function validateAnimationArtifacts(extraction: OpenMontageAnimationExtraction): string[] {
  const issues: string[] = []
  if (!extraction.manifest || !extraction.manifest.manifestHash || extraction.manifest.name !== extraction.pipeline) {
    issues.push('extraction.manifest 与 pipeline 不一致')
  }
  issues.push(...validateActionTimelineShape(extraction.artifacts.actionTimeline))
  if (extraction.pipeline === 'character-animation') {
    issues.push(...validateCharacterDesignShape(extraction.artifacts.characterDesign))
    issues.push(...validateRigPlanShape(extraction.artifacts.rigPlan))
    issues.push(...validatePoseLibraryShape(extraction.artifacts.poseLibrary))
  }
  return issues
}

export interface AnimationQaInput {
  extraction: OpenMontageAnimationExtraction
  outputAbs: string
  shotAbsPaths: string[]
  previewHtmlAbs: string
  previewPngAbs: string
  qaFrameDirAbs: string
  actualDurationSec: number
  actualWidth: number
  actualHeight: number
  actualFps: number
  browserExecutable: string | null
  ffmpegPath: string
  relativePath: (abs: string) => string
}

interface SampledFrame {
  fileRel: string
  pixels: Buffer
}

function frameStats(pixels: Buffer): { distinct: number; mean: number; variance: number } {
  const stride = Math.max(3, Math.floor(pixels.length / 3 / 5000) * 3)
  let count = 0
  let sum = 0
  let sumSq = 0
  const colors = new Set<number>()
  for (let i = 0; i + 2 < pixels.length; i += stride) {
    const r = pixels[i]
    const g = pixels[i + 1]
    const b = pixels[i + 2]
    const luma = 0.299 * r + 0.587 * g + 0.114 * b
    sum += luma
    sumSq += luma * luma
    count += 1
    if (colors.size < 64) colors.add((r >> 3) << 10 | (g >> 3) << 5 | (b >> 3))
  }
  const mean = count > 0 ? sum / count : 0
  const variance = count > 0 ? Math.max(0, sumSq / count - mean * mean) : 0
  return { distinct: colors.size, mean, variance }
}

function changedPixelRatio(a: Buffer, b: Buffer): number {
  const length = Math.min(a.length, b.length)
  const totalPixels = Math.floor(length / 3)
  if (totalPixels === 0) return 0
  let changed = 0
  const step = totalPixels > 400_000 ? 3 : 1
  let sampled = 0
  for (let pixel = 0; pixel < totalPixels; pixel += step) {
    const offset = pixel * 3
    if (
      Math.abs(a[offset] - b[offset]) > 6
      || Math.abs(a[offset + 1] - b[offset + 1]) > 6
      || Math.abs(a[offset + 2] - b[offset + 2]) > 6
    ) {
      changed += 1
    }
    sampled += 1
  }
  return sampled > 0 ? changed / sampled : 0
}

async function extractFramePng(input: {
  ffmpegPath: string
  outputAbs: string
  timestamp: number
  targetAbs: string
}): Promise<void> {
  mkdirSync(dirname(input.targetAbs), { recursive: true })
  rmSync(input.targetAbs, { force: true })
  await execFileAsync(input.ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-ss', input.timestamp.toFixed(3),
    '-i', input.outputAbs,
    '-frames:v', '1',
    input.targetAbs,
  ], { timeout: 60_000, windowsHide: true })
}

async function readFramePixels(input: {
  ffmpegPath: string
  outputAbs: string
  timestamp: number
  width: number
  height: number
}): Promise<Buffer> {
  const expected = input.width * input.height * 3
  const { stdout } = await execFileAsync(input.ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-ss', input.timestamp.toFixed(3),
    '-i', input.outputAbs,
    '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ], { timeout: 60_000, maxBuffer: Math.max(8 * 1024 * 1024, expected + 1024 * 1024), encoding: 'buffer', windowsHide: true })
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout as unknown as Uint8Array)
}

async function captureBrowserPreview(input: {
  browserExecutable: string
  previewHtmlAbs: string
  previewPngAbs: string
  width: number
  height: number
}): Promise<{ ok: boolean; engine: string; error: string | null }> {
  const engine = basename(input.browserExecutable)
  mkdirSync(dirname(input.previewPngAbs), { recursive: true })
  rmSync(input.previewPngAbs, { force: true })
  const fileUrl = `file:///${input.previewHtmlAbs.replace(/\\/g, '/').replace(/^\/+/, '')}`
  try {
    await execFileAsync(input.browserExecutable, [
      '--headless',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      '--disable-extensions',
      '--disable-background-networking',
      `--window-size=${input.width},${input.height}`,
      `--screenshot=${input.previewPngAbs}`,
      fileUrl,
    ], { timeout: 45_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 })
  } catch (cause) {
    return {
      ok: false,
      engine,
      error: cause instanceof Error ? cause.message.slice(0, 300) : String(cause).slice(0, 300),
    }
  }
  if (!existsSync(input.previewPngAbs)) return { ok: false, engine, error: '浏览器未生成预览截图' }
  const bytes = readFileSync(input.previewPngAbs)
  const isPng = bytes.length > 500 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  return isPng ? { ok: true, engine, error: null } : { ok: false, engine, error: '预览截图不是有效 PNG' }
}

export async function runAnimationQA(input: AnimationQaInput): Promise<OpenMontageAnimationQAReport> {
  const { extraction } = input
  const issues: string[] = []
  const schemaIssues = validateAnimationArtifacts(extraction)
  issues.push(...schemaIssues)
  const schemaValid = schemaIssues.length === 0

  const outputExists = existsSync(input.outputAbs) && (() => {
    try { return statSync(input.outputAbs).size > 0 } catch { return false }
  })()
  const shotsExist = input.shotAbsPaths.length > 0 && input.shotAbsPaths.every((abs) => existsSync(abs))
  const previewExists = existsSync(input.previewHtmlAbs)
  const assetsExist = outputExists && shotsExist && previewExists
  if (!outputExists) issues.push('最终成片文件不存在或为空')
  if (!shotsExist) issues.push('存在缺失的镜头渲染文件')
  if (!previewExists) issues.push('预览 HTML 不存在')

  const rigCharacters = extraction.artifacts.rigPlan?.characters ?? []
  const poseCharacters = extraction.artifacts.poseLibrary?.characters ?? []
  const characterQaApplicable = extraction.pipeline === 'character-animation'
  const pivotsDefined = characterQaApplicable
    ? rigCharacters.length > 0 && rigCharacters.every((character) => Object.keys(character.joints).length > 0 && character.parts.length > 0)
    : true
  const posesDefined = characterQaApplicable
    ? poseCharacters.length > 0 && poseCharacters.every((character) => Object.keys(character.poses).length > 0)
    : true
  if (!pivotsDefined) issues.push('Rig plan is missing joints/pivots for one or more characters.')
  if (!posesDefined) issues.push('Pose library is missing poses for one or more characters.')

  const timelineScenes = extraction.artifacts.actionTimeline.scenes
  const actionsTimed = timelineScenes.length > 0 && timelineScenes.every((scene) => {
    if (scene.actions.length === 0) return false
    const sceneDuration = scene.end_seconds - scene.start_seconds
    return scene.actions.every((action) =>
      typeof action.action === 'string' && action.action.trim().length > 0
      && action.at_seconds >= 0
      && action.at_seconds <= sceneDuration + 0.01
      && (action.duration_seconds === undefined || action.at_seconds + action.duration_seconds <= sceneDuration + 0.02))
  })
  if (!actionsTimed) issues.push('Action timeline has scenes without timed actions.')

  const expectedDuration = extraction.estimatedDurationSec
  const durationOk = expectedDuration > 0 && Math.abs(input.actualDurationSec - expectedDuration) <= Math.max(0.08, expectedDuration * 0.05)
  if (!durationOk) issues.push(`成片时长 ${input.actualDurationSec.toFixed(2)}s 与计划 ${expectedDuration.toFixed(2)}s 偏差超过 5%`)

  let browserPreviewChecked = false
  let browserEngine: string | null = null
  if (!input.browserExecutable) {
    issues.push('Browser preview check is required for browser/final QA, but no local headless browser was detected.')
  } else {
    const result = await captureBrowserPreview({
      browserExecutable: input.browserExecutable,
      previewHtmlAbs: input.previewHtmlAbs,
      previewPngAbs: input.previewPngAbs,
      width: input.actualWidth,
      height: input.actualHeight,
    })
    browserPreviewChecked = result.ok
    browserEngine = result.engine
    if (!result.ok) issues.push(`Browser preview check failed: ${result.error ?? 'unknown error'}`)
  }

  let frameSamplesChecked = false
  let motionDetected = false
  let motionRatio = 0
  const sampled: SampledFrame[] = []
  const framePaths: string[] = []
  if (outputExists && input.actualWidth > 0 && input.actualHeight > 0) {
    const duration = Math.max(0.1, input.actualDurationSec)
    const times = [Math.min(0.15, duration * 0.2), duration * 0.5, Math.max(0.1, duration - 0.15)]
    try {
      mkdirSync(input.qaFrameDirAbs, { recursive: true })
      for (let i = 0; i < times.length; i += 1) {
        const fileAbs = `${input.qaFrameDirAbs}/frame-${String(i + 1).padStart(2, '0')}.png`
        await extractFramePng({
          ffmpegPath: input.ffmpegPath,
          outputAbs: input.outputAbs,
          timestamp: times[i],
          targetAbs: fileAbs,
        })
        const pixels = await readFramePixels({
          ffmpegPath: input.ffmpegPath,
          outputAbs: input.outputAbs,
          timestamp: times[i],
          width: input.actualWidth,
          height: input.actualHeight,
        })
        if (pixels.length < input.actualWidth * input.actualHeight * 3) {
          throw new Error(`抽帧像素尺寸异常（${pixels.length} bytes）`)
        }
        const stats = frameStats(pixels)
        if (stats.distinct < 2 || stats.variance < 4) {
          issues.push(`抽帧 t=${times[i].toFixed(2)}s 画面空白或单色，无法通过视觉自审`)
        }
        sampled.push({ fileRel: input.relativePath(fileAbs), pixels })
        framePaths.push(input.relativePath(fileAbs))
      }
      if (sampled.length >= 2) {
        motionRatio = 0
        for (let i = 1; i < sampled.length; i += 1) {
          motionRatio = Math.max(motionRatio, changedPixelRatio(sampled[0].pixels, sampled[i].pixels))
        }
        motionDetected = motionRatio >= 0.002
        if (!motionDetected) issues.push(`抽帧运动检测未通过（变化像素比例 ${(motionRatio * 100).toFixed(3)}%），疑似静帧替代动画`)
      }
      frameSamplesChecked = sampled.length === 3
      if (!frameSamplesChecked) issues.push('Frame sample check did not collect all 3 frames.')
    } catch (cause) {
      issues.push(`Frame sample check failed: ${cause instanceof Error ? cause.message.slice(0, 300) : String(cause).slice(0, 300)}`)
    }
  } else {
    issues.push('Frame sample check skipped: output video is missing or has invalid dimensions.')
  }

  const status: OpenMontageAnimationQAReport['status'] = issues.length === 0 ? 'pass' : 'revise'
  let recommendedAction: OpenMontageAnimationQAReport['recommended_action'] = 'present_to_user'
  if (status !== 'pass') {
    if (!assetsExist) recommendedAction = 'fix_assets'
    else if (!pivotsDefined || !posesDefined) recommendedAction = 'fix_rig'
    else if (!actionsTimed || !motionDetected || !durationOk) recommendedAction = 'fix_timeline'
    else recommendedAction = 'block'
  }
  const report: OpenMontageAnimationQAReport = {
    version: '1.0',
    status,
    preview_path: previewExists ? input.relativePath(input.previewHtmlAbs) : '',
    checks: {
      schema_valid: schemaValid,
      assets_exist: assetsExist,
      pivots_defined: pivotsDefined,
      poses_defined: posesDefined,
      actions_timed: actionsTimed,
      motion_detected: motionDetected,
      browser_preview_checked: browserPreviewChecked,
      frame_samples_checked: frameSamplesChecked,
    },
    issues,
    recommended_action: recommendedAction,
    metadata: {
      source: 'animation_local_qa',
      pipeline: extraction.pipeline,
      upstream_contract: 'schemas/artifacts/character_qa_report.schema.json',
      render_runtime: 'local-2d-vector',
      motion_ratio: Math.round(motionRatio * 1_000_000) / 1_000_000,
      sampled_frames: sampled.length,
      duration_ok: durationOk,
      runtime_consistent: true,
      still_image_motion: !motionDetected,
      two_d_only: true,
      character_qa_applicable: characterQaApplicable,
      browser_preview_engine: browserEngine,
      frame_paths: framePaths,
    },
  }
  const reportSchemaIssues = validateCharacterQaReportShape(report)
  if (reportSchemaIssues.length > 0) {
    report.status = 'fail'
    report.issues.push(...reportSchemaIssues)
    report.recommended_action = 'block'
  }
  return report
}

export function hashAnimationReport(report: OpenMontageAnimationQAReport): string {
  return createHash('sha256').update(JSON.stringify(report)).digest('hex')
}

export function writeAnimationQaFile(path: string, report: OpenMontageAnimationQAReport): void {
  writeFileSync(path, JSON.stringify(report, null, 2), 'utf8')
}
