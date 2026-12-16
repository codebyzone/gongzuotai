import type {
  OpenMontageArtifactRecord,
  OpenMontageProjectStatus,
  OpenMontageSnapshot,
} from '../hostClient'
import { redactSensitiveText } from './openmontageRedaction'

export type StoryStageKey = 'script' | 'scene_plan' | 'assets'
export type ArtifactApprovalStatus = 'pending' | 'approved' | 'rejected'

export const STORY_STAGES: ReadonlyArray<{
  key: StoryStageKey
  label: string
  artifactType: string
  generateLabel: string
}> = [
  { key: 'script', label: '剧本', artifactType: 'script', generateLabel: '生成剧本' },
  { key: 'scene_plan', label: '分镜计划', artifactType: 'scene_plan', generateLabel: '生成分镜计划' },
  { key: 'assets', label: '素材清单', artifactType: 'asset_manifest', generateLabel: '生成素材清单' },
]

export function artifactTypeForStage(stage: StoryStageKey): string {
  return STORY_STAGES.find((item) => item.key === stage)?.artifactType ?? stage
}

export function storyStageLabel(stage: StoryStageKey): string {
  return STORY_STAGES.find((item) => item.key === stage)?.label ?? stage
}

export function approvalStatusLabel(status: ArtifactApprovalStatus): string {
  if (status === 'approved') return '已批准'
  if (status === 'rejected') return '已驳回'
  return '待审批'
}

export function approvalStatusTone(status: ArtifactApprovalStatus): 'success' | 'warning' | 'danger' {
  if (status === 'approved') return 'success'
  if (status === 'rejected') return 'danger'
  return 'warning'
}

export function projectStatusText(status: OpenMontageProjectStatus): string {
  if (status === 'draft') return '草稿'
  if (status === 'queued') return '排队中'
  if (status === 'running') return '执行中'
  if (status === 'awaiting_approval') return '等待审批'
  if (status === 'paused') return '已暂停'
  if (status === 'needs_reconciliation') return '待对账'
  if (status === 'failed') return '失败'
  if (status === 'cancelling') return '取消中'
  if (status === 'cancelled') return '已取消'
  if (status === 'succeeded') return '已完成'
  return status
}

export interface StoryValidationIssue {
  code: string
  message: string
  severity: 'error' | 'warning'
  sectionId?: string
  sceneId?: string
  field?: string
}

export function blockingIssues(issues: StoryValidationIssue[]): StoryValidationIssue[] {
  return issues.filter((issue) => issue.severity === 'error')
}

/* ---------------------------------------------------------------- utilities */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return null
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

