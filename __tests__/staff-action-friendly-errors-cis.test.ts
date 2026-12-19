// H65 (remaining free files): errors from the CIS, unresolved outbound and grid owner
// import actions are plain Swedish. No field names (customer_id, request_id), no
// English (Switch request, Route, tenant-scope, outbound request) and no file format jargon.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({ access: vi.fn(), switchById: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: io.access,
  requirePlatformAdminActionAccess: io.access,
  isPlatformAdminContext: (ctx: { isPlatformAdmin?: boolean }) => ctx.isPlatformAdmin === true,
}))
vi.mock('@/lib/tenant/scope', () => ({
  assertUserCanOperateCompany: vi.fn(),
  getOperationalCompanyScope: vi.fn(async () => ({ companyId: null })),
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminSelectedCompanyReadScope: vi.fn(async () => ({ companyId: 'company-a', isPlatformAdmin: false })),
}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/cis/db', () => ({}))
vi.mock('@/lib/operations/db', () => ({ getSupplierSwitchRequestById: io.switchById }))
vi.mock('@/lib/masterdata/db', () => ({}))
vi.mock('@/lib/ediel/orchestrator', () => ({}))
vi.mock('@/lib/cis/edielAutomation', () => ({}))
vi.mock('@/lib/cis/bulkMeteringCoverage', () => ({}))
vi.mock('@/app/admin/operations/control-actions', () => ({}))

import {
  ingestBillingUnderlayAction, ingestMeteringValueAction, prepareGridOwnerDataRequestEdielAction,
  queueOutboundRequestAction, queueSupplierSwitchOutboundAction, saveCommunicationRouteAction,
  updateGridOwnerDataRequestStatusAction, updateOutboundRequestStatusAction, updatePartnerExportStatusAction,
  bulkQueueMissingBillingUnderlaysAction,
} from '@/app/admin/cis/actions'

const CUSTOMER_MISSING = 'Kunden kunde inte hittas. Ladda om sidan och försök igen.'
const TECHNICAL = /customer_id|request_id|export_id|outbound_request_id|metering_point_id|value_kwh|Switch request|Route|tenant|billing-underlag|Outbound/i

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}
const message = (run: () => Promise<unknown>) => run().then(() => '', (error: Error) => error.message)

beforeEach(() => {
  vi.clearAllMocks()
  io.access.mockResolvedValue({ userId: 'actor', companyId: 'company-a', isPlatformAdmin: false })
})

describe('H65: CIS actions', () => {
  it.each([
    ['queueing an outbound request', () => queueOutboundRequestAction(form({})), CUSTOMER_MISSING],
    ['adding a billing underlay', () => ingestBillingUnderlayAction(form({})), CUSTOMER_MISSING],
    ['updating an outbound request', () => updateOutboundRequestStatusAction(form({})),
      'Utskicket kunde inte hittas. Ladda om sidan och försök igen.'],
    ['updating a grid owner request', () => updateGridOwnerDataRequestStatusAction(form({})),
      'Begäran till nätägaren kunde inte hittas. Ladda om sidan och försök igen.'],
    ['updating a partner export', () => updatePartnerExportStatusAction(form({})),
      'Partnerexporten kunde inte hittas. Ladda om sidan och försök igen.'],
    ['adding a meter value', () => ingestMeteringValueAction(form({ customer_id: 'c' })),
      'Välj kund och mätpunkt och ange mätvärdet i kWh.'],
    ['queueing a supplier switch without a switch', () => queueSupplierSwitchOutboundAction(form({})),
      'Leverantörsbytet kunde inte hittas. Ladda om sidan och försök igen.'],
    ['preparing a grid owner message', () => prepareGridOwnerDataRequestEdielAction(form({})),
      'Begäran till nätägaren kunde inte hittas. Ladda om sidan och försök igen.'],
    ['bulk billing underlays without a month', () => bulkQueueMissingBillingUnderlaysAction(form({})),
      'Välj en månad för fakturaunderlagen.'],
    ['saving a route without a company', () => saveCommunicationRouteAction(form({})), 'Välj bolag först.'],
  ])('%s says what is missing in plain Swedish', async (_name, run, expected) => {
    const text = await message(run)
    expect(text).toBe(expected)
    expect(text).not.toMatch(TECHNICAL)
  })

  it('a switch from another company reads as not found, in Swedish', async () => {
    io.switchById.mockResolvedValue({ id: 'switch-b', company_id: 'company-b' })
    const text = await message(() => queueSupplierSwitchOutboundAction(form({ request_id: 'switch-b' })))
    expect(text).toBe('Leverantörsbytet kunde inte hittas. Ladda om sidan och försök igen.')
  })
})
