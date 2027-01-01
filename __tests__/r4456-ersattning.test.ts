// r4456: PB.06, PF.07, PF.08, PF.09, PF.10, PF.11, PF.12, PF.14, NY.64
import { describe, expect, it } from 'vitest'
import { amountToPaySek, calculateCompensation, type CompensationInput } from '@/lib/production/compensation'
import { priceModelFromForm, productionPriceModelSchema, type ProductionPriceModel } from '@/lib/production/priceModel'
import { exemptionLimitAlert, VAT_EXEMPTION_TEXT, vatStatusOn, type CustomerVatStatus, type VatStatusKind } from '@/lib/production/vatStatus'
import { stockholmDayEndUtc } from '@/lib/time/stockholm'

const fixed = (values: Record<string, unknown> = {}) => productionPriceModelSchema.parse({ kind: 'fixed', name: 'Fast modell', fixedOrePerKwh: '50', adjustmentOrePerKwh: '0', monthlyFeeSekExVat: '0', negativePrice: 'floor_zero', ...values })
const spotModel = (values: Record<string, unknown> = {}) => productionPriceModelSchema.parse({ kind: 'quarter_hour', name: 'Kvartspris', adjustmentOrePerKwh: '0', monthlyFeeSekExVat: '0', negativePrice: 'floor_zero', ...values })
let sequence = 0
const vat = (status: VatStatusKind, validFrom = '2027-01-01', values: Partial<CustomerVatStatus> = {}): CustomerVatStatus => ({ id: `${++sequence}`, sequence, status, validFrom, vatNumber: null, registeredForOtherBusiness: false, decisionDate: null, decisionRef: null, statedBy: 'Kunden', statedAt: '2027-01-01', createdAt: '', ...values })
/** Swedish midnight as an instant, also on the days when the clock changes. */
const midnight = (day: string) => stockholmDayEndUtc(new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)).getTime() + 1
const next = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
const QUARTER = 900_000
/** Zero everywhere apart from the given quarters, counted from midnight on the first day. */
function run(first: string, last: string, kwh: Record<number, string>, changes: Partial<CompensationInput> & { model?: ProductionPriceModel; spot?: Record<number, string>; step?: number } = {}) {
  const start = midnight(first), end = midnight(next(last)), step = changes.step ?? QUARTER
  const intervals = [], spotPrices = []
  for (let at = start, n = 0; at < end; at += step, n++) {
    intervals.push({ start: new Date(at).toISOString(), end: new Date(at + step).toISOString(), kwh: kwh[n] ?? '0' })
    spotPrices.push({ start: new Date(at).toISOString(), orePerKwh: changes.spot?.[n] ?? '10' })
  }
  const input = { firstDay: first, lastDay: last, intervals, spotPrices, models: [{ id: 'm1', sequence: 1, validFrom: '2026-01-01', model: changes.model ?? fixed() }], vatStatuses: [vat('exempt')], confirmedFeeVatPercent: null, ...changes }
  return calculateCompensation(input)
}
const one = (kwh: Record<number, string>, changes: Parameters<typeof run>[3] = {}) => run('2027-02-01', '2027-02-01', kwh, changes)

