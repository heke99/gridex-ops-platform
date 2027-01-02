// r4456: 13.7 NY.54. The local equivalent of the native invoice fixture's E66 source.
// SQL for the synthetic network operator is collected and executed only in PGlite.
import { uninterrupted, type RunStage } from './restartAfterCommit'
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { registerUtiltsIssuer, seedUtiltsIssuerHistoryGround, recordUtiltsFinalRuntime, recordUtiltsTechnicalReception } from '@/scripts/helpers/utiltsConsumptionParties'
import { energyHandoffMessage } from '@/__tests__/helpers/utiltsObservationHandoff'
import { utiltsNativeSourceFixture, utiltsRecountUnt, utiltsTestEnvironmentWire } from '@/__tests__/helpers/utiltsNativeSourceFixture'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { buildUtiltsTransactionPersistencePayload, persistUtiltsTransactionResults, type UtiltsBoundPersistenceInput } from '@/lib/ediel/utilts/transactionPersistence'
import { ingestBoundUtiltsMetering } from '@/lib/ediel/utilts/consumptionSinks'
import { supabaseService } from '@/lib/supabase/service'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
export function must(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
type Ground = { companyId: string; actorUserId: string; customerId: string; siteId: string; pointId: string; gridId: string; external: string; receiver: string; sender: string; agent: string }
const literal = (v: unknown) => "'" + String(v).replaceAll("'", "''") + "'"

export async function setupMeters(db: PGlite) {
  const projection = readFileSync('supabase/migrations/20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql', 'utf8')
  await db.exec(projection.match(/DO \$register_swedish_utilts25a5\$[\s\S]*?END \$register_swedish_utilts25a5\$;/)![0])
  await db.exec(readFileSync('supabase/migrations/20261022100000_ediel_swedish_utilts25a5_inbound_state_capability.sql', 'utf8'))
}
// ---- Stockholm calendar geometry (Intl only, no app code) ----
function stockholmOffsetMinutes(utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs))
  const get = (type: string) => Number(parts.find(part => part.type === type)!.value)
  return Math.round((Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - Math.floor(utcMs / 1000) * 1000) / 60000)
}
const pad2 = (value: number) => String(value).padStart(2, '0')
/** UTC instant of local (Stockholm) 00:00 on the given civil date (day may overflow into the next month). */
function localMidnightUtc(year: number, month: number, day: number): number {
  const naive = Date.UTC(year, month - 1, day)
  const guess = naive - stockholmOffsetMinutes(naive) * 60000
  return naive - stockholmOffsetMinutes(guess) * 60000
}
function offsetAtLocalNoon(year: number, month: number, day: number): number {
  const naive = Date.UTC(year, month - 1, day, 12)
  return stockholmOffsetMinutes(naive - stockholmOffsetMinutes(naive) * 60000)
}
/** Canonical UTILTS decimal (no trailing zeros) for one synthetic hourly quantity, 0.2-0.43 kWh. */
const hourQuantity = (hour: number) => String((200 + hour * 10) / 1000)
const edifactOffset = (minutes: number) => `${minutes < 0 ? '-' : '+'}${pad2(Math.floor(Math.abs(minutes) / 60))}${pad2(Math.abs(minutes) % 60)}`

