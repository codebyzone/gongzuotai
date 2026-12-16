import { ArrowClockwise, SpinnerGap, WarningCircle } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import {
  getOpenMontageCapabilities,
  type OpenMontageCapabilitiesResponse,
  type OpenMontageArtifactRecord,
  type OpenMontageProposalResponse,
  type OpenMontageSnapshot,
} from '../hostClient'
import { formatLocalTime } from '../primitives'
import {
  describeOpenMontageError,
  formatUsd,
  resolveRuntimeChoices,
  summarizeProposal,
  type OpenMontageErrorInfo,
  type ProposalConceptView,
  type ProposalSummary,
  type RuntimeChoiceResult,
} from './projectReviewModel'

export interface ProposalReviewViewProps {
  snapshot: OpenMontageSnapshot
  proposal: OpenMontageProposalResponse | null
  summary: ProposalSummary | null
  proposalLoading: boolean
  proposalError: OpenMontageErrorInfo | null
  capabilities: OpenMontageCapabilitiesResponse | null
  capabilitiesLoading: boolean
  capabilitiesError: string | null
  researchArtifact: OpenMontageArtifactRecord | null
  researchBusy: boolean
  proposalBusy: boolean
  actionBusy: 'approve' | 'reject' | null
  actionError: OpenMontageErrorInfo | null
  notice: string | null
  comment: string
  renderRuntime: string
  validationError: string | null
  runtimeChoices: RuntimeChoiceResult
  onCommentChange: (value: string) => void
  onRenderRuntimeChange: (value: string) => void
  onGenerateResearch: () => void
  onGenerateProposal: () => void
  onApprove: () => void
  onReject: () => void
  onRefreshProposal: () => void
}

function approvalStatusLabel(status: string): string {
  if (status === 'pending') return '待审批'
  if (status === 'approved') return '已批准'
  if (status === 'rejected') return '已拒绝'
  return status || '未知'
}

function approvalStatusTone(status: string): 'active' | 'success' | 'warning' | 'neutral' {
  if (status === 'approved') return 'success'
  if (status === 'pending') return 'active'
  if (status === 'rejected') return 'warning'
  return 'neutral'
}

function boolLabel(value: boolean | null): string {
  if (value === true) return '可用'
  if (value === false) return '不可用'
  return '未知'
}

function boolText(value: boolean | null): string {
  if (value === true) return '是'
  if (value === false) return '否'
  return '未提供'
}

function generationBlockedReason(snapshot: OpenMontageSnapshot, kind: 'research' | 'proposal'): string | null {
  const project = snapshot.project
  if (project.archivedAt) return '项目已归档，不能生成新产物'
  if (project.status === 'queued' || project.status === 'running' || project.status === 'cancelling') {
    return `项目状态「${project.status}」正在运行，暂不能生成新产物`
  }
  if (kind === 'proposal' && project.status === 'succeeded') return '项目已完成，不能重新生成方案'
  return null
}

