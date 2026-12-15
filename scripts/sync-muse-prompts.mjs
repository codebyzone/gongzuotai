#!/usr/bin/env node
/**
 * 同步「Muse 视频提示词」数据集到前端打包目录。
 *
 * 数据来源（二选一，均写入 src/client/app/museStudio/promptCatalog/datasets/）：
 *   1. 本地 ai_prompt_ppg 仓库：  node scripts/sync-muse-prompts.mjs --source <ai_prompt_ppg 仓库目录>
 *   2. 在线站点：                node scripts/sync-muse-prompts.mjs --online [baseUrl]
 *
 * 无参数时依次尝试：环境变量 PAIPIANGE_PROMPT_SOURCE → 本仓库旁的
 * `../../go/ai_prompt_ppg` 常见路径。找不到或校验失败则报错退出，不写任何文件。
 *
 * 产出：
 *   - muse-prompts.data.ts  精简后的 Muse 视频提示词条目（仅保留前端选择器需要的字段）
 *   - manifest.json         同步时间、站点数据版本、来源、条数
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { get } from 'node:https'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TARGET_DIR = join(ROOT, 'src/client/app/museStudio/promptCatalog/datasets')
const PREFERRED_SOURCE = process.env.PAIPIANGE_PROMPT_SOURCE ?? join(ROOT, '..', '..', 'go', 'ai_prompt_ppg')
const DEFAULT_ONLINE_BASE = 'https://paipiange.com'
const SITE_BASE = 'https://paipiange.com'
const FETCH_CONCURRENCY = 8

function parseArgs(argv) {
  const args = { source: null, online: false, base: DEFAULT_ONLINE_BASE }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source') args.source = argv[++i]
    else if (argv[i] === '--online') {
      args.online = true
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) args.base = argv[++i].replace(/\/+$/, '')
    }
    else if (argv[i] === '--help' || argv[i] === '-h') { printHelp(); process.exit(0) }
    else { console.error(`[sync-muse-prompts] 未知参数: ${argv[i]}`); printHelp(); process.exit(1) }
  }
  return args
}

function printHelp() {
  console.log(`用法:
  node scripts/sync-muse-prompts.mjs --source <ai_prompt_ppg 仓库目录>
  node scripts/sync-muse-prompts.mjs --online [baseUrl，默认 ${DEFAULT_ONLINE_BASE}]
  node scripts/sync-muse-prompts.mjs            # 尝试本地常见路径（含 PAIPIANGE_PROMPT_SOURCE）`)
}

function fetchJson(url, redirects = 0) {
  return new Promise((resolveFetch, reject) => {
    if (redirects > 3) { reject(new Error(`${url} 重定向次数过多`)); return }
    const request = get(url, { headers: { accept: 'application/json', 'user-agent': 'paipiange-workbench-sync' } }, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume()
        resolveFetch(fetchJson(new URL(response.headers.location, url).toString(), redirects + 1))
        return
      }
      if (response.statusCode !== 200) {
        response.resume()
        reject(new Error(`${url} 返回 HTTP ${response.statusCode}`))
        return
      }
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => resolveFetch(Buffer.concat(chunks).toString('utf8')))
    })
    request.on('error', reject)
    request.setTimeout(60_000, () => request.destroy(new Error(`${url} 请求超时`)))
  })
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

function asString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function asNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

/** 把站点原始条目精简为前端选择器需要的字段；缺少标题或提示词的记录直接抛错。 */
function compactItem(raw, slug) {
  if (!raw || typeof raw !== 'object') throw new Error(`${slug} 条目格式无效`)
  const title = asString(raw.titleZh) ?? asString(raw.title)
  const prompt = asString(raw.promptOriginal) ?? asString(raw.promptZh)
  if (!title) throw new Error(`${slug} 缺少标题`)
  if (!prompt) throw new Error(`${slug} 缺少提示词正文`)
  const source = raw.source && typeof raw.source === 'object' ? raw.source : {}
  const media = Array.isArray(raw.media) ? raw.media : []
  const poster = media.find((entry) => entry && typeof entry.posterUrl === 'string' && entry.posterUrl.trim())
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((tag) => typeof tag === 'string' && tag.trim()).map((tag) => tag.trim()) : []
  return {
    slug,
    title,
    category: asString(raw.category) ?? '',
    tags,
    prompt,
    aspectRatio: asString(raw.aspectRatio),
    durationSec: asNumber(raw.durationSec),
    referenceRequired: Boolean(raw.referenceRequired),
    mode: asString(raw.mode) ?? 'unknown',
    author: asString(source.author),
    originalUrl: asString(source.originalUrl),
    sourceUrl: asString(source.sourceUrl),
    license: asString(source.license),
    siteUrl: `${SITE_BASE}/video-prompts/${encodeURIComponent(slug)}/`,
    posterUrl: poster ? poster.posterUrl.trim() : null,
  }
}

