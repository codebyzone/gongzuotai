import { FolderOpen } from '@phosphor-icons/react'
import {
  libraryAssetKindLabel,
  libraryCostPolicyLabel,
} from '../../../shared/openmontage/library'
import type { OpenMontageSnapshot } from '../hostClient'
import { formatLocalTime } from '../primitives'

export function LibraryAssociationPanel({ snapshot }: { snapshot: OpenMontageSnapshot }) {
  const view = snapshot.library ?? null
  const binding = view?.binding ?? null
  const settings = snapshot.project.settings ?? {}
  const hasAny = Boolean(
    binding
    || settings.series
    || settings.template
    || (settings.libraryAssets && settings.libraryAssets.length > 0),
  )
  const template = binding?.template ?? null
  const series = binding?.series ?? null
  const assets = binding?.assets ?? []
  const attachedAssets = settings.libraryAssets ?? []

  return (
    <section className="pa-vstudio__panel pa-library-panel" aria-labelledby="pa-library-association-title" data-testid="library-association-panel">
      <header className="pa-library-panel__head">
        <div>
          <h2 id="pa-library-association-title">系列、模板与复用资产</h2>
          <p className="pa-vstudio__hint">
            项目创建时会把系列、模板版本与资产版本保存为不可变绑定快照；后续更新模板或资产只会产生新版本，不会静默改动本项目。
          </p>
        </div>
        <span className="pa-library-panel__badge" data-tone={view ? 'success' : 'neutral'}>
          {view ? '绑定快照不可变' : hasAny ? '来自项目设置' : '未绑定库'}
        </span>
      </header>

      {!hasAny && (
        <div className="pa-library-panel__empty">
          <FolderOpen aria-hidden="true" size={22} weight="duotone" />
          <p>该项目没有关联系列、模板或复用资产；仍可按普通项目独立编辑与审批。</p>
        </div>
      )}

      {view && (
        <dl className="pa-library-panel__facts">
          <div><dt>绑定哈希</dt><dd className="pa-vstudio__mono" title={view.hash}>{view.hash.slice(0, 16)}…</dd></div>
          <div><dt>绑定时间</dt><dd>{formatLocalTime(view.createdAt)}</dd></div>
          <div><dt>快照状态</dt><dd>{view.immutable ? '不可变（immutable）' : '不可变'}</dd></div>
        </dl>
      )}

      {hasAny && (
        <div className="pa-library-panel__grid">
          <article className="pa-library-panel__card">
            <h3>系列</h3>
            {series || settings.series ? (
              <>
                <strong>{series?.name ?? settings.series?.name}</strong>
                <span className="pa-vstudio__mono">{series?.id ?? settings.series?.id}</span>
                {series?.description && <p>{series.description}</p>}
              </>
            ) : (
              <p className="pa-vstudio__hint">未关联系列。</p>
            )}
          </article>

          <article className="pa-library-panel__card">
            <h3>模板版本</h3>
            {template || settings.template ? (
              <>
                <strong>
                  {template?.name ?? settings.template?.name}
                  {' '}v{template?.version ?? settings.template?.version}
                </strong>
                <span>管线：{template?.pipeline ?? settings.template?.pipeline}</span>
                {template && (
                  <>
                    <span>费用策略：{libraryCostPolicyLabel(template.costPolicy)}</span>
                    <span className="pa-vstudio__mono" title={template.contentHash}>
                      内容哈希 {template.contentHash.slice(0, 12)}…
                    </span>
                    {template.description && <p>{template.description}</p>}
                    <TemplateSettingsSummary settings={template.settings} />
                  </>
                )}
                <p className="pa-vstudio__hint">模板升级或被编辑为更高版本后，本项目仍固定在当前绑定的版本。</p>
              </>
            ) : (
              <p className="pa-vstudio__hint">未关联模板。</p>
            )}
          </article>
        </div>
      )}

      {view && assets.length > 0 && (
        <div className="pa-library-panel__assets">
          <h3>复用资产（{assets.length} 项）</h3>
          <ul>
            {assets.map((asset) => (
              <li key={`${asset.assetId}:${asset.version}`}>
                <div className="pa-library-panel__asset-head">
                  <span className="pa-library-panel__kind">{libraryAssetKindLabel(asset.kind)}</span>
                  <strong>{asset.name}</strong>
                  <span>v{asset.version}</span>
                </div>
                <dl className="pa-library-panel__asset-meta">
                  <div><dt>资产 ID</dt><dd className="pa-vstudio__mono">{asset.assetId}</dd></div>
                  <div><dt>来源</dt><dd>{asset.source}</dd></div>
                  <div>
                    <dt>许可</dt>
                    <dd>
                      {asset.licenseUrl && /^https?:\/\//i.test(asset.licenseUrl) ? (
                        <a href={asset.licenseUrl} target="_blank" rel="noreferrer noopener">{asset.license}</a>
                      ) : asset.license}
                    </dd>
                  </div>
                  {asset.attribution && <div><dt>署名</dt><dd>{asset.attribution}</dd></div>}
                  <div><dt>内容哈希</dt><dd className="pa-vstudio__mono" title={asset.contentHash}>{asset.contentHash.slice(0, 12)}…</dd></div>
                  <div><dt>已确认授权</dt><dd>{asset.authorized ? '是' : '否'}</dd></div>
                </dl>
                {asset.description && <p className="pa-library-panel__desc">{asset.description}</p>}
                {Object.keys(asset.payload ?? {}).length > 0 && (
                  <details className="pa-library-panel__payload">
                    <summary>查看复用参数</summary>
                    <pre>{JSON.stringify(asset.payload, null, 2)}</pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!view && attachedAssets.length > 0 && (
        <div className="pa-library-panel__assets">
          <h3>复用资产（{attachedAssets.length} 项）</h3>
          <ul>
            {attachedAssets.map((asset) => (
              <li key={`${asset.id}:${asset.version}`}>
                <div className="pa-library-panel__asset-head">
                  <span className="pa-library-panel__kind">{libraryAssetKindLabel(asset.kind)}</span>
                  <strong>{asset.name}</strong>
                  <span>v{asset.version}</span>
                </div>
                <dl className="pa-library-panel__asset-meta">
                  <div><dt>来源</dt><dd>{asset.source}</dd></div>
                  <div><dt>许可</dt><dd>{asset.license}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function TemplateSettingsSummary({ settings }: { settings: NonNullable<NonNullable<OpenMontageSnapshot['library']>['binding']['template']>['settings'] }) {
  const parts: string[] = []
  if (settings.language) parts.push(`语言 ${settings.language}`)
  if (typeof settings.durationSec === 'number') parts.push(`${settings.durationSec} 秒`)
  if (settings.aspectRatio) parts.push(settings.aspectRatio)
  if (typeof settings.fps === 'number') parts.push(`${settings.fps} fps`)
  if (settings.budget) {
    parts.push(`预算 ${(settings.budget.capMinor / 100).toFixed(2)} ${settings.budget.currency}${settings.budget.requirePaidApproval ? '（付费前审批）' : ''}`)
  }
  if (parts.length === 0) return null
  return <span className="pa-library-panel__spec">默认规格：{parts.join(' · ')}</span>
}