export function splitListInput(value: string): string[] {
  return value
    .split(/[\n,，、;；]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

/* ------------------------------------------------------------------ script */

export const SCRIPT_PACES = [
  'contemplative',
  'conversational',
  'energetic',
  'technical',
  'cinematic',
  'custom',
] as const

export const SCRIPT_PACE_LABELS: Record<string, string> = {
  contemplative: '沉思 slow',
  conversational: '对话 conversational',
  energetic: '高能 energetic',
  technical: '技术 technical',
  cinematic: '电影感 cinematic',
  custom: '自定义 custom',
}

export const ENHANCEMENT_CUE_TYPES = ['overlay', 'broll', 'diagram', 'stat_card', 'code_snippet', 'animation'] as const

export const ENHANCEMENT_CUE_LABELS: Record<string, string> = {
  overlay: '叠加字幕',
  broll: '补充镜头 B-roll',
  diagram: '图解',
  stat_card: '数据卡片',
  code_snippet: '代码片段',
  animation: '动画',
}

export type ArcRole = 'hook' | 'setup' | 'build' | 'climax' | 'landing'

export interface ScriptPronunciationGuide {
  word: string
  phonetic: string
}

export interface ScriptDeliveryCues {
  pace?: string
  energy?: string
  emphasis_words?: string[]
  pause_before_seconds?: number
  pause_after_seconds?: number
  delivery_note?: string
  provider_text?: string
}

export interface ScriptEnhancementCue {
  type: string
  description: string
  timestamp_seconds?: number
}

export interface ScriptSection {
  id: string
  label: string
  text: string
  start_seconds: number
  end_seconds: number
  speaker_directions: string
  delivery_cues: ScriptDeliveryCues
  enhancement_cues: ScriptEnhancementCue[]
  pronunciation_guides: ScriptPronunciationGuide[]
  source_ref?: string
}

export interface ScriptVoicePerformance {
  performance_intent: string
  pacing_profile: string
  energy_curve: string
  pause_policy: string
  sample_section_id: string
  provider_notes?: Record<string, string>
}

export interface ScriptDraft {
  version: string
  title: string
  total_duration_seconds: number
  voice_performance: ScriptVoicePerformance
  sections: ScriptSection[]
  metadata?: Record<string, unknown>
}

export function createScriptDraft(raw: Record<string, unknown>): ScriptDraft {
  const voiceRaw = isRecord(raw.voice_performance) ? raw.voice_performance : {}
  const sectionsRaw = Array.isArray(raw.sections) ? raw.sections.filter(isRecord) : []
  const providerNotesRaw = isRecord(voiceRaw.provider_notes) ? voiceRaw.provider_notes : null
  const provider_notes = providerNotesRaw
    ? Object.fromEntries(Object.entries(providerNotesRaw).map(([key, value]) => [key, asString(value)]))
    : undefined
  return {
    version: asString(raw.version) || '1.0',
    title: asString(raw.title),
    total_duration_seconds: asFiniteNumber(raw.total_duration_seconds) ?? 0,
    voice_performance: {
      performance_intent: asString(voiceRaw.performance_intent),
      pacing_profile: asString(voiceRaw.pacing_profile) || 'conversational',
      energy_curve: asString(voiceRaw.energy_curve),
      pause_policy: asString(voiceRaw.pause_policy),
      sample_section_id: asString(voiceRaw.sample_section_id),
      ...(provider_notes && Object.keys(provider_notes).length > 0 ? { provider_notes } : {}),
    },
    sections: sectionsRaw.map(createScriptSection),
    ...(isRecord(raw.metadata) ? { metadata: cloneJson(raw.metadata) } : {}),
  }
}

function createScriptSection(raw: Record<string, unknown>): ScriptSection {
  const cuesRaw = isRecord(raw.delivery_cues) ? raw.delivery_cues : {}
  const cues: ScriptDeliveryCues = {}
  const pace = asString(cuesRaw.pace)
  if (pace) cues.pace = pace
  const energy = asString(cuesRaw.energy)
  if (energy) cues.energy = energy
  const emphasis = asStringArray(cuesRaw.emphasis_words).map((item) => item.trim()).filter(Boolean)
  if (emphasis.length > 0) cues.emphasis_words = emphasis
  const pauseBefore = asFiniteNumber(cuesRaw.pause_before_seconds)
  if (pauseBefore !== null) cues.pause_before_seconds = pauseBefore
  const pauseAfter = asFiniteNumber(cuesRaw.pause_after_seconds)
  if (pauseAfter !== null) cues.pause_after_seconds = pauseAfter
  const deliveryNote = asString(cuesRaw.delivery_note)
  if (deliveryNote) cues.delivery_note = deliveryNote
  const providerText = asString(cuesRaw.provider_text)
  if (providerText) cues.provider_text = providerText

  const enhancementsRaw = Array.isArray(raw.enhancement_cues) ? raw.enhancement_cues.filter(isRecord) : []
  const enhancement_cues: ScriptEnhancementCue[] = enhancementsRaw.map((cue) => {
    const timestamp = asFiniteNumber(cue.timestamp_seconds)
    return {
      type: asString(cue.type) || 'overlay',
      description: asString(cue.description),
      ...(timestamp !== null ? { timestamp_seconds: timestamp } : {}),
    }
  })
  const guidesRaw = Array.isArray(raw.pronunciation_guides) ? raw.pronunciation_guides.filter(isRecord) : []
  const pronunciation_guides: ScriptPronunciationGuide[] = guidesRaw.map((guide) => ({
    word: asString(guide.word),
    phonetic: asString(guide.phonetic),
  }))
  const sourceRef = typeof raw.source_ref === 'string' ? raw.source_ref : undefined
  return {
    id: asString(raw.id),
    label: asString(raw.label),
    text: asString(raw.text),
    start_seconds: asFiniteNumber(raw.start_seconds) ?? 0,
    end_seconds: asFiniteNumber(raw.end_seconds) ?? 0,
    speaker_directions: asString(raw.speaker_directions),
    delivery_cues: cues,
    enhancement_cues,
    pronunciation_guides,
    ...(sourceRef !== undefined ? { source_ref: sourceRef } : {}),
  }
}

export function updateScriptFields(
  draft: ScriptDraft,
  patch: Partial<Pick<ScriptDraft, 'title' | 'total_duration_seconds' | 'version'>>,
): ScriptDraft {
  return { ...draft, ...patch, sections: draft.sections, voice_performance: draft.voice_performance }
}

export function updateScriptVoice(
  draft: ScriptDraft,
  patch: Partial<ScriptVoicePerformance>,
): ScriptDraft {
  return { ...draft, voice_performance: { ...draft.voice_performance, ...patch } }
}

export function updateScriptSection(
  draft: ScriptDraft,
  sectionIndex: number,
  patch: Partial<ScriptSection>,
): ScriptDraft {
  return {
    ...draft,
    sections: draft.sections.map((section, index) => (index === sectionIndex ? { ...section, ...patch } : section)),
  }
}

export function updateScriptDeliveryCues(
  draft: ScriptDraft,
  sectionIndex: number,
  patch: Partial<ScriptDeliveryCues>,
): ScriptDraft {
  return {
    ...draft,
    sections: draft.sections.map((section, index) => (
      index === sectionIndex
        ? { ...section, delivery_cues: { ...section.delivery_cues, ...patch } }
        : section
    )),
  }
}

export function setSectionEmphasisWords(draft: ScriptDraft, sectionIndex: number, text: string): ScriptDraft {
  const words = splitListInput(text)
  return updateScriptDeliveryCues(draft, sectionIndex, { emphasis_words: words.length > 0 ? words : undefined })
}

export function addEnhancementCue(draft: ScriptDraft, sectionIndex: number): ScriptDraft {
  return {
    ...draft,
    sections: draft.sections.map((section, index) => (
      index === sectionIndex
        ? { ...section, enhancement_cues: [...section.enhancement_cues, { type: 'overlay', description: '' }] }
        : section
    )),
  }
}

export function updateEnhancementCue(
  draft: ScriptDraft,
  sectionIndex: number,
  cueIndex: number,
  patch: Partial<ScriptEnhancementCue>,
): ScriptDraft {
  return {
    ...draft,
    sections: draft.sections.map((section, index) => (
      index === sectionIndex
        ? {
          ...section,
          enhancement_cues: section.enhancement_cues.map((cue, idx) => (idx === cueIndex ? { ...cue, ...patch } : cue)),
        }
        : section
    )),
  }
}

export function removeEnhancementCue(draft: ScriptDraft, sectionIndex: number, cueIndex: number): ScriptDraft {
  return {
    ...draft,
    sections: draft.sections.map((section, index) => (
      index === sectionIndex
        ? { ...section, enhancement_cues: section.enhancement_cues.filter((_, idx) => idx !== cueIndex) }
        : section
    )),
  }
}

export function addPronunciationGuide(
  draft: ScriptDraft,
  sectionIndex: number,
  guide: ScriptPronunciationGuide = { word: '', phonetic: '' },
): ScriptDraft {
  return {
    ...draft,
    sections: draft.sections.map((section, index) => (
      index === sectionIndex
        ? { ...section, pronunciation_guides: [...section.pronunciation_guides, { ...guide }] }
        : section
    )),
  }
}

export function updatePronunciationGuide(
  draft: ScriptDraft,
  sectionIndex: number,
  guideIndex: number,
  patch: Partial<ScriptPronunciationGuide>,
): ScriptDraft {
  return {
    ...draft,
    sections: draft.sections.map((section, index) => (
      index === sectionIndex
        ? {
          ...section,
          pronunciation_guides: section.pronunciation_guides.map((guide, idx) => (
            idx === guideIndex ? { ...guide, ...patch } : guide
          )),
        }
        : section
    )),
  }
}

export function removePronunciationGuide(draft: ScriptDraft, sectionIndex: number, guideIndex: number): ScriptDraft {
  return {
    ...draft,
    sections: draft.sections.map((section, index) => (
      index === sectionIndex
        ? { ...section, pronunciation_guides: section.pronunciation_guides.filter((_, idx) => idx !== guideIndex) }
        : section
    )),
  }
}

export function extractPronunciationTokens(text: string): string[] {
  const matches = text.match(/[0-9]+(?:\.[0-9]+)?%|[A-Z]{2,}/g) ?? []
  const out: string[] = []
  for (const match of matches) {
    if (!out.includes(match)) out.push(match)
  }
  return out
}

function fallbackPronunciation(token: string): string {
  if (token.endsWith('%')) {
    const numeric = token.slice(0, -1)
    return `百分之${numeric}`
  }
  return token.split('').join('-')
}

export function applyMissingPronunciationGuides(draft: ScriptDraft): { draft: ScriptDraft; added: string[] } {
  const added: string[] = []
  const sections = draft.sections.map((section) => {
    const existing = new Set(section.pronunciation_guides.map((guide) => guide.word.trim()).filter(Boolean))
    const guides = [...section.pronunciation_guides]
    for (const token of extractPronunciationTokens(section.text)) {
      if (existing.has(token)) continue
      guides.push({ word: token, phonetic: fallbackPronunciation(token) })
      existing.add(token)
      added.push(`${section.id || section.label || '段落'}:${token}`)
    }
    return { ...section, pronunciation_guides: guides }
  })
  return { draft: { ...draft, sections }, added }
}

export function detectArcRole(section: Pick<ScriptSection, 'id' | 'label'>): ArcRole | null {
  const label = section.label.toLowerCase()
  const id = section.id.toLowerCase()
  const raw = `${label} ${id}`
  if (/(^|[^a-z])hook([^a-z]|$)|钩子|开场|引子/.test(raw)) return 'hook'
  if (/climax|高潮|揭示|反转/.test(raw)) return 'climax'
  if (/landing|收尾|结尾|总结|落点/.test(raw)) return 'landing'
  if (/setup|背景|引入|设问/.test(raw)) return 'setup'
  if (/build|展开|要点|论证|主体|发展/.test(raw)) return 'build'
  return null
}

export function countConcreteCueFields(cues: ScriptDeliveryCues): number {
  let count = 0
  if (typeof cues.pace === 'string' && cues.pace.trim()) count += 1
  if (typeof cues.energy === 'string' && cues.energy.trim()) count += 1
  if (Array.isArray(cues.emphasis_words) && cues.emphasis_words.some((item) => item.trim())) count += 1
  if (typeof cues.pause_before_seconds === 'number' && Number.isFinite(cues.pause_before_seconds)) count += 1
  if (typeof cues.pause_after_seconds === 'number' && Number.isFinite(cues.pause_after_seconds)) count += 1
  if (typeof cues.delivery_note === 'string' && cues.delivery_note.trim()) count += 1
  if (typeof cues.provider_text === 'string' && cues.provider_text.trim()) count += 1
  return count
}

export function buildScriptPayload(draft: ScriptDraft): Record<string, unknown> {
  const voice = draft.voice_performance
  const voicePayload: Record<string, unknown> = {
    performance_intent: voice.performance_intent.trim(),
    pacing_profile: voice.pacing_profile,
    energy_curve: voice.energy_curve.trim(),
    pause_policy: voice.pause_policy.trim(),
    sample_section_id: voice.sample_section_id.trim(),
  }
  if (voice.provider_notes) {
    const entries = Object.entries(voice.provider_notes)
      .filter(([key, value]) => key.trim() && typeof value === 'string')
      .map(([key, value]) => [key.trim(), value.trim()] as const)
      .filter(([, value]) => value.length > 0)
    if (entries.length > 0) voicePayload.provider_notes = Object.fromEntries(entries)
  }
  const sections = draft.sections.map((section) => {
    const cues: Record<string, unknown> = {}
    if (section.delivery_cues.pace) cues.pace = section.delivery_cues.pace
    if (section.delivery_cues.energy?.trim()) cues.energy = section.delivery_cues.energy.trim()
    const emphasis = (section.delivery_cues.emphasis_words ?? []).map((item) => item.trim()).filter(Boolean)
    if (emphasis.length > 0) cues.emphasis_words = emphasis
    if (typeof section.delivery_cues.pause_before_seconds === 'number' && Number.isFinite(section.delivery_cues.pause_before_seconds)) {
      cues.pause_before_seconds = section.delivery_cues.pause_before_seconds
    }
    if (typeof section.delivery_cues.pause_after_seconds === 'number' && Number.isFinite(section.delivery_cues.pause_after_seconds)) {
      cues.pause_after_seconds = section.delivery_cues.pause_after_seconds
    }
    if (section.delivery_cues.delivery_note?.trim()) cues.delivery_note = section.delivery_cues.delivery_note.trim()
    if (section.delivery_cues.provider_text?.trim()) cues.provider_text = section.delivery_cues.provider_text.trim()
    const payload: Record<string, unknown> = {
      id: section.id.trim(),
      label: section.label.trim(),
      text: section.text.trim(),
      start_seconds: section.start_seconds,
      end_seconds: section.end_seconds,
      speaker_directions: section.speaker_directions.trim(),
      delivery_cues: cues,
      enhancement_cues: section.enhancement_cues.map((cue) => ({
        type: cue.type,
        description: cue.description.trim(),
        ...(typeof cue.timestamp_seconds === 'number' && Number.isFinite(cue.timestamp_seconds)
          ? { timestamp_seconds: cue.timestamp_seconds }
          : {}),
      })),
    }
    const guides = section.pronunciation_guides
      .filter((guide) => guide.word.trim() || guide.phonetic.trim())
      .map((guide) => ({ word: guide.word.trim(), phonetic: guide.phonetic.trim() }))
    if (guides.length > 0) payload.pronunciation_guides = guides
    if (section.source_ref?.trim()) payload.source_ref = section.source_ref.trim()
    return payload
  })
  return {
    version: draft.version || '1.0',
    title: draft.title.trim(),
    total_duration_seconds: draft.total_duration_seconds,
    voice_performance: voicePayload,
    sections,
    ...(draft.metadata ? { metadata: cloneJson(draft.metadata) } : {}),
  }
}

export interface ScriptValidationContext {
  targetDurationSeconds?: number | null
  authorizedUrls?: string[]
  dataPointUrls?: string[]
  citationContextLoaded?: boolean
}

export function validateScriptDraft(draft: ScriptDraft, context: ScriptValidationContext = {}): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []
  const push = (code: string, message: string, extra: Partial<StoryValidationIssue> = {}, severity: 'error' | 'warning' = 'error') => {
    issues.push({ code, message, severity, ...extra })
  }
  const sections = draft.sections
  if (!draft.title.trim()) push('script_title_missing', '剧本标题不能为空', { field: 'title' })
  if (sections.length < 3) {
    push('script_section_count', `剧本至少需要 3 个段落以覆盖完整叙事弧线（当前 ${sections.length} 段）`, { field: 'sections' })
  }
  const ids = new Set<string>()
  const roles: Array<ArcRole | null> = []
  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index]
    const label = section.id.trim() || `第 ${index + 1} 段`
    const id = section.id.trim()
    if (!id) push('script_section_id_missing', `第 ${index + 1} 段缺少 id`, { field: `sections[${index}].id`, sectionId: label })
    if (id && ids.has(id)) push('script_section_id_duplicate', `剧本段落 id 重复：${id}`, { field: `sections[${index}].id`, sectionId: id })
    if (id) ids.add(id)
    if (!section.label.trim()) push('script_section_label_missing', `段落 ${label} 缺少 label`, { field: `sections[${index}].label`, sectionId: label })
    if (section.text.trim().length < 4) {
      push('script_section_text_too_short', `段落 ${label} 旁白文本过短`, { field: `sections[${index}].text`, sectionId: label })
    }
    roles.push(detectArcRole(section))
    if (!section.speaker_directions.trim()) {
      push('script_speaker_directions_missing', `段落 ${label} 缺少 speaker_directions`, { field: `sections[${index}].speaker_directions`, sectionId: label })
    }
    if (countConcreteCueFields(section.delivery_cues) < 2) {
      push(
        'script_delivery_cues_insufficient',
        `段落 ${label} 的 delivery_cues 至少需要两个具体字段（节奏、能量、重读词、停顿或备注）`,
        { field: `sections[${index}].delivery_cues`, sectionId: label },
      )
    }
    if (section.enhancement_cues.length < 1) {
      push(
        'script_enhancement_cue_missing',
        `段落 ${label} 至少需要一个 enhancement_cues 镜头/视觉提示`,
        { field: `sections[${index}].enhancement_cues`, sectionId: label },
      )
    }
    section.enhancement_cues.forEach((cue, cueIndex) => {
      if (!cue.description.trim()) {
        push(
          'script_enhancement_cue_description_missing',
          `段落 ${label} 的镜头提示缺少描述`,
          { field: `sections[${index}].enhancement_cues[${cueIndex}].description`, sectionId: label },
        )
      }
      if (cue.timestamp_seconds !== undefined) {
        if (!Number.isFinite(cue.timestamp_seconds)) {
          push(
            'script_enhancement_timestamp_invalid',
            `段落 ${label} 的镜头提示时间戳不是有效数字`,
            { field: `sections[${index}].enhancement_cues[${cueIndex}].timestamp_seconds`, sectionId: label },
          )
        } else if (
          cue.timestamp_seconds < section.start_seconds - 0.01
          || cue.timestamp_seconds > section.end_seconds + 0.01
        ) {
          push(
            'script_enhancement_timestamp_invalid',
            `段落 ${label} 的镜头提示时间戳超出段落范围（${round3(section.start_seconds)}s–${round3(section.end_seconds)}s）`,
            { field: `sections[${index}].enhancement_cues[${cueIndex}].timestamp_seconds`, sectionId: label },
          )
        }
      }
    })
    const guideWords = new Set<string>()
    section.pronunciation_guides.forEach((guide, guideIndex) => {
      if (!guide.word.trim() || !guide.phonetic.trim()) {
        push(
          'script_pronunciation_guide_invalid',
          `段落 ${label} 的 pronunciation_guides 第 ${guideIndex + 1} 行缺少 word 或 phonetic`,
          { field: `sections[${index}].pronunciation_guides[${guideIndex}]`, sectionId: label },
        )
        return
      }
      guideWords.add(guide.word.trim())
    })
    for (const token of extractPronunciationTokens(section.text)) {
      if (!guideWords.has(token)) {
        push(
          'script_pronunciation_guide_missing',
          `段落 ${label} 缺少「${token}」的发音指南`,
          { field: `sections[${index}].pronunciation_guides`, sectionId: label },
        )
      }
    }
    const sourceRef = section.source_ref?.trim() ?? ''
    if (sourceRef) {
      const authorized = new Set(context.authorizedUrls ?? [])
      if (context.citationContextLoaded && authorized.size > 0 && !authorized.has(sourceRef)) {
        push(
          'script_source_ref_unauthorized',
          `段落 ${label} 的 source_ref 不在已授权研究简报来源中`,
          { field: `sections[${index}].source_ref`, sectionId: label },
        )
      }
    }
  }
  if (sections.length > 0) {
    if (roles[0] !== 'hook') {
      push('script_narrative_arc_hook', '剧本第一段必须是 hook 钩子（label 或 id 包含 hook/钩子/开场/引子）', { field: 'sections[0].label' })
    }
    if (roles[roles.length - 1] !== 'landing') {
      push('script_narrative_arc_landing', '剧本最后一段必须是 landing 收尾（label 或 id 包含 landing/收尾/结尾/总结/落点）', {
        field: `sections[${sections.length - 1}].label`,
      })
    }
    const middleRoles = roles.slice(1, -1).filter((role): role is ArcRole => role !== null)
    const distinctRoles = new Set(roles.filter((role): role is ArcRole => role !== null))
    if (distinctRoles.size < 3 || !middleRoles.some((role) => role === 'setup' || role === 'build' || role === 'climax')) {
      push('script_narrative_arc_middle', '剧本缺少 hook→setup/build/climax→landing 的完整叙事弧线', { field: 'sections' })
    }
  }
  const voice = draft.voice_performance
  const voiceFields: Array<[keyof ScriptVoicePerformance, string]> = [
    ['performance_intent', 'performance_intent'],
    ['pacing_profile', 'pacing_profile'],
    ['energy_curve', 'energy_curve'],
    ['pause_policy', 'pause_policy'],
    ['sample_section_id', 'sample_section_id'],
  ]
  for (const [key, field] of voiceFields) {
    const value = key === 'provider_notes' ? '' : String(voice[key] ?? '').trim()
    if (!value) {
      push('script_voice_performance_incomplete', `voice_performance.${field} 不能为空`, { field: `voice_performance.${field}` })
    }
  }
  if (voice.pacing_profile && !(SCRIPT_PACES as readonly string[]).includes(voice.pacing_profile)) {
    push('script_voice_pacing_invalid', `voice_performance.pacing_profile 不在允许的枚举值内：${voice.pacing_profile}`, {
      field: 'voice_performance.pacing_profile',
    })
  }
  if (voice.sample_section_id.trim() && !ids.has(voice.sample_section_id.trim())) {
    push('script_voice_sample_invalid', 'voice_performance.sample_section_id 必须指向存在的段落 id', {
      field: 'voice_performance.sample_section_id',
    })
  }
  const citedSections = sections.filter((section) => (section.source_ref?.trim() ?? '').length > 0)
  const minCited = Math.min(3, sections.length)
  const dataPointUrls = new Set(context.dataPointUrls ?? [])
  if (context.citationContextLoaded) {
    const dataPointCited = citedSections.filter((section) => dataPointUrls.has(section.source_ref?.trim() ?? ''))
    if (citedSections.length < minCited || dataPointCited.length < 2) {
      push(
        'script_citation_coverage',
        `剧本段落必须标注授权研究来源：至少 ${minCited} 段引用来源且至少 2 段引用真实数据点来源（当前 ${citedSections.length}/${minCited} 段引用，${dataPointCited.length} 条数据点引用）`,
        { field: 'sections.source_ref' },
      )
    }
  } else {
    if (citedSections.length < minCited) {
      push(
        'script_citation_coverage',
        `剧本段落必须标注授权研究来源：至少 ${minCited} 段引用来源（当前 ${citedSections.length} 段）`,
        { field: 'sections.source_ref' },
      )
    }
    push(
      'script_citation_context_missing',
      '未能读取研究简报来源列表，本地无法校验 source_ref 授权与数据点覆盖；Host 保存时仍会校验。',
      { field: 'sections.source_ref' },
      'warning',
    )
  }
  let previousEnd = 0
  let totalCues = 0
  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index]
    const label = section.id.trim() || `#${index + 1}`
    const start = section.start_seconds
    const end = section.end_seconds
    totalCues += section.enhancement_cues.length
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      push('script_timing_invalid', `段落 ${label} 的时间轴无效（end_seconds 必须大于 start_seconds）`, {
        sectionId: label,
        field: `sections[${index}].start_seconds`,
      })
    } else {
      if (index === 0 && Math.abs(start) > 0.01) {
        push('script_timing_start', '剧本必须从 0 秒开始', { sectionId: label, field: `sections[${index}].start_seconds` })
      }
      if (index > 0 && Math.abs(start - previousEnd) > 0.01) {
        push('script_timing_gap', `段落 ${label} 与上一段时间轴不连续`, { sectionId: label, field: `sections[${index}].start_seconds` })
      }
      previousEnd = end
    }
  }
  const total = draft.total_duration_seconds
  if (!Number.isFinite(total) || Math.abs(previousEnd - total) > 0.02) {
    push('script_timing_total', '剧本总时长与最后一段结束时间不一致', { field: 'total_duration_seconds' })
  }
  const target = asFiniteNumber(context.targetDurationSeconds)
  if (target !== null && target > 0 && Number.isFinite(total) && total > 0) {
    if (Math.abs(total - target) / target > 0.1 + 1e-9) {
      push(
        'script_duration_tolerance',
        `当前时间轴总时长 ${round3(total)}s 超出目标 ${round3(target)}s 的 ±10% 范围`,
        { field: 'total_duration_seconds' },
      )
    }
  }
  if (Number.isFinite(total) && total > 0) {
    const requiredCues = Math.max(1, Math.ceil(total / 10 - 1e-9))
    if (totalCues < requiredCues) {
      push(
        'script_enhancement_cue_density',
        `镜头提示密度不足：至少需要 ${requiredCues} 个 enhancement_cues（当前 ${totalCues} 个）`,
        { field: 'sections.enhancement_cues' },
      )
    }
  }
  return issues
}

