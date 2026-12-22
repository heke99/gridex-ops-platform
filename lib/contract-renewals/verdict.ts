// QB23: whether a renewal or end notice may be sent automatically. Pure.
//
// Coordinator rule (2026-12-20): send automatically only when all of these hold.
// (a) The customer agreed to e-mail as the channel. Evidence relied on, and nothing else: the
//     invoice delivery method the customer chose, frozen at signing on the contract's bound
//     price snapshot (contract_price_snapshots.invoice_delivery_method, or the same key in its
//     snapshot_json) is 'email', and the contract or customer has an invoice e-mail address
//     (contract.invoice_email, else customer.invoice_email; the contact e-mail is never used,
//     lib/billing/effectiveInvoiceDelivery.ts). Paper, e-faktura or no recorded choice is not
//     consent to e-mail.
// (b) The follow-on terms are known (lib/contract-renewals/facts.ts).
// (c) The company's verified sender is in place (never the platform fallback).
// (d) The content has no marketing: the company's template and follow-on texts are checked.
// Otherwise the notice goes to an operator task (11 § and 15 § kinds) or is skipped (the
// optional reminder). A missing verified sender holds the notice and retries it; five days
// before the legal deadline it switches to manual post.
import type { NoticeFactsReason } from './facts'
import type { ContractNoticeKind, ContractNoticeSource } from './types'

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/

export type EmailChannelEvidence =
  | { agreed: true; to: string; evidence: 'price_snapshot.invoice_delivery_method=email' }
  | { agreed: false; reason: 'email_channel_not_agreed' | 'customer_email_missing'; candidate: string | null }

function address(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  return EMAIL.test(text) ? text : null
}

export function agreedEmailChannel(row: Pick<ContractNoticeSource, 'price_snapshot_invoice_delivery_method' | 'price_snapshot_json' |
  'contract_invoice_email' | 'customer_invoice_email' | 'customer_email'>): EmailChannelEvidence {
  const fromJson = row.price_snapshot_json && typeof row.price_snapshot_json === 'object'
    ? (row.price_snapshot_json as Record<string, unknown>).invoice_delivery_method : null
  const method = (typeof row.price_snapshot_invoice_delivery_method === 'string' ? row.price_snapshot_invoice_delivery_method
    : typeof fromJson === 'string' ? fromJson : '').trim().toLowerCase()
  const invoiceAddress = address(row.contract_invoice_email) ?? address(row.customer_invoice_email)
  if (method === 'email') {
    return invoiceAddress
      ? { agreed: true, to: invoiceAddress, evidence: 'price_snapshot.invoice_delivery_method=email' }
      : { agreed: false, reason: 'customer_email_missing', candidate: address(row.customer_email) }
  }
  return { agreed: false, reason: 'email_channel_not_agreed', candidate: invoiceAddress ?? address(row.customer_email) }
}

/** Words that make a notice marketing (offers, campaigns, urgency). Lower case, matched as words. */
const MARKETING = ['erbjudande', 'erbjudanden', 'kampanj', 'kampanjpris', 'rabatt', 'rabattkod', 'just nu', 'missa inte', 'passa på',
  'tipsa', 'värva', 'bonus', 'gratis', 'specialpris', 'förmånlig', 'förmånligt', 'nyhet', 'exklusiv', 'exklusivt', 'begränsad tid',
  'unikt', 'boka nu', 'köp nu', 'teckna nu', 'byt nu', 'bästa pris', 'lägsta pris', 'superpris']

/** The marketing words a text contains, if any. */
export function marketingFindings(value: string | null | undefined): string[] {
  const lower = String(value ?? '').toLowerCase()
  return MARKETING.filter((word) => new RegExp(`(^|[^a-zåäö])${word}($|[^a-zåäö])`).test(lower))
}

/** The facts each kind's template must contain to carry the 11 § and 15 § content. */
const REQUIRED_PLACEHOLDERS: Record<ContractNoticeKind, string[]> = {
  binding_end_notice: ['after_term_text', 'price_after_term', 'notice_period_text', 'termination_text', 'terms_summary_text'],
  term_end_reminder: ['after_term_text', 'price_after_term', 'termination_text'],
  renewal_confirmation: ['after_term_text', 'price_after_term', 'notice_period_text', 'termination_text', 'terms_summary_text'],
  fixed_term_end_notice: ['after_term_text', 'price_after_term', 'notice_period_text', 'termination_text'],
}