async function loadFromLocal(sourceDir) {
  const label = basename(sourceDir)
  const manifestPath = join(sourceDir, 'data', 'muse', 'manifest.json')
  if (!existsSync(manifestPath)) throw new Error(`本地仓库缺少 ${manifestPath}`)
  const siteManifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const version = asString(siteManifest.version)
  if (!version) throw new Error('muse manifest 缺少 version')
  const versionRoot = join(sourceDir, 'data', 'muse', 'versions', version)
  const index = JSON.parse(await readFile(join(versionRoot, 'video', 'index.json'), 'utf8'))
  if (!Array.isArray(index.items) || index.items.length === 0) throw new Error('video/index.json 缺少非空 items')
  const items = []
  for (const meta of index.items) {
    const slug = asString(meta?.slug)
    if (!slug) throw new Error('video/index.json 存在缺少 slug 的记录')
    const raw = JSON.parse(await readFile(join(versionRoot, 'video', 'items', `${slug}.json`), 'utf8'))
    items.push(compactItem(raw, slug))
  }
  return { source: { kind: 'local', path: label }, version, siteGeneratedAt: asString(siteManifest.generatedAt), items }
}

async function loadFromOnline(base) {
  const siteManifest = JSON.parse(await fetchJson(`${base}/data/muse/manifest.json`))
  const version = asString(siteManifest.version)
  if (!version) throw new Error('muse manifest 缺少 version')
  const index = JSON.parse(await fetchJson(`${base}/data/muse/versions/${version}/video/index.json`))
  if (!Array.isArray(index.items) || index.items.length === 0) throw new Error('video/index.json 缺少非空 items')
  const slugs = index.items.map((meta) => {
    const slug = asString(meta?.slug)
    if (!slug) throw new Error('video/index.json 存在缺少 slug 的记录')
    return slug
  })
  const items = await mapLimit(slugs, FETCH_CONCURRENCY, async (slug) => {
    const raw = JSON.parse(await fetchJson(`${base}/data/muse/versions/${version}/video/items/${encodeURIComponent(slug)}.json`))
    return compactItem(raw, slug)
  })
  return { source: { kind: 'online', url: base }, version, siteGeneratedAt: asString(siteManifest.generatedAt), items }
}

async function loadDatasets(argv) {
  const localDirs = argv.source ? [resolve(argv.source)] : [PREFERRED_SOURCE]
  for (const dir of localDirs) {
    if (existsSync(join(dir, 'data', 'muse', 'manifest.json'))) return loadFromLocal(dir)
  }
  if (argv.online) return loadFromOnline(argv.base)
  throw new Error('未找到本地 ai_prompt_ppg 仓库。请用 --source 指定目录，或用 --online 从线上同步。')
}

async function main() {
  const argv = parseArgs(process.argv.slice(2))
  const { source, version, siteGeneratedAt, items } = await loadDatasets(argv)
  if (items.length === 0) throw new Error('没有可同步的 Muse 视频提示词')

  const dataset = { museVersion: version, items }
  const dataModule = `// 由 scripts/sync-muse-prompts.mjs 自动生成，勿手改。
import type { RawMusePromptDataset } from '../catalog'
const data: RawMusePromptDataset = ${JSON.stringify(dataset)}
export default data
`
  await mkdir(TARGET_DIR, { recursive: true })
  await writeFile(join(TARGET_DIR, 'muse-prompts.data.ts'), dataModule)
  await writeFile(join(TARGET_DIR, 'manifest.json'), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    museVersion: version,
    siteGeneratedAt,
    source,
    count: items.length,
  }, null, 2)}\n`)

  console.log(`[sync-muse-prompts][OK] Muse 视频提示词 ${items.length} 条（数据版本 ${version}）`)
  console.log(`[sync-muse-prompts][OK] 来源: ${source.kind === 'local' ? source.path : source.url}`)
  console.log(`[sync-muse-prompts][OK] 输出: ${TARGET_DIR}`)
}

main().catch((error) => {
  console.error(`[sync-muse-prompts][FAIL] ${error.message}`)
  process.exit(1)
})
