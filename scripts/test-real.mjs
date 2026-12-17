#!/usr/bin/env node
// 独立 opt-in 实机测试：不会被 pnpm test / CI 自动调用。
// 运行前请确认本机具备对应的 FFmpeg、Windows SAPI、已安装引擎或 bridge 目录；
// Vitest 子进程统一带 PAIPIANGE_OFFLINE=1，只允许回环 mock，禁止外部 http(s)。
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const root = process.cwd()
const vitestEntry = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
const bridgeDir = process.env.OPENMONTAGE_BRIDGE_DIR
  ?? process.env.OPENMONTAGE_T09_BRIDGE_DIR
  ?? resolve(root, '..', 'paipiange-openmontage-bridge')
const engineCommit = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const engineRoot = process.env.OPENMONTAGE_T09_ENGINE_ROOT
  ?? join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', engineCommit)

function run(command, args, options = {}) {
  console.log(`\n$ ${[command, ...args].join(' ')}`)
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...options.env },
  })
  if (result.error) {
    console.error(`无法启动命令：${result.error.message}`)
    return 127
  }
  return result.status ?? 1
}

function runVitest(label, args, env = {}) {
  if (!existsSync(vitestEntry)) {
    console.error(`未找到 Vitest 入口：${vitestEntry}，请先执行 pnpm install`)
    return 1
  }
  console.log(`\n=== ${label} ===`)
  return run(process.execPath, [vitestEntry, 'run', ...args], {
    env: { ...process.env, PAIPIANGE_OFFLINE: '1', ...env },
  })
}

function runPythonTest(label, scriptPath) {
  console.log(`\n=== ${label} ===`)
  if (!existsSync(scriptPath)) {
    console.log(`SKIP：未找到 ${scriptPath}`)
    return 0
  }
  return run(python, ['-X', 'utf8', scriptPath])
}

const suites = [
  {
    id: 'protocol',
    label: 'Bridge protocol schema fixtures（Python unittest）',
    async run() {
      console.log('\n=== Bridge protocol schema fixtures ===')
      return run(python, ['-X', 'utf8', '-m', 'unittest', 'discover', '-s', 'tests/bridge', '-p', 'test_*.py', '-v'])
    },
  },
  {
    id: 'bridge-unit',
    label: '独立 AGPL bridge 单元测试（Python）',
    async run() {
      if (!existsSync(join(bridgeDir, 'bridge', 'openmontage_bridge.py'))) {
        console.log(`SKIP：未找到本地 bridge 目录（expected ${bridgeDir}）`)
        return 0
      }
      const redact = runPythonTest('Bridge redaction tests', join(bridgeDir, 'bridge', 'tests', 'test_redact.py'))
      if (redact !== 0) return redact
      return runPythonTest('Bridge protocol/cost-gate tests', join(bridgeDir, 'bridge', 'tests', 'test_bridge_protocol.py'))
    },
  },
  {
    id: 'render',
    label: '真实 FFmpeg 高级本地渲染 E2E',
    async run() {
      return runVitest('Real local render outputs E2E', ['src/host/openmontage/RenderOutput.e2e.test.ts', '--reporter=dot'])
    },
  },
  {
    id: 'render-evidence',
    label: '生成独立真实 MP4 证据（preview + 9:16）',
    async run() {
      return runVitest(
        'Real MP4 evidence',
        ['--config', 'docs/openmontage/evidence/T54/vitest.real.config.ts', '--reporter=dot'],
        { OPENMONTAGE_T54_EVIDENCE_DIR: process.env.OPENMONTAGE_T54_EVIDENCE_DIR ?? join(root, 'docs', 'openmontage', 'evidence', 'T54', 'real-mp4') },
      )
    },
  },
  {
    id: 'media',
    label: '真实本机 FFmpeg / Windows SAPI 媒体流水线 E2E',
    async run() {
      return runVitest('Real local media pipelines E2E', [
        'src/host/openmontage/LocalizationDub.e2e.test.ts',
        'src/host/openmontage/ScreenDemo.e2e.test.ts',
        'src/host/openmontage/Spokesperson.e2e.test.ts',
        'src/host/openmontage/ClipPipeline.e2e.test.ts',
        'src/host/openmontage/MediaPipeline.e2e.test.ts',
        'src/host/openmontage/ReferenceAnalysis.e2e.test.ts',
        '--reporter=dot',
      ])
    },
  },
  {
    id: 'engine',
    label: '已安装引擎 + bridge 的真实工作流 E2E',
    async run() {
      if (!existsSync(join(engineRoot, 'repo', 'lib', 'checkpoint.py'))) {
        console.log(`SKIP：未找到已安装 OpenMontage 引擎（expected ${engineRoot}）`)
        return 0
      }
      if (!existsSync(join(bridgeDir, 'bridge', 'openmontage_bridge.py'))) {
        console.log(`SKIP：未找到本地 bridge 目录（expected ${bridgeDir}）`)
        return 0
      }
      return runVitest('Real installed engine workflow E2E', ['src/host/openmontage/Workflow.e2e.test.ts', '--reporter=dot'], {
        OPENMONTAGE_T24_ENGINE_ROOT: engineRoot,
        OPENMONTAGE_T24_BRIDGE_DIR: bridgeDir,
      })
    },
  },
  {
    id: 'bridge-real',
    label: '真实 bridge 子进程协议/工具/检查点验证（T09 脚本）',
    async run() {
      if (!existsSync(join(engineRoot, 'repo', 'lib', 'checkpoint.py'))) {
        console.log(`SKIP：未找到已安装 OpenMontage 引擎（expected ${engineRoot}）`)
        return 0
      }
      if (!existsSync(join(bridgeDir, 'bridge', 'openmontage_bridge.py'))) {
        console.log(`SKIP：未找到本地 bridge 目录（expected ${bridgeDir}）`)
        return 0
      }
      return runVitest(
        'Real bridge handshake/tool execution',
        ['--config', 'docs/openmontage/evidence/T09/vitest.real.config.ts', '--reporter=dot'],
        {
          OPENMONTAGE_T09_ENGINE_ROOT: engineRoot,
          OPENMONTAGE_T09_BRIDGE_DIR: bridgeDir,
          OPENMONTAGE_T09_REPORT: process.env.OPENMONTAGE_T09_REPORT ?? join(root, 'docs', 'openmontage', 'evidence', 'T54', 'real-bridge-report.json'),
        },
      )
    },
  },
]

