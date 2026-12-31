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
    create table tenant_email_outbox(id uuid primary key,company_id uuid,status text,email_type text,to_email text,from_email text,
      subject text,html_body text,attachments jsonb,lock_token uuid,sent_at timestamptz,provider_message_id text,delivery_uncertain_at timestamptz,
      communication_log_id uuid, customer_id uuid default '${uuid(9)}', attempts integer default 0);
    create table manual_email_outbox(id uuid primary key,company_id uuid,status text,to_email text,from_email text,subject text,
      body_html text,attachments jsonb,locked_by text,sent_at timestamptz,provider_message_id text,delivery_uncertain_at timestamptz,
      actual_recipient_email text,external_delivery boolean,request_id uuid default '${uuid(10)}',
      recipient_resolution jsonb default '{"resolution_mode":"real_grid_owner_contact"}', attempts integer default 0);
    grant update,select on grid_owner_information_requests to authenticated;
    grant select,update on tenant_email_outbox,manual_email_outbox to service_role;
    ${readFileSync('supabase/migrations/20270120679294_first_mail_gate.sql','utf8')}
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

it('binds a normalized invitation to the exact customer and keeps the separate first-mail gate', async () => {
  await db.exec('begin')
  try {
    const item = mail(50)
    await db.query('update customers set email=$1 where id=$2', ['  RECIPIENT@EXAMPLE.INVALID  ', uuid(9)])
    expect((await db.query('select normalized_email from customers where id=$1', [uuid(9)])).rows)
      .toEqual([{ normalized_email: recipient }])
    await enqueue(item, company, invitation)
    expect((await db.query('select customer_id, company_id, to_email from tenant_email_outbox where id=$1', [item.id])).rows)
      .toEqual([{ customer_id: uuid(9), company_id: company, to_email: recipient }])
    expect((await db.query('select 1 from gridex_first_mail.decisions where outbox_id=$1', [item.id])).rows).toEqual([])
    await db.exec('savepoint before_claim')
    await claim(item)
    expect(await check(item)).toBe('first_mail_owner_consent_required')
    await db.exec('rollback to before_claim')
    expect(await confirm(item, owner, undefined, true)).toBe(true)
    await claim(item)
    expect(await check(item)).toBe('allowed')
    expect(await check(item)).toBe('mail_delivery_unverified')
  } finally { await db.exec('rollback') }
})

const invalidInvitations = [
  { label: 'missing customer', customer: uuid(66) },
  { label: 'customer from another company sharing the mailbox', customer: uuid(62) },
  { label: 'wrong company for an otherwise valid customer', tenant: other },
  { label: 'another customer in this company has the requested address', customer: uuid(61) },
  { label: 'address belongs to another customer', to: wrong },
  { label: 'changed contact', email: wrong },
  { label: 'null contact', email: null },
  { label: 'blank contact', email: '  ' },
  { label: 'unnormalized outbox case', to: 'RECIPIENT@EXAMPLE.INVALID' },
  { label: 'unnormalized outbox padding', to: ' recipient@example.invalid ' },
  { label: 'multiple recipients', email: recipient + ';' + wrong, to: recipient + ';' + wrong },
  { label: 'malformed contact', email: 'not-an-address', to: 'not-an-address' },
  { label: 'archived customer', change: 'archived_at=now()' },
  { label: 'anonymized customer', change: 'anonymized_at=now()' },
  { label: 'merged customer', change: `merged_into_customer_id='${uuid(61)}'` },
]

