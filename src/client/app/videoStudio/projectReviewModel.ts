import { HostError } from '../hostClient'
import type {
  OpenMontageArtifactRecord,
  OpenMontageCapabilitiesResponse,
  OpenMontageProposalResponse,
  OpenMontageProjectRecord,
  OpenMontageSnapshot,
  UpdateOpenMontageProjectInput,
} from '../hostClient/openmontage'
import { ASPECT_RATIO_OPTIONS, createClientRequestId } from './videoStudioModel'
import { redactSensitiveText } from './openmontageRedaction'

export interface ProjectSourceRow {
  key: string
  id: string
  title: string
  url: string
  sourceType: string
  summary: string
}

export interface ProjectEditForm {
  title: string
  topic: string
  language: string
  durationSec: string
  aspectRatio: string
  fps: string
  budgetCurrency: string
  budgetCap: string
  budgetRequirePaidApproval: boolean
  ttsVoiceId: string
  ttsRemoteConsent: boolean
  sources: ProjectSourceRow[]
}

const PROJECT_EDITABLE_STATUSES: readonly OpenMontageProjectRecord['status'][] = [
  'draft',
  'awaiting_approval',
  'paused',
  'failed',
  'needs_reconciliation',
  'cancelled',
]

export function projectEditBlockedReason(project: OpenMontageProjectRecord): string | null {
  if (project.archivedAt) return '项目已归档，不能修改设置'
  if (!PROJECT_EDITABLE_STATUSES.includes(project.status)) {
    return `项目状态「${project.status}」不允许修改设置；运行或已完成的项目已锁定，请等待当前任务结束或刷新状态。`
  }
  return null
}

export interface ParsedBudgetCap {
  capMinor: number | null
  valid: boolean
}

export function parseBudgetCapMinor(value: string): ParsedBudgetCap {
  const trimmed = value.trim()
  if (!trimmed) return { capMinor: null, valid: true }
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(trimmed)) return { capMinor: null, valid: false }
  const [whole, fraction = ''] = trimmed.split('.')
  const minor = Number(whole) * 100 + Number(`${fraction}00`.slice(0, 2))
  if (!Number.isSafeInteger(minor)) return { capMinor: null, valid: false }
  return { capMinor: minor, valid: true }
}

