import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import type {
  OpenMontageGithubPromoExtraction,
  OpenMontageGithubPromoFeature,
  OpenMontageGithubPromoLicense,
  OpenMontageGithubPromoScriptScene,
  OpenMontageGithubPromoVisual,
  OpenMontageGithubPromoVisualInput,
} from '../../shared/openmontage/githubPromo'

const MAX_README_LENGTH = 200_000
const MAX_FEATURES = 4
const MAX_SCREENSHOTS = 8
const MAX_FEATURE_TEXT = 180
const MAX_QUOTE_LENGTH = 400
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const SCREENSHOT_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const RECORDING_MIME_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])

export type GithubPromoImportErrorCode =
  | 'GITHUB_PROMO_INVALID'
  | 'GITHUB_PROMO_VISUAL_REQUIRED'
  | 'GITHUB_PROMO_ASSET_INVALID'

export class GithubPromoImportError extends Error {
  constructor(
    readonly code: GithubPromoImportErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'GithubPromoImportError'
  }
}

export interface GithubPromoAssetInfo {
  id: string
  name: string
  kind: string
  mimeType: string
  contentSha256: string | null
  sizeBytes: number
  deleted: boolean
  readable: boolean
  width: number | null
  height: number | null
}

export interface BuildGithubPromoImportInput {
  repoUrl: string
  version: string
  license?: string
  licenseAttribution?: string
  readme: string
  readmeSourceName?: string
  readmeEn?: string
  screenshots?: OpenMontageGithubPromoVisualInput[]
  recording?: OpenMontageGithubPromoVisualInput | null
  notes?: string
  title?: string
  capturedAt?: string | null
}

export interface GithubPromoVideoImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageGithubPromoExtraction
}

export interface GithubPromoImportOptions {
  lookupAsset: (assetId: string) => GithubPromoAssetInfo | null
}

const LICENSE_PATTERNS: Array<{ pattern: RegExp; spdx: string }> = [
  { pattern: /\bMIT\b/i, spdx: 'MIT' },
  { pattern: /Apache(?:\s*License)?[\s-]*2\.0/i, spdx: 'Apache-2.0' },
  { pattern: /GPL[\s-]*3\.0|GPLv3/i, spdx: 'GPL-3.0' },
  { pattern: /GPL[\s-]*2\.0|GPLv2/i, spdx: 'GPL-2.0' },
  { pattern: /BSD[\s-]*3[\s-]*Clause/i, spdx: 'BSD-3-Clause' },
  { pattern: /BSD[\s-]*2[\s-]*Clause/i, spdx: 'BSD-2-Clause' },
  { pattern: /\bISC\b/i, spdx: 'ISC' },
  { pattern: /MPL[\s-]*2\.0/i, spdx: 'MPL-2.0' },
  { pattern: /Unlicense/i, spdx: 'Unlicense' },
]

