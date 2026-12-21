// QB23 (owner request 2026-12-20): the facts and the send verdict of contract renewal and end
// notices. SFS 2026:1281 12 kap. 11 § (end date and its consequences), 15 § (summary of the
// main terms on automatic renewal), 7 § (free switching), 8 § (break fee only for a fixed price).
import { describe, expect, it } from 'vitest'
import { buildContractNoticeFacts, swedishLongDate } from '@/lib/contract-renewals/facts'
import type { ContractNoticeKind, ContractNoticeSource } from '@/lib/contract-renewals/types'
import { CONTACT, FOLLOW_ON, noticeRow } from './helpers/contractRenewalFixtures'
import { lockedRenewalPrice, type LockedRenewalPrice, type RenewalPriceDecision } from '@/lib/contract-renewals/renewalPrice'
import {
  agreedEmailChannel,
  assessContractNotice,
  checkNoticeTemplate,
  followOnTextsHaveMarketing,
  manualPostPeriodReached,
  marketingFindings,
} from '@/lib/contract-renewals/verdict'
import { CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE, CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES, PREVIOUS_CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE } from '@/lib/email/contractRenewalEmails'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'

function lockedPrice(overrides: Partial<RenewalPriceDecision> = {}) {
  const locked = lockedRenewalPrice({ id: 'decision-1', company_id: noticeRow().company_id, customer_id: noticeRow().customer_id,
    contract_id: noticeRow().contract_id, effective_on: '2027-03-01', price_area: 'SE3', status: 'locked', choice: 'new_prices',
    decided_by: 'company', fixed_price_ore_per_kwh: '89.9000', monthly_fee_sek: '39.00', price_option_id: null, product_name: null,
    choice_due_by: '2026-12-15', lock_on: '2026-12-16', blocked_reason: null, blocking_task_id: null, successor_snapshot_id: 'snapshot-2',
    locked_on: '2026-12-16', ...overrides })
  if (!locked) throw new Error('not locked')
  return locked
}

function facts(row: ContractNoticeSource, kind: ContractNoticeKind, contact = CONTACT, renewalPrice?: LockedRenewalPrice) {
  const result = buildContractNoticeFacts({ row, kind, contact, renewalPrice })
  if (!result.ok) throw new Error(`facts failed: ${result.reasons.join(',')}`)
  return result.facts
}

const TEMPLATE_BY_KIND: Record<ContractNoticeKind, { subject: string; body_html: string; body_text: string; template_key: string }> = {
  binding_end_notice: CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES[0],
  term_end_reminder: CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES[1],
  renewal_confirmation: CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES[2],
  fixed_term_end_notice: CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE,
}