export function formatMinorAsDecimal(minor: number): string {
  const whole = Math.floor(minor / 100)
  const fraction = minor % 100
  return `${whole}.${String(fraction).padStart(2, '0')}`
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const serialized = JSON.stringify(value)
    return serialized === undefined ? 'null' : serialized
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',')}]`
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function asStringArray(value: unknown): string[] {
  return asArray(value).filter((item): item is string => typeof item === 'string')
}

export function createEmptySourceRow(existingIds: Iterable<string> = [], key?: string): ProjectSourceRow {
  const used = new Set(existingIds)
  let index = 1
  let id = `source-${index}`
  while (used.has(id)) {
    index += 1
    id = `source-${index}`
  }
  return {
    key: key ?? `source-row-${createClientRequestId()}`,
    id,
    title: '',
    url: '',
    sourceType: '',
    summary: '',
  }
}

function sourceRowsFromSettings(settings: Record<string, unknown> | undefined): ProjectSourceRow[] {
  const raw = settings?.researchSources
  if (!Array.isArray(raw)) return []
  return raw.map((item, index) => {
    const record = asRecord(item)
    return {
      key: `source-row-${typeof record.id === 'string' && record.id ? record.id : index}`,
      id: typeof record.id === 'string' ? record.id : '',
      title: asString(record.title),
      url: asString(record.url),
      sourceType: asString(record.sourceType),
      summary: asString(record.summary),
    }
  })
}

interface BudgetBaseline {
  currency: string
  capMinor: number | null
  requirePaidApproval: boolean
}

function budgetBaseline(settings: Record<string, unknown> | undefined): BudgetBaseline {
  const budget = isRecord(settings?.budget) ? settings.budget : null
  const rawCurrency = asString(budget?.currency).trim().toUpperCase()
  return {
    currency: /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : 'USD',
    capMinor: asNumber(budget?.capMinor),
    requirePaidApproval: budget?.requirePaidApproval !== false,
  }
}

function normalizedBudgetFromForm(form: ProjectEditForm): BudgetBaseline | null {
  const parsed = parseBudgetCapMinor(form.budgetCap)
  if (!parsed.valid) return null
  return {
    currency: form.budgetCurrency.trim().toUpperCase(),
    capMinor: parsed.capMinor,
    requirePaidApproval: form.budgetRequirePaidApproval,
  }
}

function budgetObject(budget: BudgetBaseline): Record<string, unknown> {
  return {
    currency: budget.currency,
    ...(budget.capMinor !== null ? { capMinor: budget.capMinor } : {}),
    requirePaidApproval: budget.requirePaidApproval,
  }
}

export function defaultProjectEditForm(snapshot: OpenMontageSnapshot | null): ProjectEditForm {
  const project = snapshot?.project
  const settings = isRecord(project?.settings) ? project.settings : {}
  const budget = budgetBaseline(settings)
  return {
    title: project?.title ?? '',
    topic: asString(settings.topic),
    language: asString(settings.language) || 'zh-CN',
    durationSec: asNumber(settings.durationSec) !== null ? String(settings.durationSec) : '36',
    aspectRatio: asString(settings.aspectRatio) || '9:16',
    fps: asNumber(settings.fps) !== null ? String(settings.fps) : '30',
    budgetCurrency: budget.currency,
    budgetCap: budget.capMinor !== null ? formatMinorAsDecimal(budget.capMinor) : '',
    budgetRequirePaidApproval: budget.requirePaidApproval,
    ttsVoiceId: asString(settings.ttsVoiceId),
    ttsRemoteConsent: asBoolean(settings.ttsRemoteConsent) === true,
    sources: sourceRowsFromSettings(settings),
  }
}

function buildSourcesPayload(project: OpenMontageProjectRecord, form: ProjectEditForm): unknown[] {
  const originalSources = Array.isArray(project.settings?.researchSources) ? project.settings.researchSources : []
  const originalRecords = originalSources.filter(isRecord)
  const usedIds = new Set<string>()
  return form.sources.map((row, index) => {
    let id = row.id.trim()
    if (!id) {
      let suffix = index + 1
      id = `source-${suffix}`
      while (usedIds.has(id)) {
        suffix += 1
        id = `source-${suffix}`
      }
    }
    while (usedIds.has(id)) {
      id = `${id}-${index + 1}-${usedIds.size + 1}`
    }
    usedIds.add(id)
    const original = row.id ? originalRecords.find((item) => asString(item.id) === row.id) : undefined
    const source: Record<string, unknown> = original ? { ...original } : { id }
    if (!original) source.id = id
    source.title = row.title.trim()
    source.url = row.url.trim()
    const sourceType = row.sourceType.trim()
    if (sourceType) source.sourceType = sourceType
    else delete source.sourceType
    const summary = row.summary.trim()
    if (summary) source.summary = summary
    else if (original && typeof original.summary === 'string' && original.summary.length === 0) {
      source.summary = original.summary
    } else {
      delete source.summary
    }
    return source
  })
}

export function buildUpdateProjectPayload(
  snapshot: OpenMontageSnapshot,
  form: ProjectEditForm,
  clientRequestId: string,
): UpdateOpenMontageProjectInput {
  const project = snapshot.project
  const settings = isRecord(project.settings) ? project.settings : {}
  const payload: UpdateOpenMontageProjectInput = {
    clientRequestId,
    expectedRevision: snapshot.revision,
  }

  const title = form.title.trim()
  if (title !== project.title) payload.title = title

  const topic = form.topic.trim()
  if (topic !== asString(settings.topic).trim()) payload.topic = topic

  const language = form.language.trim()
  if (language !== (asString(settings.language) || 'zh-CN')) payload.language = language

  const durationSec = Number(form.durationSec)
  if (durationSec !== (asNumber(settings.durationSec) ?? 36)) payload.durationSec = durationSec

  const aspectRatio = form.aspectRatio.trim()
  if (aspectRatio !== (asString(settings.aspectRatio) || '9:16')) payload.aspectRatio = aspectRatio

  const fps = Number(form.fps)
  if (fps !== (asNumber(settings.fps) ?? 30)) payload.fps = fps

  const budget = normalizedBudgetFromForm(form)
  if (budget) {
    const baseline = budgetBaseline(settings)
    if (stableStringify(budgetObject(budget)) !== stableStringify(budgetObject(baseline))) {
      payload.budget = budgetObject(budget)
    }
  }

  const ttsVoiceId = form.ttsVoiceId.trim()
  if (ttsVoiceId !== asString(settings.ttsVoiceId).trim()) payload.ttsVoiceId = ttsVoiceId
  if (form.ttsRemoteConsent !== (asBoolean(settings.ttsRemoteConsent) === true)) {
    payload.ttsRemoteConsent = form.ttsRemoteConsent
  }

  const nextSources = buildSourcesPayload(project, form)
  if (stableStringify(nextSources) !== stableStringify(originalSourcesFor(settings))) {
    payload.researchSources = nextSources
  }

  return payload
}

function originalSourcesFor(settings: Record<string, unknown>): unknown[] {
  return Array.isArray(settings.researchSources) ? settings.researchSources : []
}

export function hasProjectEditChanges(snapshot: OpenMontageSnapshot, form: ProjectEditForm): boolean {
  const payload = buildUpdateProjectPayload(snapshot, form, 'check')
  return Object.keys(payload).some((key) => key !== 'clientRequestId' && key !== 'expectedRevision')
}

export function validateProjectEditForm(snapshot: OpenMontageSnapshot, form: ProjectEditForm): string | null {
  const title = form.title.trim()
  if (!title) return '请填写项目标题'
  if (title.length > 200) return '项目标题不能超过 200 个字符'

  const topic = form.topic.trim()
  const originalTopic = asString(isRecord(snapshot.project.settings) ? snapshot.project.settings.topic : '').trim()
  if (topic.length > 4000) return '主题内容不能超过 4000 个字符'
  if (topic !== originalTopic && !topic) return '主题不能为空'

  const language = form.language.trim()
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)) return '语言格式不合法，例如 zh-CN 或 en-US'

  const durationSec = Number(form.durationSec)
  if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 7200) return '时长必须是 0 到 7200 秒之间的数字'

  const aspectRatio = form.aspectRatio.trim()
  if (!/^[1-9]\d?:[1-9]\d?$/.test(aspectRatio)) return '请选择合法的画面比例'

  const fps = Number(form.fps)
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) return '帧率必须是 1 到 120 之间的整数'

  const currency = form.budgetCurrency.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) return '预算币种必须是 3 位大写字母，例如 USD 或 CNY'
  const cap = parseBudgetCapMinor(form.budgetCap)
  if (!cap.valid) return '预算上限格式不合法，请输入最多两位小数的非负金额'
  if (form.ttsVoiceId.trim().length > 200) return 'TTS 音色 ID 不能超过 200 个字符'

  if (form.sources.length > 50) return '授权来源最多支持 50 条'
  const seenUrls = new Set<string>()
  const seenIds = new Set<string>()
  for (const [index, row] of form.sources.entries()) {
    const label = `来源 ${index + 1}`
    const sourceTitle = row.title.trim()
    if (!sourceTitle) return `${label} 需要填写标题`
    if (sourceTitle.length > 300) return `${label} 标题不能超过 300 个字符`
    const url = row.url.trim()
    if (!url) return `${label} 需要填写 URL`
    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
    } catch {
      return `${label} URL 格式不合法`
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return `${label} 只支持 http/https URL`
    if (seenUrls.has(url)) return `${label} URL 与其他来源重复`
    seenUrls.add(url)
    const id = row.id.trim()
    if (id.length > 100) return `${label} ID 不能超过 100 个字符`
    if (id) {
      if (seenIds.has(id)) return `${label} ID 与其他来源重复`
      seenIds.add(id)
    }
    if (row.sourceType.trim().length > 40) return `${label} 来源类型不能超过 40 个字符`
    if (row.summary.trim().length > 4000) return `${label} 摘要不能超过 4000 个字符`
  }

  if (!hasProjectEditChanges(snapshot, form)) return '没有需要保存的修改'
  return null
}

export class IdempotencyKeyCache {
  private readonly entries = new Map<string, { fingerprint: string; id: string }>()

  constructor(private readonly createId: () => string = createClientRequestId) {}

  key(scope: string, fingerprint: string): string {
    const current = this.entries.get(scope)
    if (current && current.fingerprint === fingerprint) return current.id
    const id = this.createId()
    this.entries.set(scope, { fingerprint, id })
    return id
  }

  clear(scope?: string): void {
    if (scope === undefined) this.entries.clear()
    else this.entries.delete(scope)
  }
}

export interface OpenMontageErrorInfo {
  code: string | null
  title: string
  message: string
  hint: string | null
  isRevisionConflict: boolean
  isStaleProposal: boolean
  requiresRefresh: boolean
  blockingReasons: string[]
}

export function describeOpenMontageError(cause: unknown, fallback = '请求失败，请稍后重试'): OpenMontageErrorInfo {
  const code = cause instanceof HostError && cause.code ? cause.code : null
  const rawMessage = cause instanceof Error && cause.message ? cause.message : fallback
  const blockingReasons = cause instanceof HostError
    ? asStringArray(cause.details?.blockingReasons)
    : []
  const message = redactSensitiveText(
    blockingReasons.length > 0 && !blockingReasons.some((reason) => rawMessage.includes(reason))
      ? `${rawMessage}：${blockingReasons.join('；')}`
      : rawMessage,
  )
  const base: OpenMontageErrorInfo = {
    code,
    title: '操作未完成',
    message,
    hint: null,
    isRevisionConflict: false,
    isStaleProposal: false,
    requiresRefresh: false,
    blockingReasons,
  }
  switch (code) {
    case 'REVISION_CONFLICT':
      return {
        ...base,
        title: '乐观锁冲突：项目已被更新',
        hint: '请刷新项目获取最新 revision 后重试；你的修改不会被自动覆盖。',
        isRevisionConflict: true,
        requiresRefresh: true,
      }
    case 'PROPOSAL_STALE':
      return {
        ...base,
        title: '当前方案审批已失效',
        hint: '项目设置或研究简报已变化，请重新生成方案后再审批。',
        isStaleProposal: true,
        requiresRefresh: true,
      }
    case 'APPROVAL_HASH_MISMATCH':
      return {
        ...base,
        title: '审批内容校验不一致',
        hint: '方案内容或预算已变化，请刷新最新方案后再审批。',
        requiresRefresh: true,
      }
    case 'APPROVAL_RUNTIME_REQUIRED':
      return { ...base, title: '需要选择渲染运行时', hint: '当前有两个渲染运行时可用，请在批准前明确选择其中一个。' }
    case 'PROPOSAL_RUNTIME_SELECTION_INVALID':
      return { ...base, title: '渲染运行时选择无效', hint: '请选择本机能力预检确认可用的渲染运行时。' }
    case 'APPROVAL_REQUIRED':
      return { ...base, title: '尚未批准，不能继续执行', hint: '请先完成当前阶段的显式人工审批。' }
    case 'PROJECT_LOCKED':
      return {
        ...base,
        title: '项目当前状态不允许修改',
        hint: '请刷新项目查看最新状态，运行或取消中的项目已锁定。',
        requiresRefresh: true,
      }
    case 'PROPOSAL_ARTIFACT_NOT_FOUND':
      return { ...base, title: '尚未生成创意方案', hint: '请先生成研究简报与创意方案。' }
    case 'RESEARCH_BLOCKED':
      return { ...base, title: '研究简报生成被阻塞', hint: '请补全授权来源与可验证事实后重试。' }
    case 'PROPOSAL_BLOCKED':
      return { ...base, title: '当前无法生成创意方案', hint: '请检查研究简报与项目状态后重试。' }
    case 'INVALID_STATE':
      return { ...base, title: '当前状态不允许此操作', hint: '请刷新项目确认最新状态。', requiresRefresh: true }
    case 'REMOTE_STATUS_UNKNOWN':
      return {
        ...base,
        title: '远端任务状态未知',
        hint: '存在未过期或尚未对账的活跃运行，请先核对远端任务与费用记录后再操作。',
        requiresRefresh: true,
      }
    case 'COST_RECONCILIATION_REQUIRED':
    case 'ASSET_COST_RECONCILIATION_REQUIRED':
      return {
        ...base,
        title: '存在未对账费用，已阻止继续执行',
        hint: '请先核对远端任务与未知费用记录并完成对账，再继续执行、恢复、重试或审批；未知费用不会按 0 计算。',
        requiresRefresh: true,
      }
    case 'REMOTE_UNRECONCILED':
      return {
        ...base,
        title: '远端任务尚未对账',
        hint: '请核对远端任务状态与费用记录并完成对账后再操作。',
        requiresRefresh: true,
      }
    case 'COST_APPROVAL_REQUIRED':
      return {
        ...base,
        title: '付费工具需要先批准方案',
        hint: '首次使用付费或价格未知的工具前，必须先在方案审批中明确批准费用与范围。',
      }
    case 'BUDGET_EXCEEDED':
      return {
        ...base,
        title: '超出预算上限，已阻止执行',
        hint: '已预留、已确认与未知费用合计超过预算上限；请调整预算并重新审批方案，或先完成对账。',
        requiresRefresh: true,
      }
    case 'COST_LEDGER_INVALID':
      return {
        ...base,
        title: '费用账本数据无效',
        hint: '请刷新项目核对费用记录；账本金额必须是非负整数最小货币单位，不使用浮点累加。',
        requiresRefresh: true,
      }
    case 'ACTIVE_RUN_CONFLICT':
      return {
        ...base,
        title: '项目已有活跃运行',
        hint: '请等待当前运行结束、暂停或取消后再执行此操作。',
        requiresRefresh: true,
      }
    case 'ACTIVE_STAGE_CONFLICT':
      return {
        ...base,
        title: '阶段已有进行中的任务',
        hint: '同一阶段不能并发执行多个任务，请等待现有任务结束或取消。',
        requiresRefresh: true,
      }
    case 'NO_LEGAL_STAGE':
      return { ...base, title: '没有可执行的合法阶段', hint: '请刷新项目确认阶段状态，或先生成研究简报与创意方案。' }
    case 'PROJECT_ARCHIVED':
      return { ...base, title: '项目已归档', hint: '已归档项目不能继续执行或修改。' }
    case 'CAPABILITY_UNAVAILABLE':
      return {
        ...base,
        title: '本机能力不可用',
        hint: '当前缺少执行该阶段所需的工具或运行时，请检查本机能力预检结果。',
      }
    case 'SCRIPT_ARTIFACT_NOT_FOUND':
      return { ...base, title: '尚未生成剧本', hint: '请先完成研究简报与创意方案审批，再生成剧本。' }
    case 'SCENE_PLAN_ARTIFACT_NOT_FOUND':
      return { ...base, title: '尚未生成分镜计划', hint: '请先批准最新剧本，再生成分镜计划。' }
    case 'ASSET_ARTIFACT_NOT_FOUND':
      return { ...base, title: '尚未生成素材清单', hint: '请先批准最新分镜计划，再生成素材清单。' }
    case 'SCRIPT_STALE':
      return {
        ...base,
        title: '剧本已过期，审批或下游失效',
        hint: '项目设置、已批准方案或研究简报已变化，请重新生成剧本并重新审批。',
        requiresRefresh: true,
      }
    case 'SCENE_PLAN_STALE':
      return {
        ...base,
        title: '分镜计划已过期',
        hint: '项目设置、已批准剧本、方案或素材工具已变化，请重新生成分镜计划并重新审批。',
        requiresRefresh: true,
      }
    case 'ASSET_STALE':
      return {
        ...base,
        title: '素材清单已过期',
        hint: '项目设置、分镜计划、剧本或可用工具已变化，请重新生成素材清单并重新审批。',
        requiresRefresh: true,
      }
    case 'SCRIPT_BLOCKED':
      return { ...base, title: '当前无法生成或修改剧本', hint: '请满足上游审批与项目状态要求后再操作。' }
    case 'SCENE_PLAN_BLOCKED':
      return { ...base, title: '当前无法生成或修改分镜计划', hint: '请先批准最新剧本并确认可用渲染运行时与素材工具。' }
    case 'ASSET_BLOCKED':
      return {
        ...base,
        title: '当前无法生成或修改素材清单',
        hint: '请先批准最新分镜计划，确认项目状态可用；已批准且输入一致的素材清单不能直接重新生成。',
      }
    case 'SCRIPT_APPROVAL_REQUIRED':
    case 'SCENE_PLAN_APPROVAL_REQUIRED':
    case 'ASSET_APPROVAL_REQUIRED':
      return { ...base, title: '尚未批准最新产物，不能进入后续阶段', hint: '请先批准最新修订；旧批准在下游修改后会自动失效。' }
    case 'SCRIPT_QUALITY_INSUFFICIENT':
    case 'SCRIPT_SCHEMA_INVALID':
      return { ...base, title: '剧本不符合质量或字段要求', hint: '请根据校验结果补全段落文案、提示、发音指南与时间轴后重试。' }
    case 'SCRIPT_CITATION_MISSING':
      return { ...base, title: '剧本引用来源无效', hint: '请为段落标注已授权研究简报来源，并确保至少 2 个段落引用真实数据点来源。' }
    case 'SCRIPT_TTS_FAILED':
    case 'SCRIPT_TTS_UNAVAILABLE':
      return { ...base, title: 'TTS 时长测量失败', hint: '请检查本机 TTS 测量配置后重试；未完成测量前不会写入新剧本。' }
    case 'SCENE_PLAN_QUALITY_INSUFFICIENT':
    case 'SCENE_PLAN_SCHEMA_INVALID':
      return { ...base, title: '分镜计划不符合字段或质量要求', hint: '请根据校验结果补全镜头字段、素材需求与角色动作后重试。' }
    case 'SCENE_PLAN_TIMELINE_INVALID':
      return { ...base, title: '分镜时间轴无效', hint: '镜头时间必须从 0 秒连续覆盖已批准剧本各段落，并与剧本总时长一致。' }
    case 'SCENE_PLAN_VARIETY_INSUFFICIENT':
      return { ...base, title: '分镜视觉多样性不足', hint: '请调整镜头类型、景别、运动、灯光与 hero_moment，满足多样性校验。' }
    case 'SCENE_PLAN_UNKNOWN_REFERENCE':
      return { ...base, title: '分镜引用了未知对象', hint: '请检查剧本段落、角色参考与素材类型/工具是否合法。' }
    case 'SCENE_PLAN_PROVIDER_UNAVAILABLE':
      return { ...base, title: '素材工具或供应商不可用', hint: '请使用当前能力预检确认可用的工具与 provider，或刷新能力预检后重试。' }
    case 'ASSET_UNKNOWN_REFERENCE':
      return { ...base, title: '素材引用不存在', hint: '请刷新项目与分镜计划，确认镜头 ID、资产引用仍有效。' }
    case 'ASSET_QUALITY_INSUFFICIENT':
      return { ...base, title: '素材清单不符合质量要求', hint: '请检查分镜素材需求与本地素材工具输出后重试。' }
    case 'ASSET_PROVIDER_UNAVAILABLE':
    case 'ASSET_TOOL_UNAVAILABLE':
      return { ...base, title: '素材工具不可用', hint: '请检查本机素材工具配置，或刷新分镜计划中的可用工具后重试。' }
    case 'EDIT_ARTIFACT_NOT_FOUND':
      return { ...base, title: '尚未生成剪辑决策', hint: '请先完成素材清单并批准，再生成剪辑决策。' }
    case 'COMPOSE_ARTIFACT_NOT_FOUND':
      return { ...base, title: '尚未生成渲染报告', hint: '请先生成剪辑决策，再执行渲染合成与成片质检。' }
    case 'EDIT_APPROVAL_REQUIRED':
      return { ...base, title: '剪辑决策尚未通过人工审批', hint: '请先完成剪辑阶段审批，再进入渲染合成。' }
    case 'COMPOSE_APPROVAL_REQUIRED':
      return { ...base, title: '成片尚未通过人工审批', hint: '请先完成成片审批，再导出或导入素材库。' }
    case 'EDIT_BLOCKED':
      return { ...base, title: '当前无法生成剪辑决策', hint: '请先批准最新素材清单，并确认项目状态允许继续生成。' }
    case 'COMPOSE_BLOCKED':
      return { ...base, title: '当前无法渲染合成成片', hint: '请先完成剪辑决策，并确认上游审批与项目状态均满足要求。' }
    case 'EDIT_MEDIA_MISSING':
    case 'EDIT_AUDIO_MISSING':
    case 'EDIT_MEDIA_INVALID':
    case 'EDIT_PROBE_FAILED':
    case 'EDIT_MIX_FAILED':
      return { ...base, title: '剪辑素材探测或混音失败', hint: '请检查本机素材文件与本机 ffprobe/ffmpeg 后重试；未通过的剪辑不会写入新修订。' }
    case 'COMPOSE_RENDER_FAILED':
    case 'COMPOSE_TOOL_UNAVAILABLE':
    case 'COMPOSE_REPAIR_LIMIT':
      return { ...base, title: '本地渲染合成失败', hint: '请检查本机渲染运行时与成片输出日志后重试；失败渲染不会生成可交付成片。', requiresRefresh: true }
    case 'COMPOSE_QC_FAILED':
      return { ...base, title: '成片质检未通过', hint: '请根据质检问题修正后重新渲染；质检未通过的成片不会允许预览或导出。', requiresRefresh: true }
    case 'IDEMPOTENCY_CONFLICT':
      return {
        ...base,
        title: '重复请求内容不一致',
        hint: '同一请求标识已用于不同内容；请刷新项目后重新发起操作。',
        requiresRefresh: true,
      }
    case 'DELIVERY_NOT_READY':
      return {
        ...base,
        title: '成片尚未就绪，不能导出或导入素材库',
        hint: '请先完成剪辑渲染、成片质检与审批，并确认成片未过期。',
        requiresRefresh: true,
      }
    case 'DELIVERY_QC_FAILED':
      return {
        ...base,
        title: '成片质检未通过',
        hint: '失败质检的产物不会被标记完成，也不能预览、导出或导入素材库；请修复问题后重新渲染与质检。',
        requiresRefresh: true,
      }
    case 'DELIVERY_APPROVAL_REQUIRED':
      return {
        ...base,
        title: '成片尚未通过人工审批',
        hint: '待审批成片可以预览，但导出与导入素材库前必须先完成审批。',
        requiresRefresh: true,
      }
    case 'DELIVERY_REJECTED':
      return {
        ...base,
        title: '成片审批已被拒绝',
        hint: '被拒绝的成片不能预览、导出或导入素材库；请修改后重新生成并审批。',
        requiresRefresh: true,
      }
    case 'DELIVERY_STALE':
      return {
        ...base,
        title: '成片已过期',
        hint: '项目设置或上游输入已变化，请重新生成、质检并审批最新成片。',
        requiresRefresh: true,
      }
    case 'DELIVERY_STAGE_NOT_SUCCEEDED':
      return {
        ...base,
        title: '成片阶段尚未成功完成',
        hint: '请等待当前阶段成功完成并生成最新成片后再预览或导出。',
        requiresRefresh: true,
      }
    case 'DELIVERY_DELIVERABLE_UNAVAILABLE':
    case 'DELIVERY_MEDIA_NOT_FOUND':
    case 'DELIVERY_ARTIFACT_NOT_FOUND':
      return { ...base, title: '成片产物不可用', hint: '请刷新成片状态，确认最新成片已生成且文件仍然有效。', requiresRefresh: true }
    case 'DELIVERY_EXPORT_NOT_FOUND':
      return { ...base, title: '未找到导出记录', hint: '请刷新成片状态，确认导出记录仍然存在。', requiresRefresh: true }
    case 'DELIVERY_INVALID_INPUT':
      return { ...base, title: '交付请求参数无效', hint: '请检查所选的导出或导入项后重试。' }
    case 'DELIVERY_ARTIFACT_INVALID':
    case 'DELIVERY_PATH_UNSAFE':
      return { ...base, title: '成片文件校验失败', hint: '产物路径、大小、MIME 或 hash 校验未通过；请重新渲染并质检成片。', requiresRefresh: true }
    case 'DELIVERY_ZIP_UNSAFE':
    case 'DELIVERY_ZIP_INVALID':
      return { ...base, title: '项目 ZIP 校验失败', hint: 'ZIP 包含不安全或损坏条目，已被拒绝；请重新导出项目包。' }
    case 'DELIVERY_RANGE_INVALID':
      return { ...base, title: '媒体字节范围无效', hint: '请刷新预览，浏览器会自动重新请求完整媒体文件。' }
    case 'DELIVERY_COVER_FAILED':
    case 'DELIVERY_EXPORT_FAILED':
    case 'DELIVERY_LIBRARY_FAILED':
      return { ...base, title: '成片导出或入库失败', hint: '本地导出或素材库写入未完成，请稍后刷新状态并重试；幂等重试不会产生重复记录。' }
    case 'DELIVERY_LIBRARY_INTEGRITY':
      return { ...base, title: '素材库引用校验不一致', hint: '素材库中的成片副本与导出一致性校验失败，请刷新素材库后重试。' }
    case 'DELIVERY_WORKSPACE_UNAVAILABLE':
    case 'DELIVERY_SERVICE_UNAVAILABLE':
      return { ...base, title: '成片交付服务不可用', hint: '请确认 OpenMontage 工作区与本地交付服务已就绪后重试。' }
    case 'INSUFFICIENT_RESOURCES':
      return {
        ...base,
        title: '本机资源不足，已中止重操作',
        hint: '请释放磁盘空间或内存后重试；可在诊断面板查看真实资源读数与阈值。',
      }
    case 'OBSERVABILITY_UNAVAILABLE':
      return {
        ...base,
        title: '本地诊断服务不可用',
        hint: '请确认 OpenMontage 本地仓库与诊断服务已初始化后重试。',
      }
    case 'PROJECT_NOT_FOUND':
      return { ...base, title: '视频项目不存在', hint: '请刷新项目列表确认项目未被删除。', requiresRefresh: true }
    default:
      return base
  }
}

export interface ProposalConceptView {
  id: string
  title: string
  hook: string
  narrativeStructure: string
  visualApproach: string
  suggestedPlaybook: string
  targetAudience: string
  targetPlatform: string
  targetDurationSeconds: number | null
  keyPoints: string[]
  coreMessage: string
  cta: string
  tone: string
  groundedIn: string[]
  whyThisWorks: string
  selected: boolean
}

export interface ProposalToolView {
  toolName: string
  role: string
  provider: string
  available: boolean
  whyThisProvider: string
  estimatedCostUsd: number | null
  fallbackIfUnavailable: string
}

export interface ProposalStageView {
  stage: string
  approach: string
  tools: ProposalToolView[]
}

export interface ProposalAlternativePathView {
  description: string
  totalCostUsd: number | null
  qualityLevel: string
  whatChanges: string
}

export interface ProposalQualityTradeoffView {
  tradeoff: string
  recommendation: string
  qualityImpact: string
}

export interface ProposalTechnicalView {
  pipeline: string
  playbook: string
  rendererFamily: string
  renderRuntime: string | null
  runtimeRecommended: string | null
  dualRuntime: boolean
  compositionMode: string
  artDirection: string
  decisionLogRef: string
  stages: ProposalStageView[]
  qualityTradeoffs: ProposalQualityTradeoffView[]
  alternativePaths: ProposalAlternativePathView[]
  deliveryPromise: {
    promiseType: string
    motionRequired: boolean | null
    sourceRequired: boolean | null
    toneMode: string
    qualityFloor: string
    approvedFallback: string
  }
  musicSource: {
    sourceType: string
    moodDirection: string
    estimatedCostUsd: number | null
  }
  voiceSelection: {
    provider: string
    rationale: string
    deliveryStyle: string
  }
  rendererAvailability: {
    remotion: boolean | null
    hyperframes: boolean | null
    ffmpeg: boolean | null
  }
}

export interface ProposalCostLineView {
  tool: string
  operation: string
  quantity: number | null
  estimatedUsd: number | null
  notes: string
}

export interface ProposalUnknownPriceView {
  stage: string
  tool: string
  operation: string
  provider: string
  reason: string
}

export interface ProposalPricedItemView {
  stage: string
  tool: string
  operation: string
  provider: string
  currency: string
  estimatedMinor: number | null
  estimatedUsd: number | null
  priceStatus: string
  quantity: number | null
  note: string
}

export interface ProposalCostView {
  totalEstimatedUsd: number | null
  lineItems: ProposalCostLineView[]
  budgetCapUsd: number | null
  budgetVerdict: string
  budgetVerdictLabel: string
  savingsOptions: string[]
  complete: boolean
  unknownPriceCount: number
  unknownItems: ProposalUnknownPriceView[]
  pricedItems: ProposalPricedItemView[]
  budget: { currency: string; capMinor: number | null } | null
  note: string
}

export interface ProposalSummary {
  proposalRevision: number
  artifactId: string
  decisionArtifactId: string
  artifactHash: string
  approvalStatus: string
  stale: boolean
  staleReason: string | null
  concepts: ProposalConceptView[]
  selectedConceptId: string | null
  selectionRationale: string
  selectionModifications: string[]
  technical: ProposalTechnicalView
  cost: ProposalCostView
}

const BUDGET_VERDICT_LABELS: Record<string, string> = {
  within_budget: '在预算上限内',
  near_limit: '接近预算上限',
  over_budget: '超出预算上限',
  no_budget_set: '未设置预算上限',
  unknown: '预算结论未知',
}

export function formatUsd(value: number | null): string {
  if (value === null) return '未提供'
  return `$${value.toFixed(2)}`
}

function normalizeConcept(raw: unknown, selectedConceptId: string | null): ProposalConceptView {
  const record = asRecord(raw)
  const id = asString(record.id)
  const targetDuration = asNumber(record.target_duration_seconds)
  return {
    id,
    title: asString(record.title),
    hook: asString(record.hook),
    narrativeStructure: asString(record.narrative_structure),
    visualApproach: asString(record.visual_approach),
    suggestedPlaybook: asString(record.suggested_playbook),
    targetAudience: asString(record.target_audience),
    targetPlatform: asString(record.target_platform),
    targetDurationSeconds: targetDuration,
    keyPoints: asStringArray(record.key_points),
    coreMessage: asString(record.core_message),
    cta: asString(record.cta),
    tone: asString(record.tone),
    groundedIn: asStringArray(record.grounded_in),
    whyThisWorks: asString(record.why_this_works),
    selected: Boolean(selectedConceptId && id === selectedConceptId),
  }
}

export function summarizeProposal(proposal: OpenMontageProposalResponse): ProposalSummary {
  const packet = asRecord(proposal.packet)
  const selected = asRecord(packet.selected_concept)
  const selectedConceptId = asString(selected.concept_id) || null
  const concepts = asArray(packet.concept_options).map((item) => normalizeConcept(item, selectedConceptId))

  const plan = asRecord(packet.production_plan)
  const stages = asArray(plan.stages).map((rawStage) => {
    const stage = asRecord(rawStage)
    const tools = asArray(stage.tools).map((rawTool) => {
      const tool = asRecord(rawTool)
      return {
        toolName: asString(tool.tool_name),
        role: asString(tool.role),
        provider: asString(tool.provider),
        available: tool.available === true,
        whyThisProvider: asString(tool.why_this_provider),
        estimatedCostUsd: asNumber(tool.estimated_cost_usd),
        fallbackIfUnavailable: asString(tool.fallback_if_unavailable),
      }
    })
    return {
      stage: asString(stage.stage),
      approach: asString(stage.approach),
      tools,
    }
  })
  const qualityTradeoffs = asArray(plan.quality_tradeoffs).map((raw) => {
    const item = asRecord(raw)
    return {
      tradeoff: asString(item.tradeoff),
      recommendation: asString(item.recommendation),
      qualityImpact: asString(item.quality_impact),
    }
  })
  const alternativePaths = asArray(plan.alternative_paths).map((raw) => {
    const item = asRecord(raw)
    return {
      description: asString(item.description),
      totalCostUsd: asNumber(item.total_cost_usd),
      qualityLevel: asString(item.quality_level),
      whatChanges: asString(item.what_changes),
    }
  })
  const promise = asRecord(plan.delivery_promise)
  const music = asRecord(plan.music_source)
  const voice = asRecord(plan.voice_selection)
  const metadata = asRecord(packet.metadata)
  const artifactMetadata = asRecord(proposal.artifact?.metadata)
  const storedRenderers = asRecord(artifactMetadata.rendererAvailability ?? metadata.rendererAvailability)
  const renderRuntime = asString(plan.render_runtime) || null

  const costEstimate = asRecord(packet.cost_estimate)
  const lineItems = asArray(costEstimate.line_items).map((raw) => {
    const item = asRecord(raw)
    return {
      tool: asString(item.tool),
      operation: asString(item.operation),
      quantity: asNumber(item.quantity),
      estimatedUsd: asNumber(item.estimated_usd),
      notes: asString(item.notes),
    }
  })
  const costModel = asRecord(metadata.cost_model)
  const unknownItems = asArray(costModel.unknownItems).map((raw) => {
    const item = asRecord(raw)
    return {
      stage: asString(item.stage),
      tool: asString(item.tool),
      operation: asString(item.operation),
      provider: asString(item.provider),
      reason: asString(item.reason),
    }
  })
  const pricedItems = asArray(costModel.pricedItems).map((raw) => {
    const item = asRecord(raw)
    return {
      stage: asString(item.stage),
      tool: asString(item.tool),
      operation: asString(item.operation),
      provider: asString(item.provider),
      currency: asString(item.currency),
      estimatedMinor: asNumber(item.estimatedMinor),
      estimatedUsd: asNumber(item.estimatedUsd),
      priceStatus: asString(item.priceStatus),
      quantity: asNumber(item.quantity),
      note: asString(item.note),
    }
  })
  const rawBudget = isRecord(costModel.budget) ? costModel.budget : null
  const budget = rawBudget
    ? { currency: asString(rawBudget.currency), capMinor: asNumber(rawBudget.capMinor) }
    : null
  const unknownPriceCount = asNumber(metadata.unknownPriceCount) ?? unknownItems.length
  const budgetVerdict = asString(costEstimate.budget_verdict) || 'unknown'

  return {
    proposalRevision: proposal.proposalRevision,
    artifactId: proposal.artifactId,
    decisionArtifactId: proposal.decisionArtifactId,
    artifactHash: proposal.artifactHash,
    approvalStatus: asString(asRecord(packet.approval).status) || 'unknown',
    stale: proposal.stale === true,
    staleReason: proposal.staleReason ?? null,
    concepts,
    selectedConceptId,
    selectionRationale: asString(selected.rationale),
    selectionModifications: asStringArray(selected.modifications),
    technical: {
      pipeline: asString(plan.pipeline),
      playbook: asString(plan.playbook),
      rendererFamily: asString(plan.renderer_family),
      renderRuntime,
      runtimeRecommended: asString(metadata.runtimeRecommended) || null,
      dualRuntime: metadata.dualRuntime === true,
      compositionMode: asString(plan.composition_mode),
      artDirection: asString(plan.art_direction),
      decisionLogRef: asString(plan.decision_log_ref),
      stages,
      qualityTradeoffs,
      alternativePaths,
      deliveryPromise: {
        promiseType: asString(promise.promise_type),
        motionRequired: asBoolean(promise.motion_required),
        sourceRequired: asBoolean(promise.source_required),
        toneMode: asString(promise.tone_mode),
        qualityFloor: asString(promise.quality_floor),
        approvedFallback: asString(promise.approved_fallback),
      },
      musicSource: {
        sourceType: asString(music.source_type),
        moodDirection: asString(music.mood_direction),
        estimatedCostUsd: asNumber(music.estimated_cost_usd),
      },
      voiceSelection: {
        provider: asString(voice.provider),
        rationale: asString(voice.rationale),
        deliveryStyle: asString(voice.delivery_style),
      },
      rendererAvailability: {
        remotion: asBoolean(storedRenderers.remotion),
        hyperframes: asBoolean(storedRenderers.hyperframes),
        ffmpeg: asBoolean(storedRenderers.ffmpeg),
      },
    },
    cost: {
      totalEstimatedUsd: asNumber(costEstimate.total_estimated_usd),
      lineItems,
      budgetCapUsd: asNumber(costEstimate.budget_cap_usd),
      budgetVerdict,
      budgetVerdictLabel: BUDGET_VERDICT_LABELS[budgetVerdict] ?? budgetVerdict,
      savingsOptions: asStringArray(costEstimate.savings_options),
      complete: costModel.complete === true && unknownItems.length === 0,
      unknownPriceCount,
      unknownItems,
      pricedItems,
      budget,
      note: asString(costModel.note),
    },
  }
}

export interface RuntimeChoiceResult {
  options: Array<{ value: string; label: string; recommended: boolean }>
  dualRuntime: boolean
  fixedRuntime: string | null
  requiresSelection: boolean
  error: string | null
}

const RUNTIME_LABELS: Record<string, string> = {
  remotion: 'Remotion',
  hyperframes: 'HyperFrames',
  ffmpeg: 'FFmpeg',
}

export function resolveRuntimeChoices(
  summary: ProposalSummary,
  capabilities: OpenMontageCapabilitiesResponse | null,
): RuntimeChoiceResult {
  if (!capabilities || !capabilities.renderers) {
    return {
      options: [],
      dualRuntime: false,
      fixedRuntime: null,
      requiresSelection: false,
      error: '无法确认本机渲染运行时能力，暂不能批准方案',
    }
  }
  const renderers = capabilities.renderers
  const available = (['remotion', 'hyperframes', 'ffmpeg'] as const).filter((runtime) => renderers[runtime] === true)
  if (available.length === 0) {
    return {
      options: [],
      dualRuntime: false,
      fixedRuntime: null,
      requiresSelection: false,
      error: '当前没有可用的渲染运行时，不能批准方案',
    }
  }
  const dualRuntime = renderers.remotion === true && renderers.hyperframes === true
  const recommended = summary.technical.runtimeRecommended
  const options = available.map((value) => ({
    value,
    label: RUNTIME_LABELS[value] ?? value,
    recommended: recommended === value,
  }))
  if (dualRuntime) {
    return { options, dualRuntime: true, fixedRuntime: null, requiresSelection: true, error: null }
  }
  return { options, dualRuntime: false, fixedRuntime: available[0], requiresSelection: false, error: null }
}

export function latestArtifactOfType(
  snapshot: OpenMontageSnapshot | null | undefined,
  type: string,
): OpenMontageArtifactRecord | null {
  if (!snapshot) return null
  const matches = snapshot.artifacts.filter((artifact) => artifact.type === type)
  if (matches.length === 0) return null
  return [...matches].sort((a, b) => {
    if (b.artifactRevision !== a.artifactRevision) return b.artifactRevision - a.artifactRevision
    return b.createdAt.localeCompare(a.createdAt)
  })[0]
}

export function proposalStageRevision(snapshot: OpenMontageSnapshot): number {
  const stage = snapshot.stages.find((item) => item.stageKey === 'proposal')
  return stage?.stageRevision ?? 1
}

export function aspectRatioLabel(value: string): string {
  return ASPECT_RATIO_OPTIONS.find((option) => option.value === value)?.label ?? value
}
