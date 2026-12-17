import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

function readTarGz(path) {
  const buffer = gunzipSync(readFileSync(path))
  const entries = new Map()
  let offset = 0
  let pendingName = null
  const field = (header, start, length) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/, '')
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    let name = field(header, 0, 100)
    const prefix = field(header, 345, 155)
    if (prefix) name = `${prefix}/${name}`
    const size = Number.parseInt(field(header, 124, 12).trim() || '0', 8) || 0
    const type = String.fromCharCode(header[156] || 48)
    const contentStart = offset + 512
    const content = buffer.subarray(contentStart, contentStart + size)
    offset = contentStart + Math.ceil(size / 512) * 512
    if (type === 'x' || type === 'g') {
      const text = content.toString('utf8')
      for (const match of text.matchAll(/\d+ path=([^\n]*)\n/g)) pendingName = match[1]
      continue
    }
    if (type === 'L') {
      pendingName = content.toString('utf8').replace(/\0+$/, '')
      continue
    }
    if (pendingName) {
      name = pendingName
      pendingName = null
    }
    if (type === '0' || type === '\0' || type === '7') entries.set(name.replace(/^\.\//, ''), Buffer.from(content))
  }
  return entries
}

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../../..')
const reportPath = join(here, 'acceptance-report.json')
const version = '0.5.3'

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const read = (rel) => readFileSync(join(root, rel), 'utf8')
const exists = (rel) => existsSync(join(root, rel))

function runNode(args) {
  try {
    execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { exitCode: 0 }
  } catch (error) {
    return { exitCode: error.status ?? 1, stderr: String(error.stderr ?? '').slice(-400) }
  }
}

function ffprobe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], {
    cwd: root,
    encoding: 'utf8',
  })
  const data = JSON.parse(out)
  const video = data.streams.find((item) => item.codec_type === 'video')
  const audio = data.streams.find((item) => item.codec_type === 'audio')
  return {
    width: Number(video.width),
    height: Number(video.height),
    videoCodec: video.codec_name,
    audioCodec: audio?.codec_name ?? null,
    durationSeconds: Number(data.format.duration),
    sizeBytes: Number(data.format.size),
    formatName: data.format.format_name,
  }
}

const checks = {}
const details = {}

const pkg = JSON.parse(read('package.json'))
const sbom = JSON.parse(read('SBOM.json'))
const versionChecks = {
  packageJson: pkg.version === version,
  sbomMetadata: sbom.metadata?.component?.version === version,
  readme: read('README.md').includes(`@${version}`),
  userGuide: read('docs/openmontage/USER_GUIDE.md').includes(`@${version}`),
  notices: read('THIRD_PARTY_NOTICES.md').includes(`@${version}`),
  changelog: read('CHANGELOG.md').includes(`## [${version}]`) && read('CHANGELOG.md').includes('## [未发布]'),
  licenseFiles: ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'SBOM.json', 'src/host/videoEngine/packages/shared/fonts/LICENSES.md', 'src/host/videoEngine/packages/shared/fonts/OFL.txt'].every(exists),
}
checks.versionAndLicenseConsistent = Object.values(versionChecks).every(Boolean)
details.versionChecks = versionChecks
details.packageVersion = pkg.version
details.license = pkg.license
details.sbomComponents = sbom.components?.length ?? 0

const implementation = read('IMPLEMENTATION.md')
const checkedTasks = [...implementation.matchAll(/^- \[x\] \*\*(T\d{2})｜/gm)].map((m) => m[1])
const uncheckedTasks = [...implementation.matchAll(/^- \[ \] \*\*(T\d{2})｜/gm)].map((m) => m[1])
checks.allTasksChecked = checkedTasks.length === 60 && uncheckedTasks.length === 0
details.checkedTasks = checkedTasks.length
details.uncheckedTasks = uncheckedTasks
const checkedMilestones = [...implementation.matchAll(/^- \[x\] (M\d) /gm)].map((m) => m[1])
const uncheckedMilestones = [...implementation.matchAll(/^- \[ \] (M\d) /gm)].map((m) => m[1])
checks.allMilestonesChecked = checkedMilestones.length === 8 && uncheckedMilestones.length === 0
details.milestones = { checked: checkedMilestones, unchecked: uncheckedMilestones }

const requiredDocs = [
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
  'SBOM.json',
  'THIRD_PARTY_NOTICES.md',
  'SECURITY.md',
  'docs/install.md',
  'docs/troubleshooting.md',
  'docs/openmontage/USER_GUIDE.md',
  'docs/openmontage/PROGRESS.md',
  'docs/openmontage/ACCEPTANCE.md',
  'docs/openmontage/adr/0001-integration-boundary.md',
  'docs/openmontage/evidence/T60/COMMANDS.md',
  'THIRD_PARTY_NOTICES.md',
]
const missingDocs = requiredDocs.filter((rel) => !exists(rel))
const commandEvidence = []
for (let n = 2; n <= 60; n += 1) {
  if (n === 6) continue
  const id = `T${String(n).padStart(2, '0')}`
  const rel = `docs/openmontage/evidence/${id}/COMMANDS.md`
  if (exists(rel)) commandEvidence.push(id)
}
checks.docsAndEvidencePresent = missingDocs.length === 0 && commandEvidence.length === 58
details.missingDocs = missingDocs
details.commandEvidenceTasks = commandEvidence.length
details.t06AdrEvidence = 'docs/openmontage/adr/0001-integration-boundary.md'

