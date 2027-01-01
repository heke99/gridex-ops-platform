import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { mailTransportDigest, manualRequestDigest, type MailTransportClaim } from '@/lib/email/firstMailGate'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: vi.fn() } }))
// Hela vägen i databasen: avtalet skapar ett mejl, mejlet stoppas, ägaren godkänner och mejlet ligger i kö. Inget skickas.
const db = new PGlite()
const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = uuid(1), owner = uuid(3), binding = uuid(4), hold = 'first_mail_owner_consent_required', second = uuid(30), support = uuid(32)
const mail = (n: number, manual = false): MailTransportClaim => ({
  channel: manual ? 'manual_email' : 'customer_email', id: uuid(n), lock: uuid(n + 100),
  request: manual ? { id: uuid(10), owner: uuid(11), customer: uuid(9), site: uuid(12), type: 'facility_identifier_lookup', target: null } : undefined,
  to: 'recipient@example.invalid', from: 'sender@example.invalid', subject: 'Prov', html: '<p>Prov</p>', attachments: [],
})
const table = (item: MailTransportClaim) => item.channel === 'manual_email' ? 'manual_email_outbox' : 'tenant_email_outbox'
const as = async <T,>(role: string, actor: string, work: () => Promise<T>) => {
  await db.query("select set_config('app.actor',$1,false)", [actor]); await db.exec('set role ' + role)
  // I en avbruten transaktion återställs rollen när transaktionen rullas tillbaka.
  try { return await work() } finally { await db.exec('reset role').catch(() => undefined) }
}
const row = async (item: MailTransportClaim) => (await db.query<Record<string, unknown>>('select * from ' + table(item) + ' where id=$1', [item.id])).rows[0]
const tasks = async (item: MailTransportClaim) => (await db.query<{ status: string; customer_id: string; title: string }>("select status,customer_id,title from customer_operation_tasks where metadata->>'outboxId'=$1", [item.id])).rows
async function enqueue(item: MailTransportClaim, type = 'contract.signature_requested', customer = uuid(9)) {
  const values = [item.id, company, item.to, item.from, item.subject, item.html, '[]']
  if (item.channel === 'manual_email') await db.query(`insert into manual_email_outbox(id,company_id,status,to_email,from_email,subject,body_html,attachments,actual_recipient_email,external_delivery)
    values($1,$2,'queued',$3,$4,$5,$6,$7,$3,true)`, values)
  else await db.query(`with logged as (insert into communication_logs(id,company_id,customer_id,event_key,template_key,recipient_email)
      values(gen_random_uuid(),$2,$8,$9,$9,$3) returning id)
    insert into tenant_email_outbox(id,company_id,status,email_type,to_email,from_email,subject,html_body,attachments,customer_id,communication_log_id)
    values($1,$2,'queued',$9,$3,$4,$5,$6,$7,$8,(select id from logged))`, [...values, customer, type])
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
/** Leverantören tog emot mejlet och arbetaren sparar kvittot. */
const sent = (item: MailTransportClaim) => as('service_role', owner, () => db.query('update ' + table(item) + " set status='sent',sent_at=now(),provider_message_id='prov-'||id where id=$1", [item.id]))
/** Arbetaren lägger tillbaka raden i kön efter ett fel, som markOutboxFailed gör. */
const failed = (item: MailTransportClaim) => as('service_role', owner, () => db.query('update ' + table(item) + " set status='queued',attempts=attempts+1," + (item.channel === 'manual_email' ? 'locked_by' : 'lock_token') + '=null where id=$1', [item.id]))
const review = (item: MailTransportClaim, actor = owner) => as('authenticated', actor, async () =>
  (await db.query<{ r: { binding: string; basis: string } }>('select public.gridex_review_first_mail_v1($1,$2,$3) r', [company, item.channel, item.id])).rows[0].r)
const approve = (item: MailTransportClaim, basis: string, actor = owner, yes = true, role = 'authenticated') => as(role, actor, async () =>
  (await db.query<{ a: string }>('select public.gridex_approve_first_mail_v1($1,$2,$3,$4,$5,$6) a', [company, item.channel, item.id, binding, basis, yes])).rows[0].a)
const overview = (target = company) => as('service_role', owner, async () => (await db.query<{ o: { globallyFrozen: boolean; ownerUserId: string | null; decisions: Record<string, unknown>[] } }>('select public.gridex_first_mail_overview_v1($1) o', [target])).rows[0].o)

beforeAll(async () => {
  await db.exec(`
    create role service_role; create role authenticated; create role anon;
    create schema auth; create schema gridex_ediel_readiness; create schema gridex_ediel_ack_replay;
    create function auth.uid() returns uuid language sql as $$select current_setting('app.actor')::uuid$$;
    create function auth.role() returns text language sql as $$select current_setting('role')$$;
    create function public.gridex_is_current_session_allowed() returns boolean language sql as $$select true$$;
    create function gridex_ediel_readiness.actor_is_super_admin_v1(actor uuid) returns boolean language sql as $$select actor='${owner}'$$;
    create function public.canonical_actor_is_platform_admin(actor uuid) returns boolean language sql as $$select actor='${support}'$$;
    create function public.gridex_actor_has_company_permission(a uuid,c uuid,text) returns boolean language sql as $$select a='${second}' and c='${company}'$$;
    create function gridex_ediel_ack_replay.archive_member_v1(c uuid,actor uuid,strict_mode boolean) returns boolean
      language sql as $$select strict_mode and c='${company}' and actor in ('${owner}','${second}')$$;
    create table companies(id uuid primary key,is_active boolean,is_paused boolean,status text,operating_environment text,
      metadata jsonb, outbound_frozen boolean,outbound_frozen_channels text[],live_approved_at timestamptz default now(),
      live_ediel_enabled boolean default true,ediel_production_enabled boolean default true,ediel_production_status text default 'live',name text default 'Provbolaget');
    insert into companies values('${company}',true,false,'active','production','{}',false,'{}');
    create table company_memberships(id uuid primary key,company_id uuid,user_id uuid,accepted_at timestamptz,status text,
      is_active boolean,membership_role text,disabled_at timestamptz,suspended_at timestamptz,removed_at timestamptz);
    insert into company_memberships values('${uuid(100)}','${company}','${owner}',now(),'active',true,'owner');
    insert into company_memberships values('${uuid(103)}','${company}','${second}',now(),'active',true,'owner'),('${uuid(104)}','${company}','${uuid(31)}',now(),'active',true,'admin');
    create table ediel_production_state(company_id uuid primary key,state text,configuration_snapshot_id uuid,
      readiness_check_id uuid,first_live_send_approved_at timestamptz,first_live_send_approved_by uuid);
    insert into ediel_production_state values('${company}','live','${uuid(101)}','${uuid(102)}',now(),'${owner}');
    ${readFileSync('supabase/migrations/20270120679289_first_z03_owner_consent.sql','utf8').split('-- Keep automation preferences')[0]}
    insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,
        live_approved_at,snapshot_id,readiness_id)
    select '${binding}',m.company_id,m.id,m.user_id,m.accepted_at,s.first_live_send_approved_at,s.configuration_snapshot_id,s.readiness_check_id
      from company_memberships m join ediel_production_state s using(company_id) where m.user_id='${owner}';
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
      facility_id text,metering_point_id text,metadata jsonb default '{}',channel text default 'manual_email',
      status text default 'manual_email_queued',dispatch_status text,dispatch_error_code text,updated_at timestamptz);
    insert into grid_owner_information_requests values('${uuid(10)}','${company}','${uuid(11)}');
    create table tenant_email_outbox(created_at timestamptz default now(),blocked_reason text, blocked_at timestamptz, company_status_snapshot text, last_error text, next_attempt_at timestamptz, updated_at timestamptz,id uuid primary key,company_id uuid,status text,email_type text,to_email text,from_email text,
      subject text,html_body text,attachments jsonb,lock_token uuid,sent_at timestamptz,provider_message_id text,delivery_uncertain_at timestamptz,
      communication_log_id uuid, customer_id uuid default '${uuid(9)}', attempts integer default 0, failure_reason text);
    create table manual_email_outbox(created_at timestamptz default now(),blocked_reason text, blocked_at timestamptz, company_status_snapshot text, last_error text, last_error_code text, delivery_status text, next_attempt_at timestamptz, updated_at timestamptz,id uuid primary key,company_id uuid,status text,to_email text,from_email text,subject text,
      body_html text,attachments jsonb,locked_by text,sent_at timestamptz,provider_message_id text,delivery_uncertain_at timestamptz,
      actual_recipient_email text,external_delivery boolean,request_id uuid default '${uuid(10)}',
      recipient_resolution jsonb default '{"resolution_mode":"real_grid_owner_contact"}', attempts integer default 0, failed_at timestamptz);
    grant update,select on grid_owner_information_requests to authenticated;
    grant select,update on tenant_email_outbox,manual_email_outbox to service_role;
    ${readFileSync('supabase/migrations/20270120679294_first_mail_gate.sql','utf8')}
    ${readFileSync('supabase/migrations/20270120679298_contract_mail_complaint_guard.sql','utf8')}
    create table customer_operation_tasks(id uuid primary key default gen_random_uuid(),company_id uuid,customer_id uuid not null,task_type text,status text,
      priority text,title text,description text,metadata jsonb,resolved_at timestamptz,updated_at timestamptz);
    ${readFileSync('supabase/migrations/20270120680050_first_mail_approval_page.sql','utf8')}
    create table user_profiles(id uuid primary key,full_name text,email text);
    insert into user_profiles values('${owner}','Prov Ägare',null),('${second}','Andra Ägaren',null);
    create table audit_logs(request_id text,correlation_id text,resource_type text,resource_id text,actor_type text,actor_user_id uuid,company_id uuid,
      entity_type text,entity_id text,action text,old_values jsonb,new_values jsonb,metadata jsonb);
    ${readFileSync('supabase/migrations/20270120680051_first_send_owner_assignment.sql','utf8')}
    ${readFileSync('supabase/migrations/20270120680052_first_mail_never_stuck.sql','utf8')}
    ${readFileSync('supabase/migrations/20270120680520_stopped_mail_ways_out.sql','utf8')}
    ${readFileSync('supabase/migrations/20270120680570_platform_mail_freeze.sql','utf8')}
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
    expect(await overview()).toEqual({ globallyFrozen: false, ownerUserId: owner, decisions: [] })
    const { basis } = await review(item)
    expect(await approve(item, basis)).toBe('queued')
    const queued = await row(item)
    expect(queued).toMatchObject({ status: 'queued', blocked_reason: null, attempts: 0, sent_at: null, provider_message_id: null })
    expect(await tasks(item)).toMatchObject([{ status: 'open' }])
    // Dubbelklick: samma svar, samma beslut och orörd rad.
    expect(await approve(item, basis)).toBe('queued')
    expect(await row(item)).toEqual(queued)
    const { decisions } = await overview()
    expect(decisions).toHaveLength(1)
    expect(decisions[0]).toMatchObject({ outboxId: item.id, actorUserId: owner, acceptedAt: null })
    expect(decisions[0].approvedAt).toBeTruthy()
    // Nästa vanliga körning får skicka det. Provet stannar före leverantören.
    expect(await work(item)).toBe('allowed')
    await sent(item)
    expect(await tasks(item)).toMatchObject([{ status: 'completed' }])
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
    expect((await as('service_role', owner, async () => (await db.query<{ o: unknown }>('select public.gridex_first_mail_overview_v1($1) o', [other])).rows[0].o))).toEqual({ globallyFrozen: false, ownerUserId: null, decisions: [] })
})

const assign = (membership: string, actor = owner, yes = true, role = 'authenticated') => as(role, actor, async () =>
  (await db.query<{ a: string }>('select public.gridex_assign_first_send_owner_v1($1,$2,$3) a', [company, membership, yes])).rows[0].a)
const view = (actor = owner, target = company) => as('authenticated', actor, async () => (await db.query<{ v: Record<string, unknown> }>('select public.gridex_first_send_owner_view_v1($1) v', [target])).rows[0].v)
const current = async () => (await db.query<{ b: string; a: string }>('select binding_id b,actor_id a from gridex_first_z03.assigned_owner_v1($1)', [company])).rows[0]
const yes = async (item: MailTransportClaim, actor = owner) => {
  const { binding: held, basis } = await review(item, actor)
  return as('authenticated', actor, async () => (await db.query<{ a: string }>('select public.gridex_approve_first_mail_v1($1,$2,$3,$4,$5,true) a', [company, item.channel, item.id, held, basis])).rows[0].a)
}
const state = async (item: MailTransportClaim) => (await overview()).decisions.find(d => d.outboxId === item.id)?.state
const isolated = (name: string, run: () => Promise<void>) => it(name, async () => { await db.exec('begin'); try { await run() } finally { await db.exec('rollback') } })
const refused = async (work: () => Promise<unknown>, reason: string) => {
  await db.exec('savepoint nekad')
  await expect(work().finally(() => db.exec('rollback to savepoint nekad'))).rejects.toThrow(reason)
}

isolated('hela kedjan utan Ediel live: ingen utsedd, superadmin utser, stopp, ja, fel före anropet, nytt försök, skickat, nästa kund utan stopp', async () => {
  await db.exec("delete from gridex_first_z03.owner_bindings; delete from ediel_production_state; update companies set live_ediel_enabled=false,ediel_production_enabled=false,ediel_production_status='draft',live_approved_at=null")
  const first = mail(40), next = mail(41)
  await enqueue(first)
  expect(await work(first)).toBe(hold)
  await refused(() => review(first), 'first_mail_owner_required')
  expect((await overview()).ownerUserId).toBeNull()
  expect(await view()).toMatchObject({ currentMembershipId: null, startsOver: false, candidates: [{ membershipId: uuid(103), name: 'Andra Ägaren', self: false }, { membershipId: uuid(100), name: 'Prov Ägare', self: true }] })
  expect(await assign(uuid(100))).toBe('assigned')
  expect(await yes(first)).toBe('queued')
  // Nyckeln till leverantören saknas: arbetaren stannar innan spärren tillfrågas och lägger tillbaka raden.
  await db.query("update tenant_email_outbox set status='processing',lock_token=$1 where id=$2", [first.lock, first.id])
  await failed(first)
  expect(await row(first)).toMatchObject({ status: 'queued', attempts: 1 })
  expect(await tasks(first)).toMatchObject([{ status: 'open' }])
  expect(await work(first)).toBe('allowed')
  await sent(first)
  expect(await state(first)).toBe('sent')
  expect(await tasks(first)).toMatchObject([{ status: 'completed' }])
  await enqueue(next)
  expect(await work(next)).toBe('allowed')
  // Första anmälan kräver fortfarande drift.
  expect((await db.query('select * from gridex_first_z03.current_owner_v1($1)', [company])).rows).toEqual([])
})
isolated('försvinner spärrens svar släpps reservationen, och mejlet kan godkännas igen', async () => {
  const item = mail(42); await enqueue(item); await work(item); await yes(item)
  expect(await work(item)).toBe('allowed')
  // Arbetaren fick aldrig svaret och stoppar raden utan att anropa leverantören.
  await db.query("update tenant_email_outbox set status='blocked_tenant_state',blocked_reason='mail_delivery_unverified',lock_token=null where id=$1", [item.id])
  expect(await tasks(item)).toMatchObject([{ status: 'open', title: 'Mejlet till kund har stannat' }])
  expect(await yes(item)).toBe('queued')
  expect(await work(item)).toBe('allowed')
})
isolated('ett oklart svar från leverantören skickas aldrig om av sig självt, men kan redas ut', async () => {
  const item = mail(43), other = mail(44); await enqueue(item); await work(item); await yes(item)
  expect(await work(item)).toBe('allowed')
  await failed(item)
  expect(await row(item)).toMatchObject({ status: 'delivery_uncertain', next_attempt_at: null })
  expect(await state(item)).toBe('unclear')
  expect(await tasks(item)).toMatchObject([{ status: 'open', title: 'Leveransen av mejlet till kund är oklar' }])
  await refused(() => yes(item), 'first_mail_review_changed')
  await enqueue(other); expect(await work(other)).toBe(hold)
  await refused(() => yes(other), 'first_mail_already_reserved')
  // Support har granskat och väljer att skicka igen. Samma rad och samma leveransnyckel.
  await db.query("update tenant_email_outbox set status='queued',delivery_uncertain_at=null where id=$1", [item.id])
  expect(await work(item)).toBe('allowed')
  await sent(item)
  expect(await yes(other)).toBe('queued')
  expect(await work(other)).toBe('allowed')
})
isolated('ett kvitto som kommer efter granskningen öppnar för nästa kund', async () => {
  const item = mail(45), next = mail(46); await enqueue(item); await work(item); await yes(item); await work(item); await failed(item)
  await sent(item)
  expect(await state(item)).toBe('sent')
  await enqueue(next)
  expect(await work(next)).toBe('allowed')
})
isolated('två kunder signerar innan den första bekräftelsen har gått ut: båda får bekräftelse och ångerinformation', async () => {
  await db.query("insert into customers values($1,$2,'andra@example.invalid')", [uuid(14), company])
  let n = 50
  for (const type of ['contract.confirmation_sent', 'contract.cooling_off_sent']) {
    const a = mail(n++), b = { ...mail(n++), to: 'andra@example.invalid' }
    await enqueue(a, type); await enqueue(b, type, uuid(14))
    expect(await work(a)).toBe(hold); expect(await work(b)).toBe(hold)
    await yes(a)
    // Den andra kan inte gå före ett godkänt mejl som är på väg.
    expect(await work(a)).toBe('allowed'); await sent(a)
    expect(await tasks(b)).toMatchObject([{ status: 'open', customer_id: uuid(14) }])
    // Inget släpps av sig självt, och ett ja gäller bara det lästa innehållet.
    await db.query("update tenant_email_outbox set status='queued',blocked_reason=null where id=$1", [b.id])
    expect(await work(b)).toBe(hold)
    const { basis } = await review(b)
    await refused(() => approve(b, basis, uuid(77)), 'first_mail_owner_required')
    await db.exec('savepoint text')
    await db.query("update tenant_email_outbox set subject='Annat' where id=$1", [b.id])
    await refused(() => approve(b, basis), 'first_mail_review_changed')
    await db.exec('rollback to savepoint text')
    expect(await approve(b, basis)).toBe('queued')
    expect(await approve(b, basis)).toBe('queued')
    expect(await state(b)).toBe('queued')
    expect(await work(b)).toBe('allowed'); await sent(b)
    expect((await row(b)).status).toBe('sent')
    expect(await tasks(b)).toMatchObject([{ status: 'completed' }])
  }
})
isolated('ändras innehållet efter ja:et stoppas mejlet även när det första är skickat', async () => {
  const a = mail(60), b = mail(61); await enqueue(a); await enqueue(b); await work(a); await work(b); await yes(a); await work(a); await sent(a); await yes(b)
  await db.query("update tenant_email_outbox set subject='Annat' where id=$1", [b.id])
  expect(await work({ ...b, subject: 'Annat' })).toBe(hold)
})
isolated('försök före stoppet hindrar inte ett ja, men ett äldre mejl med okänt utfall godkänns aldrig', async () => {
  const item = mail(62), old = mail(63)
  await enqueue(item); await db.query('update tenant_email_outbox set attempts=2 where id=$1', [item.id])
  await work(item)
  expect(await yes(item)).toBe('queued')
  await enqueue(old); await db.query("update tenant_email_outbox set attempts=1,created_at=now()-interval '2 days' where id=$1", [old.id])
  await db.query("update tenant_email_outbox set status='blocked_tenant_state',blocked_reason=$2 where id=$1", [old.id, hold])
  await refused(() => review(old), 'first_mail_delivery_unverified')
})
isolated('ärendet öppnas igen om det stängs medan mejlet väntar', async () => {
  const item = mail(64); await enqueue(item); await work(item)
  const close = () => db.query("update customer_operation_tasks set status='done',resolved_at=now() where metadata->>'outboxId'=$1", [item.id])
  await close(); expect(await tasks(item)).toMatchObject([{ status: 'open' }])
  await yes(item); await close(); expect(await tasks(item)).toMatchObject([{ status: 'open' }])
  await work(item); await sent(item); expect(await tasks(item)).toMatchObject([{ status: 'completed' }])
})
isolated('bara en superadmin i egen session utser, bara en aktiv ägare i bolaget kan väljas, och valet loggas', async () => {
  const log = async () => (await db.query<Record<string, unknown>>('select actor_user_id,old_values,new_values from audit_logs')).rows
  await refused(() => assign(uuid(103), second), 'first_send_owner_superadmin_required')
  await refused(() => view(second), 'first_send_owner_superadmin_required')
  await refused(() => assign(uuid(103), owner, true, 'service_role'), 'permission denied')
  await refused(() => assign(uuid(103), owner, false), 'first_send_owner_confirmation_required')
  await refused(() => assign(uuid(104)), 'first_send_owner_not_available')
  await db.query("insert into company_memberships values($1,$2,$3,now(),'active',true,'owner')", [uuid(105), uuid(2), owner])
  await refused(() => assign(uuid(105)), 'first_send_owner_not_available')
  expect(await log()).toEqual([])
  expect(await assign(uuid(103))).toBe('assigned')
  expect(await assign(uuid(103))).toBe('unchanged')
  expect(await log()).toEqual([{ actor_user_id: owner, old_values: { ownerUserId: owner }, new_values: { ownerUserId: second } }])
  expect(await view()).toMatchObject({ currentMembershipId: uuid(103), currentName: 'Andra Ägaren' })
  // Den som är utsedd nu godkänner. Den förra kan inte.
  const item = mail(65); await enqueue(item); await work(item)
  await refused(() => review(item), 'first_mail_owner_required')
  expect(await yes(item, second)).toBe('queued')
})
isolated('samma utsedda gäller den första anmälan och överlever en ny driftsättning, men inte ett avslutat medlemskap', async () => {
  const z03 = async () => (await db.query<{ a: string }>('select actor_id a from gridex_first_z03.current_owner_v1($1)', [company])).rows
  await assign(uuid(103))
  const before = await current()
  expect(await z03()).toEqual([{ a: second }])
  await db.exec('update ediel_production_state set configuration_snapshot_id=gen_random_uuid(),readiness_check_id=gen_random_uuid(),first_live_send_approved_at=now()')
  expect(await current()).toEqual(before)
  expect(await z03()).toEqual([{ a: second }])
  await db.exec("update ediel_production_state set state='paused'")
  expect(await z03()).toEqual([])
  expect(await current()).toEqual(before)
  await db.query('update company_memberships set is_active=false where id=$1', [uuid(103)])
  await db.query('update company_memberships set is_active=true where id=$1', [uuid(103)])
  expect(await current()).toBeUndefined()
})
isolated('byts den utsedda innan mejlet har gått ut behöver den nya godkänna det', async () => {
  const item = mail(66); await enqueue(item); await work(item); await yes(item)
  await assign(uuid(103))
  expect(await work(item)).toBe(hold)
  expect(await yes(item, second)).toBe('queued')
  expect(await work(item)).toBe('allowed')
})
isolated('ett godkänt mejl som gett upp utan att nå leverantören låser inte nästa', async () => {
  const item = mail(67), next = mail(68); await enqueue(item); await work(item); await yes(item)
  await db.query("update tenant_email_outbox set status='failed',attempts=5 where id=$1", [item.id])
  expect(await tasks(item)).toMatchObject([{ status: 'open', title: 'Mejlet till kund kunde inte skickas' }])
  await enqueue(next); await work(next)
  expect(await yes(next)).toBe('queued')
  expect(await work(next)).toBe('allowed')
})

/** Arbetaren stoppar raden när leverantören har svarat nej, som i emailOutbox och manualEmailOutbox. */
const refuse = (item: MailTransportClaim, reason: string) => as('service_role', owner, () => db.query('update ' + table(item) + " set status='blocked_tenant_state',blocked_reason=$2,blocked_at=now()," + (item.channel === 'manual_email' ? 'locked_by' : 'lock_token') + '=null where id=$1', [item.id, reason]))
const press = (what: 'cancel_mail' | 'retry_stopped_mail', item: MailTransportClaim, actor = support, confirm = true, role = 'authenticated', target = company) => as(role, actor, async () =>
  (await db.query<{ a: string }>(`select public.gridex_${what}_v1($1,$2,$3,$4) a`, [target, item.channel, item.id, confirm])).rows[0].a)
const stopped = (actor = support) => as('authenticated', actor, async () => (await db.query<{ v: { total: number; mails: Record<string, unknown>[] } }>('select public.gridex_stopped_mail_v1() v')).rows[0].v)
const logged = async () => (await db.query<Record<string, unknown>>('select action,actor_user_id,company_id,entity_id,old_values from audit_logs order by action')).rows

for (const manual of [false, true]) {
  const name = manual ? 'nätägaren' : 'kund'
  isolated(`leverantörens nej till mejlet till ${name} släpper reservationen, säger varför och låser inte nästa mejl`, async () => {
    const item = mail(manual ? 71 : 70, manual), other = mail(manual ? 73 : 72, manual)
    await enqueue(item); await work(item); await yes(item)
    expect(await work(item)).toBe('allowed')
    await refuse(item, 'mail_sender_not_approved')
    expect(await row(item)).toMatchObject({ status: 'blocked_tenant_state', attempts: 0 })
    expect(await tasks(item)).toMatchObject([{ status: 'open', title: `Mejlet till ${name} kunde inte skickas` }])
    expect((await db.query<{ d: string }>("select description d from customer_operation_tasks where metadata->>'outboxId'=$1", [item.id])).rows[0].d).toContain('avsändaren inte är godkänd')
    expect(await state(item)).toBe('stopped')
    expect((await db.query('select reserved_claim from gridex_first_mail.decisions')).rows).toEqual([{ reserved_claim: null }])
    expect((await db.query('select * from gridex_first_mail.open_calls')).rows).toEqual([])
    // Ett annat mejl av samma slag kan godkännas och skickas.
    await db.exec('savepoint andra')
    await enqueue(other); expect(await work(other)).toBe(hold)
    expect(await yes(other)).toBe('queued'); expect(await work(other)).toBe('allowed')
    await db.exec('rollback to savepoint andra')
    // När felet är rättat går samma mejl iväg efter ett klick, utan nytt godkännande.
    expect(await press('retry_stopped_mail', item)).toBe('queued')
    expect(await press('retry_stopped_mail', item)).toBe('unchanged')
    expect(await work(item)).toBe('allowed'); await sent(item)
    expect(await state(item)).toBe('sent')
    expect(await logged()).toMatchObject([{ action: 'mail_retried', actor_user_id: support, company_id: company, entity_id: item.id, old_values: { reason: 'mail_sender_not_approved' } }])
  })
  isolated(`support avbryter ett oklart mejl till ${name}: det loggas en gång, ärendet stängs och ett nytt kan skickas`, async () => {
    const item = mail(manual ? 75 : 74, manual), next = mail(manual ? 77 : 76, manual)
    await enqueue(item); await work(item); await yes(item); await work(item); await failed(item)
    expect(await row(item)).toMatchObject({ status: 'delivery_uncertain' })
    await enqueue(next); expect(await work(next)).toBe(hold)
    await refused(() => yes(next), 'first_mail_already_reserved')
    expect(await press('cancel_mail', item)).toBe('cancelled')
    const after = await row(item)
    expect(after).toMatchObject(manual ? { status: 'failed', last_error_code: 'cancelled_by_support' } : { status: 'cancelled', failure_reason: 'cancelled_by_support' })
    expect(await press('cancel_mail', item)).toBe('unchanged')
    expect(await row(item)).toEqual(after)
    expect(await state(item)).toBe('cancelled')
    expect(await tasks(item)).toMatchObject([{ status: 'cancelled' }])
    expect(await logged()).toMatchObject([{ action: 'mail_cancelled', actor_user_id: support, company_id: company, entity_id: item.id }])
    if (manual) expect((await db.query('select status,dispatch_status from grid_owner_information_requests')).rows).toEqual([{ status: 'needs_review', dispatch_status: 'failed' }])
    else expect((await db.query("select status from communication_logs where id=$1", [after.communication_log_id])).rows).toEqual([{ status: 'cancelled' }])
    expect(await yes(next)).toBe('queued')
    expect(await work(next)).toBe('allowed')
  })
}
isolated('avbryta och skicka igen kräver support i egen session, rätt bolag och ett mejl som säkert inte är skickat', async () => {
  const item = mail(78); await enqueue(item); await work(item); await yes(item); await work(item)
  for (const what of ['cancel_mail', 'retry_stopped_mail'] as const) {
    await refused(() => press(what, item, second), 'mail_support_required')
    await refused(() => press(what, item, support, true, 'service_role'), 'permission denied')
    await refused(() => press(what, item, support, false), 'mail_confirmation_required')
    await refused(() => press(what, item, support, true, 'authenticated', uuid(2)), 'mail_not_found')
  }
  await refused(() => stopped(second), 'mail_support_required')
  // Skickas just nu, och sedan skickat.
  await refused(() => press('cancel_mail', item), 'mail_not_cancellable')
  await failed(item)
  await refused(() => press('retry_stopped_mail', item), 'mail_not_retryable')
  await sent(item)
  await refused(() => press('cancel_mail', item), 'mail_not_cancellable')
  // Mejl om lösenord har ett eget flöde.
  const own = mail(79); await enqueue(own, 'password_reset')
  await refused(() => press('cancel_mail', own), 'mail_not_found')
  expect(await logged()).toEqual([])
})
isolated('ett mejl som stannade när kontrollen inte nåddes syns för support och går vidare, men aldrig förbi ägarens ja', async () => {
  await db.exec('delete from tenant_email_outbox; delete from manual_email_outbox')
  const item = mail(80), held = mail(81); await enqueue(item)
  await db.query("update tenant_email_outbox set status='processing',lock_token=$2 where id=$1", [item.id, item.lock])
  await refuse(item, 'mail_delivery_unverified')
  await enqueue(held, 'contract.confirmation_sent'); await work(held)
  expect(await stopped()).toMatchObject({ total: 2, mails: expect.arrayContaining([
    expect.objectContaining({ id: item.id, companyName: 'Provbolaget', reason: 'mail_delivery_unverified', canRetry: true, canCancel: true }),
    expect.objectContaining({ id: held.id, reason: hold, canRetry: false, canCancel: true }),
  ]) })
  expect(JSON.stringify(await stopped())).not.toMatch(/example\.invalid|<p>/)
  await refused(() => press('retry_stopped_mail', held), 'mail_not_retryable')
  expect(await press('retry_stopped_mail', item)).toBe('queued')
  expect(await stopped()).toMatchObject({ total: 2, mails: [{ id: held.id, canRetry: false }, { id: item.id, reason: 'queued', canRetry: false }] })
  expect(await work(item)).toBe(hold)
})
isolated('leverantörens nej efter ett tidigare oklart försök visas som oklart och kan inte skickas igen av misstag', async () => {
  await db.exec('delete from tenant_email_outbox; delete from manual_email_outbox')
  const item = mail(82); await enqueue(item); await work(item); await yes(item); await work(item)
  await db.query("update gridex_first_mail.open_calls set claim='flera'")
  await refuse(item, 'mail_content_rejected')
  expect(await tasks(item)).toMatchObject([{ status: 'open', title: 'Leveransen av mejlet till kund är oklar' }])
  expect(await stopped()).toMatchObject({ mails: [{ reason: 'unclear', canRetry: false, canCancel: true }] })
  await refused(() => press('retry_stopped_mail', item), 'mail_not_retryable')
})
isolated('sida två nås även efter 50 oklara mejl, kön får aldrig en extra skicka-knapp', async () => {
  await db.exec('delete from tenant_email_outbox; delete from manual_email_outbox')
  for (let i=100; i<150; i++) {
    await enqueue(mail(i))
    await db.query("update tenant_email_outbox set status='delivery_uncertain',provider_message_id='receipt' where id=$1", [mail(i).id])
  }
  const last = mail(150)
  await enqueue(last)
  expect((await stopped()).mails).toHaveLength(50)
  const next = await as('authenticated', support, async () => (await db.query<{ v: { total: number; mails: Record<string, unknown>[] } }>('select public.gridex_stopped_mail_v1(2) v')).rows[0].v)
  expect(next).toMatchObject({ total: 51, mails: [{ id: last.id, reason: 'queued', canCancel: true, canRetry: false }] })
  expect(await press('cancel_mail', last)).toBe('cancelled')
})
isolated('ett vanligt kundmejl efter första utskicket visar att kön själv försöker igen efter ett avbrott', async () => {
  const first = mail(411), next = mail(412)
  await enqueue(first); await work(first); await yes(first); await work(first); await sent(first)
  await enqueue(next); expect(await work(next)).toBe('allowed')
  await failed(next)
  expect((await stopped()).mails.find(m => m.id === next.id)).toMatchObject({ reason: 'retry_pending', canRetry: false, canCancel: true })
  expect(await press('retry_stopped_mail', next)).toBe('unchanged')
})

for (const manual of [false, true]) {
  isolated(`Plattformsstopp för ${manual ? 'nätägare' : 'kund'} gäller även efter ägarens ja. Öppning ger inget godkännande.`, async () => {
    const item = mail(manual ? 91 : 90, manual)
    await db.exec('update platform_outbound_state set globally_frozen=true')
    await enqueue(item)
    expect(await overview()).toEqual({ globallyFrozen: true, ownerUserId: owner, decisions: [] })
    expect(await work(item)).toBe('outbound_frozen')
    expect(await row(item)).toMatchObject({ sent_at: null, provider_message_id: null })
    await db.exec('update platform_outbound_state set globally_frozen=false')
    expect(await overview()).toEqual({ globallyFrozen: false, ownerUserId: owner, decisions: [] })
    // Simulera ett nytt köjobb. Öppningen flyttar aldrig mejlet åt oss.
    const next = mail(manual ? 93 : 92, manual)
    await enqueue(next)
    expect(await work(next)).toBe(hold)
    expect(await yes(next)).toBe('queued')
    await db.exec('update platform_outbound_state set globally_frozen=true')
    expect(await work(next)).toBe('outbound_frozen')
    expect(await row(next)).toMatchObject({ sent_at: null, provider_message_id: null })
    expect(await overview()).toMatchObject({ globallyFrozen: true, decisions: [{ outboxId: next.id, state: 'stopped' }] })
    expect(await overview(uuid(2))).toEqual({ globallyFrozen: true, ownerUserId: null, decisions: [] })
    await db.exec('delete from platform_outbound_state')
    expect((await overview()).globallyFrozen).toBe(true)
  })
}
