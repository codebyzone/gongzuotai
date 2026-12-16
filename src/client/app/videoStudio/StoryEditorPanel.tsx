import {
  ArrowClockwise,
  Check,
  Copy,
  Plus,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  approveOpenMontageProject,
  generateOpenMontageAssets,
  generateOpenMontageScenePlan,
  generateOpenMontageScript,
  getOpenMontageAssets,
  getOpenMontageResearchArtifact,
  getOpenMontageScenePlan,
  getOpenMontageScript,
  regenerateOpenMontageSceneAssets,
  rejectOpenMontageProject,
  updateOpenMontageScenePlan,
  updateOpenMontageScript,
  type OpenMontageArtifactRecord,
  type OpenMontageAssetsResponse,
  type OpenMontageScenePlanResponse,
  type OpenMontageScriptResponse,
  type OpenMontageSnapshot,
} from '../hostClient'
import { formatLocalTime, type ToastState } from '../primitives'
import { copyTextToClipboard } from './PipelineTimelinePanel'
import {
  IdempotencyKeyCache,
  describeOpenMontageError,
  stableStringify,
  type OpenMontageErrorInfo,
} from './projectReviewModel'
import {
  ASSET_SOURCE_LABELS,
  ASSET_SOURCES,
  ASSET_TOOL_ALLOWLIST,
  ASSET_TOOL_LABELS,
  ASSET_TYPE_LABELS,
  CAMERA_MOVEMENTS,
  COLOR_TEMPERATURES,
  DEPTH_OF_FIELD,
  ENHANCEMENT_CUE_LABELS,
  ENHANCEMENT_CUE_TYPES,
  LENS_OPTIONS,
  LIGHTING_KEYS,
  NARRATIVE_ROLES,
  SCENE_TYPES,
  SCRIPT_PACES,
  SCRIPT_PACE_LABELS,
  SHOT_SIZES,
  STORY_STAGES,
  addEnhancementCue,
  addPronunciationGuide,
  addSceneCharacterAction,
  addSceneRequiredAsset,
  applyMissingPronunciationGuides,
  approvalStatusLabel,
  approvalStatusTone,
  artifactApprovalLabel,
  artifactApprovalStatus,
  assetsForScene,
  blockingIssues,
  buildInvalidationScope,
  buildScriptPayload,
  buildScenePlanPayload,
  buildStoryDependencyScope,
  buildVersionDetail,
  createScenePlanDraft,
  createScriptDraft,
  deferredAssetsForScene,
  detectArcRole,
  diffAssetManifests,
  diffScenePlanVersions,
  diffScriptVersions,
  extractPronunciationTokens,
  extractResearchCitationContext,
  extractScenePlanProvidersFromSources,
  extractScenePlanValidationContext,
  formatScriptValidationCopy,
  formatVersionCopyText,
  getAssetTypeOptions,
  getMutationBlockReason,
  getStageApproveBlockReason,
  latestArtifactForStage,
  listStageVersions,
  projectStatusText,
  removeEnhancementCue,
  removePronunciationGuide,
  removeSceneCharacterAction,
  removeSceneRequiredAsset,
  replaceSceneRequiredAsset,
  setSectionEmphasisWords,
  splitListInput,
  storyStageLabel,
  updateEnhancementCue,
  updatePronunciationGuide,
  updateSceneCharacterAction,
  updateScenePlanFields,
  updateScenePlanScene,
  updateSceneRequiredAsset,
  updateSceneShotLanguage,
  updateSceneTextureKeywords,
  updateScriptDeliveryCues,
  updateScriptFields,
  updateScriptSection,
  updateScriptVoice,
  validateScenePlanDraft,
  validateScriptDraft,
  viewAssetManifest,
  type AssetManifestView,
  type ManifestAssetView,
  type ResearchCitationContext,
  type ScenePlanDraft,
  type ScenePlanValidationContext,
  type ScriptDraft,
  type StoryDependencyScope,
  type StoryInvalidationItem,
  type StoryStageKey,
  type StoryValidationIssue,
  type VersionDetailBlock,
  type VersionDiffEntry,
} from './storyEditorModel'
import storyEditorStyles from './storyEditor.css?raw'

export type StoryTab = 'script' | 'scene_plan' | 'assets' | 'versions'

export interface StoryVersionView {
  artifact: OpenMontageArtifactRecord
  detail: VersionDetailBlock[]
  diff: VersionDiffEntry[]
  diffNote: string | null
  copyText: string
  isLatest: boolean
}

export interface StoryEditorPanelProps {
  snapshot: OpenMontageSnapshot
  onSnapshotChange: (snapshot: OpenMontageSnapshot) => void
  onRefreshProject: () => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}

export interface StoryEditorViewProps {
  snapshot: OpenMontageSnapshot
  tab: StoryTab
  onTabChange: (tab: StoryTab) => void
  loading: boolean
  loadError: OpenMontageErrorInfo | null
  onReload: () => void
  dependencyScope: StoryDependencyScope
  invalidationItems: StoryInvalidationItem[]
  notice: string | null
  externalNotice: string | null
  actionError: OpenMontageErrorInfo | null
  onRefreshProject: () => void
  onToast: (message: string, tone?: ToastState['tone']) => void
  busy: string | null
  scriptResponse: OpenMontageScriptResponse | null
  scriptDraft: ScriptDraft | null
  scriptDirty: boolean
  scriptIssues: StoryValidationIssue[]
  scriptTargetDuration: number | null
  researchContext: ResearchCitationContext
  generateScriptReason: string | null
  saveScriptReason: string | null
  approveScriptReason: string | null
  rejectScriptReason: string | null
  onGenerateScript: () => void
  onSaveScript: () => void
  onResetScript: () => void
  onScriptChange: (draft: ScriptDraft) => void
  onApplyPronunciationGuides: () => void
  scenePlanResponse: OpenMontageScenePlanResponse | null
  scenePlanDraft: ScenePlanDraft | null
  scenePlanDirty: boolean
  scenePlanIssues: StoryValidationIssue[]
  scenePlanContext: ScenePlanValidationContext
  availableAssetProviders: Record<string, string>
  manifest: AssetManifestView
  generateScenePlanReason: string | null
  saveScenePlanReason: string | null
  approveScenePlanReason: string | null
  rejectScenePlanReason: string | null
  onGenerateScenePlan: () => void
  onSaveScenePlan: () => void
  onResetScenePlan: () => void
  onScenePlanChange: (draft: ScenePlanDraft) => void
  regenerateBlockReason: string | null
  onRegenerateScene: (sceneId: string) => void
  assetsResponse: OpenMontageAssetsResponse | null
  generateAssetsReason: string | null
  approveAssetsReason: string | null
  rejectAssetsReason: string | null
  onGenerateAssets: () => void
  stageComments: Record<StoryStageKey, string>
  onStageCommentChange: (stage: StoryStageKey, value: string) => void
  onApprove: (stage: StoryStageKey) => void
  onReject: (stage: StoryStageKey) => void
  versionStage: StoryStageKey
  versions: OpenMontageArtifactRecord[]
  selectedVersionId: string | null
  versionLoading: boolean
  versionError: OpenMontageErrorInfo | null
  versionView: StoryVersionView | null
  onVersionStageChange: (stage: StoryStageKey) => void
  onSelectVersion: (artifactId: string) => void
  onEditLatest: (stage: StoryStageKey) => void
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function metaOf(raw: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  const meta = raw?.metadata
  return typeof meta === 'object' && meta !== null && !Array.isArray(meta)
    ? meta as Record<string, unknown>
    : null
}

function formatUsd(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return `$${value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`
}

function numberInputValue(raw: string): number {
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

function optionalNumberInputValue(raw: string): number | undefined {
  if (raw.trim() === '') return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : undefined
}

function StoryCopyButton({
  text,
  label = '复制',
  onToast,
}: {
  text: string
  label?: string
  onToast?: (message: string, tone?: ToastState['tone']) => void
}) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])
  const handleCopy = async () => {
    const ok = await copyTextToClipboard(text)
    if (!ok) {
      onToast?.('复制失败，请手动选择文本复制。', 'warning')
      return
    }
    setCopied(true)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1800)
    onToast?.('已复制到剪贴板（敏感信息已脱敏）。', 'success')
  }
  return (
    <button
      type="button"
      className="pa-story__btn pa-story__copy"
      onClick={() => void handleCopy()}
      aria-label={copied ? '已复制' : label}
    >
      {copied ? <Check aria-hidden="true" size={15} /> : <Copy aria-hidden="true" size={15} />}
      <span>{copied ? '已复制' : label}</span>
    </button>
  )
}

