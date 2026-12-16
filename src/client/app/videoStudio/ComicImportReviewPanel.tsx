import {
  ArrowClockwise,
  CheckCircle,
  CircleNotch,
  DownloadSimple,
  FilmSlate,
  ImageSquare,
  Play,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageComicImport,
  openMontageComicMotionMediaUrl,
  renderOpenMontageComicMotion,
  type OpenMontageComicImportDetail,
  type OpenMontageComicMotionMode,
  type OpenMontageComicMotionState,
  type OpenMontageSnapshot,
} from '../hostClient'
import { formatLocalTime } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const MOTION_STATUS_LABELS: Record<OpenMontageComicMotionState['status'], string> = {
  pending: '待渲染',
  rendering: '渲染中',
  partial: '部分成功',
  succeeded: '已完成',
  failed: '失败',
}

const SHOT_STATUS_LABELS: Record<string, string> = {
  pending: '待渲染',
  succeeded: '已通过',
  failed: '失败',
}

const IMAGE_STATE_LABELS: Record<string, string> = {
  present: '漫画画面可用',
  missing: '画面缺失',
}

const REFERENCE_STATE_LABELS: Record<string, string> = {
  present: '参考图可用',
  missing: '参考图缺失',
  none: '未配置参考图',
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

function licenseText(detail: OpenMontageComicImportDetail): string {
  const { licenseStatus, license, usageNotes } = detail.snapshot.license
  const base = licenseStatus === 'declared' ? (license ?? '已声明') : '许可未声明'
  return usageNotes ? `${base} · ${usageNotes}` : base
}

function MotionSummaryBadge({ motion }: { motion: OpenMontageComicMotionState }) {
  if (motion.paidCalls || motion.networkUsed) {
    return (
      <span className="pa-cimport__paid" data-tone="warning" data-testid="comic-motion-network">
        <WarningCircle aria-hidden="true" size={14} weight="fill" />
        远程调用 {motion.remoteCalls} 次（paidCalls: {String(motion.paidCalls)} · networkUsed: {String(motion.networkUsed)}）
      </span>
    )
  }
  return (
    <span className="pa-cimport__paid" data-tone="success" data-testid="comic-motion-local">
      <CheckCircle aria-hidden="true" size={14} weight="fill" />
      本地渲染完成，未调用付费 API（remoteCalls: {motion.remoteCalls}）
    </span>
  )
}

export function ComicImportReviewContent({
  detail,
  projectId,
  onMotionChange,
}: {
  detail: OpenMontageComicImportDetail
  projectId: string
  onMotionChange: (motion: OpenMontageComicMotionState) => void
}) {
  const { extraction, snapshot, motionOptions, motion } = detail
  const [mode, setMode] = useState<OpenMontageComicMotionMode>('static_motion')
  const [approved, setApproved] = useState(false)
  const [allowRemoteAssets, setAllowRemoteAssets] = useState(false)
  const [retryFailedOnly, setRetryFailedOnly] = useState(false)
  const [maxRetries, setMaxRetries] = useState(1)
  const [rendering, setRendering] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const renderingRef = useRef(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  const missingImageShots = extraction.shots.filter((shot) => shot.imageState === 'missing')
  const failedShots = motion?.shots.filter((shot) => shot.status === 'failed') ?? []
  const hasRetryableFailure = Boolean(motion && (failedShots.length > 0 || motion.status === 'partial' || motion.status === 'failed'))
  const modeAvailable = mode === 'static_motion' ? motionOptions.staticMotionAvailable : motionOptions.museAvailable
  const modeReason = mode === 'static_motion' ? motionOptions.staticMotionReason : motionOptions.museReason
  const consentOk = mode === 'static_motion' || allowRemoteAssets
  const canRender = approved && modeAvailable && consentOk && missingImageShots.length === 0 && !rendering

  const renderMotion = async () => {
    if (renderingRef.current) return
    if (!approved) {
      setActionError('请先确认分镜、角色参考与画风方案，再开始渲染动态漫画')
      return
    }
    if (missingImageShots.length > 0) {
      setActionError('存在缺少漫画画面的分镜，请先回到漫画工坊补全画面后再渲染')
      return
    }
    if (!modeAvailable) {
      setActionError(modeReason || '当前选择的渲染模式不可用')
      return
    }
    if (mode === 'muse_image_to_video' && !allowRemoteAssets) {
      setActionError('图生视频模式需要明确同意将分镜图片发送到远程模型服务')
      return
    }
    renderingRef.current = true
    setRendering(true)
    setActionError(null)
    setActionNotice(null)
    const payload = {
      projectId,
      mode,
      approvePlan: true,
      allowRemoteAssets: mode === 'muse_image_to_video' ? allowRemoteAssets : false,
      maxRetries,
      retryFailedOnly: retryFailedOnly && hasRetryableFailure,
    }
    const fingerprint = JSON.stringify(payload)
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    try {
      const result = await renderOpenMontageComicMotion(projectId, {
        clientRequestId: requestRef.current.id,
        mode: payload.mode,
        approvePlan: true,
        allowRemoteAssets: payload.allowRemoteAssets,
        maxRetries: payload.maxRetries,
        retryFailedOnly: payload.retryFailedOnly,
      })
      requestRef.current = null
      onMotionChange(result.motion)
      if (result.motion.status === 'succeeded') {
        setActionNotice('动态漫画短片已生成，可在下方预览与下载。')
      } else {
        const retryHint = result.motion.failedShots > 0 ? '，可勾选「仅重试失败镜头」复用已通过的镜头' : ''
        setActionNotice(`渲染结果为「${MOTION_STATUS_LABELS[result.motion.status] ?? result.motion.status}」：${result.motion.succeededShots} 个镜头通过，${result.motion.failedShots} 个失败${retryHint}。`)
      }
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染动态漫画失败，请稍后重试')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  return (
    <div className="pa-cimport__content">
      <div className="pa-cimport__overview">
        <div>
          <h3>{extraction.comicTitle || snapshot.title}</h3>
          <p className="pa-cimport__sub">
            {extraction.comicDescription || '（无简介）'}
          </p>
          <p className="pa-cimport__sub">
            画风：{extraction.style.name}{extraction.style.category ? ` · ${extraction.style.category}` : ''} · 画幅 {extraction.aspectRatio} · 预计 {extraction.estimatedDurationSec} 秒
          </p>
        </div>
        <dl className="pa-cimport__facts">
          <div><dt>来源项目 ID</dt><dd className="pa-cimport__mono">{extraction.sourceProjectId}</dd></div>
          <div><dt>导入版本</dt><dd>v{detail.importVersion}（r{snapshot.sourceRevision}）</dd></div>
          <div><dt>快照哈希</dt><dd className="pa-cimport__mono" title={snapshot.snapshotHash}>{shortHash(snapshot.snapshotHash)}</dd></div>
          <div><dt>许可状态</dt><dd>{licenseText(detail)}</dd></div>
          <div><dt>分镜 / 对白</dt><dd>{extraction.pageCount} 页 · {extraction.dialogueCount} 句对白</dd></div>
          <div><dt>角色参考</dt><dd>{extraction.characters.length} 个角色</dd></div>
          <div><dt>提取版本</dt><dd>{extraction.version}</dd></div>
        </dl>
      </div>

      {extraction.warnings.length > 0 && (
        <div className="pa-cimport__warnings" role="status">
          <strong>导入提醒（{extraction.warnings.length}）</strong>
          <ul>
            {extraction.warnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="pa-cimport__section" aria-labelledby="pa-cimport-characters-title">
        <h3 id="pa-cimport-characters-title">角色参考（{extraction.characters.length} 个）</h3>
        {extraction.characters.length === 0 ? (
          <p className="pa-cimport__sub">未提取到角色设定，动态漫画将沿用漫画页面中已绘制的角色形象。</p>
        ) : (
          <ul className="pa-cimport__cards">
            {extraction.characters.map((character) => (
              <li key={character.id} className="pa-cimport__card">
                <div className="pa-cimport__card-head">
                  <strong>{character.name}</strong>
                  <span className="pa-cimport__badge" data-state={character.referenceState}>
                    {REFERENCE_STATE_LABELS[character.referenceState] ?? character.referenceState}
                  </span>
                </div>
                <p className="pa-cimport__meta-line">ID：{character.id}</p>
                {character.description && <p>{character.description}</p>}
                <p className="pa-cimport__meta-line">
                  参考图：{character.referenceRefs.length > 0 ? character.referenceRefs.join('、') : '未配置'}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="pa-cimport__section" aria-labelledby="pa-cimport-style-title">
        <h3 id="pa-cimport-style-title">画风快照 · {extraction.style.name}</h3>
        <dl className="pa-cimport__meta">
          {extraction.style.id && <div><dt>画风 ID</dt><dd className="pa-cimport__mono">{extraction.style.id}</dd></div>}
          {extraction.style.category && <div><dt>分类</dt><dd>{extraction.style.category}</dd></div>}
          {extraction.style.colors && <div><dt>色彩</dt><dd>{extraction.style.colors}</dd></div>}
          {extraction.style.lines && <div><dt>线条</dt><dd>{extraction.style.lines}</dd></div>}
          {extraction.style.characterProportion && <div><dt>角色比例</dt><dd>{extraction.style.characterProportion}</dd></div>}
        </dl>
        {extraction.style.description && <p className="pa-cimport__sub">{extraction.style.description}</p>}
        {extraction.style.positivePrompt && (
          <p className="pa-cimport__prompt"><strong>正向提示词：</strong>{extraction.style.positivePrompt}</p>
        )}
        {extraction.style.negativePrompt && (
          <p className="pa-cimport__prompt"><strong>负向提示词：</strong>{extraction.style.negativePrompt}</p>
        )}
      </section>

      <section className="pa-cimport__section" aria-labelledby="pa-cimport-shots-title">
        <h3 id="pa-cimport-shots-title">分镜与对白（{extraction.shots.length} 个镜头）</h3>
        <ul className="pa-cimport__shots">
          {extraction.shots.map((shot) => (
            <li key={shot.id} className="pa-cimport__shot">
              <div className="pa-cimport__row-head">
                <strong>第 {shot.panelIndex} 页 · {shot.id}</strong>
                <span className="pa-cimport__badge" data-state={shot.imageState}>{IMAGE_STATE_LABELS[shot.imageState] ?? shot.imageState}</span>
                <span>{shot.durationSec} 秒</span>
                {shot.characterNames.length > 0 && <span>角色：{shot.characterNames.join('、')}</span>}
              </div>
              {shot.scene && <p className="pa-cimport__shot-scene">场景：{shot.scene}</p>}
              {shot.caption && <p className="pa-cimport__sub">旁白文案：{shot.caption}</p>}
              {shot.dialogues.length > 0 ? (
                <ul className="pa-cimport__dialogues">
                  {shot.dialogues.map((line, index) => (
                    <li key={`${shot.id}-line-${index}`}><strong>{line.speakerName}：</strong>{line.text}</li>
                  ))}
                </ul>
              ) : (
                <p className="pa-cimport__sub">无对白，将朗读旁白：{shot.narrationText}</p>
              )}
              <p className="pa-cimport__meta-line">
                运镜：缩放 {shot.motion.zoomFrom}→{shot.motion.zoomTo} · 平移 ({shot.motion.panFromX}, {shot.motion.panFromY})→({shot.motion.panToX}, {shot.motion.panToY}) · 引用 {shot.imageRef}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="pa-cimport__section pa-cimport__motion" aria-labelledby="pa-cimport-motion-title">
        <div className="pa-cimport__motion-head">
          <h3 id="pa-cimport-motion-title">动态漫画渲染</h3>
          {motion && <MotionSummaryBadge motion={motion} />}
        </div>
        {missingImageShots.length > 0 && (
          <p className="pa-cimport__error" role="alert">
            以下分镜缺少可用漫画画面，需先回到漫画工坊补全后再渲染：{missingImageShots.map((shot) => `第 ${shot.panelIndex} 页`).join('、')}
          </p>
        )}
        <fieldset className="pa-cimport__modes">
          <legend>渲染方式</legend>
          <label className="pa-cimport__option" data-disabled={!motionOptions.staticMotionAvailable}>
            <input
              type="radio"
              name={`comic-motion-mode-${projectId}`}
              value="static_motion"
              checked={mode === 'static_motion'}
              disabled={!motionOptions.staticMotionAvailable}
              onChange={() => { setMode('static_motion'); setActionError(null); setActionNotice(null) }}
            />
            <span>
              <strong>本地静图动画（默认，免费）</strong>
              <small>
                使用真实漫画页面做缩放平移镜头，并由本机中文语音合成朗读对白、叠加对白字幕，全程本地出片。
                {!motionOptions.staticMotionAvailable && motionOptions.staticMotionReason ? ` 当前不可用：${motionOptions.staticMotionReason}。` : ''}
              </small>
            </span>
          </label>
          <label className="pa-cimport__option" data-disabled={!motionOptions.museAvailable}>
            <input
              type="radio"
              name={`comic-motion-mode-${projectId}`}
              value="muse_image_to_video"
              checked={mode === 'muse_image_to_video'}
              disabled={!motionOptions.museAvailable}
              onChange={() => { setMode('muse_image_to_video'); setActionError(null); setActionNotice(null) }}
            />
            <span>
              <strong>已配置 Muse 图生视频（可能产生付费调用）</strong>
              <small>
                {motionOptions.museAvailable
                  ? '将每个分镜图片与角色/画风/对白提示发送到已配置的视频模型服务生成动态镜头，再叠加本地配音与字幕；需逐次明确同意。'
                  : `当前不可用：${motionOptions.museReason || '未配置 Muse 视频服务'}。`}
              </small>
            </span>
          </label>
        </fieldset>

        <label className="pa-cimport__check">
          <input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} />
          <span>我已确认以上角色参考、画风快照、分镜与对白方案，同意按当前方案渲染动态漫画。</span>
        </label>

        {mode === 'muse_image_to_video' && (
          <label className="pa-cimport__check">
            <input
              type="checkbox"
              checked={allowRemoteAssets}
              onChange={(event) => setAllowRemoteAssets(event.target.checked)}
            />
            <span>我明确同意将分镜图片与提示词发送到已配置的远程视频模型服务，并知悉可能产生付费调用。</span>
          </label>
        )}

        <div className="pa-cimport__controls">
          <label className="pa-cimport__field">
            <span>单镜头最大重试次数</span>
            <select value={maxRetries} onChange={(event) => setMaxRetries(Number(event.target.value))} disabled={rendering}>
              {[0, 1, 2, 3].map((value) => (
                <option key={value} value={value}>{value} 次{value === 0 ? '（不重试）' : `（最多尝试 ${value + 1} 次）`}</option>
              ))}
            </select>
          </label>
          <label className="pa-cimport__check pa-cimport__check--inline" data-disabled={!hasRetryableFailure}>
            <input
              type="checkbox"
              checked={retryFailedOnly && hasRetryableFailure}
              disabled={!hasRetryableFailure || rendering}
              onChange={(event) => setRetryFailedOnly(event.target.checked)}
            />
            <span>仅重试失败镜头（复用已通过镜头）{hasRetryableFailure ? `：当前 ${failedShots.length} 个失败镜头` : '：当前无失败镜头'}</span>
          </label>
          <button
            type="button"
            className="pa-cimport__render-btn"
            data-testid="comic-motion-render"
            disabled={!canRender}
            onClick={() => void renderMotion()}
          >
            {rendering ? <CircleNotch aria-hidden="true" size={17} className="pa-cimport__spin" /> : <Play aria-hidden="true" size={17} weight="fill" />}
            {rendering
              ? '正在渲染动态漫画…'
              : retryFailedOnly && hasRetryableFailure
                ? '重试失败镜头并合成短片'
                : '开始渲染动态漫画'}
          </button>
        </div>
        {!approved && <p className="pa-cimport__sub">需先勾选上方方案确认，渲染按钮才会启用。</p>}
        {mode === 'muse_image_to_video' && motionOptions.museAvailable && !allowRemoteAssets && (
          <p className="pa-cimport__sub">需勾选远程素材与付费调用同意后，图生视频渲染按钮才会启用。</p>
        )}
        {actionError && (
          <div className="pa-cimport__alert" role="alert" data-tone="danger" data-testid="comic-motion-error">
            <WarningCircle aria-hidden="true" size={18} />
            <span>{actionError}</span>
          </div>
        )}
        {actionNotice && (
          <div className="pa-cimport__alert" role="status" data-testid="comic-motion-notice">
            <CheckCircle aria-hidden="true" size={18} />
            <span>{actionNotice}</span>
          </div>
        )}

        {motion && (
          <div className="pa-cimport__motion-state" data-testid="comic-motion-state">
            <div className="pa-cimport__row-head">
              <strong>当前状态：{MOTION_STATUS_LABELS[motion.status] ?? motion.status}</strong>
              <span>模式：{motion.mode === 'static_motion' ? '本地静图动画' : 'Muse 图生视频'}</span>
              <span>通过 {motion.succeededShots} / {motion.shots.length} 镜头</span>
              <span>失败 {motion.failedShots}</span>
              <span>方案哈希 {shortHash(motion.planHash)}</span>
              <span>更新 {formatLocalTime(motion.updatedAt)}</span>
            </div>
            {motion.warnings.length > 0 && (
              <ul className="pa-cimport__warnings-list">
                {motion.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}
              </ul>
            )}
            <ul className="pa-cimport__motion-shots">
              {motion.shots.map((shot) => (
                <li key={shot.shotId} className="pa-cimport__motion-shot">
                  <div className="pa-cimport__row-head">
                    <strong>{shot.shotId}</strong>
                    <span className="pa-cimport__badge" data-state={shot.status}>{SHOT_STATUS_LABELS[shot.status] ?? shot.status}</span>
                    <span>{shot.dialogueLines} 句对白</span>
                    {shot.durationSec !== null && <span>{shot.durationSec} 秒</span>}
                    {shot.provider && <span>提供方：{shot.provider}</span>}
                    <span>尝试 {shot.attempts.length} 次</span>
                  </div>
                  {shot.attempts.length > 0 && (
                    <details className="pa-cimport__attempts">
                      <summary>查看尝试记录</summary>
                      <ul>
                        {shot.attempts.map((attempt) => (
                          <li key={attempt.attempt}>
                            第 {attempt.attempt} 次 · {attempt.status === 'succeeded' ? '成功' : '失败'} · {attempt.provider}
                            {attempt.durationSec !== null ? ` · ${attempt.durationSec} 秒` : ''}
                            {attempt.error ? ` · ${attempt.error}` : ''}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {motion?.output && (
          <div className="pa-cimport__output" data-testid="comic-motion-output">
            <div className="pa-cimport__row-head">
              <strong><FilmSlate aria-hidden="true" size={16} />成片预览 · {motion.output.fileName}</strong>
              <span>{motion.output.width}×{motion.output.height} · {motion.output.durationSeconds} 秒 · {motion.output.fps} fps</span>
              <span>{motion.output.videoCodec} / {motion.output.audioCodec}{motion.output.hasAudio ? '' : '（无音轨）'}</span>
              <span>{formatBytes(motion.output.sizeBytes)} · {motion.output.shotCount} 个镜头</span>
            </div>
            <video
              className="pa-cimport__video"
              controls
              preload="metadata"
              playsInline
              src={openMontageComicMotionMediaUrl(projectId)}
            />
            <div className="pa-cimport__output-actions">
              <a
                className="pa-cimport__download"
                href={openMontageComicMotionMediaUrl(projectId, true)}
                download
              >
                <DownloadSimple aria-hidden="true" size={15} />下载 MP4 成片
              </a>
              <span className="pa-cimport__meta-line pa-cimport__mono" title={motion.output.sha256}>SHA-256：{shortHash(motion.output.sha256)}</span>
            </div>
          </div>
        )}
      </section>

      <footer className="pa-cimport__footer">
        <CheckCircle aria-hidden="true" size={15} weight="fill" />
        <span>
          {detail.paidCalls === false && extraction.paidCalls === false
            ? '本次导入未调用付费 API（paidCalls: false）；仅读取现有漫画快照并生成视频草稿，不修改原漫画，也不会自动触发渲染。渲染前需确认方案，本地静图动画全程不发起网络调用。'
            : '导入记录包含付费调用标记，请检查来源状态。'}
        </span>
      </footer>
    </div>
  )
}

export function ComicImportReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isComicImport = snapshot.project.sourceType === 'comic'
  const [detail, setDetail] = useState<OpenMontageComicImportDetail | null>(null)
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
      const data = await getOpenMontageComicImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取漫画动态化提取记录失败')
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
    if (!isComicImport) return
    void load()
    return () => {
      seq.current += 1
    }
  }, [isComicImport, projectId, load])

  if (!isComicImport) return null

  const handleMotionChange = (motion: OpenMontageComicMotionState) => {
    setDetail((current) => (current ? { ...current, motion } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-cimport" aria-labelledby="pa-vstudio-comic-import-title" data-testid="comic-import-review">
      <header className="pa-cimport__head">
        <div>
          <span className="pa-vstudio__eyebrow">COMIC MOTION IMPORT</span>
          <h2 id="pa-vstudio-comic-import-title">漫画动态化提取与渲染</h2>
          <p className="pa-cimport__hint">
            读取手绘漫画工坊的分镜页面、角色参考、画风快照与对白，生成视频草稿；导入本身不扣费，渲染前需逐次确认方案。
          </p>
        </div>
        <span className="pa-cimport__paid" data-tone="success" data-testid="comic-import-paid">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />导入零付费
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-cimport__status" role="status" aria-live="polite">
          正在读取漫画动态化提取记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取漫画提取记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-cimport__hint" data-testid="comic-import-missing">
          该项目虽然来自漫画来源快照，但没有通过「生成动态漫画」导入分镜与对白记录。
        </p>
      )}

      {detail && (
        <ComicImportReviewContent
          detail={detail}
          projectId={projectId}
          onMotionChange={handleMotionChange}
        />
      )}
    </section>
  )
}
