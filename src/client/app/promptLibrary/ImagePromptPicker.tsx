import { ArrowSquareOut, Copy, MagnifyingGlass, Sparkle, X } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  copyPromptText,
  imageCandidates,
  promptPresetOf,
  PROMPT_IMAGE_BASE,
  type CatalogEntry,
  type DatasetManifest,
  type PromptCollection,
} from './catalog'
import { fetchPromptCatalogPage } from '../hostClient/catalogs'

type PickerTone = 'info' | 'success' | 'warning'
type PickerCollection = 'all' | PromptCollection

const PAGE_SIZE = 60

const COLLECTION_LABELS: Record<PickerCollection, string> = {
  all: '全部图片',
  prompts: '经典提示词',
  'gpt-image-2': 'GPT-Image-2 案例',
}

function sourceUrl(entry: CatalogEntry): string | null {
  const url = entry.source?.url
  if (!url || !/^https?:\/\//i.test(url)) return null
  return url
}

function PromptThumb({ entry, className }: { entry: CatalogEntry; className: string }) {
  const urls = useMemo(() => imageCandidates(entry.images, PROMPT_IMAGE_BASE), [entry])
  const [index, setIndex] = useState(0)
  if (index >= urls.length) return <span className={className} data-empty aria-hidden="true" />
  return (
    <img
      className={className}
      src={urls[index]}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setIndex((current) => current + 1)}
    />
  )
}

function DetailImage({ image, alt }: { image: string; alt: string }) {
  const urls = useMemo(() => imageCandidates([image], PROMPT_IMAGE_BASE), [image])
  const [index, setIndex] = useState(0)
  if (index >= urls.length) return null
  return (
    <img
      src={urls[index]}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setIndex((current) => current + 1)}
    />
  )
}

function PromptDetailImages({ entry }: { entry: CatalogEntry }) {
  const images = entry.images.slice(0, 2)
  if (images.length === 0) return null
  return (
    <div className="pa-image-picker__detail-images" aria-label="提示词配图">
      {images.map((image, index) => (
        <DetailImage key={`${image}-${index}`} image={image} alt={`配图 ${index + 1}`} />
      ))}
    </div>
  )
}

export interface ImagePromptPickerProps {
  open: boolean
  onClose: () => void
  /** 返回 false 表示取消套用（例如替换当前提示词时点了取消），弹窗保持打开。 */
  onApply: (entry: CatalogEntry) => boolean | void
  onToast?: (message: string, tone?: PickerTone) => void
  applyLabel?: string
}

