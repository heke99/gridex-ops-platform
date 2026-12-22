// Faktureringskedjan i kundresan. Bara spotpriserna är konstgjorda (börsens svar); allt annat är
// samma serverfunktioner som faktureringssidorna och det dagliga jobbet använder.
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import type { Company } from './bolag'
import type { Supply } from './ediel'
import { form, type Journey } from './resa'

const PROVIDER = 'nordfin' as const
/** Bolagets valda miljö för fakturor. Samlingsfakturor krediteras på riktigt bara i produktion. */
let ENVIRONMENT: 'test' | 'production' = 'test'
const must = (ok: unknown, what: string, value: unknown) => { if (!ok) throw new Error(`${what}: ${JSON.stringify(value).slice(0, 1500)}`) }

/** Leverantören av fakturautskick, vald av bolaget, och bolagets egen fakturanummerserie. */
export async function connectInvoicing(j: Journey, c: Company, environment: typeof ENVIRONMENT = 'test') {
  ENVIRONMENT = environment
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
  // Ägarens driftsättningssteg: ingen sida i appen skapar fakturanummerserien. Bolaget är ett testbolag hos Ediel, så fakturamiljön anges också.
  await j.stack.query(`update public.companies set billing_settings = jsonb_build_object('environment', $2::text) || jsonb_set(coalesce(billing_settings, '{}'), '{invoice_profile}', coalesce(billing_settings->'invoice_profile', '{}')
    || jsonb_build_object('consolidation', jsonb_build_object('issuer_company_id', id::text, 'environment', $2::text, 'issuer_series_key', 'nordfin_issuer_test', 'issue_authority', 'internal_issuer'))) where id = $1`, [c.companyId, environment])
  await j.stack.query(`insert into public.company_number_sequences(company_id, sequence_key, prefix, next_number, padding, metadata)
    values ($1::uuid, 'nordfin_issuer_test', 'KR', 270001, 9, jsonb_build_object('invoice_issuer', jsonb_build_object('company_id', ($1::uuid)::text, 'environment', $2::text)))`, [c.companyId, environment])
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
  const generated = await generateBillingUnderlaysForMonth({ companyId: c.companyId, billingMonth: month, createdBy: c.staff })
  const ready = generated.results.filter((row) => row.status === 'ready_for_pricing')
  must(ready.length, `underlag ${month}`, generated)
  return { ready, ...await invoiceUnderlays(j, c, month, ready.map((row) => String(row.underlayId))) }
}

/** Pris, granskning, godkännande och fakturafil för underlag som redan finns i månaden. */
export async function invoiceUnderlays(j: Journey, c: Company, month: string, ready: string[]) {
  await approveUnderlays(j, c, month, ready, ready.length)
  return createFile(j, c, month, ready.length)
}

/** Som ovan utan fil. En samlingsfaktura räknas som ett utkast och attesteras för sig. */
export async function approveUnderlays(j: Journey, c: Company, month: string, ready: string[], single: number, consolidated = 0) {
  await j.actAs(c.staff, c.companyId)
  const { calculatePricingPreviewForUnderlay, lockPricingPreview } = await import('@/lib/pricing/engine')
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  const { approveAndSendReadyInvoicesForMonth } = await import('@/lib/billing/invoiceApprovedDispatch')
  for (const billingUnderlayId of ready) {
    const priced = await calculatePricingPreviewForUnderlay({ companyId: c.companyId, billingUnderlayId, persist: true })
    must(priced.pricingRunId && !priced.errors.length, `prissättning ${month}`, priced.errors)
    await lockPricingPreview({ companyId: c.companyId, pricingRunId: priced.pricingRunId!, actorUserId: c.staff })
  }
  const prepared = await prepareInvoiceDraftsForReview({ companyId: c.companyId, billingMonth: month, environment: ENVIRONMENT, provider: PROVIDER, actorUserId: c.staff })
  must(prepared.created === single + consolidated && !prepared.errors.length, `fakturautkast ${month}`, prepared)
  const reviewed = await readInvoiceApprovalSelection({ companyId: c.companyId, billingMonth: month, provider: PROVIDER, environment: ENVIRONMENT })
  const approved = await approveAndSendReadyInvoicesForMonth({ companyId: c.companyId, billingMonth: month, actorUserId: c.staff, reviewedSelectionSha256: reviewed.sha256 })
  must(approved.approved === single && !approved.failed, `godkännande ${month}`, approved)
}