export interface ResearchCitationContext {
  authorizedUrls: string[]
  dataPointUrls: string[]
  loaded: boolean
}

export function extractResearchCitationContext(brief: Record<string, unknown> | null): ResearchCitationContext {
  if (!brief) return { authorizedUrls: [], dataPointUrls: [], loaded: false }
  const authorized = new Set<string>()
  const dataPoints = new Set<string>()
  if (Array.isArray(brief.sources)) {
    for (const source of brief.sources) {
      if (isRecord(source) && typeof source.url === 'string' && source.url.trim()) authorized.add(source.url.trim())
    }
  }
  if (Array.isArray(brief.data_points)) {
    for (const point of brief.data_points) {
      if (isRecord(point) && typeof point.source_url === 'string' && point.source_url.trim()) {
        authorized.add(point.source_url.trim())
        dataPoints.add(point.source_url.trim())
      }
    }
  }
  return { authorizedUrls: [...authorized], dataPointUrls: [...dataPoints], loaded: true }
}

/* -------------------------------------------------------------- scene plan */

export const SCENE_TYPES = [
  'talking_head',
  'broll',
  'animation',
  'character_scene',
  'diagram',
  'text_card',
  'transition',
  'generated',
  'screen_recording',
] as const

export const SHOT_SIZES = [
  'extreme_wide',
  'wide',
  'medium_wide',
  'medium',
  'medium_close',
  'close_up',
  'extreme_close_up',
  'over_shoulder',
  'insert',
  'establishing',
] as const

export const CAMERA_MOVEMENTS = [
  'static',
  'pan_left',
  'pan_right',
  'tilt_up',
  'tilt_down',
  'dolly_in',
  'dolly_out',
  'tracking_left',
  'tracking_right',
  'crane_up',
  'crane_down',
  'handheld',
  'steadicam',
  'whip_pan',
  'orbital',
  'zoom_in',
  'zoom_out',
  'rack_focus',
] as const

export const LENS_OPTIONS = [14, 24, 35, 50, 85, 135, 200] as const

export const LIGHTING_KEYS = [
  'high_key',
  'low_key',
  'natural',
  'golden_hour',
  'blue_hour',
  'tungsten_warm',
  'neon',
  'silhouette',
  'rim_lit',
  'volumetric',
  'overcast_soft',
] as const

export const DEPTH_OF_FIELD = ['shallow', 'medium', 'deep'] as const
export const COLOR_TEMPERATURES = ['cool', 'neutral', 'warm', 'mixed'] as const

export const NARRATIVE_ROLES = [
  'establish_context',
  'introduce_subject',
  'build_tension',
  'deliver_payload',
  'transition',
  'emotional_beat',
  'evidence',
  'comparison',
  'resolution',
  'call_to_action',
] as const

export const ASSET_SOURCES = ['generate', 'source', 'provided', 'record'] as const

export const ASSET_SOURCE_LABELS: Record<string, string> = {
  generate: '生成 generate',
  source: '来源 source',
  provided: '提供 provided',
  record: '录制 record',
}

export const ASSET_TYPE_LABELS: Record<string, string> = {
  diagram: '图解 diagram',
  image: '图片 image',
  video: '视频 video',
  music: '音乐 music',
  motion_graphics: '动效图形 motion_graphics',
  title_card: '标题卡 title_card',
  character_reference: '角色参考 character_reference',
  screen_recording: '录屏 screen_recording',
}

export const ASSET_TOOL_ALLOWLIST: Record<string, string[]> = {
  diagram: ['diagram_gen', 'render_runtime'],
  image: ['image_selector'],
  video: ['video_selector'],
  music: ['music_gen'],
  motion_graphics: ['render_runtime'],
  title_card: ['render_runtime'],
  character_reference: ['render_runtime', 'image_selector'],
  screen_recording: ['code_snippet', 'video_selector'],
}

export const ASSET_TOOL_LABELS: Record<string, string> = {
  diagram_gen: '图解生成 diagram_gen',
  render_runtime: '渲染运行时 render_runtime',
  image_selector: '图片选择器 image_selector',
  video_selector: '视频选择器 video_selector',
  music_gen: '音乐生成 music_gen',
  code_snippet: '代码片段 code_snippet',
}

const DEFAULT_ASSET_DESCRIPTIONS: Record<string, string> = {
  diagram: '为镜头生成清晰的结构图解素材',
  image: '为镜头生成契合主题的静态图片素材',
  video: '为镜头生成短视频画面素材',
  music: '为镜头生成背景音乐',
  motion_graphics: '为镜头生成动效图形',
  title_card: '为镜头生成标题卡片',
  character_reference: '为角色镜头提供角色参考图',
  screen_recording: '为镜头生成录屏或代码演示素材',
}

export interface SceneRequiredAsset {
  type: string
  description: string
  source: string
  tool?: string
  provider?: string
}

export interface SceneCharacterAction {
  character_id: string
  emotion?: string
  action_sequence: string[]
  dialogue?: string
  target?: string
  notes?: string
}

export interface SceneShotLanguage {
  shot_size: string
  camera_movement: string
  lens_mm: number
  lighting_key: string
  depth_of_field: string
  color_temperature: string
}

export interface ScenePlanScene {
  id: string
  type: string
  description: string
  start_seconds: number
  end_seconds: number
  script_section_id: string
  framing: string
  movement: string
  transition_in: string
  transition_out: string
  overlay_notes: string
  shot_language: SceneShotLanguage
  shot_intent: string
  narrative_role: string
  information_role: string
  hero_moment: boolean
  character_actions: SceneCharacterAction[]
  texture_keywords: string[]
  required_assets: SceneRequiredAsset[]
}

export interface ScenePlanDraft {
  version: string
  style_playbook?: string
  scenes: ScenePlanScene[]
  metadata?: Record<string, unknown>
}

export function createScenePlanDraft(raw: Record<string, unknown>): ScenePlanDraft {
  const scenesRaw = Array.isArray(raw.scenes) ? raw.scenes.filter(isRecord) : []
  return {
    version: asString(raw.version) || '1.0',
    ...(typeof raw.style_playbook === 'string' ? { style_playbook: raw.style_playbook } : {}),
    scenes: scenesRaw.map(createScenePlanScene),
    ...(isRecord(raw.metadata) ? { metadata: cloneJson(raw.metadata) } : {}),
  }
}

function createScenePlanScene(raw: Record<string, unknown>): ScenePlanScene {
  const shotRaw = isRecord(raw.shot_language) ? raw.shot_language : {}
  const assetsRaw = Array.isArray(raw.required_assets) ? raw.required_assets.filter(isRecord) : []
  const actionsRaw = Array.isArray(raw.character_actions) ? raw.character_actions.filter(isRecord) : []
  return {
    id: asString(raw.id),
    type: asString(raw.type) || 'broll',
    description: asString(raw.description),
    start_seconds: asFiniteNumber(raw.start_seconds) ?? 0,
    end_seconds: asFiniteNumber(raw.end_seconds) ?? 0,
    script_section_id: asString(raw.script_section_id),
    framing: asString(raw.framing),
    movement: asString(raw.movement),
    transition_in: asString(raw.transition_in),
    transition_out: asString(raw.transition_out),
    overlay_notes: asString(raw.overlay_notes),
    shot_language: {
      shot_size: asString(shotRaw.shot_size) || 'medium',
      camera_movement: asString(shotRaw.camera_movement) || 'static',
      lens_mm: asFiniteNumber(shotRaw.lens_mm) ?? 35,
      lighting_key: asString(shotRaw.lighting_key) || 'natural',
      depth_of_field: asString(shotRaw.depth_of_field) || 'medium',
      color_temperature: asString(shotRaw.color_temperature) || 'neutral',
    },
    shot_intent: asString(raw.shot_intent),
    narrative_role: asString(raw.narrative_role) || 'establish_context',
    information_role: asString(raw.information_role),
    hero_moment: raw.hero_moment === true,
    character_actions: actionsRaw.map((action) => ({
      character_id: asString(action.character_id),
      ...(typeof action.emotion === 'string' ? { emotion: action.emotion } : {}),
      action_sequence: asStringArray(action.action_sequence),
      ...(typeof action.dialogue === 'string' ? { dialogue: action.dialogue } : {}),
      ...(typeof action.target === 'string' ? { target: action.target } : {}),
      ...(typeof action.notes === 'string' ? { notes: action.notes } : {}),
    })),
    texture_keywords: asStringArray(raw.texture_keywords),
    required_assets: assetsRaw.map((asset) => ({
      type: asString(asset.type),
      description: asString(asset.description),
      source: asString(asset.source) || 'generate',
      ...(typeof asset.tool === 'string' ? { tool: asset.tool } : {}),
      ...(typeof asset.provider === 'string' ? { provider: asset.provider } : {}),
    })),
  }
}

export function buildScenePlanPayload(draft: ScenePlanDraft): Record<string, unknown> {
  const scenes = draft.scenes.map((scene) => {
    const shot: Record<string, unknown> = {
      shot_size: scene.shot_language.shot_size,
      camera_movement: scene.shot_language.camera_movement,
      lens_mm: scene.shot_language.lens_mm,
      lighting_key: scene.shot_language.lighting_key,
      depth_of_field: scene.shot_language.depth_of_field,
      color_temperature: scene.shot_language.color_temperature,
    }
    const payload: Record<string, unknown> = {
      id: scene.id.trim(),
      type: scene.type,
      description: scene.description.trim(),
      start_seconds: scene.start_seconds,
      end_seconds: scene.end_seconds,
      script_section_id: scene.script_section_id.trim(),
      framing: scene.framing.trim(),
      movement: scene.movement.trim(),
      transition_in: scene.transition_in.trim(),
      transition_out: scene.transition_out.trim(),
      overlay_notes: scene.overlay_notes.trim(),
      shot_language: shot,
      shot_intent: scene.shot_intent.trim(),
      narrative_role: scene.narrative_role,
      information_role: scene.information_role.trim(),
      hero_moment: scene.hero_moment,
      texture_keywords: scene.texture_keywords.map((item) => item.trim()).filter(Boolean),
      required_assets: scene.required_assets.map((asset) => {
        const row: Record<string, unknown> = {
          type: asset.type.trim(),
          description: asset.description.trim(),
          source: asset.source,
        }
        if (asset.tool?.trim()) row.tool = asset.tool.trim()
        if (asset.provider?.trim()) row.provider = asset.provider.trim()
        return row
      }),
    }
    const actions = scene.character_actions
      .map((action) => {
        const row: Record<string, unknown> = {
          character_id: action.character_id.trim(),
          action_sequence: action.action_sequence.map((item) => item.trim()).filter(Boolean),
        }
        if (action.emotion?.trim()) row.emotion = action.emotion.trim()
        if (action.dialogue?.trim()) row.dialogue = action.dialogue.trim()
        if (action.target?.trim()) row.target = action.target.trim()
        if (action.notes?.trim()) row.notes = action.notes.trim()
        return row
      })
    if (actions.length > 0) payload.character_actions = actions
    return payload
  })
  return {
    version: draft.version || '1.0',
    ...(typeof draft.style_playbook === 'string' && draft.style_playbook.trim() ? { style_playbook: draft.style_playbook.trim() } : {}),
    scenes,
    ...(draft.metadata ? { metadata: cloneJson(draft.metadata) } : {}),
  }
}

