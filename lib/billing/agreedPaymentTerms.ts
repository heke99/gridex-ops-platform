import { tenantSelect } from '@/lib/supabase/tenantQuery'

/**
 * AVT-017: the payment terms the customer signed. The signed contract document (contract template) is
 * frozen on the signature request and names each filled-in field, so the agreed number of days is read
 * from the signed text itself. A contract without such a document has no recorded agreed term here.
 */
const PAYMENT_TERMS_FIELD = 'avtal.betalningsvillkor'

type Row = Record<string, unknown>
const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function fieldTexts(value: unknown, field: string): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => fieldTexts(item, field))
  if (!isRow(value)) return []
  if (value.field === field && typeof value.text === 'string') return [value.text.trim()]
  return Object.values(value).flatMap((item) => fieldTexts(item, field))
}

/** The agreed days in one signed document; null when the document does not state one whole number of days. */
export function agreedPaymentDaysFromDocument(document: unknown): number | null {
  const texts = new Set(isRow(document) ? fieldTexts(document.blocks, PAYMENT_TERMS_FIELD) : [])
  const [stated] = texts
  const days = texts.size === 1 && /^\d{1,3}$/.test(stated) ? Number(stated) : null
  return days !== null && days > 0 ? days : null
}

/** Agreed payment days per contract, from each contract's latest signed document. */
export async function loadAgreedPaymentDays(companyId: string, contractIds: readonly string[]): Promise<Map<string, number>> {
  const agreed = new Map<string, number>()
  const ids = [...new Set(contractIds)]
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await tenantSelect(companyId, 'customer_contract_signature_requests', 'id,customer_contract_id,used_at,contract_document')
      .in('customer_contract_id', ids.slice(offset, offset + 100))
      .not('used_at', 'is', null).is('revoked_at', null).order('used_at', { ascending: false }).order('id', { ascending: true })
    if (error) throw error
    const seen = new Set<string>()
    for (const row of (Array.isArray(data) ? data : []) as unknown as Row[]) {
      const contractId = String(row.customer_contract_id)
      if (seen.has(contractId)) continue
      seen.add(contractId)
      const days = agreedPaymentDaysFromDocument(row.contract_document)
      if (days !== null) agreed.set(contractId, days)
    }
  }
  return agreed
}

/** Why the invoice must stop, or null when the terms agree or no agreed term is recorded. */
export function paymentTermsDeviation(agreedDays: number | undefined, invoiceDays: number | null): string | null {
  if (agreedDays === undefined || invoiceDays === null || agreedDays === invoiceDays) return null
  return `Kundens avtal säger ${agreedDays} dagars betaltid men fakturan skulle få ${invoiceDays} dagar. Fakturan stoppas. ` +
    'Ändra betalvillkoret under Fakturering → Fakturainställningar så att det stämmer med avtalet, eller avtala nya villkor med kunden.'
}
