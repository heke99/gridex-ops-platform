// Adds the customer portal to the website onboarding database: the real tables,
// their unique indexes and the real triggers that act on a website application.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'

type Row = Record<string, unknown>

export const PORTAL_CLAIM_MIGRATION = '20261224833000_website_application_portal_claim.sql'
export const PORTAL_WRITE_PRIVILEGE_MIGRATION = '20261224834000_portal_access_tables_server_write_only.sql'

const TABLES = ['customer_portal_accounts', 'customer_portal_identities', 'customer_portal_claims', 'customer_portal_events', 'tenant_portal_customer_links']
const FUNCTIONS = ['gridex_commit_website_portal_identity', 'gridex_validate_website_application_portal_identity', 'resolve_portal_customer_identity_v1', 'gridex_approve_portal_claim_v1']
const TRIGGERS = ['website_application_atomic_portal_identity', 'gridex_validate_website_application_portal_identity']

function schemaRunner(db: PGlite) {
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  return async (pattern: string, label: string, all = false) => {
    const found = schema.match(new RegExp(pattern, all ? 'gs' : 's'))
    assert.ok(found, `Missing real SQL ${label}`)
    for (const sql of all ? found : [found[0]]) await db.exec(sql)
  }
}

/** Only the real tables, for a page that lists what is in them. */
export async function installPortalTables(db: PGlite) {
  const run = schemaRunner(db)
  for (const table of TABLES) {
    await run(String.raw`CREATE TABLE public\.${table} \(.*?\n\);`, table)
    if (table === 'customer_portal_accounts' || table === 'customer_portal_identities') {
      await run(String.raw`CREATE UNIQUE INDEX [a-z0-9_]+ ON public\.${table} [^\n]*;`, `${table} indexes`, true)
    }
  }
}

export async function installPortalAccess(db: PGlite, migrations: string[] = [PORTAL_CLAIM_MIGRATION]) {
  await installPortalTables(db)
  const run = schemaRunner(db)
  for (const name of FUNCTIONS) await run(String.raw`CREATE FUNCTION public\.${name}\(.*?\n(\$[^\n]*?\$);`, name)
  for (const name of TRIGGERS) await run(String.raw`CREATE TRIGGER ${name} [^\n]*;`, name)
  for (const file of migrations) await db.exec(fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', file), 'utf8'))
}

/** Every way the portal finds a customer for a login or a website account. */
export async function portalAccess(db: PGlite, companyId: string, customerId: unknown) {
  const rows = async (sql: string) => (await db.query<Row>(sql, [companyId, customerId])).rows
  return {
    accounts: await rows('SELECT portal_user_id, is_active, status FROM public.customer_portal_accounts WHERE company_id = $1 AND customer_id = $2 ORDER BY created_at'),
    identities: await rows('SELECT auth_user_id, external_customer_id, status FROM public.customer_portal_identities WHERE company_id = $1 AND customer_id = $2 ORDER BY created_at'),
    claims: await rows('SELECT * FROM public.customer_portal_claims WHERE company_id = $1 AND customer_id = $2 ORDER BY created_at'),
  }
}
