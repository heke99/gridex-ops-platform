import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'

// Minimal contract tables with the actual production event and support commands.
const harness = `
  create schema auth; create schema extensions;
  create role anon; create role authenticated; create role service_role;
  create function auth.role() returns text language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
  create function extensions.digest(value text, algorithm text) returns bytea
    language sql immutable as $$ select sha256(convert_to(value, 'UTF8')) $$;
  create table public.customer_contracts (
    id uuid primary key, company_id uuid not null, customer_id uuid not null,
    status text not null, lifecycle_stage text, starts_at date, actual_start_date date, signed_at timestamptz,
    locked_at timestamptz, signature_snapshot_sha256 text, contract_publication_version_id uuid,
    contract_product_version_id uuid, legal_bundle_version_id uuid, contract_price_snapshot_id uuid,
    ends_at date, ended_at timestamptz, termination_notice_date date, termination_reason text,
    withdrawal_requested_at timestamptz, rejected_reason text, status_reason_code text,
    metadata jsonb default '{}'::jsonb, updated_by uuid, updated_at timestamptz);
  create table public.customer_contract_events (
    id uuid primary key default gen_random_uuid(), company_id uuid not null,
    customer_contract_id uuid not null, customer_id uuid not null, event_type text not null,
    happened_at timestamptz not null, note text, metadata jsonb, actor_user_id uuid,
    created_at timestamptz not null default clock_timestamp());
  create table public.domain_events (
    id uuid primary key default gen_random_uuid(), company_id uuid, event_type text,
    aggregate_type text, aggregate_id uuid, actor_user_id uuid, source text,
    idempotency_key text unique, payload jsonb);
  create table public.event_outbox (
    id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid unique,
    destination_type text, destination_key text, payload jsonb);
  -- 20261124005300
  create schema gridex_contract_notice_receipts;
  create table gridex_contract_notice_receipts.receipts (
    event_id uuid primary key references public.customer_contract_events(id) on delete cascade,
    recorded_order bigint generated always as identity unique,
    company_id uuid not null, customer_id uuid not null, contract_id uuid not null,
    notice_received_on date not null, planned_contract_end_on date, stored_ended_at timestamptz,
    check (isfinite(notice_received_on)),
    check (planned_contract_end_on is null or (
      isfinite(planned_contract_end_on) and planned_contract_end_on >= notice_received_on
      and stored_ended_at is not null and isfinite(stored_ended_at))));
`

