// r4456: NY.12. Begäran om tidig start följer med till det kundkort som finns kvar.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { A, B, createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'
import { GRIDEX, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const kept = uid(80), last = uid(81), foreign = uid(82), contracts = [uid(90), uid(91)]
const PRIVATE = 'gridex_contract_notice_receipts.early_start_requests'

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on')
  for (const file of ['20270110110000_merge_signed', '20270110167000_merge_pending_contracts', '20270120499001_early_start_request',
    '20270120541150_early_start_after_merge']) await applyForwardMigration(db, file)
  // Det signerade avtalet i grunddatan är avslutat. De två utkasten kan därför följa med vid sammanslagningen.
  await seed(db, `
    insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
    insert into customers(id,company_id,customer_type,full_name,customer_number,status) values
      ('${kept}','${A.company}','private','Testkund','PROV-80','active'),('${last}','${A.company}','private','Testkund','PROV-81','active'),
      ('${foreign}','${GRIDEX}','private','Testkund','PROV-82','active');
    update customer_contracts set status='terminated',signed_at=current_date-60,ends_at=current_date-20
      where company_id='${A.company}' and id='${A.contract}';
    insert into customer_contracts(id,company_id,customer_id,status) values
      ${contracts.map(id => `('${id}','${A.company}','${A.customer}','draft')`).join(',')};
    insert into gridex_contract_notice_receipts.early_start_texts values (1,'Provtext') on conflict do nothing;
    insert into ${PRIVATE}(company_id,customer_id,contract_id,requested_by,requested_on,requested_at,source,reference,version,body)
      select '${A.company}','${A.customer}','${contracts[0]}','${A.customer}',current_date,now(),'signing','prov',version,body
      from gridex_contract_notice_receipts.early_start_texts;`)
}, 300_000)
afterAll(async () => { await db?.close() })

const found = async (company: string) => (await db.query<{ ids: string[] }>('select public.gridex_early_start_contracts_v1($1,$2) ids', [company, contracts])).rows[0].ids
const merge = (into: string, from: string) => db.query(`select public.gridex_merge_customers_v1($1,$2,$3::uuid[],$4,'Dubblett')`, [A.company, into, [from], A.registrar])
const owner = async () => (await db.query('select customer_id from customer_contracts where company_id=$1 and id=$2', [A.company, contracts[0]])).rows
const evidence = async () => (await db.query(`select to_jsonb(r) row from ${PRIVATE} r`)).rows

it('begäran hittas efter en och två sammanslagningar, i rätt bolag och bara för sitt avtal', async () => {
  const before = await evidence()
  expect(before).toHaveLength(1)
  await db.exec(`set role service_role; set request.jwt.claims='{"role":"service_role"}'`)
  try {
    expect(await found(A.company)).toEqual([contracts[0]])
    for (const [into, from] of [[kept, A.customer], [last, kept]]) {
      await merge(into, from)
      expect(await owner()).toEqual([{ customer_id: into }])
      expect(await found(A.company)).toEqual([contracts[0]])
      for (const company of [B.company, GRIDEX]) expect(await found(company)).toEqual([])
    }
  } finally { await db.exec('reset role') }
  // Beviset är oförändrat. Det anger fortfarande kortet som begäran gjordes på.
  expect(await evidence()).toEqual(before)
}, 60_000)

it('ett avtal hos en annan kund utan sammanslagning får aldrig begäran', async () => {
  await db.exec('begin')
  try {
    await seed(db, `update customers set merged_into_customer_id=null where company_id='${A.company}' and id='${A.customer}'`)
    expect(await found(A.company)).toEqual([])
  } finally { await db.exec('rollback') }
})

it('en felaktig rundgång mellan korten ger ett svar och hänger inte', async () => {
  await db.exec('begin')
  try {
    await seed(db, `update customers set merged_into_customer_id='${A.customer}' where company_id='${A.company}' and id='${last}'`)
    expect(await found(A.company)).toEqual([contracts[0]])
  } finally { await db.exec('rollback') }
})

it('bara tjänsten får läsa', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`)
    await expect(found(A.company)).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
  }
})
