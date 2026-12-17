import { describe, expect, it } from 'vitest'
import type { Backend, OpenMontageCapabilitiesResponse, OpenMontageEngineDiagnostics, OpenMontageInstallProgress } from '../hostClient'
import {
  backendHasSavedSecret,
  buildOpenMontageProbeRows,
  formatInstallProgress,
  groupOpenMontageModelConfigs,
  installStepLabel,
  probeStatusLabel,
  summarizeOpenMontageSetup,
} from './openmontageSettingsModel'

function probe(status: string) {
  return {
    status,
    executable: '/bin/tool',
    version: '1.0',
    expected: '1.0',
    message: status === 'ok' ? '正常' : '缺口',
    hint: status === 'ok' ? undefined : '请检查隔离环境',
  }
}

function engine(overrides: Partial<OpenMontageEngineDiagnostics> = {}): OpenMontageEngineDiagnostics {
  return {
    generatedAt: '2026-12-16T00:00:00.000Z',
    platform: 'win32',
    platformSupport: {
      platform: 'win32',
      arch: 'x64',
      key: 'win32-x64',
      displayName: 'Windows',
      status: 'supported',
      label: 'Windows x64 · 首版支持',
      note: '已在 Windows 实机 Harness Electron 验证插件安装/更新、引擎安装/取消/恢复与真实渲染。',
    },
    commit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
    featureFlag: { name: 'openmontage', enabled: true },
    policy: { installMode: 'opt-in', autoInstall: false, modifiesGlobalPath: false },
    directories: {},
    probes: {
      repo: {
        status: 'ok',
        path: '/data/repo',
        expectedCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
        actualCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
        message: '仓库正常',
      },
      python: probe('ok'),
      node: probe('ok'),
      ffmpeg: probe('ok'),
      ffprobe: probe('ok'),
      agent: probe('ok'),
    },
    engineReady: true,
    renderReady: true,
    agentReady: true,
    ready: true,
    status: 'ready',
    issues: [],
    notes: [],
    ...overrides,
  }
}

function install(overrides: Partial<OpenMontageInstallProgress> = {}): OpenMontageInstallProgress {
  return {
    jobId: 'job-1',
    commit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
    status: 'running',
    stage: 'installing-python',
    completedStages: ['fetching-repo', 'installing-node', 'creating-venv'],
    progress: 51.6,
    message: '正在安装 Python 依赖',
    resumed: false,
    alreadyInstalled: false,
    startedAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:10.000Z',
    finishedAt: null,
    error: null,
    warnings: [],
    ...overrides,
  }
}

const caps: OpenMontageCapabilitiesResponse = {
  capabilities: [
    { name: 'engine', available: true, reason: null },
    { name: 'render', available: true, reason: null },
    { name: 'agent', available: false, reason: '未配置 Agent Runner' },
    { name: 'paid_generation', available: false, reason: '未接入付费供应商' },
  ],
  engineReady: true,
  renderReady: true,
  agentReady: false,
  issues: [],
  notes: [],
}