const FEATURE_SECTION_PATTERN = /功能|特性|已实现|亮点|features?|capabilities|highlights|what(?:'s|’s)\s+new/i

interface RawReadmeFeature {
  line: number
  section: string | null
  kind: 'bullet' | 'heading'
  quote: string
}

interface ParsedReadme {
  title: string | null
  summary: string | null
  language: 'zh-CN' | 'en-US'
  featureSection: string | null
  features: RawReadmeFeature[]
  featureSource: 'readme_features_section' | 'readme_list_fallback'
  featureListCount: number
  lineCount: number
}

function printable(value: string): string {
  return value.replace(CONTROL_CHAR_PATTERN, '').replace(/\r\n?/g, '\n')
}

function cleanInline(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function shorten(text: string, max: number): string {
  const chars = Array.from(text)
  if (chars.length <= max) return text
  return `${chars.slice(0, Math.max(1, max - 1)).join('')}…`
}

function looksChinese(text: string): boolean {
  const cjk = (text.match(/[\u3400-\u9fff]/g) ?? []).length
  const latin = (text.match(/[A-Za-z]/g) ?? []).length
  return cjk >= 4 || (cjk > 0 && cjk * 3 >= latin)
}

function parseReadme(raw: string): ParsedReadme {
  const text = printable(raw).trim()
  const lines = text.split('\n')
  let title: string | null = null
  let inFence = false
  let currentHeading: string | null = null
  let inFeatureSection = false
  let featureSection: string | null = null
  const featureSectionItems: RawReadmeFeature[] = []
  const allListItems: RawReadmeFeature[] = []
  const allHeadings: RawReadmeFeature[] = []
  const summaryCandidates: string[] = []

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const trimmed = line.trim()
    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed)
    if (headingMatch) {
      const cleaned = cleanInline(headingMatch[2])
      currentHeading = cleaned || null
      inFeatureSection = Boolean(currentHeading && FEATURE_SECTION_PATTERN.test(currentHeading))
      if (currentHeading && index > 0) {
        allHeadings.push({ line: index + 1, section: currentHeading, kind: 'heading', quote: shorten(currentHeading, MAX_QUOTE_LENGTH) })
      }
      if (headingMatch[1].length === 1 && !title && cleaned) title = cleaned
      continue
    }
    const listMatch = /^( {0,3})(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line)
    if (listMatch) {
      const cleaned = cleanInline(listMatch[2])
      if (!cleaned || cleaned.length < 3 || /^https?:\/\/\S+$/i.test(cleaned)) continue
      const item: RawReadmeFeature = {
        line: index + 1,
        section: currentHeading,
        kind: 'bullet',
        quote: shorten(cleaned, MAX_QUOTE_LENGTH),
      }
      allListItems.push(item)
      if (inFeatureSection) {
        if (!featureSection) featureSection = currentHeading
        featureSectionItems.push(item)
      }
      continue
    }
    if (!trimmed || /^[-*_]{3,}$/.test(trimmed) || /^\|/.test(trimmed) || /^!\[/.test(trimmed)) continue
    const summaryText = cleanInline(trimmed.replace(/^>\s?/, ''))
    if (summaryText.length >= 12 && summaryCandidates.length < 8 && !/^(badge|license|npm|官网|linux do)/i.test(summaryText)) {
      summaryCandidates.push(summaryText)
    }
  }

  const chinese = looksChinese(text)
  const targetSummary = summaryCandidates.find((item) => looksChinese(item) === chinese) ?? summaryCandidates[0] ?? null
  const hasSectionFeatures = featureSectionItems.length > 0
  const selectedFeatures = hasSectionFeatures ? featureSectionItems : allListItems
  const fallbackHeadings = selectedFeatures.length === 0 ? allHeadings.slice(0, MAX_FEATURES) : []
  const features = selectedFeatures.length > 0 ? selectedFeatures : fallbackHeadings
  return {
    title: title ? shorten(title, 200) : null,
    summary: targetSummary ? shorten(targetSummary, 360) : null,
    language: chinese ? 'zh-CN' : 'en-US',
    featureSection: hasSectionFeatures ? featureSection : null,
    features,
    featureSource: hasSectionFeatures ? 'readme_features_section' : 'readme_list_fallback',
    featureListCount: selectedFeatures.length,
    lineCount: lines.length,
  }
}

function normalizeRepoUrl(value: string): { repoUrl: string; owner: string; name: string; fullName: string } {
  const trimmed = value.trim()
  const match = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(trimmed)
  if (!match) {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', 'repoUrl 必须为 https://github.com/<owner>/<repo> 形式的公开仓库地址')
  }
  const owner = match[1]
  const name = match[2]
  if (!owner || !name || owner === '.' || owner === '..' || name === '.' || name === '..') {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', 'repoUrl 中的仓库所有者或名称无效')
  }
  return {
    repoUrl: `https://github.com/${owner}/${name}`,
    owner,
    name,
    fullName: `${owner}/${name}`,
  }
}

function normalizeVersion(value: string): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 64 || !/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(trimmed)) {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', 'version 必须为非空版本号（例如 0.5.3），且只包含字母、数字与 . _ + -')
  }
  return trimmed
}

