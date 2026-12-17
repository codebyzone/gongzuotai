import { describe, expect, it } from 'vitest'
import { HostError, type OpenMontageCapabilitiesResponse, type OpenMontageProjectRecord, type OpenMontageProposalResponse, type OpenMontageSnapshot } from '../hostClient'
import {
  IdempotencyKeyCache,
  buildUpdateProjectPayload,
  defaultProjectEditForm,
  describeOpenMontageError,
  latestArtifactOfType,
  parseBudgetCapMinor,
  resolveRuntimeChoices,
  stableStringify,
  summarizeProposal,
  validateProjectEditForm,
  type ProjectEditForm,
} from './projectReviewModel'

function projectRecord(overrides: Partial<OpenMontageProjectRecord> = {}): OpenMontageProjectRecord {
  return {
    id: 'proj-review-1',
    title: '虚构排练项目',
    pipeline: 'proposal-demo',
    engineCommit: 'test-commit',
    manifestHash: '',
    agentKind: 'harness-headless',
    revision: 3,
    status: 'awaiting_approval',
    currentStage: 'proposal',
    sourceType: null,
    sourceId: null,
    sourceRevision: null,
    settings: {
      topic: '虚构主题：固定时段排练',
      language: 'zh-CN',
      durationSec: 45,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'CNY', capMinor: 1234, requirePaidApproval: false },
      researchSources: [
        {
          id: 'source-1',
          title: '来源一',
          url: 'https://example.com/a',
          sourceType: 'report',
          reliability: 'primary',
          summary: '原始摘要',
          gap: '缺口',
          uncertainty: '不确定性',
          content: '正文',
          publishedAt: '2026-01-01',
          facts: [{ claim: '事实一', credibility: 'primary_source', surpriseFactor: 'notable', usableAs: '统计' }],
          questions: ['问题一'],
          misconceptions: [{ myth: '误区', reality: '事实' }],
        },
      ],
    },
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    archivedAt: null,
    ...overrides,
  }
}

function snapshotOf(project: OpenMontageProjectRecord = projectRecord()): OpenMontageSnapshot {
  return {
    project,
    revision: project.revision,
    stages: [{ projectId: project.id, stageKey: 'proposal', stageRevision: 1, status: 'awaiting_approval', taskId: null, checkpointRef: null, checkpointHash: null, attempt: 0, errorCode: null, updatedAt: project.updatedAt }],
    artifacts: [],
    approvals: [],
    costs: [],
    runs: [],
    activeRun: null,
    lastEventSeq: 0,
  }
}

function capabilityFixture(renderers: { remotion: boolean; hyperframes: boolean; ffmpeg: boolean }): OpenMontageCapabilitiesResponse {
  return {
    capabilities: [],
    engineReady: true,
    renderReady: true,
    agentReady: false,
    issues: [],
    notes: [],
    renderers,
  }
}