function ErrorBlock({
  error,
  onRefreshProject,
  onToast,
  title = '操作未完成',
}: {
  error: OpenMontageErrorInfo
  onRefreshProject: () => void
  onToast: (message: string, tone?: ToastState['tone']) => void
  title?: string
}) {
  const copyText = [
    `错误：${error.title}`,
    error.code ? `错误码：${error.code}` : null,
    `原因：${error.message}`,
    error.hint ? `提示：${error.hint}` : null,
    error.blockingReasons.length > 0 ? `阻塞原因：${error.blockingReasons.join('；')}` : null,
  ].filter(Boolean).join('\n')
  return (
    <div className="pa-story__alert" role="alert" data-tone="danger">
      <div className="pa-story__alert-body">
        <strong>{title}：{error.title}</strong>
        {error.code && <p className="pa-story__mono">错误码：{error.code}</p>}
        <p>{error.message}</p>
        {error.hint && <p className="pa-story__hint">提示：{error.hint}</p>}
        {error.blockingReasons.length > 0 && (
          <ul>
            {error.blockingReasons.map((reason, index) => (
              <li key={`${index}-${reason}`}>{reason}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="pa-story__actions">
        <StoryCopyButton text={copyText} label="复制错误" onToast={onToast} />
        {error.requiresRefresh && (
          <button type="button" className="pa-story__btn" onClick={onRefreshProject}>
            <ArrowClockwise aria-hidden="true" size={15} />
            <span>刷新项目</span>
          </button>
        )}
      </div>
    </div>
  )
}

function ValidationList({
  issues,
  onToast,
  emptyText,
  copyText,
  title = '校验结果',
}: {
  issues: StoryValidationIssue[]
  onToast: (message: string, tone?: ToastState['tone']) => void
  emptyText: string
  copyText: string
  title?: string
}) {
  const errors = blockingIssues(issues)
  const warnings = issues.filter((issue) => issue.severity === 'warning')
  return (
    <section className="pa-story__validation" aria-label={title} data-valid={errors.length === 0}>
      <div className="pa-story__section-head">
        <h5>{title}</h5>
        <span className="pa-story__chip" data-tone={errors.length > 0 ? 'danger' : warnings.length > 0 ? 'warning' : 'success'}>
          {errors.length > 0 ? `${errors.length} 项错误` : warnings.length > 0 ? `${warnings.length} 项提示` : '通过'}
        </span>
        {issues.length > 0 && <StoryCopyButton text={copyText} label="复制校验结果" onToast={onToast} />}
      </div>
      {issues.length === 0 ? (
        <p className="pa-story__hint">{emptyText}</p>
      ) : (
        <ul className="pa-story__issues">
          {issues.map((issue, index) => (
            <li key={`${issue.code}-${index}`} data-severity={issue.severity} data-code={issue.code}>
              <span className="pa-story__chip" data-tone={issue.severity === 'error' ? 'danger' : 'warning'}>
                {issue.severity === 'error' ? '错误' : '提示'}
              </span>
              <span>{issue.message}</span>
              {issue.sectionId && <span className="pa-story__mono">段落 {issue.sectionId}</span>}
              {issue.sceneId && <span className="pa-story__mono">镜头 {issue.sceneId}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ApprovalBar({
  stage,
  dependencyScope,
  comment,
  onCommentChange,
  onApprove,
  onReject,
  approveReason,
  rejectReason,
  busy,
  onToast,
}: {
  stage: StoryStageKey
  dependencyScope: StoryDependencyScope
  comment: string
  onCommentChange: (value: string) => void
  onApprove: () => void
  onReject: () => void
  approveReason: string | null
  rejectReason: string | null
  busy: string | null
  onToast: (message: string, tone?: ToastState['tone']) => void
}) {
  const label = storyStageLabel(stage)
  const dependency = stage === 'script' ? dependencyScope.script : stage === 'scene_plan' ? dependencyScope.scenePlan : dependencyScope.assets
  const artifact = dependency.latestArtifact
  const busyApprove = busy === `approve:${stage}`
  const busyReject = busy === `reject:${stage}`
  return (
    <section className="pa-story__approval" aria-label={`${label}审批`} data-stage={stage}>
      <div className="pa-story__section-head">
        <h4>{label}审批</h4>
        <span className="pa-story__chip" data-tone={dependency.approvalTone}>
          {artifact ? approvalStatusLabel(dependency.approvalStatus) : '未生成'}
        </span>
      </div>
      <p className="pa-story__hint">
        {artifact
          ? `最新产物 ${artifact.id} · 修订 r${artifact.artifactRevision} · ${approvalStatusLabel(artifactApprovalStatus(artifact))} · ${artifact.relativePath}`
          : `尚未生成${label}产物，无法审批。`}
      </p>
      <label className="pa-story__field pa-story__field--wide">
        <span>审批备注 / 驳回原因（驳回必填）</span>
        <textarea
          rows={2}
          value={comment}
          onChange={(event) => onCommentChange(event.target.value)}
          placeholder="批准可选填备注；驳回必须填写具体原因"
          maxLength={2000}
        />
      </label>
      <div className="pa-story__actions">
        <button
          type="button"
          className="pa-story__btn"
          data-primary="true"
          onClick={onApprove}
          disabled={approveReason !== null || !artifact}
          title={approveReason ?? undefined}
        >
          {busyApprove ? '批准中…' : `批准${label}`}
        </button>
        <button
          type="button"
          className="pa-story__btn"
          data-danger="true"
          onClick={onReject}
          disabled={rejectReason !== null || !artifact}
          title={rejectReason ?? undefined}
        >
          {busyReject ? '驳回中…' : `驳回${label}`}
        </button>
      </div>
      {approveReason && <p className="pa-story__hint">批准不可用：{approveReason}</p>}
      {rejectReason && <p className="pa-story__hint">驳回不可用：{rejectReason}</p>}
      <p className="pa-story__hint">审批会写入真实批准记录；修改并保存新修订后，原批准与下游产物批准会失效，需要重新审批。</p>
    </section>
  )
}

function ScriptTab({
  view,
}: {
  view: StoryEditorViewProps
}) {
  const {
    scriptResponse,
    scriptDraft,
    scriptDirty,
    scriptIssues,
    scriptTargetDuration,
    researchContext,
    generateScriptReason,
    saveScriptReason,
    approveScriptReason,
    rejectScriptReason,
    busy,
    onToast,
    onGenerateScript,
    onSaveScript,
    onResetScript,
    onScriptChange,
    onApplyPronunciationGuides,
    stageComments,
    onStageCommentChange,
    onApprove,
    onReject,
    dependencyScope,
  } = view
  const artifact = scriptResponse?.artifact ?? null
  const approvedLabel = dependencyScope.script.approvalLabel
  return (
    <section className="pa-story__tab" role="tabpanel" aria-label="剧本">
      <div className="pa-story__toolbar">
        <div>
          <h4>逐段剧本文案</h4>
          <p className="pa-story__hint">
            {scriptResponse
              ? `当前剧本修订 r${scriptResponse.scriptRevision} · ${approvedLabel}${scriptResponse.artifactHash ? ` · 哈希 ${scriptResponse.artifactHash.slice(0, 12)}…` : ''}`
              : '尚未生成剧本。'}
            {' '}目标时长 {scriptTargetDuration !== null ? `${scriptTargetDuration} 秒` : '未设置'}；保存时 Host TTS 会重新实测并重算时间码（±10% 容差）。
          </p>
        </div>
        <div className="pa-story__actions">
          <button
            type="button"
            className="pa-story__btn"
            onClick={onGenerateScript}
            disabled={generateScriptReason !== null || busy !== null}
            title={generateScriptReason ?? undefined}
          >
            {busy === 'generate:script' ? '生成中…' : '生成 / 重新生成剧本'}
          </button>
        </div>
      </div>
      {generateScriptReason && <p className="pa-story__hint">生成剧本不可用：{generateScriptReason}</p>}
      {!scriptDraft ? (
        <p className="pa-story__empty">尚未生成剧本。请先批准研究简报与创意方案，然后生成剧本并审批。</p>
      ) : (
        <>
          <div className="pa-story__dirty-bar" data-dirty={scriptDirty}>
            <span>
              {scriptDirty
                ? '剧本有未保存修改：保存后生成新的待审批修订，分镜计划与素材清单的旧批准将失效。'
                : '剧本内容已与最新修订同步。'}
            </span>
            <div className="pa-story__actions">
              <button
                type="button"
                className="pa-story__btn"
                data-primary="true"
                onClick={onSaveScript}
                disabled={saveScriptReason !== null || busy !== null}
                title={saveScriptReason ?? undefined}
              >
                {busy === 'save:script' ? '保存中…' : '保存剧本修订'}
              </button>
              <button type="button" className="pa-story__btn" onClick={onResetScript} disabled={!scriptDirty || busy !== null}>
                撤销未保存修改
              </button>
            </div>
          </div>
          {scriptDirty && saveScriptReason && <p className="pa-story__hint">保存不可用：{saveScriptReason}</p>}

          <div className="pa-story__grid">
            <label className="pa-story__field">
              <span>剧本标题</span>
              <input
                type="text"
                value={scriptDraft.title}
                onChange={(event) => onScriptChange(updateScriptFields(scriptDraft, { title: event.target.value }))}
              />
            </label>
            <label className="pa-story__field">
              <span>版本 version</span>
              <input
                type="text"
                value={scriptDraft.version}
                onChange={(event) => onScriptChange(updateScriptFields(scriptDraft, { version: event.target.value }))}
              />
            </label>
            <label className="pa-story__field">
              <span>总时长（秒，保存时由 TTS 重算）</span>
              <input
                type="number"
                min={1}
                step={0.1}
                value={String(scriptDraft.total_duration_seconds)}
                onChange={(event) => onScriptChange(updateScriptFields(scriptDraft, { total_duration_seconds: numberInputValue(event.target.value) }))}
              />
            </label>
          </div>

          <fieldset className="pa-story__fieldset">
            <legend>整体声音表演 voice_performance</legend>
            <div className="pa-story__grid">
              <label className="pa-story__field">
                <span>表演意图 performance_intent</span>
                <input
                  type="text"
                  value={scriptDraft.voice_performance.performance_intent}
                  onChange={(event) => onScriptChange(updateScriptVoice(scriptDraft, { performance_intent: event.target.value }))}
                />
              </label>
              <label className="pa-story__field">
                <span>节奏配置 pacing_profile</span>
                <select
                  value={scriptDraft.voice_performance.pacing_profile}
                  onChange={(event) => onScriptChange(updateScriptVoice(scriptDraft, { pacing_profile: event.target.value }))}
                >
                  {SCRIPT_PACES.map((pace) => (
                    <option key={pace} value={pace}>{SCRIPT_PACE_LABELS[pace] ?? pace}</option>
                  ))}
                  {!(SCRIPT_PACES as readonly string[]).includes(scriptDraft.voice_performance.pacing_profile) && (
                    <option value={scriptDraft.voice_performance.pacing_profile}>{scriptDraft.voice_performance.pacing_profile || '未设置'}</option>
                  )}
                </select>
              </label>
              <label className="pa-story__field">
                <span>能量曲线 energy_curve</span>
                <input
                  type="text"
                  value={scriptDraft.voice_performance.energy_curve}
                  onChange={(event) => onScriptChange(updateScriptVoice(scriptDraft, { energy_curve: event.target.value }))}
                />
              </label>
              <label className="pa-story__field">
                <span>停顿策略 pause_policy</span>
                <input
                  type="text"
                  value={scriptDraft.voice_performance.pause_policy}
                  onChange={(event) => onScriptChange(updateScriptVoice(scriptDraft, { pause_policy: event.target.value }))}
                />
              </label>
              <label className="pa-story__field">
                <span>试听段落 sample_section_id</span>
                <select
                  value={scriptDraft.voice_performance.sample_section_id}
                  onChange={(event) => onScriptChange(updateScriptVoice(scriptDraft, { sample_section_id: event.target.value }))}
                >
                  <option value="">未选择</option>
                  {scriptDraft.sections.map((section) => (
                    <option key={section.id} value={section.id}>{section.id} · {section.label || '未命名段落'}</option>
                  ))}
                </select>
              </label>
            </div>
          </fieldset>

          <ValidationList
            issues={scriptIssues}
            onToast={onToast}
            emptyText="字段、时间与引用校验通过，可保存剧本修订。"
            copyText={formatScriptValidationCopy(scriptIssues)}
            title="剧本校验"
          />
          {!researchContext.loaded && (
            <p className="pa-story__hint">
              研究简报引用信息不可用，前端跳过引用完整性校验；Host 保存时仍会强制校验授权来源与数据点引用。
            </p>
          )}

          <datalist id="pa-story-authorized-sources">
            {researchContext.authorizedUrls.map((url) => (
              <option key={url} value={url} />
            ))}
          </datalist>

          <div className="pa-story__cards">
            {scriptDraft.sections.map((section, sectionIndex) => {
              const sectionIssues = scriptIssues.filter((issue) => issue.sectionId === section.id)
              const sectionErrors = blockingIssues(sectionIssues).length
              const tokens = extractPronunciationTokens(section.text)
              const guideWords = new Set(section.pronunciation_guides.map((guide) => guide.word.trim().toLowerCase()))
              const missingTokens = tokens.filter((token) => !guideWords.has(token.toLowerCase()))
              const arcRole = detectArcRole(section)
              return (
                <article
                  key={`${section.id}-${sectionIndex}`}
                  className="pa-story__card"
                  data-section-id={section.id}
                  aria-label={`段落 ${section.label || section.id}`}
                >
                  <header className="pa-story__card-head">
                    <span className="pa-story__index" aria-hidden="true">{sectionIndex + 1}</span>
                    <strong>{section.label || '未命名段落'}</strong>
                    <span className="pa-story__mono">{section.id || '未填写 ID'}</span>
                    <span className="pa-story__chip">时间 {section.start_seconds}s – {section.end_seconds}s（TTS 重算）</span>
                    <span className="pa-story__chip" data-tone={arcRole ? 'active' : 'neutral'}>弧线 {arcRole ?? '未识别'}</span>
                    {sectionErrors > 0 && <span className="pa-story__chip" data-tone="danger">{sectionErrors} 项错误</span>}
                  </header>
                  <div className="pa-story__grid">
                    <label className="pa-story__field">
                      <span>段落 ID</span>
                      <input
                        type="text"
                        value={section.id}
                        onChange={(event) => onScriptChange(updateScriptSection(scriptDraft, sectionIndex, { id: event.target.value }))}
                      />
                    </label>
                    <label className="pa-story__field">
                      <span>段落标题</span>
                      <input
                        type="text"
                        value={section.label}
                        onChange={(event) => onScriptChange(updateScriptSection(scriptDraft, sectionIndex, { label: event.target.value }))}
                      />
                    </label>
                    <label className="pa-story__field pa-story__field--wide">
                      <span>关联研究来源 source_ref（需为研究简报授权 URL，可留空）</span>
                      <input
                        type="url"
                        list="pa-story-authorized-sources"
                        value={section.source_ref ?? ''}
                        placeholder="例如研究简报 sources/data_points 中已授权的 URL"
                        onChange={(event) => {
                          const value = event.target.value
                          onScriptChange(updateScriptSection(scriptDraft, sectionIndex, { source_ref: value }))
                        }}
                      />
                    </label>
                    <label className="pa-story__field pa-story__field--wide">
                      <span>口播文案</span>
                      <textarea
                        rows={6}
                        value={section.text}
                        onChange={(event) => onScriptChange(updateScriptSection(scriptDraft, sectionIndex, { text: event.target.value }))}
                      />
                    </label>
                    <label className="pa-story__field pa-story__field--wide">
                      <span>播报指示 speaker_directions</span>
                      <textarea
                        rows={2}
                        value={section.speaker_directions}
                        onChange={(event) => onScriptChange(updateScriptSection(scriptDraft, sectionIndex, { speaker_directions: event.target.value }))}
                      />
                    </label>
                  </div>

                  <fieldset className="pa-story__fieldset">
                    <legend>播报细节 delivery_cues（至少 2 项具体字段）</legend>
                    <div className="pa-story__grid pa-story__grid--3">
                      <label className="pa-story__field">
                        <span>语速 pace</span>
                        <select
                          value={section.delivery_cues.pace ?? ''}
                          onChange={(event) => onScriptChange(updateScriptDeliveryCues(scriptDraft, sectionIndex, {
                            pace: event.target.value || undefined,
                          }))}
                        >
                          <option value="">未设置</option>
                          {SCRIPT_PACES.map((pace) => (
                            <option key={pace} value={pace}>{SCRIPT_PACE_LABELS[pace] ?? pace}</option>
                          ))}
                        </select>
                      </label>
                      <label className="pa-story__field">
                        <span>能量 energy</span>
                        <input
                          type="text"
                          value={section.delivery_cues.energy ?? ''}
                          onChange={(event) => onScriptChange(updateScriptDeliveryCues(scriptDraft, sectionIndex, {
                            energy: event.target.value || undefined,
                          }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>重读词 emphasis_words（逗号/换行分隔）</span>
                        <input
                          type="text"
                          value={(section.delivery_cues.emphasis_words ?? []).join('、')}
                          onChange={(event) => onScriptChange(setSectionEmphasisWords(scriptDraft, sectionIndex, event.target.value))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>段前停顿（秒）</span>
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          value={section.delivery_cues.pause_before_seconds ?? ''}
                          onChange={(event) => onScriptChange(updateScriptDeliveryCues(scriptDraft, sectionIndex, {
                            pause_before_seconds: optionalNumberInputValue(event.target.value),
                          }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>段后停顿（秒）</span>
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          value={section.delivery_cues.pause_after_seconds ?? ''}
                          onChange={(event) => onScriptChange(updateScriptDeliveryCues(scriptDraft, sectionIndex, {
                            pause_after_seconds: optionalNumberInputValue(event.target.value),
                          }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>播报说明 delivery_note</span>
                        <input
                          type="text"
                          value={section.delivery_cues.delivery_note ?? ''}
                          onChange={(event) => onScriptChange(updateScriptDeliveryCues(scriptDraft, sectionIndex, {
                            delivery_note: event.target.value || undefined,
                          }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>供应商文本 provider_text</span>
                        <input
                          type="text"
                          value={section.delivery_cues.provider_text ?? ''}
                          onChange={(event) => onScriptChange(updateScriptDeliveryCues(scriptDraft, sectionIndex, {
                            provider_text: event.target.value || undefined,
                          }))}
                        />
                      </label>
                    </div>
                  </fieldset>

                  <fieldset className="pa-story__fieldset">
                    <legend>视觉增强提示 enhancement_cues（至少 1 条）</legend>
                    {section.enhancement_cues.length === 0 && <p className="pa-story__hint">暂无增强提示，请添加至少 1 条。</p>}
                    <div className="pa-story__rows">
                      {section.enhancement_cues.map((cue, cueIndex) => (
                        <div key={cueIndex} className="pa-story__row">
                          <label className="pa-story__field">
                            <span>类型</span>
                            <select
                              value={cue.type}
                              onChange={(event) => onScriptChange(updateEnhancementCue(scriptDraft, sectionIndex, cueIndex, { type: event.target.value }))}
                            >
                              {ENHANCEMENT_CUE_TYPES.map((type) => (
                                <option key={type} value={type}>{ENHANCEMENT_CUE_LABELS[type] ?? type}</option>
                              ))}
                              {!(ENHANCEMENT_CUE_TYPES as readonly string[]).includes(cue.type) && (
                                <option value={cue.type}>{cue.type}</option>
                              )}
                            </select>
                          </label>
                          <label className="pa-story__field pa-story__field--grow">
                            <span>描述</span>
                            <input
                              type="text"
                              value={cue.description}
                              onChange={(event) => onScriptChange(updateEnhancementCue(scriptDraft, sectionIndex, cueIndex, { description: event.target.value }))}
                            />
                          </label>
                          <label className="pa-story__field">
                            <span>时间点（秒）</span>
                            <input
                              type="number"
                              step={0.1}
                              min={0}
                              value={cue.timestamp_seconds ?? ''}
                              onChange={(event) => onScriptChange(updateEnhancementCue(scriptDraft, sectionIndex, cueIndex, {
                                timestamp_seconds: optionalNumberInputValue(event.target.value),
                              }))}
                            />
                          </label>
                          <button
                            type="button"
                            className="pa-story__icon-btn"
                            aria-label={`移除第 ${sectionIndex + 1} 段增强提示 ${cueIndex + 1}`}
                            onClick={() => onScriptChange(removeEnhancementCue(scriptDraft, sectionIndex, cueIndex))}
                          >
                            <Trash aria-hidden="true" size={15} />
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="pa-story__btn"
                      onClick={() => onScriptChange(addEnhancementCue(scriptDraft, sectionIndex))}
                    >
                      <Plus aria-hidden="true" size={15} />
                      <span>添加增强提示</span>
                    </button>
                  </fieldset>

                  <fieldset className="pa-story__fieldset">
                    <legend>发音指南 pronunciation_guides（数字百分比与全大写缩写需覆盖）</legend>
                    <p className="pa-story__hint">
                      文本中的待覆盖词：{tokens.length > 0 ? tokens.join('、') : '无'}
                      {tokens.length > 0 && (missingTokens.length > 0 ? `；缺少发音指南：${missingTokens.join('、')}` : '；已全部覆盖')}
                    </p>
                    <div className="pa-story__rows">
                      {section.pronunciation_guides.map((guide, guideIndex) => (
                        <div key={guideIndex} className="pa-story__row">
                          <label className="pa-story__field">
                            <span>词 / 记号</span>
                            <input
                              type="text"
                              value={guide.word}
                              onChange={(event) => onScriptChange(updatePronunciationGuide(scriptDraft, sectionIndex, guideIndex, { word: event.target.value }))}
                            />
                          </label>
                          <label className="pa-story__field pa-story__field--grow">
                            <span>读音 phonetic</span>
                            <input
                              type="text"
                              value={guide.phonetic}
                              onChange={(event) => onScriptChange(updatePronunciationGuide(scriptDraft, sectionIndex, guideIndex, { phonetic: event.target.value }))}
                            />
                          </label>
                          <button
                            type="button"
                            className="pa-story__icon-btn"
                            aria-label={`移除第 ${sectionIndex + 1} 段发音指南 ${guideIndex + 1}`}
                            onClick={() => onScriptChange(removePronunciationGuide(scriptDraft, sectionIndex, guideIndex))}
                          >
                            <Trash aria-hidden="true" size={15} />
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="pa-story__actions">
                      <button
                        type="button"
                        className="pa-story__btn"
                        onClick={() => onScriptChange(addPronunciationGuide(scriptDraft, sectionIndex))}
                      >
                        <Plus aria-hidden="true" size={15} />
                        <span>添加发音指南</span>
                      </button>
                      <button
                        type="button"
                        className="pa-story__btn"
                        onClick={onApplyPronunciationGuides}
                        disabled={missingTokens.length === 0 && tokens.length === 0}
                      >
                        自动补齐发音指南
                      </button>
                    </div>
                  </fieldset>
                </article>
              )
            })}
          </div>

          <ApprovalBar
            stage="script"
            dependencyScope={dependencyScope}
            comment={stageComments.script}
            onCommentChange={(value) => onStageCommentChange('script', value)}
            onApprove={() => onApprove('script')}
            onReject={() => onReject('script')}
            approveReason={approveScriptReason}
            rejectReason={rejectScriptReason}
            busy={busy}
            onToast={onToast}
          />
        </>
      )}
      {!scriptDraft && (
        <ApprovalBar
          stage="script"
          dependencyScope={dependencyScope}
          comment={stageComments.script}
          onCommentChange={(value) => onStageCommentChange('script', value)}
          onApprove={() => onApprove('script')}
          onReject={() => onReject('script')}
          approveReason={approveScriptReason}
          rejectReason={rejectScriptReason}
          busy={busy}
          onToast={onToast}
        />
      )}
    </section>
  )
}

function SceneAssetRow({
  sceneId,
  asset,
  sceneIndex,
  assetIndex,
  draft,
  availableAssetProviders,
  onScenePlanChange,
}: {
  sceneId: string
  asset: {
    type: string
    description: string
    source: string
    tool?: string
    provider?: string
  }
  assetIndex: number
  sceneIndex: number
  draft: ScenePlanDraft
  availableAssetProviders: Record<string, string>
  onScenePlanChange: (draft: ScenePlanDraft) => void
}) {
  const typeOptions = getAssetTypeOptions(availableAssetProviders)
  const tools = ASSET_TOOL_ALLOWLIST[asset.type] ?? []
  return (
    <div className="pa-story__asset-row" data-asset-type={asset.type}>
      <label className="pa-story__field">
        <span>替换素材类型</span>
        <select
          aria-label={`替换镜头 ${sceneId} 素材 ${assetIndex + 1} 的类型`}
          value={asset.type}
          onChange={(event) => onScenePlanChange(replaceSceneRequiredAsset(draft, sceneIndex, assetIndex, event.target.value, availableAssetProviders))}
        >
          {typeOptions.map((option) => (
            <option key={option.type} value={option.type}>
              {option.label}{option.available ? '' : '（供应商未配置）'}
            </option>
          ))}
          {!typeOptions.some((option) => option.type === asset.type) && (
            <option value={asset.type}>{ASSET_TYPE_LABELS[asset.type] ?? asset.type}</option>
          )}
        </select>
      </label>
      <label className="pa-story__field">
        <span>素材来源</span>
        <select
          value={asset.source}
          onChange={(event) => onScenePlanChange(updateSceneRequiredAsset(draft, sceneIndex, assetIndex, { source: event.target.value }))}
        >
          {ASSET_SOURCES.map((source) => (
            <option key={source} value={source}>{ASSET_SOURCE_LABELS[source] ?? source}</option>
          ))}
          {!(ASSET_SOURCES as readonly string[]).includes(asset.source) && (
            <option value={asset.source}>{asset.source}</option>
          )}
        </select>
      </label>
      <label className="pa-story__field">
        <span>工具</span>
        <select
          value={asset.tool ?? ''}
          onChange={(event) => {
            const nextTool = event.target.value
            onScenePlanChange(updateSceneRequiredAsset(draft, sceneIndex, assetIndex, {
              tool: nextTool,
              provider: nextTool ? (availableAssetProviders[nextTool] ?? '') : '',
            }))
          }}
        >
          <option value="">未设置</option>
          {tools.map((tool) => (
            <option key={tool} value={tool}>
              {ASSET_TOOL_LABELS[tool] ?? tool}{availableAssetProviders[tool] ? ` · ${availableAssetProviders[tool]}` : '（未配置）'}
            </option>
          ))}
          {asset.tool && !tools.includes(asset.tool) && (
            <option value={asset.tool}>{asset.tool}</option>
          )}
        </select>
      </label>
      <p className="pa-story__hint pa-story__field--grow">
        供应商：{asset.tool ? (availableAssetProviders[asset.tool] ?? asset.provider ?? '未配置') : (asset.provider ?? '未设置')}
        {asset.tool && !availableAssetProviders[asset.tool] ? '（当前工具无可用供应商，保存将失败）' : ''}
      </p>
      <label className="pa-story__field pa-story__field--wide">
        <span>素材描述</span>
        <input
          type="text"
          value={asset.description}
          onChange={(event) => onScenePlanChange(updateSceneRequiredAsset(draft, sceneIndex, assetIndex, { description: event.target.value }))}
        />
      </label>
      <button
        type="button"
        className="pa-story__icon-btn"
        aria-label={`移除镜头 ${sceneId} 素材 ${assetIndex + 1}`}
        onClick={() => onScenePlanChange(removeSceneRequiredAsset(draft, sceneIndex, assetIndex))}
      >
        <Trash aria-hidden="true" size={15} />
      </button>
    </div>
  )
}

function ScenePlanTab({ view }: { view: StoryEditorViewProps }) {
  const {
    scenePlanResponse,
    scenePlanDraft,
    scenePlanDirty,
    scenePlanIssues,
    scenePlanContext,
    availableAssetProviders,
    manifest,
    assetsResponse,
    generateScenePlanReason,
    saveScenePlanReason,
    approveScenePlanReason,
    rejectScenePlanReason,
    regenerateBlockReason,
    busy,
    onToast,
    onGenerateScenePlan,
    onSaveScenePlan,
    onResetScenePlan,
    onScenePlanChange,
    onRegenerateScene,
    stageComments,
    onStageCommentChange,
    onApprove,
    onReject,
    dependencyScope,
  } = view
  const providerEntries = Object.entries(availableAssetProviders)
  const options = getAssetTypeOptions(availableAssetProviders)
  const addable = options.filter((option) => option.available)
  return (
    <section className="pa-story__tab" role="tabpanel" aria-label="分镜计划">
      <div className="pa-story__toolbar">
        <div>
          <h4>时间轴式镜头卡片</h4>
          <p className="pa-story__hint">
            {scenePlanResponse
              ? `当前分镜修订 r${scenePlanResponse.scenePlanRevision} · ${dependencyScope.scenePlan.approvalLabel} · 共 ${scenePlanDraft?.scenes.length ?? 0} 个镜头`
              : '尚未生成分镜计划。'}
            {' '}时间轴须连续覆盖剧本段落；单镜头重新生成只重做该镜头视觉资产并保留无关资产。
          </p>
        </div>
        <div className="pa-story__actions">
          <button
            type="button"
            className="pa-story__btn"
            onClick={onGenerateScenePlan}
            disabled={generateScenePlanReason !== null || busy !== null}
            title={generateScenePlanReason ?? undefined}
          >
            {busy === 'generate:scene_plan' ? '生成中…' : '生成 / 重新生成分镜计划'}
          </button>
        </div>
      </div>
      {generateScenePlanReason && <p className="pa-story__hint">生成分镜不可用：{generateScenePlanReason}</p>}
      <div className="pa-story__providers">
        <span className="pa-story__hint">可用素材工具供应商：</span>
        {providerEntries.length === 0 ? (
          <span className="pa-story__chip" data-tone="warning">未检测到可用工具供应商</span>
        ) : (
          providerEntries.map(([tool, provider]) => (
            <span key={tool} className="pa-story__chip" data-tone="success">
              {ASSET_TOOL_LABELS[tool] ?? tool} → {provider}
            </span>
          ))
        )}
      </div>
      {!scenePlanDraft ? (
        <p className="pa-story__empty">尚未生成分镜计划。请先批准最新剧本，再生成分镜计划并审批。</p>
      ) : (
        <>
          <div className="pa-story__dirty-bar" data-dirty={scenePlanDirty}>
            <span>
              {scenePlanDirty
                ? '分镜计划有未保存修改：保存后生成新的待审批修订，原分镜批准与素材清单旧批准将失效。'
                : '分镜计划已与最新修订同步。'}
            </span>
            <div className="pa-story__actions">
              <button
                type="button"
                className="pa-story__btn"
                data-primary="true"
                onClick={onSaveScenePlan}
                disabled={saveScenePlanReason !== null || busy !== null}
                title={saveScenePlanReason ?? undefined}
              >
                {busy === 'save:scene_plan' ? '保存中…' : '保存分镜修订'}
              </button>
              <button type="button" className="pa-story__btn" onClick={onResetScenePlan} disabled={!scenePlanDirty || busy !== null}>
                撤销未保存修改
              </button>
            </div>
          </div>
          {scenePlanDirty && saveScenePlanReason && <p className="pa-story__hint">保存不可用：{saveScenePlanReason}</p>}

          <label className="pa-story__field pa-story__field--wide">
            <span>风格手册 style_playbook</span>
            <textarea
              rows={2}
              value={scenePlanDraft.style_playbook ?? ''}
              onChange={(event) => onScenePlanChange(updateScenePlanFields(scenePlanDraft, { style_playbook: event.target.value }))}
            />
          </label>

          <ValidationList
            issues={scenePlanIssues}
            onToast={onToast}
            emptyText="镜头结构、时间轴、引用、工具供应商与多样性校验通过，可保存分镜修订。"
            copyText={scenePlanIssues.map((issue) => `[${issue.severity === 'error' ? '错误' : '提示'}] ${issue.code}：${issue.message}`).join('\n') || '分镜计划校验通过'}
            title="分镜校验"
          />

          <datalist id="pa-story-character-refs">
            {scenePlanContext.characterReferences.map((ref) => (
              <option key={ref.id} value={ref.id}>{ref.name ?? ref.id}</option>
            ))}
          </datalist>

          <ol className="pa-story__timeline">
            {scenePlanDraft.scenes.map((scene, sceneIndex) => {
              const sceneIssues = scenePlanIssues.filter((issue) => issue.sceneId === scene.id)
              const sceneErrors = blockingIssues(sceneIssues).length
              const generated = assetsForScene(manifest, scene.id)
              const deferred = deferredAssetsForScene(manifest, scene.id)
              const regenInfo = manifest.regeneration?.sceneId === scene.id ? manifest.regeneration : null
              const isCharacterScene = scene.type === 'character_scene' || scene.type === 'talking_head'
              return (
                <li key={`${scene.id}-${sceneIndex}`} className="pa-story__shot" data-scene-id={scene.id}>
                  <div className="pa-story__shot-rail" aria-hidden="true">
                    <span className="pa-story__shot-index">{sceneIndex + 1}</span>
                    <span className="pa-story__shot-time">{scene.start_seconds}s</span>
                  </div>
                  <div className="pa-story__shot-body">
                    <header className="pa-story__card-head">
                      <strong>{scene.id || '未命名镜头'}</strong>
                      <span className="pa-story__chip">{scene.type}</span>
                      <span className="pa-story__chip">时间 {scene.start_seconds}s – {scene.end_seconds}s</span>
                      <span className="pa-story__chip">{scene.narrative_role}</span>
                      {scene.hero_moment && <span className="pa-story__chip" data-tone="active">高光镜头</span>}
                      {sceneErrors > 0 && <span className="pa-story__chip" data-tone="danger">{sceneErrors} 项错误</span>}
                      <span className="pa-story__chip" data-tone={assetsResponse ? 'neutral' : 'warning'}>
                        本镜头素材 {generated.length} 项
                      </span>
                    </header>
                    <div className="pa-story__grid">
                      <label className="pa-story__field">
                        <span>镜头 ID</span>
                        <input
                          type="text"
                          value={scene.id}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { id: event.target.value }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>镜头类型</span>
                        <select
                          value={scene.type}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { type: event.target.value }))}
                        >
                          {SCENE_TYPES.map((type) => (
                            <option key={type} value={type}>{type}</option>
                          ))}
                          {!(SCENE_TYPES as readonly string[]).includes(scene.type) && (
                            <option value={scene.type}>{scene.type}</option>
                          )}
                        </select>
                      </label>
                      <label className="pa-story__field">
                        <span>对应剧本段落</span>
                        <select
                          value={scene.script_section_id}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { script_section_id: event.target.value }))}
                        >
                          <option value="">未选择</option>
                          {scenePlanContext.scriptSections.map((section) => (
                            <option key={section.id} value={section.id}>{section.id}（{section.start}s–{section.end}s）</option>
                          ))}
                          {scene.script_section_id && !scenePlanContext.scriptSections.some((section) => section.id === scene.script_section_id) && (
                            <option value={scene.script_section_id}>{scene.script_section_id}</option>
                          )}
                        </select>
                      </label>
                      <label className="pa-story__field">
                        <span>叙事角色 narrative_role</span>
                        <select
                          value={scene.narrative_role}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { narrative_role: event.target.value }))}
                        >
                          {NARRATIVE_ROLES.map((role) => (
                            <option key={role} value={role}>{role}</option>
                          ))}
                          {!(NARRATIVE_ROLES as readonly string[]).includes(scene.narrative_role) && (
                            <option value={scene.narrative_role}>{scene.narrative_role}</option>
                          )}
                        </select>
                      </label>
                      <label className="pa-story__field">
                        <span>开始时间（秒）</span>
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          value={String(scene.start_seconds)}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { start_seconds: numberInputValue(event.target.value) }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>结束时间（秒）</span>
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          value={String(scene.end_seconds)}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { end_seconds: numberInputValue(event.target.value) }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>信息职责 information_role</span>
                        <input
                          type="text"
                          value={scene.information_role}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { information_role: event.target.value }))}
                        />
                      </label>
                      <label className="pa-story__field pa-story__check">
                        <input
                          type="checkbox"
                          checked={scene.hero_moment}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { hero_moment: event.target.checked }))}
                        />
                        <span>标记为高光镜头 hero_moment</span>
                      </label>
                      <label className="pa-story__field pa-story__field--wide">
                        <span>镜头描述</span>
                        <textarea
                          rows={3}
                          value={scene.description}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { description: event.target.value }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>构图 framing</span>
                        <input
                          type="text"
                          value={scene.framing}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { framing: event.target.value }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>运动 movement</span>
                        <input
                          type="text"
                          value={scene.movement}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { movement: event.target.value }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>入场转场 transition_in</span>
                        <input
                          type="text"
                          value={scene.transition_in}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { transition_in: event.target.value }))}
                        />
                      </label>
                      <label className="pa-story__field">
                        <span>出场转场 transition_out</span>
                        <input
                          type="text"
                          value={scene.transition_out}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { transition_out: event.target.value }))}
                        />
                      </label>
                      <label className="pa-story__field pa-story__field--wide">
                        <span>叠加说明 overlay_notes</span>
                        <input
                          type="text"
                          value={scene.overlay_notes}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { overlay_notes: event.target.value }))}
                        />
                      </label>
                      <label className="pa-story__field pa-story__field--wide">
                        <span>镜头意图 shot_intent</span>
                        <textarea
                          rows={2}
                          value={scene.shot_intent}
                          onChange={(event) => onScenePlanChange(updateScenePlanScene(scenePlanDraft, sceneIndex, { shot_intent: event.target.value }))}
                        />
                      </label>
                      <label className="pa-story__field pa-story__field--wide">
                        <span>质感关键词 texture_keywords（逗号/换行分隔）</span>
                        <input
                          type="text"
                          value={scene.texture_keywords.join('、')}
                          onChange={(event) => onScenePlanChange(updateSceneTextureKeywords(scenePlanDraft, sceneIndex, event.target.value))}
                        />
                      </label>
                    </div>

                    <fieldset className="pa-story__fieldset">
                      <legend>镜头语言 shot_language</legend>
                      <div className="pa-story__grid pa-story__grid--3">
                        <label className="pa-story__field">
                          <span>景别 shot_size</span>
                          <select
                            value={scene.shot_language.shot_size}
                            onChange={(event) => onScenePlanChange(updateSceneShotLanguage(scenePlanDraft, sceneIndex, { shot_size: event.target.value }))}
                          >
                            {SHOT_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                            {!(SHOT_SIZES as readonly string[]).includes(scene.shot_language.shot_size) && (
                              <option value={scene.shot_language.shot_size}>{scene.shot_language.shot_size}</option>
                            )}
                          </select>
                        </label>
                        <label className="pa-story__field">
                          <span>运镜 camera_movement</span>
                          <select
                            value={scene.shot_language.camera_movement}
                            onChange={(event) => onScenePlanChange(updateSceneShotLanguage(scenePlanDraft, sceneIndex, { camera_movement: event.target.value }))}
                          >
                            {CAMERA_MOVEMENTS.map((movement) => <option key={movement} value={movement}>{movement}</option>)}
                            {!(CAMERA_MOVEMENTS as readonly string[]).includes(scene.shot_language.camera_movement) && (
                              <option value={scene.shot_language.camera_movement}>{scene.shot_language.camera_movement}</option>
                            )}
                          </select>
                        </label>
                        <label className="pa-story__field">
                          <span>焦距 lens_mm</span>
                          <select
                            value={String(scene.shot_language.lens_mm)}
                            onChange={(event) => onScenePlanChange(updateSceneShotLanguage(scenePlanDraft, sceneIndex, { lens_mm: numberInputValue(event.target.value) }))}
                          >
                            {LENS_OPTIONS.map((lens) => <option key={lens} value={lens}>{lens} mm</option>)}
                            {!LENS_OPTIONS.includes(scene.shot_language.lens_mm as (typeof LENS_OPTIONS)[number]) && (
                              <option value={String(scene.shot_language.lens_mm)}>{scene.shot_language.lens_mm} mm</option>
                            )}
                          </select>
                        </label>
                        <label className="pa-story__field">
                          <span>主光 lighting_key</span>
                          <select
                            value={scene.shot_language.lighting_key}
                            onChange={(event) => onScenePlanChange(updateSceneShotLanguage(scenePlanDraft, sceneIndex, { lighting_key: event.target.value }))}
                          >
                            {LIGHTING_KEYS.map((key) => <option key={key} value={key}>{key}</option>)}
                            {!(LIGHTING_KEYS as readonly string[]).includes(scene.shot_language.lighting_key) && (
                              <option value={scene.shot_language.lighting_key}>{scene.shot_language.lighting_key}</option>
                            )}
                          </select>
                        </label>
                        <label className="pa-story__field">
                          <span>景深 depth_of_field</span>
                          <select
                            value={scene.shot_language.depth_of_field}
                            onChange={(event) => onScenePlanChange(updateSceneShotLanguage(scenePlanDraft, sceneIndex, { depth_of_field: event.target.value }))}
                          >
                            {DEPTH_OF_FIELD.map((dof) => <option key={dof} value={dof}>{dof}</option>)}
                            {!(DEPTH_OF_FIELD as readonly string[]).includes(scene.shot_language.depth_of_field) && (
                              <option value={scene.shot_language.depth_of_field}>{scene.shot_language.depth_of_field}</option>
                            )}
                          </select>
                        </label>
                        <label className="pa-story__field">
                          <span>色温 color_temperature</span>
                          <select
                            value={scene.shot_language.color_temperature}
                            onChange={(event) => onScenePlanChange(updateSceneShotLanguage(scenePlanDraft, sceneIndex, { color_temperature: event.target.value }))}
                          >
                            {COLOR_TEMPERATURES.map((temp) => <option key={temp} value={temp}>{temp}</option>)}
                            {!(COLOR_TEMPERATURES as readonly string[]).includes(scene.shot_language.color_temperature) && (
                              <option value={scene.shot_language.color_temperature}>{scene.shot_language.color_temperature}</option>
                            )}
                          </select>
                        </label>
                      </div>
                    </fieldset>

                    <fieldset className="pa-story__fieldset">
                      <legend>必备素材与素材替换 required_assets</legend>
                      {scene.required_assets.length === 0 && <p className="pa-story__hint">该镜头没有必备素材，请至少添加 1 项。</p>}
                      <div className="pa-story__rows">
                        {scene.required_assets.map((asset, assetIndex) => (
                          <SceneAssetRow
                            key={assetIndex}
                            sceneId={scene.id}
                            asset={asset}
                            sceneIndex={sceneIndex}
                            assetIndex={assetIndex}
                            draft={scenePlanDraft}
                            availableAssetProviders={availableAssetProviders}
                            onScenePlanChange={onScenePlanChange}
                          />
                        ))}
                      </div>
                      <div className="pa-story__actions">
                        {addable.length === 0 && <span className="pa-story__hint">未检测到可用素材工具供应商，无法安全预设新素材。</span>}
                        {addable.map((option) => (
                          <button
                            key={option.type}
                            type="button"
                            className="pa-story__btn"
                            onClick={() => onScenePlanChange(addSceneRequiredAsset(scenePlanDraft, sceneIndex, option.type, availableAssetProviders))}
                          >
                            <Plus aria-hidden="true" size={15} />
                            <span>添加素材：{option.label}</span>
                          </button>
                        ))}
                      </div>
                    </fieldset>

                    {isCharacterScene ? (
                      <fieldset className="pa-story__fieldset">
                        <legend>角色动作 character_actions（角色镜头/口播镜头需要）</legend>
                        {scene.character_actions.length === 0 && (
                          <p className="pa-story__hint">该镜头类型需要角色动作并引用已登记的角色参考图。</p>
                        )}
                        <div className="pa-story__rows">
                          {scene.character_actions.map((action, actionIndex) => (
                            <div key={actionIndex} className="pa-story__row pa-story__row--wrap">
                              <label className="pa-story__field">
                                <span>角色 ID</span>
                                <input
                                  type="text"
                                  list="pa-story-character-refs"
                                  value={action.character_id}
                                  onChange={(event) => onScenePlanChange(updateSceneCharacterAction(scenePlanDraft, sceneIndex, actionIndex, { character_id: event.target.value }))}
                                />
                              </label>
                              <label className="pa-story__field">
                                <span>情绪</span>
                                <input
                                  type="text"
                                  value={action.emotion ?? ''}
                                  onChange={(event) => onScenePlanChange(updateSceneCharacterAction(scenePlanDraft, sceneIndex, actionIndex, { emotion: event.target.value }))}
                                />
                              </label>
                              <label className="pa-story__field pa-story__field--grow">
                                <span>动作序列（换行/逗号分隔）</span>
                                <textarea
                                  rows={2}
                                  value={action.action_sequence.join('\n')}
                                  onChange={(event) => onScenePlanChange(updateSceneCharacterAction(scenePlanDraft, sceneIndex, actionIndex, {
                                    action_sequence: splitListInput(event.target.value),
                                  }))}
                                />
                              </label>
                              <label className="pa-story__field">
                                <span>台词</span>
                                <input
                                  type="text"
                                  value={action.dialogue ?? ''}
                                  onChange={(event) => onScenePlanChange(updateSceneCharacterAction(scenePlanDraft, sceneIndex, actionIndex, { dialogue: event.target.value }))}
                                />
                              </label>
                              <label className="pa-story__field">
                                <span>目标</span>
                                <input
                                  type="text"
                                  value={action.target ?? ''}
                                  onChange={(event) => onScenePlanChange(updateSceneCharacterAction(scenePlanDraft, sceneIndex, actionIndex, { target: event.target.value }))}
                                />
                              </label>
                              <label className="pa-story__field">
                                <span>备注</span>
                                <input
                                  type="text"
                                  value={action.notes ?? ''}
                                  onChange={(event) => onScenePlanChange(updateSceneCharacterAction(scenePlanDraft, sceneIndex, actionIndex, { notes: event.target.value }))}
                                />
                              </label>
                              <button
                                type="button"
                                className="pa-story__icon-btn"
                                aria-label={`移除镜头 ${scene.id} 角色动作 ${actionIndex + 1}`}
                                onClick={() => onScenePlanChange(removeSceneCharacterAction(scenePlanDraft, sceneIndex, actionIndex))}
                              >
                                <Trash aria-hidden="true" size={15} />
                              </button>
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="pa-story__btn"
                          onClick={() => onScenePlanChange(addSceneCharacterAction(scenePlanDraft, sceneIndex, scenePlanContext.characterReferences[0]?.id ?? ''))}
                        >
                          <Plus aria-hidden="true" size={15} />
                          <span>添加角色动作</span>
                        </button>
                      </fieldset>
                    ) : (
                      <p className="pa-story__hint">该镜头类型不是角色/口播镜头，按校验规则不配置 character_actions。</p>
                    )}

                    <section className="pa-story__shot-assets" aria-label={`镜头 ${scene.id} 素材与单镜头重新生成`}>
                      <div className="pa-story__section-head">
                        <h5>镜头素材与单镜头重新生成</h5>
                        <span className="pa-story__chip" data-tone={generated.length > 0 ? 'success' : 'neutral'}>
                          已记录 {generated.length} 项 / 延后 {deferred.length} 项
                        </span>
                      </div>
                      {generated.length > 0 ? (
                        <ul className="pa-story__asset-list">
                          {generated.map((asset: ManifestAssetView) => (
                            <li key={asset.id}>
                              <strong className="pa-story__mono">{asset.id}</strong>
                              <span>{asset.type} · {asset.sourceTool}{asset.provider ? ` / ${asset.provider}` : ''}</span>
                              <span>费用 {formatUsd(asset.costUsd)}</span>
                              <span className="pa-story__mono pa-story__break">{asset.path}</span>
                              {asset.generationSummary && <span>{asset.generationSummary}</span>}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="pa-story__hint">
                          {assetsResponse ? '该镜头暂无已生成素材记录。' : '尚未生成素材清单；批准分镜计划后可生成素材。'}
                        </p>
                      )}
                      {deferred.length > 0 && (
                        <div className="pa-story__deferred">
                          <h6>延后素材 {deferred.length} 项</h6>
                          <ul>
                            {deferred.map((item, index) => (
                              <li key={`${item.type}-${index}`}>
                                {item.type} · {item.tool}{item.provider ? ` / ${item.provider}` : ''} · {item.reason || '未说明原因'}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {regenInfo && (
                        <div className="pa-story__regen-note" role="note">
                          <h6>最近一次单镜头重新生成</h6>
                          <p>
                            旧产物 {regenInfo.previousArtifactId ?? '未知'}（r{regenInfo.previousArtifactRevision ?? '—'}）→
                            新生成资产：{regenInfo.regeneratedAssetIds.length > 0 ? regenInfo.regeneratedAssetIds.join('、') : '无'}；
                            保留无关资产 {regenInfo.preservedAssetIds.length} 项；
                            替换资产：{regenInfo.replacedAssetIds.length > 0 ? regenInfo.replacedAssetIds.join('、') : '无'}。
                          </p>
                        </div>
                      )}
                      <div className="pa-story__actions">
                        <button
                          type="button"
                          className="pa-story__btn"
                          onClick={() => onRegenerateScene(scene.id)}
                          disabled={regenerateBlockReason !== null || busy !== null}
                          title={regenerateBlockReason ?? undefined}
                        >
                          {busy === `regen:${scene.id}` ? '单镜头重新生成中…' : '单镜头重新生成'}
                        </button>
                      </div>
                      {regenerateBlockReason && <p className="pa-story__hint">单镜头重新生成不可用：{regenerateBlockReason}</p>}
                      <p className="pa-story__hint">
                        仅重做当前镜头的视觉资产，其他镜头与朗读资产保持不变；生成新待审批修订后需重新审批素材清单。
                      </p>
                    </section>

                    {sceneIssues.length > 0 && (
                      <div className="pa-story__scene-issues" aria-label={`镜头 ${scene.id} 校验问题`}>
                        <h6>本镜头校验问题</h6>
                        <ul className="pa-story__issues">
                          {sceneIssues.map((issue, index) => (
                            <li key={`${issue.code}-${index}`} data-severity={issue.severity}>
                              <span className="pa-story__chip" data-tone={issue.severity === 'error' ? 'danger' : 'warning'}>
                                {issue.severity === 'error' ? '错误' : '提示'}
                              </span>
                              <span>{issue.message}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>

          <ApprovalBar
            stage="scene_plan"
            dependencyScope={dependencyScope}
            comment={stageComments.scene_plan}
            onCommentChange={(value) => onStageCommentChange('scene_plan', value)}
            onApprove={() => onApprove('scene_plan')}
            onReject={() => onReject('scene_plan')}
            approveReason={approveScenePlanReason}
            rejectReason={rejectScenePlanReason}
            busy={busy}
            onToast={onToast}
          />
        </>
      )}
      {!scenePlanDraft && (
        <ApprovalBar
          stage="scene_plan"
          dependencyScope={dependencyScope}
          comment={stageComments.scene_plan}
          onCommentChange={(value) => onStageCommentChange('scene_plan', value)}
          onApprove={() => onApprove('scene_plan')}
          onReject={() => onReject('scene_plan')}
          approveReason={approveScenePlanReason}
          rejectReason={rejectScenePlanReason}
          busy={busy}
          onToast={onToast}
        />
      )}
    </section>
  )
}

function AssetsTab({ view }: { view: StoryEditorViewProps }) {
  const {
    assetsResponse,
    manifest,
    generateAssetsReason,
    approveAssetsReason,
    rejectAssetsReason,
    busy,
    onToast,
    onGenerateAssets,
    stageComments,
    onStageCommentChange,
    onApprove,
    onReject,
    dependencyScope,
    onTabChange,
  } = view
  const artifact = assetsResponse?.artifact ?? dependencyScope.assets.latestArtifact
  return (
    <section className="pa-story__tab" role="tabpanel" aria-label="素材清单">
      <div className="pa-story__toolbar">
        <div>
          <h4>素材清单与费用</h4>
          <p className="pa-story__hint">
            {assetsResponse
              ? `当前素材清单修订 r${assetsResponse.assetManifestRevision} · ${dependencyScope.assets.approvalLabel} · 哈希 ${assetsResponse.artifactHash.slice(0, 12)}…`
              : '尚未生成素材清单。'}
            {' '}素材复用工作台本地素材与已有缓存；单镜头重新生成请前往“分镜计划”的镜头卡片。
          </p>
        </div>
        <div className="pa-story__actions">
          <button
            type="button"
            className="pa-story__btn"
            onClick={onGenerateAssets}
            disabled={generateAssetsReason !== null || busy !== null}
            title={generateAssetsReason ?? undefined}
          >
            {busy === 'generate:assets' ? '生成中…' : '生成 / 重新生成素材清单'}
          </button>
          <button type="button" className="pa-story__btn" onClick={() => onTabChange('scene_plan')}>
            前往分镜卡片单镜头重新生成
          </button>
        </div>
      </div>
      {generateAssetsReason && <p className="pa-story__hint">生成素材清单不可用：{generateAssetsReason}</p>}
      {!assetsResponse ? (
        <p className="pa-story__empty">尚未生成素材清单。请先批准最新分镜计划，再生成素材清单并审批。</p>
      ) : (
        <>
          <div className="pa-story__stats">
            <div><span>资产数</span><strong>{assetsResponse.assetCount ?? manifest.assets.length}</strong></div>
            <div><span>总费用</span><strong>{formatUsd(assetsResponse.totalCostUsd ?? manifest.totalCostUsd)}</strong></div>
            <div><span>新生成</span><strong>{assetsResponse.generatedCount ?? (manifest.generatedCount !== null ? manifest.generatedCount : '—')}</strong></div>
            <div><span>缓存命中</span><strong>{assetsResponse.cachedHits ?? (manifest.cachedHits !== null ? manifest.cachedHits : '—')}</strong></div>
            <div><span>延后</span><strong>{assetsResponse.deferredCount ?? manifest.deferredCount}</strong></div>
            <div><span>任务总数</span><strong>{manifest.totalTasks !== null ? manifest.totalTasks : '未提供'}</strong></div>
          </div>
          {manifest.totalTasks === null && (
            <p className="pa-story__hint">Host 未提供总任务数，不伪造完成百分比。</p>
          )}
          {manifest.regeneration && (
            <div className="pa-story__regen-note" role="note">
              <h6>最近一次单镜头重新生成</h6>
              <p>
                镜头 {manifest.regeneration.sceneId}：旧产物 {manifest.regeneration.previousArtifactId ?? '未知'}
                （r{manifest.regeneration.previousArtifactRevision ?? '—'}）；新生成资产：
                {manifest.regeneration.regeneratedAssetIds.length > 0 ? manifest.regeneration.regeneratedAssetIds.join('、') : '无'}；
                保留资产 {manifest.regeneration.preservedAssetIds.length} 项；
                替换资产：{manifest.regeneration.replacedAssetIds.length > 0 ? manifest.regeneration.replacedAssetIds.join('、') : '无'}。
              </p>
            </div>
          )}

          {manifest.samples.length > 0 && (
            <section className="pa-story__block" aria-label="样片">
              <h5>样片记录</h5>
              <ul className="pa-story__asset-list">
                {manifest.samples.map((sample, index) => (
                  <li key={`${sample.label}-${index}`}>
                    <strong>{sample.label}</strong>
                    <span>{sample.status}</span>
                    {sample.assetId && <span className="pa-story__mono">{sample.assetId}</span>}
                    {sample.path && <span className="pa-story__mono pa-story__break">{sample.path}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {manifest.sceneGroups.length > 0 && manifest.sceneGroups.map((group) => (
            <section key={group.sceneId} className="pa-story__block" aria-label={`镜头 ${group.sceneId} 素材`}>
              <div className="pa-story__section-head">
                <h5>镜头 {group.sceneId} 的素材（{group.assets.length}）</h5>
                <button type="button" className="pa-story__btn" onClick={() => onTabChange('scene_plan')}>
                  在镜头卡片中重新生成
                </button>
              </div>
              <ul className="pa-story__asset-list">
                {group.assets.map((asset) => (
                  <li key={asset.id}>
                    <strong className="pa-story__mono">{asset.id}</strong>
                    <span>{asset.type} · {asset.sourceTool}{asset.provider ? ` / ${asset.provider}` : ''}</span>
                    <span>{asset.format}{asset.resolution ? ` · ${asset.resolution}` : ''}{asset.durationSeconds !== null ? ` · ${asset.durationSeconds}s` : ''}</span>
                    <span>费用 {formatUsd(asset.costUsd)}</span>
                    <span className="pa-story__mono pa-story__break">{asset.path}</span>
                    {asset.generationSummary && <span>{asset.generationSummary}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {manifest.unassignedAssets.length > 0 && (
            <section className="pa-story__block" aria-label="未绑定镜头素材">
              <h5>未绑定镜头的素材（{manifest.unassignedAssets.length}）</h5>
              <ul className="pa-story__asset-list">
                {manifest.unassignedAssets.map((asset) => (
                  <li key={asset.id}>
                    <strong className="pa-story__mono">{asset.id}</strong>
                    <span>{asset.type} · {asset.sourceTool}</span>
                    <span>费用 {formatUsd(asset.costUsd)}</span>
                    <span className="pa-story__mono pa-story__break">{asset.path}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {manifest.deferredAssets.length > 0 && (
            <section className="pa-story__block" aria-label="延后素材">
              <h5>延后素材（{manifest.deferredAssets.length}）</h5>
              <ul className="pa-story__asset-list">
                {manifest.deferredAssets.map((item, index) => (
                  <li key={`${item.sceneId}-${item.type}-${index}`}>
                    <strong className="pa-story__mono">{item.sceneId}</strong>
                    <span>{item.type} · {item.tool}{item.provider ? ` / ${item.provider}` : ''}</span>
                    <span>{item.reason || '未说明原因'}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {manifest.assets.length === 0 && (
            <p className="pa-story__empty">素材清单中没有资产记录。</p>
          )}

          <ApprovalBar
            stage="assets"
            dependencyScope={dependencyScope}
            comment={stageComments.assets}
            onCommentChange={(value) => onStageCommentChange('assets', value)}
            onApprove={() => onApprove('assets')}
            onReject={() => onReject('assets')}
            approveReason={approveAssetsReason}
            rejectReason={rejectAssetsReason}
            busy={busy}
            onToast={onToast}
          />
        </>
      )}
      {!assetsResponse && artifact && (
        <p className="pa-story__hint">项目快照中存在素材清单产物 {artifact.id}，但阶段数据尚未加载或加载失败；请刷新重试。</p>
      )}
      {!assetsResponse && (
        <ApprovalBar
          stage="assets"
          dependencyScope={dependencyScope}
          comment={stageComments.assets}
          onCommentChange={(value) => onStageCommentChange('assets', value)}
          onApprove={() => onApprove('assets')}
          onReject={() => onReject('assets')}
          approveReason={approveAssetsReason}
          rejectReason={rejectAssetsReason}
          busy={busy}
          onToast={onToast}
        />
      )}
    </section>
  )
}

function VersionsTab({ view }: { view: StoryEditorViewProps }) {
  const {
    versionStage,
    versions,
    selectedVersionId,
    versionLoading,
    versionError,
    versionView,
    onVersionStageChange,
    onSelectVersion,
    onEditLatest,
    onRefreshProject,
    onToast,
  } = view
  return (
    <section className="pa-story__tab" role="tabpanel" aria-label="版本历史">
      <div className="pa-story__toolbar">
        <div>
          <h4>版本历史（只读）</h4>
          <p className="pa-story__hint">
            版本历史仅通过 Host 项目产物接口按 artifactId 读取，不构造或访问项目目录之外的文件路径；编辑前后修订可对照追溯。
          </p>
        </div>
        <div className="pa-story__stage-filter" role="group" aria-label="版本历史阶段">
          {STORY_STAGES.map((stage) => (
            <button
              key={stage.key}
              type="button"
              className="pa-story__btn"
              data-active={versionStage === stage.key}
              aria-pressed={versionStage === stage.key}
              onClick={() => onVersionStageChange(stage.key)}
            >
              {stage.label}
            </button>
          ))}
        </div>
      </div>
      {versions.length === 0 ? (
        <p className="pa-story__empty">该阶段还没有任何版本产物。</p>
      ) : (
        <div className="pa-story__versions">
          <ul className="pa-story__version-list" aria-label="版本列表">
            {versions.map((artifact) => {
              const isLatest = versions[0]?.id === artifact.id
              const selected = selectedVersionId === artifact.id
              return (
                <li key={artifact.id}>
                  <button
                    type="button"
                    className="pa-story__version-btn"
                    data-selected={selected}
                    aria-pressed={selected}
                    onClick={() => onSelectVersion(artifact.id)}
                  >
                    <span className="pa-story__version-rev">r{artifact.artifactRevision}</span>
                    <span className="pa-story__version-meta">
                      <strong>{artifact.relativePath}</strong>
                      <span>
                        {artifactApprovalLabel(artifact)} · {formatLocalTime(artifact.createdAt)}
                        {isLatest ? ' · 当前最新' : ''}
                      </span>
                    </span>
                    <span className="pa-story__chip" data-tone={approvalStatusTone(artifactApprovalStatus(artifact))}>
                      {approvalStatusLabel(artifactApprovalStatus(artifact))}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="pa-story__version-detail">
            {versionLoading && <p className="pa-story__hint" role="status">正在读取版本内容…</p>}
            {versionError && (
              <ErrorBlock error={versionError} onRefreshProject={onRefreshProject} onToast={onToast} title="读取版本失败" />
            )}
            {!versionLoading && !versionError && !versionView && (
              <p className="pa-story__hint">请选择左侧版本查看只读内容与差异。</p>
            )}
            {versionView && (
              <>
                <div className="pa-story__section-head">
                  <h5>版本 r{versionView.artifact.artifactRevision}（{versionView.artifact.type}）</h5>
                  {versionView.isLatest && <span className="pa-story__chip" data-tone="active">当前最新版本</span>}
                  <StoryCopyButton text={versionView.copyText} label="复制版本摘要" onToast={onToast} />
                  <button type="button" className="pa-story__btn" onClick={() => onEditLatest(versionStage)}>
                    编辑最新版本
                  </button>
                </div>
                <dl className="pa-story__facts">
                  <div><dt>产物 ID</dt><dd className="pa-story__mono">{versionView.artifact.id}</dd></div>
                  <div><dt>修订</dt><dd>r{versionView.artifact.artifactRevision}</dd></div>
                  <div><dt>审批状态</dt><dd>{approvalStatusLabel(artifactApprovalStatus(versionView.artifact))}</dd></div>
                  <div><dt>SHA256</dt><dd className="pa-story__mono pa-story__break">{versionView.artifact.sha256}</dd></div>
                  <div><dt>创建时间</dt><dd>{formatLocalTime(versionView.artifact.createdAt)}</dd></div>
                  <div><dt>相对路径（只读记录）</dt><dd className="pa-story__mono pa-story__break">{versionView.artifact.relativePath}</dd></div>
                </dl>
                <section className="pa-story__block" aria-label="与最新版本差异">
                  <h6>与当前最新版本的差异</h6>
                  {versionView.isLatest ? (
                    <p className="pa-story__hint">当前选中的就是最新版本。</p>
                  ) : versionView.diffNote ? (
                    <p className="pa-story__hint">{versionView.diffNote}</p>
                  ) : versionView.diff.length === 0 ? (
                    <p className="pa-story__hint">与最新版本相比没有结构化字段差异。</p>
                  ) : (
                    <ul className="pa-story__diff">
                      {versionView.diff.map((entry, index) => (
                        <li key={`${entry.key}-${index}`} data-kind={entry.kind}>
                          <span className="pa-story__chip" data-tone={entry.kind === 'added' ? 'success' : entry.kind === 'removed' ? 'danger' : 'warning'}>
                            {entry.kind === 'added' ? '新增' : entry.kind === 'removed' ? '删除' : '变更'}
                          </span>
                          <strong>{entry.label}</strong>
                          <span className="pa-story__break">{entry.detail}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <div className="pa-story__version-blocks">
                  {versionView.detail.map((block, index) => (
                    <section key={`${block.title}-${index}`} className="pa-story__block">
                      <h6>{block.title}</h6>
                      {block.facts.length > 0 && (
                        <dl className="pa-story__facts">
                          {block.facts.map((fact, factIndex) => (
                            <div key={`${fact.label}-${factIndex}`}>
                              <dt>{fact.label}</dt>
                              <dd>{fact.value}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                      {block.lines.length > 0 && (
                        <ul className="pa-story__version-lines">
                          {block.lines.map((line, lineIndex) => (
                            <li key={lineIndex}>{line}</li>
                          ))}
                        </ul>
                      )}
                    </section>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

export function StoryEditorView(props: StoryEditorViewProps) {
  const {
    snapshot,
    tab,
    onTabChange,
    loading,
    loadError,
    onReload,
    dependencyScope,
    invalidationItems,
    notice,
    externalNotice,
    actionError,
    onRefreshProject,
    onToast,
    busy,
    scriptResponse,
    scenePlanResponse,
    assetsResponse,
  } = props
  const tabs: Array<{ key: StoryTab; label: string; badge: string | null; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = [
    { key: 'script', label: '剧本', badge: dependencyScope.script.approvalLabel, tone: dependencyScope.script.approvalTone },
    { key: 'scene_plan', label: '分镜计划', badge: dependencyScope.scenePlan.approvalLabel, tone: dependencyScope.scenePlan.approvalTone },
    { key: 'assets', label: '素材清单', badge: dependencyScope.assets.approvalLabel, tone: dependencyScope.assets.approvalTone },
    { key: 'versions', label: '版本历史', badge: null, tone: 'neutral' },
  ]
  return (
    <section className="pa-root pa-story" aria-labelledby="pa-story-title">
      <style>{storyEditorStyles}</style>
      <header className="pa-story__head">
        <div>
          <span className="pa-story__eyebrow">STORY EDITOR · SCRIPT / SCENE / ASSETS</span>
          <h2 id="pa-story-title">剧本与分镜编辑器</h2>
          <p>
            逐段编辑剧本文案、时间轴式镜头卡片与素材替换；每个编辑动作都带 revision，不越权读取文件路径。
          </p>
        </div>
        <div className="pa-story__head-actions">
          <span className="pa-story__chip" data-tone="neutral">项目状态：{projectStatusText(snapshot.project.status)} · r{snapshot.revision}</span>
          <button type="button" className="pa-story__btn" onClick={onReload} disabled={loading}>
            <ArrowClockwise aria-hidden="true" size={15} />
            <span>{loading ? '读取中…' : '刷新阶段数据'}</span>
          </button>
        </div>
      </header>

      {loading && <p className="pa-story__hint" role="status">正在读取剧本、分镜与素材阶段产物…</p>}
      {loadError && (
        <ErrorBlock error={loadError} onRefreshProject={onReload} onToast={onToast} title="读取阶段产物失败" />
      )}

      <section className="pa-story__scope" aria-label="修订与失效范围">
        <div className="pa-story__section-head">
          <h4>修订与失效范围</h4>
          <span className="pa-story__hint">保存新修订会按 revision 校验并标记下游失效范围。</span>
        </div>
        <div className="pa-story__scope-grid">
          {invalidationItems.map((item) => (
            <article key={item.stage} className="pa-story__scope-card" data-tone={item.tone} data-stage={item.stage}>
              <header>
                <strong>{item.label}</strong>
                <span className="pa-story__chip" data-tone={item.stale ? 'danger' : item.tone === 'warning' ? 'warning' : 'neutral'}>
                  {item.stale ? '已失效' : '有效'}
                </span>
              </header>
              <ul>
                {item.messages.map((message, index) => (
                  <li key={`${item.stage}-${index}`}>{message}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      {externalNotice && <div className="pa-story__banner" role="status" data-tone="warning">{externalNotice}</div>}
      {notice && <div className="pa-story__banner" role="status" data-tone="success">{notice}</div>}
      {actionError && (
        <ErrorBlock error={actionError} onRefreshProject={onRefreshProject} onToast={onToast} />
      )}

      <nav className="pa-story__tabs" role="tablist" aria-label="剧本与分镜阶段">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            className="pa-story__tab-btn"
            aria-selected={tab === item.key}
            data-active={tab === item.key}
            onClick={() => onTabChange(item.key)}
          >
            <span>{item.label}</span>
            {item.badge && <span className="pa-story__chip" data-tone={item.tone}>{item.badge}</span>}
            {item.key === 'script' && scriptResponse && <span className="pa-story__tab-meta">r{scriptResponse.scriptRevision}</span>}
            {item.key === 'scene_plan' && scenePlanResponse && <span className="pa-story__tab-meta">r{scenePlanResponse.scenePlanRevision}</span>}
            {item.key === 'assets' && assetsResponse && <span className="pa-story__tab-meta">r{assetsResponse.assetManifestRevision}</span>}
          </button>
        ))}
      </nav>

      {busy && <p className="pa-story__hint" role="status">正在处理请求：{busy}…</p>}

      {tab === 'script' && <ScriptTab view={props} />}
      {tab === 'scene_plan' && <ScenePlanTab view={props} />}
      {tab === 'assets' && <AssetsTab view={props} />}
      {tab === 'versions' && <VersionsTab view={props} />}
    </section>
  )
}

export function StoryEditorPanel({
  snapshot,
  onSnapshotChange,
  onRefreshProject,
  onToast,
}: StoryEditorPanelProps) {
  const projectId = snapshot.project.id
  const [tab, setTab] = useState<StoryTab>('script')
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<OpenMontageErrorInfo | null>(null)
  const [scriptResponse, setScriptResponse] = useState<OpenMontageScriptResponse | null>(null)
  const [scriptDraft, setScriptDraft] = useState<ScriptDraft | null>(null)
  const [scriptBaseline, setScriptBaseline] = useState('')
  const [scenePlanResponse, setScenePlanResponse] = useState<OpenMontageScenePlanResponse | null>(null)
  const [scenePlanDraft, setScenePlanDraft] = useState<ScenePlanDraft | null>(null)
  const [scenePlanBaseline, setScenePlanBaseline] = useState('')
  const [assetsResponse, setAssetsResponse] = useState<OpenMontageAssetsResponse | null>(null)
  const [researchBrief, setResearchBrief] = useState<Record<string, unknown> | null>(null)
  const [externalNotice, setExternalNotice] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<OpenMontageErrorInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [stageComments, setStageComments] = useState<Record<StoryStageKey, string>>({ script: '', scene_plan: '', assets: '' })
  const [versionStage, setVersionStage] = useState<StoryStageKey>('script')
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)
  const [versionRaw, setVersionRaw] = useState<Record<string, unknown> | null>(null)
  const [versionLoading, setVersionLoading] = useState(false)
  const [versionError, setVersionError] = useState<OpenMontageErrorInfo | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  const trackerRef = useRef(new IdempotencyKeyCache())
  const inflightRef = useRef(false)
  const seqRef = useRef(0)
  const previousScriptArtifactIdRef = useRef<string | null>(null)
  const previousSceneArtifactIdRef = useRef<string | null>(null)

  const scriptArtifact = useMemo(() => latestArtifactForStage(snapshot, 'script'), [snapshot])
  const sceneArtifact = useMemo(() => latestArtifactForStage(snapshot, 'scene_plan'), [snapshot])
  const assetsArtifact = useMemo(() => latestArtifactForStage(snapshot, 'assets'), [snapshot])
  const researchArtifact = useMemo(() => {
    const matches = snapshot.artifacts.filter((artifact) => artifact.type === 'research_brief')
    if (matches.length === 0) return null
    return [...matches].sort((a, b) => b.artifactRevision - a.artifactRevision)[0] ?? null
  }, [snapshot])

  const scriptKey = scriptArtifact ? `${scriptArtifact.id}:${scriptArtifact.artifactRevision}:${scriptArtifact.sha256}` : 'none'
  const sceneKey = sceneArtifact ? `${sceneArtifact.id}:${sceneArtifact.artifactRevision}:${sceneArtifact.sha256}` : 'none'
  const assetsKey = assetsArtifact ? `${assetsArtifact.id}:${assetsArtifact.artifactRevision}:${assetsArtifact.sha256}` : 'none'
  const researchKey = researchArtifact ? `${researchArtifact.id}:${researchArtifact.artifactRevision}:${researchArtifact.sha256}` : 'none'

  const scriptDirty = scriptDraft !== null && stableStringify(buildScriptPayload(scriptDraft)) !== scriptBaseline
  const scenePlanDirty = scenePlanDraft !== null && stableStringify(buildScenePlanPayload(scenePlanDraft)) !== scenePlanBaseline

  const scriptDraftRef = useRef<ScriptDraft | null>(scriptDraft)
  const scriptDirtyRef = useRef(scriptDirty)
  const scenePlanDraftRef = useRef<ScenePlanDraft | null>(scenePlanDraft)
  const scenePlanDirtyRef = useRef(scenePlanDirty)
  scriptDraftRef.current = scriptDraft
  scriptDirtyRef.current = scriptDirty
  scenePlanDraftRef.current = scenePlanDraft
  scenePlanDirtyRef.current = scenePlanDirty

  useEffect(() => {
    let cancelled = false
    const seq = ++seqRef.current
    const load = async () => {
      setLoading(true)
      setLoadError(null)
      type Result<T> = { ok: true; data: T | null } | { ok: false; error: unknown }
      const safe = async <T,>(task: () => Promise<T>): Promise<Result<T>> => {
        try {
          return { ok: true, data: await task() }
        } catch (error) {
          return { ok: false, error }
        }
      }
      const scriptResult: Result<OpenMontageScriptResponse> = scriptArtifact
        ? await safe(() => getOpenMontageScript(projectId))
        : { ok: true, data: null }
      const sceneResult: Result<OpenMontageScenePlanResponse> = sceneArtifact
        ? await safe(() => getOpenMontageScenePlan(projectId))
        : { ok: true, data: null }
      const assetsResult: Result<OpenMontageAssetsResponse> = assetsArtifact
        ? await safe(() => getOpenMontageAssets(projectId))
        : { ok: true, data: null }
      let researchResult: Result<{ brief: Record<string, unknown> }> = { ok: true, data: null }
      if (researchArtifact) {
        researchResult = await safe(async () => {
          const resp = await getOpenMontageResearchArtifact(projectId)
          return { brief: resp.brief }
        })
      }
      if (cancelled || seq !== seqRef.current) return
      let hasFailure = false
      let failure: unknown = null
      if (!scriptResult.ok) {
        hasFailure = true
        failure = scriptResult.error
      } else if (!sceneResult.ok) {
        hasFailure = true
        failure = sceneResult.error
      } else if (!assetsResult.ok) {
        hasFailure = true
        failure = assetsResult.error
      }
      if (hasFailure) {
        setLoadError(describeOpenMontageError(failure, '读取阶段产物失败，请刷新后重试'))
      }
      const externalMessages: string[] = []
      if (scriptResult.ok) {
        const data = scriptResult.data
        if (data) {
          const previousId = previousScriptArtifactIdRef.current
          setScriptResponse(data)
          if (!scriptDirtyRef.current || previousId === data.artifactId) {
            const nextDraft = createScriptDraft(data.script)
            setScriptDraft(nextDraft)
            setScriptBaseline(stableStringify(buildScriptPayload(nextDraft)))
          } else {
            externalMessages.push(`检测到剧本更新版本 r${data.scriptRevision}，已保留你未保存的剧本修改；点击“撤销未保存修改”可载入最新版本。`)
          }
          previousScriptArtifactIdRef.current = data.artifactId
        } else {
          previousScriptArtifactIdRef.current = null
          setScriptResponse(null)
          if (!scriptDirtyRef.current) {
            setScriptDraft(null)
            setScriptBaseline('')
          }
        }
      }
      if (sceneResult.ok) {
        const data = sceneResult.data
        if (data) {
          const previousId = previousSceneArtifactIdRef.current
          setScenePlanResponse(data)
          if (!scenePlanDirtyRef.current || previousId === data.artifactId) {
            const nextDraft = createScenePlanDraft(data.scenePlan)
            setScenePlanDraft(nextDraft)
            setScenePlanBaseline(stableStringify(buildScenePlanPayload(nextDraft)))
          } else {
            externalMessages.push(`检测到分镜计划更新版本 r${data.scenePlanRevision}，已保留你未保存的分镜修改；点击“撤销未保存修改”可载入最新版本。`)
          }
          previousSceneArtifactIdRef.current = data.artifactId
        } else {
          previousSceneArtifactIdRef.current = null
          setScenePlanResponse(null)
          if (!scenePlanDirtyRef.current) {
            setScenePlanDraft(null)
            setScenePlanBaseline('')
          }
        }
      }
      if (assetsResult.ok) {
        setAssetsResponse(assetsResult.data)
      }
      if (researchResult.ok) {
        setResearchBrief(researchResult.data?.brief ?? null)
      } else {
        setResearchBrief(null)
      }
      setExternalNotice(externalMessages.length > 0 ? externalMessages.join(' ') : null)
      setLoading(false)
    }
    void load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, scriptKey, sceneKey, assetsKey, researchKey, reloadTick])

  useEffect(() => () => {
    seqRef.current += 1
  }, [])

  const dependencyScope = useMemo(() => buildStoryDependencyScope(snapshot), [snapshot])
  const invalidationItems = useMemo(
    () => buildInvalidationScope(dependencyScope, { script: scriptDirty, scenePlan: scenePlanDirty }),
    [dependencyScope, scriptDirty, scenePlanDirty],
  )
  const researchContext = useMemo(() => extractResearchCitationContext(researchBrief), [researchBrief])

  const scriptTargetDuration = readNumber(scriptResponse?.artifact.metadata?.targetDurationSeconds)
    ?? readNumber(scriptResponse?.targetDurationSeconds)
    ?? readNumber(scriptDraft?.metadata?.targetDurationSeconds)
    ?? readNumber(snapshot.project.settings?.durationSec)
    ?? null

  const scriptIssues = useMemo(() => (
    scriptDraft
      ? validateScriptDraft(scriptDraft, {
        targetDurationSeconds: scriptTargetDuration,
        authorizedUrls: researchContext.authorizedUrls,
        dataPointUrls: researchContext.dataPointUrls,
        citationContextLoaded: researchContext.loaded,
      })
      : []
  ), [scriptDraft, scriptTargetDuration, researchContext])

  const fallbackTarget = readNumber(snapshot.project.settings?.durationSec) ?? scriptTargetDuration ?? null
  const rawScenePlanContext = useMemo(() => extractScenePlanValidationContext(
    scenePlanResponse?.scenePlan ?? null,
    sceneArtifact?.metadata ?? null,
    scriptResponse?.script ?? null,
    fallbackTarget,
  ), [scenePlanResponse, sceneArtifact, scriptResponse, fallbackTarget])
  const providerFallback = useMemo(() => extractScenePlanProvidersFromSources(
    sceneArtifact?.metadata,
    metaOf(scenePlanResponse?.scenePlan),
    scriptArtifact?.metadata,
  ), [sceneArtifact, scenePlanResponse, scriptArtifact])
  const availableAssetProviders = Object.keys(rawScenePlanContext.availableAssetProviders).length > 0
    ? rawScenePlanContext.availableAssetProviders
    : providerFallback
  const scenePlanContext: ScenePlanValidationContext = useMemo(() => ({
    ...rawScenePlanContext,
    availableAssetProviders,
  }), [rawScenePlanContext, availableAssetProviders])

  const scenePlanIssues = useMemo(() => (
    scenePlanDraft ? validateScenePlanDraft(scenePlanDraft, scenePlanContext) : []
  ), [scenePlanDraft, scenePlanContext])

  const manifest = useMemo(() => viewAssetManifest(assetsResponse?.assetManifest ?? null), [assetsResponse])
  const versions = useMemo(() => listStageVersions(snapshot, versionStage), [snapshot, versionStage])
  const effectiveVersionArtifact = versions.find((artifact) => artifact.id === selectedVersionId) ?? versions[0] ?? null

  const latestLoadedRaw = versionStage === 'script'
    ? (scriptResponse?.script ?? null)
    : versionStage === 'scene_plan'
      ? (scenePlanResponse?.scenePlan ?? null)
      : (assetsResponse?.assetManifest ?? null)

  const versionView: StoryVersionView | null = useMemo(() => {
    if (tab !== 'versions' || !effectiveVersionArtifact || !versionRaw) return null
    if (selectedVersionId !== effectiveVersionArtifact.id) return null
    const detail = buildVersionDetail(versionStage, versionRaw)
    const latestArtifact = latestArtifactForStage(snapshot, versionStage)
    const isLatest = latestArtifact?.id === effectiveVersionArtifact.id
    let diff: VersionDiffEntry[] = []
    let diffNote: string | null = null
    if (!isLatest) {
      if (!latestLoadedRaw) {
        diffNote = '最新版本内容尚未加载完成，暂时无法比较差异。'
      } else if (versionStage === 'script') {
        diff = diffScriptVersions(versionRaw, latestLoadedRaw)
      } else if (versionStage === 'scene_plan') {
        diff = diffScenePlanVersions(versionRaw, latestLoadedRaw)
      } else {
        diff = diffAssetManifests(versionRaw, latestLoadedRaw)
      }
    }
    return {
      artifact: effectiveVersionArtifact,
      detail,
      diff,
      diffNote,
      copyText: formatVersionCopyText(versionStage, effectiveVersionArtifact, detail),
      isLatest,
    }
  }, [tab, effectiveVersionArtifact, versionRaw, selectedVersionId, versionStage, snapshot, latestLoadedRaw])

  useEffect(() => {
    if (tab !== 'versions') return
    const target = effectiveVersionArtifact
    if (!target) {
      setVersionRaw(null)
      setVersionLoading(false)
      setVersionError(null)
      return
    }
    if (selectedVersionId !== target.id) {
      setSelectedVersionId(target.id)
    }
    let cancelled = false
    setVersionLoading(true)
    setVersionError(null)
    const fetchRaw = async (): Promise<Record<string, unknown>> => {
      if (versionStage === 'script') {
        const resp = await getOpenMontageScript(projectId, target.id)
        return resp.script
      }
      if (versionStage === 'scene_plan') {
        const resp = await getOpenMontageScenePlan(projectId, { artifactId: target.id })
        return resp.scenePlan
      }
      const resp = await getOpenMontageAssets(projectId, { artifactId: target.id })
      return resp.assetManifest
    }
    fetchRaw()
      .then((raw) => {
        if (cancelled) return
        setVersionRaw(raw)
        setVersionLoading(false)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setVersionRaw(null)
        setVersionError(describeOpenMontageError(cause, '读取版本失败，请刷新后重试'))
        setVersionLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [tab, versionStage, effectiveVersionArtifact?.id, projectId])

  const scriptBlocking = blockingIssues(scriptIssues)
  const sceneBlocking = blockingIssues(scenePlanIssues)

  const generateScriptReason = busy !== null
    ? '正在处理其他请求'
    : getMutationBlockReason(snapshot, 'script')
      ?? (scriptDirty ? '请先保存或撤销剧本未保存修改后再重新生成' : null)

  const saveScriptReason = busy !== null
    ? '正在处理其他请求'
    : getMutationBlockReason(snapshot, 'script')
      ?? (!scriptDirty ? '没有未保存的剧本修改' : scriptBlocking[0]?.message ?? null)

  const generateScenePlanReason = busy !== null
    ? '正在处理其他请求'
    : getMutationBlockReason(snapshot, 'scene_plan')
      ?? (scenePlanDirty ? '请先保存或撤销分镜未保存修改后再重新生成' : null)
      ?? (scriptDirty ? '剧本存在未保存修改，请先保存并批准后再生成分镜计划' : null)
      ?? (!dependencyScope.script.latestArtifact ? '需先生成剧本并批准' : !dependencyScope.script.approved ? '需先批准最新剧本' : dependencyScope.script.stale ? (dependencyScope.script.staleReasons[0] ?? '剧本已失效，请重新生成并批准') : null)

  const saveScenePlanReason = busy !== null
    ? '正在处理其他请求'
    : getMutationBlockReason(snapshot, 'scene_plan')
      ?? (!scenePlanDirty ? '没有未保存的分镜修改' : sceneBlocking[0]?.message ?? null)

  const generateAssetsReason = busy !== null
    ? '正在处理其他请求'
    : getMutationBlockReason(snapshot, 'assets')
      ?? (scenePlanDirty ? '请先保存或撤销分镜未保存修改后再生成素材清单' : null)
      ?? (scriptDirty ? '剧本存在未保存修改，请先保存并批准后再生成素材清单' : null)
      ?? (!dependencyScope.scenePlan.latestArtifact
        ? '需先生成分镜计划并批准'
        : !dependencyScope.scenePlan.approved
          ? '需先批准最新分镜计划'
          : dependencyScope.scenePlan.stale
            ? (dependencyScope.scenePlan.staleReasons[0] ?? '分镜计划已失效，请重新生成并批准')
            : null)
      ?? (dependencyScope.assets.latestArtifact && dependencyScope.assets.approved && !dependencyScope.assets.stale
        ? '当前素材清单已批准且上游未变化，不能直接重新生成；如需局部调整请在分镜镜头卡片中单镜头重新生成'
        : null)

  const regenerateBlockReason = busy !== null
    ? '正在处理其他请求'
    : getMutationBlockReason(snapshot, 'assets')
      ?? (scenePlanDirty ? '请先保存或撤销分镜未保存修改后再单镜头重新生成' : null)
      ?? (scriptDirty ? '剧本存在未保存修改，请先保存并批准后再单镜头重新生成' : null)
      ?? (!assetsResponse ? '尚未生成素材清单，无法单镜头重新生成' : null)
      ?? (assetsResponse && assetsArtifact && assetsResponse.artifactId !== assetsArtifact.id ? '当前加载的素材清单不是最新修订，请刷新阶段数据' : null)
      ?? (!dependencyScope.scenePlan.latestArtifact
        ? '需先生成分镜计划并批准'
        : !dependencyScope.scenePlan.approved
          ? '需先批准最新分镜计划'
          : dependencyScope.scenePlan.stale
            ? (dependencyScope.scenePlan.staleReasons[0] ?? '分镜计划已失效，请重新生成并批准')
            : null)
      ?? (dependencyScope.assets.stale
        ? (dependencyScope.assets.staleReasons[0] ?? '素材清单已基于旧输入失效，请先重新生成并批准最新素材清单')
        : null)

  const buildStageDirtyReason = (stage: StoryStageKey): string | null => {
    if (stage === 'script') {
      return scriptDirty ? '剧本存在未保存修改，请先保存或撤销后再审批' : null
    }
    if (stage === 'scene_plan') {
      if (scenePlanDirty) return '分镜计划存在未保存修改，请先保存或撤销后再审批'
      if (scriptDirty) return '剧本存在未保存修改，请先保存并批准后再审批分镜计划'
      return null
    }
    if (scenePlanDirty || scriptDirty) return '上游存在未保存修改，请先保存并完成上游审批后再审批素材清单'
    return null
  }

  const approveReasonFor = (stage: StoryStageKey): string | null => (
    getStageApproveBlockReason(snapshot, stage, dependencyScope) ?? buildStageDirtyReason(stage)
  )
  const rejectReasonFor = (stage: StoryStageKey): string | null => (
    getStageApproveBlockReason(snapshot, stage, dependencyScope)
    ?? buildStageDirtyReason(stage)
    ?? (stageComments[stage]?.trim() ? null : '驳回必须填写原因')
  )

  const runAction = async (
    busyKey: string,
    idempotencyScope: string,
    fingerprint: string,
    task: (clientRequestId: string) => Promise<string | null | void>,
  ) => {
    if (inflightRef.current) return
    inflightRef.current = true
    setBusy(busyKey)
    setActionError(null)
    setNotice(null)
    try {
      const clientRequestId = trackerRef.current.key(idempotencyScope, fingerprint)
      const message = await task(clientRequestId)
      if (message) {
        setNotice(message)
        onToast(message, 'success')
      }
    } catch (cause) {
      const info = describeOpenMontageError(cause, '操作失败，请刷新项目后重试')
      setActionError(info)
    } finally {
      inflightRef.current = false
      setBusy(null)
    }
  }

  const handleGenerateScript = () => {
    if (generateScriptReason !== null) return
    const fingerprint = `${projectId}:${snapshot.revision}`
    void runAction('generate:script', 'script.generate', fingerprint, async (clientRequestId) => {
      const resp = await generateOpenMontageScript(projectId, clientRequestId)
      trackerRef.current.clear('script.generate')
      if (resp.snapshot) onSnapshotChange(resp.snapshot)
      else onRefreshProject()
      const nextDraft = createScriptDraft(resp.script)
      setScriptResponse(resp)
      setScriptDraft(nextDraft)
      setScriptBaseline(stableStringify(buildScriptPayload(nextDraft)))
      previousScriptArtifactIdRef.current = resp.artifactId
      setExternalNotice(null)
      const measured = readNumber(resp.ttsMeasurement?.totalDurationSeconds) ?? readNumber(resp.ttsMeasurement?.total_duration_seconds)
      return resp.duplicate
        ? `Host 返回原剧本生成结果（幂等，未重复生成）：r${resp.scriptRevision}${measured !== null ? `，TTS 实测 ${measured.toFixed(2)} 秒` : ''}。`
        : `剧本 r${resp.scriptRevision} 已生成${measured !== null ? `（TTS 实测 ${measured.toFixed(2)} 秒）` : ''}（待审批）；请检查分段、发音指南与时长后批准。`
    })
  }

  const handleSaveScript = () => {
    if (saveScriptReason !== null || !scriptDraft || !scriptResponse) return
    const payload = buildScriptPayload(scriptDraft)
    const payloadString = stableStringify(payload)
    const artifactId = scriptResponse.artifactId
    const expectedArtifactRevision = scriptResponse.artifact.artifactRevision
    const fingerprint = `${projectId}:${artifactId}:${expectedArtifactRevision}:${payloadString}`
    void runAction('save:script', 'script.save', fingerprint, async (clientRequestId) => {
      const resp = await updateOpenMontageScript(projectId, artifactId, {
        clientRequestId,
        expectedArtifactRevision,
        script: payload,
      })
      trackerRef.current.clear('script.save')
      if (resp.snapshot) onSnapshotChange(resp.snapshot)
      else onRefreshProject()
      setScriptResponse(resp)
      previousScriptArtifactIdRef.current = resp.artifactId
      const currentDraft = scriptDraftRef.current
      const currentString = currentDraft ? stableStringify(buildScriptPayload(currentDraft)) : null
      if (currentString === payloadString) {
        const nextDraft = createScriptDraft(resp.script)
        setScriptDraft(nextDraft)
        setScriptBaseline(stableStringify(buildScriptPayload(nextDraft)))
        setExternalNotice(null)
      } else {
        setScriptBaseline(payloadString)
        setExternalNotice('保存期间检测到新的未保存剧本修改，已保留你的输入；请再次保存。')
      }
      const measured = readNumber(resp.ttsMeasurement?.totalDurationSeconds) ?? readNumber(resp.ttsMeasurement?.total_duration_seconds)
      return `剧本已保存为修订 r${resp.scriptRevision}（待审批）${measured !== null ? `，TTS 实测 ${measured.toFixed(2)} 秒` : ''}；原剧本批准与下游旧批准已失效，请重新审批剧本。`
    })
  }

  const handleResetScript = () => {
    if (!scriptResponse) return
    const nextDraft = createScriptDraft(scriptResponse.script)
    setScriptDraft(nextDraft)
    setScriptBaseline(stableStringify(buildScriptPayload(nextDraft)))
    setExternalNotice(null)
    onToast('已撤销未保存的剧本修改，恢复为最新修订内容。', 'info')
  }

  const handleApplyPronunciationGuides = () => {
    if (!scriptDraft) return
    const result = applyMissingPronunciationGuides(scriptDraft)
    if (result.added.length === 0) {
      onToast('没有需要补齐的发音指南。', 'info')
      return
    }
    setScriptDraft(result.draft)
    onToast(`已自动补齐 ${result.added.length} 条发音指南：${result.added.join('、')}`, 'info')
  }

  const handleGenerateScenePlan = () => {
    if (generateScenePlanReason !== null) return
    const fingerprint = `${projectId}:${snapshot.revision}:${scriptResponse?.artifactId ?? 'none'}:${scriptResponse?.artifactHash ?? ''}`
    void runAction('generate:scene_plan', 'scene_plan.generate', fingerprint, async (clientRequestId) => {
      const resp = await generateOpenMontageScenePlan(projectId, clientRequestId)
      trackerRef.current.clear('scene_plan.generate')
      if (resp.snapshot) onSnapshotChange(resp.snapshot)
      else onRefreshProject()
      const nextDraft = createScenePlanDraft(resp.scenePlan)
      setScenePlanResponse(resp)
      setScenePlanDraft(nextDraft)
      setScenePlanBaseline(stableStringify(buildScenePlanPayload(nextDraft)))
      previousSceneArtifactIdRef.current = resp.artifactId
      setExternalNotice(null)
      const sceneCount = nextDraft.scenes.length
      return resp.duplicate
        ? `Host 返回原分镜计划生成结果（幂等，未重复生成）：r${resp.scenePlanRevision}，共 ${sceneCount} 个镜头。`
        : `分镜计划 r${resp.scenePlanRevision} 已生成（${sceneCount} 个镜头，待审批）；请检查镜头卡片、时间轴与素材替换后批准。`
    })
  }

  const handleSaveScenePlan = () => {
    if (saveScenePlanReason !== null || !scenePlanDraft || !scenePlanResponse) return
    const payload = buildScenePlanPayload(scenePlanDraft)
    const payloadString = stableStringify(payload)
    const artifactId = scenePlanResponse.artifactId
    const expectedArtifactRevision = scenePlanResponse.artifact.artifactRevision
    const fingerprint = `${projectId}:${artifactId}:${expectedArtifactRevision}:${payloadString}`
    void runAction('save:scene_plan', 'scene_plan.save', fingerprint, async (clientRequestId) => {
      const resp = await updateOpenMontageScenePlan(projectId, artifactId, {
        clientRequestId,
        expectedArtifactRevision,
        scenePlan: payload,
      })
      trackerRef.current.clear('scene_plan.save')
      if (resp.snapshot) onSnapshotChange(resp.snapshot)
      else onRefreshProject()
      setScenePlanResponse(resp)
      previousSceneArtifactIdRef.current = resp.artifactId
      const currentDraft = scenePlanDraftRef.current
      const currentString = currentDraft ? stableStringify(buildScenePlanPayload(currentDraft)) : null
      if (currentString === payloadString) {
        const nextDraft = createScenePlanDraft(resp.scenePlan)
        setScenePlanDraft(nextDraft)
        setScenePlanBaseline(stableStringify(buildScenePlanPayload(nextDraft)))
        setExternalNotice(null)
      } else {
        setScenePlanBaseline(payloadString)
        setExternalNotice('保存期间检测到新的未保存分镜修改，已保留你的输入；请再次保存。')
      }
      return `分镜计划已保存为修订 r${resp.scenePlanRevision}（待审批）；原分镜批准与素材清单旧批准已失效，请重新审批分镜计划。`
    })
  }

  const handleResetScenePlan = () => {
    if (!scenePlanResponse) return
    const nextDraft = createScenePlanDraft(scenePlanResponse.scenePlan)
    setScenePlanDraft(nextDraft)
    setScenePlanBaseline(stableStringify(buildScenePlanPayload(nextDraft)))
    setExternalNotice(null)
    onToast('已撤销未保存的分镜修改，恢复为最新修订内容。', 'info')
  }

  const handleGenerateAssets = () => {
    if (generateAssetsReason !== null) return
    const fingerprint = `${projectId}:${snapshot.revision}:${scenePlanResponse?.artifactId ?? 'none'}:${scenePlanResponse?.artifactHash ?? ''}`
    void runAction('generate:assets', 'assets.generate', fingerprint, async (clientRequestId) => {
      const resp = await generateOpenMontageAssets(projectId, clientRequestId)
      trackerRef.current.clear('assets.generate')
      if (resp.snapshot) onSnapshotChange(resp.snapshot)
      else onRefreshProject()
      setAssetsResponse(resp)
      const cached = resp.cachedHits ?? '—'
      const generated = resp.generatedCount ?? '—'
      const deferred = resp.deferredCount ?? '—'
      return resp.duplicate
        ? `Host 返回原素材清单生成结果（幂等，未重复生成）：r${resp.assetManifestRevision}，费用 ${formatUsd(resp.totalCostUsd)}。`
        : `素材清单 r${resp.assetManifestRevision} 已生成（待审批）：${resp.assetCount ?? '—'} 项资产，新生成 ${generated}，缓存复用 ${cached}，延后 ${deferred}，费用 ${formatUsd(resp.totalCostUsd)}。`
    })
  }

  const handleRegenerateScene = (sceneId: string) => {
    if (regenerateBlockReason !== null || !assetsResponse || inflightRef.current) return
    const artifactId = assetsResponse.artifactId
    const expectedArtifactRevision = assetsResponse.artifact.artifactRevision
    const fingerprint = `${projectId}:${artifactId}:${expectedArtifactRevision}:${sceneId}`
    const scope = `assets.regenerate:${sceneId}`
    void runAction(`regen:${sceneId}`, scope, fingerprint, async (clientRequestId) => {
      const resp = await regenerateOpenMontageSceneAssets(projectId, {
        clientRequestId,
        sceneId,
        expectedArtifactRevision,
      })
      trackerRef.current.clear(scope)
      if (resp.snapshot) onSnapshotChange(resp.snapshot)
      else onRefreshProject()
      setAssetsResponse(resp)
      const regenerated = resp.regeneratedAssetIds ?? []
      const preserved = resp.preservedAssetIds ?? []
      const replaced = viewAssetManifest(resp.assetManifest).regeneration?.replacedAssetIds ?? []
      return `镜头 ${sceneId} 已重新生成（素材清单 r${resp.assetManifestRevision}，待审批）：新生成资产 ${regenerated.length > 0 ? regenerated.join('、') : '0 项'}；保留无关资产 ${preserved.length} 项；替换 ${replaced.length} 项；费用 ${formatUsd(resp.totalCostUsd)}。`
    })
  }

  const handleApprove = (stage: StoryStageKey) => {
    if (approveReasonFor(stage) !== null || inflightRef.current) return
    const latest = latestArtifactForStage(snapshot, stage)
    if (!latest) return
    const stageRecord = snapshot.stages.find((item) => item.stageKey === stage)
    const stageRevision = stageRecord?.stageRevision ?? 1
    const comment = stageComments[stage]?.trim() ?? ''
    const fingerprint = `${projectId}:${snapshot.revision}:${stage}:${stageRevision}:${comment}`
    const scope = `${stage}.approve`
    void runAction(`approve:${stage}`, scope, fingerprint, async (clientRequestId) => {
      const resp = await approveOpenMontageProject(projectId, {
        clientRequestId,
        expectedRevision: snapshot.revision,
        stageKey: stage,
        stageRevision,
        ...(comment ? { comment } : {}),
      })
      trackerRef.current.clear(scope)
      onSnapshotChange(resp.snapshot)
      setStageComments((prev) => ({ ...prev, [stage]: '' }))
      const label = storyStageLabel(stage)
      const revText = resp.artifact ? `，批准产物 r${resp.artifact.artifactRevision}` : ''
      const nextStep = stage === 'script' ? '下一步：生成分镜计划。' : stage === 'scene_plan' ? '下一步：生成素材清单。' : '下一步：进入剪辑/合成阶段或按需单镜头重新生成。'
      return `${label}已批准${revText}。${nextStep}`
    })
  }

  const handleReject = (stage: StoryStageKey) => {
    if (rejectReasonFor(stage) !== null || inflightRef.current) return
    const latest = latestArtifactForStage(snapshot, stage)
    if (!latest) return
    const comment = stageComments[stage]?.trim() ?? ''
    const stageRecord = snapshot.stages.find((item) => item.stageKey === stage)
    const stageRevision = stageRecord?.stageRevision ?? 1
    const fingerprint = `${projectId}:${snapshot.revision}:${stage}:${stageRevision}:${comment}`
    const scope = `${stage}.reject`
    void runAction(`reject:${stage}`, scope, fingerprint, async (clientRequestId) => {
      const resp = await rejectOpenMontageProject(projectId, {
        clientRequestId,
        expectedRevision: snapshot.revision,
        stageKey: stage,
        stageRevision,
        comment,
      })
      trackerRef.current.clear(scope)
      onSnapshotChange(resp.snapshot)
      setStageComments((prev) => ({ ...prev, [stage]: '' }))
      const label = storyStageLabel(stage)
      return `${label}已驳回：${comment}。项目回到草稿状态，修改后可重新生成/提交审批。`
    })
  }

  const handleVersionStageChange = (stage: StoryStageKey) => {
    setVersionStage(stage)
    setSelectedVersionId(null)
    setVersionRaw(null)
    setVersionError(null)
    setVersionLoading(false)
  }

  const handleSelectVersion = (artifactId: string) => {
    setSelectedVersionId(artifactId)
    setVersionRaw(null)
    setVersionError(null)
  }

  const handleEditLatest = (stage: StoryStageKey) => {
    setTab(stage)
  }

  const handleTabChange = (nextTab: StoryTab) => {
    setTab(nextTab)
    if (nextTab === 'versions') {
      setVersionError(null)
    }
  }

  const handleReload = () => {
    setReloadTick((tick) => tick + 1)
  }

  return (
    <StoryEditorView
      snapshot={snapshot}
      tab={tab}
      onTabChange={handleTabChange}
      loading={loading}
      loadError={loadError}
      onReload={handleReload}
      dependencyScope={dependencyScope}
      invalidationItems={invalidationItems}
      notice={notice}
      externalNotice={externalNotice}
      actionError={actionError}
      onRefreshProject={onRefreshProject}
      onToast={onToast}
      busy={busy}
      scriptResponse={scriptResponse}
      scriptDraft={scriptDraft}
      scriptDirty={scriptDirty}
      scriptIssues={scriptIssues}
      scriptTargetDuration={scriptTargetDuration}
      researchContext={researchContext}
      generateScriptReason={generateScriptReason}
      saveScriptReason={saveScriptReason}
      approveScriptReason={approveReasonFor('script')}
      rejectScriptReason={rejectReasonFor('script')}
      onGenerateScript={handleGenerateScript}
      onSaveScript={handleSaveScript}
      onResetScript={handleResetScript}
      onScriptChange={(draft) => setScriptDraft(draft)}
      onApplyPronunciationGuides={handleApplyPronunciationGuides}
      scenePlanResponse={scenePlanResponse}
      scenePlanDraft={scenePlanDraft}
      scenePlanDirty={scenePlanDirty}
      scenePlanIssues={scenePlanIssues}
      scenePlanContext={scenePlanContext}
      availableAssetProviders={availableAssetProviders}
      manifest={manifest}
      generateScenePlanReason={generateScenePlanReason}
      saveScenePlanReason={saveScenePlanReason}
      approveScenePlanReason={approveReasonFor('scene_plan')}
      rejectScenePlanReason={rejectReasonFor('scene_plan')}
      onGenerateScenePlan={handleGenerateScenePlan}
      onSaveScenePlan={handleSaveScenePlan}
      onResetScenePlan={handleResetScenePlan}
      onScenePlanChange={(draft) => setScenePlanDraft(draft)}
      regenerateBlockReason={regenerateBlockReason}
      onRegenerateScene={handleRegenerateScene}
      assetsResponse={assetsResponse}
      generateAssetsReason={generateAssetsReason}
      approveAssetsReason={approveReasonFor('assets')}
      rejectAssetsReason={rejectReasonFor('assets')}
      onGenerateAssets={handleGenerateAssets}
      stageComments={stageComments}
      onStageCommentChange={(stage, value) => setStageComments((prev) => ({ ...prev, [stage]: value }))}
      onApprove={handleApprove}
      onReject={handleReject}
      versionStage={versionStage}
      versions={versions}
      selectedVersionId={selectedVersionId}
      versionLoading={versionLoading}
      versionError={versionError}
      versionView={versionView}
      onVersionStageChange={handleVersionStageChange}
      onSelectVersion={handleSelectVersion}
      onEditLatest={handleEditLatest}
    />
  )
}

export default StoryEditorPanel
