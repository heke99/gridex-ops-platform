// r4456: R19, F12
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, B, createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'
import { GRIDEX, refusal, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const primary = uid(80), own = uid(81), draft = uid(82)
beforeAll(async()=>{
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on')
  await applyForwardMigration(db, '20270110110000_merge_signed')
  await applyForwardMigration(db, '20270110167000_merge_pending_contracts')
  await seed(db,`
    insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
    insert into customers(id,company_id,customer_type,full_name,customer_number,status) values
      ('${primary}','${A.company}','private','Testkund','PROV-80','active'),
      ('${own}','${GRIDEX}','private','Egen kund','PROV-81','active');
    insert into customer_contracts(id,company_id,customer_id,status) values ('${draft}','${A.company}','${A.customer}','draft');
    insert into permissions(key,name,is_active) values ('customers.protected_identity.manage','Skydd',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${A.reviewer}','${A.company}',p.id,p.key,'allow','active',true from permissions p where p.key='customers.protected_identity.manage';
  `)
},300000)
beforeEach(async()=>{ await db.exec(`begin; set local role service_role; set local request.jwt.claims='{"role":"service_role"}'`) })
afterEach(async()=>{ await db.exec('rollback') })
afterAll(async()=>{ await db?.close() })

const merge = (actor=A.registrar, sources=[A.customer]) => db.query(`select public.gridex_merge_customers_v1($1,$2,$3::uuid[],$4,'Dubblett') as result`,[A.company,primary,sources,actor])
const snapshot = async () => (await db.query(`select to_jsonb(c) as contract,to_jsonb(d) as document,s.customer_id as site_owner,m.customer_id as meter_owner
  from customer_contracts c join customer_contract_documents d on d.company_id=c.company_id and d.customer_contract_id=c.id
  join customer_sites s on s.company_id=c.company_id and s.id=c.site_id
  join metering_points m on m.company_id=c.company_id and m.id=c.metering_point_id
  where c.company_id=$1 and c.id=$2`,[A.company,A.contract])).rows
const target = async () => (await db.query('select merged_into_customer_id from customers where company_id=$1 and id=$2',[A.company,A.customer])).rows[0]

async function ended() {
  await db.exec('reset role')
  await seed(db,`update customer_contracts set status='terminated',signed_at=current_date-60,ends_at=current_date-20
    where company_id='${A.company}' and id='${A.contract}'`)
  await db.exec('set local role service_role')
}

it('nekar pågående avtal utan att röra kundkort, avtal, dokument eller utkast',async()=>{
  const before=await snapshot()
  expect(before).toHaveLength(1)
  expect((await refusal(db,()=>merge()))?.message).toBe('customer_merge_contract_pending')
  expect(await target()).toEqual({merged_into_customer_id:null})
  expect(await snapshot()).toEqual(before)
  expect((await db.query('select customer_id from customer_contracts where company_id=$1 and id=$2',[A.company,draft])).rows)
    .toEqual([{customer_id:A.customer}])
  expect((await db.query('select id from customer_merge_events where company_id=$1 and merged_customer_id=$2',[A.company,A.customer])).rows)
    .toEqual([])
})

it('slår ihop kundkorten utan att ändra avtal, dokument, anläggning eller mätpunkt',async()=>{
  await ended()
  const before=await snapshot()
  expect(before).toHaveLength(1)
  await merge()
  expect(await target()).toEqual({merged_into_customer_id:primary})
  expect(await snapshot()).toEqual(before)
  expect((await db.query('select customer_id from customer_contracts where company_id=$1 and id=$2',[A.company,draft])).rows).toEqual([{customer_id:primary}])
  expect((await db.query("select moved_counts->'customer_contracts' as n from customer_merge_events where company_id=$1 and merged_customer_id=$2",[A.company,A.customer])).rows).toEqual([{n:1}])
  expect((await refusal(db,()=>db.query('update customer_contracts set customer_id=$1 where company_id=$2 and id=$3',[primary,A.company,A.contract])))?.message).toContain('signed_customer_contract_immutable')
})

it('bevarar skyddet och döljer personuppgifterna i sammanläggningen',async()=>{
  await ended()
  await db.exec('reset role')
  await seed(db,`insert into customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by)
    values ('${A.company}','${A.customer}','Underlag','2026-01-01','${A.reviewer}')`)
  await db.exec('set local role service_role')
  const before=await snapshot()
  expect((await refusal(db,()=>merge()))?.message).toBe('protected_customer_handler_required')
  await merge(A.reviewer)
  expect(await snapshot()).toEqual(before)
  expect((await db.query(`select source_snapshot ?| array['full_name','company_name','email'] as exposed
    from customer_merge_events where company_id=$1 and merged_customer_id=$2`,[A.company,A.customer])).rows).toEqual([{exposed:false}])
  expect((await db.query('select protected_identity from customer_sites where company_id=$1 and id=$2',[A.company,A.site])).rows).toEqual([{protected_identity:true}])
})

it('avvisar ett främmande kort och rullar tillbaka hela försöket',async()=>{
  const before=await snapshot()
  for (const other of [B.customer,own]) {
    expect((await refusal(db,()=>merge(A.registrar,[other])))?.message).toBe('customer_merge_source_not_found_for_tenant')
    expect(await target()).toEqual({merged_into_customer_id:null})
    expect(await snapshot()).toEqual(before)
  }
})

it('behåller även låsta avtal utan anläggning samt avtalshändelser, men flyttar fristående uppgifter',async()=>{
  await ended()
  await db.exec('reset role')
  await seed(db,`
    insert into customer_contracts(id,company_id,customer_id,status,locked_at)
      values ('${uid(83)}','${A.company}','${A.customer}','draft',now()),('${uid(84)}','${A.company}','${A.customer}','expired',null);
    insert into customer_contract_events(company_id,customer_id,customer_contract_id,event_type)
      values ('${A.company}','${A.customer}','${A.contract}','signed');
    insert into customer_sites(id,company_id,customer_id,site_name) values ('${uid(85)}','${A.company}','${A.customer}','Andra anläggningen');
  `)
  await db.exec('set local role service_role')
  expect((await refusal(db,()=>merge()))?.message).toBe('customer_merge_contract_pending')
  expect(await target()).toEqual({merged_into_customer_id:null})
  await db.exec('reset role')
  await seed(db,`update customer_contracts set status='expired',locked_at=current_date-60,ends_at=current_date-20
    where company_id='${A.company}' and id='${uid(83)}'`)
  await db.exec('set local role service_role')
  await merge()
  expect((await db.query('select customer_id from customer_contracts where company_id=$1 and id=any($2)',[A.company,[uid(83),uid(84)]])).rows)
    .toEqual([{customer_id:A.customer},{customer_id:A.customer}])
  expect((await db.query('select customer_id from customer_contract_events where company_id=$1 and customer_contract_id=$2',[A.company,A.contract])).rows)
    .toEqual([{customer_id:A.customer}])
  expect((await db.query('select customer_id from customer_sites where company_id=$1 and id=$2',[A.company,uid(85)])).rows)
    .toEqual([{customer_id:primary}])
})

it('avvisar en blandad lista från flera bolag utan delvis sparad flytt',async()=>{
  await ended()
  expect((await refusal(db,()=>merge(A.registrar,[A.customer,B.customer])))?.message).toBe('customer_merge_source_not_found_for_tenant')
  expect(await target()).toEqual({merged_into_customer_id:null})
  expect((await db.query('select customer_id from customer_contracts where company_id=$1 and id=$2',[A.company,draft])).rows)
    .toEqual([{customer_id:A.customer}])
})

it('skiljer två källkort och bevarar ett utkast som delar det signerade avtalets anläggning',async()=>{
  await ended()
  const second=uid(90),shared=uid(91),secondSigned=uid(92),secondDraft=uid(93)
  await db.exec('reset role')
  await seed(db,`
    insert into customers(id,company_id,customer_type,full_name,customer_number,status)
      values ('${second}','${A.company}','private','Andra kortet','PROV-90','active');
    insert into customer_contracts(id,company_id,customer_id,status,site_id,customer_site_id,signed_at)
      values ('${shared}','${A.company}','${A.customer}','draft',null,'${A.site}',null),
        ('${secondSigned}','${A.company}','${second}','signed',null,null,now()),
        ('${secondDraft}','${A.company}','${second}','draft',null,null,null);
  `)
  await db.exec('set local role service_role')
  const originals = async () => (await db.query('select * from customer_contracts where company_id=$1 and id=any($2) order by id',
    [A.company,[A.contract,shared,secondSigned]])).rows
  expect((await refusal(db,()=>merge(A.registrar,[A.customer,second])))?.message).toBe('customer_merge_contract_pending')
  expect(await target()).toEqual({merged_into_customer_id:null})
  await db.exec('reset role')
  await seed(db,`update customer_contracts set status='terminated',signed_at=current_date-60,ends_at=current_date-20
    where company_id='${A.company}' and id='${secondSigned}'`)
  await db.exec('set local role service_role')
  const before=await originals()
  expect(before).toHaveLength(3)
  await merge(A.registrar,[A.customer,second])
  expect(await originals()).toEqual(before)
  expect((await db.query('select id from customer_contracts where company_id=$1 and customer_id=$2 order by id',[A.company,primary])).rows)
    .toEqual([{id:draft},{id:secondDraft}])
  expect((await db.query('select id from customers where company_id=$1 and merged_into_customer_id=$2',[A.company,primary])).rows)
    .toEqual(expect.arrayContaining([{id:A.customer},{id:second}]))
})
