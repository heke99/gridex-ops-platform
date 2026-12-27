import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { canonicalSchema, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { listManualResponses } from '@/lib/ediel/operations/manualResponses'
import { closeEdielFollowUp } from '@/app/admin/ediel/unresolved/manualActions'

const io = vi.hoisted(() => ({ from:vi.fn(), access:vi.fn(), writable:vi.fn(), rpc:vi.fn(), visible:vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess:io.access, requirePlatformAdminAccess:io.access }))
vi.mock('@/lib/operations/db', () => ({ canWriteOperationTaskCompany: io.writable }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from:io.visible }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from:io.from, rpc:io.rpc } }))

const db = new PGlite()
const id = (n: number) => '16300000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company,other,actor,message,mail,item] = [1,2,3,4,5,6].map(id)
const version='2026-12-27T12:00:00Z'
const note='Kontrollerat mot kvittens i dokumenterat ärende'
const call = async (c=company, type='ediel_negative_aperak', user=actor, reason=note, time=version) =>
  (await db.query<{ok:boolean}>('select public.gridex_finish_ediel_follow_up_v1($1,$2,$3,$4,$5,$6,$7) ok',
    [c,item,message,time,type,user,reason])).rows[0].ok
beforeAll(async () => {
  await db.exec(`
    create role service_role bypassrls; create role authenticated; create role anon;
    create schema auth;
    create table auth.users(id uuid primary key,email_confirmed_at timestamptz);
    create table public.companies(id uuid primary key,status text);
    create table public.ediel_messages(id uuid primary key,company_id uuid,direction text,message_family text,inbound_email_message_id uuid);
    create table public.inbound_email_messages(id uuid primary key,company_id uuid);
    alter table inbound_email_messages enable row level security;
    grant select on inbound_email_messages to authenticated;
    create function public.gridex_is_current_session_allowed() returns boolean language sql as $$ select true $$;
    create function public.gridex_user_is_platform_admin() returns boolean language sql as $$ select true $$;
    create function public.gridex_user_company_ids() returns setof uuid language sql as $$ select '${company}'::uuid $$;
    ${canonicalSchema.match(/^CREATE POLICY tenant_lifecycle_select_guard ON public[.]inbound_email_messages [^;]+;/m)?.[0]}
    create function public.canonical_actor_is_platform_admin(uuid) returns boolean language sql as
      $$ select $1='${actor}'::uuid $$;
    ${tableDdl('public.ediel_manual_review_items')}
    insert into auth.users values ('${actor}',now());
    insert into companies values ('${company}','active'), ('${other}','active');
    insert into ediel_messages values ('${message}','${company}','inbound','APERAK','${mail}');
    insert into inbound_email_messages values ('${mail}','${company}');
    grant select on all tables in schema public to service_role;
    ${readMigration('20270120679132_review_follow_up_decisions.sql')}
  `)
  const client=pgliteServiceClient(()=>db)
  io.from.mockImplementation(client.from)
  io.visible.mockImplementation((table:string) => {
    if (table==='inbound_email_messages') throw new Error('Sessionen får inte läsa inkorgen direkt.')
    return client.from(table)
  })
  io.rpc.mockImplementation(async (name,p) => {
    expect(name).toBe('gridex_finish_ediel_follow_up_v1')
    return { data:await call(p.p_company,p.p_type,p.p_actor,p.p_note,p.p_version),error:null }
  })
},30_000)
beforeEach(async () => {
  io.access.mockResolvedValue({ companyId:company, userId:actor })
  io.writable.mockResolvedValue(true)
  io.rpc.mockClear()
  await db.exec(`delete from ediel_manual_review_items;
    delete from ediel_messages where id<>'${message}';
    update ediel_messages set direction='inbound',message_family='APERAK',company_id='${company}';
    insert into ediel_manual_review_items(id,company_id,ediel_message_id,issue_type,title,status,updated_at)
      values ('${item}','${company}','${message}','ediel_negative_aperak','Privat titel','in_review','${version}'),
             ('${id(9)}','${other}',null,'ediel_invalid_ack','Annat bolag','open','${version}');
  `)
})
afterAll(async()=>{ await db.close() })
it('visar vald organisations pågående granskningar utan fri text och sparar ett motiverat beslut en gång',async()=>{
  const results=await listManualResponses(company)
  expect(results.followUps).toMatchObject([{ id:item, messageId:message, canDecide:true }])
  expect(JSON.stringify(results)).not.toContain('Privat titel')
  const form=new FormData()
  for (const [k,v] of Object.entries({ companyId:company,itemId:item,messageId:message,version,type:'ediel_negative_aperak',note })) form.set(k,v)
  io.writable.mockResolvedValue(false)
  await expect(closeEdielFollowUp(form)).rejects.toThrow()
  expect(io.rpc).not.toHaveBeenCalled()
  io.writable.mockResolvedValue(true)
  await closeEdielFollowUp(form)
  await expect(closeEdielFollowUp(form)).rejects.toThrow()
  expect((await db.query('select reviewed_by,status,resolution_notes from ediel_manual_review_items where id=$1',[item])).rows)
    .toEqual([{reviewed_by:actor,status:'resolved',resolution_notes:note}])
  expect((await listManualResponses(company)).followUps).toEqual([])
})
it('avvisar fel bolag, roll, typ, tomt skäl och en inaktuell vy', async()=>{
  expect(await call(other)).toBe(false)
  expect(await call(company,undefined,other)).toBe(false)
  expect(await call(company,'ediel_invalid_ack')).toBe(false)
  expect(await call(company,undefined,actor,'  ')).toBe(false)
  expect(await call(company,undefined,actor,note,'2026-01-01')).toBe(false)
  expect((await db.query("select has_function_privilege('authenticated','public.gridex_finish_ediel_follow_up_v1(uuid,uuid,uuid,timestamptz,text,uuid,text)','EXECUTE') allowed")).rows).toEqual([{allowed:false}])
})
it.each(['response_stopped_by_company_status','ediel_prodat_311_unanswered','ediel_prodat_edition_expired','ediel_resend_contact','ediel_outbox_reconciliation','unknown'])('behåller egen prövning för %s',async type=>{
  await db.query('update ediel_manual_review_items set issue_type=$1 where id=$2',[type,item])
  expect(await call(company,type)).toBe(false)
})
it('visar rätt inkorg för mejl utan kund och lämnar saknad källa öppen',async()=>{
  await db.query("update ediel_manual_review_items set ediel_message_id=null,issue_type='unknown',payload=jsonb_build_object('inboundEmailMessageId',$1::uuid) where id=$2",[mail,item])
  expect((await listManualResponses(company)).followUps).toMatchObject([{id:item,mailId:mail,canDecide:false}])
  await db.query("update ediel_manual_review_items set payload='{}' where id=$1",[item])
  expect((await listManualResponses(company)).followUps).toMatchObject([{id:item,mailId:null,canDecide:false}])
})

