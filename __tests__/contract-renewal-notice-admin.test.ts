// QB23: the admin page Förlängningar and its actions. The page is guarded first, reads only the
// selected company, shows "Väntar på verifierad avsändare" with a link to the sender settings,
// offers "Skicka förberett besked" from main's fixed-term task and shows the settings form only
// to the owner. Actions check the actor for the company they change.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b1'
const TASK_V8 = '1b4f0e3a-9c2d-8e5f-a1b2-c3d4e5f60718'

const mocks = vi.hoisted(() => ({
  calls: [] as Array<{ fn: string; args: unknown[] }>,
  rows: [] as unknown[],
  settings: null as unknown,
  today: '2026-12-15',
  verified: true,
  owner: false,
  canAct: true,
  operational: vi.fn(),
  scopedAction: vi.fn(),
  sendNow: vi.fn(),
  sendFixed: vi.fn(),
  registerPost: vi.fn(),
  updateSettings: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async (...args: unknown[]) => { mocks.calls.push({ fn: 'requireAdminPageKeyAccess', args }); return { userId: 'user-1', companyId: COMPANY } },
  requireCompanyScopedAdminAccess: async (...args: unknown[]) => { mocks.calls.push({ fn: 'requireCompanyScopedAdminAccess', args }); return { userId: 'user-1' } },
  requireCompanyOperationalActionAccess: mocks.operational,
  requireCompanyScopedActionAccess: mocks.scopedAction,
}))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentCompanyOperationalAction: async () => mocks.canAct }))
vi.mock('@/lib/contract-renewals/db', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/contract-renewals/db')>(),
  readContractRenewalSettings: async (companyId: string) => { mocks.calls.push({ fn: 'readSettings', args: [companyId] }); return mocks.settings },
  isContractRenewalSettingsOwner: async () => mocks.owner,
  listContractTermOverviewRows: async (input: { companyId: string }) => { mocks.calls.push({ fn: 'overview', args: [input.companyId] }); return mocks.rows },
  updateContractRenewalSettings: mocks.updateSettings,
}))
vi.mock('@/lib/contract-renewals/send', () => ({
  companySenderVerified: async () => mocks.verified, loadNoticeTemplate: vi.fn(), sendContractNoticeEmail: vi.fn(),
}))
vi.mock('@/lib/email/withdrawalLateNotice', () => ({ readCustomerServiceContact: vi.fn() }))
vi.mock('@/lib/contract-renewals/staff', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/contract-renewals/staff')>(),
  sendContractNoticeNow: mocks.sendNow,
  sendFixedTermEndNoticeFromTask: mocks.sendFixed,
  registerContractNoticeSentByPost: mocks.registerPost,
}))
vi.mock('@/lib/time/stockholm', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/time/stockholm')>(),
  currentStockholmCalendarDate: () => mocks.today,
}))

import ContractRenewalsPage from '@/app/admin/contracts/forlangningar/page'
import {
  registerNoticeSentByPostAction,
  sendContractNoticeNowAction,
  sendFixedTermEndNoticeAction,
  updateContractRenewalSettingsAction,
} from '@/app/admin/contracts/forlangningar/actions'
import { DEFAULT_CONTRACT_RENEWAL_SETTINGS } from '@/lib/contract-renewals/db'
import { ContractNoticeStaffError } from '@/lib/contract-renewals/staff'
import { loadContractRenewalOverview } from '@/lib/contract-renewals/overview'

function overviewRow(extra: Record<string, unknown> = {}) {
  return {
    company_id: COMPANY, customer_id: '00000000-0000-4000-8000-0000000000c1', contract_id: '00000000-0000-4000-8000-000000000101',
    source: 'renewing', term_end_on: '2027-03-01', contract_name: 'Rörligt elavtal', contract_number: 'AV-100001', customer_contract_reference: null,
    contract_type: 'variable_monthly', binding_months: 12, auto_renew_term_months: 12, notice_days: null, notice_months: 1,
    termination_notice_date: null, status: 'active', auto_renew_enabled: true, break_fee_sek: null, customer_name: 'Anna Andersson',
    customer_type: 'consumer', notices: [], end_notice_record: null, ...extra,
  }
}

async function render(params: Record<string, string> = {}) {
  return renderToStaticMarkup(await ContractRenewalsPage({ searchParams: Promise.resolve(params) }))
}

function form(entries: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(entries)) data.set(key, value)
  return data
}

async function redirectOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.startsWith('redirect:')) return decodeURIComponent(message.slice('redirect:'.length))
    throw error
  }
  throw new Error('expected a redirect')
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.calls.length = 0
  mocks.rows = [overviewRow()]
  mocks.settings = DEFAULT_CONTRACT_RENEWAL_SETTINGS
  mocks.today = '2026-12-15'
  mocks.verified = true
  mocks.owner = false
  mocks.canAct = true
  mocks.operational.mockResolvedValue({ userId: 'user-1' })
  mocks.scopedAction.mockResolvedValue({ userId: 'owner-1' })
})

