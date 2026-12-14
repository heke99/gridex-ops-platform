// Filjobb för gallring av bilagefiler (customer_data_purge_storage_queue), per bolag.
//
// För varje köat objekt:
//  1. ta en claim/lease (gridex_customer_data_purge_file_claim_v1) som omprövar
//     gallringsregler och aktiva referenser under radlås precis före borttagning; blockerat → logga
//     'blocked' och rör inte objektet (fail closed, även när omprövningen fallerar);
//  2. ta bort objektet i Supabase Storage med återförsök och exponentiell backoff
//     vid tillfälliga fel (nätverk, 408/429/5xx);
//  3. verifiera att objektet inte längre finns (list i mappen);
//  4. först då rapportera 'deleted'. Databasen kontrollerar dessutom att raden i
//     storage.objects saknas innan bilageraden tas bort och kön markeras raderad.
// Supabase Storage har ingen användarexponerad versionshistorik (en rad per
// bucket+namn i storage.objects; upsert skriver över), så det finns inga äldre
// versioner att hantera. Audit skrivs av databasfunktionen med id och sökvägshash,
// aldrig sökväg eller filinnehåll. Dry-run ompröva bara och ändrar ingenting.

export type RpcResult<T> = { data: T | null; error: { message: string; code?: string } | null }
export type Rpc = <T>(fn: string, args: Record<string, unknown>) => Promise<RpcResult<T>>

export type StorageError = { status?: number; message?: string }
export type PurgeStorage = {
  remove(bucket: string, path: string): Promise<{ error: StorageError | null }>
  exists(bucket: string, path: string): Promise<{ exists: boolean; error: StorageError | null }>
}

export type QueueItem = { queue_id: string; bucket: string; storage_path: string; path_sha256: string; attempts: number }
type Recheck = { decision: 'allowed' | 'blocked' | 'already_deleted'; reason_codes: string[] }

export type FileDeletionResult = {
  queueId: string
  pathSha256: string
  decision: 'would_delete' | 'deleted' | 'blocked' | 'failed' | 'already_deleted'
  reasonCodes: string[]
  errorCode?: string
}

export type FileDeletionJobOptions = {
  companyId: string
  actorUserId: string
  dryRun: boolean
  rpc: Rpc
  storage: PurgeStorage
  sleep?: (ms: number) => Promise<void>
  maxAttempts?: number
  baseDelayMs?: number
  leaseSeconds?: number
  canStartWork?: () => boolean
}

// Högsta antal försök per köat objekt. Kön (gridex_customer_data_purge_file_queue_v1)
// döljer rader som nått taket; samma tak skickas till räkningen av kvarvarande
// rader (gridex_customer_data_purge_file_outstanding_v1) så att de syns där.
export const CUSTOMER_DATA_FILE_MAX_ATTEMPTS = 4

export function isTransientStorageError(error: StorageError | null | undefined) {
  if (!error) return false
  if (error.status === undefined) return true // network/timeout without HTTP status
  return error.status === 408 || error.status === 429 || error.status >= 500
}

function errorCode(prefix: string, error: StorageError) {
  return `${prefix}_${error.status ?? 'network'}`.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 64)
}

async function withRetry<T extends { error: StorageError | null }>(
  op: () => Promise<T>, maxAttempts: number, baseDelayMs: number, sleep: (ms: number) => Promise<void>,
): Promise<T> {
  let last: T | undefined
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      last = await op()
    } catch (caught) {
      last = { error: { message: caught instanceof Error ? caught.message : 'storage_exception' } } as T
    }
    if (!last.error || !isTransientStorageError(last.error)) return last
    if (attempt < maxAttempts - 1) await sleep(baseDelayMs * 2 ** attempt)
  }
  return last as T
}