function parseArgs(argv) {
  const selected = []
  let dryRun = false
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--list') {
      console.log('可用 suite：')
      for (const suite of suites) console.log(`  ${suite.id.padEnd(16)} ${suite.label}`)
      process.exit(0)
    }
    if (arg === '--dry-run') {
      dryRun = true
      continue
    }
    if (arg === '--suite' || arg === '--only') {
      const value = argv[i + 1]
      if (!value) {
        console.error('缺少 suite 名称；使用 --list 查看可用 suite')
        process.exit(2)
      }
      selected.push(...value.split(',').filter(Boolean))
      i += 1
      continue
    }
    if (!arg.startsWith('-')) {
      selected.push(...arg.split(',').filter(Boolean))
      continue
    }
    console.error(`未知参数：${arg}`)
    process.exit(2)
  }
  const ids = selected.length > 0 ? selected : suites.map((suite) => suite.id)
  const unknown = ids.filter((id) => !suites.some((suite) => suite.id === id))
  if (unknown.length > 0) {
    console.error(`未知 suite：${unknown.join(', ')}；使用 --list 查看可用 suite`)
    process.exit(2)
  }
  return { ids, dryRun }
}

const { ids, dryRun } = parseArgs(process.argv.slice(2))
console.log(`实机测试（opt-in）：${ids.join(', ')}`)
if (dryRun) {
  for (const suite of suites.filter((entry) => ids.includes(entry.id))) {
    console.log(`- ${suite.id}: ${suite.label}`)
  }
  process.exit(0)
}

const results = []
for (const suite of suites.filter((entry) => ids.includes(entry.id))) {
  console.log(`\n=== [${suite.id}] ${suite.label} ===`)
  const startedAt = Date.now()
  const status = await suite.run()
  results.push({ id: suite.id, status, durationMs: Date.now() - startedAt })
}

console.log('\n=== 实机测试结果 ===')
for (const result of results) {
  console.log(`${result.status === 0 ? 'PASS' : 'FAIL'}  ${result.id.padEnd(16)} ${(result.durationMs / 1000).toFixed(1)}s`)
}
const failed = results.filter((result) => result.status !== 0)
if (failed.length > 0) {
  console.error(`\n失败 suite：${failed.map((result) => result.id).join(', ')}`)
  process.exit(1)
}
