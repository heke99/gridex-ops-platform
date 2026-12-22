// R44.3 rad 277 (G24). En regelprofilversion aktiveras bara med ett dokumenterat
// kontrollunderlag. reviewManualChange prövar underlaget mot den lagrade profilen och
// handläggningsguidens fråga. Databasen sparar underlaget och byter aktiv version i en
// och samma transaktion (gridex_activate_ediel_rule_profile_version_v1).
import { reviewManualChange } from '@/lib/ediel/operations/transitions166'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'

export type RuleProfileEvidence = {
  /** Frågans id i handläggningsguiden, till exempel B.Q22. */
  rule: string
  source: string
  edition: string
  validFrom: string
  validThrough: string
  /** Referens till den dokumenterade kontrollen. */
  control: string
  /** Faktisk tidpunkt för kontrollen, med tidszon. */
  recordedAt: string
}

export type RuleProfileActivationResult = { result: 'activated' | 'already_active'; version: string }

export class RuleProfileActivationError extends Error {
  constructor(readonly code: string) { super(code) }
}

const REFUSALS = [
  'rule_profile_activation_forbidden', 'rule_profile_activation_evidence_required', 'rule_profile_activation_evidence_profile_mismatch',
  'rule_profile_activation_evidence_not_current', 'rule_profile_not_found', 'rule_profile_version_not_found',
  'rule_profile_version_conflicts', 'rule_profile_activation_edition_mismatch', 'rule_profile_version_not_current',
] as const

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

export async function activateRuleProfileVersion(input: {
  profileKey: string
  version: string
  evidence: RuleProfileEvidence
  actorUserId: string
  now?: Date
}): Promise<RuleProfileActivationResult> {
  // Läses med användarens egen session, så radbehörigheten gäller även här.
  const { data: stored, error: readError } = await (await createSupabaseServerClient()).from('ediel_rule_profile_versions')
    .select('id,company_id,profile_key,version').eq('profile_key', input.profileKey).eq('version', input.version).maybeSingle()
  if (readError) throw readError
  const row = stored as { id: string; company_id: string | null; profile_key: string } | null
  if (!row) throw new RuleProfileActivationError('rule_profile_version_not_found')

  const { rule, source, edition, validFrom, validThrough, control, recordedAt } = input.evidence
  // Underlaget binds till den lagrade versionen. Regelprofiler gäller både test och
  // produktion, så prövningen görs för den strängare miljön.
  const scope = { companyId: row.company_id ?? 'platform', environment: 'production', caseId: row.id,
    legalPartyId: row.company_id ?? 'platform', objectId: row.profile_key } as const
  const review = reviewManualChange(scope, rule, row.profile_key, currentStockholmCalendarDate(input.now), {
    recorded: { ...scope, at: recordedAt, reference: control },
    source, rule, profile: input.profileKey, edition, from: validFrom, through: validThrough, control,
  })
  if (review !== 'ready_for_review') throw new RuleProfileActivationError('rule_profile_activation_evidence_held')

  const { data, error } = await (supabaseService.rpc as unknown as Rpc).call(supabaseService, 'gridex_activate_ediel_rule_profile_version_v1', {
    p_profile_key: input.profileKey, p_version: input.version, p_actor_user_id: input.actorUserId,
    p_evidence: { rule, profile: input.profileKey, source, edition, validFrom, validThrough, control, recordedAt },
  })
  if (error) throw new RuleProfileActivationError(REFUSALS.find(code => error.message === code) ?? 'rule_profile_activation_failed')
  const result = (data ?? {}) as { result?: unknown; version?: unknown }
  if ((result.result !== 'activated' && result.result !== 'already_active') || result.version !== input.version) {
    throw new RuleProfileActivationError('rule_profile_activation_failed')
  }
  return { result: result.result, version: input.version }
}

const MESSAGES: Readonly<Record<string, string>> = {
  activated: 'Versionen är aktiv och kontrollunderlaget är sparat.',
  already_active: 'Versionen var redan aktiv. Inget ändrades.',
  rule_profile_activation_evidence_held: 'Versionen aktiverades inte. Kontrollera fråga, källa, utgåva, giltighet, kontroll och kontrolltid.',
  rule_profile_activation_evidence_required: 'Versionen aktiverades inte. Alla uppgifter i kontrollunderlaget krävs.',
  rule_profile_activation_evidence_profile_mismatch: 'Versionen aktiverades inte. Underlaget gäller en annan profil.',
  rule_profile_activation_evidence_not_current: 'Versionen aktiverades inte. Underlaget gäller inte i dag.',
  rule_profile_activation_edition_mismatch: 'Versionen aktiverades inte. Utgåvan i underlaget är inte den importerade utgåvan.',
  rule_profile_version_not_current: 'Versionen aktiverades inte. Den importerade versionen gäller inte i dag.',
  rule_profile_version_conflicts: 'Versionen aktiverades inte. Den strider mot plattformens fasta regler.',
  rule_profile_version_not_found: 'Regelprofilversionen finns inte.',
  rule_profile_not_found: 'Regelprofilen finns inte.',
  rule_profile_activation_forbidden: 'Bara plattformsadministratören kan aktivera en regelprofil.',
  rule_profile_import_version_active: 'Importen gjordes inte. Versionen är redan aktiv. Välj ett nytt versionsnamn.',
}

/** Text för sidan. Okända koder får den allmänna texten och visar aldrig databasfel. */
export function ruleProfileActivationMessage(code: string | null | undefined): string | null {
  if (!code) return null
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : 'Aktiveringen kunde inte bekräftas. Kontrollera vilken version som är aktiv innan du försöker igen.'
}
