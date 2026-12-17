import type {
  OpenMontageLibraryAsset,
  OpenMontageLibraryTemplate,
  OpenMontagePipelineSummary,
  OpenMontageProjectRecord,
  OpenMontageProjectStatus,
} from '../hostClient/openmontage'

export const OPENMONTAGE_STATUS_ORDER: OpenMontageProjectStatus[] = [
  'draft',
  'queued',
  'running',
  'awaiting_approval',
  'paused',
  'needs_reconciliation',
  'failed',
  'cancelling',
  'cancelled',
  'succeeded',
]

export const OPENMONTAGE_STATUS_LABELS: Record<OpenMontageProjectStatus, string> = {
  draft: '草稿',
  queued: '排队中',
  running: '执行中',
  awaiting_approval: '待审批',
  paused: '已暂停',
  needs_reconciliation: '待对账',
  failed: '失败',
  cancelling: '取消中',
  cancelled: '已取消',
  succeeded: '已完成',
}

export const OPENMONTAGE_STATUS_FILTERS: Array<{ value: '' | OpenMontageProjectStatus; label: string }> = [
  { value: '', label: '全部状态' },
  ...OPENMONTAGE_STATUS_ORDER.map((status) => ({ value: status, label: OPENMONTAGE_STATUS_LABELS[status] })),
]

export const ASPECT_RATIO_OPTIONS = [
  { value: '9:16', label: '9:16 竖屏' },
  { value: '16:9', label: '16:9 横屏' },
  { value: '1:1', label: '1:1 方形' },
  { value: '4:5', label: '4:5 竖版' },
  { value: '4:3', label: '4:3 横版' },
]

export interface CreateVideoProjectForm {
  title: string
  topic: string
  pipeline: string
  language: string
  durationSec: string
  aspectRatio: string
  fps: string
  seriesId: string
  templateId: string
  libraryAssetIds: string[]
  batchMode: boolean
  batchTitles: string
}

export function defaultCreateVideoProjectForm(pipelines: OpenMontagePipelineSummary[]): CreateVideoProjectForm {
  const preferred = pipelines.find((item) => item.valid && item.available) ?? pipelines.find((item) => item.valid)
  return {
    title: '',
    topic: '',
    pipeline: preferred?.name ?? '',
    language: 'zh-CN',
    durationSec: '36',
    aspectRatio: '9:16',
    fps: '30',
    seriesId: '',
    templateId: '',
    libraryAssetIds: [],
    batchMode: false,
    batchTitles: '',
  }
}

export function applyLibraryTemplateToForm(
  form: CreateVideoProjectForm,
  template: OpenMontageLibraryTemplate | undefined,
): CreateVideoProjectForm {
  if (!template) return { ...form, templateId: '' }
  const settings = template.settings ?? {}
  return {
    ...form,
    templateId: template.templateId,
    pipeline: template.pipeline,
    language: typeof settings.language === 'string' && settings.language ? settings.language : form.language,
    durationSec: typeof settings.durationSec === 'number' && Number.isFinite(settings.durationSec)
      ? String(settings.durationSec)
      : form.durationSec,
    aspectRatio: typeof settings.aspectRatio === 'string' && settings.aspectRatio ? settings.aspectRatio : form.aspectRatio,
    fps: typeof settings.fps === 'number' && Number.isFinite(settings.fps) ? String(settings.fps) : form.fps,
  }
}

export function parseBatchTitles(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

export function validateCreateVideoProjectForm(form: CreateVideoProjectForm): string | null {
  if (form.topic.trim().length > 4000) return '主题内容不能超过 4000 个字符'
  if (form.batchMode) {
    if (!form.templateId.trim()) return '批量创建需要先选择版本化模板'
    const titles = parseBatchTitles(form.batchTitles)
    if (titles.length === 0) return '请填写至少一个项目标题（每行一个）'
    if (titles.length > 50) return '一次最多批量创建 50 个项目'
    if (titles.some((title) => title.length > 200)) return '单个项目标题不能超过 200 个字符'
    return null
  }
  const title = form.title.trim()
  if (!title) return '请填写项目标题'
  if (title.length > 200) return '项目标题不能超过 200 个字符'
  if (!form.pipeline.trim()) return '请选择可用的流水线'
  const language = form.language.trim()
  if (!language) return '请填写语言，例如 zh-CN'
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)) return '语言格式不合法，例如 zh-CN 或 en-US'
  const duration = Number(form.durationSec)
  if (!Number.isFinite(duration) || duration <= 0 || duration > 7200) return '时长必须是 0 到 7200 秒之间的数字'
  if (!/^[1-9]\d?:[1-9]\d?$/.test(form.aspectRatio.trim())) return '请选择合法的画面比例'
  const fps = Number(form.fps)
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) return '帧率必须是 1 到 120 之间的整数'
  return null
}

