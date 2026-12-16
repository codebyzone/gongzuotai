import {
  ArrowClockwise,
  CheckCircle,
  FilmSlate,
  Scissors,
  SpinnerGap,
  WarningCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  generateOpenMontageEdit,
  getOpenMontageCompose,
  getOpenMontageEdit,
  startOpenMontageCompose,
  waitForOpenMontageCompose,
  type OpenMontageComposeResponse,
  type OpenMontageEditResponse,
  type OpenMontageSnapshot,
} from '../hostClient'
import { formatLocalTime, type ToastState } from '../primitives'
import {
  IdempotencyKeyCache,
  describeOpenMontageError,
  latestArtifactOfType,
  type OpenMontageErrorInfo,
} from './projectReviewModel'
import {
  buildComposeSummary,
  buildEditSummary,
  isMissingProductionArtifactError,
  postProductionStageBlockReason,
  type ProductionSummary,
} from './postProductionModel'

export interface PostProductionPanelProps {
  snapshot: OpenMontageSnapshot
  onSnapshotChange?: (snapshot: OpenMontageSnapshot) => void
  onRefreshProject?: () => void
  onToast?: (message: string, tone?: ToastState['tone']) => void
}

export interface PostProductionPanelViewProps {
  edit: OpenMontageEditResponse | null
  compose: OpenMontageComposeResponse | null
  loading?: boolean
  error?: OpenMontageErrorInfo | null
  actionError?: OpenMontageErrorInfo | null
  notice?: string | null
  noticeTone?: 'success' | 'warning'
  busy?: 'edit' | 'compose' | null
  editBlockReason?: string | null
  composeBlockReason?: string | null
  onRefresh?: () => void
  onGenerateEdit?: () => void
  onGenerateCompose?: () => void
}

