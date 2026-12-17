import { execFileSync } from 'node:child_process'

export function hasCommand(command: string, args: string[]): boolean {
  try {
    execFileSync(command, args, { stdio: 'ignore', timeout: 15_000 })
    return true
  } catch {
    return false
  }
}

export function hasFfmpegTools(): boolean {
  return hasCommand('ffmpeg', ['-hide_banner', '-version'])
    && hasCommand('ffprobe', ['-hide_banner', '-version'])
}

export function hasWindowsSapiTts(): boolean {
  return process.platform === 'win32'
}
