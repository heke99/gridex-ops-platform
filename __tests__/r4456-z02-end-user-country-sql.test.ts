// r4456: GR.08, GR.20
// A received Z02 with a missing, empty, blank or wrong country (field 237 or 316) is applied like a
// complete one. The gate function runs from the migration text on the full schema, on a copy of the job table so
// that only this gate decides. All identities are synthetic.
import {readFileSync} from 'node:fs'
import type {PGlite} from '@electric-sql/pglite'
import {afterAll,beforeAll,expect,it} from 'vitest'
import {createFullCanonicalDatabase} from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION=readFileSync('supabase/migrations/20261226300000_z02_country_never_stops_application.sql','utf8')
const id=(n:number)=>`5e200000-0000-4000-8000-${String(n).padStart(12,'0')}`
const COMPANY=id(1),OTHER=id(2),CUSTOMER=id(3),SITE=id(4),REQUEST=id(5)
const POINT='735123456789012345'
const wire=(edit:(raw:string)=>string=raw=>raw)=>edit(["UNH+1+PRODAT:D:97A:UN:E2SE6A","BGM+Z02+D+9+AB",`LIN+1++${POINT}:::9`,
 "CCI++Z04","CAV+Z12","CCI++Z13","CAV+Z22","RFF+Z05:GRID","RFF+LI:CASE-1",
 "NAD+UD+198112189876:SE2:260++Test Person+Testgatan 1+Teststad++12345+SE",`NAD+IT+${POINT}::9+++Testgatan 1+Teststad++12345+SE`].join("'")+"'")
let db:PGlite

type Row={status:string;result:{reason_code?:string;z02_payload_validation_status?:string}}
const gate=async(raw:string,company=COMPANY)=>{
 await db.exec('begin')
 try{
  await db.exec('set local session_replication_role=replica')
  await db.query('update public.ediel_messages set raw_payload=$1 where id=$2',[raw,id(6)])
  const row=(await db.query<Row>(`insert into z02_jobs(company_id,customer_id,customer_site_id,job_type,status,payload,result)
   values($1,$2,$3,'apply_inbound_grid_owner_response','queued',$4::jsonb,'{"z02_correlation_status":"exact"}') returning status,result`,
  [company,CUSTOMER,SITE,JSON.stringify({customer_info_request_id:REQUEST,ediel_message_id:id(6)})])).rows[0]
  return {status:row.status,reason:row.result.reason_code??null,valid:row.result.z02_payload_validation_status??null}
 }finally{await db.exec('rollback')}
}
const attach=()=>db.exec(`drop trigger if exists gate on z02_jobs;create trigger gate before insert on z02_jobs
 for each row execute function public.gridex_gate_inbound_z02_required_payload();
 alter table z02_jobs enable always trigger gate`)
const withoutCountry=(raw:string)=>raw.replace("Teststad++12345+SE'NAD+IT","Teststad++12345'NAD+IT")
// The country is the last element of NAD+UD (316) and of NAD+IT (237).
const country=(raw:string,party:'UD'|'IT',ending:string)=>raw.replace(new RegExp(`(NAD\\+${party}\\+[^']*\\+12345)\\+SE'`),(_,start:string)=>start+ending)
const FORMS=[['missing',"'"],['empty',"+'"],['blank',"+ '"],['blank with a tab',"+ \t'"],['released blank',"+? '"],['wrong',"+NO'"],['unknown',"+??'"]] as const
const PARTIES=[['316','UD'],['237','IT']] as const
const CASES=PARTIES.flatMap(([field,party])=>FORMS.map(([form,ending])=>[field,form,party,ending] as const))
const interchange=(raw=wire())=>"UNB+UNOC:3+91100:ZZ+12345:14+261101:1200+1'"+raw.replace("LIN+1","NAD+FR+91100:160:SVK'NAD+DO+12345:160:SVK'LIN+1")+"UNT+13+1'UNZ+1+1'"
const core=async(raw:string)=>(await db.query<{wire:unknown}>('select gridex_received_sources.z02_core_wire_v1($1) wire',[raw])).rows[0].wire
const lexed=async(raw:string)=>(await db.query<{ok:boolean}>('select gridex_received_sources.closure_wire_tokens_v2($1) is not null ok',[raw])).rows[0].ok
const rights=async()=>(await db.query(`select oid::regprocedure::text name,proacl::text acl,prosecdef,provolatile,proconfig from pg_proc where oid in
 ('public.gridex_gate_inbound_z02_required_payload'::regproc,'gridex_received_sources.z02_core_wire_v1'::regproc) order by 1`)).rows
