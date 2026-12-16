import type { ComicWorkflowRecord } from '../../shared/comic/types'
import { validateComfyApiWorkflow } from '../imagegen/ComfyUIProvider'
import type { Backend, ComfyUiConfig } from '../imagegen/types'
import { redactBridgeText } from './BridgeClient'

export interface ComfyUiSettingsSource {
  listBackendsWithSecrets(): Backend[]
  getComfyUiConfig?(): ComfyUiConfig | null
}

export interface ComfyUiWorkflowSource {
  listWorkflows(backendId?: string): ComicWorkflowRecord[]
  getWorkflow(id: string): ComicWorkflowRecord | null
}

export interface ResolvedComfyUiBackend {
  backendId: string
  name: string
  server: string
  config: ComfyUiConfig
}

export const COMFYUI_PROVIDER_PREFIX = 'comfyui:'
export const COMFYUI_OPENMONTAGE_RUNTIME = 'host-comfyui-gateway'
export const COMFYUI_CANCEL_SUPPORTED = false
export const COMFYUI_CANCEL_NOTE = 'ComfyUI 本地队列不支持安全取消已提交的远端队列任务；取消本地等待会丢弃迟到结果，但不会中断服务器上可能已开始的推理'

export function comfyUiProviderId(backendId: string, workflowId: string): string {
  return `${COMFYUI_PROVIDER_PREFIX}${encodeURIComponent(backendId)}:${encodeURIComponent(workflowId)}`
}

export function parseComfyUiProviderId(provider: string): { backendId: string; workflowId: string } | null {
  const value = provider.trim()
  if (!value.startsWith(COMFYUI_PROVIDER_PREFIX)) return null
  const rest = value.slice(COMFYUI_PROVIDER_PREFIX.length)
  const separator = rest.indexOf(':')
  if (separator <= 0 || separator === rest.length - 1) return null
  try {
    const backendId = decodeURIComponent(rest.slice(0, separator)).trim()
    const workflowId = decodeURIComponent(rest.slice(separator + 1)).trim()
    if (!backendId || !workflowId) return null
    return { backendId, workflowId }
  } catch {
    return null
  }
}

export function normalizeComfyUiServerUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    url.hash = ''
    url.search = ''
    return url.toString().replace(/\/+$/, '')
  } catch {
    return null
  }
}

export function listComfyUiBackends(settings: ComfyUiSettingsSource): ResolvedComfyUiBackend[] {
  const result: ResolvedComfyUiBackend[] = []
  const backends = settings.listBackendsWithSecrets()
    .filter((backend) => backend.kind === 'comfyui' && backend.comfyui?.server?.trim())
    .slice()
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id))
  for (const backend of backends) {
    const server = normalizeComfyUiServerUrl(backend.comfyui!.server)
    if (!server) continue
    result.push({
      backendId: backend.id,
      name: backend.name?.trim() || backend.id,
      server,
      config: { ...backend.comfyui!, server },
    })
  }
  if (result.length === 0) {
    const legacy = settings.getComfyUiConfig?.()
    const server = legacy?.server ? normalizeComfyUiServerUrl(legacy.server) : null
    if (legacy && server) {
      result.push({ backendId: 'default', name: 'ComfyUI', server, config: { ...legacy, server } })
    }
  }
  return result
}

export function resolveComfyUiBackend(settings: ComfyUiSettingsSource, backendId: string): ResolvedComfyUiBackend | null {
  return listComfyUiBackends(settings).find((backend) => backend.backendId === backendId) ?? null
}

export function comfyUiWorkflowOutputKind(workflow: Pick<ComicWorkflowRecord, 'mapping'>): 'image' | 'video' {
  return workflow.mapping?.outputKind === 'video' ? 'video' : 'image'
}

export function comfyUiWorkflowToolKind(toolName: string): 'image' | 'video' | null {
  if (toolName === 'image_selector') return 'image'
  if (toolName === 'video_selector') return 'video'
  return null
}

export function comfyUiWorkflowMatchesBackend(workflow: Pick<ComicWorkflowRecord, 'backendId'>, backendId: string): boolean {
  return workflow.backendId === null || workflow.backendId === undefined || workflow.backendId === backendId
}

