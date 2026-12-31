import 'server-only'
import { z } from 'zod'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const field = z.string().max(4096).nullable()
const hold = z.strictObject({
  routeId: z.uuid(),
  actorId: z.uuid(),
  edielId: z.string().regex(/^[0-9]{5,6}$/),
  family: z.enum(['PRODAT', 'UTILTS']),
  address: field,
  subaddress: field,
  reference: field,
  reason: z.literal('legacy_market_unverified'),
  before: z.strictObject({
    status: z.enum(['active', 'blocked', 'inactive', 'needs_review']),
    autoSend: z.boolean(),
    verified: z.boolean(),
  }),
  after: z.strictObject({
    status: z.enum(['blocked', 'inactive', 'needs_review']),
    autoSend: z.literal(false),
    verified: z.boolean(),
  }),
  roleSha256: digest,
  rowSha256: digest,
}).refine(({ before, after }) => before.status === 'active'
  ? after.status === 'needs_review' && !after.verified
  : before.autoSend && before.status === after.status && before.verified === after.verified)

// Required since v3, including an explicit [] when the simulation found no old routes.
// Keep owners missing from the new XML. Only the server retains database IDs and digests.
export const legacyAutoHoldsSchema = z.array(hold)
  .refine(rows => new Set(rows.map(row => row.routeId.toLowerCase())).size === rows.length)
  .transform(rows => rows.map(({ edielId, family, address, subaddress, reference, before, after }) =>
    ({ edielId, family, address, subaddress, reference, before, after }))
    .sort((a, b) => a.edielId.localeCompare(b.edielId) || a.family.localeCompare(b.family)))

export type LegacyAutoHold = z.infer<typeof legacyAutoHoldsSchema>[number]

const state = z.strictObject({
  status: z.enum(['active', 'blocked', 'inactive', 'needs_review']),
  autoSend: z.boolean(),
  verified: z.boolean(),
})
const location = {
  address: z.string().max(4096).refine(value => value.trim().length > 0),
  subaddress: field, reference: field,
}
const previousStop = z.strictObject({
  routeId: z.uuid(), actorId: z.uuid(), edielId: z.string().regex(/^[0-9]{5}$/),
  family: z.enum(['PRODAT', 'UTILTS']), ...location,
  reason: z.enum(['missing_owner', 'held_owner', 'held_family', 'changed_wire']),
  rowSha256: digest, oldWireSha256: digest, candidateWireSha256: digest.nullable(),
  before: state, held: state.extend({ autoSend: z.literal(false), verified: z.literal(false) }),
}).refine(row =>
  row.held.status === (row.before.status === 'active' ? 'needs_review' : row.before.status) &&
  (row.reason === 'changed_wire') === (row.candidateWireSha256 !== null) &&
  row.oldWireSha256 !== row.candidateWireSha256)
const previousResult = z.strictObject({
  routeId: z.uuid(), oldRightRetained: z.literal(false),
  disposition: z.enum(['no_replacement', 'same_id_new_wire', 'separate_route']),
  replacement: state.extend({ ...location, wireSha256: digest, autoSend: z.literal(false) }).nullable(),
})

// An old ID can be reused. Pair the stop with the simulated result by that ID,
// never by list position, and do not send private IDs or wire digests to the UI.
export const previousElectricityHoldsSchema = z.strictObject({
  priorPlanId: z.uuid().nullable(), previousSha256: digest.nullable(), newSha256: digest,
  stops: z.array(previousStop), results: z.array(previousResult),
}).transform(({ priorPlanId, previousSha256, newSha256, stops, results }, ctx) => {
  const fail = () => {
    ctx.addIssue({ code: 'custom', message: 'registry_effects_unconfirmed' })
    return z.NEVER
  }
  if ((priorPlanId === null) !== (previousSha256 === null) || previousSha256 === newSha256 ||
      (priorPlanId === null && stops.length > 0) || stops.length !== results.length) return fail()
  const byId = new Map(results.map(result => [result.routeId.toLowerCase(), result]))
  if (byId.size !== results.length) return fail()
  const rows = []
  for (const stop of stops) {
    const key = stop.routeId.toLowerCase()
    const result = byId.get(key)
    if (!result) return fail()
    byId.delete(key)
    const { disposition, replacement } = result
    const { edielId, family, reason, before, held, address, subaddress, reference } = stop
    if ((disposition === 'no_replacement') !== (replacement === null) ||
        (replacement?.wireSha256 ?? null) !== stop.candidateWireSha256) return fail()
    if (replacement && ((replacement.status === 'active') !== replacement.verified ||
        (['inactive', 'blocked'].includes(before.status) && !['inactive', 'blocked'].includes(replacement.status)))) {
      return fail()
    }
    const after = replacement && {
      status: replacement.status, verified: replacement.verified, autoSend: replacement.autoSend,
      address: replacement.address, subaddress: replacement.subaddress, reference: replacement.reference,
    }
    rows.push({ edielId, family, reason, before, held, address, subaddress, reference, disposition, after })
  }
  if (byId.size) return fail()
  rows.sort((a, b) => a.edielId.localeCompare(b.edielId) || a.family.localeCompare(b.family))
  return { previousSha256, newSha256, rows }
})

export type PreviousElectricityHold = z.infer<typeof previousElectricityHoldsSchema>['rows'][number]
