import 'server-only'
import { readListRows } from '@/lib/db/readListRows'
import { X509Certificate } from 'node:crypto'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { EDIEL_CRL_SOURCE_SYSTEM_ACCOUNT_ID } from '@/lib/auth/systemAccounts'
import { crlSourceKey, parsePublicCertificate, type ParsedPublicCertificate } from '@/lib/ediel/security/certificateCdp'
import { crlDistributionPointValid, crlUrlAllowed } from '@/lib/ediel/security/crl/crlFetch'

/**
 * M-11 (ägarbeslut 2026-12-12): ett schemalagt jobb föreslår CRL-källor som systemaktören; en verklig
 * behörig användare beslutar. Ingen människa styr ett enskilt förslag. Varje föreslagen URI måste finnas
 * som CDP i ett lagrat publikt certifikat som är utfärdat (signaturkontroll) av en CA i utgåvan, klara
 * samma form som crl_url_valid_v1 och ha en värd på EDIEL_CRL_ALLOWED_HOSTS. Värdlistan kontrolleras bara här
 * i applikationen; propose-RPC:n är endast körbar av service_role och kontrollerar systemaktören, aktuell utgåva,
 * crl_url_valid_v1-formen och bevisets form, men inte värdlistan.
 */
export const CRL_SOURCE_SYSTEM_ACTOR_ID = EDIEL_CRL_SOURCE_SYSTEM_ACCOUNT_ID

export type PublicCertificateRecord = { table: 'platform_actor_certificates' | 'ediel_certificate_directory_cache'; id: string; companyId: string | null; pem: string
  /** Stored status column; only usable statuses may back a proposal. */
  status?: string | null }
export type TrustEdition = { authorityVersionId: string; companyId: string; environment: string; caPems: string[]; crlUrls: string[] }
export type CrlSourceEvidence = { source: 'system'; issuer: string; certificates: Array<{ table: PublicCertificateRecord['table']; id: string; fingerprintSha256: string }> }
export type PlannedCrlSource = { authorityVersionId: string; companyId: string; url: string; evidence: CrlSourceEvidence }

const MAX_EVIDENCE = 256
/** Stored statuses that may back a proposal; revoked, expired, not_yet_valid, invalid, mismatch, missing are excluded. */
const USABLE_STATUSES = new Set(['valid', 'expires_soon', 'unknown'])
export const certificateStatusUsable = (status: string | null | undefined) => status == null || USABLE_STATUSES.has(status)

function caCertificates(pems: readonly string[]): X509Certificate[] {
  return pems.flatMap(pem => { try { const ca = new X509Certificate(pem); return ca.ca ? [ca] : [] } catch { return [] } })
}

/** Pure: which (edition, CDP) pairs to propose, with the certificates they were derived from. */
export function planCrlSourceProposals(input: { certificates: readonly PublicCertificateRecord[]; editions: readonly TrustEdition[]; allowedHosts: readonly string[]; now?: Date }): PlannedCrlSource[] {
  const now = input.now ?? new Date()
  const plans = new Map<string, PlannedCrlSource>()
  for (const edition of input.editions) {
    const cas = caCertificates(edition.caPems)
    if (cas.length === 0) continue
    const existing = new Set(edition.crlUrls.map(crlSourceKey))
    for (const record of input.certificates) {
      // Platform-shared certificates apply to every company; company rows only to their own company.
      if (record.companyId && record.companyId !== edition.companyId) continue
      if (!certificateStatusUsable(record.status)) continue
      // One malformed certificate (DER, extension or CDP) is skipped; it never aborts the job.
      let parsed: ParsedPublicCertificate
      try {
        const leaf = new X509Certificate(record.pem)
        if (!cas.some(ca => leaf.checkIssued(ca) && leaf.verify(ca.publicKey))) continue
        parsed = parsePublicCertificate(leaf.raw, now)
      } catch { continue }
      if (parsed.validity === 'expired' || parsed.validity === 'not_yet_valid') continue
      for (const cdp of parsed.crlDistributionPoints) {
        // The canonical form (default LDAP port, decoded DN, lowercase scheme/host) is what is checked and proposed.
        const url = crlSourceKey(cdp)
        if (existing.has(url) || !crlDistributionPointValid(url) || !crlUrlAllowed(url, input.allowedHosts)) continue
        const key = `${edition.authorityVersionId}\n${url}`
        const plan = plans.get(key) ?? { authorityVersionId: edition.authorityVersionId, companyId: edition.companyId, url,
          evidence: { source: 'system', issuer: parsed.issuer, certificates: [] } }
        plans.set(key, plan)
        if (plan.evidence.certificates.length < MAX_EVIDENCE && !plan.evidence.certificates.some(c => c.fingerprintSha256 === parsed.fingerprintSha256))
          plan.evidence.certificates.push({ table: record.table, id: record.id, fingerprintSha256: parsed.fingerprintSha256 })
      }
    }
  }
  return [...plans.values()]
}

