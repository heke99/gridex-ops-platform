// Builds the private fixture that #1006's scripts/invoice-approval-atomic-native.test.ts reads
// (T4_APPROVAL_NATIVE_FIXTURE, format t4_invoice_approval_native_fixture_v1): one company with three
// prepared FINAL graphs (September, October, November of the same metering point) made through the product
// path, two permitted approvers and a second company with its own permitted actor. Written 0600 under
// e2e-artifacts/native (git-ignored). Run explicitly; it is not a proof by itself.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { activatedSupply, receiveHourlyE66, ingest, must } from '@/scripts/helpers/invoice-chain-native-fixture'
import { nativeSql as sql, literal } from '@/scripts/helpers/ediel-normal-switch-native-fixture'
import { createCustomerRecordRetentionNativeUser as nativeUser } from '@/scripts/helpers/ediel-customer-record-retention-native-fixture'
import { syntheticSpotProvider } from '@/scripts/helpers/native-spot-provider'
import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'
import { lockSpotSettlementMonth } from '@/lib/pricing/spot/settlementLocker'
import { selectTenantInvoiceProvider, saveNordfinClientId, setTenantInvoiceDispatchEnabled } from '@/lib/billing/providers/registry'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { calculatePricingPreviewForUnderlay, lockPricingPreview } from '@/lib/pricing/engine'
import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'
import { seedCompanyBillingSettingsNative } from '@/scripts/helpers/billing-settings-native'

const MONTHS: Array<[string, number, number, number]> = [['2026-09', 9, 30, 30], ['2026-10', 10, 1, 31], ['2026-11', 11, 1, 30]]

it('builds three prepared approval graphs and the tenant/actor boundary', async () => {
  const { f } = await activatedSupply('2026-09-30')
  await selectTenantInvoiceProvider({ companyId: f.companyId, provider: 'nordfin', environment: 'test', actorUserId: f.actorUserId })
  await saveNordfinClientId({ companyId: f.companyId, environment: 'test', clientId: '48', actorUserId: f.actorUserId })
  await setTenantInvoiceDispatchEnabled({ companyId: f.companyId, enabled: true, actorUserId: f.actorUserId })
  // Owner payment terms and invoice profile through the OPS writer; preparation refuses a company without them.
  await seedCompanyBillingSettingsNative(f.companyId)
  const graphs: Array<{ exportItemId: string; preparationEvidenceSha256: string }> = []
  for (const [month, monthNumber, first, last] of MONTHS) {
    for (let day = first; day <= last; day++) {
      const result = await ingest(f, await receiveHourlyE66(f, 2026, monthNumber, day))
      must(result.error === null && (result.returned ?? 0) >= 23, `ingest_${month}_${day}:${JSON.stringify(result)}`)
    }
  }
  for (const [month] of MONTHS) {
    const locked = sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM public.spot_price_monthly_summaries WHERE price_area='SE3' AND billing_month=${literal(month)} AND status='locked'))`)
    if (!locked) {
      const spot = await importSpotPricesForMonth({ billingMonth: month, priceAreas: ['SE3'], fetchImpl: syntheticSpotProvider })
      must(spot.result.SE3?.status !== 'incomplete', `spot_${month}`)
      await lockSpotSettlementMonth({ priceArea: 'SE3', billingMonth: month, actorUserId: f.actorUserId, reason: 'synthetic native settlement' })
    }
    const generated = await generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: month, createdBy: f.actorUserId })
    must(generated.readyForPricing === 1, `underlay_${month}:${JSON.stringify(generated)}`)
    const underlayId = String(generated.results[0].underlayId)
    const priced = await calculatePricingPreviewForUnderlay({ companyId: f.companyId, billingUnderlayId: underlayId, persist: true })
    must(priced.pricingRunId && priced.errors.length === 0, `pricing_${month}:${JSON.stringify(priced.errors)}`)
    await lockPricingPreview({ companyId: f.companyId, pricingRunId: priced.pricingRunId, actorUserId: f.actorUserId })
    // The readiness owner freezes the underlay only with a confirmed invoice recipient (the fixture customer has no full name).
    sql(`UPDATE public.customer_contracts SET invoice_recipient='Synthetic Own Customer' WHERE company_id=${literal(f.companyId)} AND id=${literal(f.contractId)}; SELECT to_jsonb(true)`)
    const prepared = await prepareInvoiceDraftsForReview({ companyId: f.companyId, billingMonth: month, environment: 'test', provider: 'nordfin', actorUserId: f.actorUserId })
    must(prepared.created === 1 && prepared.errors.length === 0, `prepare_${month}:${JSON.stringify(prepared)}`)
    const itemId = sql<string>(`SELECT to_json(id) FROM public.invoice_export_items WHERE company_id=${literal(f.companyId)} AND billing_underlay_id=${literal(underlayId)}`)
    graphs.push({ exportItemId: itemId, preparationEvidenceSha256: createHash('sha256').update(JSON.stringify({ month, underlayId, pricingRunId: priced.pricingRunId, prepared })).digest('hex') })
  }
  const approvers = [await nativeUser(f.companyId, ['billing_underlay.export']), await nativeUser(f.companyId, ['billing_underlay.export'])]
  const other = await activatedSupply('2026-10-28')
  const otherActor = await nativeUser(other.f.companyId, ['billing_underlay.export'])
  const path = resolve('e2e-artifacts/native/t4-approval-fixture.json')
  mkdirSync(resolve('e2e-artifacts/native'), { recursive: true })
  writeFileSync(path, JSON.stringify({ format: 't4_invoice_approval_native_fixture_v1', companyId: f.companyId, otherCompanyId: other.f.companyId,
    permittedActorIds: approvers.map(user => user.id), otherCompanyActorId: otherActor.id,
    graphs: { concurrent: graphs[0], contextDrift: graphs[1], rollback: graphs[2] } }), { mode: 0o600 })
  expect(graphs).toHaveLength(3)
}, 1_800_000)
