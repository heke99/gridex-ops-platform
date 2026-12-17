import { beforeEach, expect, it, vi } from 'vitest'
import { getCustomerExportContext } from '@/lib/cis/db-shared'
import { resolveSwedishProdatCustomerIdentity } from '@/lib/ediel/prodat/customerIdentity'

const io = vi.hoisted(() => ({ from:vi.fn(), actor:vi.fn(), life:vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:{ from:io.from } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor:io.actor }))
vi.mock('@/lib/ediel/production/customerLifeEventExport', () => ({ readCustomerLifeEventExportProjection:io.life }))
vi.mock('@/lib/ediel/production/customerMasterdataSource', () => ({ prepareCustomerMasterdataSource:vi.fn() }))

const input = { companyId:'tenant', actorUserId:'staff', customerId:'person' }
const customer = { company_id:'tenant', id:'person', personal_number:'199001011234' }
const current = { company_id:'tenant', customer_id:'person', grid_owner_customer_id:'GRID-77', birth_date:null, revoked_at:null }
const revoked = { ...current, revoked_at:'2026-02-01T12:00:00Z' }
const table = 'customer_protected_identities'
const filters: Record<string,unknown> = {}
function fixture(rows:unknown, selected=customer, error:Error|null=null) {
  io.from.mockImplementation((name:string) => {
    const q = {
      select:() => q,
      eq:(key:string,value:string) => { if (name===table) filters[key]=value; return q },
      is:(key:string,value:null) => { if (name===table) filters[key]=value; return q },
      order:() => q,
      limit:(count:number) => { if (name===table) filters.limit=count; return q },
      maybeSingle:async () => ({ data:name==='customers' ? selected : null, error:null }),
      then:(resolve:(reply:unknown)=>void) => {
        if (name!==table) return resolve({ data:[], error:null })
        // The API caps results after applying the supplied predicates.
        const data = typeof rows==='function' ? rows() : rows
        resolve({ data, error })
      },
    }
    return q
  })
}
beforeEach(() => {
  vi.clearAllMocks()
  for (const key of Object.keys(filters)) delete filters[key]
  io.life.mockResolvedValue(null)
})

it('T.09 filters revocations at source before the response cap for the authorized tenant and customer', async () => {
  const history = [...Array(1100).fill(revoked), current]
  fixture(() => history.filter(row => filters.revoked_at !== null || row.revoked_at === null).slice(0,1000))
  const { customer:result } = await getCustomerExportContext(input)
  expect(resolveSwedishProdatCustomerIdentity(result as unknown as Record<string,unknown>))
    .toMatchObject({ id:'GRID-77', agency:'89', qualifier:null })
  expect(filters).toEqual({ company_id:'tenant', customer_id:'person', revoked_at:null, limit:2 })
  expect(result).toHaveProperty('protected_identity',{ grid_owner_customer_id:'GRID-77', birth_date:null, revoked_at:null })
  expect(io.actor.mock.invocationCallOrder[0]).toBeLessThan(io.from.mock.invocationCallOrder[0])
})
it('T.09 retains an empty confirmed result and a valid date-only record separately', async () => {
  fixture([])
  expect((await getCustomerExportContext(input)).customer).not.toHaveProperty('protected_identity')
  fixture([{ ...current, grid_owner_customer_id:null, birth_date:'2000-02-29' }])
  expect((await getCustomerExportContext(input)).customer).toHaveProperty('protected_identity.birth_date','2000-02-29')
})
it('T.09 holds malformed, revoked, ambiguous and foreign protection evidence before downstream reads', async () => {
  for (const rows of [null, {}, [null], [revoked], [current,current], [{ ...current, company_id:'other' }],
    [{ ...current, customer_id:'other' }], [{ ...current, grid_owner_customer_id:null }],
    [{ ...current, grid_owner_customer_id:45 }], [{ ...current, birth_date:'2027-02-29' }]]) {
    fixture(rows)
    await expect(getCustomerExportContext(input)).rejects.toThrow(/customer_protected_identity_/)
  }
  fixture([],customer,new Error('read_failed'))
  await expect(getCustomerExportContext(input)).rejects.toThrow('read_failed')
  expect(io.life).not.toHaveBeenCalled()
})
it('T.09 declines a mismatched customer before opening any protection scope', async () => {
  for (const row of [{ ...customer, company_id:'other' }, { ...customer, id:'other' }]) {
    fixture([],row)
    await expect(getCustomerExportContext(input)).rejects.toThrow('customer_export_tenant_scope_mismatch')
  }
  expect(io.from).not.toHaveBeenCalledWith(table)
})

it('F227 accepts a protected grid identifier of exactly 35 characters', async () => {
  const grid_owner_customer_id = 'A'.repeat(35)
  fixture([{ ...current, grid_owner_customer_id }])
  expect((await getCustomerExportContext(input)).customer)
    .toHaveProperty('protected_identity.grid_owner_customer_id', grid_owner_customer_id)
})

it.each([
  ['36 characters', 'A'.repeat(36)],
  ['an embedded control character', 'GRID\u0001ID'],
  ['a leading space', ' GRID-77'],
])('F227 holds a protected grid identifier with %s', async (_label, grid_owner_customer_id) => {
  fixture([{ ...current, grid_owner_customer_id, birth_date:'2000-02-29' }])
  await expect(getCustomerExportContext(input)).rejects.toThrow('customer_protected_identity_invalid')
  expect(io.life).not.toHaveBeenCalled()
})
