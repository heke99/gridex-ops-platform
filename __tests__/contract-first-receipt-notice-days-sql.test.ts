// QB25 R9/R10 follow-up: the first price receipt of a contract without one (built when it is sent
// for signing or when a signed agreement is imported) states the notice period in the unit the
// contract stores. Runs the production bodies (supabase/schema.sql, the signing core from
// 20261224530000, the day fix of 20261224551000) in PGlite and then the forward migration
// 20261224862000. Offer storage, publication, permission, legal and event commands are finite
// ports; a probe on the receipt insert reports its snapshot and stops the transaction. Two
// companies. Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const root = process.cwd()
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8')
const schema = read('supabase/schema.sql')
const DAY_FIX = read('supabase/migrations/20261224551000_contract_first_day_stockholm_day.sql')
const MIGRATION = read('supabase/migrations/20261224862000_first_receipt_notice_days.sql')
const SIGNING_CORE = read('supabase/migrations/20261224530000_contract_signature_retry_event.sql')
/** The rebind step of 20261224461000 (H20): the permission check of every caller names the company. */
const REBIND = read('supabase/migrations/20261224461000_contract_permission_company_bound.sql').match(/do \$rebind\$[\s\S]*?end \$rebind\$;/)![0]
const NORMALIZER = read('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql')
const REVISIONS = read('supabase/migrations/20261029105939_edit_unsigned_customer_contract_atomic.sql')

const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1)
const CA = id('c', 1), CB = id('c', 2)
const ACTOR = id('e', 1)
const tables = ['companies', 'customers', 'customer_sites', 'metering_points', 'contract_offers', 'contract_price_options',
  'contract_price_option_area_prices', 'price_components', 'contract_products', 'contract_product_versions', 'contract_publications',
  'contract_publication_versions', 'tenant_contract_assignments', 'price_plans', 'price_plan_versions', 'price_books',
  'legal_bundle_versions', 'legal_bundle_version_documents', 'customer_contracts', 'contract_price_snapshots',
  'customer_contract_signature_requests', 'customer_authorization_documents', 'customer_contract_documents',
  'customer_contract_acceptances', 'customer_contract_evidence', 'customer_legal_acceptances', 'canonical_command_results',
  'customer_contract_events']


let db: PGlite

function table(name: string): string {
  const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
  const columns = ddl.split('\n').slice(1, -1).filter(line => /^    [a-z_][a-z0-9_]* /.test(line)).map(line => {
    let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
    if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
    if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
    return column.startsWith('id uuid') ? 'id uuid default gen_random_uuid() primary key' : column
  })
  return `create table public.${name}(${columns.join(',')});`
}
function schemaFunction(name: string): string {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  expect(start).toBeGreaterThanOrEqual(0)
  return schema.slice(start, schema.indexOf('\n--\n-- Name:', start))
}
function signingCore(): string {
  const start = SIGNING_CORE.indexOf('CREATE OR REPLACE FUNCTION public.gridex_prepare_signature_before_record_retention_v1(')
  const end = SIGNING_CORE.indexOf('\n$_$;', start)
  expect(start).toBeGreaterThanOrEqual(0)
  return SIGNING_CORE.slice(start, end + 5)
}

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}
/** The snapshot of the receipt the command was about to write. */
async function receiptOf(run: () => Promise<unknown>): Promise<Row> {
  const message = await failure(run())
  expect(message).toMatch(/^probe /)
  return JSON.parse(message.slice('probe '.length)) as Row
}

