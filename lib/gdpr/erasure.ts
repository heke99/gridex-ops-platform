// GDPR erasure case flow (docs/gdpr/erasure-flow.md). Server-only helpers for
// the OPS pages and actions: database commands, storage removal and labels.
// Every command takes the company resolved by the caller's guard; the database
// re-checks customers.erasure.execute for the actor in that company.
import 'server-only'

import { supabaseService } from '@/lib/supabase/service'

export const CUSTOMER_ERASURE_PERMISSION = 'customers.erasure.execute' as const

export const ERASURE_CATEGORY_KEYS = [
  'identity_master', 'contact_channels', 'portal_access', 'internal_notes', 'support_attachments',
  'supporting_documents', 'projections', 'accounting_records', 'legal_documents', 'market_and_supply',
  'case_history', 'audit_trail',
] as const
export type ErasureCategoryKey = (typeof ERASURE_CATEGORY_KEYS)[number]
export type ErasureAction = 'anonymize' | 'erase' | 'retain' | 'none' | 'done'
export type ErasureCaseStatus = 'assessed' | 'proposed' | 'approved' | 'executing' | 'completed' | 'rejected' | 'cancelled'

export type ErasureCategory = {
  key: ErasureCategoryKey
  count: number
  action: ErasureAction
  reason?: string
  retainUntil?: string
}

export type ErasurePlan = {
  customerId: string
  customerNumber: string | null
  customerStatus: string
  legalHold: boolean
  anonymizedAt: string | null
  blockedReason: string | null
  retentionUntil: string | null
  retentionEnded: boolean
  categories: ErasureCategory[]
  erasable: ErasureCategoryKey[]
}

/** Exact scope of a proposal: object ids per erasable category, never values. */
export type ErasureScope = {
  customerId: string
  categories: Array<{ key: ErasureCategoryKey; action: ErasureAction; reason?: string; retainUntil?: string }>
  erasable: ErasureCategoryKey[]
  preserved: ErasureCategoryKey[]
  objects: Partial<Record<ErasureCategoryKey, Record<string, string[]>>>
  instruction: { reference: string; instructedAction: 'erase' | 'reject' } | null
}

export type ErasureStorageObject = { objectId: string; bucket: string; path: string }
export type ErasureStorageResult = { objectId: string; outcome: 'removed' | 'missing' | 'failed'; errorCode?: string }

export const ERASURE_CATEGORY_LABELS: Record<ErasureCategoryKey, { label: string; description: string }> = {
  identity_master: { label: 'Identitet och adress', description: 'Namn, person-/organisationsnummer, faktureringsadress, adresser och fri metadata på kunden.' },
  contact_channels: { label: 'Kontaktuppgifter', description: 'E-post, fakturamejl, telefon och kontaktpersoner.' },
  portal_access: { label: 'Kundportal', description: 'Portalkonton och portalidentiteter (e-post, verifieringsunderlag).' },
  internal_notes: { label: 'Interna anteckningar', description: 'Handläggarnas fria anteckningar om kunden.' },
  support_attachments: { label: 'Bilagor i supportärenden', description: 'Uppladdade filer och deras lagringsobjekt.' },
  supporting_documents: { label: 'Övriga kunddokument', description: 'Dokument utan koppling till avtal, fullmakt eller faktura, med lagringsobjekt.' },
  projections: { label: 'Härledda sammanställningar', description: 'Beredskapsögonblicksbilder. Kundsökningen läser kundraden direkt.' },
  accounting_records: { label: 'Bokföring', description: 'Fakturor, fakturadokument och fakturaadresshistorik.' },
  legal_documents: { label: 'Avtal och fullmakter', description: 'Avtal, signerade avtal och fullmakter.' },
  market_and_supply: { label: 'Leverans och marknad', description: 'Anläggningar och leveransperioder (Ediel).' },
  case_history: { label: 'Ärenden', description: 'Kundärenden, t.ex. ångerrätt och klagomål.' },
  audit_trail: { label: 'Revisionslogg', description: 'Händelser i revisionsloggen för kunden.' },
}

export const ERASURE_ACTION_LABELS: Record<ErasureAction, string> = {
  anonymize: 'Anonymiseras',
  erase: 'Raderas',
  retain: 'Behålls',
  none: 'Inget att göra',
  done: 'Redan anonymiserad',
}

