import { supabaseService } from '@/lib/supabase/service'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { CRL_DEFAULT_MAX_BYTES, crlIsCurrent, type CrlInterval, fetchVerifiedCrl, ldaptsCrlPort, type CrlFetchFailureCode, type CrlFetchPort, type CrlLdapPort, type CrlSnapshot } from '@/lib/ediel/security/crl/crlFetch'

/** nextUpdate: of the newest saved list, null when none is saved. lastFailureAt: the
 * newest fetch failure saved after that list. */
export type CrlSource = { sourceId: string; url: string; caPems: string[]; nextUpdate?: string | null; lastFailureAt?: string | null }
export interface CrlSnapshotStore {
  listSources(): Promise<CrlSource[]>
  saveSnapshot(sourceId: string, snapshot: CrlSnapshot): Promise<void>
  /** Writes the alarm event; the previous snapshot stays current. */
  recordFailure(sourceId: string, code: CrlFetchFailureCode | 'crl_store_failed', at: string): Promise<void>
}

const MINUTE = 60_000
/** SV.15: fetching starts three minutes before nextUpdate. */
export const CRL_FETCH_LEAD_MS = 3 * MINUTE
/** Own operating choice, not a rule: after nextUpdate every minute for a quarter, then every tenth minute. */
const RETRY_EVERY_MINUTE_MS = 15 * MINUTE, RETRY_INTERVAL_MINUTES = 10
/** Own operating choice: at most one saved failure per source and hour. The rows cannot be removed. */
const FAILURE_RECORD_INTERVAL_MS = 60 * MINUTE

/** Decides from the saved list's nextUpdate whether this minute's run fetches the
 * source. No saved list, or an unreadable time, always fetches. */
export function crlFetchDue(source: Pick<CrlSource, 'nextUpdate'>, now: Date): boolean {
  const nextUpdate = Date.parse(source.nextUpdate ?? ''), at = now.getTime()
  if (!Number.isFinite(nextUpdate) || !Number.isFinite(at)) return true
  const overdue = at - nextUpdate
  if (overdue < -CRL_FETCH_LEAD_MS) return false
  // Whole clock minutes: a run that starts a few seconds later or earlier must not miss its turn.
  return overdue < RETRY_EVERY_MINUTE_MS || (Math.floor(at / MINUTE) - Math.floor(nextUpdate / MINUTE)) % RETRY_INTERVAL_MINUTES === 0
}

type Answer = { status: number; headers: Headers; body: Buffer | null }
/** Reads the answer once. It stops just past maxBytes, so that every source still sees it as too large. */
async function readAnswer(request: Promise<Response>, maxBytes: number): Promise<Answer> {
  const response = await request, { status, headers } = response
  if (status !== 200 || !response.body) { await response.body?.cancel().catch(() => undefined); return { status, headers, body: null } }
  const reader = response.body.getReader(), parts: Uint8Array[] = []
  let total = 0
  while (total <= maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    parts.push(value)
  }
  if (total > maxBytes) await reader.cancel().catch(() => undefined)
  return { status, headers, body: Buffer.concat(parts) }
}

/** One request per address and run: many sources share the same CA list. Every
 * source still checks signature, CA and time on its own. */
function oncePerAddress(ports: { fetch: CrlFetchPort; ldap: CrlLdapPort }, maxBytes: number): { fetch: CrlFetchPort; ldap: CrlLdapPort } {
  const answers = new Map<string, Promise<Answer>>(), entries = new Map<string, ReturnType<CrlLdapPort>>()
  const fetch: CrlFetchPort = async (url, init) => {
    const answer = answers.get(url) ?? readAnswer(ports.fetch(url, init), maxBytes)
    answers.set(url, answer)
    const { status, headers, body } = await answer
    return new Response(body && new Uint8Array(body), { status, headers })
  }
  const ldap: CrlLdapPort = query => {
    const key = JSON.stringify([query.host, query.port, query.dn, query.attribute]), known = entries.get(key)
    if (known) return known
    // A directory that never answers ends with the first caller's time limit, for everyone.
    const request = Promise.race([ports.ldap(query), new Promise<never>((_, reject) =>
      query.signal.addEventListener('abort', () => reject(new Error('crl_ldap_timeout')), { once: true }))])
    entries.set(key, request)
    return request
  }
  return { fetch, ldap }
}

/** Cron body: every due source is attempted independently; one failing CDP never
 * blocks another, and a failure never deletes the previous snapshot. A list whose
 * nextUpdate has not moved is unchanged, not refreshed, and is asked for again. */
export async function refreshCrlSources(input: { store: CrlSnapshotStore; allowedHosts: readonly string[]; fetch: CrlFetchPort; ldap?: CrlLdapPort; now?: Date; maxBytes?: number; timeoutMs?: number }) {
  const clock = () => (input.now && Number.isFinite(input.now.getTime()) ? input.now : new Date())
  let refreshed = 0, failed = 0, unchanged = 0, notDue = 0
  const unsaved: unknown[] = []
  const ports = oncePerAddress({ fetch: input.fetch, ldap: input.ldap ?? ldaptsCrlPort }, input.maxBytes ?? CRL_DEFAULT_MAX_BYTES)
  const fail = async (source: CrlSource, code: CrlFetchFailureCode | 'crl_store_failed') => {
    failed++
    const at = clock(), last = Date.parse(source.lastFailureAt ?? '')
    if (!(at.getTime() - last < FAILURE_RECORD_INTERVAL_MS)) {
      try { await input.store.recordFailure(source.sourceId, code, at.toISOString()) } catch (error) { unsaved.push(error) }
    }
  }
  // One clock for the whole run: a slow address must not push a later source past its minute.
  const startedAt = clock()
  for (const source of await input.store.listSources()) {
    if (!crlFetchDue(source, startedAt)) { notDue++; continue }
    const result = await fetchVerifiedCrl({ url: source.url, allowedHosts: input.allowedHosts, caPems: source.caPems, ...ports, now: input.now, maxBytes: input.maxBytes, timeoutMs: input.timeoutMs })
    if (!result.ok) { await fail(source, result.code); continue }
    try { await input.store.saveSnapshot(source.sourceId, result.snapshot) }
    catch { await fail(source, 'crl_store_failed'); continue }
    if (Date.parse(result.snapshot.nextUpdate) <= Date.parse(source.nextUpdate ?? '')) unchanged++
    else refreshed++
  }
  // Every source has had its attempt. A failure that could not be saved still fails the run.
  if (unsaved.length) throw unsaved[0]
  return { refreshed, failed, ...(unchanged ? { unchanged } : {}), ...(notDue ? { notDue } : {}) }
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
          ? [{ sourceId: r.sourceId, url: r.url, caPems: r.caPems as string[],
            nextUpdate: typeof r.nextUpdate === 'string' ? r.nextUpdate : null, lastFailureAt: typeof r.lastFailureAt === 'string' ? r.lastFailureAt : null }] : []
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
