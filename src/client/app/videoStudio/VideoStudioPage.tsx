import {
  ArrowClockwise,
  ArrowLeft,
  CaretRight,
  FilmSlate,
  FolderOpen,
  MagnifyingGlass,
  Plus,
  SpinnerGap,
  WarningCircle,
  X,
} from '@phosphor-icons/react'
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  approveOpenMontageProject,
  createOpenMontageProject,
  createOpenMontageProjectsBatch,
  generateOpenMontageProposal,
  generateOpenMontageResearch,
  getOpenMontageLibrary,
  getOpenMontageProject,
  getOpenMontageProposal,
  HostError,
  listOpenMontagePipelines,
  listOpenMontageProjects,
  rejectOpenMontageProject,
  type OpenMontageLibraryCatalog,
  type OpenMontagePipelineList,
  type OpenMontagePipelineStage,
  type OpenMontagePipelineSummary,
  type OpenMontageProjectRecord,
  type OpenMontageProjectStatus,
  type OpenMontageProposalResponse,
  type OpenMontageSnapshot,
  type OpenMontageStatus,
} from '../hostClient'
import { formatLocalTime, type ToastState } from '../primitives'
import { ProjectEditorPanel } from './ProjectEditorPanel'
import { ProposalReviewPanel } from './ProposalReviewPanel'
import { CostPanel } from './CostPanel'
import { ObservabilityPanel } from './ObservabilityPanel'
import { DeliveryPanel } from './DeliveryPanel'
import { PostProductionPanel } from './PostProductionPanel'
import { ComicImportReviewPanel } from './ComicImportReviewPanel'
import { StorybookImportReviewPanel } from './StorybookImportReviewPanel'
import { GzhImportReviewPanel } from './GzhImportReviewPanel'
import { HotspotImportReviewPanel } from './HotspotImportReviewPanel'
import { GithubPromoLauncher } from './GithubPromoLauncher'
import { ReferenceAnalysisLauncher } from './ReferenceAnalysisLauncher'
import { ScreenDemoLauncher } from './ScreenDemoLauncher'
import { AnimationLauncher } from './AnimationLauncher'
import { MediaPipelineLauncher } from './MediaPipelineLauncher'
import { ClipPipelineLauncher } from './ClipPipelineLauncher'
import { SpokespersonLauncher } from './SpokespersonLauncher'
import { LocalizationDubLauncher } from './LocalizationDubLauncher'
import { GithubPromoReviewPanel } from './GithubPromoReviewPanel'
import { ReferenceAnalysisReviewPanel } from './ReferenceAnalysisReviewPanel'
import { ScreenDemoReviewPanel } from './ScreenDemoReviewPanel'
import { AnimationReviewPanel } from './AnimationReviewPanel'
import { MediaPipelineReviewPanel } from './MediaPipelineReviewPanel'
import { ClipPipelineReviewPanel } from './ClipPipelineReviewPanel'
import { SpokespersonReviewPanel } from './SpokespersonReviewPanel'
import { LocalizationDubReviewPanel } from './LocalizationDubReviewPanel'
import { LibraryManager } from './LibraryManager'
import { LibraryAssociationPanel } from './LibraryAssociationPanel'
import { BatchProductionPanel } from './BatchProductionPanel'
import { AdvancedRenderPanel } from './AdvancedRenderPanel'
import { libraryAssetKindLabel, libraryCostPolicyLabel } from '../../../shared/openmontage/library'
import localizationDubStyles from './localizationDub.css?raw'
import libraryStyles from './library.css?raw'
import comicImportReviewStyles from './comicImportReview.css?raw'
import storybookImportReviewStyles from './storybookImportReview.css?raw'
import githubPromoStyles from './githubPromo.css?raw'
import referenceAnalysisStyles from './referenceAnalysis.css?raw'
import screenDemoStyles from './screenDemo.css?raw'
import animationStyles from './animation.css?raw'
import mediaPipelineStyles from './mediaPipeline.css?raw'
import { PipelineTimelinePanel } from './PipelineTimelinePanel'
import { StoryEditorPanel } from './StoryEditorPanel'
import {
  IdempotencyKeyCache,
  describeOpenMontageError,
  latestArtifactOfType,
  proposalStageRevision,
  stableStringify,
  type OpenMontageErrorInfo,
} from './projectReviewModel'
import {
  ASPECT_RATIO_OPTIONS,
  OPENMONTAGE_STATUS_FILTERS,
  applyLibraryTemplateToForm,
  createClientRequestId,
  defaultCreateVideoProjectForm,
  filterProjectsByQuery,
  formatBudget,
  parseBatchTitles,
  projectLibrarySummary,
  projectSpecSummary,
  projectStatusLabel,
  projectStatusTone,
  selectedLibraryAssetRefs,
  validateCreateVideoProjectForm,
  type CreateVideoProjectForm,
} from './videoStudioModel'
import projectReviewStyles from './projectReview.css?raw'
import costPanelStyles from './costPanel.css?raw'
import observabilityStyles from './observability.css?raw'
import deliveryPanelStyles from './deliveryPanel.css?raw'
import gzhImportReviewStyles from './gzhImportReview.css?raw'
import hotspotImportReviewStyles from './hotspotImportReview.css?raw'
import postProductionStyles from './postProduction.css?raw'
import productionStyles from './production.css?raw'
import videoStudioStyles from './videoStudio.css?raw'

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback
}

