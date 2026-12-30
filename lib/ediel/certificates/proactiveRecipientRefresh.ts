// Steg 4 spår B: mottagarcertifikat uppdateras proaktivt, innan de går ut.
import { RECIPIENT_CERTIFICATE_READ_STATUSES } from '@/lib/ediel/security/outboundRecipientCertificate'
import { directorySearchLeadDays, recipientCertificateRevoked } from '@/lib/ediel/security/expisoftCertificateDirectory'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

export type RecipientCertificateRow = { company_id: string | null; owner_ediel_id: string | null; valid_from?: string | null; valid_to: string | null; environment: string | null; status?: string | null }
export type ExpiringRecipient = { companyId: string; edielId: string; environment: string | null; validTo: string; revoked?: true }

/** TR.14: these cannot be used however late they end, so they never hide a certificate that is running out. */
const UNUSABLE_STATUSES = ['suspended', 'inactive', 'invalid', 'validation_failed', 'pending_identifier']

/** Pure selection: a receiver (company × Ediel id × environment) needs a refresh
 * when its latest usable certificate expires within the window. A receiver that
 * already holds a later certificate beyond the window is left alone. A revoked
 * certificate counts as ended (TR.15): it needs a replacement whatever its end date. */
export function selectExpiringRecipients(rows: readonly RecipientCertificateRow[], now: Date, windowDays = directorySearchLeadDays()): ExpiringRecipient[] {
  const horizon = now.getTime() + windowDays * 86400_000
  const latest = new Map<string, ExpiringRecipient>(), at = (r: ExpiringRecipient) => Date.parse(r.validTo)
  for (const row of rows) {
    if (!row.company_id || !row.owner_ediel_id || !row.valid_to || !Number.isFinite(Date.parse(row.valid_to))) continue
    if (UNUSABLE_STATUSES.includes(String(row.status ?? '').toLowerCase())) continue
    const revoked = String(row.status ?? '').toLowerCase() === 'revoked'
    const validTo = revoked && Date.parse(row.valid_to) > now.getTime() ? now.toISOString() : row.valid_to
    const key = `${row.company_id}|${row.owner_ediel_id}|${row.environment ?? ''}`
    const current = latest.get(key)
    if (!current || Date.parse(validTo) > Date.parse(current.validTo))
      latest.set(key, { companyId: row.company_id, edielId: row.owner_ediel_id, environment: row.environment, validTo, ...(validTo === row.valid_to ? {} : { revoked: true }) })
  }
  return [...latest.values()].filter(r => at(r) <= horizon)
    // Sending to a receiver with only revoked certificates is held right now, so it goes first. Then those still running come first: receivers that ended long ago must not fill every run.
    .sort((a, b) => Number(b.revoked === true) - Number(a.revoked === true) || Number(at(a) <= now.getTime()) - Number(at(b) <= now.getTime()) || at(a) - at(b))
}

// Inventory warning only. A later certificate can suppress a directory search
// but cannot hide an expiring leaf. The shared RPC projects the end date and
// status only. These dates say nothing about trust, replacement or sending.
function renewalWatch(rows: readonly RecipientCertificateRow[], now: Date, leadDays: number) {
  const horizon = now.getTime() + leadDays * 86_400_000
  const recipients = new Set<string>()
  let earliest = Infinity
  for (const row of rows) {
    if (!row.company_id || !row.owner_ediel_id || !row.valid_to ||
        !['active', 'renewal_available', 'valid', 'expiring', 'expires_soon', 'critical'].includes(row.status ?? '')) continue
    const end = Date.parse(row.valid_to)
    if (!(end > now.getTime() && end <= horizon)) continue
    if (row.valid_from != null && !(Date.parse(row.valid_from) <= now.getTime())) continue
    recipients.add(JSON.stringify([row.company_id, row.owner_ediel_id, row.environment]))
    earliest = Math.min(earliest, end)
  }
  return { expiringRecipients: recipients.size, earliestExpiry: recipients.size ? new Date(earliest).toISOString() : null }
}

type InventoryRefreshOutcome = 'confirmed' | 'skipped' | 'refresh_failed' | 'refresh_not_found' |
  'refresh_no_valid_certificate' | 'refresh_inventory_unconfirmed'

