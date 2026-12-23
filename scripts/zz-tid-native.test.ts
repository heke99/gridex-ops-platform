// masterplan: none (billing chain native proofs)
// Scenario/finding IDs proved here: OPS-1811C-08 / TERM02.08 (rounding decision through SQL + export),
// BILLNEG01.01 / OPS-1811C-09 (concurrent prepare), OPS-1711-82 (approval atomic over item+mirror), OPS-1811-29 (approval event+outbox), BILLNEG01.02 / OPS-1811-21 (concurrent approve, two sessions),
// BILLNEG01.03 (file replay keeps frozen rows/bytes).
// r443: PROV.A26 (corrected E66 quantity into the approved invoice file; another company is refused at every step).
//
// Everything runs against the owned offline native stack (scripts/native-stack): real Z03/Z04 supply
// activation, real UTILTS E66 ingestion, real spot import (synthetic provider responses via fetchImpl,
// no external traffic), generateBillingUnderlaysForMonth -> calculatePricingPreviewForUnderlay(persist)
// -> lockPricingPreview -> prepareInvoiceDraftsForReview -> approveAndSendReadyInvoicesForMonth ->
// createInvoiceFile (Nordfin). No invoice row is seeded by SQL.
import { randomUUID } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { activatedSupply, receiveHourlyE66, ingest, must, type Ground } from '@/scripts/helpers/invoice-chain-native-fixture'
import { nativeSql as sql, literal } from '@/scripts/helpers/billing-normal-switch-native-fixture'
import { createCustomerRecordRetentionNativeUser as nativeUser } from '@/scripts/helpers/ediel-customer-record-retention-native-fixture'
import { syntheticSpotProvider } from '@/scripts/helpers/native-spot-provider'
import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'
import { lockSpotSettlementMonth } from '@/lib/pricing/spot/settlementLocker'
import { selectTenantInvoiceProvider, saveNordfinClientId, setTenantInvoiceDispatchEnabled, listInvoiceProviderCatalog } from '@/lib/billing/providers/registry'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { calculatePricingPreviewForUnderlay, lockPricingPreview } from '@/lib/pricing/engine'
import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'
import { seedCompanyBillingSettingsNative } from '@/scripts/helpers/billing-settings-native'
import { approveAndSendReadyInvoicesForMonth as approveMonth } from '@/lib/billing/invoiceApprovedDispatch'
import { readInvoiceApprovalSelection } from '@/lib/billing/invoiceApprovalSelection'
import { previewInvoiceFileSelection, createInvoiceFile } from '@/lib/billing/invoiceFileExport'
import { GET as downloadInvoiceFile } from '@/app/admin/billing/invoice-files/[id]/route'
import { invoiceDecimal, invoiceMinorUnits } from '@/lib/pricing/exactInvoiceDecimal'

// PROV.A26: the invoice file route runs with a real signed-in session; only the request's cookie store is supplied here.
const session = vi.hoisted(() => ({ client: null as SupabaseClient | null, companyId: '' }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => { if (!session.client) throw new Error('native_session_required'); return session.client } }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => session.companyId ? { value: session.companyId } : undefined, getAll: () => [] }) }))

const T = vi.hoisted(() => {
  const real = globalThis.fetch, calls: Array<{ u: string; ms: number; s: number }> = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input instanceof Request ? input.url : input).replace(/^https?:..[^/]+/, '').replace(/\?.*/, ''), t = performance.now()
    const r = await real(input, init); calls.push({ u, ms: Math.round(performance.now() - t), s: r.status }); return r
  }) as typeof fetch
  return { calls, out: [] as string[] }
})
const admin = (q: string) => execFileSync('psql', ['postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'], { input: q, encoding: 'utf8', timeout: 60000, maxBuffer: 20_000_000 }).trim()
let t0 = performance.now()
function stage(name: string) {
  const ms = Math.round(performance.now() - t0)
  const agg = new Map<string, [number, number, number]>()
  for (const c of T.calls) { const a = agg.get(c.u) ?? [0, 0, 0]; a[0]++; a[1] += c.ms; a[2] = Math.max(a[2], c.ms); agg.set(c.u, a) }
  const top = [...agg].sort((a, b) => b[1][1] - a[1][1]).slice(0, 7).map(([u, a]) => `${u.replace('/rest/v1/', '')} n${a[0]} sum${a[1]} max${a[2]}`).join('; ')
  admin('SELECT pg_sleep(1.2)')
  const fns = admin("SELECT string_agg(f,'; ') FROM (SELECT funcname||' n'||calls||' tot'||round(total_time)||' self'||round(self_time) f FROM pg_stat_user_functions ORDER BY self_time DESC LIMIT 12) x")
  const st = admin("SELECT string_agg(f,' ;; ') FROM (SELECT 'n'||calls||' tot'||round(total_exec_time)||' max'||round(max_exec_time)||' rows'||rows||' '||left(regexp_replace(query,'\\s+',' ','g'),170) f FROM extensions.pg_stat_statements WHERE query !~ 'pg_stat|pg_sleep' ORDER BY total_exec_time DESC LIMIT 8) x")
  T.out.push(`[${name}] ${ms}ms CALLS ${top}`, `[${name}] FN ${fns}`, `[${name}] SQL ${st}`)
  reset()
}
function reset() { T.calls.length = 0; admin('SELECT pg_stat_reset(); SELECT extensions.pg_stat_statements_reset()'); t0 = performance.now() }

const MONTH = '2026-10'
const START = '2026-10-28'

/** The fixture's default hourly series (0,20 + 0,01 x hour kWh) with local 28 October 00 h at `first` kWh. */
const day28 = (first: string) => (hour: number) => hour === 0 ? first : String((200 + hour * 10) / 1000)
const ORIGINAL_28 = day28('12')

type Chain = { f: Ground; underlayId: string; pricingRunId: string; approvers: [string, string] }
type Item = { id: string; status: string; amount_ex_vat: string; vat_amount: string; amount_inc_vat: string; metadata: Record<string, unknown> }

