// r4456: NY.32, R5.25
// Verklig Z14-läsare, tillståndsliggare och källkontroll. Underlaget för ett
// tidigare godkännande sätts upp direkt i den isolerade testdatabasen.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { approve } from './helpers/biPointFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => '17450000-0000-4000-8000-' + String(n).padStart(12, '0')
const tenants = [
  { company: id(1), recipient: '41001', actor: id(11), msg: id(21), permission: id(31), customer: id(41) },
  { company: id(2), recipient: '41002', actor: id(12), msg: id(22), permission: id(32), customer: id(42) },
  { company: id(3), recipient: '21660', actor: id(13), msg: id(23), permission: id(33), customer: id(43) },
]
const [a,b,gridex] = tenants
const network = '54321', area = 'TES', point = 'LOCAL-55'
const first = '2027-01-01T00:00:00+01:00'
const last = '2027-02-01T00:00:00+01:00'
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270110174500_bi_points')
  await db.exec('begin; set local session_replication_role=replica; set local timezone to \'UTC\'')
  for (const t of tenants) {
    await db.query(`insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      values ($1,'test',$2,'EdielId',$3,'2026-01-01')`,[t.company,t.actor,t.recipient])
    await db.query(`insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      values ($1,'test',$2,'energy_service_company','2026-01-01')`,[t.company,t.actor])
  }
  await db.exec('commit')
},300000)
beforeEach(async()=>{ await db.exec("begin; set local session_replication_role=replica; set local timezone to 'UTC'") })
afterEach(async()=>{ await db.exec('rollback') })
afterAll(async()=>{ await db?.close() })

type Lookup = {company:string, recipient:string, network:string, env:string, at:string, area:string, point:string, agency:string}
async function allowed(patch: Partial<Lookup> = {}) {
  const key = { company:a.company,recipient:a.recipient,network,env:'test',at:first,area,point,agency:'89',...patch }
  return (await db.query<{ok:boolean}>(`select gridex_ai_processing.bi_point_v1($1,$2,$3,$4,$5,$6,$7,$8) ok`,
    [key.company,key.env,key.recipient,key.network,key.at,key.area,key.point,key.agency])).rows[0].ok
}

it.each(tenants)('BI till $recipient visar enbart tillståndet i rätt bolag',async t=>{
  await approve(t,db)
  for(const candidate of tenants){
    expect(await allowed(candidate)).toBe(candidate===t)
    if(candidate!==t) expect(await allowed({company:t.company,recipient:candidate.recipient})).toBe(false)
  }
})
it('kräver samma punkt, kodorgan, nät, område och miljö trots lika lokalt id',async()=>{
  await approve(a,db)
  await approve(b,db,point,'89',b.recipient,'55555')
  expect(await allowed()).toBe(true)
  for(const patch of [{point:'LOCAL-5'},{agency:'9'},{network:'55555'},{area:'ABC'},{env:'production'},b])
    expect(await allowed(patch)).toBe(false)
})
it('skiljer lokalt id från nationellt id även vid exakt samma sifferföljd',async()=>{
  const number='735999260731000007'
  await approve(a,db,number,'9')
  expect(await allowed({point:number,agency:'9'})).toBe(true)
  expect(await allowed({point:number,agency:'89'})).toBe(false)
})
it('kräver att mottagaren i Z14 är bolaget med DGI-rollen',async()=>{
  await approve(a,db,point,'89',gridex.recipient)
  expect(await allowed()).toBe(false)
})
it('start ingår, slut ingår inte och rollen måste gälla då',async()=>{
  await approve(a,db)
  expect(await allowed({at:'2026-12-31T23:59:59+01:00'})).toBe(false)
  expect(await allowed({at:first})).toBe(true)
  expect(await allowed({at:last})).toBe(false)
  await db.query("update public.tenant_actor_roles set valid_to=$1 where company_id=$2",[first,a.company])
  expect(await allowed()).toBe(false)
})
it('bevarar källans skydd mot ändrad anläggning eller ändrad Z14',async()=>{
  await approve(a,db)
  await db.query("update public.metering_permission_sites set facility_id='OTHER' where company_id=$1",[a.company])
  expect(await allowed({point:'OTHER'})).toBe(false)
  await db.query('update public.metering_permission_sites set facility_id=$1 where company_id=$2',[point,a.company])
  await db.query("update public.ediel_messages set raw_payload=raw_payload||' ' where id=$1",[a.msg])
  expect(await allowed()).toBe(false)
})
it('en begäran om historik styrker inte en pågående rapportering',async()=>{
  await approve(a,db,point,'89',a.recipient,network,'S18')
  expect(await allowed()).toBe(false)
})
it('privat funktion utan direkt åtkomst från tjänsterollen',async()=>{
  const result=await db.query<{ok:boolean}>(`select has_function_privilege(role_name,
    'gridex_ai_processing.bi_point_v1(uuid,text,text,text,timestamptz,text,text,text)','execute') ok
    from unnest(array['anon','authenticated','service_role']) role_name`)
  expect(result.rows.map(row=>row.ok)).toEqual([false,false,false])
})

it('prövar avslut vid svenskt dygnsskifte även när platsen är kvar som godkänd',async()=>{
  await approve(a,db,point,'89',a.recipient,network,'S17','2027-01-15T12:15:00+01:00')
  expect(await allowed({at:'2027-01-15T23:59:59+01:00'})).toBe(true)
  expect(await allowed({at:'2027-01-16T00:00:00+01:00'})).toBe(false)
})

it('nekar en identisk Z14-kopia utan egen styrkt övergång även när platsens ögonblicksbild pekar på kopian',async()=>{
  const copy = id(81)
  await approve({...a,siteMessage:copy},db)
  await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload,message_received_at)
    select $1,company_id,environment,direction,message_family,message_code,status,raw_payload,message_received_at
    from public.ediel_messages where id=$2`,[copy,a.msg])
  expect(await allowed()).toBe(false)
})
