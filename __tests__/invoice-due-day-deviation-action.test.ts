// No Ediel masterplan ID: owner decision 2026-12-03: documented deviation from the consumer 28th rule, admin billing settings
// Proved through the real server actions documentDueDayDeviationAction/revokeDueDayDeviationAction and
// lib/billing/invoiceDueDayDeviations:
// - billing.settings.manage is required; nothing is written without it;
// - the company comes from the server selection only; a form rendered for another company is refused;
// - missing or invalid required fields write nothing;
// - a valid document/revoke calls the native command once with the server company and actor, and native refusals
//   (permission, overlap, other company's deviation) become Swedish messages.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasPermissionRequirement, type PermissionRequirement } from '@/lib/admin/accessModel'

const companyA = '00000000-0000-4000-8000-00000000000a'
const companyB = '00000000-0000-4000-8000-00000000000b'
const actor = '00000000-0000-4000-8000-0000000000a1'

const io = vi.hoisted(() => ({
  permissions: [] as string[],
  selectedCompanyId: '' as string | null,
  companyOperational: true,
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  rpcResult: { data: null as unknown, error: null as null | { code: string; message: string } },
  revalidated: [] as string[],
}))

vi.mock('next/cache', () => ({ revalidatePath: (path: string) => { io.revalidated.push(path) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: () => false,
  requireAdminActionAccess: vi.fn(async (requirement: string[] | PermissionRequirement) => {
    const normalized = Array.isArray(requirement) ? { allOf: requirement } : requirement
    if (!hasPermissionRequirement(io.permissions, normalized)) throw new Error('Forbidden')
    return { userId: actor, email: null, roles: [], isAdmin: true, isPlatformAdmin: false, companyId: io.selectedCompanyId, permissions: io.permissions }
  }),
}))
vi.mock('@/lib/tenant/governance', () => ({
  requireCompanyOperationalForWrites: vi.fn(async (companyId: string) => {
    if (!io.companyOperational) throw new Error('Pausat: ny drift är blockerad för bolaget. Historik kan fortfarande läsas.')
    return { id: companyId, status: 'active' }
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => { io.rpcCalls.push({ name, args }); return io.rpcResult }),
    from: () => { throw new Error('Unexpected table access from the save action') },
  },
}))

import { documentDueDayDeviationAction, revokeDueDayDeviationAction } from '@/app/admin/billing/settings/actions'

const IDLE = { status: 'idle' as const, message: '' }
const customer = '00000000-0000-4000-8000-0000000000c1'
const deviation = '00000000-0000-4000-8000-0000000000d1'

function form(values: Record<string, string> = {}) {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    expected_company_id: companyA, customer_id: customer, basis: 'Avtalad förfallodag den 1:a i månaden',
    document_reference: 'AVTAL-117 bilaga 2', documented_at: '2026-11-30', valid_from: '2026-12-01', valid_to: '2027-11-30',
    deviation_id: deviation, reason: 'Avtalet har upphört', ...values,
  })) data.set(key, value)
  return data
}

beforeEach(() => {
  io.permissions = ['billing_underlay.read', 'billing.settings.manage']
  io.selectedCompanyId = companyA
  io.companyOperational = true
  io.rpcCalls = []
  io.rpcResult = { data: { id: deviation }, error: null }
  io.revalidated = []
})

describe('due-day deviation actions', () => {
  it('require billing.settings.manage and write nothing without it', async () => {
    io.permissions = ['billing_underlay.read', 'billing_underlay.export']
    for (const action of [documentDueDayDeviationAction, revokeDueDayDeviationAction]) {
      await expect(action(IDLE, form())).resolves.toEqual({ status: 'error', message: 'Du saknar behörighet att ändra faktureringsinställningar för bolaget.' })
    }
    expect(io.rpcCalls).toEqual([])
  })

  it('use only the server-selected company', async () => {
    await expect(documentDueDayDeviationAction(IDLE, form({ expected_company_id: companyB }))).resolves.toMatchObject({ status: 'error' })
    expect(io.rpcCalls).toEqual([])
    await documentDueDayDeviationAction(IDLE, form({ company_id: companyB, p_company_id: companyB }))
    expect(io.rpcCalls).toEqual([{ name: 'gridex_document_invoice_due_day_deviation_v1', args: {
      p_company_id: companyA, p_actor_user_id: actor, p_customer_id: customer, p_basis: 'Avtalad förfallodag den 1:a i månaden',
      p_document_reference: 'AVTAL-117 bilaga 2', p_documented_at: '2026-11-30T12:00:00Z', p_valid_from: '2026-12-01', p_valid_to: '2027-11-30' } }])
    expect(io.revalidated).toEqual(['/admin/billing/settings'])
  })

  it.each<Record<string, string>>([
    { basis: 'kort' }, { document_reference: '' }, { customer_id: 'x' }, { documented_at: '' }, { valid_from: '' },
    { valid_to: '' }, { valid_from: '2027-02-01', valid_to: '2027-01-31' },
  ])('refuses missing or invalid required field %j without writing', async (values) => {
    await expect(documentDueDayDeviationAction(IDLE, form(values))).resolves.toMatchObject({ status: 'error' })
    expect(io.rpcCalls).toEqual([])
  })

  it('maps native refusals to Swedish messages', async () => {
    io.rpcResult = { data: null, error: { code: '23505', message: 'invoice_due_day_deviation_overlap' } }
    await expect(documentDueDayDeviationAction(IDLE, form())).resolves.toEqual({ status: 'error',
      message: 'Kunden har redan en aktiv dokumenterad avvikelse som överlappar perioden. Återkalla den först.' })
    io.rpcResult = { data: null, error: { code: 'P0002', message: 'invoice_due_day_deviation_missing' } }
    await expect(revokeDueDayDeviationAction(IDLE, form())).resolves.toEqual({ status: 'error', message: 'Avvikelsen finns inte i det valda bolaget.' })
    expect(io.rpcCalls.at(-1)).toEqual({ name: 'gridex_revoke_invoice_due_day_deviation_v1', args: {
      p_company_id: companyA, p_actor_user_id: actor, p_deviation_id: deviation, p_reason: 'Avtalet har upphört' } })
  })

  it('revoke needs a reason', async () => {
    await expect(revokeDueDayDeviationAction(IDLE, form({ reason: '' }))).resolves.toMatchObject({ status: 'error' })
    expect(io.rpcCalls).toEqual([])
  })
})
