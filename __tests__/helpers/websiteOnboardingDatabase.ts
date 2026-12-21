// Extends the customer match review harness with the tables a website application
// writes, so the real website onboarding SQL (quote commit, core, review cases)
// runs in PGlite. Stand-ins, not under test here: the offer view (one table), the
// contract number series and pgcrypto's digest(). Synthetic data only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { createMatchReviewDatabase, syntheticFacilityId } from './customerMatchReviewDatabase'

type Row = Record<string, unknown>

export const RESOLVER_MIGRATION = '20261222450000_customer_match_review_company_bound_resolver.sql'
export const LEGAL_IDENTITY_MIGRATION = '20261222451000_onboarding_core_legal_identity_match.sql'
export const KEEP_CUSTOMER_MIGRATION = '20261222830000_public_application_keeps_existing_customer.sql'

export const AMBIGUOUS_CASE_MIGRATION = '20261222831000_website_ambiguous_match_opens_review_case.sql'
export const WEBSITE_DECISION_MIGRATION = '20261222832000_customer_match_review_website_decision.sql'

export const WEBSITE_OFFER = {
  id: '00000000-0000-4000-8000-00000000f001',
  reference: 'OFFER-WEB-1',
  product: '00000000-0000-4000-8000-00000000f002',
  productVersion: '00000000-0000-4000-8000-00000000f003',
  publicationVersion: '00000000-0000-4000-8000-00000000f004',
  pricePlan: '00000000-0000-4000-8000-00000000f005',
  pricePlanVersion: '00000000-0000-4000-8000-00000000f006',
  legalBundleVersion: '00000000-0000-4000-8000-00000000f007',
}

const TABLES = ['website_customer_applications', 'customer_contracts', 'contract_price_snapshots', 'customer_onboarding_legal_snapshots', 'integration_api_clients']

