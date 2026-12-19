// H65: errors from staff actions are plain Swedish and tell the user what to do. No English,
// field names, message codes or developer instructions.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: vi.fn(async () => ({
    userId: 'synthetic-user', email: null, permissions: [], roles: [], isAdmin: true, isPlatformAdmin: false, companyId: 'synthetic-company',
  })),
  isPlatformAdminContext: () => false,
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: vi.fn(async () => ({ companyId: 'synthetic-company', isPlatformAdmin: false })),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn(async () => ({})) }))

import { customerOperationActionError, runSwitchReadinessAction } from '@/app/admin/customers/[id]/actions.part-2'
import { createCustomerInternalNoteAction } from '@/app/admin/customers/[id]/actions.part-1'
import { createGridOwnerDataRequestAction } from '@/app/admin/customers/[id]/actions.part-3'
import { createPartnerExportAction } from '@/app/admin/customers/[id]/actions.part-4'
import { continueSwitchEdielAutomationFromCustomerAction } from '@/app/admin/customers/[id]/switch-actions'
import { updateOperationTaskStatusFromAdminAction } from '@/app/admin/operations/actions'

const CUSTOMER_MISSING = 'Kunden kunde inte hittas. Ladda om sidan och försök igen.'

function form(values: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

beforeEach(() => vi.clearAllMocks())

describe('H65: friendly errors from staff actions', () => {
  it('asks the user to contact support instead of running a migration', () => {
    const state = customerOperationActionError(new Error('relation "customer_automation_jobs" does not exist'), 'fallback')
    expect(state.message).not.toMatch(/migration|OPS-/i)
    expect(state.message).toMatch(/^Något gick fel\. Kontakta support och ange referens [A-Za-z0-9-]+\.$/)
    expect(state.title).toBe('Åtgärden kunde inte slutföras')
  })

  it.each([
    ['running the switch readiness check', () => runSwitchReadinessAction(form({ site_id: 'site' }))],
    ['adding an internal note', () => createCustomerInternalNoteAction(form({ body: 'Anteckning' }))],
    ['requesting grid owner data', () => createGridOwnerDataRequestAction(form({}))],
    ['creating a partner export', () => createPartnerExportAction(form({}))],
  ])('says the customer could not be found when %s without a customer', async (_name, run) => {
    await expect(run()).rejects.toThrow(CUSTOMER_MISSING)
  })

  it('asks for the note text when an internal note is empty', async () => {
    await expect(createCustomerInternalNoteAction(form({ customer_id: 'customer' }))).rejects.toThrow('Skriv en anteckning först.')
  })

  it('says the site could not be found when the readiness check has no site', async () => {
    await expect(runSwitchReadinessAction(form({ customer_id: 'customer' }))).rejects.toThrow('Anläggningen kunde inte hittas. Ladda om sidan och försök igen.')
  })

  it('explains a missing switch and an unknown switch step without field names or codes', async () => {
    await expect(continueSwitchEdielAutomationFromCustomerAction(form({ message_type: 'Z03' })))
      .rejects.toThrow('Leverantörsbytet kunde inte hittas. Ladda om sidan och försök igen.')
    await expect(continueSwitchEdielAutomationFromCustomerAction(form({ switch_request_id: 'switch', message_type: 'Z99' })))
      .rejects.toThrow('Ogiltigt steg i leverantörsbytet. Ladda om sidan och försök igen.')
  })

  it('explains a missing operations task in Swedish', async () => {
    await expect(updateOperationTaskStatusFromAdminAction(form({ status: 'done' })))
      .rejects.toThrow('Uppgiften kunde inte hittas. Ladda om sidan och försök igen.')
  })
})
