// lib/customers/poaConfirmationTemplate.ts
//
// The confirmation e-mail of a fullmakt signed through a signing link
// (template poa.signing_link_confirmation) states the actual approved period
// through {{poa_validity_text}} (owner decision 2026-12-19). A company that
// saved the template while its default text said "gäller i 12 månader" keeps
// its saved text: nothing here rewrites a company's template. Readiness lists
// those companies so staff can update the text themselves. Pure.

export const POA_CONFIRMATION_TEMPLATE_KEY = 'poa.signing_link_confirmation'

export type PoaConfirmationTemplateRow = {
  company_id?: unknown
  subject?: unknown
  body_html?: unknown
  body_text?: unknown
  is_active?: unknown
  language?: unknown
}

const FIXED_TWELVE_MONTHS = /\b12\s*(?:&nbsp;)?\s*månader\b/i

/** True when an active saved template still promises a fixed 12 months. */
export function poaConfirmationTemplateIsStale(template: PoaConfirmationTemplateRow | null | undefined): boolean {
  if (!template || template.is_active === false) return false
  return [template.subject, template.body_html, template.body_text]
    .some((value) => typeof value === 'string' && FIXED_TWELVE_MONTHS.test(value))
}

export const POA_CONFIRMATION_TEMPLATE_WARNING = 'Mejlmallen "Bekräftelse på signerad fullmakt" (poa.signing_link_confirmation) säger '
  + 'fortfarande att fullmakten gäller i 12 månader. Fullmaktens giltighet väljs nu vid utskicket. Ersätt texten med '
  + 'variabeln {{poa_validity_text}} så att mejlet visar den period kunden godkände.'

/** Distinct company ids whose saved template still says 12 months, sorted. */
export function companiesWithStalePoaConfirmationTemplate(rows: PoaConfirmationTemplateRow[]): string[] {
  const ids = new Set<string>()
  for (const row of rows) {
    if (typeof row.company_id === 'string' && row.company_id && poaConfirmationTemplateIsStale(row)) ids.add(row.company_id)
  }
  return [...ids].sort()
}
