// sim: 20261029-3f1a8ab1/claude-track6/001
// The database billing gate (gridex_set_metering_billing_gate) additionally requires a qualified Ediel market basis
// for the matched supply period over the value's interval. In summer the first civil hour of a supply start day
// (22:00Z-23:00Z) lies before the received market start (00:00 fixed normal time = 23:00Z): the TS gate judges it
// eligible, the database refuses with 23514 billing_gate_qualified_supply_source_required. Before the fix that one
// refusal aborted the whole UTILTS ingest (1 of 24 hourly values stored). The 001a fix stores such a refused value as
// blocked/supply_source_unqualified (unit level: __tests__/billing-gate-unqualified-supply-source.test.ts). Since 834400c03 the TS matcher selects a supply period only when market_start_at <= the value's start (finding 001
// part (b)). The first civil hour therefore finds no supply period: it is stored pending_match / supply_period_missing
// with one billing_period_missing item and is never billed; the database gate refusal is no longer reached for it.
// The ingest still completes with all 24 values (the original 001a effect). Ägarbeslut 2026-12-06 (.agent-memory/decisions.md): timmen före marknadsstart = pending_match (supply_period_missing).
// The database refusal (23514 billing_gate_qualified_supply_source_required, raised by the RPC body of gridex_set_metering_billing_gate when
// gridex_received_sources.billing_supply_basis_v1 returns no qualified basis) is still reached for a value inside a supply period whose
// supply source is unqualified: case (g), a confirmed period without market activation.
import { createHash, randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import nodemailer from 'nodemailer'
import { seedNormalSwitchNativeFixture, nativeSql as sql, literal } from '@/scripts/helpers/ediel-normal-switch-native-fixture'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'
import { seedOriginalMailboxNative } from '@/scripts/helpers/originalMailboxNative'
import { registerUtiltsIssuer, seedUtiltsIssuerHistoryGround, recordUtiltsFinalRuntime, recordUtiltsTechnicalReception, setUtiltsReceiverRole } from '@/scripts/helpers/utiltsConsumptionParties'
import { energyHandoffMessage } from '@/__tests__/helpers/utiltsObservationHandoff'
import { utiltsNativeSourceFixture, utiltsRecountUnt, utiltsTestEnvironmentWire } from '@/__tests__/helpers/utiltsNativeSourceFixture'
import { assertEdielSmtpReadiness } from '@/lib/ediel/mailReadiness'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'
import { createInboundEdielMessage } from '@/lib/inbound-mail/inboundStatusUpdater'
import { matchOutboundRequestForInbound, matchMeteringPointForInbound } from '@/lib/inbound-mail/inboundMatcher'
import { getEdielMessageById } from '@/lib/ediel/db'
import { resolveCanonicalRuntimeDecisionWithRegistry } from '@/lib/ediel/core/runtimeDecision'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { buildUtiltsTransactionPersistencePayload, persistUtiltsTransactionResults, type UtiltsBoundPersistenceInput, type UtiltsTransactionPersistenceResult } from '@/lib/ediel/utilts/transactionPersistence'
import { ingestBoundUtiltsMetering } from '@/lib/ediel/utilts/consumptionSinks'
import { updateMeterValueBillingReadiness } from '@/lib/billing/meterValueBillingMatcher'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { supabaseService } from '@/lib/supabase/service'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { GridOwnerDataRequestRow, MeteringValueRow } from '@/lib/cis/types'

function must(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
type Ground = Awaited<ReturnType<typeof seedNormalSwitchNativeFixture>>

const HOURS = 24
const SMTP_ENV: Record<string, string> = {
  EDIEL_SHARED_MAILBOX_ADDRESS: 'synthetic@example.invalid', EDIEL_APP_DKIM_ENABLED: 'false', EMAIL_PROVIDER: 'resend', EDIEL_EMAIL_PROVIDER: 'strato',
  EDIEL_SMTP_FROM: 'synthetic@example.invalid', EDIEL_SMTP_USER: 'synthetic@example.invalid', EDIEL_SMTP_PASS: 'synthetic-only',
}

// ---- Stockholm calendar geometry (Intl only, no app code) ----
function stockholmOffsetMinutes(utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs))
  const get = (type: string) => Number(parts.find(part => part.type === type)!.value)
  return Math.round((Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - Math.floor(utcMs / 1000) * 1000) / 60000)
}
const pad2 = (value: number) => String(value).padStart(2, '0')
/** Local `YYYYMMDDHHmm` for a local day and minute of day (1440 = next day 00:00). */
function localStamp(year: number, month: number, day: number, minuteOfDay: number): string {
  const date = new Date(Date.UTC(year, month - 1, day, 0, minuteOfDay))
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}`
}
function offsetAtLocalNoon(year: number, month: number, day: number): number {
  const naive = Date.UTC(year, month - 1, day, 12)
  return stockholmOffsetMinutes(naive - stockholmOffsetMinutes(naive) * 60000)
}
/** Canonical UTILTS decimal (no trailing zeros) for one synthetic hourly quantity, 0.2-0.43 kWh. */
const hourQuantity = (hour: number) => String((200 + hour * 10) / 1000)
const edifactOffset = (minutes: number) => `${minutes < 0 ? '-' : '+'}${pad2(Math.floor(Math.abs(minutes) / 60))}${pad2(Math.abs(minutes) % 60)}`

/** One synthetic UTILTS E66 with 24 hourly values (DTM+354:1:805) for one local day, issued by the fixture's grid owner. */
function hourlyDayWire(f: Ground, year: number, month: number, day: number) {
  // En svensk avsändare anger +0100 hela året (SIM-11). Tidpunkterna är desamma, bara skrivsättet räknas om.
  const offset = 60, localOffset = offsetAtLocalNoon(year, month, day)
  const base = energyHandoffMessage('2026-10-01', f.companyId)
  const lines = base.raw_payload!.split('\n')
  const at = lines.findIndex(entry => entry.startsWith('SEQ+'))
  const stamp = (minutes: number) => localStamp(year, month, day, minutes + offset - localOffset)
  const startStamp = stamp(0), endStamp = stamp(24 * 60)
  const txRef = `H${createHash('sha256').update(`${f.companyId}:${f.external}:${year}-${month}-${day}`).digest('hex').slice(0, 15).toUpperCase()}`
  const sourceId = randomUUID()
  const nextDay = localStamp(year, month, day, 24 * 60).slice(0, 8)
  const plannedMs = Date.UTC(Number(nextDay.slice(0, 4)), Number(nextDay.slice(4, 6)) - 1, Number(nextDay.slice(6, 8)), 6, 0) - localOffset * 60000
  const documentLocal = new Date(Math.min(plannedMs, Date.now() - 120000) + offset * 60000)
  const documentStamp = `${documentLocal.getUTCFullYear()}${pad2(documentLocal.getUTCMonth() + 1)}${pad2(documentLocal.getUTCDate())}${pad2(documentLocal.getUTCHours())}${pad2(documentLocal.getUTCMinutes())}`
  const head = lines.slice(0, at).map(entry => entry
    .replace("DTM+735:?+0200:406'", `DTM+735:?${edifactOffset(offset)}:406'`)
    .replace(/DTM\+137:\d{12}:203/, `DTM+137:${documentStamp}:203`)
    .replace('202607010000202607010015:719', `${startStamp}${endStamp}:719`)
    .replace('DTM+597:202607010020:203', `DTM+597:${endStamp}:203`)
    .replace("DTM+354:15:806'", "DTM+354:1:805'")
    .replace('IDE+24+GRIDEX2607E66001', `IDE+24+${txRef}`)
    .replace('735999260731000007', f.external)
    .replace(/^(UNB\+UNOC:3\+[^+]*\+[^+]*\+)260831:1811/, `$1${documentStamp.slice(2, 8)}:${documentStamp.slice(8, 12)}`)
    .replace(/(BGM\+[^+']*\+)[^+']+/, `$1M${sourceId.replaceAll('-', '').slice(0, 20)}`)
    .replaceAll('+91100:ZZ+', `+${f.receiver}:ZZ+`).replaceAll('NAD+MS+91100:', `NAD+MS+${f.receiver}:`)
    .replaceAll('+21660:ZZ+', `+${f.sender}:ZZ+`).replaceAll('NAD+MR+21660:', `NAD+MR+${f.sender}:`))
  const observations: string[] = []
  for (let hour = 0; hour < HOURS; hour++) observations.push(`SEQ++${hour + 1}'`, `QTY+136:${hourQuantity(hour)}'`, `DTM+597:${stamp(hour * 60)}:203'`, "STS+7++21::260'")
  const fixture = utiltsNativeSourceFixture(utiltsRecountUnt(utiltsTestEnvironmentWire([...head, ...observations, "UNT+0+1'", lines[lines.length - 1]].join('\n'))), sourceId)
  const receivedMs = Date.UTC(Number(nextDay.slice(0, 4)), Number(nextDay.slice(4, 6)) - 1, Number(nextDay.slice(6, 8)), 6, 30) - localOffset * 60000
  return { sourceId, raw: fixture.raw, parsed: fixture.parsed, receivedAt: new Date(Math.min(receivedMs, Date.now() - 60000)).toISOString() }
}