/** One synthetic UTILTS E66 with one hourly value (DTM+354:1:805) per hour of the local civil day (23/24/25), issued by the fixture's grid owner. */
export function hourlyDayWire(f: Ground, year: number, month: number, day: number, custom?: (hour: number) => string, lateDelivery = false, quarter = false, followingDayKwh?: number, marketDay = false) {
  const quantity = custom ?? hourQuantity
  // En svensk avsändare anger +0100 hela året (SIM-11). Tidpunkterna är desamma, bara skrivsättet räknas om.
  const offset = 60, localOffset = offsetAtLocalNoon(year, month, day)
  const base = energyHandoffMessage('2026-10-01', f.companyId)
  const lines = base.raw_payload!.split('\n')
  const at = lines.findIndex(entry => entry.startsWith('SEQ+'))
  // The local civil day in UTC (23, 24 or 25 hours), written in the single fixed offset of local noon.
  // Marknadsdygnet börjar 00:00 i normaltid hela året, på sommaren 01:00 svensk tid.
  const midnight = marketDay ? (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) - 3600_000 : localMidnightUtc
  const civilStart = midnight(year, month, day), civilEnd = midnight(year, month, day + (followingDayKwh === undefined ? 1 : 2))
  if (lateDelivery) must(civilEnd <= Date.now(), 'E66 delivery requested before the end of the measured day')
  const step = quarter ? 900_000 : 3600_000
  const intervals = Math.round((civilEnd - civilStart) / step)
  if (lateDelivery) must(civilEnd <= Date.now(), 'E66 delivery requested before the end of the measured day')
  const stampAt = (utcMs: number) => { const d = new Date(utcMs + offset * 60000); return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}` }
  const startStamp = stampAt(civilStart), endStamp = stampAt(civilEnd)
  const txRef = `H${createHash('sha256').update(`${f.companyId}:${f.external}:${year}-${month}-${day}${custom ? `:${Array.from({ length: 25 }, (_, hour) => custom(hour)).join(',')}` : ''}`).digest('hex').slice(0, 15).toUpperCase()}`
  const sourceId = randomUUID()
  const nextDay = new Date(civilEnd + localOffset * 60000).toISOString().slice(0, 10).replaceAll('-', '')
  const plannedMs = Date.UTC(Number(nextDay.slice(0, 4)), Number(nextDay.slice(4, 6)) - 1, Number(nextDay.slice(6, 8)), 6, 0) - localOffset * 60000
  // A late delivery (historical period sent today) carries today's document time instead of the planned next morning.
  const documentLocal = new Date((lateDelivery ? Math.max(civilEnd, Date.now() - 120000) : Math.min(plannedMs, Date.now() - 120000)) + offset * 60000)
  const documentStamp = `${documentLocal.getUTCFullYear()}${pad2(documentLocal.getUTCMonth() + 1)}${pad2(documentLocal.getUTCDate())}${pad2(documentLocal.getUTCHours())}${pad2(documentLocal.getUTCMinutes())}`
  const head = lines.slice(0, at).map(entry => entry
    .replace("DTM+735:?+0200:406'", `DTM+735:?${edifactOffset(offset)}:406'`)
    .replace(/DTM\+137:\d{12}:203/, `DTM+137:${documentStamp}:203`)
    .replace('202607010000202607010015:719', `${startStamp}${endStamp}:719`)
    // A late delivery is a newer version: its registration time (DTM+597) is the sending time, not the period end.
    .replace('DTM+597:202607010020:203', `DTM+597:${lateDelivery ? documentStamp : endStamp}:203`)
    .replace("DTM+354:15:806'", quarter ? "DTM+354:15:806'" : "DTM+354:1:805'")
    .replace('IDE+24+GRIDEX2607E66001', `IDE+24+${txRef}`)
    .replace('735999260731000007', f.external)
    .replace(/^(UNB\+UNOC:3\+[^+]*\+[^+]*\+)260831:1811/, `$1${documentStamp.slice(2, 8)}:${documentStamp.slice(8, 12)}`)
    .replace(/(BGM\+[^+']*\+)[^+']+/, `$1M${sourceId.replaceAll('-', '').slice(0, 20)}`)
    .replaceAll('+91100:ZZ+', `+${f.receiver}:ZZ+`).replaceAll('NAD+MS+91100:', `NAD+MS+${f.receiver}:`)
    .replaceAll('+21660:ZZ+', `+${f.agent}:ZZ+`).replaceAll('NAD+MR+21660:', `NAD+MR+${f.sender}:`))
  const handover = localMidnightUtc(year, month, day + 1)
  const observations: string[] = []
  for (let hour = 0; hour < intervals; hour++) observations.push(`SEQ++${hour + 1}'`, `QTY+136:${followingDayKwh !== undefined && civilStart + hour * step >= handover ? followingDayKwh : quantity(hour)}'`, `DTM+597:${stampAt(civilStart + hour * step)}:203'`, "STS+7++21::260'")
  const fixture = utiltsNativeSourceFixture(utiltsRecountUnt(utiltsTestEnvironmentWire([...head, ...observations, "UNT+0+1'", lines[lines.length - 1]].join('\n'))), sourceId)
  const receivedMs = Date.UTC(Number(nextDay.slice(0, 4)), Number(nextDay.slice(4, 6)) - 1, Number(nextDay.slice(6, 8)), 6, 30) - localOffset * 60000
  return { sourceId, raw: fixture.raw, parsed: fixture.parsed, receivedAt: new Date(lateDelivery ? Math.max(civilEnd, Date.now() - 60000) : Math.min(receivedMs, Date.now() - 60000)).toISOString() }
}


