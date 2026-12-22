// N30 (samlad åtgärdsplan 2026-12-22): which company the contract follow-up pages show. The page
// shows the company the user works in. A ?company= for another company is refused, also when the
// user is a member of it: change the working company first. Only a platform admin may open another
// company directly. The page still runs requireCompanyScopedAdminAccess for the result.
import { redirect } from 'next/navigation'
import { isUuid } from '@/lib/validation/uuid'

export function requirePageCompany(requested: unknown, access: { companyId?: string | null; isPlatformAdmin?: boolean }): string | null {
  const own = access.companyId ?? null
  if (typeof requested !== 'string' || !isUuid(requested) || requested.toLowerCase() === own?.toLowerCase()) return own
  if (access.isPlatformAdmin !== true) redirect('/no-access')
  return requested
}
