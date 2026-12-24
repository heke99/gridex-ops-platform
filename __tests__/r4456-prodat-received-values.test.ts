// r4456: NY.24
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './helpers/forwardMigration'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
const id = (n: number) => '17500000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), user = id(2)

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db,'20270110175000_prodat_received_values')
  await applyForwardMigration(db,'20270120492000_review_limits')
  await db.exec(`begin; set local session_replication_role=replica;
    insert into auth.users(id,email) values ('${user}','test@prodat.test');
    insert into public.user_profiles(id,email,full_name,user_status) values ('${user}','test@prodat.test','Prov','active');
    insert into public.companies(id,name,status,is_active) values ('${company}','Prov','active',true);
    insert into public.company_memberships(company_id,user_id,accepted_at) values ('${company}','${user}',now());
    insert into public.permissions(key,name,is_active) values ('communication.read','Läs',true),('customers.read','Kund',true) on conflict do nothing;
    insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${user}','${company}',id,key,'allow','active',true from public.permissions where key in ('communication.read','customers.read');
    commit;`)
},300000)
beforeEach(async()=>{ await db.exec('begin; set local session_replication_role=replica') })
afterEach(async()=>{ await db.exec('rollback') })
afterAll(async()=>{ await db?.close() })

const line = (point:string,li:string,extra='') => `LIN+1++${point}:::9'RFF+LI:${li}'${extra}`
const reason = (value:string) => `CCI++Z13'CAV+${value}'`
async function add(n:number,code:string,body:string,out=false,tenant=company,day=1,fn='9') {
  const parties = out ? ['11111','22222'] : ['22222','11111']
  const wire = `UNH+1+PRODAT:D:97A:UN'BGM+${code}+X+${fn}'NAD+FR+${parties[0]}:160:SVK'NAD+DO+${parties[1]}:160:SVK'${body}UNT+8+1'`
  await db.query(`insert into public.ediel_messages(id,company_id,direction,message_family,message_code,status,raw_payload,
    message_sent_at,message_received_at,immutable_payload_hash)
    values ($1,$2,$3,'PRODAT',$4,$5,$6,$7,$8,encode(sha256(convert_to($6,'UTF8')),'hex'))`,
    [id(n),tenant,out?'outbound':'inbound',code,out?'sent':'received',wire,
      out?`2026-01-0${day}`:null,out?null:`2026-01-0${day}`])
}
async function reviews(...ids:number[]) {
  await db.exec('set local session_replication_role=origin; set local role service_role')
  const rows = await db.query<{tasks:{lineIndex:number,field:string,messageId:string}[]}>(
    'select public.gridex_prodat_received_value_reviews_v1($1,$2,$3,$4) tasks',[company,user,'test',ids.map(id)])
  await db.exec('reset role; set local session_replication_role=replica')
  return rows.rows[0].tasks.map(t=>[t.messageId,t.lineIndex,t.field])
}
it.each([['Z01','Z02',''],['Z03','Z04','Z22'],['Z03','Z04','Z23'],['Z13','Z14','S17'],['Z13','Z14','S18'],['Z13','Z14','Z96'],
  ['Z08','Z05','Z22'],['Z18','Z15','S17']])('%s → %s %s kopplar till rätt objekt',async (from,to,r)=>{
  const extra = to==='Z05' ? reason('Z25') : ''
  await add(5,from,line('111','OK',extra)+line('222','OTHER',extra),true)
  await add(6,to,line('111','OK',reason(r))+line('222','OK',reason(r)),false,company,2)
  expect(await reviews(6)).toEqual([[id(6),1,'226']])
})
it.each(['Z15','Z18'])('%s prövar 325 mot tillstånd för samma anläggning',async code=>{
  await add(5,'Z14',line('111','X',"RFF+Z09:A'")+line('222','Y',"RFF+Z09:B'"),code==='Z18')
  await add(6,code,line('111','X',"RFF+Z09:A'")+line('222','Y',"RFF+Z09:A'"),false,company,2)
  expect(await reviews(6)).toEqual([[id(6),1,'325']])
})
it('Z05 använder senast meddelade balansansvarig per objekt före mottagningen',async()=>{
  await add(5,'Z03',line('111','X',"NAD+Z02+33333:160:SVK'")+line('222','Y',"NAD+Z02+44444:160:SVK'"),true)
  await add(6,'Z05',line('111','X',"NAD+Z02+33333:160:SVK'")+line('222','Y',"NAD+Z02+33333:160:SVK'"),false,company,2)
  await add(7,'Z09',line('222','Y',"NAD+Z02+33333:160:SVK'"),true,company,3)
  expect(await reviews(6)).toEqual([[id(6),1,'262']])
})
it('Z04D skiljer 319 hos mottagaren från en annan tenants tidigare Z03',async()=>{
  await add(4,'Z03',line('111','X'),true)
  await add(5,'Z03',line('222','Y'),true,id(99))
  await add(6,'Z04',line('333','X',"RFF+Z07:111'"+reason('Z70'))+line('444','Y',"RFF+Z07:222'"+reason('Z70')),false,company,2)
  expect(await reviews(6)).toEqual([[id(6),1,'319']])
})
it('annullering gäller det ursprungliga objektet i samma riktning',async()=>{
  await add(4,'Z04',line('111','A'))
  await add(5,'Z04',line('111','A')+line('222','A'),false,company,2,'1')
  expect(await reviews(5)).toEqual([[id(5),1,'226']])
})
it('läser bara egna objekt, saknad referens hos annat bolag ger ingen träff',async()=>{
  await add(4,'Z13',line('111','A'),true,id(99))
  await add(5,'Z14',line('111','A'),false,company,2)
  await add(6,'Z14',line('111','B'),false,id(99),2)
  expect(await reviews(5,6)).toEqual([[id(5),0,'226']])
})
it('kräver kundläsning',async()=>{
  await db.exec("update public.user_permissions set is_active=false where permission_key='customers.read'")
  await expect(reviews(6)).rejects.toThrow('ediel_tenant_actor_forbidden')
})

