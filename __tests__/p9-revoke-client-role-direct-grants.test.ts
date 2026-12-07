// P9: klientroller (anon/authenticated) saknar direkt åtkomst till interna
// tabeller, även inom eget bolag med en tillåtande RLS-policy, medan
// service_role (serverns väg) fortfarande kan läsa och skriva. Kör den riktiga
// migrationen i PGlite mot en fixture som speglar produktionens rättigheter
// (ALL till anon, authenticated och service_role), och kör den två gånger.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const migration = readFileSync(
  resolve('supabase/migrations/20261204100000_revoke_client_role_direct_grants_internal_tables.sql'),
  'utf8',
)

const internal = [
  'ediel_agt_readiness', 'ediel_engine_runs', 'ediel_test_run_locks',
  'ediel_unlinked_test_messages', 'inbound_ediel_match_attempts',
  'inbound_ediel_parse_results', 'inbound_email_attachments',
  'meter_reading_series', 'meter_reading_values', 'metering_requirements',
  'grid_owner_access_agreements', 'tenant_email_domains',
  'customer_case_events', 'customer_lifecycle_events',
] as const
const anonOnly = [
  'company_capabilities', 'contract_publication_revisions',
  'customer_application_workflows', 'customer_application_workflow_events',
] as const
const view = 'canonical_tenant_effective_legal_sources_v'
const company = '11111111-1111-4111-8111-111111111111'

let db: PGlite

async function as(role: string, sql: string) {
  await db.exec('BEGIN')
  try {
    await db.exec(`SET LOCAL ROLE ${role}; SET LOCAL app.company = '${company}';`)
    return await db.query(sql)
  } finally {
    await db.exec('ROLLBACK')
  }
}

async function denied(role: string, sql: string) {
  await expect(as(role, sql)).rejects.toThrow(/permission denied/)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  `)
  for (const t of [...internal, ...anonOnly]) {
    await db.exec(`
      CREATE TABLE public.${t} (id serial PRIMARY KEY, company_id uuid NOT NULL);
      ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY own_company ON public.${t} FOR ALL TO anon, authenticated
        USING (company_id = current_setting('app.company')::uuid)
        WITH CHECK (company_id = current_setting('app.company')::uuid);
      GRANT ALL ON public.${t} TO anon, authenticated, service_role;
      GRANT ALL ON SEQUENCE public.${t}_id_seq TO anon, authenticated, service_role;
      INSERT INTO public.${t} (company_id) VALUES ('${company}');
    `)
  }
  await db.exec(`
    CREATE VIEW public.${view} WITH (security_invoker = true) AS SELECT company_id FROM public.company_capabilities;
    GRANT ALL ON public.${view} TO anon, authenticated, service_role;
  `)
})

afterAll(async () => { await db?.close() })

describe('före migrationen (produktionens rättigheter)', () => {
  it('authenticated kan läsa intern tabell inom eget bolag och anon kan trunkera', async () => {
    expect((await as('authenticated', 'SELECT * FROM public.meter_reading_values')).rows).toHaveLength(1)
    await expect(as('anon', 'TRUNCATE public.company_capabilities CASCADE')).resolves.toBeDefined()
  })
})

describe('efter migrationen', () => {
  beforeAll(async () => {
    await db.exec(migration)
    await db.exec(migration) // idempotent
  })

  it.each(internal)('authenticated och anon saknar all direkt åtkomst till %s', async (t) => {
    for (const role of ['authenticated', 'anon']) {
      await denied(role, `SELECT * FROM public.${t}`)
      await denied(role, `INSERT INTO public.${t} (company_id) VALUES ('${company}')`)
      await denied(role, `UPDATE public.${t} SET company_id = company_id`)
      await denied(role, `DELETE FROM public.${t}`)
      await denied(role, `TRUNCATE public.${t}`)
    }
  })

  it.each([...anonOnly, view])('anon saknar åtkomst till %s', async (t) => {
    await denied('anon', `SELECT * FROM public.${t}`)
    await denied('anon', `INSERT INTO public.${t} (company_id) VALUES ('${company}')`)
  })

  it.each(anonOnly)('authenticated behåller RLS-styrd läsning men inte TRUNCATE på %s', async (t) => {
    expect((await as('authenticated', `SELECT * FROM public.${t}`)).rows).toHaveLength(1)
    await denied('authenticated', `TRUNCATE public.${t}`)
  })

  it.each([...internal, ...anonOnly])('service_role läser och skriver %s men kan inte trunkera', async (t) => {
    expect((await as('service_role', `SELECT * FROM public.${t}`)).rows).toHaveLength(1)
    await expect(as('service_role', `INSERT INTO public.${t} (company_id) VALUES ('${company}')`)).resolves.toBeDefined()
    await expect(as('service_role', `UPDATE public.${t} SET company_id = company_id`)).resolves.toBeDefined()
    await expect(as('service_role', `DELETE FROM public.${t}`)).resolves.toBeDefined()
    await denied('service_role', `TRUNCATE public.${t}`)
  })

  it('inga TRIGGER/REFERENCES finns kvar för klient- eller serverroller', async () => {
    const { rows } = await db.query<{ n: number }>(`
      SELECT count(*)::int AS n FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee IN ('anon','authenticated','service_role','PUBLIC')
        AND privilege_type IN ('TRUNCATE','REFERENCES','TRIGGER')`)
    expect(rows[0].n).toBe(0)
  })
})

describe('ger aldrig nya rättigheter (nyinstallation)', () => {
  it('service_role med bara SELECT på vyn får inte INSERT/UPDATE/DELETE', async () => {
    const fresh = new PGlite()
    await fresh.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
      CREATE TABLE public.company_capabilities (company_id uuid);
      CREATE VIEW public.${view} WITH (security_invoker = true) AS SELECT company_id FROM public.company_capabilities;
      GRANT SELECT ON public.${view} TO service_role;
    `)
    await fresh.exec(migration)
    const { rows } = await fresh.query<{ privilege_type: string }>(`
      SELECT privilege_type FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND table_name = '${view}' AND grantee = 'service_role'
      ORDER BY privilege_type`)
    expect(rows.map((r) => r.privilege_type)).toEqual(['SELECT'])
    await fresh.close()
  })
})

describe('skyddad mot saknade objekt', () => {
  it('migrationen körs utan fel när tabellerna saknas', async () => {
    const empty = new PGlite()
    await empty.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;')
    await expect(empty.exec(migration)).resolves.toBeDefined()
    await empty.close()
  })
})
