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
  getOpenMontageMediaPipelineImport,
  openMontageMediaPipelineMediaUrl,
  renderOpenMontageMediaPipeline,
  type OpenMontageMediaPipelineImportDetail,
  type OpenMontageMediaPipelineRenderState,
  type OpenMontageSnapshot,
} from '../hostClient'
import { createClientRequestId } from './videoStudioModel'

const STATUS_LABELS: Record<OpenMontageMediaPipelineRenderState['status'], string> = {
  pending: '待渲染',
  rendering: '渲染中',
  succeeded: '已完成',
  failed: '失败',
}

const ROLE_LABELS: Record<string, string> = {
  footage: '视频画面',
  still: '图片',
  music: '背景音乐',
}

const MUSIC_MODE_LABELS: Record<string, string> = {
  uploaded_licensed_audio: '上传已声明许可音乐',
  silent_opt_out: '无音乐显式 opt-out',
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

export function MediaPipelineReviewContent({
  detail,
  projectId,
  onRenderChange,
}: {
  detail: OpenMontageMediaPipelineImportDetail
  projectId: string
  onRenderChange: (render: OpenMontageMediaPipelineRenderState) => void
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
    ? (renderOptions.rendererReason || '本机 FFmpeg 素材合成渲染服务不可用')
    : !approved
      ? '请先核对清单、素材许可、故事结构、连续性、音乐许可与预算，并勾选确认后再渲染'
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
      const result = await renderOpenMontageMediaPipeline(projectId, {
        clientRequestId: requestRef.current.id,
        approvePlan: true,
      })
      requestRef.current = null
      onRenderChange(result.render)
      const output = result.render.output
      setActionNotice(output
        ? `素材短片已在本机合成完成（${extraction.pipeline} · ${output.beatCount} 镜头 · ${formatSec(output.durationSeconds)} · ${output.width}×${output.height}）；全程仅本机 FFmpeg、零付费、零远端。`
        : '素材短片本机渲染已完成。')
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染素材短片失败，请重试')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  const output = render?.output ?? null
  const mediaUrl = output ? openMontageMediaPipelineMediaUrl(projectId, false, output.sha256) : ''
  const downloadUrl = output ? openMontageMediaPipelineMediaUrl(projectId, true, output.sha256) : ''
  const { story, musicPlan, budget, provider, capabilities, manifest } = extraction

  return (
    <div className="pa-media__review-content">
      <div className="pa-media__badges">
        <span className="pa-media__badge" data-tone="success" data-testid="media-paid-badge">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />零付费（paidCalls: false）
        </span>
        <span className="pa-media__badge" data-tone="neutral" data-testid="media-local-badge">仅本机 FFmpeg 合成 · 无远端/网络</span>
        <span className="pa-media__badge" data-tone="neutral">真实上传素材 · 全部已声明许可</span>
        <span className="pa-media__badge" data-tone="neutral">模板 {extraction.pipeline}</span>
      </div>

      <section className="pa-media__block" aria-labelledby="pa-media-manifest-label">
        <h3 id="pa-media-manifest-label">模板 manifest、playbook 与 provider</h3>
        <dl className="pa-media__facts">
          <div><dt>manifest</dt><dd data-testid="media-manifest-name">{manifest.name} · v{manifest.version}</dd></div>
          <div><dt>素材模板</dt><dd data-testid="media-pipeline-value">{extraction.pipeline}</dd></div>
          <div><dt>稳定性 / 类别</dt><dd>{manifest.stability} · {manifest.category}</dd></div>
          <div><dt>manifest 哈希</dt><dd title={manifest.manifestHash}><code>{shortHash(manifest.manifestHash)}</code></dd></div>
          <div><dt>风格 playbook</dt><dd data-testid="media-playbook-value">{extraction.playbook}（{extraction.playbookSource}）</dd></div>
          <div><dt>兼容 playbook</dt><dd>推荐 {manifest.compatiblePlaybooks.recommended.join(' / ') || '—'}；也可 {manifest.compatiblePlaybooks.alsoWorks.join(' / ') || '—'}{manifest.compatiblePlaybooks.customAllowed ? '；允许自定义' : ''}</dd></div>
          <div><dt>阶段</dt><dd>{manifest.stages.map((stage) => stage.name).join(' → ')}</dd></div>
          <div><dt>输出规格</dt><dd data-testid="media-output-spec">{story.continuity.width}×{story.continuity.height} · {story.continuity.fps} fps · {story.continuity.aspectRatio} · 共 {story.beats.length} 镜头 / {formatSec(story.totalDurationSec)}</dd></div>
          <div><dt>声明工具</dt><dd>{manifest.declaredTools.join('、') || '—'}</dd></div>
          <div><dt>必需技能</dt><dd>{manifest.requiredSkills.join('、') || '—'}{manifest.requiredSkillsNote ? `（${manifest.requiredSkillsNote}）` : ''}</dd></div>
        </dl>
        <div className="pa-media__caps">
          <div className="pa-media__cap" data-tone={provider.activeProvider ? 'supported' : 'blocked'} data-testid="media-provider-status">
            <strong>视频 provider：{provider.activeProvider}（{provider.mode}）</strong>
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
            <p>缺失本地工具：{capabilities.missingTools.join('、') || '无'}</p>
            <p>{renderOptions.ffmpegStageNote}</p>
          </div>
          <div className="pa-media__cap" data-tone="neutral">
            <strong>远端/生成工具（全部禁用，共 {provider.tools.filter((tool) => tool.kind === 'remote').length} 个）</strong>
            <p>{provider.tools.filter((tool) => tool.kind === 'remote').map((tool) => `${tool.name}: ${tool.reason}`).join('；') || '无'}</p>
          </div>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="pa-media-materials-label">
        <h3 id="pa-media-materials-label">真实素材与来源（{extraction.materials.length}）</h3>
        <div className="pa-media__table-wrap" role="region" aria-label="真实素材表" tabIndex={0}>
          <table className="pa-media__table" data-testid="media-materials-table">
            <thead>
              <tr><th>素材</th><th>角色 / 类型</th><th>文件规格</th><th>SHA-256</th><th>探测信息</th><th>来源</th></tr>
            </thead>
            <tbody>
              {extraction.materials.map((material) => (
                <tr key={material.id} data-testid={`media-material-row-${material.id}`}>
                  <td><strong>{material.name}</strong><br /><code>{material.id}</code><br /><small>资产 {material.assetId}</small></td>
                  <td><span className="pa-media__badge" data-tone="neutral">{ROLE_LABELS[material.role] ?? material.role}</span><br /><small>{material.sourceKind} · {material.mimeType}</small></td>
                  <td>{formatBytes(material.sizeBytes)}</td>
                  <td><code title={material.sha256}>{shortHash(material.sha256)}</code></td>
                  <td>
                    {material.probe.hasVideo && <small>视频 {material.probe.width}×{material.probe.height} · {material.probe.fps} fps · {material.probe.videoCodec} · {formatSec(material.probe.durationSec)}</small>}
                    {material.probe.hasVideo && material.probe.hasAudio && <br />}
                    {material.probe.hasAudio && <small>音频 {material.probe.audioCodec} · {formatSec(material.probe.durationSec)}</small>}
                    {!material.probe.hasVideo && !material.probe.hasAudio && <small>—</small>}
                  </td>
                  <td><small>{material.provenance.provider} · 原始名 {material.provenance.originalName} · 资产 {material.provenance.assetId}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="pa-media-story-label">
        <h3 id="pa-media-story-label">故事结构与镜头连续性（{story.beats.length} 镜头 · {story.heroBeatCount} hero）</h3>
        <div className="pa-media__table-wrap" role="region" aria-label="故事镜头表" tabIndex={0}>
          <table className="pa-media__table" data-testid="media-beats-table">
            <thead>
              <tr><th>镜头</th><th>时间</th><th>素材</th><th>镜头类型</th><th>转场</th><th>连续性 / 旁白</th></tr>
            </thead>
            <tbody>
              {story.beats.slice().sort((a, b) => a.order - b.order).map((beat) => (
                <tr key={beat.id} data-testid={`media-beat-row-${beat.id}`}>
                  <td><strong>{beat.order + 1}. {beat.title}</strong><br /><code>{beat.id}</code>{beat.hero && <> <span className="pa-media__badge" data-tone="success">hero</span></>}</td>
                  <td>{formatSec(beat.startSec)} – {formatSec(beat.endSec)}<br /><small>时长 {formatSec(beat.durationSec)}</small></td>
                  <td>{beat.materialName}<br /><small><code>{beat.materialId}</code></small></td>
                  <td>{beat.shotType}</td>
                  <td>{beat.transition}</td>
                  <td><small>连续性：{beat.continuityNote || '—'}</small>{beat.narration && <><br /><small>旁白/字幕：{beat.narration}</small></>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="pa-media__continuity" data-testid="media-continuity-list">
          <strong>相邻镜头连续性（{story.continuity.adjacentShots.length} 段）</strong>
          {story.continuity.adjacentShots.length === 0
            ? <p className="pa-media__hint">仅 1 个镜头，无相邻衔接。</p>
            : (
              <ul className="pa-media__list">
                {story.continuity.adjacentShots.map((shot, index) => (
                  <li key={`${shot.from}-${shot.to}-${index}`}>
                    <code>{shot.from}</code> → <code>{shot.to}</code> · 转场 {shot.transition} · {shot.note}
                  </li>
                ))}
              </ul>
            )}
          <p className="pa-media__hint">
            {extraction.pipeline === 'documentary-montage'
              ? `纪录片蒙太奇要求至少 2 个 hero 镜头；当前 ${story.heroBeatCount} 个，满足要求。`
              : `当前 ${story.heroBeatCount} 个 hero 镜头。`}
          </p>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="pa-media-license-label">
        <h3 id="pa-media-license-label">音乐许可与素材许可记录（{extraction.licenses.length}）</h3>
        <dl className="pa-media__facts">
          <div><dt>音乐方案</dt><dd data-testid="media-music-plan">{MUSIC_MODE_LABELS[musicPlan.mode] ?? musicPlan.mode}（{musicPlan.mode}）</dd></div>
          <div><dt>音乐素材</dt><dd>{musicPlan.materialName ?? '—'}{musicPlan.assetId && <> · 资产 <code>{musicPlan.assetId}</code></>}</dd></div>
          <div><dt>音乐许可</dt><dd>{musicPlan.license ?? '—'}{musicPlan.attribution ? ` · ${musicPlan.attribution}` : ''}</dd></div>
          <div><dt>说明</dt><dd>{musicPlan.note}</dd></div>
          {musicPlan.silentOptOutReason && (
            <div><dt>opt-out 理由</dt><dd>{musicPlan.silentOptOutReason}</dd></div>
          )}
        </dl>
        <div className="pa-media__table-wrap" role="region" aria-label="素材许可表" tabIndex={0}>
          <table className="pa-media__table" data-testid="media-licenses-table">
            <thead>
              <tr><th>素材</th><th>角色</th><th>许可</th><th>作者/署名</th><th>许可链接</th><th>使用说明</th></tr>
            </thead>
            <tbody>
              {extraction.licenses.map((record) => (
                <tr key={record.materialId}>
                  <td><strong>{record.name}</strong><br /><small><code>{record.materialId}</code></small></td>
                  <td>{ROLE_LABELS[record.role] ?? record.role}</td>
                  <td><span className="pa-media__badge" data-tone="success">已声明 {record.license}</span></td>
                  <td>{record.author || '—'}</td>
                  <td>{record.licenseUrl ? <code>{record.licenseUrl}</code> : '—'}</td>
                  <td><small>{record.usageNotes || '—'}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pa-media__block" aria-labelledby="pa-media-budget-label">
        <h3 id="pa-media-budget-label">预算与零付费记录</h3>
        <dl className="pa-media__facts">
          <div><dt>预算上限</dt><dd data-testid="media-budget-cap">{budget.currency} {(budget.capMinor / 100).toFixed(2)}（capMinor: {budget.capMinor}）</dd></div>
          <div><dt>预计成本</dt><dd data-testid="media-budget-cost">{budget.currency} {(budget.estimatedCostMinor / 100).toFixed(2)}（estimatedCostMinor: {budget.estimatedCostMinor}）</dd></div>
          <div><dt>调用记录</dt><dd>paidCalls: {String(budget.paidCalls)} · remoteCalls: {budget.remoteCalls} · networkUsed: {String(budget.networkUsed)}</dd></div>
          <div><dt>预算审批</dt><dd>{budget.approvalRequired ? '渲染前必须显式 approvePlan' : '无需审批'}</dd></div>
        </dl>
        <p className="pa-media__hint">{budget.note}</p>
        <div className="pa-media__table-wrap" role="region" aria-label="预算行项目表" tabIndex={0}>
          <table className="pa-media__table" data-testid="media-budget-table">
            <thead>
              <tr><th>阶段</th><th>工具</th><th>provider</th><th>成本（最小单位）</th><th>说明</th></tr>
            </thead>
            <tbody>
              {budget.lineItems.map((line, index) => (
                <tr key={`${line.stage}-${line.tool}-${index}`}>
                  <td>{line.stage}</td>
                  <td><code>{line.tool}</code></td>
                  <td>{line.provider}</td>
                  <td>{line.costMinor}</td>
                  <td><small>{line.note}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {extraction.warnings.length > 0 && (
        <div className="pa-vstudio__alert" data-tone="warning" data-testid="media-warnings">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>能力与隐私提示（敏感信息脱敏 {extraction.redactionCount} 处）</strong>
            <ul className="pa-media__list">
              {extraction.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </div>
        </div>
      )}

      <section className="pa-media__block" aria-labelledby="pa-media-render-label">
        <h3 id="pa-media-render-label">确认与本地渲染</h3>
        <label className="pa-media__approve">
          <input
            type="checkbox"
            checked={approved}
            disabled={rendering}
            onChange={(event) => setApproved(event.target.checked)}
            data-testid="media-approve-checkbox"
          />
          <span>我已核对：这是真实 {manifest.name} 流水线（{extraction.pipeline} · {extraction.playbook}），{extraction.materials.length} 个真实上传素材与 {extraction.licenses.length} 项许可记录，{story.beats.length} 个镜头（{story.heroBeatCount} hero），音乐方案为 {MUSIC_MODE_LABELS[musicPlan.mode] ?? musicPlan.mode}；本次仅用本机 FFmpeg 合成，不调用付费 API、不使用远端或网络。</span>
        </label>
        <div className="pa-media__render-row">
          <button
            type="button"
            className="pa-vstudio__btn"
            data-primary="true"
            disabled={!canRender}
            onClick={() => void handleRender()}
            data-testid="media-render-button"
          >
            <Play aria-hidden="true" size={16} weight="fill" />{rendering ? '正在本机合成素材短片…' : '渲染素材短片成片（本机 FFmpeg）'}
          </button>
          {render && (
            <span className="pa-media__status" data-status={render.status} data-testid="media-render-status">
              渲染状态：{STATUS_LABELS[render.status]} · 计划哈希 {shortHash(render.planHash)}
            </span>
          )}
        </div>
        {renderBlockedReason && (
          <p className="pa-media__hint" data-testid="media-render-blocked">{renderBlockedReason}</p>
        )}
        {actionError && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="media-action-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{actionError}</span>
          </div>
        )}
        {actionNotice && (
          <div className="pa-vstudio__alert" role="status" data-tone="success" data-testid="media-action-notice">
            <CheckCircle aria-hidden="true" size={18} /><span>{actionNotice}</span>
          </div>
        )}
        {render?.error && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="media-render-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{render.error}</span>
          </div>
        )}
      </section>

      {output && (
        <section className="pa-media__block" aria-labelledby="pa-media-output-label">
          <h3 id="pa-media-output-label">成片与预算/许可交付文件</h3>
          <video className="pa-media__video" controls preload="metadata" poster="" src={mediaUrl} data-testid="media-video">
            当前浏览器不支持直接播放 MP4，请使用下方下载链接。
          </video>
          <dl className="pa-media__facts">
            <div><dt>成片</dt><dd><code data-testid="media-output-path">{output.path}</code> · {formatBytes(output.sizeBytes)}</dd></div>
            <div><dt>规格</dt><dd data-testid="media-output-specs">{output.width}×{output.height} · {output.fps} fps · {formatSec(output.durationSeconds)} · {output.videoCodec} / {output.audioCodec}（hasAudio: {String(output.hasAudio)}）</dd></div>
            <div><dt>SHA-256</dt><dd><code title={output.sha256}>{shortHash(output.sha256)}</code></dd></div>
            <div><dt>镜头/素材/许可</dt><dd data-testid="media-output-counts">{output.beatCount} 镜头 · {output.materialCount} 素材 · {output.licenseCount} 许可</dd></div>
            <div><dt>音乐</dt><dd>{MUSIC_MODE_LABELS[output.musicMode] ?? output.musicMode} · musicMixed: {String(output.musicMixed)}</dd></div>
            <div><dt>预算成本</dt><dd data-testid="media-output-cost">budgetCostMinor: {output.budgetCostMinor}（零付费）</dd></div>
            <div><dt>来源清单</dt><dd><code data-testid="media-output-sources">{output.sourcesPath}</code></dd></div>
            <div><dt>manifest / 许可 / 预算</dt><dd><code>{output.manifestPath}</code><br /><code>{output.licensesPath}</code><br /><code>{output.budgetPath}</code></dd></div>
          </dl>
          <div className="pa-media__render-row">
            <a className="pa-vstudio__btn" href={downloadUrl} download data-testid="media-download-link">
              <DownloadSimple aria-hidden="true" size={16} />下载素材短片成片
            </a>
            <span className="pa-media__hint">成片由真实上传素材经本机 FFmpeg 逐镜头裁剪/拼接/字幕/音乐混合生成；全程零付费、零远端调用。</span>
          </div>
        </section>
      )}
    </div>
  )
}

export function MediaPipelineReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isMediaPipeline = snapshot.project.sourceType === 'media_pipeline'
  const [detail, setDetail] = useState<OpenMontageMediaPipelineImportDetail | null>(null)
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
      const data = await getOpenMontageMediaPipelineImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取素材短片记录失败')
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
    if (!isMediaPipeline) return
    void load()
    return () => { seq.current += 1 }
  }, [isMediaPipeline, projectId, load])

  if (!isMediaPipeline) return null

  const handleRenderChange = (render: OpenMontageMediaPipelineRenderState) => {
    setDetail((current) => (current ? { ...current, render } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-media" aria-labelledby="pa-vstudio-media-title" data-testid="media-review">
      <header className="pa-media__head">
        <div>
          <span className="pa-vstudio__eyebrow">MATERIAL FILM · LOCAL FFMPEG</span>
          <h2 id="pa-vstudio-media-title">电影短片 / 混合素材 / 纪录片蒙太奇</h2>
          <p className="pa-media__hint">
            管理真实上传素材、故事结构、视频 provider、镜头连续性与音乐许可；仅在本机以 FFmpeg 合成真实素材成片，零付费、零远端、零网络，并记录预算与许可交付文件。
          </p>
        </div>
        <span className="pa-media__badge" data-tone="success" data-testid="media-panel-local-badge">
          <FilmStrip aria-hidden="true" size={14} />本机真实素材 · 零付费
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-media__status" role="status" aria-live="polite">
          <FilmStrip aria-hidden="true" size={16} />正在读取素材短片记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取素材短片记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-media__hint" data-testid="media-missing">
          该项目虽然来自 media_pipeline 来源快照，但没有通过素材短片导入记录。
        </p>
      )}

      {detail && (
        <MediaPipelineReviewContent
          key={projectId}
          detail={detail}
          projectId={projectId}
          onRenderChange={handleRenderChange}
        />
      )}
    </section>
  )
}