export function VideoStudioPage({
  status,
  targetProjectId,
  onTargetConsumed,
  initialDraft,
  onInitialDraftConsumed,
  onToast,
  onOpenSettings,
}: {
  status?: OpenMontageStatus | null
  targetProjectId?: string | null
  onTargetConsumed?: () => void
  initialDraft?: { title?: string; topic?: string } | null
  onInitialDraftConsumed?: () => void
  onToast: (message: string, tone?: ToastState['tone']) => void
  onOpenSettings?: () => void
}) {
  const [projects, setProjects] = useState<OpenMontageProjectRecord[]>([])
  const [projectsHasMore, setProjectsHasMore] = useState(false)
  const [projectsLoading, setProjectsLoading] = useState(true)
  const [projectsError, setProjectsError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | OpenMontageProjectStatus>('')
  const projectsSeq = useRef(0)

  const [pipelines, setPipelines] = useState<OpenMontagePipelineSummary[]>([])
  const [pipelinesLoading, setPipelinesLoading] = useState(true)
  const [pipelinesReason, setPipelinesReason] = useState<string | null>(null)
  const [pipelinesError, setPipelinesError] = useState<string | null>(null)
  const pipelinesSeq = useRef(0)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState<OpenMontageSnapshot | null>(null)
  const [snapshotLoading, setSnapshotLoading] = useState(false)
  const [snapshotError, setSnapshotError] = useState<string | null>(null)
  const snapshotSeq = useRef(0)

  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<CreateVideoProjectForm>(() => defaultCreateVideoProjectForm([]))
  const [createError, setCreateError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const createRequestRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const createButtonRef = useRef<HTMLButtonElement>(null)

  const [libraryCatalog, setLibraryCatalog] = useState<OpenMontageLibraryCatalog | null>(null)
  const [libraryLoading, setLibraryLoading] = useState(true)
  const [libraryError, setLibraryError] = useState<string | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)
  const librarySeq = useRef(0)

  const loadProjects = useCallback(async (filter: '' | OpenMontageProjectStatus) => {
    const seq = ++projectsSeq.current
    setProjectsLoading(true)
    setProjectsError(null)
    try {
      const result = await listOpenMontageProjects({ status: filter || undefined, limit: 200 })
      if (seq !== projectsSeq.current) return
      setProjects(result.projects)
      setProjectsHasMore(Boolean(result.pagination?.hasMore))
    } catch (cause) {
      if (seq !== projectsSeq.current) return
      setProjectsError(errorMessage(cause, '加载视频项目失败，请检查本地服务是否正常'))
    } finally {
      if (seq === projectsSeq.current) setProjectsLoading(false)
    }
  }, [])

  const loadPipelines = useCallback(async (refresh = false) => {
    const seq = ++pipelinesSeq.current
    setPipelinesLoading(true)
    setPipelinesError(null)
    try {
      const result: OpenMontagePipelineList = await listOpenMontagePipelines(refresh)
      if (seq !== pipelinesSeq.current) return
      const valid = result.pipelines.filter((item) => item.valid)
      setPipelines(valid)
      setPipelinesReason(result.reason ?? (valid.length === 0 ? '没有发现可用的真实流水线 manifest' : null))
    } catch (cause) {
      if (seq !== pipelinesSeq.current) return
      setPipelines([])
      setPipelinesError(errorMessage(cause, '读取流水线失败，请检查 OpenMontage 引擎状态'))
    } finally {
      if (seq === pipelinesSeq.current) setPipelinesLoading(false)
    }
  }, [])

  const loadLibrary = useCallback(async () => {
    const seq = ++librarySeq.current
    setLibraryLoading(true)
    setLibraryError(null)
    try {
      const result = await getOpenMontageLibrary()
      if (seq !== librarySeq.current) return
      setLibraryCatalog({
        series: result.series,
        assets: result.assets,
        templates: result.templates,
        paidCalls: false,
      })
    } catch (cause) {
      if (seq !== librarySeq.current) return
      setLibraryError(errorMessage(cause, '读取系列与模板库失败，请检查本地 Host 服务'))
    } finally {
      if (seq === librarySeq.current) setLibraryLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadProjects(statusFilter)
  }, [loadProjects, statusFilter])

  useEffect(() => {
    void loadPipelines(false)
    void loadLibrary()
    return () => {
      projectsSeq.current += 1
      pipelinesSeq.current += 1
      snapshotSeq.current += 1
      librarySeq.current += 1
    }
  }, [loadPipelines, loadLibrary])

  const openProject = useCallback(async (projectId: string) => {
    const seq = ++snapshotSeq.current
    setSelectedId(projectId)
    setSnapshot(null)
    setSnapshotError(null)
    setSnapshotLoading(true)
    try {
      const data = await getOpenMontageProject(projectId)
      if (seq !== snapshotSeq.current) return
      setSnapshot(data)
    } catch (cause) {
      if (seq !== snapshotSeq.current) return
      setSnapshotError(errorMessage(cause, '打开视频项目失败，项目可能已被删除或本地服务不可用'))
    } finally {
      if (seq === snapshotSeq.current) setSnapshotLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!targetProjectId) return
    setCreateOpen(false)
    setQuery('')
    setStatusFilter('')
    void openProject(targetProjectId)
    onTargetConsumed?.()
  }, [targetProjectId, openProject, onTargetConsumed])

  const closeProject = () => {
    snapshotSeq.current += 1
    setSelectedId(null)
    setSnapshot(null)
    setSnapshotError(null)
    setSnapshotLoading(false)
    void loadProjects(statusFilter)
  }

  const visibleProjects = useMemo(() => filterProjectsByQuery(projects, query), [projects, query])

  const validPipelines = pipelines

  const openCreate = () => {
    const initial = defaultCreateVideoProjectForm(validPipelines)
    setForm(initial)
    setCreateError(null)
    createRequestRef.current = null
    setCreateOpen(true)
    void loadLibrary()
    if (validPipelines.length === 0 && !pipelinesLoading) void loadPipelines(true)
  }

  useEffect(() => {
    if (!initialDraft) return
    const initial = defaultCreateVideoProjectForm(validPipelines)
    setForm({
      ...initial,
      title: initialDraft.title?.trim() ?? '',
      topic: initialDraft.topic?.trim() ?? '',
    })
    setCreateError(null)
    createRequestRef.current = null
    setCreateOpen(true)
    void loadLibrary()
    if (validPipelines.length === 0 && !pipelinesLoading) void loadPipelines(true)
    onInitialDraftConsumed?.()
    // initialDraft 由父级消费后清空，仅需响应新的草稿对象
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDraft])

  const openLibraryManager = () => {
    setLibraryOpen(true)
    void loadLibrary()
  }

  const closeLibraryManager = useCallback(() => setLibraryOpen(false), [])

  const closeCreate = () => {
    if (creating) return
    setCreateOpen(false)
    setCreateError(null)
    window.setTimeout(() => createButtonRef.current?.focus(), 0)
  }

  useEffect(() => {
    if (!createOpen) return
    titleInputRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !creating) {
        event.preventDefault()
        closeCreate()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [createOpen, creating])

  useEffect(() => {
    if (!createOpen || form.pipeline || validPipelines.length === 0) return
    setForm((current) => ({ ...current, pipeline: defaultCreateVideoProjectForm(validPipelines).pipeline }))
  }, [createOpen, form.pipeline, validPipelines])

  const updateForm = <K extends keyof CreateVideoProjectForm>(field: K, value: CreateVideoProjectForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }))
    if (createError) setCreateError(null)
  }

  const selectTemplate = (templateId: string) => {
    const template = libraryCatalog?.templates.find((item) => item.templateId === templateId)
    setForm((current) => applyLibraryTemplateToForm(current, template))
    if (createError) setCreateError(null)
  }

  const toggleLibraryAsset = (assetId: string, checked: boolean) => {
    setForm((current) => ({
      ...current,
      libraryAssetIds: checked
        ? Array.from(new Set([...current.libraryAssetIds, assetId]))
        : current.libraryAssetIds.filter((id) => id !== assetId),
    }))
    if (createError) setCreateError(null)
  }

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault()
    if (creating) return
    if (pipelinesLoading && !form.templateId) {
      setCreateError('正在读取真实流水线，请稍候再试')
      return
    }
    const validation = validateCreateVideoProjectForm(form)
    if (validation) {
      setCreateError(validation)
      return
    }
    const selectedTemplate = form.templateId
      ? libraryCatalog?.templates.find((item) => item.templateId === form.templateId) ?? null
      : null
    if (form.templateId && !selectedTemplate) {
      setCreateError('所选模板已不存在，请刷新系列与模板库后重新选择')
      return
    }
    const libraryAssets = selectedLibraryAssetRefs(form, libraryCatalog?.assets ?? [])
    const libraryFields = {
      ...(form.seriesId ? { seriesId: form.seriesId } : {}),
      ...(selectedTemplate ? { templateId: selectedTemplate.templateId, templateVersion: selectedTemplate.currentVersion } : {}),
      ...(libraryAssets.length > 0 ? { libraryAssets } : {}),
    }
    const payload = form.batchMode
      ? {
          templateId: selectedTemplate!.templateId,
          templateVersion: selectedTemplate!.currentVersion,
          ...(form.seriesId ? { seriesId: form.seriesId } : {}),
          ...(form.topic.trim() ? { topic: form.topic.trim() } : {}),
          ...(libraryAssets.length > 0 ? { libraryAssets } : {}),
          items: parseBatchTitles(form.batchTitles).map((title) => ({ title })),
        }
      : {
          title: form.title.trim(),
          topic: form.topic.trim() || undefined,
          pipeline: form.pipeline.trim(),
          language: form.language.trim(),
          durationSec: Number(form.durationSec),
          aspectRatio: form.aspectRatio.trim(),
          fps: Number(form.fps),
          ...libraryFields,
        }
    const fingerprint = JSON.stringify(payload)
    if (!createRequestRef.current || createRequestRef.current.fingerprint !== fingerprint) {
      createRequestRef.current = { fingerprint, id: createClientRequestId() }
    }
    setCreating(true)
    setCreateError(null)
    try {
      if (form.batchMode) {
        const result = await createOpenMontageProjectsBatch({
          ...(payload as Parameters<typeof createOpenMontageProjectsBatch>[0]),
          clientRequestId: createRequestRef.current.id,
        })
        setCreating(false)
        setCreateOpen(false)
        createRequestRef.current = null
        onToast(`${result.count} 个草稿项目已批量创建（未启动运行）`, 'success')
        setQuery('')
        if (statusFilter !== '') {
          setStatusFilter('')
        } else {
          void loadProjects('')
        }
        return
      }
      const result = await createOpenMontageProject({
        ...(payload as Parameters<typeof createOpenMontageProject>[0]),
        clientRequestId: createRequestRef.current.id,
      })
      setCreating(false)
      setCreateOpen(false)
      createRequestRef.current = null
      onToast('视频项目已创建，正在打开项目详情', 'success')
      setQuery('')
      if (statusFilter !== '') {
        setStatusFilter('')
      } else {
        void loadProjects('')
      }
      setSelectedId(result.project.id)
      setSnapshotError(null)
      setSnapshot(result.snapshot ? { ...result.snapshot, paidCalls: false } : null)
      setSnapshotLoading(!result.snapshot)
      if (!result.snapshot) void openProject(result.project.id)
    } catch (cause) {
      setCreating(false)
      setCreateError(errorMessage(cause, form.batchMode ? '批量创建草稿失败，请检查模板与输入后重试' : '创建视频项目失败，请检查输入后重试'))
    }
  }

  const clearFilters = () => {
    setQuery('')
    setStatusFilter('')
  }

  const engineKnown = status?.engine !== null && status?.engine !== undefined
  const engineReady = status?.engine?.engineReady === true
  const renderReady = status?.engine?.renderReady === true
  const agentReady = status?.agentRunner?.available === true
  const selectedTemplate = form.templateId
    ? libraryCatalog?.templates.find((item) => item.templateId === form.templateId) ?? null
    : null
  const reusableAssets = libraryCatalog?.assets ?? []

  return (
    <section className="pa-vstudio" aria-label="AI 视频工坊">
      <style>{videoStudioStyles}</style>
      <style>{projectReviewStyles}</style>
      <style>{costPanelStyles}</style>
      <style>{observabilityStyles}</style>
      <style>{postProductionStyles}</style>
      <style>{deliveryPanelStyles}</style>
      <style>{gzhImportReviewStyles}</style>
      <style>{hotspotImportReviewStyles}</style>
      <style>{comicImportReviewStyles}</style>
      <style>{storybookImportReviewStyles}</style>
      <style>{githubPromoStyles}</style>
      <style>{referenceAnalysisStyles}</style>
      <style>{screenDemoStyles}</style>
      <style>{animationStyles}</style>
      <style>{mediaPipelineStyles}</style>
      <style>{localizationDubStyles}</style>
      <style>{libraryStyles}</style>
      <style>{productionStyles}</style>

      {selectedId ? (
        <ProjectDetailView
          snapshot={snapshot}
          pipelineStages={pipelines.find((item) => item.name === snapshot?.project.pipeline)?.stages ?? []}
          loading={snapshotLoading}
          error={snapshotError}
          onBack={closeProject}
          onRetry={() => void openProject(selectedId)}
          onSnapshotChange={(next) => setSnapshot({ ...next, paidCalls: false })}
          onToast={onToast}
        />
      ) : (
        <>
          <header className="pa-vstudio__header">
            <div className="pa-vstudio__heading">
              <span className="pa-vstudio__eyebrow">OPENMONTAGE · 本地知识视频流水线</span>
              <h1><FilmSlate aria-hidden="true" size={26} weight="duotone" />AI 视频工坊</h1>
              <p>从研究、方案、剧本、分镜到素材、剪辑与渲染，逐步审批并保存真实产物；所有项目数据来自本机 Host 服务。</p>
              <div className="pa-vstudio__chips" aria-label="运行环境状态">
                {engineKnown && (
                  <span className="pa-vstudio__chip" data-tone={engineReady ? 'success' : 'warning'}>
                    {engineReady ? '引擎已就绪' : '引擎未就绪'}
                  </span>
                )}
                {engineKnown && (
                  <span className="pa-vstudio__chip" data-tone={renderReady ? 'success' : 'warning'}>
                    {renderReady ? '渲染依赖已就绪' : '渲染依赖未就绪'}
                  </span>
                )}
                {status && (
                  <span className="pa-vstudio__chip" data-tone={agentReady ? 'success' : 'warning'}>
                    {agentReady ? 'Agent 运行器可用' : 'Agent 运行器不可用'}
                  </span>
                )}
                <span className="pa-vstudio__chip" data-tone="neutral">不发起付费调用</span>
              </div>
            </div>
            <div className="pa-vstudio__header-actions">
              {onOpenSettings && (
                <button type="button" className="pa-vstudio__btn" onClick={onOpenSettings}>设置中心</button>
              )}
              <button
                type="button"
                className="pa-vstudio__btn"
                data-testid="batch-production-open"
                onClick={() => setBatchOpen(true)}
              >
                批量生产
              </button>
              <button
                type="button"
                className="pa-vstudio__btn"
                data-testid="library-manager-open"
                onClick={openLibraryManager}
              >
                系列与模板库
              </button>
              <button type="button" className="pa-vstudio__btn" onClick={() => void loadProjects(statusFilter)} disabled={projectsLoading}>
                <ArrowClockwise aria-hidden="true" size={17} />{projectsLoading ? '加载中…' : '刷新列表'}
              </button>
              <GithubPromoLauncher
                pipelines={validPipelines}
                pipelinesLoading={pipelinesLoading}
                onImported={(projectId) => {
                  setQuery('')
                  if (statusFilter !== '') {
                    setStatusFilter('')
                  } else {
                    void loadProjects('')
                  }
                  void openProject(projectId)
                }}
                onToast={onToast}
              />
              <ReferenceAnalysisLauncher
                pipelines={validPipelines}
                pipelinesLoading={pipelinesLoading}
                onImported={(projectId) => {
                  setQuery('')
                  if (statusFilter !== '') {
                    setStatusFilter('')
                  } else {
                    void loadProjects('')
                  }
                  void openProject(projectId)
                }}
                onToast={onToast}
              />
              <ScreenDemoLauncher
                onImported={(projectId) => {
                  setQuery('')
                  if (statusFilter !== '') {
                    setStatusFilter('')
                  } else {
                    void loadProjects('')
                  }
                  void openProject(projectId)
                }}
                onToast={onToast}
              />
              <AnimationLauncher
                onImported={(projectId) => {
                  setQuery('')
                  if (statusFilter !== '') {
                    setStatusFilter('')
                  } else {
                    void loadProjects('')
                  }
                  void openProject(projectId)
                }}
                onToast={onToast}
              />
              <MediaPipelineLauncher
                onImported={(projectId) => {
                  setQuery('')
                  if (statusFilter !== '') {
                    setStatusFilter('')
                  } else {
                    void loadProjects('')
                  }
                  void openProject(projectId)
                }}
                onToast={onToast}
              />
              <ClipPipelineLauncher
                onImported={(projectId) => {
                  setQuery('')
                  if (statusFilter !== '') {
                    setStatusFilter('')
                  } else {
                    void loadProjects('')
                  }
                  void openProject(projectId)
                }}
                onToast={onToast}
              />
              <SpokespersonLauncher
                onImported={(projectId) => {
                  setQuery('')
                  if (statusFilter !== '') {
                    setStatusFilter('')
                  } else {
                    void loadProjects('')
                  }
                  void openProject(projectId)
                }}
                onToast={onToast}
              />
              <LocalizationDubLauncher
                onImported={(projectId) => {
                  setQuery('')
                  if (statusFilter !== '') {
                    setStatusFilter('')
                  } else {
                    void loadProjects('')
                  }
                  void openProject(projectId)
                }}
                onToast={onToast}
              />
              <button ref={createButtonRef} type="button" className="pa-vstudio__btn" data-primary="true" onClick={openCreate}>
                <Plus aria-hidden="true" size={18} />新建视频项目
              </button>
            </div>
          </header>

          <div className="pa-vstudio__toolbar" role="search" aria-label="搜索与筛选视频项目">
            <label className="pa-vstudio__search">
              <span className="pa-visually-hidden">搜索视频项目</span>
              <MagnifyingGlass aria-hidden="true" size={17} />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="按标题、主题、流水线或项目 ID 搜索"
                aria-label="搜索视频项目"
              />
            </label>
            <label className="pa-vstudio__filter">
              <span>状态筛选</span>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as '' | OpenMontageProjectStatus)}
                aria-label="按项目状态筛选"
              >
                {OPENMONTAGE_STATUS_FILTERS.map((item) => (
                  <option key={item.value || 'all'} value={item.value}>{item.label}</option>
                ))}
              </select>
            </label>
            <span className="pa-vstudio__count" aria-live="polite">
              {projectsLoading ? '正在加载项目…' : `显示 ${visibleProjects.length} / ${projects.length} 个项目`}
            </span>
          </div>

          {projectsError && (
            <div className="pa-vstudio__alert" role="alert" data-tone="danger">
              <WarningCircle aria-hidden="true" size={19} />
              <div>
                <strong>视频项目加载失败</strong>
                <p>{projectsError}</p>
              </div>
              <button type="button" className="pa-vstudio__btn" onClick={() => void loadProjects(statusFilter)}>重试</button>
            </div>
          )}

          {projectsLoading && projects.length === 0 && !projectsError && (
            <div className="pa-vstudio__loading" role="status" aria-live="polite">
              <SpinnerGap aria-hidden="true" size={20} className="pa-vstudio__spin" />正在读取真实视频项目…
            </div>
          )}

          {!projectsLoading && !projectsError && visibleProjects.length === 0 && (
            <div className="pa-vstudio__empty">
              {projects.length === 0 && !query.trim() && !statusFilter ? (
                <>
                  <div className="pa-vstudio__empty-icon"><FolderOpen aria-hidden="true" size={27} weight="duotone" /></div>
                  <strong>还没有视频项目</strong>
                  <p>新建第一个项目，设置主题、画面比例与时长，随后进入逐步审批的本地视频流水线。</p>
                  <button type="button" className="pa-vstudio__btn" data-primary="true" onClick={openCreate}>
                    <Plus aria-hidden="true" size={17} />新建视频项目
                  </button>
                </>
              ) : (
                <>
                  <div className="pa-vstudio__empty-icon"><MagnifyingGlass aria-hidden="true" size={27} weight="duotone" /></div>
                  <strong>没有匹配的视频项目</strong>
                  <p>当前搜索词或状态筛选下没有项目，试试清除筛选条件或切换状态。</p>
                  <button type="button" className="pa-vstudio__btn" onClick={clearFilters}>清除筛选</button>
                </>
              )}
            </div>
          )}

          {!projectsLoading && visibleProjects.length > 0 && (
            <div className="pa-vstudio__grid">
              {visibleProjects.map((project) => (
                <article key={project.id} className="pa-vstudio__card">
                  <div className="pa-vstudio__card-head">
                    <h2>{project.title}</h2>
                    <span className="pa-vstudio__status" data-tone={projectStatusTone(project.status)}>
                      {projectStatusLabel(project.status)}
                    </span>
                  </div>
                  <p className="pa-vstudio__topic">
                    {typeof project.settings?.topic === 'string' && project.settings.topic.trim()
                      ? project.settings.topic
                      : '尚未填写主题，可在项目配置中补充'}
                  </p>
                  {projectLibrarySummary(project) && (
                    <p className="pa-vstudio__card-library" data-testid="project-library-summary">
                      {projectLibrarySummary(project)}
                    </p>
                  )}
                  <dl className="pa-vstudio__meta">
                    <div><dt>流水线</dt><dd>{project.pipeline}</dd></div>
                    <div><dt>规格</dt><dd>{projectSpecSummary(project) || '默认配置'}</dd></div>
                    <div><dt>修订</dt><dd>r{project.revision}{project.currentStage ? ` · ${project.currentStage}` : ''}</dd></div>
                    <div><dt>更新时间</dt><dd>{formatLocalTime(project.updatedAt)}</dd></div>
                  </dl>
                  <div className="pa-vstudio__card-foot">
                    <span className="pa-vstudio__id" title={project.id}>{project.id.slice(0, 8)}</span>
                    <button type="button" className="pa-vstudio__btn" onClick={() => void openProject(project.id)}>
                      打开项目<CaretRight aria-hidden="true" size={16} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          {projectsHasMore && !projectsLoading && (
            <p className="pa-vstudio__hint">当前显示最近 200 个项目；更早的项目请归档或在后续版本中使用分页查看。</p>
          )}
        </>
      )}

      {createOpen && (
        <div
          className="pa-vstudio__modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeCreate()
          }}
        >
          <section className="pa-vstudio__modal" role="dialog" aria-modal="true" aria-labelledby="pa-vstudio-create-title">
            <header className="pa-vstudio__modal-head">
              <div>
                <span className="pa-vstudio__eyebrow">NEW OPENMONTAGE PROJECT</span>
                <h2 id="pa-vstudio-create-title">新建视频项目</h2>
              </div>
              <button type="button" className="pa-vstudio__icon-btn" aria-label="关闭新建项目" onClick={closeCreate} disabled={creating}>
                <X aria-hidden="true" size={19} />
              </button>
            </header>

            <form className="pa-vstudio__form" onSubmit={submitCreate} noValidate>
              <div className="pa-library-create__selector">
                <label className="pa-vstudio__field">
                  <span>所属系列（可选）</span>
                  <select
                    value={form.seriesId}
                    onChange={(event) => updateForm('seriesId', event.target.value)}
                    disabled={creating || libraryLoading}
                    aria-label="选择所属系列"
                  >
                    <option value="">不关联系列</option>
                    {(libraryCatalog?.series ?? []).map((series) => (
                      <option key={series.id} value={series.id}>{series.name}</option>
                    ))}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>版本化模板（可选）</span>
                  <select
                    value={form.templateId}
                    onChange={(event) => selectTemplate(event.target.value)}
                    disabled={creating || libraryLoading}
                    aria-label="选择版本化模板"
                  >
                    <option value="">不使用模板</option>
                    {(libraryCatalog?.templates ?? []).map((template) => (
                      <option key={template.templateId} value={template.templateId}>
                        {template.name} v{template.currentVersion} · {template.pipeline}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {libraryLoading && (
                <p className="pa-vstudio__inline-note" role="status">
                  <SpinnerGap aria-hidden="true" size={15} className="pa-vstudio__spin" />
                  <span>正在读取系列与模板库…</span>
                </p>
              )}
              {!libraryLoading && libraryError && (
                <div className="pa-vstudio__inline-note" role="status">
                  <span>系列与模板库读取失败：{libraryError}</span>
                  <button type="button" className="pa-vstudio__link-btn" onClick={() => void loadLibrary()}>重试</button>
                </div>
              )}
              {selectedTemplate && (
                <div className="pa-library-create__template-note" data-testid="selected-template-note">
                  <strong>{selectedTemplate.name} v{selectedTemplate.currentVersion}</strong>
                  <span>流水线固定为 {selectedTemplate.pipeline}</span>
                  <span>费用策略：{libraryCostPolicyLabel(selectedTemplate.costPolicy)}</span>
                  <span>模板参数会作为默认值，可在下方按需覆盖；创建后绑定快照不可变。</span>
                </div>
              )}

              {reusableAssets.length > 0 && (
                <fieldset className="pa-library-create__assets">
                  <legend>复用授权资产（角色 / 音色 / 风格，可选）</legend>
                  <div className="pa-library-create__asset-list">
                    {reusableAssets.map((asset) => {
                      const checked = form.libraryAssetIds.includes(asset.assetId)
                      return (
                        <label key={asset.assetId} className="pa-library-create__asset">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(event) => toggleLibraryAsset(asset.assetId, event.target.checked)}
                            disabled={creating}
                          />
                          <span className="pa-library-panel__kind">{libraryAssetKindLabel(asset.kind)}</span>
                          <span className="pa-library-create__asset-body">
                            <strong>{asset.name} v{asset.currentVersion}</strong>
                            <small>来源：{asset.source} · 许可：{asset.license} · 已确认授权</small>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              )}

              <label className="pa-library-create__check">
                <input
                  type="checkbox"
                  checked={form.batchMode}
                  onChange={(event) => updateForm('batchMode', event.target.checked)}
                  disabled={creating || !form.templateId}
                />
                <span>批量创建草稿（需要先选择版本化模板，创建后不会自动运行或产生付费调用）</span>
              </label>
              {!form.templateId && (
                <p className="pa-vstudio__hint">批量创建需要先选择版本化模板。</p>
              )}

              {form.batchMode ? (
                <label className="pa-vstudio__field">
                  <span>项目标题列表（每行一个，1–50 个）<em aria-hidden="true">*</em></span>
                  <textarea
                    value={form.batchTitles}
                    rows={5}
                    onChange={(event) => updateForm('batchTitles', event.target.value)}
                    placeholder={'例如：\n系列第 1 期：开场介绍\n系列第 2 期：核心观点'}
                    disabled={creating}
                    aria-label="批量项目标题列表"
                  />
                </label>
              ) : (
                <label className="pa-vstudio__field">
                  <span>项目标题<em aria-hidden="true">*</em></span>
                  <input
                    ref={titleInputRef}
                    type="text"
                    value={form.title}
                    maxLength={200}
                    onChange={(event) => updateForm('title', event.target.value)}
                    placeholder="例如：固定时段排练如何提升到场率"
                    required
                    disabled={creating}
                  />
                </label>
              )}

              <label className="pa-vstudio__field">
                <span>{form.batchMode ? '默认主题 / 内容方向（可选）' : '主题 / 内容方向'}</span>
                <textarea
                  value={form.topic}
                  maxLength={4000}
                  rows={3}
                  onChange={(event) => updateForm('topic', event.target.value)}
                  placeholder="描述虚构或公开主题、目标观众与核心观点，供后续研究阶段使用"
                  disabled={creating}
                />
              </label>

              <label className="pa-vstudio__field">
                <span>流水线<em aria-hidden="true">*</em></span>
                <select
                  value={form.pipeline}
                  onChange={(event) => updateForm('pipeline', event.target.value)}
                  disabled={creating || pipelinesLoading || validPipelines.length === 0 || Boolean(selectedTemplate)}
                  required
                >
                  {form.pipeline && !validPipelines.some((item) => item.name === form.pipeline) && (
                    <option value={form.pipeline}>{form.pipeline}（来自模板）</option>
                  )}
                  {validPipelines.length === 0 && (
                    <option value="">{pipelinesLoading ? '正在读取真实流水线…' : '没有可用的流水线'}</option>
                  )}
                  {validPipelines.map((pipeline) => (
                    <option key={pipeline.name} value={pipeline.name}>
                      {pipeline.name}{pipeline.version ? ` · v${pipeline.version}` : ''}{pipeline.available ? '' : '（当前不可用）'}
                    </option>
                  ))}
                </select>
              </label>
              {selectedTemplate && (
                <p className="pa-vstudio__hint">已选模板时流水线跟随模板版本，避免管线不一致。</p>
              )}

              {!pipelinesLoading && (pipelinesError || pipelinesReason) && (
                <div className="pa-vstudio__inline-note" role="status">
                  <span>{pipelinesError ?? pipelinesReason}</span>
                  <button type="button" className="pa-vstudio__link-btn" onClick={() => void loadPipelines(true)} disabled={pipelinesLoading}>
                    重新检测流水线
                  </button>
                </div>
              )}

              <div className="pa-vstudio__field-grid">
                <label className="pa-vstudio__field">
                  <span>画面比例</span>
                  <select
                    value={form.aspectRatio}
                    onChange={(event) => updateForm('aspectRatio', event.target.value)}
                    disabled={creating}
                  >
                    {ASPECT_RATIO_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
                <label className="pa-vstudio__field">
                  <span>语言</span>
                  <input
                    type="text"
                    value={form.language}
                    maxLength={35}
                    onChange={(event) => updateForm('language', event.target.value)}
                    placeholder="zh-CN"
                    disabled={creating}
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>时长（秒）</span>
                  <input
                    type="number"
                    value={form.durationSec}
                    min={1}
                    max={7200}
                    step={1}
                    onChange={(event) => updateForm('durationSec', event.target.value)}
                    disabled={creating}
                  />
                </label>
                <label className="pa-vstudio__field">
                  <span>帧率（fps）</span>
                  <input
                    type="number"
                    value={form.fps}
                    min={1}
                    max={120}
                    step={1}
                    onChange={(event) => updateForm('fps', event.target.value)}
                    disabled={creating}
                  />
                </label>
              </div>

              <p className="pa-vstudio__form-note">
                {form.batchMode
                  ? '批量创建只会生成草稿项目与不可变库绑定快照，不会自动启动流水线阶段、创建运行任务或发起付费调用。'
                  : '项目创建后会生成真实的项目目录与修订记录，不调用付费 API；详细配置与审批将在项目内继续完成。'}
              </p>

              {createError && (
                <div className="pa-vstudio__alert" role="alert" data-tone="danger">
                  <WarningCircle aria-hidden="true" size={18} />
                  <div><strong>{form.batchMode ? '无法批量创建草稿' : '无法创建项目'}</strong><p>{createError}</p></div>
                </div>
              )}

              <div className="pa-vstudio__form-actions">
                <button type="button" className="pa-vstudio__btn" onClick={closeCreate} disabled={creating}>取消</button>
                <button
                  type="submit"
                  className="pa-vstudio__btn"
                  data-primary="true"
                  disabled={creating || (pipelinesLoading && !selectedTemplate) || (!selectedTemplate && validPipelines.length === 0)}
                >
                  {creating ? <SpinnerGap aria-hidden="true" size={17} className="pa-vstudio__spin" /> : <Plus aria-hidden="true" size={17} />}
                  {creating ? '正在创建…' : form.batchMode ? `批量创建 ${parseBatchTitles(form.batchTitles).length} 个草稿` : '创建项目'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      <LibraryManager
        open={libraryOpen}
        catalog={libraryCatalog}
        loading={libraryLoading}
        error={libraryError}
        pipelines={validPipelines}
        onRefresh={loadLibrary}
        onClose={closeLibraryManager}
        onToast={onToast}
      />
      <BatchProductionPanel
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        onOpenProject={(projectId) => {
          setQuery('')
          if (statusFilter !== '') {
            setStatusFilter('')
          } else {
            void loadProjects('')
          }
          void openProject(projectId)
        }}
        onToast={onToast}
      />
    </section>
  )
}

function ProjectDetailView({
  snapshot,
  pipelineStages,
  loading,
  error,
  onBack,
  onRetry,
  onSnapshotChange,
  onToast,
}: {
  snapshot: OpenMontageSnapshot | null
  pipelineStages: OpenMontagePipelineStage[]
  loading: boolean
  error: string | null
  onBack: () => void
  onRetry: () => void
  onSnapshotChange: (snapshot: OpenMontageSnapshot) => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}) {
  const [proposal, setProposal] = useState<OpenMontageProposalResponse | null>(null)
  const [proposalLoading, setProposalLoading] = useState(false)
  const [proposalError, setProposalError] = useState<OpenMontageErrorInfo | null>(null)
  const [researchBusy, setResearchBusy] = useState(false)
  const [proposalBusy, setProposalBusy] = useState(false)
  const [actionBusy, setActionBusy] = useState<'approve' | 'reject' | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<OpenMontageErrorInfo | null>(null)
  const proposalSeq = useRef(0)
  const tracker = useRef(new IdempotencyKeyCache())
  const researchInFlight = useRef(false)
  const proposalInFlight = useRef(false)
  const actionInFlight = useRef(false)
  const projectId = snapshot?.project.id ?? null
  const snapshotRevision = snapshot?.revision ?? null

  const loadProposal = useCallback(async (targetProjectId: string) => {
    const seq = ++proposalSeq.current
    setProposalLoading(true)
    setProposalError(null)
    try {
      const data = await getOpenMontageProposal(targetProjectId)
      if (seq !== proposalSeq.current) return
      setProposal(data)
    } catch (cause) {
      if (seq !== proposalSeq.current) return
      if (cause instanceof HostError && (cause.code === 'PROPOSAL_ARTIFACT_NOT_FOUND' || cause.status === 404)) {
        setProposal(null)
        setProposalError(null)
      } else {
        setProposalError(describeOpenMontageError(cause, '读取创意方案失败，请刷新后重试'))
      }
    } finally {
      if (seq === proposalSeq.current) setProposalLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!projectId) return
    void loadProposal(projectId)
  }, [projectId, snapshotRevision, loadProposal])

  useEffect(() => {
    proposalSeq.current += 1
    tracker.current.clear()
    researchInFlight.current = false
    proposalInFlight.current = false
    actionInFlight.current = false
    setProposal(null)
    setProposalError(null)
    setProposalLoading(false)
    setResearchBusy(false)
    setProposalBusy(false)
    setActionBusy(null)
    setActionNotice(null)
    setActionError(null)
  }, [projectId])

  useEffect(() => () => {
    proposalSeq.current += 1
  }, [])

  const researchArtifact = useMemo(() => latestArtifactOfType(snapshot, 'research_brief'), [snapshot])

  const generateResearch = async () => {
    if (!snapshot || researchInFlight.current) return
    researchInFlight.current = true
    setResearchBusy(true)
    setActionError(null)
    setActionNotice(null)
    const fingerprint = stableStringify({
      projectId: snapshot.project.id,
      revision: snapshot.revision,
      title: snapshot.project.title,
      topic: snapshot.project.settings?.topic ?? null,
      sources: snapshot.project.settings?.researchSources ?? null,
      researchArtifactId: researchArtifact?.id ?? null,
      researchArtifactRevision: researchArtifact?.artifactRevision ?? null,
    })
    const clientRequestId = tracker.current.key('research', fingerprint)
    try {
      const result = await generateOpenMontageResearch(snapshot.project.id, clientRequestId)
      researchInFlight.current = false
      setResearchBusy(false)
      onSnapshotChange(result.snapshot)
      const message = result.duplicate
        ? 'Host 返回了原研究简报生成结果（幂等），未重复生成。'
        : `研究简报 r${result.artifact.artifactRevision} 已生成：仅使用授权来源离线生成，未访问网络、未调用付费 API。`
      setActionNotice(message)
      onToast(message, 'success')
      void loadProposal(snapshot.project.id)
    } catch (cause) {
      researchInFlight.current = false
      setResearchBusy(false)
      setActionError(describeOpenMontageError(cause, '生成研究简报失败，请检查授权来源后重试'))
    }
  }

  const generateProposal = async () => {
    if (!snapshot || proposalInFlight.current) return
    proposalInFlight.current = true
    setProposalBusy(true)
    setActionError(null)
    setActionNotice(null)
    const fingerprint = stableStringify({
      projectId: snapshot.project.id,
      revision: snapshot.revision,
      researchArtifactId: researchArtifact?.id ?? null,
      researchArtifactRevision: researchArtifact?.artifactRevision ?? null,
      proposalArtifactId: proposal?.artifactId ?? null,
      proposalRevision: proposal?.proposalRevision ?? null,
    })
    const clientRequestId = tracker.current.key('proposal', fingerprint)
    try {
      const result = await generateOpenMontageProposal(snapshot.project.id, clientRequestId)
      proposalInFlight.current = false
      setProposalBusy(false)
      setProposal(result)
      if (result.snapshot) onSnapshotChange(result.snapshot)
      else onRetry()
      const message = result.duplicate
        ? 'Host 返回了原创意方案生成结果（幂等），未重复生成。'
        : `创意方案 r${result.proposalRevision} 已生成，包含概念对比、技术路径与费用估算，等待人工审批。`
      setActionNotice(message)
      onToast(message, 'success')
    } catch (cause) {
      proposalInFlight.current = false
      setProposalBusy(false)
      setActionError(describeOpenMontageError(cause, '生成创意方案失败，请稍后重试'))
    }
  }

  const submitApprove = async (input: { comment?: string; renderRuntime?: string }) => {
    if (!snapshot || !proposal || actionInFlight.current) return
    actionInFlight.current = true
    setActionBusy('approve')
    setActionError(null)
    setActionNotice(null)
    const stageRevision = proposalStageRevision(snapshot)
    const fingerprint = stableStringify({
      projectId: snapshot.project.id,
      expectedRevision: snapshot.revision,
      stageKey: 'proposal',
      stageRevision,
      comment: input.comment ?? null,
      renderRuntime: input.renderRuntime ?? null,
      artifactId: proposal.artifactId,
      proposalRevision: proposal.proposalRevision,
    })
    const clientRequestId = tracker.current.key('approve', fingerprint)
    try {
      const result = await approveOpenMontageProject(snapshot.project.id, {
        clientRequestId,
        expectedRevision: snapshot.revision,
        stageKey: 'proposal',
        stageRevision,
        ...(input.comment ? { comment: input.comment } : {}),
        ...(input.renderRuntime ? { renderRuntime: input.renderRuntime } : {}),
      })
      actionInFlight.current = false
      setActionBusy(null)
      onSnapshotChange(result.snapshot)
      const parts: string[] = []
      if (result.duplicate) {
        parts.push('Host 返回了原审批结果（幂等），没有创建重复审批或重复任务。')
      } else {
        parts.push(`已批准方案 r${result.proposalRevision ?? proposal.proposalRevision}（阶段 proposal r${stageRevision}）。`)
      }
      if (result.renderRuntime) parts.push(`渲染运行时：${result.renderRuntime}。`)
      if (result.reservedCosts && result.reservedCosts.length > 0) {
        parts.push(`已预留 ${result.reservedCosts.length} 项费用。`)
      }
      if (result.unknownPriceCount && result.unknownPriceCount > 0) {
        parts.push(`仍有 ${result.unknownPriceCount} 个未知价格项，未按 $0 处理。`)
      }
      parts.push('项目已进入排队状态；本操作未直接调用外部生成 API。')
      const message = parts.join(' ')
      setActionNotice(message)
      onToast(message, 'success')
    } catch (cause) {
      actionInFlight.current = false
      setActionBusy(null)
      setActionError(describeOpenMontageError(cause, '批准方案失败，请刷新后重试'))
    }
  }

  const submitReject = async (input: { comment: string }) => {
    if (!snapshot || !proposal || actionInFlight.current) return
    actionInFlight.current = true
    setActionBusy('reject')
    setActionError(null)
    setActionNotice(null)
    const stageRevision = proposalStageRevision(snapshot)
    const fingerprint = stableStringify({
      projectId: snapshot.project.id,
      expectedRevision: snapshot.revision,
      stageKey: 'proposal',
      stageRevision,
      comment: input.comment,
      artifactId: proposal.artifactId,
      proposalRevision: proposal.proposalRevision,
    })
    const clientRequestId = tracker.current.key('reject', fingerprint)
    try {
      const result = await rejectOpenMontageProject(snapshot.project.id, {
        clientRequestId,
        expectedRevision: snapshot.revision,
        stageKey: 'proposal',
        stageRevision,
        comment: input.comment,
      })
      actionInFlight.current = false
      setActionBusy(null)
      onSnapshotChange(result.snapshot)
      const message = result.duplicate
        ? 'Host 返回了原拒绝结果（幂等），没有创建重复审批记录。'
        : '方案已拒绝，项目已回到草稿；可修改配置或重新生成方案后再次审批。'
      setActionNotice(message)
      onToast(message, 'success')
    } catch (cause) {
      actionInFlight.current = false
      setActionBusy(null)
      setActionError(describeOpenMontageError(cause, '拒绝方案失败，请刷新后重试'))
    }
  }

  return (
    <div className="pa-vstudio__detail">
      <div className="pa-vstudio__detail-top">
        <button type="button" className="pa-vstudio__btn" onClick={onBack}>
          <ArrowLeft aria-hidden="true" size={17} />返回项目列表
        </button>
        <button type="button" className="pa-vstudio__btn" onClick={onRetry} disabled={loading}>
          <ArrowClockwise aria-hidden="true" size={17} />{loading ? '刷新中…' : '刷新项目'}
        </button>
      </div>

      {loading && !snapshot && (
        <div className="pa-vstudio__loading" role="status" aria-live="polite">
          <SpinnerGap aria-hidden="true" size={20} className="pa-vstudio__spin" />正在读取项目真实快照…
        </div>
      )}

      {error && !loading && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>无法打开项目</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={onRetry}>重试</button>
        </div>
      )}

      {snapshot && (
        <>
          <header className="pa-vstudio__detail-head">
            <div>
              <span className="pa-vstudio__eyebrow">PROJECT SNAPSHOT</span>
              <h1>{snapshot.project.title}</h1>
              <p className="pa-vstudio__detail-sub">
                <span className="pa-vstudio__status" data-tone={projectStatusTone(snapshot.project.status)}>
                  {projectStatusLabel(snapshot.project.status)}
                </span>
                <span>流水线 {snapshot.project.pipeline}</span>
                <span>修订 r{snapshot.revision}</span>
                <span>更新 {formatLocalTime(snapshot.project.updatedAt)}</span>
              </p>
            </div>
          </header>

          <ComicImportReviewPanel snapshot={snapshot} />
          <StorybookImportReviewPanel snapshot={snapshot} />
          <GzhImportReviewPanel snapshot={snapshot} />
          <HotspotImportReviewPanel snapshot={snapshot} />
          <GithubPromoReviewPanel snapshot={snapshot} />
          <ReferenceAnalysisReviewPanel snapshot={snapshot} />
          <ScreenDemoReviewPanel snapshot={snapshot} />
          <AnimationReviewPanel snapshot={snapshot} />
          <MediaPipelineReviewPanel snapshot={snapshot} />
          <ClipPipelineReviewPanel snapshot={snapshot} />
          <SpokespersonReviewPanel snapshot={snapshot} />
          <LocalizationDubReviewPanel snapshot={snapshot} />

          <ProjectEditorPanel
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onRefresh={onRetry}
          />

          <LibraryAssociationPanel snapshot={snapshot} />

          <ProposalReviewPanel
            snapshot={snapshot}
            proposal={proposal}
            proposalLoading={proposalLoading}
            proposalError={proposalError}
            researchArtifact={researchArtifact}
            researchBusy={researchBusy}
            proposalBusy={proposalBusy}
            actionBusy={actionBusy}
            actionError={actionError}
            notice={actionNotice}
            onGenerateResearch={() => void generateResearch()}
            onGenerateProposal={() => void generateProposal()}
            onApprove={(input) => void submitApprove(input)}
            onReject={(input) => void submitReject(input)}
            onRefreshProposal={() => {
              if (projectId) void loadProposal(projectId)
            }}
          />

          <CostPanel
            snapshot={snapshot}
            onToast={onToast}
            onRefresh={onRetry}
          />

          <ObservabilityPanel
            key={`observability-${snapshot.project.id}`}
            projectId={snapshot.project.id}
            onToast={onToast}
          />

          <StoryEditorPanel
            key={`story-${snapshot.project.id}`}
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onRefreshProject={onRetry}
            onToast={onToast}
          />

          <PostProductionPanel
            key={`production-${snapshot.project.id}`}
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onRefreshProject={onRetry}
            onToast={onToast}
          />

          <AdvancedRenderPanel
            key={`render-${snapshot.project.id}`}
            snapshot={snapshot}
            onToast={onToast}
          />

          <DeliveryPanel
            key={`delivery-${snapshot.project.id}`}
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onRefreshProject={onRetry}
            onToast={onToast}
          />

          <PipelineTimelinePanel
            key={snapshot.project.id}
            snapshot={snapshot}
            pipelineStages={pipelineStages}
            onSnapshotChange={onSnapshotChange}
            onRefreshProject={onRetry}
            onToast={onToast}
          />

          <div className="pa-vstudio__detail-grid">
            <section className="pa-vstudio__panel" aria-labelledby="pa-vstudio-settings-title">
              <h2 id="pa-vstudio-settings-title">项目配置快照</h2>
              <dl className="pa-vstudio__facts">
                <div><dt>主题</dt><dd>{typeof snapshot.project.settings?.topic === 'string' && snapshot.project.settings.topic.trim() ? snapshot.project.settings.topic : '未填写'}</dd></div>
                <div><dt>语言</dt><dd>{typeof snapshot.project.settings?.language === 'string' ? snapshot.project.settings.language : '未设置'}</dd></div>
                <div><dt>时长</dt><dd>{typeof snapshot.project.settings?.durationSec === 'number' ? `${snapshot.project.settings.durationSec} 秒` : '未设置'}</dd></div>
                <div><dt>画面比例</dt><dd>{typeof snapshot.project.settings?.aspectRatio === 'string' ? snapshot.project.settings.aspectRatio : '未设置'}</dd></div>
                <div><dt>帧率</dt><dd>{typeof snapshot.project.settings?.fps === 'number' ? `${snapshot.project.settings.fps} fps` : '未设置'}</dd></div>
                <div><dt>预算</dt><dd>{formatBudget(snapshot.project)}</dd></div>
                <div><dt>当前阶段</dt><dd>{snapshot.project.currentStage ?? '未开始'}</dd></div>
                <div><dt>创建时间</dt><dd>{formatLocalTime(snapshot.project.createdAt)}</dd></div>
                <div><dt>项目 ID</dt><dd className="pa-vstudio__mono">{snapshot.project.id}</dd></div>
                <div><dt>引擎 commit</dt><dd className="pa-vstudio__mono">{snapshot.project.engineCommit}</dd></div>
              </dl>
            </section>

            <section className="pa-vstudio__panel" aria-labelledby="pa-vstudio-counts-title">
              <h2 id="pa-vstudio-counts-title">项目产物概览</h2>
              <div className="pa-vstudio__stats">
                <div><span>阶段</span><strong>{snapshot.stages.length}</strong></div>
                <div><span>产物</span><strong>{snapshot.artifacts.length}</strong></div>
                <div><span>审批</span><strong>{snapshot.approvals.length}</strong></div>
                <div><span>运行</span><strong>{snapshot.runs.length}</strong></div>
                <div><span>费用记录</span><strong>{snapshot.costs.length}</strong></div>
                <div><span>事件序号</span><strong>{snapshot.lastEventSeq}</strong></div>
              </div>
              <p className="pa-vstudio__hint">以上计数来自 Host 返回的真实持久化快照；审批与配置修改只在 Host 确认成功后才更新。</p>
            </section>
          </div>

          <section className="pa-vstudio__panel" aria-labelledby="pa-vstudio-stages-title">
            <h2 id="pa-vstudio-stages-title">阶段记录</h2>
            {snapshot.stages.length === 0 ? (
              <p className="pa-vstudio__hint">该项目还没有运行阶段，可在后续流程控制中启动第一阶段。</p>
            ) : (
              <ul className="pa-vstudio__stage-list">
                {snapshot.stages.map((stage) => (
                  <li key={`${stage.stageKey}:${stage.stageRevision}`}>
                    <strong>{stage.stageKey}</strong>
                    <span>r{stage.stageRevision}</span>
                    <span>{stage.status}</span>
                    <span>尝试 {stage.attempt}</span>
                    {stage.errorCode && <span data-tone="danger">{stage.errorCode}</span>}
                    <span>{formatLocalTime(stage.updatedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="pa-vstudio__panel" aria-labelledby="pa-vstudio-artifacts-title">
            <h2 id="pa-vstudio-artifacts-title">最近产物</h2>
            {snapshot.artifacts.length === 0 ? (
              <p className="pa-vstudio__hint">还没有持久化产物。</p>
            ) : (
              <ul className="pa-vstudio__artifact-list">
                {snapshot.artifacts.slice(0, 12).map((artifact) => (
                  <li key={artifact.id}>
                    <span className="pa-vstudio__tag">{artifact.stageKey}</span>
                    <span className="pa-vstudio__mono">{artifact.relativePath}</span>
                    <span>{artifact.type}</span>
                    <span>{artifact.sizeBytes} B</span>
                    <span>{formatLocalTime(artifact.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}
