import { evidenceIpHash } from '@/lib/customer-contracts/onlineSigning'
import { readCasePoa, SecureCaseRefused, secureCaseMessage } from '@/lib/grid-owners/secureCase'
import { findSession } from '../session'
import { allowPublicRequest } from '@/lib/http/publicRateLimit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
const refuse = (message: string, status: number) => new Response(message, { status, headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } })

// Bara POST. Sessionen läses ur kakan och står aldrig i adressen eller på sidan, och en länkskanner kan inte hämta filen.
export async function POST(request: Request) {
  const ip = evidenceIpHash(request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip'))
  if (!allowPublicRequest(`grid-owner-poa:${ip ?? 'okand'}`, 20)) return refuse(secureCaseMessage('too_many_attempts'), 429)
  const form = await request.formData().catch(() => null)
  const reference = form?.get('case'), open = typeof reference === 'string' ? await findSession(reference) : null
  if (!open) return refuse(secureCaseMessage('unknown'), 404)
  try {
    const { pdf, filename } = await readCasePoa(open.link, open.session, ip)
    return new Response(new Uint8Array(pdf), { headers: { ...HEADERS, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` } })
  } catch (error) {
    if (error instanceof SecureCaseRefused) return refuse(secureCaseMessage(error.code), 404)
    console.error('[grid-owner-poa] failed', { kind: error instanceof Error ? error.name : 'database' })
    return refuse('Fullmakten kunde inte hämtas just nu. Försök igen om en stund.', 500)
  }
}
