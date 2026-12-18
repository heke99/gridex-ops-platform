import { X509Certificate, createHash } from 'crypto'
import { Client } from 'ldapts'
import { supabaseService } from '@/lib/supabase/service'

export type ExpisoftCertificateLookupResult = {
  lookupEmail: string
  ldapUrl: string
  fetchedFromLdap: boolean
  verifiedCacheHit?: true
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

function uniq(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    const cleaned = clean(value)?.toLowerCase()
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
  }
  return out
}

function candidateLookupEmails(input: { smtpEmail: string; edielId?: string | null; subaddress?: string | null }): string[] {
  const smtpEmail = clean(input.smtpEmail)?.toLowerCase()
  const edielId = clean(input.edielId)
  const subaddress = clean(input.subaddress)
  const candidates: Array<string | null | undefined> = [smtpEmail]

  // Ediel directory entries are not always indexed only by the route SMTP address.
  // Try common Ediel addressing variants as secondary lookup keys.
  if (edielId) {
    candidates.push(`${edielId}@ediel.se`)
    candidates.push(`${edielId}.ediel@ediel.se`)
    if (subaddress) {
      candidates.push(`${edielId}.${subaddress}.ediel@ediel.se`)
      candidates.push(`${edielId}.${subaddress}@ediel.se`)
    }
  }

  return uniq(candidates)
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
      [metadata?.crl_status, metadata?.crlStatus].some(v => text(v)?.toLowerCase() === 'revoked') ||
      text(metadata?.lookupMail)?.toLowerCase() !== smtpEmail) {
      throw new Error('Befintligt mottagarcertifikat behöver granskas före återanvändning.')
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
    if (['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error.code ?? '')) return null
    throw error
  }
  if (data?.id === payload.id) return data.id
  const raced = await registeredRecipientId(input, input.smtpEmail, fingerprint)
  if (raced !== payload.id) throw new Error('Certifikatets registrering kunde inte bekräftas.')
  return raced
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
  const lookupEmails = candidateLookupEmails({ smtpEmail, edielId: input.edielId, subaddress: input.subaddress })
  const primaryLookupEmail = lookupEmails[0] ?? smtpEmail
  const ldapUrl = expisoftLdapUrlForMail(primaryLookupEmail)
  const previous = input.forceRefresh ? null : await cachedLookup(primaryLookupEmail, input)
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
    await registeredRecipientId(input, primaryLookupEmail, cachedHash) === cachedId) {
    return {
      lookupEmail: primaryLookupEmail,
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

  const client = new Client({ url: `ldap://${ldapHost()}:${ldapPort()}` })
  const timeoutMs = ldapTimeoutMs()
  try {
    const attributes = [
      'userCertificate',
      'userCertificate;binary',
      'userSMIMECertificate',
      'userSMIMECertificate;binary',
      'mail',
      'cn',
      'uid',
    ]
    const filters: string[] = []
    for (const email of lookupEmails) filters.push(`(mail=${escapeLdapFilter(email)})`)
    if (input.edielId) {
      const ediel = escapeLdapFilter(input.edielId)
      filters.push(`(uid=${ediel})`, `(cn=*${ediel}*)`, `(o=${ediel})`, `(serialNumber=${ediel})`)
    }

    const entries: Record<string, unknown>[] = []
    const seenEntryKeys = new Set<string>()
    const attemptedFilters: string[] = []
    let rawCertificates: Buffer[] = []
    for (const filter of filters) {
      attemptedFilters.push(filter)
      const search = await withTimeout(
        client.search(ldapBaseDn(), {
          scope: 'sub',
          filter,
          attributes,
        }) as Promise<{ searchEntries: unknown[] }>,
        `Expisoft LDAP search ${filter}`,
        timeoutMs,
      )
      for (const entry of search.searchEntries as Record<string, unknown>[]) {
        const key = JSON.stringify(entry)
        if (seenEntryKeys.has(key)) continue
        seenEntryKeys.add(key)
        entries.push(entry)
      }
      rawCertificates = entries.flatMap((entry) =>
        extractCertificateValuesFromLdapEntry(entry as Record<string, unknown>),
      )
      // Continue through alternate filters if entries exist but no certificate attributes were returned.
      // A directory person/party entry without userCertificate is not a usable receiver certificate.
      if (rawCertificates.length > 0) break
    }

    const certs: ExpisoftCertificateLookupResult['certificates'] = []
    for (const rawDer of rawCertificates) {
      const cert = new X509Certificate(rawDer)
      const pem = derToPem(rawDer)
      const status = certStatus(cert)
      // A directory may publish overlapping rotations. Show all validity
      // states to inventory, but register and cache only current candidates.
      let certificateId: string | null = null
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
        })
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

    return {
      lookupEmail: primaryLookupEmail,
      ldapUrl,
      fetchedFromLdap: true,
      throttled: false,
      certificatesFound: certs.length,
      certificates: certs,
      diagnostics: {
        entries: entries.length,
        attemptedFilters,
        lookupEmails,
        ldapTimeoutMs: timeoutMs,
        ldapHost: ldapHost(),
        ldapPort: ldapPort(),
        ldapBaseDn: ldapBaseDn(),
        ldapAttributeKeys: entries.map((entry) => Object.keys(entry as Record<string, unknown>)),
      },
    }
  } finally {
    await client.unbind().catch(() => undefined)
  }
}
