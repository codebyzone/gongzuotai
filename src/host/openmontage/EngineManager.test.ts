import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EngineManager, resolveOpenMontageDirectories } from './EngineManager'
import { OPENMONTAGE_ENGINE_COMMIT } from '../../shared/openmontage/types'

const temps: string[] = []
const cleanups: Array<() => void> = []

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function writeEngineRepo(storageRoot: string, commit = OPENMONTAGE_ENGINE_COMMIT): string {
  const dirs = resolveOpenMontageDirectories(storageRoot, OPENMONTAGE_ENGINE_COMMIT)
  mkdirSync(join(dirs.repo, '.git', 'refs', 'heads'), { recursive: true })
  writeFileSync(join(dirs.repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(join(dirs.repo, '.git', 'refs', 'heads', 'main'), `${commit}\n`)
  return dirs.repo
}

function emptyEnv(): NodeJS.ProcessEnv {
  return { ...process.env, PATH: '', Path: '' }
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try { cleanup() } catch { /* best-effort */ }
  }
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('EngineManager', () => {
  it('selects private directories beneath the storage root, including spaces and Chinese paths', () => {
    const temp = tempDir('paipiange-om-paths-')
    const storageRoot = join(temp, '私有 根目录 with spaces')
    const dirs = resolveOpenMontageDirectories(storageRoot)
    expect(dirs.root).toBe(resolve(storageRoot, 'openmontage'))
    expect(dirs.repo).toBe(resolve(storageRoot, 'openmontage', 'engines', OPENMONTAGE_ENGINE_COMMIT, 'repo'))
    expect(dirs.venv).toBe(resolve(storageRoot, 'openmontage', 'engines', OPENMONTAGE_ENGINE_COMMIT, 'venv'))
    expect(dirs.node).toBe(resolve(storageRoot, 'openmontage', 'engines', OPENMONTAGE_ENGINE_COMMIT, 'node'))
    expect(dirs.projects).toBe(resolve(storageRoot, 'openmontage', 'projects'))
    expect(dirs.exports).toBe(resolve(storageRoot, 'openmontage', 'exports'))
    expect(dirs.logs).toBe(resolve(storageRoot, 'openmontage', 'logs'))
    expect(() => resolveOpenMontageDirectories(storageRoot, '../escape')).toThrow(/40 位十六进制/)
  })

  it('reports accurate missing-command diagnostics without throwing when nothing is installed', async () => {
    const temp = tempDir('paipiange-om-missing-')
    const storageRoot = join(temp, '缺 环境 目录')
    const pathBefore = process.env.PATH
    const manager = new EngineManager({
      storageRoot,
      env: emptyEnv(),
      resourcesPath: '',
      probeTimeoutMs: 1_000,
    })
    const diag = await manager.diagnose()
    expect(process.env.PATH).toBe(pathBefore)
    expect(diag.status).toBe('unavailable')
    expect(diag.ready).toBe(false)
    expect(diag.engineReady).toBe(false)
    expect(diag.renderReady).toBe(false)
    expect(diag.agentReady).toBe(false)
    expect(diag.probes.repo.status).toBe('missing')
    expect(diag.probes.python.status).toBe('missing')
    expect(diag.probes.node.status).toBe('missing')
    expect(diag.probes.ffmpeg.status).toBe('missing')
    expect(diag.probes.ffprobe.status).toBe('missing')
    expect(diag.probes.agent.status).toBe('missing')
    expect(diag.issues).toHaveLength(6)
    expect(diag.issues.join('\n')).toContain('未找到引擎仓库')
    expect(diag.issues.join('\n')).toContain('未在当前 PATH 中找到 ffmpeg')
    expect(diag.policy).toEqual({ installMode: 'opt-in', autoInstall: false, modifiesGlobalPath: false })
    expect(diag.directories.root).toBe(resolve(storageRoot, 'openmontage'))
    expect(diag.notes.join('\n')).toContain('不修改系统全局 PATH')
    expect(diag.platformSupport.key).toBe(`${process.platform}-${process.arch}`)
    expect(diag.platformSupport.status).toBe(process.platform === 'win32' && process.arch === 'x64' ? 'supported' : diag.platformSupport.status)
  })

  it('reports experimental or unsupported platform diagnostics for untested hosts', async () => {
    const cases = [
      { platform: 'darwin' as const, arch: 'arm64' as const, status: 'experimental' },
      { platform: 'linux' as const, arch: 'x64' as const, status: 'experimental' },
      { platform: 'darwin' as const, arch: 'x64' as const, status: 'unsupported' },
      { platform: 'linux' as const, arch: 'arm64' as const, status: 'unsupported' },
    ]
    for (const item of cases) {
      const manager = new EngineManager({
        storageRoot: tempDir(`paipiange-om-platform-${item.platform}-${item.arch}-`),
        platform: item.platform,
        arch: item.arch,
        env: emptyEnv(),
        resourcesPath: '',
        pythonPath: '/missing/python',
        nodePath: '/missing/node',
        ffmpegPath: '/missing/ffmpeg',
        ffprobePath: '/missing/ffprobe',
        agentExecutable: '/missing/agent',
        probeTimeoutMs: 500,
      })
      const diag = await manager.diagnose()
      expect(diag.platform).toBe(item.platform)
      expect(diag.platformSupport).toMatchObject({
        key: `${item.platform}-${item.arch}`,
        status: item.status,
      })
    }
  })

  it('detects matching, mismatched and packed-ref repo commits', async () => {
    const temp = tempDir('paipiange-om-repo-')
    const storageRoot = join(temp, 'repo with spaces')
    const repo = writeEngineRepo(storageRoot)
    const baseOptions = { storageRoot, env: emptyEnv(), resourcesPath: '', probeTimeoutMs: 1_000 }
    const matching = await new EngineManager(baseOptions).diagnose()
    expect(matching.probes.repo.status).toBe('ok')
    expect(matching.probes.repo.actualCommit).toBe(OPENMONTAGE_ENGINE_COMMIT)

    const other = 'a'.repeat(40)
    writeFileSync(join(repo, '.git', 'refs', 'heads', 'main'), `${other}\n`)
    const mismatched = await new EngineManager(baseOptions).diagnose()
    expect(mismatched.probes.repo.status).toBe('commit_mismatch')
    expect(mismatched.probes.repo.actualCommit).toBe(other)
    expect(mismatched.probes.repo.message).toContain(OPENMONTAGE_ENGINE_COMMIT)
    expect(mismatched.probes.repo.message).toContain(other)

    rmSync(join(repo, '.git', 'refs', 'heads', 'main'))
    writeFileSync(join(repo, '.git', 'packed-refs'), `# pack-refs\n${OPENMONTAGE_ENGINE_COMMIT} refs/heads/main\n`)
    const packed = await new EngineManager(baseOptions).diagnose()
    expect(packed.probes.repo.status).toBe('ok')
    expect(packed.probes.repo.actualCommit).toBe(OPENMONTAGE_ENGINE_COMMIT)
  })

  it('reports Node version conflicts with exact expected and actual versions', async () => {
    const temp = tempDir('paipiange-om-conflict-')
    const storageRoot = join(temp, 'conflict')
    const manager = new EngineManager({
      storageRoot,
      env: emptyEnv(),
      resourcesPath: '',
      nodePath: process.execPath,
      expectedNodeMajor: 999,
      probeTimeoutMs: 2_000,
    })
    const diag = await manager.diagnose()
    const node = diag.probes.node
    expect(node.status).toBe('version_conflict')
    expect(node.version).toBe(`v${process.versions.node}`)
    expect(node.expected).toBe('Node 999.x')
    expect(node.executable).toBe(process.execPath)
    expect(node.message).toContain('需要 Node 999.x')
    expect(node.message).toContain(`实际 v${process.versions.node}`)
  })

  it('executes an executable from a path containing spaces with shell disabled', async () => {
    const temp = tempDir('paipiange-om-spaces-')
    const storageRoot = join(temp, '引擎 路径 with spaces')
    const spacedDir = join(temp, 'node with spaces')
    mkdirSync(spacedDir)
    const spacedNode = join(spacedDir, process.platform === 'win32' ? 'node.exe' : 'node')
    copyFileSync(process.execPath, spacedNode)
    if (process.platform !== 'win32') chmodSync(spacedNode, 0o755)
    const major = Number(process.versions.node.split('.')[0])
    const manager = new EngineManager({
      storageRoot,
      env: emptyEnv(),
      resourcesPath: '',
      nodePath: spacedNode,
      expectedNodeMajor: major,
      probeTimeoutMs: 2_000,
    })
    const diag = await manager.diagnose()
    expect(diag.probes.node.status).toBe('ok')
    expect(diag.probes.node.executable).toBe(spacedNode)
    expect(diag.probes.node.version).toBe(`v${process.versions.node}`)
    expect(diag.probes.repo.status).toBe('missing')
  })

  it('reports a real permission denial when an executable cannot be launched', async () => {
    const temp = tempDir('paipiange-om-perm-')
    const storageRoot = join(temp, 'permission')
    const denied = join(temp, process.platform === 'win32' ? 'denied-ffmpeg.exe' : 'denied-ffmpeg')
    if (process.platform === 'win32') {
      const whereExe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe')
      copyFileSync(whereExe, denied)
      execFileSync('icacls', [denied, '/deny', '*S-1-1-0:(X)'])
      cleanups.push(() => { execFileSync('icacls', [denied, '/remove:d', '*S-1-1-0:(X)']) })
    } else {
      writeFileSync(denied, '#!/bin/sh\necho denied\n')
      chmodSync(denied, 0o000)
      cleanups.push(() => chmodSync(denied, 0o600))
    }
    const manager = new EngineManager({
      storageRoot,
      env: emptyEnv(),
      resourcesPath: '',
      ffmpegPath: denied,
      probeTimeoutMs: 2_000,
    })
    const diag = await manager.diagnose()
    expect(diag.probes.ffmpeg.status).toBe('permission_denied')
    expect(diag.probes.ffmpeg.message).toContain('权限不足')
    expect(diag.probes.ffmpeg.executable).toBe(denied)
    expect(diag.probes.ffprobe.status).toBe('missing')
  })

  it('probes the configured Harness headless Agent entry with --version only', async () => {
    const temp = tempDir('paipiange-om-agent-')
    const storageRoot = join(temp, 'agent')
    const entryDir = join(temp, 'Harness 入口 with spaces')
    mkdirSync(entryDir)
    const entry = join(entryDir, 'agent-entry.js')
    writeFileSync(entry, "console.log('0.3.0-fixture')\n")
    const manager = new EngineManager({
      storageRoot,
      env: emptyEnv(),
      resourcesPath: '',
      agentExecutable: process.execPath,
      agentEntry: entry,
      probeTimeoutMs: 2_000,
    })
    const diag = await manager.diagnose()
    expect(diag.probes.agent.name).toBe('harness-headless')
    expect(diag.probes.agent.status).toBe('ok')
    expect(diag.probes.agent.version).toBe('0.3.0-fixture')
    expect(diag.probes.agent.entry).toBe(entry)
    expect(diag.agentReady).toBe(true)
  })
})
