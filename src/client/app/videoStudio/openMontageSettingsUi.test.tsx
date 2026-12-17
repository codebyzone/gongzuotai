import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Backend, OpenMontageCapabilitiesResponse, OpenMontageEngineDiagnostics, OpenMontageInstallProgress, OpenMontageProjectBackupSummary, OpenMontageProjectRecord, OpenMontageVersionsSnapshot } from '../hostClient'
import { OpenMontageSettingsView } from './OpenMontageSettingsPanel'

function probe(status: string, message = status === 'ok' ? '正常' : '未找到') {
  return { status, executable: status === 'ok' ? '/bin/tool' : null, version: status === 'ok' ? '1.0' : null, expected: '1.0', message, hint: status === 'ok' ? undefined : '请检查隔离环境' }
}

function engine(overrides: Partial<OpenMontageEngineDiagnostics> = {}): OpenMontageEngineDiagnostics {
  const base: OpenMontageEngineDiagnostics = {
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
      repo: { status: 'ok', path: '/data/repo', expectedCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41', actualCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41', message: '仓库正常' },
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
  }
  return { ...base, ...overrides }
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

const capabilities: OpenMontageCapabilitiesResponse = {
  capabilities: [
    { name: 'engine', available: true, reason: null },
    { name: 'render', available: true, reason: null },
    { name: 'agent', available: false, reason: '未配置 OpenMontage Agent Runner' },
    { name: 'paid_generation', available: false, reason: '付费生成供应商尚未接入' },
  ],
  engineReady: true,
  renderReady: true,
  agentReady: false,
  issues: [],
  notes: ['仅本地读取与预检'],
  capabilitySource: 'upstream-registry',
  capabilityGeneratedAt: '2026-12-16T00:00:00.000Z',
  capabilityCached: false,
  renderers: { ffmpeg: true, remotion: false, hyperframes: true },
  tools: {
    image_selector: { available: false, status: 'missing', provider: null, capability: 'image', runtime: null },
    video_compose: { available: true, status: 'ready', provider: 'ffmpeg', capability: 'video', runtime: 'local' },
  },
  capabilitySummary: [
    { capability: 'image', configured: 0, total: 1, availableProviders: [], unavailableProviders: ['image_selector'] },
  ],
  runtimeWarnings: ['hyperframes: 示例警告'],
  paidCalls: false,
}

const backends: Backend[] = [
  { id: 'backend-text-id', name: '测试文字模型', kind: 'llm-text', text: { model: 'chat-model', baseUrl: 'https://example.invalid', hasApiKey: true }, createdAt: '', updatedAt: '' },
  { id: 'backend-image-id', name: '测试图片模型', kind: 'llm-image', llm: { model: 'image-model', baseUrl: 'https://example.invalid', hasApiKey: false }, createdAt: '', updatedAt: '' },
]

const ACTIVE = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const PREVIOUS = 'a'.repeat(40)
const NEXT = 'b'.repeat(40)

function versions(overrides: Partial<OpenMontageVersionsSnapshot> = {}): OpenMontageVersionsSnapshot {
  return {
    storageAvailable: true,
    activeCommit: ACTIVE,
    previousCommit: PREVIOUS,
    versions: [
      { commit: ACTIVE, path: '/data/versions/active', active: true, previous: false, usable: true, repoCommit: ACTIVE, pythonVersion: '3.11', nodeVersion: '22.0.0', installedAt: '2026-12-16T01:00:00.000Z', installStatus: 'completed' },
      { commit: PREVIOUS, path: '/data/versions/previous', active: false, previous: true, usable: true, repoCommit: PREVIOUS, pythonVersion: '3.11', nodeVersion: '22.0.0', installedAt: '2026-12-15T01:00:00.000Z', installStatus: 'completed' },
    ],
    install: null,
    operation: null,
    canRollback: true,
    notes: ['项目会固定 engine commit，旧项目继续按其固定版本恢复。'],
    ...overrides,
  }
}

const project: OpenMontageProjectRecord = {
  id: 'project-1',
  title: '旧项目',
  pipeline: 'explainer',
  engineCommit: PREVIOUS,
  manifestHash: 'm'.repeat(64),
  agentKind: 'runner',
  revision: 3,
  status: 'failed',
  currentStage: 'compose',
  sourceType: null,
  sourceId: null,
  sourceRevision: null,
  settings: {} as OpenMontageProjectRecord['settings'],
  createdAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
  archivedAt: null,
}

const backup: OpenMontageProjectBackupSummary = {
  id: 'backup-1',
  projectId: 'project-1',
  title: '旧项目',
  pipeline: 'explainer',
  engineCommit: PREVIOUS,
  projectRevision: 3,
  createdAt: '2026-12-16T02:00:00.000Z',
  label: '升级前',
  counts: { files: 7, totalBytes: 2 * 1024 * 1024, artifacts: 4, stages: 5, renderOutputs: 2, mp4Files: 1, checkpointFiles: 3 },
}

function render(overrides: Partial<Parameters<typeof OpenMontageSettingsView>[0]> = {}) {
  return renderToStaticMarkup(
    <OpenMontageSettingsView
      engine={engine()}
      install={null}
      capabilities={capabilities}
      backends={backends}
      {...overrides}
    />,
  )
}

describe('OpenMontage settings panel UI', () => {
  it('renders the not installed state with an explicit install confirmation action', () => {
    const base = engine()
    const html = render({
      engine: engine({
        engineReady: false,
        renderReady: false,
        probes: { ...base.probes, repo: { status: 'missing', path: '/data/repo', expectedCommit: 'x', actualCommit: null, message: '未找到隔离引擎仓库' } },
        issues: ['未找到隔离引擎仓库'],
      }),
      capabilities: null,
    })
    expect(html).toContain('OpenMontage 引擎与供应商')
    expect(html).toContain('未安装')
    expect(html).toContain('未找到隔离引擎仓库')
    expect(html).toContain('确认安装引擎')
    expect(html).toContain('卸载影响说明')
    expect(html).toContain('pa-om-settings')
    expect(html).toContain('平台支持')
    expect(html).toContain('Windows x64 · 首版支持')
    expect(html).not.toContain('type="password"')
    expect(html).not.toMatch(/<input\b/)
  })

  it('renders the install failed state with progress error and warnings', () => {
    const html = render({
      engine: engine({ engineReady: false, renderReady: false, issues: ['安装失败后未找到引擎仓库'] }),
      install: install({
        status: 'failed',
        stage: 'failed',
        progress: 40,
        message: '安装任务失败，已保留旧版本',
        error: { code: 'DEPENDENCY_INSTALL_FAILED', message: 'pip 安装依赖超时' },
        warnings: ['已保留旧版本备份'],
      }),
    })
    expect(html).toContain('安装失败')
    expect(html).toContain('DEPENDENCY_INSTALL_FAILED')
    expect(html).toContain('pip 安装依赖超时')
    expect(html).toContain('已保留旧版本备份')
    expect(html).toContain('安装任务失败，已保留旧版本')
  })

  it('renders the ready state with real capabilities and existing backend ids without keys', () => {
    const html = render({
      capabilities: {
        ...capabilities,
        agentReady: true,
        capabilities: capabilities.capabilities.map((item) => item.name === 'agent' ? { ...item, available: true, reason: null } : item),
      },
    })
    expect(html).toContain('已就绪')
    expect(html).toContain('重新安装引擎')
    expect(html).toContain('upstream-registry')
    expect(html).toContain('ffmpeg · 可用')
    expect(html).toContain('remotion · 不可用')
    expect(html).toContain('image_selector')
    expect(html).toContain('backend-text-id')
    expect(html).toContain('backend-image-id')
    expect(html).toContain('已有密钥')
    expect(html).toContain('无密钥')
    expect(html).toContain('href="#pa-backend-manager"')
    expect(html).not.toContain('type="password"')
    expect(html).not.toMatch(/<input\b/)
    expect(html).not.toContain('apiKey:')
  })

  it('renders the video selector cancel-unsupported flag and note explicitly', () => {
    const cancelNote = 'Muse2API 当前协议未提供视频任务取消端点；取消本地等待不会取消远端任务，重跑会继续查询同一远端任务'
    const html = render({
      capabilities: {
        ...capabilities,
        tools: {
          ...capabilities.tools,
          video_selector: {
            available: true,
            status: 'available',
            provider: 'muse2api:backend-10',
            capability: 'video',
            runtime: 'host-muse-gateway',
            cancelSupported: false,
            cancelNote,
          },
        },
        runtimeWarnings: [`视频工具 video_selector（provider muse2api:backend-10）不支持远端取消：${cancelNote}`],
      },
    })
    expect(html).toContain('video_selector')
    expect(html).toContain('muse2api:backend-10')
    expect(html).toContain('取消：不支持')
    expect(html).toContain(cancelNote)
    expect(html).toContain('不支持远端取消')
    expect(html).not.toContain('apiKey')
  })

  it('renders the tts selector external-send consent flag explicitly', () => {
    const html = render({
      capabilities: {
        ...capabilities,
        tools: {
          ...capabilities.tools,
          tts_selector: {
            available: true,
            status: 'available',
            provider: 'tts-backend-9',
            capability: 'tts',
            runtime: 'host-tts-gateway',
            requiresConsent: true,
          },
        },
      },
    })
    expect(html).toContain('tts_selector')
    expect(html).toContain('tts-backend-9')
    expect(html).toContain('需项目外发授权（ttsRemoteConsent）')
    expect(html).not.toContain('apiKey')
  })

  it('renders the agent unavailable state without faking agent readiness', () => {
    const html = render({ capabilities })
    expect(html).toContain('Agent 不可用')
    expect(html).toContain('未配置 OpenMontage Agent Runner')
    expect(html).toContain('Agent 运行器')
    expect(html).toContain('不可用')
    expect(html).not.toContain('所有能力已就绪')
  })

  it('marks experimental macOS/Linux platforms and disables install on unsupported platforms', () => {
    const experimental = render({
      engine: engine({
        platform: 'linux',
        platformSupport: {
          platform: 'linux',
          arch: 'x64',
          key: 'linux-x64',
          displayName: 'Linux',
          status: 'experimental',
          label: 'Linux x64 · 实验性（未实机验证）',
          note: '已配置固定校验值的隔离 Node 分发，但尚未在该平台实机验证，仅供实验使用。',
        },
      }),
      confirmOpen: true,
    })
    expect(experimental).toContain('Linux x64 · 实验性（未实机验证）')
    expect(experimental).toContain('尚未实机验证')
    expect(experimental).toContain('仅供实验使用')
    expect(experimental).toContain('确认安装 OpenMontage 引擎')

    const unsupported = render({
      engine: engine({
        platform: 'darwin',
        platformSupport: {
          platform: 'darwin',
          arch: 'x64',
          key: 'darwin-x64',
          displayName: 'macOS',
          status: 'unsupported',
          label: 'macOS x64 · 不支持',
          note: '当前平台暂无固定校验值的隔离 Node 分发，无法安装 OpenMontage 引擎；插件其余功能仍可使用。',
        },
      }),
      capabilities: null,
      loading: false,
    })
    expect(unsupported).toContain('macOS x64 · 不支持')
    expect(unsupported).toContain('无法安装 OpenMontage 引擎；插件其余功能仍可使用')
    expect(unsupported).toContain('data-primary="true" disabled="" title="当前平台暂无固定校验值的隔离 Node 分发，无法安装 OpenMontage 引擎；插件其余功能仍可使用。"')
  })

  it('renders install confirmation and running progress with cancel action', () => {
    const confirm = render({ confirmOpen: true, reinstall: false, confirmError: '安装任务已在运行' })
    expect(confirm).toContain('role="dialog"')
    expect(confirm).toContain('aria-modal="true"')
    expect(confirm).toContain('确认安装 OpenMontage 引擎')
    expect(confirm).toContain('不会调用任何付费生成 API')
    expect(confirm).toContain('不会修改系统全局 PATH')
    expect(confirm).toContain('安装任务已在运行')
    expect(confirm).toContain('~/.dsh/paipiange/openmontage/')

    const running = render({
      engine: null,
      install: install(),
      capabilities: null,
    })
    expect(running).toContain('正在安装')
    expect(running).toContain('安装 Python 依赖')
    expect(running).toContain('value="52"')
    expect(running).toContain('取消安装')
    expect(running).toContain('data-current="true"')
    expect(running).toContain('data-done="true"')
  })

  it('renders versions, completed operation and backups with real counts', () => {
    const html = render({
      versions: versions({
        operation: {
          jobId: 'job-upgrade',
          kind: 'upgrade',
          status: 'failed',
          targetCommit: NEXT,
          previousCommit: ACTIVE,
          stage: 'validating',
          message: '目标版本校验失败，已保留旧活动版本',
          progress: 60,
          startedAt: '2026-12-16T03:00:00.000Z',
          updatedAt: '2026-12-16T03:00:10.000Z',
          finishedAt: '2026-12-16T03:00:10.000Z',
          error: { code: 'UPGRADE_VALIDATION_FAILED', message: '隔离引擎探测未通过' },
          install: null,
        },
      }),
      projects: [project],
      backupProjectId: 'project-1',
      backups: [backup],
    })
    expect(html).toContain('引擎版本、升级与回滚')
    expect(html).toContain('升级到指定 commit')
    expect(html).toContain('回滚到上一版本')
    expect(html).toContain('升级任务 · 校验目标版本')
    expect(html).toContain('UPGRADE_VALIDATION_FAILED')
    expect(html).toContain('隔离引擎探测未通过')
    expect(html).toContain('目标版本校验失败，已保留旧活动版本')
    expect(html).toContain('项目备份与恢复')
    expect(html).toContain('升级前 · 旧项目')
    expect(html).toContain('备份 ID：backup-1')
    expect(html).toContain('MP4 1 · 检查点 3')
    expect(html).toContain('产物 4 · 阶段 5 · 渲染输出 2')
    expect(html).toContain('恢复此备份')
    expect(html).toContain(`旧项目 · r3 · ${PREVIOUS.slice(0, 12)}`)
    expect(html).not.toMatch(/<input\b/)
  })

  it('blocks backup actions for a running project and renders running lifecycle progress', () => {
    const html = render({
      versions: versions({
        canRollback: false,
        operation: {
          jobId: 'job-upgrade',
          kind: 'upgrade',
          status: 'running',
          targetCommit: NEXT,
          previousCommit: ACTIVE,
          stage: 'installing',
          message: '正在隔离 staging 安装目标版本',
          progress: 33,
          startedAt: '2026-12-16T03:00:00.000Z',
          updatedAt: '2026-12-16T03:00:05.000Z',
          finishedAt: null,
          error: null,
          install: null,
        },
      }),
      projects: [{ ...project, status: 'running' }],
      backupProjectId: 'project-1',
      backups: [backup],
    })
    expect(html).toContain('升级任务 · 隔离 staging 安装中')
    expect(html).toContain('value="33"')
    expect(html).toContain('项目正在运行')
    expect(html).toContain('请先在 AI 视频工坊停止运行中的项目')
    expect(html).toContain('没有可用且完整的上一版本，或当前有任务正在运行')
  })

  it('renders upgrade confirmation with 40-hex validation and modal error', () => {
    const invalid = render({ versions: versions(), upgradeOpen: true, upgradeTarget: 'abc123', modalError: '目标版本与当前活动版本相同' })
    expect(invalid).toContain('确认升级 OpenMontage 引擎')
    expect(invalid).toContain('请输入完整 40 位十六进制 commit。')
    expect(invalid).toContain('目标版本与当前活动版本相同')
    expect(invalid).toContain('确认升级')

    const valid = render({ versions: versions(), upgradeOpen: true, upgradeTarget: NEXT })
    expect(valid).toContain(`value="${NEXT}"`)
    expect(valid).not.toContain('请输入完整 40 位十六进制 commit。')
    expect(valid).not.toContain('无法启动升级')
  })

  it('renders rollback, uninstall and restore confirmations with explicit options', () => {
    const rollback = render({ versions: versions(), rollbackOpen: true, actionBusy: 'rollback' })
    expect(rollback).toContain('确认回滚 OpenMontage 引擎')
    expect(rollback).toContain('回滚目标版本')
    expect(rollback).toContain(PREVIOUS)
    expect(rollback).toContain('正在回滚…')

    const uninstallDefault = render({ versions: versions(), projects: [project], uninstallOpen: true })
    expect(uninstallDefault).toContain('确认卸载 OpenMontage 引擎或清理数据')
    expect(uninstallDefault).toContain('当前项目数量：1')
    expect(uninstallDefault).toContain('同时删除工作台视频项目记录与项目目录')
    expect(uninstallDefault).toContain('同时删除 openmontage/exports 已导出文件')
    expect(uninstallDefault).toContain('同时删除 openmontage/backups 项目备份包')
    expect(uninstallDefault).toContain('checked=""')
    expect(uninstallDefault).toContain('确认卸载并清理选中项')

    const uninstallNone = render({
      versions: versions(),
      uninstallOpen: true,
      uninstallOptions: { removeEngines: false, removeProjects: false, removeExports: false, removeLogs: false, removeBackups: false },
    })
    expect(uninstallNone).toContain('data-danger="true" disabled=""')

    const restore = render({ versions: versions(), restoreTarget: backup, actionBusy: 'restore' })
    expect(restore).toContain('确认恢复项目备份')
    expect(restore).toContain('backup-1')
    expect(restore).toContain('文件 7 · MP4 1 · 检查点 3 · 产物 4')
    expect(restore).toContain('pre-restore 安全备份')
  })
})
