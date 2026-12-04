// finding: GDPR-RESTRICT-09 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Släpp av en spärrad faktura (restricted_review) efter hävning eller dokumenterat
// art. 18.2-undantag: kräver billing_underlay.export, bolaget från vald
// bolagskontext (formulärets bolag används aldrig) och databasens kontroll.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasPermissionRequirement, type PermissionRequirement } from '@/lib/admin/accessModel'

const io = vi.hoisted(() => ({
  permissions: [] as string[],
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  rpcResult: { data: null as unknown, error: null as unknown },
  operated: [] as string[],
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) },
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async (requirement: PermissionRequirement) => {
    if (!hasPermissionRequirement(io.permissions, requirement)) throw new Error('Forbidden')
    return { userId: 'actor-1', companyId: 'company-A', permissions: io.permissions, isPlatformAdmin: false }
  },
}))
vi.mock('@/lib/tenant/scope', () => ({
  assertUserCanOperateCompany: async (_userId: string, companyId: string) => { io.operated.push(companyId); return companyId },
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { rpc: async (name: string, args: Record<string, unknown>) => { io.rpcCalls.push({ name, args }); return io.rpcResult } },
}))

import { releaseRestrictedInvoiceAction } from '@/app/admin/billing/restricted-invoices/actions'

const ITEM = '38000000-0000-4000-8000-000000000001'

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.append(key, value)
  return data
}

async function redirectOf(action: Promise<void>): Promise<string> {
  try {
    await action
  } catch (error) {
    const url = (error as { url?: string }).url
    if (url) return url
    throw error
  }
  throw new Error('action did not redirect')
}

beforeEach(() => {
  io.permissions = ['billing_underlay.export']
  io.rpcCalls = []
  io.operated = []
  io.rpcResult = { data: { releasedItemIds: [ITEM], releasedGroupInvoiceIds: [], stillRestrictedIds: [] }, error: null }
})

describe('GDPR-RESTRICT-09: släpp spärrad faktura', () => {
  it('släpper i valt bolag; formulärets bolag ignoreras', async () => {
    const url = await redirectOf(releaseRestrictedInvoiceAction(form({ billing_month: '2026-11', invoice_export_item_id: ITEM, company_id: 'company-B' })))
    expect(url).toBe('/admin/billing?month=2026-11&released=1#restricted-invoices-heading')
    expect(io.operated).toEqual(['company-A'])
    expect(io.rpcCalls).toEqual([{ name: 'gridex_release_restricted_invoice_exports_v1', args: {
      p_company_id: 'company-A', p_actor_user_id: 'actor-1', p_item_ids: [ITEM], p_group_invoice_ids: [] } }])
  })

  it('en faktura som fortfarande är begränsad släpps inte', async () => {
    io.rpcResult = { data: { releasedItemIds: [], releasedGroupInvoiceIds: [], stillRestrictedIds: [ITEM] }, error: null }
    expect(await redirectOf(releaseRestrictedInvoiceAction(form({ billing_month: '2026-11', invoice_export_item_id: ITEM }))))
      .toBe('/admin/billing?month=2026-11&released=0&still_restricted=1#restricted-invoices-heading')
  })

  it('utan exportbehörighet eller med ogiltigt id nås inte databasen', async () => {
    io.permissions = ['billing_underlay.read', 'customers.restriction.execute']
    expect(await redirectOf(releaseRestrictedInvoiceAction(form({ billing_month: '2026-11', invoice_export_item_id: ITEM }))))
      .toBe('/admin/billing?month=2026-11&release_error=unknown#restricted-invoices-heading')
    io.permissions = ['billing_underlay.export']
    expect(await redirectOf(releaseRestrictedInvoiceAction(form({ billing_month: '2026-11', invoice_export_item_id: 'x' }))))
      .toBe('/admin/billing?month=2026-11&release_error=invoice_export_hold_invalid#restricted-invoices-heading')
    expect(io.rpcCalls).toEqual([])
  })
})
