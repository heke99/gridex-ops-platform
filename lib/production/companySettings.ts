import { receiptTermsDraft, type ReceiptTermsDraft } from './receiptTermsDefault'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { parseProductionGaps, productionGapText, type ProductionGap } from './supplyStartRequirements'

export const MANDATE_STEPS = [
  ['Z04D', 'Ta emot anmälan om elproduktion (Z04D)'],
  ['Z09B', 'Byta balansansvarig (Z09B)'],
  ['Z09D', 'Anmäla start eller slut för avtal om elproduktion (Z09D)'],
  ['Z03L', 'Anmäla leverantörsbyte (Z03L)'],
  ['Z03LK', 'Anmäla inflytt (Z03LK)'],
  ['Z03C', 'Återta en anmälan (Z03C)'],
  ['calculation', 'Beräkna ersättning'],
  ['self_billing', 'Utfärda självfaktura'],
  ['payout', 'Betala ut ersättning'],
] as const

export const SHUTDOWN_COUNTS = [
  ['runningContracts', 'Löpande produktionsavtal'],
  ['awaitingSignature', 'Avtal som väntar på signering (de kan inte signeras efter avstängningen)'],
  ['pendingZ03L', 'Pågående leverantörsbyten (Z03L)'],
  ['pendingZ03LK', 'Pågående inflyttar (Z03LK)'],
  ['pendingZ09D', 'Pågående anmälningar om start eller slut för avtal om elproduktion (Z09D)'],
  ['unpaidCompensation', 'Perioder med ersättning som inte är utbetald'],
  ['customersWithBalance', 'Kunder med sparat belopp eller skuld från produktion'],
  ['openObjections', 'Öppna invändningar'],
] as const

const FLOWS: Record<string, string> = { compensation: 'beräkning av ersättning', self_billing: 'självfaktura', payout: 'utbetalning' }

export type TermKind = 'receipt_terms' | 'production_contract'
export type TermVersion = {
  terms_text: string | null; price_model: Record<string, unknown> | null; origin_guarantees_included: boolean
  origin_guarantees_terms: string | null; self_billing_terms: string | null; mandate: Record<string, { included: boolean; responsible?: string }> | null
  valid_from: string
  notice_scope?: 'none' | 'business' | 'consumer' | null
  notified_on?: string | null
}
export type ShutdownCheck = { counts: Record<string, number | null>; missingFlows: string[] }
export type ProductionSettings = {
  receiptDraft?: ReceiptTermsDraft | null
  today: string; open: boolean
  decisions: Array<{ id: string; enabled: boolean; validFrom: string; validTo: string | null; reason: string; decidedAt: string }>
  terms: Record<TermKind, TermVersion | null>
  offerGaps: ProductionGap[]; supplyStartGaps: ProductionGap[]; shutdown: ShutdownCheck
}

export async function readProductionSettings(companyId: string, actorUserId: string, view?: 'editor'): Promise<ProductionSettings> {
  const { data, error } = await supabaseService.rpc('ediel_read_production_settings_v1' as never,
    { p_company_id: companyId, p_actor_user_id: actorUserId } as never)
  if (error) throw error
  const value = data as unknown as ProductionSettings
  // A company without a saved version gets a row of empty values from the database.
  const version = (kind: TermKind) => value.terms?.[kind]?.valid_from ? value.terms[kind] : null
  // The settings RPC has authorised this actor for this company. A draft can
  // prefill the empty editor only. It never satisfies the supply-start checks.
  let receiptDraft: ReceiptTermsDraft | null = null
  if (view === 'editor' && !version('receipt_terms')) {
    // service-role-undantag PLATTFORMSTABELL_UTAN_COMPANY_ID: bolagets eget id efter behörighetskontroll.
    const company = await tenantDb(companyId).unscoped().from('companies')
      .select('id,name,version:metadata->>receipt_terms_draft_version')
      .eq('id', companyId).maybeSingle()
    if (company.error) throw company.error
    if (company.data?.id === companyId) receiptDraft = receiptTermsDraft(company.data.version, company.data.name)
  }
  return { ...value, ...(view === 'editor' ? { receiptDraft } : {}), terms: { receipt_terms: version('receipt_terms'), production_contract: version('production_contract') },
    offerGaps: parseProductionGaps(value.offerGaps), supplyStartGaps: parseProductionGaps(value.supplyStartGaps) }
}

export type CompensationSettings = { exemptionWarningDistanceSek: string | null; feeVatPercent: string | null; feeVatConfirmedBy: string | null; feeVatConfirmedOn: string | null }
export async function readCompensationSettings(companyId: string, actorUserId: string): Promise<CompensationSettings> {
  const { data, error } = await supabaseService.rpc('ediel_read_compensation_settings_v1' as never, { p_company_id: companyId, p_actor_user_id: actorUserId } as never)
  if (error) throw error
  return (data as unknown as CompensationSettings | null) ?? { exemptionWarningDistanceSek: null, feeVatPercent: null, feeVatConfirmedBy: null, feeVatConfirmedOn: null }
}

