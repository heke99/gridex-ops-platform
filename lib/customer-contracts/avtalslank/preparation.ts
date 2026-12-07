import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { type createAvtalslankOpsClient } from './client'

const uuid = z.uuid()
const sha = z.string().regex(/^[0-9a-f]{64}$/)
const opScope = z.object({
  companyId: uuid, customerId: uuid, contractId: uuid, actorId: uuid,
  revision: z.iso.datetime({ offset: true }),
  publicationId: uuid, priceSnapshotId: uuid, legalBundleId: uuid, providerOrganizationId: uuid,
})
const transient = z.object({ status: z.enum(['in_progress', 'awaiting_scan']) })
const documentIds = { contractDocumentId: uuid, poaDocumentId: uuid.nullable() }
const lease = z.object({ status: z.literal('leased'), commandId: uuid, leaseId: uuid, ...documentIds })
const review = z.object({
  status: z.literal('review_required'), commandId: uuid, ...documentIds,
  envelopeId: uuid, recipientId: uuid, generation: z.number().int().positive(),
  priceHash: sha, totalOre: z.number().int().nonnegative(),
})
const receiptShape = z.union([lease, review, transient])
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')

type Input = z.infer<typeof opScope> & {
  title: string
  recipient: { name: string; email: string }
  expiresDays: number
  /** Original bytes generated from the caller's authorized frozen business snapshot. Never accept browser uploads here. */
  contract: Buffer
  powerOfAttorney: Buffer | null
}
type Dependencies = {
  rpc?: (args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>
  /** The trusted runtime must resolve a separate Avtalslänk credential for each OPS company. */
  provider: (companyId: string, organizationId: string) => Promise<Pick<ReturnType<typeof createAvtalslankOpsClient>, 'prepareCase'>>
}
function validatePdf(b: Buffer) {
  if (!Buffer.isBuffer(b) || b.byteLength > 10 * 1024 * 1024 || b.subarray(0,5).toString('ascii') !== '%PDF-')
    throw Error('avtalslank_invalid_source_pdf')
}

/**
 * The OPS transaction reserves stable IDs before the first provider call and
 * fences completion by lease and current contract revision. Only a quote is
 * durable here. No link, send, price acceptance or signed state is produced.
 */
export async function prepareOpsAvtalslankCase(input: Input, deps: Dependencies) {
  const scope = opScope.parse(input)
  const title = z.string().trim().min(2).max(160).parse(input.title)
  const name = z.string().trim().min(2).max(120).parse(input.recipient.name)
  const email = z.email().parse(input.recipient.email.trim().toLowerCase())
  const expiresDays = z.number().int().min(1).max(14).parse(input.expiresDays)
  // Defensive copies ensure a caller cannot mutate bytes after they are bound.
  validatePdf(input.contract)
  if (input.powerOfAttorney !== null) validatePdf(input.powerOfAttorney)
  const contract = Buffer.from(input.contract)
  const poa = input.powerOfAttorney === null ? null : Buffer.from(input.powerOfAttorney)
  const contractHash = digest(contract)
  const poaHash = poa === null ? null : digest(poa)
  const base = {
    p_company_id: scope.companyId, p_customer_id: scope.customerId, p_contract_id: scope.contractId,
    p_actor_id: scope.actorId, p_revision: scope.revision, p_publication_id: scope.publicationId,
    p_price_snapshot_id: scope.priceSnapshotId, p_legal_bundle_id: scope.legalBundleId,
    p_provider_org: scope.providerOrganizationId,
    p_intent_sha256: digest(JSON.stringify(['avtalslank-prepare-v1', title, name, email, expiresDays, contractHash, poaHash])),
    p_contract_sha256: contractHash, p_poa_sha256: poaHash,
  }
  const rpc = deps.rpc ?? (async (args: Record<string, unknown>) => {
    const {supabaseService} = await import('@/lib/supabase/service')
    return supabaseService.rpc('gridex_avtalslank_preparation_v1', args)
  })
  async function step(extra: Record<string, unknown> = {}) {
    const { data, error } = await rpc({ ...base, ...extra })
    if (error?.code === 'PT409') throw Error('avtalslank_preparation_conflict')
    if (error) throw Error('avtalslank_preparation_unconfirmed')
    const result = receiptShape.parse(data)
    if ('poaDocumentId' in result && (result.poaDocumentId === null) !== (poa === null))
      throw Error('avtalslank_preparation_scope_mismatch')
    return result
  }
  let state = await step()
  if (state.status === 'leased') {
    const { commandId, leaseId, contractDocumentId, poaDocumentId } = state
    const api = await deps.provider(scope.companyId, scope.providerOrganizationId)
    const result = await api.prepareCase({ commandId, title, recipient: {name,email}, expiresDays,
      contract: { id: contractDocumentId, bytes: contract },
      powerOfAttorney: poa === null ? null : { id: poaDocumentId!, bytes: poa } })
    if (result.status === 'review_required') {
      const b = result.binding
      if (b.organizationId !== scope.providerOrganizationId || b.contract.id !== contractDocumentId ||
        b.contract.sha256 !== contractHash || (b.powerOfAttorney?.id ?? null) !== poaDocumentId ||
        (b.powerOfAttorney?.sha256 ?? null) !== poaHash)
        throw Error('avtalslank_preparation_scope_mismatch')
    }
    state = await step({ p_lease_id: leaseId, p_result: result.status === 'awaiting_scan' ? result : {
      status: result.status, totalOre: result.totalOre, envelopeId: result.binding.envelopeId,
      recipientId: result.binding.recipientId, generation: result.binding.generation, priceHash: result.binding.priceHash,
    } })
    if (state.status === 'leased' || state.status === 'in_progress')
      throw Error('avtalslank_preparation_unconfirmed')
  }
  if (state.status !== 'review_required') return state
  return { status: state.status, commandId: state.commandId, currency: 'SEK' as const, totalOre: state.totalOre,
    binding: { organizationId: scope.providerOrganizationId, envelopeId: state.envelopeId,
      recipientId: state.recipientId, generation: state.generation, priceHash: state.priceHash,
      contract: { id: state.contractDocumentId, sha256: contractHash },
      powerOfAttorney: state.poaDocumentId === null ? null : { id: state.poaDocumentId, sha256: poaHash! } } }
}
