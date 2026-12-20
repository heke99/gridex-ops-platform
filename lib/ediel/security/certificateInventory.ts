import 'server-only'
import { tenantDb, type TenantScopedDb } from '@/lib/supabase/tenantDb'
import {
  normalizeFingerprint, parsePublicCertificate, summarizeIssuers,
  type IssuerSummary, type ParsedPublicCertificate,
} from '@/lib/ediel/security/certificateCdp'

/**
 * Read-only inventory of public X.509 certificates already stored in Gridex Ops.
 * Only public columns are selected; P12/private-key/secret-reference columns are
 * never requested. No PEM is returned — only derived fields.
 */
export type InventorySource = 'platform_actor_certificates' | 'ediel_certificate_directory_cache' | 'ediel_certificates'

export type InventoryRow = {
  source: InventorySource; id: string; companyId: string | null; label: string | null; environment: string; purpose: string | null
  storedStatus: string | null; storedFingerprint: string | null
  /** Stored fingerprint differs from SHA-256 of DER. */
  fingerprintMismatch: boolean
  /** Stored crl_distribution_points column (directory cache) differs from the parsed CDP. */
  cdpColumnMismatch: boolean
  parsed: ParsedPublicCertificate | null
  parseError: string | null
}

export type OwnCertificateRow = {
  usage: string | null
  id: string; label: string | null; environment: string; purpose: string | null; status: string | null
  issuer: string | null; subject: string | null; fingerprint: string | null; validFrom: string | null; validTo: string | null
  /** True when no public certificate is stored; P12/key vault is never opened. */
  publicPartMissing: boolean
  parsed: ParsedPublicCertificate | null
}

export type IssuerSummaryWithOwn = IssuerSummary & { ownCertificateCount: number }

export type CertificateInventory = {
  active: InventoryRow[]; expired: InventoryRow[]; unparsable: InventoryRow[]
  /** The selected company's own certificates only (tenantDb), also for platform admins. */
  own: OwnCertificateRow[]
  /** Platform-shared ediel_certificates rows (company_id null); never counted as the company's own. */
  sharedOwn: OwnCertificateRow[]
  issuers: IssuerSummaryWithOwn[]
}

/** isPlatformAdmin never widens the read: every section is the selected company plus platform-shared rows. */
export type InventoryScope = { companyId: string; isPlatformAdmin: boolean }

// Exact public column lists. Never add p12_*, private_key_*, secret_reference or password columns.
export const PLATFORM_ACTOR_COLUMNS = 'id,ediel_id,environment,purpose,status,valid_to,fingerprint_sha256,raw_certificate_pem'
export const DIRECTORY_CACHE_COLUMNS = 'id,company_id,ediel_id,smtp_email,environment,purpose,status,sha256_fingerprint,fingerprint_sha256,crl_distribution_points,public_certificate_pem,certificate_pem,raw_der_base64'
export const OWN_CERTIFICATE_COLUMNS = 'id,company_id,display_name,owner_ediel_id,environment,purpose,usage,status,issuer,subject,fingerprint_sha256,thumbprint_sha256,certificate_fingerprint,valid_from,valid_to,public_certificate_pem'

type Row = Record<string, unknown>
type Result = { data: Row[] | null; error: unknown }
type Query = PromiseLike<Result> & { range: (from: number, to: number) => Query; is: (column: string, value: null) => Query; not: (column: string, op: string, value: null) => Query }

const PAGE = 1000
async function all(make: () => Query): Promise<Row[]> {
  const out: Row[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await make().range(from, from + PAGE - 1)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < PAGE) return out
  }
}

/** Selected company's rows via tenantDb plus platform-shared (company_id null) rows. Platform admins get the
 * same scope for the selected company: another company's rows are never shown or counted. */