it.each(invalidInvitations)('rejects a signature invitation before queuing for $label', async entry => {
  await db.exec('begin')
  try {
    const item = { ...mail(51), to: entry.to ?? recipient }
    await db.query('insert into customers(id,company_id,email) values ($1,$2,$3), ($4,$5,$6)',
      [uuid(61), company, wrong, uuid(62), other, recipient])
    if (entry.email !== undefined) await db.query('update customers set email=$1 where id=$2', [entry.email, uuid(9)])
    if (entry.change) await db.query('update customers set ' + entry.change + ' where id=$1', [uuid(9)])
    await db.exec('savepoint before_invitation')
    await expect(enqueue(item, entry.tenant ?? company, invitation, entry.customer ?? uuid(9)))
      .rejects.toMatchObject({ code: '23514', message: 'signature_contact_unavailable' })
    await db.exec('rollback to before_invitation')
    expect((await db.query('select 1 from tenant_email_outbox where id=$1', [item.id])).rows).toEqual([])
    expect((await db.query('select 1 from gridex_first_mail.decisions where outbox_id=$1', [item.id])).rows).toEqual([])
  } finally { await db.exec('rollback') }
})

it.each([
  { label: 'changed address', change: "email='changed@example.invalid'" },
  { label: 'archived', change: 'archived_at=now()' },
  { label: 'anonymized', change: 'anonymized_at=now()' },
  { label: 'merged', change: `merged_into_customer_id='${uuid(61)}'` },
])('holds a reviewed invitation when the customer is $label before transport', async ({ change }) => {
  await db.exec('begin')
  try {
    const item = mail(52)
    await db.query('insert into customers(id,company_id,email) values ($1,$2,$3)', [uuid(61), company, wrong])
    await enqueue(item, company, invitation)
    expect(await confirm(item)).toBe(true)
    await claim(item)
    await db.query('update customers set ' + change + ' where id=$1', [uuid(9)])
    expect(await check(item)).toBe('mail_delivery_unverified')
    expect((await db.query('select reserved_claim, accepted_at from gridex_first_mail.decisions where outbox_id=$1',
      [item.id])).rows).toEqual([{ reserved_claim: null, accepted_at: null }])
  } finally { await db.exec('rollback') }
})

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

it.each([false,true])('rejects a changed owner or live cutover between review and click, manual %s', async manual=>{
  const item=mail(manual?7:5,manual)
  for(const sql of [
    'update company_memberships set is_active=false',
    'update companies set is_paused=true',
    'update ediel_production_state set configuration_snapshot_id=gen_random_uuid()',
    'update ediel_production_state set readiness_check_id=gen_random_uuid()',
    'update gridex_first_z03.owner_bindings set revoked_at=clock_timestamp()',
  ]) {
    await db.exec('begin')
    try {
      await db.exec(`set local app.actor='${owner}'; set local role authenticated`)
      const {rows}=await db.query<{basis:string}>(
        "select public.gridex_review_first_mail_v1($1,$2,$3)->>'basis' as basis",[company,item.channel,item.id])
      expect(rows[0].basis).toMatch(/^[a-f0-9]{64}$/)
      await db.exec('reset role; '+sql+'; set local role authenticated')
      await expect(db.query('select public.gridex_confirm_first_mail_v1($1,$2,$3,$4,$5,true)',
        [company,item.channel,item.id,binding,rows[0].basis])).rejects.toThrow('first_mail_owner_required')
    } finally { await db.exec('rollback') }
    expect((await db.query('select 1 from gridex_first_mail.decisions')).rows).toEqual([])
  }
})

