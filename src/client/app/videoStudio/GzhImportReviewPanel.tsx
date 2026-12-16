import { ArrowClockwise, CheckCircle, ImageSquare, LinkSimple, WarningCircle } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  HostError,
  getOpenMontageGzhImport,
  type OpenMontageGzhImportDetail,
  type OpenMontageSnapshot,
} from '../hostClient'
import { formatLocalTime } from '../primitives'

const NARRATION_KIND_LABELS: Record<string, string> = {
  p: '段落',
  list: '列表',
  quote: '引用',
  callout: '提示',
  table: '表格',
}

const IMAGE_STATE_LABELS: Record<string, string> = {
  present: '本地真实配图',
  missing: '素材缺失',
  snapshot_only: '仅快照保存（外链）',
}

const FACT_STATUS_LABELS: Record<string, string> = {
  verified: '已核实',
  unverified: '未核实',
  needs_review: '待复核',
  rejected: '已拒绝',
}

const SOURCE_STATUS_LABELS: Record<string, string> = {
  pending: '待抓取',
  retrieved: '已抓取',
  failed: '抓取失败',
  unavailable: '不可用',
}

function shortHash(value: string): string {
  return value.length > 16 ? `${value.slice(0, 16)}…` : value
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value)
}

function licenseText(licenseStatus: string, license: string | null): string {
  return licenseStatus === 'declared' ? (license ?? '已声明') : '许可未声明'
}

