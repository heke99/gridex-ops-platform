import 'server-only'
import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'

// A scheduled check has no login. The database names the superadmin who approved
// a current issuer and the company to check with. Only this server process can
// open the scope, with a check id that the database has issued. No request value
// reaches it, and it lasts only for the work passed to runRecipientCheck.
const openCheck = new AsyncLocalStorage<string>()
const scope = z.strictObject({ actorUserId: z.uuid(), companyId: z.uuid() })

export const runRecipientCheck = <T>(checkId: string, work: () => Promise<T>) => openCheck.run(z.uuid().parse(checkId), work)

/** The signed-in superadmin, or the superadmin of the open scheduled check.
 * Both are read again on every call, so a lost role stops the next step. */
export async function requireRecipientReviewer() {
  const checkId = openCheck.getStore()
  if (checkId === undefined) return requirePlatformAdminActionAccess()
  const { data, error }: { data: unknown; error: unknown } = await supabaseService.rpc('ediel_recipient_check_scope_v1' as never, { p_check: checkId } as never)
  if (error) throw Error('registry_reviewer_required')
  const { actorUserId, companyId } = scope.parse(data)
  return { userId: actorUserId, companyId, isAdmin: true, isPlatformAdmin: true }
}
