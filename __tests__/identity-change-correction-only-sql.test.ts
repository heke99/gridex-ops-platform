import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// N17: the database refuses to move contracts to another party through the identity change flow.
const attribution = readFileSync('supabase/migrations/20261004084204_staff_customer_write_attribution.sql', 'utf8')
const start = attribution.indexOf('CREATE OR REPLACE FUNCTION public.gridex_decide_customer_identity_change_v1(')
const predecessor = attribution.slice(start, attribution.indexOf('\nREVOKE ALL ON FUNCTION', start))
const base = readFileSync('supabase/migrations/20261002120000_customer_identity_change_requests.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261222920000_identity_change_correction_only.sql', 'utf8')
const company = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const customer = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const request = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const actor = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE companies(id uuid PRIMARY KEY);
    CREATE TABLE customers(id uuid PRIMARY KEY, company_id uuid, personal_number text, org_number text, updated_at timestamptz, UNIQUE(company_id,id));
    CREATE TABLE platform_table_classification(table_name text PRIMARY KEY, kind text, rationale text, null_company_meaning text, classified_by text, classified_at timestamptz);
    CREATE TABLE audit_logs(id uuid DEFAULT gen_random_uuid(),company_id uuid,actor_user_id uuid,actor_type text,system_actor text,entity_type text,entity_id text,action text,old_values jsonb,new_values jsonb,metadata jsonb,request_id text,correlation_id text,resource_type text,resource_id text);`)
  await db.exec(base)
  await db.exec(`ALTER TABLE customer_identity_change_requests ADD COLUMN source_channel text NOT NULL DEFAULT 'ops', ADD COLUMN api_client_id uuid;`)
  await db.exec(predecessor)
  // An open takeover request from before the change.
  await db.exec(`INSERT INTO companies VALUES('${company}'); INSERT INTO customers VALUES('${customer}','${company}','19121212-1212');`)
  await insertRequest(true)
  await db.exec(forward)
}, 30_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })

function insertRequest(takeover: boolean) {
  return db.exec(`INSERT INTO customer_identity_change_requests(id,company_id,customer_id,field,previous_value,new_value,reason,requested_by,approval_required,
      recipient_email,token_hash,expires_at,status,takeover_required,takeover_snapshot,takeover_snapshot_sha256)
    VALUES('${request}','${company}','${customer}','personal_number','19121212-1212','19811218-9876','Fel nummer','${actor}',true,
      'kund@example.invalid',repeat('a',64),now()+interval '1 day','pending_customer_approval',${takeover},
      ${takeover ? `'{"contracts":[],"terms":[]}',repeat('b',64)` : 'NULL,NULL'})`)
}
async function decide(outcome: string, acceptance: unknown = null) {
  await db.exec('SAVEPOINT s')
  try {
    return (await db.query<{ r: { status: string } }>('SELECT gridex_decide_customer_identity_change_v1($1,$2,$3,$4,NULL,$5) r', [company, request, outcome, 'customer', acceptance])).rows[0].r
  } catch (error) { await db.exec('ROLLBACK TO SAVEPOINT s'); throw error }
}
const number = async () => (await db.query<{ personal_number: string }>('SELECT personal_number FROM customers')).rows[0].personal_number
const fullTakeover = { snapshot_sha256: 'b'.repeat(64), confirmations: { identity: true, contracts: true, terms: true, same_party: true } }

describe('N17 database guard', () => {
  it('refuses to apply an older takeover request even with every confirmation, but it can be declined', async () => {
    await expect(decide('applied', fullTakeover)).rejects.toMatchObject({ code: '42501', message: 'identity_change_takeover_not_allowed' })
    expect(await number()).toBe('19121212-1212')
    expect((await decide('rejected')).status).toBe('rejected')
  })

  it('refuses a new request recorded as a takeover', async () => {
    await db.exec('DELETE FROM customer_identity_change_requests')
    await expect(insertRequest(true)).rejects.toMatchObject({ message: 'identity_change_takeover_not_allowed' })
  })

  it('applies a correction only with the customer confirmation that the party is the same', async () => {
    await db.exec('DELETE FROM customer_identity_change_requests')
    await insertRequest(false)
    await expect(decide('applied')).rejects.toMatchObject({ message: 'identity_change_same_party_confirmation_required' })
    await expect(decide('applied', { confirmations: { same_party: false } })).rejects.toMatchObject({ message: 'identity_change_same_party_confirmation_required' })
    expect(await number()).toBe('19121212-1212')
    expect((await decide('applied', { confirmations: { same_party: true } })).status).toBe('applied')
    expect(await number()).toBe('19811218-9876')
    const audit = (await db.query('SELECT old_values,new_values FROM audit_logs')).rows
    expect(audit).toEqual([{ old_values: { personal_number: '••••1212' }, new_values: { personal_number: '••••9876' } }])
  })

  it('keeps the function service-role only', async () => {
    const rows = (await db.query(`SELECT has_function_privilege('anon',p.oid,'EXECUTE') a, has_function_privilege('authenticated',p.oid,'EXECUTE') u, has_function_privilege('service_role',p.oid,'EXECUTE') s, p.prosecdef d
      FROM pg_proc p WHERE proname='gridex_decide_customer_identity_change_v1'`)).rows
    expect(rows).toEqual([{ a: false, u: false, s: true, d: true }])
  })
})
