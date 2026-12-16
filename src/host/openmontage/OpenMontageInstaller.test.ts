import { createHash } from 'node:crypto'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, chmodSync, cpSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ApiDeps } from '../api/routes/shared'
import { registerOpenMontageRoutes } from '../api/routes/openmontage'
import { EngineManager } from './EngineManager'
import { OpenMontageInstallFailure, OpenMontageInstaller, type NodeDistribution } from './OpenMontageInstaller'

const temps: string[] = []
const servers: Server[] = []
const cleanups: Array<() => void> = []
let archiveDir = ''
let archivePath = ''
let fastDistribution: NodeDistribution
let fastServer: Server
let fastBaseUrl = ''
let fixtureRepoPath = ''
let fixtureCommit = ''
let fixtureUrl = ''

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function runGit(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function createFixtureRepo(): { path: string; commit: string; url: string } {
  const root = tempDir('paipiange-om-fixture-')
  const repo = join(root, 'fixture repo 中文 with spaces')
  mkdirSync(join(repo, 'remotion-composer'), { recursive: true })
  writeFileSync(join(repo, '.python-version'), '3.11\n')
  writeFileSync(join(repo, '.node-version'), `${process.versions.node}\n`)
  writeFileSync(join(repo, 'requirements.txt'), '# fixture has no third-party Python packages\n')
  writeFileSync(join(repo, 'remotion-composer', 'package.json'), '{"name":"fixture-composer","version":"1.0.0"}\n')
  writeFileSync(join(repo, 'remotion-composer', 'package-lock.json'), `${JSON.stringify({
    name: 'fixture-composer',
    version: '1.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: { '': { name: 'fixture-composer', version: '1.0.0' } },
  }, null, 2)}\n`)
  writeFileSync(join(repo, 'README.md'), 'deterministic installer fixture\n')
  runGit(repo, ['init', '-q'])
  runGit(repo, ['config', 'user.email', 'fixture@example.invalid'])
  runGit(repo, ['config', 'user.name', 'Fixture'])
  runGit(repo, ['add', '.'])
  runGit(repo, ['commit', '-q', '-m', 'fixture baseline'])
  runGit(repo, ['config', 'uploadpack.allowAnySHA1InWant', 'true'])
  const commit = runGit(repo, ['rev-parse', 'HEAD'])
  return { path: repo, commit, url: pathToFileURL(repo).href }
}

function startFileServer(filePath: string): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer((req, res) => {
    if (req.url !== '/node-archive') {
      res.statusCode = 404
      res.end('not found')
      return
    }
    res.setHeader('content-type', 'application/octet-stream')
    res.setHeader('content-length', String(readFileSync(filePath).length))
    createReadStream(filePath).pipe(res)
  })
  servers.push(server)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
    })
  })
}

