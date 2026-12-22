// Plan row 21v: the manual fullmakt upload on the customer card
// (app/admin/customers/[id]/actions.part-2.ts) stored whatever poa_scope values
// were posted. The posted list is now checked against the known values
// (supplier_switch, facility_information_lookup, move_out); an unknown value is
// refused before any bytes are written or any fullmakt is saved. Each company's
// upload stays in its own company.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  uploads: [] as string[],
  saved: [] as Array<Record<string, unknown>>,
  company: 'company-a',
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/server', () => ({ after: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: 'staff-a', isPlatformAdmin: true }),
  requireCompanyOperationalActionAccess: async () => ({ userId: 'staff-a', isPlatformAdmin: true }),
  isPlatformAdminContext: (guard: { isPlatformAdmin?: boolean }) => guard.isPlatformAdmin === true,
}))
vi.mock('@/lib/customers/uploadedPoaUnblock', () => ({ unblockWorkWaitingForUploadedPoa: async () => ({ status: 'not_usable', reason: 'not_under_test' }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCustomerSiteTenant: async () => undefined, assertMeteringPointTenant: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  storage: { from: () => ({ upload: async (path: string) => { io.uploads.push(`${io.company}:${path}`); return { error: null } } }) },
} }))
vi.mock('@/lib/operations/db', () => ({
  savePowerOfAttorney: async (_client: unknown, input: Record<string, unknown>) => {
    io.saved.push({ company: io.company, ...input })
    throw new Error('fixture stops after observing the saved fullmakt')
  },
  saveCustomerAuthorizationDocument: async () => { throw new Error('not reached') },
}))
vi.mock('@/app/admin/customers/[id]/actions.part-4', () => ({
  requireCustomerMutationContext: async () => ({ companyId: io.company }),
}))
vi.mock('@/app/admin/customers/[id]/actions.part-1', () => ({
  formValue: (f: FormData, k: string) => String(f.get(k) ?? '').trim(),
  normalizeDateOrNull: (v: string) => v || null,
  toBoolean: (f: FormData, k: string) => f.get(k) === 'on',
  buildCustomerDocumentPath: () => 'customer-a/site-a/fullmakt.pdf',
  auditRouteDecisionForCustomerAction: async () => undefined,
  insertAuditLog: async () => undefined,
  messageCodeForBusinessProcess: () => null,
  normalizeSwitchRequestType: () => 'supplier_switch',
  reconcileSupplierSwitchesForCustomerSites: async () => undefined,
  recordCustomerActionResult: async () => undefined,
}))

import { uploadCustomerAuthorizationDocumentAction } from '@/app/admin/customers/[id]/actions.part-2'

beforeEach(() => { io.uploads = []; io.saved = []; io.company = 'company-a' })

async function upload(scopes: string[], company = 'company-a') {
  io.company = company
  const form = new FormData()
  form.set('customer_id', 'customer-a'); form.set('site_id', 'site-a'); form.set('document_type', 'power_of_attorney')
  form.set('mark_as_signed', 'on')
  for (const scope of scopes) form.append('poa_scope', scope)
  form.set('document_file', new File(['%PDF-1.4 synthetic'], 'fullmakt.pdf', { type: 'application/pdf' }))
  try {
    await uploadCustomerAuthorizationDocumentAction(form)
    return 'done'
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe('manual fullmakt upload checks the posted scope list (plan row 21v)', () => {
  it('refuses an unknown scope before writing bytes or saving a fullmakt', async () => {
    for (const scopes of [['billing_handoff'], ['supplier_switch', 'grid_owner_data'], ['MOVE_OUT']]) {
      io.uploads = []; io.saved = []
      const message = await upload(scopes)
      expect(message).toMatch(/Okänd fullmaktsomfattning/)
      expect(io.uploads).toEqual([])
      expect(io.saved).toEqual([])
    }
  })

  it('accepts the three known scopes, move_out included, and stores exactly them', async () => {
    const message = await upload(['move_out', 'facility_information_lookup'])
    expect(message).toBe('fixture stops after observing the saved fullmakt')
    expect(io.uploads).toHaveLength(1)
    expect((io.saved[0].scopeSummary as Record<string, unknown>).scopes).toEqual(['move_out', 'facility_information_lookup'])
  })

  it('stores the scope column and the signed list from what was chosen, never the switch by default', async () => {
    for (const scopes of [['move_out'], ['facility_information_lookup'], ['supplier_switch', 'facility_information_lookup']]) await upload(scopes)
    expect(io.saved.map((row) => [row.scope, row.signedScopes])).toEqual([
      ['move_out', ['move_out']],
      ['facility_information_lookup', ['facility_information_lookup']],
      ['supplier_switch', ['supplier_switch', 'facility_information_lookup']],
    ])
  })

  it('keeps the earlier default when nothing is posted', async () => {
    await upload([])
    expect((io.saved[0].scopeSummary as Record<string, unknown>).scopes).toEqual(['supplier_switch', 'facility_information_lookup'])
  })

  it('each company stores its own upload (two companies)', async () => {
    await upload(['supplier_switch'], 'company-a')
    await upload(['move_out'], 'company-b')
    expect(io.saved.map((row) => [row.company, (row.scopeSummary as Record<string, unknown>).scopes])).toEqual([
      ['company-a', ['supplier_switch']],
      ['company-b', ['move_out']],
    ])
    expect(io.uploads.map((path) => path.split(':')[0])).toEqual(['company-a', 'company-b'])
  })
})
