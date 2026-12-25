// Koderna som kontrollerna av en rad i sändkön kan ge när raden hämtas, lästa ur databasens egna funktioner.
import type { PGlite } from '@electric-sql/pglite'

const ROOTS = ['public.gridex_validate_ediel_outbox_tenant_and_snapshot', 'gridex_ediel_header_negative_birth.retired_outbox_v1', 'gridex_ediel_local_wait.outbox_fence_v1',
  'gridex_regulated_supply.follow_reception_answer_v1', 'gridex_ediel_transport.reconciliation_worker_uncertain_v1', 'public.gridex_ediel_smtp_throttle_outbox_fence_v1',
  'gridex_ediel_transport.transient_refusal_outbox_fence_v1', 'gridex_unattributed_intake.refuse_erased_answer_queue_v1', 'public.gridex_ediel_restriction_case_tg_v1']

export async function reachableOutboxErrors(db: PGlite): Promise<string[]> {
  const bodies = new Map<string, string[]>()
  for (const { name, body } of (await db.query<{ name: string; body: string }>(`select n.nspname||'.'||p.proname as name, p.prosrc as body from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname not in ('pg_catalog','information_schema','extensions')`)).rows) bodies.set(name, [...bodies.get(name) ?? [], body.replace(/--[^\n]*/g, '')])
  const codes = new Set<string>(), seen = new Set<string>(), queue = [...ROOTS]
  for (let name = queue.pop(); name; name = queue.pop()) {
    if (seen.has(name)) continue
    seen.add(name)
    for (const body of bodies.get(name) ?? []) {
      for (const call of body.matchAll(/\b([a-z_0-9]+\.[a-z_0-9]+)\s*\(/g)) if (bodies.has(call[1])) queue.push(call[1])
      for (const [raise] of body.matchAll(/\braise\s+(?!warning|notice|log|info|debug)[^;]+;/gi)) for (const text of raise.matchAll(/'([a-z][a-z0-9]*_[a-z0-9_]+)(?::[^']*)?'/g)) codes.add(text[1])
    }
  }
  if (ROOTS.some(root => !bodies.has(root))) throw Error('Kontrollens funktion saknas')
  return [...codes].sort()
}