it('Z14V får inte hämta 226 från Z13VH eller från ett senare meddelande',async()=>{
  await add(5,'Z13',line('111','OK',reason('S18')),true)
  await add(6,'Z14',line('111','OK',reason('S17')),false,company,2)
  await add(7,'Z13',line('111','OK',reason('S17')),true,company,3)
  expect(await reviews(6)).toEqual([[id(6),0,'226']])
})
it('Z15 med eget tillstånd jämför bara med motsvarande Z18',async()=>{
  await add(5,'Z14',line('111','OK',"RFF+Z09:A'"))
  await add(6,'Z18',line('111','OTHER',"RFF+Z09:B'"),true)
  await add(7,'Z15',line('111','OK',"RFF+Z09:A'"),false,company,2)
  expect(await reviews(7)).toEqual([])
})

it('matches a later LIN and escaped local IDs even when the matching request is old',async()=>{
  await add(5,'Z13',line('111','A')+line('P?+2','B'),true)
  await add(6,'Z13',line('P?+2','C'),true,company,2)
  await add(7,'Z14',line('P?+2','B')+line('P?+3','C'),false,company,3)
  expect(await reviews(7)).toEqual([[id(7),1,'226']])
})
it.each(["UNA:+.? 'LIN+1++X:::9'",'UNA*;.! ~LIN;1;;X***9~'," LIN+1++X:::9'","LIN+1++X?+Y:::89'"])('keeps decoded points in the index for %s',async raw=>{
  const result = await db.query(`select point from gridex_received_sources.review_lines_v1($1)
    where hashtextextended(point,hashtextextended($2::uuid::text||'test',0)) =
      any(gridex_received_sources.review_point_keys_v1($2,'test',$1))`,[raw,company])
  expect(result.rows).toHaveLength(1)
})

it('allows index maintenance for escaped points without exposing the private decoder',async()=>{
  await db.exec(`create temp table fixture(company_id uuid,environment text,raw_payload text);
    create index on fixture using gin(gridex_received_sources.review_point_keys_v1(company_id,environment,raw_payload));
    grant insert on fixture to service_role,gridex_ediel_retention_owner`)
  for (const role of ['service_role','gridex_ediel_retention_owner']) {
    await db.exec(`set local role ${role};
      insert into fixture values ('${company}','test','LIN+1++X?+Y:::89'''); reset role`)
  }
  expect((await db.query("select count(*)::int n from fixture")).rows).toEqual([{n:2}])
  expect((await db.query("select has_function_privilege('authenticated','gridex_received_sources.review_point_keys_v1(uuid,text,text)','execute') ok")).rows).toEqual([{ok:false}])
})
