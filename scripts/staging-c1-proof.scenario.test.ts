// simulation: MAIN03.01/.02, MAIN04.01/.02/.05, MAIN05.01, CUSTODY01.03 (C1 staging proof)
// Not a CI unit test: run only through `node scripts/staging-c1-proof.mjs` (config scripts/staging-c1-proof.config.ts).
//
// One fresh, synthetic, test_only tenant. Every business step goes through product code
// (canonical RPCs, the Test Center E66 import, underlay/pricing/prepare/approve/file
// owners) over the service client; there is no direct SQL and no seeded business row.
// External effects are refused: every fetch outside the target Supabase host and every
// SMTP transport throws. Each step is written to steps.json with its observation; the
// orchestrator turns the step log into one receipt per finding.
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import nodemailer from 'nodemailer'
import { EXPECTED_INTERVALS, INTERVALS_PER_DAY, PROOF_DAYS, PROOF_MONTH, appBaseUrlError } from './lib/staging-c1-proof-findings.mjs'

const target = String(process.env.GRIDEX_C1_TARGET)
const baseUrl = String(process.env.NEXT_PUBLIC_SUPABASE_URL)
const actorUserId = String(process.env.GRIDEX_E2E_ACTOR_USER_ID)
const appBaseUrl = String(process.env.GRIDEX_C1_APP_BASE_URL || '').replace(/\/$/, '')
const outDir = resolve(process.env.GRIDEX_C1_OUT_DIR || 'e2e-artifacts/staging-c1-proof')
const runId = String(process.env.GRIDEX_C1_RUN_ID || randomUUID())
const appBaseUrlRefused = appBaseUrlError(appBaseUrl)
if (appBaseUrlRefused) throw new Error(`c1_app_base_url_refused:${appBaseUrlRefused}`)
mkdirSync(join(outDir, 'e66'), { recursive: true })
vi.mock('server-only', () => ({}))

// ---- outbound firewall: only the target Supabase host (and the optional app host) ----
const allowedHosts = new Set([new URL(baseUrl).host, ...(appBaseUrl ? [new URL(appBaseUrl).host] : [])])
const refusedOutbound: string[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  if (!allowedHosts.has(url.host)) {
    refusedOutbound.push(url.host)
    throw new Error(`c1_outbound_refused:${url.host}`)
  }
  return realFetch(input, init)
}) as typeof fetch
vi.spyOn(nodemailer, 'createTransport').mockImplementation((() => {
  throw new Error('c1_smtp_refused')
}) as unknown as typeof nodemailer.createTransport)

type Step = { name: string; status: 'passed' | 'failed' | 'not_provable' | 'not_run'; observed?: unknown; reason?: string; started_at?: string; duration_ms?: number }
const steps: Step[] = []
const artifacts: Record<string, string> = {}
const ctx: Record<string, unknown> = {}