let rightsBefore:unknown

beforeAll(async()=>{
 db=await createFullCanonicalDatabase()
 // Production registers every correction-process producer table; its capture trigger always runs.
 await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
  join pg_proc p on p.oid=t.tgfoid where p.proname='capture_v1' and p.pronamespace='gridex_correction_process'::regnamespace`)
 await db.exec(`insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture')`)
 await db.exec(`create temp table z02_jobs as select company_id,customer_id,customer_site_id,job_type,status,payload,result from public.customer_operation_jobs with no data`)
 await db.exec('set session_replication_role=replica')
 const seed=async(table:string,values:Record<string,unknown>)=>{
  const required=(await db.query<{name:string;type:string}>(`select a.attname name,format_type(a.atttypid,a.atttypmod) type from pg_attribute a
   where a.attrelid=$1::regclass and a.attnum>0 and not a.attisdropped and a.attnotnull and not a.atthasdef and a.attidentity='' and a.attgenerated=''`,[table])).rows
  const row:Record<string,unknown>=Object.fromEntries(required.map(({name,type})=>[name,type==='uuid'?id(99):/^(integer|bigint|numeric)/.test(type)?0
   :type==='boolean'?false:/^(timestamp|date)/.test(type)?'2026-11-01':type==='jsonb'?'{}':type.endsWith('[]')?'{}':'fixture']))
  Object.assign(row,values);const names=Object.keys(row)
  await db.query(`insert into ${table}(${names.join(',')}) values(${names.map((_,index)=>`$${index+1}`).join(',')})`,names.map(name=>row[name]))
 }
 await seed('public.customers',{id:CUSTOMER,company_id:COMPANY,customer_type:'private',personal_number:'198112189876'})
 await seed('public.customer_sites',{id:SITE,company_id:COMPANY,customer_id:CUSTOMER,facility_id:POINT,street:'Testgatan 1',postal_code:'12345',city:'Teststad',country:'SE'})
 await seed('public.customer_info_requests',{id:REQUEST,company_id:COMPANY,customer_id:CUSTOMER})
 await seed('public.ediel_messages',{id:id(6),company_id:COMPANY,direction:'inbound',message_family:'PRODAT',message_code:'Z02',raw_payload:wire()})
 await db.exec('set session_replication_role=origin')
 rightsBefore=await rights()
 await db.exec(MIGRATION);await attach()
},600_000)
afterAll(async()=>{await db?.close()})