async function buildPricedChain(beforePricing?: (f: Ground) => Promise<void>): Promise<Chain> {
  const { f } = await activatedSupply(START)
  for (const day of [28, 29, 30, 31]) {
    // BILLNEG01.04 original: local 28 October 00 h carries 12 kWh (corrected later to 18 kWh).
    const result = await ingest(f, await receiveHourlyE66(f, 2026, 10, day, day === 28 ? ORIGINAL_28 : undefined))
    must(result.error === null && result.returned === 24, `ingest_${day}:${JSON.stringify(result)}`)
  }
  await beforePricing?.(f)
  // Spot months are platform-wide: import and lock once (identical synthetic prices in every native suite).
  const locked = sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM public.spot_price_monthly_summaries WHERE price_area='SE3' AND billing_month='${MONTH}' AND status='locked'))`)
  if (!locked) {
    const spot = await importSpotPricesForMonth({ billingMonth: MONTH, priceAreas: ['SE3'], fetchImpl: syntheticSpotProvider })
    must(spot.result.SE3?.status !== 'incomplete', `spot_month_incomplete:${JSON.stringify(spot)}`)
    await lockSpotSettlementMonth({ priceArea: 'SE3', billingMonth: MONTH, actorUserId: f.actorUserId, reason: 'synthetic native settlement' })
  }
  await selectTenantInvoiceProvider({ companyId: f.companyId, provider: 'nordfin', environment: 'test', actorUserId: f.actorUserId })
  await saveNordfinClientId({ companyId: f.companyId, environment: 'test', clientId: '48', actorUserId: f.actorUserId })
  await setTenantInvoiceDispatchEnabled({ companyId: f.companyId, enabled: true, actorUserId: f.actorUserId })
  // Owner payment terms and invoice profile through the OPS writer; preparation refuses a company without them.
  await seedCompanyBillingSettingsNative(f.companyId)
  const generated = await generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: MONTH, createdBy: f.actorUserId })
  must(generated.underlays === 1 && generated.readyForPricing === 1, `underlay:${JSON.stringify(generated)}`)
  const underlayId = String(generated.results[0].underlayId)
  const priced = await calculatePricingPreviewForUnderlay({ companyId: f.companyId, billingUnderlayId: underlayId, persist: true })
  must(priced.pricingRunId && priced.errors.length === 0, `pricing:${JSON.stringify(priced.errors)}`)
  await lockPricingPreview({ companyId: f.companyId, pricingRunId: priced.pricingRunId, actorUserId: f.actorUserId })
  // Contract invoice channel: a confirmed invoice e-mail, so the approved draft freezes a deliverable channel (Nordfin file row).
  sql(`UPDATE public.customer_contracts SET invoice_recipient='Synthetic Own Customer',invoice_email='invoice-'||customer_id||'@example.invalid' WHERE company_id=${literal(f.companyId)} AND id=${literal(f.contractId)}; SELECT to_jsonb(true)`)
  const first = await nativeUser(f.companyId, ['billing_underlay.export', 'billing_underlay.read'])
  const second = await nativeUser(f.companyId, ['billing_underlay.export', 'billing_underlay.read'])
  return { f, underlayId, pricingRunId: priced.pricingRunId, approvers: [first.id, second.id] }
}

const items = (companyId: string) => sql<Item[]>(`SELECT coalesce(json_agg(json_build_object('id',id,'status',status,'amount_ex_vat',amount_ex_vat::text,'vat_amount',vat_amount::text,'amount_inc_vat',amount_inc_vat::text,'metadata',metadata) ORDER BY id),'[]') FROM public.invoice_export_items WHERE company_id=${literal(companyId)}`)
const invoices = (companyId: string) => sql<Array<Record<string, unknown>>>(`SELECT coalesce(json_agg(json_build_object('id',id,'status',status,'invoice_number',invoice_number,'amount_ex_vat',amount_ex_vat::text,'vat_amount',vat_amount::text,'amount_inc_vat',amount_inc_vat::text,'approval',metadata->'approval') ORDER BY id),'[]') FROM public.customer_invoices WHERE company_id=${literal(companyId)} AND invoice_export_item_id IS NOT NULL`)
const approvalEvents = (companyId: string) => sql<Array<{ actor: string; aggregate: string }>>(`SELECT coalesce(json_agg(json_build_object('actor',actor_user_id,'aggregate',aggregate_id) ORDER BY id),'[]') FROM public.domain_events WHERE company_id=${literal(companyId)} AND event_type='invoice.approved'`)
/** The product approval command with the selection hash the reviewer saw (OPS-1811-08). */
async function reviewedSelection(companyId: string) {
  return (await readInvoiceApprovalSelection({ companyId, billingMonth: MONTH, provider: 'nordfin', environment: 'test' })).sha256
}
async function approveAndSendReadyInvoicesForMonth(input: { companyId: string; billingMonth: string; actorUserId: string; reviewedSelectionSha256?: string }) {
  return approveMonth({ ...input, reviewedSelectionSha256: input.reviewedSelectionSha256 ?? await reviewedSelection(input.companyId) })
}
const minor = (value: string | number) => invoiceMinorUnits(invoiceDecimal(String(value)))


/** Holds the company row in a separate psql session until both product calls are observed waiting on it. */
async function withHeldCompanyRow<T>(companyId: string, expectedWaiters: number, run: () => Promise<T>): Promise<{ value: T; observedWaiters: number }> {
  const child = spawn('psql', ['postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'pipe'] })
  child.stderr.resume()
  const closed = new Promise<number | null>(resolve => child.once('close', resolve))
  const pid = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('lock_controller_not_ready')), 5000)
    child.stdout.on('data', (data: Buffer) => { const value = Number(String(data).trim().split('\n').at(-1)); if (Number.isSafeInteger(value) && value > 0) { clearTimeout(timer); resolve(value) } })
    child.stdin.write(`BEGIN; SET LOCAL idle_in_transaction_session_timeout='20s'; SELECT pg_backend_pid() FROM public.companies WHERE id=${literal(companyId)} FOR UPDATE;\n`)
  })
  const pending = run()
  void pending.catch(() => undefined)
  let observedWaiters = 0
  try {
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      // Sessions whose blocking chain (direct or through another waiter) ends at the controller.
      observedWaiters = sql<number>(`WITH RECURSIVE chain(root,blocker,path) AS (
          SELECT pid,b,ARRAY[pid] FROM pg_stat_activity CROSS JOIN LATERAL unnest(pg_blocking_pids(pid)) b WHERE pid<>${pid}
          UNION ALL SELECT c.root,n,c.path||c.blocker FROM chain c CROSS JOIN LATERAL unnest(pg_blocking_pids(c.blocker)) n WHERE NOT c.blocker=ANY(c.path))
        SELECT to_jsonb(count(DISTINCT root)) FROM chain WHERE blocker=${pid}`)
      if (observedWaiters >= expectedWaiters) break
      await new Promise(resolve => setTimeout(resolve, 25))
    }
  } finally {
    child.stdin.end('ROLLBACK;\n')
    await closed
  }
  return { value: await pending, observedWaiters }
}

let chain: Chain
beforeAll(async () => { chain = await buildPricedChain() }, 900_000)

describe.sequential('invoice chain on the owned native stack', () => {
  it('OPS-1811C-08 / TERM02.08: the SQL group VAT projection gives the owner case 100,04 + 25,01 = 125,05 (row VAT 25,01 / 0,00)', () => {
    // Row nets are rounded once (half away from zero) before the group: 100,015 -> 100,02 and 0,015 -> 0,02.
    expect([minor('100.015'), minor('0.015'), minor('-0.005')]).toEqual([BigInt(10002), BigInt(2), BigInt(-1)])
    const underlay = randomUUID(), run = randomUUID()
    const projection = sql<{ netMinor: number; vatMinor: number; grossMinor: number; lines: Array<{ netMinor: number; vatMinor: number; grossMinor: number }> }>(
      `SELECT gridex_invoice_groups.project_invoice_group_vat_v1(${literal(JSON.stringify([
        { underlayId: underlay, pricingRunId: run, lineId: randomUUID(), ordinal: 1, netMinor: 10002, vatRate: 0.25 },
        { underlayId: underlay, pricingRunId: run, lineId: randomUUID(), ordinal: 2, netMinor: 2, vatRate: 0.25 },
      ]))}::jsonb)`)
    expect([projection.netMinor, projection.vatMinor, projection.grossMinor]).toEqual([10004, 2501, 12505])
    expect(projection.lines.map(line => [line.netMinor, line.vatMinor, line.grossMinor])).toEqual([[10002, 2501, 12503], [2, 0, 2]])
    // SQL numeric round() is half away from zero in both directions, like the TS decimal module.
    expect(sql<number[]>(`SELECT jsonb_build_array(round(100.015,2),round(-0.005,2),round(0.005,2))`)).toEqual([100.02, -0.01, 0.01])
  })

  it('OPS-1811C-08: the persisted pricing run, its lines and the SQL money basis agree under one rounding rule', () => {
    const { f, underlayId, pricingRunId } = chain
    const run = sql<{ ex: string; vat: string; inc: string; policy: string }>(`SELECT json_build_object('ex',total_ex_vat::text,'vat',vat_amount::text,'inc',total_inc_vat::text,'policy',metadata->>'rounding_policy') FROM public.pricing_runs WHERE id=${literal(pricingRunId)}`)
    expect(run.policy).toBe('invoice_decimal_v1')
    const lines = sql<Array<{ id: string; ex: string; vat: string; inc: string; rate: string }>>(`SELECT coalesce(json_agg(json_build_object('id',id,'ex',amount_ex_vat::text,'vat',vat_amount::text,'inc',amount_inc_vat::text,'rate',vat_rate::text) ORDER BY sort_order,id),'[]') FROM public.pricing_preview_lines WHERE pricing_run_id=${literal(pricingRunId)}`)
    expect(lines.length).toBeGreaterThan(1)
    // Independent oracle: group VAT = round(rate * sum(row nets)), rows = increments of the rounded running total.
    const net = lines.reduce((sum, line) => sum + minor(line.ex), BigInt(0))
    const vat = lines.reduce((sum, line) => sum + minor(line.vat), BigInt(0))
    expect(net).toBe(minor(run.ex))
    expect(vat).toBe(minor(run.vat))
    expect(net + vat).toBe(minor(run.inc))
    for (const line of lines) expect(minor(line.ex) + minor(line.vat)).toBe(minor(line.inc))
    // The SQL money basis recomputes the stored lines with project_invoice_group_vat_v1 and must match the run.
    const basis = sql<{ netMinor: number; vatMinor: number; grossMinor: number }>(`SELECT gridex_locked_pricing_evidence.verify_money_receipt_v1(${literal(f.companyId)},${literal(underlayId)},${literal(pricingRunId)},true)`)
    expect([BigInt(basis.netMinor), BigInt(basis.vatMinor), BigInt(basis.grossMinor)]).toEqual([net, vat, net + vat])
  })

  it('BILLNEG01.01: two concurrent prepares give exactly one draft and no false "missing draft" outcome', async () => {
    const { f } = chain
    const prepare = () => prepareInvoiceDraftsForReview({ companyId: f.companyId, billingMonth: MONTH, environment: 'test', provider: 'nordfin', actorUserId: f.actorUserId })
    const { value: results, observedWaiters } = await withHeldCompanyRow(f.companyId, 2, () => Promise.all([prepare(), prepare()]))
    // Both preparations were inside the database at the same time, waiting (directly or behind each other) on the held row.
    expect(observedWaiters).toBe(2)
    expect(results.flatMap(result => result.errors)).toEqual([])
    expect(results.map(result => result.created).sort()).toEqual([0, 1])
    expect(results.reduce((sum, result) => sum + result.created + result.alreadyPrepared, 0)).toBe(2)
    expect(items(f.companyId)).toHaveLength(1)
    expect(invoices(f.companyId)).toHaveLength(1)
    // Sequential replay finds the same draft.
    const replay = await prepare()
    expect([replay.created, replay.alreadyPrepared, replay.errors.length]).toEqual([0, 1, 0])
    expect(items(f.companyId)).toHaveLength(1)
  })

  it('OPS-1711-82: a failing mirror write rolls back the export-item approval and its event; the retry then approves both', async () => {
    const { f, approvers } = chain
    const [invoice] = invoices(f.companyId)
    const marker = `ops171182_${randomUUID().replaceAll('-', '')}`
    sql(`CREATE SCHEMA ${marker}; CREATE FUNCTION ${marker}.reject() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN RAISE EXCEPTION 'ops171182_mirror_probe' USING ERRCODE='P0T82'; END$$;
      CREATE TRIGGER ${marker} AFTER UPDATE OF metadata ON public.customer_invoices FOR EACH ROW WHEN (OLD.id=${literal(invoice.id)}::uuid) EXECUTE FUNCTION ${marker}.reject();
      SELECT to_jsonb(true)`)
    try {
      const failed = await approveAndSendReadyInvoicesForMonth({ companyId: f.companyId, billingMonth: MONTH, actorUserId: approvers[0] })
      expect([failed.approved, failed.failed]).toEqual([0, 1])
    } finally {
      sql(`DROP TRIGGER ${marker} ON public.customer_invoices; DROP FUNCTION ${marker}.reject(); DROP SCHEMA ${marker}; SELECT to_jsonb(true)`)
    }
    // Item and mirror are still both pending: no half-approved state that a month retry would skip.
    expect((items(f.companyId)[0].metadata.approval as Record<string, unknown>).status).toBe('pending_review')
    expect((invoices(f.companyId)[0].approval as Record<string, unknown>).status).toBe('pending_review')
    expect(approvalEvents(f.companyId)).toEqual([])
  })

  it('BILLNEG01.02 / OPS-1811-21: two concurrent approvals by different actors store one approver everywhere and emit one event', async () => {
    const { f, approvers } = chain
    // An actor without billing_underlay.export in this company is refused and writes nothing.
    const refused = await approveAndSendReadyInvoicesForMonth({ companyId: f.companyId, billingMonth: MONTH, actorUserId: f.actorUserId })
    expect([refused.approved, refused.failed]).toEqual([0, 1])
    expect(approvalEvents(f.companyId)).toEqual([])
    expect((items(f.companyId)[0].metadata.approval as Record<string, unknown>).status).toBe('pending_review')
    // Contention: while another session holds the company row, both approvals are refused as busy (55P03,
    // retryable) and nothing is written.
    // Both reviewers saw the same approval page (same reviewed selection hash).
    const page = await reviewedSelection(f.companyId)
    const { value: busy, observedWaiters } = await withHeldCompanyRow(f.companyId, 99, () => Promise.all(approvers.map(actorUserId =>
      approveAndSendReadyInvoicesForMonth({ companyId: f.companyId, billingMonth: MONTH, actorUserId, reviewedSelectionSha256: page }))))
    expect(observedWaiters).toBe(0)
    expect(busy.map(result => [result.approved, result.approvalBusy, result.failed])).toEqual([[0, 1, 0], [0, 1, 0]])
    expect(approvalEvents(f.companyId)).toEqual([])
    expect((items(f.companyId)[0].metadata.approval as Record<string, unknown>).status).toBe('pending_review')
    // Race without the external hold: exactly one approves; the other replays or is told to retry.
    const [first, second] = await Promise.all(approvers.map(actorUserId =>
      approveAndSendReadyInvoicesForMonth({ companyId: f.companyId, billingMonth: MONTH, actorUserId, reviewedSelectionSha256: page })))
    expect([...first.errors, ...second.errors]).toEqual([])
    expect(first.approved + second.approved).toBe(1)
    const [item] = items(f.companyId)
    const [invoice] = invoices(f.companyId)
    const approval = item.metadata.approval as Record<string, unknown>
    expect(approval.status).toBe('approved')
    expect(invoice.approval).toEqual(approval)
    const winner = first.approved === 1 ? approvers[0] : approvers[1]
    expect(approval.approved_by).toBe(winner)
    expect(approvalEvents(f.companyId)).toEqual([{ actor: winner, aggregate: item.id }])
    // OPS-1811-29 (approval path): the event and its outbox job are committed together.
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.event_outbox o JOIN public.domain_events e ON e.id=o.domain_event_id WHERE e.company_id=${literal(f.companyId)} AND e.event_type='invoice.approved' AND o.status='queued'`)).toBe(1)
    // Sequential retry by the other approver: nothing new.
    const again = await approveAndSendReadyInvoicesForMonth({ companyId: f.companyId, billingMonth: MONTH, actorUserId: approvers.find(actor => actor !== winner)! })
    expect([again.approved, again.failed]).toEqual([0, 0])
    expect(approvalEvents(f.companyId)).toHaveLength(1)
    expect(items(f.companyId)[0].metadata.approval).toEqual(approval)
  })

  it('BILLNEG01.04: a re-sent series with the same document time is refused by the consumer: no current value, no correction, approved invoice unchanged', async () => {
    const { f } = chain
    const frozen = () => sql<unknown>(`SELECT jsonb_build_object(
      'items',(SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'ex',amount_ex_vat,'vat',vat_amount,'inc',amount_inc_vat,'kwh',total_kwh,'approval',metadata->'approval') ORDER BY id) FROM public.invoice_export_items WHERE company_id=${literal(f.companyId)}),
      'invoices',(SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'number',invoice_number,'inc',amount_inc_vat,'sha',calculation_snapshot_sha256,'approval',metadata->'approval') ORDER BY id) FROM public.customer_invoices WHERE company_id=${literal(f.companyId)} AND invoice_export_item_id IS NOT NULL),
      'runs',(SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'inc',total_inc_vat) ORDER BY id) FROM public.pricing_runs WHERE company_id=${literal(f.companyId)}))`)
    const before = frozen()
    const current = () => sql<number>(`SELECT to_jsonb(coalesce(sum(quantity_kwh),0)) FROM public.normalized_metering_values WHERE company_id=${literal(f.companyId)} AND revision_status='current' AND period_start>='2026-10-27T23:00:00Z' AND period_start<'2026-10-28T23:00:00Z'`)
    const kwhBefore = current()
    // The grid owner re-sends 28 October with 1 kWh per hour (a later revision of the same values).
    const corrected = await ingest(f, await receiveHourlyE66(f, 2026, 10, 28, () => '1'))
    // Same 532/512 version time as the original, different content. Deployed contract: 20261202230000 restored the
    // pre-T3-017 persist_series_v2 after 20261202060700 (scripts/ediel-utilts-series-current-readers-native.test.ts,
    // R1/SC046 in scripts/ediel-utilts-err-gateway-native.test.ts). The equal-time version is stored as the series
    // head and the canonical consumer refuses it, because the stored business row collides (the re-send differs in
    // more than the quantity: the fixture creates a new grid_owner_data_requests row per re-send, so source_request_id
    // differs, and 20261124152320 raises existing_metering_conflict for any non-exempt payload difference before the
    // not_newer check). Only a strictly NEWER revision corrects (see the 12 -> 18 kWh case below).
    expect(corrected).toEqual({ error: 'utilts_consumption_existing_metering_conflict', returned: null })
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM gridex_billing_source.correction_journal WHERE company_id=${literal(f.companyId)}`)).toBe(0)
    // Not lost: the re-sent source is retained as the later series version of the same period; no value moved.
    expect(sql<unknown>(`SELECT jsonb_agg(jsonb_build_array(version_no,is_current) ORDER BY created_at) FROM public.meter_reading_series WHERE company_id=${literal(f.companyId)} AND period_start='2026-10-27T23:00:00Z'`)).toEqual([[1, false], [2, true]])
    expect(current()).toBe(kwhBefore)
    expect(frozen()).toEqual(before)
  })

  it('OPS-1811-11: a Nordfin file is refused with an explicit code when the approved invoice has no stored number (no fabricated number, no file)', async () => {
    const { f, approvers } = chain
    const selection = await previewInvoiceFileSelection({ companyId: f.companyId, billingMonth: MONTH, provider: 'nordfin', environment: 'test' })
    expect(selection).toHaveLength(1)
    expect(invoices(f.companyId).map(invoice => invoice.invoice_number)).toEqual([null])
    const input = { companyId: f.companyId, billingMonth: MONTH, actorUserId: approvers[0], exportIntentId: randomUUID(), exportIntentScope: { provider: 'nordfin' as const, environment: 'test' as const, selection } }
    await expect(createInvoiceFile(input)).rejects.toMatchObject({ code: 'nordfin_invoice_number_required' })
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.invoice_export_items WHERE company_id=${literal(f.companyId)} AND export_file_id IS NOT NULL`)).toBe(0)
    expect(invoices(f.companyId).map(invoice => invoice.invoice_number)).toEqual([null])
  })

  it('FYND 2 / OPS-1811-11: with the company\'s qualified internal issuer series the approved single invoice gets one stored number, used by the Nordfin XML; a replay keeps it', async () => {
    const { f, approvers } = chain
    // file_export is deliberately not newly selectable (20261010100000: "Välj Nordfin eller Capway"); Nordfin is the file path.
    const catalog = await listInvoiceProviderCatalog(f.companyId)
    expect(catalog.find(entry => entry.provider === 'file_export')).toMatchObject({ selectable: false, unavailable_reason: 'Välj Nordfin eller Capway.' })
    expect(catalog.find(entry => entry.provider === 'nordfin')).toMatchObject({ selectable: true })
    await expect(selectTenantInvoiceProvider({ companyId: f.companyId, provider: 'file_export', environment: 'test', actorUserId: f.actorUserId })).rejects.toMatchObject({ code: 'invoice_provider_not_available' })
    expect(sql<string>(`SELECT to_jsonb(invoice_export_target_system) FROM public.companies WHERE id=${literal(f.companyId)}`)).toBe('nordfin')
    provisionInternalIssuer(f.companyId, 'NFT', 261000761)
    const selection = await previewInvoiceFileSelection({ companyId: f.companyId, billingMonth: MONTH, provider: 'nordfin', environment: 'test' })
    expect(selection).toHaveLength(1)
    const intent = { companyId: f.companyId, billingMonth: MONTH, actorUserId: approvers[0], exportIntentId: randomUUID(), exportIntentScope: { provider: 'nordfin' as const, environment: 'test' as const, selection } }
    const receipt = await createInvoiceFile(intent)
    const [invoice] = invoices(f.companyId)
    expect(invoice.invoice_number).toBe('NFT-261000761')
    expect(sql<number>(`SELECT to_jsonb(next_number) FROM public.company_number_sequences WHERE company_id=${literal(f.companyId)} AND sequence_key='nordfin_issuer_test'`)).toBe(261000762)
    expect(sql<unknown>(`SELECT jsonb_agg(jsonb_build_object('actor',actor_user_id,'number',metadata->>'invoiceNumber')) FROM public.audit_logs WHERE company_id=${literal(f.companyId)} AND action='invoice_number_issued'`))
      .toEqual([{ actor: approvers[0], number: 'NFT-261000761' }])
    const xml = nordfinXml(f.companyId, receipt.fileId)
    expect(xml.match(/<InvoiceNumber>([^<]*)<\/InvoiceNumber>/g)).toEqual(['<InvoiceNumber>NFT-261000761</InvoiceNumber>'])
    // The XML repeats the stored, rounded amounts of the approved invoice (no recomputation).
    const tagged = (tag: string) => minor(String(new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1]).replace(',', '.'))
    expect([tagged('AmountExclVat'), tagged('InvoiceVATAmount'), tagged('InvoiceAmount')])
      .toEqual([minor(String(invoice.amount_ex_vat)), minor(String(invoice.vat_amount)), minor(String(invoice.amount_inc_vat))])
    // Same intent replays the frozen file; no second number is drawn.
    const replay = await createInvoiceFile(intent)
    expect(replay.fileId).toBe(receipt.fileId)
    expect(invoices(f.companyId).map(row => row.invoice_number)).toEqual(['NFT-261000761'])
    expect(sql<number>(`SELECT to_jsonb(next_number) FROM public.company_number_sequences WHERE company_id=${literal(f.companyId)} AND sequence_key='nordfin_issuer_test'`)).toBe(261000762)
  })

  it('BILLNEG01.04 / UTILTS correction 12 -> 18 kWh after approval and first file: new revision current, journaled, original invoice, number and XML unchanged, new file and plain regeneration refused', async () => {
    const { f } = chain
    const point = (status: string) => sql<number[]>(`SELECT coalesce(jsonb_agg(quantity_kwh ORDER BY revision_number),'[]') FROM public.normalized_metering_values WHERE company_id=${literal(f.companyId)} AND revision_status=${literal(status)} AND period_start='2026-10-27T23:00:00Z'`)
    expect(point('current').map(Number)).toEqual([12])
    const frozen = () => sql<unknown>(`SELECT jsonb_build_object('invoices',(SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'number',invoice_number,'ex',amount_ex_vat,'vat',vat_amount,'inc',amount_inc_vat,'sha',calculation_snapshot_sha256,'approval',metadata->'approval') ORDER BY id) FROM public.customer_invoices WHERE company_id=${literal(f.companyId)} AND invoice_export_item_id IS NOT NULL),
      'xml',(SELECT jsonb_agg(sha256 ORDER BY file_id) FROM gridex_invoice_file_archive.artifacts WHERE company_id=${literal(f.companyId)} AND format='nordfin_xml'))`)
    const before = frozen()
    // The grid owner sends a newer revision of 28 October today: 00 h 12 -> 18 kWh, every other hour unchanged.
    const corrected = await ingest(f, await receiveHourlyE66(f, 2026, 10, 28, day28('18'), { correction: true }))
    expect(corrected.error).toBeNull()
    expect(point('current').map(Number)).toEqual([18])
    expect(point('replaced').map(Number)).toEqual([12])
    // The correction is journaled against the billed underlay (old source basis kept).
    expect(sql<Array<{ underlay: string }>>(`SELECT coalesce(jsonb_agg(jsonb_build_object('underlay',underlay_id)),'[]') FROM gridex_billing_source.correction_journal WHERE company_id=${literal(f.companyId)}`))
      .toEqual([{ underlay: chain.underlayId }])
    // The approved, numbered and filed invoice and its frozen XML bytes are unchanged.
    expect(frozen()).toEqual(before)
    // No new file is made from the superseded basis.
    const selection = await previewInvoiceFileSelection({ companyId: f.companyId, billingMonth: MONTH, provider: 'nordfin', environment: 'test' })
    expect(selection).toEqual([])
    // Rebill (rounding-policy.md 3) needs the credit of the finalized invoice first: a plain regeneration of the
    // billed month is refused and writes nothing. The single-invoice credit flow is not activated in the product
    // (POST /api/internal/invoices/[id]/credit answers 409), so credit + rebill stays blocked here.
    const underlaysBefore = sql<unknown>(`SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'kwh',total_kwh) ORDER BY id) FROM public.billing_underlays WHERE company_id=${literal(f.companyId)}`)
    // The database refuses the batch; the run holds that point, says so, and resends the rest of the company.
    const refused = await generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: MONTH, createdBy: f.actorUserId })
    expect(refused).toMatchObject({ readyForPricing: 0, heldPoints: [{ meteringPointId: f.pointId, energyDirection: 'consumption', underlayId: chain.underlayId, reason: 'invoiced',
      message: expect.stringContaining('billing_source_finalized_underlay_requires_correction') }] })
    expect(sql<unknown>(`SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'kwh',total_kwh) ORDER BY id) FROM public.billing_underlays WHERE company_id=${literal(f.companyId)}`)).toEqual(underlaysBefore)
    expect(frozen()).toEqual(before)
  })
})

