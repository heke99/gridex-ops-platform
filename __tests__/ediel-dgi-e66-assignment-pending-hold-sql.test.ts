// motsägelse: M-06 (ägarbeslut 2026-12-11; ersätter E50 för väntande uppdrag i G2-DGI-HOLD, 20261211000600)
// Behaviour of supabase/migrations/20261213420000_ediel_dgi_e66_assignment_pending_hold.sql on the complete
// GEN export with check_function_bodies = on. The DB behaviour is proven natively in
// scripts/ediel-service-evidence-native.test.ts (V/VH); the TS hold in ediel-dgi-unassigned-object-err.test.ts.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = readFileSync('supabase/migrations/20261213420000_ediel_dgi_e66_assignment_pending_hold.sql', 'utf8')
const SIGNATURE = 'gridex_ediel_services.periodic_reason_projection_v1(uuid,text,uuid)'
const E50 = "    RAISE EXCEPTION 'ediel_periodic_reason_object_period_not_assigned' USING ERRCODE='42501';"

type ProcRow = { src: string; attributes: Record<string, unknown> }
async function proc(db: PGlite): Promise<ProcRow> {
  return (await db.query<ProcRow>(`select p.prosrc src, to_jsonb(p) - 'prosrc' || jsonb_build_object('acl', p.proacl::text) attributes
    from pg_catalog.pg_proc p where p.oid = to_regprocedure($1)`, [SIGNATURE])).rows[0]
}

describe('M-06: DGI-E66 for an assignment pending approval is held, not E50', () => {
  let db: PGlite
  let before: ProcRow
  beforeAll(async () => {
    // State before 20261213420000: the GEN capture on main 60997ce35.
    db = await createFullCanonicalDatabase('60997ce35')
    before = await proc(db)
    await db.exec('set check_function_bodies = on')
    await db.exec(MIGRATION)
  }, 240_000)

  it('inserts the pending-approval hold right before E50 and changes nothing else', async () => {
    const after = await proc(db)
    expect(before.src.split(E50)).toHaveLength(2)
    expect(after.src.split(E50)).toHaveLength(2)
    const [head, tail] = after.src.split(E50)
    const inserted = head.slice(before.src.split(E50)[0].length)
    expect(head.startsWith(before.src.split(E50)[0])).toBe(true)
    expect(tail).toBe(before.src.split(E50)[1])
    expect(inserted).toContain("x.status='held'")
    expect(inserted).toContain("RAISE EXCEPTION 'ediel_periodic_reason_assignment_pending_approval'")
    // The hold requires the same object, product, period and validity coverage as an active assignment.
    for (const cover of ['point=ANY(x.object_ids)', 'product=ANY(x.product_ids)', 'v_start>=x.data_start', 'v_end<=x.data_end', 'x.valid_from<=now()', 'now()<x.valid_to', 'x.company_id=c', 'x.environment=env'])
      expect(inserted).toContain(cover)
    expect(inserted).not.toMatch(/status='(revoked|ended)'/)
    expect(after.attributes).toEqual(before.attributes)
    const grants = (await db.query<{ anon: boolean; auth: boolean }>(`select
      has_function_privilege('anon', $1, 'EXECUTE') anon, has_function_privilege('authenticated', $1, 'EXECUTE') auth`, [SIGNATURE])).rows[0]
    expect(grants).toEqual({ anon: false, auth: false })
  })

  it('refuses to run on a changed body', async () => {
    await expect(db.exec(MIGRATION)).rejects.toThrow(/ediel_dgi_pending_hold_prerequisite_changed/)
  })
})
