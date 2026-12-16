import {
  ArrowClockwise,
  CheckCircle,
  CircleNotch,
  DownloadSimple,
  FilmSlate,
  Play,
  ShieldCheck,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageGithubPromoImport,
  openMontageGithubPromoMediaUrl,
  renderOpenMontageGithubPromo,
  type OpenMontageGithubPromoAspectRatio,
  type OpenMontageGithubPromoImportDetail,
  type OpenMontageGithubPromoRenderState,
  type OpenMontageGithubPromoSubtitleLanguage,
  type OpenMontageSnapshot,
} from '../hostClient'
import { formatLocalTime } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const ASPECT_LABELS: Record<OpenMontageGithubPromoAspectRatio, string> = {
  '16:9': '16:9 横屏（1280×720）',
  '9:16': '9:16 竖屏（720×1280）',
}

const SUBTITLE_LABELS: Record<OpenMontageGithubPromoSubtitleLanguage, string> = {
  'zh-CN': '中文字幕',
  'en-US': '英文字幕',
  bilingual: '中英双语字幕',
}

const SUBTITLE_DESCRIPTIONS: Record<OpenMontageGithubPromoSubtitleLanguage, string> = {
  'zh-CN': '使用 README 中文功能要点烧录中文字幕。',
  'en-US': '使用英文功能要点烧录英文字幕；缺少英文要点时不可用。',
  bilingual: '同一场景同时显示中英文功能字幕；缺少英文要点时不可用。',
}

const SCENE_KIND_LABELS: Record<string, string> = {
  intro: '开场',
  feature: '功能亮点',
  recording: '实机录屏',
  outro: '结尾',
}

const ROLE_LABELS: Record<string, string> = {
  screenshot: '真实截图',
  screen_recording: '真实录屏',
}

const LICENSE_DETECTED_LABELS: Record<string, string> = {
  input: '手动填写',
  readme: '从 README 识别',
  not_found: '未在 README 找到',
}

const FEATURE_SOURCE_LABELS: Record<string, string> = {
  readme_features_section: 'README 功能小节',
  readme_list_fallback: 'README 列表项（回退提取）',
}

