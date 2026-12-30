// Fakturakedjan genom systemets egna steg. Spotpriserna är påhittade (0,50 kr/kWh, repots provleverantör). Ingen faktura sänds och utskick är avslaget.
import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'
import { lockSpotSettlementMonth } from '@/lib/pricing/spot/settlementLocker'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { calculatePricingPreviewForUnderlay, lockPricingPreview } from '@/lib/pricing/engine'
import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'
import { selectTenantInvoiceProvider, saveNordfinClientId } from '@/lib/billing/providers/registry'
import { syntheticSpotProvider } from '@/scripts/helpers/native-spot-provider'
import { seedCompanyBillingSettingsNative } from '@/scripts/helpers/billing-settings-native'
import { sql, rader, lit } from './miljo'
type B = { companyId: string; actorUserId: string; contractId: string }
export async function spot(manad: string, actorUserId: string) {
  const last = () => rader(`SELECT 1 FROM public.spot_price_monthly_summaries WHERE price_area='SE3' AND billing_month=${lit(manad)} AND status='locked'`).length > 0
  if (last()) return
  await importSpotPricesForMonth({ billingMonth: manad, priceAreas: ['SE3'], fetchImpl: syntheticSpotProvider })
  if (!last()) await lockSpotSettlementMonth({ priceArea: 'SE3', billingMonth: manad, actorUserId, reason: 'påhittade priser' })
}
export const underlag = async (b: B, manad: string) => { const g = await generateBillingUnderlaysForMonth({ companyId: b.companyId, billingMonth: manad, createdBy: b.actorUserId }); return g.results.map(r => ({ id: r.underlayId, status: r.status, varningar: r.warnings, fel: (r as unknown as { errors?: unknown }).errors })) }
export const underlagsrader = (b: B) => rader<Record<string, unknown>[]>(`SELECT u.id,u.status,u.readiness_status,u.total_kwh,u.readiness_issues,(SELECT count(*) FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id) antal,(SELECT min(i.period_start) FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id) forsta,(SELECT max(i.period_end) FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id) sista FROM public.billing_underlays u WHERE u.company_id=${lit(b.companyId)} ORDER BY u.created_at`)
export async function fakturautkast(b: B, manad: string, underlagId: string, o: { utanMottagare?: boolean } = {}) {
  const p = await calculatePricingPreviewForUnderlay({ companyId: b.companyId, billingUnderlayId: underlagId, persist: true })
  if (!p.pricingRunId || p.errors.length) return { prisfel: p.errors }
  await lockPricingPreview({ companyId: b.companyId, pricingRunId: p.pricingRunId, actorUserId: b.actorUserId })
  if (!o.utanMottagare) sql(`UPDATE public.customer_contracts SET invoice_recipient='Påhittad Kund',invoice_email='kund@example.invalid' WHERE company_id=${lit(b.companyId)} AND id=${lit(b.contractId)}`)
  await selectTenantInvoiceProvider({ companyId: b.companyId, provider: 'nordfin', environment: 'test', actorUserId: b.actorUserId })
  await saveNordfinClientId({ companyId: b.companyId, environment: 'test', clientId: '48', actorUserId: b.actorUserId })
  await seedCompanyBillingSettingsNative(b.companyId)
  const utkast = await prepareInvoiceDraftsForReview({ companyId: b.companyId, billingMonth: manad, environment: 'test', provider: 'nordfin', actorUserId: b.actorUserId })
  return { utkast, rader: rader(`SELECT line_type,quantity,unit,unit_price_ex_vat,amount_ex_vat,vat_amount,amount_inc_vat FROM public.pricing_preview_lines WHERE pricing_run_id=${lit(p.pricingRunId)}`), faktura: rader<Record<string, unknown>[]>(`SELECT status,total_kwh::float kwh,amount_ex_vat::float ex,vat_amount::float moms,amount_inc_vat::float ink,rounding_amount::float avr,period_start,period_end,sent_at FROM public.invoice_export_items WHERE company_id=${lit(b.companyId)}`) }
}
