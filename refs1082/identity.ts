import 'server-only'
import { z } from 'zod'

// Server-only, tenant-scoped result. Obtain all matches or fail on truncation.
// "references" are never UUIDs and the public suffixes never identify records.
const id = z.string().uuid().regex(/^[0-9a-f-]{36}$/)
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const scope = z.object({
  actor:id, company:id, binding:id, snapshot:id, customer:id, contract:id,
  sourceHash:digest, versionHash:digest,
}).strict()

export const references = scope.extend({
  customerReference:z.string().regex(/^customer_[0-9a-f]{32}$/),
  contractReference:z.string().regex(/^contract_[0-9a-f]{32}$/),
  customerSuffixMatches:z.literal(1),contractSuffixMatches:z.literal(1),
  uniqueRow:z.literal(true),
}).strict()
export const decision = scope.extend({
  customerReference:references.shape.customerReference,
  contractReference:references.shape.contractReference,
  approved:z.literal(true),state:z.enum(['pending','receipt']),signed:z.boolean(),messageExists:z.boolean(),
}).strict()

type Key = Pick<z.infer<typeof scope>,'actor'|'company'|'binding'|'snapshot'|'customer'|'contract'>
export function sameSubject(a:z.infer<typeof references>, b:Key) {
  return a.company===b.company && a.actor===b.actor && a.binding===b.binding &&
    a.snapshot===b.snapshot && a.customer===b.customer && a.contract===b.contract
}
export function chosen(a:z.infer<typeof references>, b:z.infer<typeof decision>, invite:boolean){
  return sameSubject(a,b) && a.customerReference===b.customerReference &&
    a.contractReference===b.contractReference && a.sourceHash===b.sourceHash && a.versionHash===b.versionHash &&
    (invite ? !b.signed && b.state==='pending' && !b.messageExists : b.signed && (b.state==='pending' || b.messageExists))
}

export function ends(a:z.infer<typeof references>) {
  return {customer:a.customerReference.slice(-8),contract:a.contractReference.slice(-8)}
}
