// Follow-up to 20261224550000 (same bug class as 20261224540000): the first day
// of a contract's price receipt (contract_price_snapshots.valid_from) and of a
// one-off contract's offer was current_date, the UTC date in a Supabase
// session, so between 00:00 and 01:00/02:00 Stockholm time it was the day
// before the Stockholm day; the signed-agreement import compared an existing
// receipt with that UTC date and refused a receipt valid from the Stockholm
// day. customer_contracts.starts_at/ends_at are date columns, so their ::date
// casts are no-ops and stay.
// Runs the production bodies (supabase/schema.sql; the signing core from
// 20261224530000) of gridex_prepare_manual_contract_binding,
// gridex_create_internal_customer_contract_v1,
// gridex_edit_unsigned_customer_contract_v1,
// gridex_prepare_signature_before_record_retention_v1 and
// gridex_finalize_admin_imported_signed_agreement_v1 in PGlite with the
// session in UTC and the database clock pinned to each instant (PGlite reads
// Date.now), then applies the forward migration 20261224551000. Offer
// storage, publication, permission, legal and event commands are finite
// ports; a probe on the price receipt insert reports the first days and stops
// the transaction. Two companies. Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

type Row = Record<string, unknown>
const root = process.cwd()
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8')
const schema = read('supabase/schema.sql')
const MIGRATION = read('supabase/migrations/20261224551000_contract_first_day_stockholm_day.sql')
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

// 00:30 Stockholm (before the fix: the UTC date is the day before), and 23:59:59 Stockholm the day before (control).
const firstHour: Array<[string, string]> = [
  ['a winter night', '2026-12-18T23:30:00Z'],
  ['the night summer time starts (00:30 CET)', '2026-03-28T23:30:00Z'],
  ['the first summer-time night (00:30 CEST)', '2026-03-29T22:30:00Z'],
  ['the night summer time ends (00:30 CEST)', '2026-10-24T22:30:00Z'],
  ['the first winter-time night (00:30 CET)', '2026-10-25T23:30:00Z'],
]
const utcDay = (instant: string) => instant.slice(0, 10)
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

let db: PGlite
let catalogOfferId = ''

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

