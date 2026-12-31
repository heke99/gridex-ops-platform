// Shared native fixture for the invoice chain suites: real Z03/Z04 supply activation and real UTILTS E66 ingestion
// (copied from billing-gate-unqualified-supply-source-native.test.ts, unchanged logic, exported).
import { createHash, randomUUID } from 'node:crypto'
import { vi } from 'vitest'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import nodemailer from 'nodemailer'
import { seedNormalSwitchNativeFixture, seedAdditionalSiteNormalSwitchNativeFixture, nativeSql as sql, literal } from '@/scripts/helpers/billing-normal-switch-native-fixture'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'
import { seedOriginalMailboxNative } from '@/scripts/helpers/originalMailboxNative'
import { registerUtiltsIssuer, seedUtiltsIssuerHistoryGround, recordUtiltsFinalRuntime, recordUtiltsTechnicalReception, setUtiltsReceiverRole } from '@/scripts/helpers/utiltsConsumptionParties'
import { energyHandoffMessage } from '@/__tests__/helpers/utiltsObservationHandoff'
import { guideOrderedFixtureRaw } from '@/__tests__/helpers/prodatGuideOrderedFixture'
import { line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { head } from '@/__tests__/fixtures/prodat-identity'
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
import { supabaseService } from '@/lib/supabase/service'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'

export function must(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
export type Ground = Awaited<ReturnType<typeof seedNormalSwitchNativeFixture>>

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
function hourlyDayWire(f: Ground, year: number, month: number, day: number, custom?: (hour: number) => string, lateDelivery = false) {
  const quantity = custom ?? hourQuantity
  // En svensk avsändare anger +0100 hela året (SIM-11). Tidpunkterna är desamma, bara skrivsättet räknas om.
  const offset = 60, localOffset = offsetAtLocalNoon(year, month, day)
  const base = energyHandoffMessage('2026-10-01', f.companyId)
  const lines = base.raw_payload!.split('\n')
  const at = lines.findIndex(entry => entry.startsWith('SEQ+'))
  // The local civil day in UTC (23, 24 or 25 hours), written in the single fixed offset of local noon.
  const civilStart = localMidnightUtc(year, month, day), civilEnd = localMidnightUtc(year, month, day + 1)
  const hours = Math.round((civilEnd - civilStart) / 3600_000)
  const stampAt = (utcMs: number) => { const d = new Date(utcMs + offset * 60000); return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}` }
  const startStamp = stampAt(civilStart), endStamp = stampAt(civilEnd)
  const txRef = `H${createHash('sha256').update(`${f.companyId}:${f.external}:${year}-${month}-${day}${custom ? `:${Array.from({ length: 25 }, (_, hour) => custom(hour)).join(',')}` : ''}`).digest('hex').slice(0, 15).toUpperCase()}`
  const sourceId = randomUUID()
  const nextDay = new Date(civilEnd + localOffset * 60000).toISOString().slice(0, 10).replaceAll('-', '')
  const plannedMs = Date.UTC(Number(nextDay.slice(0, 4)), Number(nextDay.slice(4, 6)) - 1, Number(nextDay.slice(6, 8)), 6, 0) - localOffset * 60000
  // A late delivery (historical period sent today) carries today's document time instead of the planned next morning.
  const documentLocal = new Date((lateDelivery ? Date.now() - 120000 : Math.min(plannedMs, Date.now() - 120000)) + offset * 60000)
  const documentStamp = `${documentLocal.getUTCFullYear()}${pad2(documentLocal.getUTCMonth() + 1)}${pad2(documentLocal.getUTCDate())}${pad2(documentLocal.getUTCHours())}${pad2(documentLocal.getUTCMinutes())}`
  const head = lines.slice(0, at).map(entry => entry
    .replace("DTM+735:?+0200:406'", `DTM+735:?${edifactOffset(offset)}:406'`)
    .replace(/DTM\+137:\d{12}:203/, `DTM+137:${documentStamp}:203`)
    .replace('202607010000202607010015:719', `${startStamp}${endStamp}:719`)
    // A late delivery is a newer version: its registration time (DTM+597) is the sending time, not the period end.
    .replace('DTM+597:202607010020:203', `DTM+597:${lateDelivery ? documentStamp : endStamp}:203`)
    .replace("DTM+354:15:806'", "DTM+354:1:805'")
    .replace('IDE+24+GRIDEX2607E66001', `IDE+24+${txRef}`)
    .replace('735999260731000007', f.external)
    .replace(/^(UNB\+UNOC:3\+[^+]*\+[^+]*\+)260831:1811/, `$1${documentStamp.slice(2, 8)}:${documentStamp.slice(8, 12)}`)
    .replace(/(BGM\+[^+']*\+)[^+']+/, `$1M${sourceId.replaceAll('-', '').slice(0, 20)}`)
    .replaceAll('+91100:ZZ+', `+${f.receiver}:ZZ+`).replaceAll('NAD+MS+91100:', `NAD+MS+${f.receiver}:`)
    .replaceAll('+21660:ZZ+', `+${f.sender}:ZZ+`).replaceAll('NAD+MR+21660:', `NAD+MR+${f.sender}:`))
  const observations: string[] = []
  for (let hour = 0; hour < hours; hour++) observations.push(`SEQ++${hour + 1}'`, `QTY+136:${quantity(hour)}'`, `DTM+597:${stampAt(civilStart + hour * 3600_000)}:203'`, "STS+7++21::260'")
  const fixture = utiltsNativeSourceFixture(utiltsRecountUnt(utiltsTestEnvironmentWire([...head, ...observations, "UNT+0+1'", lines[lines.length - 1]].join('\n'))), sourceId)
  const receivedMs = Date.UTC(Number(nextDay.slice(0, 4)), Number(nextDay.slice(4, 6)) - 1, Number(nextDay.slice(6, 8)), 6, 30) - localOffset * 60000
  return { sourceId, raw: fixture.raw, parsed: fixture.parsed, receivedAt: new Date(lateDelivery ? Date.now() - 60000 : Math.min(receivedMs, Date.now() - 60000)).toISOString() }
}

// ---- Supply: real Z03 (fixture) + synthetic grid-owner Z04 L + real activation ----
type SupplyOptions = Pick<NonNullable<Parameters<typeof seedNormalSwitchNativeFixture>[0]>, 'contractType' | 'priceComponents' | 'invoiceFeeSek' | 'external' | 'gridOwner' | 'consolidatedInvoice' | 'intakeInvoiceDeliveryMethod'>
const syntheticSmtpProvider = (email: string) => {
  vi.spyOn(nodemailer, 'createTransport').mockImplementation((() => ({ sendMail: async () => ({ accepted: [email], rejected: [], messageId: `<synthetic-${randomUUID()}@example.invalid>`, response: '250 synthetic' }) })) as unknown as typeof nodemailer.createTransport)
}
export async function activatedSupply(startDate: string, options: SupplyOptions = {}): Promise<{ f: Ground; periodId: string }> {
  for (const [name, value] of Object.entries(SMTP_ENV)) vi.stubEnv(name, value)
  const f = await seedNormalSwitchNativeFixture({ ...options, requestedStartDate: startDate, provider: syntheticSmtpProvider })
  return { f, periodId: await activateSeededSupply(f, startDate) }
}

/** A second activated site (own point, contract and supply) for the same customer in the same company as `base`. */
export async function activatedAdditionalSite(base: Ground, startDate: string, options: Omit<SupplyOptions, 'gridOwner'> = {}): Promise<{ f: Ground; periodId: string }> {
  for (const [name, value] of Object.entries(SMTP_ENV)) vi.stubEnv(name, value)
  const f = await seedAdditionalSiteNormalSwitchNativeFixture(base, { ...options, requestedStartDate: startDate, provider: syntheticSmtpProvider })
  return { f, periodId: await activateSeededSupply(f, startDate) }
}

/** The grid owner's Z04 (L) for the fixture's sent Z03, received through the mailbox and the product inbound chain, then activated. */
async function activateSeededSupply(f: Ground, startDate: string): Promise<string> {
  const smtp = assertEdielSmtpReadiness()
  const received = new Date()
  const mail = await seedOriginalMailboxNative(sql, literal, { companyId: f.companyId, reuseCompanyMailbox: true, environment: 'test', raw: buildCancellationProspectiveZ04(f, received), receivedAt: received.toISOString(), smtpFrom: smtp.from })
  const ackRoute = randomUUID(), ackProfile = randomUUID()
  // One ACK route per company and grid owner (an additional site reuses it).
  if (!sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM public.communication_routes WHERE company_id=${literal(f.companyId)} AND grid_owner_id=${literal(f.gridId)} AND route_scope='ediel_ack'))`)) sql(`INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email)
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
  const periods = await supabaseService.from('customer_supply_periods').select('id,status,start_date,contract_id').eq('company_id', f.companyId).eq('metering_point_id', f.pointId)
  must(!periods.error && periods.data?.length === 1, `supply_period_count:${periods.error?.message ?? periods.data?.length}`)
  const period = periods.data[0] as { id: string; status: string; start_date: string; contract_id: string }
  must(period.status === 'confirmed_by_grid_owner' && period.start_date === startDate && period.contract_id === f.contractId, `supply_period_state:${JSON.stringify(period)}`)
  await advanceSupplyMarketDeadlines({ actorUserId: f.actorUserId, companyId: f.companyId, limit: 10 })
  must(sql<number>(`SELECT to_jsonb(count(*)) FROM gridex_received_sources.normal_supply_activations WHERE company_id=${literal(f.companyId)} AND period_id=${literal(period.id)}`) === 1, 'supply_not_activated')
  return period.id
}

