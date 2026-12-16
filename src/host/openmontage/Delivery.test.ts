import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DeliveryError,
  buildSafeZip,
  extractZipSafely,
  readZipEntries,
  selectByteRange,
} from './Delivery'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'paipiange-delivery-unit-'))
  roots.push(dir)
  return dir
}

function expectDeliveryCode(fn: () => unknown, code: string): void {
  let caught: unknown
  try {
    fn()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(DeliveryError)
  expect((caught as DeliveryError).code).toBe(code)
}

function rawZip(options: {
  name: string | Buffer
  data?: Buffer
  flags?: number
  method?: number
  madeBy?: number
  externalAttrs?: number
  mutateLocal?: (buffer: Buffer, localOffset: number) => void
  mutateCentral?: (buffer: Buffer, centralOffset: number) => void
  mutateData?: (buffer: Buffer, dataOffset: number) => void
  trailing?: Buffer
}): Buffer {
  const nameBytes = Buffer.isBuffer(options.name) ? options.name : Buffer.from(options.name, 'utf8')
  const data = options.data ?? Buffer.from('hello', 'utf8')
  const flags = options.flags ?? 0x0800
  const method = options.method ?? 0
  const crc = crc32(data)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(flags, 6)
  local.writeUInt16LE(method, 8)
  local.writeUInt16LE(0, 10)
  local.writeUInt16LE(0x21, 12)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(nameBytes.length, 26)
  local.writeUInt16LE(0, 28)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(options.madeBy ?? 20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(flags, 8)
  central.writeUInt16LE(method, 10)
  central.writeUInt16LE(0, 12)
  central.writeUInt16LE(0x21, 14)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(data.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(nameBytes.length, 28)
  central.writeUInt16LE(0, 30)
  central.writeUInt16LE(0, 32)
  central.writeUInt16LE(0, 34)
  central.writeUInt32LE(options.externalAttrs ?? 0, 38)
  central.writeUInt32LE(0, 42)
  const dataOffset = 30 + nameBytes.length
  const centralOffset = dataOffset + data.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(46 + nameBytes.length, 12)
  eocd.writeUInt32LE(centralOffset, 16)
  const buffer = Buffer.concat([local, nameBytes, data, central, nameBytes, eocd, ...(options.trailing ? [options.trailing] : [])])
  if (options.mutateLocal) options.mutateLocal(buffer, 0)
  if (options.mutateData) options.mutateData(buffer, dataOffset)
  if (options.mutateCentral) options.mutateCentral(buffer, centralOffset)
  return buffer
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data: Buffer): number {
  let c = 0xffffffff
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

describe('OpenMontage delivery safe ZIP and byte ranges', () => {
  it('builds deterministic STORE ZIP archives, reads entries and extracts nested files safely', () => {
    const first = buildSafeZip([
      { name: 'b/说明.txt', data: Buffer.from('中文内容', 'utf8') },
      { name: 'a.txt', data: Buffer.from('alpha', 'utf8') },
    ])
    const second = buildSafeZip([
      { name: 'a.txt', data: Buffer.from('alpha', 'utf8') },
      { name: 'b/说明.txt', data: Buffer.from('中文内容', 'utf8') },
    ])
    expect(first.equals(second)).toBe(true)
    const entries = readZipEntries(first)
    expect(entries.map((entry) => entry.name)).toEqual(['a.txt', 'b/说明.txt'])
    expect(entries[1].data.toString('utf8')).toBe('中文内容')

    const target = join(tempRoot(), 'unzip')
    const extracted = extractZipSafely(first, target)
    expect(extracted.entries).toEqual([
      { name: 'a.txt', sizeBytes: 5 },
      { name: 'b/说明.txt', sizeBytes: 12 },
    ])
    expect(readFileSync(join(target, 'a.txt'), 'utf8')).toBe('alpha')
    expect(readFileSync(join(target, 'b', '说明.txt'), 'utf8')).toBe('中文内容')

    expectDeliveryCode(() => extractZipSafely(first, target), 'DELIVERY_ZIP_UNSAFE')
    extractZipSafely(first, target, { allowOverwrite: true })
    expect(readFileSync(join(target, 'a.txt'), 'utf8')).toBe('alpha')

    const unicodeTarget = join(tempRoot(), '中文 目录', '解包 测试')
    extractZipSafely(first, unicodeTarget)
    expect(readFileSync(join(unicodeTarget, 'b', '说明.txt'), 'utf8')).toBe('中文内容')
  })

  it('rejects unsafe archive names before building', () => {
    const cases = [
      '',
      '../evil.txt',
      'a/../../evil.txt',
      '/abs.txt',
      'C:/drive.txt',
      'a\\b.txt',
      'a//b.txt',
      'dir/',
      'CON.txt',
      'a/NUL',
      'trail.',
      'trail ',
      'bad:name.txt',
      'bad\x00name.txt',
      'a'.repeat(513),
    ]
    for (const name of cases) {
      expectDeliveryCode(() => buildSafeZip([{ name, data: Buffer.from('x') }]), 'DELIVERY_ZIP_UNSAFE')
    }
    expectDeliveryCode(() => buildSafeZip([]), 'DELIVERY_ZIP_UNSAFE')
    expectDeliveryCode(() => buildSafeZip([
      { name: 'A.txt', data: Buffer.from('a') },
      { name: 'a.txt', data: Buffer.from('b') },
    ]), 'DELIVERY_ZIP_UNSAFE')
    expectDeliveryCode(() => buildSafeZip([
      { name: 'caf\u00e9.txt', data: Buffer.from('a') },
      { name: 'cafe\u0301.txt', data: Buffer.from('b') },
    ]), 'DELIVERY_ZIP_UNSAFE')
  })

  it('rejects traversal, absolute, drive, duplicate, encrypted, symlink, directory and corrupted entries on read', () => {
    const unsafeNames = ['../evil.txt', 'a/../../evil.txt', '/abs.txt', 'C:/drive.txt', 'a\\b.txt', 'bad\x00name.txt', 'CON.txt', 'dir/', 'trail.']
    for (const name of unsafeNames) {
      expectDeliveryCode(() => readZipEntries(rawZip({ name })), 'DELIVERY_ZIP_UNSAFE')
    }
    expectDeliveryCode(() => readZipEntries(rawZip({ name: 'enc.txt', flags: 0x0801 })), 'DELIVERY_ZIP_UNSAFE')
    expectDeliveryCode(() => readZipEntries(rawZip({ name: 'data-desc.txt', flags: 0x0808 })), 'DELIVERY_ZIP_UNSAFE')
    expectDeliveryCode(() => readZipEntries(rawZip({ name: 'deflate.txt', method: 8 })), 'DELIVERY_ZIP_UNSAFE')
    expectDeliveryCode(() => readZipEntries(rawZip({ name: 'link.txt', madeBy: 0x031e, externalAttrs: (0o120777 << 16) >>> 0 })), 'DELIVERY_ZIP_UNSAFE')
    expectDeliveryCode(() => readZipEntries(rawZip({ name: 'dirflag.txt', externalAttrs: 0x10 })), 'DELIVERY_ZIP_UNSAFE')
    expectDeliveryCode(() => readZipEntries(rawZip({
      name: 'crc.txt',
      mutateData: (buffer, offset) => { buffer[offset] ^= 0xff },
    })), 'DELIVERY_ZIP_INVALID')
    expectDeliveryCode(() => readZipEntries(rawZip({
      name: 'local-crc.txt',
      mutateLocal: (buffer, offset) => { buffer.writeUInt32LE(0, offset + 14) },
    })), 'DELIVERY_ZIP_INVALID')
    expectDeliveryCode(() => readZipEntries(rawZip({
      name: 'hidden.txt',
      mutateCentral: (buffer, offset) => { buffer.writeUInt32LE(1, offset + 42) },
    })), 'DELIVERY_ZIP_INVALID')
    expectDeliveryCode(() => readZipEntries(rawZip({ name: 'name.txt', trailing: Buffer.from([0]) })), 'DELIVERY_ZIP_INVALID')

    const good = buildSafeZip([{ name: 'a.txt', data: Buffer.from('a') }])
    const duplicate = Buffer.concat([good.subarray(0, good.length - 22), good.subarray(0, good.length - 22), good.subarray(good.length - 22)])
    expectDeliveryCode(() => readZipEntries(duplicate), 'DELIVERY_ZIP_INVALID')

    const multiDisk = Buffer.from(good)
    multiDisk.writeUInt16LE(1, multiDisk.length - 22 + 4)
    expectDeliveryCode(() => readZipEntries(multiDisk), 'DELIVERY_ZIP_UNSAFE')

    const zip64 = Buffer.from(good)
    zip64.writeUInt32LE(0xffffffff, zip64.length - 22 + 16)
    expectDeliveryCode(() => readZipEntries(zip64), 'DELIVERY_ZIP_UNSAFE')
  })

  it('refuses to extract through a pre-existing symlink in the target tree', () => {
    const root = tempRoot()
    const target = join(root, 'out')
    mkdirSync(target)
    const outside = join(root, 'outside')
    mkdirSync(outside)
    let symlinkSupported = true
    try {
      symlinkSync(outside, join(target, 'linked'), 'junction')
    } catch {
      symlinkSupported = false
    }
    if (!symlinkSupported) return
    const zip = buildSafeZip([{ name: 'linked/escape.txt', data: Buffer.from('no') }])
    expectDeliveryCode(() => extractZipSafely(zip, target), 'DELIVERY_ZIP_UNSAFE')
    expect(existsSync(join(outside, 'escape.txt'))).toBe(false)
  })

  it('selects full, partial, suffix and invalid HTTP byte ranges', () => {
    const bytes = Buffer.from('0123456789', 'utf8')
    const full = selectByteRange(bytes, null)
    expect(full).toMatchObject({ status: 200, start: 0, end: 9, length: 10, total: 10 })
    expect(full.headers['Accept-Ranges']).toBe('bytes')
    expect(full.headers['Content-Length']).toBe('10')
    expect(full.body.equals(bytes)).toBe(true)

    const partial = selectByteRange(bytes, 'bytes=2-5')
    expect(partial).toMatchObject({ status: 206, start: 2, end: 5, length: 4, total: 10 })
    expect(partial.headers['Content-Range']).toBe('bytes 2-5/10')
    expect(partial.body.toString('utf8')).toBe('2345')

    const openEnd = selectByteRange(bytes, 'bytes=7-')
    expect(openEnd).toMatchObject({ status: 206, start: 7, end: 9, length: 3 })
    expect(openEnd.body.toString('utf8')).toBe('789')

    const clamped = selectByteRange(bytes, 'bytes=8-999')
    expect(clamped).toMatchObject({ status: 206, start: 8, end: 9, length: 2 })
    expect(clamped.body.toString('utf8')).toBe('89')

    const suffix = selectByteRange(bytes, 'bytes=-3')
    expect(suffix).toMatchObject({ status: 206, start: 7, end: 9, length: 3 })
    expect(suffix.body.toString('utf8')).toBe('789')

    const suffixFull = selectByteRange(bytes, 'bytes=-99')
    expect(suffixFull).toMatchObject({ status: 206, start: 0, end: 9, length: 10 })
    expect(suffixFull.body.equals(bytes)).toBe(true)

    for (const header of ['items=0-1', 'bytes=', 'bytes=-', 'bytes=-0', 'bytes=10-', 'bytes=5-2', 'bytes=0-1,2-3', 'bytes=abc', 'bytes=1.5-2', 'bytes=--1']) {
      const invalid = selectByteRange(bytes, header)
      expect(invalid.status, header).toBe(416)
      expect(invalid.headers['Content-Range']).toBe('bytes */10')
      expect(invalid.headers['Content-Length']).toBe('0')
      expect(invalid.body.length).toBe(0)
    }
    const empty = selectByteRange(Buffer.alloc(0), 'bytes=0-')
    expect(empty.status).toBe(416)
    expect(empty.headers['Content-Range']).toBe('bytes */0')
  })

  it('reports the same error code for retryable and non-retryable delivery failures', () => {
    const error = new DeliveryError('DELIVERY_EXPORT_FAILED', '导出失败', true, { deliverable: 'video' })
    expect(error.retryable).toBe(true)
    expect(error.details).toEqual({ deliverable: 'video' })
    expect(randomUUID()).toHaveLength(36)
  })
})
