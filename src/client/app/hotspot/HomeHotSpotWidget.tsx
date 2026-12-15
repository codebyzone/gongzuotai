/**
 * 首页「今日热点雷达」只读小组件：仅读取本机缓存前 5 条，绝不产生付费调用。
 */

import { useEffect, useState } from 'react'
import { HOT_PLATFORM_LABELS, type HotListResult, type HotPlatform } from '../../../shared/hotspot/types'
import { getHotSpotList } from '../hostClient'
import { SectionHeading } from '../primitives'
import hotspotStyles from './hotspot.css?raw'

export function HomeHotSpotWidget({ onNavigate }: { onNavigate: () => void }) {
  const [result, setResult] = useState<HotListResult | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    getHotSpotList({ kind: 'aggregate', range: 'today' })
      .then((res) => { if (!cancelled) setResult(res) })
      .catch(() => { if (!cancelled) setResult(null) })
      .finally(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [])

  const items = result?.items ?? []

  return (
    <>
      <style>{hotspotStyles}</style>
      <section className="pa-panel pa-home-hotspot">
        <SectionHeading title="今日爆款文章" action="查看全部" onAction={onNavigate} />
        {!loaded ? (
          <p className="pa-home-hotspot__hint" role="status" aria-live="polite">正在读取本机热点缓存…</p>
        ) : items.length === 0 ? (
          <p className="pa-home-hotspot__hint">今日全网热点暂无本地缓存。进入爆款文章可查看分平台热榜，或确认后刷新（按调用计费）。</p>
        ) : (
          <ul className="pa-home-hotspot__list">
            {items.slice(0, 5).map((topic) => (
              <li key={topic.id} className="pa-home-hotspot__row">
                <span className="pa-home-hotspot__order">{String(topic.order).padStart(2, '0')}</span>
                <button type="button" className="pa-home-hotspot__copy" onClick={onNavigate} title={`查看「${topic.title}」`}>
                  {topic.title}
                </button>
                <span className="pa-home-hotspot__meta">
                  {topic.platforms.slice(0, 3).map((name) => HOT_PLATFORM_LABELS[name as HotPlatform] ?? name).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
