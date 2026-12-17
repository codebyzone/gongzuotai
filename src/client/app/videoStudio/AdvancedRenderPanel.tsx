import { ArrowClockwise, DownloadSimple, Play, SpinnerGap, WarningCircle } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createOpenMontageRenderAspect,
  createOpenMontageRenderPreview,
  getOpenMontageRenderOutputs,
  openMontageRenderOutputMediaUrl,
  type OpenMontageRenderAspect,
  type OpenMontageRenderOutput,
  type OpenMontageRenderOutputsResponse,
  type OpenMontageRenderRuntimeStatus,
  type OpenMontageSnapshot,
} from '../hostClient'
import {
  OPENMONTAGE_RENDER_ASPECT_DIMENSIONS,
  OPENMONTAGE_RENDER_OUTPUT_ASPECTS,
} from '../../../shared/openmontage/batch'
import { formatLocalTime } from '../primitives'
import { createClientRequestId } from './videoStudioModel'
import { describeOpenMontageError, type OpenMontageErrorInfo } from './projectReviewModel'
import {
  formatRenderBytes,
  formatRenderSeconds,
  renderAspectTestId,
  renderKindLabel,
} from './productionModel'

export interface AdvancedRenderPanelViewProps {
  projectId: string
  data: OpenMontageRenderOutputsResponse | null
  loading: boolean
  error: string | null
  notice: string | null
  actionError: OpenMontageErrorInfo | null
  busyAction: string | null
  onRefresh: () => void
  onPreview: () => void
  onAspect: (aspect: OpenMontageRenderAspect) => void
}

function RuntimeRow({
  runtime,
  busy,
}: {
  runtime: OpenMontageRenderRuntimeStatus
  busy: boolean
}) {
  const selectable = runtime.selectable && runtime.verified && runtime.implemented
  return (
    <div
      className="pa-render__runtime"
      data-testid={`render-runtime-${runtime.id}`}
      data-selectable={selectable ? 'true' : 'false'}
    >
      <div className="pa-render__runtime-head">
        <strong>{runtime.label}</strong>
        <span className="pa-render__badge" data-tone={selectable ? 'success' : 'muted'}>
          {selectable ? '已验证可选' : '未开放'}
        </span>
      </div>
      <p>{selectable ? '已验证可用，可生成本地预览成片与多比例 MP4。' : runtime.reason ?? '尚未完成端到端验证，未开放选择。'}</p>
      <button
        type="button"
        className="pa-render__btn"
        disabled={!selectable || busy}
        data-testid={`render-runtime-use-${runtime.id}`}
      >
        {selectable ? '当前可用 runtime' : '未开放'}
      </button>
    </div>
  )
}

function RenderOutputCard({
  projectId,
  output,
}: {
  projectId: string
  output: OpenMontageRenderOutput
}) {
  const src = openMontageRenderOutputMediaUrl(projectId, output.id)
  const downloadHref = openMontageRenderOutputMediaUrl(projectId, output.id, { download: true })
  return (
    <li className="pa-render__output" data-testid={`render-output-${output.id}`}>
      <div className="pa-render__output-head">
        <div>
          <strong>{output.label || renderKindLabel(output)}</strong>
          <span className="pa-render__output-kind">{renderKindLabel(output)} · {output.width}×{output.height}</span>
        </div>
        <a
          className="pa-render__download"
          href={downloadHref}
          download={output.fileName}
          data-testid={`render-download-${output.id}`}
        >
          <DownloadSimple aria-hidden="true" size={16} />下载 MP4
        </a>
      </div>
      <video
        className="pa-render__video"
        controls
        preload="metadata"
        src={src}
        aria-label={`${output.label || renderKindLabel(output)} 本地输出视频`}
        data-testid={`render-video-${output.id}`}
      />
      <dl className="pa-render__facts">
        <div><dt>尺寸</dt><dd>{output.width}×{output.height}</dd></div>
        <div><dt>时长</dt><dd>{formatRenderSeconds(output.durationSeconds)}</dd></div>
        <div><dt>大小</dt><dd>{formatRenderBytes(output.sizeBytes)}</dd></div>
        <div><dt>格式</dt><dd>{output.mimeType}</dd></div>
        <div><dt>Runtime</dt><dd>{output.runtime}</dd></div>
        <div><dt>来源比例</dt><dd>{output.aspect}</dd></div>
        <div><dt>SHA-256</dt><dd className="pa-render__mono">{output.sha256.slice(0, 12)}…{output.sha256.slice(-4)}</dd></div>
        <div><dt>生成时间</dt><dd>{formatLocalTime(output.createdAt)}</dd></div>
      </dl>
    </li>
  )
}