export type ProactiveRefreshPorts = {
  listRecipientCertificates(): Promise<RecipientCertificateRow[]>
  /** Every certificate that could be used for this receiver is revoked in the current CRL. */
  onlyRevoked?(recipient: ExpiringRecipient): Promise<boolean>
  /** Certificates shared by the platform, once per company with a route to the receiver. Only judged against the CRL. */
  listSharedRecipientCertificates?(): Promise<RecipientCertificateRow[]>
  findGridOwnerId(companyId: string, edielId: string, environment: string | null): Promise<string | null>
  /** Legacy jobs acknowledge completion with void. Only the inventory adapter can confirm a registration. */
  refreshGridOwner(gridOwnerId: string, recipient?: ExpiringRecipient): Promise<void | InventoryRefreshOutcome>
}

export async function refreshExpiringRecipientCertificates(input: { ports?: ProactiveRefreshPorts; now?: Date; windowDays?: number; limit?: number } = {}) {
  const ports = input.ports ?? supabaseProactiveRefreshPorts()
  const now = input.now ?? new Date(), rows = await ports.listRecipientCertificates()
  const refreshed: string[] = [], skipped: ExpiringRecipient[] = [], errors: Array<{ edielId: string; error: string }> = []
  const leadDays = input.windowDays ?? directorySearchLeadDays()
  const expiring = selectExpiringRecipients(rows, now, leadDays), revoked: ExpiringRecipient[] = []
  if (ports.onlyRevoked) {
    // Everyone is checked, so that a revocation is remembered before the end date. Those already due stay where they are.
    const all = selectExpiringRecipients(rows, now, Infinity), isDue = (recipient: ExpiringRecipient) => expiring.some(other => other.companyId === recipient.companyId && other.edielId === recipient.edielId && other.environment === recipient.environment)
    for (let i = 0; i < all.length; i += 8) await Promise.all(all.slice(i, i + 8).map(async recipient => {
      try { if (await ports.onlyRevoked!(recipient) && !isDue(recipient)) revoked.push(recipient) } catch (error) { errors.push({ edielId: recipient.edielId, error: error instanceof Error ? error.message : 'revocation_check_failed' }) }
    }))
  }
  const due = [...revoked, ...expiring].slice(0, Math.max(1, Math.min(input.limit ?? 25, 50)))
  const seen = new Set<string>()
  let inventoryConfirmed = 0
  for (const recipient of due) {
    try {
      const gridOwnerId = await ports.findGridOwnerId(recipient.companyId, recipient.edielId, recipient.environment)
      if (!gridOwnerId) { skipped.push(recipient); continue }
      if (seen.has(gridOwnerId)) continue
      seen.add(gridOwnerId)
      const outcome = await ports.refreshGridOwner(gridOwnerId, recipient)
      if (outcome === 'skipped') { skipped.push(recipient); continue }
      if (outcome === 'confirmed') inventoryConfirmed++
      else if (outcome !== undefined) { errors.push({ edielId: recipient.edielId, error: outcome }); continue }
      refreshed.push(gridOwnerId)
    } catch (error) { errors.push({ edielId: recipient.edielId, error: error instanceof Error ? error.message : 'refresh_failed' }) }
  }
  // A revoked certificate shared by the platform is remembered for each company (TR.12). It never takes a place among
  // the searches of the day, and it runs last, so that it cannot delay them.
  let sharedWatch: ReturnType<typeof renewalWatch> | null = null
  if (ports.onlyRevoked && ports.listSharedRecipientCertificates) {
    const key = (row: { companyId: string; edielId: string; environment: string | null }) => `${row.companyId}|${row.edielId}|${row.environment ?? ''}`
    const judged = new Set(selectExpiringRecipients(rows, now, Infinity).map(key))
    const sharedRows = await ports.listSharedRecipientCertificates()
    sharedWatch = renewalWatch(sharedRows, now, leadDays)
    const shared = selectExpiringRecipients(sharedRows, now, Infinity).filter(recipient => !judged.has(key(recipient)))
    for (let i = 0; i < shared.length; i += 8) await Promise.all(shared.slice(i, i + 8).map(async recipient => {
      try { await ports.onlyRevoked!(recipient) } catch (error) { errors.push({ edielId: recipient.edielId, error: error instanceof Error ? error.message : 'revocation_check_failed' }) }
    }))
  }
  return {
    due: due.length, refreshed: refreshed.length, inventoryConfirmed, skipped: skipped.length, errors,
    renewalWatch: { leadDays, tenant: renewalWatch(rows, now, leadDays), shared: sharedWatch },
  }
}