export function ImagePromptPicker({ open, onClose, onApply, onToast, applyLabel = '使用此提示词' }: ImagePromptPickerProps) {
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [collection, setCollection] = useState<PickerCollection>('all')
  const [category, setCategory] = useState('')
  const [selectedKey, setSelectedKey] = useState('')
  const [items, setItems] = useState<CatalogEntry[]>([])
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState<Record<PromptCollection, number>>({ prompts: 0, 'gpt-image-2': 0 })
  const [categories, setCategories] = useState<{ label: string; count: number }[]>([])
  const [manifest, setManifest] = useState<DatasetManifest | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setDebouncedQuery('')
    setCollection('all')
    setCategory('')
    setSelectedKey('')
    const focusTimer = window.setTimeout(() => searchRef.current?.focus(), 0)
    return () => window.clearTimeout(focusTimer)
  }, [open])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 150)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchPromptCatalogPage({
      collection,
      category: collection === 'gpt-image-2' ? category : '',
      q: debouncedQuery,
      offset: 0,
      limit: PAGE_SIZE,
    })
      .then((page) => {
        if (cancelled) return
        setItems(page.items)
        setTotal(page.total)
        setCounts(page.counts)
        setCategories(page.categories)
        setManifest(page.manifest)
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : '图像提示词库加载失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, collection, category, debouncedQuery, reloadKey])

  const loadMore = async () => {
    if (loadingMore || items.length >= total) return
    setLoadingMore(true)
    try {
      const page = await fetchPromptCatalogPage({
        collection,
        category: collection === 'gpt-image-2' ? category : '',
        q: debouncedQuery,
        offset: items.length,
        limit: PAGE_SIZE,
      })
      setItems((prev) => [...prev, ...page.items])
      setTotal(page.total)
    } catch (cause) {
      onToast?.(cause instanceof Error ? cause.message : '加载更多失败', 'warning')
    } finally {
      setLoadingMore(false)
    }
  }

  const totalAll = counts.prompts + counts['gpt-image-2']
  const selected = items.find((entry) => entry.key === selectedKey) ?? items[0] ?? null

  if (!open) return null

  const handleCopy = async (entry: CatalogEntry) => {
    try {
      await copyPromptText(promptPresetOf(entry).text)
      onToast?.('提示词已复制到剪贴板', 'success')
    } catch {
      onToast?.('复制失败，请手动选择文本复制', 'warning')
    }
  }

  const handleApply = (entry: CatalogEntry) => {
    const result = onApply(entry)
    if (result !== false) onClose()
  }

  const selectedText = selected ? promptPresetOf(selected).text : ''

  return (
    <div
      className="pa-modal-backdrop pa-muse-picker-backdrop"
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="pa-modal pa-muse-picker pa-image-picker" role="dialog" aria-modal="true" aria-labelledby="pa-image-picker-title">
        <div className="pa-modal__head">
          <h3 id="pa-image-picker-title">图像提示词库</h3>
          <button type="button" className="pa-icon-button" aria-label="关闭图像提示词库" onClick={onClose}>
            <X aria-hidden="true" size={19} />
          </button>
        </div>
        <div className="pa-muse-picker__toolbar">
          <div className="pa-promptlib-search" role="search">
            <MagnifyingGlass aria-hidden="true" size={17} />
            <label className="pa-visually-hidden" htmlFor="pa-image-picker-search">搜索图像提示词</label>
            <input
              id="pa-image-picker-search"
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索标题、模型或提示词内容…"
            />
          </div>
          <span className="pa-muse-picker__sync">
            {loading ? '正在加载…' : `共 ${total} 条 · ${totalAll || '…'} 条图片提示词${manifest ? ` · ${manifest.generatedAt.slice(0, 10)} 同步` : ''}`}
          </span>
        </div>
        <div className="pa-promptlib-tabs pa-image-picker__tabs" role="tablist" aria-label="图像提示词数据集切换">
          {(['all', 'prompts', 'gpt-image-2'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={collection === tab}
              data-active={collection === tab}
              className="pa-promptlib-tab"
              onClick={() => { setCollection(tab); setCategory('') }}
            >
              {COLLECTION_LABELS[tab]}
              <span>{tab === 'all' ? (totalAll || '…') : (counts[tab] || '…')}</span>
            </button>
          ))}
        </div>
        {collection === 'gpt-image-2' && (
          <div className="pa-promptlib-chips pa-muse-picker__chips" role="group" aria-label="案例分类筛选">
            <button type="button" className="pa-promptlib-chip" data-active={!category} onClick={() => setCategory('')}>
              全部 <span>{counts['gpt-image-2']}</span>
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
          {error ? (
            <div className="pa-muse-picker__state">
              <p>{error}</p>
              <button type="button" className="pa-secondary-button" onClick={() => setReloadKey((k) => k + 1)}>重试</button>
            </div>
          ) : loading && items.length === 0 ? (
            <p className="pa-muse-picker__state">正在从本地服务加载图像提示词…</p>
          ) : items.length === 0 ? (
            <p className="pa-muse-picker__state">没有匹配的提示词，换个关键词或分类试试。</p>
          ) : (
            <>
              <div className="pa-muse-picker__list" aria-label="图像提示词列表">
                {items.map((entry) => {
                  const active = selected?.key === entry.key
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      className="pa-muse-picker__item"
                      data-active={active}
                      aria-pressed={active}
                      onClick={() => setSelectedKey(entry.key)}
                    >
                      <PromptThumb key={entry.key} entry={entry} className="pa-muse-picker__thumb" />
                      <span className="pa-muse-picker__item-copy">
                        <span className="pa-muse-picker__item-title">{entry.title}</span>
                        <span className="pa-promptlib-card__meta">
                          <span className="pa-promptlib-badge">{entry.model || COLLECTION_LABELS[entry.collection]}</span>
                          {entry.category && <span className="pa-promptlib-badge" data-soft>{entry.category}</span>}
                        </span>
                      </span>
                    </button>
                  )
                })}
                {items.length < total && (
                  <button
                    type="button"
                    className="pa-secondary-button pa-image-picker__more"
                    disabled={loadingMore}
                    onClick={() => void loadMore()}
                  >
                    {loadingMore ? '正在加载更多…' : `加载更多（还有 ${total - items.length} 条）`}
                  </button>
                )}
              </div>
              {selected && (
                <div className="pa-muse-picker__detail">
                  <div className="pa-muse-picker__detail-head">
                    <h4>{selected.title}</h4>
                    <div className="pa-promptlib-card__meta">
                      <span className="pa-promptlib-badge">{selected.model || COLLECTION_LABELS[selected.collection]}</span>
                      {selected.category && <span className="pa-promptlib-badge" data-soft>{selected.category}</span>}
                      {selected.promptTexts.length > 1 && (
                        <span className="pa-promptlib-badge" data-soft>{selected.promptTexts.length} 段提示词</span>
                      )}
                    </div>
                    {sourceUrl(selected) && (
                      <p className="pa-muse-picker__source">
                        <a href={sourceUrl(selected)!} target="_blank" rel="noopener noreferrer">
                          出处：{selected.source?.name || '查看原文'} <ArrowSquareOut aria-hidden="true" size={13} />
                        </a>
                      </p>
                    )}
                  </div>
                  <PromptDetailImages key={selected.key} entry={selected} />
                  <div className="pa-promptlib-detail__prompt">
                    <div className="pa-promptlib-detail__prompt-label">提示词全文（{selectedText.length} 字）</div>
                    <pre>{selectedText}</pre>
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
