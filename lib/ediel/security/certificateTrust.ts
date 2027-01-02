import { X509Certificate, createHash } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runOpenssl, opensslRefused } from '@/lib/ediel/security/opensslExec'
import { supabaseService } from '@/lib/supabase/service'
import {currentPreviousCrlException} from '@/lib/ediel/transport/exception/source'
import {verifyPreviousSignedCrlCryptography} from '@/lib/ediel/transport/exception/previousCrl'
import { checkSvkCertificatePolicy } from '@/lib/ediel/security/certificatePolicy'
import { newestCrlPerIssuer, readCrlTimes } from '@/lib/ediel/security/crl/crlTimes'
import { certificateSubjectDer, crlDerToPem } from '@/lib/ediel/security/crl/derCrl'
export type EdielCertificateTrustScope = { companyId: string; environment: 'test' | 'production'; receiverEdielId: string }
export type EdielCertificateTrustAuthority = EdielCertificateTrustScope & {
  registrationId: string; registerVersion: string; originalReference: string; originalSha256: string; authorizationReference: string;
  platformShared?: true
  recipientCertificateIds?: string[]
  recipientBusinessCodes?: Record<string, string | null>
  revokedRecipientFingerprints?: string[]
  recipientRoutes?: { family: 'PRODAT' | 'UTILTS'; address: string; subaddress: string | null; recipientCertificateIds: string[] }[]
  /** Immutable source-owner required recipient set, not an optional allowlist. */
  validFrom: string; validTo: string; recipientFingerprints: string[]; anchors: string[]; intermediates: string[]; crls: string[];
}
/** usedForRecipient: the newest list from a CA in this recipient's chain. */
export type EdielCertificateCrlTimes = { sha256: string; thisUpdate: string; nextUpdate: string; usedForRecipient: boolean }
export type EdielCertificateTrustResult = { verified: false; code: string; revoked?: true } | { platformCertificateId?: string; previousCrl?: boolean; crlTimes?: EdielCertificateCrlTimes[]; verified: true; registrationId: string; registerVersion: string; leafFingerprint: string; chainFingerprints: string[]; crlSha256: string[]; verifiedAt: string }
/** The check could not be run here. Says nothing about the certificate, and still stops. */
export const CERTIFICATE_CHECK_UNAVAILABLE = 'certificate_check_program_unavailable'
const fingerprint = (certificate: X509Certificate) => certificate.fingerprint256.replaceAll(':', '').toLowerCase()
function certificateTimeValid(c: X509Certificate, now: Date) { return Date.parse(c.validFrom) <= now.getTime() && Date.parse(c.validTo) > now.getTime() }
function bounded(values: unknown): values is string[] { return Array.isArray(values) && values.length <= 16 && values.every(value => typeof value === 'string' && value.length > 0 && value.length <= 1_048_576) }

/** PKIX verification of supplied public originals. This proves cryptography,
 * never authorization of an arbitrary supplied CA. Live callers obtain the
 * authority only through the protected versioned source-owner RPC below.
 * OpenSSL already serves the server's S/MIME crypto adapter. Missing/unsupported
 * runtime support fails closed, without a national protocol diagnostic. */
export async function verifyEdielCertificateTrust(input: {
  scope: EdielCertificateTrustScope; leafPem: string; authority: EdielCertificateTrustAuthority; now?: Date
}): Promise<EdielCertificateTrustResult> {
  const { scope, authority } = input, now = input.now ?? new Date()
  const held = (code: string): EdielCertificateTrustResult => ({ verified: false, code })
  if (!authority || authority.companyId !== scope.companyId || authority.environment !== scope.environment || authority.receiverEdielId !== scope.receiverEdielId) return held('certificate_trust_scope_mismatch')
  if (!authority.registrationId || !authority.registerVersion || !authority.originalReference || !/^[a-f0-9]{64}$/.test(authority.originalSha256) || !authority.authorizationReference
    || !Number.isFinite(now.getTime()) || !(Date.parse(authority.validFrom) <= now.getTime() && Date.parse(authority.validTo) > now.getTime())) return held('certificate_trust_authority_missing_or_expired')
  if (!bounded(authority.anchors) || !authority.anchors.length || !bounded(authority.intermediates) || !bounded(authority.crls) || !authority.crls.length || typeof input.leafPem !== 'string' || input.leafPem.length > 1_048_576) return held('certificate_trust_originals_missing_or_unbounded')
  const previous = currentPreviousCrlException(scope,authority.crls)
  if(previous){
    if(previous.certificateAuthorityId!==authority.registrationId)return held('certificate_trust_previous_crl_owner_changed')
    return verifyPreviousSignedCrlCryptography({...input,priorCrlSha256:previous.priorCrlSha256,cdpLocations:previous.cdpLocations})
  }
  return verifyPublicChain(input, now)
}