export const ERASURE_REASON_LABELS: Record<string, string> = {
  legal_hold: 'Legal hold (tvist, krav eller myndighetsbegäran)',
  ongoing_relationship: 'Pågående kundrelation (aktiv kund, leverans eller obetald faktura)',
  accounting_retention: 'Bokföringslagen: kunden måste kunna knytas till fakturorna under lagringstiden',
  bookkeeping_act_seven_years: 'Bokföringslagen 7 kap. 2 §: verifikationer sparas i 7 år; belopp och nummer ändras aldrig',
  contract_and_poa_evidence: 'Avtals- och fullmaktsbevis; gallras i Ediel record-retention',
  market_process_evidence: 'Marknadsprocess och Ediel-bevis; egen gallring',
  case_evidence: 'Ärendebevis',
  audit_trail: 'Revisionsspår',
}

export const ERASURE_STATUS_LABELS: Record<ErasureCaseStatus, string> = {
  assessed: 'Bedömd – väntar på förslag eller avslag',
  proposed: 'Föreslagen – väntar på godkännande av en annan behörig person',
  approved: 'Godkänd – förslagsställaren verkställer',
  executing: 'Verkställd – lagringsobjekt återstår',
  completed: 'Avslutad',
  rejected: 'Avslagen',
  cancelled: 'Makulerad',
}

