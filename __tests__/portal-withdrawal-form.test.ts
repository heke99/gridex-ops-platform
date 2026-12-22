// masterplan: G2-ANGERFUNKTION, F005
// Avtalsgranskning 2026-12-17, AVT-031 and AVT-046: the withdrawal form on
// /portal/avtal and its actions. The page shows the same shifted last day as
// the receipt, PDF and e-mails, who and what the withdrawal is about and where
// the receipt goes, and the action needs an explicit confirmation.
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

import { readdirSync, readFileSync } from 'node:fs'
import SigningPageWithdrawal from '@/app/sign/contract/[token]/SigningPageWithdrawal'
import { DEFAULT_EMAIL_TEMPLATES } from '@/lib/email/emailTemplates'
import { WITHDRAWAL_RIGHT_BODY } from '@/lib/customer-legal/withdrawalInformation'
import PortalContractsPage from '@/app/portal/avtal/page'
import { portalWithdrawalWindow, type PortalWithdrawalWindow } from '@/lib/customer-legal/portalWithdrawal'
import { resendPortalWithdrawalReceiptAction, submitPortalWithdrawalAction } from '@/app/portal/avtal/actions'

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

async function render(params: { anger?: string; kvitto?: string } = {}) {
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
})

describe('AVT-031: the page shows the shifted last day', () => {
  it('a contract signed on 5 December shows 21 December, as the receipt does', async () => {
    const page = await render()
    expect(page).toContain('Du kan ångra avtalet inom 14 dagar från att du tecknade det, till och med 2026-12-21.')
    expect(page).not.toContain('2026-12-19')
    expect(page).not.toContain('ett år')
  })

  it('a company customer (aktiebolag) gets no withdrawal form; a sole trader does', async () => {
    io.context = { ...(io.context as object), customers: [customer(owner, 'Anna AB', 'anna@example.test', 'business', '556677-8899')] } as unknown as CustomerPortalContext
    expect(await render()).not.toContain('Bekräfta ånger')
    io.context = { ...(io.context as object), customers: [customer(owner, 'Anna Firma', 'anna@example.test', 'business', '19800101-1234')] } as unknown as CustomerPortalContext
    expect(await render()).toContain('Bekräfta ånger')
  })

  it('when the withdrawal right cannot be read the page says so instead of hiding it silently', async () => {
    io.windows.mockRejectedValue(new Error('down'))
    const page = await render()
    expect(page).toContain('Uppgifterna om ångerrätt kunde inte hämtas. Försök igen.')
    expect(page).not.toContain('Bekräfta ånger')
  })
})

describe('AVT-046: the withdrawal form', () => {
  it('shows the customer, the contract, the facility, the signing day and the receipt address, with a required confirmation', async () => {
    const page = await render()
    const form = page.slice(page.indexOf('Ångra avtalet här'), page.indexOf('Bekräfta ånger'))
    for (const text of ['Anna Andersson', 'Rörligt elpris', 'Storgatan 1, 111 22, Stockholm', '2026-12-05', 'Kvittot skickas till', 'anna@example.test', 'Jag vill ångra avtalet']) {
      expect(form).toContain(text)
    }
    expect(form).toContain('<input type="checkbox" required="" name="confirm" value="ja"/>')
    expect(form).toContain(`name="contract_id" value="${contractId}"`)
    // Only the owner gets the form; the viewer's contract says who can withdraw.
    expect(page.split('Bekräfta ånger')).toHaveLength(2)
    expect(page).toContain('Bara kontots ägare kan ångra avtalet.')
    expect(page).not.toContain('bertil@example.test')
    expect(io.open).toHaveBeenCalledExactlyOnceWith({ companyId: company, customerIds: [owner], contractIds: [contractId] })
  })

  it('a customer without an e-mail address is told the receipt is shown on the page', async () => {
    io.context = { ...(io.context as object), customers: [customer(owner, 'Anna Andersson', null)] } as unknown as CustomerPortalContext
    expect(await render()).toContain('Vi har ingen e-postadress till dig. Du får kvittot här på sidan.')
  })

  it('a consumer contract without a stored deadline still offers the withdrawal', async () => {
    io.contracts = [contractRow({ withdrawal_deadline_at: null, signed_at: new Date(Date.now() - 3 * 86_400_000).toISOString() })]
    const page = await render()
    expect(page).toContain('Du kan ångra avtalet inom 14 dagar från att du tecknade det, till och med')
    expect(page).toContain('Bekräfta ånger')
  })

  it('an open request shows its receipt time and reference instead of a new form, with a resend when the e-mail failed', async () => {
    io.open.mockResolvedValue(new Map([[contractId, { reference: 'ANGER-1A2B3C4D', receivedAt: '2026-12-21T08:30:00.000Z', receivedOn: '2026-12-21', receiptEmail: 'failed' }]]))
    const page = await render()
    expect(page).toContain('Du har ångrat avtalet. Vi tog emot det 21 december 2026 kl. 09:30. Ditt kvittonummer är ANGER-1A2B3C4D.')
    expect(page).toContain('Skicka kvittot igen')
    expect(page).not.toContain('Bekräfta ånger')
  })

  it('the receipt notice states the receipt time and the e-mail state, and stays neutral when staff assess it', async () => {
    io.read.mockResolvedValue({ reference: 'ANGER-1A2B3C4D', withinDeadline: true, receivedAt: '2026-12-21T08:30:00.000Z', receiptEmail: 'queued' })
    const received = await render({ anger: 'mottagen', kvitto: 'ANGER-1A2B3C4D' })
    expect(received).toMatch(/role="status"[^>]*>Vi har tagit emot din begäran om att ångra avtalet\. Ditt kvittonummer är ANGER-1A2B3C4D\. Spara det om du behöver kontakta oss\. Vi tog emot den 21 december 2026 kl\. 09:30\. Vi skickar också kvittot till din e-post\./)
    io.read.mockResolvedValue({ reference: 'ANGER-1A2B3C4D', withinDeadline: null, receivedAt: '2026-12-21T08:30:00.000Z', receiptEmail: 'failed' })
    const assessed = await render({ anger: 'mottagen', kvitto: 'ANGER-1A2B3C4D' })
    expect(assessed).toContain('Vi kunde inte skicka kvittot till din e-post just nu.')
    expect(assessed).toContain('Vi går igenom den och kontaktar dig om vad som gäller.')
    expect(assessed).not.toContain('efter sista dagen')
    expect(await render({ anger: 'bekrafta' })).toMatch(/role="alert"[^>]*>Kryssa i rutan för att bekräfta att du vill ångra avtalet\./)
  })
})

