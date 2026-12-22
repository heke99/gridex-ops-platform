// Owner request 2026-12-20: the portfoljpris product key (100 % portfolio contracts) in the
// contract template tables. Runs the real forward migrations 20261224730000 and
// 20261224780000 in PostgreSQL (PGlite), over table columns from supabase/schema.sql and
// the real gridex_can_read_company. Proves: before 780000 the key is refused by the CHECK
// constraint and by save_draft; after it the database accepts exactly the TypeScript registry's
// product keys; the validation hash the database recomputes equals the TypeScript one for the
// new key; one company's portfoljpris template stays invisible and unpublishable for another
// company. Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { extractContractTemplateKeys } from '@/lib/contract-documents/format'
import {
  CONTRACT_DOCUMENT_CUSTOMER_KINDS,
  CONTRACT_DOCUMENT_PRODUCT_KEYS,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from '@/lib/contract-documents/registry'
import { contractTemplateValidationSha256, sha256Hex, validateContractTemplate } from '@/lib/contract-documents/validate'
import { COMPANY_A, COMPANY_B, starterSource } from './helpers/contractDocumentFixtures'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const BASE_MIGRATION = read('supabase/migrations/20261224730000_contract_document_templates.sql')
const PORTFOLJPRIS_MIGRATION = read('supabase/migrations/20261224780000_contract_document_templates_portfoljpris.sql')
const tables = ['companies', 'company_memberships', 'audit_logs']

const uid = (n: number) => `e7800000-0000-4000-8000-${String(n).padStart(12, '0')}`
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

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}

function validationHash(d: Draft): string {
  const result = validateContractTemplate({ sourceText: d.source, productKey: d.product, customerKind: d.kind })
  expect(result.errors).toEqual([])
  return result.validationSha256!
}

describe('before 20261224780000: portfoljpris is not a database product', () => {
  let db: PGlite
  const c = client(() => db)
  beforeAll(async () => { db = await bootstrap([BASE_MIGRATION]) })
  afterAll(async () => { await db.close() })

  it('is refused by save_draft and by the CHECK constraint', async () => {
    expect(await failure(c.saveDraft(PORTFOLJ_PRIVATE))).toBe('contract_document_template_product_invalid')
    expect(await failure(c.q(`insert into public.contract_document_templates(company_id, product_key, customer_kind, title, created_by)
      values ($1, 'portfoljpris', 'private', 'T', $2)`, [A, OWNER_A]))).toMatch(/contract_document_templates_product_key_check/)
  })
})

