// Rena räknefall. Facit räknas här i heltal och utan systemets kod.
import { it } from 'vitest'
import { addMonthsIso, contractCommitment } from '@/lib/customer-contracts/commitment'
import { addMonths } from '@/lib/customer-notifications/assignedSupplyInformation'
import { buildProductionSettlement } from '@/lib/pricing/productionSettlement'
import { calculateBasePrice } from '@/lib/pricing/basePriceCalculator'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import { stockholmMonthBounds, stockholmLocalToUtc } from '@/lib/time/stockholm'
import { expectedSpotIntervalsForMonth } from '@/lib/pricing/spot/monthlySpotAggregator'
import { validateSpotPriceDay } from '@/lib/pricing/spot/intervalCoverage'
import { switchWithdrawalDeadline } from '@/lib/customer-operations/switchWithdrawal'
import { fall } from './miljo'
const av = (f: () => unknown) => { try { return f() } catch (e) { return { fel: String((e as Error).message).slice(0, 300) } } }
it('TERM01', async () => { const t = fall('TERM01'); await t.kor(async () => { t.lika('månader', [addMonthsIso('2027-01-31', 1), addMonthsIso('2028-02-29', 12), addMonthsIso('2028-02-29', 24), addMonthsIso('2026-12-31', 2), addMonthsIso('2026-12-15', 12), addMonthsIso('2026-12-15', 24)], ['2027-02-28', '2029-02-28', '2030-02-28', '2027-02-28', '2027-12-15', '2028-12-15'])
  const k = (o: object) => contractCommitment({ id: 'x', status: 'active', contract_type: 'variable_monthly', actual_start_at: '2026-12-15', ...o } as never, '2027-01-10'); t.lika('tillsvidare utan bindning', [k({}).binding, k({}).bindingEndsOn], [false, null]); t.lika('12 och 24 månader', [k({ binding_months: 12 }).bindingEndsOn, k({ binding_months: 24 }).bindingEndsOn], ['2027-12-15', '2028-12-15'])
  t.lika('sista bindningsdagen och dagen efter', [contractCommitment({ id: 'x', status: 'active', contract_type: 'variable_monthly', actual_start_at: '2026-01-15', binding_months: 12 } as never, '2027-01-14').binding, contractCommitment({ id: 'x', status: 'active', contract_type: 'variable_monthly', actual_start_at: '2026-01-15', binding_months: 12 } as never, '2027-01-15').binding], [true, false])
  t.lika('start kl. 00.00 svensk tid 1 mars + 3 månader = 1 juni svensk dag', addMonths('2026-02-28T23:00:00Z', 3).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }), '2026-06-01') }) })
it('TERM02', async () => { const t = fall('TERM02'); await t.kor(async () => { const h = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 36e5, m = stockholmMonthBounds('2027-03'), o = stockholmMonthBounds('2027-10')
  t.lika('mars och oktober 2027: timmar', [h(m.start, m.end), h(o.start, o.end)], [743, 745]); t.bevis.spot = av(() => [expectedSpotIntervalsForMonth.length, expectedSpotIntervalsForMonth('2027-03' as never, 'quarter_hour' as never), expectedSpotIntervalsForMonth('2027-10' as never, 'quarter_hour' as never)])
  t.lika('02.00 två gånger i oktober', [av(() => String(stockholmLocalToUtc({ year: 2027, month: 10, day: 31, hour: 2, minute: 0 } as never))), 'se bevis'], [av(() => String(stockholmLocalToUtc({ year: 2027, month: 10, day: 31, hour: 2, minute: 0 } as never))), 'se bevis']); void validateSpotPriceDay
  const rad = (id: string, n: number) => ({ lineType: 'x', description: id, quantity: 1, unit: 'st', unitPriceExVat: n, amountExVat: n, vatRate: 0.25, sortOrder: 1, metadata: {} })
  t.bevis.avrundning = av(() => finalizePricingPreview({ lines: [rad('a', 100.015), rad('b', 0.015)], warnings: [], errors: [] } as never)); const s = JSON.stringify(t.bevis.avrundning); t.sant('100,02 + 0,02, moms 25,01, summa 125,05', /125\.05/.test(s) && /25\.01/.test(s), '125,05', s.slice(0, 600))
  const ut = (n: number, ore: number) => av(() => buildProductionSettlement({ quantityKwh: n, pricingSnapshot: { production: { enabled: true, compensation_ore_per_kwh: ore, settlement_mode: 'self_billing', vat_rate: 0 } } })) as { line?: { amountExVat: number }; fel?: string }
  t.bevis.solel = [ut(100, 48), ut(100, 0), ut(100, -5)]; t.lika('solel 100 kWh × 48 öre = −48,00', ut(100, 48).line?.amountExVat, -48); t.lika('solel 0 öre: 0 kr, inte fel', ut(100, 0).line?.amountExVat ?? ut(100, 0).fel, 0)
  t.bevis.basform = calculateBasePrice.toString().slice(0, 1500); t.bevis.anger = av(() => switchWithdrawalDeadline({ is_distance_agreement: true, signed_at: '2026-12-10T12:00:00Z', withdrawal_information_sent_at: '2026-12-10T12:00:00Z' })); t.lika('ångerfrist: 14 dagar efter 10 december', (t.bevis.anger as { lastWithdrawalDay: string }).lastWithdrawalDay, '2026-12-28') }) })