export async function runCustomerDataFileDeletionJob(options: FileDeletionJobOptions): Promise<FileDeletionResult[]> {
  const { companyId, actorUserId, dryRun, rpc, storage } = options
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  const maxAttempts = options.maxAttempts ?? CUSTOMER_DATA_FILE_MAX_ATTEMPTS
  const baseDelayMs = options.baseDelayMs ?? 500
  const leaseSeconds = options.leaseSeconds ?? 60
  const results: FileDeletionResult[] = []

  if (options.canStartWork && !options.canStartWork()) return results
  const queue = await rpc<QueueItem[]>('gridex_customer_data_purge_file_queue_v1', { p_company_id: companyId, p_max_attempts: maxAttempts })
  if (queue.error) throw new Error('customer_data_purge_queue_unavailable')

  const report = async (item: QueueItem, outcome: 'deleted' | 'blocked' | 'transient_failure' | 'failed', code: string | null) => {
    const r = await rpc<{ status: string }>('gridex_customer_data_purge_file_outcome_v1', {
      p_company_id: companyId, p_actor_user_id: actorUserId, p_queue_id: item.queue_id, p_outcome: outcome, p_error_code: code,
    })
    if (r.error) throw new Error('customer_data_purge_outcome_rejected')
    return r.data
  }

  for (const item of queue.data ?? []) {
    // Finish any claimed item including its receipt. Stop only before the next claim.
    if (options.canStartWork && !options.canStartWork()) break
    const base = { queueId: item.queue_id, pathSha256: item.path_sha256 }
    try {
      results.push(await processItem(item))
    } catch {
      // Ett fel för en post stoppar inte jobbet; posten lämnas orörd/fail closed
      // (en tagen lease löper ut och posten tas om i nästa körning).
      results.push({ ...base, decision: 'failed', reasonCodes: [], errorCode: 'item_rpc_error' })
    }
  }

  async function processItem(item: QueueItem): Promise<FileDeletionResult> {
    const base = { queueId: item.queue_id, pathSha256: item.path_sha256 }
    // Dry-run: ren omprövning. Skarpt: claim/lease som omprövar under radlås.
    const recheck = dryRun
      ? await rpc<Recheck>('gridex_customer_data_purge_file_recheck_v1', { p_company_id: companyId, p_queue_id: item.queue_id })
      : await rpc<Recheck>('gridex_customer_data_purge_file_claim_v1', {
        p_company_id: companyId, p_queue_id: item.queue_id, p_lease_seconds: leaseSeconds })
    if (recheck.error || !recheck.data) return { ...base, decision: 'blocked', reasonCodes: ['recheck_unavailable'] }
    if (recheck.data.decision === 'already_deleted') return { ...base, decision: 'already_deleted', reasonCodes: [] }
    if (recheck.data.decision !== 'allowed') {
      const transientClaim = recheck.data.reason_codes.some(code => ['claimed_by_other_worker', 'already_blocked', 'queue_item_not_found'].includes(code))
      if (!dryRun && !transientClaim) await report(item, 'blocked', null)
      return { ...base, decision: 'blocked', reasonCodes: recheck.data.reason_codes }
    }
    if (dryRun) return { ...base, decision: 'would_delete', reasonCodes: [] }

    const removed = await withRetry(() => storage.remove(item.bucket, item.storage_path), maxAttempts, baseDelayMs, sleep)
    if (removed.error) {
      const code = errorCode('storage_remove', removed.error)
      await report(item, isTransientStorageError(removed.error) ? 'transient_failure' : 'failed', code)
      return { ...base, decision: 'failed', reasonCodes: [], errorCode: code }
    }
    const verified = await withRetry(() => storage.exists(item.bucket, item.storage_path), maxAttempts, baseDelayMs, sleep)
    if (verified.error || verified.exists) {
      const code = verified.error ? errorCode('storage_verify', verified.error) : 'not_verified_deleted'
      await report(item, 'transient_failure', code)
      return { ...base, decision: 'failed', reasonCodes: [], errorCode: code }
    }
    const marked = await report(item, 'deleted', null)
    return { ...base, decision: marked?.status === 'deleted' ? 'deleted' : 'blocked', reasonCodes: [] }
  }
  return results
}

type SupabaseStorageLike = {
  storage: {
    from(bucket: string): {
      remove(paths: string[]): Promise<{ error: { message: string; statusCode?: string | number; status?: number } | null }>
      list(path: string, options: { search: string; limit: number }): Promise<{
        data: { name: string }[] | null; error: { message: string; statusCode?: string | number; status?: number } | null }>
    }
  }
}

function toStorageError(error: { message: string; statusCode?: string | number; status?: number } | null): StorageError | null {
  if (!error) return null
  const status = error.status ?? (error.statusCode !== undefined ? Number(error.statusCode) : undefined)
  return { status: Number.isFinite(status) ? status : undefined, message: error.message }
}

export function supabasePurgeStorage(client: SupabaseStorageLike): PurgeStorage {
  return {
    async remove(bucket, path) {
      const { error } = await client.storage.from(bucket).remove([path])
      return { error: toStorageError(error) }
    },
    async exists(bucket, path) {
      const slash = path.lastIndexOf('/')
      const dir = slash < 0 ? '' : path.slice(0, slash)
      const name = slash < 0 ? path : path.slice(slash + 1)
      const { data, error } = await client.storage.from(bucket).list(dir, { search: name, limit: 100 })
      if (error) return { exists: true, error: toStorageError(error) }
      return { exists: (data ?? []).some(entry => entry.name === name), error: null }
    },
  }
}

// Verifierad arkivkopia (BFL 7 kap. 6 §). Systemet laddar själv ned arkivobjektet
// ur den privata arkivbucketen och beräknar sha256; anroparens hash är bara en
// extra jämförelse. Databasfunktionen kräver dessutom att storage.objects-raden
// finns under bolagets prefix och att storlek och beräknad hash är lika med
// stödkopians, och binder objektets id och updated_at.
export const CUSTOMER_ATTACHMENT_ARCHIVE_BUCKET = 'customer-attachment-archive'
export type ArchiveDownload = (bucket: string, path: string) => Promise<{ data: Uint8Array | null; error: StorageError | null }>
export type ArchiveVerification = { verified: true } | { verified: false; code: string }

export async function verifyCaseAttachmentArchiveCopy(options: {
  rpc: Rpc
  download: ArchiveDownload
  companyId: string
  actorUserId: string
  attachmentId: string
  archivePath: string
  expectedSha256?: string
}): Promise<ArchiveVerification> {
  const { rpc, download, companyId, actorUserId, attachmentId, archivePath, expectedSha256 } = options
  if (!archivePath.startsWith(`${companyId}/`)) return { verified: false, code: 'archive_path_outside_company' }
  const file = await download(CUSTOMER_ATTACHMENT_ARCHIVE_BUCKET, archivePath)
  if (file.error || !file.data) return { verified: false, code: 'archive_object_missing' }
  const { createHash } = await import('node:crypto')
  const computed = createHash('sha256').update(file.data).digest('hex')
  if (expectedSha256 !== undefined && expectedSha256.toLowerCase() !== computed) return { verified: false, code: 'archive_copy_hash_mismatch' }
  const { error } = await rpc('gridex_record_case_attachment_archive_copy_v1', {
    p_company_id: companyId, p_actor_user_id: actorUserId, p_attachment_id: attachmentId,
    p_archive_path: archivePath, p_computed_sha256: computed,
  })
  if (error) {
    const code = /customer_data_purge_([a-z0-9_]+)/.exec(error.message)?.[1] ?? 'archive_record_failed'
    return { verified: false, code }
  }
  return { verified: true }
}
