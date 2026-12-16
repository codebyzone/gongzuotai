import {
  ArrowClockwise,
  CheckCircle,
  DownloadSimple,
  FileText,
  FileZip,
  FilmSlate,
  ImageSquare,
  SpeakerHigh,
  SpinnerGap,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import {
  exportOpenMontageDelivery,
  getOpenMontageDelivery,
  importOpenMontageDeliveryAssets,
  type OpenMontageDeliveryResponse,
  type OpenMontageSnapshot,
} from '../hostClient'
import { formatLocalTime, type ToastState } from '../primitives'
import {
  DELIVERY_DELIVERABLES,
  buildDeliveryPanelModel,
  shortDeliveryHash,
  type DeliveryPanelModel,
} from './deliveryPanelModel'
import {
  IdempotencyKeyCache,
  describeOpenMontageError,
  latestArtifactOfType,
  stableStringify,
  type OpenMontageErrorInfo,
} from './projectReviewModel'

export interface DeliveryPanelProps {
  snapshot: OpenMontageSnapshot
  onSnapshotChange?: (snapshot: OpenMontageSnapshot) => void
  onRefreshProject?: () => void
  onToast?: (message: string, tone?: ToastState['tone']) => void
}

export function DeliveryPanel({
  snapshot,
  onSnapshotChange,
  onRefreshProject,
  onToast,
}: DeliveryPanelProps) {
  const projectId = snapshot.project.id
  const report = latestArtifactOfType(snapshot, 'render_report')
  const review = latestArtifactOfType(snapshot, 'final_review')
  const reloadKey = `${projectId}:${snapshot.revision}:${report?.id ?? ''}:${review?.id ?? ''}`
  const [inspection, setInspection] = useState<OpenMontageDeliveryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<OpenMontageErrorInfo | null>(null)
  const [actionError, setActionError] = useState<OpenMontageErrorInfo | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const seqRef = useRef(0)
  const trackerRef = useRef(new IdempotencyKeyCache())
  const callbacksRef = useRef({ onSnapshotChange, onToast })
  callbacksRef.current = { onSnapshotChange, onToast }

  const load = useCallback(async () => {
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const result = await getOpenMontageDelivery(projectId)
      if (seq !== seqRef.current) return
      setInspection(result)
      if (result.snapshot) callbacksRef.current.onSnapshotChange?.(result.snapshot)
    } catch (cause) {
      if (seq !== seqRef.current) return
      setError(describeOpenMontageError(cause, '加载成片交付状态失败，请稍后重试'))
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    setActionError(null)
    setNotice(null)
    void load()
    return () => {
      seqRef.current += 1
    }
  }, [reloadKey, load])

  const model = useMemo(
    () => (inspection ? buildDeliveryPanelModel(inspection) : null),
    [inspection],
  )

  const handleRefresh = () => {
    setActionError(null)
    void load()
    onRefreshProject?.()
  }

  const handleExport = async () => {
    if (!inspection || !model || busy) return
    if (!inspection.exportable) {
      const reason = model.exportBlockReason ?? '成片尚未通过验证，不能导出'
      setActionError(describeOpenMontageError(new Error(reason), reason))
      onToast?.(reason, 'warning')
      return
    }
    setBusy('export')
    setActionError(null)
    setNotice(null)
    const fingerprint = stableStringify({ projectId, deliverables: DELIVERY_DELIVERABLES })
    const clientRequestId = trackerRef.current.key('delivery-export', fingerprint)
    try {
      const result = await exportOpenMontageDelivery(projectId, {
        clientRequestId,
        deliverables: [...DELIVERY_DELIVERABLES],
      })
      const duplicate = result.duplicate === true
        || (result.exports.length > 0 && result.exports.every((item) => item.duplicate === true))
      trackerRef.current.clear('delivery-export')
      const message = duplicate
        ? `幂等命中：沿用既有 ${result.exports.length} 项导出记录，未生成重复文件。`
        : `已导出 ${result.exports.length} 项已验证产物（MP4 / SRT / 封面 / 项目 ZIP）。`
      setNotice(message)
      onToast?.(message, 'success')
      if (result.snapshot) callbacksRef.current.onSnapshotChange?.(result.snapshot)
      await load()
    } catch (cause) {
      const info = describeOpenMontageError(cause, '导出成片失败，请稍后重试')
      setActionError(info)
      onToast?.(info.message, 'warning')
    } finally {
      setBusy(null)
    }
  }

  const handleImport = async () => {
    if (!inspection || !model || busy) return
    if (!inspection.exportable) {
      const reason = model.importBlockReason ?? '成片尚未通过验证，不能导入素材库'
      setActionError(describeOpenMontageError(new Error(reason), reason))
      onToast?.(reason, 'warning')
      return
    }
    setBusy('import')
    setActionError(null)
    setNotice(null)
    const fingerprint = stableStringify({ projectId, deliverables: DELIVERY_DELIVERABLES })
    const clientRequestId = trackerRef.current.key('delivery-import', fingerprint)
    try {
      const result = await importOpenMontageDeliveryAssets(projectId, {
        clientRequestId,
        deliverables: [...DELIVERY_DELIVERABLES],
      })
      const duplicate = result.duplicate === true
        || (result.imports.length > 0 && result.imports.every((item) => item.duplicate || item.reused))
      trackerRef.current.clear('delivery-import')
      const reusedCount = result.imports.filter((item) => item.reused).length
      const duplicateCount = result.imports.filter((item) => item.duplicate).length
      const message = duplicate
        ? `幂等命中：沿用既有素材库导入结果（${result.imports.length} 项）。`
        : `已无损导入素材库 ${result.imports.length} 项${reusedCount > 0 ? `，其中复用既有引用 ${reusedCount} 项` : ''}${duplicateCount > 0 ? `，文件去重命中 ${duplicateCount} 项` : ''}。`
      setNotice(message)
      onToast?.(message, 'success')
      if (result.snapshot) callbacksRef.current.onSnapshotChange?.(result.snapshot)
      await load()
    } catch (cause) {
      const info = describeOpenMontageError(cause, '导入素材库失败，请稍后重试')
      setActionError(info)
      onToast?.(info.message, 'warning')
    } finally {
      setBusy(null)
    }
  }

  return (
    <DeliveryPanelView
      model={model}
      loading={loading}
      error={error}
      actionError={actionError}
      notice={notice}
      busy={busy}
      onRefresh={handleRefresh}
      onExport={() => void handleExport()}
      onImport={() => void handleImport()}
    />
  )
}

export interface DeliveryPanelViewProps {
  model: DeliveryPanelModel | null
  loading?: boolean
  error?: OpenMontageErrorInfo | null
  actionError?: OpenMontageErrorInfo | null
  notice?: string | null
  busy?: 'export' | 'import' | null
  onRefresh?: () => void
  onExport?: () => void
  onImport?: () => void
}

function DownloadLink({
  href,
  download,
  children,
  label,
}: {
  href: string
  download?: boolean
  children: ReactNode
  label?: string
}) {
  return (
    <a
      className="pa-delivery__link-btn"
      href={href}
      download={download ? '' : undefined}
      aria-label={label}
    >
      <DownloadSimple aria-hidden="true" size={15} />{children}
    </a>
  )
}

export function canSeekMediaElement(seekable: TimeRanges | null | undefined, duration: number): boolean {
  if (!seekable || seekable.length === 0) return false
  if (!Number.isFinite(duration) || duration <= 0) return false
  try {
    return seekable.end(seekable.length - 1) > 0
  } catch {
    return false
  }
}

type SeekableMediaState = 'direct' | 'loading' | 'blob' | 'failed'

function useSeekableMediaSource(url: string | null, fallbackMimeType: string) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [fallbackState, setFallbackState] = useState<SeekableMediaState>('direct')
  const attemptedRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    attemptedRef.current = null
    setBlobUrl(null)
    setFallbackState('direct')
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [url])

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }, [blobUrl])

  const ensureSeekable = useCallback((element: HTMLMediaElement) => {
    if (!url || blobUrl || attemptedRef.current === url) return
    if (canSeekMediaElement(element.seekable, element.duration)) return
    attemptedRef.current = url
    setFallbackState('loading')
    const controller = new AbortController()
    abortRef.current = controller
    void fetch(url, { signal: controller.signal, credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`media fetch failed: ${response.status}`)
        const raw = await response.blob()
        const type = raw.type || response.headers.get('content-type') || fallbackMimeType
        return new Blob([raw], { type })
      })
      .then((blob) => {
        if (controller.signal.aborted) return
        setBlobUrl(URL.createObjectURL(blob))
        setFallbackState('blob')
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setFallbackState('failed')
      })
  }, [blobUrl, fallbackMimeType, url])

  const handleMediaMetadata = useCallback((event: SyntheticEvent<HTMLMediaElement>) => {
    ensureSeekable(event.currentTarget)
  }, [ensureSeekable])

  return {
    src: blobUrl ?? url,
    fallbackState,
    handleMediaMetadata,
  }
}

