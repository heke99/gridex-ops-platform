import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Drift P6: reproduces production's exact trigger set on
// gridex_received_sources.sources (names, row/event mask, enabled mode and the
// guard function bodies, pinned to production's prosrc md5) and executes the
// real forward migration over it. Bounded SQL: the full purge RPC authority
// chain is covered by retention-purge-post-lock-authority-sql.test.ts; here
// the exact UPDATE that ediel_begin_blob_purge_v1 issues is replayed.
const migration = readFileSync('supabase/migrations/20261204090000_drop_legacy_received_sources_reject_trigger.sql', 'utf8')
const ledger = readFileSync('supabase/migrations/20260922095911_ediel_received_source_ledger.sql', 'utf8')
const content = readFileSync('supabase/migrations/20261001000700_ediel_message_content_and_mime_retention.sql', 'utf8')
const projection = readFileSync('supabase/migrations/20261001142680_ediel_retention_source_purge_generated_projection.sql', 'utf8')

const PROD_MD5 = {
  reject_mutation: 'f7e8de1214441a6e4396617536b37164',
  source_guard_v1: 'bd0d18e309ae2767ab475f6d2a14199e',
  source_insert_v1: 'a52800e155109bb5b730e4a8fe7cb69c',
}
const PROD_TRIGGERS = [
  { tgname: 'no_evidence_update_delete', tgtype: 27, tgenabled: 'O', fn: 'gridex_ediel_retention.source_guard_v1()' },
  { tgname: 'received_sources_no_truncate', tgtype: 34, tgenabled: 'O', fn: 'gridex_received_sources.reject_mutation()' },
  { tgname: 'received_sources_no_update_delete', tgtype: 27, tgenabled: 'O', fn: 'gridex_received_sources.reject_mutation()' },
  { tgname: 'retention_source_insert', tgtype: 7, tgenabled: 'O', fn: 'gridex_ediel_retention.source_insert_v1()' },
]

const companyA = '10000000-0000-4000-8000-000000000001'
const companyB = '20000000-0000-4000-8000-000000000002'
const eligible = '30000000-0000-4000-8000-000000000003'
const ineligible = '40000000-0000-4000-8000-000000000004'
const foreign = '50000000-0000-4000-8000-000000000005'
const original = 'UNB+SYNTHETIC ORIGINAL'
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const bytes = Buffer.byteLength(original, 'utf8')
const purgedAt = '2026-12-01T00:00:00.000Z'

function extract(source: string, pattern: RegExp): string {
  const match = source.match(pattern)
  if (!match) throw new Error(`missing ${pattern}`)
  return match[0]
}

function guardDefinition(): string {
  const created = extract(content, /CREATE FUNCTION gridex_ediel_retention\.source_guard_v1\(\)[\s\S]*?END\$\$;/)
  const needle = extract(projection, /needle CONSTANT text:=\$n\$([\s\S]*?)\$n\$/).replace(/^needle CONSTANT text:=\$n\$|\$n\$$/g, '')
  const replacement = extract(projection, /replacement CONSTANT text:=\$n\$([\s\S]*?)\$n\$/).replace(/^replacement CONSTANT text:=\$n\$|\$n\$$/g, '')
  expect(created.split(needle)).toHaveLength(2)
  return created.replace(needle, replacement)
}