export function listConfiguredComfyUiWorkflows(
  workflows: Pick<ComfyUiWorkflowSource, 'listWorkflows'>,
  backendId: string,
  toolName?: string,
): ComicWorkflowRecord[] {
  const kind = toolName ? comfyUiWorkflowToolKind(toolName) : null
  if (toolName && !kind) return []
  return workflows.listWorkflows(backendId)
    .filter((workflow) => workflow.enabled && workflow.verified)
    .filter((workflow) => comfyUiWorkflowMatchesBackend(workflow, backendId))
    .filter((workflow) => !kind || comfyUiWorkflowOutputKind(workflow) === kind)
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
}

export interface ComfyUiServerSnapshot {
  reachable: boolean
  hasGpu: boolean
  gpuNames: string[]
  catalog: Record<string, unknown> | null
  messages: string[]
}

export interface ComfyUiInspection {
  ok: boolean
  reachable: boolean
  hasGpu: boolean
  gpuNames: string[]
  missingNodes: string[]
  missingModels: string[]
  messages: string[]
}

const MODEL_INPUT_KEY_PATTERN = /(?:ckpt|checkpoint|unet|diffusion|model|clip_name|clip_vision|clip_projection|projection|vae|lora|control_net|controlnet|gligen|style|upscale|encoder)/i
const MODEL_FILE_PATTERN = /\.(?:safetensors|ckpt|pt|pth|bin|gguf|sft)$/i

function timeoutSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function fetchJson(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ ok: true; data: unknown } | { ok: false; status?: number; message: string }> {
  let response: Response
  try {
    response = await fetch(url, { signal: timeoutSignal(timeoutMs, signal) })
  } catch (cause) {
    return {
      ok: false,
      message: redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 200),
    }
  }
  if (!response.ok) return { ok: false, status: response.status, message: `HTTP ${response.status}` }
  try {
    return { ok: true, data: await response.json() }
  } catch {
    return { ok: false, status: response.status, message: '返回内容不是有效 JSON' }
  }
}

function parseGpuNames(stats: unknown): string[] {
  if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return []
  const record = stats as Record<string, unknown>
  const system = record.system && typeof record.system === 'object' ? record.system as Record<string, unknown> : null
  const devices = Array.isArray(record.devices) ? record.devices : (Array.isArray(system?.devices) ? system!.devices : [])
  const names: string[] = []
  for (const raw of devices) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const device = raw as Record<string, unknown>
    const type = String(device.type ?? '').trim()
    if (!type || /^cpu$/i.test(type)) continue
    const name = String(device.name ?? type).trim()
    if (name) names.push(name)
  }
  return names
}

/** Fetch system stats + object catalog once; useful for probing multiple workflows on one server. */
export async function fetchComfyUiServerSnapshot(
  server: string,
  options: { timeoutMs?: number; signal?: AbortSignal; needCatalog?: boolean } = {},
): Promise<ComfyUiServerSnapshot> {
  const timeoutMs = options.timeoutMs ?? 5_000
  const messages: string[] = []
  const stats = await fetchJson(`${server}/system_stats`, timeoutMs, options.signal)
  if (!stats.ok) {
    messages.push(`无法连接 ComfyUI 服务 ${server}：${stats.message}`)
    return { reachable: false, hasGpu: false, gpuNames: [], catalog: null, messages }
  }
  const gpuNames = parseGpuNames(stats.data)
  const hasGpu = gpuNames.length > 0
  if (!hasGpu) {
    messages.push(`ComfyUI 服务 ${server} 未检测到可用 GPU（仅 CPU），本地 GPU 生成不可用`)
  }
  let catalog: Record<string, unknown> | null = null
  if (options.needCatalog !== false) {
    const info = await fetchJson(`${server}/object_info`, timeoutMs, options.signal)
    if (!info.ok) {
      messages.push(`无法查询 ComfyUI 节点与模型目录（${server}）：${info.message}`)
    } else if (!info.data || typeof info.data !== 'object' || Array.isArray(info.data)) {
      messages.push(`ComfyUI 节点与模型目录格式无效（${server}）`)
    } else {
      catalog = info.data as Record<string, unknown>
    }
  }
  return { reachable: true, hasGpu, gpuNames, catalog, messages }
}

