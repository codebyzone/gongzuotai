import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ProjectWorkspaceService,
  type ProjectInitializer,
  type UpstreamProjectInitRequest,
  type UpstreamProjectInitResult,
} from './ProjectWorkspace'

export class SyntheticProjectInitializer implements ProjectInitializer {
  readonly calls: UpstreamProjectInitRequest[] = []
  failWith: Error | null = null

  async initialize(input: UpstreamProjectInitRequest): Promise<UpstreamProjectInitResult> {
    this.calls.push(input)
    if (this.failWith) throw this.failWith
    const projectDir = join(input.projectsRoot, input.projectId)
    const existed = existsSync(projectDir)
    for (const segment of ['artifacts', 'assets/images', 'assets/video', 'assets/audio', 'assets/music', 'renders']) {
      mkdirSync(join(projectDir, ...segment.split('/')), { recursive: true })
    }
    const markerPath = join(projectDir, 'project.json')
    let existing: Record<string, unknown> = {}
    if (existsSync(markerPath)) {
      try {
        const parsed = JSON.parse(readFileSync(markerPath, 'utf8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>
      } catch {
        existing = {}
      }
    }
    const marker = {
      ...existing,
      version: typeof existing.version === 'string' ? existing.version : '1.0',
      created_at: typeof existing.created_at === 'string' ? existing.created_at : new Date().toISOString(),
      project_id: input.projectId,
      title: input.title,
      pipeline_type: input.pipeline,
    }
    writeFileSync(markerPath, JSON.stringify(marker, null, 2) + '\n', 'utf8')
    return { projectDir, existed }
  }
}

export function createSyntheticWorkspace(
  dataRoot: string,
  options: { initializer?: SyntheticProjectInitializer; projectsRoot?: string } = {},
): { workspace: ProjectWorkspaceService; initializer: SyntheticProjectInitializer; projectsRoot: string } {
  const initializer = options.initializer ?? new SyntheticProjectInitializer()
  const projectsRoot = options.projectsRoot ?? join(dataRoot, 'paipiange', 'openmontage', 'projects')
  const workspace = new ProjectWorkspaceService({
    projectsRoot,
    initializer,
    repoDir: join(dataRoot, 'paipiange', 'openmontage', 'engines', 'synthetic', 'repo'),
  })
  return { workspace, initializer, projectsRoot }
}
