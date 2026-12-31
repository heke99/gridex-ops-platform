import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { mailTransportDigest, manualRequestDigest, type MailTransportClaim } from '@/lib/email/firstMailGate'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: vi.fn() } }))
// Hela vägen i databasen: avtalet skapar ett mejl, mejlet stoppas, ägaren godkänner och mejlet ligger i kö. Inget skickas.
const db = new PGlite()
const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = uuid(1), owner = uuid(3), binding = uuid(4), hold = 'first_mail_owner_consent_required'
const mail = (n: number, manual = false): MailTransportClaim => ({
  channel: manual ? 'manual_email' : 'customer_email', id: uuid(n), lock: uuid(n + 100),
  request: manual ? { id: uuid(10), owner: uuid(11), customer: uuid(9), site: uuid(12), type: 'facility_identifier_lookup', target: null } : undefined,
  to: 'recipient@example.invalid', from: 'sender@example.invalid', subject: 'Prov', html: '<p>Prov</p>', attachments: [],
})
const table = (item: MailTransportClaim) => item.channel === 'manual_email' ? 'manual_email_outbox' : 'tenant_email_outbox'
const as = async <T,>(role: string, actor: string, work: () => Promise<T>) => {
  await db.query("select set_config('app.actor',$1,false)", [actor]); await db.exec('set role ' + role)
  try { return await work() } finally { await db.exec('reset role') }
}
const row = async (item: MailTransportClaim) => (await db.query<Record<string, unknown>>('select * from ' + table(item) + ' where id=$1', [item.id])).rows[0]
const tasks = async (item: MailTransportClaim) => (await db.query<{ status: string; customer_id: string; title: string }>("select status,customer_id,title from customer_operation_tasks where metadata->>'outboxId'=$1", [item.id])).rows
async function enqueue(item: MailTransportClaim) {
  const values = [item.id, company, item.to, item.from, item.subject, item.html, '[]']
  if (item.channel === 'manual_email') await db.query(`insert into manual_email_outbox(id,company_id,status,to_email,from_email,subject,body_html,attachments,actual_recipient_email,external_delivery)
    values($1,$2,'queued',$3,$4,$5,$6,$7,$3,true)`, values)
  else await db.query(`with logged as (insert into communication_logs(id,company_id,customer_id,event_key,template_key,recipient_email)
      values(gen_random_uuid(),$2,$8,'contract.signature_requested','contract.signature_requested',$3) returning id)
    insert into tenant_email_outbox(id,company_id,status,email_type,to_email,from_email,subject,html_body,attachments,customer_id,communication_log_id)
    values($1,$2,'queued','contract.signature_requested',$3,$4,$5,$6,$7,$8,(select id from logged))`, [...values, uuid(9)])
}
/** Köns arbetare tar raden, frågar spärren och stoppar raden på samma sätt som i drift. */
async function work(item: MailTransportClaim) {
  const manual = item.channel === 'manual_email'
  await db.query(manual ? "update manual_email_outbox set status='sending',locked_by=$1 where id=$2 and status='queued'" : "update tenant_email_outbox set status='processing',lock_token=$1 where id=$2 and status='queued'", [item.lock, item.id])
  const answer = await as('service_role', owner, async () => (await db.query<{ a: string }>('select public.gridex_first_mail_transport_v1($1,$2,$3,$4,$5,$6) a',
    [company, item.channel, item.id, item.lock, mailTransportDigest(item), manualRequestDigest(item)])).rows[0].a)
  if (answer !== 'allowed') await db.query('update ' + table(item) + " set status='blocked_tenant_state',blocked_reason=$1,blocked_at=now()," + (manual ? 'locked_by' : 'lock_token') + '=null where id=$2', [answer, item.id])
  return answer
}
const review = (item: MailTransportClaim, actor = owner) => as('authenticated', actor, async () =>
  (await db.query<{ r: { binding: string; basis: string } }>('select public.gridex_review_first_mail_v1($1,$2,$3) r', [company, item.channel, item.id])).rows[0].r)
const approve = (item: MailTransportClaim, basis: string, actor = owner, yes = true, role = 'authenticated') => as(role, actor, async () =>
  (await db.query<{ a: string }>('select public.gridex_approve_first_mail_v1($1,$2,$3,$4,$5,$6) a', [company, item.channel, item.id, binding, basis, yes])).rows[0].a)
const overview = () => as('service_role', owner, async () => (await db.query<{ o: { ownerUserId: string; decisions: Record<string, unknown>[] } }>('select public.gridex_first_mail_overview_v1($1) o', [company])).rows[0].o)

