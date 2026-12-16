import { spawnSync, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'

export interface TerminateProcessTreeOptions {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  graceMs?: number
  forceWaitMs?: number
}

export interface TerminateProcessTreeResult {
  terminated: boolean
  method: 'taskkill' | 'posix-tree' | 'kill' | 'none'
}

interface KillableChild {
  pid?: number
  exitCode?: number | null
  signalCode?: NodeJS.Signals | null
  kill?: (signal?: NodeJS.Signals | number) => boolean
  once?: (event: string, listener: () => void) => unknown
}

function alreadyExited(child: KillableChild): boolean {
  return child.exitCode !== null && child.exitCode !== undefined
    || child.signalCode !== null && child.signalCode !== undefined
}

export function taskkillExecutable(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    const root = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows'
    return join(root, 'System32', 'taskkill.exe')
  }
  return 'taskkill'
}

function waitForExit(child: KillableChild, timeoutMs: number): Promise<void> {
  if (alreadyExited(child)) return Promise.resolve()
  if (!child.once) return new Promise((resolve) => setTimeout(resolve, Math.min(timeoutMs, 100)))
  return new Promise<void>((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, timeoutMs)
    timer.unref?.()
    try {
      child.once?.('exit', done)
    } catch {
      done()
    }
  })
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function waitForPidGone(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!pidAlive(pid)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return !pidAlive(pid)
}

export async function terminateProcessTree(
  target: ChildProcess | KillableChild | number,
  options: TerminateProcessTreeOptions = {},
): Promise<TerminateProcessTreeResult> {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const graceMs = options.graceMs ?? 3000
  const forceWaitMs = options.forceWaitMs ?? 1000
  const child: KillableChild = typeof target === 'number' ? { pid: target } : target
  const pid = child.pid
  if (!pid || alreadyExited(child)) return { terminated: true, method: 'none' }

  if (platform === 'win32') {
    try {
      spawnSync(taskkillExecutable(env, platform), ['/pid', String(pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
        timeout: Math.max(1000, graceMs + forceWaitMs),
      })
    } catch {
      // 回退到普通 kill
    }
    const exited = typeof target === 'number'
      ? await waitForPidGone(pid, graceMs + forceWaitMs)
      : await (async () => {
          await waitForExit(child, graceMs)
          if (alreadyExited(child)) return true
          try { child.kill?.() } catch { /* 退出竞态 */ }
          await waitForExit(child, forceWaitMs)
          return alreadyExited(child)
        })()
    if (!exited) {
      try { child.kill?.('SIGKILL') } catch { /* 退出竞态 */ }
      if (typeof target !== 'number') await waitForExit(child, forceWaitMs)
      else await waitForPidGone(pid, forceWaitMs)
    }
    return { terminated: true, method: 'taskkill' }
  }

  let sentTreeSignal = false
  try {
    process.kill(-pid, 'SIGTERM')
    sentTreeSignal = true
  } catch {
    try { child.kill?.('SIGTERM') } catch { /* 退出竞态 */ }
  }
  await waitForExit(child, graceMs)
  if (!alreadyExited(child) && typeof target !== 'number') {
    try {
      if (sentTreeSignal) process.kill(-pid, 'SIGKILL')
      else child.kill?.('SIGKILL')
    } catch {
      try { child.kill?.('SIGKILL') } catch { /* 退出竞态 */ }
    }
    await waitForExit(child, forceWaitMs)
  } else if (typeof target === 'number') {
    let alive = pidAlive(pid)
    const deadline = Date.now() + graceMs
    while (alive && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      alive = pidAlive(pid)
    }
    if (alive) {
      try { process.kill(-pid, 'SIGKILL') } catch { try { process.kill(pid, 'SIGKILL') } catch { /* ignore */ } }
      await waitForPidGone(pid, forceWaitMs)
    }
  }
  return { terminated: true, method: sentTreeSignal ? 'posix-tree' : 'kill' }
}
