// Mätning av regler i läget logg, per bolag (tabellen ediel_rule_log_measurements).
//
// En regel i läget logg utvärderas vid mottagning men styr varken kvittens eller
// affärseffekt. Här sparas utfallet så att ägaren kan se hur ofta regeln hade
// avvisat ett meddelande innan den slås om till läget aktiv. Bara metadata sparas:
// regel-id, bolag, motpart, meddelandetyp, tidpunkt, utfall och felkod.
//
// Sparandet kastar aldrig: ett databasfel får inte ändra kvittensen eller
// affärseffekten för meddelandet som mättes.

import { IncompleteReadError, readAllRows } from '@/lib/db/completeRead'
import * as edielDb from '@/lib/ediel/db'
import { tenantDb } from '@/lib/supabase/tenantDb'

export const EDIEL_RULE_LOG_TABLE = 'ediel_rule_log_measurements'
export const EDIEL_RULE_LOG_PERIODS = [7, 14, 28] as const
export type EdielRuleLogPeriod = (typeof EDIEL_RULE_LOG_PERIODS)[number]
export type EdielRuleLogOutcome = 'would_reject' | 'passed'

const RULE_ID = /^[A-Z0-9][A-Z0-9-]{0,119}$/

export type EdielRuleLogMessage = {
  readonly id: string
  readonly company_id?: string | null
  readonly message_code: string
  readonly sender_ediel_id?: string | null
}

export type EdielRuleLogRow = {
  readonly ediel_message_id: string
  readonly rule_id: string
  readonly counterparty: string | null
  readonly message_code: string
  readonly outcome: EdielRuleLogOutcome
  readonly error_code: string
  readonly measured_at: string
}

/**
 * Rader för ett meddelande. En bedömd regel utan underkänt utfall blir `passed`;
 * varje underkänt utfall blir `would_reject` med felkoden (regelns vidFel).
 * Dubbletter (samma regel och felkod) slås ihop.
 */
export function edielRuleLogRows(input: {
  message: EdielRuleLogMessage
  bedomda: readonly string[]
  underkanda: readonly { readonly ruleId: string; readonly vidFel: string }[]
  measuredAt: string
}): EdielRuleLogRow[] {
  const bas = {
    ediel_message_id: input.message.id,
    counterparty: input.message.sender_ediel_id?.trim().slice(0, 64) || null,
    message_code: String(input.message.message_code).trim().slice(0, 16),
    measured_at: input.measuredAt,
  }
  const rader = new Map<string, EdielRuleLogRow>()
  const underkandaRegler = new Set<string>()
  for (const u of input.underkanda) {
    if (!RULE_ID.test(u.ruleId)) continue
    underkandaRegler.add(u.ruleId)
    const error_code = u.vidFel.trim().slice(0, 64)
    rader.set(`${u.ruleId}\u0000${error_code}`, { ...bas, rule_id: u.ruleId, outcome: 'would_reject', error_code })
  }
  for (const ruleId of input.bedomda) {
    if (!RULE_ID.test(ruleId) || underkandaRegler.has(ruleId)) continue
    rader.set(`${ruleId}\u0000`, { ...bas, rule_id: ruleId, outcome: 'passed', error_code: '' })
  }
  return [...rader.values()]
}

export type EdielRuleLogRecordResult = { readonly status: 'recorded' | 'skipped' | 'failed'; readonly rows: number }
/** Skrivare i bolaget; standard är insertEdielRuleLogMeasurements (tenantDb). */
export type EdielRuleLogWriter = (companyId: string, rows: readonly Record<string, unknown>[]) => Promise<{ error: unknown }>
const defaultWriter: EdielRuleLogWriter = (companyId, rows) => edielDb.insertEdielRuleLogMeasurements(companyId, rows)