class NotProvable extends Error {}
function flush() {
  writeFileSync(join(outDir, 'steps.json'), `${JSON.stringify({ run_id: runId, target, month: PROOF_MONTH, refused_outbound: refusedOutbound, steps, context: ctx }, null, 2)}\n`)
}
function artifact(name: string, body: string | Buffer) {
  const path = join(outDir, name)
  writeFileSync(path, body)
  artifacts[name] = createHash('sha256').update(body).digest('hex')
  return artifacts[name]
}
/** Runs one step unless a dependency did not pass. Never throws: the outcome is data. */
async function step(name: string, deps: string[], fn: () => Promise<unknown>) {
  const missing = deps.filter(dep => steps.find(entry => entry.name === dep)?.status !== 'passed')
  if (missing.length) { steps.push({ name, status: 'not_run', reason: `dependency_not_passed:${missing.join(',')}` }); flush(); return }
  const started = Date.now()
  try {
    const observed = await fn()
    steps.push({ name, status: 'passed', observed, started_at: new Date(started).toISOString(), duration_ms: Date.now() - started })
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 2000) : String(error).slice(0, 2000)
    steps.push({ name, status: error instanceof NotProvable ? 'not_provable' : 'failed', reason, started_at: new Date(started).toISOString(), duration_ms: Date.now() - started })
  }
  flush()
}
function must(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
function ownedFixture(value: unknown) {
  if (!value || typeof value !== 'object') return false
  const metadata = value as Record<string, unknown>
  return metadata.e2e === true && metadata.test_only === true && metadata.c1_proof_run === runId
}

function lifecycleVersion(value: unknown) {
  const version = typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN
  must(Number.isSafeInteger(version) && version >= 0 && version < Number.MAX_SAFE_INTEGER, 'invalid_lifecycle_state_version')
  return version
}

function lifecycleReceipt(value: unknown) {
  return (Array.isArray(value) ? value[0] : value) as {
    code?: string; changed?: boolean; idempotent_replay?: boolean; company_id?: string
    status?: string; state_version?: number | string; domain_event_id?: string
  } | null
}
type FixtureCompanyRead = {
  data: { id: string; status: string | null; lifecycle_state_version: number | string | null; metadata: unknown } | null
  error: unknown
}

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

// ---- synthetic quarter-hour UTILTS E66, one per civil day (February has no DST: 96 values/day) ----
const pad = (value: number, size = 2) => String(value).padStart(size, '0')
function gsrn(seed: string) {
  const digits = BigInt(`0x${sha(seed).slice(0, 12)}`).toString().padStart(17, '0').slice(-5)
  const first17 = `73599926${pad(Number(digits.slice(0, 4)), 4)}${digits}`.slice(0, 17)
  const weighted = [...first17].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 3 : 1), 0)
  return `${first17}${(10 - (weighted % 10)) % 10}`
}
/** kWh per quarter hour, deterministic and positive. */
const quarterKwh = (day: number, slot: number) => ((50 + ((day * 7 + slot * 3) % 40)) / 1000).toFixed(3).replace(/0+$/, '')
function e66Day(input: { day: number; sender: string; receiver: string; point: string }) {
  const [year, month] = PROOF_MONTH.split('-').map(Number)
  // Local (CET, +01:00) civil day = previous UTC day 23:00 .. this day 23:00.
  const startUtc = Date.UTC(year, month - 1, input.day, -1), endUtc = startUtc + 86_400_000
  const stamp = (utcMs: number) => { const d = new Date(utcMs + 3_600_000); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}` }
  const docStamp = stamp(endUtc + 7 * 3_600_000)
  const ref = `C1${sha(`${runId}:${input.day}`).slice(0, 13).toUpperCase()}`
  const body = [
    `UNH+1+UTILTS:D:02B:UN:E5SE5A'`, `BGM+E66::260+${ref}+9+AB'`, `DTM+137:${docStamp}:203'`, `DTM+735:?+0100:406'`, `MKS+23+E02::260'`,
    `NAD+MS+${input.sender}:SVK:260'`, `NAD+MR+${input.receiver}:SVK:260'`, `NAD+DDQ'`,
    `IDE+24+${ref}T'`, `LOC+172+${input.point}::9'`, `LOC+239+TES:SVK:260'`, `LIN+++8716867000030:::9'`,
    `DTM+324:${stamp(startUtc)}${stamp(endUtc)}:719'`, `DTM+597:${stamp(endUtc)}:203'`, `DTM+354:15:806'`, `STS+7++E88::260'`, `MEA+AAZ++KWH'`,
  ]
  for (let slot = 0; slot < INTERVALS_PER_DAY; slot++) body.push(`SEQ++${slot + 1}'`, `QTY+136:${quarterKwh(input.day, slot)}'`, `DTM+597:${stamp(startUtc + slot * 900_000)}:203'`, `STS+7++21::260'`)
  body.push(`UNT+${body.length + 1}+1'`)
  const interchange = `C1${pad(input.day)}${sha(runId).slice(0, 8)}`
  return ["UNA:+.? '", `UNB+UNOC:3+${input.sender}:ZZ+${input.receiver}:ZZ+${docStamp.slice(2, 8)}:${docStamp.slice(8, 12)}+${interchange}++23-DDQ-E66-T++1'`, ...body, `UNZ+1+${interchange}'`].join('\n')
}

afterAll(async () => {
  // Cleanup: the tenant is terminal and test_only (pending_deletion -> deleted_test_only), never hard-deleted.
  await step('cleanup_tenant_tombstoned', [], async () => {
    const { supabaseService } = await import('@/lib/supabase/service')
    const companyId = ctx.provisionCandidateId
    if (typeof companyId !== 'string') throw new NotProvable('cleanup_company_receipt_unavailable')
    const transitions: string[] = []
    for (const status of ['pending_deletion', 'deleted_test_only']) {
      const read: FixtureCompanyRead = await supabaseService.from('companies').select('id,status,lifecycle_state_version,metadata').eq('id', companyId).single()
      must(!read.error && read.data?.id === companyId && ownedFixture(read.data.metadata), 'cleanup_fixture_unverified')
      if (read.data.status === 'deleted_test_only') break
      if (read.data.status === status) continue
      const expectedVersion = lifecycleVersion(read.data.lifecycle_state_version)
      const moved = await supabaseService.rpc('canonical_transition_tenant_lifecycle', {
        p_company_id: companyId, p_target_status: status, p_expected_state_version: expectedVersion,
        p_reason: 'C1 staging proof: test_only tenant retired', p_actor_user_id: actorUserId, p_idempotency_key: `c1-proof:${runId}:${status}`,
      } as never)
      must(!moved.error, `transition_${status}:${moved.error?.message}`)
      const receipt = lifecycleReceipt(moved.data)
      must(receipt?.changed === true && receipt.company_id === companyId && receipt.status === status
        && lifecycleVersion(receipt.state_version) === expectedVersion + 1, `cleanup_receipt_mismatch:${status}`)
      const after: FixtureCompanyRead = await supabaseService.from('companies').select('id,status,lifecycle_state_version,metadata').eq('id', companyId).single()
      must(!after.error && after.data?.id === companyId && ownedFixture(after.data.metadata) && after.data.status === status
        && lifecycleVersion(after.data.lifecycle_state_version) === expectedVersion + 1, `cleanup_readback_mismatch:${status}`)
      transitions.push(status)
    }
    return { companyId, transitions }
  })
  writeFileSync(join(outDir, 'artifacts.json'), `${JSON.stringify(artifacts, null, 2)}\n`)
  flush()
  const cleanup = steps.find(result => result.name === 'cleanup_tenant_tombstoned')
  if (cleanup?.status === 'failed') throw new Error(`c1_cleanup_failed:${cleanup.reason}`)
})

