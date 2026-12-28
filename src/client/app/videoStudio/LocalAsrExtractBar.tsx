import { Waveform } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import {
  getOpenMontageLocalAsrStatus,
  transcribeAssetWithLocalAsr,
  type OpenMontageLocalAsrStatus,
} from '../hostClient'
import type { ToastState } from '../primitives'

/**
 * 本机离线 Whisper 字幕提取条：
 * - 打开时只读探测本机 Whisper 可用性（零付费、零外网）；
 * - 检测到可用引擎且已上传音视频素材时，一键提取标准 SRT 填回转录框；
 * - 未检测到可用引擎时诚实禁用并给出明确的本机安装指引，不伪造结果。
 */
export function LocalAsrExtractBar({
  open,
  assetId,
  language,
  disabled,
  onExtracted,
  onToast,
}: {
  open: boolean
  assetId: string | null
  language?: string
  disabled?: boolean
  onExtracted: (srt: string) => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}) {
  const [status, setStatus] = useState<OpenMontageLocalAsrStatus | null>(null)
  const [probing, setProbing] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [probeNonce, setProbeNonce] = useState(0)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setProbing(true)
    getOpenMontageLocalAsrStatus()
      .then((res) => { if (!cancelled) setStatus(res) })
      .catch(() => { if (!cancelled) setStatus(null) })
      .finally(() => { if (!cancelled) setProbing(false) })
    return () => { cancelled = true }
  }, [open, probeNonce])

  const copyCommand = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command)
      onToast('安装命令已复制', 'success')
    } catch {
      onToast('复制失败，请手动选择命令文本', 'warning')
    }
  }

  const handleExtract = async () => {
    if (!assetId || extracting || !status?.available) return
    setExtracting(true)
    try {
      const result = await transcribeAssetWithLocalAsr({
        assetId,
        language: language && language !== 'auto' ? language : 'auto',
      })
      onExtracted(result.srt)
      onToast(`本机 ${result.backend} 提取完成（共 ${result.segmentCount} 段，用时 ${(result.durationMs / 1000).toFixed(1)}s）`, 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '本机离线语音转写失败', 'warning')
    } finally {
      setExtracting(false)
    }
  }

  const canRun = Boolean(assetId && status?.available && !disabled && !extracting && !probing)

  return (
    <div className="pa-media__card" data-testid="local-asr-bar">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <strong>本机离线 Whisper 提取字幕（可选 · 零付费）</strong>
          <p className="pa-media__hint" style={{ margin: '4px 0 0' }}>
            {probing
              ? '正在探测本机离线 Whisper 引擎…'
              : status?.available
                ? `已就绪：${status.activeBackend}（全程本机离线转写，结果填入下方转录框供你核对）`
                : status?.installHint ?? '未能连接到本地 ASR 探测接口（请确认插件 Host 已启用）。'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="pa-vstudio__btn"
            disabled={probing || extracting}
            onClick={() => setProbeNonce((n) => n + 1)}
            title="重新探测本机离线 Whisper 引擎"
            data-testid="local-asr-recheck-btn"
          >
            <Waveform aria-hidden="true" size={16} />
            {probing ? '检测中…' : '重新检测'}
          </button>
          <button
            type="button"
            className="pa-vstudio__btn"
            disabled={!canRun}
            onClick={() => void handleExtract()}
            title={!assetId ? '请先上传源视频/音频素材' : !status?.available ? '本机未安装 Whisper 引擎' : '用本机离线 Whisper 提取标准 SRT 时间码'}
            data-testid="local-asr-extract-btn"
          >
            <Waveform aria-hidden="true" size={16} />
            {extracting ? '正在本机转写…' : '本机 Whisper 提取字幕'}
          </button>
        </div>
      </div>
      {open && !probing && status && !status.available && (
        <div className="pa-media__card" data-testid="local-asr-install-guide" style={{ marginTop: 10 }}>
          <strong>Windows 一键安装 / 检测指引（全程本机离线，不调用付费 API）</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
            {(status.installCommands ?? []).map((item) => (
              <div key={item.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="pa-media__hint" style={{ margin: 0 }}>{item.label}：<code>{item.command}</code></span>
                <button type="button" className="pa-vstudio__btn" onClick={() => void copyCommand(item.command)} data-testid={`local-asr-copy-${item.key}`}>
                  复制命令
                </button>
              </div>
            ))}
          </div>
          <p className="pa-media__hint" style={{ margin: '8px 0 0' }}>
            推荐顺序：先执行第一项安装 faster-whisper，再点击「重新检测」；首次转写会自动下载 Whisper 模型，离线使用前请先联网完成一次模型缓存。podcast-repurpose 仍要求每段转录带明确说话人标注，识别后请核对并按模板补充。
          </p>
        </div>
      )}
    </div>
  )
}
