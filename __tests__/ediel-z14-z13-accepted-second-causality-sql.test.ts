// EDIEL Z14/Z13: acceptansens observedAt jämförs med källans IMAP-sekund (uppföljning #1361, 20261212000100).
// Behaviour of supabase/migrations/20261213410000_ediel_z14_z13_accepted_second_causality.sql on the complete
// GEN export with check_function_bodies = on.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = readFileSync('supabase/migrations/20261213410000_ediel_z14_z13_accepted_second_causality.sql', 'utf8')
const SIGNATURE = 'gridex_received_sources.received_z14_reporting_source_basis_v1(uuid,uuid)'
const OLD = "OR (accepted->>'observedAt')::timestamptz>s.source_received_at"
const NEW = "OR pg_catalog.date_trunc('second',(accepted->>'observedAt')::timestamptz)>s.source_received_at"

type ProcRow = { src: string; attributes: Record<string, unknown> }
async function proc(db: PGlite): Promise<ProcRow> {
  return (await db.query<ProcRow>(`select p.prosrc src, to_jsonb(p) - 'prosrc' || jsonb_build_object('acl', p.proacl::text) attributes
    from pg_catalog.pg_proc p where p.oid = to_regprocedure($1)`, [SIGNATURE])).rows[0]
}

// Evaluates the causal predicate fragment taken from the function body for the given instants.
async function refuses(db: PGlite, body: string, predicate: string, observedAt: string, receivedAt: string) {
  expect(body).toContain(predicate)
  const expression = predicate.replace(/^OR /, '').replace(/s\.source_received_at/g, '$2::timestamptz')
    .replace(/accepted->>'observedAt'/g, "($1::jsonb)->>'observedAt'")
  return (await db.query<{ refused: boolean }>(`select (${expression}) refused`,
    [JSON.stringify({ observedAt }), receivedAt])).rows[0].refused
}

describe('Z14 accepted-original second causality migration', () => {
  let db: PGlite
  let before: ProcRow
  beforeAll(async () => {
    // State before 20261213410000: the GEN capture on main 60997ce35.
    db = await createFullCanonicalDatabase('60997ce35')
    before = await proc(db)
    await db.exec(`set check_function_bodies = on`)
    await db.exec(MIGRATION)
  }, 240_000)

  it('rewrites exactly the accepted observedAt comparison and keeps ACL, security and config', async () => {
    const after = await proc(db)
    expect(before.src.split(OLD)).toHaveLength(2)
    expect(after.src).toBe(before.src.replace(OLD, NEW))
    expect(after.attributes).toEqual(before.attributes)
    expect(after.attributes.prosecdef).toBe(true)
    const grants = (await db.query<{ anon: boolean; auth: boolean }>(`select
      has_function_privilege('anon', $1, 'EXECUTE') anon, has_function_privilege('authenticated', $1, 'EXECUTE') auth`, [SIGNATURE])).rows[0]
    expect(grants).toEqual({ anon: false, auth: false })
  })

  it('orders an acceptance and a receipt within the same second correctly', async () => {
    const after = await proc(db)
    const observed = '2026-12-10T10:00:00.734Z'
    // The receipt in the same IMAP second follows the acceptance; one second earlier precedes it.
    expect(await refuses(db, after.src, NEW, observed, '2026-12-10T10:00:00Z')).toBe(false)
    expect(await refuses(db, after.src, NEW, observed, '2026-12-10T09:59:59Z')).toBe(true)
    expect(await refuses(db, after.src, NEW, observed, '2026-12-10T10:00:01Z')).toBe(false)
    // The previous body refused the same-second receipt.
    expect(await refuses(db, before.src, OLD, observed, '2026-12-10T10:00:00Z')).toBe(true)
  })

  it('refuses to run on a changed body', async () => {
    await expect(db.exec(MIGRATION)).rejects.toThrow(/ediel_z14_accepted_second_causality_prerequisite_changed/)
  })
})
