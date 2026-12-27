// Får bolaget göra nya affärer? (NY.68, R5.18)
//
// Den gemensamma frågan för Ediel, avtalsteckning, kundportal, API och kundtjänst. Svaret räknas ut i
// databasen, av company_new_business_decision_v1. Ingen kanal räknar själv.
//
// Så används den:
//   const decision = await getCompanyNewBusinessDecision({ companyId, actorRole: 'supplier', action: 'contract_sign' })
//   if (!decision.proceed) visa decision.message
// eller, där ett fel ska avbryta:
//   await assertCompanyNewBusinessAllowed({ companyId, actorRole: 'supplier', action: 'contract_sign' })
//
// Fyra saker att veta:
// - `proceed` avgör om anroparen får gå vidare. `outcome` är alltid det rätta svaret, även när spärren är av.
//   Spärren är av tills en plattformsadministratör slår på den på /admin/ediel/readiness.
// - `handlägg` betyder att en handläggare ska ta ärendet. Det är inte ett ja, och det får inte stoppas i tysthet.
// - Ett felaktigt anrop ger alltid ett fel, även när spärren är av: okänd åtgärd, kod eller bolag, eller ett avtal med meddelande.
// - Fråga inte när kunden själv ångrar sig, säger upp eller flyttar. Det ska alltid tas emot.
import { supabaseService } from '@/lib/supabase/service'

/** Elhandlare eller energitjänstföretag. Databasens övriga skrivsätt för samma roller går också bra. */
export type NewBusinessRole = 'supplier' | 'esco' | 'electricity_supplier' | 'energy_service_company'

/** Vad bolaget vill göra. Kundens egna åtgärder finns inte här, eftersom de aldrig spärras. */
export type NewBusinessContractAction = 'contract_sign' | 'contract_terminate_by_company' | 'contract_rescind_by_company'
export type NewBusinessAction = NewBusinessContractAction | 'ediel_send'

export type NewBusinessMessage = {
  /** Koden utan variant. Andra koder är inga nya affärer och ska inte frågas om. */
  code: 'Z03' | 'Z08' | 'Z09' | 'Z13' | 'Z18'
  /** Utelämnad eller okänd variant ger handlägg när bolaget inte är godkänt. */
  variant?: 'L' | 'LK' | 'C' | 'H' | 'B' | 'D' | 'E' | 'F' | 'G' | 'V' | 'VH' | 'S' | null
  /** För Z09B: om den följer på en mottagen Z04D för samma mätpunkt. Utelämnad betyder att det inte går att avgöra. */
  followsZ04d?: boolean | null
}

/** Ett meddelande hör till ediel_send och bara dit. Nya affärer avgörs av PRODAT; UTILTS (E66) har en egen status på adminsidan. */
export type NewBusinessQuestion = { companyId: string; actorRole: NewBusinessRole; messageFamily?: 'PRODAT' }
  & ({ action: NewBusinessContractAction; message?: null } | { action: 'ediel_send'; message: NewBusinessMessage })

export type NewBusinessDecision = {
  rule: 'NY.68'
  companyId: string
  actorRole: 'supplier' | 'esco' | null
  messageFamily: 'PRODAT' | 'UTILTS'
  outcome: 'tillåt' | 'stoppa' | 'handlägg'
  /** Om spärren är på. */
  enforced: boolean
  /** Får anroparen gå vidare? Sant när svaret är tillåt eller när spärren är av. */
  proceed: boolean
  status: 'approved' | 'under_test' | 'not_approved' | null
  /** Fast kod för logg och test. Visa `message` för användaren. */
  reasonCode: string
  /** Superadmins intyg utan bilaga. Utelämnad när svaret bygger på portalens bevis. */
  basis?: 'attested'
  message: string
  /** Dagen som Edielportalen visade Godkänd. */
  approvedAt: string | null
  /** När ett tidigare godkännande föll bort. */
  lapsedAt: string | null
  /**
   * När ett nytt aktörstest senast ska vara godkänt: slutet av dagen två veckor efter ändringen
   * (regeln AGT-OMTEST-FRIST). Gäller byte av ombud, adress, id, system eller version.
   */
  deadlineAt: string | null
  /** Ett nytt bevis måste vara daterat efter den här tidpunkten. */
  evidenceAfter: string | null
  evidenceReference: string | null
  /** Vad som saknas för ett ja. */
  missing: string[]
}

