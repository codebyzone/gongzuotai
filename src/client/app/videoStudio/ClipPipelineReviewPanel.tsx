import {
  ArrowClockwise,
  CheckCircle,
  DownloadSimple,
  Play,
  Scissors,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageClipPipelineImport,
  openMontageClipPipelineMediaUrl,
  renderOpenMontageClipPipeline,
  type OpenMontageClipPipelineImportDetail,
  type OpenMontageClipPipelineRenderState,
  type OpenMontageSnapshot,
} from '../hostClient'
import { createClientRequestId } from './videoStudioModel'

const STATUS_LABELS: Record<OpenMontageClipPipelineRenderState['status'], string> = {
  pending: '待渲染',
  rendering: '渲染中',
  succeeded: '已完成',
  failed: '失败',
}

const ORIGIN_LABELS: Record<string, string> = {
  provided_srt: '用户提供 SRT',
  provided_vtt: '用户提供 WebVTT',
  provided_timed: '用户提供 [时码] 文本',
  provided_plain: '用户提供纯文本（无时码，已拒绝）',
  embedded_subtitle: '源视频内嵌字幕（FFmpeg 提取）',
}

function shortHash(value: string | null | undefined): string {
  if (!value) return '—'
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

export function ClipPipelineReviewContent({
  detail,
  projectId,
  onRenderChange,
}: {
  detail: OpenMontageClipPipelineImportDetail
  projectId: string
  onRenderChange: (render: OpenMontageClipPipelineRenderState) => void
}) {
  const { extraction, render, renderOptions } = detail
  const [approved, setApproved] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const renderingRef = useRef(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  const canRender = renderOptions.rendererAvailable && approved && !rendering
  const renderBlockedReason = !renderOptions.rendererAvailable
    ? (renderOptions.rendererReason || '本机 FFmpeg 切片渲染服务不可用')
    : !approved
      ? '请先核对源视频许可、转录时间码、候选片段、说话人、字幕安全区与预算，并勾选确认后再渲染'
      : null

  const handleRender = async () => {
    if (renderingRef.current || !canRender) return
    renderingRef.current = true
    setRendering(true)
    setActionError(null)
    setActionNotice(null)
    const fingerprint = JSON.stringify({ approvePlan: true })
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    try {
      const result = await renderOpenMontageClipPipeline(projectId, {
        clientRequestId: requestRef.current.id,
        approvePlan: true,
      })
      requestRef.current = null
      onRenderChange(result.render)
      const output = result.render.output
      setActionNotice(output
        ? `切片已在本机渲染完成（${extraction.pipeline} · ${output.candidateCount} 个候选片段 · 总时长 ${formatSec(output.totalDurationSeconds)}）；全程仅本机 FFmpeg、零付费、零远端，转录文本逐字来自源转录。`
        : '切片本机渲染已完成。')
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染切片候选失败，请重试')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  const output = render?.output ?? null
  const { sourceVideo, transcript, subtitlePolicy, budget, provider, capabilities, manifest } = extraction

  return (
    <div className="pa-media__review-content">
      <div className="pa-media__badges">
        <span className="pa-media__badge" data-tone="success" data-testid="clip-paid-badge">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />零付费（paidCalls: false）
        </span>
        <span className="pa-media__badge" data-tone="neutral" data-testid="clip-local-badge">仅本机 FFmpeg 切片 · 无远端/网络</span>
        <span className="pa-media__badge" data-tone="neutral">源视频授权已声明 · 转录不虚构</span>
        <span className="pa-media__badge" data-tone="neutral">模板 {extraction.pipeline}</span>
      </div>

      <section className="pa-media__block" aria-labelledby="clip-manifest-label">
        <h3 id="clip-manifest-label">模板 manifest、playbook 与 provider</h3>
        <dl className="pa-media__facts">
          <div><dt>manifest</dt><dd data-testid="clip-manifest-name">{manifest.name} · v{manifest.version}</dd></div>
          <div><dt>切片模板</dt><dd data-testid="clip-pipeline-value">{extraction.pipeline}</dd></div>
          <div><dt>稳定性 / 类别</dt><dd>{manifest.stability} · {manifest.category}</dd></div>
          <div><dt>manifest 哈希</dt><dd title={manifest.manifestHash}><code>{shortHash(manifest.manifestHash)}</code></dd></div>
          <div><dt>风格 playbook</dt><dd data-testid="clip-playbook-value">{extraction.playbook}（{extraction.playbookSource}）</dd></div>
          <div><dt>阶段</dt><dd>{manifest.stages.map((stage) => stage.name).join(' → ')}</dd></div>
          <div><dt>输出规格</dt><dd data-testid="clip-output-spec">{extraction.width}×{extraction.height} · {extraction.fps} fps · {extraction.aspectRatio} · {extraction.candidates.length} 个候选片段</dd></div>
          <div><dt>切片范围</dt><dd>{extraction.minClipDurationSec}–{extraction.maxClipDurationSec} 秒 · 请求 {extraction.requestedCandidateCount} 个</dd></div>
          <div><dt>声明工具</dt><dd>{manifest.declaredTools.join('、') || '—'}</dd></div>
        </dl>
        <div className="pa-media__caps">
          <div className="pa-media__cap" data-tone={provider.activeProvider ? 'supported' : 'blocked'} data-testid="clip-provider-status">
            <strong>切片 provider：{provider.activeProvider}（{provider.mode}）</strong>
            <p>{provider.note}</p>
            <p>请求 provider：{provider.requestedProvider}；远端请求：{provider.remoteRequested.join('、') || '无'}；remoteCalls: {provider.remoteCalls}；networkUsed: {String(provider.networkUsed)}</p>
            {provider.disabledReasons.length > 0 && (
              <ul className="pa-media__list">
                {provider.disabledReasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            )}
          </div>
          <div className="pa-media__cap" data-tone={capabilities.localRenderAvailable ? 'supported' : 'blocked'}>
            <strong>本机渲染：{capabilities.localRenderAvailable ? '可用' : '不可用'}（{capabilities.ffmpegPath} / {capabilities.ffprobePath}）</strong>
            <p>{capabilities.note}</p>
            <p>转录模式：{capabilities.transcriptMode}；缺失本地工具：{capabilities.missingTools.join('、') || '无'}</p>
            <p>{renderOptions.ffmpegStageNote}</p>
          </div>
          <div className="pa-media__cap" data-tone="neutral">
            <strong>远端/生成工具（全部禁用，共 {provider.tools.filter((tool) => tool.kind === 'remote').length} 个）</strong>
            <p>{provider.tools.filter((tool) => tool.kind === 'remote').map((tool) => `${tool.name}: ${tool.reason}`).join('；') || '无'}</p>
          </div>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="clip-source-label">
        <h3 id="clip-source-label">授权源视频与许可</h3>
        <div className="pa-media__table-wrap" role="region" aria-label="源视频表" tabIndex={0}>
          <table className="pa-media__table" data-testid="clip-source-table">
            <thead>
              <tr><th>源视频</th><th>规格</th><th>探测信息</th><th>SHA-256</th><th>许可</th></tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>{sourceVideo.name}</strong><br /><code>{sourceVideo.id}</code><br /><small>资产 {sourceVideo.assetId} · {sourceVideo.provenance.provider}</small></td>
                <td>{formatBytes(sourceVideo.sizeBytes)}<br /><small>{sourceVideo.mimeType} · {sourceVideo.kind}</small></td>
                <td>{sourceVideo.probe.width}×{sourceVideo.probe.height} · {sourceVideo.probe.fps} fps · {formatSec(sourceVideo.probe.durationSec)}<br /><small>视频 {sourceVideo.probe.videoCodec} / 音频 {sourceVideo.probe.audioCodec}（hasAudio: {String(sourceVideo.probe.hasAudio)}）</small></td>
                <td><code title={sourceVideo.sha256}>{shortHash(sourceVideo.sha256)}</code></td>
                <td><span className="pa-media__badge" data-tone="success">已声明 {sourceVideo.license}</span><br /><small>作者：{sourceVideo.author || '—'}{sourceVideo.licenseUrl ? ` · ${sourceVideo.licenseUrl}` : ''}</small>{sourceVideo.usageNotes && <><br /><small>{sourceVideo.usageNotes}</small></>}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="clip-transcript-label">
        <h3 id="clip-transcript-label">转录来源与分段（{transcript.segmentCount} 段 · {transcript.speakers.length} 位说话人）</h3>
        <dl className="pa-media__facts">
          <div><dt>转录来源</dt><dd data-testid="clip-transcript-origin">{ORIGIN_LABELS[transcript.origin] ?? transcript.origin}（{transcript.origin}）</dd></div>
          <div><dt>来源名称</dt><dd>{transcript.sourceName}{transcript.sourceAssetId ? <> · 资产 <code>{transcript.sourceAssetId}</code></> : ''}</dd></div>
          <div><dt>语言 / 时长</dt><dd>{transcript.language} · {formatSec(transcript.durationSec)}</dd></div>
          <div><dt>说话人</dt><dd data-testid="clip-speakers">{transcript.speakers.join('、') || '—'}（标注完整：{String(transcript.speakerLabelsComplete)}）</dd></div>
          <div><dt>说明</dt><dd>{transcript.note}</dd></div>
        </dl>
        <div className="pa-media__table-wrap" role="region" aria-label="转录分段表" tabIndex={0}>
          <table className="pa-media__table" data-testid="clip-transcript-table">
            <thead>
              <tr><th>#</th><th>源时间码</th><th>说话人</th><th>文本（逐字来自转录）</th></tr>
            </thead>
            <tbody>
              {transcript.segments.map((segment) => (
                <tr key={segment.id} data-testid={`clip-segment-row-${segment.id}`}>
                  <td>{segment.index}<br /><small><code>{segment.id}</code></small></td>
                  <td><code>{segment.sourceStartTimecode}</code><br />→ <code>{segment.sourceEndTimecode}</code><br /><small>{formatSec(segment.startSec)} – {formatSec(segment.endSec)}</small></td>
                  <td>{segment.speaker}{!segment.speakerLabeled && <> <span className="pa-media__badge" data-tone="warning">未标注</span></>}</td>
                  <td>{segment.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="clip-candidates-label">
        <h3 id="clip-candidates-label">候选精彩片段（{extraction.candidates.length} 个，保留原时间码）</h3>
        <div className="pa-media__table-wrap" role="region" aria-label="候选片段表" tabIndex={0}>
          <table className="pa-media__table" data-testid="clip-candidates-table">
            <thead>
              <tr><th>候选</th><th>原视频时间码</th><th>时长</th><th>说话人 / 分段</th><th>逐字文本与选取理由</th></tr>
            </thead>
            <tbody>
              {extraction.candidates.slice().sort((a, b) => a.order - b.order).map((candidate) => (
                <tr key={candidate.id} data-testid={`clip-candidate-row-${candidate.id}`}>
                  <td><strong>{candidate.order}. {candidate.title}</strong><br /><code>{candidate.id}</code><br /><small>评分 {candidate.score} · {candidate.aspectRatio} {candidate.width}×{candidate.height}</small></td>
                  <td><code data-testid={`clip-candidate-timecode-${candidate.id}`}>{candidate.sourceStartTimecode}</code><br />→ <code>{candidate.sourceEndTimecode}</code><br /><small>{formatSec(candidate.sourceStartSec)} – {formatSec(candidate.sourceEndSec)}</small></td>
                  <td>{formatSec(candidate.durationSec)}</td>
                  <td>{candidate.speakers.join('、') || '—'}<br /><small>{candidate.segmentIds.join(' → ')}</small></td>
                  <td>{candidate.text}<br /><small>理由：{candidate.selectionReason}</small><br /><small>字幕 {candidate.subtitleLines.length} 行 · 原时间码保留 {String(candidate.sourceTimecodePreserved)} · 不虚构 {String(candidate.noFabricatedSpeech)}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="clip-subtitle-label">
        <h3 id="clip-subtitle-label">字幕安全区策略与预算/许可</h3>
        <dl className="pa-media__facts">
          <div><dt>字幕画布</dt><dd data-testid="clip-subtitle-spec">{subtitlePolicy.width}×{subtitlePolicy.height}（{subtitlePolicy.aspectRatio}）· {subtitlePolicy.fontName} {subtitlePolicy.fontSize}px</dd></div>
          <div><dt>安全边距</dt><dd>左右 {subtitlePolicy.sideMarginPx}px · 底部 {subtitlePolicy.bottomMarginPx}px · 顶部 {subtitlePolicy.topMarginPx}px</dd></div>
          <div><dt>行数与行长</dt><dd>最多 {subtitlePolicy.maxLines} 行 · 单行最多 {subtitlePolicy.maxCharsPerLine} 字符 · 超出自动拆分连续字幕</dd></div>
          <div><dt>策略说明</dt><dd>{subtitlePolicy.note}</dd></div>
          <div><dt>预算上限</dt><dd data-testid="clip-budget-cap">{budget.currency} {(budget.capMinor / 100).toFixed(2)}（capMinor: {budget.capMinor}）</dd></div>
          <div><dt>预计成本</dt><dd data-testid="clip-budget-cost">{budget.currency} {(budget.estimatedCostMinor / 100).toFixed(2)}（estimatedCostMinor: {budget.estimatedCostMinor}）</dd></div>
          <div><dt>调用记录</dt><dd>paidCalls: {String(budget.paidCalls)} · remoteCalls: {budget.remoteCalls} · networkUsed: {String(budget.networkUsed)}</dd></div>
          <div><dt>预算审批</dt><dd>{budget.approvalRequired ? '渲染前必须显式 approvePlan' : '无需审批'}</dd></div>
        </dl>
        <div className="pa-media__table-wrap" role="region" aria-label="切片许可表" tabIndex={0}>
          <table className="pa-media__table" data-testid="clip-licenses-table">
            <thead>
              <tr><th>源视频</th><th>许可</th><th>作者/署名</th><th>许可链接</th><th>使用说明</th><th>SHA-256</th></tr>
            </thead>
            <tbody>
              {extraction.licenses.map((record) => (
                <tr key={record.ref}>
                  <td><strong>{record.name}</strong><br /><small><code>{record.ref}</code> · 资产 {record.assetId}</small></td>
                  <td><span className="pa-media__badge" data-tone="success">已声明 {record.license}</span></td>
                  <td>{record.author || '—'}</td>
                  <td>{record.licenseUrl ? <code>{record.licenseUrl}</code> : '—'}</td>
                  <td><small>{record.usageNotes || '—'}</small></td>
                  <td><code title={record.sha256}>{shortHash(record.sha256)}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {extraction.warnings.length > 0 && (
        <div className="pa-vstudio__alert" data-tone="warning" data-testid="clip-warnings">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>能力与隐私提示（敏感信息脱敏 {extraction.redactionCount} 处）</strong>
            <ul className="pa-media__list">
              {extraction.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </div>
        </div>
      )}

      <section className="pa-media__block" aria-labelledby="clip-render-label">
        <h3 id="clip-render-label">确认与本地渲染</h3>
        <label className="pa-media__approve">
          <input
            type="checkbox"
            checked={approved}
            disabled={rendering}
            onChange={(event) => setApproved(event.target.checked)}
            data-testid="clip-approve-checkbox"
          />
          <span>我已核对：这是真实 {manifest.name} 流水线（{extraction.pipeline} · {extraction.playbook}），源视频「{sourceVideo.name}」已声明许可 {sourceVideo.license}，转录来源为 {ORIGIN_LABELS[transcript.origin] ?? transcript.origin}（{transcript.segmentCount} 段，文本不虚构），将生成 {extraction.candidates.length} 个 {extraction.width}×{extraction.height} 候选片段并保留原时间码；本次仅用本机 FFmpeg 裁切与字幕烧录，不调用付费 API、不使用远端或网络。</span>
        </label>
        <div className="pa-media__render-row">
          <button
            type="button"
            className="pa-vstudio__btn"
            data-primary="true"
            disabled={!canRender}
            onClick={() => void handleRender()}
            data-testid="clip-render-button"
          >
            <Play aria-hidden="true" size={16} weight="fill" />{rendering ? '正在本机渲染切片候选…' : '渲染候选切片（本机 FFmpeg）'}
          </button>
          {render && (
            <span className="pa-media__status" data-status={render.status} data-testid="clip-render-status">
              渲染状态：{STATUS_LABELS[render.status]} · 计划哈希 {shortHash(render.planHash)}
            </span>
          )}
        </div>
        {renderBlockedReason && (
          <p className="pa-media__hint" data-testid="clip-render-blocked">{renderBlockedReason}</p>
        )}
        {actionError && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="clip-action-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{actionError}</span>
          </div>
        )}
        {actionNotice && (
          <div className="pa-vstudio__alert" role="status" data-tone="success" data-testid="clip-action-notice">
            <CheckCircle aria-hidden="true" size={18} /><span>{actionNotice}</span>
          </div>
        )}
        {render?.error && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="clip-render-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{render.error}</span>
          </div>
        )}
      </section>

      {output && (
        <section className="pa-media__block" aria-labelledby="clip-output-label">
          <h3 id="clip-output-label">候选成片与交付文件（{output.candidateCount} 段 · 总时长 {formatSec(output.totalDurationSeconds)}）</h3>
          <dl className="pa-media__facts">
            <div><dt>转录来源</dt><dd>{ORIGIN_LABELS[output.transcriptOrigin] ?? output.transcriptOrigin}（{output.transcriptOrigin}）</dd></div>
            <div><dt>转录 / 候选清单</dt><dd><code data-testid="clip-output-transcript">{output.transcriptPath}</code> · <code>{output.candidatesPath}</code></dd></div>
            <div><dt>来源/许可/预算清单</dt><dd><code data-testid="clip-output-sources">{output.sourcesPath}</code> · <code>{output.licensesPath}</code> · <code>{output.budgetPath}</code></dd></div>
            <div><dt>调用记录</dt><dd>paidCalls: false · remoteCalls: 0 · networkUsed: false · 预算成本 0</dd></div>
          </dl>
          {output.candidates.map((candidate) => {
            const mediaUrl = openMontageClipPipelineMediaUrl(projectId, candidate.candidateId, false, candidate.sha256)
            const downloadUrl = openMontageClipPipelineMediaUrl(projectId, candidate.candidateId, true, candidate.sha256)
            return (
              <div className="pa-media__card" key={candidate.candidateId} data-testid={`clip-output-${candidate.candidateId}`}>
                <div className="pa-media__card-head">
                  <strong>{candidate.order}. {candidate.title}</strong>
                  <span className="pa-media__badge" data-tone="success">时间码 {candidate.sourceStartTimecode} – {candidate.sourceEndTimecode}</span>
                </div>
                <video className="pa-media__video" controls preload="metadata" src={mediaUrl} data-testid={`clip-video-${candidate.candidateId}`}>
                  当前浏览器不支持直接播放 MP4，请使用下方下载链接。
                </video>
                <dl className="pa-media__facts">
                  <div><dt>输出文件</dt><dd><code>{candidate.path}</code> · {formatBytes(candidate.sizeBytes)}</dd></div>
                  <div><dt>规格</dt><dd data-testid={`clip-output-specs-${candidate.candidateId}`}>{candidate.width}×{candidate.height} · {candidate.fps} fps · {formatSec(candidate.durationSeconds)} · {candidate.videoCodec} / {candidate.audioCodec}（hasAudio: {String(candidate.hasAudio)}）</dd></div>
                  <div><dt>源时间码</dt><dd><code>{candidate.sourceStartTimecode}</code> → <code>{candidate.sourceEndTimecode}</code>（{formatSec(candidate.sourceStartSec)} – {formatSec(candidate.sourceEndSec)}）· 保留原时间码 {String(candidate.sourceTimecodePreserved)}</dd></div>
                  <div><dt>字幕</dt><dd>{candidate.subtitleLineCount} 行 / {candidate.subtitleEventCount} 事件 · 安全区内 {String(candidate.subtitleWithinBounds)} · <code>{candidate.subtitlePath}</code> · <code>{candidate.subtitleSrtPath}</code></dd></div>
                  <div><dt>说话人与分段</dt><dd>{candidate.speakers.join('、') || '—'} · {candidate.segmentIds.join(' → ')} · 不虚构 {String(candidate.noFabricatedSpeech)}</dd></div>
                  <div><dt>SHA-256</dt><dd><code title={candidate.sha256}>{shortHash(candidate.sha256)}</code></dd></div>
                </dl>
                <div className="pa-media__render-row">
                  <a className="pa-vstudio__btn" href={downloadUrl} download data-testid={`clip-download-${candidate.candidateId}`}>
                    <DownloadSimple aria-hidden="true" size={16} />下载 {candidate.candidateId}.mp4
                  </a>
                  <span className="pa-media__hint">由源视频 {candidate.sourceStartTimecode}–{candidate.sourceEndTimecode} 真实裁切为 {extraction.aspectRatio}，保留源音频并烧录逐字转录字幕；零付费、零远端调用。</span>
                </div>
              </div>
            )
          })}
        </section>
      )}
    </div>
  )
}

export function ClipPipelineReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isClipPipeline = snapshot.project.sourceType === 'clip_pipeline'
  const [detail, setDetail] = useState<OpenMontageClipPipelineImportDetail | null>(null)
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
      const data = await getOpenMontageClipPipelineImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取切片记录失败')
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
    if (!isClipPipeline) return
    void load()
    return () => { seq.current += 1 }
  }, [isClipPipeline, projectId, load])

  if (!isClipPipeline) return null

  const handleRenderChange = (render: OpenMontageClipPipelineRenderState) => {
    setDetail((current) => (current ? { ...current, render } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-media pa-clip" aria-labelledby="pa-vstudio-clip-title" data-testid="clip-review">
      <header className="pa-media__head">
        <div>
          <span className="pa-vstudio__eyebrow">CLIP FACTORY · PODCAST REPURPOSE · LOCAL FFMPEG</span>
          <h2 id="pa-vstudio-clip-title">长视频精彩切片 / 播客切片再利用</h2>
          <p className="pa-media__hint">
            从授权长视频与带时间码转录中抽取多个候选切片，保留原时间码、说话人与逐字字幕；仅在本机用 FFmpeg 裁切（支持竖屏居中裁切）与字幕烧录，零付费、零远端、零网络。
          </p>
        </div>
        <span className="pa-media__badge" data-tone="success" data-testid="clip-panel-local-badge">
          <Scissors aria-hidden="true" size={14} />授权长视频 · 零付费
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-media__status" role="status" aria-live="polite">
          <Scissors aria-hidden="true" size={16} />正在读取切片记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取切片记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-media__hint" data-testid="clip-missing">
          该项目虽然来自 clip_pipeline 来源快照，但没有通过切片导入记录。
        </p>
      )}

      {detail && (
        <ClipPipelineReviewContent
          key={projectId}
          detail={detail}
          projectId={projectId}
          onRenderChange={handleRenderChange}
        />
      )}
    </section>
  )
}
