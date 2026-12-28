import { ArrowSquareOut, Copy, MagnifyingGlass, Sparkle, VideoCamera, X } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { PageIntro, EmptyState, type ToastState } from '../primitives'
import {
  copyPromptText,
  imageCandidates,
  promptPresetOf,
  PROMPT_IMAGE_BASE,
  type CatalogEntry,
  type DatasetManifest,
  type PromptCollection,
  type PromptPreset,
} from './catalog'
import {
  filterMusePrompts,
  loadMusePromptCatalog,
  musePromptCategories,
  type MusePromptCatalog,
  type MusePromptEntry,
} from '../museStudio/promptCatalog/catalog'
import { MusePoster, MusePromptMeta } from '../museStudio/promptCatalog/MusePromptPicker'
import { fetchPromptCatalogPage } from '../hostClient/catalogs'

const PAGE_SIZE = 60

type LibraryCollection = 'all' | PromptCollection | 'muse-video'

const COLLECTION_LABELS: Record<LibraryCollection, string> = {
  all: '全部图片',
  prompts: '经典提示词',
  'gpt-image-2': 'GPT-Image-2 案例',
  'muse-video': 'Muse 视频提示词',
}

function PromptThumb({ entry }: { entry: CatalogEntry }) {
  const urls = useMemo(() => imageCandidates(entry.images, PROMPT_IMAGE_BASE), [entry])
  const [index, setIndex] = useState(0)
  if (index >= urls.length) return <div className="pa-promptlib-card__thumb" data-empty aria-hidden="true" />
  const url = urls[index]
  return (
    <img
      className="pa-promptlib-card__thumb"
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setIndex((current) => current + 1)}
    />
  )
}

