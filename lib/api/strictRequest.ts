import { createHash } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { supabaseService } from '@/lib/supabase/service'
import { isValidIdempotencyKey } from '@/lib/api/idempotencyKey'

export class ApiInputError extends Error {
  readonly status: number
  readonly code: string
  readonly field: string | null
  /** True when this specific refusal may be retried identically (O4); codes can also imply it. */
  readonly retryable: boolean

  constructor(message: string, code = 'invalid_request', status = 422, field: string | null = null, options: { retryable?: boolean } = {}) {
    super(message)
    this.name = 'ApiInputError'
    this.status = status
    this.code = code
    this.field = field
    this.retryable = options.retryable === true
  }
}

/** Map only the exact lifecycle guard to the established customer-binding conflict. */
export function customerPortalWriteError(error: unknown): unknown {
  const databaseError = error as { code?: string; message?: string } | null
  if (databaseError?.code === '23514' && databaseError.message === 'customer_merged_write_conflict') {
    return new ApiInputError('Kundkopplingen har ändrats. Hämta aktuella kunduppgifter och försök igen.', 'portal_identity_customer_conflict', 409)
  }
  return error
}

export async function readJsonObject(request: NextRequest, maxBytes = 256_000): Promise<Record<string, unknown>> {
  const contentLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new ApiInputError('Request body är för stor.', 'payload_too_large', 413)
  }
  const raw = await request.text()
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) throw new ApiInputError('Request body är för stor.', 'payload_too_large', 413)
  if (!raw.trim()) throw new ApiInputError('JSON body saknas.', 'json_body_missing', 400)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new ApiInputError('JSON body är ogiltig.', 'invalid_json', 400)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiInputError('JSON body måste vara ett objekt.', 'invalid_json_object', 400)
  }
  return parsed as Record<string, unknown>
}

export function requireIsoDate(value: unknown, field: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!match) throw new ApiInputError(`${field} måste anges som YYYY-MM-DD.`, 'invalid_date', 422, field)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new ApiInputError(`${field} är inte ett giltigt kalenderdatum.`, 'invalid_date', 422, field)
  }
  return text
}