/** Re-checks every plan against the certificates it cites; a URI that is not a CDP of a cited certificate is refused. */
export function assertPlanBackedByCertificates(plan: PlannedCrlSource, certificates: readonly PublicCertificateRecord[], allowedHosts: readonly string[]): void {
  if (!crlDistributionPointValid(plan.url) || !crlUrlAllowed(plan.url, allowedHosts)) throw new Error('crl_source_url_not_allowed')
  const byFingerprint = new Map<string, string[]>()
  for (const c of certificates) { try { const p = parsePublicCertificate(c.pem); byFingerprint.set(p.fingerprintSha256, p.crlDistributionPoints.map(crlSourceKey)) } catch { /* unparsable rows are ignored */ } }
  const source = crlSourceKey(plan.url)
  if (plan.evidence.certificates.length === 0 || !plan.evidence.certificates.every(c => byFingerprint.get(c.fingerprintSha256)?.includes(source)))
    throw new Error('crl_source_url_not_in_certificate')
}

export interface CrlSourceProposalPort {
  listCertificates(companyIds: readonly string[]): Promise<PublicCertificateRecord[]>
  listEditions(): Promise<TrustEdition[]>
  propose(plan: PlannedCrlSource): Promise<string | null>
}

/**
 * Job result. `submitted` counts propose calls that succeeded; the RPC is idempotent and returns the existing
 * proposal (or nothing for an already published source), so it is not a count of new proposals.
 */
export type CrlSourceProposalJobResult = { planned: number; submitted: number; failed: number }

export async function runCrlSourceProposalJob(input: { port: CrlSourceProposalPort; allowedHosts: readonly string[]; now?: Date }): Promise<CrlSourceProposalJobResult> {
  const editions = await input.port.listEditions()
  const companyIds = [...new Set(editions.map(e => e.companyId))]
  if (companyIds.length === 0) return { planned: 0, submitted: 0, failed: 0 }
  const certificates = await input.port.listCertificates(companyIds)
  const plans = planCrlSourceProposals({ certificates, editions, allowedHosts: input.allowedHosts, now: input.now })
  let submitted = 0, failed = 0
  for (const plan of plans) {
    try { assertPlanBackedByCertificates(plan, certificates, input.allowedHosts); await input.port.propose(plan); submitted++ } catch { failed++ }
  }
  return { planned: plans.length, submitted, failed }
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
const rpc = (): Rpc => supabaseService.rpc.bind(supabaseService) as unknown as Rpc
const editionSchema = z.array(z.object({ authorityVersionId: z.string().uuid(), companyId: z.string().uuid(), environment: z.string(), caPems: z.array(z.string()), crlUrls: z.array(z.string()) }))
type Rows = PromiseLike<{ data: Array<Record<string, unknown>> | null; error: unknown }> & { range: (a: number, b: number) => Rows; not: (c: string, o: string, v: null) => Rows }

async function pages(make: () => Rows): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make().range(from, from + 999)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)

/** Platform job (no user session): reads public certificate columns only, proposes via the system actor.
 * Company rows are read per edition company through tenantDb; platform-shared rows (no company) via unscoped(). */
