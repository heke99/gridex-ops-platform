import { X509Certificate, createHash } from 'crypto'
import { Client } from 'ldapts'
import { resolveEdielCertificateTrustAuthority, verifyEdielCertificateTrust, type EdielCertificateTrustScope } from '@/lib/ediel/security/certificateTrust'
import { rememberRecipientRevocations } from '@/lib/ediel/security/recipientRevocations'
import { supabaseService } from '@/lib/supabase/service'

export type ExpisoftCertificateLookupResult = {
  lookupEmail: string
  ldapUrl: string
  fetchedFromLdap: boolean
  verifiedCacheHit?: true
  /** TR.15: the public answer of an earlier search for the same address, taken from the log. */
  answeredFromLog?: true
  throttled: boolean
  certificatesFound: number
  certificates: Array<{
    certificateId: string | null
    fingerprintSha256: string
    pem: string
    subject: string
    issuer: string
    serialNumber: string
    validFrom: string
    validTo: string
    status: 'valid' | 'expired' | 'not_yet_valid' | 'invalid' | 'unknown'
    crlStatus: 'not_checked' | 'unknown'
    subjectAltNames: string | null
    crlDistributionPoints: string | null
  }>
  diagnostics: Record<string, unknown>
}

function clean(value?: string | null): string | null {
  const trimmed = String(value ?? '').trim()
  return trimmed.length > 0 ? trimmed : null
}

function uuidOrNull(value?: string | null): string | null {
  const cleaned = clean(value)
  return cleaned && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cleaned)
    ? cleaned
    : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function ldapHost() {
  return process.env.EDIEL_EXPISOFT_LDAP_HOST ?? 'sodir01.expisoft.se'
}

function ldapPort() {
  const parsed = Number(process.env.EDIEL_EXPISOFT_LDAP_PORT ?? '389')
  return Number.isFinite(parsed) ? parsed : 389
}

function ldapBaseDn() {
  return process.env.EDIEL_EXPISOFT_LDAP_BASE_DN ?? 'c=se'
}

function ldapTimeoutMs() {
  const parsed = Number(process.env.EDIEL_EXPISOFT_LDAP_TIMEOUT_MS ?? '15000')
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15000
}

async function withTimeout<T>(promise: Promise<T>, label: string, timeoutMs = ldapTimeoutMs()): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} timeout after ${timeoutMs} ms`)), timeoutMs)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

export function expisoftLdapUrlForMail(email: string): string {
  return `ldap://${ldapHost()}:${ldapPort()}/${ldapBaseDn()}?userCertificate?sub?mail=${email}`
}

function escapeLdapFilter(value: string): string {
  return value
    .replace(/\\/g, '\\5c')
    .replace(/\*/g, '\\2a')
    .replace(/\(/g, '\\28')
    .replace(/\)/g, '\\29')
    .replace(/\0/g, '\\00')
}

