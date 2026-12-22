// Faktureringskedjan i kundresan. Bara spotpriserna är konstgjorda (börsens svar); allt annat är
// samma serverfunktioner som faktureringssidorna och det dagliga jobbet använder.
import { randomUUID } from 'node:crypto'
import type { Company } from './bolag'
import type { Supply } from './ediel'
import { form, type Journey } from './resa'

const ENVIRONMENT = 'test' as const, PROVIDER = 'nordfin' as const
const must = (ok: unknown, what: string, value: unknown) => { if (!ok) throw new Error(`${what}: ${JSON.stringify(value).slice(0, 1500)}`) }

/** Leverantören av fakturautskick, vald av bolaget, och bolagets egen fakturanummerserie. */
export async function connectInvoicing(j: Journey, c: Company) {
  await j.actAs(c.staff, c.companyId)
  const registry = await import('@/lib/billing/providers/registry')
  await registry.selectTenantInvoiceProvider({ companyId: c.companyId, provider: PROVIDER, environment: ENVIRONMENT, actorUserId: c.staff })
  await registry.saveNordfinClientId({ companyId: c.companyId, environment: ENVIRONMENT, clientId: '48', actorUserId: c.staff })
  await registry.setTenantInvoiceDispatchEnabled({ companyId: c.companyId, enabled: true, actorUserId: c.staff })
  // Fakturans lagstadgade uppgifter, samma formulär som /admin/billing/invoice-information.
  const information = await import('@/app/admin/billing/invoice-information/actions')
  const lastYear = new Date().getUTCFullYear() - 1
  for (const [action, values] of [
    [information.saveEnergyMixAction, { energy_year: lastYear, no_sales: 'on', source: `Bolaget sålde ingen el ${lastYear}` }],
    [information.saveInvoiceInformationAction, { average_consumer_kwh: 12000, average_business_kwh: 30000, average_user_basis: 'Medelförbrukning för bolagets kundgrupp, beräknad på årsförbrukning', other_services: 'Bolaget erbjuder inga övriga tjänster.', compensation_terms: 'Ersättning vid fel eller försening enligt avtalsvillkoren.' }],
  ] as const) {
    const saved = await action({ status: 'idle', message: '' }, form({ expected_company_id: c.companyId, expected_revision: 0, ...values }))
    must(saved.status === 'saved', 'fakturainformation', saved)
  }
  // Ägarens driftsättningssteg: ingen sida i appen skapar fakturanummerserien.
  await j.stack.query(`update public.companies set billing_settings = jsonb_set(coalesce(billing_settings, '{}'), '{invoice_profile}', coalesce(billing_settings->'invoice_profile', '{}')
    || jsonb_build_object('consolidation', jsonb_build_object('issuer_company_id', id::text, 'environment', 'test', 'issuer_series_key', 'nordfin_issuer_test', 'issue_authority', 'internal_issuer'))) where id = $1`, [c.companyId])
  await j.stack.query(`insert into public.company_number_sequences(company_id, sequence_key, prefix, next_number, padding, metadata)
    values ($1::uuid, 'nordfin_issuer_test', 'KR', 270001, 9, jsonb_build_object('invoice_issuer', jsonb_build_object('company_id', ($1::uuid)::text, 'environment', 'test')))`, [c.companyId])
}

/** Månadens spotpriser hämtas och låses av de riktiga funktionerna. */
export async function lockSpotMonth(c: Company, month: string) {
  const { importSpotPricesForMonth } = await import('@/lib/pricing/spot/spotPriceImporter')
  const { lockSpotSettlementMonth } = await import('@/lib/pricing/spot/settlementLocker')
  const { syntheticSpotProvider } = await import('@/scripts/helpers/native-spot-provider')
  const spot = await importSpotPricesForMonth({ billingMonth: month, priceAreas: ['SE3'], fetchImpl: syntheticSpotProvider })
  must(spot.result.SE3 && spot.result.SE3.status !== 'incomplete', 'spotpriser', spot)
  await lockSpotSettlementMonth({ priceArea: 'SE3', billingMonth: month, actorUserId: c.staff, reason: 'Månadens spotpriser är kontrollerade' })
}

/** Underlag, pris, granskning, godkännande och fakturafil för en månad. */
export async function invoiceMonth(j: Journey, c: Company, month: string) {
  await j.actAs(c.staff, c.companyId)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const { calculatePricingPreviewForUnderlay, lockPricingPreview } = await import('@/lib/pricing/engine')
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  const { approveAndSendReadyInvoicesForMonth } = await import('@/lib/billing/invoiceApprovedDispatch')
  const { previewInvoiceFileSelection, createInvoiceFile } = await import('@/lib/billing/invoiceFileExport')
  const generated = await generateBillingUnderlaysForMonth({ companyId: c.companyId, billingMonth: month, createdBy: c.staff })
  const ready = generated.results.filter((row) => row.status === 'ready_for_pricing')
  must(ready.length, `underlag ${month}`, generated)
  for (const row of ready) {
    const priced = await calculatePricingPreviewForUnderlay({ companyId: c.companyId, billingUnderlayId: String(row.underlayId), persist: true })
    must(priced.pricingRunId && !priced.errors.length, `prissättning ${month}`, priced.errors)
    await lockPricingPreview({ companyId: c.companyId, pricingRunId: priced.pricingRunId!, actorUserId: c.staff })
  }
  const prepared = await prepareInvoiceDraftsForReview({ companyId: c.companyId, billingMonth: month, environment: ENVIRONMENT, provider: PROVIDER, actorUserId: c.staff })
  must(prepared.created === ready.length && !prepared.errors.length, `fakturautkast ${month}`, prepared)
  const reviewed = await readInvoiceApprovalSelection({ companyId: c.companyId, billingMonth: month, provider: PROVIDER, environment: ENVIRONMENT })
  const approved = await approveAndSendReadyInvoicesForMonth({ companyId: c.companyId, billingMonth: month, actorUserId: c.staff, reviewedSelectionSha256: reviewed.sha256 })
  must(approved.approved === ready.length && !approved.failed, `godkännande ${month}`, approved)
  const selection = await previewInvoiceFileSelection({ companyId: c.companyId, billingMonth: month, provider: PROVIDER, environment: ENVIRONMENT })
  must(selection.length === ready.length, `fakturafil ${month}`, selection)
  const file = await createInvoiceFile({ companyId: c.companyId, billingMonth: month, actorUserId: c.staff, exportIntentId: randomUUID(), exportIntentScope: { provider: PROVIDER, environment: ENVIRONMENT, selection } })
  const [{ xml }] = await j.stack.query<{ xml: string }>(`select convert_from(body, 'UTF8') as xml from gridex_invoice_file_archive.artifacts where company_id = $1 and file_id = $2 and format = 'nordfin_xml'`, [c.companyId, file.fileId])
  return { ready, xml, fileId: file.fileId }
}

export type Invoice = { id: string; customer_id: string; status: string; invoice_number: string | null; amount_ex_vat: string; vat_amount: string; amount_inc_vat: string; metadata: Record<string, unknown> }
export async function invoices(j: Journey, supply: Pick<Supply, 'companyId' | 'customerId'>): Promise<Invoice[]> {
  return j.stack.query<Invoice>(`select id, customer_id, status, invoice_number, amount_ex_vat::text, vat_amount::text, amount_inc_vat::text, metadata from public.customer_invoices where company_id = $1 and customer_id = $2 order by created_at, id`, [supply.companyId, supply.customerId])
}
