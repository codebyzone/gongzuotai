import {
  ArrowClockwise,
  CheckCircle,
  DownloadSimple,
  GearSix,
  SpinnerGap,
  StopCircle,
  WarningCircle,
  X,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  cancelOpenMontageInstall,
  getOpenMontageCapabilities,
  getOpenMontageEngine,
  getOpenMontageInstall,
  listBackends,
  startOpenMontageInstall,
  type Backend,
  type OpenMontageCapabilitiesResponse,
  type OpenMontageEngineDiagnostics,
  type OpenMontageInstallProgress,
} from '../hostClient'
import { formatLocalTime, type ToastState } from '../primitives'
import {
  OPENMONTAGE_INSTALL_STEPS,
  buildOpenMontageProbeRows,
  capabilityStatusLabel,
  formatInstallProgress,
  groupOpenMontageModelConfigs,
  installStepLabel,
  probeStatusLabel,
  summarizeOpenMontageSetup,
} from './openmontageSettingsModel'
import settingsStyles from './openMontageSettings.css?raw'

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback
}

const INSTALL_STATUS_LABELS: Record<OpenMontageInstallProgress['status'], string> = {
  running: '安装中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

const CAPABILITY_LABELS: Record<string, string> = {
  engine: '引擎',
  render: '渲染依赖',
  agent: 'Agent 运行器',
  paid_generation: '付费生成',
}

export interface OpenMontageSettingsViewProps {
  engine: OpenMontageEngineDiagnostics | null
  install: OpenMontageInstallProgress | null
  capabilities: OpenMontageCapabilitiesResponse | null
  backends: Backend[]
  loading?: boolean
  error?: string | null
  actionBusy?: 'install' | 'cancel' | null
  confirmOpen?: boolean
  confirmError?: string | null
  reinstall?: boolean
  onRefresh?: () => void
  onRequestInstall?: (reinstall: boolean) => void
  onCloseConfirm?: () => void
  onConfirmInstall?: () => void
  onCancelInstall?: () => void
}

export function OpenMontageSettingsView({
  engine,
  install,
  capabilities,
  backends,
  loading = false,
  error = null,
  actionBusy = null,
  confirmOpen = false,
  confirmError = null,
  reinstall = false,
  onRefresh,
  onRequestInstall,
  onCloseConfirm,
  onConfirmInstall,
  onCancelInstall,
}: OpenMontageSettingsViewProps) {
  const summary = summarizeOpenMontageSetup({ engine, install, capabilities })
  const probes = buildOpenMontageProbeRows(engine)
  const progress = formatInstallProgress(install)
  const installBusy = install?.status === 'running'
  const groups = groupOpenMontageModelConfigs(backends)
  const commit = engine?.commit ?? install?.commit ?? '—'
  const platformSupport = engine?.platformSupport ?? null
  const installUnsupported = platformSupport?.status === 'unsupported'
  const policy = engine?.policy
  const policyLabel = policy
    ? `${policy.installMode === 'opt-in' ? '仅手动确认安装' : policy.installMode} · ${policy.autoInstall ? '允许自动安装' : '不自动安装'} · ${policy.modifiesGlobalPath ? '会修改全局 PATH' : '不修改全局 PATH'}`
    : '隔离安装，不修改全局 PATH'

  return (
    <section className="pa-panel pa-om-settings" aria-labelledby="pa-om-settings-title" aria-busy={loading}>
      <style>{settingsStyles}</style>

      <header className="pa-om-settings__head">
        <div className="pa-om-settings__head-main">
          <div className="pa-om-settings__head-icon"><GearSix aria-hidden="true" size={22} /></div>
          <div>
            <h2 id="pa-om-settings-title">OpenMontage 引擎与供应商</h2>
            <p>查看隔离引擎安装状态、依赖缺口与真实能力快照；模型沿用工作台已有配置 ID，本面板不读取、不展示、不要求重新填写任何密钥。</p>
          </div>
        </div>
        <div className="pa-om-settings__actions">
          <span className="pa-om-settings__badge" data-tone={summary.tone}>{summary.label}</span>
          <button type="button" className="pa-om-settings__btn" onClick={onRefresh} disabled={loading || actionBusy !== null}>
            <ArrowClockwise aria-hidden="true" size={16} />{loading ? '读取中…' : '刷新状态'}
          </button>
          {installBusy ? (
            <button
              type="button"
              className="pa-om-settings__btn"
              data-danger="true"
              onClick={onCancelInstall}
              disabled={actionBusy !== null}
            >
              <StopCircle aria-hidden="true" size={16} />{actionBusy === 'cancel' ? '正在取消…' : '取消安装'}
            </button>
          ) : (
            <button
              type="button"
              className="pa-om-settings__btn"
              data-primary="true"
              onClick={() => onRequestInstall?.(summary.engineReady)}
              disabled={loading || actionBusy !== null || installUnsupported}
              title={installUnsupported ? platformSupport?.note : undefined}
            >
              <DownloadSimple aria-hidden="true" size={16} />{summary.engineReady ? '重新安装引擎' : '确认安装引擎'}
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="pa-om-settings__notice" role="alert" data-tone="danger">
          <strong>OpenMontage 状态读取失败</strong>
          <span>{error}</span>
        </div>
      )}

      {platformSupport && platformSupport.status !== 'supported' && (
        <div className="pa-om-settings__notice" role="status" data-tone={platformSupport.status === 'unsupported' ? 'danger' : 'warning'}>
          <strong>平台支持：{platformSupport.label}</strong>
          <span>{platformSupport.note}</span>
        </div>
      )}

      {loading && !engine && !capabilities && (
        <div className="pa-om-settings__loading" role="status" aria-live="polite">
          <SpinnerGap aria-hidden="true" size={20} className="pa-om-settings__spin" />正在读取真实引擎状态与能力快照…
        </div>
      )}

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-state-title">
        <h3 id="pa-om-settings-state-title">
          <span>安装状态与版本</span>
          <span className="pa-om-settings__badge" data-tone={summary.tone}>{summary.label}</span>
        </h3>
        <div className="pa-om-settings__notice" role="status">
          {summary.tone === 'success'
            ? <CheckCircle aria-hidden="true" size={17} />
            : <WarningCircle aria-hidden="true" size={17} />}
          <strong>{summary.label}</strong>
          <span>{summary.description}</span>
        </div>
        <dl className="pa-om-settings__summary">
          <div><dt>引擎状态</dt><dd>{summary.engineReady ? '已安装并就绪' : summary.installed ? '已安装但未就绪' : '未安装'}</dd></div>
          <div><dt>渲染依赖</dt><dd>{summary.renderReady ? 'FFmpeg / ffprobe 就绪' : '未全部就绪'}</dd></div>
          <div><dt>Agent 运行器</dt><dd>{summary.agentReady ? '可用' : '不可用'}</dd></div>
          <div><dt>平台支持</dt><dd>{platformSupport ? platformSupport.label : '读取诊断后显示'}</dd></div>
          <div><dt>固定 commit</dt><dd className="pa-om-settings__mono">{commit}</dd></div>
          <div><dt>隔离策略</dt><dd>{policyLabel}</dd></div>
          {engine?.featureFlag && (
            <div><dt>功能开关</dt><dd>{engine.featureFlag.enabled ? '已启用（openmontage）' : '未启用（openmontage）'}</dd></div>
          )}
          {engine?.generatedAt && (
            <div><dt>诊断时间</dt><dd>{formatLocalTime(engine.generatedAt)}</dd></div>
          )}
        </dl>
        {summary.issues.length > 0 && (
          <ul className="pa-om-settings__notice" data-tone="danger" role="list">
            {summary.issues.map((issue) => <li key={issue}>{issue}</li>)}
          </ul>
        )}
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-deps-title">
        <h3 id="pa-om-settings-deps-title">
          <span>依赖探测与缺口</span>
          <span className="pa-om-settings__hint">来自 Host 真实诊断</span>
        </h3>
        {probes.length === 0 ? (
          <p className="pa-om-settings__hint">暂无诊断数据，请点击刷新状态或检查本地服务连接。</p>
        ) : (
          <ul className="pa-om-settings__probe-list">
            {probes.map((probe) => (
              <li key={probe.key} className="pa-om-settings__probe">
                <div className="pa-om-settings__probe-main">
                  <strong>{probe.name}</strong>
                  <p>{probe.message}</p>
                  <span className="pa-om-settings__probe-meta">
                    期望：{probe.expected}{probe.actual ? ` · 实际：${probe.actual}` : ' · 实际：未检测到'}
                  </span>
                  {probe.hint && <span className="pa-om-settings__probe-meta">提示：{probe.hint}</span>}
                </div>
                <span className="pa-om-settings__badge" data-tone={probe.ok ? 'success' : 'danger'}>
                  {probeStatusLabel(probe.status)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-install-title">
        <h3 id="pa-om-settings-install-title">
          <span>安装任务与卸载影响</span>
          {install && (
            <span className="pa-om-settings__badge" data-tone={install.status === 'running' ? 'active' : install.status === 'completed' ? 'success' : install.status === 'failed' ? 'danger' : 'warning'}>
              {INSTALL_STATUS_LABELS[install.status]}
            </span>
          )}
        </h3>
        {install ? (
          <div className="pa-om-settings__progress" aria-live="polite">
            <div className="pa-om-settings__progress-head">
              <span>{installStepLabel(install.stage)}</span>
              <span>{progress === null ? '进度未知' : `${progress}%`}</span>
            </div>
            {progress !== null && (
              <progress className="pa-om-settings__bar" max={100} value={progress} aria-label="OpenMontage 安装进度" />
            )}
            <p className="pa-om-settings__hint">{install.message}</p>
            <ol className="pa-om-settings__steps" aria-label="安装步骤">
              {OPENMONTAGE_INSTALL_STEPS.map((step) => (
                <li
                  key={step.key}
                  data-done={install.completedStages.includes(step.key)}
                  data-current={install.stage === step.key}
                >
                  {step.label}
                </li>
              ))}
            </ol>
            <p className="pa-om-settings__hint">
              任务 {install.jobId} · 提交 {install.commit}
              {install.resumed ? ' · 已恢复' : ''}
              {install.alreadyInstalled ? ' · 检测到已安装版本' : ''}
              {' · '}开始 {formatLocalTime(install.startedAt)}
              {install.finishedAt ? ` · 结束 ${formatLocalTime(install.finishedAt)}` : ''}
            </p>
            {install.error && (
              <div className="pa-om-settings__notice" role="alert" data-tone="danger">
                <strong>安装失败：{install.error.code}</strong>
                <span>{install.error.message}</span>
              </div>
            )}
            {install.warnings.length > 0 && (
              <div className="pa-om-settings__notice" role="status">
                <strong>安装警告</strong>
                <ul>{install.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
              </div>
            )}
          </div>
        ) : (
          <p className="pa-om-settings__hint">当前没有安装任务记录。安装前需要在本页显式确认；安装会在隔离目录内准备固定 commit 仓库、隔离 Node/Python 环境与合成器依赖，不会修改系统全局 PATH。</p>
        )}
        <div className="pa-om-settings__notice" role="note">
          <strong>卸载影响说明</strong>
          <ul>
            <li>卸载只会移除本机隔离目录中的 OpenMontage 引擎与隔离运行时（位于插件数据目录 `~/.dsh/paipiange/openmontage/` 下），不会修改系统 PATH 或全局 Python/Node。</li>
            <li>已有视频项目的 SQLite 记录、项目目录与已导出成片不会被自动删除；但卸载后无法继续运行或重新渲染这些项目。</li>
            <li>为避免中断正在运行的任务，本页不提供一键自动卸载。请先在 AI 视频工坊停止运行中的项目并关闭 Harness，再手动清理隔离引擎目录。</li>
          </ul>
        </div>
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-cap-title">
        <h3 id="pa-om-settings-cap-title">
          <span>真实能力快照</span>
          {capabilities?.capabilitySource && (
            <span className="pa-om-settings__badge">{capabilities.capabilitySource}</span>
          )}
        </h3>
        {!capabilities ? (
          <p className="pa-om-settings__hint">暂无能力快照，请检查本地服务或刷新状态。</p>
        ) : (
          <>
            <ul className="pa-om-settings__cap-list">
              {capabilities.capabilities.map((item) => (
                <li key={item.name} className="pa-om-settings__cap">
                  <div className="pa-om-settings__cap-main">
                    <strong>{CAPABILITY_LABELS[item.name] ?? item.name}</strong>
                    <p>{item.reason || '能力可用'}</p>
                  </div>
                  <span className="pa-om-settings__badge" data-tone={item.available ? 'success' : 'danger'}>
                    {capabilityStatusLabel(item.available ? 'available' : 'unavailable')}
                  </span>
                </li>
              ))}
            </ul>

            {capabilities.renderers && (
              <div>
                <p className="pa-om-settings__hint">合成器渲染能力</p>
                <div className="pa-om-settings__renderers">
                  {(['ffmpeg', 'remotion', 'hyperframes'] as const).map((name) => (
                    <span key={name} className="pa-om-settings__badge" data-tone={capabilities.renderers?.[name] ? 'success' : 'warning'}>
                      {name} · {capabilities.renderers?.[name] ? '可用' : '不可用'}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {capabilities.capabilitySummary && capabilities.capabilitySummary.length > 0 && (
              <ul className="pa-om-settings__cap-list" aria-label="能力供应商统计">
                {capabilities.capabilitySummary.map((item) => (
                  <li key={item.capability} className="pa-om-settings__cap">
                    <div className="pa-om-settings__cap-main">
                      <strong>{item.capability}</strong>
                      <p>
                        已配置 {item.configured} / 共 {item.total}
                        {item.availableProviders.length > 0 ? ` · 可用：${item.availableProviders.join('、')}` : ''}
                        {item.unavailableProviders.length > 0 ? ` · 不可用：${item.unavailableProviders.join('、')}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {capabilities.tools && Object.keys(capabilities.tools).length > 0 && (
              <details className="pa-om-settings__details">
                <summary>查看全部工具状态（{Object.keys(capabilities.tools).length}）</summary>
                <ul className="pa-om-settings__tool-list">
                  {Object.entries(capabilities.tools).map(([name, tool]) => (
                    <li key={name}>
                      <div className="pa-om-settings__tool-name">
                        {name}
                        <p className="pa-om-settings__tool-sub">
                          {[
                            tool.provider,
                            tool.capability,
                            tool.runtime,
                            tool.status,
                            tool.cancelSupported === false ? '取消：不支持' : null,
                            tool.requiresConsent === true ? '需项目外发授权（ttsRemoteConsent）' : null,
                          ].filter(Boolean).join(' · ')}
                        </p>
                        {tool.cancelSupported === false && tool.cancelNote && (
                          <p className="pa-om-settings__tool-sub">{tool.cancelNote}</p>
                        )}
                      </div>
                      <span className="pa-om-settings__badge" data-tone={tool.available ? 'success' : 'danger'}>
                        {tool.available ? '可用' : '不可用'}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {capabilities.runtimeWarnings && capabilities.runtimeWarnings.length > 0 && (
              <div className="pa-om-settings__notice" role="status">
                <strong>运行警告</strong>
                <ul>{capabilities.runtimeWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
              </div>
            )}

            {capabilities.issues.length > 0 && (
              <div className="pa-om-settings__notice" data-tone="danger">
                <strong>能力缺口</strong>
                <ul>{capabilities.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
              </div>
            )}

            {capabilities.notes.length > 0 && (
              <ul className="pa-om-settings__hint" aria-label="能力说明">
                {capabilities.notes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            )}

            <p className="pa-om-settings__hint">
              {capabilities.capabilityGeneratedAt ? `快照生成于 ${formatLocalTime(capabilities.capabilityGeneratedAt)}` : '快照时间未知'}
              {capabilities.capabilityCached ? ' · 来自缓存' : ' · 实时探测'}
              {' · '}付费生成能力：{capabilities.capabilities.find((item) => item.name === 'paid_generation')?.available ? '可用' : '未接入'}
            </p>
          </>
        )}
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-models-title">
        <h3 id="pa-om-settings-models-title">
          <span>已有模型配置（复用 ID）</span>
          <a href="#pa-backend-manager" className="pa-om-settings__link">前往模型配置</a>
        </h3>
        <p className="pa-om-settings__hint">这里只读取现有模型配置的名称、ID 与用途分组，用于 OpenMontage 阶段选择；密钥由「后端管理」统一保存，本面板不展示也不要求重新填写密钥。</p>
        <div className="pa-om-settings__model-groups">
          {groups.map((group) => (
            <div key={group.key} className="pa-om-settings__model-group">
              <h4>
                <span>{group.label}</span>
                <span className="pa-om-settings__badge">{group.models.length}</span>
              </h4>
              {group.models.length === 0 ? (
                <p className="pa-om-settings__hint">暂无已配置的模型，可在后端管理中新增。</p>
              ) : (
                <ul className="pa-om-settings__model-list">
                  {group.models.map((model) => (
                    <li key={model.id}>
                      <div className="pa-om-settings__model-top">
                        <strong>{model.name}</strong>
                        <span className="pa-om-settings__badge" data-tone={model.hasSavedSecret ? 'success' : 'warning'}>
                          {model.hasSavedSecret ? '已有密钥' : '无密钥'}
                        </span>
                      </div>
                      <span className="pa-om-settings__model-id">ID：{model.id} · {model.kindLabel}</span>
                      {model.summary && <span className="pa-om-settings__model-summary">{model.summary}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>

      {confirmOpen && (
        <div
          className="pa-om-settings__modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && actionBusy !== 'install') onCloseConfirm?.()
          }}
        >
          <section className="pa-om-settings__modal" role="dialog" aria-modal="true" aria-labelledby="pa-om-install-confirm-title">
            <h3 id="pa-om-install-confirm-title">{reinstall ? '确认重新安装 OpenMontage 引擎' : '确认安装 OpenMontage 引擎'}</h3>
            <p>此操作只会在本机隔离目录中安装或更新引擎，不会调用任何付费生成 API。请确认以下影响后再继续：</p>
            <ul>
              <li>从固定上游 commit <span className="pa-om-settings__mono">{commit}</span> 获取引擎仓库，并在插件数据目录的隔离目录内准备 Node、Python 虚拟环境与合成器依赖。</li>
              {platformSupport && platformSupport.status === 'experimental' && (
                <li>当前平台 {platformSupport.label} 尚未实机验证，安装与运行仅供实验使用。</li>
              )}
              {platformSupport && platformSupport.status === 'unsupported' && (
                <li>当前平台 {platformSupport.label}，暂无固定校验值的隔离 Node 分发，无法继续安装。</li>
              )}
              <li>安装过程需要联网下载依赖并写入本机磁盘，耗时取决于网络与环境；不会修改系统全局 PATH，也不会安装系统级 Python/Node。</li>
              <li>{reinstall ? '重新安装会保留旧版本备份并在校验通过后切换；' : '安装失败时会保留现有版本或保持未安装状态；'}项目 SQLite 记录、项目目录与成片不会被删除。</li>
              <li>安装期间请保持 Harness 运行；可在设置面板中取消正在运行的安装任务。</li>
            </ul>
            {confirmError && (
              <div className="pa-om-settings__notice" role="alert" data-tone="danger">
                <strong>无法启动安装</strong>
                <span>{confirmError}</span>
              </div>
            )}
            <div className="pa-om-settings__modal-actions">
              <button
                type="button"
                className="pa-om-settings__btn"
                onClick={onCloseConfirm}
                disabled={actionBusy === 'install'}
                autoFocus
              >
                <X aria-hidden="true" size={16} />取消
              </button>
              <button
                type="button"
                className="pa-om-settings__btn"
                data-primary="true"
                onClick={onConfirmInstall}
                disabled={actionBusy === 'install'}
              >
                {actionBusy === 'install'
                  ? <SpinnerGap aria-hidden="true" size={16} className="pa-om-settings__spin" />
                  : <DownloadSimple aria-hidden="true" size={16} />}
                {actionBusy === 'install' ? '正在启动…' : reinstall ? '确认重新安装' : '确认安装'}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  )
}

export function OpenMontageSettingsPanel({ onToast }: { onToast: (message: string, tone?: ToastState['tone']) => void }) {
  const [engine, setEngine] = useState<OpenMontageEngineDiagnostics | null>(null)
  const [install, setInstall] = useState<OpenMontageInstallProgress | null>(null)
  const [capabilities, setCapabilities] = useState<OpenMontageCapabilitiesResponse | null>(null)
  const [backends, setBackends] = useState<Backend[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState<'install' | 'cancel' | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [reinstall, setReinstall] = useState(false)
  const seqRef = useRef(0)

  const load = useCallback(async () => {
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    const [engineResult, installResult, capabilitiesResult, backendsResult] = await Promise.allSettled([
      getOpenMontageEngine(),
      getOpenMontageInstall(),
      getOpenMontageCapabilities(),
      listBackends(),
    ])
    if (seq !== seqRef.current) return
    const errors: string[] = []
    if (engineResult.status === 'fulfilled') setEngine(engineResult.value.engine)
    else errors.push(errorMessage(engineResult.reason, '读取引擎诊断失败'))
    if (installResult.status === 'fulfilled') setInstall(installResult.value.install)
    else errors.push(errorMessage(installResult.reason, '读取安装任务失败'))
    if (capabilitiesResult.status === 'fulfilled') setCapabilities(capabilitiesResult.value)
    else errors.push(errorMessage(capabilitiesResult.reason, '读取能力快照失败'))
    if (backendsResult.status === 'fulfilled') setBackends(backendsResult.value)
    else errors.push(errorMessage(backendsResult.reason, '读取模型配置失败'))
    setError(errors.length > 0 ? Array.from(new Set(errors)).join('；') : null)
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
    return () => {
      seqRef.current += 1
    }
  }, [load])

  useEffect(() => {
    if (install?.status !== 'running') return
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const result = await getOpenMontageInstall()
          setInstall(result.install)
          if (result.install && result.install.status !== 'running') void load()
        } catch {
          // 轮询失败时保留下一次重试，不打断当前进度显示
        }
      })()
    }, 1000)
    return () => window.clearInterval(timer)
  }, [install?.status, load])

  useEffect(() => {
    if (!confirmOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && actionBusy !== 'install') {
        event.preventDefault()
        setConfirmOpen(false)
        setConfirmError(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmOpen, actionBusy])

  const requestInstall = (asReinstall: boolean) => {
    setReinstall(asReinstall)
    setConfirmError(null)
    setConfirmOpen(true)
  }

  const closeConfirm = () => {
    if (actionBusy === 'install') return
    setConfirmOpen(false)
    setConfirmError(null)
  }

  const confirmInstall = async () => {
    if (actionBusy !== null) return
    setActionBusy('install')
    setConfirmError(null)
    try {
      const result = await startOpenMontageInstall({ confirm: true, reinstall })
      setInstall(result.install)
      setConfirmOpen(false)
      onToast('OpenMontage 引擎安装任务已启动', 'success')
    } catch (cause) {
      setConfirmError(errorMessage(cause, '启动安装任务失败'))
    } finally {
      setActionBusy(null)
    }
  }

  const cancelInstall = async () => {
    if (actionBusy !== null) return
    setActionBusy('cancel')
    try {
      const result = await cancelOpenMontageInstall()
      setInstall(result.install)
      onToast('已发送取消安装请求', 'warning')
      void load()
    } catch (cause) {
      onToast(errorMessage(cause, '取消安装失败'), 'warning')
    } finally {
      setActionBusy(null)
    }
  }

  return (
    <OpenMontageSettingsView
      engine={engine}
      install={install}
      capabilities={capabilities}
      backends={backends}
      loading={loading}
      error={error}
      actionBusy={actionBusy}
      confirmOpen={confirmOpen}
      confirmError={confirmError}
      reinstall={reinstall}
      onRefresh={() => void load()}
      onRequestInstall={requestInstall}
      onCloseConfirm={closeConfirm}
      onConfirmInstall={() => void confirmInstall()}
      onCancelInstall={() => void cancelInstall()}
    />
  )
}
