import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'
import {
  COMFYUI_CANCEL_NOTE,
  COMFYUI_CANCEL_SUPPORTED,
  COMFYUI_OPENMONTAGE_RUNTIME,
  buildComfyUiInspection,
  comfyUiProviderId,
  comfyUiWorkflowMatchesBackend,
  comfyUiWorkflowOutputKind,
  fetchComfyUiServerSnapshot,
  listComfyUiBackends,
  type ComfyUiSettingsSource,
  type ComfyUiWorkflowSource,
} from './ComfyUiWorkflowSupport'

/**
 * Overlay configured local ComfyUI backend/workflow capabilities on the base
 * snapshot. Only configured + enabled + verified workflows are advertised;
 * GPU, node and model availability are checked against the live server, and
 * every problem is reported explicitly without affecting cloud Muse routes.
 */
export class ComfyUiCapabilityProbe implements CapabilityProbe {
  private readonly base: CapabilityProbe
  private readonly settings: ComfyUiSettingsSource
  private readonly workflows: ComfyUiWorkflowSource
  private readonly timeoutMs: number

  constructor(
    base: CapabilityProbe,
    settings: ComfyUiSettingsSource,
    workflows: ComfyUiWorkflowSource,
    options: { timeoutMs?: number } = {},
  ) {
    this.base = base
    this.settings = settings
    this.workflows = workflows
    this.timeoutMs = options.timeoutMs ?? 5_000
  }

  async probe(options: { toolNames?: string[] } = {}): Promise<PipelineCapabilitySnapshot> {
    const snapshot = await this.base.probe(options)
    const requested = options.toolNames
    const wantsImage = !requested || requested.includes('image_selector')
    const wantsVideo = !requested || requested.includes('video_selector')
    if (!wantsImage && !wantsVideo) return snapshot
    const backends = listComfyUiBackends(this.settings)
    if (backends.length === 0) return snapshot

    const tools = { ...snapshot.tools }
    const warnings = [...snapshot.runtimeWarnings]
    const seenWarnings = new Set(warnings)
    const addWarning = (line: string) => {
      const value = line.trim()
      if (!value || seenWarnings.has(value)) return
      seenWarnings.add(value)
      warnings.push(value)
    }

    for (const backend of backends) {
      const configured = this.workflows.listWorkflows(backend.backendId)
        .filter((workflow) => workflow.enabled && workflow.verified && comfyUiWorkflowMatchesBackend(workflow, backend.backendId))
      if (configured.length === 0) {
        addWarning(`ComfyUI 后端「${backend.name}」未配置已启用且已验证的工作流，不提供本地 image_selector/video_selector`)
        continue
      }
      const serverSnapshot = await fetchComfyUiServerSnapshot(backend.server, { timeoutMs: this.timeoutMs })
      for (const message of serverSnapshot.messages) addWarning(message)
      if (!serverSnapshot.reachable || !serverSnapshot.hasGpu || !serverSnapshot.catalog) continue

      for (const kind of ['image', 'video'] as const) {
        const toolName = kind === 'image' ? 'image_selector' : 'video_selector'
        if (kind === 'image' && !wantsImage) continue
        if (kind === 'video' && !wantsVideo) continue
        const candidates = configured
          .filter((workflow) => comfyUiWorkflowOutputKind(workflow) === kind)
          .slice()
          .sort((a, b) => a.id.localeCompare(b.id))
        if (candidates.length === 0) continue
        for (const workflow of candidates) {
          const inspection = buildComfyUiInspection(serverSnapshot, workflow.workflow, workflow.name)
          if (!inspection.ok) {
            for (const message of inspection.messages) addWarning(message)
            continue
          }
          const previous = tools[toolName]
          tools[toolName] = {
            status: 'available',
            available: true,
            provider: comfyUiProviderId(backend.backendId, workflow.id),
            capability: previous?.capability ?? kind,
            runtime: COMFYUI_OPENMONTAGE_RUNTIME,
            ...(kind === 'video' ? { cancelSupported: COMFYUI_CANCEL_SUPPORTED, cancelNote: COMFYUI_CANCEL_NOTE } : {}),
          }
          if (kind === 'video') {
            addWarning(`视频工具 video_selector（provider ${comfyUiProviderId(backend.backendId, workflow.id)}）不支持安全远端取消：${COMFYUI_CANCEL_NOTE}`)
          }
          break
        }
      }
    }

    return {
      ...snapshot,
      tools,
      runtimeWarnings: warnings,
    }
  }
}
