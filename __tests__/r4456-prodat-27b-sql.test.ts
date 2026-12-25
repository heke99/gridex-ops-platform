// r4456: J10, J11, V03, AV05
// ediel-rule: PRODAT-VERSION-MOTTAG, PRODAT-VERSION-SAND
import { readFileSync } from 'node:fs'
import { ruleEditionBlock } from './helpers/smodeDb'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
const march = '2027-03-31T21:59:59.999Z', april = '2027-03-31T22:00:00Z'
const id = (n:number) => '00420000-0000-4000-8000-'+String(n).padStart(12,'0')
const value = async(sql:string,args:unknown[]=[]) => (await db.query<{v:unknown}>('select '+sql+' v',args)).rows[0].v
const wire = (ack:boolean, code='E2SE7A', day='270401', tenant=1) => {
  const [from,to] = ack?['22222','1111'+tenant]:['1111'+tenant,'22222']
  const body = [ack?'BGM+++34':'BGM+Z01+DOC+9',...(ack?['RFF+ACW:DOC']:[]),
    'NAD+FR+'+from+':160:SVK','NAD+DO+'+to+':160:SVK',
    ...(ack?['ERC+100::260','FTX+AAO+++OK','RFF+Z07:TEST','RFF+LI:A']:['LIN+1++TEST:::89','RFF+LI:A'])]
  return [`UNB+UNOC:3+${from}:14+${to}:14+${day}:0000+I++23-DDQ-PRODAT`,
    'UNH+M+'+(ack?'APERAK:D:96A':'PRODAT:D:97A')+':UN:'+code,...body,'UNT+'+(body.length+2)+'+M','UNZ+1+I',''].join("'")
}
const objects = JSON.stringify([{lineIndex:0,id:'TEST',li:'A'}])
const scopes = (ack:string,original:string) => value('gridex_ediel_ack_guide.prodat_outcomes_v2($1,$2,$3)',[ack,original,objects])

beforeAll(async()=>{
  vi.useFakeTimers({toFake:['Date'],now:new Date(march)})
  db=await createFullCanonicalDatabase()
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql','utf8')))
  await applyForwardMigration(db,'20270103400000_ediel_z03h_bilateral_agreement')
  await applyForwardMigration(db,'20270120500000_prodat_ack_editions')
},180000)
beforeEach(async()=>{vi.setSystemTime(new Date(april));await db.exec('begin;set local session_replication_role=replica')})
afterEach(async()=>{await db.exec('rollback')})
afterAll(async()=>{vi.useRealTimers();await db?.close()})