function comboOptions(spec: unknown): string[] | null {
  if (!Array.isArray(spec)) return null
  if (Array.isArray(spec[0])) {
    return spec[0].filter((item): item is string => typeof item === 'string' && item.length > 0)
  }
  if (spec[0] === 'COMBO' && spec[1] && typeof spec[1] === 'object' && !Array.isArray(spec[1])) {
    const options = (spec[1] as Record<string, unknown>).options
    if (Array.isArray(options)) return options.filter((item): item is string => typeof item === 'string' && item.length > 0)
  }
  return null
}

function nodeInputSpec(catalog: Record<string, unknown>, classType: string, inputName: string): unknown {
  const node = catalog[classType]
  if (!node || typeof node !== 'object' || Array.isArray(node)) return null
  const input = (node as Record<string, unknown>).input
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const groups = input as Record<string, unknown>
  for (const groupName of ['required', 'optional']) {
    const group = groups[groupName]
    if (group && typeof group === 'object' && !Array.isArray(group)) {
      const record = group as Record<string, unknown>
      if (inputName in record) return record[inputName]
    }
  }
  return null
}

export function inspectComfyUiWorkflowCatalog(
  workflow: Record<string, unknown>,
  catalog: Record<string, unknown>,
): { missingNodes: string[]; missingModels: string[]; messages: string[] } {
  const checked = validateComfyApiWorkflow(workflow)
  if (!checked.ok) return { missingNodes: [], missingModels: [], messages: [checked.message] }
  const missingNodes = new Set<string>()
  const missingModels = new Set<string>()
  for (const [nodeId, node] of Object.entries(checked.nodes)) {
    if (!(node.class_type in catalog)) {
      missingNodes.add(node.class_type)
      continue
    }
    for (const [inputName, value] of Object.entries(node.inputs)) {
      if (typeof value !== 'string' || !value.trim()) continue
      if (!MODEL_INPUT_KEY_PATTERN.test(inputName) && !MODEL_FILE_PATTERN.test(value.trim())) continue
      const spec = nodeInputSpec(catalog, node.class_type, inputName)
      const options = comboOptions(spec)
      if (!options) continue
      if (!options.includes(value)) {
        missingModels.add(`${value.trim()}（节点 ${nodeId} ${node.class_type}.${inputName}）`)
      }
    }
  }
  const messages: string[] = []
  if (missingNodes.size > 0) {
    messages.push(`ComfyUI 缺少节点：${Array.from(missingNodes).join('、')}`)
  }
  if (missingModels.size > 0) {
    messages.push(`ComfyUI 缺少模型：${Array.from(missingModels).join('；')}`)
  }
  return { missingNodes: Array.from(missingNodes), missingModels: Array.from(missingModels), messages }
}

export function buildComfyUiInspection(
  snapshot: ComfyUiServerSnapshot,
  workflow: Record<string, unknown> | null,
  label?: string,
): ComfyUiInspection {
  const messages = [...snapshot.messages]
  let missingNodes: string[] = []
  let missingModels: string[] = []
  if (snapshot.reachable && snapshot.catalog && workflow) {
    const result = inspectComfyUiWorkflowCatalog(workflow, snapshot.catalog)
    missingNodes = result.missingNodes
    missingModels = result.missingModels
    const prefix = label ? `ComfyUI 工作流「${label}」 ` : 'ComfyUI 工作流 '
    for (const message of result.messages) {
      messages.push(message.startsWith('ComfyUI ') ? `${prefix}${message.slice('ComfyUI '.length)}` : `${prefix}${message}`)
    }
  }
  const ok = snapshot.reachable && snapshot.hasGpu && snapshot.catalog !== null
    && missingNodes.length === 0 && missingModels.length === 0 && messages.length === 0
  return {
    ok,
    reachable: snapshot.reachable,
    hasGpu: snapshot.hasGpu,
    gpuNames: snapshot.gpuNames,
    missingNodes,
    missingModels,
    messages: Array.from(new Set(messages.map((line) => redactBridgeText(line).slice(0, 400)))),
  }
}

export async function inspectComfyUiEnvironment(input: {
  server: string
  workflow?: Record<string, unknown> | null
  label?: string
  timeoutMs?: number
  signal?: AbortSignal
}): Promise<ComfyUiInspection> {
  const snapshot = await fetchComfyUiServerSnapshot(input.server, {
    timeoutMs: input.timeoutMs,
    signal: input.signal,
    needCatalog: Boolean(input.workflow),
  })
  return buildComfyUiInspection(snapshot, input.workflow ?? null, input.label)
}