async function productionFixture(): Promise<PGlite> {
  const db = new PGlite()
  await db.exec(`
    CREATE SCHEMA gridex_received_sources; CREATE SCHEMA gridex_ediel_retention;
    CREATE TABLE gridex_received_sources.sources(
      source_message_id uuid PRIMARY KEY, company_id uuid NOT NULL, environment text, origin text, message_code text,
      source_received_at timestamptz, captured_at timestamptz DEFAULT clock_timestamp(), raw_payload text, payload_hash text,
      received_context jsonb, scope_point text, retention_byte_length bigint, retention_purged_at timestamptz,
      CONSTRAINT received_source_hash_check CHECK((raw_payload IS NULL AND payload_hash IS NULL AND retention_purged_at IS NULL) OR (raw_payload IS NOT NULL AND payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') AND retention_purged_at IS NULL) OR (raw_payload IS NULL AND payload_hash~'^[a-f0-9]{64}$' AND retention_byte_length>0 AND retention_purged_at IS NOT NULL)));
    CREATE TABLE gridex_ediel_retention.blob_tombstones(
      retention_class text NOT NULL, target_id uuid NOT NULL, company_id uuid NOT NULL, source_hash text NOT NULL,
      byte_length bigint NOT NULL, created_at timestamptz NOT NULL, PRIMARY KEY(retention_class, target_id));
  `)
  await db.exec(extract(ledger, /CREATE FUNCTION gridex_received_sources\.reject_mutation\(\)[\s\S]*?\$\$;/))
  await db.exec(guardDefinition())
  await db.exec(extract(content, /CREATE FUNCTION gridex_ediel_retention\.source_insert_v1\(\)[\s\S]*?END\$\$;/))
  await db.exec(`
    CREATE TRIGGER no_evidence_update_delete BEFORE UPDATE OR DELETE ON gridex_received_sources.sources FOR EACH ROW EXECUTE FUNCTION gridex_ediel_retention.source_guard_v1();
    CREATE TRIGGER received_sources_no_truncate BEFORE TRUNCATE ON gridex_received_sources.sources FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.reject_mutation();
    CREATE TRIGGER received_sources_no_update_delete BEFORE UPDATE OR DELETE ON gridex_received_sources.sources FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.reject_mutation();
    CREATE TRIGGER retention_source_insert BEFORE INSERT ON gridex_received_sources.sources FOR EACH ROW EXECUTE FUNCTION gridex_ediel_retention.source_insert_v1();
  `)
  for (const [id, company] of [[eligible, companyA], [ineligible, companyA], [foreign, companyB]]) {
    await db.query(
      'INSERT INTO gridex_received_sources.sources(source_message_id,company_id,environment,origin,raw_payload,payload_hash) VALUES($1,$2,$3,$4,$5,$6)',
      [id, company, 'test', 'database_insert', original, sha(original)],
    )
  }
  return db
}

const triggers = async (db: PGlite) =>
  (await db.query<{ tgname: string; tgtype: number; tgenabled: string; fn: string }>(`SELECT tgname,tgtype::int tgtype,tgenabled::text tgenabled,tgfoid::regprocedure::text fn FROM pg_trigger
    WHERE tgrelid='gridex_received_sources.sources'::regclass AND NOT tgisinternal ORDER BY tgname`)).rows

const tombstone = (db: PGlite, target: string, company: string, overrides: { hash?: string; bytes?: number; at?: string } = {}) =>
  db.query(
    "INSERT INTO gridex_ediel_retention.blob_tombstones VALUES('received_ediel_message_content',$1,$2,$3,$4,$5)",
    [target, company, overrides.hash ?? sha(original), overrides.bytes ?? bytes, overrides.at ?? purgedAt],
  )

// The exact statement executed by public.ediel_begin_blob_purge_v1.
const purge = (db: PGlite, target: string, at = purgedAt) =>
  db.query('UPDATE gridex_received_sources.sources SET raw_payload=NULL,retention_purged_at=$2 WHERE source_message_id=$1', [target, at])

const row = async (db: PGlite, id: string) =>
  (await db.query<{ raw_payload: string | null; payload_hash: string; purged: boolean }>(
    'SELECT raw_payload,payload_hash,retention_purged_at IS NOT NULL purged FROM gridex_received_sources.sources WHERE source_message_id=$1', [id])).rows[0]