it('C1 staging proof scenario (outcomes are recorded per step, not asserted here)', async () => {
  const { supabaseService } = await import('@/lib/supabase/service')
  const db = supabaseService
  const suffix = sha(runId).slice(0, 8)

  await step('tenant_provisioned', [], async () => {
    const { syntheticSwedishOrganizationNumber } = await import('../e2e/production/helpers/swedish-organization-number.mjs')
    const command = {
      name: `GRIDEX C1 PROOF ${suffix}`, slug: `gridex-c1-proof-${suffix}`, organization_number: syntheticSwedishOrganizationNumber(`${runId}:c1`),
      customer_number_prefix: `C1${suffix.slice(0, 6).toUpperCase()}`, primary_contact_email: `gridex-c1-${suffix}@example.invalid`, primary_contact_name: 'Gridex C1 proof',
      phone: null, website: null, industry: 'electricity_supplier', metadata: { e2e: true, test_only: true, c1_proof_run: runId },
      actor_user_id: actorUserId, idempotency_key: `c1-proof:${runId}:provision`,
    }
    const first = await db.rpc('canonical_provision_company', { p_command: command } as never)
    must(!first.error, `provision:${first.error?.message}`)
    const companyId = (Array.isArray(first.data) ? first.data[0] : first.data as { company_id?: string })?.company_id
    must(typeof companyId === 'string' && companyId.length > 0, 'provision_without_company_id')
    ctx.provisionCandidateId = companyId
    const read = await db.from('companies').select('id,metadata').eq('id', companyId).single()
    must(!read.error && read.data?.id === companyId && ownedFixture(read.data.metadata), 'provisioned_fixture_unverified')
    ctx.companyId = companyId
    return { companyId, test_only: true }
  })

  await step('tenant_activated', ['tenant_provisioned'], async () => {
    const companyId = String(ctx.companyId)
    const before = await db.from('companies').select('id,status,lifecycle_state_version,metadata').eq('id', companyId).single()
    must(!before.error && before.data?.id === companyId && ownedFixture(before.data.metadata), 'activation_fixture_unverified')
    must(before.data.status === 'onboarding', `fresh_activation_requires_onboarding:${before.data.status}`)
    const expectedVersion = lifecycleVersion(before.data.lifecycle_state_version)
    const moved = await db.rpc('canonical_transition_tenant_lifecycle', {
      p_company_id: companyId, p_target_status: 'active', p_expected_state_version: expectedVersion,
      p_reason: 'C1 staging proof activation', p_actor_user_id: actorUserId, p_idempotency_key: `c1-proof:${runId}:activate`,
    } as never)
    must(!moved.error, `activate:${moved.error?.message}`)
    const receipt = lifecycleReceipt(moved.data)
    must(receipt?.changed === true && receipt.idempotent_replay !== true && receipt.company_id === companyId && receipt.status === 'active'
      && lifecycleVersion(receipt.state_version) === expectedVersion + 1 && typeof receipt.domain_event_id === 'string'
      && receipt.domain_event_id.length > 0, `activation_receipt_mismatch:${receipt?.code ?? 'invalid_receipt'}`)
    const after = await db.from('companies').select('id,status,lifecycle_state_version,metadata').eq('id', companyId).single()
    must(!after.error && after.data?.id === companyId && ownedFixture(after.data.metadata) && after.data.status === 'active'
      && lifecycleVersion(after.data.lifecycle_state_version) === expectedVersion + 1, 'activation_readback_mismatch')
    return { companyId, status: after.data.status, stateVersion: expectedVersion + 1, domainEventId: receipt.domain_event_id }
  })

  await step('contract_offer_published', ['tenant_activated'], async () => {
    const created = await db.rpc('gridex_upsert_internal_contract_offer_v2', {
      p_company_id: ctx.companyId, p_offer_id: null, p_actor_user_id: actorUserId,
      p_payload: { name: `C1 spot ${suffix}`, slug: `c1-spot-${suffix}`, contract_type: 'spot', customer_type: 'private', lifecycle_status: 'active', status: 'active', channels: { internal: 'active', website: 'paused', api: 'paused' }, valid_from: `${PROOF_MONTH}-01`, vat_rate: 25, monthly_fee_sek: 29, invoice_fee_sek: 0, spot_markup_ore_per_kwh: 5, variable_fee_ore_per_kwh: 0, price_areas: 'SE3' },
      p_pricing_snapshot: { pricing_model: 'spot', spot_weight_percent: 100, spot_markup_ore_per_kwh: 5, monthly_fee_sek: 29, vat_rate: 25 },
    } as never)
    must(!created.error, `offer:${created.error?.message}`)
    const offer = (Array.isArray(created.data) ? created.data[0] : created.data) as { ok?: boolean; offer?: { id?: string } }
    must(offer?.ok === true && offer.offer?.id, `offer_not_confirmed:${JSON.stringify(created.data).slice(0, 400)}`)
    ctx.offerId = offer.offer.id
    return { offerId: ctx.offerId }
  })

  await step('test_customer_created', ['contract_offer_published'], async () => {
    const { createCustomerGraph } = await import('@/app/admin/customers/actions.part-2')
    const customer = await createCustomerGraph({
      actorUserId, companyId: String(ctx.companyId), customerType: 'private', intakeFlowType: null, firstName: 'Syntet', lastName: `C1${suffix}`,
      email: `c1-${suffix}@example.invalid`, phone: '0701740605' /* PTS-reserverat fiktivt nummer */, siteName: 'C1 anläggning', facilityId: null, meterPointId: null, siteType: 'consumption',
      contractOfferId: String(ctx.offerId), contractStartDate: `${PROOF_MONTH}-01`, contractStatus: 'pending_signature', street: 'Syntetgatan 1', postalCode: '11122', city: 'Teststad', country: 'SE',
      expectedStartDate: `${PROOF_MONTH}-01`, confirmedStartDate: `${PROOF_MONTH}-01`, startDateSource: 'manual_admin', customerConfirmationStatus: 'confirmed',
      invoiceEmail: `c1-invoice-${suffix}@example.invalid`, invoiceReference: 'GRIDEX-C1-PROOF', billingLevel: 'customer', consolidatedInvoice: false, billingAddressSameAsSite: true,
      duplicateResolution: 'create_separate_confirmed', duplicateOverrideReason: 'C1 staging proof synthetic customer', intakeCreateMode: 'create', optionalFeeLines: [],
    } as never)
    ctx.customerId = customer.id
    return { customerId: customer.id }
  })

  // Spot prices are platform-wide. Staging: only an already locked month is used (no shared writes).
  await step('spot_month_locked', ['tenant_activated'], async () => {
    const read = () => db.from('spot_price_monthly_summaries').select('status,price_area,billing_month').eq('price_area', 'SE3').eq('billing_month', PROOF_MONTH).maybeSingle()
    let summary = await read()
    if (summary.data?.status !== 'locked') {
      if (target !== 'local') throw new NotProvable(`Spotmånaden SE3 ${PROOF_MONTH} är inte låst på staging. Plattformsgemensamma priser importeras eller låses inte av scenariot.`)
      const { syntheticSpotProvider } = await import('@/scripts/helpers/native-spot-provider')
      const { importSpotPricesForMonth } = await import('@/lib/pricing/spot/spotPriceImporter')
      const { lockSpotSettlementMonth } = await import('@/lib/pricing/spot/settlementLocker')
      await importSpotPricesForMonth({ billingMonth: PROOF_MONTH, priceAreas: ['SE3'], fetchImpl: syntheticSpotProvider } as never)
      await lockSpotSettlementMonth({ priceArea: 'SE3', billingMonth: PROOF_MONTH, actorUserId, reason: 'C1 local synthetic settlement' })
      summary = await read()
    }
    must(summary.data?.status === 'locked', 'spot_month_not_locked')
    return summary.data
  })

  // ---- 28 synthetic E66 through the product Test Center import (no external transport) ----
  const sources: Array<{ day: number; edielMessageId: string; inboundEmailMessageId: string; sha256: string; meterValues: number }> = []
  await step('e66_import_all_days', ['test_customer_created'], async () => {
    const { importRawEdifactAndRunTestCenterChain } = await import('@/lib/ediel/testing/testCenterRawEdifactImport')
    const company = await db.from('companies').select('ediel_id').eq('id', String(ctx.companyId)).single()
    const receiver = String(company.data?.ediel_id || '')
    must(receiver, 'tenant_has_no_ediel_receiver_id')
    const point = gsrn(`${runId}:point`)
    ctx.meterPoint = point
    for (let day = 1; day <= PROOF_DAYS; day++) {
      const raw = e66Day({ day, sender: '91100', receiver, point })
      artifact(`e66/day-${pad(day)}.edi`, raw)
      const result = await importRawEdifactAndRunTestCenterChain({ actorUserId, companyId: String(ctx.companyId), customerId: String(ctx.customerId), billingMonth: PROOF_MONTH, rawEdifact: raw, filename: `c1-${pad(day)}.edi` })
      must(result.sourceSha256 === sha(raw), `day_${day}_source_hash`)
      sources.push({ day, edielMessageId: result.edielMessageId, inboundEmailMessageId: result.inboundEmailMessageId, sha256: result.sourceSha256, meterValues: result.runtime.meteringValueIds.length })
      ctx.underlayId = result.runtime.billingUnderlayId
      ctx.pricingRunId = result.runtime.pricingRunId
      ctx.meteringPointId = result.runtime.meteringPointId
      if (day === 14) ctx.olderInbound = await inboundSnapshot(sources.map(source => source.inboundEmailMessageId))
    }
    const intervals = sources.reduce((sum, source) => sum + source.meterValues, 0)
    must(sources.length === PROOF_DAYS && intervals === EXPECTED_INTERVALS, `intervals:${intervals}/${EXPECTED_INTERVALS}`)
    artifact('manifest.json', `${JSON.stringify({ run_id: runId, month: PROOF_MONTH, sources }, null, 2)}\n`)
    return { sources: sources.length, intervals, manifest_sha256: artifacts['manifest.json'] }
  })

  async function inboundSnapshot(ids: string[]) {
    const rows = await db.from('inbound_email_messages').select('*').in('id', ids).order('id')
    must(!rows.error, `inbound_read:${rows.error?.message}`)
    return sha(JSON.stringify(rows.data))
  }
  async function sourceRead() {
    const rows = await db.from('ediel_messages').select('id,raw_payload,company_id,customer_id,metering_point_id,message_code').in('id', sources.map(source => source.edielMessageId)).order('id')
    must(!rows.error && rows.data?.length === PROOF_DAYS, `sources_read:${rows.error?.message ?? rows.data?.length}`)
    return rows.data as Array<{ id: string; raw_payload: string; company_id: string; customer_id: string; metering_point_id: string; message_code: string }>
  }

  await step('source_reads_three_identical', ['e66_import_all_days'], async () => {
    const hashes = [] as string[]
    for (let read = 0; read < 3; read++) hashes.push(sha(JSON.stringify(await sourceRead())))
    must(new Set(hashes).size === 1, `source_reads_differ:${hashes.join(',')}`)
    return { reads: 3, sha256: hashes[0] }
  })

  await step('source_linkage_all', ['e66_import_all_days'], async () => {
    const rows = await sourceRead()
    for (const row of rows) must(row.company_id === ctx.companyId && row.customer_id === ctx.customerId && row.metering_point_id === ctx.meteringPointId && row.message_code === 'E66', `source_binding:${row.id}`)
    const values = await db.from('normalized_metering_values').select('id', { count: 'exact', head: true }).eq('company_id', String(ctx.companyId)).eq('metering_point_id', String(ctx.meteringPointId)).eq('revision_status', 'current')
    must(!values.error && values.count === EXPECTED_INTERVALS, `current_values:${values.error?.message ?? values.count}`)
    return { sources: rows.length, current_values: values.count }
  })

  await step('underlay_full_month', ['e66_import_all_days'], async () => {
    const underlay = await db.from('billing_underlays').select('id,status,total_kwh,company_id,customer_id,billing_month').eq('id', String(ctx.underlayId)).single()
    must(!underlay.error && ['ready_for_pricing', 'priced', 'locked'].includes(String(underlay.data?.status)), `underlay_state:${underlay.error?.message ?? underlay.data?.status}`)
    const expectedKwh = Array.from({ length: PROOF_DAYS }, (_, d) => Array.from({ length: INTERVALS_PER_DAY }, (_, s) => Number(quarterKwh(d + 1, s)))).flat().reduce((a, b) => a + b, 0)
    must(Math.abs(Number(underlay.data.total_kwh) - expectedKwh) < 1e-6, `underlay_kwh:${underlay.data.total_kwh}/${expectedKwh}`)
    return { underlayId: ctx.underlayId, status: underlay.data.status, total_kwh: underlay.data.total_kwh, oracle_kwh: Number(expectedKwh.toFixed(3)) }
  })

  await step('underlay_recall_no_duplicate', ['underlay_full_month'], async () => {
    // Plain re-call idempotency only. This is NOT an unknown outcome: MAIN03.05 is NOT_PROVABLE (see findings).
    const before = await db.from('billing_underlays').select('id').eq('company_id', String(ctx.companyId)).eq('billing_month', PROOF_MONTH)
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const retried = await generateBillingUnderlaysForMonth({ companyId: String(ctx.companyId), billingMonth: PROOF_MONTH, createdBy: actorUserId, customerId: String(ctx.customerId), meteringPointId: String(ctx.meteringPointId) } as never)
    const after = await db.from('billing_underlays').select('id').eq('company_id', String(ctx.companyId)).eq('billing_month', PROOF_MONTH)
    must(before.data?.length === after.data?.length, `underlay_duplicated:${before.data?.length}->${after.data?.length}`)
    return { before: before.data?.length, after: after.data?.length, retried_results: (retried as { results?: unknown[] }).results?.length ?? null }
  })

  await step('pricing_locked_totals', ['underlay_full_month', 'spot_month_locked'], async () => {
    const { lockPricingPreview } = await import('@/lib/pricing/engine')
    await lockPricingPreview({ companyId: String(ctx.companyId), pricingRunId: String(ctx.pricingRunId), actorUserId } as never)
    const run = await db.from('pricing_runs').select('id,status,total_ex_vat,vat_amount,total_inc_vat').eq('id', String(ctx.pricingRunId)).single()
    const lines = await db.from('pricing_preview_lines').select('amount_ex_vat,vat_amount,amount_inc_vat').eq('pricing_run_id', String(ctx.pricingRunId))
    must(!run.error && !lines.error && (lines.data?.length ?? 0) > 0, `pricing_read:${run.error?.message ?? lines.error?.message}`)
    const cents = (v: unknown) => Math.round(Number(v) * 100)
    const net = lines.data!.reduce((s, l) => s + cents(l.amount_ex_vat), 0), vat = lines.data!.reduce((s, l) => s + cents(l.vat_amount), 0)
    must(net === cents(run.data.total_ex_vat) && vat === cents(run.data.vat_amount) && net + vat === cents(run.data.total_inc_vat), 'pricing_totals_mismatch')
    ctx.lockedTotals = run.data
    return run.data
  })

  await step('prepare_from_underlay', ['pricing_locked_totals'], async () => {
    const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
    const result = await prepareInvoiceDraftsForReview({ companyId: String(ctx.companyId), billingMonth: PROOF_MONTH, environment: 'test', actorUserId, customerId: String(ctx.customerId), billingUnderlayId: String(ctx.underlayId) })
    must(result.failed === 0 && result.created + result.alreadyPrepared === 1, `prepare:${JSON.stringify(result).slice(0, 400)}`)
    const items = await db.from('invoice_export_items').select('id,status,amount_ex_vat,vat_amount,amount_inc_vat,metadata,billing_underlay_id,pricing_run_id,customer_id').eq('company_id', String(ctx.companyId))
    must(!items.error && items.data?.length === 1, `items:${items.data?.length}`)
    // Exact underlay: the single draft is bound to this run's underlay, locked pricing run and customer.
    must(items.data[0].billing_underlay_id === ctx.underlayId && items.data[0].pricing_run_id === ctx.pricingRunId && items.data[0].customer_id === ctx.customerId, `item_binding:${JSON.stringify(items.data[0]).slice(0, 300)}`)
    ctx.itemId = items.data[0].id
    return { created: result.created, alreadyPrepared: result.alreadyPrepared, itemId: ctx.itemId }
  })

  await step('prepare_repeat', ['prepare_from_underlay'], async () => {
    const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
    const replay = await prepareInvoiceDraftsForReview({ companyId: String(ctx.companyId), billingMonth: PROOF_MONTH, environment: 'test', actorUserId, customerId: String(ctx.customerId), billingUnderlayId: String(ctx.underlayId) })
    const items = await db.from('invoice_export_items').select('id').eq('company_id', String(ctx.companyId))
    must(replay.created === 0 && items.data?.length === 1 && items.data[0].id === ctx.itemId, `prepare_repeat:${JSON.stringify(replay).slice(0, 300)}`)
    return { created: replay.created, alreadyPrepared: replay.alreadyPrepared, items: items.data.length }
  })

  await step('draft_matches_locked_run', ['prepare_repeat'], async () => {
    const item = await db.from('invoice_export_items').select('amount_ex_vat,vat_amount,amount_inc_vat').eq('id', String(ctx.itemId)).single()
    const totals = ctx.lockedTotals as { total_ex_vat: string; vat_amount: string; total_inc_vat: string }
    const cents = (v: unknown) => Math.round(Number(v) * 100)
    must(cents(item.data?.amount_ex_vat) === cents(totals.total_ex_vat) && cents(item.data?.vat_amount) === cents(totals.vat_amount) && cents(item.data?.amount_inc_vat) === cents(totals.total_inc_vat), `draft_vs_locked:${JSON.stringify(item.data)}`)
    artifact('draft-vs-locked-run.json', `${JSON.stringify({ locked_pricing_run: ctx.pricingRunId, totals, draft: item.data }, null, 2)}\n`)
    return { draft: item.data, locked: totals }
  })

  await step('approve_after_receipt', ['draft_matches_locked_run'], async () => {
    const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
    const { approveAndSendReadyInvoicesForMonth } = await import('@/lib/billing/invoiceApprovedDispatch')
    const selection = await readInvoiceApprovalSelection({ companyId: String(ctx.companyId), billingMonth: PROOF_MONTH, provider: 'nordfin', environment: 'test' } as never)
    const result = await approveAndSendReadyInvoicesForMonth({ companyId: String(ctx.companyId), billingMonth: PROOF_MONTH, actorUserId, reviewedSelectionSha256: selection.sha256 } as never)
    must((result as { approveOnly?: unknown }).approveOnly === true, `approve_not_approve_only:${JSON.stringify(result).slice(0, 400)}`)
    must((result as { approved?: number }).approved === 1, `approve:${JSON.stringify(result).slice(0, 400)}`)
    const invoice = await db.from('customer_invoices').select('id,status,invoice_number,calculation_snapshot_sha256').eq('invoice_export_item_id', String(ctx.itemId)).single()
    ctx.invoice = invoice.data
    return { selection_sha256: selection.sha256, invoice: invoice.data }
  })

  await step('approve_repeat', ['approve_after_receipt'], async () => {
    const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
    const { approveAndSendReadyInvoicesForMonth } = await import('@/lib/billing/invoiceApprovedDispatch')
    const selection = await readInvoiceApprovalSelection({ companyId: String(ctx.companyId), billingMonth: PROOF_MONTH, provider: 'nordfin', environment: 'test' } as never)
    const repeat = await approveAndSendReadyInvoicesForMonth({ companyId: String(ctx.companyId), billingMonth: PROOF_MONTH, actorUserId, reviewedSelectionSha256: selection.sha256 } as never)
    must((repeat as { approveOnly?: unknown }).approveOnly === true, `approve_repeat_not_approve_only:${JSON.stringify(repeat).slice(0, 400)}`)
    const invoice = await db.from('customer_invoices').select('id,status,invoice_number,calculation_snapshot_sha256').eq('invoice_export_item_id', String(ctx.itemId)).single()
    must(JSON.stringify(invoice.data) === JSON.stringify(ctx.invoice), `approve_repeat_changed:${JSON.stringify(invoice.data)}`)
    const all = await db.from('customer_invoices').select('id', { count: 'exact', head: true }).eq('company_id', String(ctx.companyId))
    must(!all.error && all.count === 1, `approve_repeat_new_invoice:${all.error?.message ?? all.count}`)
    return { unchanged: true, invoice: invoice.data }
  })

  await step('file_from_snapshot', ['approve_repeat'], async () => {
    const { previewInvoiceFileSelection, createInvoiceFile } = await import('@/lib/billing/invoiceFileExport')
    const selection = await previewInvoiceFileSelection({ companyId: String(ctx.companyId), billingMonth: PROOF_MONTH, provider: 'nordfin', environment: 'test' } as never)
    const intent = { companyId: String(ctx.companyId), billingMonth: PROOF_MONTH, actorUserId, exportIntentId: randomUUID(), exportIntentScope: { provider: 'nordfin' as const, environment: 'test' as const, selection } }
    const receipt = await createInvoiceFile(intent as never)
    const replay = await createInvoiceFile(intent as never)
    must(replay.fileId === receipt.fileId && replay.sha256 === receipt.sha256, 'file_replay_changed')
    // The file is built from the approved snapshot: exactly one row, bound to the approved item and its invoice number.
    const { loadInvoiceFile } = await import('@/lib/billing/invoiceFileExport')
    const file = await loadInvoiceFile(String(ctx.companyId), receipt.fileId)
    const approved = ctx.invoice as { invoice_number: string; status: string }
    must(file && file.rows_sha256 === receipt.sha256 && file.rows.length === 1 && file.row_count === 1, `file_rows:${file?.rows?.length}`)
    must(file.rows[0].invoice_export_item_id === ctx.itemId && file.rows[0].invoice_number === approved.invoice_number && approved.invoice_number, `file_row_binding:${JSON.stringify(file.rows[0]).slice(0, 300)}`)
    ctx.fileId = receipt.fileId
    return { fileId: receipt.fileId, rows: receipt.rowCount, rows_sha256: receipt.sha256, replayed: replay.replayed }
  })

  await step('file_render_twice_identical', ['file_from_snapshot'], async () => {
    const { loadInvoiceFile } = await import('@/lib/billing/invoiceFileExport')
    const { loadInvoiceFileArtifact } = await import('@/lib/billing/invoiceFileArtifactRead')
    const bodies: string[] = []
    for (let read = 0; read < 2; read++) {
      const file = await loadInvoiceFile(String(ctx.companyId), String(ctx.fileId))
      must(file, 'file_unreadable')
      const stored = await loadInvoiceFileArtifact(String(ctx.companyId), file as never, 'nordfin_xml')
      must(stored, 'archived_xml_missing')
      bodies.push(JSON.stringify(stored))
    }
    must(bodies[0] === bodies[1], 'archived_xml_differs')
    const xmlSha = artifact('invoice-file.archive.json', bodies[0])
    return { identical: true, sha256: xmlSha }
  })

  // Deployed-app HTTP GETs. Only with GRIDEX_C1_APP_BASE_URL (a staging deployment bound to the same project).
  await step('http_get_anonymous_refused', ['file_from_snapshot'], async () => {
    if (!appBaseUrl) throw new NotProvable('GRIDEX_C1_APP_BASE_URL saknas: ingen staging-deployment att göra HTTP GET mot.')
    const response = await fetch(`${appBaseUrl}/admin/billing/invoice-files/${ctx.fileId}?format=nordfin_xml`, { redirect: 'manual' })
    const body = await response.text()
    must(response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400 && /login|auth/i.test(response.headers.get('location') ?? '')), `anonymous_status:${response.status}`)
    must(!body.includes('<InvoiceNumber>'), 'anonymous_body_contains_invoice')
    return { status: response.status, location: response.headers.get('location') }
  })
  await step('http_get_authenticated_twice', ['file_render_twice_identical'], async () => {
    throw new NotProvable('Ingen inloggad medlem i den nya testtenanten finns i den driftsatta appen; GRIDEX_E2E_BROWSER_* tillhör en annan tenant. Skapande av lösenordsinloggning för en ny personal-användare ingår inte i scenariot.')
  })
  await step('http_get_missing_and_malformed_id', ['file_from_snapshot'], async () => {
    throw new NotProvable('Kontrollerat 404 för saknat/felaktigt fil-ID kräver samma inloggade tenantmedlem som http_get_authenticated_twice.')
  })

  // ---- Ediel acknowledgements: observe the native queue, never send ----
  const ackRows = async () => {
    const rows = await db.from('ediel_messages').select('id,message_family,message_code,status,related_message_id').eq('company_id', String(ctx.companyId)).eq('direction', 'outbound').in('message_family', ['APERAK', 'CONTRL']).order('id')
    must(!rows.error, `ack_read:${rows.error?.message}`)
    return rows.data as Array<Record<string, unknown>>
  }
  await step('ack_queue_observed', ['e66_import_all_days'], async () => {
    const rows = await ackRows()
    const aperak = rows.filter(row => row.message_family === 'APERAK')
    ctx.ackSnapshot = sha(JSON.stringify(rows))
    must(aperak.length === PROOF_DAYS, `aperak_count:${aperak.length}`)
    return { aperak: aperak.length, contrl: rows.length - aperak.length, statuses: [...new Set(rows.map(row => row.status))] }
  })
  await step('ack_queue_repeat_unchanged', ['ack_queue_observed', 'file_from_snapshot'], async () => {
    const rows = await ackRows()
    must(sha(JSON.stringify(rows)) === ctx.ackSnapshot, 'ack_queue_changed_after_later_steps')
    return { unchanged: true }
  })

  await step('older_inbound_unchanged', ['e66_import_all_days'], async () => {
    const now = await inboundSnapshot(sources.slice(0, 14).map(source => source.inboundEmailMessageId))
    must(now === ctx.olderInbound, 'older_inbound_rows_changed')
    return { rows: 14, sha256: now }
  })

  await step('custody_frozen_refs', ['approve_after_receipt'], async () => {
    const refs = await db.from('pricing_preview_lines').select('metadata').eq('pricing_run_id', String(ctx.pricingRunId))
    const text = JSON.stringify(refs.data ?? [])
    const missing = sources.filter(source => !text.includes(source.edielMessageId))
    const readable = await sourceRead()
    must(readable.every(row => sha(row.raw_payload) === sources.find(source => source.edielMessageId === row.id)?.sha256), 'source_bytes_changed')
    must(missing.length === 0, `sources_not_in_frozen_refs:${missing.length}`)
    return { sources: sources.length, readable: readable.length }
  })
  await step('custody_original_bytes', ['e66_import_all_days'], async () => {
    const readable = await sourceRead()
    must(readable.every(row => sha(row.raw_payload) === sources.find(source => source.edielMessageId === row.id)?.sha256), 'original_bytes_changed')
    return { preserved: readable.length }
  })
  await step('custody_locked_delete_refused', ['approve_after_receipt'], async () => {
    const victim = sources[0].edielMessageId
    const attempt = await db.from('ediel_messages').delete().eq('id', victim).select('id')
    const still = await db.from('ediel_messages').select('id').eq('id', victim)
    must(still.data?.length === 1, 'locked_source_deleted')
    const deletedRows = attempt.data?.length ?? 0
    must(attempt.error, `locked_source_delete_not_refused:${deletedRows}`)
    return { refused: true, code: attempt.error.code ?? null, deleted_rows: deletedRows }
  })

  ctx.refusedOutbound = refusedOutbound
  expect(steps.length).toBeGreaterThan(0)
}, 3_600_000)