async function seedCompany(company: string, customer: string, n: number) {
  await db.query(`insert into public.companies(id, name, is_active, lifecycle_status, status) values ($1, $2, true, 'active', 'active')`,
    [company, `Synthetic ${n} AB`])
  await db.query(`insert into public.customers(id, company_id, customer_type, full_name, status, customer_number) values ($1, $2, 'private', $3, 'active', $4)`,
    [customer, company, `Synthetic ${n}`, `K-${n}`])
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private; create schema extensions;
    create function auth.uid() returns uuid language sql stable as $$ select '${ACTOR}'::uuid $$;
    create function auth.role() returns text language sql stable as $$ select 'service_role'::text $$;
    create function extensions.digest(bytea, text) returns bytea language sql immutable as $$ select sha256($1) $$;
    create function extensions.digest(text, text) returns bytea language sql immutable as $$ select sha256(convert_to($1, 'UTF8')) $$;
    create function public.canonical_json_sha256(jsonb) returns text language sql immutable as $$ select encode(sha256(convert_to($1::text, 'UTF8')), 'hex') $$;`)
  for (const name of tables) await db.exec(table(name))
  // 20261224620000: the notice period in days, one unit per contract.
  await db.exec('alter table public.customer_contracts add column if not exists notice_days integer')
  await db.exec(NORMALIZER.match(/create or replace function private\.gridex_normalize_fixed_area_snapshot_v1\(p_snapshot jsonb\)[\s\S]*?\$\$;/)![0])
  await db.exec('create schema gridex_unsigned_contract_revision')
  await db.exec(REVISIONS.match(/create table gridex_unsigned_contract_revision\.price_revisions \([\s\S]*?\n\);/)![0])
  await db.exec(`create schema gridex_one_off_offer_binding;
    create table gridex_one_off_offer_binding.reservations(offer_id uuid primary key, company_id uuid not null,
      created_at timestamptz not null default now(), intended_contract_id uuid, consumed_contract_id uuid, consumed_at timestamptz);
    create table gridex_one_off_offer_binding.publish_authorizations(offer_id uuid, company_id uuid, actor_user_id uuid, txid bigint);
    create table test_offers(n bigserial, offer_id uuid, payload jsonb, pricing jsonb, txid bigint default txid_current());

    -- Finite ports. Permission and records checks pass; events are recorded only.
    create function public.gridex_assert_contract_permission(uuid, text) returns void language plpgsql as $$ begin return; end $$;
    create function public.gridex_assert_contract_permission(uuid, uuid, text) returns void language plpgsql as $$ begin return; end $$;
    create function public.gridex_actor_has_company_permission(uuid, uuid, text) returns boolean language sql as $$ select true $$;
    create function public.ediel_require_contract_records_available_v1(uuid, uuid) returns void language plpgsql as $$ begin return; end $$;
    create function public.gridex_legacy_legal_type_for_module(text) returns text language sql as $$ select 'terms'::text $$;
    create function public.gridex_record_customer_contract_event_v1(uuid, uuid, uuid, text, timestamptz, text, jsonb, uuid, timestamptz, text)
      returns jsonb language sql as $$ select '{}'::jsonb $$;
    -- Offer storage: the one-off offer row keeps the first day the binding decided.
    create function public.gridex_upsert_internal_contract_offer(p_company_id uuid, p_offer_id uuid, p_payload jsonb, p_pricing jsonb, p_actor uuid)
      returns jsonb language plpgsql as $$
      declare v_id uuid := gen_random_uuid();
      begin
        insert into public.contract_offers(id, company_id, name, lifecycle_status, status, is_active, valid_from, valid_to)
        values (v_id, p_company_id, p_payload->>'name', 'draft', 'active', true,
          nullif(p_payload->>'valid_from', '')::date, nullif(p_payload->>'valid_to', '')::date);
        insert into test_offers(offer_id, payload, pricing) values (v_id, p_payload, p_pricing);
        return jsonb_build_object('offer', jsonb_build_object('id', v_id));
      end $$;
    create function public.gridex_publish_internal_contract_version(uuid, uuid, uuid) returns jsonb language sql as $$ select '{"ok":true}'::jsonb $$;
    -- Publication: one locked graph per call in the offer's company, priced by the offer's own snapshot.
    create function public.gridex_ensure_internal_contract_publication(p_company_id uuid, p_offer_id uuid, p_actor uuid)
      returns uuid language plpgsql as $$
      declare
        v_pricing jsonb := coalesce((select pricing from test_offers where offer_id = p_offer_id), '{}'::jsonb);
        v_product uuid := gen_random_uuid(); v_version uuid := gen_random_uuid(); v_plan uuid := gen_random_uuid();
        v_ppv uuid := gen_random_uuid(); v_book uuid := gen_random_uuid(); v_legal uuid := gen_random_uuid();
        v_assignment uuid := gen_random_uuid(); v_publication uuid := gen_random_uuid(); v_cpv uuid := gen_random_uuid();
      begin
        insert into public.price_plans(id, company_id) values (v_plan, p_company_id);
        insert into public.price_plan_versions(id, company_id, price_plan_id, status, locked_at, snapshot_json)
          values (v_ppv, p_company_id, v_plan, 'published', now(), v_pricing);
        insert into public.price_books(id, company_id, price_plan_version_id) values (v_book, p_company_id, v_ppv);
        insert into public.contract_product_versions(id, contract_product_id, status, locked_at, commercial_snapshot, pricing_model)
          values (v_version, v_product, 'approved', now(), v_pricing, 'spot');
        insert into public.legal_bundle_versions(id, company_id, contract_product_version_id, status, locked_at, unresolved_variables, rendered_snapshot)
          values (v_legal, p_company_id, v_version, 'published', now(), '{}', '{"terms":"synthetic"}');
        insert into public.legal_bundle_version_documents(legal_bundle_version_id, module_key, title, content_sha256, sort_order)
          values (v_legal, 'supplier_terms', 'Synthetic terms', repeat('a', 64), 0);
        insert into public.tenant_contract_assignments(id, company_id, contract_product_version_id) values (v_assignment, p_company_id, v_version);
        insert into public.contract_publications(id, assignment_id) values (v_publication, v_assignment);
        insert into public.contract_publication_versions(id, contract_publication_id, contract_product_version_id, price_plan_id,
            price_plan_version_id, price_book_id, legal_bundle_version_id, status, locked_at, offer_reference)
          values (v_cpv, v_publication, v_version, v_plan, v_ppv, v_book, v_legal, 'published', now(), 'SYNTHETIC-OFFER');
        update public.contract_offers set contract_product_id = coalesce(contract_product_id, v_product) where id = p_offer_id;
        return v_cpv;
      end $$;
    -- Probe: report the receipt snapshot of this transaction, then stop.
    create function test_probe_receipt() returns trigger language plpgsql as $$
      begin raise exception 'probe %', new.snapshot_json; end $$;
    create trigger test_probe_receipt before insert on public.contract_price_snapshots for each row execute function test_probe_receipt();`)

  await db.exec(schemaFunction('gridex_prepare_manual_contract_binding'))
  await db.exec(schemaFunction('gridex_create_internal_customer_contract_v1'))
  await db.exec(REBIND)
  await db.exec(schemaFunction('gridex_edit_unsigned_customer_contract_v1'))
  await db.exec(schemaFunction('gridex_finalize_admin_imported_signed_agreement_v1'))
  await db.exec(signingCore())
  // The import's idempotent evidence writes (as in signed-agreement-ledger-import.test.ts).
  await db.exec(`create unique index doc_dedupe on public.customer_contract_documents(customer_contract_id, document_type, document_sha256);
    create unique index acceptance_dedupe on public.customer_contract_acceptances(customer_contract_id, acceptance_sha256);
    create unique index evidence_dedupe on public.customer_contract_evidence(customer_contract_id, evidence_type, evidence_sha256);`)
  await db.exec(`create trigger actual_import after insert on public.customer_authorization_documents
    for each row execute function public.gridex_finalize_admin_imported_signed_agreement_v1();`)
  await seedCompany(A, CA, 1)
  await seedCompany(B, CB, 2)
  await db.exec(DAY_FIX)
  // Supabase sessions run in UTC.
  await db.exec("set timezone = 'UTC'")
}, 30000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`delete from public.customer_contracts; delete from public.contract_price_snapshots; delete from public.customer_authorization_documents;
    delete from public.customer_contract_signature_requests; delete from gridex_unsigned_contract_revision.price_revisions; delete from test_offers;`)
})

// ---------------------------------------------------------------------------
// Commands under test.

/** A draft one-off contract without a start day, still to be bound to an offer and priced. */
async function unboundContract(company: string, customer: string, n: number, notice: { days?: number; months?: number }) {
  const contract = id('9', n)
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, status, contract_name, contract_type, energy_direction,
      source_type, price_area_used, spot_markup_ore_per_kwh, vat_rate, contract_number, customer_number, price_snapshot, notice_days, notice_months, updated_at)
    values ($1, $2, $3, 'pending_signature', 'Synthetic one-off', 'variable_monthly', 'consumption', 'manual_override', 'SE3', 1, 0.25,
      $4, 'K-1', '{}', $5, $6, now())`, [contract, company, customer, `AV-${n}`, notice.days ?? null, notice.months ?? null])
  return contract
}
function sendForSigning(company: string, customer: string, contract: string) {
  const token = (n => n.repeat(64 / n.length))('ab')
  return db.query(`select public.gridex_prepare_signature_before_record_retention_v1($1, $2, $3, $4, 'kund@example.invalid', $5::timestamptz, $6, 'internal')`,
    [company, customer, contract, token, new Date(Date.now() + 86_400_000).toISOString(), ACTOR])
}
function importSignedPdf(company: string, customer: string, contract: string) {
  return db.query(`insert into public.customer_authorization_documents(company_id, customer_id, customer_contract_id, document_type, status,
      storage_bucket, file_path, file_checksum, mime_type, created_by, metadata)
    values ($1, $2, $3, 'complete_agreement', 'active', 'customer-documents', 'synthetic/signed.pdf', repeat('b', 64), 'application/pdf', $4,
      '{"source":"customer_intake","documentRole":"signed_agreement"}')`, [company, customer, contract, ACTOR])
}

