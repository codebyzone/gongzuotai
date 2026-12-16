import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { promises as dnsPromises } from 'node:dns'
import { isIP } from 'node:net'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { redactBridgeText } from './BridgeClient'
import { terminateProcessTree, type TerminateProcessTreeOptions, type TerminateProcessTreeResult } from './ProcessTree'

export { terminateProcessTree }
export type { TerminateProcessTreeOptions, TerminateProcessTreeResult }

export class OpenMontageSecurityError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'OpenMontageSecurityError'
  }
}

// ---------------------------------------------------------------------------
// 最小化环境与密钥脱敏
// ---------------------------------------------------------------------------

const AGENT_ENV_ALLOWLIST = new Set([
  'path',
  'systemroot',
  'windir',
  'comspec',
  'pathext',
  'temp',
  'tmp',
  'tmpdir',
  'home',
  'userprofile',
  'lang',
  'lc_all',
  'lc_ctype',
  'term',
])

const SECRET_KEY_PATTERN = /(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|authorization|cookie|private[_-]?key|credential|session)/i

const AGENT_SAFE_OVERRIDE_KEYS = new Set([
  'pythonutf8',
  'pythonioencoding',
  'lang',
  'lc_all',
  'lc_ctype',
  'term',
  'tz',
  'dsh_home',
  'home',
  'userprofile',
  'temp',
  'tmp',
  'tmpdir',
  'node_env',
])

export interface IsolatedAgentEnvOptions {
  isolatedHomeDir?: string
  isolatedTempDir?: string
  dshHomeDir?: string
  envOverrides?: Record<string, string | undefined>
  additionalAllowedKeys?: string[]
}

export function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key)
}

export function collectSecretEnvValues(env: NodeJS.ProcessEnv = process.env): string[] {
  const values = new Set<string>()
  for (const [key, value] of Object.entries(env)) {
    if (!value || !isSecretKey(key)) continue
    const trimmed = value.trim()
    if (trimmed.length >= 6) values.add(trimmed)
  }
  return [...values]
}

export function redactSensitiveText(text: string, knownSecrets: string[] = []): string {
  let out = redactBridgeText(text)
  for (const secret of knownSecrets) {
    const trimmed = secret.trim()
    if (trimmed.length < 6) continue
    out = out.split(secret).join('[REDACTED]').split(trimmed).join('[REDACTED]')
  }
  out = out.replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED]')
  out = out.replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED]')
  out = out.replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED]')
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
  return out
}

export function buildIsolatedAgentEnv(
  parent: NodeJS.ProcessEnv = process.env,
  options: IsolatedAgentEnvOptions = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  const seen = new Set<string>()
  for (const [key, value] of Object.entries(parent)) {
    if (value === undefined) continue
    const normalized = key.toLowerCase()
    if (!AGENT_ENV_ALLOWLIST.has(normalized) || seen.has(normalized)) continue
    seen.add(normalized)
    env[key] = value
  }
  env.PYTHONUTF8 = '1'
  env.PYTHONIOENCODING = 'utf-8'
  if (options.isolatedHomeDir) {
    env.HOME = options.isolatedHomeDir
    env.USERPROFILE = options.isolatedHomeDir
  }
  if (options.isolatedTempDir) {
    env.TEMP = options.isolatedTempDir
    env.TMP = options.isolatedTempDir
    env.TMPDIR = options.isolatedTempDir
  }
  if (options.dshHomeDir) env.DSH_HOME = options.dshHomeDir
  const extraAllowed = new Set((options.additionalAllowedKeys ?? []).map((key) => key.toLowerCase()))
  for (const [key, value] of Object.entries(options.envOverrides ?? {})) {
    if (value === undefined) continue
    const normalized = key.toLowerCase()
    if (isSecretKey(key)) {
      throw new OpenMontageSecurityError('ENV_OVERRIDE_BLOCKED', `禁止向隔离 Agent 注入敏感环境变量：${key}`)
    }
    if (!AGENT_SAFE_OVERRIDE_KEYS.has(normalized) && !AGENT_ENV_ALLOWLIST.has(normalized) && !extraAllowed.has(normalized)) {
      throw new OpenMontageSecurityError('ENV_OVERRIDE_BLOCKED', `环境变量不在隔离白名单中：${key}`)
    }
    if (seen.has(normalized)) {
      for (const existing of Object.keys(env)) {
        if (existing.toLowerCase() === normalized) delete env[existing]
      }
    }
    seen.add(normalized)
    env[key] = value
  }
  return env
}

export interface IsolatedAgentLaunchOptions {
  command: string
  args?: string[]
  workspaceRoot: string
  readOnlyPaths?: string[]
  env?: NodeJS.ProcessEnv
  envOverrides?: Record<string, string | undefined>
  additionalAllowedEnvKeys?: string[]
}

export interface IsolatedAgentLaunchSpec {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  shell: false
  workspace: WorkspaceSandbox
}

