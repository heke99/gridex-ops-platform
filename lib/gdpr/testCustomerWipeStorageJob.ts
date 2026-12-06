import 'server-only'

import { supabaseService } from '@/lib/supabase/service'
import { removeErasureStorageObjects, type ErasureStorageObject, type ErasureStorageResult } from '@/lib/gdpr/erasure'

// Removes the storage objects queued by migration 20261207700000_wipe_flagged_test_customers.
// Reuses the erasure flow's storage removal; the database confirms each outcome only after
// verifying that the object is gone (gridex_confirm_customer_test_wipe_storage_v1), counts the
// attempt (max 5) and deletes the queue row once an object is confirmed gone. No audit row is
// written (owner decision 2026-12-06: nothing about the wipe is recorded) and no object content
// is read.

type WipeStorageRpc = {
  rpc(name: 'gridex_claim_customer_test_wipe_storage_v1', args: { p_limit: number }): PromiseLike<{ data: unknown; error: { message?: string } | null }>
  rpc(name: 'gridex_confirm_customer_test_wipe_storage_v1', args: { p_results: ErasureStorageResult[] }): PromiseLike<{ data: unknown; error: { message?: string } | null }>
}

export type TestCustomerWipeStorageDeps = {
  rpc: WipeStorageRpc['rpc']
  remove: (objects: ErasureStorageObject[]) => Promise<ErasureStorageResult[]>
}

const defaultDeps = (): TestCustomerWipeStorageDeps => {
  const client = supabaseService as unknown as WipeStorageRpc
  return { rpc: client.rpc.bind(client) as WipeStorageRpc['rpc'], remove: removeErasureStorageObjects }
}

export type TestCustomerWipeStorageSummary = { claimed: number; confirmed: Record<string, number> | null }

export async function runTestCustomerWipeStorageJob(
  options: { limit?: number } = {},
  deps: TestCustomerWipeStorageDeps = defaultDeps(),
): Promise<TestCustomerWipeStorageSummary> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 100), 1), 500)
  const claimed = await deps.rpc('gridex_claim_customer_test_wipe_storage_v1', { p_limit: limit })
  if (claimed.error) throw new Error(`test_customer_wipe_storage_claim_failed:${claimed.error.message ?? 'unknown'}`)
  const objects = (Array.isArray(claimed.data) ? claimed.data : []) as ErasureStorageObject[]
  if (objects.length === 0) return { claimed: 0, confirmed: null }
  const results = await deps.remove(objects)
  const confirmed = await deps.rpc('gridex_confirm_customer_test_wipe_storage_v1', { p_results: results })
  if (confirmed.error) throw new Error(`test_customer_wipe_storage_confirm_failed:${confirmed.error.message ?? 'unknown'}`)
  return { claimed: objects.length, confirmed: confirmed.data as Record<string, number> }
}
