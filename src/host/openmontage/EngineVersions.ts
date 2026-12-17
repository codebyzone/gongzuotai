import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  OPENMONTAGE_ENGINE_COMMIT,
  type OpenMontageEngineActivationReason,
  type OpenMontageEngineActivationRecord,
  type OpenMontageEngineRegistryState,
  type OpenMontageEngineVersion,
} from '../../shared/openmontage/types'

export const ENGINE_REGISTRY_FILENAME = 'registry.json'
const COMMIT_PATTERN = /^[0-9a-f]{40}$/i
const MAX_HISTORY = 50

export function isEngineCommit(value: unknown): value is string {
  return typeof value === 'string' && COMMIT_PATTERN.test(value)
}

export function normalizeEngineCommit(commit: string): string {
  if (!isEngineCommit(commit)) throw new Error('OpenMontage commit 必须为 40 位十六进制')
  return commit.toLowerCase()
}

export function engineRegistryPath(storageRoot: string): string {
  return resolve(storageRoot, 'openmontage', 'engines', ENGINE_REGISTRY_FILENAME)
}

function emptyRegistry(activeCommit = OPENMONTAGE_ENGINE_COMMIT): OpenMontageEngineRegistryState {
  return {
    schemaVersion: 1,
    activeCommit,
    previousCommit: null,
    updatedAt: new Date(0).toISOString(),
    history: [],
  }
}

function parseRegistry(raw: unknown): OpenMontageEngineRegistryState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  if (value.schemaVersion !== 1) return null
  if (!isEngineCommit(value.activeCommit)) return null
  const previousCommit = isEngineCommit(value.previousCommit) ? value.previousCommit.toLowerCase() : null
  const history: OpenMontageEngineActivationRecord[] = []
  if (Array.isArray(value.history)) {
    for (const item of value.history) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const row = item as Record<string, unknown>
      if (!isEngineCommit(row.commit)) continue
      const reason = row.reason
      if (reason !== 'install' && reason !== 'upgrade' && reason !== 'rollback' && reason !== 'activate') continue
      if (typeof row.activatedAt !== 'string') continue
      history.push({
        commit: row.commit.toLowerCase(),
        previousCommit: isEngineCommit(row.previousCommit) ? row.previousCommit.toLowerCase() : null,
        activatedAt: row.activatedAt,
        reason,
      })
    }
  }
  return {
    schemaVersion: 1,
    activeCommit: value.activeCommit.toLowerCase(),
    previousCommit,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date(0).toISOString(),
    history: history.slice(-MAX_HISTORY),
  }
}

export function readEngineRegistry(storageRoot: string): OpenMontageEngineRegistryState {
  try {
    const parsed = JSON.parse(readFileSync(engineRegistryPath(storageRoot), 'utf8')) as unknown
    return parseRegistry(parsed) ?? emptyRegistry()
  } catch {
    return emptyRegistry()
  }
}

export function writeEngineRegistry(storageRoot: string, state: OpenMontageEngineRegistryState): void {
  const path = engineRegistryPath(storageRoot)
  mkdirSync(resolve(path, '..'), { recursive: true })
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, path)
  } catch (cause) {
    rmSync(tmp, { force: true })
    throw cause
  }
}

export function activateEngineVersion(
  storageRoot: string,
  commit: string,
  reason: OpenMontageEngineActivationReason,
  options: { previousCommit?: string | null; now?: () => Date } = {},
): OpenMontageEngineRegistryState {
  const target = normalizeEngineCommit(commit)
  const current = readEngineRegistry(storageRoot)
  const now = (options.now ?? (() => new Date()))().toISOString()
  const previous = options.previousCommit !== undefined
    ? (options.previousCommit ? normalizeEngineCommit(options.previousCommit) : null)
    : (current.activeCommit !== target ? current.activeCommit : current.previousCommit)
  const next: OpenMontageEngineRegistryState = {
    schemaVersion: 1,
    activeCommit: target,
    previousCommit: previous,
    updatedAt: now,
    history: [
      ...current.history,
      { commit: target, previousCommit: previous, activatedAt: now, reason },
    ].slice(-MAX_HISTORY),
  }
  writeEngineRegistry(storageRoot, next)
  return next
}

export function resetEngineRegistry(storageRoot: string): void {
  rmSync(engineRegistryPath(storageRoot), { force: true })
}

