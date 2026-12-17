import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { VideoProjectRecord } from '../storage/videoProjectRepository'
import { redactBridgeText } from './BridgeClient'
import {
  AGENT_SECURITY_BOUNDARY,
  assertPromptSafe,
  buildGuardedAgentPrompt,
  collectSecretEnvValues,
} from './OpenMontageSecurity'
import type { PipelineService } from './PipelineService'
import { ProjectWorkspaceError, type ProjectWorkspaceContext, type ProjectWorkspaceService } from './ProjectWorkspace'
import { summarizeResearchSources, type AuthorizedSourceSummary } from './ResearchBrief'

const STAGE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const SKILL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/
const MAX_SKILL_BYTES = 256 * 1024
const CONTEXT_FILE = 'project_context.json'

type JsonObject = Record<string, unknown>

export class StageContextError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'StageContextError'
  }
}

export interface StageSkillContext {
  name: string
  relativePath: string
  sha256: string
  content: string
}

export interface StageAgentContext {
  version: '1.0'
  projectId: string
  title: string
  pipeline: string
  stage: string
  revision: number
  language: string | null
  targetDurationSeconds: number | null
  aspectRatio: string | null
  fps: number | null
  brief: {
    title: string
    topic: string
    userBrief: string
  }
  sourceAssetIds: string[]
  providerPreferences: Record<string, string>
  budget: JsonObject | null
  authorizedSources: AuthorizedSourceSummary[]
  securityBoundary: string
  skill: StageSkillContext | null
  prompt: string
  contextFile: string
  generatedAt: string
}

export interface StageContextProvider {
  buildStageContext(project: VideoProjectRecord, stageKey: string): Promise<StageAgentContext>
}

export interface StageContextBuilderOptions {
  workspace: ProjectWorkspaceService
  pipeline?: PipelineService
  repoDir?: string | null
  now?: () => Date
}

export class StageContextBuilder implements StageContextProvider {
  private readonly workspace: ProjectWorkspaceService
  private readonly pipeline?: PipelineService
  private readonly repoDir: string | null
  private readonly now: () => Date

  constructor(options: StageContextBuilderOptions) {
    this.workspace = options.workspace
    this.pipeline = options.pipeline
    this.repoDir = options.repoDir ? resolve(options.repoDir) : null
    this.now = options.now ?? (() => new Date())
  }

  async buildStageContext(project: VideoProjectRecord, stageKey: string): Promise<StageAgentContext> {
    if (this.pipeline) {
      return this.pipeline.withEngineCommit(project.engineCommit, () => this.buildStageContextInner(project, stageKey))
    }
    return this.buildStageContextInner(project, stageKey)
  }

  private async buildStageContextInner(project: VideoProjectRecord, stageKey: string): Promise<StageAgentContext> {
    if (typeof stageKey !== 'string' || !STAGE_KEY_PATTERN.test(stageKey)) {
      throw new StageContextError('STAGE_KEY_INVALID', '阶段标识不合法')
    }
    let workspaceResult
    try {
      workspaceResult = await this.workspace.syncProject({
        id: project.id,
        title: project.title,
        pipeline: project.pipeline,
        engineCommit: project.engineCommit,
        manifestHash: project.manifestHash,
        revision: project.revision,
        settings: project.settings,
      })
    } catch (cause) {
      throw mapWorkspaceError(cause)
    }
    const workspaceContext = workspaceResult.context
    if (!this.pipeline) {
      throw new StageContextError('PIPELINE_UNAVAILABLE', '未配置 OpenMontage 流水线服务，无法读取阶段 skill')
    }
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch (cause) {
      throw new StageContextError(
        'PIPELINE_UNAVAILABLE',
        `无法读取流水线 manifest：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 300)}`,
      )
    }
    const stage = loaded.view.stages.find((item) => item.name === stageKey)
    if (!stage) {
      throw new StageContextError('STAGE_NOT_FOUND_IN_MANIFEST', `流水线 ${project.pipeline} 中不存在阶段 ${stageKey}`)
    }
    let skill: StageSkillContext | null = null
    if (typeof stage.skill === 'string' && stage.skill.trim()) {
      skill = this.loadStageSkill(stage.skill.trim())
    }
    const brief = {
      title: workspaceContext.brief.title,
      topic: workspaceContext.brief.topic,
      userBrief: workspaceContext.brief.user_brief,
    }
    let authorizedSources: AuthorizedSourceSummary[]
    try {
      authorizedSources = summarizeResearchSources(project.settings.researchSources)
    } catch (cause) {
      throw new StageContextError(
        'STAGE_CONTEXT_INVALID',
        `项目授权的资料来源无效：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}`,
      )
    }
    const sourcePromptLines = authorizedSources.length === 0
      ? ['Authorized research sources: none']
      : [
          'Authorized research sources (only cite URLs from this list):',
          ...authorizedSources.map((source) => (
            `- [${source.id}] ${source.title} | ${source.url} | type=${source.sourceType ?? 'unspecified'} | reliability=${source.reliability ?? 'unspecified'}${source.summary ? ` | summary=${source.summary}` : ''}`
          )),
        ]
    const promptLines = [
      `Project title: ${brief.title}`,
      `Pipeline: ${project.pipeline}`,
      `Stage: ${stageKey}`,
      `Project revision: ${project.revision}`,
      `Language: ${workspaceContext.language ?? 'unspecified'}`,
      `Target duration seconds: ${workspaceContext.target_duration_seconds ?? 'unspecified'}`,
      `Aspect ratio: ${workspaceContext.aspect_ratio ?? 'unspecified'}`,
      `FPS: ${workspaceContext.fps ?? 'unspecified'}`,
      `User brief: ${brief.userBrief}`,
      `Licensed source asset IDs: ${workspaceContext.source_asset_ids.length > 0 ? workspaceContext.source_asset_ids.join(', ') : 'none'}`,
      `Provider preferences: ${JSON.stringify(workspaceContext.provider_preferences)}`,
      ...sourcePromptLines,
      `Project context file: ${CONTEXT_FILE}`,
      `Stage skill: ${skill ? skill.relativePath : 'none'}`,
    ]
    let prompt: string
    try {
      prompt = buildGuardedAgentPrompt(promptLines.join('\n'), {
        knownSecrets: collectSecretEnvValues(),
        maxLength: 200_000,
      })
    } catch (cause) {
      throw new StageContextError(
        'AGENT_PROMPT_BLOCKED',
        `Agent 上下文未通过安全检查：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 300)}`,
        false,
      )
    }
    if (!prompt.includes(AGENT_SECURITY_BOUNDARY)) {
      throw new StageContextError('AGENT_PROMPT_BLOCKED', 'Agent 上下文缺少安全边界', false)
    }
    return {
      version: '1.0',
      projectId: project.id,
      title: brief.title,
      pipeline: project.pipeline,
      stage: stageKey,
      revision: project.revision,
      language: workspaceContext.language,
      targetDurationSeconds: workspaceContext.target_duration_seconds,
      aspectRatio: workspaceContext.aspect_ratio,
      fps: workspaceContext.fps,
      brief,
      sourceAssetIds: [...workspaceContext.source_asset_ids],
      providerPreferences: { ...workspaceContext.provider_preferences },
      budget: workspaceContext.budget ? { ...workspaceContext.budget } : null,
      authorizedSources,
      securityBoundary: AGENT_SECURITY_BOUNDARY,
      skill,
      prompt,
      contextFile: CONTEXT_FILE,
      generatedAt: this.now().toISOString(),
    }
  }

