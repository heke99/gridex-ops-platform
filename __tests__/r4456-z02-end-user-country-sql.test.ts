// r4456: GR.08, GR.15, GR.16, GR.17, GR.18, GR.20, GR.21, GR.22
// A received Z02 with a missing, empty, blank or wrong country (field 237 or 316), or with blanks last in
// NAD+UD, NAD+IT or the invoicee group (NAD+IV), is applied like a complete one, and answered
// like a complete one. The functions run from the migration text on the full schema; the gate runs on a copy of the job table so that only this gate decides. All identities are synthetic.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import type {PGlite} from '@electric-sql/pglite'
import {afterAll,beforeAll,expect,it} from 'vitest'
import {CANONICAL_ACK_GUIDE_CONSTRAINTS} from '@/lib/ediel/rulebook/ackGuidePolicy'
import {Z02_COUNTRY_ENDINGS} from './fixtures/z02-country-endings'
import {createFullCanonicalDatabase} from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION=readFileSync('supabase/migrations/20261226300000_z02_country_never_stops_application.sql','utf8')
const id=(n:number)=>`5e200000-0000-4000-8000-${String(n).padStart(12,'0')}`
const COMPANY=id(1),OTHER=id(2),CUSTOMER=id(3),SITE=id(4),REQUEST=id(5)
const POINT='735123456789012345'
const wire=(edit:(raw:string)=>string=raw=>raw)=>edit(["UNH+1+PRODAT:D:97A:UN:E2SE6A","BGM+Z02+D+9+AB",`LIN+1++${POINT}:::9`,
 "CCI++Z04","CAV+Z12","CCI++Z13","CAV+Z22","RFF+Z05:GRID","RFF+LI:CASE-1",
 "NAD+UD+198112189876:SE2:260++Test Person+Testgatan 1+Teststad++12345+SE",`NAD+IT+${POINT}::9+++Testgatan 1+Teststad++12345+SE`].join("'")+"'")
let db:PGlite

type Row={status:string;result:{reason_code?:string;z02_payload_validation_status?:string;z02_payload_validation?:{installation_country?:string|null}}}
let stored:string|null|undefined
const gate=async(raw:string,company=COMPANY)=>{
 await db.exec('begin')
 try{
  await db.exec('set local session_replication_role=replica')
  await db.query('update public.ediel_messages set raw_payload=$1 where id=$2',[raw,id(6)])
  const row=(await db.query<Row>(`insert into z02_jobs(company_id,customer_id,customer_site_id,job_type,status,payload,result)
   values($1,$2,$3,'apply_inbound_grid_owner_response','queued',$4::jsonb,'{"z02_correlation_status":"exact"}') returning status,result`,
  [company,CUSTOMER,SITE,JSON.stringify({customer_info_request_id:REQUEST,ediel_message_id:id(6)})])).rows[0]
  stored=row.result.z02_payload_validation?.installation_country
  return {status:row.status,reason:row.result.reason_code??null,valid:row.result.z02_payload_validation_status??null}
 }finally{await db.exec('rollback')}
}
const attach=()=>db.exec(`drop trigger if exists gate on z02_jobs;create trigger gate before insert on z02_jobs
 for each row execute function public.gridex_gate_inbound_z02_required_payload();
 alter table z02_jobs enable always trigger gate`)
