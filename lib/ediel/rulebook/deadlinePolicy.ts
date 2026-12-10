// Tunn adapter utan egna frister: allt läses ur Ediel-regelregistret (lib/ediel/rules,
// kategori frist). Steg 6, spår 6a ersatte fristkatalogen som låg här.
//
// Filen finns bara kvar för att canonicalEdielFacade.ts importerar den, och fasadens
// blob är fastlåst i DB01:s native-kvitto (scripts/ediel-db01-current-native.config.ts,
// expectedCurrentFacade). När den befintliga native-producenten fångar om DB01 med en
// fasad som läser registret direkt tas filen bort. Inga nya anropare får importera den.

import { editionHash, evaluateRule, param, periodAt, type RuleId } from '@/lib/ediel/rules/registry'
import { stockholmDateForInstant, strictIsoDate } from '@/lib/time/stockholm'

/** Regel-id, utgåva och matrisrader för perioden som gäller vid `at`. */
export type CanonicalRuleReference = Readonly<{ ruleId: string; editionHash: string; matrisId: readonly string[] }>

export function canonicalRuleReference(ruleId: RuleId, at: Date | string): CanonicalRuleReference {
  return Object.freeze({ ruleId, editionHash: editionHash(), matrisId: Object.freeze([...periodAt(ruleId, at).matrisId]) })
}

/** Den tidigare katalogtypen. Katalogen finns inte längre; fristerna är regler i registret. */
export type CanonicalEdielDeadlineRule = CanonicalRuleReference

/** Katalogen är ersatt av regelregistret. Använd getRule/param i stället. */
export function canonicalDeadlineRuleForMessage(input: { family: string; code: string; subtype?: string | null }): CanonicalEdielDeadlineRule | null {
  throw new Error(`ediel_deadline_catalog_replaced_by_rule_registry:${input.family}:${input.code}:${input.subtype ?? '-'}`)
}

/** Katalogen är ersatt av regelregistret. Använd rulesForStage i stället. */
export function canonicalDeadlineCatalog(): readonly CanonicalEdielDeadlineRule[] {
  throw new Error('ediel_deadline_catalog_replaced_by_rule_registry')
}

/** Z02-fristen efter Z01 (Z02-SVAR-FRIST), i minuter. */
export function canonicalZ01BusinessResponseDeadlineMinutes(at: Date | string = new Date()): number {
  if (param('Z02-SVAR-FRIST', 'enhet', at) !== 'minuter') throw new Error('canonical_z01_business_response_deadline_missing')
  return param('Z02-SVAR-FRIST', 'langd', at)
}

type Fonstergrans = { readonly antal: number; readonly enhet: 'kalenderdagar' | 'manader' | 'ar' }
type FonsterRegel = 'Z03L-SANDFONSTER' | 'Z03LK-SANDFONSTER' | 'Z03C-SANDFONSTER-L' | 'Z03C-SANDFONSTER-LK' | 'Z13V-STARTFONSTER' | 'Z13VH-PERIODFONSTER'

function fonsterGrans(ruleId: FonsterRegel, key: 'fran' | 'till', at: Date): Fonstergrans | null {
  return param(ruleId, key, at) as Fonstergrans | null
}

/** Fönstrets gränser för referensdagen enligt registrets utvärderare `datumfonster`. */
function fonsterFor(ruleId: FonsterRegel, referens: string, at: Date): { tidigast: string | null; senast: string | null } {
  const utfall = evaluateRule(ruleId, { leveransstart: referens, startdatum: referens, sanddag: referens }, at).utfall
  return { tidigast: utfall.detalj?.tidigast ?? null, senast: utfall.detalj?.senast ?? null }
}

export type CanonicalSupplierSwitchSendPolicy = {
  subtype: 'L' | 'LK' | 'C'
  maxAdvanceMonths: number | null
  minimumLeadCalendarDays: number | null
  latestRelativeToStartDays: number
  calendar: 'Europe/Stockholm'
  rule: CanonicalRuleReference
}

function supplierSwitchRule(subtype: 'L' | 'LK' | 'C', cancellationOfSubtype: 'L' | 'LK' | null | undefined): FonsterRegel {
  if (subtype === 'L') return 'Z03L-SANDFONSTER'
  if (subtype === 'LK') return 'Z03LK-SANDFONSTER'
  if (!cancellationOfSubtype) throw new Error('canonical_supplier_switch_cancellation_context_required')
  return cancellationOfSubtype === 'L' ? 'Z03C-SANDFONSTER-L' : 'Z03C-SANDFONSTER-LK'
}

/** Sändfönstret för Z03 ur registret (Z03L-, Z03LK- och Z03C-SANDFONSTER). */
export function canonicalSupplierSwitchSendPolicy(input: {
  subtype?: 'L' | 'LK' | 'C' | null
  cancellationOfSubtype?: 'L' | 'LK' | null
  at?: Date
} = {}): CanonicalSupplierSwitchSendPolicy {
  const subtype = input.subtype ?? 'L'
  const at = input.at ?? new Date()
  const ruleId = supplierSwitchRule(subtype, input.cancellationOfSubtype)
  const fran = fonsterGrans(ruleId, 'fran', at)
  const till = fonsterGrans(ruleId, 'till', at)
  if (!fran || fran.enhet !== 'kalenderdagar' || (till && till.enhet !== 'manader')) {
    throw new Error(`canonical_supplier_switch_deadline_unit_invalid:${ruleId}`)
  }
  return Object.freeze({
    subtype,
    maxAdvanceMonths: till ? till.antal : null,
    minimumLeadCalendarDays: fran.antal,
    latestRelativeToStartDays: fran.antal === 0 ? 0 : -fran.antal,
    calendar: 'Europe/Stockholm' as const,
    rule: canonicalRuleReference(ruleId, at),
  })
}