export function requireIdempotencyKey(request: NextRequest): string {
  const key = request.headers.get('idempotency-key') ?? ''
  if (!key) throw new ApiInputError('Idempotency-Key krävs.', 'idempotency_key_required', 400)
  if (!isValidIdempotencyKey(key)) throw new ApiInputError('Idempotency-Key har ogiltigt format.', 'idempotency_key_invalid', 400)
  return key
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, nested]) => nested !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${canonicalJson(nested)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function payloadHash(payload: unknown): string {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex')
}

/**
 * Operations whose business mutation is itself repeatable for the same idempotency key, so a
 * failed attempt may be retried with the same key without creating duplicates. Their
 * re-execution converges on the original durable receipt, so a processing row whose receipt
 * was never confirmed is also resumed after RESUME_PROCESSING_AFTER_MS (API-177, API-56).
 */
const RETRYABLE_AFTER_FAILURE_OPERATIONS = new Set([
  '/api/v1/customer/move-out',
  '/api/v1/customer/support/cases',
  // gridex_add_customer_support_message_v2 sparar meddelande och kvitto i samma transaktion.
  '/api/v1/customer/support/cases/[reference]/messages',
  // API-43: gridex_record_website_customer_event_v1 is atomic and keyed.
  '/api/v1/events',
  '/api/v1/website/customer-events',
  // API-177: gridex_mark_customer_notifications_read_v1 stores the receipt atomically.
  '/api/v1/customer/notifications/read',
  // API-56: the profile receipt is keyed and re-read before any write is repeated.
  '/api/v1/customer/profile-update',
  // Kundsynken är en upsert på bolag och extern kund. Samma nyckel ger samma koppling.
  '/api/v1/customer-portal/sync',
])

type LegacyPortalWritePayload = {
  request: Record<string, unknown>
  fromCompletedResponse: (response: unknown) => Record<string, unknown> | undefined
}

// Longer than one normal attempt, so a genuinely concurrent request still gets
// idempotency_in_progress; afterwards a convergent operation may resume.
const RESUME_PROCESSING_AFTER_MS = 60_000

export async function claimPortalWriteIdempotency(input: {
  companyId: string
  clientId: string
  customerId: string | null
  operation: string
  idempotencyKey: string
  payload: unknown
  invalidRequest?: ApiInputError
  legacyPayload?: LegacyPortalWritePayload
}): Promise<{ replay: boolean; recordId: string; statusCode?: number; responseBody?: unknown }> {
  const requestHash = payloadHash(input.payload)
  const now = new Date().toISOString()
  if (!input.invalidRequest) {
    const inserted = await supabaseService
      .from('customer_portal_write_idempotency')
      .insert({
        company_id: input.companyId,
        api_client_id: input.clientId,
        customer_id: input.customerId,
        route: input.operation,
        idempotency_key: input.idempotencyKey,
        request_hash: requestHash,
        status: 'processing',
        started_at: now,
        updated_at: now,
      })
      .select('id,status,response_status,response_body,request_hash')
      .maybeSingle()

    if (!inserted.error && inserted.data) {
      return { replay: false, recordId: String(inserted.data.id) }
    }

    if (String(inserted.error?.code ?? '') !== '23505') throw customerPortalWriteError(inserted.error)
  }

  let existingQuery = supabaseService
    .from('customer_portal_write_idempotency')
    .select('id,status,response_status,response_body,request_hash,started_at')
    .eq('company_id', input.companyId)
    .eq('api_client_id', input.clientId)
    .eq('route', input.operation)
    .eq('idempotency_key', input.idempotencyKey)
  existingQuery = input.customerId === null
    ? existingQuery.is('customer_id', null)
    : existingQuery.eq('customer_id', input.customerId)
  const existing = await existingQuery.maybeSingle()
  if (existing.error) throw existing.error
  if (!existing.data) {
    throw input.invalidRequest ?? new Error('Idempotency-raden kunde inte läsas efter konflikt.')
  }
  const storedHash = String(existing.data.request_hash)
  if (storedHash !== requestHash) {
    const legacy = input.legacyPayload
    // API-65: completed receipts can recover the original payload shape. Confirm
    // it against the stored hash before treating it as an equivalent retry.
    const completedPayload = legacy && existing.data.status === 'completed'
      ? legacy.fromCompletedResponse(existing.data.response_body)
      : undefined
    if (!legacy || (
      storedHash !== payloadHash(legacy.request) &&
      (completedPayload === undefined || storedHash !== payloadHash(completedPayload))
    )) {
      throw new ApiInputError('Idempotency-Key har redan använts med annan payload.', 'idempotency_conflict', 409)
    }
  }
  if (String(existing.data.status) === 'completed') {
    return {
      replay: true,
      recordId: String(existing.data.id),
      statusCode: Number(existing.data.response_status ?? 200),
      responseBody: existing.data.response_body,
    }
  }
  // An invalid request may only replay a completed receipt; it never takes
  // over a failed or (stale) processing claim, which would run the write.
  if (input.invalidRequest) {
    if (String(existing.data.status) === 'processing') {
      throw new ApiInputError('Ett identiskt anrop behandlas redan.', 'idempotency_in_progress', 409)
    }
    throw input.invalidRequest
  }
  if (
    String(existing.data.status) === 'failed' &&
    RETRYABLE_AFTER_FAILURE_OPERATIONS.has(input.operation)
  ) {
    const retried = await supabaseService
      .from('customer_portal_write_idempotency')
      .update({
        status: 'processing',
        error_code: null,
        response_status: null,
        response_body: null,
        started_at: now,
        completed_at: null,
        updated_at: now,
      })
      .eq('id', existing.data.id)
      .eq('company_id', input.companyId)
      .eq('status', 'failed')
      .select('id')
      .maybeSingle()
    if (retried.error) throw retried.error
    if (retried.data) {
      return { replay: false, recordId: String(retried.data.id) }
    }
  }
  if (String(existing.data.status) === 'failed') {
    throw new ApiInputError(
      'Ett tidigare anrop med samma Idempotency-Key misslyckades. Kontrollera resursens status innan en ny nyckel används.',
      'idempotency_previous_attempt_failed',
      409,
    )
  }
  const startedAt = Date.parse(String(existing.data.started_at ?? ''))
  if (
    RETRYABLE_AFTER_FAILURE_OPERATIONS.has(input.operation) &&
    Number.isFinite(startedAt) && Date.now() - startedAt > RESUME_PROCESSING_AFTER_MS
  ) {
    // Compare-and-set on the observed started_at: only one retry takes over.
    const resumed = await supabaseService
      .from('customer_portal_write_idempotency')
      .update({ started_at: now, updated_at: now })
      .eq('id', existing.data.id)
      .eq('company_id', input.companyId)
      .eq('status', 'processing')
      .eq('started_at', existing.data.started_at)
      .select('id')
      .maybeSingle()
    if (resumed.error) throw resumed.error
    if (resumed.data) return { replay: false, recordId: String(resumed.data.id) }
    throw new ApiInputError('Ett identiskt anrop behandlas redan.', 'idempotency_in_progress', 409)
  }
  if (Number.isFinite(startedAt) && Date.now() - startedAt > STALE_PROCESSING_MS) {
    // The earlier attempt stopped without a confirmed result (crash, timeout
    // or lost completion). Its business effect is unknown, so it is neither
    // replayed nor re-executed.
    throw new ApiInputError(
      'Ett tidigare anrop med samma Idempotency-Key avbröts utan bekräftat resultat. Kontrollera resursens status innan en ny nyckel används.',
      'idempotency_reconciliation_required',
      409,
    )
  }
  throw new ApiInputError('Ett identiskt anrop behandlas redan.', 'idempotency_in_progress', 409)
}

const STALE_PROCESSING_MS = 10 * 60_000

/**
 * Thrown by an execute callback when it failed before any business mutation
 * could have happened (e.g. a file upload). The claim is released so the
 * client can retry with the same key.
 */
export class IdempotentWriteNotStartedError extends Error {
  constructor(readonly cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause))
    this.name = 'IdempotentWriteNotStartedError'
  }
}