it('lets a complete Z02 and a Z02 without 316 through in the same way',async()=>{
 const complete=await gate(wire())
 expect(complete).toEqual({status:'queued',reason:null,valid:'valid'})
 expect(withoutCountry(wire())).not.toBe(wire())
 expect(await gate(withoutCountry(wire()))).toEqual(complete)
})
it.each([
 ['the postcode (231)',(raw:string)=>raw.replace("Teststad++12345+SE'NAD+IT","Teststad+++SE'NAD+IT"),'z02_required_end_user_fields_missing'],
 ['the city (232)',(raw:string)=>raw.replace("Testgatan 1+Teststad++12345+SE'NAD+IT","Testgatan 1+++12345+SE'NAD+IT"),'z02_required_end_user_fields_missing'],
 ['the name (228)',(raw:string)=>raw.replace('++Test Person+','+++'),'z02_required_end_user_fields_missing'],
 ['the grid area (260)',(raw:string)=>raw.replace("RFF+Z05:GRID'",''),'z02_required_grid_area_missing'],
])('still stops a Z02 without %s, with or without 316',async(_name,edit,reason)=>{
 for(const raw of [wire(edit),wire(edit).replace("+SE'NAD+IT","'NAD+IT")])expect(await gate(raw)).toEqual({status:'needs_review',reason,valid:null})
})
it('still stops another customer and another company',async()=>{
 expect(await gate(withoutCountry(wire()).replace('198112189876','199001011234'))).toMatchObject({status:'needs_review',reason:'z02_end_user_identity_conflict'})
 expect(await gate(withoutCountry(wire()),OTHER)).toMatchObject({status:'needs_review',reason:'z02_payload_context_missing'})
})
it.each(CASES)('applies a Z02 with field %s %s',async(_field,_form,party,ending)=>{
 const raw=country(wire(),party,ending)
 expect(raw).not.toBe(wire())
 expect(await gate(raw)).toEqual({status:'queued',reason:null,valid:'valid'})
 const full=interchange(),changed=country(full,party,ending)
 expect(changed).not.toBe(full)
 const expected=await core(full)
 expect(expected).toMatchObject({code:'Z02',objects:[{objectId:POINT,customerId:'198112189876',installationPostcode:'12345'}]})
 expect(await core(changed)).toEqual(expected)
})
it('reads two blank countries, line breaks and other separators in the same way',async()=>{
 const both=country(country(interchange(),'UD',"+ '"),'IT',"+ '"),expected=await core(interchange())
 // The shared lexer itself is unchanged and still holds the message.
 expect(await lexed(both)).toBe(false)
 for(const raw of [both,"UNA:+.? '"+both,both.replaceAll("'","'\r\n"),"UNA:+.? '\n"+both.replaceAll("'","'\n"),
  "UNA|^.\\ ]"+both.replaceAll(':','|').replaceAll('+','^').replaceAll("'",']')])expect(await core(raw)).toEqual(expected)
})
it('leaves released separators in the other values alone',async()=>{
 const named=(raw:string)=>raw.replace('Test Person',"O?'Test?+NAD??")
 const expected=await core(named(interchange()))
 expect(expected).toMatchObject({objects:[{customerName:"O'Test+NAD?"}]})
 expect(await core(named(country(interchange(),'UD',"+ '")))).toEqual(expected)
})
it.each([
 ['a blank postcode (235) last in NAD+IT',(raw:string)=>country(raw,'IT',"'").replace(/12345'(?=UNT)/,"12345 '")],
 ['a blank ending in RFF',(raw:string)=>raw.replace('CASE-1','CASE-1 ')],
 ['a blank ending in another NAD',(raw:string)=>raw.replace("NAD+FR+91100:160:SVK'","NAD+FR+91100:160:SVK '")],
 ['text after the last segment',(raw:string)=>raw+'X'],
])('still holds %s, also with a blank country',async(_name,edit)=>{
 for(const raw of [edit(interchange()),edit(country(interchange(),'UD',"+ '"))]){expect(raw).not.toBe(interchange());expect(await core(raw)).toBeNull()}
})
it('reads the longest accepted text in linear time, also when it can never be complete',async()=>{
 for(const raw of ['x'.repeat(262_000)+"?'","?'".repeat(131_000),"NAD+UD"+'+'.repeat(262_000)+" '"]){
  await db.exec("begin;set local statement_timeout='20s'")
  try{expect(await core(raw)).toBeNull()}finally{await db.exec('rollback')}
 }
 expect(await core(interchange()+' '.repeat(262_144)+"'")).toBeNull()
})
it.each([['postcode (235)','12345+SE\'UNT','54321+SE\'UNT','z02_installation_postcode_conflict'],
 ['city (236)','Teststad++12345+SE\'UNT','Annanstad++12345+SE\'UNT','z02_installation_city_conflict']])
('still stops another installation %s, whatever the country',async(_name,from,to,reason)=>{
 for(const ending of ["+SE'","+ '","+NO'"]){
  const changed=(wire()+'UNT').replace(from,to)
  expect(changed).not.toBe(wire()+'UNT')
  const raw=changed.slice(0,-3).replace(/\+SE'$/,ending)
  expect(await gate(raw)).toMatchObject({status:'needs_review',reason})
 }
})
it('stops when a current function is not the expected one, and can run again on its own result',async()=>{
 await db.exec('begin')
 try{await db.exec(MIGRATION)}finally{await db.exec('rollback')}
 for(const [signature,language] of [['public.gridex_gate_inbound_z02_required_payload()','trigger'],['gridex_received_sources.z02_core_wire_v1(p_raw text)','jsonb']]){
  await db.exec('begin')
  try{
   await db.exec(`create or replace function ${signature} returns ${language} language plpgsql set search_path to 'pg_catalog' as $x$begin return null; end$x$`)
   await expect(db.exec(MIGRATION)).rejects.toThrow('z02_country_prerequisite_changed')
  }finally{await db.exec('rollback')}
 }
})
it('keeps the rights of both functions',async()=>{expect(await rights()).toEqual(rightsBefore)})