describe('PB.06 the price model', () => {
  it.each([['name', { name: '' }], ['fixedOrePerKwh', { fixedOrePerKwh: '' }], ['adjustmentOrePerKwh', { adjustmentOrePerKwh: '' }], ['monthlyFeeSekExVat', { monthlyFeeSekExVat: '' }], ['fixedOrePerKwh', { fixedOrePerKwh: '-0.01' }],
    ['monthlyFeePartialMonth', { monthlyFeeSekExVat: '20' }], ['accountingApproval', { negativePrice: 'pay_negative' }], ['negativePrice', { negativePrice: undefined }]])('refuses a model without a value for %s', (path, values) => {
    const result = productionPriceModelSchema.safeParse({ kind: 'fixed', name: 'Modell', fixedOrePerKwh: '50', adjustmentOrePerKwh: '0', monthlyFeeSekExVat: '0', negativePrice: 'floor_zero', ...values })
    expect(result.success).toBe(false); expect(result.error!.issues.map(issue => issue.path[0])).toContain(path)
  })
  it('does not compensate unused shared electricity unless the company says so, and refuses unknown fields', () => {
    expect(fixed().sharedUnusedCompensated).toBe(false)
    expect(productionPriceModelSchema.safeParse({ ...spotModel(), fixedOrePerKwh: '50' }).success).toBe(false)
  })
  it('reads the form with a decimal comma and names what is missing', () => {
    const form = new FormData(); expect(priceModelFromForm(form)).toEqual({ model: null, missing: [] })
    for (const [key, value] of Object.entries({ kind: 'fixed', name: 'Modell', fixed: '50,5', adjustment: '-2', monthly_fee: '0', negative: 'floor_zero' })) form.set(`price_${key}`, value)
    expect(priceModelFromForm(form).model).toMatchObject({ fixedOrePerKwh: '50.5', adjustmentOrePerKwh: '-2' })
    form.set('price_monthly_fee', ''); expect(priceModelFromForm(form)).toEqual({ model: null, missing: ['månadsavgift'] })
    form.set('price_kind', ''); expect(priceModelFromForm(form)).toEqual({ model: null, missing: ['typ av pris'] })
  })
})