export function supabaseCrlSourceProposalPort(): CrlSourceProposalPort {
  return {
    async listCertificates(companyIds) {
      const shared = tenantDb(companyIds[0]).unscoped() as unknown as { from: (t: string) => { select: (c: string) => Rows & { is: (c: string, v: null) => Rows } } }
      // service-role-undantag PLATTFORMSTABELL_UTAN_COMPANY_ID: Aktörernas publika certifikat ligger i den gemensamma katalogen.
      const readActors = () => pages(() => shared.from('platform_actor_certificates').select('id,status,raw_certificate_pem').not('raw_certificate_pem', 'is', null))
      // service-role-undantag COMPANY_ID_NULL_UTTRYCKLIGT: Endast gemensamma katalogposter utan bolag hämtas här.
      const readShared = () => pages(() => shared.from('ediel_certificate_directory_cache').select('id,company_id,status,public_certificate_pem,certificate_pem').is('company_id', null))
      const [actors, sharedCache, ...companyCache] = await Promise.all([
        readActors(), readShared(),
        ...companyIds.map(companyId => pages(() => tenantDb(companyId).from('ediel_certificate_directory_cache').select('id,company_id,status,public_certificate_pem,certificate_pem') as Rows)),
      ])
      return [
        ...actors.flatMap(r => text(r.raw_certificate_pem) ? [{ table: 'platform_actor_certificates' as const, id: String(r.id), companyId: null, pem: text(r.raw_certificate_pem)!, status: text(r.status) }] : []),
        ...[...sharedCache, ...companyCache.flat()].flatMap(r => { const pem = text(r.public_certificate_pem) ?? text(r.certificate_pem); return pem ? [{ table: 'ediel_certificate_directory_cache' as const, id: String(r.id), companyId: text(r.company_id), pem, status: text(r.status) }] : [] }),
      ]
    },
    async listEditions() {
      const { data, error } = await rpc()('gridex_ediel_crl_source_candidates_v1', {})
      if (error) throw error
      return editionSchema.parse(data)
    },
    async propose(plan) {
      const { data, error } = await rpc()('gridex_ediel_crl_source_propose_v1', { p_actor_user_id: CRL_SOURCE_SYSTEM_ACTOR_ID, p_company_id: plan.companyId,
        p_authority_version_id: plan.authorityVersionId, p_url: plan.url, p_evidence: plan.evidence })
      if (error) throw error
      return typeof data === 'string' ? data : null
    },
  }
}

const proposalSchema = z.array(z.object({ id: z.string().uuid(), environment: z.string(), authorityVersionId: z.string().uuid(), url: z.string(),
  evidence: z.object({ issuer: z.string().optional(), certificates: z.array(z.object({ table: z.string(), id: z.string(), fingerprintSha256: z.string() })) }),
  proposedBy: z.string().uuid(), proposedAt: z.string() }))
export type PendingCrlSourceProposal = z.infer<typeof proposalSchema>[number]

/** Pending proposals; the RPC re-checks that the caller is a platform admin and scopes the list to this company. */
export async function readPendingCrlSourceProposals(input: { companyId: string; actorUserId: string }): Promise<PendingCrlSourceProposal[]> {
  const { data, error } = await rpc()('gridex_ediel_crl_source_proposals_v1', { p_actor_user_id: input.actorUserId, p_company_id: input.companyId })
  if (error) throw error
  const proposals = readListRows('ediel_crl_source_proposals', data, proposalSchema.element)
  if (Array.isArray(data) && data.length && !proposals.length) throw Error('ediel_crl_source_proposals_unreadable')
  return proposals
}

export async function decideCrlSourceProposal(input: { companyId: string; actorUserId: string; proposalId: string; decision: 'approve' | 'reject' }): Promise<void> {
  const { error } = await rpc()('gridex_ediel_crl_source_decide_v1', { p_actor_user_id: z.string().uuid().parse(input.actorUserId), p_company_id: z.string().uuid().parse(input.companyId),
    p_proposal_id: z.string().uuid().parse(input.proposalId), p_decision: input.decision })
  if (error) throw error
}