it.each([1,2,3])('binds original and response for company %i and requires a complete replay ledger',async n=>{
  const company=id(n),source=id(10+n),ack=id(20+n)
  const raw=wire(true,'E2SE7A','270401',n),original=wire(false,'E2SE7A','270401',n)
  expect(await scopes(raw,original)).toMatchObject([{scope:'object',outcome:'positive'}])
  for (const fn of ['gridex_ediel_ack_guide.prodat_outcomes_v1','gridex_ack_authority.prodat_physical_scoped_outcomes_v1']) {
    expect(await value(fn+'($1,$2)',[raw,original])).toMatchObject([{scope:'object',outcome:'positive'}])
  }
  expect(await value('gridex_ediel_ack_guide.prodat_wire_responses_v1($1,$2)',[raw,objects])).toMatchObject([{scope:'object',li:'A'}])
  await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload,related_message_id)
   values ($1,$2,'test','inbound','PRODAT','Z01','received',$3,null),($4,$2,'test','outbound','APERAK','APERAK','draft',$5,$1)`,[source,company,original,ack,raw])
  await db.query(`insert into gridex_ediel_ack_guide.established_prodat_acks values ($1,$2,$3,'test',encode(sha256(convert_to($4,'UTF8')),'hex'),encode(sha256(convert_to($5,'UTF8')),'hex'))`,[ack,source,company,raw,original])
  const check=(fn:string)=>db.query('select '+fn+'(m) from public.ediel_messages m where id=$1',[ack])
  const replay=()=>check('gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2')
  await check('gridex_ediel_ack_guide.require_prodat_scope_v1')
  await replay()
  expect(await value('(select count(*)::int from gridex_ediel_ack_guide.outbound_prodat_scopes where ack_message_id=$1 and company_id=$2)',[ack,company])).toBe(1)
  await db.query('delete from gridex_ediel_ack_guide.outbound_prodat_scopes where ack_message_id=$1',[ack])
  await expect(replay()).rejects.toThrow(/scope_original_changed/)
})
it.each(['gridex_ediel_ack_guide.require_prodat_scope_v1','gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2'])('never skips %s on missing evidence',async fn=>{
  await expect(value(fn+"(jsonb_populate_record(null::public.ediel_messages,$1))",[JSON.stringify({direction:'outbound',message_family:'APERAK',raw_payload:wire(true)})])).rejects.toThrow(/source/)
})
it('can answer a March original in April and keeps its physical projection',async()=>{
  const old=wire(false,'E2SE6A','270331')
  expect(await scopes(wire(true),old)).toMatchObject([{outcome:'positive'}])
  expect(await value('gridex_ack_authority.prodat_physical_source_projection_version_v1($1) = gridex_ack_authority.prodat_physical_source_projection_version_v1()',[old])).toBe(true)
  expect(await value('gridex_ack_authority.prodat_physical_source_projection_version_v1($1)',[wire(false)])).toMatchObject({edition:'27.A:r1'})
})
it.each(['PRODAT','APERAK'])('checks reference and unused UNH elements for %s',async family=>{
  const raw=wire(family==='APERAK')
  const long=raw.replace('UNH+M+','UNH+123456789012345+')
  expect(await value('gridex_ediel_ack_guide.message_reference_profile_violation_v1($1)',[raw])).toBe(false)
  expect(await value('gridex_ediel_ack_guide.message_reference_profile_violation_v1($1)',[long])).toBe(true)
  expect(await value("gridex_ediel_ack_guide.unused_unh_violation_v1($1,'outbound')",[raw.replace('E2SE7A','E2SE7A+X')])).toBe(true)
})
it.each(['270331','270230','bad'])('rejects premature or invalid 27.A date %s',async day=>{
  await expect(scopes(wire(true,'E2SE7A',day),wire(false))).rejects.toThrow()
})
it('rejects the wrong company and association',async()=>{
  await db.exec('savepoint wrong')
  await expect(scopes(wire(true),wire(false,'E2SE7A','270401',2))).rejects.toThrow()
  await db.exec('rollback to wrong')
  await expect(scopes(wire(true,'OTHER'),wire(false))).rejects.toThrow()
})

it.each([1,2,3])('uses Swedish send time without rewriting a pending response, company %i',async n=>{
  const check=(raw:string)=>value('gridex_ediel_ack_guide.require_prodat_scope_v1(jsonb_populate_record(null::public.ediel_messages,$1))',
    [JSON.stringify({company_id:id(n),direction:'outbound',message_family:'APERAK',raw_payload:raw})])
  for (const [at,code,day] of [[march,'E2SE6A','270331'],[april,'E2SE7A','270401']]) {
    vi.setSystemTime(new Date(at))
    await db.exec('savepoint frame')
    await expect(check(wire(true,code,day,n))).rejects.toThrow('ediel_prodat_ack_source_scope_required')
    await db.exec('rollback to frame')
    const stale=code==='E2SE7A'?wire(true,'E2SE6A','270331',n):wire(true,'E2SE7A','270401',n)
    await expect(check(stale)).rejects.toThrow('outbound_dispatch_prodat_edition_expired')
    await db.exec('rollback to frame')
  }
  expect(await scopes(wire(true,'E2SE6A','270331',n),wire(false,'E2SE6A','270331',n))).toMatchObject([{outcome:'positive'}])
})
it('keeps ignored-field evidence tied to the UNH in its own interchange',async()=>{
  const rule=(raw:string)=>value('gridex_received_sources.prodat_ignored_rule_v1(gridex_received_sources.closure_wire_tokens_v2($1))',[raw])
  expect(await rule(wire(false,'E2SE6A','270331'))).toBe('PRODAT26A:P119')
  expect(await rule(wire(false))).toBe('27.A:r1')
  expect(await rule(wire(false,'E2SE7A','270331'))).toBeNull()
  expect(await rule(wire(false,'OTHER'))).toBeNull()
})

async function bilateralFixture(){
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing`)
  const both = ['26','27']
  for (const v of both) {
    const pack=id(Number(v))
    await db.exec(`insert into public.ediel_rule_packs(id,market,family,guide_version,guide_revision,unh_association_code,
        valid_from,status,source_document,source_hash)
      values ('${pack}','electricity','PRODAT','${v}.A','${v==='26'?3:1}','E2SE${v[1]}A','20${v}-04-01','active','test',repeat('a',64));
      insert into public.ediel_rule_pack_sources(rule_pack_id,source_type,priority,title,source_hash)
      values ('${pack}','technical_guide',3,'test',repeat('b',64));
      insert into public.ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile)
      values ('${pack}','Z08','LK','outbound','test','Z08${v}','{}'),('${pack}','Z05','LK','inbound','test','Z05${v}','{}');
      insert into public.ediel_field_rules(rule_key,message_family,message_code,subtype,version,field_key,field_label,segment_path,requirement,valid_from)
      values ('prodat_${v}a_test','PRODAT','Z08','LK','${v}A','field${v}','test','LIN','R','20${v}-04-01');
      insert into public.ediel_ack_rules(rule_pack_id,inbound_family,message_code,syntax_response,application_response,deadline_minutes)
      values ('${pack}','PRODAT','Z08','CONTRL','APERAK',30)`)
  }
  for(const n of [1,2,3]){
    const company=id(n),actor=id(50+n),dso=id(60+n),receiver='2222'+n
    await db.exec(`insert into public.tenant_ediel_profiles(company_id,environment,is_enabled,valid_from)
      values ('${company}','test',true,'2026-01-01');
      insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      values ('${company}','test','${actor}','EdielId','1111${n}','2026-01-01');
      insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      values ('${company}','test','${actor}','electricity_supplier','2026-01-01');
      insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified,valid_from)
      values ('${dso}','EdielId','${receiver}',true,'2026-01-01');
      insert into public.tenant_bilateral_agreements(id,company_id,environment,counterparty_actor_id,capability_code,terms,valid_from,source_reference,is_enabled)
      values ('${id(70+n)}','${company}','test','${dso}','PRODAT:BILATERAL:closure_request_lk','{}','2026-01-01','test',true);
      insert into public.grid_owners(id,company_id,ediel_id,environment,is_active,owner_code,name)
      values ('${id(80+n)}','${company}','${receiver}','test',true,'T${n}','test');
      insert into public.customer_sites(id,company_id,customer_id,grid_owner_id)
      values ('${id(90+n)}','${company}','${id(100+n)}','${id(80+n)}');
      insert into public.metering_points(id,company_id,site_id,metering_point_id,grid_area_code,grid_owner_ediel_id)
      values ('${id(110+n)}','${company}','${id(90+n)}','735999000000000001','AAA','${receiver}')`)
  }
}