describe('compensation', () => {
  it('PB.06, PF.12: 200 kWh at 50 öre gives an exempt customer 100,00 kr, no VAT and the reference', () => {
    const result = one({ 40: '120.5', 41: '79.5' })
    expect(result).toMatchObject({ amountSekExVat: 100, amountSekIncVat: 100, invoiceable: true, holds: [], fees: [] })
    expect(result.lines).toEqual([{ firstDay: '2027-02-01', lastDay: '2027-02-01', kwh: '200', modelId: 'm1', modelName: 'Fast modell', averageOrePerKwh: '50', amountSekExVat: 100, vatStatus: 'exempt', vatPercent: 0, vatSek: 0, vatText: VAT_EXEMPTION_TEXT }])
    expect(result.groups).toEqual([{ vatPercent: 0, amountSekExVat: 100, vatSek: 0, vatText: 'Undantag från skatteplikt enligt 18 kap. 4 § mervärdesskattelagen' }])
  })
  it('PF.11: a taxable customer gets 25 percent on top', () => {
    const result = one({ 40: '200' }, { vatStatuses: [vat('taxable')] })
    expect(result).toMatchObject({ amountSekExVat: 100, amountSekIncVat: 125, groups: [{ vatPercent: 25, amountSekExVat: 100, vatSek: 25, vatText: null }] })
    expect(result.lines[0]).toMatchObject({ vatPercent: 25, vatSek: 25, vatText: null })
  })
  it('PB.06, PF.08: quarter prices with a deduction give 0,36 kr and an average of 18 öre', () => {
    expect(one({ 40: '1', 41: '1' }, { model: spotModel({ adjustmentOrePerKwh: '-2' }), spot: { 40: '30', 41: '10' } }).lines[0]).toMatchObject({ amountSekExVat: 0.36, averageOrePerKwh: '18' })
  })
  it('weights the average by the quantity', () => {
    expect(one({ 40: '3', 41: '1' }, { model: spotModel(), spot: { 40: '30', 41: '10' } }).lines[0]).toMatchObject({ averageOrePerKwh: '25', amountSekExVat: 1 })
  })
  it('gives no amount at all when one quarter price is missing', () => {
    const start = midnight('2027-02-01')
    const spotPrices = Array.from({ length: 96 }, (_, n) => ({ start: new Date(start + n * QUARTER).toISOString(), orePerKwh: '10' })).filter((_, n) => n !== 41)
    expect(one({ 40: '1' }, { model: spotModel(), spotPrices })).toMatchObject({ lines: [], amountSekExVat: null, amountSekIncVat: null, invoiceable: false, holds: [{ code: 'spot_price_missing', at: '2027-02-01T09:15:00.000Z' }] })
  })
  it('puts the floor on the price after the deduction, unless negative prices are approved', () => {
    const spot = { 40: '-5', 41: '1', 42: '10' }, kwh = { 40: '100', 41: '100', 42: '100' }
    expect(one(kwh, { model: spotModel({ adjustmentOrePerKwh: '-2' }), spot }).amountSekExVat).toBe(8)
    expect(one(kwh, { model: spotModel({ adjustmentOrePerKwh: '-2', negativePrice: 'pay_negative', accountingApproval: 'Ekonomi' }), spot }).amountSekExVat).toBe(0)
  })
  it('does not divide an hour into quarters by guessing, but pays a fixed price for it', () => {
    expect(one({ 10: '4' }, { step: 4 * QUARTER, model: spotModel() }).holds[0].code).toBe('quarter_values_required')
    expect(one({ 10: '4' }, { step: 4 * QUARTER }).amountSekExVat).toBe(2)
  })
  it('gives 0 kr without an alarm for a month without production', () => {
    expect(run('2027-02-01', '2027-02-28', {})).toMatchObject({ amountSekExVat: 0, amountSekIncVat: 0, invoiceable: true, holds: [], lines: [{ kwh: '0', averageOrePerKwh: null }] })
  })
  it('stops at two different prices for the same quarter, but not at the same price twice', () => {
    const at = '2027-02-01T00:00:00.000Z', spotPrices = Array.from({ length: 96 }, (_, n) => ({ start: new Date(midnight('2027-02-01') + n * QUARTER).toISOString(), orePerKwh: '10' }))
    expect(one({ 4: '1' }, { model: spotModel(), spotPrices: [...spotPrices, { start: at, orePerKwh: '999' }] })).toMatchObject({ amountSekExVat: null, holds: [{ code: 'spot_price_conflict', at }] })
    expect(one({ 4: '1' }, { model: spotModel(), spotPrices: [...spotPrices, { start: at, orePerKwh: '10.0' }] }).holds).toEqual([])
  })
  it('does not divide an interval that crosses a new model or a new VAT status', () => {
    const day = 96 * QUARTER, change = '2027-02-02', models = [{ id: 'a', sequence: 1, validFrom: '2026-01-01', model: fixed() }, { id: 'b', sequence: 2, validFrom: change, model: fixed() }]
    const twoDays = (changes: Parameters<typeof run>[3]) => run('2027-02-01', change, { 0: '10' }, { step: 2 * day, ...changes }).holds
    expect(twoDays({})).toEqual([])
    for (const changes of [{ models }, { vatStatuses: [vat('exempt'), vat('taxable', change)] }]) expect(twoDays(changes)).toMatchObject([{ code: 'values_invalid' }])
  })
  it('never makes a quantity negative', () => { expect(one({ 40: '-5' }).holds[0].code).toBe('values_invalid') })
  it('refuses a gap, an overlap and a missing start or end', () => {
    const start = midnight('2027-02-01'), all = Array.from({ length: 96 }, (_, n) => ({ start: new Date(start + n * QUARTER).toISOString(), end: new Date(start + (n + 1) * QUARTER).toISOString(), kwh: '1' }))
    for (const intervals of [[], all.slice(1), all.slice(0, -1), all.filter((_, n) => n !== 50), [...all, all[50]]]) expect(one({}, { intervals })).toMatchObject({ amountSekExVat: null, invoiceable: false, holds: [{ code: 'values_incomplete' }] })
    expect(one({}, { intervals: [...all].reverse() }).amountSekExVat).toBe(48)
  })
  it.each([['2027-03-28', 92], ['2027-10-31', 100]])('covers a whole Swedish day when the clock changes on %s', (day, quarters) => {
    expect(run(day, day, Object.fromEntries(Array.from({ length: quarters }, (_, n) => [n, '2'])), {})).toMatchObject({ amountSekExVat: quarters, invoiceable: true })
    expect(run(day, day, Object.fromEntries(Array.from({ length: quarters }, (_, n) => [n, '2'])), { model: spotModel() }).amountSekExVat).toBe(quarters * 2 / 10)
  })
})