/** Fakturafilen med månadens godkända fakturor. */
export async function createFile(j: Journey, c: Company, month: string, expected: number) {
  await j.actAs(c.staff, c.companyId)
  const { previewInvoiceFileSelection, createInvoiceFile } = await import('@/lib/billing/invoiceFileExport')
  const selection = await previewInvoiceFileSelection({ companyId: c.companyId, billingMonth: month, provider: PROVIDER, environment: ENVIRONMENT })
  must(selection.length === expected, `fakturafil ${month}`, selection)
  const file = await createInvoiceFile({ companyId: c.companyId, billingMonth: month, actorUserId: c.staff, exportIntentId: randomUUID(), exportIntentScope: { provider: PROVIDER, environment: ENVIRONMENT, selection } })
  const [{ xml }] = await j.stack.query<{ xml: string }>(`select convert_from(body, 'UTF8') as xml from gridex_invoice_file_archive.artifacts where company_id = $1 and file_id = $2 and format = 'nordfin_xml'`, [c.companyId, file.fileId])
  return { xml, fileId: file.fileId }
}

/** Personalen laddar ner filen, skickar den till Nordfin och bekräftar på fakturasidan. Samma rutt och samma åtgärd som sidan. */
export async function deliverFile(j: Journey, c: Company, fileId: string) {
  const download = await downloadFile(j, c, fileId)
  must(download.status === 200, 'nedladdning av fakturafil', download)
  return answerFile(j, c, fileId, { decision: 'delivered', delivered_on: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date()) })
}

/** Knapparna "Filen är skickad till Nordfin" och "Nordfin avvisade filen". */
export async function answerFile(j: Journey, c: Company, fileId: string, answer: { decision: 'delivered'; delivered_on: string } | { decision: 'rejected'; reason: string }) {
  await j.actAs(c.staff, c.companyId)
  const { invoiceFileOutcomeAction } = await import('@/app/admin/billing/invoice-files/outcome-actions')
  return invoiceFileOutcomeAction({ status: 'idle', message: '' }, form({ file_id: fileId, ...answer }))
}

export async function downloadFile(j: Journey, c: Company, fileId: string) {
  await j.actAs(c.staff, c.companyId)
  const { GET } = await import('@/app/admin/billing/invoice-files/[id]/route')
  const download = await GET(new NextRequest(`https://ops.example.invalid/admin/billing/invoice-files/${fileId}?format=nordfin_xml`), { params: Promise.resolve({ id: fileId }) })
  return { status: download.status, body: await download.text() }
}

/** "Fakturera om" på en helt krediterad faktura. Svarar med det nya underlaget och månaden det faktureras i. */
export async function rebill(j: Journey, c: Company, invoiceId: string) {
  await j.actAs(c.staff, c.companyId)
  const { rebillAction } = await import('@/app/admin/billing/rebill-actions')
  const result = await rebillAction({ status: 'idle', message: '', underlays: [] }, form({ invoice_id: invoiceId, request_key: randomUUID(), reason: 'Fakturan hade fel uppgifter' }))
  must(result.status === 'success' && result.underlays.length, 'omfakturering', result)
  return result.underlays
}

export type Invoice = { id: string; customer_id: string; status: string; issued_at: string | null; due_date: string | null; invoice_number: string | null; amount_ex_vat: string; vat_amount: string; amount_inc_vat: string; metadata: Record<string, unknown> }
export async function invoices(j: Journey, supply: Pick<Supply, 'companyId' | 'customerId'>): Promise<Invoice[]> {
  return j.stack.query<Invoice>(`select id, customer_id, status, issued_at::text, due_date::text, invoice_number, amount_ex_vat::text, vat_amount::text, amount_inc_vat::text, metadata from public.customer_invoices where company_id = $1 and customer_id = $2 order by created_at, id`, [supply.companyId, supply.customerId])
}

