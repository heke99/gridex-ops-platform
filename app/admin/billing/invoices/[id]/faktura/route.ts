import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { settledInvoiceResponse, settledInvoiceIdForItem } from '@/lib/billing/settledInvoicePage'
import { customerFileAccess } from '@/lib/customers/protectedIdentity'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Fakturan att skriva ut och skicka när inget ska betalas. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePermissionServer('billing_underlay.read')
  const scope = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  const { id } = await params
  const companyId = scope?.companyId ?? null
  // R19. Samma prövning och loggning som på fakturans sida.
  if (companyId && UUID_PATTERN.test(id) && await customerFileAccess({ companyId, userId: admin.userId }, id, 'invoice') === 'denied') {
    return new Response('Du saknar behörighet till kundens uppgifter.', { status: 403, headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8' } })
  }
  return settledInvoiceResponse(companyId, await settledInvoiceIdForItem(companyId, id))
}
