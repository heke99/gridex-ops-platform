// Ändringshistoriken för bolagsanvändare: vyn gridex_audit_business_v svarar på
// "vem gjorde det" (actor_label) och "vilken kund" (customer_*) utan att visa namn
// på personer utanför bolaget eller kunder i ett annat bolag.
// Applicerar den ursprungliga vymigrationen och sedan den nya, så att
// CREATE OR REPLACE bevisas mot den faktiska föregångaren.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const predecessor = readFileSync('supabase/migrations/20261123220900_project_audit_business_read.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261215500000_audit_business_actor_customer.sql', 'utf8')

const id = (prefix: string, n: number) => `${prefix}000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id('a0', 1), companyB = id('b0', 1)
const memberA = id('a1', 1), formerMemberA = id('a1', 2), unnamedMemberA = id('a1', 3), memberB = id('b1', 1)
const platformAdmin = id('c1', 1), stranger = id('d1', 1)
const purgeSystem = '7e5e0000-0000-4000-8000-00000000d0a1'
const customerA = id('a2', 1), customerB = id('b2', 1)
const caseA = id('a3', 1), caseB = id('b3', 1), contractA = id('a4', 1), siteA = id('a5', 1)

let db: PGlite

type ViewRow = { id: string; actor_label: string; customer_id: string | null; customer_number: string | null; customer_label: string | null }
const event = (n: number) => id('e0', n)
async function row(n: number): Promise<ViewRow> {
  await db.exec('SET ROLE service_role')
  try {
    const { rows } = await db.query<ViewRow>(
      `SELECT id::text, actor_label, customer_id::text, customer_number, customer_label FROM public.gridex_audit_business_v WHERE id=$1`, [event(n)])
    return rows[0]
  } finally { await db.exec('RESET ROLE') }
}

beforeAll(async () => {
  db = new PGlite()
  // Minimal subset of supabase/schema.sql that the view reads.
  await db.exec(`
    CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE public.audit_logs(id uuid PRIMARY KEY, company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now(),
      actor_type text NOT NULL DEFAULT 'user', system_actor text);
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY, email text, full_name text, user_status text NOT NULL DEFAULT 'active');
    CREATE TABLE public.company_memberships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, user_id uuid NOT NULL,
      status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.customers(id uuid PRIMARY KEY, company_id uuid, customer_number text, full_name text, company_name text,
      first_name text, last_name text, name text);
    CREATE TABLE public.customer_cases(id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_id uuid NOT NULL);
    CREATE TABLE public.customer_contracts(id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_id uuid);
    CREATE TABLE public.customer_sites(id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
    CREATE TABLE public.platform_admin_stub(user_id uuid PRIMARY KEY);
    -- Stubs for canonical functions; the real ones read auth.users/admin_users/user_roles.
    CREATE FUNCTION public.gridex_user_is_platform_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION public.canonical_actor_is_platform_admin(p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE
      AS $$ SELECT EXISTS (SELECT 1 FROM public.platform_admin_stub WHERE user_id=p_user_id) $$;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
    GRANT EXECUTE ON FUNCTION public.canonical_actor_is_platform_admin(uuid) TO service_role;
  `)
  await db.exec(predecessor)
  await db.exec(forward)

  await db.exec(`
    INSERT INTO public.user_profiles(id,email,full_name) VALUES
      ('${memberA}','anna@a.example','Anna Andersson'),
      ('${formerMemberA}','former@a.example',''),
      ('${unnamedMemberA}',NULL,NULL),
      ('${memberB}','bertil@b.example','Bertil Berg'),
      ('${platformAdmin}','ops@gridex.example','Gridex Operatör'),
      ('${stranger}','stranger@x.example','Främling Fransson'),
      ('${purgeSystem}','purge@system.example','Gallring');
    INSERT INTO public.company_memberships(company_id,user_id,status) VALUES
      ('${companyA}','${memberA}','active'),
      ('${companyA}','${formerMemberA}','removed'),
      ('${companyA}','${unnamedMemberA}','active'),
      ('${companyB}','${memberB}','active'),
      ('${companyA}','${purgeSystem}','active');
    INSERT INTO public.platform_admin_stub VALUES ('${platformAdmin}');
    INSERT INTO public.customers(id,company_id,customer_number,full_name,company_name,first_name,last_name) VALUES
      ('${customerA}','${companyA}','K-A-1',NULL,NULL,'Alma','Ek'),
      ('${customerB}','${companyB}','K-B-1','Bo Björk',NULL,NULL,NULL);
    INSERT INTO public.customer_cases VALUES ('${caseA}','${companyA}','${customerA}'), ('${caseB}','${companyB}','${customerB}');
    INSERT INTO public.customer_contracts VALUES ('${contractA}','${companyA}','${customerA}');
    INSERT INTO public.customer_sites VALUES ('${siteA}','${companyA}','${customerA}');
    INSERT INTO public.audit_logs(id,company_id,actor_user_id,actor_type,system_actor,entity_type,entity_id,action,metadata) VALUES
      ('${event(1)}','${companyA}','${memberA}','user',NULL,'customer','${customerA}','customer.updated',NULL),
      ('${event(2)}','${companyA}','${memberB}','user',NULL,'customer','${customerA}','customer.updated',NULL),
      ('${event(3)}','${companyA}',NULL,'system','cron','customer','${customerA}','customer.updated',NULL),
      ('${event(4)}','${companyA}','${purgeSystem}','system',NULL,'customer','${customerA}','customer.archived',NULL),
      ('${event(5)}','${companyA}','${platformAdmin}','user',NULL,'customer','${customerA}','customer.updated',NULL),
      ('${event(6)}','${companyA}','${stranger}','user',NULL,'customer','${customerA}','customer.updated',NULL),
      ('${event(7)}','${companyA}','${formerMemberA}','user',NULL,'customer','${customerA}','customer.updated',NULL),
      ('${event(8)}','${companyA}','${unnamedMemberA}','user',NULL,'customer','${customerA}','customer.updated',NULL),
      ('${event(10)}','${companyA}','${memberA}','user',NULL,'customer','${customerB}','customer.updated',NULL),
      ('${event(11)}','${companyA}','${memberA}','user',NULL,'customer_case','${caseB}','customer_case.created',NULL),
      ('${event(12)}','${companyA}','${memberA}','user',NULL,'customer','raw-internal-identity','customer.updated','{"customer_id":"not-a-uuid"}'),
      ('${event(13)}','${companyA}','${memberA}','user',NULL,'customer_case','${caseA}','customer_case.created',NULL),
      ('${event(14)}','${companyA}','${memberA}','user',NULL,'customer_contract','${contractA}','customer_contract.created',NULL),
      ('${event(15)}','${companyA}','${memberA}','user',NULL,'customer_site','${siteA}','site.updated',NULL),
      ('${event(16)}','${companyA}','${memberA}','user',NULL,'metering_point','mp-735999','metering.updated','{"customer_id":"${customerA}"}'),
      ('${event(17)}','${companyA}','${memberA}','user',NULL,'metering_point','mp-735999','metering.updated','{"customer_id":"${customerB}"}'),
      ('${event(18)}','${companyB}','${memberB}','user',NULL,'customer','${customerB}','customer.updated',NULL),
      ('${event(19)}',NULL,'${memberA}','user',NULL,'customer','${customerA}','customer.updated',NULL);
  `)
})
afterAll(async () => { await db.close() })

describe('gridex_audit_business_v actor ("Vem")', () => {
  it('shows the name of a member of the event company', async () => {
    expect((await row(1)).actor_label).toBe('Anna Andersson')
    expect((await row(18)).actor_label).toBe('Bertil Berg')
  })

  it('never shows the name or e-mail of an actor who is not a member of the event company', async () => {
    expect((await row(2)).actor_label).toBe('Extern användare')
    expect((await row(6)).actor_label).toBe('Extern användare')
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.gridex_audit_business_v
      WHERE company_id='${companyA}' AND (actor_label ILIKE '%bertil%' OR actor_label ILIKE '%främling%' OR actor_label ILIKE '%@b.example%'
        OR actor_label ILIKE '%@x.example%' OR actor_label ILIKE '%gridex operatör%')`)
    expect(rows[0].n).toBe(0)
  })

  it('labels a missing actor and a known system account as Systemet', async () => {
    expect((await row(3)).actor_label).toBe('Systemet')
    expect((await row(4)).actor_label).toBe('Systemet')
  })

  it('labels a platform administrator without membership as Gridex', async () => {
    expect((await row(5)).actor_label).toBe('Gridex')
  })

  it('uses e-mail when the name is empty, keeps former members, and never returns an empty label', async () => {
    expect((await row(7)).actor_label).toBe('former@a.example')
    expect((await row(8)).actor_label).toBe('Användare i bolaget')
  })
})