export function updateScenePlanFields(draft: ScenePlanDraft, patch: { style_playbook?: string }): ScenePlanDraft {
  return { ...draft, ...patch }
}

export function updateScenePlanScene(draft: ScenePlanDraft, sceneIndex: number, patch: Partial<ScenePlanScene>): ScenePlanDraft {
  return {
    ...draft,
    scenes: draft.scenes.map((scene, index) => (index === sceneIndex ? { ...scene, ...patch } : scene)),
  }
}

export function updateSceneShotLanguage(
  draft: ScenePlanDraft,
  sceneIndex: number,
  patch: Partial<SceneShotLanguage>,
): ScenePlanDraft {
  return {
    ...draft,
    scenes: draft.scenes.map((scene, index) => (
      index === sceneIndex ? { ...scene, shot_language: { ...scene.shot_language, ...patch } } : scene
    )),
  }
}

export function updateSceneRequiredAsset(
  draft: ScenePlanDraft,
  sceneIndex: number,
  assetIndex: number,
  patch: Partial<SceneRequiredAsset>,
): ScenePlanDraft {
  return {
    ...draft,
    scenes: draft.scenes.map((scene, index) => (
      index === sceneIndex
        ? {
          ...scene,
          required_assets: scene.required_assets.map((asset, idx) => (idx === assetIndex ? { ...asset, ...patch } : asset)),
        }
        : scene
    )),
  }
}

export function getAvailableAssetProviders(metadata: Record<string, unknown> | null | undefined): Record<string, string> {
  const raw = metadata && isRecord(metadata.availableAssetProviders) ? metadata.availableAssetProviders : null
  if (!raw) return {}
  const out: Record<string, string> = {}
  for (const [tool, provider] of Object.entries(raw)) {
    if (typeof provider === 'string' && provider.trim()) out[tool] = provider.trim()
  }
  return out
}

export interface AssetToolChoice {
  tool: string
  label: string
  provider: string
  available: boolean
}

export interface AssetTypeOption {
  type: string
  label: string
  available: boolean
  tools: AssetToolChoice[]
}

export function getAssetTypeOptions(availableAssetProviders: Record<string, string>): AssetTypeOption[] {
  return Object.entries(ASSET_TOOL_ALLOWLIST).map(([type, tools]) => {
    const choices = tools.map((tool) => ({
      tool,
      label: ASSET_TOOL_LABELS[tool] ?? tool,
      provider: availableAssetProviders[tool] ?? '',
      available: Boolean(availableAssetProviders[tool]),
    }))
    return {
      type,
      label: ASSET_TYPE_LABELS[type] ?? type,
      available: choices.some((choice) => choice.available),
      tools: choices,
    }
  })
}

export function preferredToolForType(type: string, availableAssetProviders: Record<string, string>): string {
  const allowed = ASSET_TOOL_ALLOWLIST[type] ?? []
  return allowed.find((tool) => Boolean(availableAssetProviders[tool])) ?? allowed[0] ?? ''
}

export function buildAssetPreset(
  type: string,
  availableAssetProviders: Record<string, string>,
  currentDescription?: string,
): SceneRequiredAsset {
  const tool = preferredToolForType(type, availableAssetProviders)
  return {
    type,
    description: currentDescription?.trim() ? currentDescription : (DEFAULT_ASSET_DESCRIPTIONS[type] ?? '为镜头生成所需素材'),
    source: 'generate',
    ...(tool ? { tool } : {}),
    ...(tool && availableAssetProviders[tool] ? { provider: availableAssetProviders[tool] } : {}),
  }
}

export function replaceSceneRequiredAsset(
  draft: ScenePlanDraft,
  sceneIndex: number,
  assetIndex: number,
  type: string,
  availableAssetProviders: Record<string, string>,
): ScenePlanDraft {
  const current = draft.scenes[sceneIndex]?.required_assets[assetIndex]
  const preset = buildAssetPreset(type, availableAssetProviders, current?.description)
  return updateSceneRequiredAsset(draft, sceneIndex, assetIndex, {
    ...preset,
    provider: preset.provider ?? '',
    tool: preset.tool ?? '',
  })
}

export function addSceneRequiredAsset(
  draft: ScenePlanDraft,
  sceneIndex: number,
  type: string,
  availableAssetProviders: Record<string, string>,
): ScenePlanDraft {
  const preset = buildAssetPreset(type, availableAssetProviders)
  return {
    ...draft,
    scenes: draft.scenes.map((scene, index) => (
      index === sceneIndex ? { ...scene, required_assets: [...scene.required_assets, preset] } : scene
    )),
  }
}

export function removeSceneRequiredAsset(draft: ScenePlanDraft, sceneIndex: number, assetIndex: number): ScenePlanDraft {
  return {
    ...draft,
    scenes: draft.scenes.map((scene, index) => (
      index === sceneIndex
        ? { ...scene, required_assets: scene.required_assets.filter((_, idx) => idx !== assetIndex) }
        : scene
    )),
  }
}

export function updateSceneCharacterAction(
  draft: ScenePlanDraft,
  sceneIndex: number,
  actionIndex: number,
  patch: Partial<SceneCharacterAction>,
): ScenePlanDraft {
  return {
    ...draft,
    scenes: draft.scenes.map((scene, index) => (
      index === sceneIndex
        ? {
          ...scene,
          character_actions: scene.character_actions.map((action, idx) => (idx === actionIndex ? { ...action, ...patch } : action)),
        }
        : scene
    )),
  }
}

export function addSceneCharacterAction(
  draft: ScenePlanDraft,
  sceneIndex: number,
  characterId = '',
): ScenePlanDraft {
  return {
    ...draft,
    scenes: draft.scenes.map((scene, index) => (
      index === sceneIndex
        ? {
          ...scene,
          character_actions: [
            ...scene.character_actions,
            { character_id: characterId, emotion: '', action_sequence: [], dialogue: '', target: '', notes: '' },
          ],
        }
        : scene
    )),
  }
}

export function removeSceneCharacterAction(draft: ScenePlanDraft, sceneIndex: number, actionIndex: number): ScenePlanDraft {
  return {
    ...draft,
    scenes: draft.scenes.map((scene, index) => (
      index === sceneIndex
        ? { ...scene, character_actions: scene.character_actions.filter((_, idx) => idx !== actionIndex) }
        : scene
    )),
  }
}

export function updateSceneTextureKeywords(draft: ScenePlanDraft, sceneIndex: number, text: string): ScenePlanDraft {
  return updateScenePlanScene(draft, sceneIndex, { texture_keywords: splitListInput(text) })
}

export interface ScenePlanValidationContext {
  scriptSections: Array<{ id: string; start: number; end: number }>
  scriptTotalSeconds: number | null
  targetDurationSeconds: number | null
  availableAssetProviders: Record<string, string>
  characterReferences: Array<{ id: string; name?: string }>
}

export function extractScenePlanValidationContext(
  scenePlan: Record<string, unknown> | null,
  artifactMetadata: Record<string, unknown> | null,
  script: Record<string, unknown> | null,
  fallbackTargetDuration: number | null,
): ScenePlanValidationContext {
  const planMeta = scenePlan && isRecord(scenePlan.metadata) ? scenePlan.metadata : null
  const getMeta = (key: string): unknown => {
    if (planMeta && planMeta[key] !== undefined) return planMeta[key]
    if (artifactMetadata && artifactMetadata[key] !== undefined) return artifactMetadata[key]
    return undefined
  }
  const sectionsRaw = script && Array.isArray(script.sections) ? script.sections.filter(isRecord) : []
  const scriptSections = sectionsRaw.map((section) => ({
    id: asString(section.id).trim(),
    start: asFiniteNumber(section.start_seconds) ?? 0,
    end: Math.max(asFiniteNumber(section.start_seconds) ?? 0, asFiniteNumber(section.end_seconds) ?? 0),
  })).filter((section) => section.id.length > 0)
  const scriptTotalSeconds = script ? asFiniteNumber(script.total_duration_seconds) : null
  const metaTarget = asFiniteNumber(getMeta('targetDurationSeconds'))
  const providerMetaRaw = getMeta('availableAssetProviders')
  const availableAssetProviders: Record<string, string> = {}
  if (isRecord(providerMetaRaw)) {
    for (const [tool, provider] of Object.entries(providerMetaRaw)) {
      if (typeof provider === 'string' && provider.trim()) availableAssetProviders[tool] = provider.trim()
    }
  }
  const refsRaw = getMeta('characterReferences')
  const characterReferences = Array.isArray(refsRaw)
    ? refsRaw.filter(isRecord).map((ref) => ({
      id: asString(ref.id).trim(),
      ...(typeof ref.name === 'string' ? { name: ref.name } : {}),
    })).filter((ref) => ref.id.length > 0)
    : []
  return {
    scriptSections,
    scriptTotalSeconds,
    targetDurationSeconds: metaTarget ?? fallbackTargetDuration,
    availableAssetProviders,
    characterReferences,
  }
}

export function extractScenePlanProvidersFromSources(...sources: Array<Record<string, unknown> | null | undefined>): Record<string, string> {
  for (const source of sources) {
    if (!source) continue
    const found = getAvailableAssetProviders(source)
    if (Object.keys(found).length > 0) return found
  }
  return {}
}

export interface SceneVariationViolation {
  code: string
  message: string
}

function hasRunOf(values: string[], length: number): boolean {
  let run = 0
  let previous: string | null = null
  for (const value of values) {
    if (value === previous) run += 1
    else {
      previous = value
      run = 1
    }
    if (run >= length) return true
  }
  return false
}

export function evaluateSceneVariation(scenes: ScenePlanScene[]): SceneVariationViolation[] {
  const violations: SceneVariationViolation[] = []
  const n = scenes.length
  const types = scenes.map((scene) => scene.type)
  const distinctTypes = new Set(types.filter(Boolean))
  if (n > 0 && distinctTypes.size < 3) {
    violations.push({
      code: 'scene_type_variety_insufficient',
      message: `至少需要 3 种不同镜头类型，当前仅 ${distinctTypes.size} 种`,
    })
  }
  if (hasRunOf(types, 3)) {
    violations.push({ code: 'consecutive_same_type', message: '不能连续 3 个镜头使用相同 scene type' })
  }
  const shotSizes = scenes.map((scene) => scene.shot_language.shot_size)
  const counts: Record<string, number> = {}
  for (const size of shotSizes) counts[size] = (counts[size] ?? 0) + 1
  const maxSizeCount = Math.max(0, ...Object.values(counts))
  if (n >= 4 && maxSizeCount / n > 0.5) {
    violations.push({ code: 'shot_size_homogeneous', message: '超过 50% 镜头使用相同 shot_size' })
  }
  if (hasRunOf(shotSizes, 3)) {
    violations.push({ code: 'consecutive_same_shot_size', message: '不能连续 3 个镜头使用相同 shot_size' })
  }
  const staticCount = scenes.filter((scene) => !scene.shot_language.camera_movement || scene.shot_language.camera_movement === 'static').length
  if (n >= 4 && staticCount / n > 0.6) {
    violations.push({ code: 'movement_static_excess', message: '超过 60% 镜头为静态或未定义镜头运动' })
  }
  const lightings = scenes.map((scene) => scene.shot_language.lighting_key).filter(Boolean)
  if (n >= 4 && new Set(lightings).size <= 1) {
    violations.push({ code: 'lighting_variety_insufficient', message: '镜头灯光至少需要 2 种变化' })
  }
  const heroFlags = scenes.map((scene) => scene.hero_moment)
  if (n >= 4 && !heroFlags.some(Boolean)) {
    violations.push({ code: 'hero_moment_missing', message: '至少需要一个 hero_moment 镜头' })
  }
  for (let index = 0; index < n; index += 1) {
    if (!heroFlags[index]) continue
    const size = shotSizes[index]
    if ((index > 0 && shotSizes[index - 1] === size) || (index + 1 < n && shotSizes[index + 1] === size)) {
      violations.push({
        code: 'hero_shot_size_repeats_neighbor',
        message: `hero 镜头 ${scenes[index].id || index + 1} 的 shot_size 与相邻镜头重复`,
      })
    }
  }
  const genericPhrases = ['beautiful shot', 'nice view', 'great visual', 'interesting visual', 'nice shot', '好看的画面', '通用画面', '精彩画面']
  const genericCount = scenes.filter((scene) => {
    const desc = scene.description.toLowerCase()
    return genericPhrases.some((phrase) => desc.includes(phrase))
  }).length
  if (n >= 4 && genericCount / n >= 0.3) {
    violations.push({ code: 'generic_description_excess', message: '描述过于泛化的镜头占比达到 30%' })
  }
  const withTexture = scenes.filter((scene) => scene.texture_keywords.some((item) => item.trim().length > 0)).length
  if (n >= 4 && withTexture / n < 0.3) {
    violations.push({ code: 'texture_keywords_missing', message: '至少 30% 镜头需要 texture_keywords' })
  }
  const withIntent = scenes.filter((scene) => scene.shot_intent.trim().length > 0).length
  if (n >= 4 && withIntent / n < 0.5) {
    violations.push({ code: 'shot_intent_missing', message: '至少 50% 镜头需要明确 shot_intent' })
  }
  return violations
}