// ---- Supply: real Z03 (fixture) + synthetic grid-owner Z04 L + real activation ----
async function activatedSupply(startDate: string, activate = true): Promise<{ f: Ground; periodId: string }> {
  for (const [name, value] of Object.entries(SMTP_ENV)) vi.stubEnv(name, value)
  const f = await seedNormalSwitchNativeFixture({ requestedStartDate: startDate, provider: email => {
    vi.spyOn(nodemailer, 'createTransport').mockImplementation((() => ({ sendMail: async () => ({ accepted: [email], rejected: [], messageId: `<synthetic-${randomUUID()}@example.invalid>`, response: '250 synthetic' }) })) as unknown as typeof nodemailer.createTransport)
  } })
  const smtp = assertEdielSmtpReadiness()
  const receivedAt = new Date()
  const mail = await seedOriginalMailboxNative(sql, literal, { companyId: f.companyId, environment: 'test',
    raw: buildCancellationProspectiveZ04(f, receivedAt), receivedAt: receivedAt.toISOString(), smtpFrom: smtp.from })
  const ackRoute = randomUUID(), ackProfile = randomUUID()
  sql(`INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email)
    VALUES(${literal(ackRoute)},${literal(f.companyId)},'Synthetic switch ACK route','ediel_ack',${literal(f.gridId)},'bilateral_test','ediel',true,'recipient@example.invalid');
    INSERT INTO public.ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
    VALUES(${literal(ackProfile)},${literal(f.companyId)},${literal(ackRoute)},'Synthetic switch ACK profile','test','edifact','edifact',${literal(f.sender)},${literal(f.receiver)},'23-DDQ-PRODAT',true,true,'unencrypted',${literal(smtp.from)},${literal(smtp.host)},${smtp.port},'recipient@example.invalid','recipient@example.invalid');`)
  const outboundMatch = await matchOutboundRequestForInbound({ companyId: f.companyId, environment: mail.environment, parsed: mail.parsed, inboundEmailMessageId: mail.inboundEmailMessageId, parseResultId: mail.parseResultId })
  const meteringPointMatch = await matchMeteringPointForInbound({ companyId: f.companyId, parsed: mail.parsed })
  const sourceId = await createInboundEdielMessage({ companyId: f.companyId, actorUserId: f.actorUserId, environment: 'test', inboundEmailMessageId: mail.inboundEmailMessageId, parseResultId: mail.parseResultId, parsed: mail.parsed, outboundMatch, meteringPointMatch })
  must(sourceId, `z04_public_birth_refused:${JSON.stringify({ outboundMatch, meteringPointMatch })}`)
  const message = await getEdielMessageById(sourceId)
  must(message && message.company_id === f.companyId && message.message_code === 'Z04', 'z04_source_unexpected')
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(message, { actorUserId: f.actorUserId })
  must([decision.syntaxDecision, decision.applicationDecision, decision.functionalDecision].every(value => value === 'accepted'), `z04_not_accepted:${JSON.stringify(decision.issues)}`)
  await processInboundEdielMessage({ actorUserId: f.actorUserId, edielMessageId: sourceId })
  const periods = await supabaseService.from('customer_supply_periods').select('id,status,start_date,contract_id').eq('company_id', f.companyId)
  must(!periods.error && periods.data?.length === 1, `supply_period_count:${periods.error?.message ?? periods.data?.length}`)
  const period = periods.data[0] as { id: string; status: string; start_date: string; contract_id: string }
  must(period.status === 'confirmed_by_grid_owner' && period.start_date === startDate && period.contract_id === f.contractId, `supply_period_state:${JSON.stringify(period)}`)
  if (!activate) return { f, periodId: period.id }
  await advanceSupplyMarketDeadlines({ actorUserId: f.actorUserId, companyId: f.companyId, limit: 10 })
  must(sql<number>(`SELECT to_jsonb(count(*)) FROM gridex_received_sources.normal_supply_activations WHERE company_id=${literal(f.companyId)} AND period_id=${literal(period.id)}`) === 1, 'supply_not_activated')
  return { f, periodId: period.id }
}

