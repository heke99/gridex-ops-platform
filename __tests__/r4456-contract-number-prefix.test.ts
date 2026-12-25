// r4456: 12.10, P-F-088, 308
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { toSafeCompanyProfileError } from '@/lib/errors/safeActionErrors'
vi.mock('@/lib/supabase/service', () => ({supabaseService:{}}))

let db: Awaited<ReturnType<typeof createFullCanonicalDatabase>>
const companies = [randomUUID(),randomUUID(),randomUUID()]
const insert = (company:string,customer:string,contract:string) => db.query(
  "insert into public.companies(id,name,status,customer_number_prefix,contract_number_prefix) values ($1,'Test','active',$2,$3)",
  [company,customer,contract])
const setSeries = (company:string, prefix:string,padding=6,key='contract')=> db.query(
  'insert into public.company_number_sequences(company_id,sequence_key,prefix,padding) values($1,$2,$3,$4) on conflict (company_id,sequence_key) do update set prefix=excluded.prefix,padding=excluded.padding',
  [company,key,prefix,padding])
const number = async (company:string) => (await db.query<{n:string}>(
  'select public.gridex_next_contract_number($1,public.gridex_next_customer_number($1)) n',[company])).rows[0].n
const long = /avtalsnumret.*35 tecken/i
beforeAll(async()=>{
  db=await createFullCanonicalDatabase()
  await applyForwardMigration(db,'20270120570001_contract_number_prefix_length')
  await db.exec(readFileSync('supabase/migrations/20261001012305_ediel_customer_record_class_retention.sql', 'utf8').match(/^INSERT INTO gridex_ediel_retention\.record_class_catalog[\s\S]*?;$/m)![0])
},120000)
afterAll(async()=>{ await db?.close() })

it.each(companies)('checks the actual formatted number before either prefix is committed for %s',async company=>{
  await db.exec('begin')
  try {
    await db.exec('savepoint bad')
    await expect(insert(company,'ABCDEFGHIJKL','ABCDEFGHI')).rejects.toThrow(long)
    await db.exec('rollback to bad')
    await insert(company,'ABCDEFGHIJKL','ABCDEFGH')
    expect(await number(company)).toBe('ABCDEFGH-ABCDEFGHIJKL-100001-100001')
    await db.exec('savepoint series')
    await expect(setSeries(company,'ABCDEFGHI')).rejects.toThrow(long)
    await db.exec('rollback to series')
    await expect(setSeries(company,'ABCDEFGH',7)).rejects.toThrow(long)
    await db.exec('rollback to series')
    expect(await number(company)).toBe('ABCDEFGH-ABCDEFGHIJKL-100002-100002')
    await setSeries(company,'ABCDEFGHIJKLMNOP',12,'application')
  } finally { await db.exec('rollback') }
})

it('uses the active sequence and customer counter of the same company only',async()=>{
  await db.exec('begin')
  try {
    for(const c of companies) await insert(c,'AB','AVT')
    const [a,b,c]=companies
    await setSeries(a,'ABCDEFGHIJKLMNOP')
    await db.exec('savepoint bad')
    const change=(company:string,prefix:string)=>db.query('update public.companies set customer_number_prefix=$2 where id=$1',[company,prefix])
    await expect(change(a,'ABCDE')).rejects.toThrow(long)
    await db.exec('rollback to bad')
    await change(a,'ABCD')
    await change(b,'ABCDEFGHIJKL')
    await db.query("insert into public.company_customer_number_sequences(company_id,prefix,next_number) values($1,'AB',1000000)",[c])
    await setSeries(c,'ABCDEFGHIJKLMNOP')
    await db.exec('savepoint later')
    await expect(change(c,'ABCD')).rejects.toThrow(long)
    await db.exec('rollback to later')
    expect(await number(a)).toHaveLength(35)
    expect(await number(b)).toHaveLength(30)
    expect(await number(c)).toHaveLength(34)
  } finally { await db.exec('rollback') }
})

it('shows actionable Swedish text without reflecting database details',()=>{
  const text=toSafeCompanyProfileError({code:'23514',message:'Avtalsnumret blir längre än 35 tecken. Förkorta prefixet.',details:'SENSITIVE'}, {action:'test'})
  expect(text).toMatch(long)
  expect(text).toMatch(/förkorta/i)
  expect(text).not.toContain('SENSITIVE')
})

it('checks existing customer numbers when the contract series changes without rewriting them', async()=>{
  await db.exec('begin')
  try {
    const [company,other]=companies
    await insert(company,'AB','AVT')
    await insert(other,'CD','AVT')
    await db.exec('set local session_replication_role=replica')
    await db.query("insert into public.customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','IMPORTED-LONG-100012','Test')",[randomUUID(),company])
    await db.exec('set local session_replication_role=origin;savepoint prefix')
    await expect(setSeries(company,'ABCDEFGH')).rejects.toThrow(long)
    await db.exec('rollback to prefix')
    await setSeries(other,'ABCDEFGH')
    await setSeries(company,'ABCDEFG')
    expect((await db.query('select customer_number from public.customers where company_id=$1',[company])).rows)
      .toEqual([{customer_number:'IMPORTED-LONG-100012'}])
  } finally { await db.exec('rollback') }
})

it('ett långt importerat kundnummer stoppar inte bolagets första avtal, men en ändrad inställning prövas', async()=>{
  await db.exec('begin')
  try {
    const [company]=companies
    await insert(company,'AB','AVT')
    await db.exec('set local session_replication_role=replica')
    await db.query("insert into public.customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','IMPORTED-VERY-LONG-CUSTOMER-NUMBER-100012','Test')",[randomUUID(),company])
    await db.exec('set local session_replication_role=origin')
    const next=async(customer:string)=>(await db.query<{n:string}>('select public.gridex_next_contract_number($1,$2) n',[company,customer])).rows[0].n
    expect(await next('AB-100013')).toBe('AVT-AB-100013-100001')
    await db.exec('savepoint changed')
    await expect(setSeries(company,'AVTX')).rejects.toThrow(long)
    await db.exec('rollback to changed')
    expect(await next('AB-100014')).toBe('AVT-AB-100014-100002')
  } finally { await db.exec('rollback') }
})
