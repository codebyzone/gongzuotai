import {
  ArrowClockwise,
  CheckCircle,
  DownloadSimple,
  FilmStrip,
  Play,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageSpokespersonImport,
  openMontageSpokespersonMediaUrl,
  renderOpenMontageSpokesperson,
  type OpenMontageSnapshot,
  type OpenMontageSpokespersonImportDetail,
  type OpenMontageSpokespersonRenderState,
} from '../hostClient'
import { createClientRequestId } from './videoStudioModel'

const STATUS_LABELS: Record<OpenMontageSpokespersonRenderState['status'], string> = {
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

export function SpokespersonReviewContent({
  detail,
  projectId,
  onRenderChange,
}: {
  detail: OpenMontageSpokespersonImportDetail
  projectId: string
  onRenderChange: (render: OpenMontageSpokespersonRenderState) => void
}) {
  const { extraction, render, renderOptions } = detail
  const [approved, setApproved] = useState(false)
  const [lipSyncConfirmed, setLipSyncConfirmed] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const renderingRef = useRef(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  const canRender = renderOptions.rendererAvailable && approved && lipSyncConfirmed && !rendering
  const renderBlockedReason = !renderOptions.rendererAvailable
    ? (renderOptions.rendererReason || '本机 FFmpeg 口播渲染服务不可用')
    : !approved
      ? '请先核对源视频许可、授权、转录时间码、剪辑计划、字幕安全区与预算，并勾选确认后再渲染'
      : !lipSyncConfirmed
        ? '请先人工复核人物口型与原始语音同步质量，并勾选唇同步复核确认后再渲染'
        : null

  const handleRender = async () => {
    if (renderingRef.current || !canRender) return
    renderingRef.current = true
    setRendering(true)
    setActionError(null)
    setActionNotice(null)
    const fingerprint = JSON.stringify({ approvePlan: true, lipSyncReviewConfirmed: true })
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    try {
      const result = await renderOpenMontageSpokesperson(projectId, {
        clientRequestId: requestRef.current.id,
        approvePlan: true,
        lipSyncReviewConfirmed: true,
      })
      requestRef.current = null
      onRenderChange(result.render)
      const output = result.render.output
      setActionNotice(output
        ? `口播短片已在本机渲染完成（${extraction.pipeline} · ${output.editSegments.length} 段 · ${formatSec(output.durationSeconds)}）；原始画面与口型保留、唇同步已人工复核确认，仅本机 FFmpeg、零付费、零远端。`
        : '口播短片本机渲染已完成。')
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染口播短片失败，请重试')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  const output = render?.output ?? null
  const { sourceVideo, transcript, subtitlePolicy, budget, provider, capabilities, manifest, consent: authorization, lipSync, editPlan } = extraction

  return (
    <div className="pa-media__review-content">
      <div className="pa-media__badges">
        <span className="pa-media__badge" data-tone="success" data-testid="spokesperson-paid-badge">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />零付费（paidCalls: false）
        </span>
        <span className="pa-media__badge" data-tone="neutral" data-testid="spokesperson-local-badge">仅本机 FFmpeg 剪辑 · 无远端/网络</span>
        <span className="pa-media__badge" data-tone="neutral">原始口型/声音保留 · 非数字人合成 · 非实时视频通话</span>
        <span className="pa-media__badge" data-tone="neutral">模板 {extraction.pipeline}</span>
      </div>

      <section className="pa-media__block" aria-labelledby="spokesperson-manifest-label">
        <h3 id="spokesperson-manifest-label">模板 manifest、路径与 provider</h3>
        <dl className="pa-media__facts">
          <div><dt>manifest</dt><dd data-testid="spokesperson-manifest-name">{manifest.name} · v{manifest.version}</dd></div>
          <div><dt>口播模板</dt><dd data-testid="spokesperson-pipeline-value">{extraction.pipeline}</dd></div>
          <div><dt>路径</dt><dd data-testid="spokesperson-path-value">{extraction.path}</dd></div>
          <div><dt>稳定性 / 类别</dt><dd>{manifest.stability} · {manifest.category}</dd></div>
          <div><dt>manifest 哈希</dt><dd title={manifest.manifestHash}><code>{shortHash(manifest.manifestHash)}</code></dd></div>
          <div><dt>风格 playbook</dt><dd data-testid="spokesperson-playbook-value">{extraction.playbook}（{extraction.playbookSource}）</dd></div>
          <div><dt>阶段</dt><dd>{manifest.stages.map((stage) => stage.name).join(' → ')}</dd></div>
          <div><dt>输出规格</dt><dd data-testid="spokesperson-output-spec">{extraction.width}×{extraction.height} · {extraction.fps} fps · {extraction.aspectRatio} · 最长 {extraction.maxDurationSec} 秒</dd></div>
          <div><dt>声明工具</dt><dd>{manifest.declaredTools.join('、') || '—'}</dd></div>
        </dl>
        <div className="pa-media__caps">
          <div className="pa-media__cap" data-tone={provider.activeProvider ? 'supported' : 'blocked'} data-testid="spokesperson-provider-status">
            <strong>口播 provider：{provider.activeProvider ?? '无'}（{provider.mode}）</strong>
            <p>{provider.note}</p>
            <p>请求 provider：{provider.requestedProvider}；数字人供应商可用：{String(provider.avatarProvidersAvailable)}；实时视频通话：{String(provider.realtimeConversation)}；remoteCalls: {provider.remoteCalls}；networkUsed: {String(provider.networkUsed)}</p>
            {provider.disabledReasons.length > 0 && (
              <ul className="pa-media__list">
                {provider.disabledReasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            )}
          </div>
          <div className="pa-media__cap" data-tone={capabilities.localRenderAvailable ? 'supported' : 'blocked'} data-testid="spokesperson-capabilities">
            <strong>本机渲染：{capabilities.localRenderAvailable ? '可用' : '不可用'}（{capabilities.ffmpegPath} / {capabilities.ffprobePath}）</strong>
            <p>{capabilities.note}</p>
            <p>转录模式：{capabilities.transcriptMode}；缺失本地工具：{capabilities.missingTools.join('、') || '无'}；实时视频通话：{String(capabilities.realtimeConversation)}</p>
            <p>{renderOptions.ffmpegStageNote}</p>
          </div>
          <div className="pa-media__cap" data-tone="neutral" data-testid="spokesperson-avatar-providers">
            <strong>数字人供应商（全部禁用，共 {provider.avatarProviders.length} 个）</strong>
            <ul className="pa-media__list">
              {provider.avatarProviders.map((item) => (
                <li key={item.id}>
                  {item.label}（{item.tools.join('/')}）：可用 {String(item.available)} · 接口已验证 {String(item.interfaceVerified)} · 授权素材已验证 {String(item.authorizedAssetVerified)} · 唇同步已验证 {String(item.lipSyncVerified)} · {item.reason}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="spokesperson-source-label">
        <h3 id="spokesperson-source-label">授权口播源视频与许可</h3>
        <div className="pa-media__table-wrap" role="region" aria-label="源视频表" tabIndex={0}>
          <table className="pa-media__table" data-testid="spokesperson-source-table">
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
        <dl className="pa-media__facts" data-testid="spokesperson-authorization">
          <div><dt>画面授权</dt><dd>{String(authorization.footageAuthorized)}</dd></div>
          <div><dt>声音授权</dt><dd>{String(authorization.voiceAuthorized)}（不做声音克隆）</dd></div>
          <div><dt>数字人授权</dt><dd>avatarAuthorized: {String(authorization.avatarAuthorized)} · 头像「{authorization.authorizedAvatarName || '—'}」· 音色「{authorization.authorizedVoiceName || '—'}」</dd></div>
          <div><dt>成本确认</dt><dd>costConfirmed: {String(authorization.costConfirmed)} · 预算上限 {authorization.currency} {(authorization.capMinor / 100).toFixed(2)}</dd></div>
          <div><dt>授权备注</dt><dd>{authorization.consentNotes || '—'} · {authorization.note}</dd></div>
        </dl>
      </section>

      <section className="pa-media__block" aria-labelledby="spokesperson-transcript-label">
        <h3 id="spokesperson-transcript-label">转录来源与分段（{transcript.segmentCount} 段 · {transcript.speakers.length} 位说话人）</h3>
        <dl className="pa-media__facts">
          <div><dt>转录来源</dt><dd data-testid="spokesperson-transcript-origin">{ORIGIN_LABELS[transcript.origin] ?? transcript.origin}（{transcript.origin}）</dd></div>
          <div><dt>来源名称</dt><dd>{transcript.sourceName}{transcript.sourceAssetId ? <> · 资产 <code>{transcript.sourceAssetId}</code></> : ''}</dd></div>
          <div><dt>语言 / 时长</dt><dd>{transcript.language} · {formatSec(transcript.durationSec)}</dd></div>
          <div><dt>说话人</dt><dd>{transcript.speakers.join('、') || '—'}（标注完整：{String(transcript.speakerLabelsComplete)}）</dd></div>
          <div><dt>说明</dt><dd>{transcript.note}</dd></div>
        </dl>
        <div className="pa-media__table-wrap" role="region" aria-label="转录分段表" tabIndex={0}>
          <table className="pa-media__table" data-testid="spokesperson-transcript-table">
            <thead>
              <tr><th>#</th><th>源时间码</th><th>说话人</th><th>文本（逐字来自转录）</th></tr>
            </thead>
            <tbody>
              {transcript.segments.map((segment) => (
                <tr key={segment.id} data-testid={`spokesperson-segment-row-${segment.id}`}>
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

      <section className="pa-media__block" aria-labelledby="spokesperson-edit-label">
        <h3 id="spokesperson-edit-label">剪辑计划（{editPlan.mode} · {editPlan.segments.length} 段 · {editPlan.cutCount} 次裁切 · 总时长 {formatSec(editPlan.totalDurationSec)}）</h3>
        <p className="pa-media__hint">{editPlan.note}</p>
        <div className="pa-media__table-wrap" role="region" aria-label="剪辑段表" tabIndex={0}>
          <table className="pa-media__table" data-testid="spokesperson-edit-table">
            <thead>
              <tr><th>#</th><th>源时间码</th><th>输出时间线</th><th>说话人</th><th>逐字文本与字幕行</th></tr>
            </thead>
            <tbody>
              {editPlan.segments.slice().sort((a, b) => a.order - b.order).map((segment) => (
                <tr key={segment.id} data-testid={`spokesperson-edit-row-${segment.id}`}>
                  <td><strong>{segment.order}</strong><br /><code>{segment.id}</code><br /><small>转录段 {segment.transcriptSegmentId}</small></td>
                  <td><code data-testid={`spokesperson-edit-timecode-${segment.id}`}>{segment.sourceStartTimecode}</code><br />→ <code>{segment.sourceEndTimecode}</code><br /><small>{formatSec(segment.sourceStartSec)} – {formatSec(segment.sourceEndSec)}</small></td>
                  <td>{formatSec(segment.outputStartSec)} – {formatSec(segment.outputEndSec)}<br /><small>{formatSec(segment.durationSec)}</small></td>
                  <td>{segment.speaker}</td>
                  <td>{segment.text}<br /><small>字幕 {segment.subtitleLines.length} 行{segment.subtitleLines[0] ? `：${segment.subtitleLines.map((line) => line.text).join(' / ')}` : ''}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="spokesperson-lipsync-label">
        <h3 id="spokesperson-lipsync-label">唇同步能力与人工复核</h3>
        <div className="pa-media__cap" data-tone="supported" data-testid="spokesperson-lipsync-card">
          <strong>唇同步模式：{lipSync.mode} · 人工复核必需：{String(lipSync.manualReviewRequired)}</strong>
          <p>providerSynthesis: {String(lipSync.providerSynthesis)} · interfaceVerified: {String(lipSync.interfaceVerified)} · verified: {String(lipSync.verified)}</p>
          <p>{lipSync.note}</p>
          <p>{lipSync.manualReviewInstructions}</p>
        </div>
        <dl className="pa-media__facts">
          <div><dt>字幕画布</dt><dd data-testid="spokesperson-subtitle-spec">{subtitlePolicy.width}×{subtitlePolicy.height}（{subtitlePolicy.aspectRatio}）· {subtitlePolicy.fontName} {subtitlePolicy.fontSize}px</dd></div>
          <div><dt>安全边距</dt><dd>左右 {subtitlePolicy.sideMarginPx}px · 底部 {subtitlePolicy.bottomMarginPx}px · 顶部 {subtitlePolicy.topMarginPx}px</dd></div>
          <div><dt>行数与行长</dt><dd>最多 {subtitlePolicy.maxLines} 行 · 单行最多 {subtitlePolicy.maxCharsPerLine} 字符 · 超出自动拆分连续字幕</dd></div>
          <div><dt>预算上限</dt><dd data-testid="spokesperson-budget-cap">{budget.currency} {(budget.capMinor / 100).toFixed(2)}（capMinor: {budget.capMinor}）</dd></div>
          <div><dt>预计成本</dt><dd data-testid="spokesperson-budget-cost">{budget.currency} {(budget.estimatedCostMinor / 100).toFixed(2)}（estimatedCostMinor: {budget.estimatedCostMinor}）</dd></div>
          <div><dt>调用记录</dt><dd>paidCalls: {String(budget.paidCalls)} · remoteCalls: {budget.remoteCalls} · networkUsed: {String(budget.networkUsed)}</dd></div>
          <div><dt>预算审批</dt><dd>{budget.approvalRequired ? '渲染前必须显式 approvePlan' : '无需审批'}</dd></div>
        </dl>
        <div className="pa-media__table-wrap" role="region" aria-label="口播许可表" tabIndex={0}>
          <table className="pa-media__table" data-testid="spokesperson-licenses-table">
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
        <div className="pa-vstudio__alert" data-tone="warning" data-testid="spokesperson-warnings">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>能力与隐私提示（敏感信息脱敏 {extraction.redactionCount} 处）</strong>
            <ul className="pa-media__list">
              {extraction.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </div>
        </div>
      )}

      <section className="pa-media__block" aria-labelledby="spokesperson-render-label">
        <h3 id="spokesperson-render-label">确认、唇同步人工复核与本地渲染</h3>
        <label className="pa-media__approve">
          <input
            type="checkbox"
            checked={approved}
            disabled={rendering}
            onChange={(event) => setApproved(event.target.checked)}
            data-testid="spokesperson-approve-checkbox"
          />
          <span>我已核对：这是真实 {manifest.name} 流水线（{extraction.pipeline} · {extraction.path}），源视频「{sourceVideo.name}」已声明许可 {sourceVideo.license} 且画面/声音授权与成本已确认，转录来源为 {ORIGIN_LABELS[transcript.origin] ?? transcript.origin}（{transcript.segmentCount} 段，文本不虚构），将按剪辑计划裁切 {editPlan.segments.length} 段并输出 {extraction.width}×{extraction.height} 单条口播成片；本次仅用本机 FFmpeg 真实剪辑与字幕烧录，不调用付费 API、不使用远端或网络。</span>
        </label>
        <label className="pa-media__approve">
          <input
            type="checkbox"
            checked={lipSyncConfirmed}
            disabled={rendering}
            onChange={(event) => setLipSyncConfirmed(event.target.checked)}
            data-testid="spokesperson-lipsync-checkbox"
          />
          <span>我已人工复核唇同步：原始口播画面与原始语音保持同步、未做声音克隆或数字人合成，授权头像/声音仅用于本项目；我确认口型与原声同步质量可接受后方才渲染。</span>
        </label>
        <div className="pa-media__render-row">
          <button
            type="button"
            className="pa-vstudio__btn"
            data-primary="true"
            disabled={!canRender}
            onClick={() => void handleRender()}
            data-testid="spokesperson-render-button"
          >
            <Play aria-hidden="true" size={16} weight="fill" />{rendering ? '正在本机渲染口播短片…' : '渲染口播短片（本机 FFmpeg）'}
          </button>
          {render && (
            <span className="pa-media__status" data-status={render.status} data-testid="spokesperson-render-status">
              渲染状态：{STATUS_LABELS[render.status]} · 计划哈希 {shortHash(render.planHash)} · 唇同步复核 {render.lipSyncReviewConfirmed ? '已确认' : '未确认'}
            </span>
          )}
        </div>
        {renderBlockedReason && (
          <p className="pa-media__hint" data-testid="spokesperson-render-blocked">{renderBlockedReason}</p>
        )}
        {actionError && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="spokesperson-action-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{actionError}</span>
          </div>
        )}
        {actionNotice && (
          <div className="pa-vstudio__alert" role="status" data-tone="success" data-testid="spokesperson-action-notice">
            <CheckCircle aria-hidden="true" size={18} /><span>{actionNotice}</span>
          </div>
        )}
        {render?.error && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="spokesperson-render-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{render.error}</span>
          </div>
        )}
      </section>

      {output && (
        <section className="pa-media__block" aria-labelledby="spokesperson-output-label">
          <h3 id="spokesperson-output-label">口播成片与交付文件（{output.editSegments.length} 段 · {formatSec(output.durationSeconds)}）</h3>
          <div className="pa-media__card" data-testid="spokesperson-output">
            <div className="pa-media__card-head">
              <strong>{output.fileName}</strong>
              <span className="pa-media__badge" data-tone="success">唇同步人工复核：{output.lipSyncReview.method} / {output.lipSyncReview.outcome}</span>
            </div>
            <video className="pa-media__video" controls preload="metadata" src={openMontageSpokespersonMediaUrl(projectId, false, output.sha256)} data-testid="spokesperson-video">
              当前浏览器不支持直接播放 MP4，请使用下方下载链接。
            </video>
            <dl className="pa-media__facts">
              <div><dt>输出文件</dt><dd><code data-testid="spokesperson-output-path">{output.path}</code> · {formatBytes(output.sizeBytes)}</dd></div>
              <div><dt>规格</dt><dd data-testid="spokesperson-output-specs">{output.width}×{output.height} · {output.fps} fps · {formatSec(output.durationSeconds)} · {output.videoCodec} / {output.audioCodec}（hasAudio: {String(output.hasAudio)}）</dd></div>
              <div><dt>源视频 / 转录来源</dt><dd>资产 {output.sourceAssetId} · {ORIGIN_LABELS[output.transcriptOrigin] ?? output.transcriptOrigin}（{output.transcriptOrigin}）</dd></div>
              <div><dt>剪辑与字幕</dt><dd>{output.cutCount} 次裁切 · {output.editSegments.length} 段 · 字幕 {output.subtitleLineCount} 行 / {output.subtitleEventCount} 事件 · 安全区内 {String(output.subtitleWithinBounds)}</dd></div>
              <div><dt>字幕文件</dt><dd><code data-testid="spokesperson-output-ass">{output.subtitlePath}</code> · <code data-testid="spokesperson-output-srt">{output.subtitleSrtPath}</code></dd></div>
              <div><dt>清单文件</dt><dd><code data-testid="spokesperson-output-editplan">{output.editPlanPath}</code> · <code data-testid="spokesperson-output-authorization">{output.consentPath}</code> · <code data-testid="spokesperson-output-sources">{output.sourcesPath}</code> · <code>{output.licensesPath}</code> · <code>{output.budgetPath}</code> · <code>{output.transcriptPath}</code></dd></div>
              <div><dt>唇同步复核记录</dt><dd>{output.lipSyncReview.confirmedAt} · {output.lipSyncReview.note}</dd></div>
              <div><dt>调用记录</dt><dd>paidCalls: false · remoteCalls: 0 · networkUsed: false · 预算成本 0</dd></div>
              <div><dt>SHA-256</dt><dd><code title={output.sha256} data-testid="spokesperson-output-sha">{shortHash(output.sha256)}</code></dd></div>
            </dl>
            <div className="pa-media__table-wrap" role="region" aria-label="成片剪辑段表" tabIndex={0}>
              <table className="pa-media__table" data-testid="spokesperson-output-segments-table">
                <thead>
                  <tr><th>#</th><th>源时间码</th><th>输出时间线</th><th>时长</th><th>说话人</th><th>逐字文本</th></tr>
                </thead>
                <tbody>
                  {output.editSegments.map((segment) => (
                    <tr key={segment.id}>
                      <td>{segment.order}<br /><small><code>{segment.id}</code></small></td>
                      <td><code>{segment.sourceStartTimecode}</code> → <code>{segment.sourceEndTimecode}</code></td>
                      <td>{formatSec(segment.outputStartSec)} – {formatSec(segment.outputEndSec)}</td>
                      <td>{formatSec(segment.durationSec)}</td>
                      <td>{segment.speaker}</td>
                      <td>{segment.text}<br /><small>字幕 {segment.subtitleLineCount} 行</small></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pa-media__render-row">
              <a className="pa-vstudio__btn" href={openMontageSpokespersonMediaUrl(projectId, true, output.sha256)} download data-testid="spokesperson-download">
                <DownloadSimple aria-hidden="true" size={16} />下载 {output.fileName}
              </a>
              <span className="pa-media__hint">按剪辑计划从授权源视频真实裁切并拼接，保留源音频/口型，字幕烧录在安全区内；零付费、零远端调用、非实时视频通话。</span>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

export function SpokespersonReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isSpokespersonPipeline = snapshot.project.sourceType === 'spokesperson_pipeline'
  const [detail, setDetail] = useState<OpenMontageSpokespersonImportDetail | null>(null)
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
      const data = await getOpenMontageSpokespersonImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取口播记录失败')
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
    if (!isSpokespersonPipeline) return
    void load()
    return () => { seq.current += 1 }
  }, [isSpokespersonPipeline, projectId, load])

  if (!isSpokespersonPipeline) return null

  const handleRenderChange = (render: OpenMontageSpokespersonRenderState) => {
    setDetail((current) => (current ? { ...current, render } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-media pa-clip" aria-labelledby="pa-vstudio-spokesperson-title" data-testid="spokesperson-review">
      <header className="pa-media__head">
        <div>
          <span className="pa-vstudio__eyebrow">TALKING HEAD · AVATAR SPOKESPERSON · LOCAL FFMPEG</span>
          <h2 id="pa-vstudio-spokesperson-title">口播短片 / 数字人出镜</h2>
          <p className="pa-media__hint">
            真实口播路径仅用本机 FFmpeg 按带时间码转录逐段裁切已授权源视频，保留原画面/口型/声音并烧录逐字字幕；唇同步质量渲染前必须人工复核确认。数字人供应商未接入时保持禁用，不冒充实时视频通话。
          </p>
        </div>
        <span className="pa-media__badge" data-tone="success" data-testid="spokesperson-panel-local-badge">
          <FilmStrip aria-hidden="true" size={14} />授权口播 · 零付费
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-media__status" role="status" aria-live="polite">
          <FilmStrip aria-hidden="true" size={16} />正在读取口播记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取口播记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-media__hint" data-testid="spokesperson-missing">
          该项目虽然来自 spokesperson_pipeline 来源快照，但没有通过口播导入记录。
        </p>
      )}

      {detail && (
        <SpokespersonReviewContent
          key={projectId}
          detail={detail}
          projectId={projectId}
          onRenderChange={handleRenderChange}
        />
      )}
    </section>
  )
}
