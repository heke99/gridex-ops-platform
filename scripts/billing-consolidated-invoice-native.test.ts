// masterplan: none (billing scenario native proofs)
// Scenario/finding IDs exercised here: OPS-1811B-16 / SITE01.05 (one customer, two activated sites in the same company).
// Proved: with the saved consolidated_invoice=true choice the two site underlays are never prepared as one invoice per site
// (the original OPS-1811B-16 effect) and never as a partial group; without the choice each site gets its own draft.
// With the intake's explicit delivery method in the first snapshot the choice reaches one approved, issued and numbered
// invoice and one neutral invoice file with both sites; the intake writer refuses the choice without a method; a snapshot
// without a method fails closed at preparation (invoice_group_delivery_missing).
// Grouped preparation freezes each underlay's billing configuration (payment terms, invoice profile) itself, once: without
// company terms or profile it refuses with invoice_group_issuer_terms_missing and freezes nothing. The company's payment
// terms and invoice profile are saved through the OPS writer (saveCompanyBillingSettings -> the native
// gridex_save_company_billing_settings_v1 with the real permission oracle): a billing reader is refused and nothing is
// saved; a manager's save is versioned and audited; a later change (revision 2) leaves the prepared invoice and the frozen
// configuration unchanged. Only the issuer number series stays an owner rollout step.
// Owned offline native stack: real Z03/Z04 activation per site, UTILTS E66 ingest, product spot import (synthetic provider),
// generateBillingUnderlaysForMonth -> calculatePricingPreviewForUnderlay(persist) -> lockPricingPreview ->
// prepareInvoiceDraftsForReview and the consolidated review list the admin page reads.
import { describe, expect, it } from 'vitest'
import { activatedSupply, activatedAdditionalSite, receiveHourlyE66, ingest, must, type Ground } from '@/scripts/helpers/invoice-chain-native-fixture'
import { nativeSql as sql, literal } from '@/scripts/helpers/billing-normal-switch-native-fixture'
import { syntheticSpotProvider } from '@/scripts/helpers/native-spot-provider'
import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'
import { lockSpotSettlementMonth } from '@/lib/pricing/spot/settlementLocker'
import { selectTenantInvoiceProvider, saveNordfinClientId, setTenantInvoiceDispatchEnabled } from '@/lib/billing/providers/registry'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { calculatePricingPreviewForUnderlay, lockPricingPreview } from '@/lib/pricing/engine'
import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'
import { supabaseService } from '@/lib/supabase/service'
import { createCustomerRecordRetentionNativeUser as nativeUser } from '@/scripts/helpers/ediel-customer-record-retention-native-fixture'
import { createCustomerGraph } from '@/app/admin/customers/actions.part-2'
import { buildCreateCustomerParams } from '@/app/admin/customers/actions.part-1'
import { CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE } from '@/lib/customers/consolidatedInvoiceDelivery'
import { BillingSettingsSaveError, saveCompanyBillingSettings } from '@/lib/billing/billingSettings'
import { seedCompanyBillingSettingsNative } from '@/scripts/helpers/billing-settings-native'

const MONTH = '2026-11', START = '2026-11-01'
const SITE_KWH = ['1', '2'] as const