export class CompanyNewBusinessBlockedError extends Error {
  readonly code = 'company_new_business_blocked'
  constructor(readonly decision: NewBusinessDecision, readonly action: NewBusinessAction) {
    super(decision.message)
    this.name = 'CompanyNewBusinessBlockedError'
  }
}

type DecisionRpc = 'company_new_business_decision_v1' | 'ediel_new_business_message_decision_v1'

async function decide(name: DecisionRpc, args: Record<string, unknown>): Promise<NewBusinessDecision> {
  const call = supabaseService.rpc.bind(supabaseService) as unknown as
    (name: DecisionRpc, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>
  const { data, error } = await call(name, args)
  if (error) throw Object.assign(new Error(error.message, { cause: error }), { code: error.code })
  const decision = data as NewBusinessDecision | null
  // Ett svar som inte går att läsa är aldrig ett ja.
  if (!decision || typeof decision.proceed !== 'boolean' || !['tillåt', 'stoppa', 'handlägg'].includes(decision.outcome)) {
    throw new Error('company_new_business_decision_invalid')
  }
  return decision
}

export async function getCompanyNewBusinessDecision(input: NewBusinessQuestion): Promise<NewBusinessDecision> {
  if (!input.companyId) throw new Error('company_new_business_company_required')
  // Databasen prövar åtgärden, koden, rollen och bolaget. Familjen är inte ett val där, så den prövas här.
  if ((input.messageFamily ?? 'PRODAT') !== 'PRODAT') throw new Error('company_new_business_family_invalid')
  return decide('company_new_business_decision_v1', {
    p_company_id: input.companyId,
    p_actor_role: input.actorRole,
    p_action: input.action,
    p_message: input.message ?? null,
  })
}

/** Avbryter med ett läsbart fel när spärren är på och svaret inte är tillåt. */
export async function assertCompanyNewBusinessAllowed(input: NewBusinessQuestion): Promise<NewBusinessDecision> {
  const decision = await getCompanyNewBusinessDecision(input)
  if (!decision.proceed) throw new CompanyNewBusinessBlockedError(decision, input.action)
  return decision
}

/** Svaret för ett färdigt meddelande. Koden, varianten och mottagaren läses i filen som ska sändas. */
export async function getEdielMessageNewBusinessDecision(input: { companyId: string; messageId: string }): Promise<NewBusinessDecision> {
  if (!input.companyId) throw new Error('company_new_business_company_required')
  return decide('ediel_new_business_message_decision_v1', { p_company_id: input.companyId, p_message_id: input.messageId })
}

const SEND_REFUSALS: Readonly<Record<string, string>> = {
  ediel_new_business_stopped: 'Nya affärer får inte sändas.',
  ediel_new_business_handler_required: 'En handläggare måste ta ärendet, eftersom det har en frist.',
}

/**
 * Databasens nej precis före utskick. Hela anropet har då rullats tillbaka, så inget har sänts.
 * Returnerar en fast kod med databasens orsak på svenska, eller null när felet är något annat.
 */
export function edielNewBusinessRefusal(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null
  const { code, message, hint } = error as { code?: unknown; message?: unknown; hint?: unknown }
  if (code !== 'GX168' || typeof message !== 'string' || !Object.hasOwn(SEND_REFUSALS, message)) return null
  const reason = typeof hint === 'string' && hint.trim() ? hint.trim() : 'Bolagets aktörstest är inte godkänt.'
  return `${message}: ${reason} ${SEND_REFUSALS[message]}`
}
