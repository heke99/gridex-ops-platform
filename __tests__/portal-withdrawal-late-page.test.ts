// masterplan: G2-ANGERFUNKTION
// Lag 2005:59 2 kap. 12 § and samlad åtgärdsplan F1a: a late
// withdrawal attempt in the portal is refused; the page says the period has
// passed and, only when the notice is stored for the customer's own contract
// and day, that an e-mail with the customer service contact was sent.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerPortalContractRow, CustomerPortalContext, CustomerPortalSiteRow } from '@/lib/customer-portal/types'

const io = vi.hoisted(() => ({
  context: null as unknown,
  contracts: [] as unknown[],
  sites: [] as unknown[],
  open: vi.fn(),
  read: vi.fn(),
  submit: vi.fn(),
  resend: vi.fn(),
  windows: vi.fn(),
  late: vi.fn(),
  user: { id: '00000000-0000-4000-8000-0000000000a1' } as { id: string } | null,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`) } }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: io.user }, error: null }) } }),
}))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => io.context,
  getPortalSelectedSite: async () => null,
  listPortalContractHistory: async () => ({ contracts: io.contracts, continued: false, nextCursor: null }),
  listPortalSites: async () => io.sites,
}))
vi.mock('@/lib/email/withdrawalLateNotice', () => ({ readWithdrawalLateNotice: io.late }))
vi.mock('@/lib/customer-portal/contractNoticeDates', () => ({ listPortalContractNoticeDates: async () => new Map() }))
vi.mock('@/lib/customer-portal/contractDeliveryEnds', () => ({ listPortalContractDeliveryEnds: async () => new Map() }))
vi.mock('@/lib/customer-legal/portalWithdrawal', async (original) => ({
  ...await original<typeof import('@/lib/customer-legal/portalWithdrawal')>(),
  listPortalOpenWithdrawals: io.open,
  readPortalWithdrawalReceipt: io.read,
}))
// The portal's withdrawal goes through the late-review flow (lag 2005:59 2 kap. 12 §).
vi.mock('@/lib/customer-legal/withdrawalRequests', () => ({
  submitPortalWithdrawalRequest: io.submit,
  resendPortalWithdrawalRequestReceipt: io.resend,
  listPortalWithdrawalOffers: io.windows,
}))

import PortalContractsPage from '@/app/portal/avtal/page'
import { PortalWithdrawalPeriodPassedError, portalWithdrawalWindow, type PortalWithdrawalWindow } from '@/lib/customer-legal/portalWithdrawal'
import { submitPortalWithdrawalAction } from '@/app/portal/avtal/actions'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), owner = id(10), viewer = id(11), site = id(20), contractId = id(30), viewerContract = id(31)

function contractRow(input: Partial<CustomerPortalContractRow>): CustomerPortalContractRow {
  return {
    id: contractId, company_id: company, customer_id: owner, site_id: site, contract_name: 'Rörligt elpris', contract_type: 'variable_monthly',
    status: 'signed', starts_at: null, ends_at: null, signed_at: '2026-12-05T10:00:00Z', monthly_fee_sek: null, invoice_fee_sek: null, start_fee_sek: null,
    admin_fee_sek: null, break_fee_sek: null, spot_markup_ore_per_kwh: null, variable_fee_ore_per_kwh: null, fixed_price_ore_per_kwh: null,
    green_fee_mode: null, green_fee_value: null, binding_months: null, notice_months: null, created_at: '2026-12-05T10:00:00Z',
    // Online signing stores the end of the Swedish day 14 (Saturday 19 December).
    withdrawal_deadline_at: '2026-12-19T22:59:59.999Z',
    ...input,
  }
}

const customer = (customerId: string, name: string, email: string | null, type = 'private', orgNumber: string | null = null) => ({
  id: customerId, org_number: orgNumber, customer_number: null, customer_type: type, status: 'active', first_name: null, last_name: null, full_name: name, company_name: null, email, phone: null,
})

async function render(params: { anger?: string; kvitto?: string; avtal?: string; dag?: string } = {}) {
  return renderToStaticMarkup(await PortalContractsPage({ searchParams: Promise.resolve(params) }))
}

beforeEach(() => {
  io.context = {
    companyId: company, customerIds: [owner, viewer], requestResponseCustomerIds: [owner],
    customers: [customer(owner, 'Anna Andersson', 'anna@example.test'), customer(viewer, 'Bertil Berg', 'bertil@example.test')],
  } as unknown as CustomerPortalContext
  io.contracts = [contractRow({}), contractRow({ id: viewerContract, customer_id: viewer, site_id: null, contract_name: 'Fast pris' })]
  io.sites = [{ id: site, customer_id: owner, street: 'Storgatan 1', postal_code: '111 22', city: 'Stockholm', site_name: 'Hemma', facility_id: null } as CustomerPortalSiteRow]
  io.open.mockReset().mockResolvedValue(new Map())
  io.read.mockReset().mockResolvedValue(null)
  io.submit.mockReset()
  io.resend.mockReset()
  // The real window rule on the portal's own customers, on a fixed day inside the period.
  io.windows.mockReset().mockImplementation(async (input: { customerIds: string[]; knownCustomers: Array<{ id: string; customer_type: string; org_number?: string | null }>; contracts: CustomerPortalContractRow[] }) => {
    // The page passes the portal context's customers; the org number stands in for the company read.
    const customers = input.knownCustomers.map(c => ({ ...c, org_number: c.org_number ?? null }))
    const windows = new Map<string, PortalWithdrawalWindow>()
    for (const contract of input.contracts) {
      const holder = input.customerIds.includes(contract.customer_id) ? customers.find(c => c.id === contract.customer_id) ?? null : null
      const window = portalWithdrawalWindow(contract, holder, '2026-12-10')
      if (window) windows.set(contract.id, window)
    }
    return windows
  })
  io.user = { id: '00000000-0000-4000-8000-0000000000a1' }
  io.late.mockReset().mockResolvedValue(null)
})

const form = (fields: Record<string, string>) => { const f = new FormData(); for (const [key, value] of Object.entries(fields)) f.set(key, value); return f }

describe('a late attempt in the portal', () => {
  it('the action sends a proven late attempt to its own notice, with the contract and the attempt day', async () => {
    io.submit.mockRejectedValue(new PortalWithdrawalPeriodPassedError('2026-12-21', '2026-12-22', 'sent'))
    await expect(submitPortalWithdrawalAction(form({ contract_id: contractId, confirm: 'ja' })))
      .rejects.toThrow(`REDIRECT:/portal/avtal?anger=forsent&avtal=${contractId}&dag=2026-12-22`)
    expect(io.submit).toHaveBeenCalledExactlyOnceWith({ companyId: company, customerIds: [owner], contractId, actorUserId: io.user!.id })
    // No right at all (AB) keeps its own notice and never claims a mail.
    io.submit.mockRejectedValue(new Error('portal_withdrawal_no_withdrawal_right'))
    await expect(submitPortalWithdrawalAction(form({ contract_id: contractId, confirm: 'ja' }))).rejects.toThrow('REDIRECT:/portal/avtal?anger=saknas')
  })

  it('the page says the period has passed and that the e-mail with the customer service contact was sent', async () => {
    io.late.mockResolvedValue({ state: 'sent', lastWithdrawalDay: '2026-12-21' })
    const page = await render({ anger: 'forsent', avtal: contractId, dag: '2026-12-22' })
    expect(page).toMatch(/role="status"[^>]*>Rätten att ångra avtalet gällde till och med 2026-12-21, så din ånger har inte registrerats\. Vi har skickat ett mejl till dig med kundtjänstens kontaktuppgifter\./)
    expect(io.late).toHaveBeenCalledExactlyOnceWith({ companyId: company, customerIds: [owner], contractId, attemptDay: '2026-12-22' })
  })

  it('without a stored notice for the contract and day the page never claims an e-mail', async () => {
    for (const state of [null, { state: 'failed', lastWithdrawalDay: '2026-12-21' }, { state: 'blocked', lastWithdrawalDay: '2026-12-21' }]) {
      io.late.mockResolvedValue(state)
      const page = await render({ anger: 'forsent', avtal: contractId, dag: '2026-12-22' })
      expect(page).toContain('så din ånger har inte registrerats. Kontakta kundtjänst om du vill avsluta avtalet eller har frågor.')
      expect(page).not.toContain('Vi har skickat ett mejl')
    }
    io.late.mockReset().mockResolvedValue({ state: 'sent', lastWithdrawalDay: '2026-12-21' })
    // A crafted link with no valid contract or day reads nothing.
    for (const params of [{ avtal: 'not-a-uuid', dag: '2026-12-22' }, { avtal: contractId, dag: '22 dec' }, {}]) {
      const page = await render({ anger: 'forsent', ...params })
      expect(page).toContain('Rätten att ångra avtalet har upphört')
      expect(page).not.toContain('Vi har skickat ett mejl')
    }
    expect(io.late).not.toHaveBeenCalled()
  })

  it('a reader failure still shows the refusal', async () => {
    io.late.mockRejectedValue(new Error('down'))
    const page = await render({ anger: 'forsent', avtal: contractId, dag: '2026-12-22' })
    expect(page).toContain('Kontakta kundtjänst om du vill avsluta avtalet eller har frågor.')
  })

  it('a late contract without proof still offers the withdrawal and says that staff assess it', async () => {
    io.windows.mockResolvedValue(new Map([[contractId, { lastDay: '2026-12-21', review: true }]]))
    const page = await render()
    expect(page).toContain('Den ordinarie ångerfristen gällde till och med 2026-12-21.')
    expect(page).toContain('kan du ha rätt att ångra avtalet även senare')
    expect(page).toContain('Bekräfta ånger')
  })
})
