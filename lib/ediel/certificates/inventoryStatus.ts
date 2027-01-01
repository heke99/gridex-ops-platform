import { certificateMessageScopeBlocker, certificateSubaddressScopeBlocker } from '@/lib/ediel/certificateScope'

// Inventory only. Neither a positive directory result nor the internal warning
// window proves recipient identity, CRL freshness or permission to send.
type Status = 'invalid' | 'expired' | 'unknown' | 'expires_soon' | 'valid'
type Scope = { actor_id: string | null, environment: string | null, lookup_address?: string | null }
const blocked = new Set(['revoked', 'invalid', 'mismatch', 'not_yet_valid', 'suspended', 'inactive', 'archived', 'deleted', 'validation_failed'])
const order: Status[] = ['invalid', 'expired', 'unknown', 'expires_soon', 'valid']
const stricter = (previous: Status | undefined, value: Status) =>
  previous && order.indexOf(previous) < order.indexOf(value) ? previous : value
const normalize = (value: unknown) => String(value ?? '').trim().toLowerCase()

export function inventoryDate(value: string | null | undefined) {
  if (!value) return null
  const iso = /^(\d{4})-(\d\d)-(\d\d)[T ](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/.exec(value)
  const ms = Date.parse(value)
  if (iso) {
    // Date.parse rolls some impossible calendar days into the next month.
    const day = new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]))
    if (day.getUTCDate() !== +iso[3] || day.getUTCMonth() !== +iso[2] - 1) return null
  } else {
    // Node X509Certificate uses OpenSSL's English GMT representation.
    const parts = new Date(ms).toUTCString().split(' ')
    const canonical = [parts[2], Number(parts[1]), parts[4], parts[3], 'GMT'].join(' ')
    if (value.replace(/  /g, ' ') !== canonical) return null
  }
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

export function inventoryStatus(status: unknown, from: string | null | undefined, to: string | null | undefined,
  encryption?: unknown, metadata?: unknown): Status {
  const flags = [status, encryption].map(normalize).filter(Boolean)
  const meta = metadata as Record<string, unknown> | null
  const start = Date.parse(inventoryDate(from) ?? '')
  const end = Date.parse(inventoryDate(to) ?? '')
  const now = Date.now()
  if (flags.some(flag => blocked.has(flag)) || [meta?.crlStatus, meta?.crl_status].some(v => normalize(v) === 'revoked')
    || Number.isNaN(start) || !Number.isFinite(end) || start >= end || start > now) return 'invalid'
  if (end <= now || flags.includes('expired')) return 'expired'
  if (!flags.length || flags.some(flag => !['active', 'valid', 'expires_soon'].includes(flag))) return 'unknown'
  return end <= now + 45 * 86400000 || flags.includes('expires_soon') ? 'expires_soon' : 'valid'
}

// Scoped to one refresh of encryption certificates. A later source may add
// a restriction but cannot clear another source's negative evidence.
export class InventoryRun {
  private statuses = new Map<string, Status>()
  // What the sources themselves reported, without the holds this run has added.
  private readonly evidence = new Map<string, Status>()
  private observations: string[] = []
  // A later observation in this run must not persist the invalid result
  // from a different route on top of the original, otherwise usable row.
  private readonly holds = new Map<string, 'route_conflict' | 'metadata_conflict'>()

  holdIdentity(id: string, reason: 'route_conflict' | 'metadata_conflict') {
    if (!this.holds.has(id)) this.holds.set(id, reason)
  }

  identityHold(id: string) {
    return this.holds.get(id)
  }

  private key(route: Scope, hash: string) {
    return JSON.stringify([route.actor_id, route.actor_id ? null : route.lookup_address, route.environment, hash])
  }

  observe(route: Scope, fingerprint: string, value: Status, counted = false): Status {
    const hash = fingerprint.trim().toUpperCase()
    if (!hash) return 'invalid'
    const key = this.key(route, hash)
    this.evidence.set(key, stricter(this.evidence.get(key), value))
    return this.record(key, value, counted)
  }

  /** The row could not be used in this run. That says nothing about the certificate itself. */
  block(route: Scope, fingerprint: string, counted = false): Status {
    const hash = fingerprint.trim().toUpperCase()
    return hash ? this.record(this.key(route, hash), 'invalid', counted) : 'invalid'
  }

