import { describe, expect, it } from 'vitest'
import type { OpenMontagePipelineSummary, OpenMontageProjectRecord } from '../hostClient/openmontage'
import {
  createClientRequestId,
  defaultCreateVideoProjectForm,
  filterProjectsByQuery,
  formatBudget,
  projectSpecSummary,
  projectStatusLabel,
  projectStatusTone,
  validateCreateVideoProjectForm,
} from './videoStudioModel'

function project(overrides: Partial<OpenMontageProjectRecord> = {}): OpenMontageProjectRecord {
  return {
    id: 'proj-001',
    title: '虚构排练项目',
    pipeline: 'animated-explainer',
    engineCommit: 'test-commit',
    manifestHash: '',
    agentKind: 'harness-headless',
    revision: 1,
    status: 'draft',
    currentStage: null,
    sourceType: null,
    sourceId: null,
    sourceRevision: null,
    settings: { topic: '固定时段排练', aspectRatio: '9:16', durationSec: 36, fps: 30, language: 'zh-CN' },
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    archivedAt: null,
    ...overrides,
  }
}

describe('video studio model', () => {
  it('filters projects by title, topic, pipeline, id and status', () => {
    const rows = [
      project({ id: 'alpha-1', title: '固定时段排练', settings: { topic: '到场率提升' } }),
      project({ id: 'beta-2', title: '节奏与灯光', pipeline: 'another-pipeline', status: 'paused', settings: { topic: '剧场制作' } }),
    ]
    expect(filterProjectsByQuery(rows, '').map((item) => item.id)).toEqual(['alpha-1', 'beta-2'])
    expect(filterProjectsByQuery(rows, '排练').map((item) => item.id)).toEqual(['alpha-1'])
    expect(filterProjectsByQuery(rows, '剧场'.toUpperCase()).map((item) => item.id)).toEqual(['beta-2'])
    expect(filterProjectsByQuery(rows, 'another').map((item) => item.id)).toEqual(['beta-2'])
    expect(filterProjectsByQuery(rows, 'paused').map((item) => item.id)).toEqual(['beta-2'])
    expect(filterProjectsByQuery(rows, 'missing')).toEqual([])
  })

  it('validates create form fields against the Host API constraints', () => {
    const valid = { title: '虚构项目', topic: '', pipeline: 'animated-explainer', language: 'zh-CN', durationSec: '36', aspectRatio: '9:16', fps: '30' }
    expect(validateCreateVideoProjectForm(valid)).toBeNull()
    expect(validateCreateVideoProjectForm({ ...valid, title: '   ' })).toContain('标题')
    expect(validateCreateVideoProjectForm({ ...valid, pipeline: '' })).toContain('流水线')
    expect(validateCreateVideoProjectForm({ ...valid, language: 'zh_CN' })).toContain('语言')
    expect(validateCreateVideoProjectForm({ ...valid, durationSec: '0' })).toContain('时长')
    expect(validateCreateVideoProjectForm({ ...valid, durationSec: '7201' })).toContain('时长')
    expect(validateCreateVideoProjectForm({ ...valid, durationSec: 'abc' })).toContain('时长')
    expect(validateCreateVideoProjectForm({ ...valid, aspectRatio: 'wide' })).toContain('比例')
    expect(validateCreateVideoProjectForm({ ...valid, fps: '24.5' })).toContain('帧率')
    expect(validateCreateVideoProjectForm({ ...valid, fps: '121' })).toContain('帧率')
  })

  it('selects an available pipeline first and defaults to a 9:16 36s 30fps project', () => {
    const pipelines: OpenMontagePipelineSummary[] = [
      { name: 'disabled-demo', version: '1.0', description: null, category: null, stability: null, manifestHash: null, valid: true, available: false, errors: [], disabledReasons: ['missing'], stages: [], requiredTools: [], optionalTools: [] },
      { name: 'animated-explainer', version: '1.0', description: null, category: null, stability: null, manifestHash: null, valid: true, available: true, errors: [], disabledReasons: [], stages: [], requiredTools: [], optionalTools: [] },
    ]
    const form = defaultCreateVideoProjectForm(pipelines)
    expect(form.pipeline).toBe('animated-explainer')
    expect(form).toMatchObject({ language: 'zh-CN', durationSec: '36', aspectRatio: '9:16', fps: '30', title: '' })
    expect(defaultCreateVideoProjectForm([pipelines[0]]).pipeline).toBe('disabled-demo')
    expect(defaultCreateVideoProjectForm([]).pipeline).toBe('')
  })

  it('maps statuses, specs, budgets and request ids for display', () => {
    expect(projectStatusLabel('awaiting_approval')).toBe('待审批')
    expect(projectStatusTone('failed')).toBe('danger')
    expect(projectStatusTone('succeeded')).toBe('success')
    expect(projectStatusTone('running')).toBe('active')
    expect(projectSpecSummary(project())).toBe('9:16 · 36 秒 · 30 fps · zh-CN')
    expect(projectSpecSummary(project({ settings: {} }))).toBe('')
    expect(formatBudget(project())).toBe('未设置预算上限')
    expect(formatBudget(project({ settings: { budget: { currency: 'CNY', capMinor: 1000, requirePaidApproval: true } } }))).toBe('10.00 CNY · 付费前需审批')
    expect(createClientRequestId().length).toBeGreaterThan(8)
  })
})