/** Samlingsfakturan attesteras, utfärdas och läggs i sin egen fil med samma knappar som på faktureringssidan. */
export async function issueConsolidated(j: Journey, c: Company, month: string, customerId: string) {
  await j.actAs(c.staff, c.companyId)
  const { readConsolidatedInvoiceReviewsForAdmin, consolidatedInvoiceMissingInformation } = await import('@/lib/billing/consolidatedInvoiceAdmin')
  const { approveConsolidatedInvoiceDraftAction, issueConsolidatedInvoiceAction } = await import('@/app/admin/billing/actions')
  const reviews = await readConsolidatedInvoiceReviewsForAdmin({ companyId: c.companyId, billingMonth: month, customerId })
  must(reviews?.length === 1, `samlingsfakturans granskning ${month}`, reviews)
  const [{ invoiceId, reviewHash }] = reviews!
  must(!await consolidatedInvoiceMissingInformation(c.companyId, invoiceId), 'samlingsfakturans uppgifter', await consolidatedInvoiceMissingInformation(c.companyId, invoiceId))
  await approveConsolidatedInvoiceDraftAction(form({ invoice_id: invoiceId, review_hash: reviewHash, billing_month: month }))
  await issueConsolidatedInvoiceAction(form({ invoice_id: invoiceId, review_hash: reviewHash, billing_month: month }))
  const { createConsolidatedInvoiceNeutralFileForAdmin, readConsolidatedInvoiceNeutralFileForAdmin } = await import('@/lib/billing/consolidatedInvoiceFileAdmin')
  const file = await readConsolidatedInvoiceNeutralFileForAdmin(await createConsolidatedInvoiceNeutralFileForAdmin(invoiceId, reviewHash))
  must(file.kind === 'ready', 'samlingsfakturans fil', file)
  return invoiceId
}

/** Helkredit av en samlingsfaktura: begäran, ekonomins beslut och kreditnotan, genom samma adresser som sidorna. */
export async function creditConsolidated(j: Journey, c: Company, invoiceId: string) {
  // Ägarens driftsättningssteg: rätten att besluta om helkredit ges till en person, inte till en roll.
  await j.stack.query(`insert into public.user_permissions(user_id, company_id, permission_id, effect, status, is_active) select $1, $2, id, 'allow', 'active', true from public.permissions where key = 'billing_adjustment.full_credit_decide'`, [c.staff, c.companyId])
  await j.actAs(c.staff, c.companyId)
  const post = async (path: string, handler: (request: NextRequest, props: { params: Promise<{ id: string }> }) => Promise<Response>, id: string, body: unknown) => {
    const response = await handler(new NextRequest(`https://ops.example.invalid${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })
    const answer = await response.json() as Record<string, unknown>
    must(response.ok, path, answer)
    return answer
  }
  const [original] = await j.stack.query<Record<string, string>>(`select o.review_hash as original_review_hash, d.body_sha256 as original_document_sha256 from gridex_invoice_groups.issue_outcomes o join gridex_invoice_groups.customer_documents d using (company_id, invoice_id) where invoice_id = $1`, [invoiceId])
  const { intent_id: intent } = await post(`/api/internal/invoices/${invoiceId}/credit?mode=group_full_credit_review`, (await import('@/app/api/internal/invoices/[id]/credit/route')).POST, invoiceId, { ...original, reason: 'Kunden fakturerades för fel period' })
  const review = await import('@/app/api/internal/billing/full-credit-reviews/[id]/route')
  const read = await (await review.GET(new NextRequest(`https://ops.example.invalid/api/internal/billing/full-credit-reviews/${intent}`), { params: Promise.resolve({ id: String(intent) }) })).json() as Record<string, unknown>
  const sha = read.intent_sha256 ?? (read.review as Record<string, unknown> | undefined)?.intent_sha256
  must(sha, 'granskning av helkredit', read)
  const decided = await post(`/api/internal/billing/full-credit-reviews/${intent}`, review.POST, String(intent), { intent_sha256: sha, outcome: 'approved', note: null })
  return post(`/api/internal/billing/full-credit-reviews/${intent}/credit`, (await import('@/app/api/internal/billing/full-credit-reviews/[id]/credit/route')).POST, String(intent), { decision_id: decided.decision_id, intent_sha256: sha })
}