describe('PF.07 a new row for each change', () => {
  const daily = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, n) => [n * 96 + 40, '10']))
  it('NY.65: divides February at Swedish midnight when the customer becomes taxable on the 15th', () => {
    const result = run('2027-02-01', '2027-02-28', { ...daily(28), [14 * 96 - 1]: '1', [14 * 96]: '1' }, { vatStatuses: [vat('exempt'), vat('taxable', '2027-02-15')] })
    expect(result.lines.map(line => [line.firstDay, line.lastDay, line.kwh, line.vatPercent, line.vatSek])).toEqual([['2027-02-01', '2027-02-14', '141', 0, 0], ['2027-02-15', '2027-02-28', '141', 25, 17.63]])
    expect(result).toMatchObject({ amountSekExVat: 141, amountSekIncVat: 158.63 })
    expect(result.groups.map(group => group.vatPercent)).toEqual([25, 0])
  })
  it('starts a new row with the new model from its start date', () => {
    const models = [{ id: 'old', sequence: 1, validFrom: '2026-01-01', model: fixed() }, { id: 'new', sequence: 2, validFrom: '2027-02-10', model: fixed({ fixedOrePerKwh: '40', name: 'Ny' }) }]
    expect(run('2027-02-01', '2027-02-28', daily(28), { models }).lines.map(line => [line.modelId, line.firstDay, line.kwh, line.amountSekExVat])).toEqual([['old', '2027-02-01', '90', 45], ['new', '2027-02-10', '190', 76]])
  })
  it('a correction replaces the version saved before it, in any list order', () => {
    const version = (sequence: number, validFrom: string, price: string) => ({ id: `${sequence}`, sequence, validFrom, model: fixed({ fixedOrePerKwh: price }) })
    for (const [models, amount] of [[[version(1, '2027-02-01', '500'), version(2, '2027-02-01', '50')], 50], [[version(1, '2026-06-01', '500'), version(2, '2026-01-01', '50')], 50]] as const)
      for (const list of [models, [...models].reverse()]) expect(one({ 0: '100' }, { models: list }).amountSekExVat).toBe(amount)
  })
  it('gives no amount for a day without a model', () => {
    expect(run('2027-02-01', '2027-02-28', {}, { models: [{ id: 'm', sequence: 1, validFrom: '2027-02-10', model: fixed() }] })).toMatchObject({ amountSekExVat: null, holds: [{ code: 'price_model_missing', day: '2027-02-01' }] })
  })
  it('calculates the VAT once on the group and divides it over the rows', () => {
    const models = [1, 2, 3].map(n => ({ id: `${n}`, sequence: n, validFrom: `2027-02-0${n}`, model: fixed({ fixedOrePerKwh: '2' }) }))
    const result = run('2027-02-01', '2027-02-03', { 40: '1', 136: '1', 232: '1' }, { models, vatStatuses: [vat('taxable')] })
    expect(result.lines.map(line => line.vatSek)).toEqual([0.01, 0, 0.01]); expect(result.groups[0]).toMatchObject({ amountSekExVat: 0.06, vatSek: 0.02 })
  })
})

