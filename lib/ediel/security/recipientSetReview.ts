import 'server-only'
import { X509Certificate } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { proposedProductionLeafValid } from './certificateTrust'
import { readEdielIssuerEvidence } from './issuerCandidates'

// The protected RPC supplies the complete binding, never caller-selected
// certificates, routes or issuer fingerprints. All originals stay server-side.
const uuid = z.string().uuid()
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const receiver = z.string().regex(/^[0-9]{5}$/)
const family = z.enum(['PRODAT', 'UTILTS'])
const address = z.string().email().refine(value => value === value.toLowerCase())
const optionalText = z.string().nullable()
const epoch = z.number().finite().nullable()
const route = z.object({ registryId: uuid, family, address, subaddress: optionalText }).strict()
const recipient = z.object({
  id: uuid, fingerprintSha256: digest, publicCertificatePem: z.string().min(1).max(1_048_576),
  addresses: z.array(address).min(1).max(2), registryIds: z.array(uuid).min(1).max(2),
  family: family.nullable(), kind: optionalText, businessCode: optionalText, subaddress: optionalText,
  rowProof: z.tuple([uuid.nullable(), optionalText, address.nullable(), optionalText, optionalText, epoch, epoch, epoch, epoch]),
}).strict()
const review = z.object({
  previewOnly: z.literal(true), sendAuthorized: z.literal(false), environment: z.literal('production'),
  receiverEdielId: receiver, fileDecisionId: uuid, sourceSha256: digest, planSha256: digest, snapshotSha256: digest,
  generatedAt: z.string().datetime({ offset: true }), reviewSha256: digest,
  roots: z.array(z.object({ decisionId: uuid, version: z.enum(['v2', 'v3']), rootSha256: digest }).strict()).min(1).max(2),
  binding: z.object({
    ownerId: uuid, actorId: uuid, recipientCertificateIds: z.array(uuid).min(1).max(16),
    routes: z.array(route).min(1).max(2), recipients: z.array(recipient).min(1).max(16),
  }).strict(),
}).strict()
type Review = z.infer<typeof review>
type LeafRow = z.infer<typeof recipient>
type Failure = 'source' | 'binding' | 'issuer' | 'certificate' | 'changed'
export type RecipientSetReview = { previewOnly: true; sendAuthorized: false } & (
  | { status: 'passed'; count: number; reviewSha256: string }
  | { status: 'held'; reason: Failure }
)
const preview = { previewOnly: true, sendAuthorized: false } as const
const fingerprint = (cert: X509Certificate) => cert.fingerprint256.replaceAll(':', '').toLowerCase()
const unique = (values: string[]) => new Set(values).size === values.length

async function load(actor: string, id: string) {
  const { data, error } = await supabaseService.rpc('ediel_ca_recipient_review_v1', {
    p_actor_user_id: uuid.parse(actor), p_receiver: receiver.parse(id),
  })
  if (error) throw Error()
  const source = review.parse(data)
  if (source.receiverEdielId !== id) throw Error()
  return source
}

// Match the effective intersection used by platform_recipient_binding_v1.
// A cached "valid" label never substitutes for the row and DER dates.
function rowCurrent({ rowProof }: LeafRow, now: number) {
  const [, , , , , from, to, certFrom, certTo] = rowProof
  return (from !== null || certFrom !== null) && (to !== null || certTo !== null) &&
    Math.max(from ?? -Infinity, certFrom ?? -Infinity) <= now / 1000 &&
    Math.min(to ?? Infinity, certTo ?? Infinity) > now / 1000
}

