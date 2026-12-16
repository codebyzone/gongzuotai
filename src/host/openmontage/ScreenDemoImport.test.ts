import { describe, expect, it } from 'vitest'
import { buildScreenDemoImport, redactSensitiveText, ScreenDemoError, type ScreenDemoAssetInfo, type ScreenDemoRecordingProbe } from './ScreenDemoImport'

const SHA = 'a'.repeat(64)

function manifestFixture(overrides: Record<string, unknown> = {}) {
  return {
    name: 'screen-demo',
    version: '2.1',
    manifestHash: 'b'.repeat(64),
    manifest: {
      name: 'screen-demo',
      version: '2.1',
      description: 'Real screen capture demo with screen_recorder, cap_recorder and playwright-recording',
      production_modes: [
        {
          name: 'real_capture',
          description: 'Record a real product walkthrough with screen_recorder or playwright-recording',
          required_tools: ['screen_recorder'],
          optional_tools: ['cap_recorder'],
        },
        {
          name: 'synthetic_terminal',
          description: 'Remotion TerminalScene (not enabled)',
          required_tools: ['remotion'],
          optional_tools: [],
        },
      ],
      stages: [
        { name: 'idea', required_tools: [], optional_tools: [] },
        { name: 'compose', required_tools: [], optional_tools: [], checkpoint_required: true },
      ],
      required_skills: ['video-reference-analyst'],
      compatible_playbooks: { recommended: ['minimalist-diagram'], also_works: ['clean-professional'] },
      ...overrides,
    },
  }
}

function assetFixture(overrides: Partial<ScreenDemoAssetInfo> = {}): ScreenDemoAssetInfo {
  return {
    id: 'asset-recording-1',
    name: 'demo-recording.mp4',
    kind: 'file',
    mimeType: 'video/mp4',
    contentSha256: SHA,
    sizeBytes: 4096,
    deleted: false,
    readable: true,
    ...overrides,
  }
}

function recordingFixture(overrides: Partial<ScreenDemoRecordingProbe> = {}): ScreenDemoRecordingProbe {
  return {
    assetId: 'asset-recording-1',
    name: 'demo-recording.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 4096,
    sha256: SHA,
    durationSec: 6,
    width: 1280,
    height: 720,
    fps: 30,
    hasAudio: true,
    isUserRecording: true,
    aiSimulatedUi: false,
    probeSource: 'ffprobe',
    ...overrides,
  }
}

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    pipeline: 'screen-demo',
    manifest: manifestFixture(),
    assetId: 'asset-recording-1',
    captureMode: 'manual_upload',
    steps: [
      { title: '打开设置', instruction: '点击侧边栏设置入口', startSec: 0, endSec: 2 },
      { title: '导出结果', instruction: '点击导出按钮生成报告', startSec: 2, endSec: 5, narrationText: '最后点击导出按钮' },
    ],
    narrationEnabled: true,
    narrationLanguage: 'zh-CN',
    recording: recordingFixture(),
    ...overrides,
  } as Parameters<typeof buildScreenDemoImport>[0]
}

const options = { lookupAsset: () => assetFixture() }

function expectScreenDemoError(fn: () => unknown, code: string) {
  try {
    fn()
    throw new Error('expected ScreenDemoError')
  } catch (cause) {
    expect(cause).toBeInstanceOf(ScreenDemoError)
    expect((cause as ScreenDemoError).code).toBe(code)
    return cause as ScreenDemoError
  }
}

