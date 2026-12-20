import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { readPortalSignedContractPdf } from '@/lib/customer-portal/signedContractDocument'

// QB23 (avtalsmallar-plan avsnitt 7): "Ladda ner avtal (PDF)" in Mina sidor.
// Only the signed-in customer's own contract in the session's company, as the
// archived bytes after the hash check; anything else is a 404 without a
// Storage read. Ended contracts stay downloadable.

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
  const result = await readPortalSignedContractPdf(context, contractId)
  if (result.kind === 'not_found') return refusal(404, 'Det signerade avtalet kan inte visas här. Kontakta kundservice om du behöver en kopia.')
  if (result.kind === 'integrity_failed') return refusal(409, 'Det signerade avtalet kan inte visas just nu. Kontakta kundservice så hjälper vi dig.')
  if (result.kind === 'unavailable') return refusal(503, 'Det signerade avtalet kan inte hämtas just nu. Försök igen om en stund eller kontakta kundservice.')
  return new Response(new Uint8Array(result.bytes), {
    headers: {
      ...privateHeaders,
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'Content-Length': String(result.bytes.length),
    },
  })
}
