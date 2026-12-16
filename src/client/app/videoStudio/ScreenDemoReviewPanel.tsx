import {
  ArrowClockwise,
  CheckCircle,
  DownloadSimple,
  FilmStrip,
  MonitorPlay,
  Play,
  ShieldCheck,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageScreenDemoImport,
  openMontageScreenDemoMediaUrl,
  renderOpenMontageScreenDemo,
  type OpenMontageScreenDemoImportDetail,
  type OpenMontageScreenDemoRenderState,
  type OpenMontageSnapshot,
} from '../hostClient'
import { createClientRequestId } from './videoStudioModel'

const STATUS_LABELS: Record<OpenMontageScreenDemoRenderState['status'], string> = {
  rendering: '渲染中',
  succeeded: '已完成',
  failed: '失败',
}

const MASK_LABELS: Record<string, string> = {
  solid: '实色覆盖',
  blur: '模糊',
}

function shortHash(value: string): string {
  return value.length > 16 ? `${value.slice(0, 16)}…` : value
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '未知'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(2)} MB`
}

function formatSec(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${value.toFixed(2)}s`
}

function formatBox(box: { x: number; y: number; width: number; height: number } | null): string {
  if (!box) return '—'
  return `x ${box.x.toFixed(2)} · y ${box.y.toFixed(2)} · ${box.width.toFixed(2)}×${box.height.toFixed(2)}`
}

