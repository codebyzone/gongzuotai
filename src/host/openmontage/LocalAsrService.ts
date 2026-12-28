/**
 * 本机离线语音识别（Local Offline ASR）服务：
 *
 * 定位：为 AI 视频工坊的切片（clip-factory / podcast-repurpose）与视频翻译（localization-dub）
 * 提供可选的本机离线 Whisper 字幕提取能力，全程本地子进程执行、零付费、零远端上传。
 *
 * 探测顺序（均做真实探测，不伪造可用状态）：
 * 1. `faster-whisper`（Python 模块：`python -c "import faster_whisper"`）
 * 2. `whisper-cli`（whisper.cpp CLI + 本地 ggml 模型文件 `PAIPIANGE_WHISPER_MODEL_PATH`）
 * 3. `whisper`（openai-whisper CLI）
 */

import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { isPrivateAsset, type AssetRepository } from '../storage/assetRepository'

export type LocalAsrBackendKind = 'faster-whisper' | 'whisper-cli' | 'whisper-cli-python'

export type LocalAsrErrorCode =
  | 'LOCAL_ASR_UNAVAILABLE'
  | 'LOCAL_ASR_INVALID_INPUT'
  | 'LOCAL_ASR_ASSET_NOT_FOUND'
  | 'LOCAL_ASR_ASSET_FORBIDDEN'
  | 'LOCAL_ASR_UNSUPPORTED_MEDIA'
  | 'LOCAL_ASR_EXECUTION_FAILED'
  | 'LOCAL_ASR_EMPTY_TRANSCRIPT'

export class LocalAsrError extends Error {
  constructor(
    readonly code: LocalAsrErrorCode,
    message: string,
    readonly status = 422,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'LocalAsrError'
  }
}

export interface LocalAsrBackendProbe {
  kind: LocalAsrBackendKind
  label: string
  available: boolean
  detail: string
}

export interface LocalAsrInstallCommand {
  key: string
  label: string
  command: string
}

export interface LocalAsrStatus {
  available: boolean
  activeBackend: LocalAsrBackendKind | null
  backends: LocalAsrBackendProbe[]
  offlineOnly: true
  paidCalls: false
  installHint: string
  installCommands: LocalAsrInstallCommand[]
}

export interface LocalAsrTranscribeInput {
  assetId: string
  language?: string
  model?: string
}

export interface LocalAsrTranscribeResult {
  srt: string
  segmentCount: number
  backend: LocalAsrBackendKind
  language: string
  model: string
  durationMs: number
  offlineOnly: true
  paidCalls: false
}

export interface LocalAsrCommandResult {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
  errorCode?: string
}

export type LocalAsrCommandRunner = (
  executable: string,
  args: string[],
  options: { timeoutMs: number; env: NodeJS.ProcessEnv },
) => Promise<LocalAsrCommandResult>

const ALLOWED_LANGUAGES = new Set(['auto', 'zh', 'en', 'ja', 'ko', 'fr', 'de', 'es'])
const ALLOWED_MODEL_RE = /^[a-z0-9._-]{1,64}$/i
const ALLOWED_MEDIA_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg'])
const PROBE_TIMEOUT_MS = 4_000
const TRANSCRIBE_TIMEOUT_MS = 5 * 60 * 1000
const OUTPUT_LIMIT = 256 * 1024

const INSTALL_HINT =
  '本机未检测到可用离线 Whisper 引擎。Windows 推荐一键安装：`py -3 -m pip install --user faster-whisper`；也可运行仓库脚本 `powershell -ExecutionPolicy Bypass -File scripts\\setup-local-asr.ps1` 安装并检测。其他方式：安装 whisper.cpp 并配置环境变量 `PAIPIANGE_WHISPER_CLI` 与 `PAIPIANGE_WHISPER_MODEL_PATH`，或安装 `openai-whisper` CLI。'

