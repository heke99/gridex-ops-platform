// Steg 4 spår B: adminåtgärd för förtroendeutgåvan (fyra ögon) och larmlistor.
// The native SECURITY DEFINER RPCs re-check the active member and
// communication.write for exactly this company; caller guards never replace it.
import 'server-only'
import { readListRows } from '@/lib/db/readListRows'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { crlDistributionPointValid, ldapCdpDn, pemSubjectMatchesDn } from '@/lib/ediel/security/crl/crlFetch'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
const rpc = (): Rpc => supabaseService.rpc.bind(supabaseService) as unknown as Rpc
const uuid = z.string().uuid()
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const pemList = (label: string) => z.array(z.string().min(1).max(1_048_576).refine(v => v.includes(`-----BEGIN ${label}-----`), `${label} PEM krävs`)).max(16)

export const trustProposalInput = z.object({
  environment: z.enum(['test', 'production']),
  receiverEdielId: z.string().trim().min(1).max(35),
  registerVersion: z.string().trim().min(1).max(200),
  originalReference: z.string().trim().min(1).max(2048),
  legalAuthorityReference: z.string().trim().min(1).max(2048),
  processAuthorityReference: z.string().trim().min(1).max(2048),
  ownerRegisterReference: z.string().trim().min(1).max(2048),
  validFrom: z.string().datetime({ offset: true }),
  validTo: z.string().datetime({ offset: true }),
  recipientFingerprints: z.array(sha).min(1).max(16),
  anchors: pemList('CERTIFICATE').min(1),
  intermediates: pemList('CERTIFICATE'),
  crls: pemList('X509 CRL').min(1),
  crlDistributionPoints: z.array(z.string().refine(crlDistributionPointValid, 'CDP måste vara https eller LDAP för EDIEL CA v2/v3')).min(1).max(16),
}).refine(v => Date.parse(v.validTo) > Date.parse(v.validFrom), 'validTo måste vara efter validFrom')
  // An LDAP CDP is only accepted when the edition carries that very Ediel CA certificate.
  .refine(v => v.crlDistributionPoints.every(url => { const dn = ldapCdpDn(url); return dn === null || [...v.anchors, ...v.intermediates].some(pem => pemSubjectMatchesDn(pem, dn)) }),
    'LDAP-CDP kräver att motsvarande EDIEL CA-certifikat finns i utgåvan')
export type TrustProposalInput = z.infer<typeof trustProposalInput>

export async function proposeTrustEdition(input: { companyId: string; actorUserId: string; proposal: TrustProposalInput; originalRegister: Uint8Array }): Promise<string> {
  const p = trustProposalInput.parse(input.proposal)
  if (input.originalRegister.byteLength < 1 || input.originalRegister.byteLength > 16_777_216) throw new Error('ediel_certificate_trust_original_register_required')
  const { data, error } = await rpc()('gridex_ediel_certificate_trust_propose_v2', {
    p_actor_user_id: uuid.parse(input.actorUserId),
    p_scope: { companyId: uuid.parse(input.companyId), environment: p.environment, receiverEdielId: p.receiverEdielId, registerVersion: p.registerVersion,
      originalReference: p.originalReference, legalAuthorityReference: p.legalAuthorityReference, processAuthorityReference: p.processAuthorityReference,
      ownerRegisterReference: p.ownerRegisterReference, validFrom: p.validFrom, validTo: p.validTo },
    p_original_register: `\\x${Buffer.from(input.originalRegister).toString('hex')}`,
    p_materials: { recipientFingerprints: p.recipientFingerprints, anchors: p.anchors, intermediates: p.intermediates, crls: p.crls, crlDistributionPoints: p.crlDistributionPoints },
  })
  if (error) throw error
  return uuid.parse(data)
}

export async function decideTrustEdition(input: { actorUserId: string; proposalId: string; decision: 'approve' | 'reject' }): Promise<void> {
  const name = input.decision === 'approve' ? 'gridex_ediel_certificate_trust_approve_v2' : 'gridex_ediel_certificate_trust_reject_v2'
  const { error } = await rpc()(name, { p_actor_user_id: uuid.parse(input.actorUserId), p_proposal_id: uuid.parse(input.proposalId) })
  if (error) throw error
}

const overview = z.object({
  proposals: z.array(z.object({ id: uuid, environment: z.string(), receiverEdielId: z.string().max(64), registerVersion: z.string(), proposedBy: uuid,
    proposedAt: z.string(), validFrom: z.string().nullable(), validTo: z.string().nullable() })),
  crlAlarms: z.array(z.object({ id: uuid, code: z.string(), failedAt: z.string(), url: z.string(), previousNextUpdate: z.string().nullable() })),
  plaintextAlarms: z.array(z.object({ id: uuid, messageId: uuid, environment: z.string(), receiverEdielId: z.string().max(64), createdAt: z.string(),
    reason: z.enum(['missing', 'expired']).nullish() })),
})
type Lists = z.infer<typeof overview>
export type TrustAdminOverview = Lists & { rejected?: Partial<Record<keyof Lists, number>> }

/** Errors propagate: an unreadable feed is never shown as "no alarms". */
export async function readTrustAdminOverview(input: { companyId: string; actorUserId: string }): Promise<TrustAdminOverview> {
  const { data, error } = await rpc()('gridex_ediel_certificate_trust_admin_overview_v1', { p_actor_user_id: uuid.parse(input.actorUserId), p_company_id: uuid.parse(input.companyId) })
  if (error) throw error
  const inputLists = z.object({
    proposals: z.array(z.unknown()),
    crlAlarms: z.array(z.unknown()),
    plaintextAlarms: z.array(z.unknown()),
  }).parse(data)
  const lists = {
    proposals: readListRows('ediel_trust_proposals', inputLists.proposals, overview.shape.proposals.element),
    crlAlarms: readListRows('ediel_trust_crl_alarms', inputLists.crlAlarms, overview.shape.crlAlarms.element),
    plaintextAlarms: readListRows('ediel_trust_plaintext_alarms', inputLists.plaintextAlarms, overview.shape.plaintextAlarms.element),
  }
  const rejected: Partial<Record<keyof Lists, number>> = {}
  for (const key of ['proposals', 'crlAlarms', 'plaintextAlarms'] as const) {
    const count = inputLists[key].length - lists[key].length
    if (count > 0) rejected[key] = count
  }
  return Object.keys(rejected).length ? { ...lists, rejected } : lists
}
