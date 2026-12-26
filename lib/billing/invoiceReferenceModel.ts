/**
 * Uppgifter som fakturan ska innehålla eller hänvisa till enligt elsystemförordningen 12 kap. 12–13 §§ (25.18).
 * De sparas i companies.billing_settings.invoice_reference. Inget här läggs på fakturan eller i fakturafilen ännu.
 * Ren modell utan databas.
 */
type JsonRecord = Record<string, unknown>

export type InvoiceReferenceValues = {
  /** Sidan med 12 § punkt 6–14: uppsägning, byte, jämförelse, elens ursprung, ersättning, klagomål, rättigheter, tvistlösning. */
  informationUrl: string
  /** Var kunden hittar avtalets innehåll. */
  termsUrl: string
  /** Oberoende användarrådgivning: namn och kontaktväg. */
  adviceContact: string
}
export type InvoiceReferenceField = keyof InvoiceReferenceValues
export type InvoiceReferenceMissing = InvoiceReferenceField | 'supportEmail' | 'supportPhone'

export const INVOICE_REFERENCE_LABELS: Record<InvoiceReferenceMissing, string> = {
  informationUrl: 'Webbadress till kundinformationen',
  termsUrl: 'Webbadress till avtalets innehåll',
  adviceContact: 'Oberoende användarrådgivning',
  supportEmail: 'Kundtjänstens e-post',
  supportPhone: 'Kundtjänstens telefon',
}
export const INVOICE_REFERENCE_MAX_LENGTH: Record<InvoiceReferenceField, number> = { informationUrl: 300, termsUrl: 300, adviceContact: 300 }

export type InvoiceReferenceView = {
  revision: number
  values: Record<InvoiceReferenceField, string | null>
  supportEmail: string | null
  supportPhone: string | null
  missing: InvoiceReferenceMissing[]
  /** Hänvisningen så som den kan stå på fakturan. Null tills allt finns. */
  preview: string | null
}

const object = (value: unknown): JsonRecord => value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

export function readInvoiceReference(company: { billing_settings?: unknown; support_email?: unknown; phone?: unknown }): InvoiceReferenceView {
  const saved = object(object(company.billing_settings).invoice_reference)
  const values = { informationUrl: text(saved.information_url), termsUrl: text(saved.terms_url), adviceContact: text(saved.advice_contact) }
  const supportEmail = text(company.support_email), supportPhone = text(company.phone)
  const missing = (Object.entries({ ...values, supportEmail, supportPhone }) as Array<[InvoiceReferenceMissing, string | null]>)
    .filter(([, value]) => value === null).map(([field]) => field)
  return {
    revision: Number.isSafeInteger(saved.revision) && Number(saved.revision) > 0 ? Number(saved.revision) : 0,
    values, supportEmail, supportPhone, missing,
    preview: missing.length ? null : [
      `Kundtjänst: ${supportEmail}, ${supportPhone}.`,
      `Ditt avtal finns på ${values.termsUrl}.`,
      `På ${values.informationUrl} kan du läsa om uppsägning, byte av elleverantör, jämförelse av avtal, elens ursprung, övriga tjänster, ersättning, klagomål, dina rättigheter och tvistlösning.`,
      `Oberoende rådgivning: ${values.adviceContact}.`,
    ].join(' '),
  }
}

export function isPublicHttpsUrl(value: string): boolean {
  if (/\s/.test(value)) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.')
  } catch { return false }
}

export type InvoiceReferenceFieldErrors = Partial<Record<InvoiceReferenceField | 'expectedRevision', string>>
export type InvoiceReferenceActionState = { status: 'idle' | 'saved' | 'unchanged' | 'error'; message: string; revision?: number; fieldErrors?: InvoiceReferenceFieldErrors }
export const IDLE_INVOICE_REFERENCE_STATE: InvoiceReferenceActionState = { status: 'idle', message: '' }

/** Prövar formuläret på servern. Bolaget läses aldrig ur formuläret. */
export function parseInvoiceReferenceForm(formData: FormData):
  | { ok: true; expectedRevision: number; values: InvoiceReferenceValues }
  | { ok: false; fieldErrors: InvoiceReferenceFieldErrors } {
  const single = (name: string) => { const all = formData.getAll(name); return all.length === 1 && typeof all[0] === 'string' ? all[0].trim() : '' }
  const fieldErrors: InvoiceReferenceFieldErrors = {}
  const revision = single('expected_revision')
  if (!/^[0-9]{1,9}$/.test(revision)) fieldErrors.expectedRevision = 'Sidan saknar giltig version. Ladda om sidan.'
  const values = { informationUrl: single('information_url'), termsUrl: single('terms_url'), adviceContact: single('advice_contact') }
  for (const field of ['informationUrl', 'termsUrl'] as const) {
    if (!isPublicHttpsUrl(values[field]) || values[field].length > INVOICE_REFERENCE_MAX_LENGTH[field]) fieldErrors[field] = 'Ange en fullständig webbadress som börjar med https://.'
  }
  if (values.adviceContact.length < 5 || values.adviceContact.length > INVOICE_REFERENCE_MAX_LENGTH.adviceContact) fieldErrors.adviceContact = 'Ange namn och kontaktväg, 5–300 tecken.'
  return Object.keys(fieldErrors).length ? { ok: false, fieldErrors } : { ok: true, expectedRevision: Number(revision), values }
}