describe('page', () => {
  it('guards first and reads only the selected company', async () => {
    await render({ company: COMPANY })
    expect(mocks.calls[0]).toEqual({ fn: 'requireAdminPageKeyAccess', args: ['contracts.catalog'] })
    expect(mocks.calls[1]).toEqual({ fn: 'requireCompanyScopedAdminAccess', args: [COMPANY] })
    expect(mocks.calls.filter((call) => call.fn === 'overview').map((call) => call.args[0])).toEqual([COMPANY])
  })

  it('shows the due notice, the send form and, without a verified sender, the waiting banner with the settings link', async () => {
    mocks.verified = false
    const html = await render()
    expect(html).toContain('Väntar på verifierad avsändare')
    expect(html).toContain('href="/admin/company-settings/avsandare-och-f-skatt"')
    expect(html).toContain('Ska skickas senast 31 december 2026')
    expect(html).toContain('Skicka nu')
    expect(html).toContain('Registrera skickat per brev')
    expect(html).toContain('Produkt och pris efter slutet är inte angivna')
  })

  it('shows a held notice with its status and reason, and the fixed-term prepared notice from main task', async () => {
    mocks.rows = [
      overviewRow({ notices: [{ id: 'n1', kind: 'binding_end_notice', status: 'held_unverified_sender', channel: null, due_by: '2026-12-31', sent_at: null,
        held_reason: 'verified_sender_required', operator_task_id: null, communication_log_id: null, reasons: ['verified_sender_required'], updated_at: 'x' }] }),
      overviewRow({ contract_id: '00000000-0000-4000-8000-000000000102', source: 'fixed_term', auto_renew_enabled: false,
        end_notice_record: { occurred_on: '2026-12-01', due_by: '2026-12-31', channel: 'manual_review_required', notice_reference: TASK_V8 } }),
    ]
    const html = await render()
    expect(html).toContain('Information inför bindningstidens slut (tidigast 90 dagar, senast två månader och minst 60 dagar före):</span> Väntar på verifierad avsändare')
    expect(html).toContain('Skicka förberett besked')
    expect(html).toContain(`name="task_id" value="${TASK_V8}"`)
  })

  it('after the last day a letter posted in time can still be registered for 14 days, but nothing can be sent', async () => {
    mocks.today = '2027-01-05'
    mocks.rows = [overviewRow({ contract_type: 'fixed' })]
    const html = await render()
    expect(html).not.toContain('Skicka nu')
    expect(html).toContain('Registrera skickat per brev')
    expect(html).toContain('name="price_stated"')
    mocks.today = '2027-01-15'
    expect(await render()).not.toContain('Registrera skickat per brev')
  })

  it('hides actions without the permission and the settings form from anyone but the owner', async () => {
    mocks.canAct = false
    let html = await render()
    expect(html).not.toContain('Skicka nu')
    expect(html).toContain('Inställningarna ändras av bolagets ägare.')
    mocks.owner = true
    html = await render()
    expect(html).toContain('Spara inställningar')
  })

  it('the sent view lists only sent notices', async () => {
    mocks.rows = [overviewRow(), overviewRow({ contract_id: '00000000-0000-4000-8000-000000000103', customer_name: 'Bertil Berg',
      notices: [{ id: 'n2', kind: 'binding_end_notice', status: 'sent', channel: 'email', due_by: '2026-12-31', sent_at: 'x', held_reason: null,
        operator_task_id: null, communication_log_id: 'log', reasons: [], updated_at: 'x' }] })]
    const html = await render({ view: 'sent' })
    expect(html).toContain('Bertil Berg')
    expect(html).not.toContain('Anna Andersson')
  })
})

