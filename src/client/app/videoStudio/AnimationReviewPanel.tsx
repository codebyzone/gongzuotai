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
  getOpenMontageAnimationImport,
  openMontageAnimationMediaUrl,
  redoOpenMontageAnimationShot,
  renderOpenMontageAnimation,
  type OpenMontageAnimationImportDetail,
  type OpenMontageAnimationQAReport,
  type OpenMontageAnimationRenderState,
  type OpenMontageAnimationShotActionOverride,
  type OpenMontageAnimationShotTweak,
  type OpenMontageSnapshot,
} from '../hostClient'
import { createClientRequestId } from './videoStudioModel'

const STATUS_LABELS: Record<OpenMontageAnimationRenderState['status'], string> = {
  pending: '待渲染',
  rendering: '渲染中',
  partial: '部分完成',
  succeeded: '已完成',
  failed: '失败',
}

const QA_CHECK_LABELS: Array<[keyof OpenMontageAnimationQAReport['checks'], string]> = [
  ['schema_valid', '上游 schema 有效'],
  ['assets_exist', '成片/分镜/预览文件存在'],
  ['pivots_defined', '角色 rig 关节 pivot 已定义'],
  ['poses_defined', '角色姿态库已定义'],
  ['actions_timed', '动作时间轴已排期'],
  ['motion_detected', '真实抽帧检测到运动'],
  ['browser_preview_checked', '无头浏览器预览已截图验证'],
  ['frame_samples_checked', '成片抽帧样本齐全'],
]

const RECOMMENDED_LABELS: Record<string, string> = {
  present_to_user: '可交付用户查看',
  fix_rig: '修正角色骨架后再重做',
  fix_assets: '修正成片/资产文件',
  fix_timeline: '修正动作时间轴/时长',
  block: '阻断交付并排查',
}

const DIMENSION_LABELS: Record<string, string> = { '2d': '2D', '3d': '3D' }