/** Another supplier takes over the fixture's point: the grid owner's unsolicited Z05 (L, reason Z22) to this company, with the
 * supply end at local 00:00 of `endDate` (the new supplier's first day), received through the mailbox and the product inbound chain
 * (canonical runtime decision, processInboundEdielMessage). The supply-end follow-up is projected by the ordinary deadline sweep. */
export async function endSupplyBySwitchZ05(f: Ground, endDate: string): Promise<{ sourceId: string }> {
  for (const [name, value] of Object.entries(SMTP_ENV)) vi.stubEnv(name, value)
  const smtp = assertEdielSmtpReadiness()
  const endWire = `${endDate.replaceAll('-', '')}0000`, li = `GO${randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase()}`
  const own: Parts[] = [...head().map(part => part[0] === 'NAD' && part[1] === 'FR' ? ['NAD', 'FR', [f.receiver, '160', 'SVK'], '', '', '', '', '', '', 'SE'] as Parts
      : part[0] === 'NAD' && part[1] === 'DO' ? ['NAD', 'DO', [f.sender, '160', 'SVK'], '', '', '', '', '', '', 'SE'] as Parts : part),
    line('1', f.external, undefined, '9'), ['DTM', ['93', endWire, '203']], ...characteristic('Z13', 'Z22'), ['RFF', ['LI', li]], ['RFF', ['Z05', f.gridAreaCode]],
    ['NAD', 'UD', [f.customerIdentity.id, f.customerIdentity.qualifier, f.customerIdentity.agency], '', 'Synthetic', 'Street', 'City', '', '12345', 'SE'],
    ['NAD', 'IT', [f.external, '', '9'], '', '', 'Street', 'Town', '', '12345', 'SE'], ['NAD', 'Z02', [f.brpEdielId, '160', 'SVK']]]
  const interchange = `I${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const received = new Date()
  const { messageTypeToken } = selectRulebookVersion({ family: 'PRODAT', code: 'Z05', asOf: received })
  const wire = guideOrderedFixtureRaw(own, 'Z05').replace('PRODAT:D:97A:UN:E2SE6A', messageTypeToken)
    .replace('+S+R+', `+${f.receiver}:14+${f.sender}:14+`).replace("++23-DDQ-PRODAT'", "++23-DDQ-PRODAT++1++1'")
    .replace(/\+I(\+\+23-DDQ-PRODAT\+\+1\+\+1')([\s\S]*UNZ\+1\+)I'/, (_, unb: string, mid: string) => `+${interchange}${unb}${mid}${interchange}'`)
  const mail = await seedOriginalMailboxNative(sql, literal, { companyId: f.companyId, reuseCompanyMailbox: true, environment: 'test', raw: wire, receivedAt: received.toISOString(), smtpFrom: smtp.from })
  const outboundMatch = await matchOutboundRequestForInbound({ companyId: f.companyId, environment: mail.environment, parsed: mail.parsed, inboundEmailMessageId: mail.inboundEmailMessageId, parseResultId: mail.parseResultId })
  const meteringPointMatch = await matchMeteringPointForInbound({ companyId: f.companyId, parsed: mail.parsed })
  const sourceId = await createInboundEdielMessage({ companyId: f.companyId, actorUserId: f.actorUserId, environment: 'test', inboundEmailMessageId: mail.inboundEmailMessageId, parseResultId: mail.parseResultId, parsed: mail.parsed, outboundMatch, meteringPointMatch })
  must(sourceId, `z05_public_birth_refused:${JSON.stringify({ outboundMatch, meteringPointMatch })}`)
  const message = await getEdielMessageById(sourceId)
  must(message && message.company_id === f.companyId && message.message_code === 'Z05', 'z05_source_unexpected')
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(message, { actorUserId: f.actorUserId })
  must([decision.syntaxDecision, decision.applicationDecision, decision.functionalDecision].every(value => value === 'accepted'), `z05_not_accepted:${JSON.stringify(decision.issues)}`)
  await processInboundEdielMessage({ actorUserId: f.actorUserId, edielMessageId: sourceId })
  await advanceSupplyMarketDeadlines({ actorUserId: f.actorUserId, companyId: f.companyId, limit: 10 })
  return { sourceId }
}