const INSTALL_COMMANDS: LocalAsrInstallCommand[] = [
  {
    key: 'faster-whisper',
    label: 'Windows 一键安装 faster-whisper（推荐）',
    command: 'py -3 -m pip install --user faster-whisper',
  },
  {
    key: 'setup-script',
    label: 'Windows 一键安装并检测（仓库脚本）',
    command: 'powershell -ExecutionPolicy Bypass -File scripts\\setup-local-asr.ps1',
  },
  {
    key: 'setup-check',
    label: '仅重新检测本机离线引擎',
    command: 'powershell -ExecutionPolicy Bypass -File scripts\\setup-local-asr.ps1 -CheckOnly',
  },
  {
    key: 'whisper-cpp',
    label: 'whisper.cpp 环境变量（把路径替换为本机实际路径）',
    command: 'set PAIPIANGE_WHISPER_CLI=whisper-cli.exe && set PAIPIANGE_WHISPER_MODEL_PATH=ggml-small.bin',
  },
  {
    key: 'openai-whisper',
    label: 'Windows 安装 openai-whisper CLI',
    command: 'py -3 -m pip install --user openai-whisper',
  },
]

const FASTER_WHISPER_SCRIPT = `
import os, sys
from faster_whisper import WhisperModel

media_path = sys.argv[1]
model_name = sys.argv[2]
lang = sys.argv[3]
offline = os.environ.get("PAIPIANGE_OFFLINE") == "1"

def fmt(sec):
    ms = max(0, int(round(sec * 1000)))
    h, rem = divmod(ms, 3600000)
    m, rem = divmod(rem, 60000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"

model = WhisperModel(model_name, device="auto", compute_type="int8", local_files_only=offline)
kwargs = {"vad_filter": True}
if lang and lang != "auto":
    kwargs["language"] = lang
segments, _info = model.transcribe(media_path, **kwargs)
lines = []
idx = 0
for seg in segments:
    text = (seg.text or "").strip()
    if not text:
        continue
    idx += 1
    lines.append(f"{idx}\\n{fmt(seg.start)} --> {fmt(seg.end)}\\n{text}\\n")
sys.stdout.write("\\n".join(lines))
`.trim()

export function formatSrtTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000))
  const hours = Math.floor(totalMs / 3_600_000)
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000)
  const secs = Math.floor((totalMs % 60_000) / 1000)
  const ms = totalMs % 1000
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

export function normalizeAsrLanguage(raw?: string): string {
  const cleaned = (raw ?? 'auto').trim().toLowerCase()
  if (!cleaned || cleaned === 'auto') return 'auto'
  const prefix = cleaned.split(/[-_]/)[0] ?? ''
  if (!ALLOWED_LANGUAGES.has(prefix)) {
    throw new LocalAsrError('LOCAL_ASR_INVALID_INPUT', `不支持的识别语言代码：${cleaned}`, 400)
  }
  return prefix
}

export function normalizeAsrModel(raw?: string): string {
  const cleaned = (raw ?? '').trim() || 'small'
  if (!ALLOWED_MODEL_RE.test(cleaned) || cleaned.includes('..')) {
    throw new LocalAsrError('LOCAL_ASR_INVALID_INPUT', `非法的 Whisper 模型名：${cleaned}`, 400)
  }
  return cleaned
}

export function countSrtSegments(srt: string): number {
  const matches = srt.match(/\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/g)
  return matches?.length ?? 0
}

function defaultRunCommand(
  executable: string,
  args: string[],
  options: { timeoutMs: number; env: NodeJS.ProcessEnv },
): Promise<LocalAsrCommandResult> {
  return new Promise((resolve) => {
    let settled = false
    let stdout = ''
    let stderr = ''
    let timer: NodeJS.Timeout | undefined

    const finish = (result: LocalAsrCommandResult) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(result)
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(executable, args, {
        env: options.env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code
      finish({
        ok: false,
        code: null,
        stdout: '',
        stderr: cause instanceof Error ? cause.message : String(cause),
        errorCode: code,
      })
      return
    }

    const append = (buf: string, chunk: Buffer) => {
      if (buf.length >= OUTPUT_LIMIT) return buf
      return buf + chunk.toString('utf8').slice(0, OUTPUT_LIMIT - buf.length)
    }
    child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk) })
    child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk) })

    timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      finish({ ok: false, code: null, stdout, stderr: `执行超时（>${options.timeoutMs}ms）`, errorCode: 'ETIMEDOUT' })
    }, options.timeoutMs)

    child.on('error', (cause: NodeJS.ErrnoException) => {
      finish({ ok: false, code: null, stdout, stderr: cause.message, errorCode: cause.code })
    })
    child.on('close', (code) => {
      finish({ ok: code === 0, code, stdout, stderr })
    })
  })
}

