import 'server-only'
import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'

const receiver = z.string().regex(/^[0-9]{5}$/), key = z.string().regex(/^[0-9a-f]{64}$/)
const problem = z.enum(['duplicate', 'address', 'subaddress', 'address_and_subaddress'])
const reviews = z.strictObject({
  moves: z.array(z.strictObject({ receiverEdielId: receiver, key, certificates: z.number().int().min(1).max(16) })),
  reviews: z.array(z.strictObject({ receiverEdielId: receiver, problem })),
})
export type RouteReviews = z.infer<typeof reviews>
export type RouteProblem = z.infer<typeof problem>

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
const rpc: Rpc = (name, args) => supabaseService.rpc(name as never, args as never) as unknown as ReturnType<Rpc>

/** The page passes the person and company its own guard has confirmed. The database checks the role again. */
export async function readRouteReviews(actorUserId: string, companyId: string): Promise<RouteReviews> {
  const { data, error } = await rpc('ediel_certificate_route_reviews_v1', { p_actor_user_id: z.uuid().parse(actorUserId), p_company_id: z.uuid().parse(companyId) })
  if (error) throw Error('route_reviews_unavailable')
  return reviews.parse(data)
}

/** Moves the link of the reviewed certificates only. The key binds the move to what was shown. */
export async function moveCertificateRoute(input: { receiverEdielId: string; key: string }): Promise<void> {
  const who = await requirePlatformAdminActionAccess()
  if (who.isAdmin !== true || who.isPlatformAdmin !== true) throw Error('route_move_reviewer_required')
  const to = receiver.parse(input.receiverEdielId)
  const { data, error } = await rpc('ediel_certificate_route_move_v1', {
    p_actor_user_id: z.uuid().parse(who.userId), p_company_id: z.uuid().parse(who.companyId), p_receiver: to, p_key: key.parse(input.key),
  })
  if (error || z.strictObject({ receiptId: z.uuid(), receiverEdielId: z.literal(to) }).safeParse(data).success !== true) throw Error('route_move_not_confirmed')
}
