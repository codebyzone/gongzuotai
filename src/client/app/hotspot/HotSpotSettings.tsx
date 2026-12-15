/**
 * 热点数据源（RedFox）配置表单：状态摘要、开关、密钥、测试连接、缓存时长与日预算。
 * 设置卡片与热点雷达页的「数据源设置」弹窗共用本组件。
 */

import { ArrowSquareOut, FloppyDisk, Gauge, Key, Lightning, Trash, WarningCircle } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import type { RedFoxSummary } from '../../../shared/hotspot/types'
import {
  getHotSpotList,
  getHotSpotSettings,
  testHotSpotConnection,
  updateHotSpotSettings,
} from '../hostClient'
import type { ToastState } from '../primitives'

export function HotSpotConfigForm({ onToast }: { onToast: (message: string, tone?: ToastState['tone']) => void }) {
  const [summary, setSummary] = useState<RedFoxSummary | null>(null)
  const [usage, setUsage] = useState<{ attemptedToday: number; dailyLimit: number } | null>(null)
  const [hostError, setHostError] = useState('')
  const [keyInput, setKeyInput] = useState('')
  const [ttl, setTtl] = useState<30 | 60 | 120>(60)
  const [dailyLimit, setDailyLimit] = useState(20)
  const [busy, setBusy] = useState<'toggle' | 'key' | 'clear' | 'test' | 'ttl' | 'limit' | ''>('')

  const load = useCallback(async () => {
    try {
      const [nextSummary, list] = await Promise.all([
        getHotSpotSettings(),
        getHotSpotList({ kind: 'aggregate', range: 'today' }).catch(() => null),
      ])
      setSummary(nextSummary)
      setTtl(nextSummary.cacheTtlMinutes)
      setDailyLimit(nextSummary.dailyLimit)
      setUsage(list ? list.usage : null)
      setHostError('')
    } catch (cause) {
      setHostError(cause instanceof Error ? cause.message : '无法读取热点数据源设置')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const apply = async (kind: NonNullable<typeof busy>, patch: Parameters<typeof updateHotSpotSettings>[0]) => {
    setBusy(kind)
    try {
      const next = await updateHotSpotSettings(patch)
      setSummary(next)
      onToast('热点数据源设置已保存', 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '保存失败', 'warning')
    } finally {
      setBusy('')
    }
  }

  const saveKey = async () => {
    if (!keyInput.trim()) {
      onToast('请输入 RedFox API Key', 'warning')
      return
    }
    await apply('key', { apiKey: keyInput.trim() })
    setKeyInput('')
  }

  const clearKey = async () => {
    if (!window.confirm('确定清除已保存的 RedFox API Key 吗？清除后热点数据源将被停用，本地缓存与收藏会保留。')) return
    await apply('clear', { clearApiKey: true })
  }

  const testConnection = async () => {
    if (!window.confirm('测试连接会向 RedFox 发起一次真实聚合请求，可能产生少量费用（按调用计费）。确定继续吗？')) return
    setBusy('test')
    try {
      const list = await testHotSpotConnection()
      setUsage(list.usage)
      onToast(`连接成功：本次拉取到 ${list.items.length} 条今日热点`, 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '测试失败', 'warning')
    } finally {
      setBusy('')
    }
  }

  if (!summary) {
    return (
      <div className="pa-hot__config">
        {hostError ? (
          <p className="pa-hot__banner" data-tone="danger" role="alert">
            <WarningCircle aria-hidden="true" size={17} />
            <span>无法连接到本地服务：{hostError}</span>
            <button type="button" className="pa-hot__btn" onClick={() => void load()}>重试</button>
          </p>
        ) : (
          <div className="pa-hot__spinner" role="status" aria-live="polite"><span className="pa-hot__spinner-dot" aria-hidden="true" />正在读取热点数据源设置…</div>
        )}
      </div>
    )
  }

  return (
    <div className="pa-hot__config">
      <div className="pa-hot__config-row">
        <div className="pa-hot__config-copy">
          <strong>启用热点数据源</strong>
          <p>关闭后爆款文章与公众号「爆款文章」来源只读本地缓存，不再产生调用。</p>
        </div>
        <label className="pa-hot__toggle">
          <input
            type="checkbox"
            checked={summary.enabled}
            disabled={busy === 'toggle'}
            onChange={(event) => void apply('toggle', { enabled: event.target.checked })}
            aria-label="启用热点数据源"
          />
          <span className="pa-hot__toggle-track" aria-hidden="true"><span className="pa-hot__toggle-thumb" /></span>
        </label>
      </div>

      <div className="pa-hot__config-row">
        <div className="pa-hot__config-copy">
          <strong>RedFox API Key</strong>
          <p>
            {summary.hasApiKey ? '已配置密钥（不会显示明文）。' : '尚未配置密钥，无法刷新热点。'}
            {' '}密钥仅保存在本机 Host SQLite，不随仓库提交。
          </p>
        </div>
        <div className="pa-hot__key-line">
          <input
            className="pa-hot__input"
            type="password"
            value={keyInput}
            onChange={(event) => setKeyInput(event.target.value)}
            placeholder={summary.hasApiKey ? '输入新密钥以替换' : '粘贴 RedFox API Key'}
            aria-label="RedFox API Key"
            autoComplete="off"
          />
          <button type="button" className="pa-hot__btn" data-primary="true" onClick={() => void saveKey()} disabled={busy === 'key' || !keyInput.trim()}>
            <FloppyDisk aria-hidden="true" size={15} />{busy === 'key' ? '保存中…' : '保存密钥'}
          </button>
          <button
            type="button"
            className="pa-hot__source-link"
            onClick={() => window.open('https://redfox.hk/dashboard/keys', '_blank', 'noopener,noreferrer')}
            title="前往 RedFox 官网获取 API Key（注册登录后在控制台密钥管理中创建）"
          >
            获取密钥<ArrowSquareOut aria-hidden="true" size={15} />
          </button>
          {summary.hasApiKey && (
            <button type="button" className="pa-hot__btn" data-danger="true" onClick={() => void clearKey()} disabled={busy === 'clear'}>
              <Trash aria-hidden="true" size={15} />清除
            </button>
          )}
        </div>
      </div>

      <div className="pa-hot__config-row">
        <div className="pa-hot__config-copy">
          <strong>测试连接</strong>
          <p>向 RedFox 发起一次真实聚合请求（可能计费），成功后写入今日缓存。</p>
        </div>
        <button type="button" className="pa-hot__btn" onClick={() => void testConnection()} disabled={busy === 'test' || !summary.hasApiKey}>
          <Lightning aria-hidden="true" size={15} />{busy === 'test' ? '测试中…' : '测试连接'}
        </button>
      </div>

      <div className="pa-hot__config-row">
        <div className="pa-hot__config-copy">
          <strong>缓存时长</strong>
          <p>相同榜单在缓存有效期内直接复用，不重复计费。</p>
        </div>
        <div className="pa-hot__config-side">
          <Gauge aria-hidden="true" size={17} color="var(--pa-muted)" />
          <select
            className="pa-hot__select"
            value={ttl}
            aria-label="缓存时长"
            disabled={busy === 'ttl'}
            onChange={(event) => {
              const next = Number(event.target.value) as 30 | 60 | 120
              setTtl(next)
              void apply('ttl', { cacheTtlMinutes: next })
            }}
          >
            <option value={30}>30 分钟</option>
            <option value={60}>60 分钟</option>
            <option value={120}>120 分钟</option>
          </select>
        </div>
      </div>

      <div className="pa-hot__config-row">
        <div className="pa-hot__config-copy">
          <strong>每日调用预算</strong>
          <p>到达上限后当天不再发起上游请求（北京时间 00:00 重置）。</p>
        </div>
        <div className="pa-hot__config-side">
          <Key aria-hidden="true" size={17} color="var(--pa-muted)" />
          <input
            className="pa-hot__input"
            type="number"
            min={1}
            max={200}
            value={dailyLimit}
            aria-label="每日调用预算"
            disabled={busy === 'limit'}
            onChange={(event) => setDailyLimit(Math.max(1, Math.min(200, Math.round(Number(event.target.value) || 20))))}
            onBlur={() => {
              if (dailyLimit !== summary.dailyLimit) void apply('limit', { dailyLimit })
            }}
          />
          <span className="pa-hot__field-hint">
            {usage ? `今日已调用 ${usage.attemptedToday} / ${usage.dailyLimit} 次` : '今日用量读取中…'}
          </span>
        </div>
      </div>
    </div>
  )
}

/** 设置中心卡片包装：摘要 + 可展开的配置表单。 */
export function HotSpotSettings({ onToast }: { onToast: (message: string, tone?: ToastState['tone']) => void }) {
  const [open, setOpen] = useState(false)
  const [summary, setSummary] = useState<RedFoxSummary | null>(null)

  useEffect(() => {
    let cancelled = false
    getHotSpotSettings()
      .then((next) => { if (!cancelled) setSummary(next) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [open])

  return (
    <section className="pa-panel pa-setting-card pa-hot-settings-card">
      <div className="pa-setting-card__icon"><Lightning aria-hidden="true" size={23} /></div>
      <div>
        <h2>热点数据源（RedFox）</h2>
        <p>
          {summary
            ? `${summary.enabled ? '已启用' : '未启用'}${summary.hasApiKey ? ' · 已配置密钥' : ' · 未配置密钥'}，缓存 ${summary.cacheTtlMinutes} 分钟，每日预算 ${summary.dailyLimit} 次`
            : '全网热点与分平台热榜，按调用计费，仅保存在本机'}
        </p>
      </div>
      <button type="button" className="pa-secondary-button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? '收起' : '配置'}
      </button>
      {open && (
        <div className="pa-hot-settings-card__body">
          <HotSpotConfigForm onToast={onToast} />
        </div>
      )}
    </section>
  )
}
