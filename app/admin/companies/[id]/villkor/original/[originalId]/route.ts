import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { loadCompanyLegalOriginal } from '@/lib/legal/tenantLegalChoices'

export const dynamic = 'force-dynamic'

/** The original exactly as it was received; always a download, never rendered on our domain. */
export const GET = withProtectedCustomerMask(async function GET(_request: Request, context: { params: Promise<{ id: string; originalId: string }> }) {
  await requirePlatformAdminAccess()
  const { id, originalId } = await context.params
  const original = await loadCompanyLegalOriginal(id, originalId)
  if (!original) return new Response('Originalet hittades inte.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  return new Response(original.content, {
    headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(original.fileName)}`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  })
})