export async function createWebsiteOnboardingDatabase(laterMigrations: string[]): Promise<PGlite> {
  const db = await createMatchReviewDatabase({ laterMigrations: [RESOLVER_MIGRATION, LEGAL_IDENTITY_MIGRATION] })
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  for (const table of TABLES) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${table} \(.*?\n\);`, 's'))
    assert.ok(ddl, `Missing real table ${table}`)
    await db.exec(ddl[0])
  }
  await db.exec(`
CREATE FUNCTION extensions.digest(p_value bytea, p_type text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(p_value) $$;
-- A trigger outside this flow computes the hash in the real schema.
ALTER TABLE public.contract_price_snapshots ALTER COLUMN snapshot_hash DROP NOT NULL;
CREATE SEQUENCE test_contract_number_seq;
CREATE FUNCTION public.gridex_next_contract_number(p_company_id uuid, p_customer_number text) RETURNS text LANGUAGE sql AS
 $$ SELECT 'AVT-' || p_customer_number || '-' || nextval('test_contract_number_seq') $$;
CREATE TABLE public.canonical_public_contract_offers_v (
  id uuid, company_id uuid, canonical_offer_reference text, contract_product_id uuid, contract_product_version_id uuid,
  contract_publication_version_id uuid, legal_bundle_version_id uuid, publication_status text, lifecycle_status text,
  is_public boolean, website_enabled boolean, website_cta_enabled boolean, valid_from date, valid_to date);`)
  for (const file of laterMigrations) await db.exec(fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', file), 'utf8'))
  return db
}

/** An organisationsnummer with a valid check digit from a range no company uses. */
export function syntheticOrgNumber(serial: number): string {
  const digits = `599999${String(serial).padStart(3, '0')}`
  const sum = [...digits].reduce((total, digit, index) => {
    const product = Number(digit) * (index % 2 === 0 ? 2 : 1)
    return total + (product > 9 ? product - 9 : product)
  }, 0)
  return `${digits}${(10 - (sum % 10)) % 10}`
}

export async function publishWebsiteOffer(db: PGlite, companyId: string) {
  await db.query(`INSERT INTO public.canonical_public_contract_offers_v VALUES ($1,$2,$3,$4,$5,$6,$7,'published','published',true,true,true,NULL,NULL)`,
    [WEBSITE_OFFER.id, companyId, WEBSITE_OFFER.reference, WEBSITE_OFFER.product, WEBSITE_OFFER.productVersion, WEBSITE_OFFER.publicationVersion, WEBSITE_OFFER.legalBundleVersion])
}

let sequence = 0

/** A reserved website application with its quote, and the onboarding command the website route builds for it. */
export async function reserveWebsiteApplication(db: PGlite, companyId: string, parts: { customer: Row; site?: Row; metering_point?: Row | null; command?: Row }) {
  sequence += 1
  const quoteReference = `QUOTE-${companyId.slice(-4)}-${sequence}`
  await db.query(`INSERT INTO public.website_contract_quotes(company_id, quote_reference, offer_reference, contract_product_id, contract_product_version_id,
      contract_publication_version_id, price_plan_id, price_plan_version_id, legal_bundle_version_id, customer_type, price_area, annual_consumption_kwh, start_date,
      pricing_snapshot_schema_version, quote_snapshot, valid_until, quote_hash, energy_direction)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'private','SE3',5000,'2027-02-01','test','{}',now() + interval '1 day','hash','consumption')`,
  [companyId, quoteReference, WEBSITE_OFFER.reference, WEBSITE_OFFER.product, WEBSITE_OFFER.productVersion, WEBSITE_OFFER.publicationVersion,
    WEBSITE_OFFER.pricePlan, WEBSITE_OFFER.pricePlanVersion, WEBSITE_OFFER.legalBundleVersion])
  const applicationId = (await db.query<{ id: string }>(`INSERT INTO public.website_customer_applications(company_id, external_customer_id, status, idempotency_key, payload, raw_payload)
    VALUES ($1, $2, 'processing', $3, $4, $4) RETURNING id`, [companyId, `ext-${sequence}`, `website-key-${sequence}`, JSON.stringify({ customer: parts.customer })])).rows[0].id
  const customer: Row = {
    customer_type: 'private', status: 'active', external_customer_id: `ext-${sequence}`, first_name: null, last_name: null, company_name: null,
    org_number: null, phone: null, billing_street: null, billing_postal_code: null, billing_city: null, billing_country: 'SE', source: 'external_website',
    ...parts.customer,
  }
  const command: Row = {
    company_id: companyId, channel: 'website', idempotency_key: `website:${applicationId}`, matching_policy: 'link_unique', existing_customer_id: null, update_existing: true,
    customer: { full_name: [customer.first_name, customer.last_name].filter(Boolean).join(' ') || null, invoice_email: customer.email ?? null, ...customer },
    contact: { type: 'primary', email: customer.email ?? null, phone: customer.phone, is_primary: true },
    address: customer.billing_street ? { type: 'billing', street_1: customer.billing_street, postal_code: customer.billing_postal_code, city: customer.billing_city, country: 'SE', is_active: true } : null,
    site: { site_name: 'Anläggning', facility_id: syntheticFacilityId(7000 + sequence), site_type: 'consumption', status: 'active', street: 'Ansökansgatan 1', postal_code: '11122', city: 'Stad', ...parts.site },
    metering_point: parts.metering_point ?? null,
    contract: {
      source_type: 'website_application', status: 'pending_signature', contract_name: 'Rörligt', offer_reference: WEBSITE_OFFER.reference, public_contract_offer_id: WEBSITE_OFFER.id,
      contract_product_id: WEBSITE_OFFER.product, contract_product_version_id: WEBSITE_OFFER.productVersion, contract_publication_version_id: WEBSITE_OFFER.publicationVersion,
      price_plan_id: WEBSITE_OFFER.pricePlan, price_plan_version_id: WEBSITE_OFFER.pricePlanVersion, legal_bundle_version_id: WEBSITE_OFFER.legalBundleVersion, energy_direction: 'consumption',
    },
    price_snapshot: null,
    legal: { accepted_at: '2026-12-21T08:00:00Z', signed_scopes: [] },
    quote: { quote_reference: quoteReference, quote_hash: 'hash', application_id: applicationId, offer_reference: WEBSITE_OFFER.reference },
    application: { source_record_type: 'website_customer_application', source_record_id: applicationId, status: 'pending_review' },
    ...parts.command,
  }
  return { applicationId, quoteReference, command }
}

export async function onboard(db: PGlite, command: Row): Promise<Row> {
  return (await db.query<{ result: Row }>('SELECT public.canonical_onboard_customer_graph($1::jsonb) AS result', [JSON.stringify(command)])).rows[0].result
}