  reported(route: Scope, fingerprint: string): Status | undefined {
    return this.evidence.get(this.key(route, fingerprint.trim().toUpperCase()))
  }

  private record(key: string, value: Status, counted: boolean): Status {
    const result = stricter(this.statuses.get(key), value)
    this.statuses.set(key, result)
    if (counted) this.observations.push(key)
    return result
  }

  counts() {
    const observations = this.observations.map(key => this.statuses.get(key))
    return {
      valid: observations.filter(value => value === 'valid' || value === 'expires_soon').length,
      expired: observations.filter(value => value === 'expired').length,
    }
  }
}

// platform_actor_certificates has no company dimension. Tenant-owned rows
// must stay in their own store, even for an identical network operator.
export const sharedCertificateColumns = 'company_id,scope,usage,message_family,message_type,owner_subaddress,has_private_material,is_private_material_available,needs_verification,id,owner_ediel_id,owner_party_id,environment,purpose,certificate_type,subject,issuer,serial_number,fingerprint_sha256,certificate_fingerprint,valid_from,valid_to,certificate_valid_from,certificate_valid_to,status,encryption_status,source,public_certificate_pem,metadata'

export type ExistingEdielCertificateRow = {
  company_id: string | null
  scope: string
  usage: string | null
  message_family: string | null
  message_type: string | null
  owner_subaddress: string | null
  has_private_material: boolean
  is_private_material_available: boolean
  needs_verification: boolean
  id: string
  owner_ediel_id: string | null
  owner_party_id: string | null
  environment: string | null
  purpose: string | null
  certificate_type: string | null
  subject: string | null
  issuer: string | null
  serial_number: string | null
  fingerprint_sha256: string | null
  certificate_fingerprint: string | null
  valid_from: string | null
  valid_to: string | null
  certificate_valid_from: string | null
  certificate_valid_to: string | null
  status: string | null
  encryption_status: string | null
  source: string | null
  public_certificate_pem: string | null
  metadata: Record<string, unknown> | null
}

export function matchesSharedCertificate(cert: ExistingEdielCertificateRow, route: {
  ediel_id: string | null
  environment: string | null
  communication_address: string | null
  lookup_address?: string | null
  subaddress: string | null
  message_family?: string | null
}): boolean {
  if (cert.company_id !== null || cert.scope !== 'platform_shared' || cert.usage !== 'outbound_recipient'
    || cert.purpose !== 'encryption' || cert.environment !== 'production' || route.environment !== cert.environment
    || !route.ediel_id || route.ediel_id !== cert.owner_ediel_id || cert.has_private_material !== false
    || cert.is_private_material_available !== false || cert.needs_verification !== false) return false
  if (certificateSubaddressScopeBlocker(cert.owner_subaddress, route.subaddress, cert, { message_family: route.message_family })
    || certificateMessageScopeBlocker(cert, { message_family: route.message_family ?? 'PRODAT' })) return false
  const lookup = normalize(cert.metadata?.lookupMail)
  const address = normalize(route.lookup_address ?? route.communication_address)
  return Boolean(address && (!lookup || lookup === address))
}

export function checkedLookup(lookup: import('../security/expisoftCertificateDirectory').ExpisoftCertificateLookupResult) {
  if (lookup.fetchedFromLdap && !lookup.throttled) return true
  // TR.15: the logged answer of the same search is registered in this scope exactly like a new one.
  if (lookup.answeredFromLog === true && lookup.throttled && !lookup.fetchedFromLdap) return true
  const [cert] = lookup.certificates
  return lookup.verifiedCacheHit === true && lookup.throttled && !lookup.fetchedFromLdap &&
    lookup.certificatesFound === 1 && lookup.certificates.length === 1 &&
    !!cert?.certificateId && !!cert.fingerprintSha256 && !!cert.pem
}

/** A lookup without a route omits the key, so that the saved route is kept. */
export function routeMetadata(routeId: string | null | undefined): { routeId?: string } {
  return routeId ? { routeId } : {}
}

function metadataRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function identityConflict(previous: Record<string, unknown>, incoming: Record<string, unknown>) {
  if (!metadataRecord(previous) || !metadataRecord(incoming)) return 'metadata_conflict'
  // Distinguish an omitted key from explicit null or undefined, which would
  // erase the saved route when the merged object is serialized for Postgres.
  // A stored null means that an earlier owner lookup had no route. It is not a
  // route to protect, and must not hold the certificate forever.
  const routes = [previous, incoming].flatMap(record =>
    ['routeId', 'route_id'].filter(key => Object.hasOwn(record, key) && (record === incoming || record[key] !== null))
      .map(key => record[key]))
  if (routes.some(id => typeof id !== 'string' || !id || id.trim() !== id) || new Set(routes).size > 1) {
    return 'route_conflict'
  }
  for (const [key, value] of Object.entries(previous)) {
    if (value == null || !Object.hasOwn(incoming, key)) continue
    if (/(?:Id|_id)$/.test(key) && incoming[key] !== value) return 'metadata_conflict'
    if ((key === 'lookupEmail' || key === 'lookupMail') && normalize(incoming[key]) !== normalize(value)) {
      return 'metadata_conflict'
    }
  }
  return null
}

// A directory observation cannot lift an existing restriction. Compare the
// snapshot again on write so a concurrent revocation wins even at equal times.
export async function updateInventoryCertificate(
  db: typeof import('@/lib/supabase/service').supabaseService,
  run: InventoryRun,
  existing: { id: string; status: string; metadata: Record<string, unknown>; updated_at: string },
  payload: { actor_id: string; ediel_id: string | null; environment: string; purpose: string;
    fingerprint_sha256: string; status: Status; metadata: Record<string, unknown> },
) {
  const hold = () => {
    run.block(payload, payload.fingerprint_sha256)
    return false
  }
  // The restriction belongs to the certificate, not to the route. It is saved
  // even when the row's route or other metadata must be left exactly as it is.
  const restrict = async () => {
    const status = run.reported(payload, payload.fingerprint_sha256) ?? payload.status
    const saved = normalize(existing.status)
    const rank = order.indexOf((saved === 'active' ? 'valid' : saved) as Status)
    // Ett certifikat som snart går ut går fortfarande att använda och är ingen spärr.
    if (status !== 'expires_soon' && rank > order.indexOf(status)) {
      const result = await write({ status, updated_at: new Date().toISOString() })
      if (result.error) {
        hold()
        throw result.error
      }
    }
    return hold()
  }
  const write = (values: Partial<typeof payload> & { updated_at?: string }) => {
    const own = db.from('platform_actor_certificates').update(values)
      .eq('id', existing.id).eq('actor_id', payload.actor_id)
      .eq('environment', payload.environment).eq('purpose', payload.purpose)
      .eq('fingerprint_sha256', payload.fingerprint_sha256)
      .eq('status', existing.status).eq('updated_at', existing.updated_at)
      .eq('metadata', JSON.stringify(existing.metadata))
    return (payload.ediel_id === null ? own.is('ediel_id', null) : own.eq('ediel_id', payload.ediel_id))
      .select('id').maybeSingle()
  }
  const conflict = run.identityHold(existing.id) ?? identityConflict(existing.metadata, payload.metadata)
  if (conflict) {
    run.holdIdentity(existing.id, conflict)
    return restrict()
  }
  if (blocked.has(normalize(existing.status)) || [existing.metadata?.crlStatus, existing.metadata?.crl_status]
    .some(value => blocked.has(normalize(value)))) return hold()
  // Non-directory refreshes must not drop or change the address against
  // which this actor's own public certificate was last checked.
  const keys = [existing.metadata, payload.metadata]
  const owners = keys.flatMap(m => [m?.ownerEdielId, m?.owner_ediel_id]).filter(v => v != null)
  const addresses = keys.flatMap(m => [m?.lookupEmail, m?.lookupMail]).filter(v => v != null)
  if (owners.some(v => typeof v !== 'string' || v !== payload.ediel_id) ||
      addresses.some(v => typeof v !== 'string' || !normalize(v)) ||
      new Set(addresses.map(normalize)).size > 1) {
    run.holdIdentity(existing.id, 'metadata_conflict')
    return restrict()
  }
  const metadata = { ...existing.metadata, ...payload.metadata }
  const result = await write({ ...payload, metadata })
  if (result.error) {
    hold()
    throw result.error
  }
  return result.data?.id === existing.id || hold()
}
