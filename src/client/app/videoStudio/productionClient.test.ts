import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../hostClient/openmontage'

afterEach(() => vi.unstubAllGlobals())

function transport(result: unknown = {}) {
  const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify(result), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('OpenMontage production client transport contract', () => {
  it('lists, reads and creates batches with encoded ids and budget payloads', async () => {
    const fetch = transport({ batches: [], batch: { id: 'batch a' }, paidCalls: false })
    await api.listOpenMontageProductionBatches()
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.batches', expect.any(Object))

    await api.getOpenMontageProductionBatch('batch a')
    expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/paipiange.openmontage.batch?batchId=batch+a')

    await api.createOpenMontageProductionBatch({
      clientRequestId: 'create-1',
      name: '虚构批次',
      projectIds: ['proj-a', 'proj-b'],
      concurrencyLimit: 2,
      budget: { currency: 'CNY', totalCapMinor: 1000, requirePaidApproval: true },
      allocations: [
        { projectId: 'proj-a', capMinor: 400 },
        { projectId: 'proj-b', capMinor: 600 },
      ],
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.batch', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'create-1',
      name: '虚构批次',
      projectIds: ['proj-a', 'proj-b'],
      concurrencyLimit: 2,
      budget: { currency: 'CNY', totalCapMinor: 1000, requirePaidApproval: true },
      allocations: [
        { projectId: 'proj-a', capMinor: 400 },
        { projectId: 'proj-b', capMinor: 600 },
      ],
    })

    await api.createOpenMontageProductionBatch({
      clientRequestId: 'create-2',
      name: '虚构批次二',
      projectIds: ['proj-a'],
      concurrencyLimit: 1,
      budget: { currency: 'USD', totalCapMinor: 0, requirePaidApproval: false },
    })
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).not.toHaveProperty('allocations')

    await api.startOpenMontageProductionBatch('batch&1', 'start-1')
    expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/paipiange.openmontage.batch.start?batchId=batch%261')
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'start-1' })
  })

  it('calls render runtime, output, preview and aspect endpoints with typed payloads', async () => {
    const fetch = transport({ outputs: [], runtimes: [], output: { id: 'out-1' }, reused: false })
    await api.getOpenMontageRenderRuntimes()
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.render.runtimes', expect.any(Object))

    await api.getOpenMontageRenderOutputs('proj a')
    expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/paipiange.openmontage.project.render.outputs?projectId=proj+a')

    await api.createOpenMontageRenderPreview('proj a', { clientRequestId: 'preview-1' })
    expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/paipiange.openmontage.project.render.preview?id=proj+a')
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'preview-1' })

    await api.createOpenMontageRenderPreview('proj a', { clientRequestId: 'preview-2', runtime: 'local-ffmpeg' })
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'preview-2', runtime: 'local-ffmpeg' })

    await api.createOpenMontageRenderAspect('proj a', { clientRequestId: 'aspect-1', aspect: '9:16', runtime: 'local-ffmpeg' })
    expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/paipiange.openmontage.project.render.aspect?id=proj+a')
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'aspect-1',
      aspect: '9:16',
      runtime: 'local-ffmpeg',
    })
  })

  it('builds encoded render media and download URLs', () => {
    expect(api.openMontageRenderOutputMediaUrl('proj a', 'out&1')).toBe(
      '/api/paipiange.openmontage.project.render.media?projectId=proj+a&outputId=out%261',
    )
    expect(api.openMontageRenderOutputMediaUrl('proj a', 'out&1', { download: true })).toBe(
      '/api/paipiange.openmontage.project.render.media?projectId=proj+a&outputId=out%261&download=1',
    )
  })
})