async function settledSpotMonth(month: string, actorUserId: string) {
  const locked = () => sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM public.spot_price_monthly_summaries WHERE price_area='SE3' AND billing_month=${literal(month)} AND status='locked'))`)
  if (locked()) return
  const imported = await importSpotPricesForMonth({ billingMonth: month, priceAreas: ['SE3'], fetchImpl: syntheticSpotProvider })
  must(imported.result.SE3?.status !== 'incomplete', `spot_month_incomplete:${JSON.stringify(imported)}`)
  if (!locked()) await lockSpotSettlementMonth({ priceArea: 'SE3', billingMonth: month, actorUserId, reason: 'synthetic native settlement' })
}

/** Owner rollout step (as in invoice-chain-native.test.ts): explicit seller, environment, issue authority and an existing series. */
function provisionInternalIssuer(companyId: string, prefix: string, next: number) {
  sql(`UPDATE public.companies SET billing_settings=jsonb_set(coalesce(billing_settings,'{}'),'{invoice_profile}',coalesce(billing_settings->'invoice_profile','{}')||jsonb_build_object('consolidation',
      jsonb_build_object('issuer_company_id',id::text,'environment','test','issuer_series_key','nordfin_issuer_test','issue_authority','internal_issuer'))) WHERE id=${literal(companyId)};
    INSERT INTO public.company_number_sequences(company_id,sequence_key,prefix,next_number,padding,metadata)
    VALUES(${literal(companyId)},'nordfin_issuer_test',${literal(prefix)},${next},9,jsonb_build_object('invoice_issuer',jsonb_build_object('company_id',${literal(companyId)},'environment','test')));
    SELECT to_jsonb(true)`)
}

/** Names the failing setup step of a long native chain (an RPC error object carries no stack). */
async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try { return await run() } catch (error) { throw new Error(`${name}: ${String((error as { message?: unknown })?.message ?? error)}`) }
}

/** One customer with two activated sites in one company, both months received and priced/locked; grouping choice as given. */
async function twoSiteCustomer(consolidatedInvoice: boolean, intakeInvoiceDeliveryMethod?: string) {
  const { f: first } = await step('first_site', () => activatedSupply(START, { consolidatedInvoice, intakeInvoiceDeliveryMethod }))
  const { f: second } = await step('second_site', () => activatedAdditionalSite(first, START, { consolidatedInvoice, intakeInvoiceDeliveryMethod }))
  const sites = [first, second]
  for (const [index, f] of sites.entries()) {
    for (let day = 1; day <= 30; day++) must((await step(`receive_${index}_${day}`, async () => ingest(f, await receiveHourlyE66(f, 2026, 11, day, () => SITE_KWH[index])))).error === null, `ingest_${index}_${day}`)
  }
  await settledSpotMonth(MONTH, first.actorUserId)
  await selectTenantInvoiceProvider({ companyId: first.companyId, provider: 'nordfin', environment: 'test', actorUserId: first.actorUserId })
  await saveNordfinClientId({ companyId: first.companyId, environment: 'test', clientId: '48', actorUserId: first.actorUserId })
  await setTenantInvoiceDispatchEnabled({ companyId: first.companyId, enabled: true, actorUserId: first.actorUserId })
  // One product run per site (meteringPointId scope) keeps each native store batch to one month of one point.
  for (const f of sites) {
    const generated = await step('generate', () => generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: MONTH, createdBy: f.actorUserId, customerId: f.customerId, meteringPointId: f.pointId }))
    expect([generated.underlays, generated.readyForPricing], JSON.stringify(generated)).toEqual([1, 1])
  }
  const underlayOf = (f: Ground) => sql<string>(`SELECT to_jsonb(id) FROM public.billing_underlays WHERE company_id=${literal(f.companyId)} AND metering_point_id=${literal(f.pointId)} AND underlay_month=11`)
  for (const f of sites) {
    const priced = await step('price', () => calculatePricingPreviewForUnderlay({ companyId: f.companyId, billingUnderlayId: underlayOf(f), persist: true }))
    must(priced.pricingRunId && priced.errors.length === 0, `pricing:${JSON.stringify(priced.errors)}`)
    await step('lock_price', () => lockPricingPreview({ companyId: f.companyId, pricingRunId: priced.pricingRunId!, actorUserId: f.actorUserId }))
    sql(`UPDATE public.customer_contracts SET invoice_recipient='Synthetic Own Customer',invoice_email='invoice-'||customer_id||'@example.invalid' WHERE company_id=${literal(f.companyId)} AND id=${literal(f.contractId)}; SELECT to_jsonb(true)`)
  }
  return { sites, underlays: sites.map(underlayOf) }
}

const invoiceRows = (companyId: string) => sql<Array<{ id: string; status: string; number: string | null; customer: string; exportItem: string | null; inc: number }>>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'status',status,'number',invoice_number,'customer',customer_id,'exportItem',invoice_export_item_id,'inc',amount_inc_vat) ORDER BY id),'[]') FROM public.customer_invoices WHERE company_id=${literal(companyId)}`)
const facility = (f: Ground) => sql<string>(`SELECT to_jsonb(facility_reference) FROM public.customer_sites WHERE company_id=${literal(f.companyId)} AND id=${literal(f.siteId)}`)
const exportItems = (companyId: string) => sql<Array<{ underlay: string; contract: string }>>(`SELECT coalesce(jsonb_agg(jsonb_build_object('underlay',billing_underlay_id,'contract',customer_contract_id) ORDER BY billing_underlay_id),'[]') FROM public.invoice_export_items WHERE company_id=${literal(companyId)}`)