export type SettlementSettings = {
  validFrom: string | null; mode: 'deduct' | 'pay_out'; surplus: 'next_invoice' | 'pay_out'
  minimumPayoutOre: string | null; payoutDay: number | null; accountVerification: string | null; invoiceHeading: string | null
}
export type SettlementVersion = SettlementSettings & { id: string; validFrom: string; savedBy: string | null; savedAt: string }
export async function readSettlementHistory(companyId: string, actorUserId: string): Promise<SettlementVersion[]> {
  const { data, error } = await supabaseService.rpc('ediel_production_settlement_history_v1' as never, { p_company_id: companyId, p_actor_user_id: actorUserId } as never)
  if (error || !Array.isArray(data)) throw error ?? new Error('production_settings_unavailable')
  return data as unknown as SettlementVersion[]
}
/** Det som gäller i dag. Ett bolag som inte har valt något drar av på fakturan och sparar överskottet. */
export async function readSettlementSettings(companyId: string, actorUserId: string): Promise<SettlementSettings> {
  const { data, error } = await supabaseService.rpc('ediel_read_production_settlement_settings_v1' as never, { p_company_id: companyId, p_actor_user_id: actorUserId } as never)
  if (error || !data) throw error ?? new Error('production_settings_unavailable')
  return data as unknown as SettlementSettings
}

export function missingFlowText(flows: readonly string[]): string {
  return flows.map(flow => FLOWS[flow] ?? flow).join(', ')
}

/** Text for the page. An unknown error never shows its technical content. */
export function productionSettingsErrorText(error: unknown): string {
  const { message, details } = (error ?? {}) as { message?: string; details?: string }
  const detail = (() => { try { return JSON.parse(details ?? 'null') as unknown } catch { return null } })()
  switch (message) {
    case 'production_notice_scope_required': return 'Välj vilka som berörs av de nya villkoren.'
    case 'production_notice_date_required': return 'Ange när kunderna fick besked. Dagen får inte ligga i framtiden.'
    case 'production_notice_date_unexpected': return 'Ta bort beskedsdagen om inga pågående tillsvidareavtal ändras.'
    case 'production_notice_too_short': return 'Välj ett senare startdatum. Det krävs två veckor från beskedet, eller två månader om konsumenter berörs.'
    case 'production_settings_forbidden': return 'Du saknar behörighet att ändra bolagets produktionsavtal.'
    case 'production_settings_invalid': return 'Uppgifterna är ofullständiga eller felaktiga. Kontrollera datum, skäl och text.'
    case 'production_mandate_platform_only': return 'Ombudets uppdrag kan bara ändras av Gridex. Kontakta Gridex om det ska ändras.'
    case 'production_settlement_date_passed': return 'Välj dagens datum eller en senare dag. Val kan inte ändras bakåt i tiden.'
    case 'production_settlement_payout_incomplete': return 'När pengar ska betalas ut behövs minsta belopp, utbetalningsdag (1–28) och hur ni kontrollerar kundens konto.'
    case 'production_origin_guarantees_terms_missing': return 'Ange villkor för ursprungsgarantier när de ingår.'
    case 'production_price_model_incomplete': return `Prismodellen är inte sparad. Fyll i: ${Array.isArray(detail) ? detail.join(', ') : 'alla fält'}.`
    case 'compensation_fee_vat_confirmation_required': return 'Du ändrade momsen på bolagets avgift. Fyll i vem som bekräftat den nya procentsatsen och datum.'
    case 'production_mandate_incomplete': return 'Varje steg i ombudets uppdrag ska antingen ingå eller ha en namngiven ansvarig.'
    case 'production_shutdown_counts_changed': return 'Antalen har ändrats sedan sidan visades. Ingenting är ändrat. Läs in sidan igen och bekräfta de nya antalen.'
    case 'production_shutdown_not_plannable':
      return `En avstängning kan inte planeras till en senare dag, varken med startdatum eller slutdatum, eftersom löpande avtal då kan sakna fungerande flöde för ${missingFlowText((detail as { missingFlows?: string[] } | null)?.missingFlows ?? [])}.`
    case 'production_shutdown_flow_missing': {
      const flows = (detail as { missingFlows?: string[] } | null)?.missingFlows
      return `Produktionsavtal kan inte stängas av. Löpande avtal skulle sakna fungerande flöde${Array.isArray(flows) ? ` för ${missingFlowText(flows)}` : ''}.`
    }
    case 'production_offer_gaps':
      return `Produktionsavtal kan inte slås på. ${Array.isArray(detail) ? parseProductionGaps(detail).map(productionGapText).join(' ') : ''}`.trim()
    default: return 'Ändringen kunde inte sparas. Försök igen.'
  }
}
