// r4456: 25.18
// Fakturaavgiften i formulär, offerter och på driftsidan, samt bolagets hänvisningar till fakturan. Alla uppgifter är påhittade.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { invoiceLawPanel } from '@/app/admin/operations/lagkrav/invoiceLawPanel'
import ContractOfferAdminForm from '@/components/admin/contracts/ContractOfferAdminForm'
import { hasInvoiceFee } from '@/components/admin/contracts/InvoiceFeeNotice'
import { parseInvoiceReferenceForm, readInvoiceReference } from '@/lib/billing/invoiceReferenceModel'
import { OFFER_INVOICE_FEE_MESSAGE, invoiceFeeRefused, offerHasInvoiceFee, INVOICE_FEE_NOTICE, isInvoiceFeeRefusal, lockedLinesHaveInvoiceFee, swedishDay } from '@/lib/customer-contracts/invoiceFeeRule'
import type { ContractOfferRow } from '@/lib/customer-contracts/types'
import { listOffersWithInvoiceFee, listInvoiceFeeContracts } from '@/lib/customer-contracts/invoiceFeeReview'

vi.mock('server-only', () => ({}))
vi.mock('@/app/admin/contracts/actions', () => ({ saveContractOfferAction: vi.fn() }))

type Row = Record<string, unknown>
/** Läser rader i minnet med samma filter som koden ställer. */
function database(tables: Record<string, Row[]>, failing: string[] = []): SupabaseClient {
  return { from: (table: string) => {
    let rows = tables[table] ?? [], limit = Infinity
    const filter = (keep: (row: Row) => boolean) => { rows = rows.filter(keep); return query }
    const result = () => failing.includes(table) ? { data: null, count: null, error: { message: 'läsfel' } } : { data: rows.slice(0, limit), count: rows.length, error: null }
    const query = {
      select: () => query, order: () => query, limit: (n: number) => { limit = n; return query },
      eq: (key: string, value: unknown) => filter(row => row[key] === value), is: (key: string) => filter(row => row[key] == null),
      in: (key: string, values: unknown[]) => filter(row => values.includes(row[key])), neq: (key: string) => filter(row => Array.isArray(row[key]) && (row[key] as unknown[]).length > 0), gt: (key: string, value: number) => filter(row => Number(row[key] ?? 0) > value),
      contains: (key: string, value: Record<string, unknown[]>) => filter(row => Object.entries(value).every(([field, wanted]) => wanted.every(item => ((row[key] as Record<string, unknown[]> | undefined)?.[field] ?? []).includes(item)))),
      maybeSingle: async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error } },
      then: (done: (value: unknown) => unknown) => Promise.resolve(result()).then(done),
    }
    return query
  } } as unknown as SupabaseClient
}
const contract = (id: string, company: string, more: Row = {}): Row => ({ id, company_id: company, customer_id: `kund-${id}`, contract_name: `Avtal ${id}`, status: 'active', starts_at: '2026-05-01', invoice_fee_sek: 19, ...more })
const offer = (id: string, company: string, more: Row = {}): Row => ({ id, company_id: company, name: `Mall ${id}`, customer_type: 'both', energy_direction: 'consumption', is_active: true, archived_at: null, invoice_fee_sek: 19, ...more })
const tables = {
  customer_contracts: [
    contract('a1', 'A'), contract('a2', 'A', { invoice_fee_sek: 0 }), contract('a3', 'A', { status: 'terminated' }),
    contract('a4', 'A', { invoice_fee_sek: null, price_snapshot: { invoice_fee_sek: 25 } }), contract('a5', 'A', { invoice_fee_sek: null, price_snapshot: {} }), contract('b1', 'B'),
    contract('a6', 'A', { invoice_fee_sek: 0, optional_fee_lines: [{ label: 'Pappersfaktura', amount: 39 }] }), contract('a7', 'A', { energy_direction: 'production' }),
    // Frysta rader från före 25.18c säger inte att tillägget bara gäller papper. Det står i mallen.
    contract('a8', 'A', { invoice_fee_sek: 0, price_plan_version_id: 'v1', price_snapshot: { price_components: [{ name: 'Utskick', amount: 39, metadata: { component_reference: 'extra_ref_1' } }] } }),
    contract('a9', 'A', { invoice_fee_sek: 0, price_plan_version_id: 'v2', price_snapshot: { price_components: [{ name: 'Utskick', amount: 39, metadata: { component_reference: 'extra_ref_1' } }] } }),
    contract('b8', 'B', { invoice_fee_sek: 0, price_plan_version_id: 'v1', price_snapshot: { price_components: [{ name: 'Utskick', amount: 39, metadata: { component_reference: 'extra_ref_1' } }] } }),
  ],
  contract_offers: [offer('m1', 'A'), offer('m2', 'A', { customer_type: 'business' }), offer('m3', 'A', { invoice_fee_sek: 0 }), offer('m4', 'A', { is_active: false }), offer('m5', 'B'), offer('m6', 'A', { invoice_fee_sek: 0, optional_fee_lines: [{ label: 'Pappersfaktura', amount: 39 }] }), offer('m7', 'A', { energy_direction: 'production' }),
    offer('m9', 'A', { invoice_fee_sek: 0, commercial_snapshot: { commercial_components: [{ component_reference: 'extra_ref_1', component_code: 'extra_1', customer_name: 'Utskick', amount: 39, conditions: { invoice_delivery_methods: ['paper'] } }] } }),
    offer('m10', 'A', { invoice_fee_sek: 0, commercial_snapshot: { price_components: [{ component_code: 'monthly_fee', name: 'Månadsavgift inkl. fakturaavgift', amount: 49 }] } }),
  ],
  price_components: [
    { id: 'p1', company_id: 'A', price_plan_version_id: 'v1', component_reference: 'extra_ref_1', amount: 39, conditions: { invoice_delivery_methods: ['paper'] } },
    { id: 'p2', company_id: 'A', price_plan_version_id: 'v2', component_reference: 'extra_ref_1', amount: 39, conditions: { invoice_delivery_methods: ['email', 'paper'] } },
  ],
  companies: [
    { id: 'A', billing_settings: {}, support_email: 'kund@prov.test', phone: null },
    { id: 'B', billing_settings: { invoice_reference: { revision: 2, information_url: 'https://prov.example.test/info', terms_url: 'https://prov.example.test/avtal', advice_contact: 'Rådgivning, prov' } }, support_email: 'b@prov.test', phone: '010-000 00 00' },
  ],
}