/** Runs with the database clock (now(), clock_timestamp(), current_date) at the given instant. */
async function at<T>(instant: string, run: () => Promise<T>): Promise<T> {
  const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(instant))
  try {
    return await run()
  } finally {
    spy.mockRestore()
  }
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}
/** The first days the probe reported: the receipt and the newest one-off offer (or none). */
async function probed(instant: string, run: () => Promise<unknown>): Promise<{ receipt: string; offer: string }> {
  await db.exec("set test.probe = 'on'")
  try {
    const message = await failure(at(instant, run))
    const found = message.match(/^probe receipt=(\S+) offer=(\S+)$/)
    expect(found, message).not.toBeNull()
    return { receipt: found![1], offer: found![2] }
  } finally {
    await db.exec("set test.probe = 'off'")
  }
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
    -- Probe: report the receipt's first day and the one-off offer of this transaction, then stop.
    create function test_probe_receipt() returns trigger language plpgsql as $$
      begin
        if current_setting('test.probe', true) = 'on' then
          raise exception 'probe receipt=% offer=%', coalesce(new.valid_from::text, 'null'), coalesce((
            select o.valid_from::text from test_offers t join public.contract_offers o on o.id = t.offer_id
            where t.txid = txid_current() order by t.n desc limit 1), 'none');
        end if;
        return new;
      end $$;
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
  catalogOfferId = await catalogOffer(A, 1)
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

/** Staff create a one-off offer for a contract that should start on the given day. */
async function oneOffOffer(company: string, instant: string, validFrom: string): Promise<string> {
  const result = await at(instant, () => db.query<{ binding: Row }>(`select public.gridex_prepare_manual_contract_binding($1, $2::jsonb, $3::jsonb, $4) as binding`,
    [company, JSON.stringify({ name: 'Kundspecifikt', contract_type: 'variable_monthly', valid_from: validFrom }), JSON.stringify({ price_area: 'SE3' }), ACTOR]))
  const offer = result.rows[0].binding.contract_offer_id as string
  return (await db.query<{ day: string }>('select valid_from::text as day from public.contract_offers where id = $1', [offer])).rows[0].day
}

async function catalogOffer(company: string, n: number) {
  const offer = id('5', n), version = id('6', n), plan = id('7', n), option = id('8', n)
  await db.query(`insert into public.contract_offers(id, company_id, name, lifecycle_status, status, is_active, contract_type, energy_direction,
      contract_product_id, contract_product_version_id, price_plan_id, price_plan_version_id)
    values ($1, $2, 'Synthetic spot', 'published', 'active', true, 'variable_monthly', 'consumption', $3, $3, $4, $4)
    on conflict (id) do nothing`, [offer, company, version, plan])
  await db.query(`insert into public.contract_product_versions(id, contract_product_id, status, pricing_model) values ($1, $1, 'approved', 'spot')
    on conflict (id) do nothing`, [version])
  await db.query(`insert into public.contract_price_options(id, company_id, contract_product_version_id, price_plan_version_id, option_reference, status,
      binding_months, notice_months, auto_renew_enabled) values ($1, $2, $3, $4, 'OPTION-1', 'active', 0, 1, false) on conflict (id) do nothing`,
  [option, company, version, plan])
  return offer
}
function createInternal(company: string, customer: string, offer: string) {
  return db.query(`select public.gridex_create_internal_customer_contract_v1($1, $2, $3, null, null, $4::jsonb, $5::jsonb, $6)`, [company, customer, offer,
    JSON.stringify({ snapshot_schema: 'gridex_contract_pricing_v6_selection', base_price_components_snapshot: [{ source_type: 'spot', price_area: 'SE3', weight_percent: 100 }],
      price_components_snapshot: [], price_option_reference: 'OPTION-1', invoice_delivery_method: 'email', selected_component_references: [] }),
    JSON.stringify({ contract_name: 'Synthetic contract' }), ACTOR])
}

/** A draft one-off contract without a start day, still to be bound to an offer and priced. */
async function unboundContract(company: string, customer: string, n: number) {
  const contract = id('9', n)
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, status, contract_name, contract_type, energy_direction,
      source_type, price_area_used, spot_markup_ore_per_kwh, vat_rate, contract_number, customer_number, price_snapshot, updated_at)
    values ($1, $2, $3, 'pending_signature', 'Synthetic one-off', 'variable_monthly', 'consumption', 'manual_override', 'SE3', 1, 0.25,
      $4, 'K-1', '{}', now())`, [contract, company, customer, `AV-${n}`])
  return contract
}
function sendForSigning(company: string, customer: string, contract: string, instant: string) {
  const token = (n => n.repeat(64 / n.length))('ab')
  return db.query(`select public.gridex_prepare_signature_before_record_retention_v1($1, $2, $3, $4, 'kund@example.invalid', $5::timestamptz, $6, 'internal')`,
    [company, customer, contract, token, new Date(Date.parse(instant) + 86_400_000).toISOString(), ACTOR])
}
function importSignedPdf(company: string, customer: string, contract: string) {
  return db.query(`insert into public.customer_authorization_documents(company_id, customer_id, customer_contract_id, document_type, status,
      storage_bucket, file_path, file_checksum, mime_type, created_by, metadata)
    values ($1, $2, $3, 'complete_agreement', 'active', 'customer-documents', 'synthetic/signed.pdf', repeat('b', 64), 'application/pdf', $4,
      '{"source":"customer_intake","documentRole":"signed_agreement"}')`, [company, customer, contract, ACTOR])
}

// An unsigned catalog contract with its canonical receipt, as the unsigned edit expects it.
const components = [
  { component_code: 'invoice_fee', name: 'Invoice', unit: 'sek_invoice', amount: 19, calculation_type: 'per_invoice', metadata: { component_key: 'invoice_fee' }, priority: 110 },
]
const bases = [{ source_type: 'spot', label: 'Spot', weight_percent: 100, price_area: 'SE3' }]
async function editableContract(company: string, customer: string, n: number) {
  const contract = id('9', n), receipt = id('4', n), offer = id('5', 50 + n), product = id('6', 50 + n), cpv = id('3', 50 + n)
  const plan = id('7', 50 + n), ppv = id('7', 70 + n), book = id('7', 90 + n), legal = id('2', 50 + n)
  const pricing = { pricing_model: 'spot', contract_type: 'variable_monthly', energy_direction: 'consumption', vat_rate: 0.25, price_areas: ['SE3'],
    invoice_fee_sek: 19, base_components: bases, base_price_components_snapshot: bases, price_components: components, price_components_snapshot: components }
  await db.exec(`delete from public.contract_offers where id = '${offer}'; delete from public.contract_publication_versions where id = '${cpv}';
    delete from public.contract_product_versions where id = '${product}'; delete from public.price_plan_versions where id = '${ppv}';
    delete from public.legal_bundle_versions where id = '${legal}';
    insert into public.price_plan_versions(id, company_id, price_plan_id, status, locked_at) values ('${ppv}', '${company}', '${plan}', 'published', now());
    insert into public.legal_bundle_versions(id, company_id, status, locked_at, unresolved_variables) values ('${legal}', '${company}', 'published', now(), '{}');
    insert into public.contract_product_versions(id, contract_product_id, status, locked_at) values ('${product}', '${offer}', 'approved', now());
    insert into public.contract_publication_versions(id, contract_product_version_id, price_plan_id, price_plan_version_id, price_book_id, legal_bundle_version_id, status, locked_at)
      values ('${cpv}', '${product}', '${plan}', '${ppv}', '${book}', '${legal}', 'published', now());
    insert into public.contract_offers(id, company_id, contract_product_id, contract_product_version_id) values ('${offer}', '${company}', '${offer}', '${product}');`)
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, status, contract_name, contract_type, energy_direction, vat_rate,
      contract_offer_id, contract_product_id, contract_price_snapshot_id, price_plan_version_id, price_plan_id, price_book_id, contract_product_version_id,
      contract_publication_version_id, legal_bundle_version_id, invoice_fee_sek, spot_markup_ore_per_kwh, price_area_used, price_snapshot, updated_at)
    values ($1, $2, $3, 'pending_signature', 'Synthetic proposal', 'variable_monthly', 'consumption', 0.25, $4, $4, $5, $6, $7, $8, $9, $10, $11, 19, 1, 'SE3',
      '{}', '2026-01-01T00:00:00Z')`, [contract, company, customer, offer, receipt, ppv, plan, book, product, cpv, legal])
  await db.exec("set test.probe = 'off'")
  await db.query(`insert into public.contract_price_snapshots(id, company_id, customer_id, contract_id, price_plan_version_id, snapshot_json, snapshot_hash,
      price_components_snapshot, base_price_components_snapshot, snapshot_quality, valid_from)
    values ($1, $2, $3, $4, $5, $6::jsonb, public.canonical_json_sha256($6::jsonb), $7::jsonb, $8::jsonb, 'canonical', '2026-01-01')`,
  [receipt, company, customer, contract, ppv, JSON.stringify(pricing), JSON.stringify(components), JSON.stringify(bases)])
  return contract
}
function editInvoiceFee(company: string, customer: string, contract: string) {
  return db.query(`select public.gridex_edit_unsigned_customer_contract_v1($1, $2, $3, $4, $5, '2026-01-01T00:00:00Z'::timestamptz, $6::jsonb, true)`,
    [company, customer, contract, ACTOR, id('f', 1), JSON.stringify({ invoice_fee_sek: 25, override_reason: 'Synthetic fee proposal' })])
}