type Received = { source: EdielMessageRow; outcomes: UtiltsTransactionPersistenceResult[]; readIn: number }
/** The UTILTS processor's steps up to the metering sink: reception, final runtime, bound contracts, transaction persistence. */
async function receiveHourlyE66(f: Ground, year: number, month: number, day: number): Promise<Received> {
  const dataRequestId = randomUUID()
  sql(`INSERT INTO public.grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope) VALUES(${[dataRequestId, f.companyId, f.customerId, f.siteId, f.pointId, f.gridId].map(literal).join(',')},'billing_underlay')`)
  const dataRequest = { id: dataRequestId, company_id: f.companyId, customer_id: f.customerId, site_id: f.siteId, metering_point_id: f.pointId, grid_owner_id: f.gridId, request_scope: 'billing_underlay', response_payload: {} } as GridOwnerDataRequestRow
  registerUtiltsIssuer(sql, literal, f.receiver, f.actorUserId)
  setUtiltsReceiverRole(sql, literal, f.companyId, f.actorUserId, 'E66')
  const wire = hourlyDayWire(f, year, month, day)
  sql(`INSERT INTO public.ediel_messages(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,grid_owner_data_request_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,message_received_at,execution_context_snapshot,application_reference,sender_ediel_id,receiver_ediel_id,interchange_reference,canonical_rule_pack_id,rule_profile_key,rule_profile_version_id,rule_profile_version,rule_pack_checksum,rule_pack_snapshot)
     SELECT ${literal(wire.sourceId)},${[f.companyId, f.customerId, f.siteId, f.pointId, f.gridId, dataRequestId].map(literal).join(',')},'test','inbound','edifact','UTILTS','E66','received',${literal(wire.raw)},'{}',${literal(wire.receivedAt)},'{}',${literal(wire.parsed.applicationReference)},${literal(f.receiver)},${literal(f.sender)},${literal(wire.parsed.interchangeReference)},pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile
     FROM public.ediel_message_profiles profile JOIN public.ediel_rule_packs pack ON pack.id=profile.rule_pack_id WHERE profile.message_code='E66' AND profile.direction IN ('inbound','both') AND profile.is_enabled ORDER BY profile.profile_key LIMIT 1;`)
  seedUtiltsIssuerHistoryGround(sql, literal, wire.sourceId, f.actorUserId)
  const read = await supabaseService.from('ediel_messages').select('*').eq('id', wire.sourceId).single()
  must(!read.error && read.data, `utilts_source_unreadable:${read.error?.message}`)
  const source = read.data as unknown as EdielMessageRow
  await recordUtiltsTechnicalReception(source, f.actorUserId)
  const runtime = await recordUtiltsFinalRuntime(source)
  must(runtime.validation.ok, `utilts_runtime_not_ok:${JSON.stringify(runtime.validation.issues).slice(0, 800)}`)
  const matches = runtime.facts.transactions.map(t => ({ transactionReference: t.transactionId, meteringPointId: f.pointId, customerId: f.customerId, siteId: f.siteId, gridOwnerId: f.gridId, externalMeteringPointId: t.meterPointId, externalGridAreaId: t.gridAreaId, matchStatus: 'matched' as const }))
  // These fixed-offset controls request one full day, independently of the response.
  const requestedStart = Date.UTC(year, month - 1, day) - offsetAtLocalNoon(year, month, day) * 60_000
  const sentRequestPeriod = {
    from: new Date(requestedStart).toISOString(),
    until: new Date(requestedStart + HOURS * 3_600_000).toISOString(),
  }
  const contracts = await prepareUtiltsConsumptionContracts({ message: source, runtime, policy: resolveCanonicalMessagePolicy(source)!, matches, dataRequest, sentRequestPeriod, fallback: { customerId: f.customerId, siteId: f.siteId, meteringPointId: f.pointId, gridOwnerId: f.gridId }, allowConsumption: true })
  const persistInput: UtiltsBoundPersistenceInput & { actorUserId: string } = { actorUserId: f.actorUserId, companyId: f.companyId, environment: source.environment, sourceMessageId: source.id, messageCode: source.message_code!, rawPayload: source.raw_payload!, contracts,
    transactions: buildUtiltsTransactionPersistencePayload({ messageCode: source.message_code, transactions: runtime.facts.transactions, rawSegments: runtime.facts.rawSegments, dispositions: runtime.transactionDispositions, matches }) }
  const outcomes = await persistUtiltsTransactionResults(persistInput)
  must(outcomes.length > 0, 'utilts_no_outcomes')
  const readIn = contracts.reduce((sum, contract) => sum + contract.observations.length, 0)
  return { source, outcomes, readIn }
}

