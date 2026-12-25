// r4456: 16.3, NY.53
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { bulkCreateCustomersAction } from '@/app/admin/customers/actions.part-4'
import { isValidSwedishOrganizationNumber } from '@/lib/validation/customerFields'

const io = vi.hoisted(()=>({db:null as unknown as PGlite,company:'',actor:'',interrupted:false}))
vi.mock('server-only',()=>({}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:pgliteServiceClient(()=>io.db)}))
vi.mock('@/lib/customers/adminIntakeScope',()=>({requireAdminCustomerIntakeContext:async()=>({
  companyId:io.company,actor:{userId:io.actor},
})}))
vi.mock('@/app/admin/customers/actions.part-1',async original=>({
  ...await original<typeof import('@/app/admin/customers/actions.part-1')>(),
  insertAuditLog:async()=>({id:'local'}),
}))
// Utgå från att sökindex ännu inte har hunnit visa några träffar. Låt
// importens riktiga databasjournal ensam hantera redan registrerade rader.
// Ersätt avtal, signering och utskick med en minimal kundskrivning.
vi.mock('@/app/admin/customers/actions.part-2',()=>({
  databaseObjectMissing:()=>false,
  mapUnknownErrorToIntakeState:(err:Error)=>({message:err.message}),
  findIntakeDuplicates:async()=>({}),
  createCustomerGraph:async(p:{companyId:string;email:string;facilityId:string})=>{
    if(io.interrupted && p.facilityId==='SITE-002500') throw Error('Avbruten rad')
    return (await io.db.query('insert into public.customers(company_id,email) values ($1,$2) returning id',
      [p.companyId,p.email])).rows[0]
  },
}))

const id = (n:number)=>`16300000-0000-4000-8000-${String(n).padStart(12,'0')}`
const companies = [id(1),id(2),id(3)]
const db = ()=>io.db
beforeAll(async()=>{
  io.db=await createFullCanonicalDatabase()
  await prepareServiceRole(db())
  io.actor=id(4)
  await db().exec(addProductionConstraints(false))
  await db().exec(`set session_replication_role=replica;
    insert into auth.users(id) values ('${io.actor}');
    insert into public.user_profiles(id,user_status) values ('${io.actor}','active');
    ${companies.map((c,i)=>`insert into public.companies(id,name,status,is_active)
      values ('${c}','Prov ${i}','active',true);`).join('')}
    -- Gemensam nätägare, alltså utan eget bolag.
    insert into public.grid_owners(id,name,owner_code) values ('${id(9)}','Provnät','PROV');
    set session_replication_role=origin;`)
},180000)
afterAll(async()=>{await io.db?.close()})

const header = 'company_id;customer_type;company_name;org_number;first_name;last_name;personal_number;email;facility_id;meter_point_id;grid_owner_id;grid_area_code;contract_offer_id;contract_start_date;authorization_status'
function line(n:number) {
  // 16 unika, två utan anläggning, en med felaktigt personnummer och en upprepad per 20.
  if(n%20===19) n-=19
  const key=String(n).padStart(6,'0')
  const base='999'+key
  const org=Array.from('0123456789',check=>base+check).find(isValidSwedishOrganizationNumber)
  const identity=n%20===18 ? 'private;;;Prov;Person;0000000000' : 'company;Prov'+key+';'+org+';;;'
  const site=n%20===16 || n%20===17 ? '' : 'SITE-'+key
  return [companies[2],identity,'test'+key+'@example.invalid',site,'POINT-'+key,id(9),'TES',id(8),'2027-01-01','pending'].join(';')
}
function run(company:string,rows:string[]) {
  io.company=company
  const form=new FormData()
  form.set('bulkPayload',[header,...rows].join('\n'))
  form.set('company_id',companies[2])
  return bulkCreateCustomersAction(form)
}

it('5 000 rader, avbrott vid halva filen och omkörning med andra radnummer i tre bolag',async()=>{
  const rows=Array.from({length:5000},(_,n)=>line(n))
  for(const company of companies.slice(1)) expect(await run(company,rows.slice(0,1))).toMatchObject({createdRows:1})
  io.interrupted=true
  const first=await run(companies[0],rows.slice(0,2501))
  expect(first).toMatchObject({createdRows:2000,skippedRows:125,failedRows:1,queuedReviewRows:375})
  io.interrupted=false
  const replay=await run(companies[0],rows.slice().reverse())
  expect(replay).toMatchObject({totalRows:5000,createdRows:2000,skippedRows:2250,failedRows:0,queuedReviewRows:750})
  expect((await db().query(`select company_id,count(*)::int n,count(distinct email)::int unique_count
    from public.customers group by company_id order by company_id`)).rows)
    .toEqual(companies.map((company_id,n)=>({company_id,n:n?1:4000,unique_count:n?1:4000})))
  expect((await db().query(`select count(*)::int n from public.customer_import_rows r
    join public.customers c on r.customer_id=c.id where r.company_id<>c.company_id`)).rows).toEqual([{n:0}])
},360000)