describe('regeln', () => {
  it('gäller alla elanvändare och har ingen startdag', () => {
    vi.useFakeTimers({ now: new Date('2026-06-15T10:00:00Z') })
    try {
      expect(invoiceFeeRefused({ invoiceFeeSek: 19 })).toBe(true)
      expect(invoiceFeeRefused({ invoiceFeeSek: 0 })).toBe(false)
      expect(invoiceFeeRefused({ invoiceFeeSek: 19, energyDirection: 'production' })).toBe(false)
      expect(invoiceFeeRefused({ invoiceFeeSek: 0, components: [{ label: 'Pappersfaktura', amount: 39 }] })).toBe(true)
      expect(invoiceFeeRefused({ invoiceFeeSek: 0, components: [{ label: 'Pappersfaktura', amount: 0 }, { label: 'Påminnelseavgift', amount: 60 }] })).toBe(false)
      // Ett avtal från en tidigare dag kan läsas in som det är.
      expect([invoiceFeeRefused({ invoiceFeeSek: 19, agreedOn: '2026-06-14' }), invoiceFeeRefused({ invoiceFeeSek: 19, agreedOn: '2026-06-15' })]).toEqual([false, true])
    } finally { vi.useRealTimers() }
  })
  it('varnar för varje mall för uttag', () => {
    expect(offerHasInvoiceFee({ invoice_fee_sek: 19 })).toBe(true)
    expect(offerHasInvoiceFee({ invoice_fee_sek: 0, optional_fee_lines: [{ label: 'Pappersfaktura', amount: 39 }] })).toBe(true)
    expect(offerHasInvoiceFee({ invoice_fee_sek: 0 })).toBe(false)
    expect(offerHasInvoiceFee({ invoice_fee_sek: 19, energy_direction: 'production' })).toBe(false)
  })
  it('räknar dagen i svensk tid', () => {
    expect(swedishDay(new Date('2026-12-31T22:59:59Z'))).toBe('2026-12-31')
    expect(swedishDay(new Date('2026-12-31T23:00:00Z'))).toBe('2027-01-01')
  })
  it('känner igen databasens nej och läser belopp med komma', () => {
    expect(isInvoiceFeeRefusal({ message: 'consumer_contract_invoice_fee_not_allowed' })).toBe(true)
    expect(isInvoiceFeeRefusal(new Error('annat'))).toBe(false)
    expect(['19', '0,50', '0', '', 'x'].map(hasInvoiceFee)).toEqual([true, true, false, false, false])
  })
})

