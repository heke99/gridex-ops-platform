import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { mailTransportBlocker, mailTransportDigest, manualRequestDigest, type MailTransportClaim } from '@/lib/email/firstMailGate'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
const db = new PGlite()
const uuid = (n: number) => '00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const company = uuid(1), other = uuid(2), owner = uuid(3), binding = uuid(4)
const mail = (id: number, manual = false): MailTransportClaim => ({
  channel: manual ? 'manual_email' : 'customer_email', id: uuid(id), lock: uuid(id + 100),
  request: manual ? { id:uuid(10),owner:uuid(11),customer:uuid(9),site:uuid(12),type:'facility_identifier_lookup',target:null } : undefined,
  to: 'recipient@example.invalid', from: 'sender@example.invalid',
  subject: 'Prov åäö', html: '<div>Prov</div>', attachments: [{ filename:'test.csv', content:'YWJj' }],
})
const table = (item:MailTransportClaim) => item.channel === 'manual_email' ? 'manual_email_outbox' : 'tenant_email_outbox'
async function check(item:MailTransportClaim, tenant=company) {
  await db.exec('set role service_role')
  try {
    const { rows } = await db.query<{answer:string}>('select public.gridex_first_mail_transport_v1($1,$2,$3,$4,$5,$6) answer',
      [tenant,item.channel,item.id,item.lock,mailTransportDigest(item),manualRequestDigest(item)])
    return rows[0].answer
  } finally { await db.exec('reset role') }
}
async function confirm(item:MailTransportClaim, actor=owner, beforeClick?:()=>Promise<unknown>, doubleClick=false) {
  await db.query("select set_config('app.actor',$1,false)", [actor])
  await db.exec('set role authenticated')
  try {
    const { rows } = await db.query<{review:{binding:string,basis:string}}>('select public.gridex_review_first_mail_v1($1,$2,$3) review',
      [company,item.channel,item.id])
    expect(rows[0].review.binding).toBe(binding)
    expect(JSON.stringify(rows)).not.toContain('example.invalid')
    await beforeClick?.()
    const click=async()=>(await db.query<{ok:boolean}>('select public.gridex_confirm_first_mail_v1($1,$2,$3,$4,$5,true) ok',
      [company,item.channel,item.id,binding,rows[0].review.basis])).rows[0].ok
    if(doubleClick) expect(await click()).toBe(true)
    return await click()
  } finally { await db.exec('reset role') }
}
async function claim(item:MailTransportClaim) {
  if(item.channel==='manual_email') await db.query("update manual_email_outbox set status='sending',locked_by=$1 where id=$2",[item.lock,item.id])
  else await db.query("update tenant_email_outbox set status='processing',lock_token=$1 where id=$2",[item.lock,item.id])
}