export function validateScenePlanDraft(
  draft: ScenePlanDraft,
  context: ScenePlanValidationContext,
): StoryValidationIssue[] {
  const issues: StoryValidationIssue[] = []
  const push = (code: string, message: string, extra: Partial<StoryValidationIssue> = {}, severity: 'error' | 'warning' = 'error') => {
    issues.push({ code, message, severity, ...extra })
  }
  const scenes = draft.scenes
  if (scenes.length < 3) {
    push('scene_plan_scene_count', `分镜计划至少需要 3 个镜头（当前 ${scenes.length} 个）`, { field: 'scenes' })
  }
  const sectionIds = new Set(context.scriptSections.map((section) => section.id))
  const sectionMap = new Map(context.scriptSections.map((section) => [section.id, section]))
  if (context.scriptSections.length === 0) {
    push('scene_plan_script_missing', '缺少已批准的剧本段落，无法校验分镜时间轴与引用', { field: 'scenes' })
  }
  const sceneIds = new Set<string>()
  const characterIds = new Set(context.characterReferences.map((ref) => ref.id))
  for (let index = 0; index < scenes.length; index += 1) {
    const scene = scenes[index]
    const id = scene.id.trim()
    const label = id || `#${index + 1}`
    if (!id) push('scene_plan_scene_id_missing', `第 ${index + 1} 个镜头缺少稳定 id`, { field: `scenes[${index}].id`, sceneId: label })
    if (id && sceneIds.has(id)) push('scene_plan_scene_id_duplicate', `镜头 id 重复：${id}`, { field: `scenes[${index}].id`, sceneId: id })
    if (id) sceneIds.add(id)
    if (!(SCENE_TYPES as readonly string[]).includes(scene.type)) {
      push('scene_plan_scene_type_invalid', `镜头 ${label} 的 scene type 不受支持：${scene.type || '空'}`, { field: `scenes[${index}].type`, sceneId: label })
    }
    if (scene.description.trim().length < 6) {
      push('scene_plan_description_short', `镜头 ${label} 的 description 过短（至少 6 个字符）`, { field: `scenes[${index}].description`, sceneId: label })
    }
    if (!scene.script_section_id.trim() || (context.scriptSections.length > 0 && !sectionIds.has(scene.script_section_id.trim()))) {
      push('scene_plan_script_section_missing', `镜头 ${label} 缺少有效的 script_section_id`, { field: `scenes[${index}].script_section_id`, sceneId: label })
    }
    const requiredFields: Array<[string, string]> = [
      ['framing', scene.framing],
      ['movement', scene.movement],
      ['transition_in', scene.transition_in],
      ['transition_out', scene.transition_out],
      ['overlay_notes', scene.overlay_notes],
      ['shot_intent', scene.shot_intent],
      ['information_role', scene.information_role],
      ['narrative_role', scene.narrative_role],
    ]
    for (const [field, value] of requiredFields) {
      if (!value.trim()) {
        push('scene_plan_field_missing', `镜头 ${label} 缺少 ${field}`, { field: `scenes[${index}].${field}`, sceneId: label })
      }
    }
    if (scene.narrative_role && !(NARRATIVE_ROLES as readonly string[]).includes(scene.narrative_role)) {
      push('scene_plan_narrative_role_invalid', `镜头 ${label} 的 narrative_role 不受支持：${scene.narrative_role}`, {
        field: `scenes[${index}].narrative_role`,
        sceneId: label,
      })
    }
    const shot = scene.shot_language
    if (!(SHOT_SIZES as readonly string[]).includes(shot.shot_size)) {
      push('scene_plan_shot_size_invalid', `镜头 ${label} 的 shot_language.shot_size 不受支持`, { field: `scenes[${index}].shot_language.shot_size`, sceneId: label })
    }
    if (!(CAMERA_MOVEMENTS as readonly string[]).includes(shot.camera_movement)) {
      push('scene_plan_camera_movement_invalid', `镜头 ${label} 的 shot_language.camera_movement 不受支持`, { field: `scenes[${index}].shot_language.camera_movement`, sceneId: label })
    }
    if (!(LIGHTING_KEYS as readonly string[]).includes(shot.lighting_key)) {
      push('scene_plan_lighting_invalid', `镜头 ${label} 的 shot_language.lighting_key 不受支持`, { field: `scenes[${index}].shot_language.lighting_key`, sceneId: label })
    }
    if (!(DEPTH_OF_FIELD as readonly string[]).includes(shot.depth_of_field)) {
      push('scene_plan_depth_invalid', `镜头 ${label} 的 shot_language.depth_of_field 不受支持`, { field: `scenes[${index}].shot_language.depth_of_field`, sceneId: label })
    }
    if (!(COLOR_TEMPERATURES as readonly string[]).includes(shot.color_temperature)) {
      push('scene_plan_color_temperature_invalid', `镜头 ${label} 的 shot_language.color_temperature 不受支持`, { field: `scenes[${index}].shot_language.color_temperature`, sceneId: label })
    }
    if (!Number.isFinite(shot.lens_mm) || !(LENS_OPTIONS as readonly number[]).includes(shot.lens_mm)) {
      push('scene_plan_lens_invalid', `镜头 ${label} 的 shot_language.lens_mm 必须是 ${LENS_OPTIONS.join('/')} 之一`, { field: `scenes[${index}].shot_language.lens_mm`, sceneId: label })
    }
    if (scene.texture_keywords.filter((item) => item.trim()).length === 0) {
      push('scene_plan_texture_keywords_missing', `镜头 ${label} 缺少 texture_keywords`, { field: `scenes[${index}].texture_keywords`, sceneId: label })
    }
    if (scene.required_assets.length === 0) {
      push('scene_plan_required_assets_missing', `镜头 ${label} 至少需要一个 required_assets 素材需求`, { field: `scenes[${index}].required_assets`, sceneId: label })
    }
    scene.required_assets.forEach((asset, assetIndex) => {
      const assetType = asset.type.trim()
      const allowedTools = ASSET_TOOL_ALLOWLIST[assetType]
      if (!assetType) {
        push('scene_plan_required_asset_type_missing', `镜头 ${label} 第 ${assetIndex + 1} 条素材需求缺少 type`, { field: `scenes[${index}].required_assets[${assetIndex}].type`, sceneId: label })
      } else if (!allowedTools) {
        push('scene_plan_asset_type_unknown', `镜头 ${label} 使用了未知素材类型 ${assetType}`, { field: `scenes[${index}].required_assets[${assetIndex}].type`, sceneId: label })
      }
      if (!asset.description.trim()) {
        push('scene_plan_required_asset_description_missing', `镜头 ${label} 第 ${assetIndex + 1} 条素材需求缺少 description`, { field: `scenes[${index}].required_assets[${assetIndex}].description`, sceneId: label })
      }
      if (!(ASSET_SOURCES as readonly string[]).includes(asset.source)) {
        push('scene_plan_asset_source_invalid', `镜头 ${label} 第 ${assetIndex + 1} 条素材需求的 source 不受支持：${asset.source || '空'}`, { field: `scenes[${index}].required_assets[${assetIndex}].source`, sceneId: label })
      }
      const tool = asset.tool?.trim() ?? ''
      const provider = asset.provider?.trim() ?? ''
      if (allowedTools && !tool) {
        push('scene_plan_asset_tool_missing', `镜头 ${label} 的素材需求 ${assetType} 未绑定可用工具`, { field: `scenes[${index}].required_assets[${assetIndex}].tool`, sceneId: label })
      } else if (allowedTools && tool && !allowedTools.includes(tool)) {
        push('scene_plan_asset_tool_not_allowed', `素材类型 ${assetType} 不允许使用工具 ${tool}`, { field: `scenes[${index}].required_assets[${assetIndex}].tool`, sceneId: label })
      } else if (tool) {
        const expected = context.availableAssetProviders[tool]
        if (!expected) {
          push('scene_plan_tool_unavailable', `镜头 ${label} 引用的工具 ${tool} 当前未配置或不可用`, { field: `scenes[${index}].required_assets[${assetIndex}].tool`, sceneId: label })
        } else if (!provider || provider !== expected) {
          push(
            'scene_plan_provider_mismatch',
            `镜头 ${label} 的素材需求 ${assetType} 绑定的 provider 与当前预检不一致（应为 ${expected}${provider ? `，当前 ${provider}` : ''}）`,
            { field: `scenes[${index}].required_assets[${assetIndex}].provider`, sceneId: label },
          )
        }
      }
    })
    const isCharacterScene = scene.type === 'character_scene' || scene.type === 'talking_head'
    if (isCharacterScene && scene.character_actions.length === 0) {
      push('scene_plan_character_actions_missing', `角色镜头 ${label} 必须提供 character_actions`, { field: `scenes[${index}].character_actions`, sceneId: label })
    }
    if (!isCharacterScene && scene.character_actions.length > 0) {
      push('scene_plan_character_actions_forbidden', `非角色镜头 ${label} 不允许声明 character_actions`, { field: `scenes[${index}].character_actions`, sceneId: label })
    }
    if (isCharacterScene && !scene.required_assets.some((asset) => asset.type.trim() === 'character_reference')) {
      push('scene_plan_character_reference_asset_missing', `角色镜头 ${label} 必须声明 character_reference 素材需求`, { field: `scenes[${index}].required_assets`, sceneId: label })
    }
    scene.character_actions.forEach((action, actionIndex) => {
      const characterId = action.character_id.trim()
      if (!characterId) {
        push('scene_plan_character_id_missing', `镜头 ${label} 的 character_actions 缺少 character_id`, { field: `scenes[${index}].character_actions[${actionIndex}].character_id`, sceneId: label })
      } else if (!characterIds.has(characterId)) {
        push('scene_plan_character_reference_unknown', `镜头 ${label} 引用了未配置的角色参考 ${characterId}`, { field: `scenes[${index}].character_actions[${actionIndex}].character_id`, sceneId: label })
      }
      if (action.action_sequence.filter((item) => item.trim()).length === 0) {
        push('scene_plan_action_sequence_missing', `镜头 ${label} 的 character_actions 缺少 action_sequence`, { field: `scenes[${index}].character_actions[${actionIndex}].action_sequence`, sceneId: label })
      }
    })
  }
  let previousEnd = 0
  const covered = new Set<string>()
  for (let index = 0; index < scenes.length; index += 1) {
    const scene = scenes[index]
    const label = scene.id.trim() || `#${index + 1}`
    const start = scene.start_seconds
    const end = scene.end_seconds
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      push('scene_plan_timeline_invalid', `镜头 ${label} 的时间轴无效（end_seconds 必须大于 start_seconds）`, {
        sceneId: label,
        field: `scenes[${index}].start_seconds`,
      })
    } else {
      if (index === 0 && Math.abs(start) > 0.01) {
        push('scene_plan_timeline_start', '分镜计划必须从 0 秒开始', { sceneId: label, field: `scenes[${index}].start_seconds` })
      }
      if (index > 0 && Math.abs(start - previousEnd) > 0.01) {
        push('scene_plan_timeline_gap', `镜头 ${label} 与上一镜头之间存在空档或重叠`, { sceneId: label, field: `scenes[${index}].start_seconds` })
      }
      const sectionId = scene.script_section_id.trim()
      const bounds = sectionMap.get(sectionId)
      if (bounds) {
        if (start < bounds.start - 0.011 || end > bounds.end + 0.011) {
          push(
            'scene_plan_timeline_out_of_bounds',
            `镜头 ${label} 超出所属剧本段落 ${sectionId} 的时间范围（${round3(bounds.start)}s–${round3(bounds.end)}s）`,
            { sceneId: label, field: `scenes[${index}].start_seconds` },
          )
        }
        covered.add(sectionId)
      }
      previousEnd = end
    }
  }
  if (context.scriptTotalSeconds !== null && Number.isFinite(context.scriptTotalSeconds)) {
    if (Math.abs(previousEnd - context.scriptTotalSeconds) > 0.02) {
      push(
        'scene_plan_timeline_total',
        `分镜计划总时长 ${round3(previousEnd)}s 必须与已批准剧本总时长 ${round3(context.scriptTotalSeconds)}s 一致`,
        { field: 'scenes.end_seconds' },
      )
    }
  }
  for (const section of context.scriptSections) {
    if (!covered.has(section.id) && scenes.some((scene) => scene.script_section_id.trim() && scene.start_seconds < scene.end_seconds)) {
      push('scene_plan_section_uncovered', `剧本段落 ${section.id} 没有被任何镜头覆盖`, { field: 'scenes.script_section_id' })
    }
  }
  const target = context.targetDurationSeconds
  if (target !== null && target > 0 && Number.isFinite(context.scriptTotalSeconds) && context.scriptTotalSeconds !== null) {
    if (Math.abs(context.scriptTotalSeconds - target) / target > 0.1 + 1e-9) {
      push(
        'scene_plan_duration_tolerance',
        `分镜计划总时长 ${round3(context.scriptTotalSeconds)}s 与目标 ${round3(target)}s 偏差超过 ±10%`,
        { field: 'scenes' },
      )
    }
  }
  for (const violation of evaluateSceneVariation(scenes)) {
    push(`scene_plan_variation:${violation.code}`, `分镜视觉多样性不足：${violation.message}`, { field: 'scenes' })
  }
  return issues
}

