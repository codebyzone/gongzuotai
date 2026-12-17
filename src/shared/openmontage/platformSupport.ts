export type OpenMontagePlatformSupportStatus = 'supported' | 'experimental' | 'unsupported'

export interface OpenMontagePlatformSupport {
  platform: NodeJS.Platform
  arch: string
  key: string
  displayName: string
  status: OpenMontagePlatformSupportStatus
  label: string
  note: string
}

const PLATFORM_DISPLAY_NAMES: Record<string, string> = {
  win32: 'Windows',
  darwin: 'macOS',
  linux: 'Linux',
}

const STATUS_LABELS: Record<OpenMontagePlatformSupportStatus, string> = {
  supported: '首版支持',
  experimental: '实验性（未实机验证）',
  unsupported: '不支持',
}

const NOTES: Record<OpenMontagePlatformSupportStatus, string> = {
  supported: '已在 Windows 实机 Harness Electron 验证插件安装/更新、引擎安装/取消/恢复与真实渲染。',
  experimental: '已配置固定校验值的隔离 Node 分发，但尚未在该平台实机验证，仅供实验使用。',
  unsupported: '当前平台暂无固定校验值的隔离 Node 分发，无法安装 OpenMontage 引擎；插件其余功能仍可使用。',
}

export function describeOpenMontagePlatformSupport(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): OpenMontagePlatformSupport {
  const key = `${platform}-${arch}`
  const status: OpenMontagePlatformSupportStatus = key === 'win32-x64'
    ? 'supported'
    : key === 'darwin-arm64' || key === 'linux-x64'
      ? 'experimental'
      : 'unsupported'
  const displayName = PLATFORM_DISPLAY_NAMES[platform] ?? platform
  return {
    platform,
    arch,
    key,
    displayName,
    status,
    label: `${displayName} ${arch} · ${STATUS_LABELS[status]}`,
    note: NOTES[status],
  }
}