async function releasePortalWriteIdempotency(input: { recordId: string; companyId: string }): Promise<void> {
  const { error } = await supabaseService
    .from('customer_portal_write_idempotency')
    .delete()
    .eq('id', input.recordId)
    .eq('company_id', input.companyId)
    .eq('status', 'processing')
  if (error) throw error
}

export async function completePortalWriteIdempotency(input: {
  recordId: string
  companyId: string
  statusCode: number
  responseBody: unknown
}): Promise<void> {
  const { data, error } = await supabaseService
    .from('customer_portal_write_idempotency')
    .update({
      status: 'completed',
      response_status: input.statusCode,
      response_body: input.responseBody,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.recordId)
    .eq('company_id', input.companyId)
    .eq('status', 'processing')
    .select('id')
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Idempotency-raden kunde inte slutföras säkert.')
}

export async function failPortalWriteIdempotency(input: {
  recordId: string
  companyId: string
  errorCode: string
}): Promise<void> {
  const { error } = await supabaseService
    .from('customer_portal_write_idempotency')
    .update({
      status: 'failed',
      error_code: input.errorCode,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.recordId)
    .eq('company_id', input.companyId)
    // A completed ledger row holds the durable replay result and must never be
    // downgraded by a later failure path (F19).
    .eq('status', 'processing')
  if (error) throw error
}

/**
 * Raised when the business mutation succeeded but its idempotency completion
 * could not be confirmed. Callers must treat the mutation as committed: never
 * delete resources it may reference. The client retries with the same key.
 */
export class IdempotentWriteCompletionUncertainError extends ApiInputError {
  readonly businessCommitted = true

  constructor() {
    super(
      'Ändringen kan redan vara sparad men kvittensen kunde inte bekräftas. Försök igen med samma Idempotency-Key; svarar API:t idempotency_reconciliation_required ska resursens status kontrolleras innan en ny nyckel används.',
      'idempotency_completion_uncertain',
      503,
    )
    this.name = 'IdempotentWriteCompletionUncertainError'
  }
}

async function readCompletedPortalWrite(input: {
  recordId: string
  companyId: string
}): Promise<{ statusCode: number; responseBody: unknown } | null> {
  const { data, error } = await supabaseService
    .from('customer_portal_write_idempotency')
    .select('id,status,response_status,response_body')
    .eq('id', input.recordId)
    .eq('company_id', input.companyId)
    .maybeSingle()
  if (error || !data || String(data.status) !== 'completed') return null
  return { statusCode: Number(data.response_status ?? 200), responseBody: data.response_body }
}

export type IdempotentWriteResult<T> = {
  statusCode: number
  body: T
}

/**
 * Executes an external customer write once for a tenant/client/customer tuple.
 * The callback must contain the complete business mutation. Replays return the
 * stored response and conflicting payloads are rejected before any write runs.
 * An invalid request can replay a historical completion without taking a claim.
 */
export async function executeIdempotentPortalWrite<T>(input: {
  request: NextRequest
  companyId: string
  clientId: string
  customerId: string | null
  operation: string
  payload: unknown
  invalidRequest?: ApiInputError
  legacyPayload?: LegacyPortalWritePayload
  execute: (claim: { recordId: string }) => Promise<IdempotentWriteResult<T>>
}): Promise<IdempotentWriteResult<T> & { replayed: boolean }> {
  const idempotencyKey = requireIdempotencyKey(input.request)
  const claim = await claimPortalWriteIdempotency({
    companyId: input.companyId,
    clientId: input.clientId,
    customerId: input.customerId,
    operation: input.operation,
    idempotencyKey,
    payload: input.payload,
    invalidRequest: input.invalidRequest,
    legacyPayload: input.legacyPayload,
  })

  if (claim.replay) {
    return {
      statusCode: claim.statusCode ?? 200,
      body: claim.responseBody as T,
      replayed: true,
    }
  }

  let result: IdempotentWriteResult<T>
  try {
    result = await input.execute({ recordId: claim.recordId })
  } catch (error) {
    if (error instanceof IdempotentWriteNotStartedError) {
      await releasePortalWriteIdempotency({ recordId: claim.recordId, companyId: input.companyId }).catch(() => undefined)
      throw customerPortalWriteError(error.cause)
    }
    const writeError = customerPortalWriteError(error)
    const errorCode = writeError instanceof ApiInputError ? writeError.code : 'write_failed'
    await failPortalWriteIdempotency({
      recordId: claim.recordId,
      companyId: input.companyId,
      errorCode,
    }).catch(() => undefined)
    throw writeError
  }

  // The business mutation is committed from here on. A completion failure must
  // not mark the ledger failed or let callers clean up committed resources (F18/F19).
  const completion = {
    recordId: claim.recordId,
    companyId: input.companyId,
    statusCode: result.statusCode,
    responseBody: result.body,
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await completePortalWriteIdempotency(completion)
      return { ...result, replayed: false }
    } catch {
      const stored = await readCompletedPortalWrite(completion).catch(() => null)
      if (stored) {
        return { statusCode: stored.statusCode, body: stored.responseBody as T, replayed: false }
      }
    }
  }
  throw new IdempotentWriteCompletionUncertainError()
}
