// finding: K23
// Kör den nya migrationen 20261202170100 (gridex_submit_portal_move_out_v1 och
// handläggarbehörigheten) i PGlite på deklarerade kolumnportar. Ägarbeslut K23:
// kunden anmäler utflytt själv i portalen, bundet till egen tenant, eget konto
// (ägare), egen anläggning och eget avtal, validerat på servern. RLS, triggers
// och hela schemat installeras inte.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20261202170100_customer_move_out_self_service_and_handler_permission.sql', 'utf8')
const id = (n: number) => `6b230000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), customer = id(2), user = id(3), session = id(4), site = id(5)
const otherCompany = id(6), otherCustomer = id(7), otherSite = id(8), contract = id(9), otherContract = id(10)
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_portal_intake;
    create table auth.users(id uuid primary key, deleted_at timestamptz, banned_until timestamptz);
    create table auth.sessions(id uuid primary key, user_id uuid not null, not_after timestamptz);
    create table public.customers(id uuid primary key, company_id uuid not null, merged_into_customer_id uuid);
    create table public.customer_portal_accounts(id uuid primary key default gen_random_uuid(), user_id uuid not null,
      customer_id uuid not null, company_id uuid, is_active boolean not null, status text not null, role text not null,
      activated_at timestamptz);
    create table public.customer_sites(id uuid primary key, company_id uuid not null, customer_id uuid not null, facility_reference text);
    create table public.customer_contracts(id uuid primary key, company_id uuid not null, customer_id uuid not null,
      customer_site_id uuid, site_id uuid, status text not null);
    create table public.customer_cases(id uuid primary key default gen_random_uuid(), company_id uuid not null, customer_id uuid not null,
      site_id uuid, customer_contract_id uuid, case_type text, status text, priority text, title text, description text,
      reason_category text, next_action text, source text, metadata jsonb not null default '{}',
      check (priority in ('low','normal','high','urgent')),
      check (status in ('open','action_required','awaiting_external_response','billing_blocked','manual_follow_up','resolved','cancelled','closed')),
      check (case_type in ('withdrawal','rejected_customer','onboarding_aborted','supplier_switch_aborted','sales_misunderstanding',
        'dual_invoice_concern','binding_period_too_long','incorrect_identity','incorrect_site_data','missing_authorization','credit_risk',
        'technical_blocker','business_rejection','technical_rejection','metering_values_error','supplier_switch_review','other')));
    create unique index on public.customer_cases(company_id, (metadata->>'support_public_reference')) where (metadata->>'support_case') = 'true';
    create table public.customer_portal_completions(id uuid primary key default gen_random_uuid(), company_id uuid not null,
      customer_id uuid not null, site_id uuid, completion_type text not null, status text not null, submitted_payload jsonb,
      result_payload jsonb, created_by_user_id uuid, api_client_id uuid, idempotency_key text, request_hash text,
      linked_case_id uuid, completion_reference text not null default 'completion_' || substr(md5(random()::text), 1, 12),
      created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
      check (status in ('submitted','in_review','accepted','rejected','cancelled')));
    create unique index on public.customer_portal_completions(company_id, completion_reference);
    create unique index on public.customer_portal_completions(company_id, api_client_id, customer_id, idempotency_key)
      where completion_type = 'move_out' and idempotency_key is not null;
    create table gridex_portal_intake.portal_attempts(company_id uuid not null, customer_id uuid not null, user_id uuid not null,
      attempt_id uuid not null, request_hash bytea not null,
      completion_id uuid not null unique references public.customer_portal_completions(id) on delete cascade,
      primary key(company_id, customer_id, user_id, attempt_id));
    create table public.domain_events(id uuid primary key default gen_random_uuid(), company_id uuid, event_type text,
      aggregate_type text, aggregate_id text, subject_customer_id uuid, source text, idempotency_key text unique, payload jsonb);
    create table public.event_outbox(id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid unique,
      destination_type text, destination_key text, payload jsonb);
    create table public.audit_logs(id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid,
      entity_type text, entity_id text, action text, new_values jsonb, metadata jsonb);
    create table public.permissions(id uuid primary key default gen_random_uuid(), key text unique, name text not null,
      description text, category text, is_active boolean not null default true);
    create table public.roles(id uuid primary key default gen_random_uuid(), key text unique, name text not null);
    create table public.role_permissions(id uuid primary key default gen_random_uuid(), role_id uuid, role_key text,
      permission_id uuid, permission_key text, effect text not null default 'allow');
    insert into public.roles(key, name) values ('operations_agent','Operations agent'), ('operations_manager','Ops manager'),
      ('company_admin','Bolagsansvarig'), ('customer_service_agent','Kundtjänst');
    create function public.ediel_require_portal_retention_access_v1(uuid, uuid) returns void language sql as 'select';
  `)
  await db.exec(migration)
  // A second application is a no-op for the catalogue and role grants.
  await db.exec(migration)
})
afterAll(async () => { await db.close() })

