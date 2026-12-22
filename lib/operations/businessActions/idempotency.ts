import { createHash } from 'crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

export type BusinessActionIdempotencyResult =
  | { acquired: true; key: string }
  | { acquired: false; key: string; reason: 'duplicate' }

function stablePart(value: string | null | undefined): string {
  return String(value ?? '').trim() || 'none'
}

export function buildBusinessActionIdempotencyKey(parts: {
  companyId: string
  action: string
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  switchRequestId?: string | null
  periodStart?: string | null
  periodEnd?: string | null
  explicitKey?: string | null
}): string {
  if (parts.explicitKey?.trim()) {
    return `business-action:${parts.companyId}:${parts.explicitKey.trim()}`
  }

  const raw = [
    parts.companyId,
    parts.action,
    parts.customerId,
    stablePart(parts.siteId),
    stablePart(parts.meteringPointId),
    stablePart(parts.switchRequestId),
    stablePart(parts.periodStart),
    stablePart(parts.periodEnd),
  ].join('|')

  return `business-action:${parts.action}:${createHash('sha256').update(raw).digest('hex')}`
}

export async function acquireBusinessActionIdempotencyKey(params: {
  companyId: string
  key: string
  action: string
  actorUserId: string
  metadata?: Record<string, unknown>
}): Promise<BusinessActionIdempotencyResult> {
  const { error } = await supabaseService
    .from('ediel_dedupe_keys')
    .insert({
      company_id: params.companyId,
      dedupe_key: params.key,
      status: 'active',
      metadata: {
        scope: 'business_action',
        action: params.action,
        actorUserId: params.actorUserId,
        ...(params.metadata ?? {}),
      },
    })

  if (!error) return { acquired: true, key: params.key }
  if (error.code === '23505') return { acquired: false, key: params.key, reason: 'duplicate' }
  throw error
}

/** Longer than any build of a message. A run that has said nothing since then is gone. */
const BUILD_LEASE_MS = 10 * 60_000

type KeyRow = { id: string; status: string; last_seen_at: string | null; metadata: Record<string, unknown> | null }

/**
 * Lets one new run continue an action whose key exists but whose effect never
 * came about. The key stays. The run that took it first keeps it while it is
 * working; after a reported failure, or when it has been silent longer than any
 * build takes, exactly one other run gets it (compare and swap on the row).
 */
export async function resumeBusinessActionIdempotencyKey(params: { companyId: string; key: string; actorUserId: string }): Promise<boolean> {
  const read = await tenantSelect(params.companyId, 'ediel_dedupe_keys', 'id,status,last_seen_at,metadata')
    .eq('dedupe_key', params.key).maybeSingle()
  if (read.error) throw read.error
  const row = read.data as unknown as KeyRow | null
  if (!row?.last_seen_at) return false
  const silentFor = Date.now() - Date.parse(row.last_seen_at)
  if (row.status === 'active' && !(silentFor >= BUILD_LEASE_MS)) return false
  const taken = await tenantUpdate(params.companyId, 'ediel_dedupe_keys', {
    status: 'active', last_seen_at: new Date().toISOString(),
    metadata: { ...(row.metadata ?? {}), resumedBy: params.actorUserId, resumedCount: Number(row.metadata?.resumedCount ?? 0) + 1 },
  }).eq('id', row.id).eq('status', row.status).eq('last_seen_at', row.last_seen_at).select('id')
  if (taken.error) throw taken.error
  return Array.isArray(taken.data) && taken.data.length === 1
}

/** The run that held the key failed: the next run may continue at once. */
export async function markBusinessActionIdempotencyKeyFailed(params: { companyId: string; key: string }): Promise<void> {
  const { error } = await tenantUpdate(params.companyId, 'ediel_dedupe_keys', { status: 'failed', last_seen_at: new Date().toISOString() })
    .eq('dedupe_key', params.key).eq('status', 'active')
  if (error) throw error
}