describe.sequential('OPS-1811B-16 / SITE01.05: saved consolidated-invoice choice for one customer with two sites', () => {
  it('consolidated_invoice=true without a captured delivery method: explicit group refusal, never one invoice per site and no partial group', async () => {
    const { sites: [first, second], underlays } = await twoSiteCustomer(true)
    // Same company and customer, two own sites/points/contracts, and the saved choice on both contracts.
    expect([second.companyId, second.customerId]).toEqual([first.companyId, first.customerId])
    expect(new Set([first.siteId, second.siteId, first.pointId, second.pointId, first.contractId, second.contractId]).size).toBe(6)
    expect(sql<boolean[]>(`SELECT jsonb_agg(consolidated_invoice ORDER BY id) FROM public.customer_contracts WHERE company_id=${literal(first.companyId)}`)).toEqual([true, true])
    // The signed price snapshots (as for every contract whose choice is saved by intake/import) carry no invoice delivery method.
    expect(sql<Array<string | null>>(`SELECT jsonb_agg(s.invoice_delivery_method) FROM public.customer_contracts c JOIN public.contract_price_snapshots s ON s.id=c.contract_price_snapshot_id AND s.company_id=c.company_id WHERE c.company_id=${literal(first.companyId)}`)).toEqual([null, null])
    // A consolidated invoice needs the company's approved issuer series; it is present, so the refusal below is the delivery basis.
    provisionInternalIssuer(first.companyId, 'GRP', 400001)
    const prepare = () => prepareInvoiceDraftsForReview({ companyId: first.companyId, billingMonth: MONTH, environment: 'test', provider: 'nordfin', actorUserId: first.actorUserId })
    for (const prepared of [await prepare(), await prepare()]) {
      // The explicit grouping keeps both sites together: one group refusal, no per-site fallback draft.
      expect([prepared.underlays, prepared.created, prepared.failed, prepared.groupErrorCodes], JSON.stringify(prepared)).toEqual([2, 0, 1, ['invoice_group_delivery_missing']])
      expect(prepared.errors).toEqual([{ billingUnderlayId: expect.any(String), error: 'Bekräftad fakturamottagare eller leveransväg saknas på en vald anläggning.' }])
      expect(underlays).toContain(prepared.errors[0].billingUnderlayId)
    }
    // Neither one invoice per site (the original OPS-1811B-16 effect) nor a partial group invoice, and no number drawn.
    expect(exportItems(first.companyId)).toEqual([])
    expect(invoiceRows(first.companyId)).toEqual([])
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM gridex_invoice_groups.drafts WHERE company_id=${literal(first.companyId)}`)).toBe(0)
    const listed = await supabaseService.rpc('gridex_list_consolidated_invoice_reviews_v1', { p_company_id: first.companyId, p_billing_month: MONTH, p_customer_id: null, p_after_invoice_id: null })
    expect([listed.error, listed.data]).toEqual([null, []])
    expect(sql<number>(`SELECT to_jsonb(next_number) FROM public.company_number_sequences WHERE company_id=${literal(first.companyId)} AND sequence_key='nordfin_issuer_test'`)).toBe(400001)
  }, 2_400_000)

  it('consolidated_invoice=true with the intake\'s explicit e-mail delivery: one draft, one approval, one number and one invoice file with both sites', async () => {
    const { sites: [first, second], underlays } = await twoSiteCustomer(true, 'email')
    expect([second.companyId, second.customerId]).toEqual([first.companyId, first.customerId])
    // Both contracts keep the intake's first immutable snapshot through signing, with the explicit method.
    expect(sql<Array<{ method: string; source: string | null }>>(`SELECT jsonb_agg(jsonb_build_object('method',s.invoice_delivery_method,'source',s.source) ORDER BY c.id) FROM public.customer_contracts c JOIN public.contract_price_snapshots s ON s.id=c.contract_price_snapshot_id AND s.company_id=c.company_id WHERE c.company_id=${literal(first.companyId)} AND c.status IN ('signed','active') AND c.consolidated_invoice`).map(row => row.method)).toEqual(['email', 'email'])
    provisionInternalIssuer(first.companyId, 'GRP', 400001)
    const prepare = () => prepareInvoiceDraftsForReview({ companyId: first.companyId, billingMonth: MONTH, environment: 'test', provider: 'nordfin', actorUserId: first.actorUserId })
    const frozenTerms = () => sql<Array<number | null>>(`SELECT jsonb_agg((billing_configuration_snapshot#>>'{payment_terms,dueDays}')::int ORDER BY id) FROM public.billing_underlays WHERE company_id=${literal(first.companyId)} AND underlay_month=11`)
    const frozenHashes = () => sql<Array<string | null>>(`SELECT jsonb_agg(billing_configuration_snapshot_sha256 ORDER BY id) FROM public.billing_underlays WHERE company_id=${literal(first.companyId)} AND underlay_month=11`)
    const settings = { paymentTermsDueDays: 30, distributionMethod: 'customer_choice', ocrPolicy: 'invoice_number', paymentReferencePolicy: 'ocr' } as const
    const audits = () => sql<Array<{ actor: string; old: Record<string, unknown>; new: Record<string, unknown> }>>(`SELECT coalesce(jsonb_agg(jsonb_build_object('actor',actor_user_id,'old',old_values,'new',new_values) ORDER BY created_at),'[]') FROM public.audit_logs WHERE company_id=${literal(first.companyId)} AND action='billing_settings_updated'`)
    // The delivery basis passes; preparation itself now freezes each underlay's billing configuration. Without owner
    // payment terms nothing can be frozen: a stable group refusal, nothing frozen and no invoice.
    for (const missing of [await prepare(), await prepare()]) {
      expect([missing.created, missing.failed, missing.groupErrorCodes], JSON.stringify(missing)).toEqual([0, 1, ['invoice_group_issuer_terms_missing']])
    }
    expect(frozenTerms()).toEqual([null, null])
    // A billing reader may not save the company's terms: refused by the native permission oracle, nothing saved.
    const reader = await nativeUser(first.companyId, ['billing_underlay.read', 'billing_underlay.export'])
    await expect(saveCompanyBillingSettings({ companyId: first.companyId, actorUserId: reader.id, expectedRevision: 0, values: settings }))
      .rejects.toEqual(new BillingSettingsSaveError('billing_settings_permission_denied'))
    const notSaved = await prepare()
    expect([notSaved.created, notSaved.failed, notSaved.groupErrorCodes], JSON.stringify(notSaved)).toEqual([0, 1, ['invoice_group_issuer_terms_missing']])
    expect([frozenTerms(), invoiceRows(first.companyId), audits()]).toEqual([[null, null], [], []])
    // The company's manager saves payment terms and invoice profile through the OPS writer (revision 1, audited).
    // No readiness call from the test: preparation freezes the configuration itself.
    const manager = await nativeUser(first.companyId, ['billing.settings.manage', 'billing_underlay.read'])
    expect(await saveCompanyBillingSettings({ companyId: first.companyId, actorUserId: manager.id, expectedRevision: 0, values: settings }))
      .toEqual({ revision: 1, changed: true, profileId: `ops:${first.companyId}:r1` })
    expect(audits()).toEqual([{ actor: manager.id, old: expect.objectContaining({ revision: 0, payment_terms_due_days: null }), new: expect.objectContaining({ revision: 1, payment_terms_due_days: 30 }) }])
    const prepared = await prepare()
    expect([prepared.created, prepared.failed, prepared.errors], JSON.stringify(prepared)).toEqual([1, 0, []])
    expect(frozenTerms()).toEqual([30, 30])
    const hashes = frozenHashes()
    expect(hashes.every(value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value))).toBe(true)
    // One canonical invoice for the customer whose group sources are exactly both site underlays; no per-site draft.
    expect(exportItems(first.companyId)).toEqual([])
    const [draft, ...others] = invoiceRows(first.companyId)
    expect(others).toEqual([])
    expect(draft).toMatchObject({ status: 'draft', number: null, customer: first.customerId })
    expect(sql<string[]>(`SELECT jsonb_agg(billing_underlay_id ORDER BY billing_underlay_id) FROM gridex_invoice_groups.sources WHERE company_id=${literal(first.companyId)} AND invoice_id=${literal(draft.id)}`)).toEqual([...underlays].sort())
    const preparedTerms = () => sql<{ due: number; sha: string }>(`SELECT jsonb_build_object('due',(calculation_snapshot->>'paymentTermsDueDays')::int,'sha',calculation_snapshot_sha256) FROM public.customer_invoices WHERE company_id=${literal(first.companyId)} AND id=${literal(draft.id)}`)
    const draftTerms = preparedTerms()
    expect(draftTerms.due).toBe(30)
    expect(sql<string[]>(`SELECT jsonb_agg(DISTINCT billing_configuration_snapshot#>>'{invoice_profile,profileId}') FROM public.billing_underlays WHERE company_id=${literal(first.companyId)} AND underlay_month=11`))
      .toEqual([`ops:${first.companyId}:r1`])
    // A later change through the writer (revision 2): the frozen configuration is reused, the prepared invoice is unchanged.
    expect(await saveCompanyBillingSettings({ companyId: first.companyId, actorUserId: manager.id, expectedRevision: 1, values: { ...settings, paymentTermsDueDays: 25, distributionMethod: 'email' } }))
      .toEqual({ revision: 2, changed: true, profileId: `ops:${first.companyId}:r2` })
    expect(audits()).toHaveLength(2)
    const replay = await prepare()
    expect([replay.created, replay.failed], JSON.stringify(replay)).toEqual([0, 0])
    expect(invoiceRows(first.companyId).map(row => row.id)).toEqual([draft.id])
    expect([frozenTerms(), frozenHashes(), preparedTerms()]).toEqual([[30, 30], hashes, draftTerms])

    const listed = await supabaseService.rpc('gridex_list_consolidated_invoice_reviews_v1', { p_company_id: first.companyId, p_billing_month: MONTH, p_customer_id: null, p_after_invoice_id: null })
    expect(listed.error).toBeNull()
    const reviews = listed.data as Array<{ invoiceId: string; reviewHash: string; status: string; invoiceNumber: string | null; sources: Array<{ siteId: string; facilityReference: string | null; quantityKwh: number }> }>
    expect(reviews).toHaveLength(1)
    const [review] = reviews
    expect(review).toMatchObject({ invoiceId: draft.id, status: 'pending_review', invoiceNumber: null })
    expect(review.sources.map(source => [source.siteId, source.facilityReference, Number(source.quantityKwh)]).sort())
      .toEqual([[first.siteId, facility(first), 720], [second.siteId, facility(second), 1440]].sort())

    const approver = await nativeUser(first.companyId, ['billing_underlay.export', 'billing_underlay.read'])
    const approved = await supabaseService.rpc('gridex_approve_consolidated_invoice_draft_v1', { p_company_id: first.companyId, p_invoice_id: draft.id, p_actor_user_id: approver.id, p_review_hash: review.reviewHash })
    expect(approved.error, JSON.stringify(approved.error)).toBeNull()
    const issued = await supabaseService.rpc('gridex_finish_consolidated_invoice_v1', { p_company_id: first.companyId, p_invoice_id: draft.id, p_actor_user_id: approver.id, p_review_hash: review.reviewHash, p_outcome: 'issued' })
    expect(issued.error, JSON.stringify(issued.error)).toBeNull()
    expect(issued.data).toMatchObject({ invoiceId: draft.id, outcome: 'issued', invoiceNumber: 'GRP-000400001' })
    expect(invoiceRows(first.companyId).map(row => [row.id, row.number])).toEqual([[draft.id, 'GRP-000400001']])

    const created = await supabaseService.rpc('gridex_create_consolidated_invoice_neutral_file_v1', { p_company_id: first.companyId, p_invoice_id: draft.id, p_actor_user_id: approver.id, p_review_hash: review.reviewHash })
    expect(created.error, JSON.stringify(created.error)).toBeNull()
    const file = created.data as { fileId: string; invoiceId: string; sha256: string }
    expect(file.invoiceId).toBe(draft.id)
    const read = await supabaseService.rpc('gridex_read_consolidated_invoice_neutral_file_v1', { p_company_id: first.companyId, p_file_id: file.fileId, p_actor_user_id: approver.id })
    expect(read.error, JSON.stringify(read.error)).toBeNull()
    const body = Buffer.from((read.data as { bodyBase64: string }).bodyBase64, 'base64').toString('utf8')
    expect([...new Set(body.match(/GRP-\d+/g))]).toEqual(['GRP-000400001'])
    for (const f of [first, second]) expect(body).toContain(facility(f))
    const again = await supabaseService.rpc('gridex_create_consolidated_invoice_neutral_file_v1', { p_company_id: first.companyId, p_invoice_id: draft.id, p_actor_user_id: approver.id, p_review_hash: review.reviewHash })
    expect(again.data).toMatchObject({ fileId: file.fileId, sha256: file.sha256, existing: true })
    expect(sql<number>(`SELECT to_jsonb(next_number) FROM public.company_number_sequences WHERE company_id=${literal(first.companyId)} AND sequence_key='nordfin_issuer_test'`)).toBe(400002)
  }, 2_400_000)

  it('the real intake writer refuses consolidated invoicing without an explicit delivery method before writing anything', async () => {
    const { f } = await activatedSupply(START)
    const before = sql<number>(`SELECT to_jsonb(count(*)) FROM public.customers WHERE company_id=${literal(f.companyId)}`)
    const form = new FormData()
    for (const [key, value] of Object.entries({ customerType: 'private', firstName: 'Anna', lastName: 'Samling', email: 'anna-samling@example.invalid', consolidatedInvoice: 'on' })) form.set(key, value)
    await expect(createCustomerGraph(buildCreateCustomerParams(form, f.actorUserId, f.companyId)))
      .rejects.toMatchObject({ message: CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE, fieldErrors: { invoiceDeliveryMethod: CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE } })
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.customers WHERE company_id=${literal(f.companyId)}`)).toBe(before)
  }, 600_000)

  it('control: the same two-site customer without the saved choice gets one draft per site and no group invoice', async () => {
    const { sites: [first, second], underlays } = await twoSiteCustomer(false)
    expect(sql<boolean[]>(`SELECT jsonb_agg(consolidated_invoice ORDER BY id) FROM public.customer_contracts WHERE company_id=${literal(first.companyId)}`)).toEqual([false, false])
    // Owner payment terms and invoice profile through the OPS writer; preparation refuses a company without them.
    await seedCompanyBillingSettingsNative(first.companyId)
    const prepared = await prepareInvoiceDraftsForReview({ companyId: first.companyId, billingMonth: MONTH, environment: 'test', provider: 'nordfin', actorUserId: first.actorUserId })
    expect([prepared.created, prepared.failed, prepared.errors], JSON.stringify(prepared)).toEqual([2, 0, []])
    expect(exportItems(first.companyId)).toEqual([...[[underlays[0], first.contractId], [underlays[1], second.contractId]]].sort((a, b) => a[0].localeCompare(b[0])).map(([underlay, contract]) => ({ underlay, contract })))
    expect(invoiceRows(first.companyId)).toHaveLength(2)
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM gridex_invoice_groups.drafts WHERE company_id=${literal(first.companyId)}`)).toBe(0)
  }, 2_400_000)
})