it('binds only the two LK profiles, fields and parties for the current edition in each company',async()=>{
  await bilateralFixture()
  for (const [time,version] of [[march,26],[april,27]] as const) {
    vi.setSystemTime(new Date(time))
    // PostgreSQL freezes now() within the transaction. Start a new statement
    // for the edition, which follows statement_timestamp().
    for (const n of [1,2,3]) {
      const read=(v:number,owner=n)=>value('gridex_bilateral_prodat.scope_v1($1,$2)',[id(n),JSON.stringify({
        kind:'closure_request_lk',environment:'test',rulePackId:id(v),bilateralAgreementId:id(70+owner),
        gridAreaCode:'AAA',validFrom:'2027-03-01',validTo:'2027-05-01'})])
      expect(await read(version)).toMatchObject({companyId:id(n),legalSenderId:'1111'+n,
        sourceVersion:version===26?'26.A:r3':'27.A:r1',sourceGrammar:{fields:[{version:version+'A'}]}})
      expect(await read(53-version)).toBeNull()
      expect(await read(version,n%3+1)).toBeNull()
    }
  }
})

it('does not apply an older APERAK edition to a newer original', async () => {
  await expect(scopes(wire(true,'E2SE6A','270331'),wire(false))).rejects.toThrow()
})

it('preserves the separate historical gas evidence without admitting gas for electricity', async () => {
  const raw=wire(false,'E2SE6B','270331').replace('23-DDQ-PRODAT','27-DDQ-PRODAT')
  expect(await value('gridex_received_sources.prodat_ignored_rule_v1(gridex_received_sources.closure_wire_tokens_v2($1))',[raw])).toBe('PRODAT26A:P119')
  expect(await value("gridex_ack_authority.prodat_original_edition_v1($1,'PRODAT')",[raw])).toBeNull()
})

it.each(['gridex_ediel_ack_guide.require_prodat_scope_v1','gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2'])('keeps an unrelated UTILTS response separate in %s',async fn=>{
  const raw=wire(true).replace('APERAK:D:96A:UN:E2SE7A','APERAK:D:04A:UN:E5SE5A').replace('23-DDQ-PRODAT','23-DDQ-UTILTS')
  const ask=()=>value(fn+"(jsonb_populate_record(null::public.ediel_messages,$1))",[JSON.stringify({company_id:id(1),environment:'test',related_message_id:id(42),direction:'outbound',message_family:'APERAK',raw_payload:raw})])
  await ask()
  await db.query("insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload) values ($1,$2,'test','inbound','PRODAT','Z01','received',$3)",[id(42),id(1),wire(false)])
  await expect(ask()).rejects.toThrow(/scope_required/)
})