describe('drift P6: legacy received_sources_no_update_delete drop', () => {
  let db: PGlite
  beforeEach(async () => { db = await productionFixture() })
  afterEach(async () => { await db.close() })

  it('fixture reproduces production trigger set and guard bodies exactly', async () => {
    expect(await triggers(db)).toEqual(PROD_TRIGGERS)
    const md5 = (await db.query<{ proname: keyof typeof PROD_MD5; md5: string }>(
      "SELECT proname,md5(prosrc) md5 FROM pg_proc WHERE proname IN('reject_mutation','source_guard_v1','source_insert_v1')")).rows
    expect(Object.fromEntries(md5.map((r) => [r.proname, r.md5]))).toEqual(PROD_MD5)
  })

  it('before the drop the legacy trigger rejects even a fully qualified tombstoned purge', async () => {
    await tombstone(db, eligible, companyA)
    await expect(purge(db, eligible)).rejects.toThrow(/received_source_evidence_is_append_only/)
    expect((await row(db, eligible)).raw_payload).toBe(original)
  })

  it('drops only the legacy trigger and keeps retention, truncate and insert guards', async () => {
    await db.exec(migration)
    expect(await triggers(db)).toEqual(PROD_TRIGGERS.filter((t) => t.tgname !== 'received_sources_no_update_delete'))
    await db.exec(migration) // replay/staging shape: idempotent no-op
    expect(await triggers(db)).toHaveLength(3)
  })

  it('(b) the purge removes bytes only for a row with an exactly matching tombstone', async () => {
    await db.exec(migration)
    await tombstone(db, eligible, companyA)
    await tombstone(db, foreign, companyA) // tombstone attributed to the wrong tenant
    await purge(db, eligible)
    expect(await row(db, eligible)).toEqual({ raw_payload: null, payload_hash: sha(original), purged: true })

    await expect(purge(db, ineligible)).rejects.toThrow(/received_original_immutable_without_native_retention/)
    await expect(purge(db, foreign)).rejects.toThrow(/received_original_immutable_without_native_retention/)
    expect((await row(db, ineligible)).raw_payload).toBe(original)
    expect((await row(db, foreign)).raw_payload).toBe(original)
  })

  it.each([
    ['wrong hash', { hash: sha('other') }],
    ['wrong byte length', { bytes: bytes + 1 }],
    ['wrong tombstone time', { at: '2026-11-30T00:00:00.000Z' }],
  ])('(b) tombstone with %s does not admit the purge', async (_label, overrides) => {
    await db.exec(migration)
    await tombstone(db, eligible, companyA, overrides)
    await expect(purge(db, eligible)).rejects.toThrow(/received_original_immutable_without_native_retention/)
    expect((await row(db, eligible)).raw_payload).toBe(original)
  })

  it('(a)(c) original content and every other mutation stay blocked after the drop', async () => {
    await db.exec(migration)
    await tombstone(db, eligible, companyA)
    const denied = /received_original_immutable_without_native_retention/
    await expect(db.query(`UPDATE gridex_received_sources.sources SET raw_payload='FORGED',payload_hash=$2 WHERE source_message_id=$1`, [ineligible, sha('FORGED')])).rejects.toThrow(denied)
    await expect(db.query(`UPDATE gridex_received_sources.sources SET company_id=$2 WHERE source_message_id=$1`, [ineligible, companyB])).rejects.toThrow(denied)
    await expect(db.query(`UPDATE gridex_received_sources.sources SET raw_payload=NULL,retention_purged_at=$2,environment='production' WHERE source_message_id=$1`, [eligible, purgedAt])).rejects.toThrow(denied)
    await expect(db.query('DELETE FROM gridex_received_sources.sources WHERE source_message_id=$1', [ineligible])).rejects.toThrow(denied)
    await expect(db.exec('TRUNCATE gridex_received_sources.sources')).rejects.toThrow(/received_source_evidence_is_append_only/)
    await purge(db, eligible)
    await expect(db.query(`UPDATE gridex_received_sources.sources SET raw_payload=$2,retention_purged_at=NULL WHERE source_message_id=$1`, [eligible, original])).rejects.toThrow(denied)
    await expect(db.query('DELETE FROM gridex_received_sources.sources WHERE source_message_id=$1', [eligible])).rejects.toThrow(denied)
    await expect(db.query(`INSERT INTO gridex_received_sources.sources(source_message_id,company_id,retention_purged_at) VALUES(gen_random_uuid(),$1,now())`, [companyA])).rejects.toThrow(/new_tombstone_forbidden/)
    expect((await db.query<{ n: number }>('SELECT count(*)::int n FROM gridex_received_sources.sources')).rows[0].n).toBe(3)
  })

  it('aborts without dropping when the retention guard is missing or the legacy trigger has another shape', async () => {
    await db.exec('DROP TRIGGER no_evidence_update_delete ON gridex_received_sources.sources')
    await expect(db.exec(migration)).rejects.toThrow(/received_sources_retention_guard_required/)
    await db.exec('ROLLBACK')
    expect((await triggers(db)).map((t) => t.tgname)).toContain('received_sources_no_update_delete')

    const other = await productionFixture()
    try {
      await other.exec(`DROP TRIGGER received_sources_no_update_delete ON gridex_received_sources.sources;
        CREATE TRIGGER received_sources_no_update_delete BEFORE DELETE ON gridex_received_sources.sources FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.reject_mutation();`)
      await expect(other.exec(migration)).rejects.toThrow(/received_sources_legacy_trigger_unexpected_shape/)
      await other.exec('ROLLBACK')
      expect((await triggers(other)).map((t) => t.tgname)).toContain('received_sources_no_update_delete')
    } finally {
      await other.close()
    }
  })
})