const acceptance = exists('docs/openmontage/ACCEPTANCE.md') ? read('docs/openmontage/ACCEPTANCE.md') : ''
const requiredAcceptanceTokens = [
  'animated-explainer',
  'gzh',
  'comic',
  'storybook',
  'hotspot',
  'github',
  'reference',
  'screen_demo',
  'animation',
  'character-animation',
  'cinematic',
  'hybrid',
  'documentary-montage',
  'clip-factory',
  'podcast-repurpose',
  'talking-head',
  'avatar-spokesperson',
  'localization-dub',
]
checks.acceptanceMentionsAllPipelines = requiredAcceptanceTokens.every((token) => acceptance.includes(token))
details.acceptanceTokens = requiredAcceptanceTokens.length

const screenshotDir = join(root, 'docs/screenshots/openmontage')
const screenshotFiles = existsSync(screenshotDir) ? readdirSync(screenshotDir).sort() : []
const signaturesOk = screenshotFiles.every((name) => {
  const data = readFileSync(join(screenshotDir, name))
  if (name.endsWith('.png')) return data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return data[0] === 0xff && data[1] === 0xd8
  return false
})
checks.realScreenshotsPresent = screenshotFiles.length >= 6 && signaturesOk
details.screenshots = screenshotFiles.map((name) => ({
  name,
  bytes: statSync(join(screenshotDir, name)).size,
  sha256: sha256(join(screenshotDir, name)),
}))

const expectedMedia = []
const t54 = JSON.parse(read('docs/openmontage/evidence/T54/real-mp4/real-render-report.json'))
for (const output of t54.outputs) {
  expectedMedia.push({
    dir: 'docs/openmontage/evidence/T54/real-mp4',
    file: output.evidenceFile,
    sha256: output.sha256,
    sizeBytes: output.sizeBytes,
    width: output.width,
    height: output.height,
    videoCodec: output.videoCodec,
    audioCodec: output.audioCodec,
  })
}
const t55 = JSON.parse(read('docs/openmontage/evidence/T55/platform-report.json'))
for (const output of t55.render.outputs) {
  expectedMedia.push({
    dir: 'docs/openmontage/evidence/T55/real-mp4',
    file: output.evidenceFile,
    sha256: output.sha256,
    sizeBytes: output.sizeBytes,
    width: output.width,
    height: output.height,
    videoCodec: output.videoCodec,
    audioCodec: output.audioCodec,
  })
}
const mediaResults = []
let mediaValid = expectedMedia.length === 4
for (const expected of expectedMedia) {
  const rel = `${expected.dir}/${expected.file}`
  const full = join(root, rel)
  if (!exists(rel)) {
    mediaResults.push({ file: rel, ok: false, reason: 'missing' })
    mediaValid = false
    continue
  }
  const probe = ffprobe(full)
  const actualSha = sha256(full)
  const ok = actualSha === expected.sha256 &&
    probe.sizeBytes === expected.sizeBytes &&
    probe.width === expected.width &&
    probe.height === expected.height &&
    probe.videoCodec === expected.videoCodec &&
    probe.audioCodec === expected.audioCodec &&
    probe.videoCodec === 'h264' &&
    probe.audioCodec === 'aac'
  if (!ok) mediaValid = false
  mediaResults.push({
    file: rel,
    ok,
    sha256: actualSha,
    ...probe,
  })
}
checks.realMediaVerified = mediaValid
details.media = mediaResults

const t54ReportOk = t54.result === 'PASS' && t54.paidCalls === false && t54.remoteCalls === 0 && t54.networkUsed === false
const t55ReportOk = t55.result === 'PASS' && t55.render?.paidCalls === false && t55.render?.remoteCalls === 0 && t55.render?.networkUsed === false
const t59Benchmark = JSON.parse(read('docs/openmontage/evidence/T59/benchmark-report.json'))
const t59Ui = JSON.parse(read('docs/openmontage/evidence/T59/ui-report.json'))
const t59ChecksOk = Object.values(t59Benchmark.checks ?? {}).every(Boolean) && Object.values(t59Ui.checks ?? {}).every(Boolean)
checks.offlineEvidenceReportsPass = t54ReportOk && t55ReportOk && t59ChecksOk
details.reportChecks = {
  t54RealRenderPass: t54ReportOk,
  t55PlatformPass: t55ReportOk,
  t59BenchmarkChecks: Object.values(t59Benchmark.checks ?? {}).every(Boolean),
  t59UiChecks: Object.values(t59Ui.checks ?? {}).every(Boolean),
}

const sbomCheck = runNode(['scripts/generate-sbom.mjs', '--check'])
checks.sbomCheckPassed = sbomCheck.exitCode === 0
details.sbomCheckExitCode = sbomCheck.exitCode