function packetFixture(overrides: { stale?: boolean; unknownPriceCount?: number } = {}): OpenMontageProposalResponse {
  return {
    artifactId: 'packet-1',
    decisionArtifactId: 'decision-1',
    artifactHash: 'a'.repeat(64),
    proposalRevision: 2,
    stale: overrides.stale ?? false,
    staleReason: overrides.stale ? '项目设置已变化' : null,
    artifact: {
      id: 'packet-1',
      projectId: 'proj-review-1',
      stageKey: 'proposal',
      type: 'proposal_packet',
      artifactRevision: 2,
      relativePath: 'artifacts/proposal_packet.r2.json',
      sha256: 'b'.repeat(64),
      mime: 'application/json',
      sizeBytes: 100,
      metadata: { runtimeRecommended: 'hyperframes', dualRuntime: true, rendererAvailability: { remotion: false, hyperframes: true, ffmpeg: true }, unknownPriceCount: overrides.unknownPriceCount ?? 2 },
      assetId: null,
      createdAt: '2026-12-16T01:00:00.000Z',
    },
    decisionArtifact: {
      id: 'decision-1',
      projectId: 'proj-review-1',
      stageKey: 'proposal',
      type: 'decision_log',
      artifactRevision: 2,
      relativePath: 'artifacts/decision_log.r2.json',
      sha256: 'c'.repeat(64),
      mime: 'application/json',
      sizeBytes: 100,
      metadata: {},
      assetId: null,
      createdAt: '2026-12-16T01:00:00.000Z',
    },
    packet: {
      approval: { status: 'pending' },
      concept_options: [
        {
          id: 'concept-a',
          title: '数据开场',
          hook: '用一个数字开场',
          narrative_structure: '问题-证据-行动',
          visual_approach: '纸张拼贴',
          suggested_playbook: 'explainer',
          target_audience: '新观众',
          target_platform: '竖屏短视频',
          target_duration_seconds: 45,
          key_points: ['要点一', '要点二'],
          core_message: '固定时段提升到场率',
          cta: '预约下一场',
          tone: '克制',
          grounded_in: ['数据点：到场率 +18%'],
          why_this_works: '有证据支撑',
        },
        {
          id: 'concept-b',
          title: '幕后叙事',
          hook: '从后台视角展开',
          narrative_structure: '故事弧线',
          visual_approach: '纪实镜头',
          grounded_in: ['来源：来源一'],
          why_this_works: '更强情绪连接',
        },
      ],
      selected_concept: { concept_id: 'concept-a', rationale: '证据更直接', modifications: ['压缩开场'] },
      production_plan: {
        pipeline: 'proposal-demo',
        playbook: 'explainer',
        renderer_family: 'hyperframes',
        composition_mode: 'templated',
        art_direction: '暖米色纸感',
        decision_log_ref: 'decision-1',
        delivery_promise: { promise_type: 'data_explainer', motion_required: true, source_required: true, tone_mode: 'grounded', quality_floor: '720p', approved_fallback: 'slideshow' },
        music_source: { source_type: 'none', mood_direction: '克制', estimated_cost_usd: 0 },
        voice_selection: { provider: 'tts_selector', rationale: '本地 TTS', delivery_style: 'calm' },
        stages: [
          {
            stage: 'assets',
            approach: '先本地素材再可选生成',
            tools: [
              { tool_name: 'image_selector', role: '图片', provider: 'unknown', available: true, why_this_provider: '能力预检可用', estimated_cost_usd: 1.25, fallback_if_unavailable: '使用本地图表' },
              { tool_name: 'video_selector', role: '视频', provider: 'unknown', available: false, fallback_if_unavailable: '跳过视频片段' },
            ],
          },
        ],
        quality_tradeoffs: [{ tradeoff: '成本与真实感', recommendation: '优先本地素材', quality_impact: '可控' }],
        alternative_paths: [{ description: '纯本地方案', total_cost_usd: 0, quality_level: 'medium', what_changes: '去除生成镜头' }],
      },
      cost_estimate: {
        total_estimated_usd: 1.25,
        line_items: [{ tool: 'image_selector', operation: '生成图片', quantity: 1, estimated_usd: 1.25, notes: '单价 1.25' }],
        budget_cap_usd: 10,
        budget_verdict: 'within_budget',
        savings_options: ['减少图片数量'],
      },
      metadata: {
        runtimeRecommended: 'hyperframes',
        dualRuntime: true,
        unknownPriceCount: overrides.unknownPriceCount ?? 2,
        cost_model: {
          complete: false,
          note: '未知价格未计入合计',
          budget: { currency: 'USD', capMinor: 1000 },
          unknownItems: [
            { stage: 'assets', tool: 'video_selector', operation: '生成视频', provider: 'unknown', reason: '工具不可用，价格未确认' },
            { stage: 'assets', tool: 'music_gen', operation: '生成音乐', provider: 'unknown', reason: '未配置价格' },
          ],
          pricedItems: [],
        },
      },
    },
    decisionLog: {},
    paidCalls: false,
    networkUsed: false,
  }
}

