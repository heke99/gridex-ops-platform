// Behaviour tests for supabase/migrations/20261208100000_public_contract_offer_vat_fraction.sql against the
// complete GEN export (every table, constraint, trigger and function). The migration text runs verbatim.
// Owner-approved fix: legacy gridex_upsert_public_contract_offer stored vat_rate in percent (25) while the
// rest of the system stores a 0..1 fraction (0.25).
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = readFileSync('supabase/migrations/20261208100000_public_contract_offer_vat_fraction.sql', 'utf8')
// supabase/schema.sql is the GEN capture *after* this migration, so the pre-migration shape is restored
// from the actual predecessor: the upsert function exactly as 20260716010000 defined it, and no CHECK.
const PREDECESSOR = (() => {
  const source = readFileSync('supabase/migrations/20260716010000_contract_billing_end_to_end_completion.sql', 'utf8')
  const start = source.search(/create or replace function public\.gridex_upsert_public_contract_offer\(/i)
  if (start < 0) throw new Error('predecessor upsert definition missing')
  const end = source.indexOf('$$;', source.indexOf('$$', start) + 2)
  if (end < 0) throw new Error('predecessor upsert definition unterminated')
  const statement = source.slice(start, end + 3)
  return statement
})()
const FN = 'public.gridex_upsert_public_contract_offer(uuid,uuid,text,jsonb,jsonb,uuid)'

const COMPANY = 'aa130000-0000-4000-8000-000000000001'
const ACTOR = 'aa130000-0000-4000-8000-0000000000a1'
const SOURCE = 'aa130000-0000-4000-8000-0000000000c1'
const DRAFT = 'aa130000-0000-4000-8000-0000000000d1'
const LEGACY_DRAFT_PERCENT = 'aa130000-0000-4000-8000-0000000000e1'
const LEGACY_PUBLISHED_PERCENT = 'aa130000-0000-4000-8000-0000000000e2'
const LEGACY_FRACTION = 'aa130000-0000-4000-8000-0000000000e3'
const LEGACY_ZERO = 'aa130000-0000-4000-8000-0000000000e4'

let uuidCounter = 0
const uuid = () => `00000000-0000-4000-8000-${(++uuidCounter).toString().padStart(12, '0')}`

async function seed(db: PGlite, table: string, values: Record<string, unknown>) {
  const [schema, name] = table.split('.')
  const cols = new Map((await db.query<{ attname: string; type: string; required: boolean }>(`
    select a.attname, format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = '' as required
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped`, [schema, name])).rows
    .map((row) => [row.attname, row]))
  const row: Record<string, unknown> = {}
  for (const [col, meta] of cols) {
    if (!meta.required) continue
    const t = meta.type
    row[col] = t.endsWith('[]') ? '{}' : t === 'uuid' ? uuid() : /^(integer|bigint|smallint|numeric)/.test(t) ? 0
      : t === 'boolean' ? false : t.startsWith('timestamp') ? '2026-11-01T00:00:00Z' : t === 'date' ? '2026-11-01'
        : t === 'jsonb' ? {} : 'fixture'
  }
  Object.assign(row, values)
  const names = Object.keys(row)
  for (const n of names) if (!cols.has(n)) throw new Error(`${table}.${n} missing`)
  await db.query(`insert into ${table} (${names.map((n) => `"${n}"`).join(', ')}) values (${names
    .map((n, i) => `$${i + 1}::${cols.get(n)!.type}`).join(', ')})`,
  names.map((n) => (row[n] !== null && typeof row[n] === 'object' ? JSON.stringify(row[n]) : row[n])))
}

const offer = (id: string, vat: number, status: string, extra: Record<string, unknown> = {}) => ({
  id, company_id: COMPANY, source_contract_offer_id: SOURCE, offer_code: `code-${id.slice(-2)}`, public_name: `Offer ${id.slice(-2)}`,
  contract_type: 'spot', customer_type: 'private', energy_direction: 'consumption', vat_rate: vat, publication_status: status,
  version_series_id: uuid(), version_number: 1, ...extra,
})

const payload = (vat: unknown) => ({
  public_name: 'VAT fixture', contract_type: 'spot', customer_type: 'private', billing_model: 'monthly',
  publication_status: 'draft', public_price_text: 'fixture', website_cta_enabled: false, ...(vat === undefined ? {} : { vat_rate: vat }),
})

async function functionSecurity(db: PGlite) {
  return (await db.query(`select p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) as owner, p.proacl::text as acl,
      has_function_privilege('anon', p.oid, 'execute') as anon,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
      has_function_privilege('service_role', p.oid, 'execute') as service_role
    from pg_proc p where p.oid = '${FN}'::regprocedure`)).rows[0]
}

describe('20261208100000 public contract offer VAT fraction', () => {
  let db: PGlite
  let before: unknown
  let legacyStored: unknown

  async function upsert(vat: unknown) {
    const result = await db.query<{ r: { offer: { vat_rate: number } } }>(
      `select public.gridex_upsert_public_contract_offer($1, $2, 'vat-fixture', $3::jsonb, '{}'::jsonb, $4) as r`,
      [COMPANY, DRAFT, JSON.stringify(payload(vat)), ACTOR])
    return Number(result.rows[0].r.offer.vat_rate)
  }
  async function stored(id: string) {
    return Number((await db.query<{ v: string }>(`select vat_rate::text as v from public.public_contract_offers where id = $1`, [id])).rows[0].v)
  }

  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    await db.exec(`alter table public.public_contract_offers drop constraint public_contract_offers_vat_rate_fraction_check`)
    await db.exec(PREDECESSOR)
    // Pricing and canonical sync are separate commands outside this fix; stub them so the upsert's own
    // vat_rate handling is exercised in isolation (same signatures as the canonical export).
    await db.exec(`
      create or replace function public.gridex_create_or_version_contract_pricing(p_company_id uuid, p_plan_name text,
        p_contract_type text, p_pricing_model text, p_customer_type text, p_snapshot jsonb, p_valid_from date default null,
        p_valid_to date default null, p_publish boolean default false, p_actor_user_id uuid default null)
      returns jsonb language sql as $$ select '{}'::jsonb $$;
      create or replace function public.gridex_sync_public_offer_to_canonical(p_offer_id uuid)
      returns uuid language sql as $$ select null::uuid $$;`)
    // Production retention catalog row for domain_events (publication revision events write there).
    await db.exec(`insert into gridex_ediel_retention.record_class_catalog values ('portal_domain_event_history', 'domain_events',
      'ediel.retention.portal_history', 'redact_portal_domain_event_personal', '{"actor_user_id": null, "payload": {}}')`)
    await db.exec(`set session_replication_role = replica`)
    await seed(db, 'public.companies', { id: COMPANY, name: 'vat fixture' })
    await db.query(`insert into auth.users (id) values ($1)`, [ACTOR])
    await seed(db, 'public.contract_offers', { id: SOURCE, company_id: COMPANY, name: 'source', slug: 'source', vat_rate: 0.25 })
    await seed(db, 'public.public_contract_offers', offer(DRAFT, 0.25, 'draft'))
    await seed(db, 'public.public_contract_offers', offer(LEGACY_DRAFT_PERCENT, 25, 'draft'))
    await seed(db, 'public.public_contract_offers', offer(LEGACY_PUBLISHED_PERCENT, 25, 'published'))
    await seed(db, 'public.public_contract_offers', offer(LEGACY_FRACTION, 0.25, 'draft'))
    await seed(db, 'public.public_contract_offers', offer(LEGACY_ZERO, 0, 'draft'))
    await db.exec(`set session_replication_role = origin`)

    // The defect before the fix: percent input (and the default) is stored as 25.
    legacyStored = { explicit: await upsert(25), defaulted: await upsert(undefined) }

    before = await functionSecurity(db)
    await db.exec(MIGRATION)
  }, 600_000)

  it('reproduces the legacy percent write before the migration', () => {
    expect(legacyStored).toEqual({ explicit: 25, defaulted: 25 })
  })

  it('stores percent input (1 < x <= 100, decimal comma, default) as a fraction', async () => {
    expect(await upsert(25)).toBe(0.25)
    expect(await stored(DRAFT)).toBe(0.25)
    expect(await upsert('12,5')).toBe(0.125)
    expect(await upsert(100)).toBe(1)
    expect(await upsert(undefined)).toBe(0.25)
    expect(await upsert('')).toBe(0.25)
  })

  it('stores fraction input (0..1) unchanged', async () => {
    expect(await upsert(0.25)).toBe(0.25)
    expect(await upsert('0.06')).toBe(0.06)
    expect(await upsert(0)).toBe(0)
    expect(await upsert(1)).toBe(1)
    expect(await stored(DRAFT)).toBe(1)
  })

  it('rejects VAT outside 0..100 with invalid_vat_rate', async () => {
    for (const vat of [-1, 100.5, 250]) {
      await db.exec('begin')
      await expect(upsert(vat)).rejects.toThrow(/invalid_vat_rate/)
      await db.exec('rollback')
    }
  })

  it('backfills legacy percent rows, including published ones, and leaves fractions untouched', async () => {
    expect(await stored(LEGACY_DRAFT_PERCENT)).toBe(0.25)
    expect(await stored(LEGACY_PUBLISHED_PERCENT)).toBe(0.25)
    expect(await stored(LEGACY_FRACTION)).toBe(0.25)
    expect(await stored(LEGACY_ZERO)).toBe(0)
    const status = (await db.query<{ publication_status: string }>(
      `select publication_status from public.public_contract_offers where id = $1`, [LEGACY_PUBLISHED_PERCENT])).rows[0]
    expect(status.publication_status).toBe('published')
    // The published-offer write bypass was transaction-local only.
    await db.exec('begin')
    await expect(db.query(`update public.public_contract_offers set vat_rate = 0.12 where id = $1`, [LEGACY_PUBLISHED_PERCENT]))
      .rejects.toThrow(/published_offer_is_immutable_create_new_version/)
    await db.exec('rollback')
  })

  it('adds a validated CHECK that rejects a direct percent insert', async () => {
    const check = (await db.query<{ convalidated: boolean; def: string }>(`select convalidated, pg_get_constraintdef(oid) as def
      from pg_constraint where conrelid = 'public.public_contract_offers'::regclass
        and conname = 'public_contract_offers_vat_rate_fraction_check'`)).rows
    expect(check).toHaveLength(1)
    expect(check[0].convalidated).toBe(true)
    expect(check[0].def).toMatch(/vat_rate >= \(0\)::numeric.*vat_rate <= \(1\)::numeric/)
    await db.exec('begin')
    await db.exec(`set local session_replication_role = replica`)
    await expect(seed(db, 'public.public_contract_offers', offer(uuid(), 25, 'draft')))
      .rejects.toThrow(/public_contract_offers_vat_rate_fraction_check/)
    await db.exec('rollback')
  })

  it('keeps SECURITY DEFINER, search_path, owner and grants unchanged', async () => {
    const after = await functionSecurity(db)
    expect(after).toEqual(before)
    expect(after).toMatchObject({ prosecdef: true, proconfig: ['search_path=public, pg_temp'],
      anon: false, authenticated: false, service_role: true })
  })

  it('is idempotent for the backfill when re-run', async () => {
    await db.exec('begin')
    const backfill = /DO \$public_offer_vat_backfill\$[\s\S]*?\$public_offer_vat_backfill\$;/.exec(MIGRATION)
    expect(backfill).not.toBeNull()
    await db.exec(backfill![0])
    expect(await stored(LEGACY_PUBLISHED_PERCENT)).toBe(0.25)
    expect(await stored(LEGACY_ZERO)).toBe(0)
    await db.exec('rollback')
  })
})
