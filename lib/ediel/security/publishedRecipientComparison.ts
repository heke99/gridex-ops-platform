import 'server-only'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { comparePublishedRecipients, publishedRecipientSnapshot } from './publishedRecipientEvidence'

const uuid = z.string().uuid()
const selection = z.strictObject({
  companyId: uuid, routeId: uuid, family: z.enum(['PRODAT','UTILTS']),
  receiverEdielId: z.string().regex(/^[0-9]{5}$/).refine(v => !['91100','91109','91999','65999'].includes(v)),
})
const phase = z.discriminatedUnion('phase',[
  z.strictObject({ phase: z.literal('binding') }),
  z.strictObject({ phase: z.literal('recheck'), expectedSha256: z.string().regex(/^[0-9a-f]{64}$/) }),
])
const stopped = { previewOnly:true, approved:false, sendAuthorized:false, status:'held' } as const

const candidate = z.strictObject({
  projection:z.strictObject({
    searchId:uuid, fingerprints:z.array(z.string().regex(/^[0-9a-f]{64}$/)).min(1).max(16),
  }),
  snapshot:publishedRecipientSnapshot,
})

type Query = z.infer<typeof selection>
type Purpose = z.infer<typeof phase>

/** Only an authenticated server caller may supply the actor and selected route.
 * The database checks the administrator, company and registry again on every call.
 * No browser-provided PEM, lookup address, comparison or receipt enters the proof. */
export function comparePublishedRecipientRoute(actorUserId:string, selected:Query, use:Purpose) {
  return compare(actorUserId,selected,use,false)
}

/** A dry run of a missing shared registration. Always rolls back. The
 * directory answer must already exist under TR.15 for the approved address.
 * No comparison is transferable between a draft and a live registration. */
export function comparePublishedRecipientCandidates(actorUserId:string, selected:Query, use:Purpose) {
  return compare(actorUserId,selected,use,true)
}

async function compare(
  actorUserId: string, selected: Query, use: Purpose, projection: boolean,
) {
  try {
    const actor = uuid.parse(actorUserId)
    const { companyId, routeId, family, receiverEdielId } = selection.parse(selected)
    const purpose = phase.parse(use)
    if (projection && family!=='PRODAT') return stopped
    const read = async (snapshot:unknown, expected:unknown) => {
      const args = {
        p_actor_user_id: actor, p_company_id: companyId, p_route_id: routeId, p_receiver: receiverEdielId,
        p_family: family, p_snapshot: snapshot, p_expected: expected,
      }
      const { data, error } = projection
        ? await supabaseService.rpc('ediel_registry_recipient_candidates_v1',args)
        : await supabaseService.rpc('ediel_registry_recipient_comparison_v1',args)
      if (error || !data) throw Error()
      return data
    }
    const raw = await read(null,null)
    const preview = projection ? candidate.parse(raw) : null
    const first = preview?.snapshot ?? publishedRecipientSnapshot.parse(raw)
    if (preview && !isDeepStrictEqual(preview.projection.fingerprints,first.binding.recipients.map(r=>r.fingerprintSha256))) return stopped
    const { scope } = first
    if (scope.companyId!==companyId || scope.routeId!==routeId || scope.family!==family ||
        scope.receiverEdielId!==receiverEdielId) return stopped
    // Keep this snapshot private and ephemeral. A second read and atomic SQL
    // comparison run after all leaf, issuer and signed-list checks have passed.
    let reads = 0
    return await comparePublishedRecipients({
      async readCurrent(asked) {
        if (!isDeepStrictEqual(asked,scope) || reads>=2) throw Error()
        if (++reads===1) return first
        const fresh = await read(null,null)
        if (!preview) return fresh
        const repeated = candidate.parse(fresh)
        if (!isDeepStrictEqual(repeated.projection,preview.projection)) throw Error()
        return repeated.snapshot
      },
      async compareCurrent(asked,expected) {
        if (reads!==2 || !isDeepStrictEqual(asked,scope)) throw Error()
        return read(preview ?? first,expected)
      },
    }, scope, purpose, preview?.projection)
  } catch {
    return stopped
  }
}