/** Sparar mätningen i meddelandets bolag. Kastar aldrig. */
export async function recordEdielRuleLogMeasurements(
  input: { message: EdielRuleLogMessage; bedomda: readonly string[]; underkanda: readonly { readonly ruleId: string; readonly vidFel: string }[]; measuredAt?: string },
  write: EdielRuleLogWriter = defaultWriter,
): Promise<EdielRuleLogRecordResult> {
  try {
    const companyId = input.message.company_id?.trim()
    if (!companyId || !input.message.message_code) return { status: 'skipped', rows: 0 }
    const rows = edielRuleLogRows({ ...input, measuredAt: input.measuredAt ?? new Date().toISOString() })
    if (!rows.length) return { status: 'skipped', rows: 0 }
    const result = await write(companyId, rows as unknown as Record<string, unknown>[])
    if (result?.error) {
      console.warn('[ediel] rule_log_measurement_failed', { messageId: input.message.id })
      return { status: 'failed', rows: 0 }
    }
    return { status: 'recorded', rows: rows.length }
  } catch {
    console.warn('[ediel] rule_log_measurement_failed', { messageId: input.message.id })
    return { status: 'failed', rows: 0 }
  }
}

export type EdielRuleLogStoredRow = {
  readonly company_id: string
  readonly ediel_message_id: string
  readonly rule_id: string
  readonly counterparty: string | null
  readonly outcome: EdielRuleLogOutcome
  readonly error_code: string
  readonly measured_at: string
}

export type EdielRuleLogSummary = {
  readonly ruleId: string
  /** Antal bedömda meddelanden. */
  readonly assessed: number
  /** Antal meddelanden som regeln hade avvisat. */
  readonly wouldReject: number
  readonly rejectShare: number
  readonly byCounterparty: readonly { readonly counterparty: string; readonly wouldReject: number }[]
  readonly byErrorCode: readonly { readonly errorCode: string; readonly wouldReject: number }[]
  /** Senaste exempel, bara meddelande-id. */
  readonly latestMessageIds: readonly string[]
}

const fordelning = (m: Map<string, Set<string>>) =>
  [...m.entries()].map(([k, s]) => [k, s.size] as const).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))

/**
 * Sammanställning per regel. Ett meddelande räknas en gång per regel även om
 * regeln underkände det med flera felkoder. Sorteras på andel "skulle avvisa".
 */
export function aggregateEdielRuleLog(rows: readonly EdielRuleLogStoredRow[], latestLimit = 5): EdielRuleLogSummary[] {
  type Acc = { assessed: Set<string>; reject: Set<string>; party: Map<string, Set<string>>; code: Map<string, Set<string>>; latest: Map<string, string> }
  const perRule = new Map<string, Acc>()
  for (const r of rows) {
    const key = `${r.company_id}:${r.ediel_message_id}`
    const acc = perRule.get(r.rule_id) ?? { assessed: new Set(), reject: new Set(), party: new Map(), code: new Map(), latest: new Map() }
    perRule.set(r.rule_id, acc)
    acc.assessed.add(key)
    if (r.outcome !== 'would_reject') continue
    acc.reject.add(key)
    const party = r.counterparty ?? 'okänd'
    acc.party.set(party, (acc.party.get(party) ?? new Set()).add(key))
    acc.code.set(r.error_code || 'okänd', (acc.code.get(r.error_code || 'okänd') ?? new Set()).add(key))
    const prev = acc.latest.get(r.ediel_message_id)
    if (!prev || prev < r.measured_at) acc.latest.set(r.ediel_message_id, r.measured_at)
  }
  return [...perRule.entries()].map(([ruleId, a]) => ({
    ruleId,
    assessed: a.assessed.size,
    wouldReject: a.reject.size,
    rejectShare: a.assessed.size ? a.reject.size / a.assessed.size : 0,
    byCounterparty: fordelning(a.party).map(([counterparty, wouldReject]) => ({ counterparty, wouldReject })),
    byErrorCode: fordelning(a.code).map(([errorCode, wouldReject]) => ({ errorCode, wouldReject })),
    latestMessageIds: [...a.latest.entries()].sort((x, y) => (x[1] < y[1] ? 1 : x[1] > y[1] ? -1 : 0)).slice(0, latestLimit).map(([id]) => id),
  })).sort((x, y) => y.rejectShare - x.rejectShare || y.wouldReject - x.wouldReject || (x.ruleId < y.ruleId ? -1 : 1))
}