export type CanonicalDeadlineEvaluation = {
  ok: boolean
  actionType: string
  requestedDate: string | null
  earliestAllowedDate: string | null
  latestAllowedDate: string | null
  issues: string[]
  rule: CanonicalRuleReference | null
}

function laterDate(a: string, b: string | null | undefined): string {
  if (!b) return a
  const normalized = strictIsoDate(b, 'network_contract_start_date')
  return normalized > a ? normalized : a
}

const optionalDate = (value: string | null | undefined, name: string): string | null =>
  value ? strictIsoDate(String(value).trim().slice(0, 10), name) : null

/** Prövar en egen åtgärd (Z03L, Z13V, Z13VH, Z18V) mot registrets sändfönster vid `now`. */
export function evaluateCanonicalEdielActionDeadline(input: {
  actionType: string
  requestedDate?: string | null
  historicalStartDate?: string | null
  historicalEndDate?: string | null
  networkContractStartDate?: string | null
  now?: Date
}): CanonicalDeadlineEvaluation {
  const actionType = String(input.actionType ?? '').trim()
  const now = input.now ?? new Date()
  const today = stockholmDateForInstant(now)
  const issues: string[] = []

  if (actionType === 'start_supplier_switch') {
    const ruleId = 'Z03L-SANDFONSTER'
    const requestedDate = optionalDate(input.requestedDate, 'requested_date')
    const { tidigast, senast } = fonsterFor(ruleId, today, now)
    const policy = canonicalSupplierSwitchSendPolicy({ subtype: 'L', at: now })
    if (requestedDate && tidigast && requestedDate < tidigast) issues.push(`Leveransstart för Z03L måste ligga minst ${policy.minimumLeadCalendarDays} kalenderdagar framåt (${tidigast} eller senare).`)
    if (requestedDate && senast && requestedDate > senast) issues.push(`Leveransstart för Z03L får ligga högst ${policy.maxAdvanceMonths} månader framåt (${senast} eller tidigare).`)
    return { ok: issues.length === 0, actionType, requestedDate, earliestAllowedDate: tidigast, latestAllowedDate: senast, issues, rule: canonicalRuleReference(ruleId, now) }
  }

  if (actionType === 'request_historical_metering_access') {
    const ruleId = 'Z13VH-PERIODFONSTER'
    const { tidigast, senast } = fonsterFor(ruleId, today, now)
    const earliest = laterDate(tidigast!, input.networkContractStartDate)
    const start = optionalDate(input.historicalStartDate, 'historical_start_date')
    const end = optionalDate(input.historicalEndDate, 'historical_end_date')
    if (!start || !end) issues.push('Historisk Z13VH-begäran kräver start- och slutdatum.')
    if (start && start < earliest) issues.push(`Historisk Z13VH-period får inte börja före ${earliest}.`)
    if (start && start > senast!) issues.push('Historisk Z13VH-period måste börja senast igår.')
    if (end && end > senast!) issues.push('Historisk Z13VH-period måste sluta senast igår.')
    if (start && end && end < start) issues.push('Historisk Z13VH-period har slutdatum före startdatum.')
    return { ok: issues.length === 0, actionType, requestedDate: null, earliestAllowedDate: earliest, latestAllowedDate: senast, issues, rule: canonicalRuleReference(ruleId, now) }
  }

  if (actionType === 'request_metering_access') {
    const ruleId = 'Z13V-STARTFONSTER'
    const { tidigast, senast } = fonsterFor(ruleId, today, now)
    const earliest = laterDate(tidigast!, input.networkContractStartDate)
    const requestedDate = optionalDate(input.requestedDate, 'requested_date')
    if (requestedDate && requestedDate < earliest) issues.push(`Z13V startdatum får inte ligga före ${earliest}.`)
    if (requestedDate && requestedDate > senast!) issues.push('Z13V startdatum får inte ligga efter idag.')
    return { ok: issues.length === 0, actionType, requestedDate, earliestAllowedDate: earliest, latestAllowedDate: senast, issues, rule: canonicalRuleReference(ruleId, now) }
  }

  if (actionType === 'terminate_metering_access') {
    // Z18V sänds så snart avtalet upphört (TF-25); det finns inget datumfönster att pröva.
    return { ok: true, actionType, requestedDate: optionalDate(input.requestedDate, 'requested_date'), earliestAllowedDate: null, latestAllowedDate: null, issues, rule: null }
  }

  return {
    ok: false,
    actionType,
    requestedDate: optionalDate(input.requestedDate, 'requested_date'),
    earliestAllowedDate: null,
    latestAllowedDate: null,
    issues: [`Canonical Ediel-tidsregel saknas för action ${actionType || 'missing'}.`],
    rule: null,
  }
}
