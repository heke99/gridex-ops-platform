// Owner decision 2026-12-19 ("radera alla prisplaner så vi börjar på nytt").
// Proved on embedded PostgreSQL with the canonical tables, foreign keys and DELETE-firing triggers
// from supabase/schema.sql, the canonical guard functions and the forward migrations 20261219360000
// (v1, unchanged) and 20261219400000 (v2):
// - gridex_purge_unused_company_catalog_v2 refuses a wrong confirmation, an empty reason, any usage
//   evidence (also on products, product versions and legal bundle versions, and a portfolio
//   settlement on a price version) and any row outside the company's set that points into it, and
//   then deletes nothing;
// - on success one call deletes company A's whole catalog graph: everything v1 deletes plus every
//   price plan and version, migration reviews, portfolio prices (with their history) and estimates,
//   contract products and product versions (with a superseding version), legal bundle versions and
//   documents, tenant assignments with channels and publications (also empty ones) and every pricing
//   component rule; one audit row with version 2; no authorisation is left behind; company B is
//   untouched;
// - it also runs when the optional tables (unsigned price revisions, onboarding legal snapshots) are
//   missing;
// - the amended guards still block ordinary deletes, a flag for another company and a forged flag;
// - only service_role may execute it; the three amended guard bodies equal the canonical ones plus
//   the marked purge block.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { canonicalSchema, functionDdl, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const V1 = readMigration('20261219360000_purge_unused_company_catalog.sql')
const MIGRATION = readMigration('20261219400000_purge_company_pricing_catalog_v2.sql')

const TABLES = [
  'public.companies', 'public.contract_products', 'public.contract_product_versions', 'public.tenant_contract_assignments',
  'public.tenant_contract_channels', 'public.contract_publications', 'public.legal_bundle_versions',
  'public.legal_bundle_version_documents', 'public.price_plans', 'public.price_plan_versions', 'public.price_components',
  'public.base_price_components', 'public.price_books', 'public.price_book_lines', 'public.contract_offers',
  'public.contract_offer_versions', 'public.pricing_component_rules', 'public.contract_lifecycle_backfill_issues',
  'public.public_contract_offers', 'public.contract_publication_versions', 'public.contract_price_options',
  'public.contract_price_option_area_prices', 'public.customer_contracts', 'public.customer_contract_acceptances',
  'public.website_contract_quotes', 'public.website_customer_applications', 'public.external_contract_intakes',
  'public.contract_price_snapshots', 'public.billing_underlays', 'public.billing_underlay_items', 'public.customer_invoices',
  'public.customer_invoice_lines', 'public.portfolio_monthly_prices', 'public.portfolio_monthly_price_history',
  'public.portfolio_monthly_settlements', 'public.portfolio_price_estimates', 'public.contract_pricing_migration_reviews',
  'public.customer_onboarding_legal_snapshots', 'public.audit_logs',
  'gridex_one_off_offer_binding.reservations', 'gridex_one_off_offer_binding.publish_authorizations',
  'gridex_billing_source.test_price_addendum_applications', 'gridex_unsigned_contract_revision.price_revisions',
]

// Guards amended by v2 (canonical body + one marked block).
const AMENDED = [
  'public.gridex_prevent_locked_portfolio_price_mutation', 'public.gridex_guard_portfolio_estimate_history',
  'public.gridex_capture_portfolio_monthly_price_history',
]

