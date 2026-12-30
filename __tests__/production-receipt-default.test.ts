import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { ReceiptTermsPreview } from '@/app/admin/companies/ReceiptTermsPreview'
import { newReceiptDraftVersion, receiptTermsDraft } from '@/lib/production/receiptTermsDefault'
import { readProductionSettings } from '@/lib/production/companySettings'
import { productionPriceModelSchema } from '@/lib/production/priceModel'
import { amountToPaySek, calculateCompensation } from '@/lib/production/compensation'

const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), eq: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: db }))
const day = '2027-01-03'
const gaps = [{ code: 'receipt_terms_missing' }, { code: 'receipt_price_model_missing' }]
const settings = { today: day, open: false, terms: {}, offerGaps: [], supplyStartGaps: gaps }

beforeEach(() => {
  vi.clearAllMocks()
  db.rpc.mockResolvedValue({ data: settings, error: null })
  db.eq.mockImplementation((field, id) => ({ maybeSingle: async () => ({ data: {
    id, name: 'Provbolag ' + id, version: id === 'old' ? null : newReceiptDraftVersion,
  } }) }))
  db.from.mockReturnValue({ select: () => ({ eq: db.eq }) })
})

it('visar förslaget med bolagets eget namn och nollgolvet i fetstil', () => {
  const page = (name: string) => renderToStaticMarkup(createElement(ReceiptTermsPreview, { name }))
  expect(page(' ')).toBe('')
  const html = page('Prov & Exempel')
  expect(html).toContain('Prov &amp; Exempel tar emot')
  expect(html).toContain('minus 2 öre per kWh, exklusive moms')
  expect(html).toContain('<strong>Ersättningen blir aldrig lägre än 0 öre per kWh. Du betalar alltså inget för inmatningen, även när spotpriset är negativt.</strong>')
  expect(html).toContain('ett överskott sparas till nästa faktura')
})

it('skiljer på bolagens förslag och godkända villkor även när bolagen har olika versioner', async () => {
  const a = await readProductionSettings('A', 'actor', 'editor')
  expect(db.eq).toHaveBeenCalledWith('id', 'A')
  expect(a.receiptDraft?.text).toContain('Provbolag A tar emot')
  expect(a.receiptDraft).toMatchObject({ mode: 'deduct', surplus: 'next_invoice' })
  expect(a.terms.receipt_terms).toBeNull()
  expect(a.supplyStartGaps.map(gap => gap.code)).toEqual(gaps.map(gap => gap.code))
  a.receiptDraft!.price.adjustmentOrePerKwh = '-4'
  const b = await readProductionSettings('B', 'actor', 'editor')
  expect(b.receiptDraft?.price.adjustmentOrePerKwh).toBe('-2')
  expect(b.receiptDraft?.text).toContain('Provbolag B tar emot')
  expect(productionPriceModelSchema.safeParse(b.receiptDraft?.price).success).toBe(true)
  expect(b.receiptDraft?.price).not.toHaveProperty('accountingApproval')
  expect((await readProductionSettings('old', 'actor', 'editor')).receiptDraft).toBeNull()
  expect(receiptTermsDraft('unknown', 'Prov')).toBeNull()
})

it('läser aldrig ett förslag över en sparad version eller före behörighetskontrollen', async () => {
  expect(await readProductionSettings('A', 'actor')).not.toHaveProperty('receiptDraft')
  const saved = { valid_from: '2027-03-01', terms_text: 'Eget avtal', price_model: null }
  db.rpc.mockResolvedValueOnce({ data: { ...settings, terms: { receipt_terms: saved } } })
  expect(await readProductionSettings('A', 'actor', 'editor')).toMatchObject({ receiptDraft: null, terms: { receipt_terms: saved } })
  db.rpc.mockResolvedValueOnce({ error: new Error('denied') })
  await expect(readProductionSettings('B', 'actor', 'editor')).rejects.toThrow('denied')
  expect(db.from).not.toHaveBeenCalled()
})

it.each([[50, 48], [2, 0], [1, 0], [0, 0], [-10, 0]])(
  'spot %i öre ger %i öre för en inmatad kWh och ändrar fakturan en gång', (spot, expected) => {
    const draft = receiptTermsDraft(newReceiptDraftVersion, 'Provbolag')!
    const model = productionPriceModelSchema.parse(draft.price)
    const date = (n: number) => new Date(Date.parse(day + 'T00:00:00+01:00') + 900000 * n).toISOString()
    const intervals = Array.from({ length: 96 }, (_, n) => ({ start: date(n), end: date(n + 1), kwh: n === 0 ? '1' : '0' }))
    const result = calculateCompensation({
      firstDay: day, lastDay: day, intervals, models: [{ model, id: 'TEST', sequence: 1, validFrom: day }],
      spotPrices: intervals.map(i => ({ start: i.start, orePerKwh: String(spot) })),
      vatStatuses: [{ id: 'Prov', sequence: 1, status: 'exempt', validFrom: day, vatNumber: null,
        registeredForOtherBusiness: false, decisionDate: null, decisionRef: null, statedBy: 'Prov', statedAt: day, createdAt: day }],
      confirmedFeeVatPercent: null,
    })
    expect(result).toMatchObject({ invoiceable: true, holds: [], feesSekIncVat: 0, amountSekExVat: expected / 100 })
    expect(amountToPaySek({ consumptionIncVatSek: 1, compensationIncVatSek: result.amountSekIncVat! })).toBe((100 - expected) / 100)
  })