describe.sequential('owner rounding case through the product chain into Nordfin XML', () => {
  it('R44.3 PROV.A26: a newer E66 correction before pricing contributes once even after replay', async () => {
    const corrected = await buildPricedChain(async f => {
      const replacement = await receiveHourlyE66(f, 2026, 10, 28, day28('18'), { correction: true })
      const revisions = () => sql<unknown>(`SELECT jsonb_agg(jsonb_build_object(
        'state', revision_status, 'quantity', quantity_kwh, 'replacement', source_message_id=${literal(replacement.source.id)})
        ORDER BY revision_number) FROM public.normalized_metering_values
        WHERE company_id=${literal(f.companyId)} AND metering_point_id=${literal(f.pointId)}
          AND period_start='2026-10-27T23:00:00Z'`)
      expect(revisions()).toEqual([{ state: 'current', quantity: 12, replacement: false }])
      for (let attempt = 0; attempt < 2; attempt++) {
        expect((await ingest(f, replacement)).error).toBeNull()
        expect(revisions()).toEqual([
          { state: 'replaced', quantity: 12, replacement: false },
          { state: 'current', quantity: 18, replacement: true },
        ])
      }
    })
    const { f, underlayId, pricingRunId } = corrected
    // Four days at 7.56 kWh/day, replacing the first 0.20 with 18 instead of 12.
    const expected = 48.04
    expect(sql<number>(`SELECT to_jsonb(total_kwh) FROM public.billing_underlays
      WHERE company_id=${literal(f.companyId)} AND id=${literal(underlayId)}`)).toBe(expected)
    expect(sql<unknown>(`SELECT jsonb_agg(quantity) FROM public.pricing_preview_lines
      WHERE company_id=${literal(f.companyId)} AND pricing_run_id=${literal(pricingRunId)}
        AND line_type='base_price'`)).toEqual([expected])
    const prepare = () => prepareInvoiceDraftsForReview({
      companyId: f.companyId, billingMonth: MONTH, environment: 'test', provider: 'nordfin', actorUserId: f.actorUserId,
    })
    expect(await prepare()).toMatchObject({ created: 1, errors: [] })
    expect(await prepare()).toMatchObject({ created: 0, alreadyPrepared: 1, errors: [] })
    expect(sql<unknown>(`SELECT jsonb_agg(jsonb_build_object('underlay',billing_underlay_id,'kwh',total_kwh))
      FROM public.invoice_export_items WHERE company_id=${literal(f.companyId)}`))
      .toEqual([{ underlay: underlayId, kwh: expected }])
    expect(invoices(f.companyId)).toHaveLength(1)

    // r443: PROV.A26. The corrected quantity all the way into the approved invoice file, and nothing for another company.
    const other = chain.f.companyId
    const own = await billingStaff(f.companyId), foreign = await billingStaff(other)
    const stored = () => sql<unknown>(`SELECT jsonb_build_object(
      'readings',(SELECT jsonb_agg(jsonb_build_array(id,revision_status,quantity_kwh) ORDER BY id) FROM public.normalized_metering_values WHERE company_id=${literal(f.companyId)}),
      'underlays',(SELECT jsonb_agg(to_jsonb(u) ORDER BY id) FROM public.billing_underlays u WHERE company_id=${literal(f.companyId)}),
      'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM public.invoice_export_items i WHERE company_id=${literal(f.companyId)}),
      'invoices',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM public.customer_invoices i WHERE company_id=${literal(f.companyId)}),
      'files',(SELECT jsonb_agg(jsonb_build_array(file_id,format,sha256) ORDER BY file_id,format) FROM gridex_invoice_file_archive.artifacts WHERE company_id=${literal(f.companyId)}))`)

    // The other company's staff, with the same permissions in their own company, can neither approve nor create the file here.
    const draft = stored()
    const refused = await approveAndSendReadyInvoicesForMonth({ companyId: f.companyId, billingMonth: MONTH, actorUserId: foreign.id })
    expect([refused.approved, refused.failed]).toEqual([0, 1])
    expect(stored()).toEqual(draft)
    const approved = await approveAndSendReadyInvoicesForMonth({ companyId: f.companyId, billingMonth: MONTH, actorUserId: own.id })
    expect([approved.approved, approved.failed]).toEqual([1, 0])
    provisionInternalIssuer(f.companyId, 'A26', 260001)
    const selection = await previewInvoiceFileSelection({ companyId: f.companyId, billingMonth: MONTH, provider: 'nordfin', environment: 'test' })
    expect(selection).toHaveLength(1)
    const createFile = (actorUserId: string) => createInvoiceFile({ companyId: f.companyId, billingMonth: MONTH, actorUserId,
      exportIntentId: randomUUID(), exportIntentScope: { provider: 'nordfin', environment: 'test', selection } })
    const approvedDraft = stored()
    await expect(createFile(foreign.id)).rejects.toThrow()
    expect(stored()).toEqual(approvedDraft)

    const receipt = await createFile(own.id)
    const xml = nordfinXml(f.companyId, receipt.fileId)
    const tag = (text: string, name: string) => [...text.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(match => match[1])
    expect(tag(xml, 'InvoiceNumber')).toEqual(['A26-000260001'])
    // 48,04 kWh: the replaced 12 kWh is nowhere, and the correction is counted once.
    expect([...new Set(tag(xml, 'ConsumptionKwh').map(Number))]).toEqual([expected])
    const energyRows = [...xml.matchAll(/<InvoiceRowsSpecification>([\s\S]*?)<\/InvoiceRowsSpecification>/g)].map(match => match[1]).filter(row => tag(row, 'LineType')[0] === 'base_price')
    expect(energyRows.map(row => Number(tag(row, 'Quantity')[0]))).toEqual([expected])
    expect(tag(xml, 'InvoiceAmount').map(value => minor(value.replace(',', '.')))).toEqual([minor(String(invoices(f.companyId)[0].amount_inc_vat))])

    // Own staff downloads exactly the archived bytes; the other company gets neither file nor rows, and nothing changes.
    const frozen = stored()
    const downloadAs = async (staff: Awaited<ReturnType<typeof billingStaff>>, companyId: string) => {
      session.client = staff.client; session.companyId = companyId
      try {
        const response = await downloadInvoiceFile(new NextRequest(`http://127.0.0.1/admin/billing/invoice-files/${receipt.fileId}?format=nordfin_xml`), { params: Promise.resolve({ id: receipt.fileId }) })
        return { status: response.status, body: await response.text() }
      } catch (error) {
        const digest = (error as { digest?: unknown }).digest
        if (typeof digest !== 'string' || !digest.startsWith('NEXT_REDIRECT')) throw error
        return { status: 307, body: '' }
      } finally { session.client = null; session.companyId = '' }
    }
    expect(await downloadAs(own, f.companyId)).toEqual({ status: 200, body: xml })
    expect((await downloadAs(foreign, other)).status).toBe(404)
    const crossed = await downloadAs(foreign, f.companyId)
    expect(crossed.status).not.toBe(200)
    expect(crossed.body).not.toContain('A26-000260001')
    // Sessions read readings, underlays and invoices of their own company only; export items and files are never readable by a session.
    const visible = async (staff: { client: SupabaseClient }, table: string) =>
      (await staff.client.from(table).select('id', { count: 'exact', head: true }).eq('company_id', f.companyId)).count ?? 0
    for (const table of ['normalized_metering_values', 'billing_underlays', 'customer_invoices']) {
      expect([table, await visible(own, table) > 0, await visible(foreign, table)]).toEqual([table, true, 0])
    }
    for (const table of ['invoice_export_items', 'invoice_export_files']) expect([table, await visible(foreign, table)]).toEqual([table, 0])
    expect(stored()).toEqual(frozen)
  }, 900_000)

  it('TERM02.08 / OPS-1811C-08: rows 100,015 + 0,015 kr give 100,02 + 0,02 = 100,04, VAT 25,01, 125,05 in the approved invoice and the Nordfin XML', async () => {
    admin("ALTER DATABASE postgres SET track_functions='all'; ALTER DATABASE postgres SET pg_stat_statements.track='all'; SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='authenticator'")
    await new Promise(r => setTimeout(r, 25000))
    T.out.push('TIMEOUTS ' + admin("SELECT string_agg(coalesce(r.rolname,'*')||':'||array_to_string(ARRAY(SELECT c FROM unnest(setconfig) c WHERE c LIKE '%timeout%'),','),' ') FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid=s.setrole"))
    reset()
    // Two fixed monthly rows of 100,015 and 0,015 SEK, zero energy (0 kWh every hour, no markup, no invoice fee).
    const { f } = await activatedSupply('2026-09-30', { invoiceFeeSek: 0, priceComponents: [
      { component_code: 'spot_markup', component_type: 'markup', name: 'Påslag', calculation_type: 'per_kwh', amount: 0, unit: 'ore_per_kwh', website_card_visible: true },
      { component_code: 'monthly_fee', component_type: 'fee', name: 'Månadsavgift', calculation_type: 'fixed_monthly', amount: 100.015, unit: 'sek_month', website_card_visible: true },
      { component_code: 'service_fee', component_type: 'fee', name: 'Serviceavgift', calculation_type: 'fixed_monthly', amount: 0.015, unit: 'sek_month', website_card_visible: true },
    ] })
    for (let day = 1; day <= 31; day++) must((await ingest(f, await receiveHourlyE66(f, 2026, 10, day, () => '0'))).error === null, `ingest_${day}`)
    stage('ingest')
    await selectTenantInvoiceProvider({ companyId: f.companyId, provider: 'nordfin', environment: 'test', actorUserId: f.actorUserId })
    await saveNordfinClientId({ companyId: f.companyId, environment: 'test', clientId: '48', actorUserId: f.actorUserId })
    await setTenantInvoiceDispatchEnabled({ companyId: f.companyId, enabled: true, actorUserId: f.actorUserId })
    // Owner payment terms and invoice profile through the OPS writer; preparation refuses a company without them.
    await seedCompanyBillingSettingsNative(f.companyId)
    stage('settings')
    const generated = await generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: MONTH, createdBy: f.actorUserId })
    stage('underlay')
    const ready = generated.results.find(result => result.status === 'ready_for_pricing')
    must(ready, `underlay:${JSON.stringify(generated)}`)
    const priced = await calculatePricingPreviewForUnderlay({ companyId: f.companyId, billingUnderlayId: String(ready.underlayId), persist: true })
    stage('price')
    must(priced.pricingRunId && priced.errors.length === 0, `pricing:${JSON.stringify(priced.errors)}`)
    await lockPricingPreview({ companyId: f.companyId, pricingRunId: priced.pricingRunId, actorUserId: f.actorUserId })
    stage('lock')
    const lines = sql<Array<{ type: string; ex: string; vat: string; inc: string }>>(`SELECT coalesce(json_agg(json_build_object('type',line_type,'ex',amount_ex_vat::text,'vat',vat_amount::text,'inc',amount_inc_vat::text) ORDER BY sort_order,id),'[]') FROM public.pricing_preview_lines WHERE pricing_run_id=${literal(priced.pricingRunId)} AND amount_ex_vat<>0`)
    expect(lines.map(line => [minor(line.ex), minor(line.vat), minor(line.inc)])).toEqual([[BigInt(10002), BigInt(2501), BigInt(12503)], [BigInt(2), BigInt(0), BigInt(2)]])
    sql(`UPDATE public.customer_contracts SET invoice_recipient='Synthetic Own Customer',invoice_email='invoice-'||customer_id||'@example.invalid' WHERE company_id=${literal(f.companyId)} AND id=${literal(f.contractId)}; SELECT to_jsonb(true)`)
    const prepared = await prepareInvoiceDraftsForReview({ companyId: f.companyId, billingMonth: MONTH, environment: 'test', provider: 'nordfin', actorUserId: f.actorUserId })
    stage('prepare')
    expect([prepared.created, prepared.errors]).toEqual([1, []])
    const approver = await nativeUser(f.companyId, ['billing_underlay.export', 'billing_underlay.read'])
    const approved = await approveAndSendReadyInvoicesForMonth({ companyId: f.companyId, billingMonth: MONTH, actorUserId: approver.id })
    stage('approve')
    expect([approved.approved, approved.failed]).toEqual([1, 0])
    provisionInternalIssuer(f.companyId, 'OWN', 100001)
    const selection = await previewInvoiceFileSelection({ companyId: f.companyId, billingMonth: MONTH, provider: 'nordfin', environment: 'test' })
    const receipt = await createInvoiceFile({ companyId: f.companyId, billingMonth: MONTH, actorUserId: approver.id, exportIntentId: randomUUID(), exportIntentScope: { provider: 'nordfin', environment: 'test', selection } })
    stage('file')
    const [invoice] = invoices(f.companyId)
    expect([invoice.invoice_number, invoice.amount_ex_vat, invoice.vat_amount, invoice.amount_inc_vat].map(String)).toEqual(['OWN-000100001', '100.04', '25.01', '125.05'])
    const xml = nordfinXml(f.companyId, receipt.fileId)
    const tag = (name: string) => [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(match => match[1])
    expect({ number: tag('InvoiceNumber'), invoice: tag('InvoiceAmount'), ex: tag('AmountExclVat'), vat: tag('InvoiceVATAmount') })
      .toEqual({ number: ['OWN-000100001'], invoice: [expect.stringMatching(/^125[.,]05$/)], ex: [expect.stringMatching(/^100[.,]04$/)], vat: [expect.stringMatching(/^25[.,]01$/)] })
    const rowAmounts = tag('Amount').map(value => minor(value.replace(',', '.'))).filter(value => value !== BigInt(0))
    expect(rowAmounts).toEqual([BigInt(10002), BigInt(2)])
    const rowTotals = tag('Total').map(value => minor(value.replace(',', '.'))).filter(value => value !== BigInt(0))
    expect(rowTotals).toEqual([BigInt(12503), BigInt(2)])
    T.out.push('SIZES ' + admin(`SELECT jsonb_build_object('values',(SELECT count(*) FROM public.normalized_metering_values WHERE company_id=${literal(f.companyId)}),'values_all',(SELECT count(*) FROM public.normalized_metering_values),'items',(SELECT count(*) FROM public.billing_underlay_items WHERE company_id=${literal(f.companyId)}),'raw',(SELECT round(avg(length(raw_payload))) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND message_code='E66'),'e66',(SELECT count(*) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND message_code='E66'))`))
  }, 1_800_000)
  it.each(Array.from({ length: 60 }, (_, i) => i))('DIAG%i', i => { const c = T.out.flatMap(line => line.match(/[\s\S]{1,840}/g) ?? [])[i]; if (c) throw new Error('@@' + c) })
})