/* ---------------------------------------------------------------- assets */

export interface ManifestAssetView {
  id: string
  type: string
  path: string
  sceneId: string | null
  sourceTool: string
  provider: string
  subtype: string | null
  model: string | null
  durationSeconds: number | null
  resolution: string | null
  format: string
  costUsd: number
  generationSummary: string
  promptPreview: string
  voiceSourceSectionId: string | null
  sampleApproved: boolean | null
  samplePath: string | null
}

export interface ManifestDeferredView {
  sceneId: string
  type: string
  description: string
  tool: string
  provider: string
  source: string
  reason: string
}

export interface ManifestSampleView {
  label: string
  assetId: string | null
  path: string | null
  status: string
}

export interface ManifestRegenerationView {
  sceneId: string
  previousArtifactId: string | null
  previousArtifactRevision: number | null
  regeneratedAssetIds: string[]
  preservedAssetIds: string[]
  replacedAssetIds: string[]
}

export interface AssetManifestView {
  manifest: Record<string, unknown> | null
  assets: ManifestAssetView[]
  deferredAssets: ManifestDeferredView[]
  sceneGroups: Array<{ sceneId: string; assets: ManifestAssetView[] }>
  unassignedAssets: ManifestAssetView[]
  samples: ManifestSampleView[]
  regeneration: ManifestRegenerationView | null
  totalCostUsd: number
  cachedHits: number | null
  generatedCount: number | null
  totalTasks: number | null
  cachedAssetIds: string[]
  generatedAssetIds: string[]
  deferredCount: number
}

export function viewAssetManifest(raw: Record<string, unknown> | null): AssetManifestView {
  const manifest = raw && !Array.isArray(raw) ? raw : null
  const meta = manifest && isRecord(manifest.metadata) ? manifest.metadata : {}
  const assetsRaw = manifest && Array.isArray(manifest.assets) ? manifest.assets.filter(isRecord) : []
  const assets: ManifestAssetView[] = assetsRaw.map((asset) => {
    const vp = isRecord(asset.voice_performance) ? asset.voice_performance : null
    const prompt = asString(asset.prompt)
    return {
      id: asString(asset.id),
      type: asString(asset.type),
      path: asString(asset.path),
      sceneId: typeof asset.scene_id === 'string' && asset.scene_id.trim() ? asset.scene_id.trim() : null,
      sourceTool: asString(asset.source_tool),
      provider: asString(asset.provider),
      subtype: typeof asset.subtype === 'string' ? asset.subtype : null,
      model: typeof asset.model === 'string' ? asset.model : null,
      durationSeconds: asFiniteNumber(asset.duration_seconds),
      resolution: typeof asset.resolution === 'string' ? asset.resolution : null,
      format: asString(asset.format),
      costUsd: asFiniteNumber(asset.cost_usd) ?? 0,
      generationSummary: asString(asset.generation_summary),
      promptPreview: redactSensitiveText(prompt.length > 140 ? `${prompt.slice(0, 140)}…` : prompt),
      voiceSourceSectionId: vp ? (typeof vp.source_section_id === 'string' ? vp.source_section_id : null) : null,
      sampleApproved: vp && typeof vp.sample_approved === 'boolean' ? vp.sample_approved : null,
      samplePath: vp && typeof vp.sample_path === 'string' && vp.sample_path.trim() ? vp.sample_path : null,
    }
  })
  const deferredRaw = Array.isArray(meta.deferredAssets) ? meta.deferredAssets.filter(isRecord) : []
  const deferredAssets: ManifestDeferredView[] = deferredRaw.map((item) => ({
    sceneId: asString(item.scene_id),
    type: asString(item.type),
    description: asString(item.description),
    tool: asString(item.tool),
    provider: asString(item.provider),
    source: asString(item.source),
    reason: asString(item.reason),
  }))
  const groupMap = new Map<string, ManifestAssetView[]>()
  const unassignedAssets: ManifestAssetView[] = []
  for (const asset of assets) {
    if (asset.sceneId) {
      const list = groupMap.get(asset.sceneId) ?? []
      list.push(asset)
      groupMap.set(asset.sceneId, list)
    } else {
      unassignedAssets.push(asset)
    }
  }
  const sceneGroups = [...groupMap.entries()].map(([sceneId, list]) => ({ sceneId, assets: list }))
  const samplesRaw = meta.samples
  const samples: ManifestSampleView[] = []
  if (isRecord(samplesRaw)) {
    for (const [key, value] of Object.entries(samplesRaw)) {
      if (!isRecord(value)) continue
      samples.push({
        label: key === 'narration' ? '旁白试听样片' : key === 'visual' ? '画面样片' : key,
        assetId: typeof value.assetId === 'string' ? value.assetId : null,
        path: typeof value.path === 'string' ? value.path : null,
        status: typeof value.status === 'string' ? value.status : 'unknown',
      })
    }
  }
  const regenRaw = isRecord(meta.regeneration) ? meta.regeneration : null
  const regeneration: ManifestRegenerationView | null = regenRaw
    ? {
      sceneId: asString(regenRaw.sceneId),
      previousArtifactId: typeof regenRaw.previousArtifactId === 'string' ? regenRaw.previousArtifactId : null,
      previousArtifactRevision: asFiniteNumber(regenRaw.previousArtifactRevision),
      regeneratedAssetIds: asStringArray(regenRaw.regeneratedAssetIds),
      preservedAssetIds: asStringArray(regenRaw.preservedAssetIds),
      replacedAssetIds: asStringArray(regenRaw.replacedAssetIds),
    }
    : null
  return {
    manifest,
    assets,
    deferredAssets,
    sceneGroups,
    unassignedAssets,
    samples,
    regeneration,
    totalCostUsd: asFiniteNumber(manifest?.total_cost_usd) ?? asFiniteNumber(meta.totalCostUsd) ?? assets.reduce((sum, item) => sum + item.costUsd, 0),
    cachedHits: asFiniteNumber(meta.cachedHits),
    generatedCount: asFiniteNumber(meta.generatedCount),
    totalTasks: asFiniteNumber(meta.totalTasks),
    cachedAssetIds: asStringArray(meta.cachedAssetIds),
    generatedAssetIds: asStringArray(meta.generatedAssetIds),
    deferredCount: deferredAssets.length,
  }
}

export function assetsForScene(manifest: AssetManifestView, sceneId: string): ManifestAssetView[] {
  return manifest.assets.filter((asset) => asset.sceneId === sceneId)
}

export function deferredAssetsForScene(manifest: AssetManifestView, sceneId: string): ManifestDeferredView[] {
  return manifest.deferredAssets.filter((asset) => asset.sceneId === sceneId)
}

/* ------------------------------------------------------------- dependencies */

export interface StageDependencyInfo {
  stage: StoryStageKey
  label: string
  artifactType: string
  latestArtifact: OpenMontageArtifactRecord | null
  latestApprovedArtifact: OpenMontageArtifactRecord | null
  approvalStatus: ArtifactApprovalStatus
  approvalLabel: string
  approvalTone: 'success' | 'warning' | 'danger'
  approved: boolean
  stale: boolean
  staleReasons: string[]
}

export interface StoryDependencyScope {
  script: StageDependencyInfo
  scenePlan: StageDependencyInfo
  assets: StageDependencyInfo
}

export function latestArtifactForStage(snapshot: OpenMontageSnapshot | null | undefined, stage: StoryStageKey): OpenMontageArtifactRecord | null {
  if (!snapshot) return null
  const type = artifactTypeForStage(stage)
  const matches = snapshot.artifacts.filter((artifact) => artifact.type === type)
  if (matches.length === 0) return null
  return [...matches].sort((a, b) => {
    if (b.artifactRevision !== a.artifactRevision) return b.artifactRevision - a.artifactRevision
    return b.createdAt.localeCompare(a.createdAt)
  })[0]
}

export function artifactApprovalStatus(artifact: OpenMontageArtifactRecord | null | undefined): ArtifactApprovalStatus {
  if (!artifact) return 'pending'
  const meta = artifact.metadata ?? {}
  const status = meta.approvalStatus
  if (status === 'approved' || status === 'rejected' || status === 'pending') return status
  return 'pending'
}

export function artifactApprovalLabel(artifact: OpenMontageArtifactRecord | null | undefined): string {
  if (!artifact) return '尚未生成'
  return approvalStatusLabel(artifactApprovalStatus(artifact))
}

export function listStageVersions(snapshot: OpenMontageSnapshot, stage: StoryStageKey): OpenMontageArtifactRecord[] {
  const type = artifactTypeForStage(stage)
  return snapshot.artifacts
    .filter((artifact) => artifact.type === type)
    .sort((a, b) => {
      if (b.artifactRevision !== a.artifactRevision) return b.artifactRevision - a.artifactRevision
      return b.createdAt.localeCompare(a.createdAt)
    })
}

function buildApprovalInfo(
  snapshot: OpenMontageSnapshot,
  stage: StoryStageKey,
): Pick<StageDependencyInfo, 'latestArtifact' | 'latestApprovedArtifact' | 'approvalStatus' | 'approvalLabel' | 'approvalTone' | 'approved'> {
  const versions = listStageVersions(snapshot, stage)
  const latestArtifact = versions[0] ?? null
  const latestApprovedArtifact = versions.find((artifact) => artifactApprovalStatus(artifact) === 'approved') ?? null
  const approvalStatus = artifactApprovalStatus(latestArtifact)
  return {
    latestArtifact,
    latestApprovedArtifact,
    approvalStatus,
    approvalLabel: artifactApprovalLabel(latestArtifact),
    approvalTone: approvalStatusTone(approvalStatus),
    approved: approvalStatus === 'approved',
  }
}

export function buildStoryDependencyScope(snapshot: OpenMontageSnapshot): StoryDependencyScope {
  const scriptInfo = {
    stage: 'script' as const,
    label: storyStageLabel('script'),
    artifactType: artifactTypeForStage('script'),
    ...buildApprovalInfo(snapshot, 'script'),
    stale: false,
    staleReasons: [] as string[],
  }
  const scriptLatest = scriptInfo.latestArtifact
  const scriptApproved = scriptInfo.approved && scriptLatest !== null
  const scriptReasons: string[] = []

  const scenePlanBase = {
    stage: 'scene_plan' as const,
    label: storyStageLabel('scene_plan'),
    artifactType: artifactTypeForStage('scene_plan'),
    ...buildApprovalInfo(snapshot, 'scene_plan'),
  }
  const sceneReasons: string[] = []
  if (scenePlanBase.latestArtifact) {
    if (!scriptLatest) {
      sceneReasons.push('缺少剧本产物，分镜计划无法关联上游剧本')
    } else if (!scriptApproved) {
      sceneReasons.push(`最新剧本 r${scriptLatest.artifactRevision} 尚未批准（${scriptInfo.approvalLabel}），分镜计划需基于已批准剧本重新生成`)
    } else {
      const refId = asString(scenePlanBase.latestArtifact.metadata?.scriptArtifactId)
      const refSha = asString(scenePlanBase.latestArtifact.metadata?.scriptArtifactSha256)
      const refRevision = asFiniteNumber(scenePlanBase.latestArtifact.metadata?.scriptArtifactRevision)
      if ((refId && refId !== scriptLatest.id) || (refSha && refSha !== scriptLatest.sha256) || (refRevision !== null && refRevision !== scriptLatest.artifactRevision)) {
        sceneReasons.push(`剧本已更新至 r${scriptLatest.artifactRevision}，当前分镜计划仍基于旧剧本 r${refRevision ?? '未知'}`)
      }
    }
  }
  const scenePlan = {
    ...scenePlanBase,
    stale: sceneReasons.length > 0,
    staleReasons: sceneReasons,
  }

  const assetBase = {
    stage: 'assets' as const,
    label: storyStageLabel('assets'),
    artifactType: artifactTypeForStage('assets'),
    ...buildApprovalInfo(snapshot, 'assets'),
  }
  const assetReasons: string[] = []
  const sceneLatest = scenePlan.latestArtifact
  if (assetBase.latestArtifact) {
    if (!sceneLatest) {
      assetReasons.push('缺少分镜计划产物，素材清单无法关联上游分镜')
    } else if (!scenePlan.approved) {
      assetReasons.push(`最新分镜计划 r${sceneLatest.artifactRevision} 尚未批准（${scenePlan.approvalLabel}），素材清单需基于已批准分镜重新生成`)
    } else {
      const refId = asString(assetBase.latestArtifact.metadata?.scenePlanArtifactId)
      const refSha = asString(assetBase.latestArtifact.metadata?.scenePlanArtifactSha256)
      const refRevision = asFiniteNumber(assetBase.latestArtifact.metadata?.scenePlanArtifactRevision)
      if ((refId && refId !== sceneLatest.id) || (refSha && refSha !== sceneLatest.sha256) || (refRevision !== null && refRevision !== sceneLatest.artifactRevision)) {
        assetReasons.push(`分镜计划已更新至 r${sceneLatest.artifactRevision}，当前素材清单仍基于旧分镜 r${refRevision ?? '未知'}`)
      }
    }
    if (scenePlan.stale) {
      assetReasons.push('上游分镜计划已失效，素材清单需要基于最新已批准分镜重新生成')
    }
    if (scriptLatest && scriptApproved) {
      const refId = asString(assetBase.latestArtifact.metadata?.scriptArtifactId)
      const refSha = asString(assetBase.latestArtifact.metadata?.scriptArtifactSha256)
      if ((refId && refId !== scriptLatest.id) || (refSha && refSha !== scriptLatest.sha256)) {
        assetReasons.push(`剧本已更新至 r${scriptLatest.artifactRevision}，素材清单仍引用旧剧本`)
      }
    }
    const planProviders = extractScenePlanProvidersFromSources(
      scenePlan.latestArtifact?.metadata as Record<string, unknown> | undefined,
      isRecord(assetBase.latestArtifact.metadata?.availableAssetProviders) ? { availableAssetProviders: assetBase.latestArtifact.metadata.availableAssetProviders } : null,
    )
    const assetProviders = getAvailableAssetProviders(assetBase.latestArtifact.metadata)
    if (Object.keys(planProviders).length > 0 && Object.keys(assetProviders).length > 0 && stableJson(planProviders) !== stableJson(assetProviders)) {
      assetReasons.push('可用素材工具或供应商已变化，需要重新预检后生成素材清单')
    }
  }
  const assets = {
    ...assetBase,
    stale: assetReasons.length > 0,
    staleReasons: assetReasons,
  }
  return { script: scriptInfo, scenePlan, assets }
}

