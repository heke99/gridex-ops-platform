import { supabaseService } from '@/lib/supabase/service'
import type { CompensationResult } from './compensation'

export type Settings = {
  id: string; termsText: string; approvalMethod: 'silent' | 'explicit'; approvalInstructions: string
  objectionFrom?: 'issuedOn'; objectionDays: number | null; objectionInstructions: string | null
}
export type Agreement = {
  id: string; choice: 'accepted' | 'own_invoice' | 'revoked'; agreedOn: string; evidenceReference: string
  settingsId?: string; electronicConsent?: boolean
}
type Party = { name: string; street: string; postalCode: string; city: string; country: string | null }
type Customer = { companyId: string; customerId: string }
type Scope = Customer & { actorUserId: string }
export type Document = Customer & Pick<CompensationResult,'lines'|'fees'|'groups'> & {
  totalKwh?: string; sharedKwh?: string; unusedSharedKwh?: string
  id: string; statementId: string; supplyPeriodId: string; number: string; issuedOn: string; electronic: boolean
  kind: 'invoice'|'adjustment'|'credit'; originalNumber: string | null; heading: string; firstDay: string; lastDay: string
  /** Dagen kunden fick självfakturan på papper eller med e-post. Tiden att invända räknas därifrån. */
  sentOn?: string
  objectionUntil: string | null; objectionInstructions: string | null; approvalInstructions: string; approvalMethod: string
  seller: Party & { vatNumber: string | null }; buyer: Party; point: { facilityId: string; gridArea: string; priceArea: string }
  kwh: string; amountOre: string; vatOre: string; totalOre: string; feeOre: string; feeVatOre: string
}
export type Configuration = {
  settings: Settings | null; agreement: Agreement | null; series: {prefix: string; firstNumber: number; used: boolean} | null
}
type Statement = Customer & {
  id: string; periodMonth: string; facilityId: string; invoiceable: boolean; cancellation: boolean; totalOre: string | null
  issued: boolean; correctionOf?: string | null; holds: { code: string }[]
}
export type Card = { statements: Statement[]; documents: Document[]; responses: Array<Customer & { id: string; documentId: string; response: string; receivedOn: string }> }
export async function selfBillingRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const {data,error} = await supabaseService.rpc(name as never,args as never)
  if (error || data == null) throw new Error(error?.message ?? 'self_billing_unavailable')
  return data as T
}
export async function readSelfBillingCard(scope: Scope) {
  const args = {p_company_id:scope.companyId,p_actor_user_id:scope.actorUserId,p_customer_id:scope.customerId}
  const card = await selfBillingRpc<Card>('ediel_self_billing_card_v1', args)
  if (!Array.isArray(card.statements) || !Array.isArray(card.documents) || !Array.isArray(card.responses) ||
    [...card.statements,...card.documents,...card.responses].some(row => !row.id || row.companyId !== scope.companyId || row.customerId !== scope.customerId))
    throw new Error('self_billing_scope_invalid')
  return card
}

export function selfBillingError(error: unknown) {
  const messages: Record<string,string> = {
    self_billing_correction_reason_required: 'Ange skälet till rättelsen.',
    self_billing_original_required: 'En rättelse kräver en tidigare självfaktura för samma leveransperiod.',
    self_billing_manual_correction_required: 'Öppna kundkortet på nytt och välj rättelse med skäl.',
    self_billing_correction_reason_changed: 'Rättelsen har redan registrerats med ett annat skäl.',
    self_billing_vat_limit_exceeded: 'Kontrollera kundens momsstatus och omsättning vid leveransen.',
    self_billing_response_invalid: 'Kontrollera beskedets datum och referens.',
    self_billing_document_not_found: 'Dokumentet hittades inte för den här kunden.',
    self_billing_agreement_required: 'Kundens avtal om självfakturering saknas eller behöver förnyas.',
    self_billing_agreement_terms_changed: 'Kontrollera att kunden har godkänt samma villkor som gäller för underlaget.',
    self_billing_electronic_consent_required: 'Kunden har inte godkänt elektronisk självfaktura.',
    self_billing_mandate_required: 'Bolagets uppdrag omfattar inte självfakturering.',
    self_billing_statement_stale: 'Underlaget har ändrats. Kör om beräkningen för månaden.',
    self_billing_statement_held: 'Underlaget är spärrat eller perioden är inte avslutad.',
    self_billing_party_or_point_missing: 'Kontrollera namn, adresser och produktionsanläggningens uppgifter.',
    self_billing_cancellation_unconfirmed: 'Det saknas ett verifierat återtag för denna period.',
    self_billing_forbidden: 'Du saknar behörighet för självfakturering hos bolaget.',
    self_billing_prefix_taken: 'En annan kund har redan detta prefix hos bolaget.',
    self_billing_series_frozen: 'Kundens nummerserie är redan i bruk.',
    self_billing_agreement_invalid: 'Kontrollera avtal, datum, bevis och kundens val av faktura.',
    self_billing_settings_invalid: 'Kontrollera avtalstext, godkännande och eventuell invändningsfrist.',
  }
  return (error instanceof Error && Object.hasOwn(messages,error.message) && messages[error.message]) ||
    'Åtgärden kunde inte genomföras. Kontrollera kundens avtal, bolagets uppdrag och aktuellt underlag.'
}
export function positiveInteger(input: string) {
  if (!/^[1-9]\d*$/.test(input) || !Number.isSafeInteger(Number(input))) return null
  return Number(input)
}