describe('AVT-046: the actions', () => {
  const form = (fields: Record<string, string>) => { const f = new FormData(); for (const [key, value] of Object.entries(fields)) f.set(key, value); return f }

  it('without the confirmation nothing is registered', async () => {
    await expect(submitPortalWithdrawalAction(form({ contract_id: contractId }))).rejects.toThrow('REDIRECT:/portal/avtal?anger=bekrafta')
    await expect(submitPortalWithdrawalAction(form({ contract_id: contractId, confirm: 'on' }))).rejects.toThrow('REDIRECT:/portal/avtal?anger=bekrafta')
    expect(io.submit).not.toHaveBeenCalled()
  })

  it('an unassessed request is not shown as late; a missing withdrawal right gets its own notice', async () => {
    io.submit.mockResolvedValue({ reference: 'ANGER-0000ABCD', withinDeadline: null })
    await expect(submitPortalWithdrawalAction(form({ contract_id: contractId, confirm: 'ja' }))).rejects.toThrow('REDIRECT:/portal/avtal?anger=mottagen&kvitto=ANGER-0000ABCD')
    io.submit.mockResolvedValue({ reference: 'ANGER-0000ABCD', withinDeadline: false })
    await expect(submitPortalWithdrawalAction(form({ contract_id: contractId, confirm: 'ja' }))).rejects.toThrow('REDIRECT:/portal/avtal?anger=sen&kvitto=ANGER-0000ABCD')
    io.submit.mockRejectedValue(new Error('portal_withdrawal_no_withdrawal_right'))
    await expect(submitPortalWithdrawalAction(form({ contract_id: contractId, confirm: 'ja' }))).rejects.toThrow('REDIRECT:/portal/avtal?anger=saknas')
  })

  it('the resend passes only owner accounts and never registers a withdrawal', async () => {
    io.resend.mockResolvedValue({ reference: 'ANGER-0000ABCD', receiptEmail: 'queued' })
    await expect(resendPortalWithdrawalReceiptAction(form({ contract_id: contractId }))).rejects.toThrow('REDIRECT:/portal/avtal?anger=mottagen&kvitto=ANGER-0000ABCD')
    expect(io.resend).toHaveBeenCalledExactlyOnceWith({ companyId: company, customerIds: [owner], contractId, actorUserId: io.user!.id })
    expect(io.submit).not.toHaveBeenCalled()
    io.resend.mockRejectedValue(new Error('portal_withdrawal_not_registered'))
    await expect(resendPortalWithdrawalReceiptAction(form({ contract_id: contractId }))).rejects.toThrow('REDIRECT:/portal/avtal?anger=fel')
    io.user = null
    await expect(resendPortalWithdrawalReceiptAction(form({ contract_id: contractId }))).rejects.toThrow('REDIRECT:/login?next=%2Fportal%2Favtal')
  })
})

describe('10 a §: the function has the name and the places the contract promises', () => {
  const directory = 'lib/contract-documents/starter-templates'
  const promises = readdirSync(directory).filter((name) => /\.(private|business)\.md$/.test(name))
    .map((name) => [name, readFileSync(`${directory}/${name}`, 'utf8').match(/med funktionen ”([^”]+)”\.([^\n]*)/)] as const)

  it('all 14 templates and the terms module name the same function and the same places', () => {
    expect(promises).toHaveLength(14)
    for (const [name, promise] of promises) {
      expect(promise, name).not.toBeNull()
      for (const place of ['öppna signeringslänken igen', 'länken i mejlet med information om ångerrätt', 'på Mina sidor under Mina avtal', 'kvitto med tidpunkten']) expect(promise![2], name).toContain(place)
    }
    expect(new Set([...promises.map(([, promise]) => promise![1]), WITHDRAWAL_RIGHT_BODY.match(/med funktionen ”([^”]+)”/)![1]]).size).toBe(1)
  })

  it('the signed page, the e-mail and Mina avtal show exactly that name', async () => {
    const name = promises[0][1]![1]
    expect(renderToStaticMarkup(SigningPageWithdrawal({ token: 'a'.repeat(64), view: null })!)).toMatch(new RegExp(`href="/sign/anger/a{64}">${name}</a>`))
    const mail = DEFAULT_EMAIL_TEMPLATES.find((row) => row.template_key === 'contract.cooling_off_sent')!
    expect(mail.body_html).toContain(`<a href="{{withdrawal_url}}">${name}</a>`)
    expect(mail.body_text).toContain(`${name}: {{withdrawal_url}}`)
    for (const review of [false, true]) {
      io.windows.mockResolvedValue(new Map([[contractId, { lastDay: '2026-12-21', review }]]))
      const page = await render()
      expect(page).toContain('Mina avtal')
      expect(page).toMatch(new RegExp(`<summary[^>]*>[^<]*${name}</summary>`))
    }
  })
})