beforeEach(async () => {
  await db.exec(`truncate public.customer_cases, public.customer_portal_completions, gridex_portal_intake.portal_attempts,
    public.customers, public.customer_portal_accounts, public.customer_sites, public.customer_contracts, auth.users, auth.sessions,
    public.domain_events, public.event_outbox, public.audit_logs;`)
  await db.query('insert into public.customers values ($1,$2,null), ($3,$4,null)', [customer, company, otherCustomer, otherCompany])
  await db.query('insert into auth.users values ($1, null, null)', [user])
  await db.query('insert into auth.sessions values ($1, $2, null)', [session, user])
  await db.query(`insert into public.customer_portal_accounts(user_id, customer_id, company_id, is_active, status, role, activated_at)
    values ($1, $2, $3, true, 'active', 'owner', now())`, [user, customer, company])
  await db.query('insert into public.customer_sites values ($1,$2,$3,$4), ($5,$6,$7,$8)',
    [site, company, customer, 'FAC-1', otherSite, otherCompany, otherCustomer, 'FAC-2'])
  await db.query(`insert into public.customer_contracts values ($1,$2,$3,$4,null,'active'), ($5,$6,$7,$8,null,'active')`,
    [contract, company, customer, site, otherContract, otherCompany, otherCustomer, otherSite])
})

