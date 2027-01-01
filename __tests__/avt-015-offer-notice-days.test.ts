import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseBefore } from './helpers/signingChainDatabase'

let db: Awaited<ReturnType<typeof createDatabaseBefore>>
const company = randomUUID(), customer = randomUUID()
const offer = randomUUID(), publication = randomUUID(), version = randomUUID(), plan = randomUUID(), planVersion = randomUUID()
const ask = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args).catch((e) => { e.message += ' ## ' + e.where; throw e })).rows
const one = async <T>(sql: string, args: unknown[] = []) => Object.values((await ask(sql, args))[0] ?? {})[0] as T
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role=replica')
  try { await ask(sql, args) } finally { await db.exec('set session_replication_role=origin') }
}
beforeAll(async () => {
  db = await createDatabaseBefore('20270120680564')
  await seed("insert into companies(id,name,status,is_active) values($1,'Prov','active',true)", [company])
  await seed("insert into customers(id,company_id,email) values($1,$2,'prov@example.invalid')", [customer, company])
}, 300000)
afterAll(async () => { await db?.close() })

describe('webbavtalets tider', () => {
  // Provet gäller avtalstiderna. Rader för pris och produkt utanför provet saknas, så främmande nycklar prövas inte.
  const create = async (terms: Record<string, unknown>) => {
    await db.exec('set session_replication_role=replica')
    try { return await insertContract(terms) } finally { await db.exec('set session_replication_role=origin') }
  }
  const insertContract = (terms: Record<string, unknown>) => one<{ contract: Record<string, unknown> }>('select gridex_create_website_customer_contract($1,$2)', [company, {
    public_contract_offer_id: offer, offer_reference: 'prov-offer', customer_id: customer, price_option_reference: 'prov-option', contract_name: 'Prov', ...terms }])
  beforeAll(async () => {
    await db.exec('alter table customer_contracts disable trigger user; alter table contract_price_snapshots disable trigger user')
    await db.exec('set session_replication_role=replica')
    await ask(`insert into contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,status,locked_at,commercial_snapshot,content_sha256,energy_direction)
      values($1,gen_random_uuid(),1,'private','fixed','fixed','approved',now(),'{}','a','consumption')`, [version])
    await ask(`insert into price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,snapshot_json,content_sha256) values($1,$2,$3,1,'published',now(),'{"a":1}','a')`, [planVersion, company, plan])
    await ask(`insert into public_contract_offers(id,company_id,publication_status,website_enabled,is_archived,public_name,product_code,contract_type,billing_model,customer_type,contract_publication_version_id,binding_months,notice_months,energy_direction)
      values($1,$2,'published',true,false,'Prov','prov','fixed','fixed','private',$3,12,1,'consumption')`, [offer, company, publication])
    const bundle = await one<string>(`insert into legal_bundle_versions(company_id,contract_product_version_id,legal_mode,status,locked_at,unresolved_variables,rendered_snapshot,version_number,content_sha256)
      values($1,$2,'ops_standard','published',now(),'{}','{"a":1}',1,'a') returning id`, [company, version])
    await ask(`insert into contract_publication_versions(id,contract_publication_id,legal_bundle_version_id,customer_type,channel,energy_direction,contract_product_version_id,price_plan_id,price_plan_version_id,legacy_public_contract_offer_id,offer_reference,status,locked_at,publication_snapshot,content_sha256,version_number)
      values($1,gen_random_uuid(),$6,'private','website','consumption',$2,$3,$4,$5,'prov-offer','published',now(),'{}','a',1)`, [publication, version, plan, planVersion, offer, bundle])
    await ask(`insert into contract_price_options(company_id,contract_product_version_id,price_plan_version_id,contract_publication_version_id,option_reference,option_code,customer_name,contract_type,binding_months,notice_months,notice_days,auto_renew_enabled,status)
      values($1,$2,$3,$4,'prov-option','prov-option','Prov','fixed',24,0,14,false,'active')`, [company, version, planVersion, publication])
    await db.exec('set session_replication_role=origin')
  })
  it('återger dagar i publiceringens prisalternativ', async () => {
    expect(await one('select gridex_publication_price_options_json_v1($1)', [publication]))
      .toMatchObject([{ price_option_reference: 'prov-option', notice_months: 0, notice_days: 14 }])
  })
  it.each([[1, 14], [0, 0], [0, 366]])('nekar %i månader ihop med %i dagar även i databasen', async (months, days) => {
    await expect(seed('update contract_price_options set notice_months=$2,notice_days=$3 where contract_publication_version_id=$1',
      [publication, months, days])).rejects.toThrow('contract_price_options_notice_days_valid')
    await expect(seed('update public_contract_offers set notice_months=$2,notice_days=$3 where id=$1',
      [offer, months, days])).rejects.toThrow('public_contract_offers_notice_days_valid')
  })
  it('tar tiderna från det valda prisalternativet', async () => {
    expect((await create({})).contract).toMatchObject({ binding_months: 24, notice_months: null, notice_days: 14 })
    expect((await create({ binding_months: 24, notice_months: 0, notice_days: 14 })).contract).toMatchObject({ binding_months: 24, notice_months: null, notice_days: 14 })
    expect((await create({ price_option_reference: null })).contract).toMatchObject({ binding_months: 12, notice_months: 1 })
  })
  it.each([{ binding_months: 0 }, { binding_months: 12 }, { notice_months: 1 }, { notice_days: 13 }])('nekar avvikande %o', async (terms) => {
    await expect(create(terms)).rejects.toThrow('website_contract_terms_differ_from_offer')
  })
})

it('byter produktversion när bara antalet dagar ändras och lämnar tidigare villkor orörda', async () => {
  const template = randomUUID()
  await seed(`insert into legal_requirement_rules(customer_type,contract_type,channel,required_module_keys)
    values ('both','variable_monthly','internal',array['terms']) on conflict do nothing`)
  await seed(`insert into contract_offers(id,company_id,name,slug,offer_version,default_notice_days,vat_rate)
    values ($1,$2,'Provmall','provmall','1',14,0.25)`, [template, company])
  await db.exec('set session_replication_role=replica')
  try {
    const sync = () => one<string>('select gridex_sync_internal_offer_to_canonical($1)', [template])
    const first = await sync()
    expect(await sync()).toBe(first)
    await ask('update contract_offers set default_notice_days=15 where id=$1', [template])
    const next = await sync()
    expect(next).not.toBe(first)
    for (const [id, days] of [[first, 14], [next, 15]]) {
      const row = await ask('select notice_days,commercial_snapshot from contract_product_versions where id=$1', [id])
      expect(row[0]).toMatchObject({ notice_days: days, commercial_snapshot: { notice_days: days } })
    }
  } finally { await db.exec('set session_replication_role=origin') }
}, 30000)