/** A signed-in member with the billing role in one company: the page guard reads role grants, the native commands the actor's own. */
async function billingStaff(companyId: string) {
  const permissions = ['billing_underlay.export', 'billing_underlay.read']
  const staff = await nativeUser(companyId, permissions)
  const role = randomUUID()
  sql(`INSERT INTO public.roles(id,key,name,scope) VALUES(${literal(role)},${literal(`native_billing_${role}`)},'Disposable native billing role','company');
    INSERT INTO public.role_permissions(role_id,role_key,permission_id,permission_key) SELECT ${literal(role)},${literal(`native_billing_${role}`)},id,key FROM public.permissions WHERE key=ANY(ARRAY[${permissions.map(literal).join(',')}]::text[]);
    INSERT INTO public.user_roles(user_id,company_id,role_id,role,status,is_active) VALUES(${literal(staff.id)},${literal(companyId)},${literal(role)},${literal(`native_billing_${role}`)},'active',true);
    SELECT to_jsonb(true)`)
  return staff
}

/** Owner rollout step (not an app writer): explicit seller, environment, issue authority and an existing series. */
function provisionInternalIssuer(companyId: string, prefix: string, next: number) {
  sql(`UPDATE public.companies SET billing_settings=jsonb_set(coalesce(billing_settings,'{}'),'{invoice_profile}',coalesce(billing_settings->'invoice_profile','{}')||jsonb_build_object('consolidation',
      jsonb_build_object('issuer_company_id',id::text,'environment','test','issuer_series_key','nordfin_issuer_test','issue_authority','internal_issuer'))) WHERE id=${literal(companyId)};
    INSERT INTO public.company_number_sequences(company_id,sequence_key,prefix,next_number,padding,metadata)
    VALUES(${literal(companyId)},'nordfin_issuer_test',${literal(prefix)},${next},9,jsonb_build_object('invoice_issuer',jsonb_build_object('company_id',${literal(companyId)},'environment','test')));
    SELECT to_jsonb(true)`)
}
function nordfinXml(companyId: string, fileId: string) {
  return sql<string>(`SELECT to_jsonb(convert_from(body,'UTF8')) FROM gridex_invoice_file_archive.artifacts WHERE company_id=${literal(companyId)} AND file_id=${literal(fileId)} AND format='nordfin_xml'`)
}
