// H65: the remaining operations and grid owner import errors are plain Swedish: no
// "switchärende"/"switchstatus", no "customer_id", no "JSON array".
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({ switchById: vi.fn(), siteById: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: vi.fn(async () => ({ userId: 'actor', companyId: 'company-a', isPlatformAdmin: false })),
  isPlatformAdminContext: () => false,
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/operations/db', () => ({ getSupplierSwitchRequestById: io.switchById, findCustomerSiteById: io.siteById }))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminSelectedCompanyReadScope: vi.fn(async () => ({ companyId: 'company-a', isPlatformAdmin: false })),
  resolveAdminTenantReadScope: vi.fn(async () => ({ companyId: 'company-a', isPlatformAdmin: false })),
}))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: vi.fn() }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({}))

import { updateSupplierSwitchStatusFromAdminAction, validateSupplierSwitchBeforeProcessingAction } from '@/app/admin/operations/actions'
import { importGridOwnerFileAction } from '@/app/admin/customers/[id]/grid-owner-import-actions'

const TECHNICAL = /switch|customer_id|json|array/i
const SWITCH_MISSING = 'Leverantörsbytet kunde inte hittas. Ladda om sidan och försök igen.'
const form = (fields: Record<string, string | File>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}
const message = (run: () => Promise<unknown>) => run().then(() => '', (error: Error) => error.message)

beforeEach(() => { vi.clearAllMocks(); io.switchById.mockResolvedValue(null); io.siteById.mockResolvedValue(null) })

describe('H65: operations and grid owner import', () => {
  it('an invalid manual status says to choose a valid status', async () => {
    const text = await message(() => updateSupplierSwitchStatusFromAdminAction(form({ request_id: 'switch-a', status: 'nonsense' })))
    expect(text).toBe('Välj en giltig status för leverantörsbytet.')
    expect(text).not.toMatch(TECHNICAL)
  })

  it('a switch that cannot be read says it could not be found', async () => {
    const text = await message(() => validateSupplierSwitchBeforeProcessingAction(form({ request_id: 'switch-a' })))
    expect(text).toBe(SWITCH_MISSING)
  })

  it('a switch without its site names the site', async () => {
    io.switchById.mockResolvedValue({ id: 'switch-a', site_id: 'site-a', company_id: 'company-a' })
    const text = await message(() => validateSupplierSwitchBeforeProcessingAction(form({ request_id: 'switch-a' })))
    expect(text).toBe('Anläggningen för leverantörsbytet kunde inte hittas. Ladda om sidan och försök igen.')
    expect(text).not.toMatch(TECHNICAL)
  })

  it('the grid owner import explains a missing customer and a wrong file format', async () => {
    expect(await message(() => importGridOwnerFileAction(form({}))))
      .toBe('Kunden kunde inte hittas. Ladda om sidan och försök igen.')
    const file = new File(['{"not":"a list"}'], 'rader.json', { type: 'application/json' })
    const text = await message(() => importGridOwnerFileAction(form({ customer_id: 'customer-a', file })))
    expect(text).toBe('Filen har fel format. Den ska innehålla en lista med rader.')
    expect(text).not.toMatch(TECHNICAL)
  })
})