export function GzhImportReviewContent({ detail }: { detail: OpenMontageGzhImportDetail }) {
  const { extraction, snapshot } = detail
  const imagesByRef = new Map(extraction.images.map((image) => [image.ref, image]))
  const factsById = new Map(extraction.facts.map((fact) => [fact.factId, fact]))
  const snapshotAssetByRef = new Map(snapshot.assets.map((asset) => [asset.ref, asset]))

  return (
    <div className="pa-gzh-import__content">
      <div className="pa-gzh-import__overview">
        <div>
          <h3>{extraction.articleTitle || snapshot.title}</h3>
          <p className="pa-gzh-import__sub">
            {extraction.articleAuthor || '匿名作者'} · {extraction.articleWordCount} 字 · 来源修订 r{extraction.sourceRevision} · 更新 {formatLocalTime(extraction.articleUpdatedAt)}
          </p>
        </div>
        <dl className="pa-gzh-import__facts">
          <div><dt>来源项目 ID</dt><dd className="pa-gzh-import__mono">{extraction.sourceProjectId}</dd></div>
          <div><dt>导入版本</dt><dd>v{detail.importVersion}（r{snapshot.sourceRevision}）</dd></div>
          <div><dt>快照哈希</dt><dd className="pa-gzh-import__mono" title={snapshot.snapshotHash}>{shortHash(snapshot.snapshotHash)}</dd></div>
          <div><dt>许可状态</dt><dd>{licenseText(snapshot.license.licenseStatus, snapshot.license.license)}</dd></div>
          <div><dt>预计口播</dt><dd>{extraction.estimatedDurationSec} 秒（{extraction.narration.length} 段）</dd></div>
          <div><dt>分镜 / 配图</dt><dd>{extraction.storyboard.length} 个分镜 · {extraction.images.length} 张配图</dd></div>
          <div><dt>事实 / 来源</dt><dd>{extraction.facts.length} 条事实 · {extraction.sources.length} 个来源</dd></div>
          <div><dt>提取版本</dt><dd>{extraction.version}</dd></div>
        </dl>
      </div>

      {extraction.warnings.length > 0 && (
        <div className="pa-gzh-import__warnings" role="status">
          <strong>导入提醒（{extraction.warnings.length}）</strong>
          <ul>
            {extraction.warnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="pa-gzh-import__section" aria-labelledby="pa-gzh-import-narration-title">
        <h3 id="pa-gzh-import-narration-title">口播提取（{extraction.narration.length} 段）</h3>
        <ol className="pa-gzh-import__narration">
          {extraction.narration.map((segment) => (
            <li key={segment.id}>
              <div className="pa-gzh-import__row-head">
                <strong>{segment.id}</strong>
                <span>{segment.sectionTitle || '未分节'}</span>
                <span>{NARRATION_KIND_LABELS[segment.kind] ?? segment.kind}</span>
                <span>{segment.estimatedDurationSec} 秒</span>
              </div>
              <p>{segment.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="pa-gzh-import__section" aria-labelledby="pa-gzh-import-storyboard-title">
        <h3 id="pa-gzh-import-storyboard-title">分镜与事实引用（{extraction.storyboard.length} 个分镜）</h3>
        <ul className="pa-gzh-import__scenes">
          {extraction.storyboard.map((scene) => (
            <li key={scene.id} className="pa-gzh-import__scene">
              <div className="pa-gzh-import__row-head">
                <strong>{scene.id}</strong>
                <span>{scene.sectionTitle || '未分节'}</span>
                <span>{scene.estimatedDurationSec} 秒</span>
              </div>
              <p className="pa-gzh-import__scene-narration">{scene.narration}</p>
              <div className="pa-gzh-import__chips">
                {scene.imageRefs.map((ref) => {
                  const image = imagesByRef.get(ref)
                  const label = image?.caption || image?.name
                  return (
                    <span key={`${scene.id}-img-${ref}`} className="pa-gzh-import__chip" data-state={image?.assetState ?? 'missing'}>
                      <ImageSquare aria-hidden="true" size={13} />
                      {ref}{label ? ` · ${label}` : ''}
                    </span>
                  )
                })}
                {scene.factIds.map((factId) => {
                  const fact = factsById.get(factId)
                  return (
                    <span key={`${scene.id}-fact-${factId}`} className="pa-gzh-import__chip" data-state={fact?.verified ? 'verified' : 'unverified'}>
                      {fact?.verified ? '已核实事实' : '未核实事实'}：{fact?.claim ?? factId}
                    </span>
                  )
                })}
                {scene.imageRefs.length === 0 && scene.factIds.length === 0 && (
                  <span className="pa-gzh-import__chip" data-state="missing">未绑定配图或事实引用</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="pa-gzh-import__section" aria-labelledby="pa-gzh-import-images-title">
        <h3 id="pa-gzh-import-images-title">真实配图与许可（{extraction.images.length} 张）</h3>
        <ul className="pa-gzh-import__cards">
          {extraction.images.map((image) => {
            const snapshotAsset = snapshotAssetByRef.get(image.ref)
            return (
              <li key={image.ref} className="pa-gzh-import__card">
                <div className="pa-gzh-import__card-head">
                  <strong>{image.ref}</strong>
                  <span className="pa-gzh-import__badge" data-state={image.assetState}>
                    {IMAGE_STATE_LABELS[image.assetState] ?? image.assetState}
                  </span>
                </div>
                <p className="pa-gzh-import__card-title">{image.name}{image.caption ? ` · ${image.caption}` : ''}</p>
                <dl className="pa-gzh-import__meta">
                  <div><dt>用途</dt><dd>{image.role === 'cover' ? '封面' : '正文配图'}</dd></div>
                  <div><dt>许可</dt><dd>{licenseText(image.licenseStatus, image.license)}</dd></div>
                  {snapshotAsset && (
                    <div><dt>快照状态</dt><dd>{snapshotAsset.referenceState === 'present' ? '本地素材可用' : snapshotAsset.referenceState === 'missing' ? '本地引用缺失' : '仅保留快照'}</dd></div>
                  )}
                  {image.mimeType && (
                    <div><dt>格式大小</dt><dd>{image.mimeType}{image.sizeBytes !== null ? ` · ${image.sizeBytes} B` : ''}</dd></div>
                  )}
                  {image.sha256 && (
                    <div><dt>SHA-256</dt><dd className="pa-gzh-import__mono" title={image.sha256}>{shortHash(image.sha256)}</dd></div>
                  )}
                </dl>
                {image.externalUrl && isHttpUrl(image.externalUrl) && (
                  <a className="pa-gzh-import__link" href={image.externalUrl} target="_blank" rel="noreferrer noopener">
                    <LinkSimple aria-hidden="true" size={14} />查看外链原图
                  </a>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      <section className="pa-gzh-import__section" aria-labelledby="pa-gzh-import-facts-title">
        <h3 id="pa-gzh-import-facts-title">事实引用（{extraction.facts.length} 条）</h3>
        <ul className="pa-gzh-import__list">
          {extraction.facts.map((fact) => (
            <li key={fact.factId}>
              <div className="pa-gzh-import__row-head">
                <span className="pa-gzh-import__badge" data-state={fact.status}>
                  {FACT_STATUS_LABELS[fact.status] ?? fact.status}
                </span>
                <strong>{fact.claim}</strong>
              </div>
              <p className="pa-gzh-import__sub">
                来源引用：{fact.sourceRefs.length > 0 ? fact.sourceRefs.join('、') : '无'} · 关联口播：{fact.usedInSegmentIds.length > 0 ? fact.usedInSegmentIds.join('、') : '无'} · 关联分镜：{fact.sceneIds.length > 0 ? fact.sceneIds.join('、') : '无'}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="pa-gzh-import__section" aria-labelledby="pa-gzh-import-sources-title">
        <h3 id="pa-gzh-import-sources-title">来源与授权（{extraction.sources.length} 个）</h3>
        <ul className="pa-gzh-import__list">
          {extraction.sources.map((source) => (
            <li key={source.sourceId}>
              <div className="pa-gzh-import__row-head">
                <span className="pa-gzh-import__badge" data-state={source.status}>
                  {SOURCE_STATUS_LABELS[source.status] ?? source.status}
                </span>
                {isHttpUrl(source.url) ? (
                  <a className="pa-gzh-import__link" href={source.url} target="_blank" rel="noreferrer noopener">
                    <LinkSimple aria-hidden="true" size={14} />{source.title || source.url}
                  </a>
                ) : (
                  <strong>{source.title || source.url}</strong>
                )}
                {source.siteName && <span>{source.siteName}</span>}
              </div>
              <p className="pa-gzh-import__sub">
                {source.excerpt || '无摘要'} · 许可：{source.license ?? '未声明'}
                {source.publishedAt ? ` · 发布：${source.publishedAt}` : ''}
              </p>
              {source.error && <p className="pa-gzh-import__error">错误：{source.error}</p>}
            </li>
          ))}
        </ul>
      </section>

      <footer className="pa-gzh-import__footer">
        <CheckCircle aria-hidden="true" size={15} weight="fill" />
        <span>
          {detail.paidCalls === false && extraction.paidCalls === false
            ? '本次导入未调用付费 API（paidCalls: false）；仅离线读取已审核定稿并生成视频草稿，不修改原文章，也不会自动同步微信。'
            : '导入记录包含付费调用标记，请检查来源状态。'}
        </span>
      </footer>
    </div>
  )
}

export function GzhImportReviewPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const projectId = snapshot.project.id
  const isGzhImport = snapshot.project.sourceType === 'gzh'
  const [detail, setDetail] = useState<OpenMontageGzhImportDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const request = ++seq.current
    setLoading(true)
    setError(null)
    setMissing(false)
    try {
      const data = await getOpenMontageGzhImport(projectId)
      if (request !== seq.current) return
      setDetail(data)
    } catch (cause) {
      if (request !== seq.current) return
      setDetail(null)
      if (cause instanceof HostError && cause.status === 404) {
        setMissing(true)
      } else {
        setError(cause instanceof Error && cause.message ? cause.message : '读取公众号文章提取记录失败')
      }
    } finally {
      if (request === seq.current) setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    seq.current += 1
    setDetail(null)
    setError(null)
    setMissing(false)
    setLoading(false)
    if (!isGzhImport) return
    void load()
    return () => {
      seq.current += 1
    }
  }, [isGzhImport, projectId, load])

  if (!isGzhImport) return null

  return (
    <section className="pa-vstudio__panel pa-gzh-import" aria-labelledby="pa-vstudio-gzh-import-title" data-testid="gzh-import-review">
      <header className="pa-gzh-import__head">
        <div>
          <span className="pa-vstudio__eyebrow">GZH ARTICLE IMPORT</span>
          <h2 id="pa-vstudio-gzh-import-title">公众号文章导入提取记录</h2>
          <p className="pa-gzh-import__hint">
            读取公众号创作工坊已审核定稿的标题、正文、真实配图与来源，离线提取口播、分镜和事实引用。导入只创建视频草稿，不修改原文，也不会自动同步微信。
          </p>
        </div>
        <span className="pa-gzh-import__paid" data-testid="gzh-import-paid">
          <CheckCircle aria-hidden="true" size={14} weight="fill" />零付费本地提取
        </span>
      </header>

      {loading && !detail && (
        <div className="pa-gzh-import__status" role="status" aria-live="polite">
          正在读取公众号文章提取记录…
        </div>
      )}

      {error && (
        <div className="pa-vstudio__alert" role="alert" data-tone="danger">
          <WarningCircle aria-hidden="true" size={19} />
          <div>
            <strong>读取提取记录失败</strong>
            <p>{error}</p>
          </div>
          <button type="button" className="pa-vstudio__btn" onClick={() => void load()}>
            <ArrowClockwise aria-hidden="true" size={16} />重试
          </button>
        </div>
      )}

      {missing && !loading && (
        <p className="pa-gzh-import__hint" data-testid="gzh-import-missing">
          该项目虽然来自公众号来源快照，但没有通过「生成视频」提取口播与分镜记录。
        </p>
      )}

      {detail && <GzhImportReviewContent detail={detail} />}
    </section>
  )
}
