import {
  ArrowClockwise,
  CheckCircle,
  CircleNotch,
  DownloadSimple,
  FilmStrip,
  Play,
  ShieldCheck,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageReferenceImport,
  openMontageReferenceAssetUrl,
  openMontageReferencePreviewMediaUrl,
  renderOpenMontageReferencePreview,
  type OpenMontageReferenceConcept,
  type OpenMontageReferenceConceptId,
  type OpenMontageReferenceImportDetail,
  type OpenMontageReferencePreviewState,
  type OpenMontageSnapshot,
} from '../hostClient'
import { createClientRequestId } from './videoStudioModel'

const PATTERN_LABELS: Record<OpenMontageReferenceConcept['differentiationPattern'], string> = {
  same_structure_different_subject: '同结构换主题',
  same_rhythm_different_treatment: '同节奏换视觉',
  same_subject_counter_angle: '同主题换视角',
}

const PREVIEW_STATUS_LABELS: Record<OpenMontageReferencePreviewState['status'], string> = {
  rendering: '渲染中',
  succeeded: '已完成',
  failed: '失败',
}

const PACING_LABELS: Record<string, string> = {
  dynamic: '快节奏 dynamic',
  balanced: '均衡 balanced',
  calm: '舒缓 calm',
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

function formatSec(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  return `${value.toFixed(2)}s`
}

export function ReferenceAnalysisReviewContent({
  detail,
  projectId,
  onPreviewChange,
}: {
  detail: OpenMontageReferenceImportDetail
  projectId: string
  onPreviewChange: (preview: OpenMontageReferencePreviewState) => void
}) {
  const { extraction, previewOptions, preview } = detail
  const { report, source, concepts } = extraction
  const [conceptId, setConceptId] = useState<OpenMontageReferenceConceptId>(
    preview?.conceptId ?? concepts[0]?.id ?? 'concept-structure',
  )
  const [approved, setApproved] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const renderingRef = useRef(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  const selectedConcept = concepts.find((item) => item.id === conceptId) ?? null
  const keyframeCount = report.keyframes.length
  const previewDuration = previewOptions.previewDurationSec || extraction.preview.durationSec
  const canRender = previewOptions.rendererAvailable
    && Boolean(selectedConcept)
    && keyframeCount > 0
    && approved
    && !rendering
  const renderBlockedReason = !previewOptions.rendererAvailable
    ? (previewOptions.rendererReason || '参考视频预览渲染服务不可用')
    : !selectedConcept
      ? '请先选择一个差异化创意概念'
      : keyframeCount === 0
        ? '缺少真实关键帧，无法渲染预览'
        : !approved
          ? '请先核对分析报告、关键帧来源与概念，并勾选确认后再渲染'
          : null

  const chooseConcept = (next: OpenMontageReferenceConceptId) => {
    if (rendering) return
    setConceptId(next)
    setApproved(false)
    setActionError(null)
    setActionNotice(null)
  }

  const handleRender = async () => {
    if (renderingRef.current || !canRender || !selectedConcept) return
    renderingRef.current = true
    setRendering(true)
    setActionError(null)
    setActionNotice(null)
    const payload = { conceptId: selectedConcept.id, approvePlan: true as const }
    const fingerprint = JSON.stringify(payload)
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    try {
      const result = await renderOpenMontageReferencePreview(projectId, {
        ...payload,
        clientRequestId: requestRef.current.id,
      })
      requestRef.current = null
      onPreviewChange(result.preview)
      setActionNotice('12 秒概念预览已在本机渲染完成；预览仅以真实关键帧示意概念，不提供逐帧复制。')
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染参考视频预览失败，请重试')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  return (
    <div className="pa-ref__content">
      <div className="pa-ref__badges">
        <span className="pa-ref__badge" data-tone="success" data-testid="reference-paid-badge">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />
          零付费（paidCalls: false）· 概念不影响预算
        </span>
        <span className="pa-ref__badge" data-tone="neutral" data-testid="reference-network-badge">
          {source.networkUsed ? `已按授权下载（${source.remoteCalls} 次网络请求）` : '零网络（本地素材）'}
        </span>
        <span className="pa-ref__badge" data-tone="warning" data-testid="reference-no-copy-badge">
          <ShieldCheck aria-hidden="true" size={14} />仅启发借鉴 · 不承诺逐帧复制
        </span>
      </div>

      <section className="pa-ref__overview" aria-label="参考来源与授权">
        <div className="pa-ref__overview-main">
          <span className="pa-vstudio__eyebrow">REFERENCE SOURCE</span>
          <h3>{extraction.projectTitle}</h3>
          <p className="pa-ref__brief">创意 brief：{extraction.briefText}</p>
        </div>
        <dl className="pa-ref__facts">
          <div><dt>来源方式</dt><dd>{source.mode === 'asset' ? '本地视频资产' : '授权 https 链接'}</dd></div>
          <div><dt>来源名称</dt><dd>{source.label}</dd></div>
          <div><dt>文件名</dt><dd>{source.fileName}</dd></div>
          <div><dt>MIME</dt><dd>{source.mimeType}</dd></div>
          <div><dt>大小</dt><dd>{formatBytes(source.sizeBytes)}</dd></div>
          <div><dt>视频 SHA-256</dt><dd title={source.sha256}>{shortHash(source.sha256)}</dd></div>
          <div><dt>授权状态</dt><dd data-testid="reference-authorization-state">已确认授权</dd></div>
          <div><dt>授权说明</dt><dd>{source.rights.note}</dd></div>
          <div><dt>许可证</dt><dd>{source.rights.license ?? '未声明'}</dd></div>
          <div><dt>署名</dt><dd>{source.rights.attribution ?? '未提供'}</dd></div>
          <div><dt>下载到本机</dt><dd>{source.downloaded ? '是（临时目录分析后清理）' : '否（直接读取本地资产）'}</dd></div>
          <div><dt>付费调用</dt><dd>0 次（paidCalls: false）</dd></div>
        </dl>
      </section>

      {extraction.warnings.length > 0 && (
        <section className="pa-ref__warnings" aria-label="分析提醒">
          <h3>分析提醒（{extraction.warnings.length}）</h3>
          <ul>
            {extraction.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="pa-ref__section" aria-label="技术规格与节奏">
        <h3>技术规格与节奏分析</h3>
        <dl className="pa-ref__facts pa-ref__facts--wide">
          <div><dt>画幅尺寸</dt><dd>{report.media.width}×{report.media.height}（{report.media.aspectRatio}）</dd></div>
          <div><dt>时长 / 帧率</dt><dd>{report.media.durationSec}s · {report.media.fps} fps</dd></div>
          <div><dt>编码</dt><dd>视频 {report.media.videoCodec} · 音频 {report.media.audioCodec ?? '无'}</dd></div>
          <div><dt>音轨 / 内嵌字幕</dt><dd>{report.media.hasAudio ? '有音轨' : '无音轨'} · {report.media.hasEmbeddedSubtitle ? '有内嵌字幕' : '无内嵌字幕'}</dd></div>
          <div><dt>镜头数</dt><dd data-testid="reference-shot-count">{report.shots.count} 个（{report.shots.detectionMethod === 'scene_detect' ? '场景检测' : '均匀回退'}）</dd></div>
          <div><dt>镜头时长</dt><dd>平均 {report.shots.averageSec}s · 最短 {report.shots.minSec}s · 最长 {report.shots.maxSec}s</dd></div>
          <div><dt>快切 / 切点密度</dt><dd>≤1.25s 快切 {report.shots.blitzCutCount} 个 · {report.shots.cutsPerMinute} 次/分钟</dd></div>
          <div><dt>推荐节奏</dt><dd>{PACING_LABELS[report.rhythm.recommendedPacingMode] ?? report.rhythm.recommendedPacingMode}</dd></div>
          <div><dt>BPM / 节拍</dt><dd>{report.rhythm.bpm ? `${report.rhythm.bpm} BPM` : '未检出'} · 节拍 {report.rhythm.beatCount} · 小节重拍 {report.rhythm.downbeatCount}</dd></div>
          <div><dt>能量转折点</dt><dd>{report.rhythm.dropTimestamps.length > 0 ? report.rhythm.dropTimestamps.map((sec) => `${sec}s`).join('、') : '无显著能量突变'}</dd></div>
          <div><dt>节奏说明</dt><dd>{report.rhythm.note}</dd></div>
          <div><dt>分析技能</dt><dd>{report.analystSkill} · {report.method}</dd></div>
        </dl>
      </section>

      <section className="pa-ref__section" aria-label="转录">
        <h3>转录（{report.transcript.status === 'extracted' ? '已提取' : '不可用'}）</h3>
        {report.transcript.status === 'extracted' ? (
          <>
            <p className="pa-ref__sub">
              来源：{report.transcript.origin === 'embedded_subtitle' ? '视频内嵌字幕（FFmpeg 提取真实时间码）' : '用户提供的转录文本'}
              · 语言 {report.transcript.language} · 共 {report.transcript.segmentCount} 段
            </p>
            <ol className="pa-ref__transcript">
              {report.transcript.segments.slice(0, 30).map((segment) => (
                <li key={segment.index}>
                  <span className="pa-ref__time">
                    {segment.startSec !== null && segment.endSec !== null
                      ? `${segment.startSec.toFixed(2)}s → ${segment.endSec.toFixed(2)}s`
                      : '无时间码'}
                  </span>
                  <span>{segment.text}</span>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className="pa-ref__sub" data-testid="reference-transcript-unavailable">
            {report.transcript.reason ?? '未获得转录文本'}
          </p>
        )}
      </section>

      <section className="pa-ref__section" aria-label="镜头与五方面分析">
        <h3>镜头列表与五方面分析</h3>
        <div className="pa-ref__shots" role="table" aria-label="参考镜头列表">
          <div className="pa-ref__shots-row pa-ref__shots-head" role="row">
            <span role="columnheader">镜头</span>
            <span role="columnheader">起止</span>
            <span role="columnheader">时长</span>
            <span role="columnheader">关联关键帧</span>
          </div>
          {report.shots.items.map((shot) => (
            <div key={shot.id} className="pa-ref__shots-row" role="row">
              <span role="cell">{shot.id}</span>
              <span role="cell">{shot.startSec.toFixed(2)}s → {shot.endSec.toFixed(2)}s</span>
              <span role="cell">{shot.durationSec.toFixed(2)}s</span>
              <span role="cell">{shot.keyframeId ?? '未抽取'}</span>
            </div>
          ))}
        </div>
        <dl className="pa-ref__five">
          <div><dt>Subject 主体</dt><dd>{report.fiveAspect.subject}</dd></div>
          <div><dt>Subject Motion 主体运动</dt><dd>{report.fiveAspect.subjectMotion}</dd></div>
          <div><dt>Scene 场景</dt><dd>{report.fiveAspect.scene}</dd></div>
          <div><dt>Spatial Framing 空间构图</dt><dd>{report.fiveAspect.spatialFraming}</dd></div>
          <div><dt>Camera 运镜</dt><dd>{report.fiveAspect.camera}</dd></div>
        </dl>
        <p className="pa-ref__sub" data-testid="reference-five-aspect-note">{report.fiveAspect.note}</p>
      </section>

      <section className="pa-ref__section" aria-label="真实关键帧与来源">
        <h3>真实关键帧与来源（{keyframeCount} 张）</h3>
        <p className="pa-ref__sub">
          所有关键帧均由本机 FFmpeg 从授权参考视频按镜头中点抽取，记录时间码与 SHA-256；预览仅使用这些真实关键帧示意概念，不生成模拟原片画面。
        </p>
        <div className="pa-ref__frames">
          {report.keyframes.map((keyframe) => (
            <figure key={keyframe.id} className="pa-ref__frame">
              <img
                src={openMontageReferenceAssetUrl(projectId, keyframe.fileName)}
                alt={`关键帧 ${keyframe.fileName}（${keyframe.timecode}）`}
                loading="lazy"
                data-testid={`reference-keyframe-${keyframe.fileName}`}
              />
              <figcaption>
                <strong>{keyframe.id} · {keyframe.fileName}</strong>
                <span>时间码 {keyframe.timecode}（{keyframe.timestampSec}s）· 镜头 {report.shots.items[keyframe.shotIndex]?.id ?? keyframe.shotIndex}</span>
                <span>{keyframe.width}×{keyframe.height} · {formatBytes(keyframe.sizeBytes)}</span>
                <span title={keyframe.sha256}>SHA-256 {shortHash(keyframe.sha256)}</span>
                <span>相对路径 {keyframe.relativePath}</span>
              </figcaption>
            </figure>
          ))}
        </div>
        {report.contactSheet && (
          <figure className="pa-ref__sheet">
            <img
              src={openMontageReferenceAssetUrl(projectId, report.contactSheet.fileName)}
              alt="参考视频关键帧联系表"
              loading="lazy"
              data-testid="reference-contact-sheet"
            />
            <figcaption>
              <strong>联系表 {report.contactSheet.fileName}</strong>
              <span>{report.contactSheet.width}×{report.contactSheet.height} · {formatBytes(report.contactSheet.sizeBytes)} · SHA-256 {shortHash(report.contactSheet.sha256)}</span>
            </figcaption>
          </figure>
        )}
      </section>

      <section className="pa-ref__section" aria-label="差异化创意概念">
        <h3>差异化创意概念（{concepts.length} 个，均为启发借鉴而非逐帧复制）</h3>
        <p className="pa-ref__sub">
          {extraction.preview.note}
        </p>
        <div className="pa-ref__concepts" role="radiogroup" aria-label="选择预览概念">
          {concepts.map((concept) => {
            const selected = concept.id === conceptId
            return (
              <article key={concept.id} className="pa-ref__concept" data-selected={selected}>
                <label className="pa-ref__concept-head">
                  <input
                    type="radio"
                    name="reference-concept"
                    value={concept.id}
                    checked={selected}
                    onChange={() => chooseConcept(concept.id)}
                    disabled={rendering}
                    data-testid={`reference-concept-${concept.id}`}
                  />
                  <span>
                    <strong>{concept.title}</strong>
                    <em>{PATTERN_LABELS[concept.differentiationPattern]}</em>
                  </span>
                  <span className="pa-ref__badge" data-tone={selected ? 'success' : 'neutral'}>
                    {selected ? '当前预览概念' : '可选概念'}
                  </span>
                </label>
                <p><span className="pa-ref__label">借鉴来源：</span>{concept.inspiredBy}</p>
                <p><span className="pa-ref__label">差异化创意：</span>{concept.creativeTwist}</p>
                <p><span className="pa-ref__label">视觉处理：</span>{concept.visualTreatment}</p>
                <div>
                  <span className="pa-ref__label">预览节拍（{concept.durationSec}s）：</span>
                  <ol className="pa-ref__beats">
                    {concept.storyBeats.map((beat, index) => (
                      <li key={index}>{beat}</li>
                    ))}
                  </ol>
                </div>
                <p><span className="pa-ref__label">诚实评估：</span>{concept.honestAssessment}</p>
                <div className="pa-ref__cost">
                  <strong>成本明细：{concept.estimatedCost.currency} {(concept.estimatedCost.totalMinor / 100).toFixed(2)}（paidCalls: false）</strong>
                  <ul>
                    {concept.estimatedCost.lines.map((line, index) => (
                      <li key={index}>{line.item} · {line.provider} · {line.costMinor} 分 · {line.note}</li>
                    ))}
                  </ul>
                  <span>{concept.estimatedCost.note}</span>
                </div>
                <p className="pa-ref__sub">声明：不承诺逐帧复制原片（noFrameByFrameCopy: true）。</p>
              </article>
            )
          })}
        </div>
      </section>

      <section className="pa-ref__section pa-ref__render" aria-label="预览渲染">
        <h3>10–15 秒概念预览（sample-first · {previewDuration} 秒）</h3>
        <p className="pa-ref__sub">
          预览仅使用真实参考关键帧 + 本机 FFmpeg 合成，输出 1280×720 · 30fps · H.264/AAC 的 {previewDuration} 秒概念示意；零付费、零远端调用、不逐帧复制原片。确认后才会开始渲染。
        </p>
        {!previewOptions.rendererAvailable && (
          <div className="pa-vstudio__alert" role="alert" data-tone="warning">
            <WarningCircle aria-hidden="true" size={19} />
            <div>
              <strong>预览渲染不可用</strong>
              <p>{previewOptions.rendererReason ?? '参考视频预览渲染服务未配置'}</p>
            </div>
          </div>
        )}
        <label className="pa-ref-check">
          <span className="pa-ref-check__box">
            <input
              type="checkbox"
              checked={approved}
              onChange={(event) => {
                setApproved(event.target.checked)
                setActionError(null)
                setActionNotice(null)
              }}
              disabled={rendering || !previewOptions.rendererAvailable}
              data-testid="reference-preview-approve"
            />
            <span>我已核对分析报告、真实关键帧来源与所选概念「{selectedConcept?.title ?? '未选择'}」，确认渲染 {previewDuration} 秒概念预览（非逐帧复制）</span>
          </span>
        </label>
        {renderBlockedReason && (
          <p className="pa-ref__sub" data-testid="reference-preview-blocked">{renderBlockedReason}</p>
        )}
        <div className="pa-ref__actions">
          <button
            type="button"
            className="pa-vstudio__btn"
            data-primary="true"
            onClick={() => void handleRender()}
            disabled={!canRender}
            data-testid="reference-preview-render"
          >
            {rendering
              ? <CircleNotch aria-hidden="true" size={16} className="pa-vstudio__spin" />
              : <Play aria-hidden="true" size={16} weight="fill" />}
            {rendering ? '正在本机渲染预览…' : preview?.output ? '重新渲染概念预览' : '渲染概念预览'}
          </button>
          {preview && (
            <span className="pa-ref__status" data-testid="reference-preview-status" data-status={preview.status}>
              {preview.status === 'succeeded' && <CheckCircle aria-hidden="true" size={15} weight="fill" />}
              {preview.status === 'failed' && <WarningCircle aria-hidden="true" size={15} />}
              预览状态：{PREVIEW_STATUS_LABELS[preview.status]} · 概念 {preview.conceptId}
            </span>
          )}
        </div>
        {actionError && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="reference-preview-error">
            <WarningCircle aria-hidden="true" size={19} />
            <div>
              <strong>预览渲染失败</strong>
              <p>{actionError}</p>
            </div>
          </div>
        )}
        {preview?.error && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="reference-preview-state-error">
            <WarningCircle aria-hidden="true" size={19} />
            <div>
              <strong>最近一次渲染失败</strong>
              <p>{preview.error}</p>
            </div>
          </div>
        )}
        {actionNotice && (
          <div className="pa-ref__notice" role="status" data-testid="reference-preview-notice">
            <CheckCircle aria-hidden="true" size={16} weight="fill" />{actionNotice}
          </div>
        )}

        {preview?.output && (
          <div className="pa-ref__output" data-testid="reference-preview-output">
            <div className="pa-ref__output-head">
              <div>
                <strong>{preview.output.fileName}</strong>
                <p className="pa-ref__sub">
                  {preview.output.width}×{preview.output.height} · {preview.output.durationSeconds}s · {preview.output.fps} fps · {preview.output.videoCodec}/{preview.output.audioCodec} · {formatBytes(preview.output.sizeBytes)} · SHA-256 {shortHash(preview.output.sha256)}
                </p>
              </div>
              <a
                className="pa-vstudio__btn pa-ref__download"
                href={openMontageReferencePreviewMediaUrl(projectId, true, preview.output.sha256)}
                data-testid="reference-preview-download"
              >
                <DownloadSimple aria-hidden="true" size={16} />下载 MP4
              </a>
            </div>
            <video
              className="pa-ref__video"
              controls
              preload="metadata"
              src={openMontageReferencePreviewMediaUrl(projectId, false, preview.output.sha256)}
              data-testid="reference-preview-video"
            >
              当前浏览器不支持视频预览，请下载 MP4 查看。
            </video>
            <p className="pa-ref__sub">
              来源对照文件：{preview.output.sourcesPath} · 使用真实关键帧 {preview.output.keyframeCount} 张 · 参考源 SHA-256 {shortHash(preview.output.sourceSha256)} · 非逐帧复制（noFrameByFrameCopy: true）
            </p>
          </div>
        )}
      </section>
    </div>
  )
}

export function ReferenceAnalysisReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isReferenceImport = snapshot.project.sourceType === 'reference'
  const [detail, setDetail] = useState<OpenMontageReferenceImportDetail | null>(null)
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
      const data = await getOpenMontageReferenceImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取参考视频分析记录失败')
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
    if (!isReferenceImport) return
    void load()
    return () => { seq.current += 1 }
  }, [isReferenceImport, projectId, load])

  if (!isReferenceImport) return null

  const handlePreviewChange = (preview: OpenMontageReferencePreviewState) => {
    setDetail((current) => (current ? { ...current, preview } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-ref" aria-labelledby="pa-vstudio-reference-analysis-title" data-testid="reference-analysis-review">
      <header className="pa-ref__head">
        <div>
          <span className="pa-vstudio__eyebrow">REFERENCE VIDEO ANALYSIS</span>
          <h2 id="pa-vstudio-reference-analysis-title">参考视频分析</h2>
          <p className="pa-ref__hint">
            基于 video-reference-analyst 规范，对授权本地视频或链接做本机 FFmpeg 分析：提取镜头、节奏、真实关键帧与转录（内嵌字幕或用户文本），给出五方面结构与至少 3 个差异化创意概念，并可按确认渲染 10–15 秒概念预览；不承诺逐帧复制。
          </p>
        </div>
        <span className="pa-ref__badge" data-tone="success" data-testid="reference-analysis-local-badge">
          <FilmStrip aria-hidden="true" size={14} />本机分析 · 零付费
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-ref__status" role="status" aria-live="polite">
          正在读取参考视频分析记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取参考视频分析失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-ref__hint" data-testid="reference-analysis-missing">
          该项目虽然来自 reference 来源快照，但没有通过「参考视频分析」导入记录。
        </p>
      )}

      {detail && (
        <ReferenceAnalysisReviewContent
          key={projectId}
          detail={detail}
          projectId={projectId}
          onPreviewChange={handlePreviewChange}
        />
      )}
    </section>
  )
}