describe('ett låst pris med avgift', () => {
  const line = (more: Row) => ({ line_type: 'custom_addon', description: 'Rad', amount_ex_vat: 39, metadata: {}, ...more })
  it.each<[string, Row, boolean]>([
    ['fakturaavgift', { line_type: 'invoice_fee', description: 'Fakturaavgift' }, true],
    ['pappersfaktura i en preliminär faktura', { description: 'Preliminär – uppskattad förbrukning 2026-11 – Pappersfaktura' }, true],
    ['tillägg som bara gäller papper', { description: 'Utskick', metadata: { conditions: { invoice_delivery_methods: ['paper'] } } }, true],
    ['rad från prismotorn', { line_type: undefined, amount_ex_vat: undefined, componentType: 'invoice_fee', amountSekExVat: 19 }, true],
    ['månadsavgift', { line_type: 'fixed_monthly_fee', description: 'Månadsavgift inkl. fakturaavgift' }, false],
    ['avgift med 0 kr', { line_type: 'invoice_fee', amount_ex_vat: 0 }, false],
    ['krediterad avgift', { line_type: 'invoice_fee', amount_ex_vat: -19 }, false],
    ['påminnelse', { description: 'Påminnelseavgift' }, false],
  ])('%s', (_name, row, expected) => expect(lockedLinesHaveInvoiceFee([line(row)])).toBe(expected))
  it('läser en tom körning som utan avgift', () => expect([lockedLinesHaveInvoiceFee([]), lockedLinesHaveInvoiceFee(null)]).toEqual([false, false]))
})

describe('listorna, bolag för bolag', () => {
  it('visar bara det egna bolagets avtal och mallar med avgift', async () => {
    const listed = await listInvoiceFeeContracts(database(tables), 'A')
    expect(listed.contracts.map(row => [row.id, row.feeSek])).toEqual([['a1', 19], ['a4', 25], ['a6', 39], ['a8', 39]])
    expect(listed.complete).toBe(true)
    expect((await listInvoiceFeeContracts(database(tables), 'B')).contracts.map(row => row.id)).toEqual(['b1'])
    expect((await listOffersWithInvoiceFee(database(tables), 'A')).map(row => row.id)).toEqual(['m1', 'm2', 'm6', 'm9'])
  })
  it('säger till när alla avtal inte ryms', async () => {
    const many = { customer_contracts: Array.from({ length: 201 }, (_, n) => contract(`c${n}`, 'A')) }
    const listed = await listInvoiceFeeContracts(database(many), 'A')
    expect([listed.contracts.length, listed.complete]).toEqual([200, false])
  })
})

