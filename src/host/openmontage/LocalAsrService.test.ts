import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateDatabase } from '../storage/migrations'
import { AssetRepository } from '../storage/assetRepository'
import { ensureStorageDirectories, resolveStoragePaths } from '../storage/paths'
import {
  LocalAsrError,
  LocalAsrService,
  countSrtSegments,
  formatSrtTimestamp,
  normalizeAsrLanguage,
  normalizeAsrModel,
  type LocalAsrCommandRunner,
} from './LocalAsrService'

const tempDirs: string[] = []

function makeEnv(): { root: string; assets: AssetRepository; db: Database.Database } {
  const root = mkdtempSync(join(tmpdir(), 'paipiange-asr-test-'))
  tempDirs.push(root)
  const db = new Database(':memory:')
  migrateDatabase(db)
  const paths = resolveStoragePaths(root)
  ensureStorageDirectories(paths)
  return { root, assets: new AssetRepository(db, paths), db }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

describe('LocalAsrService pure helpers', () => {
  it('formats SRT timestamps and counts segments', () => {
    expect(formatSrtTimestamp(0)).toBe('00:00:00,000')
    expect(formatSrtTimestamp(65.432)).toBe('00:01:05,432')
    const sample = '1\n00:00:00,000 --> 00:00:02,500\n你好世界\n\n2\n00:00:02,600 --> 00:00:05,000\n第二句'
    expect(countSrtSegments(sample)).toBe(2)
  })

  it('validates language and model names strictly', () => {
    expect(normalizeAsrLanguage('zh-CN')).toBe('zh')
    expect(normalizeAsrLanguage('en-US')).toBe('en')
    expect(normalizeAsrLanguage('auto')).toBe('auto')
    expect(() => normalizeAsrLanguage('zh; rm -rf /')).toThrow(LocalAsrError)

    expect(normalizeAsrModel('small')).toBe('small')
    expect(normalizeAsrModel('large-v3-turbo')).toBe('large-v3-turbo')
    expect(() => normalizeAsrModel('../evil')).toThrow(LocalAsrError)
    expect(() => normalizeAsrModel('small --flag')).toThrow(LocalAsrError)
  })
})

describe('LocalAsrService probe & transcribe', () => {
  it('reports unavailable honestly when no Whisper runtime exists', async () => {
    const runner: LocalAsrCommandRunner = async () => ({ ok: false, code: null, stdout: '', stderr: 'ENOENT', errorCode: 'ENOENT' })
    const service = new LocalAsrService({ runner, pythonCandidates: ['python'], whisperModelPath: '' })
    const status = await service.probe()
    expect(status.available).toBe(false)
    expect(status.activeBackend).toBeNull()
    expect(status.offlineOnly).toBe(true)
    expect(status.paidCalls).toBe(false)
    expect(status.installHint).toContain('faster-whisper')
    expect(status.installCommands.length).toBeGreaterThanOrEqual(3)
    expect(status.installCommands.some((c) => c.command.includes('faster-whisper'))).toBe(true)
    expect(status.backends).toHaveLength(3)
  })

  it('runs faster-whisper backend and returns validated SRT for uploaded video asset', async () => {
    const { assets, db } = makeEnv()
    try {
      const saved = assets.save({
        kind: 'file',
        name: 'demo.mp4',
        mimeType: 'video/mp4',
        data: Buffer.from('fake-mp4-bytes'),
      })
      const calls: Array<{ executable: string; args: string[] }> = []
      const runner: LocalAsrCommandRunner = async (executable, args) => {
        calls.push({ executable, args })
        if (args.includes('import faster_whisper; print(getattr(faster_whisper, "__version__", "ok"))')) {
          return { ok: true, code: 0, stdout: '1.1.0\n', stderr: '' }
        }
        if (executable === 'python' && args[0] === '-c' && args.length >= 4) {
          return {
            ok: true,
            code: 0,
            stdout: '1\n00:00:00,000 --> 00:00:03,200\n这是本机离线转写的真实字幕\n',
            stderr: '',
          }
        }
        return { ok: false, code: 1, stdout: '', stderr: 'missing' }
      }

      const service = new LocalAsrService({ runner, pythonCandidates: ['python'], whisperModelPath: '' })
      const result = await service.transcribeAsset(assets, { assetId: saved.id, language: 'zh-CN', model: 'small' })
      expect(result.backend).toBe('faster-whisper')
      expect(result.language).toBe('zh')
      expect(result.model).toBe('small')
      expect(result.segmentCount).toBe(1)
      expect(result.srt).toContain('00:00:00,000 --> 00:00:03,200')
      expect(result.offlineOnly).toBe(true)
      expect(result.paidCalls).toBe(false)
      expect(calls.some((c) => c.args.includes(assets.resolveAbsolutePath(saved)))).toBe(true)
    } finally {
      db.close()
    }
  })

  it('rejects private assets, non-media files, missing assets, and empty output', async () => {
    const { assets, db } = makeEnv()
    try {
      db.pragma('foreign_keys = OFF')
      const priv = assets.save({
        kind: 'file',
        name: 'secret.mp3',
        mimeType: 'audio/mpeg',
        data: Buffer.from('audio'),
        privateBookId: 'book-1',
        privatePurpose: 'audio',
      })
      db.pragma('foreign_keys = ON')
      const textAsset = assets.save({
        kind: 'document',
        name: 'note.txt',
        mimeType: 'text/plain',
        data: Buffer.from('hello'),
      })
      const okAudio = assets.save({
        kind: 'file',
        name: 'clip.wav',
        mimeType: 'audio/wav',
        data: Buffer.from('wav'),
      })

      const runner: LocalAsrCommandRunner = async (_exe, args) => {
        if (args.includes('import faster_whisper; print(getattr(faster_whisper, "__version__", "ok"))')) {
          return { ok: true, code: 0, stdout: '1.1.0', stderr: '' }
        }
        return { ok: true, code: 0, stdout: '   ', stderr: '' }
      }
      const service = new LocalAsrService({ runner, pythonCandidates: ['python'], whisperModelPath: '' })

      await expect(service.transcribeAsset(assets, { assetId: 'missing-id' })).rejects.toMatchObject({
        code: 'LOCAL_ASR_ASSET_NOT_FOUND',
      })
      await expect(service.transcribeAsset(assets, { assetId: priv.id })).rejects.toMatchObject({
        code: 'LOCAL_ASR_ASSET_FORBIDDEN',
      })
      await expect(service.transcribeAsset(assets, { assetId: textAsset.id })).rejects.toMatchObject({
        code: 'LOCAL_ASR_UNSUPPORTED_MEDIA',
      })
      await expect(service.transcribeAsset(assets, { assetId: okAudio.id })).rejects.toMatchObject({
        code: 'LOCAL_ASR_EMPTY_TRANSCRIPT',
      })
    } finally {
      db.close()
    }
  })

  it('rejects symlinked asset files on disk when platform supports symlinks', async () => {
    const { root, assets, db } = makeEnv()
    try {
      const externalFile = join(root, 'outside.mp4')
      writeFileSync(externalFile, 'outside')
      const saved = assets.save({
        kind: 'file',
        name: 'sym.mp4',
        mimeType: 'video/mp4',
        data: Buffer.from('original'),
      })
      const target = assets.resolveAbsolutePath(saved)
      rmSync(target)
      let created = false
      try {
        symlinkSync(externalFile, target)
        created = true
      } catch {
        // Windows 非管理员可能无创建符号链接权限，跳过此断言
      }
      if (created) {
        const runner: LocalAsrCommandRunner = async () => ({ ok: true, code: 0, stdout: '1.0', stderr: '' })
        const service = new LocalAsrService({ runner, pythonCandidates: ['python'] })
        await expect(service.transcribeAsset(assets, { assetId: saved.id })).rejects.toMatchObject({
          code: 'LOCAL_ASR_ASSET_FORBIDDEN',
        })
      }
    } finally {
      db.close()
    }
  })
})