describe('notice facts', () => {
  it('renewing variable price: same terms tills vidare, the contract notice period, no break fee, free switching', () => {
    const f = facts(noticeRow(), 'binding_end_notice')
    expect(f.priceModel).toBe('same_terms')
    expect(f.termEndDate).toBe('28 februari 2027')
    // The same last bound day as the agreement prints; the contract runs on from the day after.
    expect(f.variables.term_end_date).toBe('28 februari 2027')
    expect(f.variables.term_end_text).toContain('löper ut 28 februari 2027')
    expect(f.variables.binding_text).toContain('löper ut 28 februari 2027')
    expect(f.variables.after_term_text).toContain('tills vidare från och med 1 mars 2027, med samma elavtal och samma prisvillkor och utan ny bindningstid')
    expect(f.variables.price_after_term).toBe('Samma prisvillkor som i dag: 49 kr/mån; 6 öre/kWh spotpåslag. Priserna anges exklusive moms. Moms (25 %) tillkommer.')
    expect(f.variables.notice_period_text).toMatch(/^1 månad\. /)
    expect(f.variables.termination_text).toContain('kostnadsfritt för konsumenter och små företag att byta elleverantör')
    expect(f.variables.termination_text).toContain('inget fast pris, så ingen brytavgift')
    expect(f.variables.termination_text).toContain('e-post kundservice@alpha.example.invalid')
    expect(f.variables.terms_summary_text).toContain('Uppsägningstid: 1 månad.')
  })

  it('renewing fixed price: the locked new price, never the expired fixed price; break fee only before the binding end (8 §)', () => {
    const row = noticeRow({ contract_type: 'fixed', fixed_price_ore_per_kwh: 89.5, ...FOLLOW_ON })
    const before = facts(row, 'binding_end_notice', CONTACT, lockedPrice())
    expect(before.priceModel).toBe('renewal_price')
    expect(before.variables.price_after_term).toBe('Fast elpris: fast elpris 89,9 öre/kWh; månadsavgift 39 kr/mån. Priserna anges exklusive moms. Moms (25 %) tillkommer.')
    expect(before.variables.price_after_term).not.toContain('89,5')
    expect(before.variables.after_term_text).toContain('från och med 1 mars 2027')
    expect(before.variables.after_term_text).toContain('Det tidigare fasta priset gäller inte efter bindningstiden')
    expect(before.variables.after_term_text).not.toContain('Rörligt månadspris')
    expect(before.variables.termination_text).toContain('Säger du upp det före 1 mars 2027 kan en brytavgift tas ut')
    const product = facts(row, 'binding_end_notice', CONTACT, lockedPrice({ choice: 'area_product', decided_by: 'default_area_product',
      product_name: 'Fast pris SE3', monthly_fee_sek: null, fixed_price_ore_per_kwh: '95' }))
    expect(product.variables.price_after_term).toContain('Fast pris SE3: fast elpris 95 öre/kWh.')
    expect(product.variables.after_term_text).toContain('som Fast pris SE3')
    const after = facts(row, 'renewal_confirmation', CONTACT, lockedPrice())
    expect(after.variables.termination_text).not.toContain('brytavgift tas ut enligt')
    expect(after.variables.termination_text).toContain('ingen bindningstid längre, så ingen brytavgift')
    expect(after.variables.binding_text).toContain('löpte ut 28 februari 2027')
  })

  it('fixed term: supply continues the day after the last day as the follow-on product', () => {
    const f = facts(noticeRow({ source: 'fixed_term', term_end_on: '2027-02-28', ...FOLLOW_ON }), 'fixed_term_end_notice')
    expect(f.variables.after_term_text).toContain('från och med 1 mars 2027 enligt Rörligt månadspris, tills vidare och utan bindningstid')
    expect(f.variables.term_end_text).toBe('ditt tidsbestämda elavtal Rörligt elavtal (AV-100001) gäller till och med 28 februari 2027.')
    expect(f.variables.contract_end_date).toBe('2027-02-28')
    expect(f.variables.notice_period_text).toBe('1 månad för Rörligt månadspris.')
  })

  it('month ends and leap days are Swedish calendar days', () => {
    expect(swedishLongDate('2028-02-29')).toBe('29 februari 2028')
    expect(swedishLongDate('2027-12-31')).toBe('31 december 2027')
    const f = facts(noticeRow({ source: 'fixed_term', term_end_on: '2027-12-31', ...FOLLOW_ON }), 'fixed_term_end_notice')
    expect(f.variables.after_term_text).toContain('från och med 1 januari 2028')
  })

  it('the phone number is printed only when the company has one', () => {
    expect(facts(noticeRow(), 'binding_end_notice').variables.customer_service_contact).toBe('e-post kundservice@alpha.example.invalid')
    const withPhone = facts(noticeRow(), 'binding_end_notice', { ...CONTACT, phone: '010-123 45 67', portalUrl: 'https://portal.alpha.example.invalid' })
    expect(withPhone.variables.customer_service_contact).toBe('e-post kundservice@alpha.example.invalid, telefon 010-123 45 67')
    expect(withPhone.variables.support_phone).toBe('010-123 45 67')
    expect(withPhone.variables.termination_text).toContain('kundportalen: https://portal.alpha.example.invalid')
    expect(facts(noticeRow(), 'binding_end_notice').variables).not.toHaveProperty('support_phone')
  })

  it('a time-limited discount is not a price after the term', () => {
    const snapshot = { monthly_fee_sek: 49, spot_markup_ore_per_kwh: 6, price_components_snapshot: [
      { component_type: 'discount', calculation_type: 'discount', name: 'Rabatt första året', amount_sek: -20, unit: 'month' },
    ] }
    const f = facts(noticeRow({ price_snapshot_json: snapshot }), 'binding_end_notice')
    expect(f.variables.price_after_term).not.toMatch(/rabatt/i)
    expect(f.variables.price_after_term).toContain('49 kr/mån')
  })

  it('every missing fact is a reason, never an empty text', () => {
    const missing = buildContractNoticeFacts({ row: noticeRow({ customer_name: ' ', contract_number: null, notice_months: null,
      monthly_fee_sek: null, spot_markup_ore_per_kwh: null }), kind: 'binding_end_notice', contact: { ...CONTACT, email: null } })
    expect(missing).toEqual({ ok: false, reasons: expect.arrayContaining(['customer_name_missing', 'contract_reference_missing',
      'company_contact_missing', 'price_unknown', 'notice_period_unknown']) })
    expect(buildContractNoticeFacts({ row: noticeRow({ contract_type: 'fixed' }), kind: 'binding_end_notice', contact: CONTACT }))
      .toEqual({ ok: false, reasons: ['renewal_price_unresolved'] })
    // The follow-on product never substitutes for the renewal price of a renewing fixed-price contract.
    expect(buildContractNoticeFacts({ row: noticeRow({ contract_type: 'fixed', ...FOLLOW_ON }), kind: 'binding_end_notice', contact: CONTACT }))
      .toEqual({ ok: false, reasons: ['renewal_price_unresolved'] })
    expect(buildContractNoticeFacts({ row: noticeRow({ contract_type: 'portfolio' }), kind: 'binding_end_notice', contact: CONTACT }))
      .toEqual({ ok: false, reasons: ['contract_type_unsupported'] })
  })

  it('a renewal term other than the binding goes to review unless staff confirm tills vidare', () => {
    const row = noticeRow({ auto_renew_term_months: 24 })
    expect(buildContractNoticeFacts({ row, kind: 'binding_end_notice', contact: CONTACT })).toEqual({ ok: false, reasons: ['renewal_term_conflict'] })
    expect(buildContractNoticeFacts({ row, kind: 'binding_end_notice', contact: CONTACT, renewalTermConfirmed: true }).ok).toBe(true)
  })

  it('every default template renders every kind with the built facts and carries the 11 § and 15 § facts', () => {
    const rows: Array<[ContractNoticeKind, ContractNoticeSource]> = [
      ['binding_end_notice', noticeRow()],
      ['term_end_reminder', noticeRow()],
      ['renewal_confirmation', noticeRow({ contract_type: 'fixed', fixed_price_ore_per_kwh: 89.5, ...FOLLOW_ON })],
      ['fixed_term_end_notice', noticeRow({ source: 'fixed_term', ...FOLLOW_ON })],
    ]
    for (const [kind, row] of rows) {
      const template = TEMPLATE_BY_KIND[kind]
      const f = facts(row, kind, CONTACT, row.contract_type === 'fixed' ? lockedPrice() : undefined)
      const rendered = renderEmailTemplate({ subject: template.subject, body_html: template.body_html, body_text: template.body_text } as never,
        f.variables, { eventKey: template.template_key })
      expect(rendered.text).not.toMatch(/\{\{|undefined|null/)
      expect(rendered.text).toContain(f.termEndDate)
      expect(rendered.text).toContain(f.variables.price_after_term)
      expect(rendered.text).toContain('byta elleverantör')
      expect(checkNoticeTemplate(kind, { ...template, is_active: true })).toEqual({ ok: true })
    }
  })
})

describe('agreed e-mail channel (a)', () => {
  it('relies only on the invoice delivery method frozen at signing and the invoice address', () => {
    expect(agreedEmailChannel(noticeRow())).toEqual({ agreed: true, to: 'faktura.anna@example.invalid', evidence: 'price_snapshot.invoice_delivery_method=email' })
    expect(agreedEmailChannel(noticeRow({ contract_invoice_email: 'avtal@example.invalid' }))).toMatchObject({ agreed: true, to: 'avtal@example.invalid' })
    expect(agreedEmailChannel(noticeRow({ price_snapshot_invoice_delivery_method: null, price_snapshot_json: { invoice_delivery_method: 'email' } })))
      .toMatchObject({ agreed: true })
    expect(agreedEmailChannel(noticeRow({ price_snapshot_invoice_delivery_method: 'paper' })))
      .toEqual({ agreed: false, reason: 'email_channel_not_agreed', candidate: 'faktura.anna@example.invalid' })
    expect(agreedEmailChannel(noticeRow({ price_snapshot_invoice_delivery_method: null })))
      .toMatchObject({ agreed: false, reason: 'email_channel_not_agreed' })
    // The contact address alone is never the agreed channel.
    expect(agreedEmailChannel(noticeRow({ customer_invoice_email: null })))
      .toEqual({ agreed: false, reason: 'customer_email_missing', candidate: 'anna@example.invalid' })
    expect(agreedEmailChannel(noticeRow({ customer_invoice_email: 'inte en adress' }))).toMatchObject({ agreed: false, reason: 'customer_email_missing' })
  })
})

describe('content check (d)', () => {
  it('finds marketing words but not ordinary words that contain them', () => {
    expect(marketingFindings('Passa på! Kampanjpris just nu.')).toEqual(expect.arrayContaining(['kampanjpris', 'just nu', 'passa på']))
    expect(marketingFindings('Priserna anges exklusive moms.')).toEqual([])
    expect(followOnTextsHaveMarketing(noticeRow({ ...FOLLOW_ON, follow_on_description: 'Exklusivt erbjudande för dig' }))).toBe(true)
    expect(followOnTextsHaveMarketing(noticeRow(FOLLOW_ON))).toBe(false)
  })

  it('refuses a company template with marketing, links, images, missing facts or inactive', () => {
    const base = CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES[0]
    expect(checkNoticeTemplate('binding_end_notice', { ...base, body_html: `${base.body_html}<p>Missa inte vårt erbjudande!</p>` }))
      .toEqual({ ok: false, reasons: ['template_marketing'] })
    expect(checkNoticeTemplate('binding_end_notice', { ...base, body_html: `${base.body_html}<img src="x.png">` }))
      .toEqual({ ok: false, reasons: ['template_link_or_image'] })
    expect(checkNoticeTemplate('binding_end_notice', { ...base, body_text: `${base.body_text} https://kampanj.example.invalid` }))
      .toEqual({ ok: false, reasons: expect.arrayContaining(['template_link_or_image']) })
    expect(checkNoticeTemplate('fixed_term_end_notice', { ...PREVIOUS_CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE }))
      .toEqual({ ok: false, reasons: ['template_missing_facts'] })
    expect(checkNoticeTemplate('binding_end_notice', { ...base, is_active: false })).toEqual({ ok: false, reasons: ['template_inactive'] })
    expect(checkNoticeTemplate('binding_end_notice', null)).toEqual({ ok: false, reasons: ['template_inactive'] })
  })
})

describe('send verdict (a)-(d)', () => {
  const agreed = agreedEmailChannel(noticeRow())
  const notAgreed = agreedEmailChannel(noticeRow({ price_snapshot_invoice_delivery_method: 'paper' }))
  const ok = { ok: true } as const
  const input = { kind: 'binding_end_notice' as const, today: '2026-12-16', dueBy: '2026-12-31', factsReasons: [], channel: agreed, senderVerified: true, template: ok, followOnMarketing: false }

  it('sends only when all four hold', () => {
    expect(assessContractNotice(input)).toEqual({ action: 'send', to: 'faktura.anna@example.invalid' })
  })

  it('content first: unknown follow-on terms, template or marketing go to review', () => {
    expect(assessContractNotice({ ...input, factsReasons: ['follow_on_terms_unknown'] }))
      .toEqual({ action: 'manual', status: 'manual_review_required', reasons: ['follow_on_terms_unknown'] })
    expect(assessContractNotice({ ...input, template: { ok: false, reasons: ['template_marketing'] }, channel: notAgreed }))
      .toEqual({ action: 'manual', status: 'manual_review_required', reasons: ['template_marketing', 'email_channel_not_agreed'] })
    expect(assessContractNotice({ ...input, followOnMarketing: true })).toMatchObject({ action: 'manual', reasons: ['follow_on_marketing'] })
  })

  it('no agreed e-mail: manual post', () => {
    expect(assessContractNotice({ ...input, channel: notAgreed }))
      .toEqual({ action: 'manual', status: 'manual_post_required', reasons: ['email_channel_not_agreed'] })
  })

  it('unverified sender: held until five days before the deadline, then manual post', () => {
    expect(assessContractNotice({ ...input, senderVerified: false })).toEqual({ action: 'hold', reasons: ['verified_sender_required'] })
    expect(manualPostPeriodReached('2026-12-25', '2026-12-31')).toBe(false)
    expect(manualPostPeriodReached('2026-12-26', '2026-12-31')).toBe(true)
    expect(assessContractNotice({ ...input, senderVerified: false, today: '2026-12-26' }))
      .toEqual({ action: 'manual', status: 'manual_post_required', reasons: ['verified_sender_required'] })
  })

  it('the optional reminder is skipped instead of creating work, and held while the sender is unverified', () => {
    const reminder = { ...input, kind: 'term_end_reminder' as const }
    expect(assessContractNotice({ ...reminder, channel: notAgreed })).toEqual({ action: 'skip', reasons: ['email_channel_not_agreed'] })
    expect(assessContractNotice({ ...reminder, factsReasons: ['price_unknown'] })).toEqual({ action: 'skip', reasons: ['price_unknown'] })
    expect(assessContractNotice({ ...reminder, senderVerified: false, today: '2026-12-30' })).toEqual({ action: 'hold', reasons: ['verified_sender_required'] })
    expect(assessContractNotice(reminder)).toEqual({ action: 'send', to: 'faktura.anna@example.invalid' })
  })
})