export function AdvancedRenderPanelView({
  projectId,
  data,
  loading,
  error,
  notice,
  actionError,
  busyAction,
  onRefresh,
  onPreview,
  onAspect,
}: AdvancedRenderPanelViewProps) {
  const busy = busyAction !== null
  const defaultRuntime = data?.defaultRuntime ?? null
  const runtimeReady = Boolean(data?.runtimes.some((runtime) => (
    runtime.id === defaultRuntime && runtime.selectable && runtime.verified && runtime.implemented
  )))
  const sourceAvailable = data?.sourceAvailable === true && data.source !== null
  const canRender = runtimeReady && sourceAvailable
  const blockReason = !runtimeReady
    ? '没有已验证可用的本地渲染 runtime，暂不能生成输出。'
    : !sourceAvailable
      ? '尚未检测到项目成片源视频，请先在后期制作中完成本地合成，再生成预览与多比例输出。'
      : null

  return (
    <section className="pa-render" aria-labelledby="pa-render-title" data-testid="advanced-render-panel">
      <header className="pa-render__head">
        <div>
          <span className="pa-render__eyebrow">LOCAL RENDER OUTPUTS</span>
          <h2 id="pa-render-title">高级本地渲染与多比例输出</h2>
          <p className="pa-render__hint">仅开放已完成端到端验证的本地 runtime；生成预览与多比例 MP4 经本机 ffmpeg 转码，不发起远端或付费调用。</p>
        </div>
        <button type="button" className="pa-render__btn" onClick={onRefresh} disabled={loading || busy} data-testid="render-refresh-button">
          <ArrowClockwise aria-hidden="true" size={16} />{loading ? '刷新中…' : '刷新输出'}
        </button>
      </header>

      {loading && !data && (
        <p className="pa-render__hint" role="status">正在读取本地渲染 runtime 与输出记录…</p>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={18} />
          <div><strong>本地渲染输出读取失败</strong><p>{error}</p></div>
          <button type="button" className="pa-render__btn" onClick={onRefresh} disabled={loading || busy}>重试</button>
        </div>
      )}

      {actionError && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={18} />
          <div><strong>{actionError.title}</strong><p>{actionError.message}{actionError.hint ? ` ${actionError.hint}` : ''}</p></div>
        </div>
      )}
      {notice && (
        <div className="pa-vstudio__alert" role="status" data-tone="success">
          <div><strong>{notice}</strong></div>
        </div>
      )}

      {data && (
        <>
          <div className="pa-render__runtimes" role="list" aria-label="渲染 runtime 可用性">
            {data.runtimes.map((runtime) => (
              <RuntimeRow key={runtime.id} runtime={runtime} busy={busy} />
            ))}
          </div>

          {sourceAvailable && data.source ? (
            <div className="pa-render__source">
              <strong>源成片已就绪</strong>
              <span>{data.source.width}×{data.source.height} · {formatRenderSeconds(data.source.durationSeconds)} · {formatRenderBytes(data.source.sizeBytes)}</span>
              <span className="pa-render__mono">{data.source.relativePath}</span>
              <span className="pa-render__mono">SHA {data.source.sha256.slice(0, 12)}…</span>
            </div>
          ) : (
            <p className="pa-render__reason" data-testid="render-source-missing">尚未检测到项目成片源视频；请先在后期制作中本地合成成片。</p>
          )}

          <div className="pa-render__actions">
            <button
              type="button"
              className="pa-render__btn"
              data-primary="true"
              onClick={onPreview}
              disabled={!canRender || busy}
              data-testid="render-preview-button"
            >
              {busyAction === 'preview' ? <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" /> : <Play aria-hidden="true" size={16} weight="fill" />}
              {busyAction === 'preview' ? '正在生成预览…' : '生成预览成片（宽度 ≤ 640）'}
            </button>
            {OPENMONTAGE_RENDER_OUTPUT_ASPECTS.map((aspect) => {
              const dimensions = OPENMONTAGE_RENDER_ASPECT_DIMENSIONS[aspect]
              const actionKey = `aspect:${aspect}`
              return (
                <button
                  key={aspect}
                  type="button"
                  className="pa-render__btn"
                  onClick={() => onAspect(aspect)}
                  disabled={!canRender || busy}
                  data-testid={renderAspectTestId(aspect)}
                >
                  {busyAction === actionKey ? <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" /> : null}
                  {busyAction === actionKey ? `正在输出 ${aspect}…` : `输出 ${aspect}（${dimensions.width}×${dimensions.height}）`}
                </button>
              )
            })}
          </div>
          {blockReason && <p className="pa-render__reason" id="pa-render-block-reason">{blockReason}</p>}

          <div className="pa-render__outputs-head">
            <h3>本地输出记录（{data.outputs.length}）</h3>
            <span className="pa-render__hint">相同来源与规格会自动复用已生成文件，不重复转码。</span>
          </div>
          {data.outputs.length === 0 ? (
            <p className="pa-render__hint">还没有本地输出。生成预览后，可继续输出 16:9、9:16 与 1:1 成片。</p>
          ) : (
            <ul className="pa-render__outputs">
              {data.outputs.map((output) => (
                <RenderOutputCard key={output.id} projectId={projectId} output={output} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

export function AdvancedRenderPanel({
  snapshot,
  onToast,
}: {
  snapshot: OpenMontageSnapshot
  onToast: (message: string, tone?: 'success' | 'warning' | 'info') => void
}) {
  const projectId = snapshot.project.id
  const [data, setData] = useState<OpenMontageRenderOutputsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<OpenMontageErrorInfo | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const seqRef = useRef(0)

  const load = useCallback(async (targetProjectId: string, silent = false) => {
    const seq = ++seqRef.current
    if (!silent) {
      setLoading(true)
      setError(null)
    }
    try {
      const result = await getOpenMontageRenderOutputs(targetProjectId)
      if (seq !== seqRef.current) return
      setData(result)
      if (!silent) setError(null)
    } catch (cause) {
      if (seq !== seqRef.current) return
      setError(describeOpenMontageError(cause, '本地渲染输出读取失败，请重试').message)
    } finally {
      if (!silent && seq === seqRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    setData(null)
    setNotice(null)
    setActionError(null)
    void load(projectId)
  }, [projectId, load])

  const runPreview = async () => {
    if (busyAction) return
    setBusyAction('preview')
    setActionError(null)
    setNotice(null)
    try {
      const result = await createOpenMontageRenderPreview(projectId, {
        clientRequestId: createClientRequestId(),
        ...(data?.defaultRuntime ? { runtime: data.defaultRuntime } : {}),
      })
      const message = result.reused
        ? `已复用现有预览成片（${result.output.width}×${result.output.height}），未重复转码。`
        : `预览成片已生成（${result.output.width}×${result.output.height}，${formatRenderBytes(result.output.sizeBytes)}）。`
      setNotice(message)
      onToast(message, 'success')
      await load(projectId, true)
    } catch (cause) {
      setActionError(describeOpenMontageError(cause, '生成预览成片失败，请检查项目源视频后重试'))
    } finally {
      setBusyAction(null)
    }
  }

  const runAspect = async (aspect: OpenMontageRenderAspect) => {
    if (busyAction) return
    const actionKey = `aspect:${aspect}`
    setBusyAction(actionKey)
    setActionError(null)
    setNotice(null)
    try {
      const result = await createOpenMontageRenderAspect(projectId, {
        clientRequestId: createClientRequestId(),
        aspect,
        ...(data?.defaultRuntime ? { runtime: data.defaultRuntime } : {}),
      })
      const message = result.reused
        ? `已复用现有 ${aspect} 成片（${result.output.width}×${result.output.height}），未重复转码。`
        : `${aspect} 成片已输出（${result.output.width}×${result.output.height}，${formatRenderBytes(result.output.sizeBytes)}）。`
      setNotice(message)
      onToast(message, 'success')
      await load(projectId, true)
    } catch (cause) {
      setActionError(describeOpenMontageError(cause, `输出 ${aspect} 成片失败，请检查项目源视频后重试`))
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <AdvancedRenderPanelView
      projectId={projectId}
      data={data}
      loading={loading}
      error={error}
      notice={notice}
      actionError={actionError}
      busyAction={busyAction}
      onRefresh={() => void load(projectId)}
      onPreview={() => void runPreview()}
      onAspect={(aspect) => void runAspect(aspect)}
    />
  )
}