const tarballRel = `.artifacts/dsh-paipiange-${version}.tgz`
const tarballPath = join(root, tarballRel)
let packageInfo = null
if (existsSync(tarballPath)) {
  {
    const entries = readTarGz(tarballPath)
    const packagePrefix = entries.has('package/package.json') ? 'package/' : ''
    const files = [...entries.keys()]
      .filter((name) => name.startsWith(packagePrefix))
      .map((name) => name.slice(packagePrefix.length))
      .filter((name) => !name.endsWith('/'))
      .sort()
    const readEntry = (rel) => entries.get(`${packagePrefix}${rel}`)
    const pkgInTar = JSON.parse(readEntry('package.json').toString('utf8'))
    const entrySha256 = {}
    for (const entry of ['lib/index.js', 'lib/client.js', 'lib/index.d.ts']) {
      const inTar = readEntry(entry)
      const local = join(root, entry)
      entrySha256[entry] = {
        tar: inTar ? createHash('sha256').update(inTar).digest('hex') : null,
        local: existsSync(local) ? sha256(local) : null,
        matchesLocal: Boolean(inTar) && existsSync(local) && createHash('sha256').update(inTar).digest('hex') === sha256(local),
      }
    }
    const topLevel = [...new Set(files.map((file) => file.split('/')[0]))].sort()
    const forbiddenPatterns = [
      /(^|\/)\.env($|\.)/,
      /\.(sqlite|sqlite3|db)$/i,
      /\.log$/i,
      /(^|\/)__pycache__\//,
      /\.pyc$/i,
      /(^|\/)venv\//,
      /(^|\/)node_modules\//,
      /\.woff2$/i,
      /(^|\/)OpenMontage(\/|$)/,
      /(^|\/)openmontage\.py$/,
    ]
    const forbiddenHits = files.filter((file) => forbiddenPatterns.some((re) => re.test(file)))
    const secretRegexes = [
      ['openai_style_key', /sk-[A-Za-z0-9_-]{20,}/g],
      ['github_token', /gh[pousr]_[A-Za-z0-9]{20,}/g],
      ['private_key_block', /-----BEGIN [A-Z ]*PRIVATE[ ]KEY-----/g],
      ['aws_access_key', /AKIA[0-9A-Z]{16}/g],
      ['windows_user_path', /C:\\Users\\[A-Za-z0-9._-]+/g],
      ['unix_user_path', /\/Users\/[A-Za-z0-9._-]+\//g],
      ['home_path', /\/home\/[A-Za-z0-9._-]+\//g],
    ]
    const textExt = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.txt', '.yml', '.yaml', '.css', '.html', '.ts', '.d.ts'])
    const secretMatches = []
    for (const file of files) {
      const ext = file.endsWith('.d.ts') ? '.d.ts' : extname(file).toLowerCase()
      if (!textExt.has(ext)) continue
      const content = readEntry(file).toString('utf8')
      for (const [kind, re] of secretRegexes) {
        const hits = content.match(re)
        if (hits) secretMatches.push({ file, kind, count: hits.length })
      }
    }
    const knownFixtureOnly = secretMatches.every((hit) => hit.file === 'lib/videoEngine/scripts/self-test.mjs')
    packageInfo = {
      tarballSha256: sha256(tarballPath),
      tarballBytes: statSync(tarballPath).size,
      totalFiles: files.length,
      versionMatches: pkgInTar.version === version,
      topLevel,
      presentRequired: ['LICENSE', 'README.md', 'CHANGELOG.md', 'SBOM.json', 'THIRD_PARTY_NOTICES.md', 'lib/index.js', 'lib/client.js', 'lib/index.d.ts'].every((file) => files.includes(file)),
      entrySha256,
      forbiddenHits,
      secretMatches,
      secretMatchesOnlyKnownFixtures: knownFixtureOnly,
    }
    checks.candidatePackageValid = packageInfo.versionMatches &&
      packageInfo.presentRequired &&
      forbiddenHits.length === 0 &&
      knownFixtureOnly &&
      Object.values(entrySha256).every((entry) => entry.matchesLocal) &&
      files.length === 205
  }
} else {
  checks.candidatePackageValid = false
}
details.candidatePackage = packageInfo

const t60CommandsExists = exists('docs/openmontage/evidence/T60/COMMANDS.md')
const progressMentionsT60 = read('docs/openmontage/PROGRESS.md').includes('## T60 — 最终总验收与交接')
checks.handoffDocsComplete = t60CommandsExists && progressMentionsT60
details.handoffDocs = { t60CommandsExists, progressMentionsT60 }

const allPassed = Object.values(checks).every(Boolean)
const report = {
  version: '1.0',
  purpose: 'T60 final acceptance and handoff verification',
  generatedAt: new Date().toISOString(),
  environment: {
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    ffmpeg: execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split(/\r?\n/)[0],
    offlineEvidenceOnly: true,
    paidCalls: false,
    remoteCalls: 0,
  },
  result: allPassed ? 'PASS' : 'FAIL',
  checks,
  details,
}
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(JSON.stringify({ result: report.result, checks }, null, 2))
if (!allPassed) process.exitCode = 1