it.each([false,true])('keeps new purposes and tenants separate and rejects a stale receipt, manual %s', async manual=>{
  await db.exec('begin')
  try {
    // All relationships in the second company are valid, even with a shared mailbox.
    await db.exec(`
      insert into companies values('${other}',true,false,'active','production','{}',false,'{}');
      insert into customers values('${uuid(31)}','${other}','recipient@example.invalid');
      insert into customer_sites values('${uuid(32)}','${other}','${uuid(31)}','site-c',null,null,null);
      insert into grid_owner_information_requests(id,company_id,grid_owner_id,customer_id,customer_site_id,request_type)
        values('${uuid(33)}','${other}','${uuid(11)}','${uuid(31)}','${uuid(32)}','grid_area_confirmation');
      insert into grid_owner_information_requests(id,company_id,grid_owner_id,request_type)
        values('${uuid(34)}','${company}','${uuid(11)}','metering_values_request'),
              ('${uuid(42)}','${company}','${uuid(11)}','grid_area_confirmation');
    `)
    const initial='contract.application_received'
    const original=mail(41,manual)
    if(manual) original.request={...original.request!,id:uuid(42),type:'grid_area_confirmation'}
    await enqueue(original,company,initial)
    expect(await confirm(original)).toBe(true)
    await claim(original)
    expect(await check(original)).toBe('allowed')
    await receipt(original)
    const foreign=mail(35,manual)
    if(manual) foreign.request={...original.request!,id:uuid(33),customer:uuid(31),site:uuid(32)}
    await enqueue(foreign,other,initial,uuid(31))
    await claim(foreign)
    expect(await check(foreign,other)).toBe('first_mail_owner_consent_required')
    const purpose='contract.signature_requested'
    const second=(n:number)=>{
      const item=mail(n,manual)
      if(manual) item.request={...item.request!,id:uuid(34),type:'metering_values_request'}
      return item
    }
    const candidate=second(36), waiting=second(37)
    await enqueue(candidate,company,purpose)
    await enqueue(waiting,company,purpose)
    await claim(waiting)
    expect(await check(waiting)).toBe('first_mail_owner_consent_required')
    expect(await confirm(candidate,owner,undefined,true)).toBe(true)
    expect(await confirm(candidate)).toBe(true)
    await claim(candidate)
    expect(await check(candidate)).toBe('allowed')
    expect(await check(candidate)).toBe('mail_delivery_unverified')
    const unrelated={...mail(38,manual),request:original.request}
    await enqueue(unrelated,company,initial)
    await claim(unrelated)
    expect(await check(unrelated)).toBe('allowed')

    // A worker with a different claim reports a late receipt. It cannot
    // release even brand new mail or displace the outstanding reservation.
    await db.exec('savepoint stale')
    await claim({...candidate,lock:uuid(999)})
    await receipt(candidate)
    const stale=second(39)
    await enqueue(stale,company,purpose)
    await claim(stale)
    expect(await check(stale)).toBe('first_mail_owner_consent_required')
    await db.exec('rollback to stale')

    await receipt(candidate)
    expect(await check(waiting)).toBe('mail_delivery_unverified')
    expect(await check(foreign,other)).toBe('first_mail_owner_consent_required')
    const next=second(40)
    await enqueue(next,company,purpose)
    await claim(next)
    await db.exec('update platform_outbound_state set globally_frozen=true')
    expect(await check(next)).toBe('outbound_frozen')
    await db.exec('update platform_outbound_state set globally_frozen=false')
    expect(await check(next)).toBe('allowed')
    const decisions=await db.query<{purpose:string,accepted:boolean}>(`select purpose,accepted_at is not null as accepted
      from gridex_first_mail.decisions where company_id=$1 and channel=$2 and outbox_id in ($3,$4) order by purpose`,
      [company,next.channel,original.id,candidate.id])
    expect(decisions.rows).toEqual([
      {purpose:manual?'grid_area_confirmation':initial,accepted:true},
      {purpose:manual?'metering_values_request':purpose,accepted:true},
    ])

    // Both purposes have a receipt now. A post-receipt row marked for the
    // other purpose still cannot use the unrelated decision.
    if(manual) await db.query('update manual_email_outbox set request_id=$1 where id=$2',[original.request!.id,next.id])
    else await db.query('update tenant_email_outbox set email_type=$1 where id=$2',[initial,next.id])
    expect(await check({...next,request:unrelated.request})).toBe('mail_delivery_unverified')
    await db.query('delete from '+table(next)+' where id=$1',[next.id])
    expect((await db.query('select first_mail_receipt_stamp from '+table(next)+' where id=$1',[next.id])).rows).toHaveLength(0)
  } finally { await db.exec('rollback') }
})

