import { ArrowSquareOut, Copy, MagnifyingGlass, Sparkle, X } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { copyPromptText } from '../../promptLibrary/catalog'
import {
  filterMusePrompts,
  loadMusePromptCatalog,
  musePromptCategories,
  type MusePromptCatalog,
  type MusePromptEntry,
} from './catalog'

type PickerTone = 'info' | 'success' | 'warning'

export function MusePoster({ url, className }: { url: string | null; className: string }) {
  const [failed, setFailed] = useState(false)
  if (!url || failed) return <span className={className} data-empty aria-hidden="true" />
  return (
    <img
      className={className}
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
    />
  )
}

function durationLabel(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 1) return null
  return `${Math.round(seconds * 10) / 10} 秒`
}

export function MusePromptMeta({ entry }: { entry: MusePromptEntry }) {
  const duration = durationLabel(entry.durationSec)
  return (
    <>
      {entry.category && <span className="pa-promptlib-badge" data-soft>{entry.category}</span>}
      {entry.aspectRatio && <span className="pa-promptlib-badge" data-soft>{entry.aspectRatio}</span>}
      {duration && <span className="pa-promptlib-badge" data-soft>{duration}</span>}
      {entry.referenceRequired && <span className="pa-promptlib-badge">需参考图</span>}
    </>
  )
}

export interface MusePromptPickerProps {
  open: boolean
  onClose: () => void
  /** 返回 false 表示取消套用（例如替换当前提示词时点了取消），弹窗保持打开。 */
  onApply: (entry: MusePromptEntry) => boolean | void
  onToast?: (message: string, tone?: PickerTone) => void
  applyLabel?: string
}