const ERROR_MESSAGES: Record<string, string> = {
  customer_erasure_permission_required: 'Du saknar behörigheten att hantera raderingsärenden i bolaget.',
  customer_erasure_company_required: 'Välj ett bolag innan du hanterar raderingsärenden.',
  customer_erasure_confirm_required: 'Skriv RADERA för att bekräfta verkställandet.',
  customer_erasure_service_role_required: 'Kommandot kan bara köras av servern.',
  customer_not_found_for_tenant: 'Kunden finns inte i valt bolag.',
  customer_erasure_case_not_found: 'Ärendet finns inte i valt bolag.',
  customer_erasure_case_already_open: 'Kunden har redan ett öppet raderingsärende.',
  customer_erasure_request_invalid: 'Kontrollera begäran: kanal, roll och mottagningsdatum (inte i framtiden).',
  customer_erasure_instruction_invalid: 'Kontrollera instruktionen: referens, datum och instruerad åtgärd.',
  customer_erasure_instruction_not_applicable: 'Instruktion registreras bara när Gridex är personuppgiftsbiträde.',
  customer_erasure_controller_instruction_required: 'Elbolagets instruktion måste registreras före beslut.',
  customer_erasure_decision_conflicts_with_instruction: 'Beslutet måste följa elbolagets instruktion.',
  customer_erasure_decision_invalid: 'Ange utfall och en motivering på 10–2000 tecken.',
  customer_erasure_nothing_erasable: 'Inget får raderas enligt lagringsreglerna. Avslå ärendet med motivering.',
  customer_erasure_case_state_invalid: 'Ärendet har fel status för åtgärden. Ladda om sidan.',
  customer_erasure_plan_stale: 'Underlaget har ändrats sedan beslutet. Gör en ny bedömning och ett nytt beslut.',
  customer_erasure_four_eyes_required: 'Radering kräver fyra ögon: föreslå omfattningen och låt en annan behörig person godkänna.',
  customer_erasure_self_approval_forbidden: 'Du kan inte godkänna ditt eget förslag. En annan behörig person måste godkänna.',
  customer_erasure_executor_must_be_proposer: 'Endast den som föreslog raderingen verkställer det godkända beslutet.',
  customer_erasure_scope_changed: 'Omfattningen har ändrats sedan förslaget eller godkännandet. Gör en ny bedömning, ett nytt förslag och ett nytt godkännande.',
  customer_erasure_approval_invalid: 'Ange en granskningsmotivering på 10–2000 tecken.',
  customer_erasure_reapply_requires_second_person: 'Du importerade loggposten. En annan behörig person återapplicerar raderingen.',
  customer_restriction_invalid: 'Kontrollera begränsningen: kategorier, behandlingar, skäl (10–2000 tecken), omprövningsdatum (idag–2 år).',
  customer_restriction_responsible_invalid: 'Ansvarig för omprövning måste ha behörigheten att begränsa behandling i bolaget.',
  customer_restriction_not_found: 'Begränsningen finns inte i valt bolag.',
  customer_restriction_state_invalid: 'Begränsningen har fel status för åtgärden. Ladda om sidan.',
  customer_restriction_exception_invalid: 'Undantaget måste avse en begränsad behandling och ha grund, dokumentation och referens.',
  customer_restriction_exception_not_found: 'Undantaget finns inte eller är redan återkallat.',
  customer_restriction_lift_decision_required: 'Dokumentera beslutet att häva begränsningen först.',
  customer_restriction_subject_notification_required: 'Registrera att den registrerade underrättats innan begränsningen hävs (art. 18.3).',
  customer_restriction_notification_invalid: 'Underrättelsen måste ha kanal och tidpunkt mellan hävningsbeslutet och nu.',
  customer_restriction_permission_required: 'Du saknar behörigheten att begränsa behandling (GDPR art. 18) i bolaget.',
  customer_restriction_service_role_required: 'Begränsningen kunde inte utföras. Försök igen.',
  customer_restriction_lift_ground_invalid: 'Välj grund för hävningen.',
  customer_processing_restricted: 'Kunden har en begränsning av behandling (GDPR art. 18) som omfattar åtgärden.',
  customer_restriction_ediel_exception_per_message: 'Undantag för Ediel registreras per meddelande i Ediel-kön, inte för hela behandlingen.',
  restriction_ediel_case_not_found: 'Ediel-ärendet finns inte i valt bolag.',
  restriction_ediel_case_state_invalid: 'Ediel-ärendet är redan prövat. Ladda om sidan.',
  restriction_ediel_case_item_not_held: 'Meddelandet hålls inte längre. Ladda om sidan.',
  restriction_ediel_case_not_restricted: 'Ingen gällande begränsning omfattar meddelandet längre.',
  restriction_ediel_exception_fields_required: 'Ange meddelandetyp, mottagare, marknadsregel (3–300 tecken), skäl (10–2000 tecken), grund och referens.',
  restriction_ediel_exception_message_mismatch: 'Meddelandetyp och mottagare måste vara exakt de som det hållna meddelandet har.',
  restriction_ediel_exception_contract_unverified: 'Leverantörsbytet saknar verifierat avtal (switch-ready). Undantaget kan inte godkännas.',
  restriction_ediel_exception_obligation_not_applicable: 'Skyldigheten att skicka gäller inte för mottagaren och meddelandetypen. Undantaget kan inte godkännas.',
  restriction_ediel_exception_sender_unverified: 'Avsändarens Ediel-id är inte en entydig, känd aktör. Undantaget kan inte godkännas.',
  restriction_ediel_exception_sender_role_invalid: 'Avsändaren har inte rätt marknadsroll för meddelandetypen (Z13 kräver energitjänsteföretag, övriga elleverantör).',
  restriction_ediel_exception_recipient_invalid: 'Mottagaren är inte en klar nätägare för PRODAT Z13.',
  restriction_ediel_exception_grant_missing: 'Det saknas giltig fullmaktsgrundad mätvärdesbehörighet för anläggningen och nätägaren.',
  restriction_ediel_consent_evidence_required: 'Samtycke kräver ett registrerat samtycke. Kundens begäran om åtgärden räcker inte.',
  restriction_ediel_consent_ground_mismatch: 'Ett samtycke kan bara anges när grunden är samtycke.',
  restriction_ediel_consent_invalid: 'Samtycket finns inte, gäller en annan kund eller har återkallats.',
  restriction_ediel_consent_not_covering: 'Samtycket täcker inte meddelandetypen, mottagaren eller uppgifterna i meddelandet.',
  restriction_ediel_contact_not_minimised: 'Meddelandet innehåller kontaktuppgifter (CTA/COM) som ska utelämnas. Rendera om meddelandet utan dem.',
  restriction_ediel_mandatory_contact_restricted: 'Ett obligatoriskt kontaktfält omfattas av begränsningen. Ärendet har skickats till behörig handläggare.',
  restriction_ediel_rendered_message_missing: 'Det färdiga meddelandet saknas och kan inte kontrolleras.',
  restriction_consent_request_is_not_consent: 'Kundens begäran om åtgärden är inget samtycke.',
  restriction_consent_not_valid: 'Samtycket måste vara frivilligt, specifikt, informerat och otvetydigt.',
  restriction_consent_fields_required: 'Ange vad kunden godkände, vilken information kunden fick, tidpunkt (inte i framtiden), underlag, meddelandetyper och mottagare.',
  restriction_consent_time_invalid: 'Ange samtyckets tidpunkt som ett giltigt datum och klockslag i svensk tid (ett klockslag som saknas eller inträffar två gånger vid omställning till/från sommartid godtas inte).',
  restriction_consent_not_found: 'Samtycket finns inte i valt bolag.',
  restriction_consent_already_withdrawn: 'Samtycket är redan återkallat.',
  customer_erasure_cancel_reason_invalid: 'Ange en orsak på 5–500 tecken.',
  customer_erasure_storage_results_invalid: 'Lagringskvittensen var ogiltig.',
  customer_erasure_storage_object_not_found: 'Lagringsobjektet är redan kvitterat.',
  customer_erasure_ledger_entry_missing: 'Kunden saknas i raderingsloggen.',
  customer_erasure_ledger_document_invalid: 'Filen är inte en raderingslogg för valt bolag.',
  customer_erasure_reactivation_blocked: 'Kunden finns i raderingsloggen; raderade uppgifter kan inte skrivas tillbaka.',
  customer_anonymize_legal_hold: 'Kunden har legal hold.',
  customer_anonymize_customer_still_active: 'Kunden är fortfarande aktiv.',
  customer_anonymize_supply_ongoing: 'Kunden har pågående leverans.',
  customer_anonymize_unsettled_invoices: 'Kunden har obetalda fakturor.',
  customer_anonymize_retention_period_active: 'Lagringstiden för bokföringen har inte gått ut.',
}

