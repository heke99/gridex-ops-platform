// Kontrollen scripts/sql/tenant-isolation-invariants.sql och städningen 20261223920100.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const gate = readFileSync('scripts/sql/tenant-isolation-invariants.sql', 'utf8').replace(/^\\set .*$/m, '')
const cleanup = readFileSync('supabase/migrations/20261223920100_inert_client_policy_cleanup.sql', 'utf8')
const COMPANY = '00000000-0000-4000-8000-000000000001'
const MAIL = '00000000-0000-4000-8000-0000000000a1'
let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create table public.platform_table_classification(table_name text primary key, kind text not null);
    create table public.roles(id uuid primary key, key text, name text);
    create table public.user_roles(role_id uuid, company_id uuid);
    create function public.gridex_normalize_platform_role(p text) returns text language sql immutable as 'select p';
    revoke execute on function public.gridex_normalize_platform_role(text) from public;
    create table public.ediel_messages(id uuid primary key, company_id uuid, environment text);
    create table public.inbound_email_messages(id uuid primary key, company_id uuid, environment text);
    create table public.ediel_unresolved_items(id uuid primary key default gen_random_uuid(), company_id uuid, environment text, status text,
      source_message_id uuid, inbound_email_message_id uuid, extracted_identifiers jsonb not null default '{}');
    create unique index ediel_unresolved_items_response_risk_uidx on public.ediel_unresolved_items((extracted_identifiers #>> '{responseRisk,eventKey}'));
    insert into public.platform_table_classification select c.relname, case when c.relname in ('ediel_messages','ediel_unresolved_items') then 'tenant' else 'global' end
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r';
    do $$ declare r record; begin for r in select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
      loop execute format('alter table public.%I enable row level security', r.relname); end loop; end $$;`)
})
afterEach(async () => { await db.close() })

const tenantTable = (name: string, extra = '') => db.exec(`create table public.${name}(id uuid primary key, company_id uuid, note text);
  alter table public.${name} enable row level security; insert into public.platform_table_classification values ('${name}','tenant'); ${extra}`)
const policies = async (name: string) => (await db.query<{ p: string }>(
  `select polname p from pg_policy where polrelid = $1::regclass order by 1`, [`public.${name}`])).rows.map((row) => row.p)
const notice = (fields: { company?: string | null; mail?: string | null; key?: string; status?: string; environment?: string }) => db.query(
  `insert into public.ediel_unresolved_items(company_id, environment, status, inbound_email_message_id, extracted_identifiers)
   values ($1, $2, $3, $4, jsonb_build_object('responseRisk', jsonb_build_object('eventKey', $5::text)))`,
  [fields.company ?? null, fields.environment ?? 'test', fields.status ?? 'open', fields.mail === undefined ? MAIL : fields.mail, fields.key ?? MAIL])

describe('F-3: rad utan bolag', () => {
  it('godtar plattformens avisering om ett bevarat original utan bolag', async () => {
    await db.query(`insert into public.inbound_email_messages values ($1, null, 'test')`, [MAIL])
    await notice({})
    await db.exec(gate)
  })
  it('godtar den avslutade aviseringen när originalet har fått sitt bolag, men inte en öppen', async () => {
    await db.query(`insert into public.inbound_email_messages values ($1, $2, 'test')`, [MAIL, COMPANY])
    await notice({ status: 'resolved' })
    await db.exec(gate)
    await db.exec(`update public.ediel_unresolved_items set status = 'open'`)
    await expect(db.exec(gate)).rejects.toThrow(/F-3: tenant table ediel_unresolved_items holds 1 row/)
  })
  it.each([['utan original', { mail: null }], ['med annan nyckel', { key: COMPANY }], ['i annan miljö', { environment: 'production' }]])(
    'stoppar en rad %s', async (_name, fields) => {
      await db.query(`insert into public.inbound_email_messages values ($1, null, 'test')`, [MAIL])
      await notice(fields)
      await expect(db.exec(gate)).rejects.toThrow(/F-3: tenant table ediel_unresolved_items/)
    })
})

describe('F-8: unika nycklar', () => {
  it('stoppar en unik nyckel utan bolag på en annan tabell', async () => {
    await tenantTable('other_rows', 'create unique index other_rows_note_uidx on public.other_rows(note);')
    await expect(db.exec(gate)).rejects.toThrow(/unique index other_rows_note_uidx/)
  })
})

describe('F-6 och F-14: rättigheter på kolumner räknas', () => {
  it('kräver bolagsspärr för en tabell som bara nås genom en kolumn, och ser inte spärren som verkningslös', async () => {
    await tenantTable('column_rows', 'grant select (id, company_id) on public.column_rows to authenticated;')
    await expect(db.exec(gate)).rejects.toThrow(/F-6: column_rows is reachable by a client role/)
    await db.exec(`create policy guard on public.column_rows as restrictive for all to authenticated using (company_id is not null)`)
    await db.exec(gate)
  })
  it('stoppar en regel för en roll utan någon rättighet', async () => {
    await tenantTable('closed_rows', 'create policy read on public.closed_rows for select to authenticated using (true);')
    await expect(db.exec(gate)).rejects.toThrow(/F-14: 1 policy/)
  })
})

describe('20261223920100', () => {
  const guards = `create policy tenant_lifecycle_select_guard on public.dashboard_alerts as restrictive for select to authenticated using (company_id is not null);
    create policy gridex_analytics_dashboard_alerts_select on public.dashboard_alerts for select using (true);`
  it('tar bort listans regler när ingen inloggad når tabellen, även vid omkörning, och RLS är kvar', async () => {
    await tenantTable('dashboard_alerts', guards)
    await expect(db.exec(gate)).rejects.toThrow(/F-14/)
    await db.exec(cleanup)
    await db.exec(cleanup)
    expect(await policies('dashboard_alerts')).toEqual([])
    await db.exec(gate)
    // Skulle en läsrätt komma tillbaka nekar RLS ändå allt.
    await db.exec(`insert into public.dashboard_alerts values ('${MAIL}', '${COMPANY}', 'x'); grant select on public.dashboard_alerts to authenticated; set role authenticated;`)
    expect((await db.query('select 1 from public.dashboard_alerts')).rows).toHaveLength(0)
    await db.exec('reset role')
  })
  it.each(['grant select on public.dashboard_alerts to authenticated', 'grant insert on public.dashboard_alerts to anon',
    'grant select (note) on public.dashboard_alerts to authenticated'])('rör inget när %s', async (grant) => {
    await tenantTable('dashboard_alerts', `${guards} ${grant};`)
    await db.exec(cleanup)
    expect(await policies('dashboard_alerts')).toEqual(['gridex_analytics_dashboard_alerts_select', 'tenant_lifecycle_select_guard'])
  })
  it('behåller spärren när miljön har en egen tillåtande regel, och rör inga regler utanför listan', async () => {
    await tenantTable('dashboard_alerts', `${guards} create policy prod_only_read on public.dashboard_alerts for select to authenticated using (true);`)
    await tenantTable('other_rows', 'create policy tenant_lifecycle_select_guard on public.other_rows as restrictive for select to authenticated using (true);')
    await db.exec(cleanup)
    expect(await policies('dashboard_alerts')).toEqual(['prod_only_read', 'tenant_lifecycle_select_guard'])
    expect(await policies('other_rows')).toEqual(['tenant_lifecycle_select_guard'])
  })
})