export function isEdielRuleLogPeriod(value: unknown): value is EdielRuleLogPeriod {
  return EDIEL_RULE_LOG_PERIODS.includes(Number(value) as EdielRuleLogPeriod)
}

const MAX_ROWS = 100_000
const COLUMNS = 'id,company_id,ediel_message_id,rule_id,counterparty,outcome,error_code,measured_at'

/**
 * Läser och sammanställer mätningen för perioden. Ett bolag läser alltid via
 * tenantDb (bolagsfilter i omslaget). Bara plattformsadmin får `allCompanies`.
 */
export async function readEdielRuleLogSummary(
  input: { companyId: string; periodDays: EdielRuleLogPeriod; now?: Date; allCompanies?: { isPlatformAdmin: true } },
  db: typeof tenantDb = tenantDb,
): Promise<{ summaries: EdielRuleLogSummary[]; truncated: boolean }> {
  if (!isEdielRuleLogPeriod(input.periodDays)) throw new Error('ediel_rule_log_period_invalid')
  const since = new Date((input.now ?? new Date()).getTime() - input.periodDays * 86_400_000).toISOString()
  const scoped = db(input.companyId)
  type Rows = PromiseLike<{ data: unknown; error: unknown }>
  type Period = { gte: (c: string, v: string) => { order: (c: string, o: { ascending: boolean }) => { order: (c: string) => { range: (from: number, to: number) => Rows } } } }
  try {
    const rows = await readAllRows<EdielRuleLogStoredRow & { id?: string }>((from, to) => {
      const query = (input.allCompanies?.isPlatformAdmin === true
        ? scoped.unscoped().from(EDIEL_RULE_LOG_TABLE).select(COLUMNS)
        : scoped.from(EDIEL_RULE_LOG_TABLE).select(COLUMNS)) as unknown as Period
      return query.gte('measured_at', since).order('measured_at', { ascending: false }).order('id').range(from, to)
    }, { pageSize: 1000, maxRows: MAX_ROWS + 1000 })
    return { summaries: aggregateEdielRuleLog(rows), truncated: false }
  } catch (error) {
    if (error instanceof IncompleteReadError) return { summaries: [], truncated: true }
    throw new Error('ediel_rule_log_read_failed')
  }
}

type Matning = { readonly ruleId: string; readonly vidFel: string }

/**
 * Sparar ett mottaget meddelandes logg-utfall ur runtime (regelMatning och
 * regelBedomda) och eventuella separat mätta regler. Kastar aldrig.
 */
export function recordRuntimeRuleLog(
  message: EdielRuleLogMessage,
  runtime: { readonly regelMatning?: readonly Matning[]; readonly regelBedomda?: readonly string[] },
  extra: { readonly bedomda?: readonly string[]; readonly underkanda?: readonly Matning[] } = {},
  write: EdielRuleLogWriter = defaultWriter,
): Promise<EdielRuleLogRecordResult> {
  return recordEdielRuleLogMeasurements({ message,
    bedomda: [...(runtime.regelBedomda ?? []), ...(extra.bedomda ?? [])],
    underkanda: [...(runtime.regelMatning ?? []), ...(extra.underkanda ?? [])] }, write)
}

/**
 * Sparar ett mottaget PRODAT-meddelandes logg-utfall ur den kanoniska
 * runtime-beslutet (prodatRegelMatning). Beslutet läses bara. Kastar aldrig.
 */
export async function recordCanonicalProdatRuleLog(
  message: EdielRuleLogMessage & { readonly message_received_at?: string | null },
  decision: { readonly prodatRegelMatning?: { readonly bedomda: readonly string[]; readonly underkanda: readonly Matning[] } },
  write: EdielRuleLogWriter = defaultWriter,
): Promise<EdielRuleLogRecordResult> {
  const matning = decision.prodatRegelMatning
  if (!matning) return { status: 'skipped', rows: 0 }
  return recordEdielRuleLogMeasurements({ message, bedomda: matning.bedomda, underkanda: matning.underkanda,
    measuredAt: message.message_received_at ?? undefined }, write)
}