const db = new PGlite()
const ids = [1,2,3,4,5,6].map(n => '00000000-0000-4000-8000-00000000000'+n)
const [company,customer,client,identity,contract,site] = ids
const foreignClient = '00000000-0000-4000-8000-000000000007'
const read = (file:string) => readFileSync(file,'utf8')
beforeAll(async () => {
  const schema = read('supabase/schema.sql')
  await db.exec(harness + `
    set request.jwt.claim.role = 'service_role';
    create table public.customers(id uuid primary key,company_id uuid,merged_into_customer_id uuid,unique(id,company_id));
    create table public.customer_portal_identities(id uuid primary key,company_id uuid,customer_id uuid,api_client_id uuid,status text,
      customer_portal_user_id uuid,auth_user_id uuid,external_account_id text);
    create table public.customer_portal_accounts(id uuid primary key,company_id uuid,customer_id uuid,status text,is_active boolean,
      role text,portal_user_id uuid,user_id uuid,external_account_id text);
    create table public.customer_sites(id uuid primary key,company_id uuid,customer_id uuid,facility_reference text);
    alter table customer_contracts add customer_contract_reference text, add site_id uuid, add customer_site_id uuid,
      add binding_months int, add notice_months int, add notice_days int, add actual_start_at date,
      add energy_direction text default 'consumption', add auto_renew_enabled boolean default false,
      add termination_notice_received_at timestamptz;
    create table public.integration_api_clients(id uuid primary key,company_id uuid);
    insert into integration_api_clients values ('${client}','${company}'),('${foreignClient}','${site}');
    insert into customers values ('${customer}','${company}',null);
    insert into customer_portal_identities values ('${identity}','${company}','${customer}','${client}','active','${identity}',null,null);
    insert into customer_sites values ('${site}','${company}','${customer}','facility_demo');`)
  for (const table of ['customer_cases','customer_case_events','audit_logs']) {
    const start = schema.indexOf('CREATE TABLE public.' + table + ' (')
    await db.exec(schema.slice(start,schema.indexOf('\n);',start)+3))
  }
  await db.exec(schema.match(/CREATE FUNCTION public\.gridex_normalize_audit_context_v1\(\) RETURNS trigger[\s\S]*?\n\$\$;/)![0])
  await db.exec(schema.match(/CREATE TRIGGER audit_logs_normalize_context_v1 [^;]+;/)![0])
  const start = schema.indexOf('CREATE FUNCTION public.gridex_record_customer_contract_event_v1(')
  await db.exec(schema.slice(start, schema.indexOf('\n$$;',start)+5))
  await db.exec(read('supabase/migrations/20261020160633_customer_support_quota_atomic.sql'))
  await db.exec(read('supabase/migrations/20270120680702_portal_termination.sql'))
},30000)
beforeEach(async () => {
  await db.exec(`truncate customer_contract_events,customer_contracts,customer_cases,domain_events,event_outbox cascade;
    update customer_portal_identities set status='active';
    insert into customer_contracts(id,company_id,customer_id,customer_contract_reference,site_id,status,signed_at,actual_start_date,notice_days,binding_months)
    values ('${contract}','${company}','${customer}','contract_demo','${site}','active',now()-interval '2 months',current_date-30,14,0)`)
})
afterAll(async () => {await db.close()})
async function run(action='preview', end:string|null=null, override:Record<number,string|boolean>={}) {
  const args: (string|boolean|null)[] = [company,customer,client,identity,'contract_demo','facility_demo',action,end,'test-portal-command-123456',identity,false]
  const result = await db.query<{r:{status:string,end_date:string,case_reference:string}}>(
    'select public.gridex_portal_termination_v1($1,$2,$3,$4,$10,$11,$5,$6,$7,$8,$9) r',Object.assign(args,override))
  return result.rows[0].r
}
const counts = async () => (await db.query('select (select count(*)::int from customer_contract_events) events,(select count(*)::int from customer_cases) cases,(select count(*)::int from event_outbox) outgoing')).rows[0]
it('ger svenskt slutdatum och startar ordinarie händelse och slutflöde en gång',async () => {
  const preview=await run()
  const day=(await db.query<{d:string}>("select ((now() at time zone 'Europe/Stockholm')::date + 14)::text d")).rows[0].d
  expect(preview).toEqual({status:'available',end_date:day})
  expect(await counts()).toEqual({events:0,cases:0,outgoing:0})
  const receipt=await run('confirm',preview.end_date)
  expect(receipt).toEqual({status:'confirmed',end_date:day})
  expect(await run('confirm',preview.end_date,{8:'new-key-123456789'})).toEqual(receipt)
  expect(await counts()).toEqual({events:1,cases:0,outgoing:1})
})
it('kontrollerar bindningstiden igen under lås',async () => {
  const old=await run()
  await db.exec('update customer_contracts set binding_months=12')
  await expect(run('confirm',old.end_date)).rejects.toThrow('termination_date_changed')
  const later=await run()
  expect(later.end_date>old.end_date).toBe(true)
  expect((await run('confirm',later.end_date)).end_date).toBe(later.end_date)
})
it('återanvänder öppet ärende vid osäkra villkor, även efter nyckelbyte',async () => {
  await db.exec('update customer_contracts set notice_days=null,notice_months=null')
  expect(await run()).toEqual({status:'needs_review'})
  const result=await run('review')
  expect(result.case_reference).toMatch(/^support_case_/)
  expect(await run()).toEqual(result)
  expect(await run('review',null,{8:'another-request-key'})).toEqual(result)
  expect(await counts()).toEqual({events:0,cases:1,outgoing:0})
})
it('visar även uppsägningsärenden skapade av föregående webbversion',async () => {
  await db.query('select gridex_create_customer_support_case_v1($1,$2,$3,$4,$5,$6,$7,$8)',
    [company,customer,client,identity,'Begäran om uppsägning av elavtal','Avtalsreferens contract_demo\nAnläggningsreferens facility_demo\n\nJag vill säga upp avtalet.','contract','legacy'])
  expect((await run()).status).toBe('case')
  expect((await run('confirm','2030-01-01')).status).toBe('case')
  expect(await counts()).toEqual({events:0,cases:1,outgoing:0})
})
it('nekar fel bolag, kund, anläggning eller inaktiverad identitet',async () => {
  for(const key of [0,1,2,3,4,5,9]) await expect(run('review',null,{[key]:site})).rejects.toThrow('termination_scope')
  await db.exec("update customer_portal_identities set status='revoked'")
  await expect(run()).rejects.toThrow('termination_scope')
  expect(await counts()).toEqual({events:0,cases:0,outgoing:0})
})

it('nekar en API-klient från ett annat bolag även när kundens egna konto används',async () => {
  await db.query("insert into customer_portal_accounts values ($1,$2,$3,'active',true,'owner',$1,null,null)",[identity,company,customer])
  try {
    expect((await run('preview',null,{10:true})).status).toBe('available')
    await expect(run('preview',null,{2:foreignClient,10:true})).rejects.toThrow('termination_scope')
  } finally { await db.exec('truncate customer_portal_accounts') }
})
it('kontrollerar ägarrollen även när kontot hämtas ur customer_portal_accounts',async()=>{
  await db.query("insert into customer_portal_accounts values ($1,$2,$3,'active',true,'viewer',$1,null,null)",[identity,company,customer])
  await expect(run('preview',null,{10:true})).rejects.toThrow('termination_scope')
  await db.exec("update customer_portal_accounts set role='owner'")
  expect((await run('preview',null,{10:true})).status).toBe('available')
  await db.exec('update customer_portal_accounts set is_active=false')
  await expect(run('preview',null,{10:true})).rejects.toThrow('termination_scope')
})
