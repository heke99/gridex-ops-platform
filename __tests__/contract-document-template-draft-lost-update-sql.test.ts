// Avtalsmallar: lost update in gridex_contract_document_template_save_draft_v1. Runs the real
// forward migrations 20261231730000, 20261231780000 and 20261231781000 in PostgreSQL (PGlite).
// Proves: a save without an expected draft id cannot overwrite a different existing draft; the
// identical text stays idempotent; the expected-id path still edits; another company's draft is
// unaffected. Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { extractContractTemplateKeys } from '@/lib/contract-documents/format'
import { type ContractDocumentCustomerKind, type ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { COMPANY_A, COMPANY_B, starterSource } from './helpers/contractDocumentFixtures'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const BASE_MIGRATION = read('supabase/migrations/20261231730000_contract_document_templates.sql')
const PORTFOLJPRIS_MIGRATION = read('supabase/migrations/20261231780000_contract_document_templates_portfoljpris.sql')
const LOST_UPDATE_MIGRATION = read('supabase/migrations/20261231781000_contract_document_template_draft_lost_update.sql')
const tables = ['companies', 'company_memberships', 'audit_logs']

const uid = (n: number) => `e7810000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = COMPANY_A.id, B = COMPANY_B.id
const OWNER_A = uid(1), MEMBER_A = uid(2), OWNER_B = uid(3), MEMBER_B = uid(4), ADMIN_A = uid(5)

type Draft = { source: string; product: ContractDocumentProductKey; kind: ContractDocumentCustomerKind }
const draft = (product: ContractDocumentProductKey, kind: ContractDocumentCustomerKind): Draft => ({ source: starterSource(product, kind), product, kind })
const PORTFOLJ_PRIVATE = draft('portfoljpris', 'private')
const PORTFOLJ_BUSINESS = draft('portfoljpris', 'business')

async function bootstrap(migrations: string[]): Promise<PGlite> {
  const db = new PGlite()
  await db.exec(`create schema auth;
    create role anon; create role authenticated; create role service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    create function auth.role() returns text language sql stable as $$select current_setting('test.role', true)$$;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid', true), '')::uuid$$;
    create function public.gridex_is_current_session_allowed() returns boolean language sql stable as $$select auth.uid() is not null$$;
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$select false$$;`)
  for (const name of tables) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
      return column
    })
    await db.exec(`create table public.${name} (${columns.join(', ')})`)
  }
  await db.exec(`alter table public.audit_logs alter column entity_type set not null, alter column entity_id set not null,
      alter column action set not null, alter column actor_type set not null, alter column request_id set not null,
      alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null;`)
  await db.exec(schema.match(/CREATE FUNCTION public\.gridex_can_read_company\(p_company_id uuid\)[\s\S]*?\n\$\$;/)![0])
  for (const migration of migrations) await db.exec(migration)
  await db.query(`insert into public.companies(id, name, status) values ($1, $2, 'active'), ($3, $4, 'active')`,
    [A, COMPANY_A.namn, B, COMPANY_B.namn])
  await db.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, disabled_at, removed_at, suspended_at)
    values ($1, $3, 'owner', 'active', true, null, null, null),
           ($1, $4, 'member', 'active', true, null, null, null),
           ($1, $7, 'admin', 'active', true, null, null, null),
           ($2, $5, 'owner', 'active', true, null, null, null),
           ($2, $6, 'viewer', 'active', true, null, null, null)`, [A, B, OWNER_A, MEMBER_A, OWNER_B, MEMBER_B, ADMIN_A])
  await db.query(`select set_config('test.role', 'service_role', false)`)
  return db
}

function client(getDb: () => PGlite) {
  const q = async <T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> => (await getDb().query<T>(sql, params)).rows
  const one = async <T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T> => {
    const rows = await q<T>(sql, params)
    expect(rows).toHaveLength(1)
    return rows[0]
  }
  const rpc = async (name: string, args: unknown[]): Promise<Row> => {
    const placeholders = args.map((_, index) => `$${index + 1}`).join(', ')
    return (await one<{ result: Row }>(`select public.${name}(${placeholders}) as result`, args)).result
  }
  const saveDraft = (d: Draft, options: { company?: string; actor?: string; expected?: string | null } = {}) => {
    const keys = extractContractTemplateKeys(d.source)
    return rpc('gridex_contract_document_template_save_draft_v1', [options.company ?? A, options.actor ?? OWNER_A, d.product, d.kind,
      'Avtalsmall', d.source, keys.fieldKeys, keys.checkboxKeys, options.expected ?? null])
  }
  const publish = (versionId: unknown, hash: string, options: { company?: string; actor?: string } = {}) =>
    rpc('gridex_contract_document_template_publish_v1', [options.company ?? A, options.actor ?? OWNER_A, versionId, hash])
  const getPublished = (company: string, product: string, kind: string) =>
    rpc('gridex_contract_document_template_get_published_v1', [company, product, kind])
  const asUser = async <T>(userId: string | null, work: () => Promise<T>): Promise<T> => {
    await getDb().query(`select set_config('test.uid', $1, false)`, [userId ?? ''])
    await getDb().exec('set role authenticated')
    try {
      return await work()
    } finally {
      await getDb().exec('reset role')
      await getDb().query(`select set_config('test.uid', '', false)`)
    }
  }
  return { q, one, rpc, saveDraft, publish, getPublished, asUser }
}

let db: PGlite
const c = client(() => db)
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}

beforeEach(async () => {
  db = await bootstrap([BASE_MIGRATION, PORTFOLJPRIS_MIGRATION, LOST_UPDATE_MIGRATION])
})
afterAll(async () => { await db?.close() })

describe('save_draft without an expected draft id', () => {
  it('refuses to overwrite a different existing draft and keeps the stored text', async () => {
    const first = await c.saveDraft(PORTFOLJ_PRIVATE)
    const edited: Draft = { ...PORTFOLJ_PRIVATE, source: `${PORTFOLJ_PRIVATE.source}\n\nTillägg.` }
    expect(await failure(c.saveDraft(edited))).toBe('contract_document_template_draft_conflict')
    const stored = await c.one<{ source_text: string }>('select source_text from public.contract_document_template_versions where id = $1', [first.version_id])
    expect(stored.source_text).toBe(PORTFOLJ_PRIVATE.source)
  })

  it('stays idempotent for identical text and still edits with the expected id', async () => {
    const first = await c.saveDraft(PORTFOLJ_PRIVATE)
    const again = await c.saveDraft(PORTFOLJ_PRIVATE)
    expect(again.version_id).toBe(first.version_id)
    expect(again.unchanged).toBe(true)
    const edited: Draft = { ...PORTFOLJ_PRIVATE, source: `${PORTFOLJ_PRIVATE.source}\n\nTillägg.` }
    const saved = await c.saveDraft(edited, { expected: first.version_id as string })
    expect(saved.version_id).toBe(first.version_id)
    expect(saved.unchanged).toBe(false)
  })

  it('does not block another company or another template kind', async () => {
    await c.saveDraft(PORTFOLJ_PRIVATE)
    const business = await c.saveDraft(PORTFOLJ_BUSINESS)
    expect(business.status).toBe('draft')
    const other = await c.saveDraft(PORTFOLJ_PRIVATE, { company: B, actor: OWNER_B })
    expect(other.status).toBe('draft')
  })
})