beforeAll(async () => {
  await db.exec(`
    create role service_role; create role authenticated; create role anon;
    create schema auth; create schema gridex_ediel_readiness; create schema gridex_ediel_ack_replay;
    create function auth.uid() returns uuid language sql as $$select current_setting('app.actor')::uuid$$;
    create function auth.role() returns text language sql as $$select current_setting('role')$$;
    create function public.gridex_is_current_session_allowed() returns boolean language sql as $$select true$$;
    create function gridex_ediel_readiness.actor_is_super_admin_v1(actor uuid) returns boolean language sql as $$select actor='${owner}'$$;
    create function public.gridex_actor_has_company_permission(uuid,uuid,text) returns boolean language sql as $$select false$$;
    create function gridex_ediel_ack_replay.archive_member_v1(c uuid,actor uuid,strict_mode boolean) returns boolean
      language sql as $$select c='${company}' and actor='${owner}' and strict_mode$$;
    create table companies(id uuid primary key,is_active boolean,is_paused boolean,status text,operating_environment text,
      metadata jsonb, outbound_frozen boolean,outbound_frozen_channels text[],live_approved_at timestamptz default now(),
      live_ediel_enabled boolean default true,ediel_production_enabled boolean default true,ediel_production_status text default 'live');
    insert into companies values('${company}',true,false,'active','production','{}',false,'{}');
    create table company_memberships(id uuid primary key,company_id uuid,user_id uuid,accepted_at timestamptz,status text,
      is_active boolean,membership_role text,disabled_at timestamptz,suspended_at timestamptz,removed_at timestamptz);
    insert into company_memberships values('${uuid(100)}','${company}','${owner}',now(),'active',true,'owner');
    create table ediel_production_state(company_id uuid primary key,state text,configuration_snapshot_id uuid,
      readiness_check_id uuid,first_live_send_approved_at timestamptz,first_live_send_approved_by uuid);
    insert into ediel_production_state values('${company}','live','${uuid(101)}','${uuid(102)}',now(),'${owner}');
    ${readFileSync('supabase/migrations/20270120679289_first_z03_owner_consent.sql','utf8').split('-- Keep automation preferences')[0]}
    insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,
        live_approved_at,snapshot_id,readiness_id)
    select '${binding}',m.company_id,m.id,m.user_id,m.accepted_at,s.first_live_send_approved_at,s.configuration_snapshot_id,s.readiness_check_id
      from company_memberships m join ediel_production_state s using(company_id);
    create table platform_outbound_state(id boolean primary key,globally_frozen boolean,frozen_channels text[]);
    insert into platform_outbound_state values(true,false,'{}');
CREATE FUNCTION public.gridex_normalize_email(p_email text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public', 'auth', 'extensions'
    AS $$
  select nullif(lower(btrim(coalesce(p_email, ''))), '')
$$;
    create table customers(id uuid primary key,company_id uuid,email text,
      normalized_email text GENERATED ALWAYS AS (public.gridex_normalize_email(email)) STORED,
      merged_into_customer_id uuid,
      archived_at timestamp with time zone,
      anonymized_at timestamp with time zone);
    insert into customers values('${uuid(9)}','${company}','recipient@example.invalid');
    create table communication_logs(id uuid primary key,company_id uuid,customer_id uuid,metadata jsonb default '{}',recipient_email text,
      event_key text, template_key text, status text not null default 'queued', complained_at timestamptz);
    create table customer_sites(id uuid primary key, company_id uuid, customer_id uuid, facility_id text, grid_owner_ediel_id text,
      grid_owner_id uuid, selected_grid_owner_id uuid);
    insert into customer_sites values('${uuid(12)}','${company}','${uuid(9)}','site-a',null,null,null);
    insert into customer_sites values('${uuid(13)}','${company}','${uuid(9)}','site-b',null,null,null);
    create table grid_owner_information_requests(id uuid primary key,company_id uuid,grid_owner_id uuid,customer_id uuid default '${uuid(9)}',
      customer_site_id uuid default '${uuid(12)}',site_address_hash text,request_type text default 'facility_identifier_lookup',poa_id uuid,
      facility_id text,metering_point_id text,metadata jsonb default '{}',channel text default 'manual_email');
    insert into grid_owner_information_requests values('${uuid(10)}','${company}','${uuid(11)}');
    create table tenant_email_outbox(blocked_reason text, blocked_at timestamptz, company_status_snapshot text, last_error text, next_attempt_at timestamptz, updated_at timestamptz,id uuid primary key,company_id uuid,status text,email_type text,to_email text,from_email text,
      subject text,html_body text,attachments jsonb,lock_token uuid,sent_at timestamptz,provider_message_id text,delivery_uncertain_at timestamptz,
      communication_log_id uuid, customer_id uuid default '${uuid(9)}', attempts integer default 0);
    create table manual_email_outbox(blocked_reason text, blocked_at timestamptz, company_status_snapshot text, last_error text, last_error_code text, delivery_status text, next_attempt_at timestamptz, updated_at timestamptz,id uuid primary key,company_id uuid,status text,to_email text,from_email text,subject text,
      body_html text,attachments jsonb,locked_by text,sent_at timestamptz,provider_message_id text,delivery_uncertain_at timestamptz,
      actual_recipient_email text,external_delivery boolean,request_id uuid default '${uuid(10)}',
      recipient_resolution jsonb default '{"resolution_mode":"real_grid_owner_contact"}', attempts integer default 0);
    grant update,select on grid_owner_information_requests to authenticated;
    grant select,update on tenant_email_outbox,manual_email_outbox to service_role;
    ${readFileSync('supabase/migrations/20270120679294_first_mail_gate.sql','utf8')}
    ${readFileSync('supabase/migrations/20270120679298_contract_mail_complaint_guard.sql','utf8')}
    create table customer_operation_tasks(id uuid primary key default gen_random_uuid(),company_id uuid,customer_id uuid not null,task_type text,status text,
      priority text,title text,description text,metadata jsonb,resolved_at timestamptz,updated_at timestamptz);
    ${readFileSync('supabase/migrations/20270120680050_first_mail_approval_page.sql','utf8')}
  `)
}, 30000)
afterAll(() => db.close())

