import { supabaseService } from '@/lib/supabase/service'
import { isEdielAckPlaintextTlsFamily } from '@/lib/ediel/partyRegistry'
import { fetchVerifiedCrl, type CrlFetchFailureCode, type CrlFetchPort, type CrlSnapshot } from '@/lib/ediel/security/crl/crlFetch'

export type CrlSource = { sourceId: string; url: string; caPems: string[] }
export interface CrlSnapshotStore {
  listSources(): Promise<CrlSource[]>
  saveSnapshot(sourceId: string, snapshot: CrlSnapshot): Promise<void>
  /** Writes the alarm event; the previous snapshot stays current. */
  recordFailure(sourceId: string, code: CrlFetchFailureCode | 'crl_store_failed', at: string): Promise<void>
}

/** Cron body: every source is attempted independently; one failing CDP never
 * blocks another, and a failure never deletes the previous snapshot. */
export async function refreshCrlSources(input: { store: CrlSnapshotStore; allowedHosts: readonly string[]; fetch: CrlFetchPort; now?: Date; maxBytes?: number; timeoutMs?: number }) {
  const now = input.now ?? new Date()
  let refreshed = 0, failed = 0
  for (const source of await input.store.listSources()) {
    const result = await fetchVerifiedCrl({ url: source.url, allowedHosts: input.allowedHosts, caPems: source.caPems, fetch: input.fetch, now, maxBytes: input.maxBytes, timeoutMs: input.timeoutMs })
    if (result.ok) {
      try { await input.store.saveSnapshot(source.sourceId, result.snapshot); refreshed++; continue }
      catch { await input.store.recordFailure(source.sourceId, 'crl_store_failed', now.toISOString()); failed++; continue }
    }
    await input.store.recordFailure(source.sourceId, result.code, now.toISOString()); failed++
  }
  return { refreshed, failed }
}

export type CrlTransportDecision = { action: 'encrypt' } | { action: 'tls_acknowledgement' } | { action: 'hold'; code: 'crl_stale_encrypted_send_stopped' | 'crl_missing_encrypted_send_stopped' }

/** TR-09: acknowledgements always go over TLS. Encrypted PRODAT needs a current
 * snapshot; after nextUpdate (the time limit) encrypted sending stops. */
/** Receipt families as the transport names them (CONTRL, APERAK, UTILTS_ERR),
 * or UTILTS with message code ERR. */
export function isCrlExemptAcknowledgement(family: string, messageCode?: string | null): boolean {
  const f = family.trim().toUpperCase()
  return isEdielAckPlaintextTlsFamily(f) || (f === 'UTILTS' && String(messageCode ?? '').trim().toUpperCase() === 'ERR')
}
export function crlTransportDecision(input: { snapshot: { nextUpdate: Date } | null; now: Date; family: string; messageCode?: string | null }): CrlTransportDecision {
  if (isCrlExemptAcknowledgement(input.family, input.messageCode)) return { action: 'tls_acknowledgement' }
  if (!input.snapshot) return { action: 'hold', code: 'crl_missing_encrypted_send_stopped' }
  if (input.snapshot.nextUpdate.getTime() <= input.now.getTime()) return { action: 'hold', code: 'crl_stale_encrypted_send_stopped' }
  return { action: 'encrypt' }
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
export function supabaseCrlSnapshotStore(): CrlSnapshotStore {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const call = async (name: string, args: Record<string, unknown>) => { const { data, error } = await rpc(name, args); if (error) throw error; return data }
  return {
    async listSources() {
      const data = await call('gridex_ediel_crl_sources_v1', {})
      if (!Array.isArray(data)) throw new Error('crl_sources_result_invalid')
      return data.flatMap(row => {
        const r = row as Record<string, unknown>
        return typeof r.sourceId === 'string' && typeof r.url === 'string' && Array.isArray(r.caPems) && r.caPems.every(p => typeof p === 'string')
          ? [{ sourceId: r.sourceId, url: r.url, caPems: r.caPems as string[] }] : []
      })
    },
    async saveSnapshot(sourceId, s) {
      await call('gridex_ediel_crl_snapshot_record_v1', { p_source_id: sourceId, p_crl_pem: s.pem, p_crl_sha256: s.sha256, p_this_update: s.thisUpdate, p_next_update: s.nextUpdate, p_fetched_at: s.fetchedAt })
    },
    async recordFailure(sourceId, code, at) {
      await call('gridex_ediel_crl_fetch_failure_record_v1', { p_source_id: sourceId, p_code: code, p_failed_at: at })
    },
  }
}

export function configuredCrlAllowedHosts(): string[] {
  return String(process.env.EDIEL_CRL_ALLOWED_HOSTS ?? '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean)
}