export interface StoryInvalidationItem {
  stage: StoryStageKey
  label: string
  tone: 'neutral' | 'warning' | 'danger'
  stale: boolean
  messages: string[]
}

export function buildInvalidationScope(
  scope: StoryDependencyScope,
  dirty: { script: boolean; scenePlan: boolean },
): StoryInvalidationItem[] {
  const items: StoryInvalidationItem[] = []
  {
    const messages: string[] = []
    if (dirty.script) {
      messages.push('保存剧本会生成新的待审批修订：现有剧本批准失效，且分镜计划与素材清单都将基于旧剧本失效。')
    } else if (!scope.script.latestArtifact) {
      messages.push('尚未生成剧本；生成并批准后才能进入分镜阶段。')
    } else if (scope.script.approvalStatus === 'pending') {
      messages.push('当前剧本修订待审批；批准后才能生成或更新分镜计划。')
    } else if (scope.script.approvalStatus === 'rejected') {
      messages.push('当前剧本已被驳回；请修改后保存新的修订并重新审批。')
    }
    if (messages.length > 0) {
      items.push({
        stage: 'script',
        label: storyStageLabel('script'),
        tone: dirty.script ? 'warning' : scope.script.approvalStatus === 'rejected' ? 'danger' : 'warning',
        stale: false,
        messages,
      })
    }
  }
  {
    const messages: string[] = []
    if (scope.scenePlan.stale) messages.push(...scope.scenePlan.staleReasons)
    if (dirty.scenePlan) {
      messages.push('保存分镜计划会生成新的待审批修订：现有分镜批准失效，素材清单将基于旧分镜失效。')
    } else if (dirty.script && scope.assets.latestArtifact) {
      messages.push('剧本保存后，当前分镜计划与素材清单的批准都将失效。')
    }
    if (messages.length > 0) {
      items.push({
        stage: 'scene_plan',
        label: storyStageLabel('scene_plan'),
        tone: dirty.scenePlan || scope.scenePlan.stale ? 'warning' : 'warning',
        stale: scope.scenePlan.stale,
        messages,
      })
    }
  }
  {
    const messages: string[] = []
    if (scope.assets.stale) messages.push(...scope.assets.staleReasons)
    if ((dirty.script || dirty.scenePlan) && scope.assets.latestArtifact && !scope.assets.stale) {
      messages.push('上游内容保存后，当前素材清单及其批准将失效，需要重新生成素材清单。')
    }
    if (messages.length > 0) {
      items.push({
        stage: 'assets',
        label: storyStageLabel('assets'),
        tone: 'warning',
        stale: scope.assets.stale,
        messages,
      })
    }
  }
  return items
}

export function getMutationBlockReason(snapshot: OpenMontageSnapshot, stage: StoryStageKey): string | null {
  const project = snapshot.project
  const label = storyStageLabel(stage)
  if (project.archivedAt) return `项目已归档，不能修改${label}`
  if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
    return `项目状态「${projectStatusText(project.status)}」不能修改${label}`
  }
  if (project.status === 'queued' && snapshot.activeRun) {
    return `项目存在活跃运行，暂不能修改${label}`
  }
  const stageRecord = snapshot.stages
    .filter((item) => item.stageKey === stage)
    .sort((a, b) => b.stageRevision - a.stageRevision)[0]
  if (stageRecord && ['queued', 'running'].includes(stageRecord.status)) {
    return `${label}阶段仍在执行，暂不能重新生成`
  }
  return null
}

export function getStageApproveBlockReason(
  snapshot: OpenMontageSnapshot,
  stage: StoryStageKey,
  scope?: StoryDependencyScope,
): string | null {
  const project = snapshot.project
  if (project.archivedAt) return '项目已归档，不能审批'
  const label = storyStageLabel(stage)
  const latest = latestArtifactForStage(snapshot, stage)
  if (!latest) return `尚未生成${label}，无法审批`
  const status = artifactApprovalStatus(latest)
  if (status === 'approved') return `${label}已批准，不能重复审批`
  if (status === 'rejected') return `${label}已被驳回，请先生成或修改新的修订`
  const stageRecord = snapshot.stages.find((item) => item.stageKey === stage)
  if (stageRecord && stageRecord.status === 'rejected') return `${label}已被驳回，请先生成或修改新的修订`
  if (project.status !== 'awaiting_approval') {
    return `项目状态「${projectStatusText(project.status)}」不允许审批，请先生成或修改${label}进入待审批状态`
  }
  if (project.currentStage && project.currentStage !== stage && !['script', 'scene_plan', 'assets'].includes(project.currentStage)) {
    return `当前阶段不是${label}审批阶段`
  }
  const dependency = stage === 'scene_plan' ? scope?.scenePlan : stage === 'assets' ? scope?.assets : undefined
  if (dependency?.stale) return dependency.staleReasons[0] ?? `${label}上游依赖已变化，请重新生成`
  return null
}

/* -------------------------------------------------------------- versioning */

export interface VersionDiffEntry {
  key: string
  label: string
  kind: 'added' | 'removed' | 'changed'
  detail: string
}

export interface VersionDetailBlock {
  title: string
  facts: Array<{ label: string; value: string }>
  lines: string[]
}

function diffStringField(
  out: VersionDiffEntry[],
  base: Record<string, unknown>,
  latest: Record<string, unknown>,
  key: string,
  label: string,
) {
  const a = JSON.stringify(base[key] ?? null)
  const b = JSON.stringify(latest[key] ?? null)
  if (a === b) return
  out.push({ key, label, kind: 'changed', detail: `${redactSensitiveText(String(base[key] ?? '空'))} → ${redactSensitiveText(String(latest[key] ?? '空'))}` })
}

export function diffScriptVersions(olderRaw: Record<string, unknown>, newerRaw: Record<string, unknown>): VersionDiffEntry[] {
  const older = createScriptDraft(olderRaw)
  const newer = createScriptDraft(newerRaw)
  const out: VersionDiffEntry[] = []
  if (older.title !== newer.title) out.push({ key: 'title', label: '标题', kind: 'changed', detail: `「${older.title}」→「${newer.title}」` })
  if (older.total_duration_seconds !== newer.total_duration_seconds) {
    out.push({ key: 'total_duration_seconds', label: '总时长', kind: 'changed', detail: `${round3(older.total_duration_seconds)}s → ${round3(newer.total_duration_seconds)}s` })
  }
  const voiceKeys: Array<keyof ScriptVoicePerformance> = ['performance_intent', 'pacing_profile', 'energy_curve', 'pause_policy', 'sample_section_id']
  for (const key of voiceKeys) {
    if (older.voice_performance[key] !== newer.voice_performance[key]) {
      out.push({
        key: `voice_performance.${key}`,
        label: `配音表演 ${key}`,
        kind: 'changed',
        detail: `「${older.voice_performance[key]}」→「${newer.voice_performance[key]}」`,
      })
    }
  }
  const olderMap = new Map(older.sections.map((section) => [section.id, section]))
  const newerMap = new Map(newer.sections.map((section) => [section.id, section]))
  for (const section of newer.sections) {
    const key = section.id || section.label
    const before = olderMap.get(section.id)
    if (!before) {
      out.push({ key: `section:${key}`, label: `段落 ${key}`, kind: 'added', detail: `新增段落「${section.label}」` })
      continue
    }
    if (before.label !== section.label) out.push({ key: `section:${key}.label`, label: `段落 ${key} label`, kind: 'changed', detail: `「${before.label}」→「${section.label}」` })
    if (before.text !== section.text) out.push({ key: `section:${key}.text`, label: `段落 ${key} 文案`, kind: 'changed', detail: `文案已修改（${before.text.length} 字 → ${section.text.length} 字）` })
    if (before.start_seconds !== section.start_seconds || before.end_seconds !== section.end_seconds) {
      out.push({
        key: `section:${key}.timing`,
        label: `段落 ${key} 时间`,
        kind: 'changed',
        detail: `${round3(before.start_seconds)}s–${round3(before.end_seconds)}s → ${round3(section.start_seconds)}s–${round3(section.end_seconds)}s`,
      })
    }
    if (before.speaker_directions !== section.speaker_directions) out.push({ key: `section:${key}.speaker_directions`, label: `段落 ${key} 旁白提示`, kind: 'changed', detail: 'speaker_directions 已修改' })
    if (JSON.stringify(before.delivery_cues) !== JSON.stringify(section.delivery_cues)) out.push({ key: `section:${key}.delivery_cues`, label: `段落 ${key} 表演提示`, kind: 'changed', detail: 'delivery_cues 已修改' })
    if (JSON.stringify(before.enhancement_cues) !== JSON.stringify(section.enhancement_cues)) out.push({ key: `section:${key}.enhancement_cues`, label: `段落 ${key} 镜头提示`, kind: 'changed', detail: `镜头提示已修改（${before.enhancement_cues.length} → ${section.enhancement_cues.length} 条）` })
    if (JSON.stringify(before.pronunciation_guides) !== JSON.stringify(section.pronunciation_guides)) out.push({ key: `section:${key}.pronunciation_guides`, label: `段落 ${key} 发音指南`, kind: 'changed', detail: '发音指南已修改' })
    if ((before.source_ref ?? '') !== (section.source_ref ?? '')) out.push({ key: `section:${key}.source_ref`, label: `段落 ${key} 引用来源`, kind: 'changed', detail: `${before.source_ref ?? '无'} → ${section.source_ref ?? '无'}` })
  }
  for (const section of older.sections) {
    if (!newerMap.has(section.id)) {
      out.push({ key: `section:${section.id}`, label: `段落 ${section.id || section.label}`, kind: 'removed', detail: '该段落已被移除' })
    }
  }
  return out
}

function summarizeAssetsForDiff(asset: SceneRequiredAsset): string {
  const tool = asset.tool ? ` · ${asset.tool}` : ''
  const provider = asset.provider ? ` / ${asset.provider}` : ''
  return `${asset.type}${tool}${provider} — ${asset.description}`
}

