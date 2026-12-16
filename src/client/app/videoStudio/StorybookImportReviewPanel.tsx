import {
  ArrowClockwise,
  CheckCircle,
  CircleNotch,
  DownloadSimple,
  FilmSlate,
  Play,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageStorybookImport,
  openMontageStorybookMotionMediaUrl,
  renderOpenMontageStorybookMotion,
  type OpenMontageSnapshot,
  type OpenMontageStorybookImportDetail,
  type OpenMontageStorybookMotionMode,
  type OpenMontageStorybookMotionState,
  type OpenMontageStorybookVariant,
} from '../hostClient'
import { formatLocalTime } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const MOTION_STATUS_LABELS: Record<OpenMontageStorybookMotionState['status'], string> = {
  pending: '待渲染',
  rendering: '渲染中',
  partial: '部分成功',
  succeeded: '已完成',
  failed: '失败',
}

const PAGE_STATUS_LABELS: Record<string, string> = {
  pending: '待渲染',
  succeeded: '已通过',
  failed: '失败',
}

const IMAGE_STATE_LABELS: Record<string, string> = {
  present: '页图可用',
  missing: '页图缺失',
}

const REFERENCE_STATE_LABELS: Record<string, string> = {
  present: '参考图可用（私有）',
  missing: '参考图缺失（私有）',
  none: '未配置参考图',
}

const TRANSLATION_STATE_LABELS: Record<string, string> = {
  available: '英文可用',
  missing: '未翻译',
  stale: '译文待更新',
}

const AUDIO_STATE_LABELS: Record<string, string> = {
  available: '已有配音可用',
  missing: '未生成配音',
  stale: '配音待重生成',
  unavailable: '配音不可用',
}

const NARRATION_SOURCE_LABELS: Record<string, string> = {
  'existing-audio': '复用已有配音',
  'local-synthesis': '本地语音合成',
  mixed: '已有配音 + 本地合成',
  none: '无旁白',
}