function detectLicense(readme: string, explicit: string | undefined, attribution: string | undefined, usageNote: string | undefined): OpenMontageGithubPromoLicense {
  const explicitValue = typeof explicit === 'string' ? cleanInline(explicit) : ''
  if (explicitValue) {
    if (explicitValue.length > 120) throw new GithubPromoImportError('GITHUB_PROMO_INVALID', 'license 长度不能超过 120 个字符')
    return {
      licenseStatus: 'declared',
      license: explicitValue,
      attribution: typeof attribution === 'string' && attribution.trim() ? shorten(cleanInline(attribution), 200) : null,
      usageNotes: usageNote ?? '许可证由用户导入时显式声明；宣传片仅在许可证允许的范围内使用项目名称、README 功能描述与真实截图/录屏。',
      detectedFrom: 'input',
    }
  }
  const text = printable(readme)
  const badge = /license-([A-Za-z0-9.+-]+)-/i.exec(text)
  if (badge) {
    const raw = badge[1].replace(/-/g, ' ').trim()
    const known = LICENSE_PATTERNS.find((item) => item.pattern.test(raw))
    const license = known?.spdx ?? (raw.length > 0 && raw.length <= 40 ? raw : null)
    if (license) {
      return {
        licenseStatus: 'declared',
        license,
        attribution: typeof attribution === 'string' && attribution.trim() ? shorten(cleanInline(attribution), 200) : null,
        usageNotes: usageNote ?? '许可证从 README 徽章识别；宣传片仅在许可证允许的范围内使用项目名称、README 功能描述与真实截图/录屏。',
        detectedFrom: 'readme',
      }
    }
  }
  const direct = /(?:^|\n)\s*(?:license|licence|许可证|开源协议|协议)\s*[:：]\s*([^\n]{1,80})/i.exec(text)
  const candidateText = direct?.[1] ?? text.slice(0, 4000)
  const known = LICENSE_PATTERNS.find((item) => item.pattern.test(candidateText))
  if (known) {
    return {
      licenseStatus: 'declared',
      license: known.spdx,
      attribution: typeof attribution === 'string' && attribution.trim() ? shorten(cleanInline(attribution), 200) : null,
      usageNotes: usageNote ?? '许可证从 README 文本识别；宣传片仅在许可证允许的范围内使用项目名称、README 功能描述与真实截图/录屏。',
      detectedFrom: 'readme',
    }
  }
  return {
    licenseStatus: 'not_declared',
    license: null,
    attribution: typeof attribution === 'string' && attribution.trim() ? shorten(cleanInline(attribution), 200) : null,
    usageNotes: usageNote ?? '未识别到项目许可证；请在发布宣传片前人工确认授权范围，必要时补充许可证信息后重新导入。',
    detectedFrom: 'not_found',
  }
}

function normalizeVisualInput(raw: OpenMontageGithubPromoVisualInput, field: string): OpenMontageGithubPromoVisualInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new GithubPromoImportError('GITHUB_PROMO_ASSET_INVALID', `${field} 必须为包含 assetId 的对象`)
  }
  const allowed = new Set(['assetId', 'source', 'caption'])
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      throw new GithubPromoImportError('GITHUB_PROMO_INVALID', `${field} 包含未支持的字段：${key}`)
    }
  }
  if (typeof raw.assetId !== 'string' || !raw.assetId.trim() || raw.assetId.trim().length > 200) {
    throw new GithubPromoImportError('GITHUB_PROMO_ASSET_INVALID', `${field}.assetId 必须为非空素材 ID`)
  }
  return {
    assetId: raw.assetId.trim(),
    source: typeof raw.source === 'string' ? raw.source : undefined,
    caption: typeof raw.caption === 'string' ? raw.caption : undefined,
  }
}