describe('actions', () => {
  it('send now: operational guard for the company, then the staff send with the confirmations', async () => {
    mocks.sendNow.mockResolvedValue({ status: 'sent', logId: 'log-1' })
    const url = await redirectOf(sendContractNoticeNowAction(form({ company_id: COMPANY, contract_id: '00000000-0000-4000-8000-000000000101',
      kind: 'binding_end_notice', channel_confirmed: 'yes' })))
    expect(mocks.operational).toHaveBeenCalledWith(COMPANY, { allOf: ['contracts.read', 'communication.send'] })
    expect(mocks.sendNow).toHaveBeenCalledWith(expect.objectContaining({ companyId: COMPANY, actorUserId: 'user-1', today: '2026-12-15',
      channelConfirmed: true, renewalTermConfirmed: false }))
    expect(url).toContain('status=ok')
  })

  it('a refused guard sends nothing; a staff refusal is shown as written', async () => {
    mocks.operational.mockRejectedValueOnce(new Error('Du saknar aktiv ändringsbehörighet för valt bolag.'))
    const denied = await redirectOf(sendContractNoticeNowAction(form({ company_id: OTHER, contract_id: '00000000-0000-4000-8000-000000000101', kind: 'binding_end_notice' })))
    expect(denied).toContain('Du saknar aktiv ändringsbehörighet för valt bolag.')
    expect(mocks.sendNow).not.toHaveBeenCalled()
    mocks.sendFixed.mockRejectedValueOnce(new ContractNoticeStaffError('already_sent', 'Beskedet är redan skickat för det här avtalet och slutdatumet.'))
    const refused = await redirectOf(sendFixedTermEndNoticeAction(form({ company_id: COMPANY, task_id: TASK_V8 })))
    expect(refused).toContain('Beskedet är redan skickat för det här avtalet och slutdatumet.')
  })

  it('accepts main UUIDv8 task ids for the fixed-term send and the letter registration', async () => {
    mocks.sendFixed.mockResolvedValue({ status: 'sent', logId: 'log-1', legalRecordId: null })
    expect(await redirectOf(sendFixedTermEndNoticeAction(form({ company_id: COMPANY, task_id: TASK_V8 })))).toContain('nästa körning')
    expect(mocks.sendFixed).toHaveBeenCalledWith(expect.objectContaining({ companyId: COMPANY, taskId: TASK_V8 }))
    await redirectOf(registerNoticeSentByPostAction(form({ company_id: COMPANY, task_id: TASK_V8, posted_on: '2026-12-14' })))
    expect(mocks.registerPost).toHaveBeenCalledWith(expect.objectContaining({ taskId: TASK_V8, postedOn: '2026-12-14' }))
  })

  it('settings: company admin guard, the database decides the owner and its codes become Swedish', async () => {
    mocks.updateSettings.mockRejectedValueOnce(Object.assign(new Error('contract_renewal_settings_owner_required'), { code: '42501' }))
    const url = await redirectOf(updateContractRenewalSettingsAction(form({ company_id: COMPANY, notice_lead_days: '75', reminder_days_before_end: '30' })))
    expect(mocks.scopedAction).toHaveBeenCalledWith(COMPANY)
    expect(url).toContain('Bara bolagets ägare kan ändra inställningarna')
    await redirectOf(updateContractRenewalSettingsAction(form({ company_id: COMPANY, notice_lead_days: '80', reminder_days_before_end: '20',
      reminder_enabled: 'yes', follow_on_product_name: 'Rörligt månadspris', follow_on_price_reference: 'Spotpris + 6 öre/kWh', follow_on_notice_months: '1' })))
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({ companyId: COMPANY, actorUserId: 'owner-1', reminderEnabled: true, reminderDaysBeforeEnd: 20,
      noticeLeadDays: 80, followOnProductName: 'Rörligt månadspris', followOnPriceReference: 'Spotpris + 6 öre/kWh', followOnDescription: null, followOnNoticeMonths: 1 })
  })
})

describe('read function for the customer card (not wired here)', () => {
  it('loadContractRenewalOverview: one contract of the company with its 11 § window and state', async () => {
    const contractId = '00000000-0000-4000-8000-000000000101'
    mocks.rows = [overviewRow({ source: 'fixed_term', end_notice_record: { occurred_on: '2026-12-10', due_by: '2026-12-31', channel: 'post', notice_reference: 'brev' } })]
    expect(await loadContractRenewalOverview(COMPANY, contractId, '2026-12-15')).toMatchObject({
      contract_id: contractId, state: 'fixed_term_ends', noticeState: 'sent', noticeSentChannel: 'post', noticeWindow: { from: '2026-12-01', by: '2026-12-31' },
    })
    mocks.rows = [overviewRow({ source: 'fixed_term', end_notice_record: { occurred_on: '2026-12-01', due_by: '2026-12-31', channel: 'manual_review_required', notice_reference: TASK_V8 } })]
    expect(await loadContractRenewalOverview(COMPANY, contractId, '2027-01-02')).toMatchObject({ noticeState: 'overdue', noticeSentChannel: null })
    mocks.rows = [overviewRow({ termination_notice_date: '2026-11-20' })]
    expect(await loadContractRenewalOverview(COMPANY, contractId, '2026-12-15')).toMatchObject({ state: 'terminated', noticeState: 'not_needed' })
    mocks.rows = []
    expect(await loadContractRenewalOverview(COMPANY, contractId, '2026-12-15')).toBeNull()
    expect(mocks.calls.filter((call) => call.fn === 'overview').every((call) => call.args[0] === COMPANY)).toBe(true)
  })
})