export function ProposalReviewView({
  snapshot,
  proposal,
  summary,
  proposalLoading,
  proposalError,
  capabilities,
  capabilitiesLoading,
  capabilitiesError,
  researchArtifact,
  researchBusy,
  proposalBusy,
  actionBusy,
  actionError,
  notice,
  comment,
  renderRuntime,
  validationError,
  runtimeChoices,
  onCommentChange,
  onRenderRuntimeChange,
  onGenerateResearch,
  onGenerateProposal,
  onApprove,
  onReject,
  onRefreshProposal,
}: ProposalReviewViewProps) {
  const project = snapshot.project
  const researchBlockedReason = generationBlockedReason(snapshot, 'research')
  const proposalBlockedReason = generationBlockedReason(snapshot, 'proposal')
  const awaitingProject = project.status === 'awaiting_approval'
  const blockingReason = !summary
    ? null
    : summary.stale
      ? (summary.staleReason ?? '项目设置或研究简报已变化')
      : summary.approvalStatus !== 'pending'
        ? `方案当前状态为「${approvalStatusLabel(summary.approvalStatus)}」，不能重复审批`
        : !awaitingProject
          ? `项目当前状态为「${project.status}」，不在等待审批状态`
          : null
  const canDecideBase = Boolean(summary) && !blockingReason && actionBusy === null && !proposalBusy && !proposalLoading
  const canApprove = canDecideBase
    && !capabilitiesLoading
    && !capabilitiesError
    && !runtimeChoices.error
    && (!runtimeChoices.requiresSelection || Boolean(renderRuntime))
  const canReject = canDecideBase

  return (
    <section className="pa-vstudio__panel pa-review__panel" aria-labelledby="pa-review-flow-title" id="pa-proposal-review">
      <div className="pa-review__panel-head">
        <div>
          <h2 id="pa-review-flow-title">研究简报与创意审核</h2>
          <p className="pa-review__sub">生成过程完全离线，基于授权来源与真实能力快照；批准与拒绝会真实写入 Host 审批记录。</p>
        </div>
        <button type="button" className="pa-vstudio__btn" onClick={onRefreshProposal} disabled={proposalLoading || actionBusy !== null}>
          <ArrowClockwise aria-hidden="true" size={16} />{proposalLoading ? '刷新中…' : '刷新方案'}
        </button>
      </div>

      <div className="pa-review__flow-actions">
        <div className="pa-review__flow-card">
          <strong>研究简报</strong>
          <p>
            {researchArtifact
              ? `最新版本 r${researchArtifact.artifactRevision} · ${formatLocalTime(researchArtifact.createdAt)} · 来源 ${typeof researchArtifact.metadata?.sourceCount === 'number' ? researchArtifact.metadata.sourceCount : '未知'} 条`
              : '尚未生成研究简报'}
          </p>
          <button
            type="button"
            className="pa-vstudio__btn"
            onClick={onGenerateResearch}
            disabled={researchBusy || Boolean(researchBlockedReason)}
          >
            {researchBusy && <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" />}
            {researchBusy ? '正在生成研究简报…' : researchArtifact ? '重新生成研究简报' : '生成研究简报'}
          </button>
          <p className="pa-vstudio__hint">
            {researchBlockedReason ?? '离线读取授权来源，不访问网络、不调用付费 API；重新生成会使旧方案审批失效。'}
          </p>
        </div>
        <div className="pa-review__flow-card">
          <strong>创意方案</strong>
          <p>
            {summary
              ? `最新方案 r${summary.proposalRevision} · ${approvalStatusLabel(summary.approvalStatus)}`
              : '尚未生成创意方案'}
          </p>
          <button
            type="button"
            className="pa-vstudio__btn"
            onClick={onGenerateProposal}
            disabled={proposalBusy || !researchArtifact || Boolean(proposalBlockedReason) || actionBusy !== null}
          >
            {proposalBusy && <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" />}
            {proposalBusy ? '正在生成创意方案…' : summary ? '重新生成创意方案' : '生成创意方案'}
          </button>
          <p className="pa-vstudio__hint">
            {proposalBlockedReason ?? (!researchArtifact
              ? '请先生成研究简报。'
              : summary
                ? '将生成新的方案版本并使当前审批失效；未批准前不会推进下游。'
                : '基于最新研究简报离线生成概念、技术路径与费用，需人工批准。')}
          </p>
        </div>
      </div>

      {notice && <div className="pa-review__note" role="status" data-tone="success">{notice}</div>}
      {actionError && (
        <div className="pa-vstudio__alert" role="alert" data-tone={actionError.isRevisionConflict || actionError.isStaleProposal ? 'warning' : 'danger'}>
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>{actionError.title}{actionError.code ? `（${actionError.code}）` : ''}</strong>
            <p>{actionError.message}</p>
            {actionError.hint && <p>{actionError.hint}</p>}
          </div>
          {actionError.requiresRefresh && (
            <button type="button" className="pa-vstudio__btn" onClick={onRefreshProposal}>刷新方案</button>
          )}
        </div>
      )}

      {proposalLoading && !summary && (
        <div className="pa-vstudio__loading" role="status" aria-live="polite">
          <SpinnerGap aria-hidden="true" size={18} className="pa-vstudio__spin" />正在读取最新创意方案…
        </div>
      )}

      {proposalError && !summary && !proposalLoading && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>{proposalError.title}{proposalError.code ? `（${proposalError.code}）` : ''}</strong>
            <p>{proposalError.message}</p>
            {proposalError.hint && <p>{proposalError.hint}</p>}
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={onRefreshProposal}>重试</button>
        </div>
      )}

      {!summary && !proposalLoading && !proposalError && (
        <div className="pa-review__empty">
          <strong>尚未生成可审核的创意方案</strong>
          <p>先生成研究简报，再点击「生成创意方案」。未获人工批准前，项目不会推进到下游阶段。</p>
        </div>
      )}

      {summary && proposal && (
        <>
          <div className="pa-review__summary-bar">
            <span className="pa-vstudio__status" data-tone={approvalStatusTone(summary.approvalStatus)}>
              {approvalStatusLabel(summary.approvalStatus)}
            </span>
            {summary.stale && (
              <span className="pa-vstudio__status" data-tone="danger">审批已失效</span>
            )}
            <span>方案 r{summary.proposalRevision}</span>
            <span className="pa-vstudio__mono" title={summary.artifactHash}>哈希 {summary.artifactHash.slice(0, 12)}…</span>
          </div>

          {summary.stale && (
            <div className="pa-vstudio__alert" role="alert" data-tone="warning">
              <WarningCircle aria-hidden="true" size={18} />
              <div>
                <strong>当前方案审批已失效</strong>
                <p>{summary.staleReason ?? '项目设置或研究简报已变化，请重新生成方案后再审批。'}</p>
                <p>旧方案不能再批准或拒绝；请点击「重新生成创意方案」。</p>
              </div>
            </div>
          )}
          {blockingReason && !summary.stale && (
            <div className="pa-review__note" role="status" data-tone="warning">{blockingReason}</div>
          )}

          <ConceptsSection summary={summary} />
          <TechnicalSection summary={summary} />
          <CostSection summary={summary} />

          <section className="pa-review__decision" aria-labelledby="pa-review-decision-title">
            <h3 id="pa-review-decision-title">人工审批</h3>
            <div className="pa-review__runtime">
              {capabilitiesLoading && !capabilities && (
                <p className="pa-vstudio__hint">正在读取本机渲染运行时能力…</p>
              )}
              {capabilitiesError && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger">
                  <WarningCircle aria-hidden="true" size={18} />
                  <div><strong>无法读取渲染运行时能力</strong><p>{capabilitiesError}</p></div>
                </div>
              )}
              {runtimeChoices.error && !capabilitiesLoading && (
                <div className="pa-vstudio__alert" role="alert" data-tone="warning">
                  <WarningCircle aria-hidden="true" size={18} />
                  <div><strong>渲染运行时未就绪</strong><p>{runtimeChoices.error}</p></div>
                </div>
              )}
              {runtimeChoices.requiresSelection && (
                <fieldset className="pa-review__fieldset">
                  <legend>选择渲染运行时（双运行时可用，批准前必须显式选择）</legend>
                  <div className="pa-review__runtime-options">
                    {runtimeChoices.options.map((option) => (
                      <label key={option.value} className="pa-review__radio">
                        <input
                          type="radio"
                          name="pa-review-render-runtime"
                          value={option.value}
                          checked={renderRuntime === option.value}
                          disabled={actionBusy !== null}
                          onChange={(event) => onRenderRuntimeChange(event.target.value)}
                        />
                        <span>{option.label}{option.recommended ? '（推荐）' : ''}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {!runtimeChoices.requiresSelection && runtimeChoices.fixedRuntime && (
                <p className="pa-review__readout">本机渲染运行时：{runtimeChoices.options.find((item) => item.value === runtimeChoices.fixedRuntime)?.label ?? runtimeChoices.fixedRuntime}</p>
              )}
            </div>

            <label className="pa-vstudio__field">
              <span>审批意见（拒绝时必填，最多 2000 字）</span>
              <textarea
                value={comment}
                rows={3}
                maxLength={2000}
                disabled={actionBusy !== null}
                onChange={(event) => onCommentChange(event.target.value)}
                placeholder="例如：批准 HyperFrames 路径；或填写拒绝原因"
              />
            </label>

            {validationError && (
              <div className="pa-vstudio__alert" role="alert" data-tone="danger">
                <WarningCircle aria-hidden="true" size={18} />
                <div><strong>无法提交审批</strong><p>{validationError}</p></div>
              </div>
            )}

            <div className="pa-vstudio__form-actions">
              <button
                type="button"
                className="pa-vstudio__btn pa-review__reject-btn"
                onClick={onReject}
                disabled={!canReject}
              >
                {actionBusy === 'reject' && <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" />}
                {actionBusy === 'reject' ? '正在拒绝…' : '拒绝方案'}
              </button>
              <button
                type="button"
                className="pa-vstudio__btn"
                data-primary="true"
                onClick={onApprove}
                disabled={!canApprove}
              >
                {actionBusy === 'approve' && <SpinnerGap aria-hidden="true" size={16} className="pa-vstudio__spin" />}
                {actionBusy === 'approve' ? '正在批准…' : '批准方案'}
              </button>
            </div>
            <p className="pa-vstudio__form-note">批准后项目进入排队状态且方案阶段标记为已批准；未批准前后端会阻止下游阶段与付费资产执行。本操作不会直接调用外部生成 API。</p>
          </section>

          <section aria-labelledby="pa-review-history-title">
            <h3 id="pa-review-history-title">审批记录（{snapshot.approvals.length}）</h3>
            {snapshot.approvals.length === 0 ? (
              <p className="pa-vstudio__hint">尚无审批记录。</p>
            ) : (
              <ul className="pa-review__history">
                {[...snapshot.approvals].reverse().map((approval) => (
                  <li key={approval.id}>
                    <span className="pa-vstudio__status" data-tone={approval.decision === 'approved' ? 'success' : 'warning'}>
                      {approval.decision === 'approved' ? '已批准' : approval.decision === 'rejected' ? '已拒绝' : approval.decision}
                    </span>
                    <span>{approval.stageKey} r{approval.stageRevision}</span>
                    <span>{approval.actor}</span>
                    {approval.comment && <span>意见：{approval.comment}</span>}
                    <span>{formatLocalTime(approval.approvedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  )
}

function ConceptsSection({ summary }: { summary: ProposalSummary }) {
  return (
    <section className="pa-review__section" aria-labelledby="pa-review-concepts-title">
      <h3 id="pa-review-concepts-title">概念对比（{summary.concepts.length} 个方案）</h3>
      {summary.selectionRationale && (
        <p className="pa-review__selection">选择理由：{summary.selectionRationale}</p>
      )}
      {summary.selectionModifications.length > 0 && (
        <p className="pa-vstudio__hint">用户修订：{summary.selectionModifications.join('；')}</p>
      )}
      {summary.concepts.length === 0 ? (
        <p className="pa-vstudio__hint">方案未包含概念选项。</p>
      ) : (
        <div className="pa-review__concepts">
          {summary.concepts.map((concept, index) => (
            <ConceptCard key={concept.id || String(index)} concept={concept} index={index} />
          ))}
        </div>
      )}
    </section>
  )
}

function ConceptCard({ concept, index }: { concept: ProposalConceptView; index: number }) {
  return (
    <article className="pa-review__concept" data-selected={concept.selected ? 'true' : 'false'}>
      <header className="pa-review__concept-head">
        <span className="pa-vstudio__tag">概念 {index + 1}{concept.selected ? ' · 当前选择' : ''}</span>
        <h4>{concept.title || concept.id || '未命名概念'}</h4>
      </header>
      <dl className="pa-review__facts">
        <div><dt>开场钩子</dt><dd>{concept.hook || '未提供'}</dd></div>
        <div><dt>叙事结构</dt><dd>{concept.narrativeStructure || '未提供'}</dd></div>
        <div><dt>视觉手法</dt><dd>{concept.visualApproach || '未提供'}</dd></div>
        <div><dt>建议风格</dt><dd>{concept.suggestedPlaybook || '未提供'}</dd></div>
        <div><dt>目标观众</dt><dd>{concept.targetAudience || '未提供'}</dd></div>
        <div><dt>目标平台</dt><dd>{concept.targetPlatform || '未提供'}</dd></div>
        <div><dt>目标时长</dt><dd>{concept.targetDurationSeconds !== null ? `${concept.targetDurationSeconds} 秒` : '未提供'}</dd></div>
        <div><dt>语气</dt><dd>{concept.tone || '未提供'}</dd></div>
        <div><dt>核心信息</dt><dd>{concept.coreMessage || '未提供'}</dd></div>
        <div><dt>行动号召</dt><dd>{concept.cta || '未提供'}</dd></div>
        <div><dt>为何可行</dt><dd>{concept.whyThisWorks || '未提供'}</dd></div>
        <div>
          <dt>关键点</dt>
          <dd>
            {concept.keyPoints.length > 0
              ? <ul>{concept.keyPoints.map((point, pointIndex) => <li key={pointIndex}>{point}</li>)}</ul>
              : '未提供'}
          </dd>
        </div>
        <div>
          <dt>证据依据</dt>
          <dd>
            {concept.groundedIn.length > 0
              ? <ul>{concept.groundedIn.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ul>
              : '未提供'}
          </dd>
        </div>
      </dl>
    </article>
  )
}

function TechnicalSection({ summary }: { summary: ProposalSummary }) {
  const technical = summary.technical
  return (
    <section className="pa-review__section" aria-labelledby="pa-review-technical-title">
      <h3 id="pa-review-technical-title">技术路径</h3>
      <dl className="pa-review__facts pa-review__facts-wide">
        <div><dt>流水线</dt><dd>{technical.pipeline || '未提供'}</dd></div>
        <div><dt>风格 playbook</dt><dd>{technical.playbook || '未提供'}</dd></div>
        <div><dt>渲染器家族</dt><dd>{technical.rendererFamily || '未提供'}</dd></div>
        <div>
          <dt>渲染运行时</dt>
          <dd>
            {technical.renderRuntime
              ? technical.renderRuntime
              : technical.dualRuntime
                ? `待审批时显式选择（方案推荐 ${technical.runtimeRecommended ?? '未提供'}）`
                : (technical.runtimeRecommended ?? '未提供')}
          </dd>
        </div>
        <div><dt>构图模式</dt><dd>{technical.compositionMode || '未提供'}</dd></div>
        <div><dt>美术方向</dt><dd>{technical.artDirection || '未提供'}</dd></div>
        <div>
          <dt>生成时渲染能力</dt>
          <dd>
            Remotion {boolLabel(technical.rendererAvailability.remotion)} · HyperFrames {boolLabel(technical.rendererAvailability.hyperframes)} · FFmpeg {boolLabel(technical.rendererAvailability.ffmpeg)}
          </dd>
        </div>
        <div><dt>交付承诺</dt><dd>{technical.deliveryPromise.promiseType || '未提供'} · 动态要求 {boolText(technical.deliveryPromise.motionRequired)} · 来源要求 {boolText(technical.deliveryPromise.sourceRequired)} · 质量下限 {technical.deliveryPromise.qualityFloor || '未提供'}</dd></div>
        <div><dt>配音与音乐</dt><dd>配音 {technical.voiceSelection.provider || '未提供'}（{technical.voiceSelection.deliveryStyle || '未提供风格'}）；音乐 {technical.musicSource.sourceType || '未提供'}（{technical.musicSource.moodDirection || '未提供说明'}）</dd></div>
        <div><dt>决策日志</dt><dd className="pa-vstudio__mono">{technical.decisionLogRef || '未提供'}</dd></div>
      </dl>

      <h4 className="pa-review__subhead">分阶段工具与降级路径</h4>
      {technical.stages.length === 0 ? (
        <p className="pa-vstudio__hint">方案未提供阶段计划。</p>
      ) : (
        <ol className="pa-review__stages">
          {technical.stages.map((stage, index) => (
            <li key={`${stage.stage}:${index}`}>
              <div className="pa-review__stage-head">
                <strong>{stage.stage || `阶段 ${index + 1}`}</strong>
                <span>{stage.approach || '未提供方法说明'}</span>
              </div>
              {stage.tools.length === 0 ? (
                <p className="pa-vstudio__hint">该阶段无需工具。</p>
              ) : (
                <ul className="pa-review__tools">
                  {stage.tools.map((tool, toolIndex) => (
                    <li key={`${tool.toolName}:${toolIndex}`}>
                      <span className="pa-review__badge" data-tone={tool.available ? 'success' : 'danger'}>
                        {tool.toolName || '未命名工具'} · {tool.available ? '可用' : '不可用'}
                      </span>
                      <span>角色：{tool.role || '未提供'}</span>
                      <span>提供方：{tool.provider || '未提供'}</span>
                      <span>预估成本：{tool.estimatedCostUsd !== null ? formatUsd(tool.estimatedCostUsd) : '未知/未提供'}</span>
                      {tool.whyThisProvider && <span>原因：{tool.whyThisProvider}</span>}
                      {tool.fallbackIfUnavailable && <span>降级：{tool.fallbackIfUnavailable}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}

      {technical.alternativePaths.length > 0 && (
        <>
          <h4 className="pa-review__subhead">备选技术路径</h4>
          <ul className="pa-review__list">
            {technical.alternativePaths.map((path, index) => (
              <li key={index}>
                <strong>{path.description || '备选路径'}</strong>
                <span>成本 {formatUsd(path.totalCostUsd)} · 质量 {path.qualityLevel || '未提供'} · {path.whatChanges || '未提供变化说明'}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {technical.qualityTradeoffs.length > 0 && (
        <>
          <h4 className="pa-review__subhead">质量与成本取舍</h4>
          <ul className="pa-review__list">
            {technical.qualityTradeoffs.map((item, index) => (
              <li key={index}>
                <strong>{item.tradeoff || '取舍项'}</strong>
                <span>建议：{item.recommendation || '未提供'} · 质量影响：{item.qualityImpact || '未提供'}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function CostSection({ summary }: { summary: ProposalSummary }) {
  const cost = summary.cost
  return (
    <section className="pa-review__section" aria-labelledby="pa-review-cost-title">
      <h3 id="pa-review-cost-title">费用与预算</h3>
      <dl className="pa-review__facts pa-review__facts-wide">
        <div>
          <dt>已知成本合计</dt>
          <dd>
            {formatUsd(cost.totalEstimatedUsd)}
            {cost.unknownPriceCount > 0 ? `（未包含 ${cost.unknownPriceCount} 个未知价格项）` : ''}
          </dd>
        </div>
        <div><dt>预算结论</dt><dd>{cost.budgetVerdictLabel}</dd></div>
        <div><dt>预算上限</dt><dd>{cost.budgetCapUsd !== null ? formatUsd(cost.budgetCapUsd) : '未设置'}</dd></div>
        <div><dt>成本完整性</dt><dd>{cost.complete ? '已完整报价' : `不完整：${cost.unknownPriceCount} 个未知价格项未按 $0 处理`}</dd></div>
        {cost.budget && (
          <div><dt>原始预算</dt><dd>{cost.budget.currency}{cost.budget.capMinor !== null ? ` · ${cost.budget.capMinor} 最小货币单位` : ' · 未设置上限'}</dd></div>
        )}
      </dl>

      {cost.unknownPriceCount > 0 && (
        <div className="pa-vstudio__alert" role="status" data-tone="warning">
          <WarningCircle aria-hidden="true" size={18} />
          <div>
            <strong>存在 {cost.unknownPriceCount} 个未知价格项</strong>
            <p>未知价格不会按 $0 处理；批准不会自动发起这些付费调用。</p>
          </div>
        </div>
      )}

      <h4 className="pa-review__subhead">已知费用明细</h4>
      {cost.lineItems.length === 0 ? (
        <p className="pa-vstudio__hint">没有已报价的付费费用项。</p>
      ) : (
        <div className="pa-review__table-wrap">
          <table className="pa-review__table">
            <thead><tr><th>工具</th><th>操作</th><th>数量</th><th>预估金额</th><th>说明</th></tr></thead>
            <tbody>
              {cost.lineItems.map((item, index) => (
                <tr key={`${item.tool}:${item.operation}:${index}`}>
                  <td data-label="工具">{item.tool || '—'}</td>
                  <td data-label="操作">{item.operation || '—'}</td>
                  <td data-label="数量">{item.quantity !== null ? item.quantity : '—'}</td>
                  <td data-label="预估金额">{formatUsd(item.estimatedUsd)}</td>
                  <td data-label="说明">{item.notes || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {cost.unknownItems.length > 0 && (
        <>
          <h4 className="pa-review__subhead">未知价格项</h4>
          <div className="pa-review__table-wrap">
            <table className="pa-review__table">
              <thead><tr><th>阶段</th><th>工具</th><th>操作</th><th>提供方</th><th>原因</th></tr></thead>
              <tbody>
                {cost.unknownItems.map((item, index) => (
                  <tr key={`${item.tool}:${item.operation}:${index}`}>
                    <td data-label="阶段">{item.stage || '—'}</td>
                    <td data-label="工具">{item.tool || '—'}</td>
                    <td data-label="操作">{item.operation || '—'}</td>
                    <td data-label="提供方">{item.provider || '—'}</td>
                    <td data-label="原因">{item.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {cost.savingsOptions.length > 0 && (
        <>
          <h4 className="pa-review__subhead">节省成本选项</h4>
          <ul className="pa-review__list">
            {cost.savingsOptions.map((option, index) => <li key={index}>{option}</li>)}
          </ul>
        </>
      )}
      {cost.note && <p className="pa-vstudio__hint">{cost.note}</p>}
    </section>
  )
}

export function ProposalReviewPanel({
  snapshot,
  proposal,
  proposalLoading,
  proposalError,
  researchArtifact,
  researchBusy,
  proposalBusy,
  actionBusy,
  actionError,
  notice,
  onGenerateResearch,
  onGenerateProposal,
  onApprove,
  onReject,
  onRefreshProposal,
}: {
  snapshot: OpenMontageSnapshot
  proposal: OpenMontageProposalResponse | null
  proposalLoading: boolean
  proposalError: OpenMontageErrorInfo | null
  researchArtifact: OpenMontageArtifactRecord | null
  researchBusy: boolean
  proposalBusy: boolean
  actionBusy: 'approve' | 'reject' | null
  actionError: OpenMontageErrorInfo | null
  notice: string | null
  onGenerateResearch: () => void
  onGenerateProposal: () => void
  onApprove: (input: { comment?: string; renderRuntime?: string }) => void
  onReject: (input: { comment: string }) => void
  onRefreshProposal: () => void
}) {
  const [capabilities, setCapabilities] = useState<OpenMontageCapabilitiesResponse | null>(null)
  const [capabilitiesLoading, setCapabilitiesLoading] = useState(true)
  const [capabilitiesError, setCapabilitiesError] = useState<string | null>(null)
  const [comment, setComment] = useState('')
  const [renderRuntime, setRenderRuntime] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)

  const summary = useMemo(() => (proposal ? summarizeProposal(proposal) : null), [proposal])
  const runtimeChoices = useMemo(
    () => summary
      ? resolveRuntimeChoices(summary, capabilities)
      : { options: [], dualRuntime: false, fixedRuntime: null, requiresSelection: false, error: null },
    [summary, capabilities],
  )

  useEffect(() => {
    let active = true
    setCapabilitiesLoading(true)
    setCapabilitiesError(null)
    getOpenMontageCapabilities()
      .then((result) => {
        if (!active) return
        setCapabilities(result)
      })
      .catch((cause) => {
        if (!active) return
        setCapabilities(null)
        setCapabilitiesError(describeOpenMontageError(cause, '无法读取本机渲染运行时能力').message)
      })
      .finally(() => {
        if (active) setCapabilitiesLoading(false)
      })
    return () => { active = false }
  }, [snapshot.project.id])

  useEffect(() => {
    setComment('')
    setRenderRuntime('')
    setValidationError(null)
  }, [snapshot.project.id, proposal?.artifactId, proposal?.proposalRevision])

  const submitApprove = () => {
    setValidationError(null)
    if (!summary) return
    if (summary.stale) {
      setValidationError('当前方案审批已失效，请重新生成方案后再审批')
      return
    }
    if (snapshot.project.status !== 'awaiting_approval') {
      setValidationError(`项目当前状态为「${snapshot.project.status}」，不在等待审批状态`)
      return
    }
    if (capabilitiesLoading) {
      setValidationError('正在读取本机渲染运行时能力，请稍后再试')
      return
    }
    if (capabilitiesError || runtimeChoices.error) {
      setValidationError(runtimeChoices.error ?? capabilitiesError ?? '无法确认本机渲染运行时能力')
      return
    }
    let selectedRuntime: string | undefined
    if (runtimeChoices.requiresSelection) {
      if (!renderRuntime) {
        setValidationError('请在批准前显式选择渲染运行时')
        return
      }
      if (!runtimeChoices.options.some((option) => option.value === renderRuntime)) {
        setValidationError('所选渲染运行时不在本机可用运行时中')
        return
      }
      selectedRuntime = renderRuntime
    } else if (runtimeChoices.fixedRuntime) {
      selectedRuntime = runtimeChoices.fixedRuntime
    }
    if (comment.length > 2000) {
      setValidationError('审批意见不能超过 2000 个字符')
      return
    }
    onApprove({ comment: comment.trim() || undefined, renderRuntime: selectedRuntime })
  }

  const submitReject = () => {
    setValidationError(null)
    if (!summary) return
    if (summary.stale) {
      setValidationError('当前方案审批已失效，请重新生成方案')
      return
    }
    if (snapshot.project.status !== 'awaiting_approval') {
      setValidationError(`项目当前状态为「${snapshot.project.status}」，不在等待审批状态`)
      return
    }
    const trimmed = comment.trim()
    if (!trimmed) {
      setValidationError('拒绝方案必须填写审批意见')
      return
    }
    if (trimmed.length > 2000) {
      setValidationError('审批意见不能超过 2000 个字符')
      return
    }
    onReject({ comment: trimmed })
  }

  return (
    <ProposalReviewView
      snapshot={snapshot}
      proposal={proposal}
      summary={summary}
      proposalLoading={proposalLoading}
      proposalError={proposalError}
      capabilities={capabilities}
      capabilitiesLoading={capabilitiesLoading}
      capabilitiesError={capabilitiesError}
      researchArtifact={researchArtifact}
      researchBusy={researchBusy}
      proposalBusy={proposalBusy}
      actionBusy={actionBusy}
      actionError={actionError}
      notice={notice}
      comment={comment}
      renderRuntime={renderRuntime}
      validationError={validationError}
      runtimeChoices={runtimeChoices}
      onCommentChange={(value) => {
        setComment(value)
        setValidationError(null)
      }}
      onRenderRuntimeChange={(value) => {
        setRenderRuntime(value)
        setValidationError(null)
      }}
      onGenerateResearch={onGenerateResearch}
      onGenerateProposal={onGenerateProposal}
      onApprove={submitApprove}
      onReject={submitReject}
      onRefreshProposal={onRefreshProposal}
    />
  )
}