export class ErasureCommandError extends Error {
  readonly code: string
  constructor(code: string) {
    super(ERROR_MESSAGES[code] ?? 'Åtgärden kunde inte utföras.')
    this.name = 'ErasureCommandError'
    this.code = ERROR_MESSAGES[code] ? code : 'unknown'
  }
}

export function erasureErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null
  return ERROR_MESSAGES[code] ?? 'Åtgärden kunde inte utföras.'
}

type ErasureRpcName =
  | 'gridex_customer_erasure_inventory_v1'
  | 'gridex_register_customer_erasure_case_v1'
  | 'gridex_reassess_customer_erasure_case_v1'
  | 'gridex_record_customer_erasure_instruction_v1'
  | 'gridex_decide_customer_erasure_v1'
  | 'gridex_propose_customer_erasure_v1'
  | 'gridex_approve_customer_erasure_v1'
  | 'gridex_return_customer_erasure_proposal_v1'
  | 'gridex_cancel_customer_erasure_case_v1'
  | 'gridex_execute_customer_erasure_v1'
  | 'gridex_confirm_customer_erasure_storage_v1'
  | 'gridex_customer_erasure_reactivation_scan_v1'
  | 'gridex_reapply_customer_erasure_v1'
  | 'gridex_customer_erasure_ledger_export_v1'
  | 'gridex_customer_erasure_ledger_import_v1'
  | 'gridex_apply_customer_processing_restriction_v1'
  | 'gridex_reassess_customer_processing_restriction_v1'
  | 'gridex_record_customer_restriction_exception_v1'
  | 'gridex_revoke_customer_restriction_exception_v1'
  | 'gridex_decide_customer_restriction_lift_v1'
  | 'gridex_record_customer_restriction_lift_notice_v1'
  | 'gridex_lift_customer_processing_restriction_v1'
  | 'gridex_approve_ediel_restriction_exception_v1'
  | 'gridex_record_customer_restriction_consent_v1'
  | 'gridex_withdraw_customer_restriction_consent_v1'

// The functions are added by 20261203020020/-030 and are not yet in the generated
// Database types; the narrow interface keeps the call sites typed.
const erasureRpc = supabaseService as unknown as {
  rpc(name: ErasureRpcName, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>
}

export async function callErasureCommand<T>(name: ErasureRpcName, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await erasureRpc.rpc(name, args)
  if (error) throw new ErasureCommandError(String(error.message ?? 'unknown'))
  return data as T
}

/**
 * Removes queued storage objects directly (no background queue). An empty
 * removal result means the object was already gone; errors are recorded as
 * failed and can be retried from the case page.
 */
export async function removeErasureStorageObjects(objects: ErasureStorageObject[]): Promise<ErasureStorageResult[]> {
  const results: ErasureStorageResult[] = []
  for (const object of objects) {
    try {
      const { data, error } = await supabaseService.storage.from(object.bucket).remove([object.path])
      if (error) results.push({ objectId: object.objectId, outcome: 'failed', errorCode: 'storage_remove_failed' })
      else results.push({ objectId: object.objectId, outcome: Array.isArray(data) && data.length > 0 ? 'removed' : 'missing' })
    } catch {
      results.push({ objectId: object.objectId, outcome: 'failed', errorCode: 'storage_unavailable' })
    }
  }
  return results
}

/** Removes the objects and records every outcome on the case. */
export async function removeAndConfirmErasureStorage(input: {
  companyId: string
  actorUserId: string
  objects: ErasureStorageObject[]
}): Promise<{ removed: number; failed: number; completedCases: string[] }> {
  if (input.objects.length === 0) return { removed: 0, failed: 0, completedCases: [] }
  const results = await removeErasureStorageObjects(input.objects)
  const confirmed = await callErasureCommand<{ completedCases: string[] }>('gridex_confirm_customer_erasure_storage_v1', {
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_results: results,
  })
  return {
    removed: results.filter((result) => result.outcome !== 'failed').length,
    failed: results.filter((result) => result.outcome === 'failed').length,
    completedCases: confirmed?.completedCases ?? [],
  }
}
