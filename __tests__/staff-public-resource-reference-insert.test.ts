// Staff writers insert customer_sites / powers_of_attorney with the handler's own
// (authenticated) session. The column DEFAULT gridex_new_public_resource_reference(text)
// is EXECUTE-granted to service_role only, so a new row must carry an explicit
// reference minted through the service client, while the INSERT itself (RLS,
// tenant scope) stays on the user client. Updates must never touch the reference.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Call = { client: 'user' | 'service'; table?: string; op: string; payload?: unknown; args?: unknown }
const io = vi.hoisted(() => ({ calls: [] as Call[], rpcError: null as null | { message: string } }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (fn: string, args: unknown) => {
      io.calls.push({ client: 'service', op: `rpc:${fn}`, args })
      if (io.rpcError) return { data: null, error: io.rpcError }
      const prefix = (args as { p_prefix: string }).p_prefix
      return { data: `${prefix}_0123456789abcdef0123456789abcdef`, error: null }
    },
    from: (table: string) => {
      io.calls.push({ client: 'service', table, op: 'from' })
      throw new Error('service client must not write the staff row')
    },
  },
}))

import { saveCustomerSite } from '@/lib/masterdata/db'
import { savePowerOfAttorney } from '@/lib/operations/db'
import type { SupabaseClient } from '@supabase/supabase-js'

function userClient(): SupabaseClient {
  const builder = (table: string) => {
    const q: Record<string, unknown> = {}
    const record = (op: string) => (payload?: unknown) => { io.calls.push({ client: 'user', table, op, payload }); return q }
    Object.assign(q, {
      insert: record('insert'), update: record('update'),
      eq: () => q, is: () => q, select: () => q,
      single: async () => ({ data: { id: 'row-1' }, error: null }),
      maybeSingle: async () => ({ data: { company_id: 'company-a' }, error: null }),
    })
    return q
  }
  return { auth: { getUser: async () => ({ data: { user: { id: 'staff-a' } } }) }, from: builder } as unknown as SupabaseClient
}

const siteInput = (id?: string) => ({
  ...(id ? { id } : {}), company_id: 'company-a', customer_id: 'customer-a', site_name: 'Anläggning',
  site_type: 'consumption', status: 'draft', grid_owner_id: null, price_area_code: null, country: 'SE',
}) as unknown as Parameters<typeof saveCustomerSite>[1]

const poaInput = (id?: string) => ({
  ...(id ? { id } : {}), customer_id: 'customer-a', companyId: 'company-a', scope: 'supplier_switch', status: 'active',
}) as unknown as Parameters<typeof savePowerOfAttorney>[1]

const writes = () => io.calls.filter((c) => c.op === 'insert' || c.op === 'update')
const rpcs = () => io.calls.filter((c) => c.op.startsWith('rpc:'))

beforeEach(() => { io.calls = []; io.rpcError = null })

describe('saveCustomerSite public facility reference', () => {
  it('mints the reference via the service client and inserts it with the user client', async () => {
    await saveCustomerSite(userClient(), siteInput())
    expect(rpcs()).toEqual([{ client: 'service', op: 'rpc:gridex_new_public_resource_reference', args: { p_prefix: 'facility' } }])
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toMatchObject({ client: 'user', table: 'customer_sites', op: 'insert',
      payload: { facility_reference: 'facility_0123456789abcdef0123456789abcdef', company_id: 'company-a', created_by: 'staff-a' } })
  })
  it('keeps the existing reference on update', async () => {
    await saveCustomerSite(userClient(), siteInput('site-1'))
    expect(rpcs()).toEqual([])
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toMatchObject({ client: 'user', table: 'customer_sites', op: 'update' })
    expect(writes()[0].payload).not.toHaveProperty('facility_reference')
  })
  it('fails closed without inserting when the reference cannot be minted', async () => {
    io.rpcError = { message: 'rpc down' }
    await expect(saveCustomerSite(userClient(), siteInput())).rejects.toBeTruthy()
    expect(writes()).toEqual([])
  })
})

describe('savePowerOfAttorney public power-of-attorney reference', () => {
  it('mints the reference via the service client and inserts it with the user client', async () => {
    await savePowerOfAttorney(userClient(), poaInput())
    expect(rpcs()).toEqual([{ client: 'service', op: 'rpc:gridex_new_public_resource_reference', args: { p_prefix: 'poa' } }])
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toMatchObject({ client: 'user', table: 'powers_of_attorney', op: 'insert',
      payload: { power_of_attorney_reference: 'poa_0123456789abcdef0123456789abcdef', company_id: 'company-a', created_by: 'staff-a' } })
  })
  it('keeps the existing reference on update', async () => {
    await savePowerOfAttorney(userClient(), poaInput('poa-1'))
    expect(rpcs()).toEqual([])
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toMatchObject({ client: 'user', table: 'powers_of_attorney', op: 'update' })
    expect(writes()[0].payload).not.toHaveProperty('power_of_attorney_reference')
  })
  it('fails closed without inserting when the reference cannot be minted', async () => {
    io.rpcError = { message: 'rpc down' }
    await expect(savePowerOfAttorney(userClient(), poaInput())).rejects.toBeTruthy()
    expect(writes()).toEqual([])
  })
})