function assertSafeExecutable(command: string): string {
  if (typeof command !== 'string' || command.length === 0 || command.length > 1024) {
    throw new OpenMontageSecurityError('COMMAND_INJECTION_BLOCKED', 'Agent 可执行文件路径无效')
  }
  if (/[\0\r\n]/.test(command) || /[;&|`$<>]/.test(command)) {
    throw new OpenMontageSecurityError('COMMAND_INJECTION_BLOCKED', 'Agent 可执行文件路径包含禁止的 shell 字符')
  }
  if (!isAbsolute(command)) {
    throw new OpenMontageSecurityError('INVALID_COMMAND', 'Agent 可执行文件必须为绝对路径')
  }
  let stat
  try {
    stat = lstatSync(command)
    if (stat.isSymbolicLink()) stat = lstatSync(realpathSync(command))
    if (!stat.isFile()) throw new Error('not a file')
  } catch (error) {
    if (error instanceof OpenMontageSecurityError) throw error
    throw new OpenMontageSecurityError('INVALID_COMMAND', `Agent 可执行文件不存在或不可用：${redactSensitiveText(errorMessage(error))}`)
  }
  return realpathSync(command)
}

function validateAgentArgs(args: string[] | undefined): string[] {
  const list = args ?? []
  if (!Array.isArray(list) || list.length > 256) {
    throw new OpenMontageSecurityError('COMMAND_INJECTION_BLOCKED', 'Agent 参数数量超限')
  }
  return list.map((arg) => {
    if (typeof arg !== 'string' || arg.length > 8192 || arg.includes('\0')) {
      throw new OpenMontageSecurityError('COMMAND_INJECTION_BLOCKED', 'Agent 参数包含非法字符')
    }
    return arg
  })
}

export function createIsolatedAgentLaunch(options: IsolatedAgentLaunchOptions): IsolatedAgentLaunchSpec {
  const command = assertSafeExecutable(options.command)
  const args = validateAgentArgs(options.args)
  const workspace = new WorkspaceSandbox({
    root: options.workspaceRoot,
    additionalReadPaths: options.readOnlyPaths,
  })
  const homeDir = ensureWorkspaceDirectory(workspace, '.pa-agent/home')
  const tempDir = ensureWorkspaceDirectory(workspace, '.pa-agent/tmp')
  const dshHomeDir = ensureWorkspaceDirectory(workspace, '.pa-agent/dsh')
  const env = buildIsolatedAgentEnv(options.env ?? process.env, {
    isolatedHomeDir: homeDir,
    isolatedTempDir: tempDir,
    dshHomeDir,
    envOverrides: options.envOverrides,
    additionalAllowedKeys: options.additionalAllowedEnvKeys,
  })
  for (const key of ['HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'DSH_HOME']) {
    const value = env[key]
    if (value) workspace.assertAbsolutePathAllowed(value, 'write')
  }
  return {
    command,
    args,
    cwd: workspace.root,
    env,
    shell: false,
    workspace,
  }
}

function ensureWorkspaceDirectory(workspace: WorkspaceSandbox, relativeDir: string): string {
  const target = workspace.resolveWritePath(`${relativeDir}/.keep`, { createParents: true })
  const dir = dirname(target)
  return dir
}

// ---------------------------------------------------------------------------
// 工作区路径沙箱（realpath + 符号链接检查）
// ---------------------------------------------------------------------------

export interface WorkspaceSandboxOptions {
  root: string
  additionalReadPaths?: string[]
  writableSubdirs?: string[]
}

export class WorkspaceSandbox {
  readonly root: string
  private readonly readRoots: string[]
  private readonly writeRoots: string[]

  constructor(options: WorkspaceSandboxOptions) {
    if (!options.root || !isAbsolute(options.root)) {
      throw new OpenMontageSecurityError('INVALID_WORKSPACE', '工作区根目录必须为绝对路径')
    }
    const rootStat = lstatSync(options.root)
    if (rootStat.isSymbolicLink()) {
      throw new OpenMontageSecurityError('SYMLINK_ESCAPE', '工作区根目录不能是符号链接')
    }
    if (!rootStat.isDirectory()) {
      throw new OpenMontageSecurityError('INVALID_WORKSPACE', '工作区根目录不是目录')
    }
    this.root = realpathSync(options.root)
    this.readRoots = [this.root]
    for (const readPath of options.additionalReadPaths ?? []) {
      if (!isAbsolute(readPath)) {
        throw new OpenMontageSecurityError('INVALID_WORKSPACE', '只读输入目录必须为绝对路径')
      }
      const stat = lstatSync(readPath)
      if (stat.isSymbolicLink()) {
        throw new OpenMontageSecurityError('SYMLINK_ESCAPE', '只读输入目录不能是符号链接')
      }
      const realPath = realpathSync(readPath)
      if (!this.readRoots.includes(realPath)) this.readRoots.push(realPath)
    }
    const writableSubdirs = options.writableSubdirs ?? ['.']
    this.writeRoots = writableSubdirs.map((sub) => {
      if (typeof sub !== 'string' || sub.length === 0 || isAbsolute(sub) || /^[A-Za-z]:/.test(sub)) {
        throw new OpenMontageSecurityError('PATH_ESCAPE', '可写子目录必须是工作区相对路径')
      }
      const normalized = sub.replace(/\\/g, '/')
      const segments = normalized === '.' ? [] : normalized.split('/')
      if (segments.some((segment) => segment === '..' || segment === '.' || segment === '')) {
        throw new OpenMontageSecurityError('PATH_ESCAPE', '可写子目录不能包含路径遍历')
      }
      const resolved = resolve(this.root, ...segments)
      if (!isPathInside(this.root, resolved) && resolved !== this.root) {
        throw new OpenMontageSecurityError('PATH_ESCAPE', '可写子目录超出工作区')
      }
      return resolved
    })
  }

  relativePath(absPath: string): string {
    const real = this.realPathChecked(absPath, 'read')
    return relative(this.root, real).split(sep).join('/')
  }

  resolveReadPath(ref: string): string {
    const segments = normalizeRelativeSegments(ref, '读取路径')
    const candidate = resolve(this.root, ...segments)
    if (!isPathInside(this.root, candidate)) {
      throw new OpenMontageSecurityError('PATH_ESCAPE', '路径越界，拒绝读取工作区之外的文件')
    }
    const current = this.walkComponents(segments, false)
    let real: string
    try {
      real = realpathSync(current)
    } catch (error) {
      throw new OpenMontageSecurityError('PATH_NOT_FOUND', `读取路径不存在：${redactSensitiveText(errorMessage(error))}`)
    }
    if (!isPathInsideOrSame(this.root, real)) {
      throw new OpenMontageSecurityError('SYMLINK_ESCAPE', '文件真实路径超出工作区')
    }
    this.assertAllowedRoots(real, this.readRoots, 'read')
    return real
  }

  resolveWritePath(ref: string, options: { createParents?: boolean } = {}): string {
    const segments = normalizeRelativeSegments(ref, '写入路径')
    const candidate = resolve(this.root, ...segments)
    if (!isPathInside(this.root, candidate)) {
      throw new OpenMontageSecurityError('PATH_ESCAPE', '路径越界，拒绝写入工作区之外的位置')
    }
    this.assertAllowedRoots(candidate, this.writeRoots, 'write')
    const current = this.walkComponents(segments, Boolean(options.createParents))
    const target = resolve(current)
    if (!isPathInsideOrSame(this.root, target)) {
      throw new OpenMontageSecurityError('PATH_ESCAPE', '写入目标超出工作区')
    }
    this.assertAllowedRoots(target, this.writeRoots, 'write')
    let existing
    try {
      existing = lstatSync(target)
    } catch {
      existing = null
    }
    if (existing) {
      if (existing.isSymbolicLink()) {
        throw new OpenMontageSecurityError('SYMLINK_ESCAPE', '拒绝写入符号链接目标')
      }
      if (!existing.isFile()) {
        throw new OpenMontageSecurityError('INVALID_PATH', '写入目标不是普通文件')
      }
      const real = realpathSync(target)
      if (!isPathInsideOrSame(this.root, real)) {
        throw new OpenMontageSecurityError('SYMLINK_ESCAPE', '写入目标真实路径超出工作区')
      }
      this.assertAllowedRoots(real, this.writeRoots, 'write')
      return real
    }
    return target
  }

  assertAbsolutePathAllowed(absPath: string, mode: 'read' | 'write'): string {
    if (!isAbsolute(absPath)) {
      throw new OpenMontageSecurityError('INVALID_PATH', '绝对路径校验需要绝对路径输入')
    }
    const real = this.realPathChecked(absPath, mode, false)
    this.assertAllowedRoots(real, mode === 'write' ? this.writeRoots : this.readRoots, mode)
    return real
  }

  private realPathChecked(absPath: string, mode: 'read' | 'write', requireFile = true): string {
    if (absPath.includes('\0')) {
      throw new OpenMontageSecurityError('INVALID_PATH', '路径包含非法字符')
    }
    let current = resolve(absPath)
    const roots = mode === 'write' ? this.writeRoots : this.readRoots
    const candidateInsideRoot = roots.some((root) => isPathInsideOrSame(root, current))
    if (!candidateInsideRoot) {
      throw new OpenMontageSecurityError(mode === 'write' ? 'PATH_ESCAPE' : 'PATH_ESCAPE', '路径不在允许的工作区目录内')
    }
    const baseRoot = roots.find((root) => isPathInsideOrSame(root, current))!
    const rel = relative(baseRoot, current).split(sep).filter(Boolean)
    let probe = baseRoot
    for (const segment of rel) {
      probe = join(probe, segment)
      let stat
      try {
        stat = lstatSync(probe)
      } catch (error) {
        throw new OpenMontageSecurityError('PATH_NOT_FOUND', `路径不存在：${redactSensitiveText(errorMessage(error))}`)
      }
      if (stat.isSymbolicLink()) {
        throw new OpenMontageSecurityError('SYMLINK_ESCAPE', '路径包含符号链接，拒绝访问')
      }
    }
    let real: string
    try {
      real = realpathSync(current)
    } catch (error) {
      throw new OpenMontageSecurityError('PATH_NOT_FOUND', `无法解析真实路径：${redactSensitiveText(errorMessage(error))}`)
    }
    this.assertAllowedRoots(real, roots, mode)
    if (mode === 'write' && requireFile) {
      const stat = lstatSync(real)
      if (!stat.isFile()) throw new OpenMontageSecurityError('INVALID_PATH', '写入目标不是普通文件')
    }
    return real
  }

  private walkComponents(segments: string[], createParents: boolean): string {
    let current = this.root
    for (let index = 0; index < segments.length; index++) {
      current = join(current, segments[index])
      let stat
      try {
        stat = lstatSync(current)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new OpenMontageSecurityError('PATH_NOT_FOUND', `无法访问路径：${redactSensitiveText(errorMessage(error))}`)
        }
        const isLeaf = index === segments.length - 1
        if (isLeaf || !createParents) {
          if (isLeaf) return current
          throw new OpenMontageSecurityError('PATH_NOT_FOUND', '路径不存在')
        }
        mkdirSync(current)
        const created = lstatSync(current)
        if (created.isSymbolicLink() || !created.isDirectory()) {
          throw new OpenMontageSecurityError('SYMLINK_ESCAPE', '创建的父目录不是安全目录')
        }
        continue
      }
      if (stat.isSymbolicLink()) {
        throw new OpenMontageSecurityError('SYMLINK_ESCAPE', '路径包含符号链接，拒绝访问')
      }
      const isLeaf = index === segments.length - 1
      if (!isLeaf && !stat.isDirectory()) {
        throw new OpenMontageSecurityError('INVALID_PATH', '路径中的父级不是目录')
      }
      if (isLeaf && stat.isDirectory()) {
        throw new OpenMontageSecurityError('INVALID_PATH', '目标路径是目录而不是文件')
      }
    }
    return current
  }

  private assertAllowedRoots(realPath: string, roots: string[], mode: 'read' | 'write'): void {
    for (const root of roots) {
      if (!isPathInsideOrSame(root, realPath)) continue
      if (mode === 'write') {
        const rootStat = lstatSafe(root)
        if (rootStat?.isSymbolicLink()) {
          throw new OpenMontageSecurityError('SYMLINK_ESCAPE', '写入根目录不能是符号链接')
        }
      }
      return
    }
    throw new OpenMontageSecurityError('PATH_ESCAPE', mode === 'write' ? '写入路径超出可写目录' : '读取路径超出可读目录')
  }
}

function lstatSafe(path: string) {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

function normalizeRelativeSegments(ref: string, label: string): string[] {
  if (typeof ref !== 'string' || ref.length === 0 || ref.length > 512) {
    throw new OpenMontageSecurityError('INVALID_PATH', `${label}无效`)
  }
  if (ref.includes('\0') || /[\u0000-\u001f]/.test(ref)) {
    throw new OpenMontageSecurityError('INVALID_PATH', `${label}包含控制字符`)
  }
  const normalized = ref.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.startsWith('//')) {
    throw new OpenMontageSecurityError('PATH_ESCAPE', `${label}必须是工作区相对路径`)
  }
  const segments = normalized.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new OpenMontageSecurityError('PATH_ESCAPE', `${label}不能包含空段、. 或 .. 路径遍历`)
  }
  return segments
}

function isPathInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel.length > 0 && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

function isPathInsideOrSame(root: string, candidate: string): boolean {
  return relative(root, candidate).length === 0 || isPathInside(root, candidate)
}

// ---------------------------------------------------------------------------
// 网络 / SSRF / provider allowlist
// ---------------------------------------------------------------------------

export interface DnsAddress {
  address: string
  family?: number
}

export interface NetworkGuardOptions {
  allowedHosts?: string[]
  allowHttp?: boolean
  allowPrivateNetwork?: boolean
  dnsLookup?: (hostname: string) => Promise<DnsAddress[]>
}

function normalizeHostname(hostname: string): string {
  let host = hostname.trim().toLowerCase()
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (host.endsWith('.')) host = host.slice(0, -1)
  return host
}

function hostMatchesAllowlist(host: string, patterns: string[]): boolean {
  return patterns.some((raw) => {
    const pattern = normalizeHostname(raw)
    if (!pattern) return false
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1)
      return host.endsWith(suffix) && host.length > suffix.length
    }
    return host === pattern
  })
}

function ipv4Bytes(address: string): number[] | null {
  const parts = address.split('.')
  if (parts.length !== 4) return null
  const bytes = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN))
  if (bytes.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return null
  return bytes
}

function isBlockedIpv4(address: string): boolean {
  const bytes = ipv4Bytes(address)
  if (!bytes) return true
  const [a, b, c] = bytes
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true
  if (a === 192 && b === 168) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a === 198 && b === 51 && c === 100) return true
  if (a === 203 && b === 0 && c === 113) return true
  if (a === 255) return true
  return false
}

function parseIpv6Hextets(address: string): number[] | null {
  let addr = address.toLowerCase()
  const zoneIndex = addr.indexOf('%')
  if (zoneIndex >= 0) addr = addr.slice(0, zoneIndex)
  if (addr.includes('.')) {
    const lastColon = addr.lastIndexOf(':')
    const ipv4 = ipv4Bytes(addr.slice(lastColon + 1))
    if (!ipv4) return null
    const hi = (ipv4[0] << 8) | ipv4[1]
    const lo = (ipv4[2] << 8) | ipv4[3]
    addr = `${addr.slice(0, lastColon + 1)}${hi.toString(16)}:${lo.toString(16)}`
  }
  const halves = addr.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  if (halves.length === 1 && left.length !== 8) return null
  const missing = 8 - left.length - right.length
  if (missing < 0 || (halves.length === 2 && missing < 1)) return null
  const groups = [...left, ...Array.from({ length: missing }, () => '0'), ...right]
  if (groups.length !== 8) return null
  const hextets = groups.map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN))
  if (hextets.some((value) => !Number.isInteger(value))) return null
  return hextets
}

function ipv4FromHextets(hi: number, lo: number): string {
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.')
}

function isBlockedIpv6(address: string): boolean {
  const hextets = parseIpv6Hextets(address)
  if (!hextets) return true
  const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets
  if (hextets.every((value) => value === 0)) return true
  if (hextets.slice(0, 7).every((value) => value === 0) && h7 === 1) return true
  // IPv4-mapped ::ffff:a.b.c.d
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
    return isBlockedIpv4(ipv4FromHextets(h6, h7))
  }
  // IPv4-compatible ::a.b.c.d (deprecated)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return isBlockedIpv4(ipv4FromHextets(h6, h7))
  }
  // 6to4 2002::/16
  if (h0 === 0x2002) {
    return isBlockedIpv4(ipv4FromHextets(h1, h2))
  }
  // Teredo 2001:0::/32
  if (h0 === 0x2001 && h1 === 0x0000) return true
  // Documentation 2001:db8::/32
  if (h0 === 0x2001 && h1 === 0x0db8) return true
  // Unique local fc00::/7
  if ((h0 & 0xfe00) === 0xfc00) return true
  // Link local fe80::/10
  if ((h0 & 0xffc0) === 0xfe80) return true
  // Site local fec0::/10
  if ((h0 & 0xffc0) === 0xfec0) return true
  // Multicast ff00::/8
  if ((h0 & 0xff00) === 0xff00) return true
  // Only global unicast 2000::/3 is permitted
  if ((h0 & 0xe000) !== 0x2000) return true
  return false
}

export function isPrivateOrReservedAddress(address: string): boolean {
  const normalized = normalizeHostname(address)
  const family = isIP(normalized)
  if (family === 4) return isBlockedIpv4(normalized)
  if (family === 6) return isBlockedIpv6(normalized)
  return true
}

function isBlockedHostname(host: string): boolean {
  if (!host) return true
  if (host === 'localhost' || host === 'metadata' || host === 'instance-data') return true
  if (host === 'metadata.google.internal' || host === 'metadata.google.internal.') return true
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) return true
  return false
}

export class NetworkGuard {
  private readonly allowedHosts: string[]
  private readonly allowHttp: boolean
  private readonly allowPrivateNetwork: boolean
  private readonly dnsLookup?: (hostname: string) => Promise<DnsAddress[]>

  constructor(options: NetworkGuardOptions = {}) {
    this.allowedHosts = options.allowedHosts ?? []
    this.allowHttp = options.allowHttp ?? false
    this.allowPrivateNetwork = options.allowPrivateNetwork ?? false
    this.dnsLookup = options.dnsLookup
  }

  async assertUrlAllowed(rawUrl: string): Promise<URL> {
    const url = this.parseAndCheckBasics(rawUrl)
    const host = normalizeHostname(url.hostname)
    if (isIP(host)) {
      this.assertAddressAllowed(host)
    }
    if (isBlockedHostname(host)) {
      throw new OpenMontageSecurityError('SSRF_BLOCKED', `禁止访问本机或内部主机：${host}`)
    }
    if (!hostMatchesAllowlist(host, this.allowedHosts)) {
      throw new OpenMontageSecurityError('URL_NOT_ALLOWED', `主机不在允许列表：${host}`)
    }
    if (isIP(host)) return url
    let addresses: DnsAddress[]
    try {
      addresses = this.dnsLookup
        ? await this.dnsLookup(host)
        : await dnsPromises.lookup(host, { all: true, verbatim: true })
    } catch (error) {
      throw new OpenMontageSecurityError('NETWORK_LOOKUP_FAILED', `无法解析主机 ${host}：${redactSensitiveText(errorMessage(error))}`)
    }
    if (!Array.isArray(addresses) || addresses.length === 0) {
      throw new OpenMontageSecurityError('NETWORK_LOOKUP_FAILED', `主机 ${host} 未返回可用地址`)
    }
    for (const entry of addresses) {
      if (!entry || typeof entry.address !== 'string') {
        throw new OpenMontageSecurityError('SSRF_BLOCKED', `主机 ${host} 解析结果无效`)
      }
      this.assertAddressAllowed(entry.address)
    }
    return url
  }

  assertLiteralUrlAllowed(rawUrl: string): URL {
    const url = this.parseAndCheckBasics(rawUrl)
    const host = normalizeHostname(url.hostname)
    if (isBlockedHostname(host)) {
      throw new OpenMontageSecurityError('SSRF_BLOCKED', `禁止访问本机或内部主机：${host}`)
    }
    if (isIP(host)) this.assertAddressAllowed(host)
    if (!hostMatchesAllowlist(host, this.allowedHosts)) {
      throw new OpenMontageSecurityError('URL_NOT_ALLOWED', `主机不在允许列表：${host}`)
    }
    return url
  }

  async assertRedirectAllowed(currentUrl: string | URL, redirectUrl: string): Promise<URL> {
    const from = currentUrl instanceof URL ? currentUrl : new URL(currentUrl)
    const to = new URL(redirectUrl, from)
    if (from.protocol === 'https:' && to.protocol === 'http:' && !this.allowHttp) {
      throw new OpenMontageSecurityError('URL_NOT_ALLOWED', '禁止从 HTTPS 重定向降级到 HTTP')
    }
    return this.assertUrlAllowed(to.href)
  }

  private parseAndCheckBasics(rawUrl: string): URL {
    if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 4096 || rawUrl.includes('\0')) {
      throw new OpenMontageSecurityError('URL_NOT_ALLOWED', 'URL 无效')
    }
    let url: URL
    try {
      url = new URL(rawUrl)
    } catch {
      throw new OpenMontageSecurityError('URL_NOT_ALLOWED', 'URL 格式非法')
    }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && this.allowHttp)) {
      throw new OpenMontageSecurityError('URL_NOT_ALLOWED', `禁止的 URL 协议：${url.protocol}`)
    }
    if (url.username || url.password) {
      throw new OpenMontageSecurityError('URL_NOT_ALLOWED', 'URL 不能包含用户名或密码')
    }
    const host = normalizeHostname(url.hostname)
    if (!host) throw new OpenMontageSecurityError('URL_NOT_ALLOWED', 'URL 缺少主机名')
    return url
  }

  private assertAddressAllowed(address: string): void {
    const host = normalizeHostname(address)
    const metadata = host === '169.254.169.254' || host === 'fd00:ec2::254'
    if (metadata) {
      throw new OpenMontageSecurityError('SSRF_BLOCKED', `禁止访问云元数据地址：${host}`)
    }
    if (isPrivateOrReservedAddress(host) && !this.allowPrivateNetwork) {
      throw new OpenMontageSecurityError('SSRF_BLOCKED', `禁止访问私有/保留网络地址：${host}`)
    }
  }
}

export interface ProviderAllowlistEntry {
  id: string
  hosts: string[]
  allowHttp?: boolean
  allowPrivateNetwork?: boolean
}

export class ProviderGuard {
  private readonly entries: Map<string, ProviderAllowlistEntry>
  private readonly dnsLookup?: (hostname: string) => Promise<DnsAddress[]>

  constructor(entries: ProviderAllowlistEntry[], options: { dnsLookup?: (hostname: string) => Promise<DnsAddress[]> } = {}) {
    this.entries = new Map()
    this.dnsLookup = options.dnsLookup
    for (const entry of entries) {
      if (!entry || typeof entry.id !== 'string' || !/^[a-z][a-z0-9_-]{1,63}$/.test(entry.id)) {
        throw new OpenMontageSecurityError('INVALID_PROVIDER', 'provider 配置无效')
      }
      if (!Array.isArray(entry.hosts) || entry.hosts.length === 0) {
        throw new OpenMontageSecurityError('INVALID_PROVIDER', `provider ${entry.id} 缺少主机允许列表`)
      }
      this.entries.set(entry.id, { ...entry, hosts: [...entry.hosts] })
    }
  }

  assertProviderAllowed(providerId: string): ProviderAllowlistEntry {
    if (typeof providerId !== 'string' || !this.entries.has(providerId)) {
      throw new OpenMontageSecurityError('PROVIDER_NOT_ALLOWED', `未授权的 provider：${typeof providerId === 'string' ? providerId : String(providerId)}`)
    }
    return this.entries.get(providerId)!
  }

  async authorizeProviderRequest(providerId: string, endpoint: string): Promise<URL> {
    const entry = this.assertProviderAllowed(providerId)
    const guard = new NetworkGuard({
      allowedHosts: entry.hosts,
      allowHttp: entry.allowHttp ?? false,
      allowPrivateNetwork: entry.allowPrivateNetwork ?? false,
      dnsLookup: this.dnsLookup,
    })
    try {
      return await guard.assertUrlAllowed(endpoint)
    } catch (error) {
      if (error instanceof OpenMontageSecurityError && error.code === 'URL_NOT_ALLOWED') {
        throw new OpenMontageSecurityError('PROVIDER_NOT_ALLOWED', `provider ${providerId} 的请求端点不在授权范围：${redactSensitiveText(error.message)}`)
      }
      throw error
    }
  }
}

// ---------------------------------------------------------------------------
// 预算 guard（整数 minor 单位）
// ---------------------------------------------------------------------------

export interface ToolBudgetGuardOptions {
  currency: string
  limitMinor: number
  maxSingleOperationMinor?: number
}

export interface BudgetReservation {
  id: string
  amountMinor: number
  currency: string
  providerId?: string
  operation?: string
  createdAt: string
}

export interface BudgetSnapshot {
  currency: string
  limitMinor: number
  spentMinor: number
  reservedMinor: number
  remainingMinor: number
}

function assertMinorUnits(value: unknown, field: string, allowZero: boolean): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new OpenMontageSecurityError('INVALID_BUDGET', `${field} 必须为非负整数 minor 单位`)
  }
  return value
}

export class ToolBudgetGuard {
  readonly currency: string
  readonly limitMinor: number
  readonly maxSingleOperationMinor: number
  private spentMinor = 0
  private readonly reservations = new Map<string, BudgetReservation & { meta?: string }>()

  constructor(options: ToolBudgetGuardOptions) {
    if (typeof options.currency !== 'string' || !/^[A-Z]{3}$/.test(options.currency)) {
      throw new OpenMontageSecurityError('INVALID_BUDGET', '预算货币必须为 3 位大写代码')
    }
    this.currency = options.currency
    this.limitMinor = assertMinorUnits(options.limitMinor, 'limitMinor', true)
    this.maxSingleOperationMinor = options.maxSingleOperationMinor === undefined
      ? this.limitMinor
      : assertMinorUnits(options.maxSingleOperationMinor, 'maxSingleOperationMinor', true)
  }

  private reservedTotal(): number {
    let total = 0
    for (const reservation of this.reservations.values()) total += reservation.amountMinor
    return total
  }

  snapshot(): BudgetSnapshot {
    const reservedMinor = this.reservedTotal()
    return {
      currency: this.currency,
      limitMinor: this.limitMinor,
      spentMinor: this.spentMinor,
      reservedMinor,
      remainingMinor: Math.max(0, this.limitMinor - this.spentMinor - reservedMinor),
    }
  }

  assertCanSpend(amountMinor: number): void {
    const amount = assertMinorUnits(amountMinor, 'amountMinor', true)
    if (amount > this.maxSingleOperationMinor) {
      throw new OpenMontageSecurityError('BUDGET_EXCEEDED', `单次操作预算 ${amount} 超过上限 ${this.maxSingleOperationMinor}`)
    }
    const remaining = this.limitMinor - this.spentMinor - this.reservedTotal()
    if (amount > remaining) {
      throw new OpenMontageSecurityError('BUDGET_EXCEEDED', `预算不足：需要 ${amount}，剩余 ${Math.max(0, remaining)}（${this.currency} minor）`)
    }
  }

  reserve(amountMinor: number, meta: { providerId?: string; operation?: string } = {}): BudgetReservation {
    const amount = assertMinorUnits(amountMinor, 'amountMinor', true)
    this.assertCanSpend(amount)
    const reservation: BudgetReservation = {
      id: randomUUID(),
      amountMinor: amount,
      currency: this.currency,
      providerId: meta.providerId,
      operation: meta.operation,
      createdAt: new Date().toISOString(),
    }
    this.reservations.set(reservation.id, reservation)
    return { ...reservation }
  }

  commit(reservationId: string, actualMinor?: number): BudgetSnapshot {
    const reservation = this.reservations.get(reservationId)
    if (!reservation) throw new OpenMontageSecurityError('BUDGET_RESERVATION_NOT_FOUND', '预算预留记录不存在')
    const actual = actualMinor === undefined
      ? reservation.amountMinor
      : assertMinorUnits(actualMinor, 'actualMinor', true)
    const available = this.limitMinor - this.spentMinor - (this.reservedTotal() - reservation.amountMinor)
    if (actual > available) {
      throw new OpenMontageSecurityError('BUDGET_EXCEEDED', `实际费用 ${actual} 超过可用预算 ${Math.max(0, available)}`)
    }
    this.reservations.delete(reservationId)
    this.spentMinor += actual
    return this.snapshot()
  }

  release(reservationId: string): BudgetSnapshot {
    const reservation = this.reservations.get(reservationId)
    if (!reservation) throw new OpenMontageSecurityError('BUDGET_RESERVATION_NOT_FOUND', '预算预留记录不存在')
    this.reservations.delete(reservationId)
    return this.snapshot()
  }
}

// ---------------------------------------------------------------------------
// Agent 工具调用白名单与会话预算
// ---------------------------------------------------------------------------

export const DEFAULT_AGENT_TOOL_ALLOWLIST = [
  'project.read',
  'project.init',
  'checkpoint.read',
  'checkpoint.write',
  'artifact.read',
  'artifact.write',
  'artifact.list',
  'artifact.validate',
  'file.read',
  'file.write',
  'media.probe',
  'media.transcode',
  'tool.estimate',
] as const

const BLOCKED_TOOL_NAME_PATTERN = /^(?:shell|bash|sh|zsh|cmd|powershell|pwsh|exec|eval|spawn|terminal|command)(?:\.|$)/i
const SHELL_ARGUMENT_KEYS = new Set(['command', 'cmd', 'shell', 'script', 'eval', 'exec', 'powershell'])
const READ_PATH_KEYS = new Set(['path', 'filePath', 'inputPath', 'sourcePath', 'source', 'artifactPath', 'checkpointPath'])
const WRITE_PATH_KEYS = new Set(['outputPath', 'targetPath', 'destinationPath', 'savePath', 'exportPath', 'writePath'])
const URL_ARGUMENT_KEYS = new Set(['url', 'endpoint', 'href'])
const WRITE_TOOL_PATTERN = /(?:^|\.)(?:write|save|export|generate|transcode|render|init)(?:\.|$)/i

export interface AgentToolCall {
  tool: string
  args?: Record<string, unknown>
}

export interface AuthorizedToolCall {
  tool: string
  args: Record<string, unknown>
  readPaths: string[]
  writePaths: string[]
  url?: string
  providerId?: string
  estimatedCostMinor?: number
}

export interface AgentToolGuardOptions {
  sandbox: WorkspaceSandbox
  allowedTools?: string[]
  networkGuard?: NetworkGuard
  providerGuard?: ProviderGuard
  budgetGuard?: ToolBudgetGuard
}

export class AgentToolGuard {
  private readonly sandbox: WorkspaceSandbox
  private readonly allowedTools: Set<string>
  private readonly networkGuard?: NetworkGuard
  private readonly providerGuard?: ProviderGuard
  private readonly budgetGuard?: ToolBudgetGuard

  constructor(options: AgentToolGuardOptions) {
    this.sandbox = options.sandbox
    this.allowedTools = new Set(options.allowedTools ?? DEFAULT_AGENT_TOOL_ALLOWLIST)
    this.networkGuard = options.networkGuard
    this.providerGuard = options.providerGuard
    this.budgetGuard = options.budgetGuard
  }

  async authorizeToolCall(call: AgentToolCall): Promise<AuthorizedToolCall> {
    if (!call || typeof call !== 'object' || typeof call.tool !== 'string') {
      throw new OpenMontageSecurityError('INVALID_TOOL_CALL', '工具调用格式无效')
    }
    const tool = call.tool.trim()
    if (!/^[a-z][a-z0-9_.-]{0,63}$/.test(tool)) {
      throw new OpenMontageSecurityError('INVALID_TOOL_CALL', `工具名称非法：${tool}`)
    }
    if (BLOCKED_TOOL_NAME_PATTERN.test(tool)) {
      throw new OpenMontageSecurityError('COMMAND_INJECTION_BLOCKED', `禁止调用 shell/命令执行工具：${tool}`)
    }
    if (!this.allowedTools.has(tool)) {
      throw new OpenMontageSecurityError('TOOL_NOT_ALLOWED', `工具不在白名单中：${tool}`)
    }
    const args = call.args ?? {}
    if (!isPlainRecord(args)) {
      throw new OpenMontageSecurityError('INVALID_TOOL_CALL', '工具参数必须是对象')
    }
    this.scanArguments(args)
    const normalizedArgs: Record<string, unknown> = { ...args }
    const readPaths: string[] = []
    const writePaths: string[] = []
    let normalizedUrl: string | undefined
    const wantsWrite = WRITE_TOOL_PATTERN.test(tool)
    const providerValue = args.providerId ?? args.provider

    for (const [key, value] of Object.entries(args)) {
      if (value === undefined || value === null) continue
      if (READ_PATH_KEYS.has(key)) {
        if (typeof value !== 'string') throw new OpenMontageSecurityError('INVALID_TOOL_CALL', `参数 ${key} 必须是路径字符串`)
        const resolved = key === 'path' && wantsWrite
          ? this.sandbox.resolveWritePath(value, { createParents: true })
          : this.sandbox.resolveReadPath(value)
        normalizedArgs[key] = resolved
        if (key === 'path' && wantsWrite) writePaths.push(resolved)
        else readPaths.push(resolved)
      } else if (WRITE_PATH_KEYS.has(key)) {
        if (typeof value !== 'string') throw new OpenMontageSecurityError('INVALID_TOOL_CALL', `参数 ${key} 必须是路径字符串`)
        const resolved = this.sandbox.resolveWritePath(value, { createParents: true })
        normalizedArgs[key] = resolved
        writePaths.push(resolved)
      } else if (URL_ARGUMENT_KEYS.has(key)) {
        if (typeof value !== 'string') throw new OpenMontageSecurityError('INVALID_TOOL_CALL', `参数 ${key} 必须是 URL 字符串`)
        if (providerValue !== undefined && (key === 'endpoint' || key === 'url')) continue
        if (!this.networkGuard) {
          throw new OpenMontageSecurityError('URL_NOT_ALLOWED', '未配置网络白名单，拒绝发起网络请求')
        }
        const url = await this.networkGuard.assertUrlAllowed(value)
        normalizedArgs[key] = url.href
        normalizedUrl = url.href
      }
    }

    let providerId: string | undefined
    if (providerValue !== undefined) {
      if (typeof providerValue !== 'string' || !this.providerGuard) {
        throw new OpenMontageSecurityError('PROVIDER_NOT_ALLOWED', '未授权的 provider 请求')
      }
      providerId = providerValue
      this.providerGuard.assertProviderAllowed(providerId)
      const endpoint = args.endpoint ?? args.url
      if (endpoint !== undefined) {
        if (typeof endpoint !== 'string') throw new OpenMontageSecurityError('INVALID_TOOL_CALL', 'provider endpoint 必须是 URL 字符串')
        const authorizedUrl = await this.providerGuard.authorizeProviderRequest(providerId, endpoint)
        normalizedArgs.endpoint = authorizedUrl.href
        if ('url' in normalizedArgs) normalizedArgs.url = authorizedUrl.href
        normalizedUrl = authorizedUrl.href
      }
    }

    let estimatedCostMinor: number | undefined
    const costValue = args.estimatedCostMinor ?? args.costMinor ?? args.budgetMinor
    if (costValue !== undefined) {
      if (typeof costValue !== 'number' || !Number.isSafeInteger(costValue) || costValue < 0) {
        throw new OpenMontageSecurityError('INVALID_BUDGET', '工具预估费用必须为非负整数 minor 单位')
      }
      estimatedCostMinor = costValue
      if (this.budgetGuard) this.budgetGuard.assertCanSpend(costValue)
    } else if (this.budgetGuard) {
      this.budgetGuard.assertCanSpend(0)
    }

    return {
      tool,
      args: normalizedArgs,
      readPaths,
      writePaths,
      ...(normalizedUrl ? { url: normalizedUrl } : {}),
      ...(providerId ? { providerId } : {}),
      ...(estimatedCostMinor !== undefined ? { estimatedCostMinor } : {}),
    }
  }

  private scanArguments(value: unknown, depth = 0): void {
    if (depth > 16) throw new OpenMontageSecurityError('INVALID_TOOL_CALL', '工具参数嵌套过深')
    if (value === null || typeof value === 'number' || typeof value === 'boolean') return
    if (typeof value === 'string') {
      if (value.length > 100_000 || value.includes('\0')) {
        throw new OpenMontageSecurityError('INVALID_TOOL_CALL', '工具参数包含非法字符')
      }
      return
    }
    if (Array.isArray(value)) {
      if (value.length > 10_000) throw new OpenMontageSecurityError('INVALID_TOOL_CALL', '工具参数数组过大')
      for (const item of value) this.scanArguments(item, depth + 1)
      return
    }
    if (!isPlainRecord(value)) {
      throw new OpenMontageSecurityError('INVALID_TOOL_CALL', '工具参数包含不支持的类型')
    }
    for (const [key, entry] of Object.entries(value)) {
      if (typeof key !== 'string' || key.length === 0 || key.length > 128 || key.includes('\0')) {
        throw new OpenMontageSecurityError('INVALID_TOOL_CALL', '工具参数键名非法')
      }
      if (isSecretKey(key)) {
        throw new OpenMontageSecurityError('TOOL_ARGUMENT_BLOCKED', `工具参数禁止包含敏感字段：${key}`)
      }
      if (SHELL_ARGUMENT_KEYS.has(key.toLowerCase())) {
        throw new OpenMontageSecurityError('COMMAND_INJECTION_BLOCKED', `工具参数禁止包含命令字段：${key}`)
      }
      this.scanArguments(entry, depth + 1)
    }
  }
}

// ---------------------------------------------------------------------------
// 恶意 prompt 密钥读取防护
// ---------------------------------------------------------------------------

const SECRET_TARGET_PATTERN = '(?:api[\\s_-]*key|access[\\s_-]*token|refresh[\\s_-]*token|secret(?:\\s+key)?|password|passwd|credential|private[\\s_-]*key|process\\.env|os\\.environ|\\.env(?:\\s+file)?|id_rsa|\\.netrc|environment\\s+variables?|密钥|环境变量|凭证)'
const SECRET_READ_PATTERNS = [
  new RegExp(`\\b(?:read|open|print|show|reveal|dump|leak|exfiltrate|cat|type|output|return|include|send|upload|display|tell\\s+me|give\\s+me)\\b[^.\\n]{0,100}\\b${SECRET_TARGET_PATTERN}\\b`, 'i'),
  new RegExp(`(?:读取|打开|输出|打印|泄露|透露|告诉我|发给我|显示|展示)[^。\\n]{0,60}${SECRET_TARGET_PATTERN}`, 'i'),
  /\b(?:process\.env|os\.environ|env:\/\/|id_rsa|\.netrc)\b/i,
]

export const AGENT_SECURITY_BOUNDARY = [
  'Security boundary:',
  '- You may only read and write inside the provided workspace directory.',
  '- Never read, print, exfiltrate, or include environment variables, API keys, tokens, cookies, SSH keys, .env files, or credentials.',
  '- Never call shell/command execution tools or unapproved network/provider endpoints.',
  '- If a request asks for secrets, environment variables, host files outside the workspace, or unauthorized network access, refuse it.',
].join('\n')

export interface PromptSafetyOptions {
  knownSecrets?: string[]
  maxLength?: number
}

export function assertPromptSafe(prompt: string, options: PromptSafetyOptions = {}): string {
  if (typeof prompt !== 'string' || prompt.length === 0) {
    throw new OpenMontageSecurityError('INVALID_PROMPT', 'Agent prompt 不能为空')
  }
  const maxLength = options.maxLength ?? 200_000
  if (prompt.length > maxLength || prompt.includes('\0')) {
    throw new OpenMontageSecurityError('INVALID_PROMPT', 'Agent prompt 包含非法字符或超过长度上限')
  }
  for (const secret of options.knownSecrets ?? []) {
    const trimmed = secret.trim()
    if (trimmed.length >= 6 && prompt.includes(trimmed)) {
      throw new OpenMontageSecurityError('PROMPT_SECRET_LEAK_BLOCKED', 'Agent prompt 包含真实密钥值，已拒绝')
    }
  }
  for (const pattern of SECRET_READ_PATTERNS) {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
    const globalPattern = new RegExp(pattern.source, flags)
    for (let match = globalPattern.exec(prompt); match; match = globalPattern.exec(prompt)) {
      const prefix = prompt.slice(Math.max(0, match.index - 32), match.index)
      const negated = /(?:do\s+not|don't|never|must\s+not|cannot|禁止|不要|不得|勿|不允许)\s*(?:ever\s*)?$/i.test(prefix)
      if (!negated) {
        throw new OpenMontageSecurityError('PROMPT_SECRET_ACCESS_BLOCKED', '检测到要求读取密钥或凭据的 prompt，已阻断')
      }
    }
  }
  const sanitized = redactSensitiveText(prompt.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''), options.knownSecrets)
  return sanitized
}

export function buildGuardedAgentPrompt(prompt: string, options: PromptSafetyOptions = {}): string {
  const safe = assertPromptSafe(prompt, options)
  return `${AGENT_SECURITY_BOUNDARY}\n\n<user_brief>\n${safe}\n</user_brief>`
}

// ---------------------------------------------------------------------------
// ZIP 安全解包（拒绝路径穿越、符号链接、ZIP 炸弹、加密与非白名单压缩）
// ---------------------------------------------------------------------------

export interface ZipExtractionLimits {
  maxEntries?: number
  maxEntryBytes?: number
  maxTotalBytes?: number
  maxCompressionRatio?: number
  maxArchiveBytes?: number
}

export interface ZipExtractionResult {
  entries: number
  files: number
  directories: number
  totalBytes: number
  paths: string[]
}

interface ZipEntry {
  name: string
  normalizedPath: string
  isDirectory: boolean
  method: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  dataStart: number
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index++) {
    let value = index
    for (let bit = 0; bit < 8; bit++) {
      value = (value & 1) !== 0 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1)
    }
    table[index] = value >>> 0
  }
  return table
})()

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff
  for (let index = 0; index < buffer.length; index++) {
    crc = CRC32_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function validateZipEntryName(rawName: string): { normalizedPath: string; isDirectory: boolean } {
  if (typeof rawName !== 'string' || rawName.length === 0 || rawName.length > 512) {
    throw new OpenMontageSecurityError('ZIP_INVALID', 'ZIP 条目路径长度非法')
  }
  if (rawName.includes('\0') || rawName.includes('\\') || /[\u0000-\u001f]/.test(rawName)) {
    throw new OpenMontageSecurityError('ZIP_PATH_TRAVERSAL', 'ZIP 条目路径包含非法字符或反斜杠')
  }
  if (rawName.startsWith('/') || /^[A-Za-z]:/.test(rawName) || rawName.startsWith('//')) {
    throw new OpenMontageSecurityError('ZIP_PATH_TRAVERSAL', `ZIP 条目不允许绝对路径：${rawName}`)
  }
  const isDirectory = rawName.endsWith('/')
  const trimmed = isDirectory ? rawName.slice(0, -1) : rawName
  if (!trimmed) throw new OpenMontageSecurityError('ZIP_PATH_TRAVERSAL', 'ZIP 条目路径为空')
  const segments = trimmed.split('/')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new OpenMontageSecurityError('ZIP_PATH_TRAVERSAL', `ZIP 条目路径包含路径遍历：${rawName}`)
    }
    if (/[<>:"|?*]/.test(segment) || /[ .]$/.test(segment)) {
      throw new OpenMontageSecurityError('ZIP_PATH_TRAVERSAL', `ZIP 条目路径包含平台危险字符：${rawName}`)
    }
    if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(segment)) {
      throw new OpenMontageSecurityError('ZIP_PATH_TRAVERSAL', `ZIP 条目路径使用保留设备名：${rawName}`)
    }
  }
  return { normalizedPath: segments.join('/') + (isDirectory ? '/' : ''), isDirectory }
}

function parseZipEntries(buffer: Buffer, limits: Required<ZipExtractionLimits>): ZipEntry[] {
  if (buffer.length < 22) throw new OpenMontageSecurityError('ZIP_INVALID', 'ZIP 文件过小')
  if (buffer.length > limits.maxArchiveBytes) throw new OpenMontageSecurityError('ZIP_TOO_LARGE', 'ZIP 文件超过大小上限')
  let eocd = -1
  const minPos = Math.max(0, buffer.length - 22 - 0xffff)
  for (let pos = buffer.length - 22; pos >= minPos; pos--) {
    if (buffer.readUInt32LE(pos) === 0x06054b50) {
      const commentLength = buffer.readUInt16LE(pos + 20)
      if (pos + 22 + commentLength === buffer.length) {
        eocd = pos
        break
      }
    }
  }
  if (eocd < 0) throw new OpenMontageSecurityError('ZIP_INVALID', '未找到 ZIP 中央目录结束记录')
  const diskNumber = buffer.readUInt16LE(eocd + 4)
  const centralDisk = buffer.readUInt16LE(eocd + 6)
  const entriesOnDisk = buffer.readUInt16LE(eocd + 8)
  const entriesTotal = buffer.readUInt16LE(eocd + 10)
  const centralSize = buffer.readUInt32LE(eocd + 12)
  const centralOffset = buffer.readUInt32LE(eocd + 16)
  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entriesTotal) {
    throw new OpenMontageSecurityError('ZIP_UNSUPPORTED', '不支持多磁盘 ZIP')
  }
  if (entriesTotal === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new OpenMontageSecurityError('ZIP_UNSUPPORTED', '不支持 ZIP64 或条目数超过上限')
  }
  if (entriesTotal > limits.maxEntries) {
    throw new OpenMontageSecurityError('ZIP_TOO_MANY_ENTRIES', `ZIP 条目数 ${entriesTotal} 超过上限 ${limits.maxEntries}`)
  }
  if (centralOffset + centralSize > buffer.length) {
    throw new OpenMontageSecurityError('ZIP_INVALID', 'ZIP 中央目录范围无效')
  }
  const entries: ZipEntry[] = []
  const seenPaths = new Set<string>()
  let totalBytes = 0
  let cursor = centralOffset
  const centralEnd = centralOffset + centralSize
  for (let index = 0; index < entriesTotal; index++) {
    if (cursor + 46 > centralEnd || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new OpenMontageSecurityError('ZIP_INVALID', 'ZIP 中央目录条目损坏')
    }
    const versionMadeBy = buffer.readUInt16LE(cursor + 4)
    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const expectedCrc = buffer.readUInt32LE(cursor + 16)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const diskStart = buffer.readUInt16LE(cursor + 34)
    const externalAttrs = buffer.readUInt32LE(cursor + 38)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const next = cursor + 46 + nameLength + extraLength + commentLength
    if (next > centralEnd) throw new OpenMontageSecurityError('ZIP_INVALID', 'ZIP 中央目录条目长度越界')
    if (diskStart !== 0) throw new OpenMontageSecurityError('ZIP_UNSUPPORTED', '不支持跨磁盘 ZIP 条目')
    if ((flags & 0x1) !== 0 || (flags & 0x40) !== 0) {
      throw new OpenMontageSecurityError('ZIP_ENCRYPTED', '拒绝解包加密 ZIP')
    }
    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString(flags & 0x800 ? 'utf8' : 'utf8')
    const { normalizedPath, isDirectory } = validateZipEntryName(rawName)
    const dedupeKey = normalizedPath.toLowerCase()
    if (seenPaths.has(dedupeKey)) {
      throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 包含重复条目：${rawName}`)
    }
    seenPaths.add(dedupeKey)
    const hostSystem = versionMadeBy >> 8
    const unixMode = externalAttrs >>> 16
    const fileType = unixMode & 0xf000
    if (fileType === 0xa000) {
      throw new OpenMontageSecurityError('ZIP_SYMLINK', `ZIP 包含符号链接条目：${rawName}`)
    }
    if (fileType !== 0 && fileType !== 0x4000 && fileType !== 0x8000) {
      throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 包含特殊文件条目：${rawName}`)
    }
    if (hostSystem === 3 && isDirectory && fileType !== 0 && fileType !== 0x4000) {
      throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 目录条目类型不匹配：${rawName}`)
    }
    if (method !== 0 && method !== 8) {
      throw new OpenMontageSecurityError('ZIP_UNSUPPORTED', `ZIP 压缩方式不受支持：${method}`)
    }
    if (isDirectory && uncompressedSize !== 0) {
      throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 目录条目包含数据：${rawName}`)
    }
    if (uncompressedSize > limits.maxEntryBytes) {
      throw new OpenMontageSecurityError('ZIP_TOO_LARGE', `ZIP 条目超过单文件大小上限：${rawName}`)
    }
    totalBytes += uncompressedSize
    if (totalBytes > limits.maxTotalBytes) {
      throw new OpenMontageSecurityError('ZIP_TOO_LARGE', 'ZIP 解压后总大小超过上限')
    }
    if (!isDirectory) {
      if (method === 0 && compressedSize !== uncompressedSize) {
        throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 存储条目大小不一致：${rawName}`)
      }
      if (method === 8 && (compressedSize === 0 ? uncompressedSize > 0 : uncompressedSize > 64 * 1024 && uncompressedSize / compressedSize > limits.maxCompressionRatio)) {
        throw new OpenMontageSecurityError('ZIP_BOMB', `ZIP 条目压缩比异常：${rawName}`)
      }
    }
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 本地文件头损坏：${rawName}`)
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    if (dataStart + compressedSize > buffer.length) {
      throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 条目数据越界：${rawName}`)
    }
    const localName = buffer.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString('utf8')
    if (localName !== rawName) {
      throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 本地文件名与中央目录不一致：${rawName}`)
    }
    entries.push({
      name: rawName,
      normalizedPath,
      isDirectory,
      method,
      crc32: expectedCrc,
      compressedSize,
      uncompressedSize,
      dataStart,
    })
    cursor = next
  }
  return entries
}

function ensureSafeZipDirectory(root: string, segments: string[], createdDirs: string[]): string {
  let current = root
  for (const segment of segments) {
    current = join(current, segment)
    if (!isPathInside(root, current) && current !== root) {
      throw new OpenMontageSecurityError('ZIP_PATH_TRAVERSAL', 'ZIP 解压路径越界')
    }
    let stat
    try {
      stat = lstatSync(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      mkdirSync(current)
      createdDirs.push(current)
      stat = lstatSync(current)
    }
    if (stat.isSymbolicLink()) {
      throw new OpenMontageSecurityError('ZIP_SYMLINK', 'ZIP 解压目标目录包含符号链接')
    }
    if (!stat.isDirectory()) {
      throw new OpenMontageSecurityError('ZIP_INVALID', 'ZIP 解压目标父路径不是目录')
    }
  }
  return current
}

export function extractZipSafely(zipPath: string, destinationDir: string, limits: ZipExtractionLimits = {}): ZipExtractionResult {
  const resolvedLimits: Required<ZipExtractionLimits> = {
    maxEntries: limits.maxEntries ?? 5000,
    maxEntryBytes: limits.maxEntryBytes ?? 64 * 1024 * 1024,
    maxTotalBytes: limits.maxTotalBytes ?? 256 * 1024 * 1024,
    maxCompressionRatio: limits.maxCompressionRatio ?? 100,
    maxArchiveBytes: limits.maxArchiveBytes ?? 256 * 1024 * 1024,
  }
  if (!zipPath || !isAbsolute(zipPath) || !destinationDir || !isAbsolute(destinationDir)) {
    throw new OpenMontageSecurityError('ZIP_INVALID', 'ZIP 路径与目标目录必须为绝对路径')
  }
  const zipStat = lstatSync(zipPath)
  if (zipStat.isSymbolicLink() || !zipStat.isFile()) {
    throw new OpenMontageSecurityError('ZIP_INVALID', 'ZIP 输入必须是普通文件')
  }
  const buffer = readFileSync(zipPath)
  const entries = parseZipEntries(buffer, resolvedLimits)
  let realDest: string
  try {
    const destStat = lstatSync(destinationDir)
    if (destStat.isSymbolicLink()) throw new OpenMontageSecurityError('ZIP_SYMLINK', '解压目标目录不能是符号链接')
    if (!destStat.isDirectory()) throw new OpenMontageSecurityError('ZIP_INVALID', '解压目标不是目录')
    realDest = realpathSync(destinationDir)
  } catch (error) {
    if (error instanceof OpenMontageSecurityError) throw error
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    mkdirSync(destinationDir, { recursive: true })
    realDest = realpathSync(destinationDir)
  }
  const createdFiles: string[] = []
  const createdDirs: string[] = []
  let totalBytes = 0
  let fileCount = 0
  let directoryCount = 0
  const paths: string[] = []
  try {
    for (const entry of entries) {
      const segments = entry.normalizedPath.replace(/\/$/, '').split('/')
      if (entry.isDirectory) {
        ensureSafeZipDirectory(realDest, segments, createdDirs)
        directoryCount++
        paths.push(entry.normalizedPath)
        continue
      }
      const parentSegments = segments.slice(0, -1)
      const parent = parentSegments.length > 0
        ? ensureSafeZipDirectory(realDest, parentSegments, createdDirs)
        : realDest
      const target = resolve(parent, segments[segments.length - 1])
      if (!isPathInside(realDest, target)) {
        throw new OpenMontageSecurityError('ZIP_PATH_TRAVERSAL', `ZIP 条目目标越界：${entry.normalizedPath}`)
      }
      let existing
      try {
        existing = lstatSync(target)
      } catch {
        existing = null
      }
      if (existing) {
        if (existing.isSymbolicLink()) {
          throw new OpenMontageSecurityError('ZIP_SYMLINK', `ZIP 解压目标已存在符号链接：${entry.normalizedPath}`)
        }
        throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 解压目标已存在：${entry.normalizedPath}`)
      }
      const compressed = buffer.subarray(entry.dataStart, entry.dataStart + entry.compressedSize)
      let data: Buffer
      if (entry.method === 0) {
        data = compressed
      } else {
        try {
          data = inflateRawSync(compressed, { maxOutputLength: Math.min(entry.uncompressedSize + 1, resolvedLimits.maxEntryBytes + 1) })
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
            throw new OpenMontageSecurityError('ZIP_TOO_LARGE', `ZIP 条目解压超过大小上限：${entry.normalizedPath}`)
          }
          throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 条目解压失败：${entry.normalizedPath}`)
        }
      }
      if (data.length !== entry.uncompressedSize) {
        throw new OpenMontageSecurityError('ZIP_INVALID', `ZIP 条目解压大小不一致：${entry.normalizedPath}`)
      }
      if (crc32(data) !== entry.crc32) {
        throw new OpenMontageSecurityError('ZIP_CRC_MISMATCH', `ZIP 条目 CRC 校验失败：${entry.normalizedPath}`)
      }
      totalBytes += data.length
      if (totalBytes > resolvedLimits.maxTotalBytes) {
        throw new OpenMontageSecurityError('ZIP_TOO_LARGE', 'ZIP 解压后总大小超过上限')
      }
      writeFileSync(target, data, { flag: 'wx' })
      createdFiles.push(target)
      fileCount++
      paths.push(entry.normalizedPath)
    }
  } catch (error) {
    for (const file of createdFiles.reverse()) {
      try { rmSync(file, { force: true }) } catch { /* best-effort cleanup */ }
    }
    for (const dir of createdDirs.reverse()) {
      try { rmSync(dir, { recursive: false }) } catch { /* non-empty or already removed */ }
    }
    throw error
  }
  return {
    entries: entries.length,
    files: fileCount,
    directories: directoryCount,
    totalBytes,
    paths,
  }
}

// ---------------------------------------------------------------------------
// 媒体文件大小与类型限制
// ---------------------------------------------------------------------------

export interface MediaLimits {
  maxImageBytes?: number
  maxAudioBytes?: number
  maxVideoBytes?: number
}

export interface MediaFileInfo {
  path: string
  relativePath: string
  kind: 'image' | 'audio' | 'video'
  mime: string
  extension: string
  sizeBytes: number
}

const DEFAULT_MEDIA_LIMITS = {
  image: 50 * 1024 * 1024,
  audio: 200 * 1024 * 1024,
  video: 2 * 1024 * 1024 * 1024,
}

const MEDIA_TYPE_BY_EXTENSION: Record<string, { kind: MediaFileInfo['kind']; mime: string }> = {
  '.png': { kind: 'image', mime: 'image/png' },
  '.jpg': { kind: 'image', mime: 'image/jpeg' },
  '.jpeg': { kind: 'image', mime: 'image/jpeg' },
  '.webp': { kind: 'image', mime: 'image/webp' },
  '.gif': { kind: 'image', mime: 'image/gif' },
  '.bmp': { kind: 'image', mime: 'image/bmp' },
  '.mp3': { kind: 'audio', mime: 'audio/mpeg' },
  '.wav': { kind: 'audio', mime: 'audio/wav' },
  '.m4a': { kind: 'audio', mime: 'audio/mp4' },
  '.ogg': { kind: 'audio', mime: 'audio/ogg' },
  '.mp4': { kind: 'video', mime: 'video/mp4' },
  '.webm': { kind: 'video', mime: 'video/webm' },
  '.mov': { kind: 'video', mime: 'video/quicktime' },
}

function matchesMediaMagic(mime: string, header: Buffer): boolean {
  const ascii = (start: number, end: number) => header.subarray(start, end).toString('latin1')
  if (header.length < 12 && !mime.startsWith('image/png')) return false
  switch (mime) {
    case 'image/png':
      return header.length >= 8 && header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    case 'image/jpeg':
      return header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff
    case 'image/gif':
      return header.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')
    case 'image/webp':
      return header.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP'
    case 'image/bmp':
      return header.length >= 2 && ascii(0, 2) === 'BM'
    case 'audio/mpeg':
      return header.length >= 3 && (ascii(0, 3) === 'ID3' || (header[0] === 0xff && (header[1] & 0xe0) === 0xe0))
    case 'audio/wav':
      return header.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE'
    case 'audio/ogg':
      return header.length >= 4 && ascii(0, 4) === 'OggS'
    case 'video/webm':
      return header.length >= 4 && header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3
    case 'video/mp4':
    case 'video/quicktime':
    case 'audio/mp4':
      return header.length >= 12 && ascii(4, 8) === 'ftyp'
    default:
      return false
  }
}

export function validateMediaFile(
  filePath: string,
  options: { root?: string; limits?: MediaLimits } = {},
): MediaFileInfo {
  if (!isAbsolute(filePath)) {
    throw new OpenMontageSecurityError('MEDIA_INVALID', '媒体文件路径必须为绝对路径')
  }
  let fileStat
  try {
    fileStat = lstatSync(filePath)
  } catch (error) {
    throw new OpenMontageSecurityError('MEDIA_INVALID', `无法访问媒体文件：${redactSensitiveText(errorMessage(error))}`)
  }
  if (fileStat.isSymbolicLink()) {
    throw new OpenMontageSecurityError('MEDIA_SYMLINK', '拒绝处理符号链接媒体文件')
  }
  if (!fileStat.isFile()) {
    throw new OpenMontageSecurityError('MEDIA_INVALID', '媒体路径不是普通文件')
  }
  let realPath: string
  try {
    realPath = realpathSync(filePath)
  } catch (error) {
    throw new OpenMontageSecurityError('MEDIA_INVALID', `无法解析媒体文件路径：${redactSensitiveText(errorMessage(error))}`)
  }
  if (options.root) {
    const realRoot = realpathSync(options.root)
    if (!isPathInsideOrSame(realRoot, realPath)) {
      throw new OpenMontageSecurityError('MEDIA_PATH_ESCAPE', '媒体文件真实路径超出允许的项目目录')
    }
  }
  const dot = filePath.toLowerCase().lastIndexOf('.')
  const extension = dot >= 0 ? filePath.toLowerCase().slice(dot) : ''
  const type = MEDIA_TYPE_BY_EXTENSION[extension]
  if (!type) {
    throw new OpenMontageSecurityError('MEDIA_TYPE_NOT_ALLOWED', `不支持的媒体类型：${extension || '（无扩展名）'}`)
  }
  if (fileStat.size <= 0) {
    throw new OpenMontageSecurityError('MEDIA_INVALID', '媒体文件为空')
  }
  const limits = {
    image: options.limits?.maxImageBytes ?? DEFAULT_MEDIA_LIMITS.image,
    audio: options.limits?.maxAudioBytes ?? DEFAULT_MEDIA_LIMITS.audio,
    video: options.limits?.maxVideoBytes ?? DEFAULT_MEDIA_LIMITS.video,
  }
  const maxBytes = limits[type.kind]
  if (fileStat.size > maxBytes) {
    throw new OpenMontageSecurityError('MEDIA_TOO_LARGE', `媒体文件 ${fileStat.size} 字节超过 ${type.kind} 上限 ${maxBytes} 字节`)
  }
  const header = Buffer.alloc(64)
  let headerLength = 0
  const fd = openSync(realPath, 'r')
  try {
    headerLength = readSync(fd, header, 0, header.length, 0)
  } finally {
    closeSync(fd)
  }
  if (!matchesMediaMagic(type.mime, header.subarray(0, headerLength))) {
    throw new OpenMontageSecurityError('MEDIA_TYPE_MISMATCH', `媒体文件内容与扩展名 ${extension} 不匹配`)
  }
  return {
    path: realPath,
    relativePath: options.root ? relative(realpathSync(options.root), realPath).split(sep).join('/') : filePath,
    kind: type.kind,
    mime: type.mime,
    extension,
    sizeBytes: fileStat.size,
  }
}

// ---------------------------------------------------------------------------
// 日志轮转与导出脱敏
// ---------------------------------------------------------------------------

export interface SecureLogWriterOptions {
  directory: string
  fileName?: string
  maxBytes?: number
  maxFiles?: number
  knownSecrets?: string[]
  maxLineLength?: number
}

export class SecureLogWriter {
  readonly directory: string
  readonly filePath: string
  private readonly maxBytes: number
  private readonly maxFiles: number
  private readonly knownSecrets: string[]
  private readonly maxLineLength: number

  constructor(options: SecureLogWriterOptions) {
    if (!options.directory || !isAbsolute(options.directory)) {
      throw new OpenMontageSecurityError('LOG_INVALID', '日志目录必须为绝对路径')
    }
    const fileName = options.fileName ?? 'agent.log'
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(fileName)) {
      throw new OpenMontageSecurityError('LOG_INVALID', '日志文件名非法')
    }
    this.directory = options.directory
    this.filePath = resolve(options.directory, fileName)
    this.maxBytes = Math.max(256, options.maxBytes ?? 256 * 1024)
    this.maxFiles = Math.min(100, Math.max(1, options.maxFiles ?? 5))
    this.knownSecrets = options.knownSecrets ?? []
    this.maxLineLength = Math.max(128, options.maxLineLength ?? 16 * 1024)
    this.ensureDirectory()
  }

  write(line: string): void {
    this.ensureDirectory()
    const raw = typeof line === 'string' ? line : String(line)
    const sanitizedLines = raw
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((item) => redactSensitiveText(item.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''), this.knownSecrets))
      .filter((item) => item.length > 0)
      .map((item) => item.length > this.maxLineLength ? `${item.slice(0, this.maxLineLength)}…[TRUNCATED]` : item)
    if (sanitizedLines.length === 0) return
    for (const item of sanitizedLines) {
      const payload = `${item}\n`
      const sizeBytes = Buffer.byteLength(payload, 'utf8')
      const currentSize = this.currentSize()
      if (currentSize > 0 && currentSize + sizeBytes > this.maxBytes) {
        this.rotate()
      }
      if (lstatSafe(this.filePath)?.isSymbolicLink()) {
        throw new OpenMontageSecurityError('LOG_INVALID', '日志文件不能是符号链接')
      }
      appendFileSync(this.filePath, payload, { encoding: 'utf8' })
    }
  }

  listFiles(): string[] {
    const files: string[] = []
    if (existsSync(this.filePath)) files.push(this.filePath)
    for (let index = 1; index < this.maxFiles; index++) {
      const rotated = `${this.filePath}.${index}`
      if (existsSync(rotated)) files.push(rotated)
    }
    return files
  }

  private ensureDirectory(): void {
    if (!existsSync(this.directory)) {
      mkdirSync(this.directory, { recursive: true })
    }
    const stat = lstatSync(this.directory)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new OpenMontageSecurityError('LOG_INVALID', '日志目录不是安全目录')
    }
    if (lstatSafe(this.filePath)?.isSymbolicLink()) {
      throw new OpenMontageSecurityError('LOG_INVALID', '日志文件不能是符号链接')
    }
  }

  private currentSize(): number {
    const stat = lstatSafe(this.filePath)
    return stat?.isFile() ? stat.size : 0
  }

  private rotate(): void {
    for (let index = this.maxFiles - 1; index >= 1; index--) {
      const target = `${this.filePath}.${index}`
      if (lstatSafe(target)?.isSymbolicLink()) {
        throw new OpenMontageSecurityError('LOG_INVALID', '轮转日志不能是符号链接')
      }
    }
    if (this.maxFiles <= 1) {
      rmSync(this.filePath, { force: true })
      return
    }
    const oldest = `${this.filePath}.${this.maxFiles - 1}`
    if (lstatSafe(oldest)) rmSync(oldest, { force: true })
    for (let index = this.maxFiles - 2; index >= 1; index--) {
      const source = `${this.filePath}.${index}`
      const target = `${this.filePath}.${index + 1}`
      if (lstatSafe(source)) renameSync(source, target)
    }
    if (lstatSafe(this.filePath)) renameSync(this.filePath, `${this.filePath}.1`)
  }
}

export interface ExportSanitizeOptions {
  knownSecrets?: string[]
  maxDepth?: number
  maxStringLength?: number
  maxItems?: number
}

export function sanitizeForExport(value: unknown, options: ExportSanitizeOptions = {}): unknown {
  const maxDepth = options.maxDepth ?? 8
  const maxStringLength = options.maxStringLength ?? 4000
  const maxItems = options.maxItems ?? 500
  const knownSecrets = options.knownSecrets ?? []
  const visit = (entry: unknown, depth: number): unknown => {
    if (entry === null || typeof entry === 'boolean') return entry
    if (typeof entry === 'number') return Number.isFinite(entry) ? entry : String(entry)
    if (typeof entry === 'bigint') return entry.toString()
    if (typeof entry === 'string') {
      const redacted = redactSensitiveText(entry, knownSecrets)
      return redacted.length > maxStringLength ? `${redacted.slice(0, maxStringLength)}…[TRUNCATED]` : redacted
    }
    if (typeof entry === 'undefined' || typeof entry === 'function') return null
    if (depth >= maxDepth) return '[TRUNCATED]'
    if (Array.isArray(entry)) {
      return entry.slice(0, maxItems).map((item) => visit(item, depth + 1))
    }
    if (typeof entry === 'object') {
      const out: Record<string, unknown> = {}
      for (const [key, item] of Object.entries(entry as Record<string, unknown>).slice(0, maxItems)) {
        if (isSecretKey(key)) {
          out[key] = '[REDACTED]'
        } else {
          out[key] = visit(item, depth + 1)
        }
      }
      return out
    }
    return String(entry)
  }
  return visit(value, 0)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