  private loadStageSkill(name: string): StageSkillContext {
    if (!SKILL_NAME_PATTERN.test(name)) {
      throw new StageContextError('STAGE_SKILL_INVALID', '阶段 skill 名称不合法')
    }
    const segments = name.split('/')
    if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
      throw new StageContextError('STAGE_SKILL_INVALID', '阶段 skill 路径不能包含路径穿越片段')
    }
    const repoDir = this.repoDir ?? this.pipeline?.getRepoDir() ?? this.workspace.getRepoDir()
    if (!repoDir || !isDirectory(repoDir)) {
      throw new StageContextError('ENGINE_REPOSITORY_UNAVAILABLE', '未找到 OpenMontage 引擎仓库，无法读取阶段 skill')
    }
    const repoRoot = realpathSync(repoDir)
    const relativePath = `skills/${name}.md`
    const target = resolve(repoRoot, ...relativePath.split('/'))
    if (!isPathInside(repoRoot, target)) {
      throw new StageContextError('STAGE_SKILL_INVALID', '阶段 skill 路径超出引擎仓库范围')
    }
    if (!existsSync(target)) {
      throw new StageContextError('STAGE_SKILL_MISSING', `缺少阶段 skill 文件：${relativePath}`)
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new StageContextError('STAGE_SKILL_MISSING', `无法读取阶段 skill 文件：${relativePath}`)
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new StageContextError('STAGE_SKILL_INVALID', '阶段 skill 必须是仓库内的普通文件')
    }
    if (stat.size > MAX_SKILL_BYTES) {
      throw new StageContextError('STAGE_SKILL_INVALID', '阶段 skill 文件超过大小上限')
    }
    let realTarget: string
    try {
      realTarget = realpathSync(target)
    } catch {
      throw new StageContextError('STAGE_SKILL_MISSING', `无法解析阶段 skill 文件：${relativePath}`)
    }
    if (!isPathInside(repoRoot, realTarget)) {
      throw new StageContextError('STAGE_SKILL_INVALID', '阶段 skill 解析后超出引擎仓库范围')
    }
    let content: string
    try {
      content = readFileSync(target, 'utf8')
    } catch {
      throw new StageContextError('STAGE_SKILL_MISSING', `读取阶段 skill 失败：${relativePath}`)
    }
    if (!content.trim()) {
      throw new StageContextError('STAGE_SKILL_INVALID', '阶段 skill 内容为空')
    }
    try {
      assertPromptSafe(content, { knownSecrets: collectSecretEnvValues(), maxLength: MAX_SKILL_BYTES })
    } catch (cause) {
      throw new StageContextError(
        'STAGE_SKILL_INVALID',
        `阶段 skill 未通过内容安全检查：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}`,
      )
    }
    const sha256 = createHash('sha256').update(content, 'utf8').digest('hex')
    return { name, relativePath, sha256, content }
  }
}

function mapWorkspaceError(cause: unknown): StageContextError {
  if (cause instanceof StageContextError) return cause
  if (cause instanceof ProjectWorkspaceError) {
    const code = cause.code === 'PROJECT_ID_INVALID'
      ? 'WORKSPACE_INVALID'
      : cause.code
    return new StageContextError(code, redactBridgeText(cause.message), cause.retryable)
  }
  return new StageContextError(
    'WORKSPACE_ERROR',
    redactBridgeText(cause instanceof Error ? cause.message : String(cause)),
    false,
  )
}

function isPathInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