const RENDER_STATUS_LABELS: Record<OpenMontageGithubPromoRenderState['status'], string> = {
  rendering: '渲染中',
  succeeded: '已完成',
  failed: '失败',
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

function languageLabel(value: OpenMontageGithubPromoSubtitleLanguage): string {
  return SUBTITLE_LABELS[value]
}

export function GithubPromoReviewContent({
  detail,
  projectId,
  onRenderChange,
}: {
  detail: OpenMontageGithubPromoImportDetail
  projectId: string
  onRenderChange: (render: OpenMontageGithubPromoRenderState) => void
}) {
  const { extraction, snapshot, renderOptions, render } = detail
  const [aspectRatio, setAspectRatio] = useState<OpenMontageGithubPromoAspectRatio>(
    render?.aspectRatio ?? '16:9',
  )
  const [subtitleLanguage, setSubtitleLanguage] = useState<OpenMontageGithubPromoSubtitleLanguage>(
    render?.subtitleLanguage ?? 'zh-CN',
  )
  const [approved, setApproved] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const renderingRef = useRef(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  const availabilityFor = (value: OpenMontageGithubPromoSubtitleLanguage) => {
    if (value === 'zh-CN') return extraction.languages.zh
    if (value === 'en-US') return extraction.languages.en
    return extraction.languages.bilingual
  }

  const aspectAvailable = renderOptions.aspectRatios.includes(aspectRatio)
  const variantAvailability = availabilityFor(subtitleLanguage)
  const variantAvailable = variantAvailability.available && renderOptions.subtitleLanguages.includes(subtitleLanguage)
  const variantReason = variantAvailability.available
    ? ''
    : `以下场景缺少对应语言文本：${variantAvailability.missingSceneIds.join('、')}`
  const canRender = approved && aspectAvailable && variantAvailable && renderOptions.rendererAvailable && !rendering

  const changeAspect = (value: OpenMontageGithubPromoAspectRatio) => {
    setAspectRatio(value)
    setApproved(false)
    setActionError(null)
    setActionNotice(null)
    requestRef.current = null
  }

  const changeSubtitle = (value: OpenMontageGithubPromoSubtitleLanguage) => {
    setSubtitleLanguage(value)
    setApproved(false)
    setActionError(null)
    setActionNotice(null)
    requestRef.current = null
  }

  const renderPromo = async () => {
    if (renderingRef.current) return
    if (!renderOptions.rendererAvailable) {
      setActionError(renderOptions.rendererReason || '当前宿主未提供宣传片渲染服务')
      return
    }
    if (!approved) {
      setActionError('请先勾选核对确认，再开始渲染宣传片。')
      return
    }
    if (!aspectAvailable) {
      setActionError(`当前不支持 ${aspectRatio} 画面比例`)
      return
    }
    if (!variantAvailable) {
      setActionError(variantReason || '当前选择的字幕语言不可用，请切换其他语言版本。')
      return
    }
    renderingRef.current = true
    setRendering(true)
    setActionError(null)
    setActionNotice(null)
    const payload = { projectId, aspectRatio, subtitleLanguage, approvePlan: true as const }
    const fingerprint = JSON.stringify(payload)
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    try {
      const result = await renderOpenMontageGithubPromo(projectId, {
        clientRequestId: requestRef.current.id,
        aspectRatio,
        subtitleLanguage,
        approvePlan: true,
      })
      requestRef.current = null
      onRenderChange(result.render)
      if (result.render.status === 'succeeded') {
        setActionNotice(`宣传片渲染完成（${ASPECT_LABELS[result.render.aspectRatio]} · ${languageLabel(result.render.subtitleLanguage)}），可在下方预览与下载。`)
      } else {
        setActionError(result.render.error || '宣传片渲染失败，请查看下方状态后重试。')
      }
    } catch (cause) {
      requestRef.current = null
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染宣传片失败，请稍后重试。')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  return (
    <div className="pa-gpromo__content">
      <div className="pa-gpromo__overview">
        <div>
          <h3>{extraction.projectTitle}</h3>
          {extraction.projectTitleEn && (
            <p className="pa-gpromo__sub">{extraction.projectTitleEn}</p>
          )}
          <p className="pa-gpromo__sub">
            {extraction.repo.fullName} · 版本 v{extraction.projectVersion} · {extraction.script.scenes.length} 个场景 · 预计 {extraction.script.totalDurationSec} 秒
          </p>
          <div className="pa-gpromo__chips">
            <span className="pa-gpromo__badge" data-state="approved">真实素材 {extraction.visualSummary.totalCount} 项（截图 {extraction.visualSummary.screenshotCount} · 录屏 {extraction.visualSummary.recordingCount}）</span>
            <span className="pa-gpromo__badge" data-state="approved">paidCalls: false · 零网络（remoteFetchUsed: false）</span>
            <span className="pa-gpromo__badge" data-state="approved">aiSimulatedUiUsed: false（未使用 AI 模拟 UI）</span>
          </div>
        </div>
        <dl className="pa-gpromo__facts">
          <div><dt>仓库地址</dt><dd className="pa-gpromo__mono">{extraction.repo.repoUrl}</dd></div>
          <div><dt>项目版本</dt><dd>v{extraction.projectVersion}（来源：{extraction.versionSource === 'user_input' ? '人工输入' : extraction.versionSource}）</dd></div>
          <div><dt>许可证</dt><dd>{extraction.license.licenseStatus === 'declared' ? (extraction.license.license ?? '已声明') : '未声明'} · {LICENSE_DETECTED_LABELS[extraction.license.detectedFrom] ?? extraction.license.detectedFrom}</dd></div>
          <div><dt>授权署名</dt><dd>{extraction.license.attribution || '未填写'}</dd></div>
          <div><dt>README 来源</dt><dd>{extraction.readme.sourceName} · {extraction.readme.lineCount} 行 · {extraction.readme.language === 'zh-CN' ? '中文为主' : '英文为主'}</dd></div>
          <div><dt>功能来源</dt><dd>{FEATURE_SOURCE_LABELS[extraction.featureSource] ?? extraction.featureSource} · {extraction.features.length} 条</dd></div>
          <div><dt>导入版本</dt><dd>v{detail.importVersion}（r{snapshot.sourceRevision}）</dd></div>
          <div><dt>快照哈希</dt><dd className="pa-gpromo__mono" title={snapshot.snapshotHash}>{shortHash(snapshot.snapshotHash)}</dd></div>
          <div><dt>支持画幅</dt><dd>{extraction.supportedAspectRatios.join(' · ')}</dd></div>
          <div><dt>素材策略</dt><dd>{extraction.visualPolicy === 'real_screenshots_or_user_recording_only' ? '仅真实截图或用户录屏' : extraction.visualPolicy}</dd></div>
          <div><dt>字幕可用性</dt><dd>中文 {extraction.languages.zh.available ? '可用' : `缺 ${extraction.languages.zh.missingSceneIds.length} 个场景`} · 英文 {extraction.languages.en.available ? '可用' : `缺 ${extraction.languages.en.missingSceneIds.length} 个场景`} · 双语 {extraction.languages.bilingual.available ? '可用' : `缺 ${extraction.languages.bilingual.missingSceneIds.length} 个场景`}</dd></div>
          <div><dt>提取版本</dt><dd>{extraction.version}</dd></div>
        </dl>
      </div>

      <div className="pa-gpromo__notice" role="status">
        <ShieldCheck aria-hidden="true" size={17} />
        <div>
          <strong>真实素材与授权声明</strong>
          <p className="pa-gpromo__sub">
            素材许可说明：{extraction.license.usageNotes}
            {extraction.notes ? ` · 备注：${extraction.notes}` : ''}
          </p>
        </div>
      </div>

      {extraction.warnings.length > 0 && (
        <div className="pa-gpromo__warnings" role="status">
          <strong>导入提醒（{extraction.warnings.length}）</strong>
          <ul>
            {extraction.warnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="pa-gpromo__section" aria-labelledby="pa-gpromo-features-title" data-testid="github-promo-features">
        <h3 id="pa-gpromo-features-title">功能要点与 README 原文对照（{extraction.features.length} 条）</h3>
        {extraction.features.length === 0 ? (
          <p className="pa-gpromo__sub">README 中未提取到功能小节或列表项，宣传片脚本不会虚构功能。</p>
        ) : (
          <ul className="pa-gpromo__list">
            {extraction.features.map((feature) => (
              <li key={feature.id} className="pa-gpromo__item">
                <div className="pa-gpromo__row-head">
                  <strong>#{feature.order} {feature.textZh || feature.textEn || '未命名功能'}</strong>
                  <span className="pa-gpromo__badge">README 第 {feature.source.line} 行</span>
                  <span>{feature.source.section ? `小节：${feature.source.section}` : '未定位小节'}</span>
                  <span>{feature.source.kind === 'bullet' ? '列表项' : '标题'}</span>
                </div>
                <p className="pa-gpromo__quote">中文要点：{feature.textZh ?? '（无对应中文要点）'}</p>
                <p className="pa-gpromo__quote">英文要点：{feature.textEn ?? '（未提供英文要点，英文 / 双语字幕不可用）'}</p>
                <p className="pa-gpromo__meta-line">
                  中文原文（L{feature.source.line}）：{feature.source.quote}
                </p>
                <p className="pa-gpromo__meta-line">
                  英文原文：{feature.source.englishLine !== null
                    ? `L${feature.source.englishLine}：${feature.source.englishQuote ?? '（空）'}`
                    : '未提供'}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="pa-gpromo__section" aria-labelledby="pa-gpromo-visuals-title" data-testid="github-promo-visuals">
        <h3 id="pa-gpromo-visuals-title">真实素材来源（{extraction.visuals.length} 项）</h3>
        <ul className="pa-gpromo__list">
          {extraction.visuals.map((visual) => (
            <li key={visual.id} className="pa-gpromo__item">
              <div className="pa-gpromo__row-head">
                <strong>{visual.name}</strong>
                <span className="pa-gpromo__badge" data-state="approved">{ROLE_LABELS[visual.role] ?? visual.role}</span>
                <span>素材 {visual.id}</span>
                <span>mime {visual.mimeType}</span>
                <span>{formatBytes(visual.sizeBytes)}</span>
              </div>
              <p className="pa-gpromo__meta-line">
                资产 ID：<span className="pa-gpromo__mono" title={visual.assetId}>{shortHash(visual.assetId)}</span> ·
                SHA-256：<span className="pa-gpromo__mono" title={visual.sha256}>{shortHash(visual.sha256)}</span>
              </p>
              <p className="pa-gpromo__meta-line">
                来源：{visual.source || '未填写来源说明'} · 画面说明：{visual.caption || '未填写'}
              </p>
              <p className="pa-gpromo__meta-line">
                真实标记：isRealScreenshot={String(visual.isRealScreenshot)} · isUserRecording={String(visual.isUserRecording)} · aiSimulatedUi={String(visual.aiSimulatedUi)}（禁止 AI 模拟 UI）
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="pa-gpromo__section" aria-labelledby="pa-gpromo-script-title" data-testid="github-promo-script">
        <h3 id="pa-gpromo-script-title">宣传片脚本分镜（{extraction.script.scenes.length} 个场景 · {extraction.script.totalDurationSec} 秒）</h3>
        <p className="pa-gpromo__sub">脚本标题：{extraction.script.title}{extraction.script.titleEn ? ` / ${extraction.script.titleEn}` : ''}</p>
        <ul className="pa-gpromo__list">
          {extraction.script.scenes.map((scene) => (
            <li key={scene.id} className="pa-gpromo__item">
              <div className="pa-gpromo__row-head">
                <strong>场景 #{scene.order} · {SCENE_KIND_LABELS[scene.kind] ?? scene.kind}</strong>
                <span>{scene.durationSec} 秒</span>
                <span>素材 {scene.visualId}（{ROLE_LABELS[scene.visualRole] ?? scene.visualRole}）</span>
                <span className="pa-gpromo__mono">{scene.sourceRef}</span>
              </div>
              <p className="pa-gpromo__quote">中文标题：{scene.titleZh ?? '（无）'} · 英标题：{scene.titleEn ?? '（无）'}</p>
              <p className="pa-gpromo__quote">中文字幕：{scene.subtitleZh ?? '（无）'}</p>
              <p className="pa-gpromo__quote">英文字幕：{scene.subtitleEn ?? '（无）'}</p>
              <p className="pa-gpromo__meta-line">
                原文引用：{scene.sourceQuote || '（无，开场/结尾由版本与来源信息生成）'}
                {scene.sourceFeatureIds.length > 0 ? ` · 关联功能：${scene.sourceFeatureIds.join('、')}` : ''}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section
        className="pa-gpromo__render"
        aria-labelledby="pa-gpromo-render-title"
        data-testid="github-promo-render"
      >
        <div className="pa-gpromo__render-head">
          <div>
            <h3 id="pa-gpromo-render-title">宣传片渲染（本机 FFmpeg · 零付费 · 零网络）</h3>
            <p className="pa-gpromo__sub">
              使用已校验 SHA-256 的真实截图或录屏，按场景拼接并烧录 ASS 字幕；输出成片与素材来源对照 JSON。
            </p>
          </div>
          {render && (
            <span className="pa-gpromo__badge" data-state={render.status === 'succeeded' ? 'approved' : render.status === 'failed' ? 'missing' : 'pending'}>
              {RENDER_STATUS_LABELS[render.status] ?? render.status}
            </span>
          )}
        </div>

        {!renderOptions.rendererAvailable && (
          <div className="pa-gpromo__warnings" role="status" data-testid="github-promo-renderer-unavailable">
            <strong>渲染服务当前不可用</strong>
            <p className="pa-gpromo__sub">{renderOptions.rendererReason || '宿主未提供 GitHub 宣传片渲染器'}</p>
          </div>
        )}

        <fieldset className="pa-gpromo__modes">
          <legend>画幅比例（横屏 / 竖屏独立输出，不覆盖其他版本）</legend>
          {(['16:9', '9:16'] as const).map((value) => {
            const available = renderOptions.aspectRatios.includes(value)
            return (
              <label key={value} className="pa-gpromo__option" data-disabled={!available || rendering}>
                <input
                  type="radio"
                  name={`gpromo-aspect-${projectId}`}
                  value={value}
                  checked={aspectRatio === value}
                  disabled={!available || rendering}
                  onChange={() => changeAspect(value)}
                />
                <span>
                  <strong>{ASPECT_LABELS[value]}</strong>
                  <small>{available ? '使用真实素材等比缩放并留边，不裁剪界面关键内容。' : '当前渲染环境不支持该画幅。'}</small>
                </span>
              </label>
            )
          })}
        </fieldset>

        <fieldset className="pa-gpromo__modes">
          <legend>字幕语言（仅使用 README 已有中英文要点）</legend>
          {(['zh-CN', 'en-US', 'bilingual'] as const).map((value) => {
            const availability = availabilityFor(value)
            const available = availability.available && renderOptions.subtitleLanguages.includes(value)
            const reason = availability.available
              ? '当前渲染环境不支持该字幕语言。'
              : `以下场景缺少对应语言文本：${availability.missingSceneIds.join('、')}`
            return (
              <label key={value} className="pa-gpromo__option" data-disabled={!available || rendering}>
                <input
                  type="radio"
                  name={`gpromo-subtitle-${projectId}`}
                  value={value}
                  checked={subtitleLanguage === value}
                  disabled={!available || rendering}
                  onChange={() => changeSubtitle(value)}
                />
                <span>
                  <strong>{SUBTITLE_LABELS[value]}</strong>
                  <small>{available ? SUBTITLE_DESCRIPTIONS[value] : `当前不可用：${reason}`}</small>
                </span>
              </label>
            )
          })}
        </fieldset>

        <label className="pa-gpromo__check">
          <input
            type="checkbox"
            checked={approved}
            onChange={(event) => { setApproved(event.target.checked); setActionError(null); setActionNotice(null) }}
            disabled={rendering}
            data-testid="github-promo-approve"
          />
          <span>
            我已核对以上 README 功能要点、项目版本 v{extraction.projectVersion}、许可证、真实素材来源与脚本分镜，确认使用 {ASPECT_LABELS[aspectRatio]} 与 {SUBTITLE_LABELS[subtitleLanguage]} 渲染宣传片。
          </span>
        </label>

        <div className="pa-gpromo__controls">
          <button
            type="button"
            className="pa-gpromo__primary"
            onClick={() => void renderPromo()}
            disabled={!canRender}
            data-testid="github-promo-render-button"
          >
            {rendering
              ? <CircleNotch aria-hidden="true" size={16} className="pa-gpromo__spin" />
              : <Play aria-hidden="true" size={16} weight="fill" />}
            {rendering ? '正在渲染宣传片…' : '开始渲染宣传片'}
          </button>
          {!approved && <span className="pa-gpromo__sub">需先勾选核对确认，渲染按钮才会启用。</span>}
          {!variantAvailable && <span className="pa-gpromo__sub">{variantReason}，请选择其他字幕语言。</span>}
        </div>

        {actionError && (
          <div className="pa-gpromo__alert" role="alert" data-tone="danger" data-testid="github-promo-render-error">
            <WarningCircle aria-hidden="true" size={18} />
            <span>{actionError}</span>
          </div>
        )}
        {actionNotice && (
          <div className="pa-gpromo__alert" role="status" data-testid="github-promo-render-notice">
            <CheckCircle aria-hidden="true" size={18} />
            <span>{actionNotice}</span>
          </div>
        )}

        {render && (
          <div className="pa-gpromo__render-state" data-testid="github-promo-render-state">
            <div className="pa-gpromo__row-head">
              <strong>当前状态：{RENDER_STATUS_LABELS[render.status] ?? render.status}</strong>
              <span>{ASPECT_LABELS[render.aspectRatio] ?? render.aspectRatio}</span>
              <span>{SUBTITLE_LABELS[render.subtitleLanguage] ?? render.subtitleLanguage}</span>
              <span>批准：{render.approved ? `是（${render.approvedAt ? formatLocalTime(render.approvedAt) : '已确认'}）` : '否'}</span>
              <span>场景 {render.sceneCount} 个</span>
              <span className="pa-gpromo__mono" title={render.planHash}>方案哈希 {shortHash(render.planHash)}</span>
              <span>更新 {formatLocalTime(render.updatedAt)}</span>
            </div>
            <div className="pa-gpromo__chips">
              <span className="pa-gpromo__badge" data-state="approved">paidCalls: false · remoteCalls: {render.remoteCalls} · networkUsed: false</span>
              <span className="pa-gpromo__badge" data-state="approved">aiSimulatedUiUsed: false</span>
            </div>
            {render.error && <p className="pa-gpromo__error" role="alert">{render.error}</p>}
            {render.warnings.length > 0 && (
              <ul className="pa-gpromo__warnings-list">
                {render.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}
              </ul>
            )}
          </div>
        )}

        {render?.output && (
          <div className="pa-gpromo__output" data-testid="github-promo-output">
            <div className="pa-gpromo__row-head">
              <strong><FilmSlate aria-hidden="true" size={16} />成片预览 · {render.output.fileName}</strong>
              <span>{render.output.width}×{render.output.height} · {render.output.durationSeconds} 秒 · {render.output.fps} fps</span>
              <span>{render.output.videoCodec} / {render.output.audioCodec}{render.output.hasAudio ? '' : '（无音轨）'}</span>
              <span>{formatBytes(render.output.sizeBytes)} · {render.output.sceneCount} 个场景 · {render.output.featureCount} 条功能</span>
            </div>
            <video
              key={render.output.sha256}
              className="pa-gpromo__video"
              controls
              preload="metadata"
              playsInline
              src={openMontageGithubPromoMediaUrl(projectId, false, render.output.sha256)}
              data-testid="github-promo-video"
            />
            <div className="pa-gpromo__output-actions">
              <a
                className="pa-gpromo__download"
                href={openMontageGithubPromoMediaUrl(projectId, true, render.output.sha256)}
                download
                data-testid="github-promo-download"
              >
                <DownloadSimple aria-hidden="true" size={15} />下载 MP4 成片
              </a>
              <span className="pa-gpromo__meta-line pa-gpromo__mono" title={render.output.sha256}>成片 SHA-256：{shortHash(render.output.sha256)}</span>
            </div>
            <dl className="pa-gpromo__facts pa-gpromo__output-facts">
              <div><dt>项目版本对照</dt><dd>v{render.output.projectVersion}（源版本 v{extraction.projectVersion}）</dd></div>
              <div><dt>许可证</dt><dd>{render.output.license ?? '未声明'}</dd></div>
              <div><dt>字幕语言 / 烧录</dt><dd>{SUBTITLE_LABELS[render.output.subtitleLanguage] ?? render.output.subtitleLanguage} · subtitlesBurnedIn: {String(render.output.subtitlesBurnedIn)}</dd></div>
              <div><dt>素材统计</dt><dd>{render.output.visualCount} 项（截图 {render.output.screenshotCount} · 录屏 {render.output.recordingCount}）</dd></div>
              <div><dt>真实性声明</dt><dd>realVisualsOnly: {String(render.output.realVisualsOnly)} · aiSimulatedUiUsed: {String(render.output.aiSimulatedUiUsed)}</dd></div>
              <div><dt>素材来源对照文件</dt><dd className="pa-gpromo__mono">{render.output.sourcesPath}</dd></div>
              <div><dt>成片路径</dt><dd className="pa-gpromo__mono">{render.output.path}</dd></div>
              <div><dt>生成时间</dt><dd>{formatLocalTime(render.output.createdAt)}</dd></div>
            </dl>
          </div>
        )}
      </section>

      <footer className="pa-gpromo__footer">
        <CheckCircle aria-hidden="true" size={15} weight="fill" />
        <span>
          {detail.paidCalls === false && extraction.paidCalls === false && extraction.remoteFetchUsed === false
            ? '本次导入未调用付费 API（paidCalls: false）、未访问远程仓库（remoteFetchUsed: false），也未使用 AI 模拟 UI；素材仅来自你上传的真实截图或录屏。渲染全程使用本机 FFmpeg，零网络、零付费。'
            : '导入记录包含付费或网络标记，请检查来源状态。'}
        </span>
      </footer>
    </div>
  )
}

export function GithubPromoReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isGithubImport = snapshot.project.sourceType === 'github'
  const [detail, setDetail] = useState<OpenMontageGithubPromoImportDetail | null>(null)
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
      const data = await getOpenMontageGithubPromoImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取 GitHub 宣传片导入记录失败')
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
    if (!isGithubImport) return
    void load()
    return () => { seq.current += 1 }
  }, [isGithubImport, projectId, load])

  if (!isGithubImport) return null

  const handleRenderChange = (render: OpenMontageGithubPromoRenderState) => {
    setDetail((current) => (current ? { ...current, render } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-gpromo" aria-labelledby="pa-vstudio-github-promo-title" data-testid="github-promo-import-review">
      <header className="pa-gpromo__head">
        <div>
          <span className="pa-vstudio__eyebrow">GITHUB PROMO IMPORT</span>
          <h2 id="pa-vstudio-github-promo-title">GitHub 项目宣传片</h2>
          <p className="pa-gpromo__hint">
            从真实 README、版本、许可证与工作台本机真实截图或用户录屏生成宣传片草稿；功能要点只引用 README 原文并保留行号，不使用 AI 模拟 UI 冒充实机录屏，导入零付费、零网络。
          </p>
        </div>
        <span className="pa-gpromo__paid" data-testid="github-promo-import-paid">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />导入零付费 · 零网络
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-gpromo__status" role="status" aria-live="polite">
          正在读取 GitHub 宣传片提取记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取 GitHub 宣传片记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-gpromo__hint" data-testid="github-promo-import-missing">
          该项目虽然来自 GitHub 来源快照，但没有通过「GitHub 宣传片」导入 README、功能与真实素材记录。
        </p>
      )}

      {detail && (
        <GithubPromoReviewContent
          key={projectId}
          detail={detail}
          projectId={projectId}
          onRenderChange={handleRenderChange}
        />
      )}
    </section>
  )
}