describe('PB.09 the VAT status is never guessed', () => {
  it('saves the amount excluding VAT and stops the invoice when the status is missing', () => {
    expect(one({ 40: '200' }, { vatStatuses: [] })).toMatchObject({ amountSekExVat: 100, amountSekIncVat: null, invoiceable: false, holds: [{ code: 'vat_status_missing', day: '2027-02-01' }], lines: [{ vatStatus: null, vatPercent: null, vatText: null }], groups: [] })
    expect(one({ 40: '200' }, { vatStatuses: [vat('exempt', '2027-02-02')] }).holds).toEqual([{ code: 'vat_status_missing', day: '2027-02-01' }])
  })
  it.each(['outside_vat', 'foreign_seller'] as const)('sends %s to a person, with neither VAT nor a reference', status => {
    expect(one({ 40: '200' }, { vatStatuses: [vat(status)] })).toMatchObject({ amountSekIncVat: null, invoiceable: false, holds: [{ code: 'vat_status_needs_decision' }], lines: [{ vatText: null, vatPercent: null }] })
  })
  it('uses the later registered row for the same start date, and the later start date otherwise', () => {
    const wrong = vat('exempt', '2027-01-01'), later = vat('taxable', '2027-02-15'), correction = vat('taxable', '2027-01-01')
    expect(vatStatusOn('2027-01-31', [correction, later, wrong])).toBe(correction); expect(vatStatusOn('2027-02-15', [later, correction, wrong])).toBe(later); expect(vatStatusOn('2026-12-31', [wrong])).toBeNull()
  })
})

describe('PF.09 the company\'s fee', () => {
  const withFee = (partial: string) => fixed({ monthlyFeeSekExVat: '20', monthlyFeePartialMonth: partial })
  it('has its own row and VAT and does not lower the compensation', () => {
    expect(run('2027-02-01', '2027-02-28', { 40: '200' }, { model: withFee('full'), confirmedFeeVatPercent: '25' })).toMatchObject({
      amountSekExVat: 100, amountSekIncVat: 100, feesSekIncVat: 25, invoiceable: true, fees: [{ description: 'Månadsavgift Fast modell', amountSekExVat: 20, vatPercent: '25', vatSek: 5 }] })
  })
  it('stops the invoice until the VAT on the fee is confirmed', () => {
    expect(run('2027-02-01', '2027-02-28', { 40: '200' }, { model: withFee('full') })).toMatchObject({ invoiceable: false, holds: [{ code: 'fee_vat_unconfirmed' }], feesSekIncVat: null, fees: [{ amountSekExVat: 20, vatSek: null }] })
  })
  it('follows the setting for a part of the month', () => {
    const fee = (partial: string) => run('2027-02-15', '2027-02-28', {}, { model: withFee(partial), confirmedFeeVatPercent: '25' }).fees[0].amountSekExVat
    expect([fee('full'), fee('per_day')]).toEqual([20, 10])
  })
  it('asks a person when a full fee meets another model in the same month', () => {
    const models = [{ id: 'a', sequence: 1, validFrom: '2026-01-01', model: withFee('full') }, { id: 'b', sequence: 2, validFrom: '2027-02-15', model: fixed() }]
    expect(run('2027-02-01', '2027-02-28', {}, { models, confirmedFeeVatPercent: '25' })).toMatchObject({ fees: [], feesSekIncVat: null, invoiceable: false, holds: [{ code: 'monthly_fee_undecided', day: '2027-02-01' }] })
  })
})

it('NY.64: deducts the compensation last, after each part has its own VAT', () => {
  expect(amountToPaySek({ consumptionIncVatSek: 1000, compensationIncVatSek: one({ 40: '200' }).amountSekIncVat! })).toBe(900)
  expect(amountToPaySek({ consumptionIncVatSek: 1000, compensationIncVatSek: one({ 40: '200' }, { vatStatuses: [vat('taxable')] }).amountSekIncVat! })).toBe(875)
})

it('PB.09: warns near the limit only at the distance the company has chosen', () => {
  const alert = (warningDistanceSek: string | null, ...yearTotalsSek: string[]) => exemptionLimitAlert({ yearTotalsSek, warningDistanceSek })
  expect([alert(null, '119000'), alert(null, '120000'), alert(null, '120000.01'), alert(null, '0', '121000', '0'), alert('5000', '114999.99'), alert('5000', '115000')]).toEqual([null, null, 'over', 'over', null, 'near'])
})