const VARIANT_LABELS: Record<OpenMontageStorybookVariant, string> = {
  'zh-CN': '中文版',
  'en-US': '英文版',
  bilingual: '双语版',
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

function licenseText(detail: OpenMontageStorybookImportDetail): string {
  const { licenseStatus, license, usageNotes } = detail.snapshot.license
  const base = licenseStatus === 'declared' ? (license ?? '已声明') : '许可未声明'
  return usageNotes ? `${base} · ${usageNotes}` : base
}

function MotionSummaryBadge({ motion }: { motion: OpenMontageStorybookMotionState }) {
  if (motion.paidCalls || motion.networkUsed || motion.remoteCalls > 0) {
    return (
      <span className="pa-simport__paid" data-tone="warning" data-testid="storybook-motion-network">
        <WarningCircle aria-hidden="true" size={14} weight="fill" />
        远程调用 {motion.remoteCalls} 次（paidCalls: {String(motion.paidCalls)} · networkUsed: {String(motion.networkUsed)} · privateAssetsExported: {String(motion.privateAssetsExported)}）
      </span>
    )
  }
  return (
    <span className="pa-simport__paid" data-tone="success" data-testid="storybook-motion-local">
      <CheckCircle aria-hidden="true" size={14} weight="fill" />
      本地渲染完成，未调用付费 API（remoteCalls: {motion.remoteCalls}）
    </span>
  )
}

export function StorybookImportReviewContent({
  detail,
  projectId,
  onMotionChange,
}: {
  detail: OpenMontageStorybookImportDetail
  projectId: string
  onMotionChange: (motion: OpenMontageStorybookMotionState) => void
}) {
  const { extraction, snapshot, motionOptions, motion } = detail
  const [mode, setMode] = useState<OpenMontageStorybookMotionMode>('local_page_motion')
  const [variant, setVariant] = useState<OpenMontageStorybookVariant>('zh-CN')
  const [approved, setApproved] = useState(false)
  const [allowRemoteAssets, setAllowRemoteAssets] = useState(false)
  const [retryFailedOnly, setRetryFailedOnly] = useState(false)
  const [maxRetries, setMaxRetries] = useState(1)
  const [rendering, setRendering] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const renderingRef = useRef(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  const missingPages = extraction.pages.filter((page) => page.imageState === 'missing')
  const failedPages = motion?.pages.filter((page) => page.status === 'failed') ?? []
  const hasRetryableFailure = Boolean(motion && (failedPages.length > 0 || motion.status === 'partial' || motion.status === 'failed'))
  const modeAvailable = mode === 'local_page_motion' ? motionOptions.localMotionAvailable : motionOptions.museAvailable
  const modeReason = mode === 'local_page_motion' ? motionOptions.localMotionReason : motionOptions.museReason
  const variantAvailable = variant === 'zh-CN' ? extraction.languages.zh.available : variant === 'en-US' ? extraction.languages.en.available : extraction.languages.bilingual.available
  const variantReason = variant === 'en-US'
    ? (extraction.languages.en.available ? '' : `以下页面缺少可用英文翻译：${extraction.languages.en.missingPages.map((no) => `第 ${no} 页`).join('、')}`)
    : variant === 'bilingual'
      ? (extraction.languages.bilingual.available ? '' : `以下页面缺少可用英文翻译：${extraction.languages.bilingual.missingPages.map((no) => `第 ${no} 页`).join('、')}`)
      : (extraction.languages.zh.available ? '' : '存在缺少中文旁白文本的页面')
  const consentOk = mode === 'local_page_motion' || allowRemoteAssets
  const canRender = approved && modeAvailable && variantAvailable && consentOk && missingPages.length === 0 && !rendering

  const renderMotion = async () => {
    if (renderingRef.current) return
    if (!approved) {
      setActionError('请先确认页图、角色参考、双语文本与配音方案，再开始渲染动画故事')
      return
    }
    if (missingPages.length > 0) {
      setActionError('存在缺少可用页图的页面，请先回到童话书工坊补全插图后再渲染')
      return
    }
    if (!variantAvailable) {
      setActionError(variantReason || '当前选择的语言版本不可用')
      return
    }
    if (!modeAvailable) {
      setActionError(modeReason || '当前选择的渲染模式不可用')
      return
    }
    if (mode === 'muse_image_to_video' && !allowRemoteAssets) {
      setActionError('Muse 图生视频模式需要明确同意将页图发送到远程模型服务，私有参考图与配音不会外发')
      return
    }
    renderingRef.current = true
    setRendering(true)
    setActionError(null)
    setActionNotice(null)
    const payload = {
      projectId,
      mode,
      variant,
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
      const result = await renderOpenMontageStorybookMotion(projectId, {
        clientRequestId: requestRef.current.id,
        mode: payload.mode,
        variant: payload.variant,
        approvePlan: true,
        allowRemoteAssets: payload.allowRemoteAssets,
        maxRetries: payload.maxRetries,
        retryFailedOnly: payload.retryFailedOnly,
      })
      requestRef.current = null
      onMotionChange(result.motion)
      if (result.motion.status === 'succeeded') {
        setActionNotice(`动画故事（${VARIANT_LABELS[result.motion.variant] ?? result.motion.variant}）已生成，可在下方预览与下载。`)
      } else {
        const retryHint = result.motion.failedPages > 0 ? '，可勾选「仅重试失败页面」复用已通过的页面' : ''
        setActionNotice(`渲染结果为「${MOTION_STATUS_LABELS[result.motion.status] ?? result.motion.status}」：${result.motion.succeededPages} 页通过，${result.motion.failedPages} 页失败${retryHint}。`)
      }
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染动画故事失败，请稍后重试')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  return (
    <div className="pa-simport__content">
      <div className="pa-simport__overview">
        <div>
          <h3>{extraction.bookTitle || snapshot.title}</h3>
          <p className="pa-simport__sub">{extraction.bookSummary || '（无简介）'}</p>
          <p className="pa-simport__sub">
            主角：{extraction.protagonistName} · 适龄：{extraction.ageBand || '未设置'} · 画幅 {extraction.aspectRatio} · 预计 {extraction.estimatedDurationSec} 秒
          </p>
        </div>
        <dl className="pa-simport__facts">
          <div><dt>来源项目 ID</dt><dd className="pa-simport__mono">{extraction.sourceProjectId}</dd></div>
          <div><dt>导入版本</dt><dd>v{detail.importVersion}（r{snapshot.sourceRevision}）</dd></div>
          <div><dt>快照哈希</dt><dd className="pa-simport__mono" title={snapshot.snapshotHash}>{shortHash(snapshot.snapshotHash)}</dd></div>
          <div><dt>许可状态</dt><dd>{licenseText(detail)}</dd></div>
          <div><dt>页面 / 角色</dt><dd>{extraction.pageCount} 页 · {extraction.characterCount} 个角色</dd></div>
          <div><dt>双语状态</dt><dd>中文 {extraction.languages.zh.available ? '可用' : '不可用'} · 英文 {extraction.languages.en.available ? '可用' : `缺 ${extraction.languages.en.missingPages.length} 页`}</dd></div>
          <div><dt>已有配音</dt><dd>中文 {extraction.audioSummary.existingZhPages} 页 · 英文 {extraction.audioSummary.existingEnPages} 页</dd></div>
          <div><dt>私有素材策略</dt><dd>{extraction.privateMaterial.policy === 'local_only_by_default' ? '默认仅本地使用' : extraction.privateMaterial.policy}</dd></div>
          <div><dt>提取版本</dt><dd>{extraction.version}</dd></div>
        </dl>
      </div>

      <div className="pa-simport__warnings" role="status">
        <strong>私有素材保护</strong>
        <p className="pa-simport__sub">
          页图 {extraction.privateMaterial.pageImages} 张、角色参考图 {extraction.privateMaterial.referenceImages} 张、配音 {extraction.privateMaterial.audioAssets} 条均为私有素材。
          本地页图动画全程不发起网络调用；只有选择 Muse 图生视频并明确授权后才会把页图发送到远程服务，角色参考图与私有配音永不外发。
        </p>
      </div>

      {extraction.warnings.length > 0 && (
        <div className="pa-simport__warnings" role="status">
          <strong>导入提醒（{extraction.warnings.length}）</strong>
          <ul>
            {extraction.warnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="pa-simport__section" aria-labelledby="pa-simport-characters-title">
        <h3 id="pa-simport-characters-title">角色参考（{extraction.characters.length} 个 · 私有，不外发）</h3>
        {extraction.characters.length === 0 ? (
          <p className="pa-simport__sub">未提取到角色设定，动画故事将沿用各页插图中的角色形象。</p>
        ) : (
          <ul className="pa-simport__cards">
            {extraction.characters.map((character) => (
              <li key={character.id} className="pa-simport__card">
                <div className="pa-simport__card-head">
                  <strong>{character.name}</strong>
                  <span className="pa-simport__badge" data-state={character.referenceState}>
                    {REFERENCE_STATE_LABELS[character.referenceState] ?? character.referenceState}
                  </span>
                </div>
                <p className="pa-simport__meta-line">ID：{character.id}</p>
                {character.description && <p>{character.description}</p>}
                <p className="pa-simport__meta-line">
                  参考图：{character.referenceRef ?? '未配置'}（仅保留在工作台本地，不随远端渲染外发）
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="pa-simport__section" aria-labelledby="pa-simport-style-title">
        <h3 id="pa-simport-style-title">画风与连续性快照</h3>
        <dl className="pa-simport__meta">
          <div><dt>画风</dt><dd>{extraction.style.style || '未声明'}</dd></div>
          <div><dt>色彩</dt><dd>{extraction.style.palette || '未声明'}</dd></div>
          <div><dt>连续性规则</dt><dd>{extraction.style.continuityRules || '未声明'}</dd></div>
        </dl>
      </section>

      <section className="pa-simport__section" aria-labelledby="pa-simport-pages-title">
        <h3 id="pa-simport-pages-title">页面、双语与配音（{extraction.pages.length} 页）</h3>
        <ul className="pa-simport__shots">
          {extraction.pages.map((page) => (
            <li key={page.id} className="pa-simport__shot">
              <div className="pa-simport__row-head">
                <strong>{page.pageNo === 0 ? '封面' : `第 ${page.pageNo} 页`} · {page.title || '未命名'}</strong>
                <span className="pa-simport__badge" data-state={page.imageState}>{IMAGE_STATE_LABELS[page.imageState] ?? page.imageState}</span>
                <span>{page.durationSec} 秒</span>
                {page.characterNames.length > 0 && <span>角色：{page.characterNames.join('、')}</span>}
              </div>
              <p className="pa-simport__sub">正文：{page.text || '（无正文）'}</p>
              {page.visualBrief && <p className="pa-simport__shot-scene">画面简述（私有）：{page.visualBrief}</p>}
              <p className="pa-simport__meta-line">
                页图：{page.imageRef}{page.mimeType ? `（${page.mimeType}）` : ''} · 私有素材
              </p>
              <p className="pa-simport__meta-line">
                英文翻译：{TRANSLATION_STATE_LABELS[page.translation.state] ?? page.translation.state}
                {page.translation.state === 'available' && (page.translation.title || page.translation.text)
                  ? ` · ${page.translation.title}${page.translation.title && page.translation.text ? '：' : ''}${page.translation.text}`
                  : ''}
              </p>
              <p className="pa-simport__meta-line">
                中文配音：{page.audio.zh ? (AUDIO_STATE_LABELS[page.audio.zh.state] ?? page.audio.zh.state) : '未配置'} ·
                英文配音：{page.audio.en ? (AUDIO_STATE_LABELS[page.audio.en.state] ?? page.audio.en.state) : '未配置'}
                （已有可用配音将优先复用，缺失时使用本机语音合成）
              </p>
              <p className="pa-simport__meta-line">
                运镜：缩放 {page.motion.zoomFrom}→{page.motion.zoomTo} · 平移 ({page.motion.panFromX}, {page.motion.panFromY})→({page.motion.panToX}, {page.motion.panToY})
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="pa-simport__section pa-simport__motion" aria-labelledby="pa-simport-motion-title">
        <div className="pa-simport__motion-head">
          <h3 id="pa-simport-motion-title">动画故事渲染</h3>
          {motion && <MotionSummaryBadge motion={motion} />}
        </div>
        {missingPages.length > 0 && (
          <p className="pa-simport__error" role="alert">
            以下页面缺少可用页图，需先回到童话书工坊补全后再渲染：{missingPages.map((page) => (page.pageNo === 0 ? '封面' : `第 ${page.pageNo} 页`)).join('、')}
          </p>
        )}

        <fieldset className="pa-simport__modes">
          <legend>语言版本（不同版本独立输出，不覆盖原作品与其他版本）</legend>
          {(['zh-CN', 'en-US', 'bilingual'] as const).map((value) => {
            const available = value === 'zh-CN' ? extraction.languages.zh.available : value === 'en-US' ? extraction.languages.en.available : extraction.languages.bilingual.available
            const reason = value === 'zh-CN'
              ? (extraction.languages.zh.available ? '' : '存在缺少中文旁白文本的页面')
              : value === 'en-US'
                ? (extraction.languages.en.available ? '' : `以下页面缺少可用英文翻译：${extraction.languages.en.missingPages.map((no) => `第 ${no} 页`).join('、')}`)
                : (extraction.languages.bilingual.available ? '' : `以下页面缺少可用英文翻译：${extraction.languages.bilingual.missingPages.map((no) => `第 ${no} 页`).join('、')}`)
            return (
              <label key={value} className="pa-simport__option" data-disabled={!available}>
                <input
                  type="radio"
                  name={`storybook-motion-variant-${projectId}`}
                  value={value}
                  checked={variant === value}
                  disabled={!available || rendering}
                  onChange={() => { setVariant(value); setActionError(null); setActionNotice(null) }}
                />
                <span>
                  <strong>{VARIANT_LABELS[value]}</strong>
                  <small>
                    {available
                      ? value === 'zh-CN'
                        ? '使用中文标题与正文旁白，叠加中文字幕。'
                        : value === 'en-US'
                          ? '使用英文译文标题与正文旁白，叠加英文字幕。'
                          : '中文与英文旁白、字幕依次呈现。'
                      : `当前不可用：${reason}。`}
                  </small>
                </span>
              </label>
            )
          })}
        </fieldset>

        <fieldset className="pa-simport__modes">
          <legend>渲染方式</legend>
          <label className="pa-simport__option" data-disabled={!motionOptions.localMotionAvailable}>
            <input
              type="radio"
              name={`storybook-motion-mode-${projectId}`}
              value="local_page_motion"
              checked={mode === 'local_page_motion'}
              disabled={!motionOptions.localMotionAvailable}
              onChange={() => { setMode('local_page_motion'); setActionError(null); setActionNotice(null) }}
            />
            <span>
              <strong>本地页图动画（默认，免费）</strong>
              <small>
                使用真实页图做缩放平移镜头，叠加旁白（优先复用已有配音，否则本机语音合成）与字幕，全程本地出片。
                {!motionOptions.localMotionAvailable && motionOptions.localMotionReason ? ` 当前不可用：${motionOptions.localMotionReason}。` : ''}
              </small>
            </span>
          </label>
          <label className="pa-simport__option" data-disabled={!motionOptions.museAvailable}>
            <input
              type="radio"
              name={`storybook-motion-mode-${projectId}`}
              value="muse_image_to_video"
              checked={mode === 'muse_image_to_video'}
              disabled={!motionOptions.museAvailable}
              onChange={() => { setMode('muse_image_to_video'); setActionError(null); setActionNotice(null) }}
            />
            <span>
              <strong>已配置 Muse 图生视频（可能产生付费调用）</strong>
              <small>
                {motionOptions.museAvailable
                  ? '每页只把页图与故事提示发送到已配置的 Muse 视频服务，完成后叠加本地旁白与字幕；需明确授权，私有参考图与配音不会外发。'
                  : `当前不可用：${motionOptions.museReason || '未配置 Muse 视频服务'}。`}
              </small>
            </span>
          </label>
        </fieldset>

        <label className="pa-simport__check">
          <input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} />
          <span>我已确认以上页图、角色参考、双语文本与配音方案，同意按当前方案渲染动画故事。</span>
        </label>

        {mode === 'muse_image_to_video' && (
          <label className="pa-simport__check">
            <input
              type="checkbox"
              checked={allowRemoteAssets}
              onChange={(event) => setAllowRemoteAssets(event.target.checked)}
            />
            <span>我明确同意将各页页图与故事提示发送到已配置的远程 Muse 视频服务，并知悉可能产生付费调用；私有角色参考图与配音不会被发送。</span>
          </label>
        )}

        <div className="pa-simport__controls">
          <label className="pa-simport__field">
            <span>单页最大重试次数</span>
            <select value={maxRetries} onChange={(event) => setMaxRetries(Number(event.target.value))} disabled={rendering}>
              {[0, 1, 2, 3].map((value) => (
                <option key={value} value={value}>{value} 次{value === 0 ? '（不重试）' : `（最多尝试 ${value + 1} 次）`}</option>
              ))}
            </select>
          </label>
          <label className="pa-simport__check pa-simport__check--inline" data-disabled={!hasRetryableFailure}>
            <input
              type="checkbox"
              checked={retryFailedOnly && hasRetryableFailure}
              disabled={!hasRetryableFailure || rendering}
              onChange={(event) => setRetryFailedOnly(event.target.checked)}
            />
            <span>仅重试失败页面（复用已通过页面）{hasRetryableFailure ? `：当前 ${failedPages.length} 页失败` : '：当前无失败页面'}</span>
          </label>
          <button
            type="button"
            className="pa-simport__render-btn"
            data-testid="storybook-motion-render"
            disabled={!canRender}
            onClick={() => void renderMotion()}
          >
            {rendering ? <CircleNotch aria-hidden="true" size={17} className="pa-simport__spin" /> : <Play aria-hidden="true" size={17} weight="fill" />}
            {rendering
              ? '正在渲染动画故事…'
              : retryFailedOnly && hasRetryableFailure
                ? '重试失败页面并合成成片'
                : '开始渲染动画故事'}
          </button>
        </div>
        {!approved && <p className="pa-simport__sub">需先勾选上方方案确认，渲染按钮才会启用。</p>}
        {!variantAvailable && <p className="pa-simport__sub">{variantReason}，请选择其他语言版本。</p>}
        {mode === 'muse_image_to_video' && motionOptions.museAvailable && !allowRemoteAssets && (
          <p className="pa-simport__sub">需勾选远程页图外发与付费调用同意后，图生视频渲染按钮才会启用。</p>
        )}
        {actionError && (
          <div className="pa-simport__alert" role="alert" data-tone="danger" data-testid="storybook-motion-error">
            <WarningCircle aria-hidden="true" size={18} />
            <span>{actionError}</span>
          </div>
        )}
        {actionNotice && (
          <div className="pa-simport__alert" role="status" data-testid="storybook-motion-notice">
            <CheckCircle aria-hidden="true" size={18} />
            <span>{actionNotice}</span>
          </div>
        )}

        {motion && (
          <div className="pa-simport__motion-state" data-testid="storybook-motion-state">
            <div className="pa-simport__row-head">
              <strong>当前状态：{MOTION_STATUS_LABELS[motion.status] ?? motion.status}</strong>
              <span>版本：{VARIANT_LABELS[motion.variant] ?? motion.variant}</span>
              <span>模式：{motion.mode === 'local_page_motion' ? '本地页图动画' : 'Muse 图生视频'}</span>
              <span>通过 {motion.succeededPages} / {motion.pages.length} 页</span>
              <span>失败 {motion.failedPages}</span>
              <span>方案哈希 {shortHash(motion.planHash)}</span>
              <span>更新 {formatLocalTime(motion.updatedAt)}</span>
            </div>
            {motion.warnings.length > 0 && (
              <ul className="pa-simport__warnings-list">
                {motion.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}
              </ul>
            )}
            <ul className="pa-simport__motion-shots">
              {motion.pages.map((pageState) => (
                <li key={pageState.pageId} className="pa-simport__motion-shot">
                  <div className="pa-simport__row-head">
                    <strong>{pageState.pageNo === 0 ? '封面' : `第 ${pageState.pageNo} 页`}</strong>
                    <span className="pa-simport__badge" data-state={pageState.status}>{PAGE_STATUS_LABELS[pageState.status] ?? pageState.status}</span>
                    <span>{pageState.subtitleLines} 行字幕</span>
                    <span>{NARRATION_SOURCE_LABELS[pageState.narrationSource] ?? pageState.narrationSource}</span>
                    {pageState.durationSec !== null && <span>{pageState.durationSec} 秒</span>}
                    {pageState.provider && <span>提供方：{pageState.provider}</span>}
                    <span>尝试 {pageState.attempts.length} 次</span>
                  </div>
                  {pageState.attempts.length > 0 && (
                    <details className="pa-simport__attempts">
                      <summary>查看尝试记录</summary>
                      <ul>
                        {pageState.attempts.map((attempt) => (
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
          <div className="pa-simport__output" data-testid="storybook-motion-output">
            <div className="pa-simport__row-head">
              <strong><FilmSlate aria-hidden="true" size={16} />成片预览 · {motion.output.fileName}</strong>
              <span>{motion.output.width}×{motion.output.height} · {motion.output.durationSeconds} 秒 · {motion.output.fps} fps</span>
              <span>{motion.output.videoCodec} / {motion.output.audioCodec}{motion.output.hasAudio ? '' : '（无音轨）'}</span>
              <span>{formatBytes(motion.output.sizeBytes)} · {motion.output.pageCount} 页 · {VARIANT_LABELS[motion.output.variant] ?? motion.output.variant}</span>
            </div>
            <video
              key={motion.output.sha256}
              className="pa-simport__video"
              controls
              preload="metadata"
              playsInline
              src={openMontageStorybookMotionMediaUrl(projectId, false, motion.output.sha256)}
            />
            <div className="pa-simport__output-actions">
              <a
                className="pa-simport__download"
                href={openMontageStorybookMotionMediaUrl(projectId, true, motion.output.sha256)}
                download
              >
                <DownloadSimple aria-hidden="true" size={15} />下载 MP4 成片
              </a>
              <span className="pa-simport__meta-line pa-simport__mono" title={motion.output.sha256}>SHA-256：{shortHash(motion.output.sha256)}</span>
            </div>
          </div>
        )}
      </section>

      <footer className="pa-simport__footer">
        <CheckCircle aria-hidden="true" size={15} weight="fill" />
        <span>
          {detail.paidCalls === false && extraction.paidCalls === false
            ? '本次导入未调用付费 API（paidCalls: false）；仅读取现有童话书页图、双语文本与配音并生成视频草稿，不修改原童话书，也不会自动触发渲染。渲染前需确认方案，本地页图动画全程不发起网络调用。'
            : '导入记录包含付费调用标记，请检查来源状态。'}
        </span>
      </footer>
    </div>
  )
}

export function StorybookImportReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isStorybookImport = snapshot.project.sourceType === 'storybook'
  const [detail, setDetail] = useState<OpenMontageStorybookImportDetail | null>(null)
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
      const data = await getOpenMontageStorybookImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取童话书动画故事提取记录失败')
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
    if (!isStorybookImport) return
    void load()
    return () => { seq.current += 1 }
  }, [isStorybookImport, projectId, load])

  if (!isStorybookImport) return null

  const handleMotionChange = (motion: OpenMontageStorybookMotionState) => {
    setDetail((current) => (current ? { ...current, motion } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-simport" aria-labelledby="pa-vstudio-storybook-import-title" data-testid="storybook-import-review">
      <header className="pa-simport__head">
        <div>
          <span className="pa-vstudio__eyebrow">STORYBOOK MOTION IMPORT</span>
          <h2 id="pa-vstudio-storybook-import-title">动画故事提取与渲染</h2>
          <p className="pa-simport__hint">
            读取专属童话书工坊的页图、角色参考、双语文本与现有配音，生成视频草稿；导入本身不扣费，渲染前需逐次确认方案，私有素材默认仅本地使用。
          </p>
        </div>
        <span className="pa-simport__paid" data-tone="success" data-testid="storybook-import-paid">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />导入零付费
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-simport__status" role="status" aria-live="polite">
          正在读取童话书动画故事提取记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取童话书提取记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-simport__hint" data-testid="storybook-import-missing">
          该项目虽然来自童话书来源快照，但没有通过「生成动画故事」导入页图、双语与配音记录。
        </p>
      )}

      {detail && (
        <StorybookImportReviewContent
          detail={detail}
          projectId={projectId}
          onMotionChange={handleMotionChange}
        />
      )}
    </section>
  )
}
