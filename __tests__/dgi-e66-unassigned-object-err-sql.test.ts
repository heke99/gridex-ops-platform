// ediel-defect: G2-DGI-HOLD (steg 9)
// Migreringen 20261211000600 ersätter gridex_ediel_services.periodic_reason_projection_v1
// med main-versionen där bara grenen utan kvalificerande uppdrag ändras. Testet
// bevisar att resten är ordagrant main och att funktionen kompileras i PGlite.
// Beteendet i TS-ledet bevisas i ediel-dgi-unassigned-object-err.test.ts.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { functionBody } from './helpers/canonicalPgliteSchema'

const root = path.resolve(import.meta.dirname, '..')
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261211000600_dgi_e66_unassigned_object_err.sql'), 'utf8')
// 20261213420000 (G2-DGI-PENDING) later rewrites one branch of the same function under a prosrc pin. This test
// therefore reads the function from the last capture before it (bf2ad0b88, schema 89d6e0ea) and separately
// proves that the current capture is exactly that body with the 420000 replacement.
const pendingHold = fs.readFileSync(path.join(root, 'supabase/migrations/20261213420000_ediel_dgi_e66_assignment_pending_hold.sql'), 'utf8')
const PRE_PENDING_HOLD_CAPTURE = 'bf2ad0b88'
const sqlConstant = (name: string) => {
  const literal = new RegExp(`${name} CONSTANT text := '((?:[^']|'')*)';`).exec(pendingHold)?.[1]
  if (literal === undefined) throw new Error(`missing ${name}`)
  return literal.replaceAll("''", "'")
}

describe('G2-DGI-HOLD i databasen', () => {
  it('ändrar bara grenen utan kvalificerande uppdrag', () => {
    const preCapture = execFileSync('git', ['show', `${PRE_PENDING_HOLD_CAPTURE}:supabase/schema.sql`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const main = functionBody('gridex_ediel_services.periodic_reason_projection_v1', preCapture)
    const replaced = functionBody('gridex_ediel_services.periodic_reason_projection_v1', migration)
    const oldBranch = "  IF reason IS NULL THEN RAISE EXCEPTION 'ediel_periodic_reason_current_contract_source_fact_required' USING ERRCODE='42501';END IF;"
    const start = replaced.indexOf('  IF reason IS NULL THEN\n')
    const end = replaced.indexOf('  END IF;\n  scope:=', start) + '  END IF;\n'.length
    expect(start).toBeGreaterThan(0)
    // Schemafångsten före migreringen har den gamla grenen; fångsten efter den har migreringens
    // funktion ordagrant. Inget tredje läge godtas.
    const foreMigreringen = replaced.slice(0, start) + oldBranch + '\n' + replaced.slice(end)
    expect(foreMigreringen).not.toBe(replaced)
    expect([foreMigreringen, replaced]).toContain(main)
    const branch = replaced.slice(start, end)
    expect(branch.indexOf('ediel_periodic_reason_object_not_assigned')).toBeLessThan(branch.indexOf('ediel_periodic_reason_object_period_not_assigned'))
    expect(branch).toContain("RAISE EXCEPTION 'ediel_periodic_reason_current_contract_source_fact_required'")
  })

  it('den aktuella fångsten är fångsten före 20261213420000 med exakt dess ersättning', () => {
    const preCapture = execFileSync('git', ['show', `${PRE_PENDING_HOLD_CAPTURE}:supabase/schema.sql`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const before = functionBody('gridex_ediel_services.periodic_reason_projection_v1', preCapture)
    const oldBranch = sqlConstant('old_branch'), newBranch = sqlConstant('new_branch')
    // The pinned prosrc of 20261213420000 is exactly this pre-capture body.
    expect(createHash('sha256').update(before).digest('hex')).toBe(sqlConstant('body_sha256'))
    expect(before.split(oldBranch)).toHaveLength(2)
    expect(functionBody('gridex_ediel_services.periodic_reason_projection_v1')).toBe(before.replace(oldBranch, newBranch))
  })

  it('kompileras', async () => {
    const db = new PGlite()
    try {
      await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
        CREATE SCHEMA gridex_ediel_services;
        CREATE TABLE public.ediel_messages (id uuid, company_id uuid, environment text, raw_payload text);
        CREATE TABLE public.ediel_service_assignments (id uuid, company_id uuid, environment text, provider_actor_id uuid, actor_profile_id uuid,
          status text, valid_from timestamptz, valid_to timestamptz, object_ids text[], product_ids text[], data_start timestamptz, data_end timestamptz,
          dso_actor_id uuid, customer_id uuid);`)
      await db.exec(migration)
      const rows = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'periodic_reason_projection_v1'`)).rows
      expect(rows[0].n).toBe(1)
    } finally {
      await db.close()
    }
  })
})