// Trigger functions installed verbatim from the canonical schema (the migrations replace five of them).
const TRIGGER_FUNCTIONS = [
  'public.gridex_lock_commercial_child', 'public.gridex_protect_closed_contract_delete',
  'public.gridex_reject_locked_price_child_mutation', 'public.gridex_reject_locked_row_mutation',
  'public.gridex_reject_locked_price_book_mutation', 'public.gridex_reject_locked_price_version_mutation',
  'public.gridex_protect_published_legacy_offer', 'public.gridex_contract_publication_revision_trigger',
  'public.gridex_public_catalog_dependency_revision_trigger_v1', 'public.gridex_normalize_audit_context_v1',
  'public.gridex_reject_locked_legal_document_mutation', ...AMENDED,
]

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Canonical foreign keys whose both ends are loaded. */
function foreignKeys() {
  const loaded = new Set(TABLES)
  return [...canonicalSchema.matchAll(/^ALTER TABLE ONLY (\S+)\n    ADD CONSTRAINT \S+ FOREIGN KEY \([^)]*\) REFERENCES ([^(]+)\([^;]*;$/gm)]
    .filter((match) => loaded.has(match[1]) && loaded.has(match[2]))
    // The companies stub only has id.
    .filter((match) => match[2] !== 'public.companies' || match[0].includes('REFERENCES public.companies(id)'))
    .map((match) => match[0])
}

// Every table the purge deletes from (directly or by cascade).
const PURGED = [
  'public.price_plans', 'public.price_plan_versions', 'public.price_components', 'public.base_price_components',
  'public.price_books', 'public.price_book_lines', 'public.contract_offers', 'public.contract_offer_versions',
  'public.pricing_component_rules', 'public.contract_lifecycle_backfill_issues', 'public.public_contract_offers',
  'public.contract_publication_versions', 'public.contract_price_options', 'public.contract_price_option_area_prices',
  'public.contract_pricing_migration_reviews', 'gridex_one_off_offer_binding.reservations',
  'gridex_one_off_offer_binding.publish_authorizations', 'public.contract_products', 'public.contract_product_versions',
  'public.tenant_contract_assignments', 'public.tenant_contract_channels', 'public.contract_publications',
  'public.legal_bundle_versions', 'public.legal_bundle_version_documents', 'public.portfolio_monthly_prices',
  'public.portfolio_monthly_price_history', 'public.portfolio_price_estimates',
]

/** Every canonical row or statement trigger that fires on DELETE of a purged table, plus the audit insert normaliser. */
function deleteTriggers() {
  const names = PURGED.map(escape).join('|')
  return [...canonicalSchema.matchAll(new RegExp(`^CREATE (?:CONSTRAINT )?TRIGGER (\\S+) (?:BEFORE|AFTER) [^;]*\\bDELETE\\b[^;]* ON (${names}) [^;]*EXECUTE FUNCTION ([^(]+)\\(\\);$`, 'gm'))]
    .concat([...canonicalSchema.matchAll(/^CREATE TRIGGER (audit_logs_normalize_context_v1) .* ON (public\.audit_logs) .*EXECUTE FUNCTION ([^(]+)\(\);$/gm)])
    .map((match) => {
      if (!TRIGGER_FUNCTIONS.includes(match[3])) throw new Error(`Unexpected trigger function ${match[3]}`)
      return match[0]
    })
}

const A = 'a'
const B = 'b'
const company = (p: string) => `00000000-0000-4000-8000-${p.repeat(12)}`
const id = (p: string, n: number) => `00000000-0000-4000-${p === A ? '8a00' : '8b00'}-${String(n).padStart(12, '0')}`
const ids = (p: string) => ({
  company: company(p), product: id(p, 1), productVersion: id(p, 2), assignment: id(p, 3), publication: id(p, 4),
  productVersion2: id(p, 5), assignment2: id(p, 6), emptyPublication: id(p, 7), channel: id(p, 8),
  plan: id(p, 10), version: id(p, 11), keptPlan: id(p, 12), keptVersion: id(p, 13), component: id(p, 14), baseComponent: id(p, 15),
  book: id(p, 20), line: id(p, 21), offerClosed: id(p, 30), offerArchived: id(p, 31), offerDraft: id(p, 32),
  offerVersion: id(p, 33), rule: id(p, 34), backfill: id(p, 35), looseRule: id(p, 36), cpv: id(p, 40), pco: id(p, 41),
  pcoSuccessor: id(p, 42), option: id(p, 50), area: id(p, 51), legal: id(p, 60), legalDocument: id(p, 61),
  portfolioPrice: id(p, 70), portfolioPrice2: id(p, 71), estimate: id(p, 72), review: id(p, 73), portfolio: id(p, 74),
  user: id(p, 75),
})

let db: PGlite

async function seedCatalog(p: string) {
  const k = ids(p)
  await db.exec(`
    select set_config('gridex.version_transition','on',true);
    insert into public.companies(id) values ('${k.company}');
    insert into public.contract_products(id, company_id, product_code, name, product_category)
      values ('${k.product}', '${k.company}', 'P-${p}', 'Produkt', 'electricity');
    insert into public.price_plans(id, company_id, name, plan_code) values
      ('${k.plan}', '${k.company}', 'Plan', 'plan-${p}'), ('${k.keptPlan}', '${k.company}', 'Kvar', 'kept-${p}');
    insert into public.price_plan_versions(id, company_id, price_plan_id, version_number, content_sha256, status, published_at, locked_at) values
      ('${k.version}', '${k.company}', '${k.plan}', 1, repeat('${p}1',32), 'published', now(), now()),
      ('${k.keptVersion}', '${k.company}', '${k.keptPlan}', 1, repeat('${p}2',32), 'published', now(), now());
    insert into public.price_components(id, company_id, price_plan_version_id, component_type, name, calculation_type, amount)
      values ('${k.component}', '${k.company}', '${k.version}', 'energy', 'Påslag', 'per_kwh', 1);
    insert into public.base_price_components(id, company_id, price_plan_version_id, source_type)
      values ('${k.baseComponent}', '${k.company}', '${k.keptVersion}', 'spot');
    insert into public.contract_product_versions(id, contract_product_id, version_number, customer_type, contract_type,
      energy_direction, pricing_model, content_sha256, price_plan_id, price_plan_version_id, status, locked_at)
      values ('${k.productVersion}', '${k.product}', 1, 'private', 'fixed', 'consumption', 'fixed', repeat('${p}3',32),
        '${k.keptPlan}', '${k.keptVersion}', 'approved', now());
    insert into public.contract_product_versions(id, contract_product_id, version_number, customer_type, contract_type,
      energy_direction, pricing_model, content_sha256, price_plan_id, price_plan_version_id, supersedes_contract_product_version_id)
      values ('${k.productVersion2}', '${k.product}', 2, 'private', 'fixed', 'consumption', 'fixed', repeat('${p}5',32),
        '${k.keptPlan}', '${k.keptVersion}', '${k.productVersion}');
    insert into public.legal_bundle_versions(id, company_id, contract_product_version_id, version_number, legal_mode,
      content_sha256, status, published_at, locked_at)
      values ('${k.legal}', '${k.company}', '${k.productVersion}', 1, 'ops_standard', repeat('${p}6',32), 'published', now(), now());
    insert into public.legal_bundle_version_documents(id, legal_bundle_version_id, module_key, title, rendered_body, content_sha256)
      values ('${k.legalDocument}', '${k.legal}', 'terms', 'Villkor', 'Text', repeat('${p}7',32));
    insert into public.tenant_contract_assignments(id, company_id, contract_product_version_id) values
      ('${k.assignment}', '${k.company}', '${k.productVersion}'), ('${k.assignment2}', '${k.company}', '${k.productVersion2}');
    insert into public.tenant_contract_channels(id, assignment_id, channel, status) values ('${k.channel}', '${k.assignment}', 'website', 'active');
    insert into public.contract_publications(id, assignment_id, channel, status) values
      ('${k.publication}', '${k.assignment}', 'website', 'published'), ('${k.emptyPublication}', '${k.assignment2}', 'website', 'draft');
    insert into public.contract_pricing_migration_reviews(id, company_id, price_plan_version_id, source_table, reason_code)
      values ('${k.review}', '${k.company}', '${k.keptVersion}', 'contract_product_versions', 'legacy');
    insert into public.portfolio_monthly_prices(id, company_id, price_area, billing_month, price_ex_vat_sek_per_kwh, status,
      price_plan_id, price_plan_version_id, locked_at, superseded_at)
      values ('${k.portfolioPrice}', '${k.company}', 'SE3', '2026-11', 1, 'superseded', '${k.keptPlan}', '${k.keptVersion}', now(), now());
    insert into public.portfolio_monthly_prices(id, company_id, price_area, billing_month, price_ex_vat_sek_per_kwh, status,
      price_plan_id, price_plan_version_id, locked_at, supersedes_id)
      values ('${k.portfolioPrice2}', '${k.company}', 'SE3', '2026-11', 2, 'locked', '${k.keptPlan}', '${k.keptVersion}', now(),
        '${k.portfolioPrice}');
    insert into public.portfolio_price_estimates(id, company_id, portfolio_id, price_plan_version_id, price_area_code, estimate_month,
      estimate_source, estimate_price_ore_per_kwh, reason, created_by)
      values ('${k.estimate}', '${k.company}', '${k.portfolio}', '${k.keptVersion}', 'SE3', '2026-12-01', 'manual', 80, 'Prognos', '${k.user}');
    insert into public.price_books(id, company_id, name, status, price_plan_id, price_plan_version_id, published_at, locked_at)
      values ('${k.book}', '${k.company}', 'Prisbok', 'published', '${k.plan}', '${k.version}', now(), now());
    insert into public.price_book_lines(id, price_book_id, component_key, value, unit) values ('${k.line}', '${k.book}', 'markup', 1, 'ore_per_kwh');
    insert into public.contract_offers(id, company_id, slug, offer_version, name, vat_rate, lifecycle_status, status, price_plan_id, price_plan_version_id, price_book_id,
      contract_product_id, contract_product_version_id, legal_bundle_version_id, closed_at)
      values ('${k.offerClosed}', '${k.company}', '${k.offerClosed}', 1, 'Stängt', 0.25, 'closed', 'inactive', '${k.plan}', '${k.version}', '${k.book}',
        '${k.product}', '${k.productVersion}', '${k.legal}', now());
    insert into public.contract_offers(id, company_id, slug, offer_version, name, vat_rate, lifecycle_status, status, copied_from_contract_offer_id, archived_at)
      values ('${k.offerArchived}', '${k.company}', '${k.offerArchived}', 1, 'Arkiverat', 0.25, 'archived', 'inactive', '${k.offerClosed}', now());
    insert into public.contract_offers(id, company_id, slug, offer_version, name, vat_rate, supersedes_offer_id)
      values ('${k.offerDraft}', '${k.company}', '${k.offerDraft}', 1, 'Utkast', 0.25, '${k.offerArchived}');
    insert into public.contract_offer_versions(id, company_id, contract_offer_id) values ('${k.offerVersion}', '${k.company}', '${k.offerClosed}');
    insert into public.pricing_component_rules(id, company_id, contract_offer_id, component_code, component_label, component_type) values
      ('${k.rule}', '${k.company}', '${k.offerClosed}', 'markup', 'Påslag', 'markup'),
      ('${k.looseRule}', '${k.company}', null, 'fee', 'Avgift', 'fee');
    insert into gridex_one_off_offer_binding.reservations(offer_id, company_id) values ('${k.offerArchived}', '${k.company}');
    insert into public.contract_publication_versions(id, contract_publication_id, version_number, contract_product_version_id,
      price_plan_id, price_plan_version_id, price_book_id, legal_bundle_version_id, customer_type, channel, content_sha256,
      status, published_at, locked_at, energy_direction)
      values ('${k.cpv}', '${k.publication}', 1, '${k.productVersion}', '${k.plan}', '${k.version}', '${k.book}', '${k.legal}',
        'private', 'website', repeat('${p}4',32), 'published', now(), now(), 'consumption');
    insert into public.public_contract_offers(id, company_id, public_name, energy_direction, publication_status, lifecycle_status,
      is_public, price_plan_id, price_plan_version_id, price_book_id, contract_publication_version_id, source_contract_offer_id,
      contract_product_id, contract_product_version_id, legal_bundle_version_id, published_at)
      values ('${k.pco}', '${k.company}', 'Fast', 'consumption', 'published', 'published', true, '${k.plan}', '${k.version}',
        '${k.book}', '${k.cpv}', '${k.offerClosed}', '${k.product}', '${k.productVersion}', '${k.legal}', now());
    insert into public.public_contract_offers(id, company_id, public_name, energy_direction, publication_status, lifecycle_status,
      supersedes_offer_id, published_at)
      values ('${k.pcoSuccessor}', '${k.company}', 'Fast v2', 'consumption', 'published', 'published', '${k.pco}', now());
    update public.contract_publication_versions set legacy_public_contract_offer_id='${k.pco}' where id='${k.cpv}';
    insert into public.contract_lifecycle_backfill_issues(id, company_id, contract_offer_id, public_contract_offer_id, issue_code)
      values ('${k.backfill}', '${k.company}', '${k.offerClosed}', '${k.pco}', 'legacy');
    insert into public.contract_price_options(id, company_id, contract_product_version_id, price_plan_version_id,
      contract_publication_version_id, option_reference, option_code, customer_name, contract_type, binding_months,
      notice_months, auto_renew_enabled, status)
      values ('${k.option}', '${k.company}', '${k.productVersion}', '${k.version}', '${k.cpv}', 'opt-${p}', 'opt-${p}',
        'Fast 12', 'fixed', 12, 1, false, 'active');
    insert into public.contract_price_option_area_prices(id, company_id, contract_price_option_id, price_plan_version_id,
      price_row_reference, price_area, amount, unit)
      values ('${k.area}', '${k.company}', '${k.option}', '${k.version}', 'row-${p}', 'SE3', 99, 'ore_per_kwh');
    select set_config('gridex.version_transition','',true);
  `)
}

/** Rows of the company per catalog table. */
const CATALOG: Record<string, (k: ReturnType<typeof ids>) => string> = {
  'public.price_plans': (k) => `company_id='${k.company}'`,
  'public.price_plan_versions': (k) => `company_id='${k.company}'`,
  'public.price_components': (k) => `company_id='${k.company}'`,
  'public.base_price_components': (k) => `company_id='${k.company}'`,
  'public.price_books': (k) => `company_id='${k.company}'`,
  'public.price_book_lines': (k) => `price_book_id in (select id from public.price_books where company_id='${k.company}')`,
  'public.contract_offers': (k) => `company_id='${k.company}'`,
  'public.contract_offer_versions': (k) => `company_id='${k.company}'`,
  'public.pricing_component_rules': (k) => `company_id='${k.company}'`,
  'public.contract_lifecycle_backfill_issues': (k) => `company_id='${k.company}'`,
  'public.public_contract_offers': (k) => `company_id='${k.company}'`,
  'public.contract_publication_versions': (k) => `contract_publication_id='${k.publication}'`,
  'public.contract_price_options': (k) => `company_id='${k.company}'`,
  'public.contract_price_option_area_prices': (k) => `company_id='${k.company}'`,
  'gridex_one_off_offer_binding.reservations': (k) => `company_id='${k.company}'`,
  'public.contract_products': (k) => `company_id='${k.company}'`,
  'public.contract_product_versions': (k) => `contract_product_id='${k.product}'`,
  'public.legal_bundle_versions': (k) => `company_id='${k.company}'`,
  'public.legal_bundle_version_documents': (k) => `id='${k.legalDocument}'`,
  'public.tenant_contract_assignments': (k) => `company_id='${k.company}'`,
  'public.tenant_contract_channels': (k) => `id='${k.channel}'`,
  'public.contract_publications': (k) => `id in ('${k.publication}','${k.emptyPublication}')`,
  'public.contract_pricing_migration_reviews': (k) => `company_id='${k.company}'`,
  'public.portfolio_monthly_prices': (k) => `company_id='${k.company}'`,
  'public.portfolio_monthly_price_history': (k) => `company_id='${k.company}'`,
  'public.portfolio_price_estimates': (k) => `company_id='${k.company}'`,
}

async function catalogCounts(p: string) {
  const k = ids(p)
  const counts: Record<string, number> = {}
  for (const [table, where] of Object.entries(CATALOG)) {
    counts[table] = (await db.query<{ n: number }>(`select count(*)::int as n from ${table} where ${where(k)}`)).rows[0].n
  }
  return counts
}

const FULL = {
  'public.price_plans': 2, 'public.price_plan_versions': 2, 'public.price_components': 1, 'public.base_price_components': 1,
  'public.price_books': 1, 'public.price_book_lines': 1, 'public.contract_offers': 3, 'public.contract_offer_versions': 1,
  'public.pricing_component_rules': 2, 'public.contract_lifecycle_backfill_issues': 1, 'public.public_contract_offers': 2,
  'public.contract_publication_versions': 1, 'public.contract_price_options': 1, 'public.contract_price_option_area_prices': 1,
  'gridex_one_off_offer_binding.reservations': 1, 'public.contract_products': 1, 'public.contract_product_versions': 2,
  'public.legal_bundle_versions': 1, 'public.legal_bundle_version_documents': 1, 'public.tenant_contract_assignments': 2,
  'public.tenant_contract_channels': 1, 'public.contract_publications': 2, 'public.contract_pricing_migration_reviews': 1,
  'public.portfolio_monthly_prices': 2, 'public.portfolio_monthly_price_history': 2, 'public.portfolio_price_estimates': 1,
}
const EMPTY = Object.fromEntries(Object.keys(FULL).map((t) => [t, 0]))

/** Runs one statement in a savepoint; returns the error (message and detail) or null. */
async function attempt(sql: string, params: unknown[] = []) {
  await db.exec('savepoint attempt')
  try {
    await db.query(sql, params)
    await db.exec('release savepoint attempt')
    return null
  } catch (error) {
    await db.exec('rollback to savepoint attempt')
    const e = error as { message: string; detail?: string }
    return { message: e.message, detail: e.detail ?? '' }
  }
}

const purge = (companyId: string, reason: string | null = 'Ägarbeslut 2026-12-19: alla prisplaner', confirm = `RADERA KATALOG ${companyId}`) =>
  `select public.gridex_purge_unused_company_catalog_v2('${companyId}', ${reason === null ? 'null' : `'${reason}'`}, '${confirm}') as r`

async function refused(message: string, detail: Record<string, number>) {
  const error = await attempt(purge(ids(A).company))
  expect(error?.message).toBe(message)
  expect(JSON.parse(error!.detail)).toEqual(detail)
  expect(await catalogCounts(A)).toEqual(FULL)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create schema extensions; create schema gridex_one_off_offer_binding; create schema gridex_billing_source;
    create schema gridex_unsigned_contract_revision;
    create function extensions.gen_random_uuid() returns uuid language sql volatile as $$ select gen_random_uuid() $$;
    create table public.companies(id uuid primary key);
    create table public.revision_bumps(company_id uuid, channel text, reason text, entity_id text);
    create function public.gridex_bump_contract_publication_revision(p_company_id uuid, p_channel text, p_reason text, p_entity_id text default null)
      returns jsonb language sql as $$ insert into public.revision_bumps values (p_company_id, p_channel, p_reason, p_entity_id) returning '{}'::jsonb $$;`)
  await db.exec(functionDdl('public.gridex_new_public_resource_reference'))
  for (const table of TABLES.filter((t) => t !== 'public.companies')) await db.exec(tableDdl(table))
  // Plain unique indexes back some composite foreign keys.
  for (const table of TABLES.filter((t) => t !== 'public.companies')) {
    for (const index of tableIndexes(table)) {
      if (index.startsWith('CREATE UNIQUE INDEX') && !index.includes(' WHERE ')) await db.exec(index)
    }
  }
  for (const fk of foreignKeys()) await db.exec(fk)
  for (const fn of TRIGGER_FUNCTIONS) await db.exec(functionDdl(fn))
  for (const trigger of deleteTriggers()) await db.exec(trigger)
  await db.exec(V1)
  await db.exec(MIGRATION)
  await db.exec(`grant usage on schema public to anon, authenticated, service_role;
    grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;`)
}, 120_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  await seedCatalog(A)
  await seedCatalog(B)
})
afterEach(async () => { await db.exec('rollback') })

describe('gridex_purge_unused_company_catalog_v2', () => {
  it('installs canonical foreign keys and delete guards for the whole pricing graph', () => {
    const fks = foreignKeys().join('\n')
    for (const name of ['contract_product_versions_price_plan_fk', 'contract_product_versions_supersedes_contract_product_vers_fkey',
      'legal_bundle_versions_contract_product_version_id_fkey', 'contract_publications_assignment_id_fkey',
      'tenant_contract_assignments_contract_product_version_id_fkey', 'portfolio_monthly_prices_price_plan_id_fkey',
      'portfolio_monthly_price_history_portfolio_price_id_fkey', 'portfolio_price_estimates_price_plan_version_id_fkey',
      'portfolio_settlements_company_version_fk', 'contract_pricing_migration_reviews_price_plan_version_id_fkey',
      'contract_publication_versions_legacy_offer_fk']) {
      expect(fks).toContain(name)
    }
    const triggers = deleteTriggers().join('\n')
    for (const name of ['contract_product_versions_immutable', 'legal_bundle_versions_immutable', 'legal_bundle_version_documents_immutable',
      'portfolio_monthly_prices_locked_immutable', 'portfolio_price_estimates_history_guard', 'trg_portfolio_monthly_price_history',
      'price_plan_versions_locked_immutable', 'contract_offers_closed_delete_guard', 'contract_price_options_locked']) {
      expect(triggers).toContain(name)
    }
  })

  it('refuses a wrong confirmation, a missing reason and an unknown company without deleting anything', async () => {
    const k = ids(A)
    expect((await attempt(purge(k.company, 'x', `RADERA KATALOG ${ids(B).company}`)))?.message).toBe('CATALOG_PURGE_CONFIRMATION_MISMATCH')
    expect((await attempt(purge(k.company, 'x', 'radera katalog')))?.message).toBe('CATALOG_PURGE_CONFIRMATION_MISMATCH')
    expect((await attempt(purge(k.company, '   ')))?.message).toBe('CATALOG_PURGE_REASON_REQUIRED')
    expect((await attempt(purge(k.company, null)))?.message).toBe('CATALOG_PURGE_REASON_REQUIRED')
    expect((await attempt(purge(company('c'))))?.message).toBe('CATALOG_PURGE_COMPANY_NOT_FOUND')
    expect(await catalogCounts(A)).toEqual(FULL)
  })

  it("refuses when another company's customer contract references a product version or a legal bundle version", async () => {
    const k = ids(A)
    const other = ids(B).company
    await db.exec(`insert into public.customer_contracts(id, company_id, customer_id, contract_product_version_id) values ('${id(B, 90)}', '${other}', '${id(B, 91)}', '${k.productVersion2}')`)
    await refused('CATALOG_PURGE_USAGE_EVIDENCE', { customer_contracts: 1 })
    await db.exec(`update public.customer_contracts set contract_product_version_id=null, legal_bundle_version_id='${k.legal}' where id='${id(B, 90)}'`)
    await refused('CATALOG_PURGE_USAGE_EVIDENCE', { customer_contracts: 1 })
  })

  it('refuses when an onboarding legal snapshot or a quote references the catalog', async () => {
    const k = ids(A)
    const other = ids(B).company
    await db.exec(`insert into public.customer_onboarding_legal_snapshots(company_id, onboarding_operation_id, customer_id,
        legal_bundle_version_id, content_hash)
      values ('${other}', '${id(B, 91)}', '${id(B, 92)}', '${k.legal}', 'h')`)
    await refused('CATALOG_PURGE_USAGE_EVIDENCE', { customer_onboarding_legal_snapshots: 1 })
    await db.exec(`delete from public.customer_onboarding_legal_snapshots;
      insert into public.website_contract_quotes(id, company_id, quote_reference, offer_reference, customer_type, price_area,
        annual_consumption_kwh, start_date, pricing_snapshot_schema_version, quote_snapshot, valid_until, energy_direction,
        contract_product_id)
      values ('${id(B, 93)}', '${other}', 'q-1', 'o-1', 'private', 'SE3', 1000, current_date, 1, '{}', now() + interval '1 day',
        'consumption', '${k.product}')`)
    await refused('CATALOG_PURGE_USAGE_EVIDENCE', { website_contract_quotes: 1 })
  })

  it('refuses when a portfolio settlement uses a price version of the company', async () => {
    const k = ids(A)
    await db.exec(`insert into public.portfolio_monthly_settlements(company_id, portfolio_id, price_area_code, delivery_month,
        price_plan_version_id, revision_no, created_by)
      values ('${k.company}', '${k.portfolio}', 'SE3', '2026-11-01', '${k.keptVersion}', 1, '${k.user}')`)
    await refused('CATALOG_PURGE_USAGE_EVIDENCE', { portfolio_monthly_settlements: 1 })
  })

  it("refuses when another company's row points into the company's products or plans", async () => {
    const k = ids(A)
    const other = ids(B).company
    await db.exec(`insert into public.tenant_contract_assignments(id, company_id, contract_product_version_id)
      values ('${id(B, 94)}', '${other}', '${k.productVersion}')`)
    await refused('CATALOG_PURGE_FOREIGN_REFERENCE', { tenant_contract_assignments: 1 })
    await db.exec(`delete from public.tenant_contract_assignments where id='${id(B, 94)}'; savepoint foreign_price;
      insert into public.portfolio_monthly_prices(id, company_id, price_area, billing_month, price_ex_vat_sek_per_kwh, price_plan_id)
      values ('${id(B, 95)}', '${other}', 'SE4', '2026-10', 1, '${k.plan}')`)
    await refused('CATALOG_PURGE_FOREIGN_REFERENCE', { portfolio_monthly_prices: 1 })
    await db.exec(`rollback to savepoint foreign_price;
      insert into public.public_contract_offers(id, company_id, public_name, energy_direction, price_plan_version_id)
      values ('${id(B, 96)}', '${other}', 'Lånad', 'consumption', '${k.keptVersion}')`)
    await refused('CATALOG_PURGE_FOREIGN_REFERENCE', { public_contract_offers: 1 })
  })

  it('refuses when a product version of a global product uses a price plan of the company', async () => {
    const k = ids(A)
    await db.exec(`insert into public.contract_products(id, product_code, name, product_category)
        values ('${id(A, 97)}', 'GLOBAL', 'Global', 'electricity');
      insert into public.contract_product_versions(id, contract_product_id, version_number, customer_type, contract_type,
        energy_direction, pricing_model, content_sha256, price_plan_id)
      values ('${id(A, 98)}', '${id(A, 97)}', 1, 'private', 'fixed', 'consumption', 'fixed', repeat('g',64), '${k.plan}')`)
    await refused('CATALOG_PURGE_FOREIGN_REFERENCE', { contract_product_versions: 1 })
  })

  it("deletes company A's whole graph including every price plan in one call and leaves company B untouched", async () => {
    const k = ids(A)
    const result = (await db.query<{ r: Record<string, unknown> }>(purge(k.company))).rows[0].r
    expect(result.deleted).toEqual({
      contract_offer_versions: 1, contract_lifecycle_backfill_issues: 1, pricing_component_rules: 2,
      one_off_offer_reservations: 1, one_off_offer_publish_authorizations: 0, contract_price_option_area_prices: 1,
      contract_price_options: 1, public_contract_offers: 2, contract_publication_versions: 1, contract_offers: 3,
      price_book_lines: 1, price_books: 1, contract_pricing_migration_reviews: 1, portfolio_price_estimates: 1,
      portfolio_monthly_prices: 2, legal_bundle_version_documents: 1, legal_bundle_versions: 1, tenant_contract_channels: 1,
      contract_publications: 2, tenant_contract_assignments: 2, contract_product_versions: 2, contract_products: 1,
      price_components: 1, base_price_components: 1, price_plan_versions: 2, price_plans: 2,
    })
    expect(result.retained).toEqual({ price_plans: 0, price_plan_versions: 0, contract_products: 0, tenant_contract_assignments: 0,
      pricing_component_rules: 0, legal_bundle_versions: 0, portfolio_monthly_prices: 0, contract_pricing_migration_reviews: 0 })
    expect(result.version).toBe(2)
    expect(await catalogCounts(A)).toEqual(EMPTY)
    expect(await catalogCounts(B)).toEqual(FULL)

    const audit = (await db.query<{ company_id: string; action: string; system_actor: string; metadata: Record<string, unknown> }>(
      'select company_id, action, system_actor, metadata from public.audit_logs')).rows
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ company_id: k.company, action: 'contract_catalog.purged', system_actor: 'catalog_purge' })
    expect(audit[0].metadata).toMatchObject({ reason: 'Ägarbeslut 2026-12-19: alla prisplaner', deleted: result.deleted,
      retained: result.retained, version: 2, source: 'gridex_purge_unused_company_catalog_v2' })
    expect(result.audit_log_id).toBeTruthy()

    const after = (await db.query<{ purge: string; pricing: string; offer: string; transition: string; runs: number }>(`select
      coalesce(current_setting('gridex.catalog_purge',true),'') as purge,
      coalesce(current_setting('gridex.pricing_version_write',true),'') as pricing,
      coalesce(current_setting('gridex.public_offer_write',true),'') as offer,
      coalesce(current_setting('gridex.version_transition',true),'') as transition,
      (select count(*)::int from gridex_catalog_purge.active_runs) as runs`)).rows[0]
    expect(after).toEqual({ purge: '', pricing: '', offer: '', transition: '', runs: 0 })

    // The authorisation is gone: B's guarded rows still refuse a delete in the same transaction.
    expect((await attempt(`delete from public.portfolio_monthly_prices where id='${ids(B).portfolioPrice2}'`))?.message)
      .toBe('locked_portfolio_monthly_price_immutable')
    expect((await attempt(`delete from public.contract_offers where id='${ids(B).offerClosed}'`))?.message).toBe('contract_closed_terminal')
    // A second call finds nothing left and succeeds with zero counts.
    const again = (await db.query<{ r: { deleted: Record<string, number> } }>(purge(k.company))).rows[0].r
    expect(Object.values(again.deleted).every((n) => n === 0)).toBe(true)
  })

  it('runs where the optional unsigned-revision and onboarding-snapshot tables do not exist', async () => {
    await db.exec(`drop table gridex_unsigned_contract_revision.price_revisions; drop table public.customer_onboarding_legal_snapshots`)
    const result = (await db.query<{ r: { deleted: Record<string, number> } }>(purge(ids(A).company))).rows[0].r
    expect(result.deleted.price_plans).toBe(2)
    expect(await catalogCounts(A)).toEqual(EMPTY)
  })

  it('keeps the guards blocking ordinary deletes, a flag for another company and a forged flag', async () => {
    const k = ids(A)
    const blocked = async () => {
      expect((await attempt(`delete from public.portfolio_monthly_prices where id='${k.portfolioPrice2}'`))?.message)
        .toBe('locked_portfolio_monthly_price_immutable')
      expect((await attempt(`delete from public.portfolio_price_estimates where id='${k.estimate}'`))?.message)
        .toBe('portfolio_estimate_append_only')
      expect((await attempt(`delete from public.contract_offers where id='${k.offerClosed}'`))?.message).toBe('contract_closed_terminal')
      expect((await attempt(`delete from public.contract_price_options where id='${k.option}'`))?.message)
        .toBe('locked_commercial_pricing_is_immutable')
    }
    await blocked()
    await db.exec(`select set_config('gridex.catalog_purge','${ids(B).company}',true)`)
    await blocked()
    await db.exec(`select set_config('gridex.catalog_purge','${k.company}',true)`)
    await blocked()
    // An active run for another company does not authorise company A either.
    await db.exec(`insert into gridex_catalog_purge.active_runs(txid, company_id) values (txid_current(), '${ids(B).company}')`)
    await blocked()
    await db.exec(`delete from gridex_catalog_purge.active_runs; select set_config('gridex.catalog_purge','',true)`)
    // Outside a purge the canonical capture trigger is unchanged: it still writes a history row for a deleted
    // portfolio price, which the history foreign key rejects, so even an unlocked price stays.
    await db.exec(`insert into public.portfolio_monthly_prices(id, company_id, price_area, billing_month, price_ex_vat_sek_per_kwh)
      values ('${id(A, 99)}', '${k.company}', 'SE1', '2026-09', 1)`)
    expect((await attempt(`delete from public.portfolio_monthly_prices where id='${id(A, 99)}'`))?.message)
      .toMatch(/portfolio_monthly_price_history_portfolio_price_id_fkey/)
    await db.exec(`select set_config('gridex.catalog_purge','${k.company}',true)`)
    expect((await attempt(`delete from public.portfolio_monthly_prices where id='${id(A, 99)}'`))?.message)
      .toMatch(/portfolio_monthly_price_history_portfolio_price_id_fkey/)
    await db.exec(`select set_config('gridex.catalog_purge','',true)`)
    expect(await catalogCounts(A)).toEqual({ ...FULL, 'public.portfolio_monthly_prices': 3, 'public.portfolio_monthly_price_history': 3 })
  })

  it('cannot be executed or authorised by API roles', async () => {
    const k = ids(A)
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set local role ${role}`)
      expect((await attempt(purge(k.company)))?.message).toMatch(/permission denied for function gridex_purge_unused_company_catalog_v2/)
      expect((await attempt(`insert into gridex_catalog_purge.active_runs(txid, company_id) values (txid_current(), '${k.company}')`))?.message)
        .toMatch(/permission denied/)
      await db.exec('reset role')
    }
    await db.exec('set local role service_role')
    expect((await attempt(`insert into gridex_catalog_purge.active_runs(txid, company_id) values (txid_current(), '${k.company}')`))?.message)
      .toMatch(/permission denied/)
    const result = (await db.query<{ r: { deleted: Record<string, number> } }>(purge(k.company))).rows[0].r
    expect(result.deleted.price_plans).toBe(2)
    await db.exec('reset role')
  })

  it('amends the three guards only by the marked purge block', () => {
    const block = /\n {2}-- catalog purge \(20261219400000\) begin\n[\s\S]*?\n {2}-- catalog purge \(20261219400000\) end/
    for (const name of AMENDED) {
      const amended = functionDdl(name, MIGRATION.replace(new RegExp(`CREATE OR REPLACE FUNCTION ${escape(name)}\\(`), `CREATE FUNCTION ${name}(`))
      expect(amended).toMatch(block)
      // The schema capture carries the amended body, so the two are the same text.
      expect(amended).toBe(functionDdl(name))
    }
  })
})