describe('OpenMontage settings model', () => {
  it('classifies not_installed, install_failed, ready and agent_unavailable states', () => {
    const base = engine()
    const notInstalled = summarizeOpenMontageSetup({
      engine: engine({
        engineReady: false,
        renderReady: false,
        probes: {
          ...base.probes,
          repo: { status: 'missing', path: '/data/repo', expectedCommit: 'x', actualCommit: null, message: '未找到引擎仓库' },
        },
        issues: ['未找到引擎仓库'],
      }),
      install: null,
    })
    expect(notInstalled).toMatchObject({
      state: 'not_installed',
      label: '未安装',
      tone: 'neutral',
      installed: false,
      engineReady: false,
      issues: ['未找到引擎仓库'],
    })

    const failed = summarizeOpenMontageSetup({
      engine: null,
      install: install({ status: 'failed', error: { code: 'INSTALL_FAILED', message: '下载依赖失败' }, message: '安装失败' }),
    })
    expect(failed).toMatchObject({ state: 'install_failed', label: '安装失败', tone: 'danger', installBusy: false })
    expect(failed.description).toBe('下载依赖失败')

    const agentUnavailable = summarizeOpenMontageSetup({ engine: engine({ agentReady: false }), install: null, capabilities: caps, status: null })
    expect(agentUnavailable).toMatchObject({
      state: 'agent_unavailable',
      label: 'Agent 不可用',
      tone: 'warning',
      installed: true,
      engineReady: true,
      renderReady: true,
      agentReady: false,
    })

    const ready = summarizeOpenMontageSetup({
      engine: engine(),
      install: null,
      capabilities: {
        ...caps,
        agentReady: true,
        capabilities: caps.capabilities.map((item) => item.name === 'agent' ? { ...item, available: true, reason: null } : item),
      },
    })
    expect(ready).toMatchObject({
      state: 'ready',
      label: '已就绪',
      tone: 'success',
      installed: true,
      engineReady: true,
      renderReady: true,
      agentReady: true,
    })
  })

  it('handles running install progress and degraded render dependencies', () => {
    const running = summarizeOpenMontageSetup({ engine: engine({ engineReady: false }), install: install() })
    expect(running).toMatchObject({ state: 'installing', label: '正在安装', tone: 'active', installBusy: true })
    expect(running.description).toBe('正在安装 Python 依赖')

    const base = engine()
    const degraded = summarizeOpenMontageSetup({
      engine: engine({
        renderReady: false,
        probes: { ...base.probes, ffmpeg: probe('missing') },
        issues: ['缺少 ffmpeg'],
      }),
      install: null,
    })
    expect(degraded).toMatchObject({ state: 'degraded', label: '依赖不完整', tone: 'warning', renderReady: false })
    expect(formatInstallProgress(install({ progress: 51.6 }))).toBe(52)
    expect(formatInstallProgress(install({ progress: Number.NaN }))).toBeNull()
    expect(installStepLabel('installing-python')).toBe('安装 Python 依赖')
    expect(installStepLabel('completed')).toBe('已完成')
    expect(probeStatusLabel('version_conflict')).toBe('版本不匹配')
  })

  it('builds probe rows and groups existing backend config ids without secrets', () => {
    const rows = buildOpenMontageProbeRows(engine())
    expect(rows.map((row) => row.key)).toEqual(['repo', 'python', 'node', 'ffmpeg', 'ffprobe', 'agent'])
    expect(rows.every((row) => row.ok)).toBe(true)

    const backends: Backend[] = [
      {
        id: 'b-text',
        name: '文字后端',
        kind: 'llm-text',
        text: { model: 'chat-model', baseUrl: 'https://example.invalid', hasApiKey: true },
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'b-image',
        name: '图片后端',
        kind: 'llm-image',
        llm: { model: 'image-model', baseUrl: 'https://example.invalid', hasApiKey: false },
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'b-tts',
        name: '语音后端',
        kind: 'tts',
        tts: { protocol: 'openai', baseUrl: 'https://example.invalid', model: 'tts-model', hasApiKey: true } as Backend['tts'],
        createdAt: '',
        updatedAt: '',
      },
    ]
    expect(backendHasSavedSecret(backends[0])).toBe(true)
    expect(backendHasSavedSecret(backends[1])).toBe(false)
    const groups = groupOpenMontageModelConfigs(backends)
    expect(groups.find((group) => group.key === 'text')?.models.map((item) => item.id)).toEqual(['b-text'])
    expect(groups.find((group) => group.key === 'image')?.models.map((item) => item.id)).toEqual(['b-image'])
    expect(groups.find((group) => group.key === 'tts')?.models.map((item) => item.id)).toEqual(['b-tts'])
    expect(groups.find((group) => group.key === 'video')?.models).toEqual([])
  })
})
