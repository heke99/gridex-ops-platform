// Fel-ID: G2-TLS-KLARTEXT (T 24.A r7 Bil. A.3.2.1 s. 44, §3.1 s. 20; E53/Svk34). r4456: TR.12.
import { X509Certificate } from 'node:crypto'
import { fetchReceiverCertificatesFromExpisoft } from '@/lib/ediel/security/expisoftCertificateDirectory'
import { recipientRevocationRemembered } from '@/lib/ediel/security/recipientRevocations'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

/** Pure rule: a production PRODAT whose receiver has no encryption certificate
 * that is still running is sent in plaintext over mandatory TLS with an administrator
 * alarm. A present but unusable/untrusted certificate never qualifies: that
 * stays an S/MIME hold. Pausing is a separate owner decision, not this rule. */
export function missingRecipientCertificatePlaintextApplies(input: {
  environment: string; messageFamily: string; hasTransportException: boolean; hasControlledBinding: boolean; certificatePresent: boolean
}): boolean {
  return input.environment === 'production' && input.messageFamily === 'PRODAT' && !input.hasTransportException
    && !input.hasControlledBinding && !input.certificatePresent
}

const LISTED = 1000
/** A revoked or switched-off certificate holds the send, also after its end date. */
const HOLDING_STATUSES = ['revoked', 'suspended', 'inactive', 'invalid', 'pending_identifier']

/** Any receiver certificate (own tenant or platform-shared) for this Ediel id that has not ended counts as
 * present, in any environment. A revoked or switched-off one never counts as ended. An unknown end date counts as not ended, and so does a route certificate that is
 * not an ended receiver certificate of this receiver. The same selection decides in the database
 * (gridex_certificate_trust.recipient_certificates_v1, 20270102201000). */
export async function recipientCertificatePresent(input: RecipientCertificateScope): Promise<boolean> {
  return ['present', 'revoked'].includes(await recipientCertificateState(input))
}

type RecipientCertificateScope = { companyId: string; receiverEdielId: string | null; routeCertificateId: string | null; now?: Date }

type CertificateState = 'present' | 'revoked' | 'expired' | 'missing'

export async function recipientCertificateState(input: RecipientCertificateScope): Promise<CertificateState> {
  return (await recipientCertificateInventory(input)).state
}

// TR.15: directory searches concern a mailbox. TR.12 still judges the whole receiver.
export async function recipientCertificateInventory(input: RecipientCertificateScope, searchAddress?: string | null):
  Promise<{ state: CertificateState; otherAddressesOnly?: boolean }> {
  if (!input.receiverEdielId) return { state: 'present' } // unknown receiver: never downgrade
  const fields = 'id,valid_to,certificate_valid_to,status,encryption_status,metadata'
  const source = tenantDb(input.companyId).unscoped().from('ediel_certificates')
  const query = searchAddress ? source.select(`${fields},public_certificate_pem`) : source.select(fields)
  const { data, error } = await query
    .or(`company_id.eq.${input.companyId},and(company_id.is.null,scope.eq.platform_shared)`)
    .eq('usage', 'outbound_recipient').eq('owner_ediel_id', input.receiverEdielId)
    .in('purpose', ['encryption', 'both']).not('status', 'in', '(archived,deleted)').limit(LISTED)
  if (error) throw error
  const rows = data ?? [], now = (input.now ?? new Date()).getTime()
  const marks = (row: (typeof rows)[number]) => {
    const metadata = row.metadata as Record<string, unknown> | null
    return [row.status, row.encryption_status, metadata?.crlStatus, metadata?.crl_status].map(value => String(value ?? '').trim().toLowerCase())
  }
  const ended = (row: (typeof rows)[number]) => {
    if (marks(row).some(value => HOLDING_STATUSES.includes(value))) return false
    const ends = [row.valid_to, row.certificate_valid_to].filter(Boolean).map(value => Date.parse(String(value)))
    return ends.length > 0 && Math.max(...ends) <= now // an unreadable date gives NaN: not ended
  }
  if (rows.length >= LISTED) return { state: 'present' }
  const held = rows.filter(row => !ended(row))
  // A revoked one stops the send just like a present one, but with its own reason.
  if (held.length > 0) {
    if (held.every(row => marks(row).includes('revoked'))) return { state: 'revoked' }
    const otherAddressesOnly = !!searchAddress && held.every(row => {
      // Only a signed address can decide this. Missing or unreadable evidence stays held.
      const pem = 'public_certificate_pem' in row ? row.public_certificate_pem : null
      if (typeof pem !== 'string' || !pem || pem.length > 1_048_576) return false
      try { return !new X509Certificate(pem).checkEmail(searchAddress.trim().toLowerCase(), { subject: 'always' }) }
      catch { return false }
    })
    return { state: 'present', otherAddressesOnly }
  }
  if (input.routeCertificateId && !rows.some(row => row.id === input.routeCertificateId)) return { state: 'present' }
  if (rows.length === 0) return { state: 'missing' }
  return { state: await recipientRevocationRemembered(input.companyId, input.receiverEdielId) ? 'revoked' : 'expired' }
}