function checkedLeaf({ binding, receiverEdielId }: Review, row: LeafRow, index: number) {
  const [party, edifactId, lookup, code, alternate] = row.rowProof
  if (row.id !== binding.recipientCertificateIds[index] || !rowCurrent(row, Date.now()) ||
      (edifactId?.trim() && edifactId !== receiverEdielId && edifactId !== party) ||
      [code, alternate].some(value => value?.trim() && value.trim() !== '*' && value.trim().toUpperCase() !== row.businessCode))
    throw Error()
  // Retain the registry's TR.11 mapping. Do not assign a generic leaf to
  // extra routes or accept a subset of its bound addresses.
  const routes = binding.routes.filter(r => (lookup === null || lookup === r.address) && (
    ((row.family === null || row.family === r.family) &&
      (row.kind !== 'PRODAT' && row.kind !== 'UTILTS' || row.kind === r.family) &&
      (row.subaddress === null || row.subaddress === r.subaddress?.toUpperCase())) ||
    (row.businessCode === null && r.family === 'UTILTS' && (row.family ?? row.kind) === 'PRODAT' &&
      (row.kind ?? 'PRODAT') === 'PRODAT' && (row.subaddress === null || row.subaddress === 'PRODAT'))))
  if (!isDeepStrictEqual(row.registryIds, routes.map(r => r.registryId)) || !unique(row.addresses) ||
      !isDeepStrictEqual(new Set(row.addresses), new Set(routes.map(r => r.address)))) throw Error()
  const leaf = new X509Certificate(row.publicCertificatePem)
  if (leaf.ca || fingerprint(leaf) !== row.fingerprintSha256 ||
      leaf.toString().replace(/\s/g, '') !== row.publicCertificatePem.replace(/\s/g, '') ||
      row.addresses.some(email => !leaf.checkEmail(email, { subject: 'always' }))) throw Error()
  return leaf
}

async function currentIssuer(decision: Review['roots'][number]) {
  // The reader verifies the fixed LDAP source, CA profile, self-signature,
  // issuer-bound CRL signature and interval before returning any bytes.
  const { candidate, crlPem } = await readEdielIssuerEvidence(decision.version)
  const root = new X509Certificate(candidate.certificatePem)
  if (candidate.version !== decision.version || candidate.sha256 !== decision.rootSha256 ||
      fingerprint(root) !== decision.rootSha256 || !root.ca) throw Error()
  return { root, decision, crlPem, candidate }
}

function current(cert: X509Certificate, now: number) {
  return Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo)
}

/** Atomic result for the entire set, never transport evidence or an approval.
 * The caller supplies the authenticated server actor. The RPC enforces access
 * afresh before any directory read and after the last PKIX check. */
export async function reviewEdielRecipientSet(actorUserId: string, receiverEdielId: string): Promise<RecipientSetReview> {
  let reason: Failure = 'source'
  try {
    const source = await load(actorUserId, receiverEdielId)
    const { roots, binding: { recipients, recipientCertificateIds: ids, routes } } = source
    const fingerprints = recipients.map(r => r.fingerprintSha256)
    reason = 'binding'
    if (ids.length !== recipients.length || !unique(ids) || !unique(fingerprints) ||
        !unique(routes.map(r => r.registryId)) || !unique(routes.map(r => r.family)) ||
        !unique(roots.map(r => r.decisionId)) || !unique(roots.map(r => r.version)) || !unique(roots.map(r => r.rootSha256)))
      throw Error()
    const leaves = recipients.map((r, i) => checkedLeaf(source, r, i))
    if (routes.some(r => r.family === 'PRODAT' && !recipients.some(row => row.registryIds.includes(r.registryId))))
      throw Error()
    reason = 'issuer'
    const issuers = await Promise.all(roots.map(root => currentIssuer(root).catch(() => null)))
    const checked = []
    for (const leaf of leaves) {
      reason = 'issuer'
      const matches = issuers.filter(item => item && leaf.checkIssued(item.root) && leaf.verify(item.root.publicKey))
      const issuer = matches[0]
      if (matches.length !== 1 || !issuer) throw Error()
      checked.push(issuer)
      reason = 'certificate'
      if (!await proposedProductionLeafValid({ leafPem: leaf.toString(), authority: {
        registrationId: issuer.decision.decisionId, registerVersion: source.sourceSha256,
        anchors: [issuer.candidate.certificatePem], intermediates: [], crls: [issuer.crlPem], recipientFingerprints: fingerprints,
      } })) throw Error()
    }
    reason = 'changed'
    if (!isDeepStrictEqual(source, await load(actorUserId, receiverEdielId))) throw Error()
    const now = Date.now()
    if (leaves.some((leaf, i) => !current(leaf, now) || !rowCurrent(recipients[i], now)) ||
        checked.some(({ root, candidate }) => !current(root, now) ||
          !(Date.parse(candidate.crlThisUpdate) <= now && now < Date.parse(candidate.crlNextUpdate)))) throw Error()
    return { ...preview, status: 'passed', count: leaves.length, reviewSha256: source.reviewSha256 }
  } catch {
    return { ...preview, status: 'held', reason }
  }
}
