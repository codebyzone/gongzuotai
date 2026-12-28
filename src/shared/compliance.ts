/**
 * Shared copy compliance pre-check rules for e-commerce and publishing flows.
 * This is a local heuristic assistant, not a substitute for platform review.
 */

export interface TextComplianceHit {
  word: string
  category: string
  suggestion: string
}

export interface TextComplianceResult {
  passed: boolean
  count: number
  hits: TextComplianceHit[]
  disclaimer: string
}

const COMPLIANCE_RULES: Array<{ category: string; words: string[]; suggestion: string }> = [
  {
    category: '极限/绝对化词',
    words: [
      '全网最低', '全网第一', '销量第一', '第一品牌', '行业第一', '国家级', '世界级',
      '最便宜', '最好用', '绝对', '百分百', '100%', '永久', '独一无二', '万能', '秒杀一切', '顶级', '史上最',
    ],
    suggestion: '建议改为客观体验表达，如“性价比很高”“口碑不错”“日常够用”',
  },
  {
    category: '医疗/夸大功效词',
    words: [
      '根治', '治愈', '药效', '抗癌', '防癌', '消炎', '特效', '立竿见影',
      '三天见效', '七天美白', '生发', '减肥神器', '降血压', '降血糖', '治好', '杀菌率100%',
    ],
    suggestion: '普通商品避免疗效承诺，建议改为“温和护理”“辅助改善体感”',
  },
  {
    category: '违规承诺/诱导词',
    words: ['稳赚', '零风险', '无副作用', '假一赔万', '必买不可', '不买后悔一辈子'],
    suggestion: '建议改为客观售后保障或真实使用场景描述',
  },
]

export function checkTextCompliance(text: string): TextComplianceResult {
  const raw = String(text ?? '')
  const hits: TextComplianceHit[] = []
  const seen = new Set<string>()
  for (const rule of COMPLIANCE_RULES) {
    for (const word of rule.words) {
      if (raw.includes(word) && !seen.has(word)) {
        seen.add(word)
        hits.push({ word, category: rule.category, suggestion: rule.suggestion })
      }
    }
  }
  return {
    passed: hits.length === 0,
    count: hits.length,
    hits,
    disclaimer: '本结果仅作高频极限词/医疗词本地辅助预检，不代替抖音/小红书等平台最终审核结论。',
  }
}