async function ingest(f: Ground, received: Received): Promise<{ error: string | null; returned: number | null }> {
  try {
    const stored = await ingestBoundUtiltsMetering({ actorUserId: f.actorUserId, message: received.source, boundOutcomes: received.outcomes })
    return { error: null, returned: stored.length }
  } catch (error) {
    return { error: String((error as { message?: unknown })?.message ?? error), returned: null }
  }
}

type ValueState = { id: string; source_metering_value_id: string; period_start: string; billing_status: string | null; billing_gate_status: string | null; supply_period_id: string | null; reasons: string[] }
function values(companyId: string): ValueState[] {
  return sql<ValueState[]>(`SELECT coalesce(json_agg(json_build_object('id',id,'source_metering_value_id',source_metering_value_id,'period_start',to_char(period_start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'billing_status',billing_status,'billing_gate_status',billing_gate_status,'supply_period_id',supply_period_id,
    'reasons',(SELECT coalesce(json_agg(r->>'code' ORDER BY r->>'code'),'[]') FROM jsonb_array_elements(coalesce(billing_gate_reasons,'[]'::jsonb)) r)) ORDER BY period_start,id),'[]')
    FROM public.normalized_metering_values WHERE company_id=${literal(companyId)} AND revision_status='current'`)
}
function openItems(companyId: string): Array<{ id: string; issue_type: string; ids: Record<string, unknown> }> {
  return sql(`SELECT coalesce(json_agg(json_build_object('id',id,'issue_type',issue_type,'ids',extracted_identifiers) ORDER BY id),'[]') FROM public.ediel_unresolved_items
    WHERE company_id=${literal(companyId)} AND status='open' AND issue_type IN ('billing_period_missing','billing_period_conflict','billing_gate_blocked')`)
}
function tenantSnapshot(companyId: string) {
  return sql<unknown>(`SELECT jsonb_build_object(
    'values',(SELECT coalesce(jsonb_agg(to_jsonb(v) - 'updated_at' ORDER BY v.id),'[]') FROM public.normalized_metering_values v WHERE v.company_id=${literal(companyId)}),
    'raw',(SELECT coalesce(jsonb_agg(to_jsonb(m) - 'updated_at' ORDER BY m.id),'[]') FROM public.metering_values m WHERE m.company_id=${literal(companyId)}),
    'periods',(SELECT coalesce(jsonb_agg(to_jsonb(p) - 'updated_at' ORDER BY p.id),'[]') FROM public.customer_supply_periods p WHERE p.company_id=${literal(companyId)}),
    'items',(SELECT coalesce(jsonb_agg(to_jsonb(i) - 'updated_at' ORDER BY i.id),'[]') FROM public.ediel_unresolved_items i WHERE i.company_id=${literal(companyId)}))`)
}
const tally = (rows: ValueState[]) => rows.reduce<Record<string, number>>((acc, row) => ({ ...acc, [`${row.billing_status}/${row.billing_gate_status}`]: (acc[`${row.billing_status}/${row.billing_gate_status}`] ?? 0) + 1 }), {})