function sourceUrl(entry: CatalogEntry): string | null {
  const url = entry.source?.url
  if (!url || !/^https?:\/\//i.test(url)) return null
  return url
}

export function PromptLibraryPage({ onToast, onUsePrompt, onUseMusePrompt }: {
  onToast: (message: string, tone?: ToastState['tone']) => void
  onUsePrompt: (preset: PromptPreset) => void
  onUseMusePrompt: (entry: MusePromptEntry) => void
}) {
  const [collection, setCollection] = useState<LibraryCollection>('all')
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [visible, setVisible] = useState(PAGE_SIZE)
  const [selected, setSelected] = useState<CatalogEntry | null>(null)
  const [failedDetailImages, setFailedDetailImages] = useState<Set<number>>(() => new Set())
  const [selectedMuse, setSelectedMuse] = useState<MusePromptEntry | null>(null)
  const [museCatalog, setMuseCatalog] = useState<MusePromptCatalog | null>(null)
  const [museLoading, setMuseLoading] = useState(false)
  const [museError, setMuseError] = useState<string | null>(null)
  const [museReloadKey, setMuseReloadKey] = useState(0)

  const [imageItems, setImageItems] = useState<CatalogEntry[]>([])
  const [imageTotal, setImageTotal] = useState(0)
  const [counts, setCounts] = useState<Record<PromptCollection, number>>({ prompts: 0, 'gpt-image-2': 0 })
  const [categories, setCategories] = useState<{ label: string; count: number }[]>([])
  const [manifest, setManifest] = useState<DatasetManifest | null>(null)
  const [imageLoading, setImageLoading] = useState(true)
  const [imageLoadingMore, setImageLoadingMore] = useState(false)
  const [imageError, setImageError] = useState<string | null>(null)
  const [imageReloadKey, setImageReloadKey] = useState(0)

  const totalImageCount = counts.prompts + counts['gpt-image-2']
  const museCategories = useMemo(() => (museCatalog ? musePromptCategories(museCatalog.entries) : []), [museCatalog])
  const filteredMuse = useMemo(
    () => (museCatalog ? filterMusePrompts(museCatalog.entries, { query, category }) : []),
    [museCatalog, query, category],
  )
  const isMuse = collection === 'muse-video'

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 150)
    return () => window.clearTimeout(timer)
  }, [query])

  // 图片提示词由 Host 按需分页/搜索下发，避免在浏览器端一次性载入 4.6MB 静态数据。
  useEffect(() => {
    if (collection === 'muse-video') return
    let cancelled = false
    setImageLoading(true)
    setImageError(null)
    fetchPromptCatalogPage({
      collection,
      category: collection === 'gpt-image-2' ? category : '',
      q: debouncedQuery,
      offset: 0,
      limit: PAGE_SIZE,
    })
      .then((page) => {
        if (cancelled) return
        setImageItems(page.items)
        setImageTotal(page.total)
        setCounts(page.counts)
        setCategories(page.categories)
        setManifest(page.manifest)
      })
      .catch((cause) => {
        if (!cancelled) setImageError(cause instanceof Error ? cause.message : '提示词库加载失败')
      })
      .finally(() => {
        if (!cancelled) setImageLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [collection, category, debouncedQuery, imageReloadKey])

  async function loadMoreImages() {
    if (collection === 'muse-video' || imageLoadingMore || imageItems.length >= imageTotal) return
    setImageLoadingMore(true)
    try {
      const page = await fetchPromptCatalogPage({
        collection,
        category: collection === 'gpt-image-2' ? category : '',
        q: debouncedQuery,
        offset: imageItems.length,
        limit: PAGE_SIZE,
      })
      setImageItems((prev) => [...prev, ...page.items])
      setImageTotal(page.total)
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '加载更多失败', 'warning')
    } finally {
      setImageLoadingMore(false)
    }
  }

  // Muse 数据集切到该 tab 时才归一化目录，避免首屏额外构建；失败后可重试。
  useEffect(() => {
    if (collection !== 'muse-video' || museCatalog) return
    let cancelled = false
    setMuseLoading(true)
    setMuseError(null)
    loadMusePromptCatalog()
      .then((result) => {
        if (!cancelled) setMuseCatalog(result)
      })
      .catch((cause) => {
        if (!cancelled) setMuseError(cause instanceof Error ? cause.message : 'Muse 提示词加载失败')
      })
      .finally(() => {
        if (!cancelled) setMuseLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collection, museReloadKey])

  useEffect(() => {
    setVisible(PAGE_SIZE)
  }, [query, collection, category])

  useEffect(() => {
    if (!selected && !selectedMuse) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelected(null)
        setSelectedMuse(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selected, selectedMuse])

  async function handleSelect(entry: CatalogEntry) {
    setFailedDetailImages(new Set())
    setSelected(entry)
  }

  async function handleCopy(entry: CatalogEntry) {
    try {
      await copyPromptText(promptPresetOf(entry).text)
      onToast('提示词已复制到剪贴板', 'success')
    } catch {
      onToast('复制失败，请手动选择文本复制', 'warning')
    }
  }

  async function handleCopyMuse(entry: MusePromptEntry) {
    try {
      await copyPromptText(entry.prompt)
      onToast('提示词已复制到剪贴板', 'success')
    } catch {
      onToast('复制失败，请手动选择文本复制', 'warning')
    }
  }

  const syncLabel = manifest
    ? (manifest.source.kind === 'local' ? `本地仓库 ${manifest.source.path ?? ''}` : String(manifest.source.url ?? ''))
    : '本机 Host 目录'
  const syncDate = manifest ? manifest.generatedAt.slice(0, 10) : ''

  return (
    <div className="pa-page">
      <PageIntro
        title="提示词库"
        description={`精选图片生成提示词、GPT-Image-2 案例与 Muse 视频提示词，浏览、复制或一键带入对应工作台。${manifest ? `数据同步自 ${syncLabel} · ${syncDate} · ` : ''}图片提示词 ${totalImageCount || '…'} 条${museCatalog ? ` · Muse 视频提示词 ${museCatalog.entries.length} 条` : ''}。`}
      />

      <section className="pa-panel pa-promptlib-panel">
        <div className="pa-promptlib-toolbar">
          <div className="pa-promptlib-tabs" role="tablist" aria-label="提示词数据集切换">
            {(['all', 'prompts', 'gpt-image-2', 'muse-video'] as const).map((tab) => (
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
                <span>{tab === 'all' ? (totalImageCount || '…') : tab === 'muse-video' ? (museCatalog?.entries.length ?? '…') : (counts[tab] || '…')}</span>
              </button>
            ))}
          </div>
          <div className="pa-promptlib-search" role="search">
            <MagnifyingGlass aria-hidden="true" size={17} />
            <label className="pa-visually-hidden" htmlFor="pa-promptlib-search">搜索提示词</label>
            <input
              id="pa-promptlib-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={isMuse ? '搜索标题、提示词、标签、作者…' : '搜索标题或提示词内容'}
            />
          </div>
        </div>

        {collection === 'gpt-image-2' && (
          <div className="pa-promptlib-chips" role="group" aria-label="案例分类筛选">
            <button type="button" className="pa-promptlib-chip" data-active={!category} onClick={() => setCategory('')}>全部</button>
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

        {isMuse && museCatalog && (
          <div className="pa-promptlib-chips" role="group" aria-label="Muse 提示词分类筛选">
            <button type="button" className="pa-promptlib-chip" data-active={!category} onClick={() => setCategory('')}>全部</button>
            {museCategories.map((item) => (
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

        <p className="pa-promptlib-count" role="status" aria-live="polite">
          {isMuse && museLoading
            ? '正在加载 Muse 提示词…'
            : !isMuse && imageLoading
              ? '正在从本地服务按需加载提示词…'
              : `共 ${isMuse ? filteredMuse.length : imageTotal} 条结果${isMuse && museCatalog ? ` · 数据版本 ${museCatalog.manifest.museVersion.slice(0, 8)} · ${museCatalog.manifest.generatedAt.slice(0, 10)} 同步` : ''}`}
        </p>

        {isMuse ? (
          museError ? (
            <EmptyState
              title="Muse 提示词加载失败"
              description={museError}
              action="重试"
              onAction={() => setMuseReloadKey((key) => key + 1)}
            />
          ) : museLoading || !museCatalog ? (
            <p className="pa-promptlib-count">正在按需加载数据集…</p>
          ) : filteredMuse.length === 0 ? (
            <EmptyState title="没有匹配的提示词" description="换个关键词或分类试试" action="清空筛选" onAction={() => { setQuery(''); setCategory('') }} />
          ) : (
            <>
              <div className="pa-promptlib-grid">
                {filteredMuse.slice(0, visible).map((entry) => (
                  <button key={entry.slug} type="button" className="pa-promptlib-card" onClick={() => setSelectedMuse(entry)}>
                    <MusePoster key={entry.slug} url={entry.posterUrl} className="pa-promptlib-card__thumb" />
                    <span className="pa-promptlib-card__copy">
                      <span className="pa-promptlib-card__meta">
                        <MusePromptMeta entry={entry} />
                      </span>
                      <strong>{entry.title}</strong>
                    </span>
                  </button>
                ))}
              </div>
              {filteredMuse.length > visible && (
                <button type="button" className="pa-secondary-button pa-promptlib-more" onClick={() => setVisible((current) => current + PAGE_SIZE)}>
                  加载更多（还有 {filteredMuse.length - visible} 条）
                </button>
              )}
            </>
          )
        ) : imageError ? (
          <EmptyState
            title="提示词库加载失败"
            description={imageError}
            action="重试"
            onAction={() => setImageReloadKey((key) => key + 1)}
          />
        ) : imageLoading && imageItems.length === 0 ? (
          <p className="pa-promptlib-count">正在按需加载数据集…</p>
        ) : imageItems.length === 0 ? (
          <EmptyState title="没有匹配的提示词" description="换个关键词或分类试试" action="清空筛选" onAction={() => { setQuery(''); setCategory('') }} />
        ) : (
          <>
            <div className="pa-promptlib-grid">
              {imageItems.map((entry) => (
                <button key={entry.key} type="button" className="pa-promptlib-card" onClick={() => void handleSelect(entry)}>
                  <PromptThumb entry={entry} />
                  <span className="pa-promptlib-card__copy">
                    <span className="pa-promptlib-card__meta">
                      <span className="pa-promptlib-badge">{entry.model || COLLECTION_LABELS[entry.collection]}</span>
                      {entry.category && <span className="pa-promptlib-badge" data-soft>{entry.category}</span>}
                    </span>
                    <strong>{entry.title}</strong>
                  </span>
                </button>
              ))}
            </div>
            {imageItems.length < imageTotal && (
              <button
                type="button"
                className="pa-secondary-button pa-promptlib-more"
                disabled={imageLoadingMore}
                onClick={() => void loadMoreImages()}
              >
                {imageLoadingMore ? '正在加载更多…' : `加载更多（还有 ${imageTotal - imageItems.length} 条）`}
              </button>
            )}
          </>
        )}
      </section>

      {selected && (
        <div
          className="pa-modal-backdrop"
          onClick={(event) => { if (event.target === event.currentTarget) setSelected(null) }}
        >
          <div className="pa-modal pa-promptlib-modal" role="dialog" aria-modal="true" aria-labelledby="pa-promptlib-detail-title">
            <div className="pa-modal__head">
              <h3 id="pa-promptlib-detail-title">{selected.title}</h3>
              <button type="button" className="pa-icon-button" aria-label="关闭详情" onClick={() => setSelected(null)}>
                <X aria-hidden="true" size={20} />
              </button>
            </div>
            <div className="pa-modal__body">
              <div className="pa-promptlib-detail__meta">
                <span className="pa-promptlib-badge">{selected.model || COLLECTION_LABELS[selected.collection]}</span>
                {selected.category && <span className="pa-promptlib-badge" data-soft>{selected.category}</span>}
                {sourceUrl(selected) && (
                  <a className="pa-promptlib-detail__source" href={sourceUrl(selected)!} target="_blank" rel="noopener noreferrer">
                    出处：{selected.source?.name || '查看原文'} <ArrowSquareOut aria-hidden="true" size={14} />
                  </a>
                )}
              </div>
              {selected.images.length > 0 && (
                <div className="pa-promptlib-detail__images" aria-label="提示词配图">
                  {selected.images.slice(0, 4).map((image, index) => (
                    failedDetailImages.has(index) ? null : (
                      <img
                        key={index}
                        src={imageCandidates([image], PROMPT_IMAGE_BASE)[0] ?? ''}
                        alt={`配图 ${index + 1}`}
                        loading="lazy"
                        decoding="async"
                        onError={() => setFailedDetailImages((prev) => new Set(prev).add(index))}
                      />
                    )
                  ))}
                </div>
              )}
              {selected.promptTexts.map((text, index) => (
                <div key={index} className="pa-promptlib-detail__prompt">
                  <div className="pa-promptlib-detail__prompt-label">提示词 {selected.promptTexts.length > 1 ? index + 1 : ''}</div>
                  <pre>{text}</pre>
                </div>
              ))}
            </div>
            <div className="pa-modal__footer">
              <button type="button" className="pa-secondary-button" onClick={() => void handleCopy(selected)}>
                <Copy aria-hidden="true" size={16} />复制提示词
              </button>
              <button type="button" className="pa-primary-button" onClick={() => { setSelected(null); onUsePrompt(promptPresetOf(selected)) }}>
                <Sparkle aria-hidden="true" size={16} weight="fill" />去图像工作台创作
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedMuse && (
        <div
          className="pa-modal-backdrop"
          onClick={(event) => { if (event.target === event.currentTarget) setSelectedMuse(null) }}
        >
          <div className="pa-modal pa-promptlib-modal" role="dialog" aria-modal="true" aria-labelledby="pa-promptlib-muse-title">
            <div className="pa-modal__head">
              <h3 id="pa-promptlib-muse-title">{selectedMuse.title}</h3>
              <button type="button" className="pa-icon-button" aria-label="关闭详情" onClick={() => setSelectedMuse(null)}>
                <X aria-hidden="true" size={20} />
              </button>
            </div>
            <div className="pa-modal__body">
              <div className="pa-promptlib-detail__meta">
                <MusePromptMeta entry={selectedMuse} />
                {selectedMuse.author && <span className="pa-promptlib-detail__source">作者：{selectedMuse.author}</span>}
                <a className="pa-promptlib-detail__source" href={selectedMuse.siteUrl} target="_blank" rel="noopener noreferrer">
                  站点原页 <ArrowSquareOut aria-hidden="true" size={14} />
                </a>
                {selectedMuse.originalUrl && (
                  <a className="pa-promptlib-detail__source" href={selectedMuse.originalUrl} target="_blank" rel="noopener noreferrer">
                    查看原帖 <ArrowSquareOut aria-hidden="true" size={14} />
                  </a>
                )}
              </div>
              <MusePoster key={selectedMuse.slug} url={selectedMuse.posterUrl} className="pa-promptlib-detail__poster" />
              {selectedMuse.referenceRequired && (
                <p className="pa-muse-picker__note">该案例为参考图模板：使用后需要上传参考图或从素材库选取。</p>
              )}
              <div className="pa-promptlib-detail__prompt">
                <div className="pa-promptlib-detail__prompt-label">
                  提示词（{selectedMuse.prompt.length} 字{selectedMuse.license ? ` · ${selectedMuse.license}` : ''}）
                </div>
                <pre>{selectedMuse.prompt}</pre>
              </div>
            </div>
            <div className="pa-modal__footer">
              <button type="button" className="pa-secondary-button" onClick={() => void handleCopyMuse(selectedMuse)}>
                <Copy aria-hidden="true" size={16} />复制提示词
              </button>
              <button type="button" className="pa-primary-button" onClick={() => { setSelectedMuse(null); onUseMusePrompt(selectedMuse) }}>
                <VideoCamera aria-hidden="true" size={16} />去 Muse 创作中心
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}