function resolveVisual(
  raw: OpenMontageGithubPromoVisualInput,
  role: 'screenshot' | 'screen_recording',
  index: number,
  lookupAsset: (assetId: string) => GithubPromoAssetInfo | null,
): OpenMontageGithubPromoVisual {
  const asset = lookupAsset(raw.assetId)
  if (!asset) {
    throw new GithubPromoImportError('GITHUB_PROMO_ASSET_INVALID', `素材 ${raw.assetId} 不存在，请重新上传真实截图或真实录屏`, { assetId: raw.assetId, role })
  }
  if (asset.deleted) {
    throw new GithubPromoImportError('GITHUB_PROMO_ASSET_INVALID', `素材 ${asset.name || asset.id} 已删除，请重新上传真实截图或真实录屏`, { assetId: asset.id, role })
  }
  if (!asset.readable || !asset.contentSha256 || !SHA256_PATTERN.test(asset.contentSha256) || asset.sizeBytes <= 0) {
    throw new GithubPromoImportError('GITHUB_PROMO_ASSET_INVALID', `素材 ${asset.name || asset.id} 无法读取或校验失败，请重新上传`, { assetId: asset.id, role })
  }
  if (role === 'screenshot') {
    if (asset.kind !== 'image' || !SCREENSHOT_MIME_TYPES.has(asset.mimeType)) {
      throw new GithubPromoImportError('GITHUB_PROMO_ASSET_INVALID', '真实截图仅支持 PNG、JPEG 或 WebP 图片素材', { assetId: asset.id, role })
    }
  } else if (asset.kind !== 'file' || !RECORDING_MIME_TYPES.has(asset.mimeType)) {
    throw new GithubPromoImportError('GITHUB_PROMO_ASSET_INVALID', '真实录屏仅支持 MP4、WebM 或 MOV 视频素材', { assetId: asset.id, role })
  }
  const sourceText = typeof raw.source === 'string' && raw.source.trim()
    ? shorten(cleanInline(raw.source), 300)
    : typeof raw.caption === 'string' && raw.caption.trim()
      ? shorten(cleanInline(raw.caption), 300)
      : role === 'screenshot' ? '用户上传真实截图' : '用户上传真实录屏'
  const captionText = typeof raw.caption === 'string' && raw.caption.trim()
    ? shorten(cleanInline(raw.caption), 300)
    : sourceText
  return {
    id: `${role === 'screenshot' ? 'screenshot' : 'recording'}-${index + 1}`,
    role,
    assetId: asset.id,
    name: asset.name || asset.id,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    sha256: asset.contentSha256,
    source: sourceText,
    caption: captionText,
    isRealScreenshot: role === 'screenshot',
    isUserRecording: role === 'screen_recording',
    aiSimulatedUi: false,
  }
}

function buildFeatures(
  primary: ParsedReadme,
  english: ParsedReadme | null,
): { features: OpenMontageGithubPromoFeature[]; extendedCount: number } {
  const selected = primary.features.slice(0, MAX_FEATURES)
  const englishFeatures = english?.features ?? []
  const primaryChinese = primary.language === 'zh-CN'
  const features = selected.map((item, index) => {
    const cleaned = cleanInline(item.quote)
    const enItem = englishFeatures[index] ?? null
    const enCleaned = enItem ? cleanInline(enItem.quote) : ''
    const textZh = primaryChinese ? shorten(cleaned, MAX_FEATURE_TEXT) : null
    const textEn = primaryChinese
      ? (enCleaned ? shorten(enCleaned, MAX_FEATURE_TEXT) : null)
      : shorten(cleaned, MAX_FEATURE_TEXT)
    return {
      id: `feature-${index + 1}`,
      order: index + 1,
      textZh,
      textEn,
      source: {
        line: item.line,
        section: item.section,
        kind: item.kind,
        quote: shorten(cleaned, MAX_QUOTE_LENGTH),
        englishLine: enItem?.line ?? null,
        englishQuote: enItem ? shorten(enCleaned, MAX_QUOTE_LENGTH) : null,
      },
    }
  })
  return { features, extendedCount: Math.max(0, primary.featureListCount - features.length) }
}