export function ScreenDemoReviewContent({
  detail,
  projectId,
  onRenderChange,
}: {
  detail: OpenMontageScreenDemoImportDetail
  projectId: string
  onRenderChange: (render: OpenMontageScreenDemoRenderState) => void
}) {
  const { extraction, render, renderOptions } = detail
  const [approved, setApproved] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const renderingRef = useRef(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  const narrationUsable = !extraction.narration.enabled || renderOptions.narrationAvailable
  const canRender = renderOptions.rendererAvailable && narrationUsable && approved && !rendering
  const renderBlockedReason = !renderOptions.rendererAvailable
    ? (renderOptions.rendererReason || '产品演示渲染服务不可用')
    : !narrationUsable
      ? (renderOptions.narrationReason || '本机未检测到可用的 Windows SAPI 语音包，请重新导入并关闭自动旁白')
      : !approved
        ? '请先核对真实录屏、步骤说明、遮蔽区域与旁白方案，并勾选确认后再渲染'
        : null

  const handleRender = async () => {
    if (renderingRef.current || !canRender) return
    renderingRef.current = true
    setRendering(true)
    setActionError(null)
    setActionNotice(null)
    const payload = { approvePlan: true as const }
    const fingerprint = JSON.stringify(payload)
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    try {
      const result = await renderOpenMontageScreenDemo(projectId, {
        ...payload,
        clientRequestId: requestRef.current.id,
      })
      requestRef.current = null
      onRenderChange(result.render)
      setActionNotice('产品演示已在本机渲染完成：真实录屏 + 步骤标题说明 + 烧录遮蔽；全程零付费、零远端调用。')
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染产品演示失败，请重试')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  const output = render?.output ?? null
  const mediaUrl = output ? openMontageScreenDemoMediaUrl(projectId, false, output.sha256) : ''
  const downloadUrl = output ? openMontageScreenDemoMediaUrl(projectId, true, output.sha256) : ''

  return (
    <div className="pa-sdemo__content">
      <div className="pa-sdemo__badges">
        <span className="pa-sdemo__badge" data-tone="success" data-testid="screen-demo-paid-badge">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />
          零付费（paidCalls: false）
        </span>
        <span className="pa-sdemo__badge" data-tone="neutral" data-testid="screen-demo-network-badge">
          零网络 · 本机 FFmpeg 渲染
        </span>
        <span className="pa-sdemo__badge" data-tone="warning" data-testid="screen-demo-real-recording-badge">
          <ShieldCheck aria-hidden="true" size={14} />仅真实用户录屏 · 不使用 AI 模拟界面
        </span>
      </div>

      <section className="pa-sdemo__card" aria-label="真实 manifest 信息" data-testid="screen-demo-manifest">
        <h3>真实 screen-demo manifest</h3>
        <dl className="pa-sdemo__facts">
          <div><dt>manifest 名称</dt><dd>{extraction.manifest.name}</dd></div>
          <div><dt>版本</dt><dd>v{extraction.manifest.version}</dd></div>
          <div><dt>SHA-256</dt><dd title={extraction.manifest.manifestHash}>{shortHash(extraction.manifest.manifestHash)}</dd></div>
          <div><dt>生产模式</dt><dd>{extraction.manifest.productionMode === 'real_capture' ? 'real_capture（真实捕获）' : extraction.manifest.productionMode}</dd></div>
          <div><dt>捕获工具</dt><dd>{extraction.manifest.captureTools.join(' / ')}</dd></div>
          <div><dt>依赖技能</dt><dd>{extraction.manifest.requiredSkills.join(' / ') || '—'}</dd></div>
          <div><dt>推荐风格</dt><dd>{extraction.manifest.compatiblePlaybooks.recommended.join(' / ') || '—'}</dd></div>
          <div><dt>兼容风格</dt><dd>{extraction.manifest.compatiblePlaybooks.alsoWorks.join(' / ') || '—'}</dd></div>
        </dl>
        <ul className="pa-sdemo__list">
          {extraction.manifest.productionModes.map((mode) => (
            <li key={mode.name}>
              <strong>{mode.name}</strong>：{mode.description}
              {mode.requiredTools.length > 0 ? `（必需工具：${mode.requiredTools.join(' / ')}）` : ''}
              {mode.optionalTools.length > 0 ? `（可选工具：${mode.optionalTools.join(' / ')}）` : ''}
            </li>
          ))}
        </ul>
        <p className="pa-sdemo__hint" data-testid="screen-demo-synthetic-note">
          {extraction.manifest.syntheticModeAvailable ? '' : `synthetic_terminal 尚未接入：${extraction.manifest.syntheticModeNote}`}
        </p>
        <ol className="pa-sdemo__stages">
          {extraction.manifest.stages.map((stage) => (
            <li key={stage.name}>
              {stage.name}{stage.checkpointRequired ? '（需审批检查点）' : ''}
            </li>
          ))}
        </ol>
      </section>

      <section className="pa-sdemo__card" aria-label="真实录屏与捕获方式" data-testid="screen-demo-recording">
        <h3>真实录屏与捕获方式</h3>
        <dl className="pa-sdemo__facts">
          <div><dt>文件名</dt><dd>{extraction.recording.name}</dd></div>
          <div><dt>MIME</dt><dd>{extraction.recording.mimeType}</dd></div>
          <div><dt>大小</dt><dd>{formatBytes(extraction.recording.sizeBytes)}</dd></div>
          <div><dt>SHA-256</dt><dd title={extraction.recording.sha256}>{shortHash(extraction.recording.sha256)}</dd></div>
          <div><dt>时长</dt><dd>{formatSec(extraction.recording.durationSec)}</dd></div>
          <div><dt>分辨率</dt><dd>{extraction.recording.width}×{extraction.recording.height}</dd></div>
          <div><dt>帧率</dt><dd>{extraction.recording.fps} fps</dd></div>
          <div><dt>原始音轨</dt><dd>{extraction.recording.hasAudio ? '有（不混入成片，旁白单独合成）' : '无'}</dd></div>
          <div><dt>用户真实录屏</dt><dd>{extraction.recording.isUserRecording ? '是' : '否'}</dd></div>
          <div><dt>AI 模拟界面</dt><dd>{extraction.recording.aiSimulatedUi ? '是' : '否'}</dd></div>
          <div><dt>捕获方式</dt><dd>{extraction.capture.mode === 'manual_upload' ? '手动上传录屏' : '已批准的捕获工具'}</dd></div>
          <div><dt>捕获工具</dt><dd>{extraction.capture.tool ?? '—'}</dd></div>
          <div><dt>权限确认</dt><dd>{extraction.capture.permissionGranted === null ? '无需权限' : extraction.capture.permissionGranted ? '已确认' : '未确认'}</dd></div>
        </dl>
        <p className="pa-sdemo__hint">{extraction.capture.note}</p>
      </section>

      <section className="pa-sdemo__card" aria-label="操作步骤与展示" data-testid="screen-demo-steps">
        <h3>操作步骤（{extraction.steps.length} 步 · 估算 {formatSec(extraction.estimatedDurationSec)}）</h3>
        <div className="pa-sdemo__table-wrap">
          <table className="pa-sdemo__table">
            <thead>
              <tr>
                <th>#</th>
                <th>时间</th>
                <th>标题</th>
                <th>操作说明</th>
                <th>旁白</th>
                <th>放大</th>
                <th>标注</th>
                <th>文本遮蔽</th>
              </tr>
            </thead>
            <tbody>
              {extraction.steps.map((step) => (
                <tr key={step.id}>
                  <td>{step.order}</td>
                  <td>{step.startSec}s–{step.endSec}s</td>
                  <td>{step.title}</td>
                  <td>{step.instruction}</td>
                  <td>{step.narrationText}</td>
                  <td>{formatBox(step.zoom)}</td>
                  <td>{formatBox(step.highlight)}</td>
                  <td>{step.textRedactionCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pa-sdemo__card" aria-label="敏感信息遮蔽" data-testid="screen-demo-redactions">
        <h3>敏感信息遮蔽</h3>
        <div className="pa-sdemo__badges">
          <span className="pa-sdemo__badge" data-tone="neutral">画面遮蔽 {extraction.privacy.regionRedactionCount} 个（实色 {extraction.privacy.solidRedactionCount} · 模糊 {extraction.privacy.blurRedactionCount}）</span>
          <span className="pa-sdemo__badge" data-tone="neutral" data-testid="screen-demo-text-redaction-count">文本自动遮蔽 {extraction.privacy.textRedactionCount} 处（不保存原值）</span>
          <span className="pa-sdemo__badge" data-tone="success">不持久化敏感原值（sensitiveValuesStored: false）</span>
        </div>
        <p className="pa-sdemo__hint">{extraction.privacy.note}</p>
        {extraction.redactions.length === 0 ? (
          <p className="pa-sdemo__hint">未配置画面区域遮蔽；如录屏含账号、密钥或隐私信息，请重新导入并添加遮蔽区域。</p>
        ) : (
          <div className="pa-sdemo__table-wrap">
            <table className="pa-sdemo__table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>时间</th>
                  <th>样式</th>
                  <th>区域</th>
                  <th>理由</th>
                </tr>
              </thead>
              <tbody>
                {extraction.redactions.map((item) => (
                  <tr key={item.id}>
                    <td>{item.id}</td>
                    <td>{item.startSec}s–{item.endSec}s</td>
                    <td>{MASK_LABELS[item.style] ?? item.style}</td>
                    <td>{formatBox(item)}</td>
                    <td>{item.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="pa-sdemo__card" aria-label="自动旁白" data-testid="screen-demo-narration">
        <h3>自动旁白</h3>
        <dl className="pa-sdemo__facts">
          <div><dt>是否启用</dt><dd>{extraction.narration.enabled ? '已启用' : '已关闭（成片为静音音轨）'}</dd></div>
          <div><dt>语言</dt><dd>{extraction.narration.language}</dd></div>
          <div><dt>提供方</dt><dd>本机 Windows SAPI（{extraction.narration.provider}）</dd></div>
          <div><dt>自动生成文本</dt><dd>{extraction.narration.autoGenerated ? '是（未填写旁白时使用「标题。说明」）' : '否'}</dd></div>
          <div><dt>旁白文本遮蔽</dt><dd>{extraction.narration.textRedactionCount}</dd></div>
          <div><dt>本机服务状态</dt><dd>{renderOptions.narrationAvailable ? '语音包可用' : '语音包不可用'}</dd></div>
        </dl>
        <p className="pa-sdemo__hint" data-testid="screen-demo-narration-state">
          {extraction.narration.note}
          {renderOptions.narrationReason ? ` ${renderOptions.narrationReason}` : ''}
        </p>
      </section>

      {extraction.warnings.length > 0 && (
        <section className="pa-sdemo__warnings" aria-label="提醒" data-testid="screen-demo-warnings">
          <h3>提醒</h3>
          <ul className="pa-sdemo__list">
            {extraction.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="pa-sdemo__render" aria-label="确认并渲染产品演示">
        <h3>确认与渲染</h3>
        <p className="pa-sdemo__hint">
          核对真实录屏来源、步骤时间、遮蔽区域与旁白语言后确认；渲染使用本机 FFmpeg，输出 1280×720 30fps H.264/AAC MP4，不调用付费 API、不发起远端任务。
        </p>
        <div className="pa-sdemo__render-bar">
          <label className="pa-sdemo__check">
            <input
              type="checkbox"
              checked={approved}
              onChange={(event) => { setApproved(event.target.checked); setActionError(null); setActionNotice(null) }}
              disabled={rendering}
              data-testid="screen-demo-approve-checkbox"
            />
            <span>我已核对真实录屏、步骤说明与敏感信息遮蔽方案，确认按此渲染产品演示</span>
          </label>
          <button
            type="button"
            className="pa-vstudio__btn"
            data-primary="true"
            onClick={() => void handleRender()}
            disabled={!canRender}
            data-testid="screen-demo-render-button"
          >
            <Play aria-hidden="true" size={16} />{rendering ? '正在本机渲染…' : '渲染产品演示'}
          </button>
        </div>
        {renderBlockedReason && (
          <p className="pa-sdemo__hint" data-testid="screen-demo-render-blocked-reason">{renderBlockedReason}</p>
        )}
        {actionError && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="screen-demo-render-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{actionError}</span>
          </div>
        )}
        {actionNotice && (
          <p className="pa-sdemo__notice" role="status" data-testid="screen-demo-render-notice">{actionNotice}</p>
        )}

        {render && (
          <div className="pa-sdemo__result" data-testid="screen-demo-render-result" data-status={render.status}>
            <dl className="pa-sdemo__facts">
              <div><dt>渲染状态</dt><dd>{STATUS_LABELS[render.status]}</dd></div>
              <div><dt>方案指纹</dt><dd title={render.planHash}>{shortHash(render.planHash)}</dd></div>
              <div><dt>步骤 / 遮蔽</dt><dd>{render.stepCount} 步 / {render.redactionCount} 个</dd></div>
              <div><dt>确认时间</dt><dd>{render.approvedAt ?? '—'}</dd></div>
              <div><dt>零付费 / 零远端</dt><dd>paidCalls: false · remoteCalls: {render.remoteCalls} · networkUsed: {String(render.networkUsed)}</dd></div>
            </dl>
            {render.error && (
              <p className="pa-sdemo__error" role="alert" data-testid="screen-demo-render-failure">
                渲染失败：{render.error}（可修正后重试）
              </p>
            )}
            {output && (
              <div className="pa-sdemo__output">
                <div className="pa-sdemo__video-wrap">
                  <video
                    key={output.sha256}
                    controls
                    preload="metadata"
                    src={mediaUrl}
                    data-testid="screen-demo-video"
                  />
                </div>
                <dl className="pa-sdemo__facts">
                  <div><dt>输出文件</dt><dd>{output.fileName}</dd></div>
                  <div><dt>规格</dt><dd>{output.width}×{output.height} · {output.durationSeconds.toFixed(2)}s · {output.fps}fps</dd></div>
                  <div><dt>编码</dt><dd>{output.videoCodec} / {output.audioCodec}（{output.hasAudio ? '含音轨' : '无音轨'}）</dd></div>
                  <div><dt>大小</dt><dd>{formatBytes(output.sizeBytes)}</dd></div>
                  <div><dt>SHA-256</dt><dd title={output.sha256}>{shortHash(output.sha256)}</dd></div>
                  <div><dt>步骤 / 放大 / 标注</dt><dd>{output.stepCount} / {output.zoomStepCount} / {output.highlightStepCount}</dd></div>
                  <div><dt>遮蔽</dt><dd>实色 {output.solidRedactionCount} · 模糊 {output.blurRedactionCount} · 文本 {output.textRedactionCount}</dd></div>
                  <div><dt>旁白</dt><dd>{output.narrationEnabled ? `已启用 ${output.narrationLanguage}（${output.narrationStepCount} 段，语音 ${output.narrationVoiceId ?? '—'}）` : '未启用（静音）'}</dd></div>
                  <div><dt>旁白超时步骤</dt><dd>{output.narrationOverflowStepIds.length > 0 ? output.narrationOverflowStepIds.join(' / ') : '无'}</dd></div>
                  <div><dt>来源声明</dt><dd>仅真实录屏 realRecordingOnly: true · AI 模拟界面: false</dd></div>
                  <div><dt>来源记录</dt><dd>{output.sourcesPath}</dd></div>
                </dl>
                <div className="pa-sdemo__actions">
                  <a
                    className="pa-vstudio__btn"
                    href={downloadUrl}
                    download={output.fileName}
                    data-testid="screen-demo-download"
                  >
                    <DownloadSimple aria-hidden="true" size={16} />下载 MP4
                  </a>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

export function ScreenDemoReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isScreenDemo = snapshot.project.sourceType === 'screen_demo'
  const [detail, setDetail] = useState<OpenMontageScreenDemoImportDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const request = ++seq.current
    setLoading(true)
    setError(null)
    setMissing(false)
    try {
      const data = await getOpenMontageScreenDemoImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取产品演示记录失败')
      }
    } finally {
      if (request === seq.current) setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    seq.current += 1
    setDetail(null)
    setError(null)
    setMissing(false)
    setLoading(false)
    if (!isScreenDemo) return
    void load()
    return () => { seq.current += 1 }
  }, [isScreenDemo, projectId, load])

  if (!isScreenDemo) return null

  const handleRenderChange = (render: OpenMontageScreenDemoRenderState) => {
    setDetail((current) => (current ? { ...current, render } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-sdemo" aria-labelledby="pa-vstudio-screen-demo-title" data-testid="screen-demo-review">
      <header className="pa-sdemo__head">
        <div>
          <span className="pa-vstudio__eyebrow">SCREEN DEMO · REAL CAPTURE</span>
          <h2 id="pa-vstudio-screen-demo-title">产品演示</h2>
          <p className="pa-sdemo__hint">
            基于真实 screen-demo manifest 的 real_capture 模式：用真实软件录屏配合步骤标题、操作说明、局部放大、金色标注、本机 SAPI 自动旁白与烧录敏感遮蔽导出 MP4；不伪造软件界面，不使用付费 API。
          </p>
        </div>
        <span className="pa-sdemo__badge" data-tone="success" data-testid="screen-demo-local-badge">
          <FilmStrip aria-hidden="true" size={14} />本机渲染 · 零付费
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-sdemo__status" role="status" aria-live="polite">
          <MonitorPlay aria-hidden="true" size={16} />正在读取产品演示记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取产品演示失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-sdemo__hint" data-testid="screen-demo-missing">
          该项目虽然来自 screen_demo 来源快照，但没有通过「产品演示」导入记录。
        </p>
      )}

      {detail && (
        <ScreenDemoReviewContent
          key={projectId}
          detail={detail}
          projectId={projectId}
          onRenderChange={handleRenderChange}
        />
      )}
    </section>
  )
}