it.each([[march,26],[april,27]] as const)('AV05 keeps H approval separate for all three companies at %s',async (instant,version)=>{
  vi.setSystemTime(new Date(instant))
  // The approval chain uses transaction time, including the version of the agreement.
  await db.exec("rollback;begin;set local timezone='UTC';set local session_replication_role=replica")
  await bilateralFixture()
  await db.exec(`
    insert into public.ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile)
      select p.id,code,'H',direction,'test',code||'H'||p.guide_version,'{}'
      from public.ediel_rule_packs p cross join (values ('Z03','outbound'),('Z04','inbound'),('Z05','inbound'))v(code,direction);
    insert into public.ediel_field_rules(rule_key,message_family,message_code,subtype,version,field_key,field_label,segment_path,requirement,valid_from)
      select 'prodat_'||lower(r.version)||'_'||code,'PRODAT',code,'H',r.version,'test'||r.version,'test','LIN','R',valid_from
      from public.ediel_field_rules r cross join (values ('Z03'),('Z04'),('Z05'))v(code) where r.message_code='Z08';
    update public.ediel_ack_rules set message_code='*';
  `)
  for(const n of [1,2,3]){
    const company=id(n),agreement=id(120+n)
    await db.query("insert into public.companies(id,name,status) values($1,$2,'active')",[company,'Test '+n])
    await db.query("insert into auth.users(id,email_confirmed_at) values($1,now()),($2,now())",[id(130+n),id(140+n)])
    await db.query("insert into public.user_profiles(id,user_status) values($1,'active'),($2,'active')",[id(130+n),id(140+n)])
    await db.query(`insert into public.tenant_bilateral_agreements(id,company_id,environment,counterparty_actor_id,capability_code,terms,valid_from,source_reference,is_enabled)
      values ($1,$2,'test',$3,'PRODAT:BILATERAL:normal_start_h','{}','2026-01-01','test',true)`,[agreement,company,id(60+n)])
    const open=async()=>{
      await db.exec('set local session_replication_role=origin')
      await value("gridex_bilateral_prodat.open_start_h_ground_v1($1,$2,$3,'test')",[company,id(110+n),id(130+n)])
      await db.exec('set local session_replication_role=replica')
    }
    const versions=()=>value("(select array_agg(scope->>'sourceVersion') from gridex_bilateral_prodat.artifacts where company_id=$1)",[company])
    await open()
    expect(await versions()).toBeNull()
    await db.query(`insert into gridex_bilateral_prodat.start_h_decisions(company_id,environment,agreement_id,decision,agreement,actor_user_id,reason)
      select company_id,environment,id,'approved',to_jsonb(a),$2,'test' from public.tenant_bilateral_agreements a where a.id=$1`,[agreement,id(140+n)])
    if(version===26){
      // 1.16d by itself accepts both revisions. Only the registered send
      // edition may produce a new ground, even with an approved agreement.
      await db.exec("savepoint revision;update public.ediel_rule_packs set guide_revision='4' where guide_version='26.A'")
      await open()
      expect(await versions()).toBeNull()
      await db.exec('rollback to revision')
    }
    await open()
    expect(await versions()).toEqual([version===26?'26.A:r3':'27.A:r1'])
    const approved=()=>value(`(select gridex_bilateral_prodat.start_h_approved_v1(a,r,true)
      from gridex_bilateral_prodat.artifacts a join gridex_bilateral_prodat.reviews r on r.artifact_id=a.id where a.company_id=$1)`,[company])
    expect(await approved()).toBe(true)
    await db.query(`insert into gridex_bilateral_prodat.start_h_decisions(company_id,environment,agreement_id,decision,agreement,actor_user_id,reason)
      select company_id,environment,id,'withdrawn',to_jsonb(a),$2,'test' from public.tenant_bilateral_agreements a where a.id=$1`,[agreement,id(140+n)])
    expect(await approved()).toBe(false)
    await db.query("update public.tenant_bilateral_agreements set capability_code='PRODAT:BILATERAL:own_end_h' where id=$1",[id(70+n)])
    const ownEnd=(v:number)=>value('gridex_bilateral_prodat.scope_v1($1,$2)',[company,JSON.stringify({
      kind:'own_end_h',environment:'test',rulePackId:id(v),bilateralAgreementId:id(70+n),
      gridAreaCode:'AAA',validFrom:'2027-03-01',validTo:'2027-05-01'})])
    expect(await ownEnd(version)).toMatchObject({companyId:company,sourceGrammar:{fields:[{message_code:'Z05',version:version+'A'}]}})
    expect(await ownEnd(53-version)).toBeNull()
  }
})
