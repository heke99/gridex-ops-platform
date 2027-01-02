import { adminProblem } from '@/lib/admin/adminProblem'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { openSpecification, specificationDocument } from '@/lib/production/specification'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" }
const answer = (message: string, status: number) => new Response(message, { status, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } })

/** Specifikationen att skriva ut. Databasen prövar bolag och behörighet. */
export const GET = withProtectedCustomerMask(async function GET(_request: Request, { params }: { params: Promise<{ itemId: string }> }) {
  const admin = await requirePermissionServer('billing_underlay.read')
  const { companyId } = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  const { itemId } = await params
  if (!companyId || !UUID_PATTERN.test(itemId)) return answer('Specifikationen hittades inte.', 404)
  try {
    const row = await openSpecification({ companyId, actorUserId: admin.userId }, itemId)
    if (!row) return answer('Specifikationen hittades inte.', 404)
    return new Response((await specificationDocument(row)).html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
  } catch { return answer(adminProblem('GX-BILLING-F17', 'Specifikationen kan inte visas just nu. Försök igen om en stund.'), 503) }
})