export function selectedLibraryAssetRefs(
  form: CreateVideoProjectForm,
  assets: OpenMontageLibraryAsset[],
): Array<{ id: string; version: number }> {
  const selected = new Set(form.libraryAssetIds)
  return assets
    .filter((asset) => selected.has(asset.assetId))
    .map((asset) => ({ id: asset.assetId, version: asset.currentVersion }))
}

export function createClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `om-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

export function filterProjectsByQuery(projects: OpenMontageProjectRecord[], query: string): OpenMontageProjectRecord[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return projects
  return projects.filter((project) => {
    const topic = typeof project.settings?.topic === 'string' ? project.settings.topic : ''
    const library = projectLibrarySearchText(project)
    return [project.title, topic, project.pipeline, project.id, project.status, library]
      .some((value) => value.toLowerCase().includes(normalized))
  })
}

export function projectLibrarySummary(project: OpenMontageProjectRecord): string {
  const settings = project.settings ?? {}
  const parts: string[] = []
  if (settings.series?.name) parts.push(`系列：${settings.series.name}`)
  if (settings.template?.name) {
    parts.push(`模板：${settings.template.name} v${settings.template.version}`)
  }
  if (Array.isArray(settings.libraryAssets) && settings.libraryAssets.length > 0) {
    parts.push(`资产：${settings.libraryAssets.length} 项`)
  }
  return parts.join(' · ')
}

function projectLibrarySearchText(project: OpenMontageProjectRecord): string {
  const settings = project.settings ?? {}
  const parts: string[] = []
  if (settings.series) parts.push(settings.series.id, settings.series.name)
  if (settings.template) parts.push(settings.template.id, settings.template.name, settings.template.pipeline, settings.template.contentHash)
  for (const asset of settings.libraryAssets ?? []) {
    parts.push(asset.id, asset.name, asset.kind, asset.source, asset.license)
  }
  return parts.join(' ')
}

export function projectStatusLabel(status: OpenMontageProjectStatus): string {
  return OPENMONTAGE_STATUS_LABELS[status] ?? status
}

export function projectStatusTone(status: OpenMontageProjectStatus): 'neutral' | 'active' | 'warning' | 'danger' | 'success' {
  if (status === 'failed') return 'danger'
  if (status === 'needs_reconciliation') return 'warning'
  if (status === 'succeeded') return 'success'
  if (status === 'queued' || status === 'running' || status === 'awaiting_approval' || status === 'paused' || status === 'cancelling') return 'active'
  return 'neutral'
}

export function projectSpecSummary(project: OpenMontageProjectRecord): string {
  const settings = project.settings ?? {}
  const parts: string[] = []
  if (typeof settings.aspectRatio === 'string' && settings.aspectRatio) parts.push(settings.aspectRatio)
  if (typeof settings.durationSec === 'number' && Number.isFinite(settings.durationSec)) parts.push(`${settings.durationSec} 秒`)
  if (typeof settings.fps === 'number' && Number.isFinite(settings.fps)) parts.push(`${settings.fps} fps`)
  if (typeof settings.language === 'string' && settings.language) parts.push(settings.language)
  return parts.join(' · ')
}

export function formatBudget(project: OpenMontageProjectRecord): string {
  const budget = project.settings?.budget
  if (!budget) return '未设置预算上限'
  const currency = typeof budget.currency === 'string' && budget.currency ? budget.currency : 'CNY'
  const cap = typeof budget.capMinor === 'number' && Number.isFinite(budget.capMinor)
    ? `${(budget.capMinor / 100).toFixed(2)} ${currency}`
    : `未设置上限 (${currency})`
  const approval = budget.requirePaidApproval === true ? '付费前需审批' : '付费前无需审批'
  return `${cap} · ${approval}`
}