type Page = PromiseLike<{ data: unknown[] | null; error: unknown }>
/** Every row, a page at a time: the API cuts a longer answer without saying so. */
async function readAll<T>(page: (from: number, to: number) => Page): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + 999)
    if (error) throw error
    rows.push(...(data ?? []) as T[])
    if ((data ?? []).length === 0) return rows
  }
}

export function supabaseProactiveRefreshPorts(): ProactiveRefreshPorts {
  return {
    async listRecipientCertificates() {
      // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: den dagliga förnyelsen listar alla bolags mottagarcertifikat; varje rad förnyas sedan per bolag och nätägare.
      return readAll<RecipientCertificateRow>((from, to) => supabaseService.from('ediel_certificates').select('company_id,owner_ediel_id,valid_from,valid_to,environment,status')
        .eq('usage', 'outbound_recipient').in('purpose', ['encryption', 'both']).in('status', RECIPIENT_CERTIFICATE_READ_STATUSES).order('id').range(from, to))
    },
    async listSharedRecipientCertificates() {
      const shared = await (supabaseService.rpc.bind(supabaseService) as unknown as (name: string) => PromiseLike<{ data: RecipientCertificateRow[] | null; error: unknown }>)('gridex_ediel_shared_recipient_certificates_v1')
      if (shared.error) throw shared.error
      return (shared.data ?? []).filter(row => RECIPIENT_CERTIFICATE_READ_STATUSES.includes(row.status ?? ''))
    },
    async onlyRevoked({ companyId, edielId, environment }) {
      const { data, error } = await tenantDb(companyId).unscoped().from('ediel_certificates').select('public_certificate_pem,valid_to')
        .or(`company_id.eq.${companyId},and(company_id.is.null,scope.eq.platform_shared)`).eq('owner_ediel_id', edielId).eq('environment', environment ?? 'production')
        .eq('usage', 'outbound_recipient').in('purpose', ['encryption', 'both']).in('status', ['active', 'renewal_available', 'valid', 'expiring', 'expires_soon', 'critical']).limit(100)
      if (error) throw error
      const pems = (data ?? []).filter(row => Date.parse(row.valid_to ?? '') > Date.now()).map(row => row.public_certificate_pem ?? '')
      return pems.length > 0 && (await recipientCertificateRevoked({ companyId, environment: environment === 'test' ? 'test' : 'production', receiverEdielId: edielId }, pems)).every(Boolean)
    },
    async findGridOwnerId(companyId, edielId, environment) {
      // The refresh can update the actor link. A tenant certificate cannot
      // authorize edits to the shared directory.
      if (environment !== 'test' && environment !== 'production') return null
      const { data, error } = await supabaseService.from('grid_owners').select('id')
        .eq('company_id', companyId).eq('ediel_id', edielId).eq('environment', environment).limit(2)
      if (error) throw error
      if (data && data.length > 1) throw Error('recipient_grid_owner_ambiguous')
      return data?.[0]?.id ?? null
    },
    async refreshGridOwner(gridOwnerId, recipient): Promise<InventoryRefreshOutcome> {
      const { refreshCertificatesForGridOwner } = await import('@/lib/ediel/certificates/actorCertificateRefresh')
      const result = await refreshCertificatesForGridOwner({ gridOwnerId, triggeredBy: 'scheduled_30_day' })
      if (result?.skipped) return 'skipped'
      if (result?.ok !== true || result.errors?.length) return 'refresh_failed'
      if (result.found === 0 || result.metadata?.stage === 'not_found') return 'refresh_not_found'
      if (result.valid === 0) return 'refresh_no_valid_certificate'
      // The actor service aggregates across routes. A result from another scope
      // cannot prove this inventory was updated. No claim about renewal or trust.
      if (!recipient || result.metadata?.stage !== 'completed' || result.metadata.lookupOnly ||
          ![result.found, result.valid, result.inserted, result.updated].every(n => Number.isSafeInteger(n) && n >= 0) ||
          result.valid > result.found || result.inserted + result.updated < result.valid ||
          !result.routes?.length || !result.routes.every(route => route.actor_id && route.grid_owner_id === gridOwnerId &&
            route.company_id === recipient.companyId && route.ediel_id === recipient.edielId &&
            route.environment === recipient.environment)) return 'refresh_inventory_unconfirmed'
      return 'confirmed'
    },
  }
}
