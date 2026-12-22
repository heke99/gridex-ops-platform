// The customer's mail when a credit note has been issued (lib/billing/creditNoteEmail.ts sends it).
// Spread into the event registry, the default templates and the variable contracts, as
// lib/email/contractRenewalEmails.ts is. No imports from those modules: they import this one.
// The text says only what the system does: the note is attached, and the invoice that the
// amount is deducted from shows the note's number.

export const CREDIT_NOTE_ISSUED_EVENT = 'invoice.credit_note_issued'

export const CREDIT_NOTE_TEMPLATE_VARIABLES = ['credit_note_number', 'credit_note_date', 'credited_invoice_number', 'credit_amount'] as const

export const CREDIT_NOTE_EMAIL_EVENT_LABELS = { 'invoice.credit_note_issued': 'Kreditnota utfärdad' } as const

export const CREDIT_NOTE_DEFAULT_EMAIL_EVENT_RULES = [
  { event_key: 'invoice.credit_note_issued', template_key: 'invoice.credit_note_issued' },
]

export const CREDIT_NOTE_DEFAULT_EMAIL_TEMPLATES = [
  {
    template_key: 'invoice.credit_note_issued',
    name: 'Kreditnota utfärdad',
    subject: 'Kreditnota {{credit_note_number}} från {{company_name}}',
    body_html: '<p>Hej {{customer_name}},</p>'
      + '<p>Vi har utfärdat kreditnota <strong>{{credit_note_number}}</strong> den {{credit_note_date}}. Den minskar faktura {{credited_invoice_number}} med {{credit_amount}} inklusive moms.</p>'
      + '<p>Kreditnotan är bifogad som PDF. När beloppet dras av på en faktura står kreditnotans nummer på den fakturan.</p>'
      + '<p>Har du frågor når du oss på {{customer_service_contact}}.</p><p>Med vänlig hälsning<br>{{company_name}}</p>',
    body_text: 'Hej {{customer_name}},\n\nVi har utfärdat kreditnota {{credit_note_number}} den {{credit_note_date}}. Den minskar faktura {{credited_invoice_number}} med {{credit_amount}} inklusive moms.\n\n'
      + 'Kreditnotan är bifogad som PDF. När beloppet dras av på en faktura står kreditnotans nummer på den fakturan.\n\n'
      + 'Har du frågor når du oss på {{customer_service_contact}}.\n\nMed vänlig hälsning\n{{company_name}}',
  },
]

export const CREDIT_NOTE_EMAIL_VARIABLE_CONTRACTS = {
  'invoice.credit_note_issued': {
    eventKey: 'invoice.credit_note_issued',
    templateKey: 'invoice.credit_note_issued',
    required: ['customer_name', 'company_name', 'credit_note_number', 'credit_note_date', 'credited_invoice_number', 'credit_amount', 'customer_service_contact'],
    optional: ['first_name', 'customer_number', 'support_email', 'support_phone', 'support_url', 'portal_url'],
  },
} as const

export const CREDIT_NOTE_SAMPLE_VARIABLES: Record<(typeof CREDIT_NOTE_TEMPLATE_VARIABLES)[number], string> = {
  credit_note_number: 'KR-000001',
  credit_note_date: '2026-12-22',
  credited_invoice_number: 'F-100001',
  credit_amount: '125,00 kr',
}