it.each([false,true])('requires a separate decision and a matching receipt, manual %s', async manual=>{
  const first=mail(manual?7:5,manual), older=mail(manual?8:6,manual)
  const previous=mail(manual?16:15,manual)
  expect(await confirm(previous)).toBe(true)
  await db.query('update '+table(previous)+' set attempts=1 where id=$1',[previous.id])
  await expect(confirm(first)).rejects.toThrow('first_mail_prior_delivery_unverified')
  await db.query('update '+table(previous)+' set attempts=0 where id=$1',[previous.id])
  await claim(older)
  expect(await check(older)).toBe('first_mail_owner_consent_required')
  await expect(confirm(first,other)).rejects.toThrow('first_mail_owner_required')
  if (manual) {
    await db.exec(`update manual_email_outbox set recipient_resolution='{"resolution_mode":"real_current_supplier_contact"}'`)
    await expect(confirm(first)).rejects.toThrow('first_mail_review_changed')
    await db.exec('update manual_email_outbox set recipient_resolution=default')
  } else {
    await db.exec("update tenant_email_outbox set email_type='production_specification'")
    await expect(confirm(first)).rejects.toThrow('first_mail_review_changed')
    expect(await check(older)).toBe('invoice_mail_approval_required')
    await db.exec("update tenant_email_outbox set email_type='test_email'")
    await expect(confirm(first)).rejects.toThrow('first_mail_review_changed')
    await db.exec("update tenant_email_outbox set email_type='contract.confirmation_sent'")
  }
  if (manual) {
    await expect(confirm(first,owner,()=>db.exec(`update grid_owner_information_requests set grid_owner_id='${uuid(14)}'`)))
      .rejects.toThrow('first_mail_review_changed')
    await db.exec(`update grid_owner_information_requests set grid_owner_id='${uuid(11)}'`)
  }
  expect(await confirm(first)).toBe(true)
  expect(await confirm(first)).toBe(true)
  await db.query('update '+table(first)+' set subject=$1 where id=$2',['replacement',first.id])
  expect(await confirm(first)).toBe(true)
  await db.query('update '+table(first)+' set subject=$1 where id=$2',[first.subject,first.id])
  expect(await confirm(first)).toBe(true)
  const audit=await db.query<{decision_id:string;prior_id:string|null;superseded_at:Date|null}>('select decision_id,prior_id,superseded_at from gridex_first_mail.decisions where channel=$1 order by approved_at',[first.channel])
  expect(audit.rows).toHaveLength(4)
  expect(audit.rows[0].superseded_at).not.toBeNull()
  expect(audit.rows[1].prior_id).toBe(audit.rows[0].decision_id)
  expect(audit.rows[2].prior_id).toBe(audit.rows[1].decision_id)
  expect(audit.rows[3].prior_id).toBe(audit.rows[2].decision_id)
  expect(audit.rows[3].superseded_at).toBeNull()
  expect(await check(older)).toBe('first_mail_owner_consent_required')
  await claim(first)
  expect(await check(first,other)).toBe('mail_delivery_unverified')
  expect(await check({...first,lock:uuid(999)})).toBe('mail_delivery_unverified')
  expect(await check({...first,to:'changed@example.invalid'})).toBe('mail_delivery_unverified')
  expect(await check({...first,attachments:[]})).toBe('mail_delivery_unverified')
  await db.query('update '+table(first)+' set subject=$1 where id=$2',['changed',first.id])
  expect(await check({...first,subject:'changed'})).toBe('first_mail_owner_consent_required')
  await db.query('update '+table(first)+' set subject=$1 where id=$2',[first.subject,first.id])
  if (manual) {
    for (const change of [`grid_owner_id='${uuid(14)}'`,`customer_site_id='${uuid(13)}'`,'customer_id=null']) {
      await db.exec('update grid_owner_information_requests set '+change)
      expect(await check(first)).toBe('first_mail_owner_consent_required')
      await db.exec(`update grid_owner_information_requests set grid_owner_id='${uuid(11)}',customer_site_id=default,customer_id=default`)
    }
    await db.exec("update customer_sites set facility_id='changed'")
    expect(await check(first)).toBe('first_mail_owner_consent_required')
    await db.exec("update customer_sites set facility_id='site-a'")
  }
  await db.exec('update companies set outbound_frozen=true')
  expect(await check(first)).toBe('outbound_frozen')
  await db.exec('update companies set outbound_frozen=false')
  expect(await check(first)).toBe('allowed')
  expect(await check(first)).toBe('mail_delivery_unverified')
  await db.query("update "+table(first)+" set status='queued' where id=$1",[first.id])
  await expect(confirm(first)).rejects.toThrow('first_mail_already_reserved')
  await claim({...first,lock:uuid(700)})
  expect(await check({...first,lock:uuid(700)})).toBe('mail_delivery_unverified')
  await claim(first)
  expect(await check(older)).toBe('first_mail_owner_consent_required')
  // The actual receipt can be delayed. Rows created before it remain on hold,
  // even when they were never selected, or are returned to the queue.
  const waiting=mail(manual?18:17,manual)
  await enqueue(waiting)
  await receipt(first)
  expect(await check(older)).toBe('mail_delivery_unverified')
  await db.query("update "+table(older)+" set status='queued' where id=$1",[older.id])
  await claim(older)
  expect(await check(older)).toBe('mail_delivery_unverified')
  await claim(waiting)
  expect(await check(waiting)).toBe('mail_delivery_unverified')
  const later=mail(manual?20:19,manual)
  await enqueue(later)
  await claim(later)
  expect(await check(later)).toBe('allowed')
  // An older row cannot inherit a fresh row's stamp, even through a direct update.
  await db.query('update '+table(older)+' set first_mail_receipt_stamp=(select first_mail_receipt_stamp from '+table(later)+' where id=$1) where id=$2',
    [later.id,older.id])
  expect((await db.query('select first_mail_receipt_stamp from '+table(older)+' where id=$1',[older.id])).rows)
    .toEqual([{first_mail_receipt_stamp:null}])
  expect(await check(older)).toBe('mail_delivery_unverified')
  await claim(previous)
  expect(await check(previous)).toBe('mail_delivery_unverified')
  if (manual) {
    for (const change of ["request_type='current_supplier_contract_information_request'",
      `metadata='{"target_party":"current_supplier"}'`,`metadata='{"target_party":"other"}'`,
      "grid_owner_id=null", "customer_id=null", "customer_site_id=null", `company_id='${other}'`]) {
      await db.exec('update grid_owner_information_requests set '+change)
      expect(await check(later)).toBe('mail_delivery_unverified')
      await db.exec(`update grid_owner_information_requests set request_type=default,metadata=default,
        grid_owner_id='${uuid(11)}',customer_id=default,customer_site_id=default,company_id='${company}'`)
    }
    await db.exec('update manual_email_outbox set request_id=null')
    expect(await check(later)).toBe('mail_delivery_unverified')
    await db.exec('update manual_email_outbox set request_id=default')
    expect(await check({...later,request:{...later.request!,owner:other}})).toBe('mail_delivery_unverified')
    await db.exec(`update manual_email_outbox set recipient_resolution='{"resolution_mode":"real_current_supplier_contact"}'`)
    expect(await check(later)).toBe('manual_mail_separate_approval_required')
    await db.exec('update manual_email_outbox set recipient_resolution=default')
  } else {
    await db.exec("update tenant_email_outbox set email_type='production_specification'")
    expect(await check(later)).toBe('invoice_mail_approval_required')
    await db.exec("update tenant_email_outbox set email_type='invoice_settled_by_production'")
    expect(await check(later)).toBe('invoice_mail_approval_required')
    await db.exec("update tenant_email_outbox set email_type='contract.confirmation_sent'")
  }
  await db.query('update platform_outbound_state set frozen_channels=array[$1::text]',[first.channel])
  expect(await check(later)).toBe('outbound_frozen')
  await db.exec("update platform_outbound_state set frozen_channels='{}'")
})