describe('after 20261224780000', () => {
  let db: PGlite
  const c = client(() => db)
  beforeAll(async () => { db = await bootstrap([BASE_MIGRATION, PORTFOLJPRIS_MIGRATION]) })
  afterAll(async () => { await db.close() })
  beforeEach(async () => {
    await db.exec(`set session_replication_role = replica;
      delete from public.contract_document_template_versions; delete from public.contract_document_templates; delete from public.audit_logs;
      set session_replication_role = default;`)
    await db.query(`select set_config('test.role', 'service_role', false)`)
  })

  it('has one named product CHECK constraint with exactly the TypeScript registry keys', async () => {
    const constraints = await c.q<{ conname: string; definition: string }>(`select conname, pg_get_constraintdef(oid) as definition
      from pg_constraint where conrelid = 'public.contract_document_templates'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) like '%product_key%'`)
    expect(constraints.map((row) => row.conname)).toEqual(['contract_document_templates_product_key_check'])
    const keys = [...constraints[0].definition.matchAll(/'([a-z_]+)'::text/g)].map((match) => match[1]).sort()
    expect(keys).toEqual([...CONTRACT_DOCUMENT_PRODUCT_KEYS].sort())
    const validated = await c.one<{ convalidated: boolean }>(`select convalidated from pg_constraint
      where conname = 'contract_document_templates_product_key_check'`)
    expect(validated.convalidated).toBe(true)
  })

  it('accepts every registry product in save_draft and the table, and still refuses unknown products', async () => {
    for (const product of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
      for (const kind of CONTRACT_DOCUMENT_CUSTOMER_KINDS) {
        expect(await c.saveDraft(draft(product, kind))).toMatchObject({ status: 'draft', version_number: 1 })
      }
    }
    expect(await c.q(`select count(*)::int as n from public.contract_document_templates where company_id = $1`, [A]))
      .toEqual([{ n: CONTRACT_DOCUMENT_PRODUCT_KEYS.length * 2 }])
    expect(await failure(c.rpc('gridex_contract_document_template_save_draft_v1', [A, OWNER_A, 'portfolio', 'private', 'T',
      PORTFOLJ_PRIVATE.source, [], [], null]))).toBe('contract_document_template_product_invalid')
    expect(await failure(c.q(`insert into public.contract_document_templates(company_id, product_key, customer_kind, title, created_by)
      values ($1, 'forvaltat', 'private', 'T', $2)`, [B, OWNER_B]))).toMatch(/contract_document_templates_product_key_check/)
  })

  it('computes the same body, key and validation hashes as TypeScript for both portfoljpris starters', async () => {
    for (const d of [PORTFOLJ_PRIVATE, PORTFOLJ_BUSINESS]) {
      const keys = extractContractTemplateKeys(d.source)
      const row = await c.one<{ fields: string[]; checkboxes: string[]; body: string; hash: string }>(`
        select public.gridex_contract_document_template_keys_v1($1, 'field') as fields,
               public.gridex_contract_document_template_keys_v1($1, 'checkbox') as checkboxes,
               encode(sha256(convert_to($1, 'UTF8')), 'hex') as body,
               public.gridex_contract_document_template_validation_sha256_v1($2, $3, encode(sha256(convert_to($1, 'UTF8')), 'hex'),
                 public.gridex_contract_document_template_keys_v1($1, 'field'),
                 public.gridex_contract_document_template_keys_v1($1, 'checkbox')) as hash`, [d.source, d.product, d.kind])
      expect(row.fields).toEqual(keys.fieldKeys)
      expect(row.checkboxes).toEqual(keys.checkboxKeys)
      expect(row.body).toBe(sha256Hex(d.source))
      expect(row.hash).toBe(validationHash(d))
      expect(row.hash).toBe(contractTemplateValidationSha256({ productKey: 'portfoljpris', customerKind: d.kind, bodySha256: row.body,
        fieldKeys: row.fields, checkboxKeys: row.checkboxes }))
      // The product is part of the hash: the same text validated as Mixpris Förvaltat gives another hash.
      expect(row.hash).not.toBe(contractTemplateValidationSha256({ productKey: 'mixpris_forvaltat', customerKind: d.kind, bodySha256: row.body,
        fieldKeys: row.fields, checkboxKeys: row.checkboxes }))
    }
  })

  it('lets company A’s owner save and publish portfoljpris, audited, while company B sees and publishes nothing of it', async () => {
    const savedPrivate = await c.saveDraft(PORTFOLJ_PRIVATE)
    const savedBusiness = await c.saveDraft(PORTFOLJ_BUSINESS)
    // B's owner cannot publish A's version, even with the right hash.
    expect(await failure(c.publish(savedPrivate.version_id, validationHash(PORTFOLJ_PRIVATE), { company: B, actor: OWNER_B })))
      .toBe('contract_document_template_version_not_found')
    // Neither can A's admin: only the owner publishes (owner decision 1).
    expect(await failure(c.publish(savedPrivate.version_id, validationHash(PORTFOLJ_PRIVATE), { actor: ADMIN_A })))
      .toBe('contract_document_template_owner_required')
    // A hash computed for another product is refused.
    const keys = extractContractTemplateKeys(PORTFOLJ_PRIVATE.source)
    const otherProduct = contractTemplateValidationSha256({ productKey: 'mixpris_forvaltat', customerKind: 'private',
      bodySha256: sha256Hex(PORTFOLJ_PRIVATE.source), fieldKeys: keys.fieldKeys, checkboxKeys: keys.checkboxKeys })
    expect(await failure(c.publish(savedPrivate.version_id, otherProduct))).toBe('contract_document_template_validation_mismatch')

    expect(await c.publish(savedPrivate.version_id, validationHash(PORTFOLJ_PRIVATE))).toMatchObject({ status: 'published', already_published: false })
    expect(await c.publish(savedBusiness.version_id, validationHash(PORTFOLJ_BUSINESS))).toMatchObject({ status: 'published' })
    const audits = await c.q<{ company_id: string; metadata: Row }>(`select company_id, metadata from public.audit_logs
      where action = 'contract_document_template.published' order by created_at, id`)
    expect(audits.map((row) => [row.company_id, row.metadata.product_key, row.metadata.customer_kind]))
      .toEqual([[A, 'portfoljpris', 'private'], [A, 'portfoljpris', 'business']])

    expect(await c.getPublished(A, 'portfoljpris', 'private')).toMatchObject({ company_id: A, product_key: 'portfoljpris',
      version_id: savedPrivate.version_id, source_text: PORTFOLJ_PRIVATE.source, validation_sha256: validationHash(PORTFOLJ_PRIVATE) })
    expect(await c.getPublished(B, 'portfoljpris', 'private')).toBeNull()
    expect(await c.getPublished(B, 'portfoljpris', 'business')).toBeNull()
    expect(await c.getPublished(A, 'mixpris_forvaltat', 'private')).toBeNull()

    // B saves its own portfoljpris template: a separate row, and A's published version is untouched.
    const savedB = await c.saveDraft(PORTFOLJ_PRIVATE, { company: B, actor: OWNER_B })
    expect(savedB.template_id).not.toBe(savedPrivate.template_id)
    expect(await c.getPublished(B, 'portfoljpris', 'private')).toBeNull()
    expect(await c.getPublished(A, 'portfoljpris', 'private')).toMatchObject({ version_id: savedPrivate.version_id })

    const visible = (user: string) => c.asUser(user, async () => ({
      templates: (await c.q<{ company_id: string; product_key: string; customer_kind: string }>(`select company_id, product_key, customer_kind
        from public.contract_document_templates order by company_id, customer_kind`)).map((row) => `${row.company_id}:${row.product_key}.${row.customer_kind}`),
      versions: (await c.q<{ id: string }>(`select id from public.contract_document_template_versions order by id`)).map((row) => row.id).sort(),
    }))
    for (const user of [OWNER_A, MEMBER_A]) {
      expect(await visible(user)).toEqual({
        templates: [`${A}:portfoljpris.business`, `${A}:portfoljpris.private`],
        versions: [savedPrivate.version_id, savedBusiness.version_id].sort(),
      })
    }
    for (const user of [OWNER_B, MEMBER_B]) {
      expect(await visible(user)).toEqual({ templates: [`${B}:portfoljpris.private`], versions: [savedB.version_id] })
    }
  })

  it('keeps the save_draft checks: owner only, key arrays equal to the text, stale drafts refused', async () => {
    expect(await failure(c.saveDraft(PORTFOLJ_PRIVATE, { actor: MEMBER_A }))).toBe('contract_document_template_owner_required')
    expect(await failure(c.saveDraft(PORTFOLJ_PRIVATE, { company: B, actor: OWNER_A }))).toBe('contract_document_template_owner_required')
    const keys = extractContractTemplateKeys(PORTFOLJ_PRIVATE.source)
    expect(await failure(c.rpc('gridex_contract_document_template_save_draft_v1', [A, OWNER_A, 'portfoljpris', 'private', 'T',
      PORTFOLJ_PRIVATE.source, keys.fieldKeys.slice(1), keys.checkboxKeys, null]))).toBe('contract_document_template_keys_mismatch')
    const first = await c.saveDraft(PORTFOLJ_PRIVATE)
    const edited = { ...PORTFOLJ_PRIVATE, source: `${PORTFOLJ_PRIVATE.source}\nEn extra rad.` }
    expect(await c.saveDraft(edited, { expected: first.version_id as string })).toMatchObject({ version_id: first.version_id, unchanged: false })
    expect(await failure(c.saveDraft(edited, { expected: '99999999-9999-4999-8999-999999999999' })))
      .toBe('contract_document_template_draft_conflict')
    await db.query(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(c.saveDraft(PORTFOLJ_PRIVATE))).toBe('contract_document_template_service_role_required')
  })

  it('still re-checks the required content of a portfoljpris template on publish', async () => {
    const without = { ...PORTFOLJ_BUSINESS, source: PORTFOLJ_BUSINESS.source.split('\n').filter((line) => !/^\[ \] fullmakt\.byte:/.test(line)).join('\n') }
    expect(without.source).not.toBe(PORTFOLJ_BUSINESS.source)
    const saved = await c.saveDraft(without)
    const keys = extractContractTemplateKeys(without.source)
    const unvalidated = contractTemplateValidationSha256({ productKey: 'portfoljpris', customerKind: 'business', bodySha256: sha256Hex(without.source),
      fieldKeys: keys.fieldKeys, checkboxKeys: keys.checkboxKeys })
    expect(await failure(c.publish(saved.version_id, unvalidated))).toBe('contract_document_template_required_content_missing')
  })
})