export interface LocalAsrServiceOptions {
  env?: NodeJS.ProcessEnv
  runner?: LocalAsrCommandRunner
  ffmpegPath?: string
  pythonCandidates?: string[]
  whisperCliPath?: string
  whisperModelPath?: string
  openaiWhisperBin?: string
}

export class LocalAsrService {
  private readonly env: NodeJS.ProcessEnv
  private readonly runner: LocalAsrCommandRunner
  private readonly ffmpegPath: string
  private readonly pythonCandidates: string[]
  private readonly whisperCliPath: string
  private readonly whisperModelPath: string
  private readonly openaiWhisperBin: string
  private activePython: string | null = null

  constructor(options?: LocalAsrServiceOptions) {
    this.env = options?.env ?? process.env
    this.runner = options?.runner ?? defaultRunCommand
    this.ffmpegPath = options?.ffmpegPath ?? this.env.PAIPIANGE_FFMPEG_PATH ?? 'ffmpeg'
    const envPy = (this.env.PAIPIANGE_ASR_PYTHON ?? '').trim()
    this.pythonCandidates = options?.pythonCandidates ?? [
      ...(envPy ? [envPy] : []),
      process.platform === 'win32' ? 'python' : 'python3',
      process.platform === 'win32' ? 'py' : 'python',
    ]
    this.whisperCliPath = options?.whisperCliPath ?? (this.env.PAIPIANGE_WHISPER_CLI ?? 'whisper-cli').trim()
    this.whisperModelPath = options?.whisperModelPath ?? (this.env.PAIPIANGE_WHISPER_MODEL_PATH ?? '').trim()
    this.openaiWhisperBin = options?.openaiWhisperBin ?? (this.env.PAIPIANGE_WHISPER_BIN ?? 'whisper').trim()
  }