type Received = { source: EdielMessageRow; outcomes: UtiltsTransactionPersistenceResult[]; readIn: number }
/** The UTILTS processor's steps up to the metering sink: reception, final runtime, bound contracts, transaction persistence. */
/** Optional `quantity(hour)` gives the canonical UTILTS decimal per local hour (default 0.2-0.43 kWh). */
const dayRequests = new Map<string, string>()
/** `correction`: a newer version (late delivery) of an already received day, answering the same data request. */
export async function receiveHourlyE66(f: Ground, year: number, month: number, day: number, quantity?: (hour: number) => string, options: { lateDelivery?: boolean; correction?: boolean } = {}): Promise<Received> {
  const dayKey = `${f.companyId}:${f.pointId}:${year}-${month}-${day}`
  const previousRequest = options.correction ? dayRequests.get(dayKey) : undefined
  if (options.correction && !previousRequest) throw new Error('correction_without_original_day')
  const dataRequestId = previousRequest ?? randomUUID()
  if (!dayRequests.has(dayKey)) dayRequests.set(dayKey, dataRequestId)
  if (!previousRequest) sql(`INSERT INTO public.grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope) VALUES(${[dataRequestId, f.companyId, f.customerId, f.siteId, f.pointId, f.gridId].map(literal).join(',')},'billing_underlay')`)
  const dataRequest = { id: dataRequestId, company_id: f.companyId, customer_id: f.customerId, site_id: f.siteId, metering_point_id: f.pointId, grid_owner_id: f.gridId, request_scope: 'billing_underlay', response_payload: {} } as GridOwnerDataRequestRow
  registerUtiltsIssuer(sql, literal, f.receiver, f.actorUserId)
  setUtiltsReceiverRole(sql, literal, f.companyId, f.actorUserId, 'E66')
  const wire = hourlyDayWire(f, year, month, day, quantity, options.lateDelivery === true || options.correction === true)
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
  // Scope the synthetic request to the requested Stockholm day, independently of the response.
  const sentRequestPeriod = {
    from: new Date(localMidnightUtc(year, month, day)).toISOString(),
    until: new Date(localMidnightUtc(year, month, day + 1)).toISOString(),
  }
  const contracts = await prepareUtiltsConsumptionContracts({ message: source, runtime, policy: resolveCanonicalMessagePolicy(source)!, matches, dataRequest, sentRequestPeriod, fallback: { customerId: f.customerId, siteId: f.siteId, meteringPointId: f.pointId, gridOwnerId: f.gridId }, allowConsumption: true })
  const persistInput: UtiltsBoundPersistenceInput & { actorUserId: string } = { actorUserId: f.actorUserId, companyId: f.companyId, environment: source.environment, sourceMessageId: source.id, messageCode: source.message_code!, rawPayload: source.raw_payload!, contracts,
    transactions: buildUtiltsTransactionPersistencePayload({ messageCode: source.message_code, transactions: runtime.facts.transactions, rawSegments: runtime.facts.rawSegments, dispositions: runtime.transactionDispositions, matches }) }
  const outcomes = await persistUtiltsTransactionResults(persistInput)
  must(outcomes.length > 0, 'utilts_no_outcomes')
  const readIn = contracts.reduce((sum, contract) => sum + contract.observations.length, 0)
  return { source, outcomes, readIn }
}

export async function ingest(f: Ground, received: Received): Promise<{ error: string | null; returned: number | null }> {
  try {
    const stored = await ingestBoundUtiltsMetering({ actorUserId: f.actorUserId, message: received.source, boundOutcomes: received.outcomes })
    return { error: null, returned: stored.length }
  } catch (error) {
    return { error: String((error as { message?: unknown })?.message ?? error), returned: null }
  }
}