function shortHash(value: string): string {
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

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${(value * 100).toFixed(2)}%`
}

export function AnimationReviewContent({
  detail,
  projectId,
  onRenderChange,
}: {
  detail: OpenMontageAnimationImportDetail
  projectId: string
  onRenderChange: (render: OpenMontageAnimationRenderState) => void
}) {
  const { extraction, render, renderOptions } = detail
  const [approved, setApproved] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [redoingShotId, setRedoingShotId] = useState<string | null>(null)
  const [redoOpenShotId, setRedoOpenShotId] = useState<string | null>(null)
  const [redoReason, setRedoReason] = useState('')
  const [redoCharacterId, setRedoCharacterId] = useState(extraction.characters[0]?.id ?? '')
  const [redoAction, setRedoAction] = useState('')
  const [redoPose, setRedoPose] = useState('')
  const [redoEmotion, setRedoEmotion] = useState('')
  const [redoPalette, setRedoPalette] = useState('')
  const [redoBodyType, setRedoBodyType] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const renderingRef = useRef(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const redoRequestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  const canRender = renderOptions.rendererAvailable && renderOptions.twoDAvailable && approved && !rendering && redoingShotId === null
  const renderBlockedReason = !renderOptions.rendererAvailable || !renderOptions.twoDAvailable
    ? (renderOptions.rendererReason || '本机 2D 动画渲染服务不可用')
    : !approved
      ? '请先核对 manifest、风格 playbook、角色/镜头动作与 2D/3D 能力，并勾选确认后再渲染'
      : null

  const handleRender = async () => {
    if (renderingRef.current || !canRender) return
    renderingRef.current = true
    setRendering(true)
    setActionError(null)
    setActionNotice(null)
    const payload = { approvePlan: true as const }
    const fingerprint = JSON.stringify(payload)
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: createClientRequestId() }
    }
    try {
      const result = await renderOpenMontageAnimation(projectId, {
        clientRequestId: requestRef.current.id,
        approvePlan: true,
      })
      requestRef.current = null
      onRenderChange(result.render)
      setActionNotice(`动画已在本机渲染完成（${result.render.pipeline} · ${result.render.shots.length} 镜头 · QA ${result.render.qa?.status ?? '—'}）；全程仅 2D、零付费、零远端。`)
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '渲染动画失败，请重试')
    } finally {
      renderingRef.current = false
      setRendering(false)
    }
  }

  const handleRedo = async (shotId: string) => {
    if (redoingShotId !== null || rendering) return
    const reason = redoReason.trim()
    if (!reason) {
      setActionError('单镜头重做必须填写原因（例如：角色配色不一致 / 姿态错误 / 镜头运动不对）。')
      return
    }
    let characterTweaks: OpenMontageAnimationShotTweak[] | undefined
    let actionOverrides: OpenMontageAnimationShotActionOverride[] | undefined
    if (extraction.pipeline === 'character-animation') {
      const characterId = redoCharacterId || extraction.characters[0]?.id || ''
      if (!characterId) {
        setActionError('请选择要调整的角色。')
        return
      }
      const tweak: OpenMontageAnimationShotTweak = { characterId }
      if (redoPalette.trim()) {
        const palette = redoPalette.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean)
        if (palette.length === 0 || palette.some((color) => !/^#[0-9a-fA-F]{6}$/.test(color))) {
          setActionError('角色色板必须是逗号分隔的 #RRGGBB 颜色。')
          return
        }
        tweak.palette = palette
      }
      if (redoBodyType.trim()) tweak.bodyType = redoBodyType.trim()
      if (redoPose.trim()) tweak.pose = redoPose.trim()
      if (tweak.palette || tweak.bodyType || tweak.pose) characterTweaks = [tweak]
      const override: OpenMontageAnimationShotActionOverride = { characterId }
      if (redoAction.trim()) override.action = redoAction.trim()
      if (redoEmotion.trim()) override.emotion = redoEmotion.trim()
      if (redoPose.trim()) override.pose = redoPose.trim()
      if (override.action || override.emotion || override.pose) actionOverrides = [override]
    }
    const requestPayload = {
      shotId,
      reason,
      ...(characterTweaks ? { characterTweaks } : {}),
      ...(actionOverrides ? { actionOverrides } : {}),
    }
    const fingerprint = JSON.stringify(requestPayload)
    if (!redoRequestRef.current || redoRequestRef.current.fingerprint !== fingerprint) {
      redoRequestRef.current = { fingerprint, id: createClientRequestId() }
    }
    setRedoingShotId(shotId)
    setActionError(null)
    setActionNotice(null)
    try {
      const result = await redoOpenMontageAnimationShot(projectId, {
        ...requestPayload,
        clientRequestId: redoRequestRef.current.id,
      })
      redoRequestRef.current = null
      onRenderChange(result.render)
      setRedoOpenShotId(null)
      setRedoReason('')
      setRedoAction('')
      setRedoPose('')
      setRedoEmotion('')
      setRedoPalette('')
      setRedoBodyType('')
      const shot = result.render.shots.find((item) => item.sceneId === shotId)
      setActionNotice(`镜头 ${shotId} 已单镜头重做（第 ${shot?.redoCount ?? 0} 次），其余镜头文件保持不变并重新完成合成与质检。`)
    } catch (cause) {
      setActionError(cause instanceof Error && cause.message ? cause.message : '单镜头重做失败，请重试')
    } finally {
      setRedoingShotId(null)
    }
  }

  const output = render?.output ?? null
  const qa = render?.qa ?? null
  const mediaUrl = output ? openMontageAnimationMediaUrl(projectId, false, output.sha256) : ''
  const downloadUrl = output ? openMontageAnimationMediaUrl(projectId, true, output.sha256) : ''

  return (
    <div className="pa-anim__content">
      <div className="pa-anim__badges">
        <span className="pa-anim__badge" data-tone="success" data-testid="animation-paid-badge">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />零付费（paidCalls: false）
        </span>
        <span className="pa-anim__badge" data-tone="neutral" data-testid="animation-2d-only-badge">
          仅 2D 实际能力 · 3D 未接入
        </span>
        <span className="pa-anim__badge" data-tone="neutral">本机矢量光栅化 + FFmpeg</span>
      </div>

      <section className="pa-anim__block" aria-labelledby="pa-anim-manifest-label">
        <h3 id="pa-anim-manifest-label">流水线 manifest 与能力识别</h3>
        <dl className="pa-anim__facts">
          <div><dt>manifest</dt><dd data-testid="animation-manifest-name">{extraction.manifest.name} · v{extraction.manifest.version}</dd></div>
          <div><dt>识别流水线</dt><dd>{extraction.manifest.detectedPipeline}（声明 {extraction.pipeline}）</dd></div>
          <div><dt>稳定性</dt><dd>{extraction.manifest.stability}</dd></div>
          <div><dt>manifest 哈希</dt><dd title={extraction.manifest.manifestHash}>{shortHash(extraction.manifest.manifestHash)}</dd></div>
          <div><dt>风格 playbook</dt><dd data-testid="animation-playbook">{extraction.playbook}（{extraction.playbookSource}）</dd></div>
          <div><dt>兼容 playbook</dt><dd>推荐 {extraction.manifest.compatiblePlaybooks.recommended.join(' / ') || '—'}；也可 {extraction.manifest.compatiblePlaybooks.alsoWorks.join(' / ') || '—'}{extraction.manifest.compatiblePlaybooks.customAllowed ? '；允许自定义' : ''}</dd></div>
          <div><dt>阶段</dt><dd>{extraction.manifest.stages.map((stage) => stage.name).join(' → ')}</dd></div>
          <div><dt>输出规格</dt><dd data-testid="animation-output-spec">{extraction.capabilities.output.width}×{extraction.capabilities.output.height} · {extraction.capabilities.output.fps} fps · {extraction.capabilities.output.aspectRatio} · 预计 {formatSec(extraction.estimatedDurationSec)}</dd></div>
        </dl>
        <div className="pa-anim__capabilities">
          <div className="pa-anim__capability" data-tone="supported" data-testid="animation-capability-2d">
            <strong>2D：已开放</strong>
            <p>{extraction.capabilities.twoD.note}</p>
          </div>
          <div className="pa-anim__capability" data-tone="blocked" data-testid="animation-capability-3d">
            <strong>3D：未接入（supported: false）</strong>
            <p>{extraction.capabilities.threeD.note}</p>
            <p>manifest 声明 3D 工具：{extraction.capabilities.threeD.declaredTools.join(' / ') || '无'}；本机可用 3D 工具：{extraction.capabilities.threeD.availableTools.join(' / ') || '无'}</p>
          </div>
          <div className="pa-anim__capability" data-tone="neutral">
            <strong>无头浏览器预览：{renderOptions.browserPreviewAvailable ? '可用' : '不可用'}</strong>
            <p>{renderOptions.browserPreviewNote}</p>
          </div>
        </div>
      </section>

      {extraction.characters.length > 0 && (
        <section className="pa-anim__block" aria-labelledby="pa-anim-characters-view-label">
          <h3 id="pa-anim-characters-view-label">角色设定（{extraction.characters.length}）</h3>
          <div className="pa-anim__table-wrap" role="region" aria-label="角色设定表" tabIndex={0}>
            <table className="pa-anim__table" data-testid="animation-characters-table">
              <thead>
                <tr><th>角色</th><th>定位 / 身形</th><th>色板</th><th>动作 / 表情</th><th>参考图</th><th>上游 artifacts</th></tr>
              </thead>
              <tbody>
                {extraction.characters.map((character) => (
                  <tr key={character.id}>
                    <td><strong>{character.displayName}</strong><br /><code>{character.id}</code></td>
                    <td>{character.role}<br />{character.bodyType}</td>
                    <td>
                      <span className="pa-anim__swatches" aria-label={`${character.id} 色板`}>
                        {character.palette.map((color) => (
                          <span key={color} className="pa-anim__swatch" style={{ background: color }} title={color} />
                        ))}
                      </span>
                      <br /><small>{character.palette.join(' ')}</small>
                    </td>
                    <td><small>动作：{character.requiredActions.join(', ')}</small><br /><small>表情：{character.requiredEmotions.join(', ')}</small></td>
                    <td>
                      {character.reference.state === 'available'
                        ? <span>已关联：{character.reference.name}（{character.reference.mimeType} · {formatBytes(character.reference.sizeBytes ?? 0)}）<br /><small title={character.reference.sha256 ?? ''}>sha {shortHash(character.reference.sha256 ?? '')}</small></span>
                        : <span>未关联参考图（reference.state: {character.reference.state}）</span>}
                    </td>
                    <td>
                      <small>design: {extraction.artifacts.characterDesign ? 'ok' : '—'}</small><br />
                      <small>rig: {extraction.artifacts.rigPlan ? `${extraction.artifacts.rigPlan.characters.length} 角色` : '—'}</small><br />
                      <small>poses: {extraction.artifacts.poseLibrary ? `${extraction.artifacts.poseLibrary.characters.length} 角色` : '—'}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="pa-anim__block" aria-labelledby="pa-anim-scenes-view-label">
        <h3 id="pa-anim-scenes-view-label">镜头、运动与动作（{extraction.scenes.length}）</h3>
        <div className="pa-anim__table-wrap" role="region" aria-label="镜头与动作表" tabIndex={0}>
          <table className="pa-anim__table" data-testid="animation-scenes-table">
            <thead>
              <tr><th>镜头</th><th>时间</th><th>相机运动</th><th>维度</th><th>画面 / 旁白</th><th>角色动作</th></tr>
            </thead>
            <tbody>
              {extraction.scenes.map((scene) => (
                <tr key={scene.id}>
                  <td><strong>{scene.order}. {scene.title}</strong><br /><code>{scene.id}</code></td>
                  <td>{scene.startSec.toFixed(1)}s – {scene.endSec.toFixed(1)}s<br /><small>{formatSec(scene.durationSec)}</small></td>
                  <td>{scene.camera.move}<br /><small>强度 {scene.camera.intensity}</small></td>
                  <td><span className="pa-anim__badge" data-tone="neutral">{DIMENSION_LABELS[scene.dimension] ?? scene.dimension}</span></td>
                  <td>{scene.description}{scene.narrationText && <><br /><small>旁白：{scene.narrationText}</small></>}</td>
                  <td>
                    {scene.actions.length === 0
                      ? <small>—</small>
                      : scene.actions.map((action, index) => (
                        <div key={`${action.characterId}-${index}`}>
                          <code>{action.characterId}</code> · {action.action} / {action.pose} / {action.emotion} <small>@{action.atSec.toFixed(1)}s +{action.durationSec.toFixed(1)}s</small>
                        </div>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {extraction.warnings.length > 0 && (
        <div className="pa-vstudio__alert" data-tone="warning" data-testid="animation-warnings">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>能力与隐私提示</strong>
            <ul className="pa-anim__list">
              {extraction.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </div>
        </div>
      )}

      <section className="pa-anim__block" aria-labelledby="pa-anim-render-label">
        <h3 id="pa-anim-render-label">确认与本地渲染</h3>
        <label className="pa-anim__approve">
          <input
            type="checkbox"
            checked={approved}
            disabled={rendering || redoingShotId !== null}
            onChange={(event) => setApproved(event.target.checked)}
            data-testid="animation-approve-checkbox"
          />
          <span>我已核对：这是真实 {extraction.manifest.name} 流水线（{extraction.pipeline}），使用 {extraction.playbook} 风格，共 {extraction.scenes.length} 个 2D 镜头{extraction.characters.length > 0 ? `、${extraction.characters.length} 个角色` : ''}；3D 未接入且本次不会伪造 3D 成片、不调用付费 API。</span>
        </label>
        <div className="pa-anim__render-row">
          <button
            type="button"
            className="pa-vstudio__btn"
            data-primary="true"
            disabled={!canRender}
            onClick={() => void handleRender()}
            data-testid="animation-render-button"
          >
            <Play aria-hidden="true" size={16} weight="fill" />{rendering ? '正在逐帧渲染动画…' : '渲染动画成片（2D 本地）'}
          </button>
          {render && (
            <span className="pa-anim__status" data-status={render.status} data-testid="animation-render-status">
              渲染状态：{STATUS_LABELS[render.status]} · 计划哈希 {shortHash(render.planHash)}
            </span>
          )}
        </div>
        {renderBlockedReason && (
          <p className="pa-anim__hint" data-testid="animation-render-blocked">{renderBlockedReason}</p>
        )}
        {renderOptions.threeDReason && (
          <p className="pa-anim__hint">{renderOptions.threeDReason}</p>
        )}
        {actionError && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="animation-action-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{actionError}</span>
          </div>
        )}
        {actionNotice && (
          <div className="pa-vstudio__alert" role="status" data-tone="success" data-testid="animation-action-notice">
            <CheckCircle aria-hidden="true" size={18} /><span>{actionNotice}</span>
          </div>
        )}
        {render?.error && (
          <div className="pa-vstudio__alert" role="alert" data-tone="danger" data-testid="animation-render-error">
            <WarningCircle aria-hidden="true" size={18} /><span>{render.error}</span>
          </div>
        )}
      </section>

      {render && render.shots.length > 0 && (
        <section className="pa-anim__block" aria-labelledby="pa-anim-shots-label">
          <h3 id="pa-anim-shots-label">分镜渲染与单镜头重做</h3>
          <div className="pa-anim__table-wrap" role="region" aria-label="分镜渲染表" tabIndex={0}>
            <table className="pa-anim__table" data-testid="animation-shots-table">
              <thead>
                <tr><th>镜头</th><th>状态</th><th>SHA-256</th><th>重做次数</th><th>最近重做原因</th><th>操作</th></tr>
              </thead>
              <tbody>
                {render.shots.slice().sort((a, b) => a.order - b.order).map((shot) => (
                  <tr key={shot.sceneId} data-testid={`animation-shot-row-${shot.sceneId}`}>
                    <td><strong>{shot.order}. {shot.title}</strong><br /><code>{shot.sceneId}</code><br /><small>{formatSec(shot.durationSec)}</small></td>
                    <td><span className="pa-anim__status" data-status={shot.status}>{shot.status === 'succeeded' ? '成功' : shot.status === 'failed' ? '失败' : '待渲染'}</span><br /><small>{shot.attempts.length} 次尝试</small></td>
                    <td><code title={shot.sha256 ?? ''}>{shortHash(shot.sha256 ?? '—')}</code></td>
                    <td>{shot.redoCount}</td>
                    <td>{shot.lastRedoReason || '—'}{shot.lastRedoAt && <><br /><small>{shot.lastRedoAt}</small></>}</td>
                    <td>
                      <button
                        type="button"
                        className="pa-vstudio__btn"
                        disabled={rendering || redoingShotId !== null}
                        onClick={() => {
                          setRedoOpenShotId(redoOpenShotId === shot.sceneId ? null : shot.sceneId)
                          setRedoReason('')
                          setActionError(null)
                        }}
                        data-testid={`animation-redo-toggle-${shot.sceneId}`}
                      >
                        {redoOpenShotId === shot.sceneId ? '收起' : '单镜头重做'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {redoOpenShotId && (
            <div className="pa-anim__redo" data-testid="animation-redo-form">
              <h4>单镜头重做：<code>{redoOpenShotId}</code></h4>
              <p className="pa-anim__hint">只重新渲染该镜头，其余镜头文件与 SHA 保持不变，随后自动重新合成并再次执行上游质检。角色不一致时可按角色调整配色/身形/姿态或动作情绪。</p>
              <div className="pa-vstudio__field-grid pa-anim__grid-2">
                <label className="pa-vstudio__field">
                  <span>重做原因<em aria-hidden="true">*</em></span>
                  <input
                    type="text"
                    value={redoReason}
                    maxLength={500}
                    placeholder="例如：主角配色与上一镜头不一致"
                    onChange={(event) => setRedoReason(event.target.value)}
                    data-testid="animation-redo-reason"
                  />
                </label>
                {extraction.pipeline === 'character-animation' && (
                  <label className="pa-vstudio__field">
                    <span>调整角色</span>
                    <select
                      value={redoCharacterId || extraction.characters[0]?.id || ''}
                      onChange={(event) => setRedoCharacterId(event.target.value)}
                      data-testid="animation-redo-character"
                    >
                      {extraction.characters.map((character) => (
                        <option key={character.id} value={character.id}>{character.displayName}（{character.id}）</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {extraction.pipeline === 'character-animation' && (
                <>
                  <div className="pa-vstudio__field-grid pa-anim__grid-4">
                    <label className="pa-vstudio__field">
                      <span>新动作 action</span>
                      <input type="text" value={redoAction} placeholder="wave / jump / idle" onChange={(event) => setRedoAction(event.target.value)} data-testid="animation-redo-action" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>新姿态 pose</span>
                      <input type="text" value={redoPose} placeholder="idle / surprised" onChange={(event) => setRedoPose(event.target.value)} data-testid="animation-redo-pose" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>新情绪 emotion</span>
                      <input type="text" value={redoEmotion} placeholder="happy / surprised" onChange={(event) => setRedoEmotion(event.target.value)} data-testid="animation-redo-emotion" />
                    </label>
                    <label className="pa-vstudio__field">
                      <span>新身形 bodyType（可选）</span>
                      <input type="text" value={redoBodyType} placeholder="mouse / bird / fox" onChange={(event) => setRedoBodyType(event.target.value)} />
                    </label>
                  </div>
                  <label className="pa-vstudio__field">
                    <span>新色板（可选，逗号分隔 #RRGGBB）</span>
                    <input type="text" value={redoPalette} placeholder="#f2a65a, #8c4a2f, #ffe8c2, #2f2a26" onChange={(event) => setRedoPalette(event.target.value)} data-testid="animation-redo-palette" />
                  </label>
                </>
              )}
              <div className="pa-anim__render-row">
                <button
                  type="button"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={redoingShotId !== null || rendering}
                  onClick={() => void handleRedo(redoOpenShotId)}
                  data-testid="animation-redo-submit"
                >
                  <ArrowClockwise aria-hidden="true" size={15} />{redoingShotId === redoOpenShotId ? '正在重做该镜头并重新合成…' : '执行单镜头重做'}
                </button>
                <button type="button" className="pa-vstudio__btn" onClick={() => setRedoOpenShotId(null)} disabled={redoingShotId !== null}>取消</button>
              </div>
            </div>
          )}
        </section>
      )}

      {qa && (
        <section className="pa-anim__block" aria-labelledby="pa-anim-qa-label" data-testid="animation-qa-report">
          <h3 id="pa-anim-qa-label">上游契约质检（character_qa_report）</h3>
          <div className="pa-anim__qa-head">
            <span className="pa-anim__badge" data-tone={qa.status === 'pass' ? 'success' : 'danger'} data-testid="animation-qa-status">
              QA 状态：{qa.status === 'pass' ? '通过 pass' : qa.status === 'revise' ? '需修正 revise' : '失败 fail'}
            </span>
            <span className="pa-anim__badge" data-tone="neutral">建议动作：{RECOMMENDED_LABELS[qa.recommended_action] ?? qa.recommended_action}（{qa.recommended_action}）</span>
            <span className="pa-anim__badge" data-tone="neutral">抽帧运动比例：{formatPercent(qa.metadata.motion_ratio)}</span>
            <span className="pa-anim__badge" data-tone="neutral">抽帧数：{qa.metadata.sampled_frames}</span>
            <span className="pa-anim__badge" data-tone="neutral">仅 2D：{qa.metadata.two_d_only ? '是' : '否'}</span>
            <span className="pa-anim__badge" data-tone="neutral">角色检查适用：{qa.metadata.character_qa_applicable ? '是' : '否'}</span>
          </div>
          <ul className="pa-anim__checks">
            {QA_CHECK_LABELS.map(([key, label]) => {
              const passed = qa.checks[key] === true
              return (
                <li key={String(key)} data-pass={passed}>
                  {passed ? <CheckCircle aria-hidden="true" size={16} weight="fill" /> : <WarningCircle aria-hidden="true" size={16} />}
                  <span>{label}</span>
                  <code>{String(key)}: {String(passed)}</code>
                </li>
              )
            })}
          </ul>
          {qa.issues.length > 0 && (
            <div className="pa-vstudio__alert" data-tone="danger">
              <div>
                <strong>质检问题</strong>
                <ul className="pa-anim__list">
                  {qa.issues.map((issue) => <li key={issue}>{issue}</li>)}
                </ul>
              </div>
            </div>
          )}
          <dl className="pa-anim__facts">
            <div><dt>上游契约</dt><dd>{qa.metadata.upstream_contract}</dd></div>
            <div><dt>运行时</dt><dd>{qa.metadata.render_runtime}（runtime_consistent: {String(qa.metadata.runtime_consistent)}）</dd></div>
            <div><dt>时长一致</dt><dd>{qa.metadata.duration_ok ? '是' : '否'}</dd></div>
            <div><dt>浏览器预览引擎</dt><dd>{qa.metadata.browser_preview_engine || '—'}</dd></div>
            <div><dt>预览路径</dt><dd><code>{qa.preview_path || '—'}</code></dd></div>
            <div><dt>抽帧路径</dt><dd><code>{qa.metadata.frame_paths.join(' / ') || '—'}</code></dd></div>
          </dl>
        </section>
      )}

      {output && (
        <section className="pa-anim__block" aria-labelledby="pa-anim-output-label">
          <h3 id="pa-anim-output-label">成片与交付文件</h3>
          <video className="pa-anim__video" controls preload="metadata" src={mediaUrl} data-testid="animation-video">
            当前浏览器不支持直接播放 MP4，请使用下方下载链接。
          </video>
          <dl className="pa-anim__facts">
            <div><dt>成片</dt><dd><code data-testid="animation-output-path">{output.path}</code> · {formatBytes(output.sizeBytes)}</dd></div>
            <div><dt>规格</dt><dd>{output.width}×{output.height} · {output.fps} fps · {formatSec(output.durationSeconds)} · {output.videoCodec} / {output.audioCodec}（hasAudio: {String(output.hasAudio)}）</dd></div>
            <div><dt>SHA-256</dt><dd><code title={output.sha256}>{shortHash(output.sha256)}</code></dd></div>
            <div><dt>镜头/角色</dt><dd>{output.sceneCount} 镜头 · {output.characterCount} 角色 · QA {output.qaStatus}</dd></div>
            <div><dt>预览页</dt><dd><code>{output.previewPath}</code></dd></div>
            <div><dt>上游 artifacts</dt><dd><code>{output.artifactsPath}</code></dd></div>
            <div><dt>质检报告</dt><dd><code>{output.qaReportPath}</code></dd></div>
            <div><dt>来源清单</dt><dd><code>{output.sourcesPath}</code></dd></div>
          </dl>
          <div className="pa-anim__render-row">
            <a className="pa-vstudio__btn" href={downloadUrl} download data-testid="animation-download-link">
              <DownloadSimple aria-hidden="true" size={16} />下载动画成片
            </a>
            <span className="pa-anim__hint">成片音轨为静音占位（无旁白合成）；全程零付费、零远端调用。</span>
          </div>
        </section>
      )}
    </div>
  )
}

export function AnimationReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isAnimation = snapshot.project.sourceType === 'animation'
  const [detail, setDetail] = useState<OpenMontageAnimationImportDetail | null>(null)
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
      const data = await getOpenMontageAnimationImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取动画记录失败')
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
    if (!isAnimation) return
    void load()
    return () => { seq.current += 1 }
  }, [isAnimation, projectId, load])

  if (!isAnimation) return null

  const handleRenderChange = (render: OpenMontageAnimationRenderState) => {
    setDetail((current) => (current ? { ...current, render } : current))
  }

  return (
    <section className="pa-vstudio__panel pa-anim" aria-labelledby="pa-vstudio-animation-title" data-testid="animation-review">
      <header className="pa-anim__head">
        <div>
          <span className="pa-vstudio__eyebrow">ANIMATION · 2D VECTOR</span>
          <h2 id="pa-vstudio-animation-title">动画（animation / character-animation）</h2>
          <p className="pa-anim__hint">
            动态识别上游 animation 与 character-animation manifest：核对角色 spec/参考图、镜头运动、风格 playbook 与 2D/3D 实际能力；本机仅以确定性 2D 矢量软件光栅化 + FFmpeg 出片，真实抽帧与无头浏览器预览通过上游 character_qa_report 质检，并支持角色不一致时单镜头重做。
          </p>
        </div>
        <span className="pa-anim__badge" data-tone="success" data-testid="animation-local-badge">
          <FilmStrip aria-hidden="true" size={14} />本机 2D · 零付费
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-anim__status" role="status" aria-live="polite">
          <FilmStrip aria-hidden="true" size={16} />正在读取动画记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取动画记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-anim__hint" data-testid="animation-missing">
          该项目虽然来自 animation 来源快照，但没有通过「动画」导入记录。
        </p>
      )}

      {detail && (
        <AnimationReviewContent
          key={projectId}
          detail={detail}
          projectId={projectId}
          onRenderChange={handleRenderChange}
        />
      )}
    </section>
  )
}