/** A pending contract on a locked catalog graph whose receipt is valid from the given day; no start day. */
async function importableContract(company: string, customer: string, n: number, receiptDay: string) {
  const contract = id('9', n), receipt = id('4', n), assignment = id('1', 80 + n), publication = id('1', 90 + n)
  const product = id('6', 80 + n), cpv = id('3', 80 + n), ppv = id('7', 80 + n), legal = id('2', 80 + n), plan = id('7', 85 + n), book = id('7', 95 + n)
  const selected = { snapshot_schema: 'gridex_contract_pricing_v6_selection', company_id: company, customer_id: customer, contract_id: contract,
    contract_product_version_id: product, contract_publication_version_id: cpv, price_plan_version_id: ppv, legal_bundle_version_id: legal,
    price_plan_id: plan, price_book_id: book, price_area: 'SE3', base_price_components_snapshot: bases, price_components_snapshot: components,
    base_components: bases, price_components: components }
  await db.exec(`delete from public.contract_publication_versions where id = '${cpv}'; delete from public.contract_product_versions where id = '${product}';
    delete from public.price_plan_versions where id = '${ppv}'; delete from public.legal_bundle_versions where id = '${legal}';
    delete from public.legal_bundle_version_documents where legal_bundle_version_id = '${legal}';
    delete from public.tenant_contract_assignments where id = '${assignment}'; delete from public.contract_publications where id = '${publication}';
    insert into public.tenant_contract_assignments(id, company_id) values ('${assignment}', '${company}');
    insert into public.contract_publications(id, assignment_id) values ('${publication}', '${assignment}');
    insert into public.contract_product_versions(id, status, locked_at, pricing_model) values ('${product}', 'approved', now(), 'spot');
    insert into public.price_plan_versions(id, status, locked_at) values ('${ppv}', 'published', now());
    insert into public.legal_bundle_versions(id, company_id, status, locked_at, unresolved_variables) values ('${legal}', '${company}', 'published', now(), '{}');
    insert into public.contract_publication_versions(id, contract_publication_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, status, locked_at)
      values ('${cpv}', '${publication}', '${product}', '${ppv}', '${legal}', 'published', now());
    insert into public.legal_bundle_version_documents(legal_bundle_version_id, module_key, title, content_sha256) values ('${legal}', 'supplier_terms', 'Synthetic terms', repeat('a', 64));`)
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, status, contract_name, contract_type, energy_direction,
      contract_product_version_id, contract_publication_version_id, price_plan_version_id, legal_bundle_version_id, contract_price_snapshot_id, price_plan_id, price_book_id,
      price_snapshot, commercial_snapshot, legal_snapshot)
    values ($1, $2, $3, 'pending_signature', 'Synthetic selected contract', 'variable_monthly', 'consumption', $4, $5, $6, $7, $8, $9, $10, $11::jsonb, '{"x":1}', '{"terms":"CURRENT"}')`,
  [contract, company, customer, product, cpv, ppv, legal, receipt, plan, book, JSON.stringify(selected)])
  await db.exec("set test.probe = 'off'")
  await db.query(`insert into public.contract_price_snapshots(id, company_id, customer_id, contract_id, price_plan_version_id, source, valid_from, snapshot_json, snapshot_hash,
      base_price_components_snapshot, price_components_snapshot, snapshot_quality, snapshot_schema_version, selected_component_references, price_option_reference,
      invoice_delivery_method, price_plan_id, price_book_id)
    values ($1, $2, $3, $4, $5, 'internal_customer_contract_selection', $6, $7::jsonb, encode(sha256(convert_to(($7::jsonb)::text, 'UTF8')), 'hex'), $8::jsonb, $9::jsonb,
      'canonical', 'gridex_contract_pricing_v6_selection', '{}', 'OPTION-1', 'email', $10, $11)`,
  [receipt, company, customer, contract, ppv, receiptDay, JSON.stringify(selected), JSON.stringify(bases), JSON.stringify(components), plan, book])
  return contract
}
const contractStatus = async (contract: string) => (await db.query<{ status: string }>('select status from public.customer_contracts where id = $1', [contract])).rows[0].status

// ---------------------------------------------------------------------------

describe('before 20261224551000 the first days were the UTC date', () => {
  it.each(firstHour)('%s: every command wrote the day before the Stockholm day', async (_label, instant) => {
    const yesterday = utcDay(instant)
    const today = stockholmDateForInstant(instant)
    expect(yesterday).toBe(addDays(today, -1))

    expect(await oneOffOffer(A, instant, addDays(today, 10))).toBe(yesterday)
    expect(await probed(instant, () => createInternal(A, CA, catalogOfferId))).toEqual({ receipt: yesterday, offer: 'none' })
    const unbound = await unboundContract(A, CA, 1)
    expect(await probed(instant, () => sendForSigning(A, CA, unbound, instant))).toEqual({ receipt: yesterday, offer: yesterday })
    expect(await probed(instant, () => importSignedPdf(A, CA, unbound))).toEqual({ receipt: yesterday, offer: yesterday })
    const editable = await editableContract(A, CA, 2)
    expect(await probed(instant, () => editInvoiceFee(A, CA, editable))).toEqual({ receipt: yesterday, offer: yesterday })
  })

  it('the signed-agreement import refused a receipt valid from the Stockholm day', async () => {
    const instant = '2026-03-29T22:30:00Z'
    const contract = await importableContract(A, CA, 3, stockholmDateForInstant(instant))
    expect(await failure(at(instant, () => importSignedPdf(A, CA, contract)))).toBe('admin_signed_contract_import_existing_receipt_requires_reconciliation')
    expect(await contractStatus(contract)).toBe('pending_signature')
  })
})

describe('after 20261224551000 the first days are the Stockholm day', () => {
  beforeAll(async () => {
    await db.exec(MIGRATION)
  })

  it.each(firstHour)('%s: every command writes the Stockholm day', async (_label, instant) => {
    const today = stockholmDateForInstant(instant)

    expect(await oneOffOffer(A, instant, addDays(today, 10))).toBe(today)
    expect(await oneOffOffer(A, instant, today)).toBe(today)
    expect(await probed(instant, () => createInternal(A, CA, catalogOfferId))).toEqual({ receipt: today, offer: 'none' })
    const unbound = await unboundContract(A, CA, 1)
    expect(await probed(instant, () => sendForSigning(A, CA, unbound, instant))).toEqual({ receipt: today, offer: today })
    expect(await probed(instant, () => importSignedPdf(A, CA, unbound))).toEqual({ receipt: today, offer: today })
    const editable = await editableContract(A, CA, 2)
    expect(await probed(instant, () => editInvoiceFee(A, CA, editable))).toEqual({ receipt: today, offer: today })
  })

  it.each(firstHour)('%s: one second before Stockholm midnight it is still the day before', async (_label, instant) => {
    const today = stockholmDateForInstant(instant)
    const lastSecond = new Date(Date.parse(instant) - 31 * 60_000).toISOString()
    expect(stockholmDateForInstant(lastSecond)).toBe(addDays(today, -1))

    expect(await oneOffOffer(A, lastSecond, addDays(today, 10))).toBe(addDays(today, -1))
    expect(await probed(lastSecond, () => createInternal(A, CA, catalogOfferId))).toEqual({ receipt: addDays(today, -1), offer: 'none' })
  })

  it('a chosen earlier first day of a one-off offer is kept', async () => {
    expect(await oneOffOffer(A, '2026-12-18T23:30:00Z', '2026-12-01')).toBe('2026-12-01')
  })

  it('the signed-agreement import accepts a receipt valid from the Stockholm day and signs', async () => {
    const instant = '2026-03-29T22:30:00Z'
    const contract = await importableContract(A, CA, 3, stockholmDateForInstant(instant))
    await at(instant, () => importSignedPdf(A, CA, contract))
    expect(await contractStatus(contract)).toBe('signed')
  })

  it('a receipt valid from tomorrow in Stockholm is still held', async () => {
    const instant = '2026-03-29T22:30:00Z'
    const contract = await importableContract(A, CA, 3, addDays(stockholmDateForInstant(instant), 1))
    expect(await failure(at(instant, () => importSignedPdf(A, CA, contract)))).toBe('admin_signed_contract_import_existing_receipt_requires_reconciliation')
  })

  it('company B cannot use company A\'s offer or contract, and its own contract gets its own receipt', async () => {
    const instant = '2026-10-25T23:30:00Z'
    expect(await failure(at(instant, () => createInternal(B, CB, catalogOfferId)))).toBe('internal_contract_offer_not_sellable')
    const contractA = await unboundContract(A, CA, 1)
    expect(await failure(at(instant, () => sendForSigning(B, CB, contractA, instant)))).toBe('signature_request_contract_not_found_for_tenant')
    const offerB = await catalogOffer(B, 2)
    expect(await probed(instant, () => createInternal(B, CB, offerB))).toEqual({ receipt: '2026-10-26', offer: 'none' })
    expect((await db.query<Row>('select company_id from public.customer_contracts order by company_id')).rows).toEqual([{ company_id: A }])
  })

  it('keeps SECURITY DEFINER and search_path of all five functions', async () => {
    const { rows } = await db.query<Row>(`select p.proname, p.prosecdef, p.proconfig from pg_proc p where p.proname in (
      'gridex_prepare_manual_contract_binding', 'gridex_create_internal_customer_contract_v1', 'gridex_edit_unsigned_customer_contract_v1',
      'gridex_prepare_signature_before_record_retention_v1', 'gridex_finalize_admin_imported_signed_agreement_v1') order by p.proname`)
    expect(rows).toEqual([
      { proname: 'gridex_create_internal_customer_contract_v1', prosecdef: true, proconfig: ['search_path=public, private, extensions, pg_temp'] },
      { proname: 'gridex_edit_unsigned_customer_contract_v1', prosecdef: true, proconfig: expect.any(Array) },
      { proname: 'gridex_finalize_admin_imported_signed_agreement_v1', prosecdef: true, proconfig: ['search_path=public, private, extensions, pg_catalog, pg_temp'] },
      { proname: 'gridex_prepare_manual_contract_binding', prosecdef: true, proconfig: ['search_path=public, pg_temp'] },
      { proname: 'gridex_prepare_signature_before_record_retention_v1', prosecdef: true, proconfig: ['search_path=public, private, extensions, pg_temp'] },
    ])
  })

  it('stops instead of overwriting a function that was changed elsewhere', async () => {
    expect(await failure(db.exec(MIGRATION))).toContain('contract_stockholm_day_preimage_changed:public.gridex_prepare_manual_contract_binding(')
    await db.exec('rollback')
  })
})
