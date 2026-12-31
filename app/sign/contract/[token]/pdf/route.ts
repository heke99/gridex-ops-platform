import { NextRequest } from 'next/server'
import { loadOnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'
import { readArchivedSignedContractPdf } from '@/lib/customer-contracts/documents'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const page = (message: string, status: number) => new Response(message, {
  status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' },
})

/** Samma hemliga länk som visar avtalet. Bara den arkiverade filen lämnas ut, efter kontroll av dess kontrollsumma. */
export async function GET(_request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  if (!/^[a-f0-9]{64}$/i.test(token)) return page('Länken är ogiltig.', 404)
  try {
    const receipt = await loadOnlineSignatureReceipt(token)
    if (!receipt.signed_at) return page('Avtalet är inte signerat.', 404)
    const pdf = await readArchivedSignedContractPdf({ companyId: receipt.company_id, contractId: receipt.contract_id })
    if (!pdf) return page('PDF:en är inte klar ännu. Försök igen om en stund.', 404)
    return new Response(new Uint8Array(pdf), { headers: { 'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="elavtal.pdf"', 'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } })
  } catch {
    return page('Avtalet kunde inte hämtas. Öppna länken igen eller kontakta din elhandlare.', 404)
  }
}