export type MeterOptions = { runStage?: RunStage; production?: boolean; quarter?: boolean; followingDayKwh?: number; capture?: (replay: () => Promise<number>) => void }
export async function meterDay(db: PGlite, f: Ground, date: string, kwh: number, options: MeterOptions = {}) {
  const [year, month, day] = date.split('-').map(Number)
  const dataRequestId = randomUUID()
  const statements: string[] = []
  const sql = <T,>(entry: string): T => { statements.push(entry); return undefined as T }
  sql(`INSERT INTO public.grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope) VALUES(${[dataRequestId, f.companyId, f.customerId, f.siteId, f.pointId, f.gridId].map(literal).join(',')},'billing_underlay')`)
  const dataRequest = { id: dataRequestId, company_id: f.companyId, customer_id: f.customerId, site_id: f.siteId, metering_point_id: f.pointId, grid_owner_id: f.gridId, request_scope: 'billing_underlay', response_payload: {} } as GridOwnerDataRequestRow
  registerUtiltsIssuer(sql, literal, f.receiver, f.actorUserId)

  const wire = hourlyDayWire(f, year, month, day, () => String(kwh), true, options.quarter, options.followingDayKwh)
  if (options.production) wire.raw = wire.raw.replaceAll('CAV+E17', 'CAV+E18')
  sql(`INSERT INTO public.ediel_messages(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,grid_owner_data_request_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,message_received_at,execution_context_snapshot,application_reference,sender_ediel_id,receiver_ediel_id,interchange_reference,canonical_rule_pack_id,rule_profile_key,rule_profile_version_id,rule_profile_version,rule_pack_checksum,rule_pack_snapshot)
     SELECT ${literal(wire.sourceId)},${[f.companyId, f.customerId, f.siteId, f.pointId, f.gridId, dataRequestId].map(literal).join(',')},'test','inbound','edifact','UTILTS','E66','received',${literal(wire.raw)},'{}',${literal(wire.receivedAt)},'{}',${literal(wire.parsed.applicationReference)},${literal(f.receiver)},${literal(f.agent)},${literal(wire.parsed.interchangeReference)},pack.id,profile.profile_key,profile.id,pack.guide_version||':r'||pack.guide_revision,pack.source_hash,profile.profile
     FROM public.ediel_message_profiles profile JOIN public.ediel_rule_packs pack ON pack.id=profile.rule_pack_id WHERE profile.message_code='E66' AND profile.direction IN ('inbound','both') AND profile.is_enabled ORDER BY profile.profile_key LIMIT 1;`)
  seedUtiltsIssuerHistoryGround(sql, literal, wire.sourceId, f.actorUserId)
  for (const statement of statements) await db.exec(statement)
  const read = await supabaseService.from('ediel_messages').select('*').eq('id', wire.sourceId).single()
  must(!read.error && read.data, `utilts_source_unreadable:${read.error?.message}`)
  const source = read.data as unknown as EdielMessageRow
  const stage = options.runStage ?? uninterrupted
  await stage('E66-reception', () => recordUtiltsTechnicalReception(source, f.actorUserId))
  const runtime = await stage('E66-runtime', () => recordUtiltsFinalRuntime(source))
  must(runtime.validation.ok, `utilts_runtime_not_ok:${JSON.stringify(runtime.validation.issues).slice(0, 800)}`)
  const matches = runtime.facts.transactions.map(t => ({ transactionReference: t.transactionId, meteringPointId: f.pointId, customerId: f.customerId, siteId: f.siteId, gridOwnerId: f.gridId, externalMeteringPointId: t.meterPointId, externalGridAreaId: t.gridAreaId, matchStatus: 'matched' as const }))
  // Scope the synthetic request to the requested Stockholm day, independently of the response.
  const sentRequestPeriod = {
    from: new Date(localMidnightUtc(year, month, day)).toISOString(),
    until: new Date(localMidnightUtc(year, month, day + (options.followingDayKwh === undefined ? 1 : 2))).toISOString(),
  }
  const contracts = await stage('E66-contracts', () => prepareUtiltsConsumptionContracts({ message: source, runtime, policy: resolveCanonicalMessagePolicy(source)!, matches, dataRequest, sentRequestPeriod, fallback: { customerId: f.customerId, siteId: f.siteId, meteringPointId: f.pointId, gridOwnerId: f.gridId }, allowConsumption: true }))
  const persistInput: UtiltsBoundPersistenceInput & { actorUserId: string } = {
    actorUserId: f.actorUserId, companyId: f.companyId, environment: source.environment, sourceMessageId: source.id, messageCode: source.message_code!, rawPayload: source.raw_payload!, contracts,
    transactions: buildUtiltsTransactionPersistencePayload({ messageCode: source.message_code, transactions: runtime.facts.transactions, rawSegments: runtime.facts.rawSegments, dispositions: runtime.transactionDispositions, matches })
  }
  const outcomes = await stage('E66-transactions', () => persistUtiltsTransactionResults(persistInput))
  must(outcomes.length > 0, 'utilts_no_outcomes')

  const replay = async () => (await ingestBoundUtiltsMetering({ actorUserId: f.actorUserId, message: source, boundOutcomes: outcomes })).length
  options.capture?.(replay)
  return { source: source.id, count: await stage('E66-metering', replay) }
}
