import { ArrowClockwise, CheckCircle, LinkSimple, ShieldCheck, WarningCircle } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  approveOpenMontageHotspotImport,
  getOpenMontageHotspotImport,
  type OpenMontageHotspotImportDetail,
  type OpenMontageSnapshot,
  type OpenMontageHotspotVerificationState,
} from '../hostClient'
import { formatLocalTime } from '../primitives'
import { createClientRequestId } from './videoStudioModel'

const VERIFICATION_LABELS: Record<OpenMontageHotspotVerificationState, string> = {
  snapshot_record: '榜单快照记录',
  needs_review: '待人工核对',
  unverified: '待核实',
}

const VERIFICATION_LABELS_FACT: Record<OpenMontageHotspotVerificationState, string> = {
  snapshot_record: '快照记录',
  needs_review: '需人工核对',
  unverified: '待核实',
}

const SEGMENT_KIND_LABELS: Record<string, string> = {
  hook: '开场',
  ranking: '榜单',
  evidence: '证据',
  confirmation: '确认',
}

const SOURCE_STATE_LABELS: Record<string, string> = {
  sources_available: '有可核对来源链接',
  needs_verification: '来源待核实',
}

const ORIGIN_LABELS: Record<string, string> = {
  favorite: '已收藏快照',
  cache: '本地缓存快照',
}

function shortHash(value: string): string {
  return value.length > 16 ? `${value.slice(0, 16)}…` : value
}

function platformText(platforms: string[]): string {
  return platforms.length > 0 ? platforms.join(' · ') : '未知平台'
}

