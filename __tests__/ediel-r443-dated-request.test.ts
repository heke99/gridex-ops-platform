import { expect, it, vi } from 'vitest'
import { readDatedSourceMeasurements } from '@/lib/ediel/sources/datedSourceMeasurements'

const io = vi.hoisted(() => ({ authorize:vi.fn(), rpc:vi.fn(), inspect:vi.fn() }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor:io.authorize }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:{ rpc:io.rpc } }))
vi.mock('@/lib/ediel/sources/structuralSourceReadset', () => ({ inspectStructuralReadset:io.inspect }))

it('F254 reads snapshot and facets under the same company, environment, actor and cutoff as the original request', async () => {
  const request = { companyId:'company', actorUserId:'actor', environment:'test' as const, cutoffAt:'2026-11-01T00:00:00Z' }
  const original = { ...request }
  const snapshot = { snapshotId:'snapshot', readsetHash:'hash' }
  const readset = { timeline:{ ...snapshot, status:'inspected', boundedReadComplete:true }, unresolvedSources:false }
  io.inspect.mockReturnValue(readset)
  io.rpc.mockReturnValueOnce({ abortSignal:async () => ({ data:snapshot, error:null }) })
    .mockReturnValueOnce({ abortSignal:async () => ({ data:{ ...snapshot, ...original, version:1, facets:[] }, error:null }) })
  const pending = readDatedSourceMeasurements(request)
  Object.assign(request,{ companyId:'other', actorUserId:'next', environment:'production', cutoffAt:'2027-01-01T00:00:00Z' })
  await expect(pending).resolves.toBe(readset)
  expect(io.authorize).toHaveBeenCalledWith(expect.objectContaining({ companyId:'company', actorUserId:'actor' }))
  expect(io.rpc).toHaveBeenNthCalledWith(1,'gridex_source_object_snapshot_v1',{
    p_company_id:'company', p_environment:'test', p_cutoff:original.cutoffAt,
  })
  expect(io.inspect).toHaveBeenCalledWith(original,snapshot)
  expect(io.rpc).toHaveBeenNthCalledWith(2,'gridex_read_prodat_ignored_fields_v1',{
    p_company_id:'company', p_environment:'test', p_actor_user_id:'actor', p_snapshot_id:'snapshot', p_readset_hash:'hash',
  })
})