export type TemplateCheck = { ok: true } | { ok: false; reasons: Array<'template_marketing' | 'template_missing_facts' | 'template_link_or_image' | 'template_inactive'> }

/**
 * (d) for the company's template: no marketing words, no images or literal links outside the
 * placeholders, the end date and every fact the kind needs, and active.
 */
export function checkNoticeTemplate(kind: ContractNoticeKind, template: {
  subject: string; body_html: string; body_text: string | null; is_active?: boolean | null
} | null): TemplateCheck {
  if (!template || template.is_active === false) return { ok: false, reasons: ['template_inactive'] }
  const all = `${template.subject}\n${template.body_html}\n${template.body_text ?? ''}`
  const reasons = new Set<'template_marketing' | 'template_missing_facts' | 'template_link_or_image'>()
  const withoutPlaceholders = all.replace(/\{\{[^{}]*\}\}/g, ' ')
  if (marketingFindings(withoutPlaceholders.replace(/<[^>]+>/g, ' ')).length > 0) reasons.add('template_marketing')
  if (/<img\b|<a\b|https?:\/\/|www\./i.test(withoutPlaceholders)) reasons.add('template_link_or_image')
  const hasDate = /\{\{\s*(term_end_date|contract_end_date|term_end_text)\s*\}\}/.test(all)
  const missing = REQUIRED_PLACEHOLDERS[kind].some((name) => !new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`).test(all))
  if (!hasDate || missing) reasons.add('template_missing_facts')
  return reasons.size === 0 ? { ok: true } : { ok: false, reasons: [...reasons] }
}

/** (d) for the company's follow-on texts, used in the notice when the price model is follow-on. */
export function followOnTextsHaveMarketing(row: Pick<ContractNoticeSource, 'follow_on_product_name' | 'follow_on_price_reference' | 'follow_on_description'>): boolean {
  return [row.follow_on_product_name, row.follow_on_price_reference, row.follow_on_description].some((value) => marketingFindings(value).length > 0)
}

export type NoticeReason =
  | NoticeFactsReason
  | 'email_channel_not_agreed'
  | 'customer_email_missing'
  | 'verified_sender_required'
  | 'template_marketing'
  | 'template_missing_facts'
  | 'template_link_or_image'
  | 'template_inactive'
  | 'follow_on_marketing'
  | 'email_event_disabled'
  | 'email_send_failed'
  | 'unexpected_error'
  | 'contract_changing'
  | 'contract_withdrawn'

export type NoticeVerdict =
  | { action: 'send'; to: string }
  | { action: 'hold'; reasons: NoticeReason[] }
  | { action: 'manual'; status: 'manual_review_required' | 'manual_post_required'; reasons: NoticeReason[] }
  | { action: 'skip'; reasons: NoticeReason[] }

/** Five days before the legal deadline a held notice switches to manual post. */
export const MANUAL_POST_DAYS_BEFORE_DEADLINE = 5

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000)
}

/** True from five days before the legal deadline (due_by) on. */
export function manualPostPeriodReached(today: string, dueBy: string): boolean {
  return daysBetween(today, dueBy) <= MANUAL_POST_DAYS_BEFORE_DEADLINE
}

export function assessContractNotice(input: {
  kind: ContractNoticeKind
  today: string
  dueBy: string
  factsReasons: NoticeFactsReason[]
  channel: EmailChannelEvidence
  senderVerified: boolean
  template: TemplateCheck
  followOnMarketing: boolean
}): NoticeVerdict {
  const content: NoticeReason[] = [...input.factsReasons]
  if (!input.template.ok) content.push(...input.template.reasons)
  if (input.followOnMarketing) content.push('follow_on_marketing')
  const channel: NoticeReason[] = input.channel.agreed ? [] : [input.channel.reason]
  if (input.kind === 'term_end_reminder') {
    // Optional: never an operator task. Skipped unless it can go out as written.
    if (content.length > 0 || channel.length > 0) return { action: 'skip', reasons: [...content, ...channel] }
    if (!input.senderVerified) return { action: 'hold', reasons: ['verified_sender_required'] }
    return { action: 'send', to: (input.channel as { to: string }).to }
  }
  if (content.length > 0) return { action: 'manual', status: 'manual_review_required', reasons: [...content, ...channel] }
  if (channel.length > 0) return { action: 'manual', status: 'manual_post_required', reasons: channel }
  if (!input.senderVerified) {
    return manualPostPeriodReached(input.today, input.dueBy)
      ? { action: 'manual', status: 'manual_post_required', reasons: ['verified_sender_required'] }
      : { action: 'hold', reasons: ['verified_sender_required'] }
  }
  return { action: 'send', to: (input.channel as { to: string }).to }
}

export const NOTICE_REASON_LABELS: Record<NoticeReason, string> = {
  customer_name_missing: 'kundens namn saknas',
  contract_reference_missing: 'avtalsnummer saknas',
  company_contact_missing: 'bolagets kundtjänstuppgifter (e-post eller telefon) saknas',
  contract_type_unsupported: 'avtalstypen kan inte beskrivas automatiskt (t.ex. portfölj eller kombinerat pris)',
  binding_unknown: 'bindningstiden är okänd',
  renewal_term_conflict: 'avtalet har en annan förlängningstid än bindningstiden, vilket de signerade villkoren inte beskriver',
  follow_on_terms_unknown: 'produkt och pris efter bindningstiden eller avtalets slut är inte angivna i inställningarna',
  price_unknown: 'priset efter bindningstiden kan inte läsas från avtalets frysta pris',
  notice_period_unknown: 'uppsägningstiden är okänd',
  renewal_price_unresolved: 'priset efter bindningstidens slut är inte låst (bolagets val eller standardpris saknas) eller har inte meddelats kunden i tid',
  price_change_reason_missing: 'skälet till det nya priset saknas; välj pris igen och ange skälet under Priser efter bindningstiden',
  vat_rate_unknown: 'momssatsen saknas i avtalets pris, så priset kan inte visas inklusive moms',
  customer_type_unknown: 'kundtypen (privat eller företag) saknas; fyll i den på kundkortet',
  follow_on_price_vat_unclear: 'priset efter slutet säger inte hur momsen räknas; skriv ”inkl. moms” för privatkunder i inställningarna för förlängning',
  company_phone_missing: 'bolagets telefonnummer saknas; fyll i det under Bolagsinställningar',
  company_website_missing: 'bolagets webbplats saknas; fyll i den under Bolagsinställningar',
  agreement_summary_unavailable: 'avtalssammanfattningen kunde inte läsas; kontrollera avtalet och dess prisversion',
  supply_start_unknown: 'leveransens startdatum är okänt; kontrollera avtalets startdatum',
  email_channel_not_agreed: 'kunden har inte valt e-post som kommunikationssätt',
  customer_email_missing: 'kunden saknar e-postadress för fakturor',
  verified_sender_required: 'väntar på verifierad avsändare',
  template_marketing: 'mejlmallen innehåller marknadsföring',
  template_missing_facts: 'mejlmallen saknar slutdatum, pris, uppsägningstid eller hur kunden säger upp avtalet',
  template_link_or_image: 'mejlmallen innehåller bilder eller länkar utanför fälten',
  template_inactive: 'mejlmallen är inaktiv',
  follow_on_marketing: 'texten om produkten efter slutet innehåller marknadsföring',
  email_event_disabled: 'bolaget har stängt av utskicket',
  email_send_failed: 'mejlet kunde inte skickas',
  unexpected_error: 'ett tekniskt fel stoppade beskedet; nytt försök görs automatiskt',
  contract_changing: 'kunden har ett planerat avtalsbyte',
  contract_withdrawn: 'kunden har ångrat avtalet',
}

export function noticeReasonText(reasons: readonly string[]): string {
  return reasons.map((reason) => NOTICE_REASON_LABELS[reason as NoticeReason] ?? reason).join('; ')
}