export function HotspotImportReviewContent({
  detail,
  projectId,
}: {
  detail: OpenMontageHotspotImportDetail
  projectId: string
}) {
  const { extraction, snapshot } = detail
  const [approval, setApproval] = useState(detail.approval)
  const [confirmed, setConfirmed] = useState(false)
  const [note, setNote] = useState('')
  const [approving, setApproving] = useState(false)
  const [approvalError, setApprovalError] = useState<string | null>(null)
  const [alreadyApproved, setAlreadyApproved] = useState(false)
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null)

  useEffect(() => {
    setApproval(detail.approval)
  }, [detail.approval])

  const approved = approval.approvedAt !== null

  const approve = useCallback(async () => {
    if (!confirmed || approving) return
    setApproving(true)
    setApprovalError(null)
    try {
      const fingerprint = `${projectId}|${note.trim()}`
      if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
        requestRef.current = { fingerprint, id: createClientRequestId() }
      }
      const result = await approveOpenMontageHotspotImport(projectId, {
        clientRequestId: requestRef.current.id,
        confirm: true,
        note: note.trim() || undefined,
      })
      setApproval(result.approval)
      setAlreadyApproved(result.alreadyApproved)
    } catch (cause) {
      setApprovalError(cause instanceof Error && cause.message ? cause.message : '生成前批准失败，请重试')
    } finally {
      setApproving(false)
    }
  }, [approving, confirmed, note, projectId])

  return (
    <div className="pa-hotspot-import__content">
      <div className="pa-hotspot-import__overview">
        <div>
          <h3>{extraction.topicTitle || snapshot.title}</h3>
          <p className="pa-hotspot-import__sub">
            {platformText(extraction.platforms)} · 榜单第 {extraction.order} 名 · {ORIGIN_LABELS[extraction.snapshotOrigin] ?? extraction.snapshotOrigin} · 缓存于 {formatLocalTime(extraction.fetchedAt)}
          </p>
          <div className="pa-hotspot-import__chips">
            <span className="pa-hotspot-import__badge" data-state={extraction.sourceState === 'sources_available' ? 'linked' : 'missing'}>
              {SOURCE_STATE_LABELS[extraction.sourceState] ?? extraction.sourceState}
            </span>
            <span className="pa-hotspot-import__badge" data-state="snapshot_record">付费调用：否（paidCalls: false）</span>
            <span className="pa-hotspot-import__badge" data-state="snapshot_record">RedFox 后台刷新：未发生（remoteRefreshUsed: false）</span>
          </div>
        </div>
        <dl className="pa-hotspot-import__facts">
          <div><dt>热点主题 ID</dt><dd className="pa-hotspot-import__mono">{extraction.topicId}</dd></div>
          <div><dt>导入版本</dt><dd>v{detail.importVersion}（r{snapshot.sourceRevision}）</dd></div>
          <div><dt>快照哈希</dt><dd className="pa-hotspot-import__mono" title={snapshot.snapshotHash}>{shortHash(snapshot.snapshotHash)}</dd></div>
          <div><dt>许可状态</dt><dd>{snapshot.license.licenseStatus === 'declared' ? (snapshot.license.license ?? '已声明') : '许可未声明'}</dd></div>
          <div><dt>来源 / 事实</dt><dd>{extraction.sources.length} 个来源 · {extraction.facts.length} 条事实审查项</dd></div>
          <div><dt>口播 / 分镜</dt><dd>{extraction.estimatedDurationSec} 秒 · {extraction.narration.segments.length} 段口播 · {extraction.storyboard.shots.length} 个分镜</dd></div>
          <div><dt>事实状态</dt><dd>快照记录 {extraction.factSummary.snapshotRecord} · 待人工核对 {extraction.factSummary.needsReview} · 待核实 {extraction.factSummary.unverified}</dd></div>
          <div><dt>提取版本</dt><dd>{extraction.version}</dd></div>
        </dl>
      </div>

      <section
        className="pa-hotspot-import__approval"
        data-approved={approved ? 'true' : 'false'}
        aria-labelledby="pa-hotspot-import-approval-title"
        data-testid="hotspot-approval-panel"
      >
        <div className="pa-hotspot-import__approval-head">
          <div>
            <h3 id="pa-hotspot-import-approval-title">生成前批准</h3>
            <p className="pa-hotspot-import__sub">
              导入只创建视频草稿。批准生成前不会运行任何阶段、不会调用付费 API，也不会刷新 RedFox。
            </p>
          </div>
          <span className="pa-hotspot-import__badge" data-state={approved ? 'approved' : 'missing'}>
            {approved ? '已批准生成' : '生成已锁定'}
          </span>
        </div>
        {approved ? (
          <div className="pa-hotspot-import__approved-box" role="status" data-testid="hotspot-approval-state">
            <strong>已批准生成</strong>
            <p>
              批准时间：{approval.approvedAt ? formatLocalTime(approval.approvedAt) : '已记录'}
              {approval.approvalNote ? ` · 备注：${approval.approvalNote}` : ''}
            </p>
            <p className="pa-hotspot-import__sub">
              {alreadyApproved ? '该热点导入此前已批准，本次未重复记录批准。' : '生成门禁已解除；后续生成仍需按各阶段要求人工审批与费用保护。'}
            </p>
          </div>
        ) : (
          <div className="pa-hotspot-import__approval-body">
            <p className="pa-hotspot-import__lock-hint" data-testid="hotspot-approval-lock">
              生成已锁定：完成生成前批准前，研究简报、方案、脚本、分镜、素材、剪辑、合成与项目运行都会被拒绝（HOTSPOT_APPROVAL_REQUIRED）。
            </p>
            <label className="pa-hotspot-import__check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                data-testid="hotspot-approval-confirm"
                aria-label="我已核对来源与事实，批准生成解说视频"
              />
              <span>我已核对全部来源链接与事实表述（包括待核实项），批准生成解说视频；本次批准不调用 RedFox、不产生费用。</span>
            </label>
            <label className="pa-hotspot-import__field">
              <span className="pa-hotspot-import__field-label">核对备注（可选，最多 500 字）</span>
              <textarea
                className="pa-hotspot-import__textarea"
                rows={2}
                value={note}
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
                placeholder="例如：已打开 2 条原始链接核对标题与榜单数字"
                aria-label="核对备注"
              />
            </label>
            {approvalError && (
              <p className="pa-hotspot-import__error" role="alert" data-testid="hotspot-approval-error">{approvalError}</p>
            )}
            <div className="pa-hotspot-import__approval-actions">
              <button
                type="button"
                className="pa-hotspot-import__primary"
                onClick={() => void approve()}
                disabled={!confirmed || approving}
                data-testid="hotspot-approval-button"
              >
                <ShieldCheck aria-hidden="true" size={16} weight="fill" />
                {approving ? '批准中…' : '批准生成'}
              </button>
              {!confirmed && (
                <span className="pa-hotspot-import__sub">请先勾选“我已核对全部来源链接与事实表述”后启用批准。</span>
              )}
            </div>
          </div>
        )}
      </section>

      {extraction.warnings.length > 0 && (
        <div className="pa-hotspot-import__warnings" role="status">
          <strong>导入提醒（{extraction.warnings.length}）</strong>
          <ul>
            {extraction.warnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="pa-hotspot-import__section" aria-labelledby="pa-hotspot-import-sources-title">
        <h3 id="pa-hotspot-import-sources-title">真实来源与核对（{extraction.sources.length} 个）</h3>
        {extraction.sources.length === 0 ? (
          <p className="pa-hotspot-import__empty" data-testid="hotspot-no-sources">
            该热点快照没有任何来源，来源与事实均显示为“待核实”。请补充原始来源后再批准生成。
          </p>
        ) : (
          <ul className="pa-hotspot-import__list">
            {extraction.sources.map((source) => (
              <li key={source.sourceId} className="pa-hotspot-import__item">
                <div className="pa-hotspot-import__row-head">
                  <span className="pa-hotspot-import__badge" data-state={source.linkState === 'link_available' ? 'linked' : 'missing'}>
                    {source.linkState === 'link_available' ? '有原始链接' : '缺少链接 · 待核实'}
                  </span>
                  <span className="pa-hotspot-import__badge" data-state={source.verification}>
                    {VERIFICATION_LABELS[source.verification]}
                  </span>
                  <span>{source.platformLabel}</span>
                  {source.rank !== null && <span>第 {source.rank} 名</span>}
                  {source.heat && <span>热度 {source.heat}</span>}
                </div>
                <div className="pa-hotspot-import__source-title">
                  {source.url ? (
                    <a className="pa-hotspot-import__link" href={source.url} target="_blank" rel="noreferrer noopener">
                      <LinkSimple aria-hidden="true" size={14} />{source.title}
                    </a>
                  ) : (
                    <strong>{source.title}</strong>
                  )}
                </div>
                <p className="pa-hotspot-import__sub">
                  来源 ID：{source.sourceId} · 首次上榜：{source.firstRankAt ? formatLocalTime(source.firstRankAt) : '未记录'} · 最近上榜：{source.latestRankAt ? formatLocalTime(source.latestRankAt) : '未记录'}
                </p>
                {source.url && (
                  <p className="pa-hotspot-import__url">{source.url}</p>
                )}
                <ul className="pa-hotspot-import__notes">
                  {source.notes.map((item, index) => <li key={`${source.sourceId}-note-${index}`}>{item}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="pa-hotspot-import__section" aria-labelledby="pa-hotspot-import-facts-title">
        <h3 id="pa-hotspot-import-facts-title">事实审查（{extraction.facts.length} 条 · 快照记录 {extraction.factSummary.snapshotRecord} / 待人工核对 {extraction.factSummary.needsReview} / 待核实 {extraction.factSummary.unverified}）</h3>
        <ul className="pa-hotspot-import__list">
          {extraction.facts.map((fact) => (
            <li key={fact.factId} className="pa-hotspot-import__item" data-testid={`hotspot-fact-${fact.factId}`}>
              <div className="pa-hotspot-import__row-head">
                <span className="pa-hotspot-import__badge" data-state={fact.status}>
                  {VERIFICATION_LABELS_FACT[fact.status] ?? fact.status}
                </span>
                <strong>{fact.statement}</strong>
              </div>
              <p className="pa-hotspot-import__sub">依据：{fact.basis}</p>
              <p className="pa-hotspot-import__sub">关联来源：{fact.sourceIds.length > 0 ? fact.sourceIds.join('、') : '无'}</p>
              <p className="pa-hotspot-import__sub">{fact.note}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="pa-hotspot-import__section" aria-labelledby="pa-hotspot-import-narration-title">
        <h3 id="pa-hotspot-import-narration-title">口播草稿（{extraction.narration.segments.length} 段）</h3>
        <ol className="pa-hotspot-import__narration">
          {extraction.narration.segments.map((segment) => (
            <li key={segment.id}>
              <div className="pa-hotspot-import__row-head">
                <strong>{segment.id}</strong>
                <span>{segment.title}</span>
                <span>{SEGMENT_KIND_LABELS[segment.kind] ?? segment.kind}</span>
                <span>{segment.estimatedDurationSec} 秒</span>
              </div>
              <p>{segment.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="pa-hotspot-import__section" aria-labelledby="pa-hotspot-import-storyboard-title">
        <h3 id="pa-hotspot-import-storyboard-title">分镜草稿（{extraction.storyboard.shots.length} 个 · {extraction.storyboard.aspectRatio}）</h3>
        <ul className="pa-hotspot-import__list">
          {extraction.storyboard.shots.map((shot) => (
            <li key={shot.id} className="pa-hotspot-import__item">
              <div className="pa-hotspot-import__row-head">
                <strong>{shot.id}</strong>
                <span>{shot.title}</span>
                <span>{SEGMENT_KIND_LABELS[shot.kind] ?? shot.kind}</span>
                <span>{shot.estimatedDurationSec} 秒</span>
              </div>
              <p className="pa-hotspot-import__sub">{shot.visualBrief}</p>
              <p className="pa-hotspot-import__sub">对应口播：{shot.narrationSegmentIds.join('、')}</p>
            </li>
          ))}
        </ul>
      </section>

      <footer className="pa-hotspot-import__footer">
        <CheckCircle aria-hidden="true" size={15} weight="fill" />
        <span>
          {detail.paidCalls === false && extraction.paidCalls === false && extraction.remoteRefreshUsed === false
            ? '导入零付费：仅只读本地收藏或 RedFox 缓存快照（paidCalls: false，remoteRefreshUsed: false），已创建视频草稿，未自动扣费、未后台刷新，也未修改原收藏或缓存。'
            : '导入记录包含付费或远程刷新标记，请检查来源状态。'}
        </span>
      </footer>
    </div>
  )
}

export function HotspotImportReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isHotspotImport = snapshot.project.sourceType === 'hotspot'
  const [detail, setDetail] = useState<OpenMontageHotspotImportDetail | null>(null)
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
      const data = await getOpenMontageHotspotImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取热点提取记录失败')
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
    if (!isHotspotImport) return
    void load()
    return () => {
      seq.current += 1
    }
  }, [isHotspotImport, projectId, load])

  if (!isHotspotImport) return null

  return (
    <section className="pa-vstudio__panel pa-hotspot-import" aria-labelledby="pa-vstudio-hotspot-import-title" data-testid="hotspot-import-review">
      <header className="pa-hotspot-import__head">
        <div>
          <span className="pa-vstudio__eyebrow">REDFOX HOTSPOT IMPORT</span>
          <h2 id="pa-vstudio-hotspot-import-title">热点解说视频草稿</h2>
          <p className="pa-hotspot-import__hint">
            只读本地收藏或 RedFox 缓存快照，引用真实来源并生成解说草稿；无来源时显示待核实。任何 RedFox 额外付费调用都需另行批准，导入不会后台刷新。
          </p>
        </div>
        <span className="pa-hotspot-import__paid" data-testid="hotspot-import-paid">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />零付费 · 未刷新 RedFox
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-hotspot-import__status" role="status" aria-live="polite">
          正在读取热点来源与事实审查记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取热点提取记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-hotspot-import__hint" data-testid="hotspot-import-missing">
          该项目虽然来自热点来源快照，但没有通过「转解说视频」写入来源与事实审查记录。
        </p>
      )}

      {detail && <HotspotImportReviewContent detail={detail} projectId={projectId} />}
    </section>
  )
}