/** TR.12: "no certificate" needs an answer from the directory, at most an hour old. A directory that does not answer
 * is a temporary fault, never proof that the certificate is missing. The database requires the same answer. */
async function directoryCertificateAnswer(input: { companyId: string; receiverEdielId: string; receiverSubaddress: string | null; smtpEmail: string }): Promise<'none' | 'found' | 'unavailable'> {
  try {
    const lookup = await fetchReceiverCertificatesFromExpisoft({ smtpEmail: input.smtpEmail, edielId: input.receiverEdielId, subaddress: input.receiverSubaddress, companyId: input.companyId })
    return lookup.certificatesFound === 0 ? 'none' : 'found'
  } catch { return 'unavailable' }
}

// A certificate observed outside the sending register is evidence against
// absence only. It never authenticates a recipient or grants permission to send.
type Observation = {
  status: string
  purpose: string | null
  metadata: unknown
  valid_to: string | null
  fingerprint_sha256: string | null
  raw_certificate_pem?: string | null
  lookup_status?: string
  not_after?: string | null
  sha256_fingerprint?: string | null
  public_certificate_pem?: string | null
  certificate_pem?: string | null
  raw_der_base64?: string | null
  certificate_der?: string | null
  certificate_id?: string | null
}

function preventsAbsence(row: Observation, now: number): boolean {
  if (row.purpose === 'signing' || row.purpose === 'transport') return false
  const meta = row.metadata as Record<string, unknown> | null
  if ([row.status, meta?.crl_status, meta?.crlStatus].some(v => HOLDING_STATUSES.includes(String(v).trim().toLowerCase()))) return true
  const pem = [row.raw_certificate_pem, row.public_certificate_pem, row.certificate_pem].filter((v): v is string => !!v)
  const digests = [row.fingerprint_sha256, row.sha256_fingerprint].filter((v): v is string => !!v)
  const ends = [row.valid_to, row.not_after].filter((v): v is string => !!v)
  if (row.status === 'missing' || row.lookup_status === 'not_found') {
    return !!(pem.length || digests.length || ends.length || row.raw_der_base64 || row.certificate_der || row.certificate_id)
  }
  if (!['expired', 'valid', 'expires_soon'].includes(row.status) || !ends.length ||
      ends.some(date => !(Date.parse(date) <= now))) return true
  // Only an ended original with matching recorded evidence may be disregarded.
  const originals: Buffer[] = []
  for (const text of pem) {
    const body = /^-----BEGIN CERTIFICATE-----([a-zA-Z0-9+/=\s]+)-----END CERTIFICATE-----$/.exec(text.trim())?.[1]
    if (!body) return true
    const encoded = body.replace(/\s/g, '')
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.toString('base64') !== encoded) return true
    originals.push(bytes)
  }
  if (row.raw_der_base64) {
    const bytes = Buffer.from(row.raw_der_base64, 'base64')
    if (bytes.toString('base64') !== row.raw_der_base64) return true
    originals.push(bytes)
  }
  if (row.certificate_der) {
    if (!/^\\x(?:[\da-f]{2})+$/i.test(row.certificate_der)) return true
    originals.push(Buffer.from(row.certificate_der.slice(2), 'hex'))
  }
  if (!originals.length || !digests.length) return true
  return originals.some(original => {
    const cert = new X509Certificate(original)
    const fingerprint = cert.fingerprint256.replaceAll(':', '').toLowerCase()
    return !cert.raw.equals(original) || !(Date.parse(cert.validTo) <= now) ||
      digests.some(d => d.replaceAll(':', '').toLowerCase() !== fingerprint)
  })
}

const evidenceLimit = 100
async function evidence<T>(query: PromiseLike<{ data: T[] | null; error: unknown; count: number | null }>) {
  const { data, error, count } = await query
  if (error || !Array.isArray(data) || count !== data.length || count >= evidenceLimit) {
    throw Error('recipient_certificate_observation_incomplete')
  }
  return data
}