function readGitHeadCommit(repoDir: string): string | null {
  const dotGit = join(repoDir, '.git')
  let gitDir = dotGit
  try {
    if (statSync(dotGit).isFile()) {
      const pointer = readFileSync(dotGit, 'utf8').trim()
      const match = /^gitdir:\s*(.+)$/i.exec(pointer)
      if (!match) return null
      gitDir = resolve(repoDir, match[1].trim())
    }
    const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim()
    if (COMMIT_PATTERN.test(head)) return head.toLowerCase()
    const ref = /^ref:\s*(\S+)$/i.exec(head)?.[1]
    if (!ref) return null
    try {
      const value = readFileSync(join(gitDir, ...ref.split('/')), 'utf8').trim()
      if (COMMIT_PATTERN.test(value)) return value.toLowerCase()
    } catch { /* try packed refs */ }
    const packed = readFileSync(join(gitDir, 'packed-refs'), 'utf8')
    for (const line of packed.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('^')) continue
      const [sha, name] = trimmed.split(/\s+/)
      if (name === ref && isEngineCommit(sha)) return sha.toLowerCase()
    }
  } catch {
    return null
  }
  return null
}

function readInstallState(engineDir: string): { status: string | null; pythonVersion: string | null; nodeVersion: string | null; finishedAt: string | null } {
  try {
    const parsed = JSON.parse(readFileSync(join(engineDir, 'install-state.json'), 'utf8')) as Record<string, unknown>
    return {
      status: typeof parsed.status === 'string' ? parsed.status : null,
      pythonVersion: typeof parsed.pythonVersion === 'string' ? parsed.pythonVersion : null,
      nodeVersion: typeof parsed.nodeVersion === 'string' ? parsed.nodeVersion : null,
      finishedAt: typeof parsed.finishedAt === 'string' ? parsed.finishedAt : null,
    }
  } catch {
    return { status: null, pythonVersion: null, nodeVersion: null, finishedAt: null }
  }
}

export function hasBasicEngineLayout(engineDir: string, platform: NodeJS.Platform = process.platform): boolean {
  const repoDir = join(engineDir, 'repo')
  const venvDir = join(engineDir, 'venv')
  const nodeDir = join(engineDir, 'node')
  if (!existsSync(repoDir) || !existsSync(venvDir) || !existsSync(nodeDir)) return false
  const python = platform === 'win32'
    ? join(venvDir, 'Scripts', 'python.exe')
    : join(venvDir, 'bin', 'python')
  if (!existsSync(python)) return false
  if (platform === 'win32') {
    if (existsSync(join(nodeDir, 'node.exe'))) return true
    try {
      return readdirSync(nodeDir).some((entry) => existsSync(join(nodeDir, entry, 'node.exe')))
    } catch {
      return false
    }
  }
  return existsSync(join(nodeDir, 'bin', 'node')) || existsSync(join(nodeDir, 'node'))
}

export function listEngineVersions(
  storageRoot: string,
  options: { platform?: NodeJS.Platform; registry?: OpenMontageEngineRegistryState } = {},
): OpenMontageEngineVersion[] {
  const registry = options.registry ?? readEngineRegistry(storageRoot)
  const platform = options.platform ?? process.platform
  const enginesDir = resolve(storageRoot, 'openmontage', 'engines')
  let entries: string[]
  try {
    entries = readdirSync(enginesDir)
  } catch {
    return []
  }
  const versions: OpenMontageEngineVersion[] = []
  for (const entry of entries) {
    if (!isEngineCommit(entry)) continue
    const engineDir = join(enginesDir, entry)
    let stat: ReturnType<typeof statSync>
    try {
      stat = statSync(engineDir)
    } catch {
      continue
    }
    if (!stat.isDirectory()) continue
    const commit = entry.toLowerCase()
    const repoCommit = readGitHeadCommit(join(engineDir, 'repo'))
    const state = readInstallState(engineDir)
    const usable = hasBasicEngineLayout(engineDir, platform) && repoCommit === commit
    versions.push({
      commit,
      path: engineDir,
      active: registry.activeCommit === commit,
      previous: registry.previousCommit === commit,
      usable,
      repoCommit,
      pythonVersion: state.pythonVersion,
      nodeVersion: state.nodeVersion,
      installedAt: state.finishedAt ?? stat.mtime.toISOString(),
      installStatus: state.status,
    })
  }
  versions.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    if (a.previous !== b.previous) return a.previous ? -1 : 1
    return (b.installedAt ?? '').localeCompare(a.installedAt ?? '')
  })
  return versions
}
