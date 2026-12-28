#!/usr/bin/env node
/**
 * 仓库隐私、密钥与样式隔离门禁脚本（离线、跨平台）。
 *
 * 检查项：
 * 1. Git 已跟踪文件里不含 .env / SQLite 数据库等禁止入库文件；
 * 2. 已跟踪源码与文档里不含疑似真实 API Key、GitHub Token、私钥块或个人绝对路径；
 * 3. src/client 下 CSS 无逃逸 .pa-root 的裸顶层元素选择器。
 *
 * 用法：node scripts/check-privacy.mjs
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { extname, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const FORBIDDEN_TRACKED = [
  /(^|\/)\.env($|\.(?!example$))/i,
  /\.(sqlite|sqlite3|db)$/i,
  /(^|\/)__pycache__\//,
  /\.pyc$/i,
]

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml', '.css', '.html', '.txt', '.sh', '.ps1', '.bat',
])

const SECRET_ALLOWLIST_FILES = new Set([
  'scripts/check-privacy.mjs',
  'docs/openmontage/evidence/T60/verify_t60.mjs',
  'src/host/videoEngine/scripts/self-test.mjs',
])

const SECRET_PATTERNS = [
  { name: 'openai_style_key', regex: /\bsk-[A-Za-z0-9_-]{24,}\b/g },
  { name: 'github_token', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { name: 'private_key_block', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'aws_access_key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
]

const PLACEHOLDER_USERS = new Set([
  'user', 'users', 'username', 'yourname', 'your-name', 'you', 'me', 'alice', 'bob',
  'demo', 'test', 'example', 'runner', 'runneradmin', 'administrator', 'admin', '<user>', '<username>',
])

const PERSONAL_PATH_REGEX = /(?:[A-Za-z]:\\Users\\|\/Users\/|\/home\/)([A-Za-z0-9._-]+)/g

function isTestOrFixture(relPath) {
  return (
    /\.test\.[cm]?[jt]sx?$/.test(relPath) ||
    /\.fixtures\.[cm]?[jt]sx?$/.test(relPath) ||
    relPath.startsWith('tests/') ||
    relPath.startsWith('docs/openmontage/evidence/')
  )
}

function getTrackedFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return out.split('\0').filter(Boolean)
}

const errors = []
const tracked = getTrackedFiles()

for (const rel of tracked) {
  if (FORBIDDEN_TRACKED.some((re) => re.test(rel))) {
    errors.push(`[forbidden-file] ${rel}`)
    continue
  }

  const abs = resolve(ROOT, rel)
  if (!existsSync(abs)) continue
  const ext = extname(rel).toLowerCase()
  if (!TEXT_EXTENSIONS.has(ext)) continue

  const content = readFileSync(abs, 'utf8')

  if (!SECRET_ALLOWLIST_FILES.has(rel) && !isTestOrFixture(rel)) {
    for (const rule of SECRET_PATTERNS) {
      const hits = content.match(rule.regex)
      if (hits && hits.length > 0) {
        errors.push(`[secret:${rule.name}] ${rel} (${hits.length} match)`)
      }
    }

    for (const match of content.matchAll(PERSONAL_PATH_REGEX)) {
      const user = (match[1] ?? '').toLowerCase()
      if (!user || PLACEHOLDER_USERS.has(user) || user.startsWith('your')) continue
      errors.push(`[personal-path] ${rel}: ${match[0]}`)
      break
    }
  }

  if (rel.startsWith('src/client/') && ext === '.css') {
    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim()
      if (!line || line.startsWith('/*') || line.startsWith('*') || line.startsWith('@')) continue
      if (/^(body|html|\*|:root|h[1-6]|button|input|textarea|select|a)\b/.test(line)) {
        errors.push(`[css-scope-leak] ${rel}:${i + 1}: ${line.slice(0, 80)}`)
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`Privacy / hygiene check failed (${errors.length} issue(s)):`)
  for (const err of errors.slice(0, 50)) console.error(`  - ${err}`)
  process.exit(1)
}

console.log(`Privacy / hygiene check passed (${tracked.length} tracked files scanned).`)
