'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { moveCertificateRoute, readRouteReviews, type RouteProblem } from '@/lib/ediel/security/certificateRouteMoves'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'

type Hold = RouteProblem | 'ambiguous'
export type RouteReviewState =
  | { kind: 'preview'; proof: string; moves: { receiverEdielId: string; certificates: number }[]
      holds: { receiverEdielId: string; problem: Hold }[]; remaining: number }
  | { kind: 'result'; confirmed: string[]; uncertain?: string }
  | { kind: 'error'; message: string }
  | null

// En flytt tar ett gemensamt lås. Kör en i taget och begränsa varje godkännande.
const batchSize = 5

async function loadReview() {
  const who = await requirePlatformAdminActionAccess()
  if (!who.isAdmin || !who.isPlatformAdmin || !who.roles.some(isPlatformSuperAdminRole)) {
    throw Error('route_review_scope_required')
  }
  if (!who.companyId) return { kind: 'error' as const, message: 'Välj ett bolag först.' }
  const { moves, reviews } = await readRouteReviews(who.userId, who.companyId)
  const holds = new Map<string, Hold>()
  for (const { receiverEdielId: id, problem } of reviews) {
    holds.set(id, holds.has(id) && holds.get(id) !== problem ? 'ambiguous' : problem)
  }
  const seen = new Set<string>()
  for (const { receiverEdielId: id } of moves) {
    if (seen.has(id)) holds.set(id, 'ambiguous')
    seen.add(id)
  }
  const eligible = moves.filter(row => !holds.has(row.receiverEdielId))
  const batch = eligible.slice(0, batchSize)
  // Även nyckeln för varje enskild flytt ingår. Den stannar på servern.
  const proof = createHash('sha256').update(JSON.stringify([who.userId, who.companyId, batch])).digest('hex')
  const preview: RouteReviewState = {
    kind: 'preview', proof,
    moves: batch.map(({ receiverEdielId, certificates }) => ({ receiverEdielId, certificates })),
    holds: Array.from(holds, ([receiverEdielId, problem]) => ({ receiverEdielId, problem })),
    remaining: eligible.length - batch.length,
  }
  return { batch, preview }
}

export async function reviewGridOwnerRoutes(_previous: RouteReviewState, form: FormData): Promise<RouteReviewState> {
  const current = await loadReview().catch(() => null)
  if (!current) return { kind: 'error', message: adminProblem('GX-NETWORK-OWNERS-D129', 'Listan kunde inte läsas. Kontrollera din behörighet och försök igen.', 'access') }
  if (current.kind === 'error') return current
  if (form.get('action') === 'preview') return current.preview
  if (form.get('action') !== 'approve' || !current.batch.length || form.get('proof') !== current.preview.proof) {
    return { kind: 'error', message: 'Underlaget stämmer inte längre. Inget flyttades. Granska listan på nytt.' }
  }

  const confirmed: string[] = []
  let uncertain: string | undefined
  for (const row of current.batch) {
    try {
      // Den befintliga flytten prövar behörighet och underlag igen under lås och kräver kvitto.
      await moveCertificateRoute(row)
      confirmed.push(row.receiverEdielId)
    } catch {
      uncertain = row.receiverEdielId
      break
    }
  }
  revalidatePath('/admin/network-owners')
  revalidatePath('/admin/ediel/certificate-trust/platform/recipients')
  return { kind: 'result', confirmed, uncertain }
}
