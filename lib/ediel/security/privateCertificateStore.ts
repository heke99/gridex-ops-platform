import { createHash } from 'node:crypto'
import forge from 'node-forge'
import { supabaseService } from '@/lib/supabase/service'
import { getActiveCompany } from '@/lib/tenant/activeCompanies'
import { resolveCanonicalTenantEdielIdentity } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { readP12KeyPair } from './p12KeyPair'

type CertificateRow = Record<string, unknown>

export type InboundPrivateCertificateProfile = {
  id: string | null
  companyId: string | null
  environment: string | null
  ownerEdielId: string | null
  ownerSubaddress: string | null
  displayName: string | null
  fingerprintSha256: string | null
  serialNumber: string | null
  issuer: string | null
  subject: string | null
  certificate: forge.pki.Certificate
  privateKey: forge.pki.PrivateKey
  source: 'database_secret_reference' | 'env_fallback'
  sourceReference: string | null
  warnings: string[]
}

export type PrivateCertificateLoadResult = {
  profiles: InboundPrivateCertificateProfile[]
  warnings: string[]
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function upper(value: unknown): string | null {
  const normalized = clean(value)?.toUpperCase() ?? null
  return normalized && normalized.length > 0 ? normalized : null
}

function metadata(row: CertificateRow): Record<string, unknown> {
  const value = row.metadata
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function metadataText(row: CertificateRow, ...keys: string[]): string | null {
  const meta = metadata(row)
  for (const key of keys) {
    const value = clean(meta[key])
    if (value) return value
  }
  return null
}

function resolveSecretReference(reference: string | null | undefined): string | null {
  const ref = clean(reference)
  if (!ref) return null

  if (ref.startsWith('env:')) {
    return process.env[ref.slice(4)] ?? null
  }

  // Vercel/production friendly: allow the actual env name to be stored directly.
  const direct = process.env[ref]
  if (direct) return direct

  // Do not pretend secret:// references are readable in-process. They need a real secret-manager adapter.
  return null
}

function maybeBase64ToBuffer(value: string | null): Buffer | null {
  if (!value) return null
  const compact = value
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '')
  if (!compact) return null
  const buffer = Buffer.from(compact, 'base64')
  return buffer.length > 0 ? buffer : null
}

function distinguishedName(attributes: forge.pki.CertificateField[]): string | null {
  const text = attributes
    .map((attribute) => {
      const key = attribute.shortName ?? attribute.name ?? attribute.type ?? 'attr'
      const value = typeof attribute.value === 'string' ? attribute.value.trim() : String(attribute.value ?? '').trim()
      return value ? `${key}=${value}` : null
    })
    .filter((value): value is string => Boolean(value))
    .join(', ')
  return text || null
}

function fingerprintSha256(cert: forge.pki.Certificate): string {
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes()
  const md = forge.md.sha256.create()
  md.update(der)
  return md.digest().toHex().toUpperCase()
}

function profileFromP12(params: {
  p12Bytes: Buffer
  password: string
  row?: CertificateRow | null
  source: InboundPrivateCertificateProfile['source']
  sourceReference: string | null
  warnings?: string[]
}): InboundPrivateCertificateProfile {
  const { certificate, privateKey } = readP12KeyPair(params.p12Bytes, params.password)
  const row = params.row ?? {}
  const fingerprint = fingerprintSha256(certificate)
  const keyUsage = certificate.getExtension('keyUsage') as { keyEncipherment?: boolean } | undefined
  if ((keyUsage && !keyUsage.keyEncipherment) || certificate.validity.notBefore.getTime() > Date.now()) throw Error('inbound_certificate_not_usable')
  for (const stored of [upper(row.fingerprint_sha256), upper(row.certificate_fingerprint)]) {
    // Older rows can have an opaque identifier instead of a SHA-256 fingerprint.
    const normalized = stored?.replaceAll(':', '')
    if (normalized && /^[0-9A-F]{64}$/.test(normalized) && normalized !== fingerprint) throw Error('inbound_certificate_changed')
  }
  const serial = upper(certificate.serialNumber)
  const storedSerial = upper(row.serial_number)
  if (serial && storedSerial && normalizeSerial(serial) !== normalizeSerial(storedSerial)) throw Error('inbound_serial_changed')
  return {
    id: clean(row.id),
    companyId: clean(row.company_id),
    environment: clean(row.environment),
    ownerEdielId: clean(row.owner_ediel_id) ?? metadataText(row, 'ownerEdielId', 'owner_ediel_id'),
    ownerSubaddress: clean(row.owner_subaddress) ?? metadataText(row, 'ownerSubaddress', 'owner_subaddress'),
    displayName: clean(row.display_name) ?? metadataText(row, 'displayName'),
    fingerprintSha256: fingerprint,
    serialNumber: serial,
    issuer: clean(row.issuer) ?? distinguishedName(certificate.issuer.attributes),
    subject: clean(row.subject) ?? distinguishedName(certificate.subject.attributes),
    certificate,
    privateKey,
    source: params.source,
    sourceReference: params.sourceReference,
    warnings: params.warnings ?? [],
  }
}

function rowP12SecretReference(row: CertificateRow): string | null {
  return clean(row.p12_secret_reference) ?? clean(row.p12_secret_ref) ?? metadataText(row, 'p12SecretReference', 'p12_secret_reference', 'p12SecretRef', 'p12_secret_ref', 'p12Base64Env', 'p12Env')
}

function rowPasswordSecretReference(row: CertificateRow): string | null {
  return clean(row.p12_password_secret_ref) ?? metadataText(
    row,
    'p12PasswordSecretReference',
    'p12_password_secret_reference',
    'passwordSecretReference',
    'password_secret_reference',
    'p12PasswordEnv',
    'passwordEnv',
  )
}

function envFallbackProfile(environment?: string | null): InboundPrivateCertificateProfile | null {
  const envKey = String(environment ?? '').trim().toUpperCase()
  const p12Base64 =
    (envKey ? process.env[`EDIEL_${envKey}_SMIME_P12_BASE64`] : null) ??
    process.env.EDIEL_SMIME_P12_BASE64 ??
    process.env.EDIEL_SMIME_PFX_BASE64 ??
    process.env.EDIEL_SMIME_DECRYPT_P12_BASE64 ??
    null
  const password =
    (envKey ? process.env[`EDIEL_${envKey}_SMIME_P12_PASSWORD`] : null) ??
    process.env.EDIEL_SMIME_P12_PASSWORD ??
    process.env.EDIEL_SMIME_PRIVATE_KEY_PASSWORD ??
    process.env.EDIEL_SMIME_DECRYPT_P12_PASSWORD ??
    null
  const p12Bytes = maybeBase64ToBuffer(p12Base64)
  if (!p12Bytes || !password) return null

  return profileFromP12({
    p12Bytes,
    password,
    source: 'env_fallback',
    sourceReference: envKey ? `EDIEL_${envKey}_SMIME_P12_BASE64` : 'EDIEL_SMIME_P12_BASE64',
    row: {
      id: null,
      company_id: process.env.EDIEL_SMIME_CERT_COMPANY_ID ?? null,
      environment: environment ?? null,
      owner_ediel_id: process.env.EDIEL_SMIME_CERT_OWNER_EDIEL_ID ?? process.env.EDIEL_ACTOR_EDIEL_ID ?? null,
      owner_subaddress: process.env.EDIEL_SMIME_CERT_OWNER_SUBADDRESS ?? null,
      display_name: 'Env fallback inbound private S/MIME certificate',
    },
    warnings: ['Certifikatet lästes från env-fallback. Koppla helst PFX via ediel_certificates med env: secret_reference.'],
  })
}

/** Decoded-key cache: decoding a P12 is costly, so a decoded profile is reused
 * while its row id, secret reference and exact P12/password bytes are unchanged.
 * The key binds the row (and so its tenant); a rotated secret is a new key. */
const PRIVATE_KEY_CACHE_TTL_MS = 10 * 60_000
const PRIVATE_KEY_CACHE_MAX = 64
const privateKeyCache = new Map<string, { profile: InboundPrivateCertificateProfile; expiresAt: number }>()
export function clearInboundPrivateKeyCache() { privateKeyCache.clear() }
function cachedProfile(key: string, decode: () => InboundPrivateCertificateProfile): InboundPrivateCertificateProfile {
  const now = Date.now(), hit = privateKeyCache.get(key)
  if (hit && hit.expiresAt > now) return hit.profile
  const profile = decode()
  if (privateKeyCache.size >= PRIVATE_KEY_CACHE_MAX) privateKeyCache.delete(privateKeyCache.keys().next().value as string)
  privateKeyCache.set(key, { profile, expiresAt: now + PRIVATE_KEY_CACHE_TTL_MS })
  return profile
}
const normalizeSerial = (value: string) => value.trim().toUpperCase().replace(/^0+/, '')

type LoadScope = { environment?: string | null; companyId?: string | null }
const PAGE = 100
const FIELDS = 'id,company_id,scope,environment,certificate_type,display_name,subject,issuer,serial_number,fingerprint_sha256,certificate_fingerprint,owner_ediel_id,owner_subaddress,usage,purpose,status,encryption_status,needs_verification,p12_secret_reference,p12_secret_ref,p12_password_secret_ref,secret_reference,metadata' as const

/** The technical address is established by the current role and representation, never by
 * the mailbox, a cached key, the selected company alone, or a hint from a MIME header. */
async function sharedOwner(companyId: string, environment: 'test' | 'production') {
  if ((await getActiveCompany(companyId))?.id !== companyId) return null
  const identity = await resolveCanonicalTenantEdielIdentity({ companyId, environment, requireVerifiedTransport: true })
  return identity.companyId === companyId && identity.environment === environment && identity.roleCodes.length > 0
    ? identity.transportEdielId : null
}

async function privateRows({ companyId, environment }: LoadScope, mailboxReceipt: boolean): Promise<CertificateRow[]> {
  const rows: CertificateRow[] = []
  const usages = ['inbound_private', 'sender_signing'] as const
  function scopedQuery() {
    // Legacy reads without an environment can only see the company's own material.
    if (!environment && companyId) {
      return supabaseService.from('ediel_certificates').select(FIELDS).in('usage', usages).eq('company_id', companyId)
    }
    if (!companyId && mailboxReceipt) {
      // service-role-undantag BOLAGSUPPLOSNING_FORE_KANT_BOLAG: I gemensam brevlåda prövas adresserade nycklar i rätt miljö innan meddelandets juridiska mottagare kan läsas.
      return supabaseService.from('ediel_certificates').select(FIELDS).in('usage', usages)
    }
    const scoped = supabaseService.from('ediel_certificates').select(FIELDS).in('usage', usages)
    return companyId
      ? scoped.or(`company_id.eq.${companyId},and(company_id.is.null,scope.eq.platform_shared)`)
      : scoped.is('company_id', null).eq('scope', 'platform_shared')
  }
  let cursor: string | null = null
  do {
    let query = scopedQuery()
    if (environment) query = query.eq('environment', environment).order('id')
    if (cursor) query = query.gt('id', cursor)
    const { data, error } = await query.limit(PAGE)
    if (error || !data) throw Error('certificate_read_failed')
    rows.push(...data)
    if (data.length < PAGE || !environment) break
    const next = data.at(-1)?.id
    if (!next || (cursor && next <= cursor)) throw Error('certificate_page_incomplete')
    cursor = next
  } while (cursor)
  return rows
}

// Keep former, expired credentials available for mail encrypted before a renewal.
// This is an opening operation. A suspended or unconfirmed credential is never tried.
function readable(row: CertificateRow): boolean {
  return ['active', 'expiring', 'critical', 'renewal_available', 'expired'].includes(clean(row.status)?.toLowerCase() ?? '')
    && ['valid', 'expired', 'unknown', 'expiring', 'critical', 'renewal_available'].includes(clean(row.encryption_status)?.toLowerCase() ?? 'unknown')
    && (row.certificate_type == null || row.certificate_type === 'smime') && row.needs_verification !== true
    && !['crlStatus', 'crl_status'].some(key => metadataText(row, key)?.toLowerCase() === 'revoked')
    && !['failed', 'runtime_validation_required'].includes(metadataText(row, 'envP12ValidationStatus')?.toLowerCase() ?? '')
    && ['inbound_private', 'sender_signing'].includes(String(row.usage))
    && (row.purpose == null || row.purpose === 'encryption' || row.purpose === 'both')
}

export async function loadInboundPrivateCertificates(input: LoadScope & {
  /** CMS recipientInfo serial numbers. Rows with a stored, non-matching serial
   * are not decoded; issuer+serial is enforced again at decryption. */
  recipientSerials?: readonly string[]
} = {}): Promise<PrivateCertificateLoadResult> {
  const warnings: string[] = []
  const profiles: InboundPrivateCertificateProfile[] = []
  const { companyId, environment } = input
  if ((companyId != null && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(companyId))
    || (environment != null && environment !== 'test' && environment !== 'production') || (!environment && !companyId)) {
    return { profiles, warnings: ['Certifikatets miljö eller bolag är okänt.'] }
  }
  // Legacy tenant keys can still receive an addressed message in the
  // neutral platform inbox. They never enter a different company's key set.
  const mailboxReceipt = companyId === null && !!environment && !!input.recipientSerials?.length
  let rows: CertificateRow[]
  try { rows = await privateRows(input, mailboxReceipt) } catch {
    return { profiles, warnings: ['Certifikatregistret kunde inte läsas.'] }
  }
  let owner: string | null | undefined
  for (const row of rows) {
    if (!readable(row) || (row.environment ?? null) !== (environment ?? null)) continue
    const storedSerial = upper(row.serial_number)
    if (input.recipientSerials?.length && storedSerial
      && !input.recipientSerials.some((serial) => normalizeSerial(serial) === normalizeSerial(storedSerial))) continue

    if (row.company_id === null) {
      if (!environment || row.scope !== 'platform_shared' || row.usage !== 'inbound_private' || !clean(row.owner_ediel_id)) continue
      if (companyId) {
        if (owner === undefined) owner = await sharedOwner(companyId, environment).catch(() => null)
        if (!owner || owner !== clean(row.owner_ediel_id)) continue
      }
    } else if (mailboxReceipt) {
      if (!storedSerial || !clean(row.company_id)) continue
    } else if (!companyId || row.company_id !== companyId) continue

    const ref = rowP12SecretReference(row) ?? clean(row.secret_reference)
    const p12Base64 = resolveSecretReference(ref)
    const passwordRef = rowPasswordSecretReference(row)
    const password = passwordRef ? resolveSecretReference(passwordRef)
      : process.env.EDIEL_SMIME_P12_PASSWORD ?? process.env.EDIEL_SMIME_PRIVATE_KEY_PASSWORD ?? null
    const p12Bytes = maybeBase64ToBuffer(p12Base64)
    if (!p12Bytes || !password) {
      warnings.push('Privat certifikat saknar läsbar hänvisning till P12 eller lösenord.')
      continue
    }

    try {
      // The decoded private key can be cached. Company and mandate checks must run on every access.
      const cacheKey = createHash('sha256').update(JSON.stringify([row, ref, p12Bytes.length])).update(p12Bytes).update(password)
        .digest('hex')
      profiles.push(cachedProfile(cacheKey, () => profileFromP12({
        p12Bytes, password, row, source: 'database_secret_reference', sourceReference: ref,
      })))
    } catch {
      warnings.push('Privat certifikat kunde inte läsas eller stämde inte med registreringen.')
    }
  }

  const fallbackCompany = clean(process.env.EDIEL_SMIME_CERT_COMPANY_ID)
  if (!environment || (fallbackCompany !== (companyId ?? null) && !mailboxReceipt)) return { profiles, warnings }
  const directRef = `EDIEL_${environment.toUpperCase()}_SMIME_P12_BASE64`
  if (rows.some(row => (rowP12SecretReference(row) ?? clean(row.secret_reference))?.replace(/^env:/, '') === directRef)) {
    return { profiles, warnings }
  }
  try {
    const fallback = envFallbackProfile(environment)
    // An explicit registration (including one awaiting confirmation or archived)
    // always overrides an old direct environment setting of the same key.
    const serial = fallback?.serialNumber
    if (fallback && (fallback.companyId === (companyId ?? null) || (mailboxReceipt && serial &&
      input.recipientSerials?.some(value => normalizeSerial(value) === normalizeSerial(serial))))
      && !rows.some(row => [row.fingerprint_sha256, row.certificate_fingerprint]
        .some(value => upper(value)?.replaceAll(':', '') === fallback.fingerprintSha256))) {
      profiles.push(fallback)
    }
  } catch {
    warnings.push('Reservcertifikatet kunde inte läsas.')
  }
  return { profiles, warnings }
}