function sha256File(filePath: string): string {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

function createNodeArchive(root: string): { archivePath: string; rootDir: string; sha256: string } {
  const rootDir = `node-v${process.versions.node}-test-${process.platform}-${process.arch}`
  const unpacked = join(root, rootDir)
  if (process.platform === 'win32') {
    mkdirSync(unpacked, { recursive: true })
    copyFileSync(process.execPath, join(unpacked, 'node.exe'))
    cpSync(join(process.execPath, '..', 'node_modules', 'npm'), join(unpacked, 'node_modules', 'npm'), { recursive: true })
  } else {
    mkdirSync(join(unpacked, 'bin'), { recursive: true })
    copyFileSync(process.execPath, join(unpacked, 'bin', 'node'))
    chmodSync(join(unpacked, 'bin', 'node'), 0o755)
    const npmSource = existsSync(join(process.execPath, '..', '..', 'lib', 'node_modules', 'npm'))
      ? join(process.execPath, '..', '..', 'lib', 'node_modules', 'npm')
      : join(process.execPath, '..', 'node_modules', 'npm')
    if (existsSync(npmSource)) cpSync(npmSource, join(unpacked, 'lib', 'node_modules', 'npm'), { recursive: true })
  }
  const extension = process.platform === 'win32' ? 'zip' : 'tar.gz'
  const archive = join(root, `node-v${process.versions.node}-test.${extension}`)
  const tar = process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar'
  const args = process.platform === 'win32'
    ? ['-a', '-cf', archive, '-C', root, rootDir]
    : ['-czf', archive, '-C', root, rootDir]
  execFileSync(tar, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  return { archivePath: archive, rootDir, sha256: sha256File(archive) }
}

function baseOptions(storageRoot: string, overrides: Record<string, unknown> = {}) {
  return {
    storageRoot,
    commit: fixtureCommit,
    repoUrl: fixtureUrl,
    allowLocalRepo: true,
    env: process.env,
    nodeDistribution: {
      ...fastDistribution,
      url: `${fastBaseUrl}/node-archive`,
    },
    expectedNodeVersion: process.versions.node,
    expectedNodeMajor: Number(process.versions.node.split('.')[0]),
    pipUpgradeSpec: null,
    commandTimeoutMs: 120_000,
    downloadTimeoutMs: 20_000,
    probeTimeoutMs: 10_000,
    ...overrides,
  }
}

function pythonBootstrapAvailable(): boolean {
  const probe = spawnSync('uv', ['venv', '--help'], { shell: false, encoding: 'utf8' })
  if (probe.status === 0) {
    const find = spawnSync('uv', ['python', 'find', '3.11'], { shell: false, encoding: 'utf8' })
    return find.status === 0
  }
  return false
}

const canBootstrapPython = pythonBootstrapAvailable()

beforeAll(async () => {
  archiveDir = tempDir('paipiange-om-node-archive-')
  const created = createNodeArchive(archiveDir)
  archivePath = created.archivePath
  fastDistribution = {
    archiveName: created.archivePath.split(/[\\/]/).pop() ?? 'node-test.archive',
    url: '',
    sha256: created.sha256,
    rootDir: created.rootDir,
  }
  const { server, baseUrl } = await startFileServer(archivePath)
  fastServer = server
  fastBaseUrl = baseUrl
  const fixture = createFixtureRepo()
  fixtureRepoPath = fixture.path
  fixtureCommit = fixture.commit
  fixtureUrl = fixture.url
}, 120_000)

afterAll(async () => {
  await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try { cleanup() } catch { /* best-effort */ }
  }
})

describe('OpenMontageInstaller', () => {
  it('rejects invalid commit parameters and untrusted repository sources', async () => {
    expect(() => new OpenMontageInstaller({ storageRoot: tempDir('paipiange-om-bad-commit-'), commit: '../escape' })).toThrow(/40 位十六进制/)
    const storageRoot = tempDir('paipiange-om-untrusted-')
    const installer = new OpenMontageInstaller(baseOptions(storageRoot, { repoUrl: 'https://evil.example.invalid/OpenMontage.git', allowLocalRepo: false }))
    expect(() => installer.startInstall({ confirm: false })).toThrow(OpenMontageInstallFailure)
    installer.startInstall({ confirm: true })
    const result = await installer.waitForCompletion()
    expect(result?.status).toBe('failed')
    expect(result?.error?.code).toBe('UNTRUSTED_REPO')
    expect(existsSync(join(storageRoot, 'openmontage', 'engines', fixtureCommit))).toBe(false)
  }, 60_000)

  it.skipIf(!canBootstrapPython)('installs a fixed commit into a private staging directory, validates it and activates it on Windows/Chinese paths', async () => {
    const storageRoot = join(tempDir('paipiange-om-install-'), '私有 存储 root with spaces')
    const installer = new OpenMontageInstaller(baseOptions(storageRoot))
    expect(installer.getStatus()).toBeNull()
    const started = installer.startInstall({ confirm: true })
    expect(started.status).toBe('running')
    const result = await installer.waitForCompletion()
    expect(result?.error).toBeNull()
    expect(result?.status).toBe('completed')
    expect(result?.error).toBeNull()
    expect(result?.progress).toBe(100)
    expect(result?.alreadyInstalled).toBe(false)
    expect(result?.completedStages).toEqual([
      'fetching-repo',
      'installing-node',
      'creating-venv',
      'installing-python',
      'installing-composer',
      'validating',
      'activating',
    ])
    const dirs = installer.getDirectories()
    expect(existsSync(join(dirs.root, 'engines', '.staging', fixtureCommit))).toBe(false)
    expect(runGit(dirs.repo, ['rev-parse', 'HEAD'])).toBe(fixtureCommit)
    expect(runGit(dirs.repo, ['remote', 'get-url', 'origin'])).toBe(fixtureUrl)
    expect(existsSync(dirs.installState)).toBe(true)
    const state = JSON.parse(readFileSync(dirs.installState, 'utf8')) as { schemaVersion: number; status: string; commit: string; pythonVersion: string; nodeVersion: string }
    expect(state).toMatchObject({ schemaVersion: 1, status: 'completed', commit: fixtureCommit })
    expect(state.pythonVersion).toMatch(/^3\.11\./)
    expect(state.nodeVersion).toBe(process.versions.node)

    const manager = new EngineManager({
      storageRoot,
      commit: fixtureCommit,
      env: { ...process.env, PATH: '', Path: '' },
      resourcesPath: '',
      expectedNodeMajor: Number(process.versions.node.split('.')[0]),
      probeTimeoutMs: 5_000,
    })
    const diagnostics = await manager.diagnose()
    expect(diagnostics.probes.repo.status).toBe('ok')
    expect(diagnostics.probes.python.status).toBe('ok')
    expect(diagnostics.probes.node.status).toBe('ok')

    const second = installer.startInstall({ confirm: true })
    expect(second.jobId).toBeTruthy()
    const repeated = await installer.waitForCompletion()
    expect(repeated?.status).toBe('completed')
    expect(repeated?.alreadyInstalled).toBe(true)
    expect(repeated?.resumed).toBe(false)
  }, 180_000)

  it.skipIf(!canBootstrapPython)('does not activate an incompatible Node or Python version and preserves the previously active engine', async () => {
    const storageRoot = tempDir('paipiange-om-conflict-install-')
    const good = new OpenMontageInstaller(baseOptions(storageRoot))
    good.startInstall({ confirm: true })
    const installed = await good.waitForCompletion()
    expect(installed?.status).toBe('completed')
    const dirs = good.getDirectories()
    const originalState = readFileSync(dirs.installState, 'utf8')
    writeFileSync(join(dirs.engine, 'active-marker.txt'), 'keep-me')

    const badNode = new OpenMontageInstaller(baseOptions(storageRoot, {
      expectedNodeVersion: '1.2.3',
      expectedNodeMajor: 1,
    }))
    badNode.startInstall({ confirm: true, reinstall: true })
    const nodeFailed = await badNode.waitForCompletion()
    expect(nodeFailed?.status).toBe('failed')
    expect(nodeFailed?.error?.code).toBe('VERSION_CONFLICT')
    expect(nodeFailed?.error?.message).toContain('Node 版本不兼容')
    expect(readFileSync(join(dirs.engine, 'active-marker.txt'), 'utf8')).toBe('keep-me')
    expect(readFileSync(dirs.installState, 'utf8')).toBe(originalState)
    expect(existsSync(join(dirs.engines, '.backups'))).toBe(false)

    const badPython = new OpenMontageInstaller(baseOptions(storageRoot, {
      expectedPythonVersion: '3.99',
      venvCreator: { command: 'uv', args: ['venv', '--python', '3.11'] },
    }))
    badPython.startInstall({ confirm: true, reinstall: true })
    const pythonFailed = await badPython.waitForCompletion()
    expect(pythonFailed?.status).toBe('failed')
    expect(pythonFailed?.error?.code).toBe('PYTHON_BOOTSTRAP_FAILED')
    expect(pythonFailed?.error?.message).toContain('版本不兼容')
    expect(readFileSync(join(dirs.engine, 'active-marker.txt'), 'utf8')).toBe('keep-me')
    expect(readFileSync(dirs.installState, 'utf8')).toBe(originalState)
    expect(existsSync(join(dirs.engines, '.backups'))).toBe(false)
    expect(existsSync(join(dirs.root, 'engines', '.staging', fixtureCommit))).toBe(false)
  }, 180_000)

  it.skipIf(!canBootstrapPython)('rejects a checksum mismatch, cleans staging, and allows a later clean reinstall', async () => {
    const storageRoot = tempDir('paipiange-om-checksum-')
    const bad = new OpenMontageInstaller(baseOptions(storageRoot, {
      nodeDistribution: {
        ...fastDistribution,
        url: `${fastBaseUrl}/node-archive`,
        sha256: '0'.repeat(64),
      },
    }))
    bad.startInstall({ confirm: true })
    const failed = await bad.waitForCompletion()
    expect(failed?.status).toBe('failed')
    expect(failed?.error?.code).toBe('CHECKSUM_MISMATCH')
    expect(existsSync(join(storageRoot, 'openmontage', 'engines', fixtureCommit))).toBe(false)
    expect(existsSync(join(storageRoot, 'openmontage', 'engines', '.staging', fixtureCommit))).toBe(false)

    const good = new OpenMontageInstaller(baseOptions(storageRoot))
    good.startInstall({ confirm: true })
    const installed = await good.waitForCompletion()
    expect(installed?.status).toBe('completed')
    expect(existsSync(join(storageRoot, 'openmontage', 'engines', fixtureCommit, 'repo', 'README.md'))).toBe(true)
  }, 180_000)

  it.skipIf(!canBootstrapPython)('cancels an in-flight download, removes staging and exposes progress through authenticated routes', async () => {
    const slow = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '99999999' })
      res.write(Buffer.alloc(1024))
    })
    servers.push(slow)
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve))
    const slowUrl = `http://127.0.0.1:${(slow.address() as AddressInfo).port}/node-archive`
    const storageRoot = tempDir('paipiange-om-cancel-')
    const installer = new OpenMontageInstaller(baseOptions(storageRoot, {
      nodeDistribution: { ...fastDistribution, url: slowUrl, sha256: fastDistribution.sha256 },
      downloadTimeoutMs: 10 * 60 * 1000,
    }))

    const routes = new Map<string, (request: Request) => Promise<Response> | Response>()
    const fakeEngine = new EngineManager({
      storageRoot,
      commit: fixtureCommit,
      env: { ...process.env, PATH: '', Path: '' },
      resourcesPath: '',
      probeTimeoutMs: 500,
    })
    registerOpenMontageRoutes({ openmontageEngine: fakeEngine, openmontageInstaller: installer } as unknown as ApiDeps, (path, _methods, handler) => {
      routes.set(path, handler)
    })
    const statusRoute = routes.get('/api/paipiange.openmontage.install')!
    const cancelRoute = routes.get('/api/paipiange.openmontage.install.cancel')!
    expect((await statusRoute(new Request('http://local/api/paipiange.openmontage.install'))).status).toBe(200)
    const unconfirmed = await statusRoute(new Request('http://local/api/paipiange.openmontage.install', {
      method: 'POST',
      body: JSON.stringify({ confirm: false }),
    }))
    expect(unconfirmed.status).toBe(422)
    const started = await statusRoute(new Request('http://local/api/paipiange.openmontage.install', {
      method: 'POST',
      body: JSON.stringify({ confirm: true }),
    }))
    expect(started.status).toBe(202)
    const startedJson = await started.json() as { install: { jobId: string; status: string } }
    expect(startedJson.install.jobId).toBeTruthy()

    const deadline = Date.now() + 20_000
    let running = installer.getStatus()
    while (Date.now() < deadline && running?.stage !== 'installing-node') {
      await new Promise((resolve) => setTimeout(resolve, 100))
      running = installer.getStatus()
    }
    expect(running?.stage).toBe('installing-node')
    expect(running?.completedStages).toContain('fetching-repo')
    const cancelResponse = await cancelRoute(new Request('http://local/api/paipiange.openmontage.install.cancel', { method: 'POST' }))
    expect(cancelResponse.status).toBe(200)
    const cancelledJson = await cancelResponse.json() as { install: { status: string; error: { code: string } | null } }
    expect(cancelledJson.install.status).toBe('cancelled')
    expect(cancelledJson.install.error?.code).toBe('CANCELLED')
    expect(existsSync(join(storageRoot, 'openmontage', 'engines', '.staging', fixtureCommit))).toBe(false)
    expect(existsSync(join(storageRoot, 'openmontage', 'engines', fixtureCommit))).toBe(false)
    const activeStatus = await statusRoute(new Request('http://local/api/paipiange.openmontage.install'))
    const activeJson = await activeStatus.json() as { install: { status: string; progress: number } }
    expect(activeJson.install.status).toBe('cancelled')
    expect(activeJson.install.progress).toBeGreaterThan(0)
    expect(existsSync(join(storageRoot, 'openmontage', 'engines', fixtureCommit))).toBe(false)
  }, 60_000)

  it.skipIf(!canBootstrapPython)('resumes a staging install after abrupt process termination without refetching the repo', async () => {
    const slow = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '99999999' })
      res.write(Buffer.alloc(1024))
    })
    servers.push(slow)
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve))
    const slowUrl = `http://127.0.0.1:${(slow.address() as AddressInfo).port}/node-archive`
    const storageRoot = tempDir('paipiange-om-resume-')
    const progressFile = join(tempDir('paipiange-om-resume-progress-'), 'progress.json')
    const childOptions = baseOptions(storageRoot, {
      nodeDistribution: { ...fastDistribution, url: slowUrl, sha256: fastDistribution.sha256 },
      downloadTimeoutMs: 10 * 60 * 1000,
    })
    const child = spawn(process.execPath, [
      join(process.cwd(), 'node_modules', 'vitest', 'vitest.mjs'),
      'run',
      'src/host/openmontage/OpenMontageInstaller.resume.runner.test.ts',
    ], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PAIPIANGGE_OPENMONTAGE_RESUME_CONFIG: JSON.stringify({ progressFile, options: childOptions }),
      },
      shell: false,
      windowsHide: true,
      stdio: 'ignore',
    })
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    const stagingDir = join(storageRoot, 'openmontage', 'engines', '.staging', fixtureCommit)
    const stagingRepo = join(stagingDir, 'repo')
    const stagingState = join(stagingDir, 'install-state.json')
    try {
      const deadline = Date.now() + 60_000
      let ready = false
      while (Date.now() < deadline) {
        let progressStage: string | undefined
        try {
          const progress = JSON.parse(readFileSync(progressFile, 'utf8')) as { stage?: string; completedStages?: string[] } | null
          if (progress?.stage === 'installing-node' && progress.completedStages?.includes('fetching-repo')) progressStage = progress.stage
        } catch { /* progress not written yet */ }
        let persistedStage: string | undefined
        let persistedCompleted: string[] = []
        try {
          const persisted = JSON.parse(readFileSync(stagingState, 'utf8')) as { stage?: string; completedStages?: string[] }
          persistedStage = persisted.stage
          persistedCompleted = persisted.completedStages ?? []
        } catch { /* state not written yet */ }
        if (progressStage === 'installing-node' && existsSync(join(stagingRepo, '.git')) && persistedStage === 'installing-node' && persistedCompleted.includes('fetching-repo')) {
          ready = true
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      expect(ready).toBe(true)
      writeFileSync(join(stagingRepo, 'resume-marker.txt'), 'kept-across-restart\n')
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' })
      } else {
        child.kill('SIGKILL')
      }
      await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 5_000))])
    } finally {
      if (child.exitCode === null) {
        try {
          if (process.platform === 'win32') {
            spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' })
          } else {
            child.kill('SIGKILL')
          }
        } catch { /* best-effort */ }
      }
    }

    expect(existsSync(stagingState)).toBe(true)
    const interrupted = JSON.parse(readFileSync(stagingState, 'utf8')) as { status: string; stage: string; completedStages: string[] }
    expect(interrupted.status).toBe('in_progress')
    expect(interrupted.stage).toBe('installing-node')
    expect(interrupted.completedStages).toEqual(['fetching-repo'])
    expect(runGit(stagingRepo, ['rev-parse', 'HEAD'])).toBe(fixtureCommit)

    const resumedInstaller = new OpenMontageInstaller(baseOptions(storageRoot))
    resumedInstaller.startInstall({ confirm: true })
    const result = await resumedInstaller.waitForCompletion()
    expect(result?.error).toBeNull()
    expect(result?.status).toBe('completed')
    expect(result?.resumed).toBe(true)
    const dirs = resumedInstaller.getDirectories()
    expect(readFileSync(join(dirs.repo, 'resume-marker.txt'), 'utf8')).toBe('kept-across-restart\n')
    expect(runGit(dirs.repo, ['rev-parse', 'HEAD'])).toBe(fixtureCommit)
    expect(existsSync(join(dirs.engines, '.staging', fixtureCommit))).toBe(false)
  }, 180_000)

  it('does not require Python or spawn installation while the workbench starts', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
    const all = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
    expect(Object.keys(all).filter((name) => /python|uv|pip/i.test(name))).toEqual([])
    const installer = new OpenMontageInstaller({ storageRoot: tempDir('paipiange-om-lazy-') })
    expect(installer.getStatus()).toBeNull()
  })
})
