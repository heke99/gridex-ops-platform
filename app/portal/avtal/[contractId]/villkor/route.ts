import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { readPortalContractTermsPdf } from '@/lib/customer-portal/signedContractDocument'

// "Ladda ner villkoren (PDF)" in Mina sidor (lag 2005:59 2 kap. 4 §): the full text of the
// terms of the signed-in customer's own signed contract, in the version it was signed on.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}

function refusal(status: number, message: string) {
  return new Response(message, { status, headers: { ...privateHeaders, 'Content-Type': 'text/plain; charset=utf-8' } })
}

export async function GET(_request: Request, { params }: { params: Promise<{ contractId: string }> }) {
  const { contractId } = await params
  const context = await getCustomerPortalContext()
  const result = await readPortalContractTermsPdf(context, contractId)
  if (result.kind === 'not_found') return refusal(404, 'Villkoren för avtalet kan inte visas här. Kontakta kundservice om du behöver en kopia.')
  if (result.kind === 'integrity_failed') return refusal(409, 'Villkoren för avtalet kan inte visas just nu. Kontakta kundservice så hjälper vi dig.')
  if (result.kind === 'unavailable') return refusal(503, 'Villkoren för avtalet kan inte hämtas just nu. Försök igen om en stund eller kontakta kundservice.')
  return new Response(new Uint8Array(result.bytes), {
    headers: {
      ...privateHeaders,
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'Content-Length': String(result.bytes.length),
    },
  })
}