const day = (offset: number) => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date())
  const date = new Date(`${today}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

type Receipt = { receipt: string; caseId: string; replayed: boolean; requestedMoveOutDate: string }
const submit = (input: Partial<{ companyId: string; customerId: string; siteId: string; contractId: string | null;
  date: string; attempt: string; reason: string | null; userId: string; sessionId: string }> = {}) => db.query<{ r: Receipt }>(
  'select public.gridex_submit_portal_move_out_v1($1,$2,$3,$4,$5,$6,$7,$8::date,$9) as r',
  [input.companyId ?? company, input.customerId ?? customer, input.userId ?? user, input.sessionId ?? session, input.attempt ?? id(100), input.siteId ?? site,
    input.contractId === undefined ? contract : input.contractId, input.date ?? day(14), input.reason ?? 'Flyttar'],
).then(result => result.rows[0]!.r)

const counts = async () => (await db.query<Record<string, number>>(`select
  (select count(*)::int from public.customer_portal_completions) completions,
  (select count(*)::int from public.customer_cases) cases,
  (select count(*)::int from public.domain_events) events,
  (select count(*)::int from public.audit_logs) audits`)).rows[0]

describe('K23: kundens egen utflyttsanmälan i portalen', () => {
  it('skapar en anmälan, ett handläggarärende, en händelse och en revisionsrad för kundens egen anläggning', async () => {
    const receipt = await submit()
    expect(receipt).toMatchObject({ replayed: false, requestedMoveOutDate: day(14) })
    expect(await counts()).toEqual({ completions: 1, cases: 1, events: 1, audits: 1 })
    const saved = (await db.query<Record<string, unknown>>(`select p.company_id, p.customer_id, p.site_id, p.completion_type,
      p.status, p.created_by_user_id, p.linked_case_id, c.source, c.title, c.company_id case_company, c.customer_contract_id,
      c.metadata->>'completionType' kind, a.actor_user_id
      from public.customer_portal_completions p join public.customer_cases c on c.id = p.linked_case_id
      join public.audit_logs a on a.entity_id = p.completion_reference`)).rows[0]
    expect(saved).toMatchObject({ company_id: company, customer_id: customer, site_id: site, completion_type: 'move_out',
      status: 'submitted', created_by_user_id: user, linked_case_id: receipt.caseId, source: 'customer_portal',
      title: 'Utflyttningsanmälan', case_company: company, customer_contract_id: contract, kind: 'move_out', actor_user_id: user })
  })

  it('samma försök spelas upp utan dubblett; annan nyttolast under samma försök är en konflikt', async () => {
    const first = await submit()
    const again = await submit()
    expect(again).toMatchObject({ receipt: first.receipt, caseId: first.caseId, replayed: true })
    await expect(submit({ date: day(20) })).rejects.toThrow(/portal_move_out_attempt_conflict/)
    expect(await counts()).toEqual({ completions: 1, cases: 1, events: 1, audits: 1 })
  })

  it('en aktiv anmälan för anläggningen återanvänds för samma datum och spärrar ett annat datum', async () => {
    const first = await submit()
    await expect(submit({ attempt: id(101) })).resolves.toMatchObject({ receipt: first.receipt, replayed: true })
    await expect(submit({ attempt: id(102), date: day(30) })).rejects.toThrow(/portal_move_out_active_submission_conflict/)
    // Omladdat formulär: nytt försöks-id ger samma kvitto, utan nytt ärende och utan andra försöksrad.
    await expect(submit({ attempt: id(103) })).resolves.toMatchObject({ receipt: first.receipt, caseId: first.caseId, replayed: true })
    await expect(submit({ attempt: id(103) })).resolves.toMatchObject({ receipt: first.receipt, replayed: true })
    const counts = await db.query<{ c: number; k: number; a: number }>(`select
      (select count(*)::int from public.customer_portal_completions) c, (select count(*)::int from public.customer_cases) k,
      (select count(*)::int from gridex_portal_intake.portal_attempts) a`)
    expect(counts.rows[0]).toEqual({ c: 1, k: 1, a: 1 })
  })

  it('ett andra ägarkonto får samma kvitto för samma anläggning och datum utan unik-konflikt', async () => {
    const secondUser = id(200), secondSession = id(201)
    await db.query('insert into auth.users values ($1, null, null)', [secondUser])
    await db.query('insert into auth.sessions values ($1, $2, null)', [secondSession, secondUser])
    await db.query(`insert into public.customer_portal_accounts(user_id, customer_id, company_id, is_active, status, role, activated_at)
      values ($1, $2, $3, true, 'active', 'owner', now())`, [secondUser, customer, company])
    const first = await submit()
    await expect(submit({ userId: secondUser, sessionId: secondSession, attempt: id(100) }))
      .resolves.toMatchObject({ receipt: first.receipt, caseId: first.caseId, replayed: true })
    await expect(submit({ userId: secondUser, sessionId: secondSession, attempt: id(100), date: day(30) }))
      .rejects.toThrow(/portal_move_out_active_submission_conflict/)
    expect(await counts()).toMatchObject({ completions: 1, cases: 1, events: 1, audits: 1 })
    expect((await counts()).completions).toBe(1)
  })

  it.each([
    ['annan tenants anläggning', { siteId: otherSite }],
    ['annan tenants avtal', { contractId: otherContract }],
    ['annan tenant i kommandot', { companyId: otherCompany }],
    ['annan kund', { customerId: otherCustomer }],
  ])('nekar %s utan att skriva något', async (_label, input) => {
    await expect(submit(input)).rejects.toThrow(/portal_move_out_forbidden/)
    expect(await counts()).toEqual({ completions: 0, cases: 0, events: 0, audits: 0 })
  })

  it.each(['billing', 'viewer'])('nekar ett %s-konto; bara kundens ägarkonto anmäler utflytt', async role => {
    await db.query('update public.customer_portal_accounts set role = $1', [role])
    await expect(submit()).rejects.toThrow(/portal_move_out_forbidden/)
  })

  it('nekar ett utgånget sessions-id', async () => {
    await db.query(`update auth.sessions set not_after = now() - interval '1 minute'`)
    await expect(submit()).rejects.toThrow(/portal_move_out_forbidden/)
  })

  it.each([
    ['ett passerat datum', -1],
    ['mer än två år fram', 731],
  ])('validerar datumet på servern: %s', async (_label, offset) => {
    await expect(submit({ date: day(offset) })).rejects.toThrow(/portal_move_out_date_invalid/)
    expect((await counts()).completions).toBe(0)
  })

  it('nekar ett avtal som inte längre är aktivt och för lång motivering', async () => {
    await db.query(`update public.customer_contracts set status = 'terminated' where id = $1`, [contract])
    await expect(submit()).rejects.toThrow(/portal_move_out_contract_status_invalid/)
    await expect(submit({ contractId: null, reason: 'x'.repeat(501) })).rejects.toThrow(/portal_move_out_invalid_command/)
  })

  it('anmälan utan valt avtal binds ändå till kundens egen anläggning', async () => {
    await expect(submit({ contractId: null })).resolves.toMatchObject({ replayed: false })
  })

  it('endast service_role får köra kommandot', async () => {
    const grants = await db.query<{ grantee: string }>(`select grantee from information_schema.routine_privileges
      where routine_name = 'gridex_submit_portal_move_out_v1' and privilege_type = 'EXECUTE' order by grantee`)
    expect(grants.rows.map(row => row.grantee)).not.toContain('authenticated')
    expect(grants.rows.map(row => row.grantee)).not.toContain('anon')
    expect(grants.rows.map(row => row.grantee)).toContain('service_role')
  })
})

describe('K23: handläggarbehörigheten för utflytt i OPS', () => {
  it('registreras en gång och ges endast handläggarrollerna', async () => {
    const rows = await db.query<{ key: string; role_key: string }>(`select p.key, rp.role_key from public.permissions p
      join public.role_permissions rp on rp.permission_id = p.id where p.key = 'customers.move_out.register' order by rp.role_key`)
    expect(rows.rows).toEqual([
      { key: 'customers.move_out.register', role_key: 'operations_agent' },
      { key: 'customers.move_out.register', role_key: 'operations_manager' },
    ])
  })
})