async function otherCertificateObserved(input: { companyId: string; receiverEdielId: string; smtpEmail: string; now?: Date }) {
  const db = tenantDb(input.companyId).unscoped()
  const smtp = input.smtpEmail.trim()
  const id = input.receiverEdielId.trim()
  if (!id || !smtp) return true
  const exact = { count: 'exact' } as const
  const actors = () => db.from('platform_actor_certificates')
    .select('status,purpose,metadata,valid_to,fingerprint_sha256,raw_certificate_pem', exact).limit(evidenceLimit)
  // Legacy directory sync could observe a different party from the route.
  // Either id can veto absence, even after expiry or detachment. Never use
  // these diagnostics to bind a certificate, choose an actor or grant trust.
  const history = async (path: 'metadata->route->>ediel_id' | 'metadata->cacheDiagnostics->>edifactPartyId') =>
    evidence(db.from('platform_actor_certificates').select('metadata', exact)
      .eq('metadata->>source', 'directory_cache_sync').eq(path, id).limit(evidenceLimit))
  const cache = (company: string | null) => {
    const query = db.from('ediel_certificate_directory_cache')
      .select('status,purpose,metadata,valid_to,not_after,fingerprint_sha256,sha256_fingerprint,public_certificate_pem,certificate_pem,raw_der_base64,certificate_der,certificate_id,lookup_status', exact)
      .limit(evidenceLimit)
    return company ? query.eq('company_id', company) : query.is('company_id', null)
  }
  const now = input.now?.getTime() ?? Date.now()
  try {
    const [identifiers, direct, routed, observed, ...cached] = await Promise.all([
      evidence(db.from('platform_actor_identifiers').select('actor_id,identifier_type', exact).eq('identifier_value', id).limit(evidenceLimit)),
      evidence(actors().eq('ediel_id', id)),
      history('metadata->route->>ediel_id'),
      history('metadata->cacheDiagnostics->>edifactPartyId'),
      ...[input.companyId, null].flatMap(company => [
        evidence(cache(company).eq('ediel_id', id)),
        evidence(cache(company).ilike('smtp_email', smtp.replace(/[\\%_]/g, '\\$&'))),
      ]),
    ])
    if ([...routed, ...observed].some(row => {
      const metadata = row.metadata as { route?: { ediel_id?: unknown }; cacheDiagnostics?: { edifactPartyId?: unknown } } | null
      return metadata?.route?.ediel_id !== id || metadata.cacheDiagnostics?.edifactPartyId !== id
    })) return true
    if ([direct, ...cached].some(rows => rows.some(row => preventsAbsence(row, now)))) return true
    const linked = identifiers.filter(item => ['edielid','ediel_id','ediel'].includes(item.identifier_type.toLowerCase()))
      .map(item => item.actor_id)
    if (!linked.length) return false
    const related = await Promise.all([
      evidence(actors().in('actor_id', linked)),
      ...[input.companyId, null].map(company => evidence(cache(company).in('platform_market_actor_id', linked))),
    ])
    return related.some(rows => rows.some(row => preventsAbsence(row, now)))
  } catch {
    // Includes unreadable originals and incomplete reads from any source.
    return true
  }
}

/** The one decision before plaintext, for the outbox and for the transport itself. */
export async function recipientPlaintextDecision(input: RecipientCertificateScope & { receiverSubaddress: string | null; smtpEmail: string }): Promise<'plaintext' | 'held' | 'revoked' | 'directory_unavailable'> {
  const state = await recipientCertificateState(input)
  if (state === 'revoked') return 'revoked'
  if (state === 'present' || !input.receiverEdielId) return 'held'
  const receiver = { ...input, receiverEdielId: input.receiverEdielId }
  if (state === 'missing') {
    const answer = await directoryCertificateAnswer(receiver)
    if (answer !== 'none') return answer === 'unavailable' ? 'directory_unavailable' : 'held'
  }
  return await otherCertificateObserved(receiver) ? 'held' : 'plaintext'
}

export async function recordPlaintextNoCertificateAlarm(input: { companyId: string; environment: string; messageId: string; receiverEdielId: string }): Promise<string> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_ediel_plaintext_alarm_record_v1', { p_company_id: input.companyId, p_environment: input.environment,
    p_message_id: input.messageId, p_receiver_ediel_id: input.receiverEdielId })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('ediel_plaintext_alarm_not_recorded')
  return data
}