const WINTER_START = '2026-10-28'
const MARKET_START = '2026-09-29T23:00:00Z', BEFORE_MARKET_START = '2026-09-29T22:00:00Z'
const S: { winter?: { f: Ground; periodId: string; received: Received; result: Awaited<ReturnType<typeof ingest>> }; winterSnapshot?: unknown; summer?: { f: Ground; periodId: string; received: Received }; summerFirst?: ValueState[]; summerItems?: ReturnType<typeof openItems>; unqualified?: string } = {}

/** Tenant B / winter control: supply from WINTER_START (CET, after the 2026-10-25 DST change, inside the E66 rule-pack basis), E66 for that day. Created once. */
async function winterTenant(): Promise<NonNullable<typeof S.winter>> {
  if (S.winter) return S.winter
  const { f, periodId } = await activatedSupply(WINTER_START)
  const received = await receiveHourlyE66(f, 2026, 10, 28)
  const result = await ingest(f, received)
  S.winter = { f, periodId, received, result }
  S.winterSnapshot = tenantSnapshot(f.companyId)
  return S.winter
}

describe('billing gate: the hour before market start is pending_match, and a database refusal for an unqualified supply source blocks the value, not the UTILTS ingest (sim 001a)', () => {
  it(`(b) winter start ${WINTER_START} (CET, market start = local midnight): E66 for the start day, all 24 values billable, no open item`, async () => {
    const winter = await winterTenant()
    const { f, periodId, received } = winter
    expect(sql<string>(`SELECT to_json(to_char(market_start_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) FROM public.customer_supply_periods WHERE id=${literal(periodId)}`)).toBe('2026-10-27T23:00:00Z')
    expect(received.readIn).toBe(HOURS)
    expect(winter.result).toEqual({ error: null, returned: HOURS })
    const rows = values(f.companyId)
    expect(rows).toHaveLength(HOURS)
    expect(tally(rows)).toEqual({ 'billable/eligible': HOURS })
    expect(rows.every(row => row.supply_period_id === periodId)).toBe(true)
    expect(openItems(f.companyId)).toEqual([])
  })

  it('(a) summer start 2026-09-30: E66 for the start day, ingest completes, 24 read = 24 persisted, the hour before market start pending_match without supply period, 23 billable, one open item', async () => {
    const { f, periodId } = await activatedSupply('2026-09-30')
    expect(sql<string>(`SELECT to_json(to_char(market_start_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) FROM public.customer_supply_periods WHERE id=${literal(periodId)}`)).toBe('2026-09-29T23:00:00Z')
    const received = await receiveHourlyE66(f, 2026, 9, 30)
    S.summer = { f, periodId, received }
    expect(received.readIn).toBe(HOURS)
    const result = await ingest(f, received)
    expect(result).toEqual({ error: null, returned: HOURS })
    const rows = values(f.companyId)
    // No value is lost: every observation read in is persisted as a current normalized value.
    expect(rows).toHaveLength(received.readIn)
    expect(tally(rows)).toEqual({ 'pending_match/pending_match': 1, 'billable/eligible': HOURS - 1 })
    // The hour before the received market start (22:00Z-23:00Z) matches no supply period and is not billable.
    const before = rows.filter(row => row.billing_status !== 'billable')
    expect(before.map(row => [row.period_start, row.supply_period_id])).toEqual([[BEFORE_MARKET_START, null]])
    expect(before[0].reasons).toContain('supply_period_missing')
    expect(before[0].reasons).not.toContain('supply_source_unqualified')
    // Every billable hour lies at or after the market start and belongs to this supply period.
    const billable = rows.filter(row => row.billing_status === 'billable')
    expect(billable.every(row => row.supply_period_id === periodId && row.period_start >= MARKET_START)).toBe(true)
    const items = openItems(f.companyId)
    expect(items).toHaveLength(1)
    // One item covers the metering point and the month (25.22), so it names no single value.
    expect(items[0]).toMatchObject({ issue_type: 'billing_period_missing', ids: { meteringPointId: f.pointId, periodMonth: BEFORE_MARKET_START.slice(0, 7), supplyPeriodIds: [] } })
    expect(items[0].ids).not.toHaveProperty('normalizedValueId')
    expect(items[0].ids.reasonCodes).toContain('supply_period_missing')
    S.summerFirst = rows
    S.summerItems = items
  })

  it('(d) rerun of the same E66 is idempotent: same states, no duplicate values, no duplicate open item', async () => {
    must(S.summer && S.summerFirst && S.summerItems, 'summer_case_missing')
    const { f, received } = S.summer
    const result = await ingest(f, received)
    expect(result).toEqual({ error: null, returned: HOURS })
    const rows = values(f.companyId)
    expect(rows).toEqual(S.summerFirst)
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.metering_values WHERE company_id=${literal(f.companyId)}`)).toBe(HOURS)
    expect(openItems(f.companyId)).toEqual(S.summerItems)
  })

  it('(c) tenant isolation: the other tenant is unchanged by these ingests and its values cannot be read or gated in this tenant', async () => {
    must(S.summer, 'tenant_a_summer_supply_missing: case (a) did not create tenant A')
    // Tenant B is (b)'s tenant when (b) created it; otherwise (c) creates its own B (needs no B billing outcome).
    const createdHere = !S.winter
    const b = (await winterTenant()).f
    const a = S.summer.f
    must(S.winterSnapshot, 'tenant_b_snapshot_missing')
    expect(values(b.companyId).length, 'tenant B has stored values').toBeGreaterThan(0)
    // Unchanged by A's ingest and rerun (B created before them) or by the denied attempts below.
    if (!createdHere) expect(tenantSnapshot(b.companyId)).toEqual(S.winterSnapshot)
    const bRaw = await supabaseService.from('metering_values').select('*').eq('company_id', b.companyId).limit(1).single()
    must(!bRaw.error && bRaw.data, `tenant_b_value_unreadable:${bRaw.error?.message}`)
    const bValue = bRaw.data as unknown as MeteringValueRow
    // Tenant A's readiness evaluation of B's value: B's normalized revision is not visible under A.
    await expect(updateMeterValueBillingReadiness({ meterValue: { ...bValue, company_id: a.companyId }, sourceMessageId: S.summer.received.source.id }))
      .rejects.toThrow('normalized_metering_current_revision_missing')
    // Tenant A's gate write against B's value ids is refused by the database.
    const bNormalized = values(b.companyId).find(row => row.source_metering_value_id === bValue.id)
    must(bNormalized, 'tenant_b_normalized_missing')
    const refused = await supabaseService.rpc('gridex_set_metering_billing_gate', { p_company_id: a.companyId, p_metering_value_id: bValue.id, p_normalized_value_id: bNormalized.id,
      p_gate: { supply_period_id: S.summer.periodId, billing_status: 'blocked', billing_gate_status: 'blocked', billing_gate_reasons: [], billing_gate_snapshot: {}, billing_gate_evaluated_at: new Date().toISOString() } })
    expect(refused.error).not.toBeNull()
    expect(tenantSnapshot(b.companyId)).toEqual(S.winterSnapshot)
    // Tenant A's values carry only A's own supply period; the unmatched hour before market start carries none.
    expect(values(a.companyId).every(row => row.supply_period_id === S.summer!.periodId || (row.period_start === BEFORE_MARKET_START && row.supply_period_id === null))).toBe(true)
  })

  it('(f) the hour before market start is never billed: the September underlay excludes it and no invoice row exists', async () => {
    must(S.summer, 'summer_case_missing')
    const { f, periodId } = S.summer
    await generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: '2026-09', createdBy: f.actorUserId })
    const billed = sql<Array<{ start: string; supply: string | null }>>(`SELECT coalesce(jsonb_agg(jsonb_build_object('start',to_char(i.period_start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'supply',u.supply_period_id) ORDER BY i.period_start),'[]')
      FROM public.billing_underlay_items i JOIN public.billing_underlays u ON u.id=i.billing_underlay_id AND u.company_id=i.company_id WHERE i.company_id=${literal(f.companyId)}`)
    expect(billed.map(row => row.start)).not.toContain(BEFORE_MARKET_START)
    expect(billed.every(row => row.start >= MARKET_START && row.supply === periodId)).toBe(true)
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.invoice_export_items WHERE company_id=${literal(f.companyId)}`)).toBe(0)
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.customer_invoices WHERE company_id=${literal(f.companyId)}`)).toBe(0)
    expect(values(f.companyId).find(row => row.period_start === BEFORE_MARKET_START)).toMatchObject({ billing_status: 'pending_match', supply_period_id: null })
  })
  it('(g) value inside a supply period without a qualified supply source: the database refuses (23514), the value is blocked/supply_source_unqualified, ingest completes, one billing_gate_blocked item', async () => {
    // Confirmed by the grid owner (Z04 processed, normal_switch_confirmations exists) but never activated: no normal_supply_activations row,
    // so gridex_received_sources.billing_supply_basis_v1 returns NULL and gridex_set_metering_billing_gate raises
    // billing_gate_qualified_supply_source_required (ERRCODE 23514) from its function body for an eligible gate. The TS gate cannot see this.
    const { f, periodId } = await activatedSupply(WINTER_START, false)
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM gridex_received_sources.normal_supply_activations WHERE company_id=${literal(f.companyId)}`)).toBe(0)
    S.unqualified = f.companyId
    const received = await receiveHourlyE66(f, 2026, 10, 28)
    expect(received.readIn).toBe(HOURS)
    expect(await ingest(f, received)).toEqual({ error: null, returned: HOURS })
    const rows = values(f.companyId)
    expect(rows).toHaveLength(HOURS)
    expect(tally(rows)).toEqual({ 'blocked/blocked': HOURS })
    expect(rows.every(row => row.supply_period_id === periodId && row.reasons.includes('supply_source_unqualified'))).toBe(true)
    const items = openItems(f.companyId)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ issue_type: 'billing_gate_blocked', ids: { meteringPointId: f.pointId, supplyPeriodIds: [periodId], reasonCodes: ['supply_source_unqualified'] } })
  })
  it('(h) several values in one call: same rows as one by one, a refusal per value, and another company\'s value stops the whole call', async () => {
    must(S.winter && S.summer, 'previous_cases_missing')
    const companyId = S.winter.f.companyId
    type Value = { meteringId: string; normalizedId: string; gate: Record<string, unknown> }
    const stored = (company: string) => sql<Value[]>(`SELECT jsonb_agg(jsonb_build_object('meteringId',m.id,'normalizedId',n.id,'gate',jsonb_strip_nulls(jsonb_build_object(
      'customer_id',m.customer_id,'supply_period_id',m.supply_period_id,'source_message_id',n.source_message_id,'billing_status',m.billing_status,'billing_gate_status',m.billing_gate_status,
      'billing_gate_reasons',m.billing_gate_reasons,'billing_gate_snapshot',m.billing_gate_snapshot,'billing_gate_evaluated_at',m.billing_gate_evaluated_at))) ORDER BY m.period_start)
      FROM public.metering_values m JOIN public.normalized_metering_values n ON n.company_id=m.company_id AND n.source_metering_value_id=m.id AND n.revision_status='current' WHERE m.company_id=${literal(company)} AND m.supply_period_id IS NOT NULL`)
    const rows = (company: string) => sql<string>(`SELECT to_jsonb(md5(string_agg((to_jsonb(m)-'updated_at')::text||(to_jsonb(n)-'updated_at')::text,',' ORDER BY m.id)))
      FROM public.metering_values m JOIN public.normalized_metering_values n ON n.source_metering_value_id=m.id WHERE m.company_id=${literal(company)}`)
    const together = (company: string, p_values: unknown[]) => (supabaseService.rpc as unknown as (name: string, args: unknown) => PromiseLike<{ data: Array<{ saved?: unknown; refused?: { code: string; message: string } }>; error: { code: string } | null }>)
      .call(supabaseService, 'gridex_set_metering_billing_gates_v1', { p_company_id: company, p_values })

    const own = stored(companyId)
    expect(own).toHaveLength(HOURS)
    const receipts: unknown[] = []
    for (const value of own) {
      const one = await supabaseService.rpc('gridex_set_metering_billing_gate', { p_company_id: companyId, p_metering_value_id: value.meteringId, p_normalized_value_id: value.normalizedId, p_gate: value.gate as never })
      expect(one.error).toBeNull()
      receipts.push(one.data)
    }
    const oneByOne = rows(companyId)
    const all = await together(companyId, own)
    expect(all.error).toBeNull()
    expect(all.data.map(answer => answer.saved)).toEqual(receipts)
    expect(rows(companyId)).toBe(oneByOne)

    // Another company's value, two supply periods or an oversized call stop everything. Nothing is saved.
    const foreign = stored(S.summer.f.companyId)[0]
    const changed = own.map(value => ({ ...value, gate: { ...value.gate, billing_gate_evaluated_at: '2027-01-01T00:00:00Z' } }))
    const theirs = rows(S.summer.f.companyId)
    expect((await together(companyId, [...changed.slice(0, 3), { ...foreign, gate: changed[0].gate }])).error).toMatchObject({ code: 'P0002', message: 'billing_source_value_missing' })
    // Another company's meter row together with this company's own value stops the call with the same answer as the single writer gives.
    const alone = await supabaseService.rpc('gridex_set_metering_billing_gate', { p_company_id: companyId, p_metering_value_id: foreign.meteringId, p_normalized_value_id: changed[0].normalizedId, p_gate: changed[0].gate as never })
    const mixed = await together(companyId, [{ ...changed[0], meteringId: foreign.meteringId }, changed[1]])
    expect(mixed.error).toMatchObject({ code: 'P0001', message: 'billing_gate_value_scope_mismatch' })
    expect(alone.error).toMatchObject({ code: 'P0001', message: 'billing_gate_value_scope_mismatch' })
    expect(rows(companyId)).toBe(oneByOne)
    expect(rows(S.summer.f.companyId)).toBe(theirs)
    expect((await together(companyId, [changed[0], { ...changed[1], gate: { ...changed[1].gate, supply_period_id: null } }])).error?.code).toBe('22023')
    expect((await together(companyId, [changed[0], changed[0]])).error?.code).toBe('22023')
    expect((await together(companyId, Array.from({ length: 65 }, () => changed[0]))).error?.code).toBe('22023')
    expect(rows(companyId)).toBe(oneByOne)

    // A supply period without a qualified source refuses each value by itself, as the single call does.
    const refusedCompany = S.unqualified
    must(refusedCompany, 'unqualified_case_missing')
    const before = rows(refusedCompany)
    const eligible = stored(refusedCompany).map(value => ({ ...value, gate: { ...value.gate, billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_reasons: [] } }))
    const refused = await together(refusedCompany, eligible)
    expect(refused.error).toBeNull()
    expect(refused.data.map(answer => `${answer.refused?.code} ${answer.refused?.message}`)).toEqual(Array(HOURS).fill('23514 billing_gate_qualified_supply_source_required'))
    expect(rows(refusedCompany)).toBe(before)

    expect(sql<string[]>(`SELECT coalesce(jsonb_agg(r.rolname ORDER BY 1),'[]') FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role') AND has_function_privilege(r.oid,'public.gridex_set_metering_billing_gates_v1(uuid,jsonb)','execute')`)).toEqual(['service_role'])
  })
  // (e) Any other database refusal still aborts: asserted at unit level in
  // __tests__/billing-gate-unqualified-supply-source.test.ts ('still fails on any other database refusal');
  // there is no clean native way to make the database raise a different refusal for an otherwise valid value.
})
