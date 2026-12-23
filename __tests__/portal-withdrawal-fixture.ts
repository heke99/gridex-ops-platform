// Shared PGlite fixture for the portal withdrawal tests (avtalsgranskning
// 2026-12-17, AVT-031/045/046/047/051). It installs the real current DDL of the
// tables and legal-record functions from supabase/schema.sql, so the forward
// migration 20261231100000_portal_withdrawal_case.sql runs on the production
// shape it will meet.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

export const PORTAL_WITHDRAWAL_MIGRATION = path.join(process.cwd(), 'supabase', 'migrations', '20261231100000_portal_withdrawal_case.sql')
/** The forward migrations after it that production applies on top (dynamic-price evidence, 14 days and early start). */
export const PORTAL_WITHDRAWAL_FOLLOW_UPS = ['20261231160000_dynamic_price_consent_evidence_binding.sql', '20261231170000_withdrawal_fourteen_days_early_start.sql']
  .map(file => path.join(process.cwd(), 'supabase', 'migrations', file))

const HELPERS = ['gridex_new_external_tenant_reference', 'gridex_new_public_resource_reference', 'gridex_normalize_org_number',
  'gridex_normalize_personal_number', 'gridex_normalize_email', 'gridex_normalize_phone', 'gridex_normalize_facility_id',
  'gridex_normalize_audit_context_v1', 'gridex_customer_legal_allowed_keys_v1', 'gridex_record_customer_legal_event_v1',
  'gridex_audit_customer_legal_record_v1', 'gridex_close_customer_legal_record_v1', 'gridex_normalize_swedish_identity']
const TABLES = ['companies', 'customers', 'customer_sites', 'customer_contracts', 'customer_cases', 'customer_case_events',
  'customer_operation_tasks', 'supplier_switch_requests', 'audit_logs', 'customer_legal_records', 'communication_logs', 'tenant_email_outbox',
  'customer_contract_evidence', 'customer_contract_signature_requests', 'company_email_templates']
const STATEMENTS = [
  /CREATE UNIQUE INDEX customer_legal_records_identity_uidx [\s\S]*?;/,
  /CREATE INDEX customer_legal_records_company_open_idx .*?;/,
  /CREATE TRIGGER customer_legal_records_audit .*?;/,
  /CREATE TRIGGER audit_logs_normalize_context_v1 .*?;/,
  /CREATE UNIQUE INDEX communication_logs_company_idempotency_key_uidx .*?;/,
]

function fixtureSql(): string {
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  const statements = [`CREATE SCHEMA IF NOT EXISTS extensions;
CREATE FUNCTION extensions.gen_random_bytes(n int) RETURNS bytea LANGUAGE sql VOLATILE AS
 $$ SELECT substring(decode(md5(random()::text) || md5(random()::text), 'hex') from 1 for n) $$;
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;`]
  for (const name of HELPERS) {
    const found = schema.match(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n(\$[^\n]*?\$);`, 's'))
    assert.ok(found, `Missing real SQL function ${name}`)
    statements.push(found[0])
  }
  for (const name of TABLES) {
    const found = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'))
    assert.ok(found, `Missing real table DDL ${name}`)
    statements.push(found[0])
  }
  for (const pattern of STATEMENTS) {
    const found = schema.match(pattern)
    assert.ok(found, `Missing real statement ${pattern}`)
    statements.push(found[0])
  }
  return statements.join('\n\n')
}

let cachedFixture: string | null = null

/**
 * A database with the current production shape; `migrate` applies the portal
 * withdrawal migration and, unless `followUps` is false, the later forward
 * migrations production runs on top of it.
 */
export async function createPortalWithdrawalDb(options: { migrate?: boolean; followUps?: boolean } = {}): Promise<PGlite> {
  cachedFixture ??= fixtureSql()
  const db = new PGlite()
  await db.exec(cachedFixture)
  if (options.migrate !== false) {
    await applyPortalWithdrawalMigration(db)
    if (options.followUps !== false) await applyPortalWithdrawalFollowUps(db)
  }
  return db
}

export async function applyPortalWithdrawalFollowUps(db: PGlite) {
  for (const file of PORTAL_WITHDRAWAL_FOLLOW_UPS) await db.exec(fs.readFileSync(file, 'utf8'))
}

export async function applyPortalWithdrawalMigration(db: PGlite) {
  await db.exec(fs.readFileSync(PORTAL_WITHDRAWAL_MIGRATION, 'utf8'))
}

export const fixtureId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export async function seedCompany(db: PGlite, id: string, name = 'Elbolaget') {
  await db.query(`INSERT INTO companies (id, name) VALUES ($1, $2)`, [id, name])
}

export async function seedCustomer(db: PGlite, input: { id: string; companyId: string; type?: 'private' | 'business' | 'association'; email?: string | null; name?: string; orgNumber?: string | null }) {
  await db.query(`INSERT INTO customers (id, company_id, customer_type, full_name, email, status, org_number) VALUES ($1, $2, $3, $4, $5, 'active', $6)`,
    [input.id, input.companyId, input.type ?? 'private', input.name ?? 'Anna Andersson', input.email === undefined ? 'anna@example.test' : input.email, input.orgNumber ?? null])
}

export async function seedSite(db: PGlite, input: { id: string; companyId: string; customerId: string }) {
  await db.query(`INSERT INTO customer_sites (id, company_id, customer_id, site_name, street, postal_code, city, facility_id, status)
    VALUES ($1, $2, $3, 'Hemma', 'Storgatan 1', '111 22', 'Stockholm', '735999000000000001', 'active')`, [input.id, input.companyId, input.customerId])
}

export type SeedContract = {
  id: string
  companyId: string
  customerId: string
  signedAt?: string | null
  deadlineAt?: string | null
  siteId?: string | null
  meteringPointId?: string | null
  actualStartAt?: string | null
  channel?: string | null
  distance?: boolean | null
  name?: string
  status?: string
  metadata?: Record<string, unknown>
}

export async function seedContract(db: PGlite, input: SeedContract) {
  await db.query(`INSERT INTO customer_contracts (id, company_id, customer_id, status, contract_name, contract_type, signed_at, withdrawal_deadline_at,
      site_id, customer_site_id, metering_point_id, actual_start_at, agreement_channel, is_distance_agreement, metadata)
    VALUES ($1, $2, $3, $12, $4, 'variable_monthly', $5, $6, $7, $7, $8, $9, $10, $11, $13)`, [
    input.id, input.companyId, input.customerId, input.name ?? 'Rörligt elpris', input.signedAt ?? null, input.deadlineAt ?? null,
    input.siteId ?? null, input.meteringPointId ?? null, input.actualStartAt ?? null, input.channel ?? 'web', input.distance ?? true,
    input.status ?? 'signed', JSON.stringify(input.metadata ?? {}),
  ])
}
