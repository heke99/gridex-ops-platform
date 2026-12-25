// r4456: KQ7, A204
import type { EdielMessageRow } from '../types'
import type { PermissionMarketTransitionResult } from '../permissions/permissionMarketTransition'
import type { SupplyObjectPartition } from '../flows/supplyMarketTransition'
import type { ReceivedProdatFinalResponsePlan } from '../core/receivedProdatFinalResponsePlan'
import type { CanonicalRuntimeDecision } from '../core/runtimeDecision'

type Entry = { id: string | null; li: string | null; status: 'rejected' | 'held' | 'applied' }
declare const heldBrand: unique symbol
export type HeldProdatReply = Readonly<{ [heldBrand]: true }>
type Owner = {
  sourceId: string; companyId: string; environment: string; rawPayload: string
  entries: ReadonlyMap<number, Entry>
  positives: ReadonlySet<number>
}
const partitions = new WeakMap<HeldProdatReply, Owner>()
function issue(owner: Owner): HeldProdatReply {
  const reply = Object.freeze({}) as HeldProdatReply
  partitions.set(reply, owner)
  return reply
}

const heldSupplyReasons: readonly string[] = ['z05_accepted_relationship_baseline_required', 'z05_original_object_mismatch']

export function requiresHeldPartition(message: EdielMessageRow, permission: PermissionMarketTransitionResult | null,
  supply: readonly SupplyObjectPartition[] | null): boolean {
  return Boolean(permission?.manifest?.some(row => row.status === 'held') ||
    (message.message_code === 'Z05' && supply?.some(row => row.disposition !== 'applied' && heldSupplyReasons.includes(row.reason))))
}

/** Cross-check the native partition with the exact same invocation's physical
 * response owner. Missing, copied and whole-message decisions grant nothing. */
export async function heldProdatReply(message: EdielMessageRow, decision: CanonicalRuntimeDecision,
  permission: PermissionMarketTransitionResult | null, supply: readonly SupplyObjectPartition[] | null): Promise<HeldProdatReply | undefined> {
  if (!message.company_id || !message.raw_payload || message.direction !== 'inbound' || message.message_family !== 'PRODAT') return
  const { readReceivedCanonicalProdatResponseValidation } = await import('../core/runtimeDecision')
  const facet = readReceivedCanonicalProdatResponseValidation(decision, message)
  if (!facet || facet.responses.some(response => response.scope !== 'object')) return
  const entries = new Map<number, Entry>()
  for (const own of facet.objects) {
    entries.set(own.lineIndex, { id: own.id, li: own.li, status: own.outcome === 'negative' ? 'rejected' : 'held' })
  }
  let held = false, rejected = false
  const seen = new Set<number>()
  const partition = permission?.manifest ?? supply
  if (!partition || partition.length !== entries.size) return
  if (permission && (permission.sourceMessageId !== message.id || permission.sourceCode !== message.message_code
    || permission.sourcePayloadHash !== facet.sourcePayloadHash)) return
  for (const row of partition) {
    const index = row.object.registers[0].segmentIndex
    const entry = entries.get(index)
    if (!entry || seen.has(index) || entry.id !== row.object.objectId) return
    seen.add(index)
    if ('status' in row) {
      if ((entry.status === 'rejected') !== (row.status === 'rejected')) return
      entry.status = row.status
    } else {
      if (message.message_code !== 'Z05') return
      if (row.disposition === 'applied') {
        if (entry.status === 'rejected') return
        entry.status = 'applied'
      } else if (entry.status === 'rejected' ? row.reason !== 'own_application_not_accepted' : !heldSupplyReasons.includes(row.reason)) return
    }
    held ||= entry.status === 'held'
    rejected ||= entry.status === 'rejected'
  }
  if (!held || !rejected) return
  return issue({ sourceId: message.id, companyId: message.company_id, environment: message.environment,
    rawPayload: message.raw_payload, entries, positives: new Set() })
}

function ownerFor(reply: HeldProdatReply, source: EdielMessageRow) {
  const owner = partitions.get(reply)
  if (owner && owner.sourceId === source.id && owner.companyId === source.company_id
    && owner.environment === source.environment && owner.rawPayload === source.raw_payload) return owner
  throw Error('APERAK_PRODAT_OBJECT_OUTCOME_SCOPE_MISMATCH')
}

/** Only protected receipts may add positive groups, including an independently
 * answerable hold. Never change the original negative-only capability. */
export async function withHeldReplyReceipts(reply: HeldProdatReply, source: EdielMessageRow, plans: readonly ReceivedProdatFinalResponsePlan[]) {
  const owner = ownerFor(reply, source)
  const { receivedProdatFinalResponseQualification } = await import('../core/receivedProdatFinalResponsePlan')
  const positives = new Set<number>()
  for (const plan of plans) {
    const indices = receivedProdatFinalResponseQualification({ plan, sourceMessage: source })
    const entry = indices?.length === 1 && owner.entries.get(indices[0])
    if (!indices || !entry || entry.status === 'rejected' || entry.li !== plan.acknowledgedReferences[0]) {
      throw Error('APERAK_PRODAT_OBJECT_OUTCOME_SCOPE_MISMATCH')
    }
    positives.add(indices[0])
  }
  return issue({ ...owner, positives })
}

export function checkedHeldReply(reply: HeldProdatReply | undefined, source: EdielMessageRow) {
  if (reply) ownerFor(reply, source)
  return reply
}

export function heldReplyOutcome(reply: HeldProdatReply, sourceId: string, raw: string | null | undefined, index: number,
  id: string | null, li: string | null) {
  const owner = partitions.get(reply)
  const entry = owner?.entries.get(index)
  if (!owner || owner.sourceId !== sourceId || owner.rawPayload !== raw || !entry || entry.id !== id || entry.li !== li) return null
  return owner.positives.has(index) ? 'positive' : entry.status
}