function MediaMeta({ rows }: { rows: DeliveryPanelModel['video']['metaRows'] }) {
  if (rows.length === 0) return null
  return (
    <dl className="pa-delivery__meta-grid">
      {rows.map((row) => (
        <div key={row.key}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function DeliveryPanelView({
  model,
  loading = false,
  error = null,
  actionError = null,
  notice = null,
  busy = null,
  onRefresh,
  onExport,
  onImport,
}: DeliveryPanelViewProps) {
  const videoMedia = useSeekableMediaSource(model?.video.available && model.video.url ? model.video.url : null, 'video/mp4')
  const audioMedia = useSeekableMediaSource(model?.audio.available && model.audio.url ? model.audio.url : null, 'audio/wav')
  return (
    <section className="pa-delivery" aria-labelledby="pa-delivery-title">
      <header className="pa-delivery__head">
        <div>
          <span className="pa-delivery__eyebrow">DELIVERY &amp; LIBRARY</span>
          <h2 id="pa-delivery-title">成片交付、预览与素材库</h2>
          <p className="pa-delivery__hint">
            导出仅针对已验证成片：需通过成片质检、人工审批且输入未过期。视频通过 Host 认证媒体路由真实播放并支持 Range 拖动；导出文件与素材库引用均来自本地真实产物。
          </p>
        </div>
        <div className="pa-delivery__head-actions">
          <button
            type="button"
            className="pa-delivery__btn"
            onClick={onRefresh}
            disabled={!onRefresh || loading || busy !== null}
          >
            {loading ? <SpinnerGap aria-hidden="true" size={16} className="pa-delivery__spin" /> : <ArrowClockwise aria-hidden="true" size={16} />}
            {loading ? '刷新中…' : '刷新成片状态'}
          </button>
          <button
            type="button"
            className="pa-delivery__btn"
            data-primary="true"
            onClick={onExport}
            disabled={!onExport || !model || !model.exportable || busy !== null}
            title={model?.exportBlockReason ?? model?.exportSummary ?? '导出已验证成片'}
          >
            {busy === 'export' ? <SpinnerGap aria-hidden="true" size={16} className="pa-delivery__spin" /> : <DownloadSimple aria-hidden="true" size={16} />}
            {busy === 'export' ? '正在导出…' : '导出 MP4 / SRT / 封面 / ZIP'}
          </button>
          <button
            type="button"
            className="pa-delivery__btn"
            onClick={onImport}
            disabled={!onImport || !model || !model.exportable || busy !== null}
            title={model?.importBlockReason ?? model?.librarySummary ?? '导入素材库'}
          >
            {busy === 'import' ? <SpinnerGap aria-hidden="true" size={16} className="pa-delivery__spin" /> : <CheckCircle aria-hidden="true" size={16} />}
            {busy === 'import' ? '正在导入素材库…' : '无损导入素材库'}
          </button>
        </div>
      </header>

      {error && (
        <div className="pa-delivery__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>{error.title}</strong>
            <p>{error.message}</p>
            {error.hint && <p>{error.hint}</p>}
          </div>
          {onRefresh && (
            <button type="button" className="pa-delivery__btn" onClick={onRefresh} disabled={loading}>
              重试
            </button>
          )}
        </div>
      )}

      {actionError && (
        <div className="pa-delivery__alert" role="alert" data-tone="danger" data-testid="delivery-action-error">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>{actionError.title}</strong>
            <p>{actionError.message}</p>
            {actionError.hint && <p>{actionError.hint}</p>}
          </div>
        </div>
      )}

      {notice && (
        <div className="pa-delivery__alert" role="status" data-tone="success">
          <CheckCircle aria-hidden="true" size={18} />
          <div>
            <strong>交付操作完成</strong>
            <p>{notice}</p>
          </div>
        </div>
      )}

      {!model && loading && (
        <p className="pa-delivery__empty" role="status">
          <SpinnerGap aria-hidden="true" size={16} className="pa-delivery__spin" />正在加载成片验证与交付状态…
        </p>
      )}

      {!model && !loading && !error && (
        <p className="pa-delivery__empty">暂无成片交付信息，请刷新成片状态。</p>
      )}

      {model && (
        <>
          <div className="pa-delivery__status-row" aria-label="成片交付状态摘要">
            <span className="pa-delivery__pill" data-tone={model.statusTone}>{model.statusLabel}</span>
            <span className="pa-delivery__pill" data-tone={model.approvalTone}>审批：{model.approvalLabel}</span>
            <span className="pa-delivery__pill" data-tone={model.previewTone}>{model.previewLabel}</span>
            <span className="pa-delivery__pill" data-tone={model.exportTone}>{model.exportLabel}</span>
          </div>
          <p className="pa-delivery__summary">{model.statusSummary}</p>

          <div className="pa-delivery__status-grid" aria-label="成片交付关键指标">
            {model.stats.map((stat) => (
              <div key={stat.key} className="pa-delivery__stat" data-tone={stat.tone}>
                <span>{stat.label}</span>
                <strong>{stat.value}</strong>
                <small>{stat.note}</small>
              </div>
            ))}
          </div>

          {(model.previewBlockReason || model.exportBlockReason) && (
            <div className="pa-delivery__blocked" role="note" aria-label="交付限制说明">
              <WarningCircle aria-hidden="true" size={17} />
              <div>
                {model.previewBlockReason && <p><strong>预览限制：</strong>{model.previewBlockReason}</p>}
                {model.exportBlockReason && <p><strong>导出限制：</strong>{model.exportBlockReason}</p>}
              </div>
            </div>
          )}

          {model.issues.length > 0 && (
            <div className="pa-delivery__section" aria-label="成片交付问题">
              <div className="pa-delivery__section-head">
                <h3>交付校验问题</h3>
                <span className="pa-delivery__meta">{model.issues.length} 项</span>
              </div>
              <div className="pa-delivery__issue-list">
                {model.issues.map((issue) => (
                  <article key={issue.key} className="pa-delivery__issue" data-tone={issue.tone} data-code={issue.code}>
                    <div className="pa-delivery__issue-top">
                      <WarningCircle aria-hidden="true" size={16} />
                      <span className="pa-delivery__pill" data-tone={issue.tone}>{issue.blockingLabel}</span>
                      <code>{issue.code}</code>
                    </div>
                    <p>{issue.message}</p>
                    {issue.detailsText && <code className="pa-delivery__issue-details">{issue.detailsText}</code>}
                  </article>
                ))}
              </div>
            </div>
          )}

          <div className="pa-delivery__section" aria-label="成片媒体预览">
            <div className="pa-delivery__section-head">
              <h3>成片媒体预览</h3>
              <span className="pa-delivery__meta">{model.mediaNote}</span>
            </div>
            <div className="pa-delivery__preview-grid">
              <article className="pa-delivery__preview pa-delivery__preview--video" aria-label="成片视频预览">
                <header>
                  <h4><FilmSlate aria-hidden="true" size={16} />{model.video.label}</h4>
                  <span className="pa-delivery__pill" data-tone={model.video.available ? 'success' : 'muted'}>
                    {model.video.available ? '可播放' : '不可预览'}
                  </span>
                </header>
                <p className="pa-delivery__preview-summary">{model.video.summary}</p>
                {model.video.available && model.video.url ? (
                  <>
                    <video
                      className="pa-delivery__video"
                      controls
                      playsInline
                      preload="metadata"
                      src={videoMedia.src ?? undefined}
                      onLoadedMetadata={videoMedia.handleMediaMetadata}
                      data-preview-source={videoMedia.fallbackState}
                      aria-label="成片 MP4 视频"
                    >
                      当前浏览器不支持内嵌视频播放，请下载 MP4 查看。
                    </video>
                    {videoMedia.fallbackState === 'failed' && (
                      <p className="pa-delivery__preview-summary" role="status" data-testid="delivery-video-seek-fallback">
                        宿主未返回可拖动媒体流；视频仍可直接播放，精确拖动请先下载 MP4。
                      </p>
                    )}
                    <div className="pa-delivery__preview-actions">
                      {model.video.downloadUrl && (
                        <DownloadLink href={model.video.downloadUrl} download label="本地下载成片 MP4">下载 MP4</DownloadLink>
                      )}
                      <a className="pa-delivery__link-btn" href={model.video.url} target="_blank" rel="noreferrer">
                        新窗口打开视频
                      </a>
                    </div>
                  </>
                ) : (
                  <p className="pa-delivery__empty">{model.video.emptyText}</p>
                )}
                <MediaMeta rows={model.video.metaRows} />
              </article>

              <article className="pa-delivery__preview" aria-label="配音音轨预览">
                <header>
                  <h4><SpeakerHigh aria-hidden="true" size={16} />{model.audio.label}</h4>
                  <span className="pa-delivery__pill" data-tone={model.audio.available ? 'success' : 'muted'}>
                    {model.audio.available ? '可播放' : '不可预览'}
                  </span>
                </header>
                <p className="pa-delivery__preview-summary">{model.audio.summary}</p>
                {model.audio.available && model.audio.url ? (
                  <>
                    <audio
                      className="pa-delivery__audio"
                      controls
                      preload="metadata"
                      src={audioMedia.src ?? undefined}
                      onLoadedMetadata={audioMedia.handleMediaMetadata}
                      data-preview-source={audioMedia.fallbackState}
                      aria-label="成片配音音轨"
                    >
                      当前浏览器不支持内嵌音频播放，请下载 WAV 查看。
                    </audio>
                    {audioMedia.fallbackState === 'failed' && (
                      <p className="pa-delivery__preview-summary" role="status" data-testid="delivery-audio-seek-fallback">
                        宿主未返回可拖动音频流；音轨仍可直接播放，如需精确定位请下载 WAV。
                      </p>
                    )}
                    {model.audio.downloadUrl && (
                      <div className="pa-delivery__preview-actions">
                        <DownloadLink href={model.audio.downloadUrl} download label="本地下载配音 WAV">下载 WAV</DownloadLink>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="pa-delivery__empty">{model.audio.emptyText}</p>
                )}
                <MediaMeta rows={model.audio.metaRows} />
              </article>

              <article className="pa-delivery__preview" aria-label="封面预览">
                <header>
                  <h4><ImageSquare aria-hidden="true" size={16} />{model.cover.label}</h4>
                  <span className="pa-delivery__pill" data-tone={model.cover.available ? 'success' : 'muted'}>
                    {model.cover.available ? '可查看' : '不可预览'}
                  </span>
                </header>
                <p className="pa-delivery__preview-summary">{model.cover.summary}</p>
                {model.cover.available && model.cover.url ? (
                  <>
                    <img
                      className="pa-delivery__cover"
                      src={model.cover.url}
                      alt={`成片封面 ${model.cover.summary}`}
                      loading="lazy"
                    />
                    {model.cover.downloadUrl && (
                      <div className="pa-delivery__preview-actions">
                        <DownloadLink href={model.cover.downloadUrl} download label="本地下载封面 PNG">下载封面 PNG</DownloadLink>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="pa-delivery__empty">{model.cover.emptyText}</p>
                )}
                <MediaMeta rows={model.cover.metaRows} />
              </article>

              <article className="pa-delivery__preview" aria-label="字幕预览">
                <header>
                  <h4><FileText aria-hidden="true" size={16} />{model.subtitles.label}</h4>
                  <span className="pa-delivery__pill" data-tone={model.subtitles.available ? 'success' : 'muted'}>
                    {model.subtitles.available ? '可查看' : '不可预览'}
                  </span>
                </header>
                <p className="pa-delivery__preview-summary">{model.subtitles.summary}</p>
                {model.subtitles.available ? (
                  <>
                    <div className="pa-delivery__preview-actions">
                      {model.subtitles.downloadUrl && (
                        <DownloadLink href={model.subtitles.downloadUrl} download label="本地下载字幕 SRT">下载 SRT</DownloadLink>
                      )}
                      {model.subtitles.url && (
                        <a className="pa-delivery__link-btn" href={model.subtitles.url} target="_blank" rel="noreferrer">
                          查看 SRT 原文
                        </a>
                      )}
                    </div>
                    {model.subtitles.cueRows.length > 0 ? (
                      <ol className="pa-delivery__cues" aria-label="字幕条目预览">
                        {model.subtitles.cueRows.map((cue) => (
                          <li key={cue.key}>
                            <span className="pa-delivery__cue-index">#{cue.index}</span>
                            <span className="pa-delivery__cue-time">{cue.rangeText}</span>
                            <span className="pa-delivery__cue-text">{cue.text}</span>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="pa-delivery__empty">{model.subtitles.emptyText}</p>
                    )}
                  </>
                ) : (
                  <p className="pa-delivery__empty">{model.subtitles.emptyText}</p>
                )}
                <MediaMeta rows={model.subtitles.metaRows} />
              </article>
            </div>
          </div>

          <div className="pa-delivery__section" aria-label="导出产物">
            <div className="pa-delivery__section-head">
              <h3>导出产物与本地下载</h3>
              <span className="pa-delivery__meta">{model.exports.length} 项已验证导出</span>
            </div>
            <p className="pa-delivery__section-hint">{model.exportSummary}</p>
            {model.exports.length === 0 ? (
              <p className="pa-delivery__empty">
                尚未导出任何产物。{model.exportable ? '点击上方「导出 MP4 / SRT / 封面 / ZIP」生成确定性文件与可安全解包的项目 ZIP。' : '当前成片未通过验证，导出已禁用。'}
              </p>
            ) : (
              <div className="pa-delivery__table-wrap">
                <table className="pa-delivery__table">
                  <thead>
                    <tr>
                      <th scope="col">交付物</th>
                      <th scope="col">格式</th>
                      <th scope="col">文件名</th>
                      <th scope="col">大小</th>
                      <th scope="col">SHA-256</th>
                      <th scope="col">成片修订</th>
                      <th scope="col">导出时间</th>
                      <th scope="col">本地下载</th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.exports.map((row) => (
                      <tr key={row.key} data-deliverable={row.deliverableLabel}>
                        <th scope="row" data-label="交付物">
                          {row.deliverableLabel}
                          {row.duplicateLabel && <span className="pa-delivery__pill" data-tone="info">{row.duplicateLabel}</span>}
                        </th>
                        <td data-label="格式">{row.formatLabel}</td>
                        <td data-label="文件名"><code>{row.fileName}</code></td>
                        <td data-label="大小">{row.sizeText}</td>
                        <td data-label="SHA-256"><code>{row.shaShort}</code></td>
                        <td data-label="成片修订">{row.composeLabel}</td>
                        <td data-label="导出时间">{formatLocalTime(row.createdAt)}</td>
                        <td data-label="本地下载">
                          {row.downloadAvailable && row.downloadUrl ? (
                            <DownloadLink href={row.downloadUrl} download label={`本地下载 ${row.fileName}`}>下载</DownloadLink>
                          ) : (
                            <span className="pa-delivery__pill" data-tone="muted">不可下载</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="pa-delivery__section" aria-label="素材库引用">
            <div className="pa-delivery__section-head">
              <h3>素材库无损引用</h3>
              <span className="pa-delivery__meta">{model.libraryImports.length} 项已导入</span>
            </div>
            <p className="pa-delivery__section-hint">{model.librarySummary}</p>
            {model.libraryImports.length === 0 ? (
              <p className="pa-delivery__empty">
                尚未引用到素材库。{model.exportable ? '点击上方「无损导入素材库」将已导出的 MP4、SRT、封面与项目 ZIP 以唯一来源和内容 hash 写入素材库。' : '当前成片未通过验证，导入素材库已禁用。'}
              </p>
            ) : (
              <div className="pa-delivery__table-wrap">
                <table className="pa-delivery__table">
                  <thead>
                    <tr>
                      <th scope="col">类型</th>
                      <th scope="col">名称</th>
                      <th scope="col">大小</th>
                      <th scope="col">内容 SHA-256</th>
                      <th scope="col">来源与修订</th>
                      <th scope="col">标签</th>
                      <th scope="col">导入时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.libraryImports.map((row) => (
                      <tr key={row.key}>
                        <th scope="row" data-label="类型">{row.kindLabel}</th>
                        <td data-label="名称">{row.name}</td>
                        <td data-label="大小">{row.sizeText}</td>
                        <td data-label="内容 SHA-256"><code>{row.shaShort}</code></td>
                        <td data-label="来源与修订">{row.sourceLabel}</td>
                        <td data-label="标签">{row.tagsLabel}</td>
                        <td data-label="导入时间">{formatLocalTime(row.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="pa-delivery__section" aria-label="成片校验依据">
            <div className="pa-delivery__section-head">
              <h3>成片验证依据</h3>
              <span className="pa-delivery__meta">交付包 {model.composeRows.find((row) => row.key === 'bundle')?.value ?? shortDeliveryHash(null)}</span>
            </div>
            {model.composeRows.length === 0 ? (
              <p className="pa-delivery__empty">尚未生成渲染成片包；完成剪辑渲染与质检后会显示校验产物、运行时与一致性信息。</p>
            ) : (
              <dl className="pa-delivery__facts">
                {model.composeRows.map((row) => (
                  <div key={row.key}>
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          <p className="pa-delivery__foot">
            <FileZip aria-hidden="true" size={15} />成片导出与素材库操作全程在本机完成，不发起付费调用；ZIP 使用确定性条目与安全解包校验，重复导出与重复导入保持幂等。
          </p>
        </>
      )}
    </section>
  )
}
