// A received PRODAT Z06 (F: E64, G: E32) as the grid owner sends it: transaction reason in
// CCI+Z13/CAV, an invoicee party (NAD+IV) and no end user party (NAD+UD). The business segments
// come from the profile renderer; the envelope and the invoicee party are added here.
// TGT 2.1.x is reception since the step 7 test register, so Gridex never drafts this message.
import { buildProfiledProdatSegments } from '@/lib/ediel/prodat/builders/profileRenderer'
import { validateRulebookMessage } from '@/lib/ediel/rulebook/validator'

export const TGT_Z06_DRAFT_REFUSAL = /ska komma från Edielportalen och kan inte genereras som Gridex-utkast/

export function receivedZ06Wire(variant: 'F' | 'G', invoiceeId = 'BILL-A'): string {
  const rendered = buildProfiledProdatSegments({
    context: { code: 'Z06', senderEdielId: '54321', legalSenderId: '54321', receiverEdielId: '12345', bgmReference: 'DOC', transactionReference: 'LI',
      customerName: 'Synthetic', meterPointId: 'A', meterPointIdAgency: '9' } as Parameters<typeof buildProfiledProdatSegments>[0]['context'],
    variant, mode: 'test',
  })
  const segments = rendered.segments as readonly string[]
  const body = [...segments.slice(0, -1), `NAD+IV+${invoiceeId}::89++Invoicee+BOX A+Other++99999+NO`, segments.at(-1)!]
  return ["UNB+UNOC:3+54321:ZZ+12345:ZZ+261210:1943+REF1++23-DDQ-PRODAT'", "UNH+1+PRODAT:D:96B:UN:E2SE6A'",
    ...body.map((segment) => `${segment}'`), `UNT+${body.length + 2}+1'`, "UNZ+1+REF1'"].join('')
}

/** Issue codes of the reception validation of the wire (inbound, 2026-12-10). */
export function receivedZ06IssueCodes(raw: string): string[] {
  return validateRulebookMessage({ family: 'PRODAT', code: 'Z06', direction: 'inbound', rawPayload: raw, referenceDate: '2026-12-10' } as Parameters<typeof validateRulebookMessage>[0])
    .issues.map((issue) => issue.code)
}