// ---------------------------------------------------------------------------

const commands = [
  ['sent for signing', sendForSigning],
  ['signed agreement imported', importSignedPdf],
] as const

describe('before 20261224862000', () => {
  it.each(commands)('%s: a notice period in days was missing from the receipt', async (_label, command) => {
    const contract = await unboundContract(A, CA, 1, { days: 30 })
    const receipt = await receiptOf(() => command(A, CA, contract))
    expect(receipt).not.toHaveProperty('notice_days')
    expect(receipt).not.toHaveProperty('notice_months')
  })
})

describe('after 20261224862000', () => {
  const months: Record<string, Row> = {}
  beforeAll(async () => {
    for (const [label, command] of commands) {
      await db.exec('delete from public.customer_contracts')
      const contract = await unboundContract(A, CA, 1, { months: 3 })
      months[label] = await receiptOf(() => command(A, CA, contract))
    }
    await db.exec(MIGRATION)
  })

  it.each(commands)('%s: the receipt states the days, and no months', async (_label, command) => {
    const contract = await unboundContract(A, CA, 1, { days: 30 })
    const receipt = await receiptOf(() => command(A, CA, contract))
    expect(receipt).toMatchObject({ company_id: A, contract_id: contract, notice_days: 30 })
    expect(receipt).not.toHaveProperty('notice_months')
  })

  it.each(commands)('%s: zero days is kept as zero days', async (_label, command) => {
    const contract = await unboundContract(A, CA, 1, { days: 0 })
    expect(await receiptOf(() => command(A, CA, contract))).toMatchObject({ notice_days: 0 })
  })

  it.each(commands)('%s: a contract in months has the same fields as before', async (label, command) => {
    const contract = await unboundContract(A, CA, 1, { months: 3 })
    const receipt = await receiptOf(() => command(A, CA, contract))
    expect(receipt).toMatchObject({ notice_months: 3 })
    expect(receipt).not.toHaveProperty('notice_days')
    expect(Object.keys(receipt)).toEqual(Object.keys(months[label]))
  })

  it('company B cannot send company A\'s contract, and its own receipt has its own days', async () => {
    const contractA = await unboundContract(A, CA, 1, { days: 30 })
    expect(await failure(sendForSigning(B, CB, contractA))).toBe('signature_request_contract_not_found_for_tenant')
    const contractB = await unboundContract(B, CB, 2, { days: 14 })
    expect(await receiptOf(() => sendForSigning(B, CB, contractB))).toMatchObject({ company_id: B, contract_id: contractB, notice_days: 14 })
    expect(await receiptOf(() => importSignedPdf(B, CB, contractB))).toMatchObject({ company_id: B, contract_id: contractB, notice_days: 14 })
  })

  it('keeps SECURITY DEFINER and search_path, and refuses a function changed elsewhere', async () => {
    const { rows } = await db.query<Row>(`select p.prosecdef, p.proconfig from pg_proc p where p.proname in (
      'gridex_prepare_signature_before_record_retention_v1', 'gridex_finalize_admin_imported_signed_agreement_v1') order by p.proname`)
    expect(rows).toEqual([
      { prosecdef: true, proconfig: ['search_path=public, private, extensions, pg_catalog, pg_temp'] },
      { prosecdef: true, proconfig: ['search_path=public, private, extensions, pg_temp'] },
    ])
    expect(await failure(db.exec(MIGRATION))).toContain('contract_notice_receipt_preimage_changed:')
    await db.exec('rollback')
  })
})