export function diffScenePlanVersions(olderRaw: Record<string, unknown>, newerRaw: Record<string, unknown>): VersionDiffEntry[] {
  const older = createScenePlanDraft(olderRaw)
  const newer = createScenePlanDraft(newerRaw)
  const out: VersionDiffEntry[] = []
  if ((older.style_playbook ?? '') !== (newer.style_playbook ?? '')) {
    out.push({ key: 'style_playbook', label: '风格手册', kind: 'changed', detail: `「${older.style_playbook ?? ''}」→「${newer.style_playbook ?? ''}」` })
  }
  const olderMap = new Map(older.scenes.map((scene) => [scene.id, scene]))
  const newerMap = new Map(newer.scenes.map((scene) => [scene.id, scene]))
  for (const scene of newer.scenes) {
    const key = scene.id || '未命名'
    const before = olderMap.get(scene.id)
    if (!before) {
      out.push({ key: `scene:${key}`, label: `镜头 ${key}`, kind: 'added', detail: `新增镜头（${scene.type}）` })
      continue
    }
    const checks: Array<[string, unknown, unknown]> = [
      ['type', before.type, scene.type],
      ['description', before.description, scene.description],
      ['start_seconds', before.start_seconds, scene.start_seconds],
      ['end_seconds', before.end_seconds, scene.end_seconds],
      ['script_section_id', before.script_section_id, scene.script_section_id],
      ['shot_language', before.shot_language, scene.shot_language],
      ['hero_moment', before.hero_moment, scene.hero_moment],
      ['narrative_role', before.narrative_role, scene.narrative_role],
      ['texture_keywords', before.texture_keywords, scene.texture_keywords],
      ['required_assets', before.required_assets.map(summarizeAssetsForDiff), scene.required_assets.map(summarizeAssetsForDiff)],
      ['character_actions', before.character_actions, scene.character_actions],
      ['shot_intent', before.shot_intent, scene.shot_intent],
      ['framing', before.framing, scene.framing],
      ['movement', before.movement, scene.movement],
      ['transition_in', before.transition_in, scene.transition_in],
      ['transition_out', before.transition_out, scene.transition_out],
      ['overlay_notes', before.overlay_notes, scene.overlay_notes],
      ['information_role', before.information_role, scene.information_role],
    ]
    for (const [field, a, b] of checks) {
      if (JSON.stringify(a) === JSON.stringify(b)) continue
      const detail = field === 'required_assets'
        ? `素材需求：${(a as string[]).join('；') || '无'} → ${(b as string[]).join('；') || '无'}`
        : field === 'character_actions'
          ? '角色动作已修改'
          : `${typeof a === 'string' ? a : JSON.stringify(a)} → ${typeof b === 'string' ? b : JSON.stringify(b)}`
      out.push({ key: `scene:${key}.${field}`, label: `镜头 ${key} ${field}`, kind: 'changed', detail: redactSensitiveText(detail) })
    }
  }
  for (const scene of older.scenes) {
    if (!newerMap.has(scene.id)) {
      out.push({ key: `scene:${scene.id}`, label: `镜头 ${scene.id || '未命名'}`, kind: 'removed', detail: '该镜头已被移除' })
    }
  }
  return out
}

export function diffAssetManifests(olderRaw: Record<string, unknown>, newerRaw: Record<string, unknown>): VersionDiffEntry[] {
  const older = viewAssetManifest(olderRaw)
  const newer = viewAssetManifest(newerRaw)
  const out: VersionDiffEntry[] = []
  if (older.totalCostUsd !== newer.totalCostUsd) {
    out.push({ key: 'total_cost_usd', label: '总费用', kind: 'changed', detail: `$${older.totalCostUsd} → $${newer.totalCostUsd}` })
  }
  const olderMap = new Map(older.assets.map((asset) => [asset.id, asset]))
  const newerMap = new Map(newer.assets.map((asset) => [asset.id, asset]))
  for (const asset of newer.assets) {
    const before = olderMap.get(asset.id)
    if (!before) {
      out.push({ key: `asset:${asset.id}`, label: `资产 ${asset.id}`, kind: 'added', detail: `${asset.type} · ${asset.path}` })
      continue
    }
    const fields: Array<[string, string, string]> = [
      ['type', before.type, asset.type],
      ['path', before.path, asset.path],
      ['scene_id', before.sceneId ?? '', asset.sceneId ?? ''],
      ['provider', before.provider, asset.provider],
      ['source_tool', before.sourceTool, asset.sourceTool],
      ['cost_usd', String(before.costUsd), String(asset.costUsd)],
    ]
    for (const [field, a, b] of fields) {
      if (a !== b) out.push({ key: `asset:${asset.id}.${field}`, label: `资产 ${asset.id} ${field}`, kind: 'changed', detail: `${a || '空'} → ${b || '空'}` })
    }
  }
  for (const asset of older.assets) {
    if (!newerMap.has(asset.id)) {
      out.push({ key: `asset:${asset.id}`, label: `资产 ${asset.id}`, kind: 'removed', detail: `已移除（${asset.type} · ${asset.path}）` })
    }
  }
  const olderDeferred = older.deferredAssets.length
  const newerDeferred = newer.deferredAssets.length
  if (olderDeferred !== newerDeferred) {
    out.push({ key: 'deferred_assets', label: '延后资产', kind: 'changed', detail: `${olderDeferred} 项 → ${newerDeferred} 项` })
  }
  return out
}

export function buildVersionDetail(stage: StoryStageKey, raw: Record<string, unknown>): VersionDetailBlock[] {
  const blocks: VersionDetailBlock[] = []
  if (stage === 'script') {
    const draft = createScriptDraft(raw)
    const meta = draft.metadata ?? {}
    blocks.push({
      title: '剧本概览',
      facts: [
        { label: '标题', value: draft.title || '—' },
        { label: '版本', value: draft.version || '1.0' },
        { label: '总时长', value: `${round3(draft.total_duration_seconds)} 秒` },
        { label: '目标时长', value: meta.targetDurationSeconds !== undefined ? `${String(meta.targetDurationSeconds)} 秒` : '—' },
        { label: '配音意图', value: draft.voice_performance.performance_intent || '—' },
        { label: '节奏配置', value: draft.voice_performance.pacing_profile || '—' },
        { label: '试听段落', value: draft.voice_performance.sample_section_id || '—' },
        { label: '段落数', value: String(draft.sections.length) },
      ],
      lines: [
        `能量曲线：${draft.voice_performance.energy_curve || '—'}`,
        `停顿策略：${draft.voice_performance.pause_policy || '—'}`,
      ],
    })
    draft.sections.forEach((section, index) => {
      const role = detectArcRole(section) ?? '未识别'
      const cues = section.delivery_cues
      const cueParts = [
        cues.pace ? `节奏 ${cues.pace}` : '',
        cues.energy ? `能量 ${cues.energy}` : '',
        cues.emphasis_words?.length ? `重读 ${cues.emphasis_words.join('、')}` : '',
        typeof cues.pause_before_seconds === 'number' ? `前停 ${cues.pause_before_seconds}s` : '',
        typeof cues.pause_after_seconds === 'number' ? `后停 ${cues.pause_after_seconds}s` : '',
        cues.delivery_note ? `备注 ${cues.delivery_note}` : '',
      ].filter(Boolean)
      blocks.push({
        title: `段落 ${index + 1} · ${section.label || section.id || '未命名'}`,
        facts: [
          { label: 'id', value: section.id || '—' },
          { label: '叙事角色', value: role },
          { label: '时间', value: `${round3(section.start_seconds)}s – ${round3(section.end_seconds)}s` },
          { label: '引用来源', value: section.source_ref || '未引用' },
        ],
        lines: [
          redactSensitiveText(section.text || '（空文案）'),
          `旁白提示：${redactSensitiveText(section.speaker_directions || '—')}`,
          `表演提示：${redactSensitiveText(cueParts.join('；') || '—')}`,
          `镜头提示：${section.enhancement_cues.map((cue) => `${ENHANCEMENT_CUE_LABELS[cue.type] ?? cue.type}@${cue.timestamp_seconds ?? '自动'}s「${redactSensitiveText(cue.description)}」`).join('；') || '—'}`,
          `发音指南：${section.pronunciation_guides.map((guide) => `${guide.word}=${guide.phonetic}`).join('；') || '无'}`,
        ],
      })
    })
    return blocks
  }
  if (stage === 'scene_plan') {
    const draft = createScenePlanDraft(raw)
    const meta = draft.metadata ?? {}
    const variation = isRecord(meta.variation) && Array.isArray(meta.variation.violations) ? meta.variation.violations.length : null
    blocks.push({
      title: '分镜概览',
      facts: [
        { label: '版本', value: draft.version || '1.0' },
        { label: '风格手册', value: draft.style_playbook || '—' },
        { label: '镜头数', value: String(draft.scenes.length) },
        { label: '目标时长', value: meta.targetDurationSeconds !== undefined ? `${String(meta.targetDurationSeconds)} 秒` : '—' },
        { label: '多样性违规', value: variation !== null ? `${variation} 项` : '未记录' },
      ],
      lines: [],
    })
    draft.scenes.forEach((scene, index) => {
      const shot = scene.shot_language
      blocks.push({
        title: `镜头 ${index + 1} · ${scene.id || '未命名'}（${scene.type}）`,
        facts: [
          { label: '时间', value: `${round3(scene.start_seconds)}s – ${round3(scene.end_seconds)}s` },
          { label: '剧本段落', value: scene.script_section_id || '—' },
          { label: '叙事角色', value: scene.narrative_role || '—' },
          { label: 'hero_moment', value: scene.hero_moment ? '是' : '否' },
          { label: '景别', value: shot.shot_size },
          { label: '镜头运动', value: shot.camera_movement },
          { label: '焦距', value: `${shot.lens_mm}mm` },
          { label: '灯光', value: shot.lighting_key },
          { label: '景深', value: shot.depth_of_field },
          { label: '色温', value: shot.color_temperature },
        ],
        lines: [
          `画面描述：${redactSensitiveText(scene.description || '—')}`,
          `构图/运动/转场：${scene.framing || '—'} / ${scene.movement || '—'} / ${scene.transition_in || '—'} → ${scene.transition_out || '—'}`,
          `镜头意图：${scene.shot_intent || '—'}`,
          `信息角色：${scene.information_role || '—'}；叠加说明：${scene.overlay_notes || '—'}`,
          `质感关键词：${scene.texture_keywords.join('、') || '—'}`,
          `素材需求：${scene.required_assets.map((asset) => `${asset.type}[${asset.source}] ${asset.tool ?? '—'}/${asset.provider ?? '—'}：${asset.description}`).join('；') || '无'}`,
          `角色动作：${scene.character_actions.map((action) => `${action.character_id}: ${action.action_sequence.join('→') || '无动作'}`).join('；') || '无'}`,
        ],
      })
    })
    return blocks
  }
  const manifest = viewAssetManifest(raw)
  blocks.push({
    title: '素材清单概览',
    facts: [
      { label: '资产数量', value: `${manifest.assets.length} 项` },
      { label: '总费用', value: `$${manifest.totalCostUsd}` },
      { label: '新生成', value: manifest.generatedCount !== null ? String(manifest.generatedCount) : '未记录' },
      { label: '缓存命中', value: manifest.cachedHits !== null ? String(manifest.cachedHits) : '未记录' },
      { label: '延后资产', value: `${manifest.deferredAssets.length} 项` },
    ],
    lines: manifest.samples.map((sample) => `${sample.label}：${sample.path ?? '—'}（${sample.status}）`),
  })
  manifest.assets.forEach((asset) => {
    blocks.push({
      title: `资产 ${asset.id || '未命名'}（${asset.type}）`,
      facts: [
        { label: '镜头', value: asset.sceneId ?? '全局/旁白' },
        { label: '工具', value: asset.sourceTool || '—' },
        { label: '供应商', value: asset.provider || '—' },
        { label: '费用', value: `$${asset.costUsd}` },
        { label: '路径', value: asset.path || '—' },
        { label: '格式', value: asset.format || '—' },
      ],
      lines: [
        `生成摘要：${redactSensitiveText(asset.generationSummary || '—')}`,
        ...(asset.promptPreview ? [`提示词：${asset.promptPreview}`] : []),
        ...(asset.voiceSourceSectionId ? [`旁白来源段落：${asset.voiceSourceSectionId}；试听样片：${asset.samplePath ?? '—'}（${asset.sampleApproved ? '已批准' : '待审核'}）`] : []),
      ],
    })
  })
  if (manifest.deferredAssets.length > 0) {
    blocks.push({
      title: '延后资产',
      facts: [],
      lines: manifest.deferredAssets.map((asset) => `${asset.sceneId || '全局'} · ${asset.type} · ${asset.tool}：${asset.description}（${asset.reason}）`),
    })
  }
  if (manifest.regeneration) {
    blocks.push({
      title: '最近单镜头重新生成',
      facts: [
        { label: '镜头', value: manifest.regeneration.sceneId || '—' },
        { label: '上一修订', value: manifest.regeneration.previousArtifactRevision !== null ? `r${manifest.regeneration.previousArtifactRevision}` : '—' },
      ],
      lines: [
        `重新生成：${manifest.regeneration.regeneratedAssetIds.join('、') || '无'}`,
        `保留资产：${manifest.regeneration.preservedAssetIds.join('、') || '无'}`,
        `替换资产：${manifest.regeneration.replacedAssetIds.join('、') || '无'}`,
      ],
    })
  }
  return blocks
}

export function formatVersionCopyText(stage: StoryStageKey, artifact: OpenMontageArtifactRecord, blocks: VersionDetailBlock[]): string {
  const lines = [
    `${storyStageLabel(stage)} 版本 r${artifact.artifactRevision}（${artifactApprovalLabel(artifact)}）`,
    `产物：${artifact.relativePath}`,
    `SHA256：${artifact.sha256}`,
    `创建时间：${artifact.createdAt}`,
  ]
  for (const block of blocks) {
    lines.push('', `【${block.title}】`)
    for (const fact of block.facts) lines.push(`${fact.label}：${fact.value}`)
    for (const line of block.lines) lines.push(line)
  }
  return redactSensitiveText(lines.join('\n'))
}

export function formatScriptValidationCopy(issues: StoryValidationIssue[]): string {
  return redactSensitiveText(issues.map((issue) => `[${issue.severity === 'error' ? '错误' : '提示'}] ${issue.message}`).join('\n'))
}