export function MusePromptPicker({ open, onClose, onApply, onToast, applyLabel = '使用此提示词' }: MusePromptPickerProps) {
  const [data, setData] = useState<MusePromptCatalog | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [selectedSlug, setSelectedSlug] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setCategory('')
    setSelectedSlug('')
    setError(null)
    let cancelled = false
    setLoading(true)
    loadMusePromptCatalog()
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : '提示词库加载失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    const focusTimer = window.setTimeout(() => searchRef.current?.focus(), 0)
    return () => {
      cancelled = true
      window.clearTimeout(focusTimer)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const entries = data?.entries ?? []
  const categories = useMemo(() => musePromptCategories(entries), [entries])
  const filtered = useMemo(() => filterMusePrompts(entries, { query, category }), [entries, query, category])
  const selected = filtered.find((item) => item.slug === selectedSlug) ?? filtered[0] ?? null

  if (!open) return null

  const handleCopy = async (entry: MusePromptEntry) => {
    try {
      await copyPromptText(entry.prompt)
      onToast?.('提示词已复制到剪贴板', 'success')
    } catch {
      onToast?.('复制失败，请手动选择文本复制', 'warning')
    }
  }

  const handleApply = (entry: MusePromptEntry) => {
    const result = onApply(entry)
    if (result !== false) onClose()
  }

  return (
    <div
      className="pa-modal-backdrop pa-muse-picker-backdrop"
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="pa-modal pa-muse-picker" role="dialog" aria-modal="true" aria-labelledby="pa-muse-picker-title">
        <div className="pa-modal__head">
          <h3 id="pa-muse-picker-title">Muse 视频提示词库</h3>
          <button type="button" className="pa-icon-button" aria-label="关闭提示词库" onClick={onClose}>
            <X aria-hidden="true" size={19} />
          </button>
        </div>
        <div className="pa-muse-picker__toolbar">
          <div className="pa-promptlib-search" role="search">
            <MagnifyingGlass aria-hidden="true" size={17} />
            <label className="pa-visually-hidden" htmlFor="pa-muse-picker-search">搜索 Muse 提示词</label>
            <input
              id="pa-muse-picker-search"
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索标题、提示词、标签、作者…"
            />
          </div>
          {data && (
            <span className="pa-muse-picker__sync">
              共 {filtered.length} 条 · 数据版本 {String(data.manifest.museVersion).slice(0, 8)} · {String(data.manifest.generatedAt).slice(0, 10)} 同步
            </span>
          )}
        </div>
        {data && (
          <div className="pa-promptlib-chips pa-muse-picker__chips" role="group" aria-label="提示词分类筛选">
            <button type="button" className="pa-promptlib-chip" data-active={!category} onClick={() => setCategory('')}>
              全部 <span>{entries.length}</span>
            </button>
            {categories.map((item) => (
              <button
                key={item.label}
                type="button"
                className="pa-promptlib-chip"
                data-active={category === item.label}
                onClick={() => setCategory(item.label)}
              >
                {item.label} <span>{item.count}</span>
              </button>
            ))}
          </div>
        )}
        <div className="pa-muse-picker__body">
          {loading && <p className="pa-muse-picker__state" role="status">正在加载提示词库…</p>}
          {!loading && error && (
            <p className="pa-muse-picker__state" role="alert">提示词库加载失败：{error}</p>
          )}
          {!loading && !error && data && filtered.length === 0 && (
            <p className="pa-muse-picker__state">没有匹配的提示词，换个关键词或分类试试。</p>
          )}
          {!loading && !error && data && filtered.length > 0 && (
            <>
              <div className="pa-muse-picker__list" aria-label="Muse 提示词列表">
                {filtered.map((entry) => {
                  const active = selected?.slug === entry.slug
                  return (
                    <button
                      key={entry.slug}
                      type="button"
                      className="pa-muse-picker__item"
                      data-active={active}
                      aria-pressed={active}
                      onClick={() => setSelectedSlug(entry.slug)}
                    >
                      <MusePoster key={entry.slug} url={entry.posterUrl} className="pa-muse-picker__thumb" />
                      <span className="pa-muse-picker__item-copy">
                        <span className="pa-muse-picker__item-title">{entry.title}</span>
                        <span className="pa-promptlib-card__meta">
                          <MusePromptMeta entry={entry} />
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
              {selected && (
                <div className="pa-muse-picker__detail">
                  <div className="pa-muse-picker__detail-head">
                    <h4>{selected.title}</h4>
                    <div className="pa-promptlib-card__meta">
                      <MusePromptMeta entry={selected} />
                    </div>
                    <p className="pa-muse-picker__source">
                      {selected.author && <span>作者 {selected.author}</span>}
                      {selected.license && <span>许可 {selected.license}</span>}
                      <a href={selected.siteUrl} target="_blank" rel="noopener noreferrer">
                        原页面 <ArrowSquareOut aria-hidden="true" size={13} />
                      </a>
                      {selected.originalUrl && (
                        <a href={selected.originalUrl} target="_blank" rel="noopener noreferrer">
                          原帖 <ArrowSquareOut aria-hidden="true" size={13} />
                        </a>
                      )}
                    </p>
                    {selected.referenceRequired && (
                      <p className="pa-muse-picker__note">该案例为参考图模板：使用后需要上传参考图或从素材库选取。</p>
                    )}
                  </div>
                  <div className="pa-promptlib-detail__prompt">
                    <div className="pa-promptlib-detail__prompt-label">提示词全文（{selected.prompt.length} 字）</div>
                    <pre>{selected.prompt}</pre>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        <div className="pa-modal__footer pa-muse-picker__footer">
          {selected && <span className="pa-muse-picker__selected" title={selected.title}>已选：{selected.title}</span>}
          <button type="button" className="pa-secondary-button" disabled={!selected} onClick={() => { if (selected) void handleCopy(selected) }}>
            <Copy aria-hidden="true" size={16} />复制提示词
          </button>
          <button type="button" className="pa-primary-button" disabled={!selected} onClick={() => { if (selected) handleApply(selected) }}>
            <Sparkle aria-hidden="true" size={16} weight="fill" />{applyLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
