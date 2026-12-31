// Paket 1a. Run the website transaction and the actual onboarding core together.
// Only the offer, numbering, contract and website/portal projections are stand-ins.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

type Row = Record<string, unknown>
const a = randomUUID(),
  b = randomUUID(),
  customer = randomUUID(),
  other = randomUUID()
const db = new PGlite()
const migration = 'supabase/migrations/20270120679281_website_quote_match_review.sql'
const read = (file: string) => readFileSync(file, 'utf8')
const query = async (sql: string, args: unknown[] = []) => (await db.query<Row>(sql, args)).rows

beforeAll(async () => {
  const schema = read('supabase/schema.sql')
  const extract = (pattern: RegExp) => {
    const found = schema.match(pattern)
    assert.ok(found, String(pattern))
    return found[0]
  }
  const fn = (name: string) =>
    extract(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n(\$[^\n]*?\$);`, 's'))
  await db.exec(`
    CREATE SCHEMA extensions;
    CREATE FUNCTION extensions.gen_random_bytes(n int) RETURNS bytea LANGUAGE sql AS
      $$ SELECT substring(decode(md5(random()::text), 'hex') from 1 for n) $$;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role'::text $$;
    CREATE FUNCTION public.gridex_next_contract_number(uuid, text) RETURNS text LANGUAGE sql AS $$ SELECT 'T-1'::text $$;
    CREATE TABLE customer_contracts (id uuid DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, contract_number text);
    CREATE TABLE website_contract_quotes (id uuid DEFAULT gen_random_uuid(), company_id uuid, quote_reference text,
      quote_hash text, quote_hash_version text DEFAULT 'v2_full_quote', status text DEFAULT 'active',
      offer_reference text, contract_product_id uuid, contract_product_version_id uuid,
      contract_publication_version_id uuid, legal_bundle_version_id uuid, price_plan_id uuid, price_plan_version_id uuid,
      price_book_id uuid, energy_direction text, consumed_at timestamptz, consumed_application_id uuid, updated_at timestamptz);
    CREATE TABLE canonical_public_contract_offers_v (id uuid, company_id uuid, canonical_offer_reference text,
      contract_product_id uuid, contract_product_version_id uuid, contract_publication_version_id uuid,
      legal_bundle_version_id uuid, publication_status text DEFAULT 'published', lifecycle_status text DEFAULT 'published',
      is_public boolean DEFAULT true, website_enabled boolean DEFAULT true, website_cta_enabled boolean DEFAULT true,
      valid_from date, valid_to date);
    CREATE TABLE website_customer_applications (id uuid, company_id uuid, status text DEFAULT 'processing',
      customer_id uuid, customer_site_id uuid, metering_point_id uuid, contract_id uuid, contract_number text,
      quote_reference text, public_contract_offer_id uuid, contract_product_id uuid, contract_product_version_id uuid,
      contract_publication_version_id uuid, price_plan_id uuid, price_plan_version_id uuid, price_book_id uuid,
      legal_bundle_version_id uuid, energy_direction text, updated_at timestamptz);
    CREATE TABLE portal_writes (customer_id uuid);
    CREATE FUNCTION observe_link() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO portal_writes VALUES (NEW.customer_id); RETURN NEW; END $$;
    CREATE TRIGGER observe_link AFTER UPDATE OF customer_id ON website_customer_applications
      FOR EACH ROW WHEN (NEW.customer_id IS NOT NULL) EXECUTE FUNCTION observe_link();
  `)
  for (const name of [
    'gridex_new_external_tenant_reference',
    'gridex_new_public_resource_reference',
    'gridex_normalize_swedish_identity',
    'gridex_swedish_legal_identity_v1',
    'gridex_customer_legal_identity_key_v1',
    'gridex_normalize_org_number',
    'gridex_normalize_personal_number',
    'gridex_normalize_email',
    'gridex_normalize_phone',
    'gridex_normalize_facility_id',
    'gridex_normalize_metering_point_id',
    'gridex_update_jsonb_row',
    'gridex_insert_jsonb_row',
    'gridex_normalize_audit_context_v1',
  ])
    await db.exec(fn(name))
  for (const name of [
    'companies',
    'customer_onboarding_operations',
    'customer_match_review_cases',
    'customers',
    'customer_sites',
    'metering_points',
    'customer_onboarding_applications',
    'domain_events',
    'event_outbox',
    'audit_logs',
  ]) {
    await db.exec(extract(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's')))
  }
  await db.exec(extract(/CREATE UNIQUE INDEX event_outbox_unique_named_destination_idx .*?;/))
  await db.exec(extract(/CREATE TRIGGER audit_logs_normalize_context_v1 .*?;/))
  await db.exec(`ALTER TABLE customer_match_review_cases ADD UNIQUE (onboarding_operation_id);
    ALTER TABLE customers ALTER COLUMN customer_number SET DEFAULT gen_random_uuid()::text;`)
  for (const name of [
    'gridex_onboard_customer_graph_core',
    'gridex_onboard_customer_graph_quote_commit_v2',
    'canonical_onboard_customer_graph',
  ])
    await db.exec(fn(name))
  // A fresh schema capture already includes the repair. Always install
  // the real pre-repair adapter from its defining migration for this test.
  const source = read('supabase/migrations/20260730220000_canonical_price_option_publication_api_completion.sql')
  const adapter = source.match(/create or replace function public\.gridex_onboard_customer_graph\([\s\S]*?\n\$\$;/)
  assert.ok(adapter)
  await db.exec(adapter[0])
  await query("INSERT INTO companies(id,name) VALUES ($1,'A'),($2,'B')", [a, b])
  await query(
    `INSERT INTO customers(id,company_id,status,customer_type,full_name,personal_number,customer_number)
    VALUES ($1,$2,'active','private','A','REDACTED_NUMBER','T1'),($3,$4,'active','private','B','REDACTED_NUMBER','T2')`,
    [customer, a, other, b],
  )
  await db.exec(extract(/CREATE UNIQUE INDEX ux_customers_company_personal_number .*?;/))
  await db.exec(extract(/CREATE UNIQUE INDEX ux_customers_company_org_number .*?;/))
  await db.exec(extract(/CREATE UNIQUE INDEX customers_company_legal_identity_uidx .*?;/))
  await db.exec(extract(/CREATE TRIGGER customers_legal_identity_key_tg .*?;/))
  await db.exec('UPDATE customers SET personal_number=personal_number')
  await db.exec(read(migration))
}, 30000)

afterAll(async () => {
  await db.close()
})

async function reservation(number: string) {
  const id = randomUUID(),
    offer = randomUUID()
  const chain = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  await query('INSERT INTO website_customer_applications(id,company_id) VALUES ($1,$2)', [id, a])
  await query(
    `INSERT INTO canonical_public_contract_offers_v(id,company_id,canonical_offer_reference,contract_product_id,
    contract_product_version_id,contract_publication_version_id,legal_bundle_version_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [offer, a, id, ...chain],
  )
  await query(
    `INSERT INTO website_contract_quotes(company_id,quote_reference,quote_hash,offer_reference,contract_product_id,
    contract_product_version_id,contract_publication_version_id,legal_bundle_version_id,energy_direction)
    VALUES ($1,$2,'hash',$2,$3,$4,$5,$6,'consumption')`,
    [a, id, ...chain],
  )
  return {
    company_id: a,
    channel: 'website',
    idempotency_key: 'website:' + id,
    matching_policy: 'link_unique',
    update_existing: true,
    customer: {
      customer_type: 'private',
      personal_number: number,
      full_name: 'Ny',
      status: 'active',
      email: 'test@example.invalid',
    },
    application: { source_record_type: 'website_customer_application', source_record_id: id },
    quote: { application_id: id, quote_reference: id, offer_reference: id, quote_hash: 'hash' },
    contract: {
      offer_reference: id,
      public_contract_offer_id: offer,
      contract_product_id: chain[0],
      contract_product_version_id: chain[1],
      contract_publication_version_id: chain[2],
      legal_bundle_version_id: chain[3],
      energy_direction: 'consumption',
    },
  }
}
const run = async (cmd: Row) =>
  (await query('SELECT canonical_onboard_customer_graph($1::jsonb) result', [JSON.stringify(cmd)]))[0]
    .result as Row

it.each(['link_unique', 'link_selected', 'create_only'])(
  'keeps the case and stops before any customer link for %s',
  async (policy) => {
    const cmd = await reservation('REDACTED_NUMBER')
    const input = {
      ...cmd,
      matching_policy: policy,
      existing_customer_id: policy === 'link_selected' ? customer : null,
    }
    const before = await query('SELECT * FROM customers WHERE id=$1', [customer])
    const result = await run(input)
    expect(result).toMatchObject({ ok: false, code: 'ambiguous_customer_match' })
    expect(await run(input)).toEqual(result)
    expect(await query('SELECT * FROM customers WHERE id=$1', [customer])).toEqual(before)
    expect(
      await query(
        'SELECT company_id,status,candidate_customer_ids FROM customer_match_review_cases WHERE onboarding_operation_id=$1',
        [result.operation_id],
      ),
    ).toEqual([{ company_id: a, status: 'open', candidate_customer_ids: [customer] }])
    expect(
      await query('SELECT status FROM website_contract_quotes WHERE quote_reference=$1', [
        cmd.quote.quote_reference,
      ]),
    ).toEqual([{ status: 'active' }])
    expect(
      await query('SELECT customer_id,contract_id FROM website_customer_applications WHERE id=$1', [
        cmd.quote.application_id,
      ]),
    ).toEqual([{ customer_id: null, contract_id: null }])
    expect(await query('SELECT * FROM portal_writes WHERE customer_id=$1', [customer])).toEqual([])
    expect(await query('SELECT * FROM customer_contracts WHERE customer_id=$1', [customer])).toEqual([])
  },
)

it('creates a new customer in A even when only B has the same number and replays one quote', async () => {
  const cmd = await reservation('REDACTED_NUMBER')
  const before = await query('SELECT * FROM customers WHERE id=$1', [other])
  const result = await run(cmd)
  expect(result).toMatchObject({
    ok: true,
    created_new_customer: true,
    quote_status: 'consumed',
    quote_existing: false,
  })
  expect(result.customer_id).not.toBe(other)
  expect(await run(cmd)).toMatchObject({ customer_id: result.customer_id, quote_existing: true })
  expect(await query('SELECT * FROM customers WHERE id=$1', [other])).toEqual(before)
  expect(
    await query('SELECT company_id FROM customer_contracts WHERE customer_id=$1', [result.customer_id]),
  ).toEqual([{ company_id: a }])
  expect(await query('SELECT * FROM portal_writes WHERE customer_id=$1', [result.customer_id])).toHaveLength(1)
})

it('preserves quote integrity and tenant checks before review', async () => {
  const cmd = await reservation('REDACTED_NUMBER')
  await expect(run({ ...cmd, company_id: b })).rejects.toThrow('website_quote_not_found_for_tenant')
  await expect(run({ ...cmd, quote: { ...cmd.quote, quote_hash: 'bad' } })).rejects.toThrow(
    'website_quote_integrity_mismatch',
  )
  await expect(run({ ...cmd, existing_customer_id: other })).rejects.toThrow(
    'selected_customer_not_found_for_tenant',
  )
  expect(
    await query('SELECT id FROM customer_onboarding_operations WHERE idempotency_key=$1', [cmd.idempotency_key]),
  ).toEqual([])
})

it('returns the same rejection for foreign and unknown quote references without using the local offer', async () => {
  const cmd = await reservation('REDACTED_NUMBER')
  const foreign = randomUUID()
  await query(
    `INSERT INTO website_contract_quotes(company_id,quote_reference,quote_hash,offer_reference,energy_direction)
     VALUES ($1,$2,'hash',$2,'consumption')`,
    [b, foreign],
  )
  for (const reference of [foreign, randomUUID()]) {
    const attempt = { ...cmd, quote: { ...cmd.quote, quote_reference: reference } }
    await expect(run(attempt)).rejects.toMatchObject({ code: 'P0002', message: 'website_quote_not_found_for_tenant' })
  }
  expect(await query('SELECT id FROM customer_onboarding_operations WHERE idempotency_key=$1', [cmd.idempotency_key])).toEqual([])
  expect(await query('SELECT status FROM website_contract_quotes WHERE quote_reference IN ($1,$2)', [cmd.quote.quote_reference, foreign]))
    .toEqual([{ status: 'active' }, { status: 'active' }])
  expect(await run(cmd)).toMatchObject({ ok: false, code: 'ambiguous_customer_match' })
})

it('rejects a receipt bound to a different application', async () => {
  const cmd = await reservation('REDACTED_NUMBER')
  await expect(run({ ...cmd, idempotency_key: 'website:' + randomUUID() })).rejects.toThrow(
    'website_application_reservation_invalid',
  )
})

it('never runs a resolved staff link again as a public write', async () => {
  const cmd = await reservation('REDACTED_NUMBER')
  const review = await run(cmd)
  expect(review.ok).toBe(false)
  await query(
    `UPDATE customer_match_review_cases SET status='resolved',resolution_type='link_customer',resolved_customer_id=$1
    WHERE onboarding_operation_id=$2`,
    [customer, review.operation_id],
  )
  await expect(run(cmd)).rejects.toThrow('website_existing_customer_link_forbidden')
  expect(
    await query('SELECT customer_id FROM website_customer_applications WHERE id=$1', [cmd.quote.application_id]),
  ).toEqual([{ customer_id: null }])
})

it('returns no candidate identities, even when two customers match', async () => {
  await query(
    `INSERT INTO customers(company_id,status,customer_type,full_name,org_number,customer_number)
    VALUES ($1,'active','business','Company','5560360793','T4')`,
    [a],
  )
  const cmd = await reservation('REDACTED_NUMBER')
  const result = await run({ ...cmd, customer: { ...cmd.customer, org_number: '5560360793' } })
  expect(result).toMatchObject({ ok: false, code: 'ambiguous_customer_match', candidate_customer_ids: [] })
  expect(
    await query(
      'SELECT cardinality(candidate_customer_ids) AS n FROM customer_match_review_cases WHERE onboarding_operation_id=$1',
      [result.operation_id],
    ),
  ).toEqual([{ n: 2 }])
})

it('rejects a non-canonical website channel before it can skip the quote checks', async () => {
  const cmd = await reservation('REDACTED_NUMBER')
  await expect(run({ ...cmd, channel: ' Website ' })).rejects.toThrow('unsupported_onboarding_channel')
})

it.each([true, false])('keeps a legacy ten-digit customer in review, selected=%s', async (selected) => {
  const cmd = await reservation('REDACTED_NUMBER')
  const legacy = randomUUID()
  await query(
    `INSERT INTO customers(id,company_id,status,customer_type,full_name,personal_number,customer_number)
    VALUES ($1,$2,'active','private','Legacy','REDACTED_NUMBER',$3)`,
    [legacy, a, legacy],
  )
  try {
    const result = await run({ ...cmd, existing_customer_id: selected ? legacy : null })
    expect(result).toMatchObject({ ok: false, code: 'ambiguous_customer_match' })
    expect(
      await query(
        'SELECT candidate_customer_ids FROM customer_match_review_cases WHERE onboarding_operation_id=$1',
        [result.operation_id],
      ),
    ).toEqual([{ candidate_customer_ids: [legacy] }])
    expect(await query('SELECT personal_number FROM customers WHERE id=$1', [legacy])).toEqual([
      { personal_number: 'REDACTED_NUMBER' },
    ])
  } finally {
    await query('DELETE FROM customers WHERE id=$1', [legacy])
  }
})

it('preserves the source used by the existing audit check', async () => {
  const rows = await query(`SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') AS sha
    FROM pg_proc WHERE oid='public.gridex_onboard_customer_graph_quote_commit_v2(jsonb)'::regprocedure`)
  expect(rows).toEqual([{ sha: '14eefb36d7a955d34761612ee8aa6fef0b7f771ffbc287673eddc9a45ef24fd1' }])
})
