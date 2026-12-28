import type { Backend } from '../hostClient'
import type {
  OpenMontageCapabilitiesResponse,
  OpenMontageEngineDiagnostics,
  OpenMontageInstallProgress,
  OpenMontageStatus,
  OpenMontageToolProbe,
} from '../hostClient/openmontage'

export type OpenMontageSetupState =
  | 'not_installed'
  | 'installing'
  | 'install_failed'
  | 'ready'
  | 'agent_unavailable'
  | 'degraded'

export interface OpenMontageSetupSummary {
  state: OpenMontageSetupState
  label: string
  tone: 'neutral' | 'active' | 'success' | 'warning' | 'danger'
  description: string
  installed: boolean
  engineReady: boolean
  renderReady: boolean
  agentReady: boolean
  installBusy: boolean
  issues: string[]
}

export interface OpenMontageProbeRow {
  key: string
  name: string
  status: string
  statusLabel: string
  ok: boolean
  expected: string
  actual: string | null
  message: string
  hint: string | null
}

export interface OpenMontageModelGroup {
  key: 'text' | 'image' | 'tts' | 'video'
  label: string
  models: Array<{
    id: string
    name: string
    kindLabel: string
    summary: string
    hasSavedSecret: boolean
  }>
}

export const OPENMONTAGE_INSTALL_STEPS: Array<{ key: string; label: string }> = [
  { key: 'fetching-repo', label: '获取固定 commit 仓库' },
  { key: 'installing-node', label: '准备隔离 Node' },
  { key: 'creating-venv', label: '创建隔离 Python 环境' },
  { key: 'installing-python', label: '安装 Python 依赖' },
  { key: 'installing-composer', label: '安装合成器依赖' },
  { key: 'validating', label: '校验版本与依赖' },
  { key: 'activating', label: '激活已验证引擎' },
]

const PROBE_NAMES: Record<string, string> = {
  repo: '引擎仓库',
  python: '隔离 Python',
  node: '隔离 Node',
  ffmpeg: 'FFmpeg',
  ffprobe: 'ffprobe',
  agent: 'Agent 运行器',
}

const PROBE_STATUS_LABELS: Record<string, string> = {
  ok: '正常',
  missing: '未找到',
  version_conflict: '版本不匹配',
  commit_mismatch: '提交不匹配',
  permission_denied: '权限不足',
  timeout: '探测超时',
  launch_failed: '启动失败',
}

export function probeStatusLabel(status: string): string {
  return PROBE_STATUS_LABELS[status] ?? status
}

export function summarizeOpenMontageSetup(input: {
  engine: OpenMontageEngineDiagnostics | null
  install: OpenMontageInstallProgress | null
  capabilities?: OpenMontageCapabilitiesResponse | null
  status?: OpenMontageStatus | null
}): OpenMontageSetupSummary {
  const { engine, install, capabilities, status } = input
  const installBusy = install?.status === 'running'
  const issues = dedupe([
    ...(capabilities?.issues ?? []),
    ...(engine?.issues ?? []),
  ])
  const engineReady = Boolean(engine?.engineReady)
  const renderReady = Boolean(engine?.renderReady)
  const agentReady = Boolean(
    capabilities?.agentReady
    ?? status?.agentRunner?.available
    ?? engine?.agentReady,
  )

  if (installBusy) {
    return {
      state: 'installing',
      label: '正在安装',
      tone: 'active',
      description: install?.message || '安装任务正在执行，请保持 Harness 运行。',
      installed: engineReady,
      engineReady,
      renderReady,
      agentReady,
      installBusy: true,
      issues,
    }
  }
  if (install?.status === 'failed') {
    return {
      state: 'install_failed',
      label: '安装失败',
      tone: 'danger',
      description: install.error?.message || install.message || '安装任务失败，已保留旧版本。',
      installed: engineReady,
      engineReady,
      renderReady,
      agentReady,
      installBusy: false,
      issues,
    }
  }
  if (!engineReady) {
    return {
      state: 'not_installed',
      label: '未安装',
      tone: 'neutral',
      description: issues[0] || '尚未检测到可用的隔离 OpenMontage 引擎，可按需确认安装。',
      installed: false,
      engineReady: false,
      renderReady: false,
      agentReady,
      installBusy: false,
      issues,
    }
  }
  if (!renderReady) {
    return {
      state: 'degraded',
      label: '依赖不完整',
      tone: 'warning',
      description: issues[0] || '引擎已安装，但渲染依赖尚未全部就绪。',
      installed: true,
      engineReady,
      renderReady: false,
      agentReady,
      installBusy: false,
      issues,
    }
  }
  if (!agentReady) {
    return {
      state: 'agent_unavailable',
      label: 'Agent 不可用',
      tone: 'warning',
      description: capabilities?.capabilities.find((item) => item.name === 'agent')?.reason
        || status?.agentRunner?.reason
        || engine?.probes.agent.message
        || '引擎与渲染已就绪，但尚未配置 OpenMontage Agent Runner，无法执行真实阶段。',
      installed: true,
      engineReady,
      renderReady,
      agentReady: false,
      installBusy: false,
      issues,
    }
  }
  return {
    state: 'ready',
    label: '已就绪',
    tone: 'success',
    description: '引擎、渲染依赖与 Agent 运行器均已就绪，可进入项目阶段流程。',
    installed: true,
    engineReady,
    renderReady,
    agentReady: true,
    installBusy: false,
    issues,
  }
}