it('rejects nonproduction delivery and ambiguous database responses',async()=>{
  try {
    vi.stubEnv('VERCEL_ENV','preview')
    expect(await mailTransportBlocker(company,mail(6))).toBe('mail_delivery_environment_blocked')
    expect(rpc).not.toHaveBeenCalled()
    vi.stubEnv('VERCEL_ENV','production'); vi.stubEnv('RESEND_API_KEY','prov')
    vi.stubEnv('GRIDEX_E2E_TARGET',undefined)
    vi.stubEnv('GRIDEX_E2E_ALLOW_OUTBOUND',undefined)
    rpc.mockResolvedValueOnce({data:true,status:200,error:null}).mockRejectedValueOnce(Error('unavailable'))
       .mockResolvedValueOnce({data:'allowed',status:200,error:null})
    expect(await mailTransportBlocker(company,mail(6))).toBe('mail_delivery_unverified')
    expect(await mailTransportBlocker(company,mail(6))).toBe('mail_delivery_unverified')
    expect(await mailTransportBlocker(company,mail(6))).toBeNull()
    expect(JSON.stringify(rpc.mock.calls)).not.toContain('example.invalid')
  } finally { vi.unstubAllEnvs() }
})

it('stops a mislabeled or orphaned row before looking up or changing any supplier address', async()=>{
  const {createFakeDb}=await import('./helpers/poaMailFakeDb')
  const send=vi.fn()
  const wrong=[
    {request_type:'current_supplier_contract_information_request',metadata:{}},
    {request_type:'facility_identifier_lookup',metadata:{target_party:'current_supplier'}},
    null,
  ]
  const fake=createFakeDb({
    manual_email_outbox:wrong.map((row,index)=>({
      id:uuid(20+index), company_id:company, request_id:row?uuid(30+index):null, status:'queued', external_delivery:true,
      from_email:'sender@example.invalid', to_email:'receiver@example.invalid', actual_recipient_email:'receiver@example.invalid',
      recipient_resolution:{resolution_mode:'real_grid_owner_contact'}, next_attempt_at:'2000-01-01T00:00:00Z',
      attempts:0, queued_at:'2000-01-01T00:00:00Z', attachments:[],
    })),
    grid_owner_information_requests:wrong.flatMap((row,index)=>row?[{
      id:uuid(30+index),company_id:company,customer_id:uuid(9),customer_site_id:uuid(12),grid_owner_id:uuid(11),...row,
    }]:[]),
  })
  vi.doMock('@/lib/supabase/service',()=>({supabaseService:fake.client}))
  vi.doMock('@/lib/platform/schemaReadiness',()=>({assertPlatformSchemaReady:async()=>undefined}))
  vi.doMock('@/lib/email/manualOperationsMailbox',()=>({isEdielReservedSender:async()=>false,resolveManualMailboxEnvironment:()=> 'production'}))
  vi.doMock('@/lib/email/providers',()=>({getEmailProvider:()=>({sendEmail:send})}))
  vi.doMock('@/lib/tenant/operationPolicy',()=>({getTenantOperationDecision:async()=>({allowed:true})}))
  vi.doMock('@/lib/gdpr/restriction',()=>({isOutboundItemProcessingRestricted:async()=>false}))
  const {processManualEmailOutbox}=await import('@/lib/email/manualEmailOutbox')
  expect(await processManualEmailOutbox()).toMatchObject({sent:0,failed:3})
  expect(send).not.toHaveBeenCalled()
  expect(fake.tables.manual_email_outbox.map(r=>r.last_error_code)).toEqual(Array(3).fill('manual_mail_target_mismatch'))
  expect(fake.writes.every(w=>w.table==='manual_email_outbox')).toBe(true)
})