it.each([['kundens avtal', false], ['nätägaren', true]] as const)('mejlet till %s väntar, godkänns en gång och ligger sedan i kö', async (_, manual) => {
  await db.exec('begin')
  try {
    const item = mail(manual ? 21 : 20, manual)
    await enqueue(item)
    expect(await tasks(item)).toEqual([])
    expect(await work(item)).toBe(hold)
    expect(await tasks(item)).toEqual([{ status: 'open', customer_id: uuid(9), title: manual ? 'Första mejlet till nätägaren väntar på godkännande' : 'Första mejlet till kund väntar på godkännande' }])
    expect(await overview()).toEqual({ ownerUserId: owner, decisions: [] })
    const { basis } = await review(item)
    expect(await approve(item, basis)).toBe('queued')
    const queued = await row(item)
    expect(queued).toMatchObject({ status: 'queued', blocked_reason: null, attempts: 0, sent_at: null, provider_message_id: null })
    expect(await tasks(item)).toMatchObject([{ status: 'completed' }])
    // Dubbelklick: samma svar, samma beslut och orörd rad.
    expect(await approve(item, basis)).toBe('queued')
    expect(await row(item)).toEqual(queued)
    const { decisions } = await overview()
    expect(decisions).toHaveLength(1)
    expect(decisions[0]).toMatchObject({ outboxId: item.id, actorUserId: owner, acceptedAt: null })
    expect(decisions[0].approvedAt).toBeTruthy()
    // Nästa vanliga körning får skicka det. Provet stannar före leverantören.
    expect(await work(item)).toBe('allowed')
  } finally { await db.exec('rollback') }
})
it('utan ja, av fel person, av tjänstekontot och efter ändrat innehåll ligger mejlet kvar stoppat', async () => {
  const item = mail(22)
  await enqueue(item); await work(item)
  const { basis } = await review(item)
  await expect(approve(item, basis, owner, false)).rejects.toThrow('first_mail_owner_required')
  await expect(approve(item, basis, uuid(77))).rejects.toThrow('first_mail_owner_required')
  await expect(approve(item, basis, owner, true, 'service_role')).rejects.toThrow('permission denied')
  await expect(as('authenticated', owner, () => db.query('select public.gridex_first_mail_overview_v1($1)', [company]))).rejects.toThrow('permission denied')
  await db.query("update tenant_email_outbox set subject='Annat' where id=$1", [item.id])
  await expect(approve(item, basis)).rejects.toThrow('first_mail_review_changed')
  expect(await row(item)).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: hold })
  expect(await tasks(item)).toMatchObject([{ status: 'open' }])
  expect((await overview()).decisions).toEqual([])
})
it('ett ja häver aldrig ett stopp av annat skäl', async () => {
  await db.exec('begin')
  try {
    const item = mail(23)
    await enqueue(item); await work(item)
    const { basis } = await review(item)
    await db.query("update tenant_email_outbox set blocked_reason='outbound_frozen' where id=$1", [item.id])
    expect(await approve(item, basis)).toBe('held')
    expect(await row(item)).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'outbound_frozen' })
  } finally { await db.exec('rollback') }
})
it('ett mejl utan kund stoppas som förut, utan ärende', async () => {
  const item = mail(24)
  await enqueue(item)
  await db.query('update tenant_email_outbox set customer_id=null where id=$1', [item.id])
  await db.query("update tenant_email_outbox set status='blocked_tenant_state',blocked_reason=$1 where id=$2", [hold, item.id])
  expect(await tasks(item)).toEqual([])
})
it('ägaren kan inte godkänna ett annat bolags mejl, varken med dess bolag eller med det egna', async () => {
    const item = mail(25), other = uuid(2)
    await enqueue(item); await work(item)
    const { basis } = await review(item)
    await db.query("update tenant_email_outbox set company_id=$1 where id=$2", [other, item.id])
    for (const target of [other, company]) {
      await expect(as('authenticated', owner, () => db.query('select public.gridex_approve_first_mail_v1($1,$2,$3,$4,$5,true)', [target, item.channel, item.id, binding, basis]))).rejects.toThrow(/first_mail_/)
    }
    expect(await row(item)).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: hold })
    expect((await as('service_role', owner, async () => (await db.query<{ o: unknown }>('select public.gridex_first_mail_overview_v1($1) o', [other])).rows[0].o))).toEqual({ ownerUserId: null, decisions: [] })
})
