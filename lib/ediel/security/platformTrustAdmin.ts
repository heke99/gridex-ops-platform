import 'server-only'
import { createHash, X509Certificate } from 'node:crypto'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { proposedProductionLeafValid } from './certificateTrust'
import { parseCrl, verifyCrlSignature } from './crl/derCrl'
import { trustProposalInput } from './trustAdmin'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
const rpc = (): Rpc => supabaseService.rpc.bind(supabaseService) as unknown as Rpc
const uuid = z.string().uuid()
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const receiver = z.string().regex(/^[0-9]{5}$/)
const environment = z.literal('production')
const summary = z.object({
  id: uuid, environment, receiverEdielId: receiver, registerVersion: z.string().min(1),
  proposedBy: uuid, proposedAt: z.string(), validFrom: z.string(), validTo: z.string(),
  originalSha256: digest, recipientFingerprints: z.array(digest).min(1).max(16), recipientCertificateIds: z.array(uuid).min(1).max(16),
})
const overview = z.object({
  proposals: z.array(summary),
  editions: z.array(summary.extend({ decidedBy: uuid, decidedAt: z.string() })),
  crlAlarms: z.array(z.object({ id: uuid, environment, receiverEdielId: receiver, code: z.string(), failedAt: z.string(),
    url: z.string(), previousNextUpdate: z.string().nullable() })),
})
const reviewSchema = summary.extend({
  scope: z.object({ environment, platformShared: z.literal(true), replacesEditionId: uuid.optional(), receiverEdielId: receiver, registerVersion: z.string(),
    originalReference: z.string(), legalAuthorityReference: z.string(), processAuthorityReference: z.string(),
    ownerRegisterReference: z.string(), validFrom: z.string(), validTo: z.string() }).strict(),
  materials: z.object({ anchors: z.array(z.string()), intermediates: z.array(z.string()), recipientFingerprints: z.array(digest),
    crls: z.array(z.string()), crlDistributionPoints: z.array(z.string()) }).strict(),
  originalSize: z.number().int().positive().max(16_777_216), reviewSha256: digest,
  recipients: z.array(z.object({ id: uuid, fingerprintSha256: digest, publicCertificatePem: z.string().min(1).max(1_048_576),
    businessCode: z.string().trim().min(1).nullable(), addresses: z.array(z.string().trim().min(1)).min(1) })).min(1).max(16),
})
export type PlatformReview = z.infer<typeof reviewSchema>

export const sha256 = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex')
const split = (data: FormData, key: string) => String(data.get(key) ?? '').split(/\r?\n/).map(x => x.trim()).filter(Boolean)
function pems(data: FormData, key: string, crl = false) {
  const block = crl ? /-----BEGIN X509 CRL-----[a-zA-Z0-9+/=\s]+-----END X509 CRL-----/g
    : /-----BEGIN CERTIFICATE-----[a-zA-Z0-9+/=\s]+-----END CERTIFICATE-----/g
  const raw = String(data.get(key) ?? '')
  if (raw.replace(block, '').trim()) throw Error('platform_trust_public_material_required')
  return raw.match(block) ?? []
}

/** Originalet är nätägarregistret. Aldrig en p12-fil eller en privat nyckel. */
async function original(data: FormData) {
  const file = data.get('originalRegister')
  if (!(file instanceof File) || !file.size || file.size > 16_777_216 || /\.(p12|pfx|key|jks|keystore|der)$/i.test(file.name) ||
      /pkcs12/i.test(file.type)) throw Error('platform_trust_register_required')
  const bytes = Buffer.from(await file.arrayBuffer())
  if (bytes[0] === 0x30 && bytes[1] >= 0x80 || /PRIVATE KEY-----/.test(bytes.toString('latin1'))) throw Error('platform_trust_public_material_required')
  return bytes
}

export async function platformTrustOverview(actor: string) {
  const { data, error } = await rpc()('gridex_ediel_platform_recipient_trust_overview_v1', { p_actor_user_id: uuid.parse(actor) })
  if (error) throw error
  const result = overview.parse(data)
  const now = Date.now()
  const replaceableEditions = result.editions.filter(e => Date.parse(e.validFrom) <= now && now < Date.parse(e.validTo))
  return { ...result, replaceableEditions }
}

export async function platformTrustReview(actor: string, proposalId: string) {
  const { data, error } = await rpc()('gridex_ediel_platform_recipient_trust_review_v1', {
    p_actor_user_id: uuid.parse(actor), p_proposal_id: uuid.parse(proposalId),
  })
  if (error) throw error
  const review = reviewSchema.parse(data)
  if (review.id !== proposalId) throw Error('platform_trust_review_changed')
  return review
}