describe('ScreenDemoImport', () => {
  it('parses the real screen-demo manifest shape and exposes only real_capture', () => {
    const { extraction } = buildScreenDemoImport(baseInput(), options)
    expect(extraction.manifest.name).toBe('screen-demo')
    expect(extraction.manifest.version).toBe('2.1')
    expect(extraction.manifest.manifestHash).toBe('b'.repeat(64))
    expect(extraction.manifest.productionMode).toBe('real_capture')
    expect(extraction.manifest.productionModes.map((mode) => mode.name)).toEqual(['real_capture', 'synthetic_terminal'])
    expect(extraction.manifest.captureTools).toEqual(['screen_recorder', 'cap_recorder', 'playwright-recording'])
    expect(extraction.manifest.stages.map((stage) => stage.name)).toEqual(['idea', 'compose'])
    expect(extraction.manifest.stages[1].checkpointRequired).toBe(true)
    expect(extraction.manifest.requiredSkills).toEqual(['video-reference-analyst'])
    expect(extraction.manifest.compatiblePlaybooks).toEqual({ recommended: ['minimalist-diagram'], alsoWorks: ['clean-professional'] })
    expect(extraction.manifest.syntheticModeAvailable).toBe(false)
    expect(extraction.manifest.syntheticModeNote).toContain('synthetic_terminal')
  })

  it('rejects fake or incomplete manifests without real_capture', () => {
    const wrongName = manifestFixture({ name: 'not-screen-demo' })
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      manifest: { ...manifestFixture(), name: 'screen-demo', manifest: wrongName },
    }), options), 'SCREEN_DEMO_MANIFEST_INVALID')

    const missingHash = manifestFixture()
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      manifest: { ...missingHash, manifestHash: 'short' },
    }), options), 'SCREEN_DEMO_MANIFEST_INVALID')

    const noRealCapture = manifestFixture({
      production_modes: [{ name: 'synthetic_terminal', description: 'x', required_tools: ['remotion'], optional_tools: [] }],
    })
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      manifest: { ...manifestFixture(), manifest: noRealCapture },
    }), options), 'SCREEN_DEMO_MANIFEST_INVALID')
  })

  it('builds a real manual upload extraction with auto narration, zoom, highlight and redactions', () => {
    const input = baseInput({
      title: '示例软件产品演示',
      steps: [
        {
          title: '打开设置',
          instruction: '点击侧边栏设置入口',
          startSec: 0,
          endSec: 2,
          zoom: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
          highlight: { x: 0.6, y: 0.2, width: 0.2, height: 0.1 },
        },
        { title: '导出结果', instruction: '点击导出按钮生成报告', startSec: 2, endSec: 5, narrationText: '最后点击导出按钮' },
      ],
      redactions: [
        { startSec: 0, endSec: 5, x: 0.7, y: 0.05, width: 0.25, height: 0.1 },
        { startSec: 1, x: 0.05, y: 0.8, width: 0.2, height: 0.1, style: 'blur', reason: '遮盖账号' },
      ],
    })
    const { source, extraction } = buildScreenDemoImport(input, options)
    expect(extraction.version).toBe('1.0')
    expect(extraction.pipeline).toBe('screen-demo')
    expect(extraction.projectTitle).toBe('示例软件产品演示')
    expect(extraction.recording.sha256).toBe(SHA)
    expect(extraction.recording.isUserRecording).toBe(true)
    expect(extraction.recording.aiSimulatedUi).toBe(false)
    expect(extraction.capture).toEqual({
      mode: 'manual_upload',
      tool: null,
      permissionGranted: null,
      note: expect.stringContaining('手动上传真实录屏'),
    })
    expect(extraction.steps).toHaveLength(2)
    expect(extraction.steps[0]).toMatchObject({
      id: 'step-01',
      order: 1,
      title: '打开设置',
      instruction: '点击侧边栏设置入口',
      narrationText: '打开设置。点击侧边栏设置入口',
      startSec: 0,
      endSec: 2,
      durationSec: 2,
      zoom: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
      highlight: { x: 0.6, y: 0.2, width: 0.2, height: 0.1 },
    })
    expect(extraction.steps[1].narrationText).toBe('最后点击导出按钮')
    expect(extraction.redactions).toHaveLength(2)
    expect(extraction.redactions[0]).toMatchObject({ id: 'mask-01', style: 'solid', startSec: 0, endSec: 5, reason: '敏感信息遮蔽' })
    expect(extraction.redactions[1]).toMatchObject({ id: 'mask-02', style: 'blur', startSec: 1, endSec: 5, reason: '遮盖账号' })
    expect(extraction.privacy).toMatchObject({
      regionRedactionCount: 2,
      solidRedactionCount: 1,
      blurRedactionCount: 1,
      textRedactionCount: 0,
      sensitiveValuesStored: false,
    })
    expect(extraction.narration).toMatchObject({
      enabled: true,
      language: 'zh-CN',
      provider: 'windows-sapi',
      autoGenerated: true,
      textRedactionCount: 0,
    })
    expect(extraction.visualPolicy).toBe('real_user_recording_only')
    expect(extraction.aiSimulatedUiUsed).toBe(false)
    expect(extraction.estimatedDurationSec).toBe(5)
    expect(extraction.paidCalls).toBe(false)
    expect(extraction.remoteCalls).toBe(0)
    expect(extraction.networkUsed).toBe(false)
    expect(source.type).toBe('screen_demo')
    expect(source.id).toMatch(/^screen-demo:aaaaaaaaaaaa:[a-f0-9]{12}$/)
    expect(source.revision).toBe(1)
    expect(source.assets?.[0]).toMatchObject({ assetId: 'asset-recording-1', kind: 'video', sha256: SHA, licenseStatus: 'not_declared' })
    expect(extraction.warnings.some((item) => item.includes('手动上传录屏'))).toBe(true)
    expect(extraction.warnings.some((item) => item.includes('原始录屏音频'))).toBe(true)
  })

  it('requires explicit permission for approved capture tools, lists manifest tools and supports fallback', () => {
    const noPermission = expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      captureMode: 'approved_tool',
      captureTool: 'screen_recorder',
      capturePermission: false,
    }), options), 'SCREEN_DEMO_CAPTURE_PERMISSION_REQUIRED')
    expect(noPermission.details).toEqual({ captureTool: 'screen_recorder', fallbackMode: 'manual_upload' })
    expect(noPermission.message).toContain('手动上传录屏')

    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      captureMode: 'approved_tool',
      captureTool: 'unknown_tool',
      capturePermission: true,
    }), options), 'SCREEN_DEMO_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      captureMode: 'approved_tool',
      captureTool: 'screen_recorder',
      capturePermission: undefined,
    }), options), 'SCREEN_DEMO_CAPTURE_PERMISSION_REQUIRED')

    const approved = buildScreenDemoImport(baseInput({
      captureMode: 'approved_tool',
      captureTool: 'playwright-recording',
      capturePermission: true,
    }), options)
    expect(approved.extraction.capture).toMatchObject({
      mode: 'approved_tool',
      tool: 'playwright-recording',
      permissionGranted: true,
    })
    expect(approved.extraction.capture.note).toContain('不静默启动捕获工具')
    expect(approved.source.assets?.[0].attribution).toBe('playwright-recording')
  })

  it('validates steps, timings, regions and recording limits', () => {
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({ steps: [] }), options), 'SCREEN_DEMO_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      steps: [{ title: 'a', instruction: 'b', startSec: 0, endSec: 0.1 }],
    }), options), 'SCREEN_DEMO_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      steps: [{ title: 'a', instruction: 'b', startSec: 4, endSec: 7 }],
    }), options), 'SCREEN_DEMO_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      steps: [
        { title: 'a', instruction: 'b', startSec: 0, endSec: 3 },
        { title: 'c', instruction: 'd', startSec: 2, endSec: 5 },
      ],
    }), options), 'SCREEN_DEMO_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      steps: [{ title: 'a', instruction: 'b', startSec: 0, endSec: 2, zoom: { x: 0.8, y: 0, width: 0.5, height: 0.5 } }],
    }), options), 'SCREEN_DEMO_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      redactions: [{ startSec: 0, endSec: 9, x: 0.1, y: 0.1, width: 0.2, height: 0.2 }],
    }), options), 'SCREEN_DEMO_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      captureMode: 'auto_capture',
    }), options), 'SCREEN_DEMO_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({
      recording: recordingFixture({ assetId: 'other-asset' }),
    }), options), 'SCREEN_DEMO_ASSET_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput(), {
      lookupAsset: () => assetFixture({ deleted: true, readable: false }),
    }), 'SCREEN_DEMO_ASSET_INVALID')
    expectScreenDemoError(() => buildScreenDemoImport(baseInput(), {
      lookupAsset: () => assetFixture({ mimeType: 'image/png' }),
    }), 'SCREEN_DEMO_ASSET_INVALID')
  })

  it('automatic text redaction replaces secrets, tokens, paths and contacts without storing raw values', () => {
    const secret = 'sk-' + 'test1234567890abcdefSECRET'
    const github = 'ghp' + '_' + 'abcdefghijklmnopqrstuvwxyz0123456789'
    const jwt = 'eyJ' + 'hbGciOiJIUzI1NiJ9.' + 'eyJzdWIiOiIxMjM0NTY3ODkwIn0.' + 'abcdefghijklmnop'
    const email = 'alice' + '@example.com'
    const phone = '138' + '0013' + '8000'
    const winPath = ['C:', 'Users', 'Alice', 'project'].join('\\')
    const text = `key=${secret} token:${github} jwt ${jwt} 联系 ${email} ${phone} 路径 ${winPath}`
    const redacted = redactSensitiveText(text)
    expect(redacted.count).toBeGreaterThanOrEqual(5)
    expect(redacted.text).not.toContain(secret)
    expect(redacted.text).not.toContain(github)
    expect(redacted.text).not.toContain(jwt)
    expect(redacted.text).not.toContain(email)
    expect(redacted.text).not.toContain(phone)
    expect(redacted.text).not.toContain('Alice')
    expect(redacted.text).toContain('[密钥已遮蔽]')
    expect(redacted.text).toContain('[邮箱已遮蔽]')
    expect(redacted.text).toContain('[手机号已遮蔽]')
    expect(redacted.text).toContain('[用户目录已遮蔽]')
    expect(redacted.categories).toEqual(expect.arrayContaining(['api_key', 'github_token', 'jwt', 'email', 'phone', 'user_path']))

    const { extraction } = buildScreenDemoImport(baseInput({
      title: `演示 ${secret}`,
      notes: `备注包含 ${email}`,
      steps: [
        { title: `输入密钥 ${secret}`, instruction: `访问 ${winPath}`, startSec: 0, endSec: 2, narrationText: `邮箱 ${email}` },
        { title: '导出', instruction: `使用 ${github}`, startSec: 2, endSec: 4 },
      ],
      redactions: [{ startSec: 0, endSec: 4, x: 0.1, y: 0.1, width: 0.2, height: 0.2, reason: `隐藏 ${phone}` }],
    }), options)
    const serialized = JSON.stringify(extraction)
    expect(serialized).not.toContain(secret)
    expect(serialized).not.toContain(github)
    expect(serialized).not.toContain(email)
    expect(serialized).not.toContain('Alice')
    expect(serialized).not.toContain(phone)
    expect(extraction.privacy.textRedactionCount).toBeGreaterThanOrEqual(6)
    expect(extraction.narration.textRedactionCount).toBe(extraction.privacy.textRedactionCount)
    expect(extraction.steps[0].textRedactionCount).toBeGreaterThan(0)
    expect(extraction.notes).not.toContain(email)
    expect(extraction.warnings.some((item) => item.includes('疑似敏感信息'))).toBe(true)
  })

  it('supports disabled narration and rejects invalid narration language', () => {
    const disabled = buildScreenDemoImport(baseInput({
      narrationEnabled: false,
      narrationLanguage: 'zh-CN',
    }), options)
    expect(disabled.extraction.narration).toMatchObject({
      enabled: false,
      provider: 'windows-sapi',
      autoGenerated: true,
    })
    expect(disabled.extraction.warnings.some((item) => item.includes('已关闭自动旁白'))).toBe(true)
    expectScreenDemoError(() => buildScreenDemoImport(baseInput({ narrationLanguage: 'fr-FR' }), options), 'SCREEN_DEMO_INVALID')
  })
})