describe('driftsidan', () => {
  const html = async (companyId: string, more: { failing?: string[]; canReadContracts?: boolean } = {}) => renderToStaticMarkup(await invoiceLawPanel({
    db: database(tables, more.failing), companyId, canReadContracts: more.canReadContracts ?? true, canOpenCustomer: true, canOpenSettings: true, canCreateVersion: more.canReadContracts ?? true,
  }) ?? createElement('i'))
  it('visar vad som saknas, och avtalen där avgiften inte tas ut', async () => {
    const page = await html('A')
    expect(page).toContain('Webbadress till avtalets innehåll: saknas')
    expect(page).toContain('Kundtjänstens telefon: saknas')
    expect(page).not.toContain('Kundtjänstens e-post: saknas')
    expect(page).toContain(INVOICE_FEE_NOTICE)
    expect(page).toContain('Avtal där fakturaavgiften inte tas ut')
    expect(page).toContain('19,00 kr i avtalet')
    expect(page).toContain('/admin/customers/kund-a1#contract-a1')
    expect(page).toContain('Mall m1')
    expect(page).toContain(OFFER_INVOICE_FEE_MESSAGE)
    expect(page).toContain('/admin/contracts?company_id=A&amp;edit_offer=m1&amp;invoice_fee=0#create-contract')
    expect(page).not.toMatch(/Avtal b1|Mall m5/)
  })
  it('visar att allt finns, och döljer avtalen utan behörighet', async () => {
    const page = await html('B', { canReadContracts: false })
    expect(page).toContain('Alla uppgifter finns.')
    expect(page).not.toContain('Avtal b1')
  })
  it('visar läsfel i stället för en tom lista', async () => {
    const page = await html('A', { failing: ['customer_contracts', 'companies'] })
    expect(page.match(/Uppgifterna kunde inte läsas/g)).toHaveLength(2)
    expect(page).not.toContain('Inget avtal med fakturaavgift hittades')
  })
})

describe('hänvisningarna', () => {
  it('texten visas först när allt finns', () => {
    expect(readInvoiceReference(tables.companies[0]).preview).toBeNull()
    expect(readInvoiceReference(tables.companies[1])).toMatchObject({ revision: 2, missing: [], preview: expect.stringContaining('https://prov.example.test/avtal') })
  })
  it('formuläret kräver säkra adresser och rådgivning', () => {
    const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
    const good = { expected_revision: '0', information_url: 'https://prov.example.test/info', terms_url: 'https://prov.example.test/avtal', advice_contact: 'Rådgivning, prov' }
    expect(parseInvoiceReferenceForm(form(good))).toMatchObject({ ok: true, expectedRevision: 0 })
    expect(parseInvoiceReferenceForm(form({ ...good, terms_url: 'http://prov.example.test', advice_contact: '' }))).toMatchObject({ ok: false, fieldErrors: { termsUrl: expect.any(String), adviceContact: expect.any(String) } })
  })
})

it('versionen med 0 kr öppnas med mallens egna värden, bara fakturaavgiften skiljer', () => {
  const row = { ...offer('m1', 'A'), contract_type: 'variable_monthly', lifecycle_status: 'published', monthly_fee_sek: 49, spot_markup_ore_per_kwh: 4, default_binding_months: 12, default_notice_months: 2, commercial_snapshot: {} } as unknown as ContractOfferRow
  const inputs = (zeroInvoiceFee: boolean) => {
    const html = renderToStaticMarkup(createElement(ContractOfferAdminForm, { companyId: 'A', offer: row, portfolios: [], zeroInvoiceFee }))
    // En mall utan sparad referens får en ny slumpad vid varje visning.
    return (html.replace(/price_option_[0-9a-f]{32}/g, 'price_option').match(/<(?:input|option|textarea)[^>]*>/g) ?? [])
  }
  const before = inputs(false), after = inputs(true)
  expect(before.length).toBeGreaterThan(20)
  expect(after).toHaveLength(before.length)
  const changed = before.flatMap((tag, n) => tag === after[n] ? [] : [[tag, after[n]]])
  expect(changed).toHaveLength(1)
  expect(changed[0][0]).toMatch(/name="invoice_fee_sek"[^>]*value="19"/)
  expect(changed[0][1]).toMatch(/name="invoice_fee_sek"[^>]*value="0"/)
})