it.each(['ediel_unmatched_ack','ediel_invalid_ack','ediel_inbound_ack_conflict'])('kräver ett unikt original för %s utan meddelande-id',async type=>{
  await db.query("update ediel_manual_review_items set ediel_message_id=null,issue_type=$3,payload=jsonb_build_object('inboundEmailMessageId',$1::uuid) where id=$2",[mail,item,type])
  expect((await listManualResponses(company)).followUps).toMatchObject([{id:item,messageId:message,mailId:mail,canDecide:true}])
  await db.exec(`insert into ediel_messages values ('${id(11)}','${company}','inbound','CONTRL','${mail}')`)
  expect(await call(company,type)).toBe(false)
  expect((await listManualResponses(company)).followUps).toMatchObject([{id:item,messageId:null,mailId:mail,canDecide:false}])
  await db.exec(`update ediel_messages set company_id='${other}' where id='${id(11)}'`)
  expect(await call(company,type)).toBe(true)
})
it.each([['inbound','PRODAT'],['inbound','CONTRL'],['outbound','APERAK']])('vägrar felaktig källa %s %s för negativ APERAK',async (direction,family)=>{
  await db.query('update ediel_messages set direction=$1,message_family=$2',[direction,family])
  expect((await listManualResponses(company)).followUps).toMatchObject([{id:item,canDecide:false}])
  expect(await call()).toBe(false)
})

it('kräver att båda hänvisningarna pekar på samma inkommande original i rätt bolag',async()=>{
  await db.exec(`insert into inbound_email_messages values ('${id(51)}','${company}'),('${id(52)}','${other}')`)
  for (const ref of [id(51),id(52),'ej-uuid',id(53)]) {
    await db.query("update ediel_manual_review_items set payload=jsonb_build_object('inboundEmailMessageId',$1::text) where id=$2",[ref,item])
    expect((await listManualResponses(company)).followUps).toMatchObject([{id:item,canDecide:false}])
    expect(await call()).toBe(false)
  }
  await db.query("update ediel_manual_review_items set payload=jsonb_build_object('inboundEmailMessageId',$1::text) where id=$2",[mail,item])
  expect((await listManualResponses(company)).followUps).toMatchObject([{id:item,canDecide:true}])
  expect(await call()).toBe(true)
})

it('kontrollerar ett mejl genom den avgränsade vyn när sessionsrollen saknar direkt läsrätt',async()=>{
  await db.transaction(async tx=>{
    await tx.exec('set local role authenticated')
    expect((await tx.query('select id from inbound_email_messages where id=$1',[mail])).rows).toEqual([])
  })
  await db.query("update ediel_manual_review_items set payload=jsonb_build_object('inboundEmailMessageId',$1::uuid) where id=$2",[mail,item])
  expect((await listManualResponses(company)).followUps).toMatchObject([{id:item,messageId:message,canDecide:true}])
  const form=new FormData()
  for (const [k,v] of Object.entries({ companyId:company,itemId:item,messageId:message,version,type:'ediel_negative_aperak',note })) form.set(k,v)
  await closeEdielFollowUp(form)
  expect((await listManualResponses(company)).followUps).toEqual([])
})