async function scoped(db: TenantScopedDb, table: string, columns: string): Promise<Row[]> {
  const [own, shared] = await Promise.all([
    all(() => db.from(table).select(columns) as unknown as Query),
    all(() => (db.unscoped().from(table).select(columns) as unknown as Query).is('company_id', null)),
  ])
  return [...own, ...shared]
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
const dnKey = (dn: string | null) => (dn ?? '').split(/[,\n]/).map(p => p.trim().toLowerCase().replace(/\s*=\s*/, '=')).filter(Boolean).sort().join(',')
const cdpList = (v: unknown) => (str(v) ?? '').split(/[\s;]*\n|\s*\|\s*/).map(s => s.trim()).filter(Boolean)

function inspect(input: string | null, now: Date): { parsed: ParsedPublicCertificate | null; parseError: string | null } {
  if (!input) return { parsed: null, parseError: 'missing_public_certificate' }
  try { return { parsed: parsePublicCertificate(input, now), parseError: null } } catch { return { parsed: null, parseError: 'unparsable_certificate' } }
}

function row(source: InventorySource, r: Row, input: string | null, storedFp: string | null, now: Date, label: string | null, cdpColumn?: unknown): InventoryRow {
  const { parsed, parseError } = inspect(input, now)
  const stored = normalizeFingerprint(storedFp)
  const column = cdpColumn === undefined ? [] : cdpList(cdpColumn)
  return {
    source, id: String(r.id), companyId: str(r.company_id), label, environment: str(r.environment) ?? 'unknown', purpose: str(r.purpose),
    storedStatus: str(r.status), storedFingerprint: stored || null,
    fingerprintMismatch: Boolean(parsed && stored && stored !== parsed.fingerprintSha256),
    cdpColumnMismatch: Boolean(parsed && column.length > 0 && column.join('\n') !== parsed.crlDistributionPoints.join('\n')),
    parsed, parseError,
  }
}

export async function readCertificateInventory(input: { scope: InventoryScope; db?: TenantScopedDb; now?: Date }): Promise<CertificateInventory> {
  const now = input.now ?? new Date()
  const db = input.db ?? tenantDb(input.scope.companyId)
  const [actors, cache, own, sharedOwn] = await Promise.all([
    // Platform-shared counterparty certificates (no company_id).
    all(() => (db.unscoped().from('platform_actor_certificates').select(PLATFORM_ACTOR_COLUMNS) as unknown as Query).not('raw_certificate_pem', 'is', null)),
    scoped(db, 'ediel_certificate_directory_cache', DIRECTORY_CACHE_COLUMNS),
    // Own certificates are always the selected company's (tenantDb), platform admins included.
    all(() => db.from('ediel_certificates').select(OWN_CERTIFICATE_COLUMNS) as unknown as Query),
    all(() => (db.unscoped().from('ediel_certificates').select(OWN_CERTIFICATE_COLUMNS) as unknown as Query).is('company_id', null)),
  ])
  const rows: InventoryRow[] = [
    ...actors.map(r => row('platform_actor_certificates', r, str(r.raw_certificate_pem), str(r.fingerprint_sha256), now, str(r.ediel_id))),
    ...cache.filter(r => str(r.public_certificate_pem) || str(r.certificate_pem) || str(r.raw_der_base64)).map(r => row(
      'ediel_certificate_directory_cache', r, str(r.public_certificate_pem) ?? str(r.certificate_pem) ?? str(r.raw_der_base64),
      str(r.fingerprint_sha256) ?? str(r.sha256_fingerprint), now, str(r.ediel_id) ?? str(r.smtp_email), r.crl_distribution_points)),
  ]
  const ownRow = (r: Row): OwnCertificateRow => {
    const pem = str(r.public_certificate_pem)
    const parsed = pem ? inspect(pem, now).parsed : null
    return {
      id: String(r.id), label: str(r.display_name) ?? str(r.owner_ediel_id), environment: str(r.environment) ?? 'unknown',
      usage: str(r.usage), purpose: str(r.purpose) ?? str(r.usage), status: str(r.status), issuer: parsed?.issuer ?? str(r.issuer), subject: parsed?.subject ?? str(r.subject),
      fingerprint: normalizeFingerprint(str(r.fingerprint_sha256) ?? str(r.thumbprint_sha256) ?? str(r.certificate_fingerprint)) || null,
      validFrom: str(r.valid_from), validTo: str(r.valid_to), publicPartMissing: !parsed, parsed,
    }
  }
  const ownRows = own.filter(r => r.company_id === input.scope.companyId).map(ownRow)
  const sharedOwnRows = sharedOwn.filter(r => r.company_id == null).map(ownRow)
  const parsedRows = rows.filter(r => r.parsed)
  const ownByIssuer = new Map<string, number>()
  for (const o of ownRows) if (o.issuer) ownByIssuer.set(dnKey(o.issuer), (ownByIssuer.get(dnKey(o.issuer)) ?? 0) + 1)
  const issuers = summarizeIssuers(parsedRows.map(r => ({ issuer: r.parsed!.issuer, environment: r.environment, crlDistributionPoints: r.parsed!.crlDistributionPoints })))
    .map(s => ({ ...s, ownCertificateCount: ownByIssuer.get(dnKey(s.issuer)) ?? 0 }))
  return {
    active: parsedRows.filter(r => r.parsed!.validity === 'valid' || r.parsed!.validity === 'expires_soon'),
    expired: parsedRows.filter(r => r.parsed!.validity === 'expired' || r.parsed!.validity === 'not_yet_valid'),
    unparsable: rows.filter(r => !r.parsed),
    own: ownRows, sharedOwn: sharedOwnRows, issuers,
  }
}
