// Releasekvittot jämför migreringshuvudet mot filnamnsprefixet i
// supabase_migrations.schema_migrations, eftersom Management API sätter
// version till appliceringstiden. Testet kör den riktiga funktionen i PGlite.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'

const ORIGINAL = 'supabase/migrations/20261208800000_ediel_capability_fingerprint_gates.sql'
const FORWARD = 'supabase/migrations/20261213600000_ediel_release_receipt_migration_head_by_name.sql'
const HEAD = '20261213310000'
const SIG = 'public.ediel_record_capability_release_receipt_v1(text,text,text,text,text,jsonb)'

function slice(sql: string, start: string, end: string): string {
  const s = sql.indexOf(start)
  expect(s).toBeGreaterThanOrEqual(0)
  const e = sql.indexOf('\n', sql.indexOf(end, s)) + 1
  return sql.slice(s, e)
}

async function setup(): Promise<PGlite> {
  const db = new PGlite()
  const original = readFileSync(ORIGINAL, 'utf8')
  await db.exec(`
    SET check_function_bodies = on;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_ediel_readiness;
    CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, name text);
    CREATE TABLE public.platform_release_receipts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), release_sha text, ci_run_id text, deployment_id text,
      environment text, schema_migration_version text, status text, evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
      recorded_at timestamptz, verified_at timestamptz, capability_fingerprint text, capability_components jsonb,
      UNIQUE (environment, release_sha, schema_migration_version));
  `)
  await db.exec(slice(original, 'CREATE OR REPLACE FUNCTION gridex_ediel_readiness.capability_fingerprint_v1', 'REVOKE ALL ON FUNCTION gridex_ediel_readiness.capability_fingerprint_v1'))
  await db.exec(slice(original, 'CREATE OR REPLACE FUNCTION public.ediel_record_capability_release_receipt_v1(', 'GRANT EXECUTE ON FUNCTION public.ediel_record_capability_release_receipt_v1'))
  await db.exec('SET check_function_bodies = on;\n' + readFileSync(FORWARD, 'utf8'))
  return db
}

const sha = (v: string) => createHash('sha256').update(v).digest('hex')

async function record(db: PGlite, head: string) {
  const c = { bundleHash: 'b'.repeat(64), editionHash: 'e'.repeat(64), migrationHead: head }
  const fp = sha(`{"bundleHash":"${c.bundleHash}","editionHash":"${c.editionHash}","migrationHead":"${c.migrationHead}"}`)
  const r = await db.query<{ r: { id: string } }>(
    `SELECT public.ediel_record_capability_release_receipt_v1($1,'run-1','dep-1','production',$2,$3::jsonb) AS r`,
    ['a'.repeat(40), fp, JSON.stringify(c)],
  )
  return r.rows[0].r
}

describe('ediel_record_capability_release_receipt_v1 migreringshuvud', { timeout: 60_000 }, () => {
  it('godtar huvudet ur namnprefixet när version är appliceringstid', async () => {
    const db = await setup()
    await db.exec(`INSERT INTO supabase_migrations.schema_migrations VALUES
      ('20261211195409','20261213310000_ediel_crl_sources_ldap_cdp'),
      ('20261211195000','20261213290000_ediel_rule_edition_s8_s10_rest'),
      ('20991231235959','manual_fix_without_prefix')`)
    expect((await record(db, HEAD)).id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('avvisar fel huvud och ignorerar namn utan siffror först', async () => {
    const db = await setup()
    await db.exec(`INSERT INTO supabase_migrations.schema_migrations VALUES
      ('20261211195409','20261213290000_ediel_rule_edition_s8_s10_rest'),
      ('20261211195410','x20991231235958_not_a_prefix'),
      ('20261211195411','20991231235957')`)
    await expect(record(db, HEAD)).rejects.toThrow('ediel_release_receipt_migration_head_mismatch')
    await expect(record(db, '20991231235958')).rejects.toThrow('ediel_release_receipt_migration_head_mismatch')
    await expect(record(db, '20991231235957')).rejects.toThrow('ediel_release_receipt_migration_head_mismatch')
    expect((await record(db, '20261213290000')).id).toBeTruthy()
  })

  it('godtar version som reserv och behåller ACL, SECURITY DEFINER och search_path', async () => {
    const db = await setup()
    await db.exec(`INSERT INTO supabase_migrations.schema_migrations VALUES ('${HEAD}', NULL)`)
    expect((await record(db, HEAD)).id).toBeTruthy()
    const p = await db.query<{ d: boolean; c: string[]; a: boolean; u: boolean; s: boolean }>(
      `SELECT prosecdef d, proconfig c, has_function_privilege('anon', oid, 'EXECUTE') a,
        has_function_privilege('authenticated', oid, 'EXECUTE') u, has_function_privilege('service_role', oid, 'EXECUTE') s
       FROM pg_proc WHERE oid = '${SIG}'::regprocedure`,
    )
    expect(p.rows[0]).toEqual({ d: true, c: ['search_path=pg_catalog'], a: false, u: false, s: true })
  })

  it('vägrar ersätta en kropp som avviker från den pinnade', async () => {
    const db = await setup()
    await expect(db.exec(readFileSync(FORWARD, 'utf8'))).rejects.toThrow('ediel_release_receipt_head_prerequisite_changed')
  })
})