export async function proposePlatformTrust(actor: string, data: FormData) {
  if (data.get('confirmPlatform') !== 'yes') throw Error('platform_trust_confirmation_required')
  const proposal = trustProposalInput.parse({
    environment: 'production', receiverEdielId: receiver.parse(data.get('receiverEdielId')), registerVersion: data.get('registerVersion'),
    originalReference: data.get('originalReference'), legalAuthorityReference: data.get('legalAuthorityReference'),
    processAuthorityReference: data.get('processAuthorityReference'), ownerRegisterReference: data.get('ownerRegisterReference'),
    validFrom: data.get('validFrom'), validTo: data.get('validTo'),
    recipientFingerprints: split(data, 'recipientFingerprints').map(x => x.replaceAll(':', '').toLowerCase()),
    anchors: pems(data, 'anchors'), intermediates: pems(data, 'intermediates'), crls: pems(data, 'crls', true),
    crlDistributionPoints: split(data, 'crlDistributionPoints'),
  })
  const { anchors, intermediates, crls, recipientFingerprints, crlDistributionPoints, ...scope } = proposal
  const bytes = await original(data)
  const previous = data.get('replacesEditionId')
  const replacement = previous ? { replacesEditionId: uuid.parse(previous) } : {}
  const { data: id, error } = await rpc()('gridex_ediel_platform_recipient_trust_propose_v1', {
    p_actor_user_id: uuid.parse(actor), p_scope: { ...scope, ...replacement, platformShared: true },
    p_original_register: '\\x' + bytes.toString('hex'), p_materials: { anchors, intermediates, crls, recipientFingerprints, crlDistributionPoints },
  })
  if (error) throw error
  return uuid.parse(id)
}

/** Re-read the immutable proposal and independently compare the reviewer's original before publication.
 * The database checks both administrators, the exact review hash and the current registry again under lock. */
export async function decidePlatformTrust(actor: string, data: FormData) {
  const decision = z.enum(['approve', 'reject']).parse(data.get('decision'))
  const review = await platformTrustReview(actor, uuid.parse(data.get('proposalId')))
  if (review.proposedBy === actor || review.reviewSha256 !== data.get('reviewSha256')) throw Error('platform_trust_review_changed')
  if (decision === 'approve') {
    const bytes = await original(data)
    if (data.get('approvePlatform') !== 'yes' || bytes.length !== review.originalSize || sha256(bytes) !== review.originalSha256)
      throw Error('platform_trust_review_original_required')
    await verifyReview(review)
  }
  const { data: id, error } = await rpc()('gridex_ediel_platform_recipient_trust_decide_v1', {
    p_actor_user_id: uuid.parse(actor), p_proposal_id: review.id, p_decision: decision, p_review_sha256: review.reviewSha256,
  })
  if (error) throw error
  if (uuid.parse(id) !== review.id) throw Error('platform_trust_review_changed')
}

async function verifyReview(review: PlatformReview) {
  const { scope, materials, recipients } = review
  const p = trustProposalInput.parse({ ...scope, ...materials })
  const count = recipients.length
  if (scope.receiverEdielId !== review.receiverEdielId || scope.registerVersion !== review.registerVersion ||
      Date.parse(scope.validFrom) !== Date.parse(review.validFrom) || Date.parse(scope.validTo) !== Date.parse(review.validTo) ||
      Date.parse(scope.validTo) <= Date.now() || count !== review.recipientCertificateIds.length ||
      count !== review.recipientFingerprints.length || count !== p.recipientFingerprints.length ||
      new Set(p.recipientFingerprints).size !== count || new Set(review.recipientCertificateIds).size !== count)
    throw Error('platform_trust_review_changed')
  const cas = [...p.anchors, ...p.intermediates]
  if (cas.some(pem => !new X509Certificate(pem).ca) ||
      p.crls.some(pem => !verifyCrlSignature(parseCrl(Buffer.from(pem, 'latin1')), cas))) throw Error('platform_trust_issuer_invalid')
  for (const [i, recipient] of recipients.entries()) {
    const leaf = new X509Certificate(recipient.publicCertificatePem)
    const fingerprint = leaf.fingerprint256.replaceAll(':', '').toLowerCase()
    if (leaf.ca || recipient.id !== review.recipientCertificateIds[i] || recipient.fingerprintSha256 !== fingerprint ||
        review.recipientFingerprints[i] !== fingerprint || p.recipientFingerprints[i] !== fingerprint ||
        recipient.addresses.some(address => !leaf.checkEmail(address, { subject: 'always' })) ||
        !await proposedProductionLeafValid({ leafPem: recipient.publicCertificatePem, authority: {
          registrationId: review.id, registerVersion: p.registerVersion, anchors: p.anchors,
          intermediates: p.intermediates, crls: p.crls, recipientFingerprints: p.recipientFingerprints,
        } })) throw Error('platform_trust_leaf_invalid')
  }
}
