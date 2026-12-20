import { supabaseService } from '@/lib/supabase/service'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { crlIsCurrent, type CrlInterval, fetchVerifiedCrl, type CrlFetchFailureCode, type CrlFetchPort, type CrlLdapPort, type CrlSnapshot } from '@/lib/ediel/security/crl/crlFetch'

export type CrlSource = { sourceId: string; url: string; caPems: string[] }
export interface CrlSnapshotStore {
  listSources(): Promise<CrlSource[]>
  saveSnapshot(sourceId: string, snapshot: CrlSnapshot): Promise<void>
  /** Writes the alarm event; the previous snapshot stays current. */
  recordFailure(sourceId: string, code: CrlFetchFailureCode | 'crl_store_failed', at: string): Promise<void>
}

/** Cron body: every source is attempted independently; one failing CDP never
 * blocks another, and a failure never deletes the previous snapshot. */
export async function refreshCrlSources(input: { store: CrlSnapshotStore; allowedHosts: readonly string[]; fetch: CrlFetchPort; ldap?: CrlLdapPort; now?: Date; maxBytes?: number; timeoutMs?: number }) {
  const failureTime = () => (input.now && Number.isFinite(input.now.getTime()) ? input.now : new Date()).toISOString()
  let refreshed = 0, failed = 0
  for (const source of await input.store.listSources()) {
    const result = await fetchVerifiedCrl({ url: source.url, allowedHosts: input.allowedHosts, caPems: source.caPems, fetch: input.fetch, ldap: input.ldap, now: input.now, maxBytes: input.maxBytes, timeoutMs: input.timeoutMs })
    if (result.ok) {
      try { await input.store.saveSnapshot(source.sourceId, result.snapshot); refreshed++; continue }
      catch { await input.store.recordFailure(source.sourceId, 'crl_store_failed', failureTime()); failed++; continue }
    }
    await input.store.recordFailure(source.sourceId, result.code, failureTime()); failed++
  }
  return { refreshed, failed }
}

export type CrlStopCode = 'crl_stale_encrypted_send_stopped' | 'crl_missing_encrypted_send_stopped'
export type CrlTransportDecision = { action: 'encrypt' } | { action: 'tls_acknowledgement' } | { action: 'hold'; code: CrlStopCode }

/** Missing proof of current validity holds the encrypted message. */
export function crlSnapshotStopCode(snapshot: CrlInterval | null, now: Date): CrlStopCode | null {
  if (snapshot && crlIsCurrent(snapshot, now)) return null
  return snapshot && snapshot.nextUpdate?.getTime() <= now.getTime()
    ? 'crl_stale_encrypted_send_stopped' : 'crl_missing_encrypted_send_stopped'
}
/** TR-09: prescribed responses (lib/ediel/prescribedResponse.ts) always go over
 * TLS. An encrypted business message needs a current CRL; after nextUpdate
 * (the time limit) encrypted sending stops. */
export function crlTransportDecision(input: { snapshot: CrlInterval | null; now: Date; family: string; messageCode?: string | null }): CrlTransportDecision {
  if (isPrescribedEdielResponse({ message_family: input.family, message_code: input.messageCode })) return { action: 'tls_acknowledgement' }
  const code = crlSnapshotStopCode(input.snapshot, input.now)
  return code ? { action: 'hold', code } : { action: 'encrypt' }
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
