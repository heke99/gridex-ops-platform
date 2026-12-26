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
// proves the 420000 replacement before replaying the later 20270120190002–4 migrations.
const pendingHold = fs.readFileSync(path.join(root, 'supabase/migrations/20261213420000_ediel_dgi_e66_assignment_pending_hold.sql'), 'utf8')
const PRE_PENDING_HOLD_CAPTURE = 'bf2ad0b88'
const sqlConstant = (name: string) => {
  const literal = new RegExp(`${name} CONSTANT text := '((?:[^']|'')*)';`).exec(pendingHold)?.[1]
  if (literal === undefined) throw new Error(`missing ${name}`)
  return literal.replaceAll("''", "'")
}

/** Läsningen av uppdragen före 25.21. Migreringen nekar om texten inte är exakt den som fanns då. */
function grantSetBeforeSharing(): string {
  const schema = fs.readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8')
  const start = schema.indexOf('CREATE FUNCTION gridex_ediel_ack_replay.current_service_grant_set_v2(')
  return schema.slice(start, schema.indexOf('\n$$;', start) + 4)
    .replace('DECLARE candidate uuid; sharing jsonb;', 'DECLARE candidate uuid;')
    .replace(/ -- r4456 25\.21:[^\n]*\n IF cardinality\(candidates\)=0 THEN\n  sharing:=[\s\S]*?END IF;\n END IF;\n/, '')
}

describe('G2-DGI-HOLD i databasen', () => {
  it('ändrar bara grenen utan kvalificerande uppdrag', () => {
    const preCapture = execFileSync('git', ['show', `${PRE_PENDING_HOLD_CAPTURE}:supabase/schema.sql`], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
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

  it('fångsten följer exakt 20261213420000 och de senare periodändringarna', async () => {
    const preCapture = execFileSync('git', ['show', `${PRE_PENDING_HOLD_CAPTURE}:supabase/schema.sql`], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const before = functionBody('gridex_ediel_services.periodic_reason_projection_v1', preCapture)
    const oldBranch = sqlConstant('old_branch'), newBranch = sqlConstant('new_branch')
    // The pinned prosrc of 20261213420000 is exactly this pre-capture body.
    expect(createHash('sha256').update(before).digest('hex')).toBe(sqlConstant('body_sha256'))
    expect(before.split(oldBranch)).toHaveLength(2)
    const db = new PGlite()
    try {
      await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
        CREATE SCHEMA gridex_ediel_services;
        CREATE TABLE public.ediel_messages (id uuid);
        CREATE TABLE public.ediel_service_assignments (id uuid);
        CREATE TABLE public.ediel_data_access_grants (id uuid);
        CREATE TABLE public.metering_permission_sites (id uuid);`)
      const body = async () => (await db.query<{ prosrc: string }>(
        "SELECT prosrc FROM pg_proc WHERE oid='gridex_ediel_services.periodic_reason_projection_v1(uuid,text,uuid)'::regprocedure"
      )).rows[0].prosrc
      await db.exec(migration)
      expect(await body()).toBe(before)
      await db.exec(pendingHold)
      expect(await body()).toBe(before.replace(oldBranch, newBranch))
      for (const file of ['20270120190002_late_periodic_reason', '20270120190003_renewed_periodic_reason', '20270120190004_periodic_customer_change'])
        await db.exec(fs.readFileSync(path.join(root, 'supabase/migrations', file + '.sql'), 'utf8'))
      // 25.21 ändrar samma funktion en gång till och samtidigt läsningen av uppdragen, som därför läggs in i sin form före.
      const sharing = fs.readFileSync(path.join(root, 'supabase/migrations/20270120659201_sharing_metering_values.sql'), 'utf8')
      await db.exec(`SET check_function_bodies = off; CREATE SCHEMA gridex_ediel_ack_replay; ${grantSetBeforeSharing()}`)
      await db.exec(/DO \$sharing\$[\s\S]*?\$sharing\$;/.exec(sharing)![0])
      // 25.12d prövar varje serie för sig. Migreringen kräver exakt funktionen ovan och fångas därefter ordagrant.
      const series = fs.readFileSync(path.join(root, 'supabase/migrations/20270120672001_e66_service_company_series.sql'), 'utf8')
      const required = /'gridex_ediel_services\.periodic_reason_projection_v1','([0-9a-f]{32})'/.exec(series)![1]
      expect(createHash('md5').update(await body()).digest('hex')).toBe(required)
      const captured = functionBody('gridex_ediel_services.periodic_reason_projection_v1')
      expect([await body(), functionBody('gridex_ediel_services.periodic_reason_projection_v1', series)]).toContain(captured)
    } finally { await db.close() }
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