export function buildGithubPromoImport(
  input: BuildGithubPromoImportInput,
  options: GithubPromoImportOptions,
): GithubPromoVideoImportBundle {
  if (!input || typeof input !== 'object') {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', '缺少 GitHub 宣传片导入参数')
  }
  if (typeof input.readme !== 'string' || !input.readme.trim()) {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', 'README 原文不能为空；脚本只能基于 README 与真实素材生成')
  }
  if (input.readme.length > MAX_README_LENGTH) {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', `README 内容超过 ${MAX_README_LENGTH} 字符上限`)
  }
  const readmeText = printable(input.readme)
  const readmeEnText = typeof input.readmeEn === 'string' && input.readmeEn.trim() ? printable(input.readmeEn) : ''
  if (readmeEnText.length > MAX_README_LENGTH) {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', `英文 README 内容超过 ${MAX_README_LENGTH} 字符上限`)
  }
  const repo = normalizeRepoUrl(typeof input.repoUrl === 'string' ? input.repoUrl : '')
  const version = normalizeVersion(typeof input.version === 'string' ? input.version : '')
  const parsedPrimary = parseReadme(readmeText)
  const parsedEnglish = readmeEnText ? parseReadme(readmeEnText) : null
  if (parsedPrimary.features.length === 0) {
    throw new GithubPromoImportError(
      'GITHUB_PROMO_INVALID',
      'README 中未识别到功能条目；请在 README 中包含功能小节或列表项，脚本不会虚构 README 之外的功能',
    )
  }
  const { features, extendedCount } = buildFeatures(parsedPrimary, parsedEnglish)
  if (features.length === 0) {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', 'README 功能条目清理后为空，无法生成真实脚本')
  }
  const sourceName = typeof input.readmeSourceName === 'string' && input.readmeSourceName.trim()
    ? shorten(cleanInline(input.readmeSourceName), 120)
    : 'README.md'

  const screenshotInputs = input.screenshots === undefined ? [] : input.screenshots
  if (!Array.isArray(screenshotInputs)) {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', 'screenshots 必须为数组')
  }
  if (screenshotInputs.length > MAX_SCREENSHOTS) {
    throw new GithubPromoImportError('GITHUB_PROMO_INVALID', `真实截图最多支持 ${MAX_SCREENSHOTS} 张`)
  }
  const normalizedScreenshots = screenshotInputs.map((item, index) => normalizeVisualInput(item, `screenshots[${index}]`))
  const normalizedRecording = input.recording === undefined || input.recording === null
    ? null
    : normalizeVisualInput(input.recording, 'recording')
  if (normalizedScreenshots.length === 0 && !normalizedRecording) {
    throw new GithubPromoImportError(
      'GITHUB_PROMO_VISUAL_REQUIRED',
      '请上传至少 1 张项目真实截图或 1 段用户真实录屏；禁止使用 AI 生成或模拟的界面冒充实机画面',
    )
  }
  const seenAssetIds = new Set<string>()
  const visuals: OpenMontageGithubPromoVisual[] = []
  for (let index = 0; index < normalizedScreenshots.length; index += 1) {
    const item = normalizedScreenshots[index]
    if (seenAssetIds.has(item.assetId)) {
      throw new GithubPromoImportError('GITHUB_PROMO_ASSET_INVALID', '同一素材不能重复作为截图导入')
    }
    seenAssetIds.add(item.assetId)
    visuals.push(resolveVisual(item, 'screenshot', index, options.lookupAsset))
  }
  if (normalizedRecording) {
    if (seenAssetIds.has(normalizedRecording.assetId)) {
      throw new GithubPromoImportError('GITHUB_PROMO_ASSET_INVALID', '同一素材不能同时作为截图与录屏导入')
    }
    visuals.push(resolveVisual(normalizedRecording, 'screen_recording', 0, options.lookupAsset))
  }
  const screenshots = visuals.filter((item) => item.role === 'screenshot')
  const recording = visuals.find((item) => item.role === 'screen_recording') ?? null
  const license = detectLicense(readmeText, input.license, input.licenseAttribution, undefined)
  const warnings: string[] = []
  if (license.licenseStatus !== 'declared') {
    warnings.push('未识别到许可证；请在发布宣传片前人工确认授权，或在导入时填写许可证。')
  }
  if (extendedCount > 0) {
    warnings.push(`README 功能列表较长，仅提取前 ${MAX_FEATURES} 条用于宣传片脚本；其余 ${extendedCount} 条未入片，请人工核对。`)
  }
  if (parsedPrimary.featureSource === 'readme_list_fallback') {
    warnings.push('README 未找到明确的功能小节，已从列表项/标题中提取功能条目，请人工核对。')
  }
  if (parsedPrimary.language === 'zh-CN' && !parsedEnglish) {
    warnings.push('未提供英文 README/英文功能要点，英文与双语字幕版本不可用；仅中文版本可渲染。')
  } else if (parsedEnglish && parsedEnglish.features.length < features.length) {
    warnings.push(`英文 README/要点仅识别到 ${parsedEnglish.features.length} 条功能，少于中文的 ${features.length} 条；英文与双语字幕版本不可用。`)
  }
  if (parsedPrimary.language === 'en-US') {
    warnings.push('README 未检测到中文功能文本，中文与双语字幕版本不可用；仅英文版本可渲染。')
  }
  if (!recording && screenshots.length > 0) {
    warnings.push('未上传真实录屏；宣传片仅使用真实截图，不含模拟界面动画。')
  }
  if (screenshots.length === 0 && recording) {
    warnings.push('未上传真实截图；宣传片将使用用户提供的真实录屏作为画面素材，未使用 AI 模拟 UI。')
  }

  const titleZh = parsedPrimary.title && looksChinese(parsedPrimary.title) ? parsedPrimary.title : null
  const titleEn = parsedEnglish?.title ?? (parsedPrimary.title && !looksChinese(parsedPrimary.title) ? parsedPrimary.title : null)
  const projectTitle = typeof input.title === 'string' && input.title.trim()
    ? shorten(cleanInline(input.title), 200)
    : titleZh ?? `${repo.name} v${version} 宣传片（${repo.fullName}）`
  const projectTitleEn = titleEn ?? repo.fullName
  const summaryZh = parsedPrimary.language === 'zh-CN' ? parsedPrimary.summary : null
  const summaryEn = parsedEnglish?.summary ?? (parsedPrimary.language === 'en-US' ? parsedPrimary.summary : null)
  const licenseDisplay = license.licenseStatus === 'declared' ? (license.license ?? '已声明') : '未声明'

  const primaryVisual = screenshots[0] ?? recording
  if (!primaryVisual) {
    throw new GithubPromoImportError('GITHUB_PROMO_VISUAL_REQUIRED', '缺少可用真实截图或真实录屏素材')
  }
  const visualAt = (index: number): OpenMontageGithubPromoVisual => {
    if (screenshots.length > 0) return screenshots[index % screenshots.length]
    return recording as OpenMontageGithubPromoVisual
  }
  const lastVisual = screenshots.length > 0 ? screenshots[screenshots.length - 1] : (recording as OpenMontageGithubPromoVisual)
  const scenes: OpenMontageGithubPromoScriptScene[] = []
  let order = 1

  const introSubtitleZh = [
    `${repo.fullName} · v${version} · 许可证 ${licenseDisplay}`,
    ...(summaryZh ? [summaryZh] : []),
  ].join('\n')
  const introSubtitleEn = [
    `${repo.fullName} · v${version} · License ${licenseDisplay}`,
    ...(summaryEn ? [summaryEn] : []),
  ].join('\n')
  scenes.push({
    id: 'scene-intro',
    order: order++,
    kind: 'intro',
    titleZh: projectTitle,
    titleEn: projectTitleEn,
    subtitleZh: introSubtitleZh,
    subtitleEn: introSubtitleEn,
    sourceFeatureIds: [],
    sourceQuote: parsedPrimary.summary,
    visualId: visualAt(0).id,
    visualRole: visualAt(0).role,
    durationSec: 3,
    sourceRef: `${sourceName} · version ${version} · license ${licenseDisplay}`,
  })
  for (const feature of features) {
    const visual = visualAt(feature.order - 1)
    scenes.push({
      id: `scene-feature-${feature.order}`,
      order: order++,
      kind: 'feature',
      titleZh: `核心功能 ${feature.order}`,
      titleEn: `Feature ${feature.order}`,
      subtitleZh: feature.textZh,
      subtitleEn: feature.textEn,
      sourceFeatureIds: [feature.id],
      sourceQuote: feature.source.quote,
      visualId: visual.id,
      visualRole: visual.role,
      durationSec: 3.2,
      sourceRef: `${sourceName}#L${feature.source.line}`,
    })
  }
  if (recording) {
    scenes.push({
      id: 'scene-recording',
      order: order++,
      kind: 'recording',
      titleZh: '真实界面录屏',
      titleEn: 'Real screen recording',
      subtitleZh: `${recording.caption} · 用户提供真实录屏，非 AI 生成`,
      subtitleEn: 'Real screen recording provided by the project author — not AI-generated UI',
      sourceFeatureIds: [],
      sourceQuote: recording.source,
      visualId: recording.id,
      visualRole: 'screen_recording',
      durationSec: 3.5,
      sourceRef: `visual:${recording.id} · sha256:${recording.sha256.slice(0, 12)}`,
    })
  }
  const outroVisual = lastVisual
  scenes.push({
    id: 'scene-outro',
    order: order++,
    kind: 'outro',
    titleZh: projectTitle,
    titleEn: projectTitleEn,
    subtitleZh: `版本 v${version} · 许可证 ${licenseDisplay}\n${repo.repoUrl}\n本片仅使用真实截图/录屏与 README 功能来源，未使用 AI 模拟界面`,
    subtitleEn: `Version ${version} · License ${licenseDisplay}\n${repo.repoUrl}\nOnly real screenshots/recordings and README features are used; no AI-simulated UI`,
    sourceFeatureIds: [],
    sourceQuote: null,
    visualId: outroVisual.id,
    visualRole: outroVisual.role,
    durationSec: 3.2,
    sourceRef: `version ${version} · license ${licenseDisplay} · ${repo.repoUrl}`,
  })

  const missingEnScenes = scenes
    .filter((scene) => !scene.titleEn || !scene.subtitleEn)
    .map((scene) => scene.id)
  const missingZhScenes = scenes
    .filter((scene) => !scene.titleZh || !scene.subtitleZh)
    .map((scene) => scene.id)
  const missingBilingualScenes = Array.from(new Set([...missingEnScenes, ...missingZhScenes]))
  const languages = {
    zh: { available: missingZhScenes.length === 0, missingSceneIds: missingZhScenes },
    en: { available: missingEnScenes.length === 0, missingSceneIds: missingEnScenes },
    bilingual: { available: missingBilingualScenes.length === 0, missingSceneIds: missingBilingualScenes },
  }
  const totalDurationSec = Math.round(scenes.reduce((sum, scene) => sum + scene.durationSec, 0) * 10) / 10
  const notes = typeof input.notes === 'string' && input.notes.trim() ? shorten(cleanInline(input.notes), 1000) : null
  const capturedAt = typeof input.capturedAt === 'string' && input.capturedAt.trim() ? input.capturedAt.trim() : null

  const extraction: OpenMontageGithubPromoExtraction = {
    version: '1.0',
    repo,
    projectTitle,
    projectTitleEn,
    projectVersion: version,
    versionSource: 'user_input',
    license,
    readme: {
      sourceName,
      title: parsedPrimary.title,
      summaryZh,
      summaryEn,
      language: parsedPrimary.language,
      lineCount: parsedPrimary.lineCount,
      featureSection: parsedPrimary.featureSection,
      englishProvided: Boolean(parsedEnglish),
    },
    visualPolicy: 'real_screenshots_or_user_recording_only',
    visualSummary: {
      screenshotCount: screenshots.length,
      recordingCount: recording ? 1 : 0,
      totalCount: visuals.length,
      allRealAssets: true,
      aiSimulatedUiUsed: false,
    },
    visuals,
    features,
    featureSource: parsedPrimary.featureSource,
    script: {
      title: projectTitle,
      titleEn: projectTitleEn,
      scenes,
      totalDurationSec,
    },
    languages,
    supportedAspectRatios: ['16:9', '9:16'],
    warnings,
    notes,
    estimatedDurationSec: totalDurationSec,
    paidCalls: false,
    remoteFetchUsed: false,
    aiSimulatedUiUsed: false,
  }

  const source: OpenMontageImportSourceInput = {
    type: 'github',
    id: `github:${repo.fullName}`,
    revision: 1,
    title: `${repo.fullName} ${version} 宣传片素材`,
    status: 'available',
    ...(capturedAt ? { capturedAt } : {}),
    text: {
      title: `${repo.fullName} v${version}`,
      summary: `README ${sourceName} · version ${version} · license ${licenseDisplay} · ${features.length} 条功能 · 真实素材 ${visuals.length} 个`,
      body: readmeText,
      language: parsedPrimary.language,
    },
    assets: visuals.map((visual) => ({
      ref: visual.id,
      assetId: visual.assetId,
      kind: visual.role === 'screenshot' ? 'image' : 'video',
      name: visual.name,
      mimeType: visual.mimeType,
      sha256: visual.sha256,
      sizeBytes: visual.sizeBytes,
      licenseStatus: license.licenseStatus,
      ...(license.license ? { license: license.license } : {}),
      attribution: license.attribution ?? repo.repoUrl,
    })),
    license: {
      licenseStatus: license.licenseStatus,
      ...(license.license ? { license: license.license } : {}),
      attribution: license.attribution ?? repo.repoUrl,
      usageNotes: license.usageNotes,
    },
  }
  return { source, extraction }
}