  private cleanEnv(): NodeJS.ProcessEnv {
    const out: NodeJS.ProcessEnv = {}
    for (const key of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'PAIPIANGE_OFFLINE']) {
      if (this.env[key] !== undefined) out[key] = this.env[key]
    }
    out.PYTHONIOENCODING = 'utf-8'
    out.HF_HUB_OFFLINE = this.env.PAIPIANGE_OFFLINE === '1' ? '1' : out.HF_HUB_OFFLINE
    return out
  }

  async probe(): Promise<LocalAsrStatus> {
    const env = this.cleanEnv()
    const backends: LocalAsrBackendProbe[] = []

    // 1. faster-whisper (Python)
    let fasterOk = false
    let fasterDetail = '未检测到 Python faster_whisper 模块'
    for (const py of this.pythonCandidates) {
      const args = py === 'py' ? ['-3', '-c', 'import faster_whisper; print(getattr(faster_whisper, "__version__", "ok"))'] : ['-c', 'import faster_whisper; print(getattr(faster_whisper, "__version__", "ok"))']
      const res = await this.runner(py, args, { timeoutMs: PROBE_TIMEOUT_MS, env })
      if (res.ok) {
        fasterOk = true
        this.activePython = py
        const ver = res.stdout.trim().split(/\r?\n/)[0] || 'installed'
        fasterDetail = `faster-whisper ${ver} (${py})`
        break
      }
    }
    backends.push({
      kind: 'faster-whisper',
      label: 'faster-whisper（Python 本地）',
      available: fasterOk,
      detail: fasterDetail,
    })

    // 2. whisper.cpp CLI + 本地模型文件
    let cppOk = false
    let cppDetail = '未检测到 whisper-cli 或未配置 PAIPIANGE_WHISPER_MODEL_PATH'
    if (this.whisperModelPath && existsSync(this.whisperModelPath)) {
      const res = await this.runner(this.whisperCliPath, ['--help'], { timeoutMs: PROBE_TIMEOUT_MS, env })
      if (res.ok || (res.code !== null && (res.stdout.includes('usage') || res.stderr.includes('usage')))) {
        cppOk = true
        cppDetail = `${this.whisperCliPath}（已配置本地模型文件）`
      } else {
        cppDetail = `模型文件已就绪，但未找到可执行程序 ${this.whisperCliPath}`
      }
    } else if (this.whisperModelPath) {
      cppDetail = 'PAIPIANGE_WHISPER_MODEL_PATH 指向的模型文件不存在'
    }
    backends.push({
      kind: 'whisper-cli',
      label: 'whisper.cpp（本机 CLI）',
      available: cppOk,
      detail: cppDetail,
    })

    // 3. openai-whisper CLI
    let cliOk = false
    let cliDetail = `未检测到 ${this.openaiWhisperBin} 命令`
    const cliRes = await this.runner(this.openaiWhisperBin, ['--help'], { timeoutMs: PROBE_TIMEOUT_MS, env })
    if (cliRes.ok || (cliRes.code !== null && (cliRes.stdout.includes('--output_format') || cliRes.stderr.includes('--output_format')))) {
      cliOk = true
      cliDetail = `${this.openaiWhisperBin} CLI 可用`
    }
    backends.push({
      kind: 'whisper-cli-python',
      label: 'openai-whisper（本机 CLI）',
      available: cliOk,
      detail: cliDetail,
    })

    const active = backends.find((item) => item.available)?.kind ?? null
    return {
      available: active !== null,
      activeBackend: active,
      backends,
      offlineOnly: true,
      paidCalls: false,
      installHint: INSTALL_HINT,
      installCommands: INSTALL_COMMANDS,
    }
  }

  async transcribeAsset(assets: AssetRepository, input: LocalAsrTranscribeInput): Promise<LocalAsrTranscribeResult> {
    const assetId = (input.assetId ?? '').trim()
    if (!assetId || assetId.length > 200 || /[\x00-\x1f\x7f]/.test(assetId)) {
      throw new LocalAsrError('LOCAL_ASR_INVALID_INPUT', '缺少有效的素材 ID', 400)
    }
    const language = normalizeAsrLanguage(input.language)
    const model = normalizeAsrModel(input.model ?? this.env.PAIPIANGE_WHISPER_MODEL)

    const asset = assets.getById(assetId)
    if (!asset || asset.deletedAt) {
      throw new LocalAsrError('LOCAL_ASR_ASSET_NOT_FOUND', '找不到对应的音视频素材', 404)
    }
    if (isPrivateAsset(asset)) {
      throw new LocalAsrError('LOCAL_ASR_ASSET_FORBIDDEN', '私有受保护素材禁止直接送入通用转写接口', 403)
    }

    const ext = extname(asset.name || asset.relativePath).toLowerCase()
    const isMediaMime = asset.mimeType.startsWith('video/') || asset.mimeType.startsWith('audio/')
    if (!isMediaMime && !ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
      throw new LocalAsrError('LOCAL_ASR_UNSUPPORTED_MEDIA', `素材类型不支持语音转写（${asset.mimeType || ext || '未知'}）`, 422)
    }

    let mediaPath: string
    try {
      mediaPath = assets.resolveAbsolutePath(asset)
    } catch {
      throw new LocalAsrError('LOCAL_ASR_ASSET_FORBIDDEN', '拒绝读取越界路径或符号链接素材', 403)
    }
    if (!existsSync(mediaPath)) {
      throw new LocalAsrError('LOCAL_ASR_ASSET_NOT_FOUND', '素材文件在磁盘上不存在', 404)
    }
    const stat = lstatSync(mediaPath)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new LocalAsrError('LOCAL_ASR_ASSET_FORBIDDEN', '拒绝读取符号链接或非普通文件', 403)
    }

    const status = await this.probe()
    if (!status.available || !status.activeBackend) {
      throw new LocalAsrError('LOCAL_ASR_UNAVAILABLE', status.installHint, 503, { backends: status.backends })
    }

    const started = Date.now()
    const env = this.cleanEnv()
    const workDir = mkdtempSync(join(tmpdir(), 'paipiange-asr-'))
    try {
      let srt = ''
      if (status.activeBackend === 'faster-whisper') {
        const py = this.activePython ?? this.pythonCandidates[0]
        const args = py === 'py'
          ? ['-3', '-c', FASTER_WHISPER_SCRIPT, mediaPath, model, language]
          : ['-c', FASTER_WHISPER_SCRIPT, mediaPath, model, language]
        const res = await this.runner(py, args, { timeoutMs: TRANSCRIBE_TIMEOUT_MS, env })
        if (!res.ok) {
          throw new LocalAsrError(
            'LOCAL_ASR_EXECUTION_FAILED',
            `本机 faster-whisper 执行失败：${(res.stderr || res.stdout || `exit ${res.code}`).trim().slice(0, 260)}`,
            500,
          )
        }
        srt = res.stdout.trim()
      } else if (status.activeBackend === 'whisper-cli') {
        const wavPath = join(workDir, 'audio.wav')
        const ff = await this.runner(
          this.ffmpegPath,
          ['-y', '-i', mediaPath, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath],
          { timeoutMs: 120_000, env },
        )
        if (!ff.ok || !existsSync(wavPath)) {
          throw new LocalAsrError('LOCAL_ASR_EXECUTION_FAILED', `FFmpeg 提取 16kHz 音频失败：${ff.stderr.trim().slice(0, 220)}`, 500)
        }
        const outBase = join(workDir, 'transcript')
        const args = ['-m', this.whisperModelPath, '-f', wavPath, '-osrt', '-of', outBase]
        if (language !== 'auto') args.push('-l', language)
        const res = await this.runner(this.whisperCliPath, args, { timeoutMs: TRANSCRIBE_TIMEOUT_MS, env })
        const srtFile = `${outBase}.srt`
        if (!res.ok || !existsSync(srtFile)) {
          throw new LocalAsrError('LOCAL_ASR_EXECUTION_FAILED', `whisper-cli 转写失败：${(res.stderr || res.stdout).trim().slice(0, 240)}`, 500)
        }
        srt = readFileSync(srtFile, 'utf8').trim()
      } else {
        const args = [mediaPath, '--model', model, '--output_format', 'srt', '--output_dir', workDir, '--fp16', 'False']
        if (language !== 'auto') args.push('--language', language)
        const res = await this.runner(this.openaiWhisperBin, args, { timeoutMs: TRANSCRIBE_TIMEOUT_MS, env })
        if (!res.ok) {
          throw new LocalAsrError('LOCAL_ASR_EXECUTION_FAILED', `openai-whisper 转写失败：${(res.stderr || res.stdout).trim().slice(0, 240)}`, 500)
        }
        const srtName = readdirSync(workDir).find((name) => name.toLowerCase().endsWith('.srt'))
        if (!srtName) {
          throw new LocalAsrError('LOCAL_ASR_EMPTY_TRANSCRIPT', 'whisper 未生成 SRT 字幕文件', 422)
        }
        srt = readFileSync(join(workDir, srtName), 'utf8').trim()
      }

      const segmentCount = countSrtSegments(srt)
      if (!srt || segmentCount === 0) {
        throw new LocalAsrError('LOCAL_ASR_EMPTY_TRANSCRIPT', '未识别到有效语音片段，请检查音轨是否静音或手动提供 SRT 字幕', 422)
      }

      return {
        srt,
        segmentCount,
        backend: status.activeBackend,
        language,
        model,
        durationMs: Math.max(1, Date.now() - started),
        offlineOnly: true,
        paidCalls: false,
      }
    } finally {
      try { rmSync(workDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }
}