const withoutCountry=(raw:string)=>raw.replace("Teststad++12345+SE'NAD+IT","Teststad++12345'NAD+IT")
// The country is the last element of NAD+UD (316) and of NAD+IT (237).
const country=(raw:string,party:'UD'|'IT',ending:string)=>raw.replace(new RegExp(`(NAD\\+${party}\\+[^']*\\+12345)\\+SE'`),(_,start:string)=>start+ending)
// The complete Z02 (the right country as it is) is what every other form is compared with.
const FORMS=Z02_COUNTRY_ENDINGS.filter(([form])=>form!=='right').map(([form,ending])=>[form,`${ending}'`] as const)
const PARTIES=[['316','UD'],['237','IT']] as const
const CASES=PARTIES.flatMap(([field,party])=>FORMS.map(([form,ending])=>[field,form,party,ending] as const))
// The invoicee group before the installation, with any ending.
const invoicee=(raw:string,ending:string)=>raw.replace(/'(NAD\+IT)/,(_,next:string)=>`'NAD+IV${ending}${next}`)
const INVOICEE_FORMS=[['blank country (318)',"+199001011234::SVK++Payer+Street+City++12345+ '"],['country with a trailing blank',"+199001011234::SVK++Payer+Street+City++12345+SE '"],
 ['blank postcode (253) last',"+199001011234::SVK++Payer+Street+City++ '"],['blank city (317) last',"+199001011234::SVK++Payer+Street+ \t'"],
 ['blank name (251) last',"+199001011234::SVK++? '"],['blank id (250) last',"+ '"],['released separators before the blank',"+1::SVK++Pa?'yer?+??+Street?? '"],
 ['several blanks',"+1::SVK++Payer+Street+City++12345+ ? \t '"]] as const
const interchange=(raw=wire())=>"UNB+UNOC:3+91100:ZZ+12345:14+261101:1200+1'"+raw.replace("LIN+1","NAD+FR+91100:160:SVK'NAD+DO+12345:160:SVK'LIN+1")+"UNT+13+1'UNZ+1+1'"
const core=async(raw:string)=>(await db.query<{wire:unknown}>('select gridex_received_sources.z02_core_wire_v1($1) wire',[raw])).rows[0].wire
const lexed=async(raw:string)=>(await db.query<{ok:boolean}>('select gridex_received_sources.closure_wire_tokens_v2($1) is not null ok',[raw])).rows[0].ok
const HELPER='gridex_received_sources.z02_readable_wire_v1'
// The functions that read the received Z02 when it is stored, applied and answered.
const READERS=['gridex_received_sources.z02_core_wire_v1','gridex_received_sources.z02_address_source_basis_v1','gridex_ediel_inbound_context.derive_before_received_err_response_v1',
 'gridex_received_sources.validate_prodat_responses_v1','gridex_received_sources.append_prodat_validation_v2',
 'public.gridex_record_prodat_object_validation_v1','gridex_ack_authority.wire_v1','gridex_ediel_ack_guide.validate_prodat_planned_v1',
 'gridex_ediel_ack_guide.prodat_outcomes_v1','gridex_ediel_ack_guide.validate_before_registered_responses_v1','gridex_ediel_duplicate_responses.require_wire_v1']
const CHANGED=['public.gridex_gate_inbound_z02_required_payload',...READERS]
const rights=async()=>(await db.query(`select oid::regprocedure::text name,proowner,proacl::text acl,prosecdef,provolatile,proisstrict,proconfig,prorettype from pg_proc
 where oid=any($1::text[]::regproc[]::oid[]) order by 1`,[CHANGED])).rows
const readable=async(raw:string)=>(await db.query<{raw:string}>(`select ${HELPER}($1) raw`,[raw])).rows[0].raw
// The original with its legal parties, and our own positive APERAK for its only object.
const original=(edit:(raw:string)=>string=raw=>raw)=>edit(interchange().replaceAll("160:SVK'","160:SVK+++++++SE'").replace(":1200+1'",":1200+1++23-DDQ-PRODAT'").replace('UNT+13+','UNT+14+'))
const APERAK=["UNB+UNOC:3+12345:14+91100:ZZ+261101:1201+9++23-DDQ-PRODAT","UNH+1+APERAK:D:96A:UN:E2SE6A","BGM+++34","DTM+137:202611011201:203","RFF+ACW:D",
 "NAD+FR+12345:160:SVK+++++++SE","NAD+DO+91100:160:SVK+++++++SE","ERC+100::260",`FTX+AAO+++${CANONICAL_ACK_GUIDE_CONSTRAINTS.common.positiveText}`,
 'RFF+LI:CASE-1',`RFF+Z07:${POINT}`,'UNT+11+1','UNZ+1+9'].join("'")+"'"
const LINE=5,OBJECT={id:POINT,li:'CASE-1',lineIndex:LINE,registerLineIndices:[LINE],outcome:'positive'}
const answer=async(raw:string,aperak=APERAK,objects:unknown[]=[OBJECT])=>(await db.query<{matched:boolean;planned:boolean}>(`select
 gridex_ack_authority.source_match_v1(gridex_ack_authority.wire_v1($1),gridex_ack_authority.wire_v1($2)) matched,
 gridex_ediel_ack_guide.validate_prodat_planned_v1($1,$2,$3::text::jsonb,$4::text::jsonb) planned`,
 [aperak,raw,JSON.stringify({constraints:CANONICAL_ACK_GUIDE_CONSTRAINTS}),JSON.stringify(objects)])).rows[0]
const hash=(raw:string)=>createHash('sha256').update(raw,'utf8').digest('hex')
/** The check of the planned answers when the received Z02 is stored. */
const planned=async(raw:string,payloadHash=hash(raw),objectId=POINT)=>(await db.query<{ok:boolean}>(`select
 gridex_received_sources.validate_prodat_responses_v1($1,$2::text::jsonb,$3::text::jsonb) ok`,[raw,JSON.stringify({syntaxDecision:'accepted',applicationDecision:'accepted',
  functionalDecision:'accepted',rulePackEvidence:{},registerValidation:{owner:'validateProdatRegisterPolicy',coverage:'canonical_register_only',
  objects:[{objectId,disposition:'accepted',registers:[{segmentIndex:LINE}]}]}}),JSON.stringify({version:1,sourcePayloadHash:payloadHash,objects:[{...OBJECT,id:objectId}],
  responses:[{scope:'object',lineIndex:LINE,id:objectId,li:'CASE-1',ercCode:'100',fieldCode:null,text:'OK'}]})])).rows[0].ok
let rightsBefore:unknown

beforeAll(async()=>{
 // Kör hela bytet och dess spärr mot ändrade funktioner på databasbilden före landrättningen.
 db=await createFullCanonicalDatabase('5a472867bed06d7178fc2a49b6b6d2fdd84c919d')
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
 // A live database checks every new function body; loading the schema turned that off.
 await db.exec('set check_function_bodies=on')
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
it.each(CASES)('applies a Z02 with field %s %s',async(field,_form,party,ending)=>{
 const raw=country(wire(),party,ending)
 expect(raw).not.toBe(wire())
 expect(await gate(raw)).toEqual({status:'queued',reason:null,valid:'valid'})
 // The job keeps the country of the installation as it was sent, and nothing when it was missing or blank.
 if(field==='316')expect(stored).toBe('SE')
 else if(ending.includes('SE'))expect(stored).toBe(ending.startsWith('+SES')?'SES':'SE')
 else if(ending.includes('NO'))expect(stored).toBe('NO')
 else if(/^\+?(?:\??\s)*'$/.test(ending))expect(stored).toBeNull()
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
it.each(INVOICEE_FORMS)('applies and answers a Z02 with an invoicee group with %s',async(_form,ending)=>{
 expect(await gate(invoicee(wire(),ending))).toEqual({status:'queued',reason:null,valid:'valid'})
 const raw=invoicee(interchange(),ending)
 expect(await lexed(raw)).toBe(false)
 expect(await core(raw)).toEqual(await core(interchange()))
 const answered=original(value=>invoicee(value,ending)).replace('UNT+14+','UNT+15+')
 expect(await answer(answered)).toEqual({matched:true,planned:true});expect(await planned(answered)).toBe(true)
 // Together with both blank countries.
 const all=country(country(answered,'UD',"+ '"),'IT',"+ '")
 expect(await answer(all)).toEqual({matched:true,planned:true})
})
// Each of these would be read if the pattern were wider: another party, another element, or text outside the segments.
it.each([
 ['a blank country in NAD+FR',(raw:string)=>raw.replace("NAD+FR+91100:160:SVK'","NAD+FR+91100:160:SVK+++++++ '")],
 ['a blank country in NAD+DO',(raw:string)=>raw.replace("NAD+DO+12345:160:SVK'","NAD+DO+12345:160:SVK+++++++ '")],
 ['a blank ninth element in another segment',(raw:string)=>raw.replace("RFF+LI:CASE-1'","RFF+LI:CASE-1'NAX+UD+++++++ '")],
 ['a party that only starts with IV',(raw:string)=>raw.replace("NAD+IT","NAD+IVX+ 'NAD+IT")],
 ['a party that only starts with UD',(raw:string)=>raw.replace("NAD+IT","NAD+UDX+ 'NAD+IT")],
 ['a blank ending in RFF',(raw:string)=>raw.replace('CASE-1','CASE-1 ')],
 ['text after the last segment',(raw:string)=>raw+'X'],
 ['a released terminator at the end',(raw:string)=>raw.slice(0,-1)+"?'"],
])('still holds %s, also with a blank country and a blank invoicee',async(_name,edit)=>{
 for(const raw of [edit(interchange()),edit(country(interchange(),'UD',"+ '")),edit(invoicee(interchange(),"+ '"))]){
  expect(await core(raw)).toBeNull();expect(await readable(raw)).toBe(raw)
 }
})
it('removes only the blanks last in the three groups, and still stops a Z02 without a postcode for the end user',async()=>{
 const inner=(raw:string)=>raw.replace('Test Person',' Test  Person ').replace(/\+12345\+/g,'+12345 +')
 const blanks=inner(country(country(interchange(),'UD',"+SE '"),'IT',"+NO? '"))
 expect(await readable(blanks)).toBe(inner(country(interchange(),'IT',"+NO'")))
 // 231 is required: without it, or blank, the reply is read but never applied.
 const blank=(raw:string)=>raw.replace(/(NAD\+UD[^']*Teststad\+)\+12345\+[^']*'/,"$1+ '")
 expect(await gate(blank(wire()))).toEqual({status:'needs_review',reason:'z02_required_end_user_fields_missing',valid:null})
 expect(await core(blank(interchange()))).toEqual(await core(interchange()))
})
it.each(['A','é','😀',' '])('leaves a text alone that declares %j as a separator',async mark=>{
 for(const una of [`UNA:${mark}.? '`,`UNA:+.${mark} '`,`UNA:+.? ${mark}`]){
  const raw=una+country(interchange(),'UD',"+ '")
  expect(await readable(raw)).toBe(raw);expect(await core(raw)).toBeNull()
 }
})
it('leaves a text over the size limit alone, also when it would be under the limit without its blanks',async()=>{
 const small=country(interchange(),'UD',`+${' '.repeat(262_144-Buffer.byteLength(interchange())+2)}'`),over=country(interchange(),'UD',`+${' '.repeat(262_144)}'`)
 expect(Buffer.byteLength(small)).toBe(262_144)
 expect(await readable(small)).toBe(country(interchange(),'UD',"+'"))
 expect(Buffer.byteLength(over)).toBeGreaterThan(262_144)
 for(const raw of [over,small.replace(" '","  '")])expect(await readable(raw)).toBe(raw)
 expect(await core(over)).toBeNull()
})
it('reads the longest accepted text in linear time, also when it can never be complete',async()=>{
 for(const raw of [" '"+'x'.repeat(262_000)+"?'"," '"+"?'".repeat(131_000),"NAD+UD"+'+'.repeat(262_000)+" '","NAD+IV+"+'x '.repeat(131_000)+"'","NAD+IV+"+' '.repeat(262_000)+"x '",
  "UNA:+.+ '"+"NAD+UD"+'+'.repeat(200_000)+" '","NAD+IV+"+'? '.repeat(131_000)+"'","NAD+IV+ '".repeat(29_000)]){
  await db.exec("begin;set local statement_timeout='20s'")
  try{expect(await core(raw)).toBeNull()}finally{await db.exec('rollback')}
 }
 expect(await core(interchange()+' '.repeat(262_144)+"'")).toBeNull()
})
it.each([['postcode (235)','12345+SE\'UNT','54321+SE\'UNT','z02_installation_postcode_conflict'],
 ['city (236)','Teststad++12345+SE\'UNT','Annanstad++12345+SE\'UNT','z02_installation_city_conflict']])
('still stops another installation %s, whatever the country',async(_name,from,to,reason)=>{
 for(const ending of ["+SE'","+ '","+NO'","+SE '"," '"]){
  const changed=(wire()+'UNT').replace(from,to)
  expect(changed).not.toBe(wire()+'UNT')
  const raw=changed.slice(0,-3).replace(/\+SE'$/,ending)
  expect(await gate(raw)).toMatchObject({status:'needs_review',reason})
 }
})
it.each(CASES)('answers a Z02 with field %s %s like a complete one',async(_field,_form,party,ending)=>{
 const raw=original(value=>country(value,party,ending))
 expect(raw).not.toBe(original())
 expect(await answer(original())).toEqual({matched:true,planned:true})
 expect(await answer(raw)).toEqual({matched:true,planned:true})
 expect(await planned(raw)).toBe(true)
 // The checksum is always the checksum of the original, never of the text that is read.
 if(/ |\t/.test(ending))expect(await planned(raw,hash(await readable(raw)))).toBe(false)
 expect(await planned(raw,hash(`${await readable(raw)} `))).toBe(false)
 expect(await planned(raw,hash(raw),'735123456789012352')).toBe(false)
})
it.each(PARTIES)('refuses every wrong original and wrong answer also when %s is blank',async(_field,party)=>{
 const blank=(edit:(raw:string)=>string=raw=>raw)=>original(raw=>edit(country(raw,party,"+ '")))
 expect(await answer(blank())).toEqual({matched:true,planned:true})
 for(const [from,to] of [['BGM+Z02+D+','BGM+Z02+OTHER+'],['LI:CASE-1','LI:CASE-2'],['UNB+UNOC:3+91100','UNB+UNOC:3+91101'],['NAD+FR+91100','NAD+FR+91101'],
  ['NAD+DO+12345','NAD+DO+12346'],["PRODAT'UNH","PRODAT++++1'UNH"]]){
  const wrong=blank(raw=>raw.replace(from,to))
  expect(wrong).not.toBe(blank())
  expect(await answer(wrong)).toEqual({matched:false,planned:false})
 }
 expect(await answer(blank(),APERAK.replace(`Z07:${POINT}`,'Z07:735123456789012352'))).toEqual({matched:true,planned:false})
 expect(await answer(blank(),APERAK.replace('ACW:D','ACW:OTHER'))).toEqual({matched:false,planned:false})
 // A blank ending in our own answer is still refused.
 expect(await answer(blank(),APERAK.replace('LI:CASE-1','LI:CASE-1 '))).toEqual({matched:false,planned:false})
})
it.each([
 ['a blank ending in RFF',(raw:string)=>raw.replace('CASE-1','CASE-1 ')],
 ['a blank country in NAD+FR',(raw:string)=>raw.replace("NAD+FR+91100:160:SVK+++++++SE'","NAD+FR+91100:160:SVK+++++++ '")],
 ['two interchanged messages',(raw:string)=>raw.replace('UNT+14+1',"UNT+14+1'UNH+2+PRODAT:D:97A:UN:E2SE6A'BGM+Z02+E+9'UNT+3+2")],
])('still refuses an original with %s, also with a blank country',async(_name,edit)=>{
 for(const raw of [original(edit),original(value=>edit(country(value,'UD',"+ '")))]){
  expect(raw).not.toBe(original())
  expect(await answer(raw)).toEqual({matched:false,planned:false});expect(await planned(raw)).toBe(false)
 }
})
it('answers a duplicate and reads the outcome of a stored answer in the same way',async()=>{
 const projection=JSON.stringify({constraints:CANONICAL_ACK_GUIDE_CONSTRAINTS})
 const duplicate=APERAK.replace('BGM+++34','BGM+++27').replace("RFF+ACW","DTM+178:202611011200:203'RFF+ACW").replace(/ERC\+100::260'FTX\+[^']*'/,"ERC+40::260'FTX+AAO++103::260+Dubblett av meddelandet'")
  .replace(/RFF\+LI:CASE-1'(RFF\+Z07:\d+)'/,"$1'RFF+LI:CASE-1'").replace('UNT+11+','UNT+12+')
 const refusal=async(raw:string)=>{try{await db.query('select gridex_ediel_duplicate_responses.require_wire_v1($1,$2,$3::text::jsonb)',[duplicate,raw,projection]);return null}catch(error){return (error as Error).message}}
 const outcomes=async(raw:string)=>(await db.query<{o:unknown}>('select gridex_ediel_ack_guide.prodat_outcomes_v1($1,$2) o',[APERAK,raw])).rows[0].o
 const complete=await outcomes(original())
 expect(complete).toMatchObject([{scope:'object',outcome:'positive'}])
 for(const raw of [original(),...PARTIES.map(([,party])=>original(value=>country(value,party,"+ '"))),original(value=>invoicee(value,"+ '")).replace('UNT+14+','UNT+15+')]){
  expect(await refusal(raw)).toBeNull();expect(await outcomes(raw)).toEqual(complete)
 }
 const other=original(value=>country(value,'UD',"+ '").replace('CASE-1','CASE-2'))
 expect(await refusal(other)).toMatch(/^ediel_duplicate_/)
 await expect(outcomes(other)).rejects.toThrow('ediel_prodat_ack_physical_scope_required')
})
it('reads only a Z02 with a blank country in another way, and leaves every other text untouched',async()=>{
 const blank=original(value=>country(value,'UD',"+ '"))
 expect(await readable(blank)).toBe(original(value=>country(value,'UD',"+'")))
 for(const raw of [original(),APERAK,blank.replace('BGM+Z02','BGM+Z04'),blank.replace('BGM+Z02','BGM+Z06'),blank.replace('PRODAT:D','UTILTS:D'),blank.slice(0,-1),
  blank.replace("UNT+14+1'","UNT+14+1'UNH+2+PRODAT:D:97A:UN:E2SE6A'BGM+Z02+E+9'UNT+3+2'"),
  blank.replace("UNH+","UNH?+"),"UNA:+? '"+blank,'',' ',"NAD+UD++++++++ '"])expect(await readable(raw)).toBe(raw)
 expect((await db.query<{raw:unknown}>(`select ${HELPER}(null) raw`)).rows[0].raw).toBeNull()
 // Another PRODAT with a blank country is held exactly as before.
 expect(await answer(blank.replace('BGM+Z02','BGM+Z04'))).toEqual({matched:false,planned:false})
})
it('has every reader of the received Z02 use the same reading, and no other function',async()=>{
 const {rows}=await db.query<{name:string}>(`select oid::regproc::text name from pg_proc where prosrc like '%z02_readable_wire_v1(%'`)
 const short=(name:string)=>name.replace(/^public\./,'')
 expect(rows.map(row=>short(row.name)).sort()).toEqual(CHANGED.map(short).sort())
 expect((await db.query(`select 1 from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,'${HELPER}(text)','execute')`)).rows).toEqual([])
})
it('stops when a current function is not the expected one, and can run again on its own result',async()=>{
 await db.exec('begin')
 try{await db.exec(MIGRATION)}finally{await db.exec('rollback')}
 for(const name of [...CHANGED,HELPER]){
  await db.exec('begin')
  try{
   const definition=(await db.query<{text:string}>('select pg_get_functiondef($1::text::regproc) text',[name])).rows[0].text
   const other=definition.replace(/\bbegin\b/i,match=>`${match} `)
   expect(other).not.toBe(definition)
   await db.exec(other)
   await expect(db.exec(MIGRATION)).rejects.toThrow(`z02_country_prerequisite_changed: ${name}(`)
  }finally{await db.exec('rollback')}
 }
})
it('keeps the owner, rights and attributes of every changed function',async()=>{
 expect(rightsBefore).toHaveLength(CHANGED.length)
 expect(await rights()).toEqual(rightsBefore)
})
