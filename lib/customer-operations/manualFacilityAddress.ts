import { tenantSelect, type TenantSelectQuery, type TenantUpdateQuery } from '@/lib/supabase/tenantQuery'
import { canonicalUuidOrText, UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'

type Row = Record<string, unknown>
export const SITE_ADDRESS_REVIEW = {
  code: 'site_address_changed',
  message: 'Anläggningsadressen har ändrats. Den tidigare begäran får inte återanvändas.',
}
const CLOSED_REQUEST = {
  code: 'facility_request_closed',
  message: 'Ärendet är avslutat. Mejlet skickas inte.',
}
const OWNER_REVIEW = {
  code: 'grid_owner_verification_required',
  message: 'Kontrollera nätägaren och den tidigare begäran innan uppgifter skickas.',
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function manualFacilityRequest(row: Row) {
  return (row.request_type === 'facility_identifier_lookup' || row.request_type === 'facility_lookup' || row.request_type === 'supplier_switch_manual')
    && ['manual_email', 'manual', 'email'].includes(String(row.channel))
}

function invalidated(row: Row) {
  const metadata = row.metadata as Row | null
  return row.last_error_code === SITE_ADDRESS_REVIEW.code ||
    (metadata?.stale === true && metadata.stale_reason === SITE_ADDRESS_REVIEW.code) ||
    (row.address_stale === true && row.address_stale_reason === SITE_ADDRESS_REVIEW.code)
}

function sameId(left: unknown, right: unknown) {
  return typeof left === 'string' && typeof right === 'string' && left.length > 0 &&
    canonicalUuidOrText(left) === canonicalUuidOrText(right)
}

// The writer may have embedded an input UUID before PostgreSQL canonicalized it.
// Only the identifiers have UUID semantics. Preserve the hash (including any
// colons), request type and literal parts of the key exactly.
function originalBinding(companyId: string, row: Row, key: unknown) {
  if (typeof key !== 'string') return null
  const core = key.replace(/:attempt:\d+:[a-f0-9]{16}$/, '')
  const [prefix, company, site, owner, ...rest] = core.split(':')
  if (prefix !== 'manual-facility-request' || !sameId(company, companyId) || !sameId(site, row.customer_site_id) ||
      !UUID_PATTERN.test(owner) || !sameId(rest.at(-1), row.id) || rest.at(-2) !== row.request_type) return null
  const hash = rest.slice(0, -2).join(':')
  return text(hash) ? { owner, hash } : null
}

// PostgREST may return fewer rows than requested. Continue from the last
// primary key until the next page is empty. Fail on a non-advancing page.
async function* evidenceRows(select: () => TenantSelectQuery) {
  let after: string | null = null
  for (;;) {
    let query = select().order('id', { ascending: true }).limit(50)
    if (after) query = query.gt('id', after)
    const result = await query
    if (result.error) throw result.error
    const rows = (result.data ?? []) as Row[]
    if (!rows.length) return
    const next = text(rows.at(-1)?.id)
    if (!next || (after && next <= after)) throw new Error('manual_facility_evidence_page_invalid')
    after = next
    yield* rows
  }
}

// Check the exact attempt first. An earlier failed attempt can also prove
// what a later retry is for. Never fetch the old recipient or attachment.
async function* originalKeys(companyId: string, requestId: string, queue?: Row) {
  if (queue) yield queue
  yield* evidenceRows(() => {
    const query = tenantSelect(companyId, 'manual_email_outbox', 'id,idempotency_key').eq('request_id', requestId)
    return queue?.id ? query.neq('id', queue.id) : query
  })
}

// A needs_review row was not always marked by the address transaction. A
// later, recorded change away from its own version still invalidates it if
// the site is now back at that address. PostgreSQL compares the timestamp
// including microseconds. Never fetch the address or the rest of the snapshot.
async function changedSince(companyId: string, row: Row, hash: string | null) {
  const created = text(row.created_at)
  if (!created || !Number.isFinite(Date.parse(created))) return false
  const changes = evidenceRows(() => {
    const query = tenantSelect(companyId, 'customer_site_address_history', 'id,address_hash,changed:snapshot->derived_context_invalidated')
      .eq('customer_id', row.customer_id).eq('customer_site_id', row.customer_site_id)
      .gt('created_at', created).eq('snapshot->>derived_context_invalidated', 'true')
    return hash ? query.neq('address_hash', hash) : query
  })
  for await (const change of changes) {
    const version = text(change.address_hash)
    if (change.changed === true && version && version !== hash) return true
  }
  return false
}

type FacilityEvidence = { site?: Row; queue?: Row; unboundDraft?: boolean }

export async function manualFacilityIssue(companyId: string, row: Row, options: FacilityEvidence = {}) {
  if (!manualFacilityRequest(row)) return null
  // Ett avslutat ärende har redan fått sitt svar. Ett köat mejl får inte gå ut efteråt.
  if (options.queue && ['cancelled', 'completed'].includes(String(row.status))) return CLOSED_REQUEST
  return bindingIssue(companyId, row, options, false)
}

// A repeated completion does not update the request. Recheck its binding
// before running the continuation, including on the Ediel channel.
export async function facilityReplyIssue(companyId: string, row: Row) {
  return bindingIssue(companyId, row, {}, true)
}

async function bindingIssue(companyId: string, row: Row, options: FacilityEvidence, reply: boolean) {
  if (invalidated(row) || options.queue?.stale_reason === SITE_ADDRESS_REVIEW.code ||
      (options.queue?.recipient_resolution as Row | null)?.stale_reason === SITE_ADDRESS_REVIEW.code) return SITE_ADDRESS_REVIEW
  if (!row.customer_site_id || !row.customer_id) return null
  let hash = text(row.site_address_hash)
  const owner = text(row.grid_owner_id)
  for await (const key of originalKeys(companyId, String(row.id), options.queue)) {
    const original = originalBinding(companyId, row, key.idempotency_key)
    if (!original) continue
    if (hash && hash !== original.hash) return SITE_ADDRESS_REVIEW
    if ((owner || reply) && !sameId(owner, original.owner)) return OWNER_REVIEW
    hash ??= original.hash
  }
  let site = options.site
  if (!site) {
    const current = await tenantSelect(companyId, 'customer_sites', 'id,company_id,customer_id,address_hash,grid_owner_id')
      .eq('customer_id', row.customer_id).eq('id', row.customer_site_id).maybeSingle()
    if (current.error) throw current.error
    site = (current.data as Row | null) ?? undefined
  }
  if (!site || !sameId(site.company_id, companyId) || !sameId(site.customer_id, row.customer_id) || !sameId(site.id, row.customer_site_id)) {
    return reply ? SITE_ADDRESS_REVIEW : null
  }
  const current = text(site.address_hash)
  if (hash && (reply || current) && hash !== current) return SITE_ADDRESS_REVIEW
  if ((hash || reply) && await changedSince(companyId, row, hash)) return SITE_ADDRESS_REVIEW
  if (!options.unboundDraft && owner && (reply || text(site.grid_owner_id)) && !sameId(owner, site.grid_owner_id)) return OWNER_REVIEW
  return null
}

// Do not replace address evidence committed after the caller's read.
export function guardFacilityAddress(update: TenantUpdateQuery, row: Row) {
  if (!manualFacilityRequest(row)) return update
  const metadata = row.metadata as Row | null
  let guarded = update
  for (const [field, value] of Object.entries({
    customer_id: row.customer_id, customer_site_id: row.customer_site_id, site_address_hash: row.site_address_hash,
    grid_owner_id: row.grid_owner_id, last_error_code: row.last_error_code,
    'metadata->>stale': metadata?.stale ?? row.address_stale,
    'metadata->>stale_reason': metadata?.stale_reason ?? row.address_stale_reason,
  })) {
    guarded = value == null ? guarded.is(field, null) : guarded.eq(field, String(value))
  }
  return guarded
}