function derToPem(raw: Buffer): string {
  const b64 = raw.toString('base64').match(/.{1,64}/g)?.join('\n') ?? raw.toString('base64')
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`
}

function certStatus(cert: X509Certificate): 'valid' | 'expired' | 'not_yet_valid' | 'invalid' {
  const now = Date.now()
  const from = Date.parse(cert.validFrom)
  const to = Date.parse(cert.validTo)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 'invalid'
  if (from > now) return 'not_yet_valid'
  if (to <= now) return 'expired'
  return 'valid'
}

function extractCrlDistributionPoints(cert: X509Certificate): string | null {
  const info = cert.infoAccess
  if (!info) return null
  const lines = info.split(/\r?\n/).map((line: string) => line.trim()).filter(Boolean)
  const crlLines = lines.filter((line: string) => /ca issuers|ocsp|crl/i.test(line))
  return crlLines.length > 0 ? crlLines.join('\n') : null
}

function looksLikeBase64Certificate(value: string): boolean {
  const compact = value.replace(/\s+/g, '')
  return compact.length > 200 && /^[A-Za-z0-9+/=]+$/.test(compact)
}

function normalizeLdapCertificateValue(value: unknown): Buffer[] {
  if (!value) return []
  if (Buffer.isBuffer(value)) return [value]
  if (value instanceof Uint8Array) return [Buffer.from(value)]
  if (Array.isArray(value)) return value.flatMap(normalizeLdapCertificateValue)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return []

    const pemMatch = trimmed.match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/)
    if (pemMatch?.[1]) return [Buffer.from(pemMatch[1].replace(/\s+/g, ''), 'base64')]

    if (looksLikeBase64Certificate(trimmed)) return [Buffer.from(trimmed.replace(/\s+/g, ''), 'base64')]

    return [Buffer.from(trimmed, 'binary')]
  }
  return []
}

function getLdapEntryValue(entry: Record<string, unknown>, requestedName: string): unknown {
  const requestedLower = requestedName.toLowerCase()
  const foundKey = Object.keys(entry).find((key) => key.toLowerCase() === requestedLower)
  return foundKey ? entry[foundKey] : undefined
}

function extractCertificateValuesFromLdapEntry(entry: Record<string, unknown>): Buffer[] {
  const values: Buffer[] = []
  const directAttributeNames = [
    'userCertificate',
    'userCertificate;binary',
    'usercertificate',
    'usercertificate;binary',
    'userSMIMECertificate',
    'userSMIMECertificate;binary',
    'usersmimecertificate',
    'usersmimecertificate;binary',
  ]

  for (const attributeName of directAttributeNames) {
    values.push(...normalizeLdapCertificateValue(getLdapEntryValue(entry, attributeName)))
  }

  // Some LDAP clients normalize attribute names to lowercase or include options.
  // Expisoft/OpenLDAP output may show "usercertificate::" even when requesting
  // "userCertificate". Accept any userCertificate attribute, case-insensitively,
  // but avoid duplicate buffers later by fingerprint.
  for (const [key, value] of Object.entries(entry)) {
    if (key.toLowerCase().startsWith('usercertificate') || key.toLowerCase().startsWith('usersmimecertificate')) {
      values.push(...normalizeLdapCertificateValue(value))
    }
  }

  const seen = new Set<string>()
  return values.filter((buffer) => {
    if (buffer.length === 0) return false
    const fingerprint = createHash('sha256').update(buffer).digest('hex')
    if (seen.has(fingerprint)) return false
    seen.add(fingerprint)
    return true
  })
}

type DirectoryScope = {
  partyId?: string | null
  companyId?: string | null
  edielId?: string | null
  subaddress?: string | null
  platformMarketActorId?: string | null
}

function cacheIdentity(input: DirectoryScope) {
  return {
    party_id: uuidOrNull(input.partyId),
    ediel_id: clean(input.edielId),
    platform_market_actor_id: clean(input.platformMarketActorId),
    subaddress: clean(input.subaddress),
  }
}

async function cachedLookup(email: string, input: DirectoryScope): Promise<Record<string, unknown> | null> {
  let query = supabaseService
    .from('ediel_certificate_directory_cache')
    .select('fetched_at,certificate_id,sha256_fingerprint,public_certificate_pem,subject,issuer,serial_number,not_before,not_after,status,subject_alt_names,crl_distribution_points')
    .eq('smtp_email', email)
    .eq('environment', 'production')
    .eq('purpose', 'encryption')
    .eq('source', 'expisoft_ldap')
    .eq('lookup_status', 'found')
  const companyId = clean(input.companyId)
  query = companyId === null ? query.is('company_id', null) : query.eq('company_id', companyId)
  for (const [column, value] of Object.entries(cacheIdentity(input))) {
    query = value === null ? query.is(column, null) : query.eq(column, value)
  }
  const { data, error } = await query.order('fetched_at', { ascending: false }).limit(1).maybeSingle()
  if (error && !['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error.code ?? '')) throw error
  return (data as Record<string, unknown> | null) ?? null
}

async function upsertCacheRow(input: {
  partyId?: string | null
  companyId?: string | null
  smtpEmail: string
  edielId?: string | null
  subaddress?: string | null
  platformMarketActorId?: string | null
  certificateId: string | null
  pem: string
  rawDer: Buffer
  cert: X509Certificate
  status: string
  diagnostics: Record<string, unknown>
}) {
  const payload = {
    party_id: uuidOrNull(input.partyId),
    company_id: clean(input.companyId),
    platform_market_actor_id: clean(input.platformMarketActorId),
    smtp_email: input.smtpEmail,
    ediel_id: clean(input.edielId),
    subaddress: clean(input.subaddress),
    source: 'expisoft_ldap',
    certificate_id: input.certificateId,
    public_certificate_pem: input.pem,
    certificate_pem: input.pem,
    raw_der_base64: input.rawDer.toString('base64'),
    certificate_der: `\\x${input.rawDer.toString('hex')}`,
    subject: input.cert.subject,
    issuer: input.cert.issuer,
    serial_number: input.cert.serialNumber,
    not_before: new Date(input.cert.validFrom).toISOString(),
    not_after: new Date(input.cert.validTo).toISOString(),
    sha256_fingerprint: createHash('sha256').update(input.rawDer).digest('hex').toUpperCase(),
    fingerprint_sha256: createHash('sha256').update(input.rawDer).digest('hex').toUpperCase(),
    key_usage: null,
    subject_alt_names: input.cert.subjectAltName,
    crl_distribution_points: extractCrlDistributionPoints(input.cert),
    fetched_at: new Date().toISOString(),
    last_validated_at: new Date().toISOString(),
    last_checked_at: new Date().toISOString(),
    valid_from: new Date(input.cert.validFrom).toISOString(),
    valid_to: new Date(input.cert.validTo).toISOString(),
    environment: 'production',
    purpose: 'encryption',
    lookup_key: input.smtpEmail,
    lookup_status: 'found',
    status: input.status,
    metadata: { source: 'expisoft_ldap', diagnostics: input.diagnostics },
    diagnostics: { ...input.diagnostics, edifactPartyId: clean(input.partyId) },
  }
  // The legacy unique key spans all customers. Refresh a matching row only.
  // Concurrent or foreign reservations may prevent caching, never reassign them.
  let update = supabaseService.from('ediel_certificate_directory_cache').update(payload)
    .eq('smtp_email', input.smtpEmail)
    .eq('sha256_fingerprint', payload.sha256_fingerprint)
    .eq('environment', payload.environment)
    .eq('purpose', payload.purpose)
    .eq('source', payload.source)
    .eq('lookup_status', 'found')
    .in('status', ['valid', 'not_yet_valid'])
  update = payload.company_id === null ? update.is('company_id', null) : update.eq('company_id', payload.company_id)
  for (const [column, value] of Object.entries(cacheIdentity(input))) {
    update = value === null ? update.is(column, null) : update.eq(column, value)
  }
  const refreshed = await update.select('id')
  const result = refreshed.error || refreshed.data?.length ? refreshed :
    await supabaseService.from('ediel_certificate_directory_cache').upsert(payload, {
      onConflict: 'smtp_email,sha256_fingerprint', ignoreDuplicates: true,
    })
  if (result.error && !['42P01', '42703', 'PGRST204', 'PGRST205'].includes(result.error.code ?? '')) throw result.error
}

function certificateIdentity(input: DirectoryScope) {
  return {
    company_id: clean(input.companyId),
    owner_party_id: uuidOrNull(input.partyId),
    owner_ediel_id: clean(input.edielId),
    owner_subaddress: clean(input.subaddress),
    environment: 'production',
    usage: 'outbound_recipient',
    purpose: 'encryption',
    message_family: 'PRODAT',
    message_type: 'PRODAT',
    source: 'expisoft_ldap',
  }
}

// UUIDv5 in the URL namespace. The primary key arbitrates concurrent inserts,
// without overwriting an earlier registration or any retained restrictions.
function directoryCertificateId(identity: ReturnType<typeof certificateIdentity>, fingerprint: string) {
  const name = JSON.stringify(['gridex/ediel/expisoft/recipient/v1', identity, fingerprint])
  const hash = createHash('sha1').update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex')).update(name).digest()
  hash[6] = (hash[6] & 15) | 0x50
  hash[8] = (hash[8] & 63) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-')
}

class RecipientCertificateNeedsReview extends Error {}

async function registeredRecipientId(input: DirectoryScope, smtpEmail: string, fingerprint: string): Promise<string | null> {
  const payload = certificateIdentity(input)
  // The same public key material may be registered for several actors.
  // A directory refresh cannot transfer ownership or clear retained restrictions.
  let query = supabaseService.from('ediel_certificates')
    .select('id,status,encryption_status,needs_verification,metadata')
    .eq('fingerprint_sha256', fingerprint)
    .eq('environment', payload.environment)
    .eq('source', payload.source)
    .eq('purpose', payload.purpose)
    .eq('usage', payload.usage)
    .eq('message_family', payload.message_family)
    .eq('message_type', payload.message_type)
    .eq('is_private_material_available', false)
    .eq('has_private_material', false)
  query = payload.company_id === null
    ? query.is('company_id', null).eq('scope', 'platform_shared')
    : query.eq('company_id', payload.company_id)
  for (const key of ['owner_ediel_id', 'owner_party_id', 'owner_subaddress'] as const) {
    const value = payload[key]
    query = value === null ? query.is(key, null) : query.eq(key, value)
  }
  const existing = await query.limit(2)
  if (existing.error) {
    if (['42P01', '42703', 'PGRST204', 'PGRST205'].includes(existing.error.code ?? '')) return null
    throw existing.error
  }
  if (existing.data?.length) {
    const row = existing.data[0]
    const metadata = row.metadata as Record<string, unknown> | null
    if (existing.data.length !== 1 || !row.id || row.needs_verification !== false ||
      !['valid', 'active'].includes(row.status) || row.encryption_status !== 'valid' ||
      [metadata?.crl_status, metadata?.crlStatus].some(v =>
        ['revoked','invalid','suspended','inactive','validation_failed','archived','deleted','mismatch','not_yet_valid'].includes(text(v)?.toLowerCase() ?? '')) ||
      [metadata?.ownerEdielId, metadata?.owner_ediel_id].some(v => v != null && v !== payload.owner_ediel_id) ||
      (metadata?.lookupEmail != null && text(metadata.lookupEmail)?.toLowerCase() !== smtpEmail) ||
      text(metadata?.lookupMail)?.toLowerCase() !== smtpEmail) {
      throw new RecipientCertificateNeedsReview('Befintligt mottagarcertifikat behöver granskas före återanvändning.')
    }
    return row.id
  }
  return null
}

async function upsertOutboundRecipientCertificate(input: {
  partyId?: string | null
  companyId?: string | null
  smtpEmail: string
  edielId?: string | null
  subaddress?: string | null
  pem: string
  rawDer: Buffer
  cert: X509Certificate
  status: string
}): Promise<string | null> {
  const fingerprint = createHash('sha256').update(input.rawDer).digest('hex').toUpperCase()
  const publicSecretReference = `public://ediel-certificates/expisoft_ldap/${encodeURIComponent(input.smtpEmail)}/${fingerprint}`
  const now = new Date().toISOString()
  const identity = certificateIdentity(input)
  const payload = {
    ...identity,
    id: directoryCertificateId(identity, fingerprint),
    scope: identity.company_id === null ? 'platform_shared' : 'tenant_owned',
    certificate_type: 'smime',
    display_name: `Expisoft ${input.edielId ?? input.smtpEmail}${input.subaddress ? `:${input.subaddress}` : ''}`,
    public_certificate_pem: input.pem,
    subject: input.cert.subject,
    issuer: input.cert.issuer,
    serial_number: input.cert.serialNumber,
    fingerprint_sha256: fingerprint,
    certificate_fingerprint: fingerprint,
    certificate_valid_from: new Date(input.cert.validFrom).toISOString(),
    certificate_valid_to: new Date(input.cert.validTo).toISOString(),
    valid_from: new Date(input.cert.validFrom).toISOString(),
    valid_to: new Date(input.cert.validTo).toISOString(),
    encryption_status: input.status === 'valid' ? 'valid' : input.status,
    status: input.status === 'valid' ? 'active' : input.status,
    secret_reference: publicSecretReference,
    p12_secret_reference: null,
    private_key_secret_reference: null,
    is_private_material_available: false,
    has_private_material: false,
    needs_verification: false,
    last_validation_at: now,
    last_verified_at: now,
    updated_at: now,
    metadata: {
      source: 'expisoft_ldap',
      lookupMail: input.smtpEmail,
      ldapUrl: expisoftLdapUrlForMail(input.smtpEmail),
      ownerEdielId: clean(input.edielId),
      owner_ediel_id: clean(input.edielId),
      edifactPartyId: clean(input.partyId),
      ownerSubaddress: clean(input.subaddress),
      owner_subaddress: clean(input.subaddress),
      messageFamily: 'PRODAT',
      message_family: 'PRODAT',
      messageType: 'PRODAT',
      message_type: 'PRODAT',
      usage: 'outbound_recipient',
      purpose: 'encryption',
      secretReference: publicSecretReference,
      publicCertificateOnly: true,
      isPrivateMaterialAvailable: false,
      privateMaterialStoredAsSecretReferenceOnly: false,
      subjectAltName: input.cert.subjectAltName,
      crlDistributionPoints: extractCrlDistributionPoints(input.cert),
      crlStatus: 'not_checked',
    },
  }

  const existing = await registeredRecipientId(input, input.smtpEmail, fingerprint)
  if (existing) return existing
  const { data, error } = await supabaseService.from('ediel_certificates')
    .upsert(payload, { onConflict: 'id', ignoreDuplicates: true }).select('id').maybeSingle()
  if (error) {
    // A reviewed shared registration can commit between lookup and insert with
    // a different immutable id. Never accept an id from an error or transfer it
    // across scopes. Reuse only the ordinary exact, active registration.
    if (error.code === 'GX270' && error.message === 'ca_registration_shared_recipient_exists' &&
        identity.company_id === null && identity.owner_party_id === null) {
      const current = await registeredRecipientId(input, input.smtpEmail, fingerprint)
      if (current) return current
      throw new RecipientCertificateNeedsReview('Kontrollera den befintliga registreringen innan certifikatet används.')
    }
    if (['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error.code ?? '')) return null
    throw error
  }
  if (data?.id === payload.id) return data.id
  const raced = await registeredRecipientId(input, input.smtpEmail, fingerprint)
  if (raced !== payload.id) throw new Error('Certifikatets registrering kunde inte bekräftas.')
  return raced
}

/** TR.15: a search may start this many days before the certificate ends. Internal routine, 30 days unless set. */
export function directorySearchLeadDays(): number {
  const parsed = Number(process.env.EDIEL_CERTIFICATE_SEARCH_LEAD_DAYS ?? '30')
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 30
}

type SearchReason = 'missing' | 'expired' | 'revoked' | 'expires_soon' | 'manual'
/** TR.15: the current CRL says that this certificate is revoked. Without a trust edition nothing is known. */
export async function recipientCertificateRevoked(scope: EdielCertificateTrustScope, pems: readonly string[]): Promise<boolean[]> {
  const authority = await resolveEdielCertificateTrustAuthority(scope)
  if (!authority) return pems.map(() => false)
  const revoked = await Promise.all(pems.map(async leafPem => { const result = await verifyEdielCertificateTrust({ scope, leafPem, authority }); return !result.verified && result.revoked === true }))
  await rememberRecipientRevocations(scope.companyId, pems.filter((_, i) => revoked[i]).map(pem => new X509Certificate(pem).fingerprint256.replaceAll(':', '').toLowerCase()))
  return revoked
}

type RegisteredCertificate = { id: string; pem: string; cert: X509Certificate }

/** The certificate that makes a search unnecessary: issued to this address, valid now and beyond the lead time,
 * registered for the same receiver by the company itself or shared by the platform. Otherwise the reason to search. */
async function searchReason(input: DirectoryScope, smtpEmail: string): Promise<{ registered: RegisteredCertificate } | { reason: SearchReason }> {
  const edielId = clean(input.edielId), subaddress = clean(input.subaddress), companyId = clean(input.companyId)
  if (!edielId) return { reason: 'missing' }
  const select = () => {
    const query = supabaseService.from('ediel_certificates')
      .select('id,status,encryption_status,needs_verification,message_family,metadata,public_certificate_pem')
      .eq('owner_ediel_id', edielId).eq('environment', 'production').eq('usage', 'outbound_recipient').eq('purpose', 'encryption')
    return subaddress === null ? query.is('owner_subaddress', null) : query.eq('owner_subaddress', subaddress)
  }
  const results = await Promise.all([
    select().is('company_id', null).eq('scope', 'platform_shared').limit(100),
    ...(companyId === null ? [] : [select().eq('company_id', companyId).limit(100)]),
  ])
  const now = Date.now(), horizon = now + directorySearchLeadDays() * 86_400_000
  let reason: SearchReason = 'missing'
  for (const result of results) {
    if (result.error) throw result.error
    for (const row of result.data ?? []) {
      const metadata = row.metadata as Record<string, unknown> | null
      let cert: X509Certificate, issuedTo: boolean
      try {
        cert = new X509Certificate(row.public_certificate_pem ?? '')
        issuedTo = cert.checkEmail(smtpEmail) !== undefined
      } catch { continue }
      const from = Date.parse(cert.validFrom), to = Date.parse(cert.validTo)
      if (!issuedTo || !['', 'PRODAT'].includes(clean(row.message_family)?.toUpperCase() ?? '')) continue
      if (to <= now) { if (reason === 'missing') reason = 'expired'; continue }
      const marked = [row.status, row.encryption_status, metadata?.crl_status, metadata?.crlStatus].some(value => text(value)?.toLowerCase() === 'revoked')
      if (marked) { if (reason !== 'expires_soon') reason = 'revoked'; continue }
      if (!(from <= now) || row.needs_verification || !['valid', 'active', 'renewal_available', 'expiring', 'expires_soon', 'critical'].includes(row.status) ||
        ['invalid', 'expired'].includes(row.encryption_status)) continue
      // The row itself never learns of a later revocation, so the list decides here as when sending.
      if (companyId !== null && (await recipientCertificateRevoked({ companyId, environment: 'production', receiverEdielId: edielId }, [row.public_certificate_pem!]))[0]) {
        if (reason !== 'expires_soon') reason = 'revoked'
        continue
      }
      if (to > horizon) return { registered: { id: row.id, pem: row.public_certificate_pem!, cert } }
      reason = 'expires_soon'
    }
  }
  return { reason }
}

type LoggedAnswer = { searchId: string; searchedAt: string; result: 'pending' | 'found' | 'not_found' | 'failed'; certificates: string[] }

async function searchLog<T>(name: 'claim' | 'answer' | 'complete', args: Record<string, unknown>): Promise<T> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc(`gridex_ediel_directory_search_${name}_v1`, args)
  if (error) throw error
  return data as T
}

/** TR.15: at most one search per address and hour, for the whole platform and also when an administrator asks.
 * The database hands out the search. Everyone else gets its public answer, waiting while it is running. */
async function searchDirectoryOnce(input: { smtpEmail: string; reason: SearchReason; companyId: string | null; timeoutMs: number },
  search: () => Promise<Buffer[]>): Promise<{ certificates: Buffer[]; searchedAt: string | null }> {
  const claim = await searchLog<{ search: true; searchId: string } | ({ search: false } & LoggedAnswer)>('claim',
    { p_address: input.smtpEmail, p_reason: input.reason, p_company_id: input.companyId })
  return consumeDirectoryClaim(input, claim, search)
}

/** The directory keeps a receiver's ended certificate next to the new one. An ended certificate is never used,
 * so it must not hold back its replacement. Unreadable ones stay and are reviewed. When all have ended the
 * answer is kept as it is, so that the reason remains visible. */
function withoutExpired(found: Buffer[]): Buffer[] {
  const left = found.filter(raw => { try { return certStatus(new X509Certificate(raw)) !== 'expired' } catch { return true } })
  // Only count actual omissions. An entirely expired response is kept for review.
  const omittedExpired = left.length > 0 ? found.length - left.length : 0
  if (omittedExpired > 0) console.info('[ediel-directory] Utgångna certifikat utelämnades', { omittedExpired })
  return left.length > 0 ? left : found
}

async function consumeDirectoryClaim(input: { timeoutMs: number },
  claim: { search: true; searchId: string } | ({ search: false } & LoggedAnswer),
  search: () => Promise<Buffer[]>): Promise<{ certificates: Buffer[]; searchedAt: string | null }> {
  if (claim.search) {
    // The directory has answered and will not be asked again this hour, so one lost save must not lose the answer.
    const complete = async (result: string, found: Buffer[]) => {
      const args = { p_search_id: claim.searchId, p_result: result, p_certificates: found.map(raw => raw.toString('base64')) }
      try { await searchLog('complete', args) } catch {
        try { await searchLog('complete', args) } catch (error) {
          // The first save went through and only its reply was lost.
          if (!String((error as { message?: unknown } | null)?.message).includes('ediel_directory_search_not_pending')) throw error
        }
      }
    }
    let certificates: Buffer[]
    try { certificates = await search() } catch (error) {
      await complete('failed', []).catch(() => undefined) // An unfinished search counts as failed after five minutes.
      throw error
    }
    certificates = withoutExpired(certificates)
    await complete(certificates.length > 0 ? 'found' : 'not_found', certificates)
    return { certificates, searchedAt: null }
  }
  let answer: LoggedAnswer = claim
  for (const deadline = Date.now() + input.timeoutMs; answer.result === 'pending' && Date.now() < deadline;) {
    await new Promise(resolve => setTimeout(resolve, 250))
    answer = await searchLog<LoggedAnswer>('answer', { p_search_id: answer.searchId })
  }
  if (answer.result === 'pending') throw new Error('En sökning på adressen pågår redan i certifikatkatalogen. Försök igen om en stund.')
  if (answer.result === 'failed') {
    throw new Error(`Sökningen i certifikatkatalogen misslyckades ${answer.searchedAt}. Adressen kan sökas igen en timme senare.`)
  }
  return { certificates: answer.certificates.map(value => Buffer.from(value, 'base64')), searchedAt: answer.searchedAt }
}

export async function fetchReceiverCertificatesFromExpisoft(input: {
  smtpEmail: string
  edielId?: string | null
  subaddress?: string | null
  partyId?: string | null
  companyId?: string | null
  forceRefresh?: boolean
  platformMarketActorId?: string | null
}): Promise<ExpisoftCertificateLookupResult> {
  const smtpEmail = clean(input.smtpEmail)?.toLowerCase()
  if (!smtpEmail) throw new Error('SMTP email krävs för Expisoft certificate lookup.')
  const ldapUrl = expisoftLdapUrlForMail(smtpEmail)
  const previous = input.forceRefresh ? null : await cachedLookup(smtpEmail, input)
  const fetchedAt = text(previous?.fetched_at)
  const now = Date.now()
  const age = now - Date.parse(fetchedAt ?? '')
  const throttled = previous?.status === 'valid' &&
    age >= 0 && age < 60 * 60 * 1000 &&
    Date.parse(text(previous.not_before) ?? '') <= now &&
    now < Date.parse(text(previous.not_after) ?? '')

  // Legacy cache rows may outlive their certificate's ownership or validity.
  const cachedId = text(previous?.certificate_id)
  const cachedHash = text(previous?.sha256_fingerprint)
  if (throttled && previous && cachedId && cachedHash &&
    await registeredRecipientId(input, smtpEmail, cachedHash) === cachedId) {
    return {
      lookupEmail: smtpEmail,
      ldapUrl,
      fetchedFromLdap: false,
      throttled: true,
      verifiedCacheHit: true,
      certificatesFound: 1,
      certificates: [{
        certificateId: text(previous.certificate_id),
        fingerprintSha256: text(previous.sha256_fingerprint) ?? '',
        pem: text(previous.public_certificate_pem) ?? '',
        subject: text(previous.subject) ?? '',
        issuer: text(previous.issuer) ?? '',
        serialNumber: text(previous.serial_number) ?? '',
        validFrom: text(previous.not_before) ?? '',
        validTo: text(previous.not_after) ?? '',
        status: (text(previous.status) as 'valid') ?? 'unknown',
        crlStatus: 'unknown',
        subjectAltNames: text(previous.subject_alt_names),
        crlDistributionPoints: text(previous.crl_distribution_points),
      }],
      diagnostics: { source: 'cache', fetchedAt, ldapTimeoutMs: ldapTimeoutMs() },
    }
  }

  const decision = await searchReason(input, smtpEmail)
  if ('registered' in decision) {
    const { id, pem, cert } = decision.registered
    return {
      lookupEmail: smtpEmail, ldapUrl, fetchedFromLdap: false, throttled: true, verifiedCacheHit: true, certificatesFound: 1,
      certificates: [{ certificateId: id, fingerprintSha256: createHash('sha256').update(cert.raw).digest('hex').toUpperCase(), pem,
        subject: cert.subject, issuer: cert.issuer, serialNumber: cert.serialNumber, validFrom: cert.validFrom, validTo: cert.validTo,
        status: 'valid', crlStatus: 'unknown', subjectAltNames: cert.subjectAltName ?? null, crlDistributionPoints: extractCrlDistributionPoints(cert) }],
      diagnostics: { source: 'registered', leadDays: directorySearchLeadDays() },
    }
  }

  const timeoutMs = ldapTimeoutMs()
  // TR.15: only the attribute mail, only the receiver's own address.
  const filter = `(mail=${escapeLdapFilter(smtpEmail)})`
  let entries: Record<string, unknown>[] = []
  const answer = await searchDirectoryOnce({ smtpEmail, reason: input.forceRefresh ? 'manual' : decision.reason, companyId: clean(input.companyId), timeoutMs: timeoutMs + 5000 }, async () => {
    const client = new Client({ url: `ldap://${ldapHost()}:${ldapPort()}` })
    try {
      const search = await withTimeout(
        client.search(ldapBaseDn(), {
          scope: 'sub',
          filter,
          attributes: ['userCertificate', 'userCertificate;binary', 'userSMIMECertificate', 'userSMIMECertificate;binary', 'mail', 'cn', 'uid'],
        }) as Promise<{ searchEntries: unknown[] }>,
        `Expisoft LDAP search ${filter}`,
        timeoutMs,
      )
      entries = search.searchEntries as Record<string, unknown>[]
      return entries.flatMap(extractCertificateValuesFromLdapEntry)
    } finally {
      await client.unbind().catch(() => undefined)
    }
  })

  const certs: ExpisoftCertificateLookupResult['certificates'] = []
  let held: RecipientCertificateNeedsReview | null = null, unreadable = 0
  for (const rawDer of answer.certificates) {
    let cert: X509Certificate
    try { cert = new X509Certificate(rawDer) } catch { unreadable++; continue }
    const pem = derToPem(rawDer)
    const status = certStatus(cert)
    // A directory may publish overlapping rotations. Show all validity
    // states to inventory, but register and cache only current candidates.
    let certificateId: string | null = null, heldNow = false
    if (status === 'valid') {
      certificateId = await upsertOutboundRecipientCertificate({
        partyId: input.partyId,
        companyId: input.companyId,
        smtpEmail,
        edielId: input.edielId,
        subaddress: input.subaddress,
        pem,
        rawDer,
        cert,
        status,
      }).catch(error => { if (!(error instanceof RecipientCertificateNeedsReview)) throw error; held = error; heldNow = true; return null })
      // A held certificate stays held and must not keep its replacement in the same answer out.
      if (!certificateId && !heldNow) throw new Error('Certifikatet från katalogen kunde inte registreras.')
      if (!certificateId) continue
      await upsertCacheRow({
        partyId: input.partyId,
        companyId: input.companyId,
        smtpEmail,
        edielId: input.edielId,
        subaddress: input.subaddress,
        platformMarketActorId: input.platformMarketActorId,
        certificateId,
        pem,
        rawDer,
        cert,
        status,
        diagnostics: {
          ldapUrl,
          ldapTimeoutMs: timeoutMs,
          crlStatus: 'not_checked',
          note: 'CRL URL extraction is stored for admin diagnostics; revoked status requires CRL fetch support in deployment.',
        },
      })
    }
    certs.push({
      certificateId,
      fingerprintSha256: createHash('sha256').update(rawDer).digest('hex').toUpperCase(),
      pem,
      subject: cert.subject,
      issuer: cert.issuer,
      serialNumber: cert.serialNumber,
      validFrom: cert.validFrom,
      validTo: cert.validTo,
      status,
      crlStatus: 'not_checked',
      subjectAltNames: cert.subjectAltName ?? null,
      crlDistributionPoints: extractCrlDistributionPoints(cert),
    })
  }

  // An answer that cannot be read is not the answer that there is no certificate.
  if (unreadable > 0 && certs.length === 0 && !held) throw new Error('Certifikatkatalogens svar gick inte att läsa.')
  if (held && !certs.some(cert => cert.certificateId)) throw held

  return {
    lookupEmail: smtpEmail,
    ldapUrl,
    fetchedFromLdap: answer.searchedAt === null,
    throttled: answer.searchedAt !== null,
    ...(answer.searchedAt === null ? {} : { answeredFromLog: true as const }),
    certificatesFound: certs.length,
    certificates: certs,
    diagnostics: {
      source: answer.searchedAt === null ? 'directory' : 'search_log',
      searchedAt: answer.searchedAt,
      entries: entries.length,
      attemptedFilters: answer.searchedAt === null ? [filter] : [],
      ldapTimeoutMs: timeoutMs,
      ldapHost: ldapHost(),
      ldapPort: ldapPort(),
      ldapBaseDn: ldapBaseDn(),
      ldapAttributeKeys: entries.map((entry) => Object.keys(entry)),
    },
  }
}

async function searchCompleteDirectory(email: string, timeoutMs: number): Promise<Buffer[]> {
  const attributes = ['userCertificate', 'userCertificate;binary', 'userSMIMECertificate', 'userSMIMECertificate;binary']
  const client = new Client({ url: `ldap://${ldapHost()}:${ldapPort()}` })
  try {
    const response = await withTimeout(client.search(ldapBaseDn(), {
      scope: 'sub', filter: `(mail=${escapeLdapFilter(email)})`,
      attributes: [...attributes, 'mail'], explicitBufferAttributes: attributes,
    }), 'Expisoft recipient directory', timeoutMs)
    if (!Array.isArray(response.searchReferences) || response.searchReferences.length !== 0 ||
        !Array.isArray(response.searchEntries) || response.searchEntries.length > 16) throw Error()
    const entries: Buffer[] = []
    for (const entry of response.searchEntries) {
      const mail = getLdapEntryValue(entry, 'mail')
      const values = Array.isArray(mail) ? mail : [mail]
      if (!values.some(v => typeof v === 'string' && v.toLowerCase() === email)) throw Error()
      // ldapts inserts [] for each requested attribute absent from the entry.
      const fields = Object.entries(entry).filter(([key, value]) =>
        /^user(?:smime)?certificate/i.test(key) && !(Array.isArray(value) && value.length === 0))
      if (!fields.length || fields.some(([key, value]) => {
        const items = Array.isArray(value) ? value : [value]
        return !attributes.some(a => a.toLowerCase() === key.toLowerCase()) ||
          !items.length || items.length > 16 || items.some(v => !Buffer.isBuffer(v) || !v.length || v.length > 786432)
      })) throw Error()
      entries.push(...extractCertificateValuesFromLdapEntry(entry))
      if (!entries.length || entries.length > 16) throw Error()
    }
    // This lookup cannot establish that plaintext is permitted. An
    // empty answer fails this confirmation instead of populating the
    // global not_found signal used by existing transport decisions.
    if (!entries.length) throw new Error('registry_directory_no_confirmed_answer')
    const seen = new Set<string>()
    for (const der of entries) {
      const cert = new X509Certificate(der)
      if (!cert.raw.equals(der) || cert.ca || !cert.checkEmail(email, { subject: 'always' }) ||
          seen.has(cert.fingerprint256)) throw new Error('registry_directory_unusable_set')
      seen.add(cert.fingerprint256)
    }
    return entries
  } finally {
    await client.unbind().catch(() => undefined)
  }
}

/** TR.15 for the published PRODAT route only. Keep the existing hourly
 * platform claim and completion protocol, without invoking registration,
 * cache or revocation writers. Every usable response must be complete. */
export async function lookupPublishedRecipientDirectory(
  input: import('./publishedRecipientLookup').PublishedLookupInput,
  observe?: (record: import('./publishedRecipientLookup').DirectoryObservation) => void,
) {
  const { runPublishedRecipientLookup } = await import('./publishedRecipientLookup')
  return runPublishedRecipientLookup(input, async (email, claim) => {
    const timeoutMs = ldapTimeoutMs()
    const answer = await consumeDirectoryClaim({ timeoutMs: timeoutMs + 5000 }, claim, () => searchCompleteDirectory(email, timeoutMs))
    return answer.certificates
  }, observe)
}

/** A planned address that is not in the registry yet. Same hourly claim and strict answer. Saves nothing else. */
export async function lookupPlannedAddressDirectory(email: string): Promise<'missing' | 'unusable' | Buffer[]> {
  const timeoutMs = ldapTimeoutMs()
  try {
    return (await searchDirectoryOnce({ smtpEmail: email, reason: 'missing', companyId: null, timeoutMs: timeoutMs + 5000 },
      () => searchCompleteDirectory(email, timeoutMs))).certificates
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    if (reason === 'registry_directory_no_confirmed_answer') return 'missing'
    if (reason === 'registry_directory_unusable_set') return 'unusable'
    throw error
  }
}