async function enqueue(item:MailTransportClaim, tenant=company, type='contract.confirmation_sent', customer=uuid(9)) {
  const values=[item.id,tenant,item.to,item.from,item.subject,item.html,JSON.stringify(item.attachments)]
  if(item.channel==='manual_email') await db.query(`insert into manual_email_outbox
    (id,company_id,status,to_email,from_email,subject,body_html,attachments,actual_recipient_email,external_delivery,request_id)
    values($1,$2,'queued',$3,$4,$5,$6,$7,$3,true,$8)`,[...values,item.request!.id])
  else await db.query(`with logged as (
      insert into communication_logs(id,company_id,customer_id,event_key,template_key,recipient_email)
        values(gen_random_uuid(),$2,$9,$8,$8,$3) returning id)
    insert into tenant_email_outbox
    (id,company_id,status,email_type,to_email,from_email,subject,html_body,attachments,customer_id,communication_log_id)
    values($1,$2,'queued',$8,$3,$4,$5,$6,$7,$9,(select id from logged))`,[...values,type,customer])
}
async function receipt(item:MailTransportClaim) {
  await db.exec('set role service_role')
  try {
    await db.query("update "+table(item)+" set status='sent',sent_at=now(),provider_message_id='synthetic',attachments='[]' where id=$1",[item.id])
  } finally { await db.exec('reset role') }
}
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
    ${readFileSync('supabase/migrations/20270120679288_first_z03_owner_consent.sql','utf8').split('-- Keep automation preferences')[0]}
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
    create table tenant_email_outbox(id uuid primary key,company_id uuid,status text,email_type text,to_email text,from_email text,
      subject text,html_body text,attachments jsonb,lock_token uuid,sent_at timestamptz,provider_message_id text,delivery_uncertain_at timestamptz,
      communication_log_id uuid, customer_id uuid default '${uuid(9)}', attempts integer default 0);
    create table manual_email_outbox(id uuid primary key,company_id uuid,status text,to_email text,from_email text,subject text,
      body_html text,attachments jsonb,locked_by text,sent_at timestamptz,provider_message_id text,delivery_uncertain_at timestamptz,
      actual_recipient_email text,external_delivery boolean,request_id uuid default '${uuid(10)}',
      recipient_resolution jsonb default '{"resolution_mode":"real_grid_owner_contact"}', attempts integer default 0);
    grant update,select on grid_owner_information_requests to authenticated;
    grant select,update on tenant_email_outbox,manual_email_outbox to service_role;
    ${readFileSync('supabase/migrations/20270120679293_first_mail_gate.sql','utf8')}
    ${readFileSync('supabase/migrations/20270120679298_contract_mail_complaint_guard.sql','utf8')}
  `)
  for(const item of [mail(5),mail(6),mail(7,true),mail(8,true),mail(15),mail(16,true)]) {
    await enqueue(item)
  }
},30000)
afterAll(()=>db.close())

const invitation = 'contract.signature_requested'
const recipient = 'recipient@example.invalid'
const wrong = 'different@example.invalid'

it.each(['contract.signature_requested','contract.confirmation_sent','contract.cooling_off_sent'])(
  'checks the linked log at review, owner confirmation and both transport gates for %s', async purpose => {
    await db.exec('begin')
    try {
      const item=mail(801), next=mail(802)
      await enqueue(item, company, purpose)
      const args=[company,item.channel,item.id]
      const review='select public.gridex_review_first_mail_v1($1,$2,$3) as review'
      const click='select public.gridex_confirm_first_mail_v1($1,$2,$3,$4,$5,true)'
      await db.exec(`set local app.actor='${owner}'; set local role authenticated`)
      const {rows}=await db.query<{review:{basis:string}}>(review,args)
      expect(rows[0].review.basis).toMatch(/^[a-f0-9]{64}$/)
      await db.exec('reset role')
      const changes=[
        'complained_at=now()', "status='complained'", "event_key='contract.other'",
        'company_id=gen_random_uuid()', 'customer_id=gen_random_uuid()', 'id=gen_random_uuid()', 'no_log',
      ]
      const change=(id:string,expr:string)=>expr==='no_log'
        ? db.query('update tenant_email_outbox set communication_log_id=null where id=$1',[id])
        : db.query(`update communication_logs set ${expr}
        where id=(select communication_log_id from tenant_email_outbox where id=$1)`,[id])
      for(const expr of changes){
        await db.exec('savepoint original')
        await change(item.id,expr)
        for(const beforeClick of [false,true]){
          await db.exec('savepoint refused; set local role authenticated')
          await expect(db.query(beforeClick ? click : review, beforeClick ? [...args,binding,rows[0].review.basis] : args))
            .rejects.toThrow('first_mail_review_changed')
          await db.exec('rollback to refused; release refused')
        }
        expect((await db.query('select 1 from gridex_first_mail.decisions where outbox_id=$1',[item.id])).rows).toEqual([])
        await db.exec('rollback to original; release original')
      }
      expect(await confirm(item)).toBe(true)
      await claim(item)
      for(const expr of changes){
        await db.exec('savepoint before_transport')
        await change(item.id,expr)
        expect(await check(item)).toBe('mail_delivery_unverified')
        expect((await db.query('select reserved_claim,accepted_at from gridex_first_mail.decisions where outbox_id=$1',[item.id])).rows)
          .toEqual([{reserved_claim:null,accepted_at:null}])
        await db.exec('rollback to before_transport; release before_transport')
      }
      expect(await check(item)).toBe('allowed')
      await receipt(item)
      await enqueue(next,company,purpose)
      await claim(next)
      await db.exec('savepoint after_receipt')
      await change(next.id,'complained_at=now()')
      expect(await check(next)).toBe('mail_delivery_unverified')
      await db.exec('rollback to after_receipt')
      expect(await check(next)).toBe('allowed')
    } finally { await db.exec('rollback') }
  })

