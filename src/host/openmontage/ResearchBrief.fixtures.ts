export const RESEARCH_DEMO_MANIFEST = `name: research-demo
version: "1.0"
description: Synthetic research pipeline fixture
category: demo
stages:
  - name: research
    skill: pipelines/research/research-director
    produces: [research_brief]
    tools_available: []
`

export const RESEARCH_MANIFEST_SCHEMA = JSON.stringify({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/pipelines/pipeline_manifest',
  type: 'object',
  required: ['name', 'version', 'stages'],
  properties: {
    name: { type: 'string' },
    version: { type: 'string' },
    description: { type: 'string' },
    category: { type: 'string' },
    stages: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          skill: { type: 'string' },
          produces: { type: 'array', items: { type: 'string' } },
          tools_available: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
})

export const RESEARCH_BRIEF_SYNTHETIC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/artifacts/research_brief',
  title: 'Synthetic Research Brief Fixture',
  type: 'object',
  required: [
    'version',
    'topic',
    'research_date',
    'landscape',
    'data_points',
    'audience_insights',
    'angles_discovered',
    'sources',
  ],
  properties: {
    version: { type: 'string', const: '1.0' },
    topic: { type: 'string' },
    research_date: { type: 'string' },
    landscape: {
      type: 'object',
      required: ['existing_content', 'saturated_angles', 'underserved_gaps'],
      properties: {
        existing_content: {
          type: 'array',
          minItems: 3,
          items: {
            type: 'object',
            required: ['title', 'source', 'angle', 'what_it_covers'],
            properties: {
              title: { type: 'string' },
              url: { type: 'string' },
              source: { type: 'string' },
              angle: { type: 'string' },
              what_it_covers: { type: 'string' },
              what_it_misses: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
        saturated_angles: { type: 'array', items: { type: 'string' } },
        underserved_gaps: { type: 'array', minItems: 1, items: { type: 'string' } },
      },
      additionalProperties: false,
    },
    data_points: {
      type: 'array',
      minItems: 3,
      items: {
        type: 'object',
        required: ['claim', 'source_url', 'credibility'],
        properties: {
          claim: { type: 'string' },
          source_url: { type: 'string' },
          source_name: { type: 'string' },
          credibility: { type: 'string', enum: ['primary_source', 'secondary_source', 'anecdotal'] },
          surprise_factor: { type: 'string', enum: ['expected', 'notable', 'surprising', 'counterintuitive'] },
          usable_as: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    audience_insights: {
      type: 'object',
      required: ['common_questions', 'misconceptions', 'knowledge_level'],
      properties: {
        common_questions: { type: 'array', minItems: 3, items: { type: 'string' } },
        misconceptions: {
          type: 'array',
          items: {
            type: 'object',
            required: ['myth', 'reality'],
            properties: {
              myth: { type: 'string' },
              reality: { type: 'string' },
              source: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
        knowledge_level: { type: 'string' },
      },
      additionalProperties: false,
    },
    angles_discovered: {
      type: 'array',
      minItems: 3,
      items: {
        type: 'object',
        required: ['name', 'hook', 'type', 'why_now'],
        properties: {
          name: { type: 'string' },
          hook: { type: 'string' },
          type: { type: 'string', enum: ['trending', 'evergreen', 'contrarian', 'narrative', 'data_driven'] },
          why_now: { type: 'string' },
          grounded_in: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    },
    sources: {
      type: 'array',
      minItems: 5,
      items: {
        type: 'object',
        required: ['url', 'title', 'used_for'],
        properties: {
          url: { type: 'string' },
          title: { type: 'string' },
          used_for: { type: 'string' },
          reliability: { type: 'string', enum: ['primary', 'secondary', 'anecdotal'] },
        },
        additionalProperties: false,
      },
    },
    research_summary: { type: 'string' },
    metadata: { type: 'object' },
  },
  additionalProperties: false,
}

export function syntheticResearchSources(extra = false): Array<Record<string, unknown>> {
  const sources: Array<Record<string, unknown>> = [
    {
      id: 'src-a',
      title: '虚构社区排练观察报告 A',
      url: 'https://example.org/studies/synthetic-rehearsal-a',
      sourceType: 'research',
      reliability: 'primary',
      summary: '虚构观察显示，固定时段排练让参与者到场率明显提升。',
      gap: '缺少对线上参与方式与长期留存的分析。',
      uncertainty: '样本仅覆盖两个虚构社区，不能外推到其他地区。',
      facts: [
        {
          claim: '虚构社区 A 在四周内完成了 42 次固定时段排练，比无固定时段时多 18 次。',
          credibility: 'primary_source',
          surpriseFactor: 'notable',
          usableAs: 'stat_card',
        },
        {
          claim: '参与固定时段排练的虚构成员中，78% 表示更容易记住流程步骤。',
          credibility: 'primary_source',
        },
      ],
      questions: ['固定时段为什么比临时通知更有效？', '下班后参加排练会遇到哪些困难？'],
      misconceptions: [
        {
          myth: '参与者越多，排练效果一定越好。',
          reality: '虚构观察中，小组规模稳定比人数膨胀更能维持到场率。',
        },
      ],
    },
    {
      id: 'src-b',
      title: '虚构社区排练白皮书 B',
      url: 'https://example.org/reports/synthetic-rehearsal-b',
      sourceType: 'report',
      reliability: 'primary',
      summary: '白皮书 B 对排练前的准备清单与角色分工做了对照记录。',
      uncertainty: '白皮书未公开原始问卷，仅提供汇总表。',
      facts: [
        {
          claim: '使用准备清单的虚构小组首次排练超时率降至 12%，未使用时为 37%。',
          credibility: 'primary_source',
          surpriseFactor: 'surprising',
        },
      ],
      questions: ['排练前最少需要准备哪些材料？'],
    },
    {
      id: 'src-c',
      title: '虚构排练简报 C',
      url: 'https://example.org/briefs/synthetic-rehearsal-c',
      sourceType: 'brief',
      reliability: 'secondary',
      summary: '简报 C 汇总了三种常见排练节奏及其适用场景。',
      gap: '没有区分新手组与熟练组的节奏差异。',
      facts: [
        {
          claim: '虚构简报 C 记录三种常见排练节奏：短轮次、整段连排与分段复盘。',
          credibility: 'secondary_source',
        },
      ],
      questions: ['分段复盘应该放在排练前还是排练后？'],
    },
    {
      id: 'src-d',
      title: '虚构组织者访谈 D',
      url: 'https://example.org/interviews/synthetic-rehearsal-d',
      sourceType: 'interview',
      reliability: 'secondary',
      summary: '访谈 D 记录组织者如何用纸质卡片追踪排练反馈。',
      uncertainty: '访谈来自单一虚构组织，观点带有个人偏好。',
      facts: [
        {
          claim: '使用纸质反馈卡的虚构小组中，65% 的成员至少提交过一次改进建议。',
          credibility: 'secondary_source',
          usableAs: 'hook',
        },
      ],
      questions: ['纸质反馈卡真的比在线表单更容易坚持吗？'],
      misconceptions: [
        {
          myth: '线上表单一定比纸质卡片收集到更多反馈。',
          reality: '访谈 D 中纸质反馈卡的提交率更高，但该结论仅来自单一虚构组织。',
        },
      ],
    },
    {
      id: 'src-e',
      title: '虚构排练中断案例 E',
      url: 'https://example.org/cases/synthetic-rehearsal-e',
      sourceType: 'case',
      reliability: 'anecdotal',
      summary: '案例 E 复盘了一次因缺少替补角色而中断的排练。',
      gap: '缺少替补角色安排与排练中断之间的量化关系。',
      uncertainty: '单一案例，无法判断发生频率。',
      facts: [
        {
          claim: '虚构案例 E 中，缺少替补角色导致 3 次排练临时取消。',
          credibility: 'anecdotal',
        },
      ],
      questions: ['怎样安排替补角色才不会增加沟通成本？'],
    },
  ]
  if (extra) {
    sources.push({
      id: 'src-f',
      title: '虚构补充资料 F',
      url: 'https://example.org/notes/synthetic-rehearsal-f',
      sourceType: 'notes',
      reliability: 'secondary',
      summary: '补充资料 F 记录了排练场地布置的注意事项。',
      facts: [
        {
          claim: '虚构补充资料 F 建议在排练场地预留至少两处清晰动线。',
          credibility: 'secondary_source',
        },
      ],
      questions: ['小场地如何保证动线不互相干扰？'],
    })
  }
  return sources
}
