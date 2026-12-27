// R44.3 rad 127, 128, 132, 270 (J09, J10, Sak.S01, G17): registrering och återkallelse av
// bolagets aktiveringsbevis för S-läget. Formulärets fält blir exakt de nycklar databasen tar
// emot (gridex_ediel_smode_record_activation_v1); databasen prövar på nytt plattformsadmin,
// bolag, miljö, roll, ändamål, kvartsmätning, prov, version mot registret och dag.
// Här tolkas ingenting: ett tomt fält skickas inte och databasen avvisar posten.
import type { SModeRpc } from './sMode'

// [databasens nyckel, formulärets fältnamn]
const TEXT_FIELDS: readonly (readonly [string, string])[] = [
  ['dgiEdielId', 'dgi_ediel_id'], ['dgiRoleVerificationRef', 'dgi_role_verification_ref'],
  ['legalAuthorityDecisionRef', 'legal_authority_decision_ref'], ['processAuthorityDecisionRef', 'process_authority_decision_ref'],
  ['capabilityOwnerRegisterRef', 'capability_owner_register_ref'], ['individualTestResultRef', 'individual_test_result_ref'],
  ['effectiveFrom', 'effective_from'], ['role', 'role'], ['purpose', 'purpose'], ['quarterMeteringRef', 'quarter_metering_ref'],
  ['edition', 'edition'], ['testedAssociationCode', 'tested_association_code'],
]
const LIST_FIELDS: readonly (readonly [string, string])[] = [['testedFamilies', 'tested_families'], ['testedMessages', 'tested_messages']]

type FormLike = { get(name: string): unknown, getAll(name: string): unknown[] }

function list(form: FormLike, name: string): string[] {
  return form.getAll(name).flatMap(value => String(value ?? '').split(',')).map(value => value.trim()).filter(Boolean)
}

/** Formulär → bevis med databasens nycklar. Inga standardvärden. */
export function sModeActivationEvidenceFromForm(form: FormLike): Record<string, string | string[]> {
  const evidence: Record<string, string | string[]> = {}
  for (const [key, name] of TEXT_FIELDS) {
    const value = String(form.get(name) ?? '').trim()
    if (value) evidence[key] = value
  }
  for (const [key, name] of LIST_FIELDS) evidence[key] = list(form, name)
  return evidence
}

export function sModeEnvironmentFromForm(form: FormLike): 'test' | 'production' {
  const value = String(form.get('environment') ?? '').trim()
  if (value !== 'test' && value !== 'production') throw new Error('ediel_smode_invalid_command')
  return value
}

async function call(rpc: SModeRpc, fn: string, args: Record<string, unknown>) {
  const { data, error } = await rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as Record<string, unknown>
}

export function recordSModeActivation(rpc: SModeRpc, input: {
  companyId: string, actorUserId: string, environment: 'test' | 'production', evidence: Record<string, unknown>
}) {
  return call(rpc, 'gridex_ediel_smode_record_activation_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment, p_evidence: input.evidence,
  })
}

export function revokeSModeActivation(rpc: SModeRpc, input: {
  companyId: string, actorUserId: string, environment: 'test' | 'production', edition: string
}) {
  return call(rpc, 'gridex_ediel_smode_revoke_activation_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment, p_edition: input.edition,
  })
}

/** Felkod för användaren: bara S-lägets egna koder, annars en allmän. */
export function sModeActionErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /(?:ediel_smode|energy_sharing)_[a-z0-9_]+/.exec(message)?.[0] ?? 'ediel_smode_failed'
}