describe('gridex_audit_business_v customer ("Kund")', () => {
  it('resolves customer, case, contract and site events to the customer of the same company', async () => {
    for (const n of [1, 13, 14, 15, 16]) {
      expect(await row(n)).toMatchObject({ customer_id: customerA, customer_number: 'K-A-1', customer_label: 'Alma Ek' })
    }
    expect(await row(18)).toMatchObject({ customer_id: customerB, customer_number: 'K-B-1', customer_label: 'Bo Björk' })
  })

  it('returns no customer when a company A event points at a company B customer, case or metadata', async () => {
    for (const n of [10, 11, 17]) {
      expect(await row(n)).toMatchObject({ customer_id: null, customer_number: null, customer_label: null })
    }
  })

  it('handles a non-UUID entity_id and metadata customer_id without error', async () => {
    expect(await row(12)).toMatchObject({ customer_id: null, customer_number: null, customer_label: null })
  })
})

describe('gridex_audit_business_v contract', () => {
  it('keeps the original seven columns first and in order, then appends the new ones', async () => {
    const { rows } = await db.query<{ column_name: string; data_type: string }>(`SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema='public' AND table_name='gridex_audit_business_v' ORDER BY ordinal_position`)
    expect(rows.map(r => `${r.column_name}:${r.data_type}`)).toEqual([
      'id:uuid', 'company_id:uuid', 'created_at:timestamp with time zone', 'action_filter:text', 'entity_filter:text',
      'action_label:text', 'entity_label:text', 'actor_label:text', 'customer_id:uuid', 'customer_number:text', 'customer_label:text',
    ])
  })

  it('keeps existing labels and still excludes events without a company', async () => {
    const { rows } = await db.query<{ action_label: string; entity_label: string }>(
      `SELECT action_label, entity_label FROM public.gridex_audit_business_v WHERE id=$1`, [event(11)])
    expect(rows).toEqual([{ action_label: 'Kundärende registrerat', entity_label: 'Kundärende' }])
    expect(await row(19)).toBeUndefined()
  })

  it('stays security_invoker and readable only by service_role', async () => {
    const { rows: options } = await db.query<{ reloptions: string[] }>(`SELECT reloptions FROM pg_class WHERE oid='public.gridex_audit_business_v'::regclass`)
    expect(options[0].reloptions).toContain('security_invoker=true')
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`SELECT r AS role,
      has_table_privilege(r, 'public.gridex_audit_business_v', 'SELECT') AS allowed
      FROM unnest(ARRAY['service_role', 'anon', 'authenticated']) r`)
    expect(rows).toEqual([{ role: 'service_role', allowed: true }, { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }])
    await db.exec('SET ROLE authenticated')
    try {
      await expect(db.query('SELECT 1 FROM public.gridex_audit_business_v')).rejects.toThrow(/permission denied/)
    } finally { await db.exec('RESET ROLE') }
  })
})