describe('project review model', () => {
  it('builds a default edit form from snapshot settings and preserves rich source metadata on save', () => {
    const snapshot = snapshotOf()
    const form = defaultProjectEditForm(snapshot)
    expect(form).toMatchObject({
      title: '虚构排练项目',
      topic: '虚构主题：固定时段排练',
      language: 'zh-CN',
      durationSec: '45',
      aspectRatio: '9:16',
      fps: '24',
      budgetCurrency: 'CNY',
      budgetCap: '12.34',
      budgetRequirePaidApproval: false,
      ttsVoiceId: '',
      ttsRemoteConsent: false,
    })
    expect(form.sources).toHaveLength(1)
    expect(form.sources[0]).toMatchObject({ id: 'source-1', title: '来源一', url: 'https://example.com/a', sourceType: 'report', summary: '原始摘要' })

    const titleOnly = buildUpdateProjectPayload(snapshot, { ...form, title: '修改后的标题' }, 'req-1')
    expect(titleOnly).toEqual({ clientRequestId: 'req-1', expectedRevision: 3, title: '修改后的标题' })

    const ttsPayload = buildUpdateProjectPayload(snapshot, {
      ...form,
      ttsVoiceId: '  远程音色-虚构  ',
      ttsRemoteConsent: true,
    }, 'req-tts')
    expect(ttsPayload).toMatchObject({
      ttsVoiceId: '远程音色-虚构',
      ttsRemoteConsent: true,
    })
    expect(validateProjectEditForm(snapshot, { ...form, ttsVoiceId: 'x'.repeat(201) })).toContain('TTS 音色')

    const sourceEdit: ProjectEditForm = {
      ...form,
      budgetCap: '15.5',
      budgetRequirePaidApproval: true,
      sources: [{ ...form.sources[0], title: '来源一（已编辑）', summary: '新摘要' }],
    }
    expect(validateProjectEditForm(snapshot, sourceEdit)).toBeNull()
    const payload = buildUpdateProjectPayload(snapshot, sourceEdit, 'req-2')
    expect(payload.budget).toEqual({ currency: 'CNY', capMinor: 1550, requirePaidApproval: true })
    expect(payload.researchSources).toEqual([
      expect.objectContaining({
        id: 'source-1',
        title: '来源一（已编辑）',
        url: 'https://example.com/a',
        sourceType: 'report',
        summary: '新摘要',
        reliability: 'primary',
        gap: '缺口',
        uncertainty: '不确定性',
        content: '正文',
        publishedAt: '2026-01-01',
        facts: [{ claim: '事实一', credibility: 'primary_source', surpriseFactor: 'notable', usableAs: '统计' }],
        questions: ['问题一'],
        misconceptions: [{ myth: '误区', reality: '事实' }],
      }),
    ])

    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(stableStringify({ a: { c: 3, d: 2 }, b: 1 }))
  })

  it('parses budget caps without floating point drift and validates project edit forms', () => {
    expect(parseBudgetCapMinor('10')).toEqual({ capMinor: 1000, valid: true })
    expect(parseBudgetCapMinor('10.5')).toEqual({ capMinor: 1050, valid: true })
    expect(parseBudgetCapMinor('0.05')).toEqual({ capMinor: 5, valid: true })
    expect(parseBudgetCapMinor('')).toEqual({ capMinor: null, valid: true })
    expect(parseBudgetCapMinor('10.555').valid).toBe(false)
    expect(parseBudgetCapMinor('-1').valid).toBe(false)
    expect(parseBudgetCapMinor('1e2').valid).toBe(false)

    const snapshot = snapshotOf()
    const form = defaultProjectEditForm(snapshot)
    expect(validateProjectEditForm(snapshot, form)).toBe('没有需要保存的修改')
    expect(validateProjectEditForm(snapshot, { ...form, title: '  ' })).toContain('标题')
    expect(validateProjectEditForm(snapshot, { ...form, language: 'zh_CN' })).toContain('语言')
    expect(validateProjectEditForm(snapshot, { ...form, durationSec: '0' })).toContain('时长')
    expect(validateProjectEditForm(snapshot, { ...form, durationSec: '7201' })).toContain('时长')
    expect(validateProjectEditForm(snapshot, { ...form, aspectRatio: 'wide' })).toContain('比例')
    expect(validateProjectEditForm(snapshot, { ...form, fps: '24.5' })).toContain('帧率')
    expect(validateProjectEditForm(snapshot, { ...form, budgetCurrency: 'us' })).toContain('币种')
    expect(validateProjectEditForm(snapshot, { ...form, budgetCap: '1.234' })).toContain('预算上限')
    expect(validateProjectEditForm(snapshot, { ...form, topic: '' })).toContain('主题')
    expect(validateProjectEditForm(snapshot, {
      ...form,
      sources: [{ ...form.sources[0], url: 'ftp://example.com/a' }],
    })).toContain('http/https')
    expect(validateProjectEditForm(snapshot, {
      ...form,
      sources: [form.sources[0], { ...form.sources[0], key: 'row-2', id: 'source-2' }],
    })).toContain('重复')
    expect(validateProjectEditForm(snapshot, {
      ...form,
      sources: [{ ...form.sources[0], id: 'source-2' }, { ...form.sources[0], key: 'row-2', id: 'source-3', url: 'https://example.com/b' }],
    })).toBeNull()
  })

  it('reuses stable clientRequestIds per scope and fingerprint and maps Host errors', () => {
    let counter = 0
    const cache = new IdempotencyKeyCache(() => `id-${counter++}`)
    expect(cache.key('approve', 'fp-1')).toBe('id-0')
    expect(cache.key('approve', 'fp-1')).toBe('id-0')
    expect(cache.key('approve', 'fp-2')).toBe('id-1')
    expect(cache.key('reject', 'fp-2')).toBe('id-2')
    cache.clear('approve')
    expect(cache.key('approve', 'fp-2')).toBe('id-3')

    const conflict = describeOpenMontageError(new HostError('revision 已过期', 409, 'REVISION_CONFLICT'))
    expect(conflict).toMatchObject({ title: '乐观锁冲突：项目已被更新', isRevisionConflict: true, requiresRefresh: true })
    const staleError = new HostError('方案已过期', 409, 'PROPOSAL_STALE')
    expect(describeOpenMontageError(staleError)).toMatchObject({ isStaleProposal: true, requiresRefresh: true })
    const blocked = describeOpenMontageError(new HostError('尚未批准', 409, 'APPROVAL_REQUIRED', { blockingReasons: ['proposal 阶段未批准'] }))
    expect(blocked.blockingReasons).toEqual(['proposal 阶段未批准'])
    expect(blocked.message).toContain('proposal 阶段未批准')
    expect(describeOpenMontageError(new Error('network down')).title).toBe('操作未完成')
  })

  it('summarizes proposal packets with explicit unknown prices and runtime choices', () => {
    const summary = summarizeProposal(packetFixture())
    expect(summary).toMatchObject({
      proposalRevision: 2,
      artifactId: 'packet-1',
      approvalStatus: 'pending',
      stale: false,
      selectedConceptId: 'concept-a',
      selectionRationale: '证据更直接',
      selectionModifications: ['压缩开场'],
    })
    expect(summary.concepts.map((concept) => [concept.id, concept.selected])).toEqual([['concept-a', true], ['concept-b', false]])
    expect(summary.technical.stages[0].tools.map((tool) => [tool.toolName, tool.available])).toEqual([['image_selector', true], ['video_selector', false]])
    expect(summary.technical.rendererAvailability).toEqual({ remotion: false, hyperframes: true, ffmpeg: true })
    expect(summary.cost).toMatchObject({
      totalEstimatedUsd: 1.25,
      budgetVerdictLabel: '在预算上限内',
      budgetCapUsd: 10,
      complete: false,
      unknownPriceCount: 2,
    })
    expect(summary.cost.unknownItems.map((item) => item.tool)).toEqual(['video_selector', 'music_gen'])
    expect(summarizeProposal(packetFixture({ stale: true }))).toMatchObject({ stale: true, staleReason: '项目设置已变化' })

    const dual = resolveRuntimeChoices(summary, capabilityFixture({ remotion: true, hyperframes: true, ffmpeg: true }))
    expect(dual).toMatchObject({ dualRuntime: true, requiresSelection: true, fixedRuntime: null, error: null })
    expect(dual.options.find((option) => option.value === 'hyperframes')?.recommended).toBe(true)

    const single = resolveRuntimeChoices(summary, capabilityFixture({ remotion: false, hyperframes: true, ffmpeg: true }))
    expect(single).toMatchObject({ dualRuntime: false, requiresSelection: false, fixedRuntime: 'hyperframes', error: null })
    const ffmpegOnly = resolveRuntimeChoices(summary, capabilityFixture({ remotion: false, hyperframes: false, ffmpeg: true }))
    expect(ffmpegOnly.fixedRuntime).toBe('ffmpeg')
    expect(resolveRuntimeChoices(summary, capabilityFixture({ remotion: false, hyperframes: false, ffmpeg: false })).error).toContain('没有可用')
    expect(resolveRuntimeChoices(summary, null).error).toContain('无法确认')
  })

  it('picks the latest artifact revision for a type', () => {
    const snapshot = snapshotOf()
    snapshot.artifacts = [
      { id: 'a1', projectId: 'p', stageKey: 'research', type: 'research_brief', artifactRevision: 1, relativePath: 'r1.json', sha256: '1', mime: 'application/json', sizeBytes: 1, metadata: {}, assetId: null, createdAt: '2026-12-16T00:00:00.000Z' },
      { id: 'a3', projectId: 'p', stageKey: 'research', type: 'research_brief', artifactRevision: 3, relativePath: 'r3.json', sha256: '3', mime: 'application/json', sizeBytes: 1, metadata: {}, assetId: null, createdAt: '2026-12-16T02:00:00.000Z' },
      { id: 'a2', projectId: 'p', stageKey: 'research', type: 'research_brief', artifactRevision: 2, relativePath: 'r2.json', sha256: '2', mime: 'application/json', sizeBytes: 1, metadata: {}, assetId: null, createdAt: '2026-12-16T01:00:00.000Z' },
    ]
    expect(latestArtifactOfType(snapshot, 'research_brief')?.id).toBe('a3')
    expect(latestArtifactOfType(snapshot, 'missing')).toBeNull()
    expect(latestArtifactOfType(null, 'research_brief')).toBeNull()
  })
})
