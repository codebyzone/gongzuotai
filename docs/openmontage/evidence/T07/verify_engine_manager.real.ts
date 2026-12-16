import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { EngineManager } from '../../../../src/host/openmontage/EngineManager'

function sanitizeTree(value: unknown, replacements: Array<[string, string]>): unknown {
  if (typeof value === 'string') {
    let out = value
    for (const [from, to] of replacements) {
      if (!from) continue
      for (const variant of new Set([from, from.replace(/\\/g, '/'), from.replace(/\//g, '\\')])) {
        if (variant) out = out.split(variant).join(to)
      }
    }
    return out
  }
  if (Array.isArray(value)) return value.map((item) => sanitizeTree(item, replacements))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeTree(item, replacements)]))
  }
  return value
}

it('probes the real local OpenMontage engine, renderer tools and Harness CLI', async () => {
  const storageRoot = process.env.OPENMONTAGE_T07_STORAGE_ROOT
  const agentExecutable = process.env.OPENMONTAGE_T07_AGENT_EXE
  const agentEntry = process.env.OPENMONTAGE_T07_AGENT_ENTRY
  expect(storageRoot, 'OPENMONTAGE_T07_STORAGE_ROOT 未设置').toBeTruthy()
  expect(agentExecutable, 'OPENMONTAGE_T07_AGENT_EXE 未设置').toBeTruthy()
  expect(agentEntry, 'OPENMONTAGE_T07_AGENT_ENTRY 未设置').toBeTruthy()

  const manager = new EngineManager({
    storageRoot: storageRoot!,
    agentExecutable,
    agentEntry,
    probeTimeoutMs: 10_000,
  })
  const diagnostics = await manager.diagnose()

  const report = sanitizeTree(
    {
      result: diagnostics.ready ? 'PASS' : 'FAIL',
      platform: diagnostics.platform,
      commit: diagnostics.commit,
      policy: diagnostics.policy,
      status: diagnostics.status,
      engineReady: diagnostics.engineReady,
      renderReady: diagnostics.renderReady,
      agentReady: diagnostics.agentReady,
      ready: diagnostics.ready,
      issues: diagnostics.issues,
      notes: diagnostics.notes,
      directories: diagnostics.directories,
      probes: {
        repo: { ...diagnostics.probes.repo, path: '<ENGINE_REPO>', actualCommit: diagnostics.probes.repo.actualCommit },
        python: { ...diagnostics.probes.python, executable: '<ENGINE_PYTHON>' },
        node: { ...diagnostics.probes.node, executable: '<ENGINE_NODE>' },
        ffmpeg: { ...diagnostics.probes.ffmpeg, executable: '<PATH_FFMPEG>' },
        ffprobe: { ...diagnostics.probes.ffprobe, executable: '<PATH_FFPROBE>' },
        agent: { ...diagnostics.probes.agent, executable: '<AGENT_EXE>', entry: '<AGENT_ENTRY>' },
      },
    },
    [
      [resolve(storageRoot!, 'openmontage'), '<STORAGE_ROOT>/openmontage'],
      [resolve(storageRoot!), '<STORAGE_ROOT>'],
      [storageRoot!, '<STORAGE_ROOT>'],
      [agentExecutable!, '<AGENT_EXE>'],
      [agentEntry!, '<AGENT_ENTRY>'],
    ],
  )

  const reportPath = process.env.OPENMONTAGE_T07_REPORT
  if (reportPath) writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')

  expect(diagnostics.policy).toEqual({ installMode: 'opt-in', autoInstall: false, modifiesGlobalPath: false })
  expect(diagnostics.probes.repo.status).toBe('ok')
  expect(diagnostics.probes.python.status).toBe('ok')
  expect(diagnostics.probes.python.version).toMatch(/^3\.11\./)
  expect(diagnostics.probes.node.status).toBe('ok')
  expect(diagnostics.probes.node.version).toMatch(/^v22\./)
  expect(diagnostics.probes.ffmpeg.status).toBe('ok')
  expect(diagnostics.probes.ffprobe.status).toBe('ok')
  expect(diagnostics.probes.agent.status).toBe('ok')
  expect(diagnostics.ready).toBe(true)
  expect(diagnostics.status).toBe('ready')
})
