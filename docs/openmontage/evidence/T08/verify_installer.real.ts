import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { EngineManager } from '../../../../src/host/openmontage/EngineManager'
import { OpenMontageInstaller } from '../../../../src/host/openmontage/OpenMontageInstaller'
import { OPENMONTAGE_ENGINE_COMMIT, OPENMONTAGE_INSTALL_STEPS, type OpenMontageInstallStateFile } from '../../../../src/shared/openmontage/types'

function sanitizeText(value: string, replacements: Array<[string, string]>): string {
  let out = value
  for (const [from, to] of replacements) {
    if (!from) continue
    for (const variant of new Set([from, from.replace(/\\/g, '/'), from.replace(/\//g, '\\')])) {
      if (variant) out = out.split(variant).join(to)
    }
  }
  return out
}

it('installs the real pinned OpenMontage commit into an isolated temporary storage root', async () => {
  const storageRoot = mkdtempSync(join(tmpdir(), 'paipiange-om-real-'))
  const reportPath = process.env.OPENMONTAGE_T08_REPORT
  const startedAt = Date.now()
  const stages: string[] = []
  let maxProgress = 0
  let report: Record<string, unknown> = {}
  try {
    const installer = new OpenMontageInstaller({
      storageRoot,
      commit: OPENMONTAGE_ENGINE_COMMIT,
      env: process.env,
      commandTimeoutMs: 15 * 60 * 1000,
      downloadTimeoutMs: 10 * 60 * 1000,
      probeTimeoutMs: 15_000,
    })
    const first = installer.startInstall({ confirm: true })
    expect(first.status).toBe('running')
    const timer = setInterval(() => {
      const current = installer.getStatus()
      if (!current) return
      if (stages.at(-1) !== current.stage) stages.push(current.stage)
      maxProgress = Math.max(maxProgress, current.progress)
    }, 250)
    let result
    try {
      result = await installer.waitForCompletion()
    } finally {
      clearInterval(timer)
    }
    if (result && stages.at(-1) !== result.stage) stages.push(result.stage)
    maxProgress = Math.max(maxProgress, result?.progress ?? 0)
    expect(result?.error).toBeNull()
    expect(result?.status).toBe('completed')
    expect(result?.progress).toBe(100)
    expect(result?.alreadyInstalled).toBe(false)
    expect(result?.resumed).toBe(false)
    expect(result?.completedStages).toEqual([...OPENMONTAGE_INSTALL_STEPS])

    const dirs = installer.getDirectories()
    expect(existsSync(join(dirs.engines, '.staging', OPENMONTAGE_ENGINE_COMMIT))).toBe(false)
    const state = JSON.parse(readFileSync(dirs.installState, 'utf8')) as OpenMontageInstallStateFile
    expect(state.schemaVersion).toBe(1)
    expect(state.status).toBe('completed')
    expect(state.stage).toBe('completed')
    expect(state.commit).toBe(OPENMONTAGE_ENGINE_COMMIT)
    expect(state.repoUrl).toBe('https://github.com/OpenMontageInc/OpenMontage.git')
    expect(state.pythonVersion).toMatch(/^3\.11\./)
    expect(state.nodeVersion).toBe('22.23.4')
    expect(state.completedStages).toEqual([...OPENMONTAGE_INSTALL_STEPS])

    const manager = new EngineManager({
      storageRoot,
      commit: OPENMONTAGE_ENGINE_COMMIT,
      env: { ...process.env, PATH: '', Path: '' },
      resourcesPath: '',
      expectedNodeMajor: 22,
      probeTimeoutMs: 15_000,
    })
    const diagnostics = await manager.diagnose()
    expect(diagnostics.probes.repo.status).toBe('ok')
    expect(diagnostics.probes.python.status).toBe('ok')
    expect(diagnostics.probes.python.version).toMatch(/^3\.11\./)
    expect(diagnostics.probes.node.status).toBe('ok')
    expect(diagnostics.probes.node.version).toBe('v22.23.4')
    expect(diagnostics.engineReady).toBe(true)

    const pythonBinary = process.platform === 'win32' ? join(dirs.venv, 'Scripts', 'python.exe') : join(dirs.venv, 'bin', 'python')
    const pythonProbe = spawnSync(pythonBinary, ['-c', 'import yaml, pydantic, jsonschema, PIL, numpy; print("imports-ok")'], {
      env: { ...process.env, PYTHONUTF8: '1' },
      shell: false,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(pythonProbe.status).toBe(0)
    expect(pythonProbe.stdout.trim()).toContain('imports-ok')

    const composerNodeModules = join(dirs.repo, 'remotion-composer', 'node_modules')
    const remotionInstalled = existsSync(join(composerNodeModules, 'remotion', 'package.json'))
    const remotionCliInstalled = existsSync(join(composerNodeModules, '@remotion', 'cli', 'package.json'))
    expect(remotionInstalled).toBe(true)
    expect(remotionCliInstalled).toBe(true)

    const second = installer.startInstall({ confirm: true })
    expect(second.jobId).toBeTruthy()
    const repeated = await installer.waitForCompletion()
    expect(repeated?.status).toBe('completed')
    expect(repeated?.alreadyInstalled).toBe(true)
    expect(repeated?.error).toBeNull()

    report = {
      result: 'PASS',
      platform: process.platform,
      architecture: process.arch,
      commit: OPENMONTAGE_ENGINE_COMMIT,
      repoUrl: 'https://github.com/OpenMontageInc/OpenMontage.git',
      durationMs: Date.now() - startedAt,
      stagesObserved: stages,
      maxProgressObserved: maxProgress,
      finalStatus: result?.status,
      finalProgress: result?.progress,
      alreadyInstalledOnSecondRun: repeated?.alreadyInstalled === true,
      completedStages: result?.completedStages,
      warnings: (result?.warnings ?? []).map((warning) => sanitizeText(warning, [[storageRoot, '<STORAGE_ROOT>'], [tmpdir(), '<TEMP>']])),
      state: {
        schemaVersion: state.schemaVersion,
        status: state.status,
        stage: state.stage,
        commit: state.commit,
        repoUrl: state.repoUrl,
        pythonVersion: state.pythonVersion,
        nodeVersion: state.nodeVersion,
        completedStages: state.completedStages,
      },
      engineManager: {
        engineReady: diagnostics.engineReady,
        probes: {
          repo: { status: diagnostics.probes.repo.status, commitMatches: diagnostics.probes.repo.actualCommit === OPENMONTAGE_ENGINE_COMMIT },
          python: { status: diagnostics.probes.python.status, version: diagnostics.probes.python.version },
          node: { status: diagnostics.probes.node.status, version: diagnostics.probes.node.version },
        },
      },
      pythonImports: pythonProbe.stdout.trim(),
      composer: { remotionInstalled, remotionCliInstalled },
      stagingCleaned: !existsSync(join(dirs.engines, '.staging', OPENMONTAGE_ENGINE_COMMIT)),
    }
  } catch (cause) {
    report = {
      result: 'FAIL',
      platform: process.platform,
      commit: OPENMONTAGE_ENGINE_COMMIT,
      durationMs: Date.now() - startedAt,
      stagesObserved: stages,
      error: sanitizeText(cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause), [[storageRoot, '<STORAGE_ROOT>'], [tmpdir(), '<TEMP>']]),
    }
    throw cause
  } finally {
    if (reportPath) writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    rmSync(storageRoot, { recursive: true, force: true })
  }
}, 900_000)
