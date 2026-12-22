// Steg 4 spår B: mottagarcertifikat uppdateras proaktivt, innan de går ut.
import { RECIPIENT_CERTIFICATE_READ_STATUSES } from '@/lib/ediel/security/outboundRecipientCertificate'
import { directorySearchLeadDays } from '@/lib/ediel/security/expisoftCertificateDirectory'
import { supabaseService } from '@/lib/supabase/service'

export type RecipientCertificateRow = { company_id: string | null; owner_ediel_id: string | null; valid_to: string | null; environment: string | null; status?: string | null }
export type ExpiringRecipient = { companyId: string; edielId: string; environment: string | null; validTo: string }

/** TR.14: these cannot be used however late they end, so they never hide a certificate that is running out. */
const UNUSABLE_STATUSES = ['revoked', 'suspended', 'inactive', 'invalid', 'validation_failed', 'pending_identifier']

/** Pure selection: a receiver (company × Ediel id × environment) needs a refresh
 * when its latest usable certificate expires within the window. A receiver that
 * already holds a later certificate beyond the window is left alone. */
export function selectExpiringRecipients(rows: readonly RecipientCertificateRow[], now: Date, windowDays = directorySearchLeadDays()): ExpiringRecipient[] {
  const horizon = now.getTime() + windowDays * 86400_000
  const latest = new Map<string, ExpiringRecipient>()
  for (const row of rows) {
    if (!row.company_id || !row.owner_ediel_id || !row.valid_to || !Number.isFinite(Date.parse(row.valid_to))) continue
    if (UNUSABLE_STATUSES.includes(String(row.status ?? '').toLowerCase())) continue
    const key = `${row.company_id}|${row.owner_ediel_id}|${row.environment ?? ''}`
    const current = latest.get(key)
    if (!current || Date.parse(row.valid_to) > Date.parse(current.validTo))
      latest.set(key, { companyId: row.company_id, edielId: row.owner_ediel_id, environment: row.environment, validTo: row.valid_to })
  }
  return [...latest.values()].filter(r => Date.parse(r.validTo) <= horizon)
    // Those still running come first: receivers that ended long ago must not fill every run.
    .sort((a, b) => Number(Date.parse(a.validTo) <= now.getTime()) - Number(Date.parse(b.validTo) <= now.getTime()) || Date.parse(a.validTo) - Date.parse(b.validTo))
}

export type ProactiveRefreshPorts = {
  listRecipientCertificates(): Promise<RecipientCertificateRow[]>
  findGridOwnerId(companyId: string, edielId: string): Promise<string | null>
  refreshGridOwner(gridOwnerId: string): Promise<void>
}

export async function refreshExpiringRecipientCertificates(input: { ports?: ProactiveRefreshPorts; now?: Date; windowDays?: number; limit?: number } = {}) {
  const ports = input.ports ?? supabaseProactiveRefreshPorts()
  const due = selectExpiringRecipients(await ports.listRecipientCertificates(), input.now ?? new Date(), input.windowDays).slice(0, Math.max(1, Math.min(input.limit ?? 25, 50)))
  const refreshed: string[] = [], skipped: ExpiringRecipient[] = [], errors: Array<{ edielId: string; error: string }> = []
  const seen = new Set<string>()
  for (const recipient of due) {
    try {
      const gridOwnerId = await ports.findGridOwnerId(recipient.companyId, recipient.edielId)
      if (!gridOwnerId) { skipped.push(recipient); continue }
      if (seen.has(gridOwnerId)) continue
      seen.add(gridOwnerId)
      await ports.refreshGridOwner(gridOwnerId)
      refreshed.push(gridOwnerId)
    } catch (error) { errors.push({ edielId: recipient.edielId, error: error instanceof Error ? error.message : 'refresh_failed' }) }
  }
  return { due: due.length, refreshed: refreshed.length, skipped: skipped.length, errors }
}

export function supabaseProactiveRefreshPorts(): ProactiveRefreshPorts {
  return {
    async listRecipientCertificates() {
      // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: den dagliga förnyelsen listar alla bolags mottagarcertifikat; varje rad förnyas sedan per bolag och nätägare.
      const { data, error } = await supabaseService.from('ediel_certificates').select('company_id,owner_ediel_id,valid_to,environment,status')
        .eq('usage', 'outbound_recipient').in('purpose', ['encryption', 'both']).in('status', RECIPIENT_CERTIFICATE_READ_STATUSES).limit(5000)
      if (error) throw error
      return (data ?? []) as RecipientCertificateRow[]
    },
    async findGridOwnerId(companyId, edielId) {
      const { data, error } = await supabaseService.from('grid_owners').select('id').eq('company_id', companyId).eq('ediel_id', edielId).limit(1).maybeSingle()
      if (error) throw error
      return (data as { id?: string } | null)?.id ?? null
    },
    async refreshGridOwner(gridOwnerId) {
      const { refreshCertificatesForGridOwner } = await import('@/lib/ediel/certificates/actorCertificateRefresh')
      await refreshCertificatesForGridOwner({ gridOwnerId, triggeredBy: 'scheduled_30_day' })
    },
  }
}
