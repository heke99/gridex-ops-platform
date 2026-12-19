import {beforeEach, expect, it, vi} from 'vitest'
import {OWNER, ownerId, ownerRows} from './helpers/sourceOwnerFixtures'
import {resolveDynamicReceiver} from '@/lib/routes/dynamicReceiverResolver'
import {readSelectedFacilityEvidence} from '@/lib/ediel/sources/sourceOwnerReads'

const db = vi.hoisted(() => ({from: vi.fn(), eq: vi.fn(), or: vi.fn()}))
vi.mock('@/lib/supabase/service', () => ({supabaseService: db}))
const route = {businessProcess:'supplier_switch', companyId:OWNER.company, environment:'test' as const,
  messageFamily:'PRODAT', messageCode:'Z03', gridOwnerId:OWNER.grid}
const evidence = () => readSelectedFacilityEvidence({...route, meteringPointId:OWNER.point,
  siteId:OWNER.site, objectId:OWNER.external, signal:new AbortController().signal})
let owner: Record<string,unknown>
beforeEach(() => {
  vi.clearAllMocks()
  const rows = ownerRows()
  owner = rows.grid_owners[0]
  Object.assign(owner, {company_id:OWNER.company, communication_email:'owner@example.invalid'})
  // Ignore predicates deliberately to exercise the returned row checks independently.
  db.from.mockImplementation((table:string) => ({
    select(fields:string) {
      return {eq:db.eq.mockReturnThis(), or:db.or.mockReturnThis(), abortSignal(){return this},
        maybeSingle:async () => ({error:null, data:Object.fromEntries(fields.split(',')
          .map(key => [key, rows[table][0][key]]))})}
    },
  }))
})

it.each([null, OWNER.company])('allows a shared or local network %s without changing the evidence schema', async company => {
  owner.company_id = company
  for (const gridOwnerId of [OWNER.grid, null]) {
    expect(await resolveDynamicReceiver({...route, gridOwnerId, meteringPointId:OWNER.point}))
      .toMatchObject({status:'resolved',receiverEmail:owner.communication_email})
  }
  const {gridOwner} = await evidence()
  expect(gridOwner).toEqual({...ownerRows().grid_owners[0],
    communication_email:owner.communication_email, company_id:undefined})
  expect(gridOwner).not.toHaveProperty('company_id')
  expect(db.eq).toHaveBeenCalledWith('environment','test')
  expect(db.or).toHaveBeenCalledWith('company_id.is.null,company_id.eq.' + OWNER.company)
})

it.each([{company_id:ownerId(410)}, {company_id:undefined}, {environment:'production'}, {id:ownerId(411)}])(
  'rejects unrelated master data %j in both consumers', async change => {
    Object.assign(owner, change)
    const result = await resolveDynamicReceiver(route)
    expect(result.status).toBe('missing')
    expect(JSON.stringify(result)).not.toContain('owner@example.invalid')
    expect(JSON.stringify(result)).not.toContain('Synthetic network')
    await expect(evidence()).rejects.toThrow('source_owner_grid_owner_unavailable')
  })

it('does not use a test network for production', async () => {
  expect((await resolveDynamicReceiver({...route,environment:'production'})).status).toBe('missing')
})

it.each([{companyId:null},{companyId:OWNER.company+',x'}, {environment:null},{environment:'other'}])(
  'blocks incomplete scope %j before context reads', async scope => {
    expect((await resolveDynamicReceiver({...route,...scope,gridOwnerId:null,meteringPointId:OWNER.point})).status)
      .toBe('blocked')
    expect(db.from).not.toHaveBeenCalled()
  })