function ProductionSummaryCard({
  id,
  eyebrow,
  title,
  icon,
  summary,
  emptyText,
}: {
  id: string
  eyebrow: string
  title: string
  icon: ReactNode
  summary: ProductionSummary | null
  emptyText: string
}) {
  if (!summary) {
    return (
      <article className="pa-prod__card" aria-labelledby={id}>
        <header className="pa-prod__card-head">
          <div>
            <span className="pa-prod__eyebrow">{eyebrow}</span>
            <h3 id={id}>{title}</h3>
          </div>
        </header>
        <p className="pa-prod__empty">{emptyText}</p>
      </article>
    )
  }
  return (
    <article className="pa-prod__card" aria-labelledby={id}>
      <header className="pa-prod__card-head">
        <div className="pa-prod__card-title">
          {icon}
          <div>
            <span className="pa-prod__eyebrow">{eyebrow}</span>
            <h3 id={id}>{title}</h3>
          </div>
        </div>
        <div className="pa-prod__pills">
          <span className="pa-prod__pill" data-tone={summary.statusTone}>{summary.statusLabel}</span>
          <span className="pa-prod__pill" data-tone={summary.approvalTone}>审批：{summary.approvalLabel}</span>
        </div>
      </header>
      <p className="pa-prod__summary">{summary.summary}</p>
      <dl className="pa-prod__facts">
        {summary.facts.map((fact) => (
          <div key={fact.key}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
      {summary.issues.length > 0 && (
        <div className="pa-prod__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>质检问题</strong>
            <ul>
              {summary.issues.map((issue) => <li key={issue}>{issue}</li>)}
            </ul>
          </div>
        </div>
      )}
    </article>
  )
}

export function PostProductionPanelView({
  edit,
  compose,
  loading = false,
  error = null,
  actionError = null,
  notice = null,
  noticeTone = 'success',
  busy = null,
  editBlockReason = null,
  composeBlockReason = null,
  onRefresh,
  onGenerateEdit,
  onGenerateCompose,
}: PostProductionPanelViewProps) {
  const editSummary = edit ? buildEditSummary(edit) : null
  const composeSummary = compose ? buildComposeSummary(compose) : null
  const editDisabled = !onGenerateEdit || editBlockReason !== null || busy !== null
  const composeDisabled = !onGenerateCompose || composeBlockReason !== null || busy !== null
  return (
    <section className="pa-prod" aria-labelledby="pa-prod-title">
      <header className="pa-prod__head">
        <div>
          <span className="pa-prod__eyebrow">EDIT &amp; COMPOSE</span>
          <h2 id="pa-prod-title">剪辑决策与本地渲染合成</h2>
          <p className="pa-prod__hint">
            按真实阶段生成剪辑时间轴、字幕与音轨，再调用本机渲染运行时合成 MP4 并执行成片质检；全程本地渲染，不调用付费视频接口。
          </p>
        </div>
        <div className="pa-prod__head-actions">
          <button
            type="button"
            className="pa-prod__btn"
            onClick={onRefresh}
            disabled={!onRefresh || loading || busy !== null}
          >
            {loading ? <SpinnerGap aria-hidden="true" size={16} className="pa-prod__spin" /> : <ArrowClockwise aria-hidden="true" size={16} />}
            {loading ? '刷新中…' : '刷新后期状态'}
          </button>
          <button
            type="button"
            className="pa-prod__btn"
            data-primary="true"
            onClick={onGenerateEdit}
            disabled={editDisabled}
            aria-describedby={editDisabled && editBlockReason ? 'pa-prod-edit-reason' : undefined}
            title={editBlockReason ?? '生成剪辑决策'}
          >
            {busy === 'edit' ? <SpinnerGap aria-hidden="true" size={16} className="pa-prod__spin" /> : <Scissors aria-hidden="true" size={16} />}
            {busy === 'edit' ? '正在生成剪辑决策…' : edit ? '重新生成剪辑决策' : '生成剪辑决策'}
          </button>
          <button
            type="button"
            className="pa-prod__btn"
            data-primary="true"
            onClick={onGenerateCompose}
            disabled={composeDisabled}
            aria-describedby={composeDisabled && composeBlockReason ? 'pa-prod-compose-reason' : undefined}
            title={composeBlockReason ?? '渲染并质检成片'}
          >
            {busy === 'compose' ? <SpinnerGap aria-hidden="true" size={16} className="pa-prod__spin" /> : <FilmSlate aria-hidden="true" size={16} />}
            {busy === 'compose' ? '正在渲染并质检成片…' : compose ? '重新渲染并质检成片' : '渲染并质检成片'}
          </button>
        </div>
      </header>

      {(editBlockReason || composeBlockReason) && busy === null && (
        <div className="pa-prod__reasons">
          {editBlockReason && <p id="pa-prod-edit-reason">剪辑决策：{editBlockReason}</p>}
          {composeBlockReason && <p id="pa-prod-compose-reason">渲染合成：{composeBlockReason}</p>}
        </div>
      )}

      {error && (
        <div className="pa-prod__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>{error.title}</strong>
            <p>{error.message}</p>
            {error.hint && <p>{error.hint}</p>}
          </div>
          {onRefresh && (
            <button type="button" className="pa-prod__btn" onClick={onRefresh} disabled={loading}>
              重试
            </button>
          )}
        </div>
      )}

      {actionError && (
        <div className="pa-prod__alert" role="alert" data-tone="danger" data-testid="production-action-error">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>{actionError.title}</strong>
            <p>{actionError.message}</p>
            {actionError.hint && <p>{actionError.hint}</p>}
          </div>
        </div>
      )}

      {notice && (
        <div className="pa-prod__alert" role="status" data-tone={noticeTone}>
          {noticeTone === 'warning' ? <WarningCircle aria-hidden="true" size={18} /> : <CheckCircle aria-hidden="true" size={18} />}
          <div>
            <strong>后期操作完成</strong>
            <p>{notice}</p>
          </div>
        </div>
      )}

      {loading && !edit && !compose && !error && (
        <p className="pa-prod__loading" role="status">
          <SpinnerGap aria-hidden="true" size={16} className="pa-prod__spin" />正在加载剪辑与渲染状态…
        </p>
      )}

      <div className="pa-prod__grid">
        <ProductionSummaryCard
          id="pa-prod-edit-title"
          eyebrow="EDIT DECISIONS"
          title="剪辑决策"
          icon={<Scissors aria-hidden="true" size={20} />}
          summary={editSummary}
          emptyText={loading ? '正在加载剪辑决策…' : '尚未生成剪辑决策；请先批准最新素材清单后点击“生成剪辑决策”。'}
        />
        <ProductionSummaryCard
          id="pa-prod-compose-title"
          eyebrow="LOCAL COMPOSE & QC"
          title="渲染合成与成片质检"
          icon={<FilmSlate aria-hidden="true" size={20} />}
          summary={composeSummary}
          emptyText={loading ? '正在加载渲染合成状态…' : '尚未生成成片渲染报告；请先生成剪辑决策后点击“渲染并质检成片”。'}
        />
      </div>

      {edit && (
        <p className="pa-prod__foot">
          剪辑产物生成时间：{formatLocalTime(edit.artifact.createdAt)} · 产物哈希 {editSummary?.hashShort}
        </p>
      )}
    </section>
  )
}

export function PostProductionPanel({
  snapshot,
  onSnapshotChange,
  onRefreshProject,
  onToast,
}: PostProductionPanelProps) {
  const projectId = snapshot.project.id
  const editArtifact = latestArtifactOfType(snapshot, 'edit_decisions')
  const composeArtifact = latestArtifactOfType(snapshot, 'render_report')
  const reloadKey = `${projectId}:${snapshot.revision}:${editArtifact?.id ?? ''}:${composeArtifact?.id ?? ''}`
  const [edit, setEdit] = useState<OpenMontageEditResponse | null>(null)
  const [compose, setCompose] = useState<OpenMontageComposeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<OpenMontageErrorInfo | null>(null)
  const [actionError, setActionError] = useState<OpenMontageErrorInfo | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [noticeTone, setNoticeTone] = useState<'success' | 'warning'>('success')
  const [busy, setBusy] = useState<'edit' | 'compose' | null>(null)
  const seqRef = useRef(0)
  const inflightRef = useRef(false)
  const trackerRef = useRef(new IdempotencyKeyCache())
  const callbacksRef = useRef({ onSnapshotChange, onToast })
  callbacksRef.current = { onSnapshotChange, onToast }

  const load = useCallback(async () => {
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    try {
      const [editResult, composeResult] = await Promise.all([
        getOpenMontageEdit(projectId).catch((cause: unknown) => {
          if (isMissingProductionArtifactError(cause)) return null
          throw cause
        }),
        getOpenMontageCompose(projectId).catch((cause: unknown) => {
          if (isMissingProductionArtifactError(cause)) return null
          throw cause
        }),
      ])
      if (seq !== seqRef.current) return
      setEdit(editResult)
      setCompose(composeResult)
    } catch (cause) {
      if (seq !== seqRef.current) return
      setError(describeOpenMontageError(cause, '加载剪辑与渲染状态失败，请稍后重试'))
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    void load()
  }, [reloadKey, load])

  const runAction = async (
    kind: 'edit' | 'compose',
    task: (clientRequestId: string) => Promise<{
      notice: string
      tone: 'success' | 'warning'
    }>,
  ) => {
    if (inflightRef.current) return
    inflightRef.current = true
    setBusy(kind)
    setActionError(null)
    setNotice(null)
    try {
      const clientRequestId = trackerRef.current.key(`production.${kind}`, `${projectId}:${snapshot.revision}:${kind}`)
      const result = await task(clientRequestId)
      trackerRef.current.clear(`production.${kind}`)
      setNotice(result.notice)
      setNoticeTone(result.tone)
      callbacksRef.current.onToast?.(result.notice, result.tone)
    } catch (cause) {
      setActionError(describeOpenMontageError(cause, '后期生成失败，请刷新项目后重试'))
    } finally {
      inflightRef.current = false
      setBusy(null)
    }
  }

  const editBlockReason = busy !== null
    ? '正在处理其他请求'
    : postProductionStageBlockReason(snapshot, 'edit')
  const composeBlockReason = busy !== null
    ? '正在处理其他请求'
    : postProductionStageBlockReason(snapshot, 'compose')
      ?? (!edit ? '需先生成剪辑决策，再渲染合成成片' : null)

  const handleGenerateEdit = () => {
    if (editBlockReason !== null) return
    void runAction('edit', async (clientRequestId) => {
      const response = await generateOpenMontageEdit(projectId, clientRequestId)
      setEdit(response)
      if (response.snapshot) callbacksRef.current.onSnapshotChange?.(response.snapshot)
      else onRefreshProject?.()
      const pending = response.approvalStatus === 'pending' || response.approvalRequired === true
      const base = `剪辑决策 r${response.editDecisionsRevision} 已生成（${response.cutCount ?? 0} 个镜头、${response.narrationSegmentCount ?? 0} 段旁白）`
      return {
        notice: response.duplicate
          ? `幂等命中：沿用既有剪辑决策 r${response.editDecisionsRevision}，未重复生成。`
          : `${base}${pending ? '，待人工审批。' : '，可继续渲染合成。'}`,
        tone: pending ? 'warning' : 'success',
      }
    })
  }

  const handleGenerateCompose = () => {
    if (composeBlockReason !== null) return
    void runAction('compose', async (clientRequestId) => {
      await startOpenMontageCompose(projectId, clientRequestId)
      const response = await waitForOpenMontageCompose(projectId)
      setCompose(response)
      if (response.snapshot) callbacksRef.current.onSnapshotChange?.(response.snapshot)
      else onRefreshProject?.()
      if (response.duplicate) {
        return {
          notice: `幂等命中：沿用既有合成 r${response.composeRevision}，未重复渲染。`,
          tone: response.qcPassed ? 'success' : 'warning',
        }
      }
      if (!response.qcPassed) {
        const issues = buildComposeSummary(response).issues
        return {
          notice: `合成 r${response.composeRevision} 质检未通过${issues.length > 0 ? `：${issues.join('；')}` : '，请查看质检问题并修正后重新渲染。'}`,
          tone: 'warning',
        }
      }
      return {
        notice: `成片合成 r${response.composeRevision} 已渲染并质检通过${response.output ? `（${response.output.width}×${response.output.height} · ${response.output.fps} fps）` : ''}。`,
        tone: 'success',
      }
    })
  }

  return (
    <PostProductionPanelView
      edit={edit}
      compose={compose}
      loading={loading}
      error={error}
      actionError={actionError}
      notice={notice}
      noticeTone={noticeTone}
      busy={busy}
      editBlockReason={editBlockReason}
      composeBlockReason={composeBlockReason}
      onRefresh={() => void load()}
      onGenerateEdit={handleGenerateEdit}
      onGenerateCompose={handleGenerateCompose}
    />
  )
}
