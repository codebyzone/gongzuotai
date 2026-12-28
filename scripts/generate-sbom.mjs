#!/usr/bin/env node
/**
 * 生成 / 校验 CycloneDX 1.5 SBOM（确定性输出，不含本机路径）。
 *
 * 用法：
 *   node scripts/generate-sbom.mjs            # 写入仓库根目录 SBOM.json
 *   node scripts/generate-sbom.mjs --check    # 校验 SBOM.json 是否为最新
 *   node scripts/generate-sbom.mjs --output <path>
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REVIEWER = 'Paipiange Codex'
const REVIEW_DATE = '2026-12-17'

const SPDX_IDS = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-4.0',
  'ISC',
  'MIT',
  'MPL-2.0',
  'Python-2.0',
  'Unlicense',
])

const REMOTION_LICENSE_VALUES = new Set([
  'Remotion License',
  'Unknown',
  'UNLICENSED',
  'SEE LICENSE IN LICENSE.md',
])

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function npmPurl(name, version) {
  if (name.startsWith('@')) {
    const slash = name.indexOf('/')
    if (slash > 1) {
      const scope = name.slice(1, slash)
      const pkg = name.slice(slash + 1)
      return `pkg:npm/%40${encodeURIComponent(scope)}/${encodeURIComponent(pkg)}@${encodeURIComponent(version)}`
    }
  }
  return `pkg:npm/${encodeURIComponent(name)}@${encodeURIComponent(version)}`
}

function licenseEntry(declared, componentName) {
  if (REMOTION_LICENSE_VALUES.has(declared)) {
    if (componentName !== 'remotion' && !componentName.startsWith('@remotion/')) {
      throw new Error(`Unrecognized non-Remotion license "${declared}" for ${componentName}`)
    }
    return {
      license: { name: 'Remotion License' },
      declared,
    }
  }
  if (SPDX_IDS.has(declared)) {
    return {
      license: { id: declared },
      declared,
    }
  }
  throw new Error(`Unrecognized license "${declared}" for ${componentName}; update scripts/generate-sbom.mjs`)
}

function runLicensesList() {
  const args = ['licenses', 'list', '--prod', '--json']
  const env = { ...process.env, PAIPIANGE_OFFLINE: '1' }
  const pnpmCli = process.env.npm_execpath
  let result
  if (pnpmCli && /pnpm/i.test(pnpmCli) && existsSync(pnpmCli) && /\.(?:cjs|mjs|js)$/i.test(pnpmCli)) {
    result = spawnSync(process.execPath, [pnpmCli, ...args], {
      cwd: ROOT,
      env,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
  } else if (process.platform === 'win32') {
    result = spawnSync('pnpm licenses list --prod --json', {
      cwd: ROOT,
      env,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      shell: true,
    })
  } else {
    result = spawnSync('pnpm', args, {
      cwd: ROOT,
      env,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
  }
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`pnpm licenses list failed (exit ${result.status}): ${result.stderr || result.stdout}`)
  }
  const text = result.stdout.trim()
  if (!text.startsWith('{')) {
    throw new Error(`Unexpected pnpm licenses output: ${text.slice(0, 200)}`)
  }
  return JSON.parse(text)
}

function buildNpmComponents(pkg) {
  const report = runLicensesList()
  const byKey = new Map()
  for (const [licenseKey, entries] of Object.entries(report)) {
    for (const entry of entries) {
      for (const version of entry.versions ?? []) {
        const key = `${entry.name}@${version}`
        const existing = byKey.get(key)
        if (existing && existing.declared !== licenseKey) {
          throw new Error(`Conflicting licenses for ${key}: ${existing.declared} vs ${licenseKey}`)
        }
        byKey.set(key, {
          name: entry.name,
          version,
          declared: licenseKey,
        })
      }
    }
  }
  const components = []
  for (const item of [...byKey.values()].sort((a, b) => compareText(`${a.name}@${a.version}`, `${b.name}@${b.version}`))) {
    // Platform-specific optional binaries differ by CI OS; exclude so SBOM output is reproducible.
    if (/^(?:@esbuild\/(?:win32|linux|darwin|freebsd|android|netbsd|openbsd|sunos|aix)-|@remotion\/compositor-(?:win32|linux|darwin)|@rspack\/binding-(?:win32|linux|darwin)|@rollup\/rollup-(?:win32|linux|darwin|freebsd|android)|lightningcss-(?:win32|linux|darwin|freebsd|android))/.test(item.name)) {
      continue
    }
    const { license, declared } = licenseEntry(item.declared, item.name)
    const properties = [
      { name: 'dsh:distribution', value: 'npm-production-dependency' },
      { name: 'cdx:npm:package:path', value: item.name },
    ]
    if (license.name === 'Remotion License') {
      properties.push({ name: 'dsh:declared-license', value: declared })
      properties.push({ name: 'dsh:license-note', value: 'Non-OSI Remotion License; see THIRD_PARTY_NOTICES.md' })
    }
    components.push({
      type: 'library',
      'bom-ref': npmPurl(item.name, item.version),
      name: item.name,
      version: item.version,
      scope: 'required',
      licenses: [{ license }],
      purl: npmPurl(item.name, item.version),
      properties,
    })
  }
  return components
}

function describeCustomComponent(spec) {
  const entry = {
    type: spec.type,
    'bom-ref': spec.ref,
    name: spec.name,
    ...(spec.version ? { version: spec.version } : {}),
    ...(spec.group ? { group: spec.group } : {}),
    ...(spec.purl ? { purl: spec.purl } : {}),
    licenses: [{ license: spec.license }],
    properties: spec.properties.map(([name, value]) => ({ name, value })),
  }
  if (spec.externalReferences?.length) entry.externalReferences = spec.externalReferences
  return entry
}

function buildCustomComponents() {
  const specs = [
    {
      type: 'application',
      ref: 'dsh:external:openmontage-engine',
      name: 'OpenMontage Engine',
      version: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
      purl: 'pkg:github/OpenMontageInc/OpenMontage@f8caaff1a75e4ebd231748890d311dd7bed89e41',
      license: { id: 'AGPL-3.0-only' },
      properties: [
        ['dsh:distribution', 'external-opt-in-not-bundled'],
        ['dsh:bundled', 'false'],
        ['dsh:note', 'Installed by the user into an isolated engine directory at a pinned commit; not present in MIT repository or npm tarball. AGPL source-offer obligations apply when distributing the engine.'],
      ],
      externalReferences: [
        { type: 'vcs', url: 'https://github.com/OpenMontageInc/OpenMontage' },
        { type: 'license', url: 'https://github.com/OpenMontageInc/OpenMontage/blob/f8caaff1a75e4ebd231748890d311dd7bed89e41/LICENSE' },
      ],
    },
    {
      type: 'application',
      ref: 'dsh:external:openmontage-bridge',
      name: 'OpenMontage Bridge',
      version: 'private-agpl-unbundled',
      license: { id: 'AGPL-3.0-only' },
      properties: [
        ['dsh:distribution', 'external-user-provided-not-bundled'],
        ['dsh:bundled', 'false'],
        ['dsh:note', 'Separate private AGPL-3.0 distribution unit; MIT plugin contains only the stdio protocol client. Distribute Bridge with AGPL LICENSE, NOTICE and corresponding source.'],
      ],
    },
    {
      type: 'application',
      ref: 'dsh:external:ffmpeg',
      name: 'FFmpeg',
      version: '7.1-full_build',
      license: { id: 'GPL-3.0-or-later' },
      properties: [
        ['dsh:distribution', 'external-user-installed-not-bundled'],
        ['dsh:bundled', 'false'],
        ['dsh:note', 'Invoked from user PATH; this GPL/version3 build is not distributed in the npm tarball.'],
      ],
      externalReferences: [{ type: 'website', url: 'https://ffmpeg.org/' }],
    },
    {
      type: 'application',
      ref: 'dsh:external:nodejs-runtime',
      name: 'Node.js (isolated engine runtime)',
      version: '22.23.4',
      license: { id: 'MIT' },
      properties: [
        ['dsh:distribution', 'external-installer-download-not-bundled'],
        ['dsh:bundled', 'false'],
        ['dsh:note', 'OpenMontage installer downloads the official nodejs.org archive with pinned checksums into isolated engine storage; not bundled in the npm tarball.'],
      ],
      externalReferences: [{ type: 'website', url: 'https://nodejs.org/dist/v22.23.4/' }],
    },
    {
      type: 'application',
      ref: 'dsh:external:hyperframes',
      name: 'HyperFrames',
      version: '0.10.46',
      license: { id: 'Apache-2.0' },
      properties: [
        ['dsh:distribution', 'external-optional-not-bundled'],
        ['dsh:bundled', 'false'],
        ['dsh:note', 'Optional external runtime; runtime currently disabled and not included in the npm tarball.'],
      ],
    },
    {
      type: 'data',
      ref: 'dsh:external:font-noto-sans-sc',
      name: 'Noto Sans SC (variable)',
      version: 'NotoSansSC-VF.woff2',
      license: { id: 'OFL-1.1' },
      properties: [
        ['dsh:distribution', 'runtime-downloaded-not-bundled-in-npm-tarball'],
        ['dsh:bundled', 'false'],
        ['dsh:repository-path', 'src/host/videoEngine/packages/shared/fonts/NotoSansSC-VF.woff2'],
        ['dsh:sha256', '0fe36c8e0cef92f1134a2e0b2453edf2074d5ded4ffe7c38500b4fa6814310e8'],
        ['dsh:license-files', 'LICENSES.md,OFL.txt'],
      ],
    },
    {
      type: 'data',
      ref: 'dsh:external:font-source-han-serif-sc-heavy',
      name: 'Source Han Serif SC Heavy',
      version: 'SourceHanSerifSC-Heavy.woff2',
      license: { id: 'OFL-1.1' },
      properties: [
        ['dsh:distribution', 'runtime-downloaded-not-bundled-in-npm-tarball'],
        ['dsh:bundled', 'false'],
        ['dsh:repository-path', 'src/host/videoEngine/packages/shared/fonts/SourceHanSerifSC-Heavy.woff2'],
        ['dsh:sha256', 'a8a5b285c7c21298fe1ecdd53bdc0a21571a3504e86159f97303936b32b16889'],
        ['dsh:license-files', 'LICENSES.md,OFL.txt'],
      ],
    },
    {
      type: 'library',
      ref: 'dsh:bundled:dsh-video-workbench',
      name: 'dsh-video-workbench (vendored videoEngine)',
      version: 'vendored',
      license: { id: 'MIT' },
      properties: [
        ['dsh:distribution', 'bundled-in-lib-videoEngine'],
        ['dsh:bundled', 'true'],
        ['dsh:note', 'Vendored Remotion/Three local video engine with LICENSE, NOTICE and VENDOR.md; modifications recorded in VENDOR.md.'],
      ],
      externalReferences: [{ type: 'vcs', url: 'https://github.com/Merziller/dsh-video-workbench' }],
    },
    {
      type: 'library',
      ref: 'dsh:bundled:better-sqlite3',
      name: 'better-sqlite3 (vendored JS wrapper)',
      version: '12.11.1',
      license: { id: 'MIT' },
      properties: [
        ['dsh:distribution', 'bundled-js-wrapper-in-lib-vendor'],
        ['dsh:bundled', 'true'],
        ['dsh:note', 'JS wrapper files under src/host/vendor/better-sqlite3 are included in lib/vendor; native binary is rebuilt for the Harness Electron ABI by deploy script, not bundled in npm tarball.'],
      ],
      externalReferences: [{ type: 'vcs', url: 'https://github.com/WiseLibs/better-sqlite3' }],
    },
    {
      type: 'library',
      ref: 'dsh:bundled:khazix-skills',
      name: 'khazix-skills (khazix-writer)',
      version: 'd7d6b2b20e6372e9be012d57897b7113d49b4f96',
      license: { id: 'MIT' },
      properties: [
        ['dsh:distribution', 'bundled-engines-writing-styles-khazix'],
        ['dsh:bundled', 'true'],
        ['dsh:note', 'Adapted writing style rules; LICENSE and NOTICE shipped in engines/writing-styles/khazix.'],
      ],
      externalReferences: [{ type: 'vcs', url: 'https://github.com/KKKKhazix/khazix-skills' }],
    },
    {
      type: 'library',
      ref: 'dsh:referenced:gzh-article-pipeline',
      name: 'gzh-article-pipeline (rules reference)',
      version: 'bb598b8153fa0b531cf64d4de6f31c4bda7435b0',
      license: { id: 'MIT' },
      properties: [
        ['dsh:distribution', 'source-reference-not-in-npm-tarball'],
        ['dsh:bundled', 'false'],
        ['dsh:note', 'Rules were adapted into TypeScript; upstream Python scripts and reference files remain in engines/gzh-pipeline and are not packed in the npm tarball.'],
      ],
      externalReferences: [{ type: 'vcs', url: 'https://github.com/lukaizj/gzh-article-pipeline' }],
    },
    {
      type: 'application',
      ref: 'dsh:external:storydiffusion',
      name: 'StoryDiffusion (optional worker adapter)',
      version: 'external-optional-unbundled',
      license: { id: 'Apache-2.0' },
      properties: [
        ['dsh:distribution', 'external-optional-not-bundled'],
        ['dsh:bundled', 'false'],
        ['dsh:note', 'Optional standalone worker adapter; upstream code, model weights and PyTorch runtime are not bundled.'],
      ],
      externalReferences: [{ type: 'vcs', url: 'https://github.com/HVision-NKU/StoryDiffusion' }],
    },
  ]
  return specs.map(describeCustomComponent)
}

export function generateSbom() {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
  const rootRef = `pkg:npm/${encodeURIComponent(pkg.name)}@${pkg.version}`
  const npmComponents = buildNpmComponents(pkg)
  const customComponents = buildCustomComponents()
  const allComponents = [...npmComponents, ...customComponents].sort((a, b) => compareText(a['bom-ref'], b['bom-ref']))

  const metadataProperties = [
    ['dsh:reviewer', REVIEWER],
    ['dsh:review-date', REVIEW_DATE],
    ['dsh:review-scope', 'plugin source tree and npm tarball (dsh-paipiange)'],
    ['dsh:dependency-source', 'pnpm licenses list --prod --json + repository audit'],
    ['dsh:sbom-format', 'CycloneDX 1.5 JSON'],
  ].map(([name, value]) => ({ name, value }))

  const document = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: {
      component: {
        type: 'application',
        'bom-ref': rootRef,
        name: pkg.name,
        version: pkg.version,
        description: pkg.description,
        licenses: [{ license: { id: pkg.license } }],
        purl: rootRef,
        externalReferences: [
          ...(pkg.repository?.url ? [{ type: 'vcs', url: pkg.repository.url }] : []),
          ...(pkg.homepage ? [{ type: 'website', url: pkg.homepage }] : []),
        ],
        properties: metadataProperties,
      },
      tools: {
        components: [
          {
            type: 'application',
            name: 'dsh-paipiange-sbom-generator',
            version: '1.0.0',
          },
        ],
      },
      properties: metadataProperties,
    },
    components: allComponents,
    dependencies: [
      {
        ref: rootRef,
        dependsOn: allComponents.map((component) => component['bom-ref']),
      },
    ],
  }

  const digest = createHash('sha256').update(JSON.stringify(document)).digest('hex')
  const hex = digest.slice(0, 32)
  const variantNibble = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  const serialNumber = `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variantNibble}${hex.slice(17, 20)}-${hex.slice(20, 32)}`

  const finalDocument = {
    bomFormat: document.bomFormat,
    specVersion: document.specVersion,
    serialNumber,
    version: document.version,
    metadata: document.metadata,
    components: document.components,
    dependencies: document.dependencies,
  }
  return {
    text: `${JSON.stringify(finalDocument, null, 2)}\n`,
    stats: {
      npmComponents: npmComponents.length,
      customComponents: customComponents.length,
      totalComponents: allComponents.length,
    },
  }
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) {
  const args = process.argv.slice(2)
  const check = args.includes('--check')
  const outputIndex = args.indexOf('--output')
  const outputPath = outputIndex >= 0 && args[outputIndex + 1] ? resolve(args[outputIndex + 1]) : resolve(ROOT, 'SBOM.json')
  const { text, stats } = generateSbom()
  if (check) {
    if (!existsSync(outputPath)) {
      console.error(`SBOM check failed: ${outputPath} is missing. Run "pnpm sbom".`)
      process.exit(1)
    }
    const current = readFileSync(outputPath, 'utf8')
    if (current !== text) {
      console.error(`SBOM check failed: ${outputPath} is out of date. Run "pnpm sbom" and commit the result.`)
      process.exit(1)
    }
    console.log(`SBOM check passed: ${stats.npmComponents} npm production packages + ${stats.customComponents} audited external/bundled components (${stats.totalComponents} total).`)
  } else {
    writeFileSync(outputPath, text, 'utf8')
    const sha256 = createHash('sha256').update(text).digest('hex')
    console.log(`Wrote ${outputPath} (${stats.npmComponents} npm + ${stats.customComponents} custom = ${stats.totalComponents} components, sha256 ${sha256}).`)
  }
}