export function buildOpenMontageProbeRows(engine: OpenMontageEngineDiagnostics | null): OpenMontageProbeRow[] {
  if (!engine) return []
  const rows: OpenMontageProbeRow[] = []
  const repo = engine.probes.repo
  rows.push({
    key: 'repo',
    name: PROBE_NAMES.repo,
    status: repo.status,
    statusLabel: probeStatusLabel(repo.status),
    ok: repo.status === 'ok',
    expected: repo.expectedCommit,
    actual: repo.actualCommit,
    message: repo.message,
    hint: null,
  })
  for (const key of ['python', 'node', 'ffmpeg', 'ffprobe', 'agent'] as const) {
    const probe: OpenMontageToolProbe = engine.probes[key]
    rows.push({
      key,
      name: PROBE_NAMES[key] ?? key,
      status: probe.status,
      statusLabel: probeStatusLabel(probe.status),
      ok: probe.status === 'ok',
      expected: probe.expected,
      actual: probe.version,
      message: probe.message,
      hint: probe.hint ?? null,
    })
  }
  return rows
}

export function formatInstallProgress(install: OpenMontageInstallProgress | null): number | null {
  if (!install) return null
  if (!Number.isFinite(install.progress)) return null
  return Math.max(0, Math.min(100, Math.round(install.progress)))
}

export function installStepLabel(stage: string): string {
  if (stage === 'queued') return '已排队'
  if (stage === 'completed') return '已完成'
  if (stage === 'failed') return '失败'
  if (stage === 'cancelled') return '已取消'
  return OPENMONTAGE_INSTALL_STEPS.find((step) => step.key === stage)?.label ?? stage
}

export function lifecycleStageLabel(stage: string): string {
  if (stage === 'installing') return '隔离 staging 安装中'
  if (stage === 'validating') return '校验目标版本'
  if (stage === 'activating') return '原子切换活动版本'
  if (stage === 'rollback') return '回滚中'
  if (stage === 'completed') return '已完成'
  if (stage === 'failed') return '失败'
  return '已排队'
}

export function lifecycleStatusLabel(status: string): string {
  if (status === 'running') return '进行中'
  if (status === 'completed') return '已完成'
  if (status === 'failed') return '失败'
  return status
}

export function shortCommit(commit: string | null | undefined): string {
  if (!commit) return '—'
  return commit.length > 12 ? commit.slice(0, 12) : commit
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
}

export function modelKindLabel(backend: Backend): string {
  if (backend.kind === 'llm-text') return '文字 API'
  if (backend.kind === 'llm-image') return '图片 API'
  if (backend.kind === 'comfyui') return '本机 ComfyUI'
  if (backend.kind === 'tts') return '语音 TTS'
  return 'Muse2API 远程'
}

export function modelSummary(backend: Backend): string {
  if (backend.kind === 'llm-text' && backend.text) {
    return backend.text.baseUrl ? `${backend.text.model} · ${backend.text.baseUrl}` : `${backend.text.model} · ${backend.text.provider ?? ''}`
  }
  if (backend.kind === 'llm-image' && backend.llm) return `${backend.llm.model} · ${backend.llm.baseUrl}`
  if (backend.kind === 'comfyui' && backend.comfyui) {
    return [backend.comfyui.server, backend.comfyui.unet || backend.comfyui.checkpoint || ''].filter(Boolean).join(' · ')
  }
  if (backend.kind === 'tts' && backend.tts) {
    return `${backend.tts.protocol === 'openai' ? backend.tts.model || 'OpenAI TTS' : '自定义 HTTP'} · ${backend.tts.baseUrl}`
  }
  if (backend.kind === 'muse2api' && backend.muse) {
    return [backend.muse.imageModel, backend.muse.videoModel, backend.muse.chatModel].filter(Boolean).join(' / ') || backend.muse.baseUrl
  }
  return ''
}

export function backendHasSavedSecret(backend: Backend): boolean {
  if (backend.kind === 'llm-text') return Boolean(backend.text?.hasApiKey)
  if (backend.kind === 'llm-image') return Boolean(backend.llm?.hasApiKey)
  if (backend.kind === 'tts') return Boolean(backend.tts?.hasApiKey)
  if (backend.kind === 'muse2api') return Boolean(backend.muse?.hasApiKey)
  return false
}

export function groupOpenMontageModelConfigs(backends: Backend[]): OpenMontageModelGroup[] {
  const models = backends.map((backend) => ({
    id: backend.id,
    name: backend.name,
    kindLabel: modelKindLabel(backend),
    summary: modelSummary(backend),
    hasSavedSecret: backendHasSavedSecret(backend),
  }))
  const text = backends
    .filter((backend) => backend.kind === 'llm-text' || (backend.kind === 'muse2api' && backend.muse?.capabilities.chat))
    .map((backend) => models.find((item) => item.id === backend.id)!)
  const image = backends
    .filter((backend) => backend.kind === 'llm-image' || backend.kind === 'comfyui' || (backend.kind === 'muse2api' && backend.muse?.capabilities.image))
    .map((backend) => models.find((item) => item.id === backend.id)!)
  const tts = backends
    .filter((backend) => backend.kind === 'tts')
    .map((backend) => models.find((item) => item.id === backend.id)!)
  const video = backends
    .filter((backend) => backend.kind === 'muse2api' && backend.muse?.capabilities.video)
    .map((backend) => models.find((item) => item.id === backend.id)!)
  return [
    { key: 'text', label: '文字与剧本模型', models: text },
    { key: 'image', label: '图像模型', models: image },
    { key: 'tts', label: '旁白与语音模型', models: tts },
    { key: 'video', label: '视频模型', models: video },
  ]
}

export function capabilityStatusLabel(status: string): string {
  if (status === 'available' || status === 'ok') return '可用'
  if (status === 'degraded') return '降级'
  return '不可用'
}

function dedupe(values: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const trimmed = value.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}
