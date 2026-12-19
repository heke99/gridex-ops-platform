// lib/customers/poaConfirmationTemplate.ts
//
// The confirmation e-mail of a fullmakt signed through a signing link
// (template poa.signing_link_confirmation) states the actual approved period
// through {{poa_validity_text}} (owner decision 2026-12-19). A company that
// saved the template while its default text said "gäller i 12 månader" keeps
// its saved text: nothing here rewrites a company's template. Readiness lists
// those companies so staff can update the text themselves. Pure.

import { poaPurposeTextContradictions } from './poaPurposes'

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

// AVT-026/AVT-067 (owner decision 2026-12-19): the confirmation mails name what
// the fullmakt covers through {{agreement_pdf_note}}. A saved company template
// that drops that variable cannot show the purposes; one that says the
// fullmakt covers only the switch contradicts them. Both are reported so staff
// can update the text; nothing here rewrites a company's template.

/** The saved templates whose text must not contradict the fullmakt's purposes. */
export const POA_PURPOSE_TEMPLATE_KEYS = [POA_CONFIRMATION_TEMPLATE_KEY, 'contract.confirmation_sent'] as const

export type PoaPurposeTemplateFinding = 'contradicts' | 'missing_purpose_note'

const PURPOSE_NOTE_VARIABLE = /\{\{\s*agreement_pdf_note\s*\}\}/

export function poaPurposeTemplateFindings(template: PoaConfirmationTemplateRow | null | undefined): PoaPurposeTemplateFinding[] {
  if (!template || template.is_active === false) return []
  const texts = [template.subject, template.body_html, template.body_text].filter((value): value is string => typeof value === 'string')
  const findings: PoaPurposeTemplateFinding[] = []
  if (texts.some((text) => poaPurposeTextContradictions(text).length > 0)) findings.push('contradicts')
  const bodies = [template.body_html, template.body_text].filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
  if (bodies.length > 0 && !bodies.some((body) => PURPOSE_NOTE_VARIABLE.test(body))) findings.push('missing_purpose_note')
  return findings
}

export type PoaPurposeTemplateReport = { companyId: string; templateKey: string; findings: PoaPurposeTemplateFinding[] }

/** One entry per company and template with a finding, sorted. */
export function companiesWithPoaPurposeTemplateFindings(rows: Array<PoaConfirmationTemplateRow & { template_key?: unknown }>): PoaPurposeTemplateReport[] {
  const reports = new Map<string, PoaPurposeTemplateReport>()
  for (const row of rows) {
    if (typeof row.company_id !== 'string' || !row.company_id || typeof row.template_key !== 'string') continue
    const findings = poaPurposeTemplateFindings(row)
    if (!findings.length) continue
    const key = `${row.company_id}\u0000${row.template_key}`
    const existing = reports.get(key)
    reports.set(key, { companyId: row.company_id, templateKey: row.template_key,
      findings: [...new Set([...(existing?.findings ?? []), ...findings])].sort() as PoaPurposeTemplateFinding[] })
  }
  return [...reports.values()].sort((a, b) => a.companyId.localeCompare(b.companyId) || a.templateKey.localeCompare(b.templateKey))
}

export const POA_PURPOSE_TEMPLATE_FINDING_TEXT: Record<PoaPurposeTemplateFinding, string> = {
  contradicts: 'texten säger att fullmakten bara gäller bytet, men den omfattar också uppgifter från nätägaren och om nuvarande avtal',
  missing_purpose_note: 'texten saknar {{agreement_pdf_note}}, så mejlet visar inte vad fullmakten omfattar',
}

export const POA_PURPOSE_TEMPLATE_WARNING = 'Fullmakten omfattar både leverantörsbytet och inhämtning av uppgifter (kunduppgifter och '
  + 'anläggnings-id från nätägaren, nuvarande avtal med bindning, uppsägning och tidigaste bytesdag från nuvarande elleverantör). '
  + 'Bekräftelsemejlen visar det genom variabeln {{agreement_pdf_note}}. Mallarna nedan behöver ses över; texten ändras inte automatiskt.'

/** A company's own fullmakt text (tenant_legal_overrides, module power_of_attorney)
 * that says the fullmakt covers less than the owner decision. Reported only. */
export type PoaLegalOverrideRow = { company_id?: unknown; module_key?: unknown; status?: unknown; title?: unknown; body?: unknown }

const IN_FORCE_OVERRIDE_STATUSES = new Set(['approved', 'published'])

export function companiesWithContradictingPoaLegalText(rows: PoaLegalOverrideRow[]): string[] {
  const ids = new Set<string>()
  for (const row of rows) {
    if (typeof row.company_id !== 'string' || !row.company_id || row.module_key !== 'power_of_attorney'
      || typeof row.status !== 'string' || !IN_FORCE_OVERRIDE_STATUSES.has(row.status)) continue
    if ([row.title, row.body].some((value) => typeof value === 'string' && poaPurposeTextContradictions(value).length > 0)) ids.add(row.company_id)
  }
  return [...ids].sort()
}

export const POA_LEGAL_TEXT_CONTRADICTION_WARNING = 'Bolagets egen fullmaktstext säger att fullmakten bara gäller bytet. Enligt ägarbeslutet '
  + 'omfattar fullmakten också inhämtning av uppgifter från nätägaren och om kundens nuvarande avtal, och dokumenten anger det. '
  + 'Se över texten; den ändras inte automatiskt.'