type ChainInput = {
  scope: Pick<EdielCertificateTrustScope, 'environment'>
  authority: Pick<EdielCertificateTrustAuthority, 'registrationId' | 'registerVersion' | 'recipientFingerprints' | 'anchors' | 'intermediates' | 'crls'>
  leafPem: string
}

/** Checks a proposed publication only. It cannot issue evidence for transport.
 * onHold only explains a refusal and never changes the answer. */
export async function proposedProductionLeafValid(input: Omit<ChainInput, 'scope'>, onHold?: (hold: { code: string; revoked: boolean }) => void): Promise<boolean> {
  const result = await verifyPublicChain({ ...input, scope: { environment: 'production' } }, new Date())
  if (!result.verified) onHold?.({ code: result.code, revoked: result.revoked === true })
  return result.verified
}

async function verifyPublicChain(input: ChainInput, now: Date): Promise<EdielCertificateTrustResult> {
  const { scope, authority } = input
  const held = (code: string): EdielCertificateTrustResult => ({ verified: false, code })
  let leaf: X509Certificate, certificates: X509Certificate[]
  try {
    leaf = new X509Certificate(input.leafPem)
    certificates = [...authority.intermediates, ...authority.anchors].map(pem => new X509Certificate(pem))
    if (!certificateTimeValid(leaf, now)) return held('certificate_trust_certificate_time_or_ca_invalid')
  } catch { return held('certificate_trust_certificate_invalid') }
  // A-CERT-POLICY: RSA 2048/4096 always; Svk policy OID for production recipients.
  const policy = checkSvkCertificatePolicy(input.leafPem, { requirePolicyOid: scope.environment === 'production' })
  if (!policy.ok) return held(policy.code)
  // An authorized CA alone does not bind its every subscriber to this legal
  // Ediel recipient. The immutable owner register must identify the leaf too.
  if (!Array.isArray(authority.recipientFingerprints) || authority.recipientFingerprints.length < 1 || authority.recipientFingerprints.length > 16
    || !authority.recipientFingerprints.every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))
    || !authority.recipientFingerprints.includes(fingerprint(leaf))) return held('certificate_trust_recipient_not_registered')
  const trusted = new Set(authority.anchors.flatMap(pem => { const c = new X509Certificate(pem); return c.ca && certificateTimeValid(c, now) ? [fingerprint(c)] : [] }))
  const chain = [leaf], seen = new Set([fingerprint(leaf)])
  while (!trusted.has(fingerprint(chain.at(-1)!))) {
    const child = chain.at(-1)!
    const parents = certificates.filter(c => c.ca && certificateTimeValid(c, now) && child.checkIssued(c) && child.verify(c.publicKey) && !seen.has(fingerprint(c)))
    if (parents.length !== 1 || chain.length >= 16) return held('certificate_trust_chain_missing_or_ambiguous')
    const parent = parents[0]; chain.push(parent); seen.add(fingerprint(parent))
  }
  if (chain.length === 1) return held('certificate_trust_leaf_is_ca_anchor')
  // SV.03, R26: a list whose time has passed is the previous list and is still used. A list without
  // readable times, or from the future, is not evidence. Each CA's own newest list decides.
  const pkixHeld = 'certificate_trust_pkix_or_fresh_authenticated_crl_failed'
  const lists = readCrlTimes(authority.crls)
  if (!lists || lists.some(list => list.thisUpdate.getTime() > now.getTime())) return held(pkixHeld)
  // OpenSSL follows the chain past an intermediate anchor up to the root and checks the root's list too.
  const checked = [...chain]
  for (const child of checked) for (const parent of certificates)
    if (parent.ca && certificateTimeValid(parent, now) && !seen.has(fingerprint(parent)) && child.checkIssued(parent) && child.verify(parent.publicKey)) {
      seen.add(fingerprint(parent)); checked.push(parent)
    }
  const issuers = checked.map(c => certificateSubjectDer(c))
  const used = newestCrlPerIssuer(lists).filter(list => issuers.some(issuer => issuer.equals(list.issuerDer)))
  const previousCrl = used.some(list => list.nextUpdate.getTime() <= now.getTime())
  // -no_check_time is the only OpenSSL switch that accepts the previous list, and it also stops
  // checking certificate times. Only the certificates that were time-checked above are passed on,
  // written from the parsed objects so that nothing else in the same text follows along.
  const timeValid = (pems: string[]) => pems.map(pem => new X509Certificate(pem)).filter(c => certificateTimeValid(c, now)).map(c => c.toString())
  const anchors = previousCrl ? timeValid(authority.anchors) : authority.anchors
  const intermediates = previousCrl ? timeValid(authority.intermediates) : authority.intermediates
  const crls = previousCrl ? lists.map(list => crlDerToPem(list.der)) : authority.crls
  let directory: string | null = null
  try {
    directory = await mkdtemp(join(tmpdir(), 'ediel-public-trust-'))
    const leafPath = join(directory, 'leaf.pem'), caPath = join(directory, 'anchors.pem'), intermediatePath = join(directory, 'intermediates.pem'), crlPath = join(directory, 'revocations.pem')
    await Promise.all([writeFile(leafPath, previousCrl ? leaf.toString() : input.leafPem, { mode: 0o600 }), writeFile(caPath, anchors.join('\n'), { mode: 0o600 }), writeFile(intermediatePath, intermediates.join('\n'), { mode: 0o600 }), writeFile(crlPath, crls.join('\n'), { mode: 0o600 })])
    // -crl_check_all checks actual issuer signatures and revocation for the full
    // chain, and freshness unless the previous list is in use. Default host CA
    // stores are explicitly excluded. No historical replay time may substitute
    // for the live transport verification instant.
    await runOpenssl(['verify', '-no-CApath', '-no-CAstore', '-CAfile', caPath, ...(intermediates.length ? ['-untrusted', intermediatePath] : []),
      '-CRLfile', crlPath, '-crl_check_all', '-purpose', 'smimeencrypt', ...(previousCrl ? ['-no_check_time'] : ['-attime', String(Math.floor(now.getTime() / 1000))]), leafPath], { timeout: 10_000, maxBuffer: 65_536 })
    return { verified: true, registrationId: authority.registrationId, registerVersion: authority.registerVersion, leafFingerprint: fingerprint(leaf),
      chainFingerprints: chain.map(fingerprint), crlSha256: authority.crls.map(crl => createHash('sha256').update(crl, 'utf8').digest('hex')), verifiedAt: now.toISOString(),
      previousCrl, crlTimes: lists.map(list => ({ sha256: list.sha256, thisUpdate: list.thisUpdate.toISOString(), nextUpdate: list.nextUpdate.toISOString(), usedForRecipient: used.includes(list) })) }
  } catch (error) {
    // OpenSSL verification error 23 is X509_V_ERR_CERT_REVOKED.
    const output = error as { stdout?: unknown; stderr?: unknown }
    // Only an answer from OpenSSL says anything about the certificate.
    if (!opensslRefused(error)) return held(CERTIFICATE_CHECK_UNAVAILABLE)
    return /^error 23 at \d+ depth lookup/m.test(`${output.stdout ?? ''}\n${output.stderr ?? ''}`) ? { verified: false, code: pkixHeld, revoked: true } : held(pkixHeld)
  }
  finally { if (directory) await rm(directory, { recursive: true, force: true }) }
}

/** This read-only authority port excludes caller/row metadata from trust. The
 * source publisher has a separate NOLOGIN owner role with no seeded members. */
export async function resolveEdielCertificateTrustAuthority(scope: EdielCertificateTrustScope): Promise<EdielCertificateTrustAuthority | null> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_ediel_certificate_trust_read_v1', args: { p_company_id: string; p_environment: string; p_receiver_ediel_id: string }) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_ediel_certificate_trust_read_v1', { p_company_id: scope.companyId, p_environment: scope.environment, p_receiver_ediel_id: scope.receiverEdielId })
  if (error) throw error
  if (data === null) return null
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('certificate_trust_authority_result_invalid')
  return data as EdielCertificateTrustAuthority
}
