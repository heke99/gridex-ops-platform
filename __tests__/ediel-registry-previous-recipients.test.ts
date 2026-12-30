// Real guards and both journal shapes, with private synthetic V3 receipts. This tests the
// database handoff only. The importer, provider and authority to send are not exercised.
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { canonicalSchema, functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const db = new PGlite()
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, other, admin, actor, old, current, inbound, business] = Array.from({length:8}, (_,i)=>id(i+1))
const lanes = ['gridex_ediel_transport','gridex_outbound_dispatch'] as const
const address = 'old@example.invalid'
const denied = 'ediel_production_recipient_in_test'
const oldGuard = 'gridex_ediel_technical_ack.refuse_test_to_real_party_v1'
const addedGuard = 'gridex_registry_import.refuse_previous_test_recipient_v1'
const oldHold = {
  routeId:old,actorId:actor,edielId:'77777',family:'PRODAT',address,subaddress:null,reference:null,
  reason:'legacy_market_unverified',roleSha256:'c'.repeat(64),rowSha256:'d'.repeat(64),
  before:{status:'active',autoSend:true,verified:true},after:{status:'needs_review',autoSend:false,verified:false},
}

beforeAll(async()=>{
  const existing = canonicalSchema.match(/^CREATE TRIGGER ediel_refuse_test_to_real_party BEFORE INSERT .*;$/gm)
  if (existing?.length!==2) throw Error('missing recipient guards')
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA gridex_ediel_technical_ack; CREATE SCHEMA gridex_registry_import;
    CREATE SCHEMA gridex_ediel_transport; CREATE SCHEMA gridex_outbound_dispatch;
    CREATE TABLE public.ediel_messages(id uuid PRIMARY KEY,company_id uuid,direction text,environment text,
      message_family text,related_message_id uuid);
    ${['public.platform_actor_routes','public.audit_logs','gridex_ediel_transport.attempts',
      'gridex_outbound_dispatch.attempts','gridex_outbound_dispatch.events','gridex_registry_import.batches',
      'gridex_registry_import.xml_previews','gridex_registry_import.xml_file_decisions'].map(t=>tableDdl(t)).join('\n')}
    ${functionDdl('gridex_registry_import.immutable_v1')}
    ${functionDdl(oldGuard)}
    ${existing.join('\n')}
  `)
  for(const name of ['42_registry_publication','46_registry_approved_source','49_registry_write_preview',
    '64_registry_previous_recipients']) await db.exec(readMigration('202701206792'+name+'.sql'))
  await db.exec(`SET search_path=gridex_registry_import,public;
    INSERT INTO public.ediel_messages VALUES
      ('${business}','${company}','outbound','test','PRODAT',NULL),
      ('${inbound}','${company}','inbound','test','PRODAT',NULL),
      ('${id(9)}','${other}','inbound','test','UTILTS',NULL),
      ('${id(10)}','${company}','inbound','production','PRODAT',NULL);
    INSERT INTO public.platform_actor_routes(id,actor_id,message_family,communication_address,is_verified,status) VALUES
      ('${old}','${actor}','PRODAT','${address}',false,'needs_review'),
      ('${current}','${actor}','UTILTS','active@example.invalid',true,'active');`)
})
beforeEach(async()=>{ await db.exec('BEGIN') })
afterEach(async()=>{ await db.exec('ROLLBACK') })
afterAll(async()=>{ await db.close() })

type Receipt = { previous?:object; n?:number; hold?:object; version?:number; audit?:'none'|'wrong'|'tenant'; badBinding?:boolean; noConfirmation?:boolean }
async function history({previous,n=1,hold=oldHold,version=3,audit,badBinding,noConfirmation}:Receipt={}) {
  const [preview,decision,plan,ui,run,proposal] = Array.from({length:6},(_,i)=>id(n*100+i))
  const effects = [{version,previousElectricityHolds:previous,actors:[{id:'77777'}],ownerResults:{owners:{}},legacyAutoHolds:[hold]}]
  await db.exec(`
    INSERT INTO xml_previews(id,actor_user_id,source_bytes,source_sha256,generated_at,received_at,snapshot_sha256,review_plan,plan_sha256)
      SELECT '${preview}','${admin}',bytes,encode(sha256(bytes),'hex'),now()-interval '${10-n} days',now()-interval '3 minutes',
        repeat('a',64),p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM (SELECT convert_to('synthetic-${n}','UTF8') bytes,'{"version":1}'::jsonb p) x;
    INSERT INTO xml_file_decisions(id,preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at,approved_at)
      SELECT '${decision}',id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at,now()-interval '2 minutes'
      FROM xml_previews WHERE id='${preview}';
    INSERT INTO publication_plans(id,decision_id,publication,publication_sha256)
      SELECT '${plan}','${decision}',p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM (SELECT '{"version":1}'::jsonb p) x;
    INSERT INTO electricity_sources(plan_id,file_time,installed_by)
      SELECT '${plan}',generated_at,actor_user_id FROM xml_file_decisions WHERE id='${decision}';
    INSERT INTO batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
      SELECT source_sha256,repeat('e',64),convert_to('synthetic-${n}','UTF8'),'companies_xml',actor_user_id,
        '${run}','${ui}','{}' FROM xml_file_decisions WHERE id='${decision}';`)
  await db.query(`INSERT INTO write_previews(id,preview_id,records_sha256,effects,binding_sha256,shown_at)
    SELECT '${proposal}',d.preview_id,b.normalized_sha256,$1::jsonb,
      CASE WHEN $2 THEN repeat('f',64) ELSE encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',
        d.actor_user_id,d.preview_id,d.source_sha256,d.snapshot_sha256,d.plan_sha256,b.normalized_sha256,$1::jsonb)::text,
        'UTF8')),'hex') END,d.approved_at-interval '10 seconds'
    FROM xml_file_decisions d JOIN batches b USING(source_sha256) WHERE d.id='${decision}'`,[JSON.stringify(effects),!!badBinding])
  if(!noConfirmation) await db.exec(`INSERT INTO write_decisions(decision_id,proposal_id,actor_user_id,confirmed_at)
    VALUES('${decision}','${proposal}','${admin}',now()-interval '1 minute')`)
  if(audit!=='none') await db.exec(`
    INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata,
      actor_type,request_id,correlation_id,resource_type,resource_id)
    SELECT ${audit==='tenant'?"'"+company+"'":'NULL'},d.actor_user_id,'platform_actor_import_run','${ui}',
      'registry_electricity_source_committed',jsonb_build_object('previewId',d.preview_id,'decisionId',d.id,
       'planId','${audit==='wrong'?id(99):plan}','bindingSha256',w.binding_sha256,'sourceSha256',d.source_sha256,
       'recordsSha256',w.records_sha256,'importRunId','${run}'),'user','test','test','run','test'
    FROM xml_file_decisions d JOIN write_previews w ON w.preview_id=d.preview_id WHERE d.id='${decision}'`)
}

async function prepare(lane:string,to=address,message=business,environment='test') {
  return (await db.query<{id:string}>(`INSERT INTO ${lane}.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding)
    VALUES(gen_random_uuid(),$1,$2,$3,$4,'{}',$5) RETURNING id`,[message,company,environment,admin,JSON.stringify({to})])).rows[0].id
}
const enter = (lane:string,attempt:string) => lane===lanes[0]
  ? db.query('UPDATE gridex_ediel_transport.attempts SET entered_at=now() WHERE id=$1',[attempt])
  : db.query(`INSERT INTO gridex_outbound_dispatch.events(message_id,attempt_id,company_id,environment,kind,facts)
    SELECT message_id,id,company_id,environment,'provider_call_entered','{}' FROM gridex_outbound_dispatch.attempts WHERE id=$1`,[attempt])

for (const lane of lanes) {
  it(lane+' still blocks the original active address',async()=>{
    await expect(prepare(lane,'ACTIVE@example.invalid')).rejects.toThrow(denied)
  })
  it(lane+' refuses the prior address after a change, inactivation and a newer published file',async()=>{
    await history()
    await db.exec(`UPDATE platform_actor_routes SET communication_address='changed@example.invalid',status='inactive' WHERE id='${old}'`)
    await history({n:2,hold:{...oldHold,routeId:id(40),address:'next@example.invalid'}})
    await expect(prepare(lane,'91100@ediel.se, Old <OLD@EXAMPLE.INVALID>')).rejects.toThrow(denied)
  })
  it(lane+' includes previously active routes without automatic sending',async()=>{
    await history({hold:{...oldHold,before:{status:'active',autoSend:false,verified:true}}})
    await expect(prepare(lane)).rejects.toThrow(denied)
  })
  it(lane+' rechecks a pending attempt when a decision is committed between prepare and enter',async()=>{
    const attempt = await prepare(lane)
    await history()
    await expect(enter(lane,attempt)).rejects.toThrow(denied)
  })
  it(lane+' also blocks a newly activated address between prepare and enter',async()=>{
    const attempt = await prepare(lane)
    await db.exec(`UPDATE platform_actor_routes SET status='active',is_verified=true WHERE id='${old}'`)
    await expect(enter(lane,attempt)).rejects.toThrow(denied)
  })
  it(lane+' preserves production, the test system and replies to an inbound test original',async()=>{
    await history()
    await enter(lane,await prepare(lane,address,business,'production'))
    await enter(lane,await prepare(lane,'91100@ediel.se'))
    await enter(lane,await prepare(lane,'sandbox@example.invalid'))
    for (const family of ['CONTRL','APERAK','UTILTS_ERR']) {
      const msg = (await db.query<{id:string}>(`INSERT INTO ediel_messages VALUES(gen_random_uuid(),$1,
        'outbound','test',$2,$3) RETURNING id`,[company,family,inbound])).rows[0].id
      await enter(lane,await prepare(lane,address,msg))
    }
  })
  it.each([null,id(9),id(10)])(lane+' rejects missing or mismatched reply source %s',async original=>{
    await history()
    await db.query(`INSERT INTO ediel_messages VALUES($1,$2,'outbound','test','CONTRL',$3)`,[id(45),company,original])
    await expect(prepare(lane,address,id(45))).rejects.toThrow(denied)
  })
}

it.each([
  {audit:'none'}, {audit:'wrong'}, {audit:'tenant'}, {badBinding:true}, {noConfirmation:true}, {version:2},
  {hold:{...oldHold,address:'  '}}, {hold:{...oldHold,address:null}},
] satisfies Receipt[])('uses only a committed, bound, non-empty historical address %j',async input=>{
  await history(input)
  await enter(lanes[0],await prepare(lanes[0]))
})
it('grants no direct access to the private trigger',async()=>{
  expect((await db.query(`SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) x(r)
    WHERE has_function_privilege(r,'${addedGuard}()','EXECUTE')`)).rows).toEqual([])
})


const digest = (n:number) => createHash('sha256').update('synthetic-'+n).digest('hex')
const priorAddress = 'prior@example.invalid'
const stopped = {
  routeId: old, actorId: actor, edielId: '77777', family: 'PRODAT', address: priorAddress,
  subaddress: null, reference: null, reason: 'changed_wire', oldWireSha256: 'b'.repeat(64),
  candidateWireSha256:'d'.repeat(64), rowSha256:'c'.repeat(64), before: oldHold.before, held: oldHold.after,
}
const moved = {
  routeId:old,disposition:'same_id_new_wire',oldRightRetained:false,
  replacement:{address:'new@example.invalid',subaddress:null,reference:null,status:'active',verified:true,
    wireSha256:stopped.candidateWireSha256,autoSend:false},
}
const transition = {priorPlanId:id(102),previousSha256:digest(1),newSha256:digest(2),stops:[stopped],results:[moved]}
for (const lane of lanes) {
  it(lane+' retains earlier v3 and v4 legacy protection after a replacement',async()=>{
    await history()
    await history({n:2,version:4,previous:transition})
    await expect(prepare(lane)).rejects.toThrow(denied)
  })
  it(lane+' protects a legacy address appearing first in v4',async()=>{
    await history({version:4,previous:{priorPlanId:null,previousSha256:null,newSha256:digest(1),stops:[],results:[]}})
    await expect(prepare(lane)).rejects.toThrow(denied)
  })
  it(lane+' keeps a previous electricity address off limits after route ID reuse and another file',async()=>{
    await history()
    await history({n:2,version:4,previous:transition})
    await history({n:3,version:4,previous:{priorPlanId:id(202),previousSha256:digest(2),newSha256:digest(3),stops:[],results:[]}})
    await db.exec(`UPDATE platform_actor_routes SET communication_address='new@example.invalid',status='inactive' WHERE id='${old}'`)
    await expect(prepare(lane,'91100@ediel.se, <PRIOR@EXAMPLE.INVALID>')).rejects.toThrow(denied)
  })
  it(lane+' prevents pending test delivery to a removed electricity address',async()=>{
    await history()
    const attempt=await prepare(lane,priorAddress)
    await history({n:2,version:4,previous:{...transition,
      stops:[{...stopped,reason:'missing_owner',candidateWireSha256:null}],
      results:[{...moved,disposition:'no_replacement',replacement:null}]}})
    await expect(enter(lane,attempt)).rejects.toThrow(denied)
  })
  it(lane+' does not mistake an uncommitted simulation for an installed electricity source',async()=>{
    await history()
    await history({n:2,version:4,previous:transition,audit:'none'})
    await enter(lane,await prepare(lane,priorAddress))
  })
}
