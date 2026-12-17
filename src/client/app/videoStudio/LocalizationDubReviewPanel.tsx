import {
  ArrowClockwise,
  CheckCircle,
  DownloadSimple,
  Play,
  Translate,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageLocalizationDubImport,
  openMontageLocalizationDubMediaUrl,
  renderOpenMontageLocalizationDub,
  type OpenMontageLocalizationDubImportDetail,
  type OpenMontageLocalizationDubRenderState,
  type OpenMontageSnapshot,
} from '../hostClient'
import { createClientRequestId } from './videoStudioModel'

const STATUS_LABELS: Record<OpenMontageLocalizationDubRenderState['status'], string> = {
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

const ALIGNMENT_LABELS: Record<string, string> = {
  native: '原速匹配',
  time_compressed: '语速压缩匹配',
  padded: '补静音对齐',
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

export function LocalizationDubReviewContent({
  detail,
  projectId,
  onRenderChange,
}: {
  detail: OpenMontageLocalizationDubImportDetail
  projectId: string
  onRenderChange: (render: OpenMontageLocalizationDubRenderState) => void
}) {
  const { extraction, render, renderOptions } = detail
  const [approved, setApproved] = useState(false)
  const [translationConfirmed, setTranslationConfirmed] = useState(false)
  const [timingConfirmed, setTimingConfirmed] = useState(false)
  const [pronunciationConfirmed, setPronunciationConfirmed] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const renderingRef = useRef(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  const canRender = renderOptions.rendererAvailable
    && approved
    && translationConfirmed
    && timingConfirmed
    && pronunciationConfirmed
    && !rendering
  const renderBlockedReason = !renderOptions.rendererAvailable
    ? (renderOptions.rendererReason || '本机 FFmpeg 视频翻译渲染服务不可用')
    : !approved
      ? '请先核对源视频许可、转录、译文、对齐计划、字幕安全区、预算与授权，并勾选确认后再渲染'
      : !translationConfirmed
        ? '请先逐段人工复核译文语义与误差，并勾选译文复核确认后再渲染'
        : !timingConfirmed
          ? '请先人工复核原视频起止时间码与对齐计划，并勾选时序复核确认后再渲染'
          : !pronunciationConfirmed
            ? '请先人工复核目标语配音发音与听感（导入时为 Windows SAPI 合成），并勾选发音复核确认后再渲染'
            : null

  const handleRender = async () => {
    if (renderingRef.current || !canRender) return
    renderingRef.current = true
    setRendering(true)
    setActionError(null)
    setActionNotice(null)
    const fingerprint = JSON.stringify({
      approvePlan: true,
      translationReviewConfirmed: true,
      timingReviewConfirmed: true,
      pronunciationReviewConfirmed: true,
    })
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    try {
      const result = await renderOpenMontageLocalizationDub(projectId, {
        clientRequestId: requestRef.current.id,
        approvePlan: true,
        translationReviewConfirmed: true,
        timingReviewConfirmed: true,
        pronunciationReviewConfirmed: true,
      })
      requestRef.current = null
      onRenderChange(result.render)
      const output = result.render.output
      setActionNotice(output
        ? `视频翻译与配音已在本机渲染完成（${output.sourceLanguage} → ${output.targetLanguage} · ${output.segmentCount} 段 · ${formatSec(output.durationSeconds)}）；输出独立原语版本与目标语配音版本，仅本机回环翻译 / SAPI TTS / FFmpeg，零付费。`
        : '视频翻译与配音本机渲染已完成。')
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染视频翻译与配音失败，请重试')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  const output = render?.output ?? null
  const {
    sourceVideo,
    transcript,
    translation,
    alignmentPlan,
    subtitlePolicy,
    budget,
    provider,
    capabilities,
    manifest,
    consent,
  } = extraction
  const lipSync = provider.lipSync
  const translationById = new Map(translation.segments.map((segment) => [segment.id, segment]))

  return (
    <div className="pa-media__review-content">
      <div className="pa-media__badges">
        <span className="pa-media__badge" data-tone="success" data-testid="localization-paid-badge">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />零付费（paidCalls: false）
        </span>
        <span className="pa-media__badge" data-tone="neutral" data-testid="localization-local-badge">本机回环翻译 · 本地 TTS · 本机 FFmpeg · 无远端</span>
        <span className="pa-media__badge" data-tone="neutral">保留原视频时序 · 不克隆声音 · 无 provider 唇同步</span>
        <span className="pa-media__badge" data-tone="neutral">模板 {extraction.pipeline}</span>
      </div>

      <section className="pa-media__block" aria-labelledby="localization-manifest-label">
        <h3 id="localization-manifest-label">语言对、模板 manifest 与翻译/TTS 后端</h3>
        <dl className="pa-media__facts">
          <div><dt>语言对</dt><dd data-testid="localization-language-pair">{extraction.sourceLanguage} → {extraction.targetLanguage}</dd></div>
          <div><dt>翻译后端</dt><dd data-testid="localization-translation-backend">{translation.backend.backendKind} · {translation.backend.model}（backendId {translation.backend.backendId ?? 'auto'} · 仅回环 {translation.backend.baseUrlHost}）</dd></div>
          <div><dt>翻译模式</dt><dd data-testid="localization-translation-mode">{translation.mode} · prompt {translation.promptVersion} · 调用 {translation.callCount} 次 · 逐段保留 {translation.segments.length} 段</dd></div>
          <div><dt>manifest</dt><dd data-testid="localization-manifest-name">{manifest.name} · v{manifest.version} · {manifest.stability} · {manifest.category}</dd></div>
          <div><dt>manifest 路径 / playbook</dt><dd data-testid="localization-path-value">{manifest.name} · {extraction.playbook}（{extraction.playbookSource}）</dd></div>
          <div><dt>manifest 哈希</dt><dd title={manifest.manifestHash}><code>{shortHash(manifest.manifestHash)}</code></dd></div>
          <div><dt>阶段</dt><dd>{manifest.stages.map((stage) => stage.name).join(' → ')}</dd></div>
          <div><dt>输出规格</dt><dd data-testid="localization-output-spec">{extraction.width}×{extraction.height} · {extraction.fps} fps · {extraction.aspectRatio} · 保留原视频时长</dd></div>
          <div><dt>声明工具</dt><dd>{manifest.declaredTools.join('、') || '—'}</dd></div>
        </dl>
        <p className="pa-media__hint" data-testid="localization-translation-note">{translation.note}</p>
        <div className="pa-media__caps">
          <div className="pa-media__cap" data-tone={provider.activeProvider ? 'supported' : 'blocked'} data-testid="localization-provider-status">
            <strong>provider：{provider.activeProvider}（{provider.mode}）</strong>
            <p>{provider.label} · {provider.note}</p>
            <p>翻译后端：{provider.translationBackend.backendKind} / {provider.translationBackend.model}；TTS：{provider.ttsProviderId} · 音色 {provider.ttsVoiceId ?? '自动匹配目标语'}（本地：{String(provider.ttsLocal)}）；voiceCloned: {String(provider.voiceCloned)}；providerLipSyncUsed: {String(provider.providerLipSyncUsed)}</p>
            <p>remoteProvidersAvailable: {String(provider.remoteProvidersAvailable)}；remoteRequested: {provider.remoteRequested.join('、') || '无'}；paidCalls: {String(provider.paidCalls)}；remoteCalls: {provider.remoteCalls}；networkUsed: {String(provider.networkUsed)}</p>
            {provider.disabledReasons.length > 0 && (
              <ul className="pa-media__list">
                {provider.disabledReasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            )}
          </div>
          <div className="pa-media__cap" data-tone={capabilities.localRenderAvailable ? 'supported' : 'blocked'} data-testid="localization-capabilities">
            <strong>本机渲染：{capabilities.localRenderAvailable ? '可用' : '不可用'}（{capabilities.ffmpegPath} / {capabilities.ffprobePath}）</strong>
            <p>{capabilities.note}</p>
            <p>翻译：{capabilities.translationAvailable ? '可用' : '不可用'}（{capabilities.translationReason ?? '已配置本机回环后端'}）；TTS：{capabilities.ttsAvailable ? '可用' : '不可用'}（{capabilities.ttsReason ?? 'Windows SAPI'}）；缺失本地工具：{capabilities.missingTools.join('、') || '无'}</p>
            <p>{renderOptions.ffmpegStageNote}</p>
          </div>
          <div className="pa-media__cap" data-tone="blocked" data-testid="localization-lipsync-card">
            <strong>唇同步：{lipSync.mode} · providerLipSyncUsed: {String(lipSync.providerLipSyncUsed)}</strong>
            <p>{lipSync.note}</p>
            <p>人工复核必需：{String(lipSync.manualReviewRequired)}。{lipSync.manualReviewInstructions}</p>
          </div>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="localization-source-label">
        <h3 id="localization-source-label">源视频许可与转录来源</h3>
        <div className="pa-media__table-wrap" role="region" aria-label="源视频表" tabIndex={0}>
          <table className="pa-media__table" data-testid="localization-source-table">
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
        <dl className="pa-media__facts" data-testid="localization-consent">
          <div><dt>源权利授权</dt><dd>sourceRightsAuthorized: {String(consent.sourceRightsAuthorized)}（翻译/配音/发布）</dd></div>
          <div><dt>翻译授权</dt><dd>translationAuthorized: {String(consent.translationAuthorized)}（仅本机回环后端）</dd></div>
          <div><dt>声音合成授权</dt><dd>voiceSynthesisAuthorized: {String(consent.voiceSynthesisAuthorized)}（不做声音克隆）</dd></div>
          <div><dt>成本确认</dt><dd>costConfirmed: {String(consent.costConfirmed)} · 预算上限 {consent.currency} {(consent.capMinor / 100).toFixed(2)}</dd></div>
          <div><dt>授权备注</dt><dd>{consent.consentNotes || '—'} · {consent.note}</dd></div>
        </dl>
        <dl className="pa-media__facts">
          <div><dt>转录来源</dt><dd data-testid="localization-transcript-origin">{ORIGIN_LABELS[transcript.origin] ?? transcript.origin}（{transcript.origin}）</dd></div>
          <div><dt>来源名称</dt><dd>{transcript.sourceName}{transcript.sourceAssetId ? <> · 资产 <code>{transcript.sourceAssetId}</code></> : ''}</dd></div>
          <div><dt>源语言 / 时长</dt><dd data-testid="localization-transcript-language">{transcript.language} · {formatSec(transcript.durationSec)} · {transcript.segmentCount} 段</dd></div>
          <div><dt>说明</dt><dd>{transcript.note}</dd></div>
        </dl>
        <div className="pa-media__table-wrap" role="region" aria-label="原语转录表" tabIndex={0}>
          <table className="pa-media__table" data-testid="localization-transcript-table">
            <thead>
              <tr><th>#</th><th>源时间码</th><th>说话人</th><th>原语文本（逐字来自转录）</th></tr>
            </thead>
            <tbody>
              {transcript.segments.map((segment) => (
                <tr key={segment.id} data-testid={`localization-transcript-row-${segment.id}`}>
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

      <section className="pa-media__block" aria-labelledby="localization-translation-label">
        <h3 id="localization-translation-label">逐段译文人工复核（{translation.segments.length} 段 · {extraction.sourceLanguage} → {extraction.targetLanguage}）</h3>
        <p className="pa-media__hint">请逐段对照原语文本与译文，确认语义准确、无漏译/增译、术语与人名一致；译文仅由本机回环后端真实生成，保留源分段一一对应。</p>
        <div className="pa-media__table-wrap" role="region" aria-label="译文对照表" tabIndex={0}>
          <table className="pa-media__table" data-testid="localization-translation-table">
            <thead>
              <tr><th>#</th><th>源时间码</th><th>原语文本</th><th>目标语译文</th><th>字数</th></tr>
            </thead>
            <tbody>
              {translation.segments.map((segment) => (
                <tr key={segment.id} data-testid={`localization-translation-row-${segment.id}`}>
                  <td>{segment.index}<br /><small><code>{segment.id}</code></small></td>
                  <td><code>{segment.sourceStartTimecode}</code><br />→ <code>{segment.sourceEndTimecode}</code><br /><small>{formatSec(segment.startSec)} – {formatSec(segment.endSec)}</small></td>
                  <td>{segment.sourceText}</td>
                  <td><strong data-testid={`localization-translated-text-${segment.id}`}>{segment.translatedText}</strong></td>
                  <td><small>{segment.targetCharCount} 字符 / {segment.targetWordCount} 词</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="localization-alignment-label">
        <h3 id="localization-alignment-label">时序对齐计划（{alignmentPlan.mode} · {alignmentPlan.segmentCount} 段 · 总时长 {formatSec(alignmentPlan.totalDurationSec)} · 容差 {alignmentPlan.timingToleranceSec}s）</h3>
        <dl className="pa-media__facts">
          <div><dt>源视频时长</dt><dd>{formatSec(alignmentPlan.sourceVideoDurationSec)} · 输出时长 {formatSec(alignmentPlan.totalDurationSec)}</dd></div>
          <div><dt>字幕语言 / 模式</dt><dd>{alignmentPlan.subtitleLanguage} · {alignmentPlan.mode}</dd></div>
          <div><dt>说明</dt><dd>{alignmentPlan.note}</dd></div>
        </dl>
        <div className="pa-media__table-wrap" role="region" aria-label="对齐段表" tabIndex={0}>
          <table className="pa-media__table" data-testid="localization-alignment-table">
            <thead>
              <tr><th>#</th><th>源时间码</th><th>保留区间</th><th>译文</th><th>目标语字幕行</th></tr>
            </thead>
            <tbody>
              {alignmentPlan.segments.slice().sort((a, b) => a.order - b.order).map((segment) => (
                <tr key={segment.id} data-testid={`localization-alignment-row-${segment.id}`}>
                  <td><strong>{segment.order}</strong><br /><code>{segment.id}</code><br /><small>转录段 {segment.transcriptSegmentId}</small></td>
                  <td><code data-testid={`localization-alignment-timecode-${segment.id}`}>{segment.sourceStartTimecode}</code><br />→ <code>{segment.sourceEndTimecode}</code></td>
                  <td>{formatSec(segment.startSec)} – {formatSec(segment.endSec)}<br /><small>{formatSec(segment.durationSec)}</small></td>
                  <td>{translationById.get(segment.transcriptSegmentId)?.translatedText ?? segment.translatedText}</td>
                  <td><small>{segment.subtitleLines.length} 行{segment.subtitleLines[0] ? `：${segment.subtitleLines.map((line) => line.text).join(' / ')}` : ''}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="localization-policy-label">
        <h3 id="localization-policy-label">字幕安全区、预算与许可</h3>
        <dl className="pa-media__facts">
          <div><dt>字幕画布</dt><dd data-testid="localization-subtitle-spec">{subtitlePolicy.width}×{subtitlePolicy.height}（{subtitlePolicy.aspectRatio}）· {subtitlePolicy.fontName} {subtitlePolicy.fontSize}px</dd></div>
          <div><dt>安全边距</dt><dd>左右 {subtitlePolicy.sideMarginPx}px · 底部 {subtitlePolicy.bottomMarginPx}px · 顶部 {subtitlePolicy.topMarginPx}px</dd></div>
          <div><dt>行数与行长</dt><dd>最多 {subtitlePolicy.maxLines} 行 · 单行最多 {subtitlePolicy.maxCharsPerLine} 字符 · 超出自动拆分</dd></div>
          <div><dt>预算上限</dt><dd data-testid="localization-budget-cap">{budget.currency} {(budget.capMinor / 100).toFixed(2)}（capMinor: {budget.capMinor}）</dd></div>
          <div><dt>预计成本</dt><dd data-testid="localization-budget-cost">{budget.currency} {(budget.estimatedCostMinor / 100).toFixed(2)}（estimatedCostMinor: {budget.estimatedCostMinor}）</dd></div>
          <div><dt>调用记录</dt><dd>paidCalls: {String(budget.paidCalls)} · remoteCalls: {budget.remoteCalls} · networkUsed: {String(budget.networkUsed)}</dd></div>
          <div><dt>本地音色</dt><dd>{capabilities.ttsProviders.map((item) => `${item.label}：${item.voices.map((voice) => voice.id).join(' / ')}`).join('；') || '—'}</dd></div>
          <div><dt>预算审批</dt><dd>{budget.approvalRequired ? '渲染前必须显式 approvePlan' : '无需审批'}</dd></div>
        </dl>
        <div className="pa-media__table-wrap" role="region" aria-label="视频翻译许可表" tabIndex={0}>
          <table className="pa-media__table" data-testid="localization-licenses-table">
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
        <div className="pa-vstudio__alert" data-tone="warning" data-testid="localization-warnings">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>能力与隐私提示（敏感信息脱敏 {extraction.redactionCount} 处）</strong>
            <ul className="pa-media__list">
              {extraction.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </div>
        </div>
      )}

      <section className="pa-media__block" aria-labelledby="localization-render-label">
        <h3 id="localization-render-label">人工复核确认与本机渲染</h3>
        <label className="pa-media__approve">
          <input
            type="checkbox"
            checked={approved}
            disabled={rendering}
            onChange={(event) => setApproved(event.target.checked)}
            data-testid="localization-approve-checkbox"
          />
          <span>我已核对：这是真实 {manifest.name} 流水线（{extraction.pipeline} · {manifest.name} v{manifest.version}），源视频「{sourceVideo.name}」已声明许可 {sourceVideo.license} 且权利/翻译/声音合成授权与成本已确认，转录来源为 {ORIGIN_LABELS[transcript.origin] ?? transcript.origin}（{transcript.segmentCount} 段），译文由本机回环后端 {translation.backend.backendKind} 真实生成，将保留原视频时序输出目标语配音版与独立原语版本；本次仅本机翻译/TTS/FFmpeg，不调用付费 API、不使用远端或网络。</span>
        </label>
        <label className="pa-media__approve">
          <input
            type="checkbox"
            checked={translationConfirmed}
            disabled={rendering}
            onChange={(event) => setTranslationConfirmed(event.target.checked)}
            data-testid="localization-translation-review-checkbox"
          />
          <span>我已逐段人工复核译文语义准确性、漏译/增译与误差，确认目标语字幕文本可接受。</span>
        </label>
        <label className="pa-media__approve">
          <input
            type="checkbox"
            checked={timingConfirmed}
            disabled={rendering}
            onChange={(event) => setTimingConfirmed(event.target.checked)}
            data-testid="localization-timing-review-checkbox"
          />
          <span>我已核对原视频时序：每段起止时间码与源视频保持一致，配音片段按原区间对齐（必要时语速压缩/补静音），不改变原视频总时长。</span>
        </label>
        <label className="pa-media__approve">
          <input
            type="checkbox"
            checked={pronunciationConfirmed}
            disabled={rendering}
            onChange={(event) => setPronunciationConfirmed(event.target.checked)}
            data-testid="localization-pronunciation-review-checkbox"
          />
          <span>我已复核目标语配音发音（本机 Windows SAPI 音色）与听感可接受，未使用声音克隆或 provider 唇同步；渲染后我将再次检查成片发音与音画同步。</span>
        </label>
        <div className="pa-media__render-row">
          <button
            type="button"
            className="pa-vstudio__btn"
            data-primary="true"
            disabled={!canRender}
            onClick={() => void handleRender()}
            data-testid="localization-render-button"
          >
            <Play aria-hidden="true" size={16} weight="fill" />{rendering ? '正在本机翻译配音渲染…' : '渲染翻译配音成片（本机 FFmpeg）'}
          </button>
          {render && (
            <span className="pa-media__status" data-status={render.status} data-testid="localization-render-status">
              渲染状态：{STATUS_LABELS[render.status]} · 计划哈希 {shortHash(render.planHash)} · 复核 {render.translationReviewConfirmed && render.timingReviewConfirmed && render.pronunciationReviewConfirmed ? '已确认' : '未确认'}
            </span>
          )}
        </div>
        {renderBlockedReason && (
          <p className="pa-media__hint" data-testid="localization-render-blocked">{renderBlockedReason}</p>
        )}
        {actionError && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="localization-action-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{actionError}</span>
          </div>
        )}
        {actionNotice && (
          <div className="pa-vstudio__alert" role="status" data-tone="success" data-testid="localization-action-notice">
            <CheckCircle aria-hidden="true" size={18} /><span>{actionNotice}</span>
          </div>
        )}
        {render?.error && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="localization-render-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{render.error}</span>
          </div>
        )}
      </section>

      {output && (
        <section className="pa-media__block" aria-labelledby="localization-output-label">
          <h3 id="localization-output-label">交付成片：目标语配音版 + 独立原语版本（{output.segmentCount} 段 · {formatSec(output.durationSeconds)}）</h3>
          <div className="pa-dub__videos">
            <div className="pa-media__card" data-testid="localization-output-dub">
              <div className="pa-media__card-head">
                <strong>目标语配音版 · {output.fileName}</strong>
                <span className="pa-media__badge" data-tone="success">配音轨已替换 · 目标语字幕烧录</span>
              </div>
              <video className="pa-media__video" controls preload="metadata" src={openMontageLocalizationDubMediaUrl(projectId, 'dub', false, output.sha256)} data-testid="localization-video-dub">
                当前浏览器不支持直接播放 MP4，请使用下方下载链接。
              </video>
              <div className="pa-media__render-row">
                <a className="pa-vstudio__btn" href={openMontageLocalizationDubMediaUrl(projectId, 'dub', true, output.sha256)} download data-testid="localization-download-dub">
                  <DownloadSimple aria-hidden="true" size={16} />下载目标语配音版
                </a>
              </div>
            </div>
            <div className="pa-media__card" data-testid="localization-output-original">
              <div className="pa-media__card-head">
                <strong>独立原语版本 · {output.originalFileName}</strong>
                <span className="pa-media__badge" data-tone="neutral">保留原声轨 · 可切换/独立分发</span>
              </div>
              <video className="pa-media__video" controls preload="metadata" src={openMontageLocalizationDubMediaUrl(projectId, 'original', false, output.originalSha256)} data-testid="localization-video-original">
                当前浏览器不支持直接播放 MP4，请使用下方下载链接。
              </video>
              <div className="pa-media__render-row">
                <a className="pa-vstudio__btn" href={openMontageLocalizationDubMediaUrl(projectId, 'original', true, output.originalSha256)} download data-testid="localization-download-original">
                  <DownloadSimple aria-hidden="true" size={16} />下载独立原语版本
                </a>
              </div>
            </div>
          </div>
          <dl className="pa-media__facts">
            <div><dt>目标语配音文件</dt><dd><code data-testid="localization-output-path">{output.path}</code> · {formatBytes(output.sizeBytes)} · SHA-256 <code title={output.sha256}>{shortHash(output.sha256)}</code></dd></div>
            <div><dt>独立原语文件</dt><dd><code data-testid="localization-output-original-path">{output.originalPath}</code> · {formatBytes(output.originalSizeBytes)} · SHA-256 <code title={output.originalSha256}>{shortHash(output.originalSha256)}</code></dd></div>
            <div><dt>规格</dt><dd data-testid="localization-output-specs">{output.width}×{output.height} · {output.fps} fps · {formatSec(output.durationSeconds)} · {output.videoCodec} / {output.audioCodec}（hasAudio: {String(output.hasAudio)}）</dd></div>
            <div><dt>语言与后端</dt><dd>{output.sourceLanguage} → {output.targetLanguage} · {output.translationBackend.backendKind} / {output.translationBackend.model} · TTS {output.ttsProviderId} · 音色 {output.ttsVoiceId}</dd></div>
            <div><dt>字幕文件</dt><dd><code data-testid="localization-output-original-srt">{output.originalSubtitleSrtPath}</code> · <code data-testid="localization-output-target-srt">{output.targetSubtitleSrtPath}</code> · <code data-testid="localization-output-ass">{output.subtitlePath}</code></dd></div>
            <div><dt>字幕统计</dt><dd>{output.subtitleLineCount} 行 / {output.subtitleEventCount} 事件 · 安全区内 {String(output.subtitleWithinBounds)}</dd></div>
            <div><dt>对齐与声明</dt><dd>分段 {output.segmentCount} · 全部段内对齐 {String(output.allSegmentsWithinTiming)} · 最大偏差 {formatSec(output.timingMaxDriftSec)} · 源时序保留 {String(output.sourceTimingPreserved)} · translationActual {String(output.translationActual)} · translationSourceSegmentsPreserved {String(output.translationSourceSegmentsPreserved)} · originalAudioReplaced {String(output.originalAudioReplaced)} · voiceCloned {String(output.voiceCloned)} · providerLipSyncUsed {String(output.providerLipSyncUsed)}</dd></div>
            <div><dt>清单文件</dt><dd><code data-testid="localization-output-plan">{output.planPath}</code> · <code>{output.consentPath}</code> · <code>{output.licensesPath}</code> · <code>{output.budgetPath}</code> · <code>{output.sourcesPath}</code></dd></div>
            <div><dt>人工复核记录</dt><dd data-testid="localization-output-review">{output.review.confirmedAt} · {output.review.method} / {output.review.outcome} · 译文/时序/发音均已确认 · {output.review.note}</dd></div>
            <div><dt>调用记录</dt><dd>paidCalls: false · remoteCalls: 0 · networkUsed: false · 预算成本 0</dd></div>
          </dl>
          <div className="pa-media__table-wrap" role="region" aria-label="配音分段渲染结果表" tabIndex={0}>
            <table className="pa-media__table" data-testid="localization-output-segments-table">
              <thead>
                <tr><th>#</th><th>原时间码</th><th>原语文本</th><th>译文</th><th>TTS 时长</th><th>对齐方式</th><th>语速</th><th>字幕行</th></tr>
              </thead>
              <tbody>
                {output.segments.map((segment) => (
                  <tr key={segment.id} data-testid={`localization-output-segment-${segment.id}`}>
                    <td>{segment.order}<br /><small><code>{segment.id}</code></small><br /><small>音频 {formatSec(segment.audioStartSec)}–{formatSec(segment.audioEndSec)}</small></td>
                    <td>{formatSec(segment.startSec)} – {formatSec(segment.endSec)}<br /><small>区间 {formatSec(segment.durationSec)}</small></td>
                    <td>{segment.sourceText}</td>
                    <td>{segment.translatedText}</td>
                    <td>{formatSec(segment.ttsSourceDurationSec)} → {formatSec(segment.ttsDurationSec)}<br /><small>{segment.ttsProviderId} · {segment.ttsVoiceId}</small></td>
                    <td>{ALIGNMENT_LABELS[segment.alignmentMode] ?? segment.alignmentMode}<br /><small>{segment.alignmentMode} · 段内 {String(segment.withinSegment)}</small></td>
                    <td>{segment.speedFactor.toFixed(2)}×</td>
                    <td>{segment.subtitleLineCount} 行</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}

export function LocalizationDubReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isLocalizationDubPipeline = snapshot.project.sourceType === 'localization_dub'
  const [detail, setDetail] = useState<OpenMontageLocalizationDubImportDetail | null>(null)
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
      const data = await getOpenMontageLocalizationDubImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取视频翻译记录失败')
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
    if (!isLocalizationDubPipeline) return
    void load()
    return () => { seq.current += 1 }
  }, [isLocalizationDubPipeline, projectId, load])

  if (!isLocalizationDubPipeline) return null

  const handleRenderChange = (render: OpenMontageLocalizationDubRenderState) => {
    setDetail((current) => (current ? { ...current, render } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-media pa-dub" aria-labelledby="pa-vstudio-localization-dub-title" data-testid="localization-dub-review">
      <header className="pa-media__head">
        <div>
          <span className="pa-vstudio__eyebrow">LOCALIZATION DUB · LOCAL TRANSLATION · SAPI TTS · FFMPEG</span>
          <h2 id="pa-vstudio-localization-dub-title">视频翻译与配音</h2>
          <p className="pa-media__hint">
            使用本机回环翻译后端对本机转录逐段翻译，Windows SAPI 本地合成目标语配音，FFmpeg 保留原视频时序输出目标语配音版与可切换/独立原语版本，并交付原语/目标语 SRT。渲染前必须逐项人工复核译文、时序与发音。
          </p>
        </div>
        <span className="pa-media__badge" data-tone="success" data-testid="localization-panel-local-badge">
          <Translate aria-hidden="true" size={14} />本机翻译配音 · 零付费
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-media__status" role="status" aria-live="polite">
          <Translate aria-hidden="true" size={16} />正在读取视频翻译记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取视频翻译记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-media__hint" data-testid="localization-missing">
          该项目虽然来自 localization_dub 来源快照，但没有通过视频翻译导入记录。
        </p>
      )}

      {detail && (
        <LocalizationDubReviewContent
          key={projectId}
          detail={detail}
          projectId={projectId}
          onRenderChange={handleRenderChange}
        />
      )}
    </section>
  )
}
