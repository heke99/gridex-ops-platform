import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseBefore } from './helpers/signingChainDatabase'

let db: Awaited<ReturnType<typeof createDatabaseBefore>>
const company = randomUUID(), other = randomUUID(), customer = randomUUID(), actor = randomUUID()
const offer = randomUUID(), publication = randomUUID(), version = randomUUID(), plan = randomUUID(), planVersion = randomUUID()
const ask = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args).catch((e) => { e.message += ' ## ' + e.where; throw e })).rows
const one = async <T>(sql: string, args: unknown[] = []) => Object.values((await ask(sql, args))[0] ?? {})[0] as T
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role=replica')
  try { await ask(sql, args) } finally { await db.exec('set session_replication_role=origin') }
}
const override = (mode: string, label: string, body: string, publish: boolean, forCompany = company) =>
  one<string>('select gridex_create_tenant_legal_override($1,$2,$3,$4,$5,$6,$7,$8)', [forCompany, 'terms', mode, label, 'Villkor', body, publish, actor])
const template = (module: string, label: string, body: string, publish: boolean) =>
  one<string>('select gridex_create_legal_template_version($1,$2,$3,$4,$5,$6)', [module, label, 'Mall', body, publish, actor])
const row = async (table: string, id: string) => (await ask(`select * from ${table} where id=$1`, [id]))[0]
const effective = () => one<string>('select tenant_override_id from gridex_tenant_effective_legal_sources_v where company_id=$1 and module_key=$2', [company, 'terms'])

beforeAll(async () => {
  db = await createDatabaseBefore('20270120679701')
  for (const id of [company, other]) await seed(`insert into companies(id,name,status,is_active) values($1,'Prov','active',true)`, [id])
  for (const module of ['terms', 'privacy']) await seed(`insert into legal_templates(module_key,name,status) values($1,$1,'active') on conflict (module_key) do nothing`, [module])
  await seed(`insert into customers(id,company_id,email) values($1,$2,'prov@example.invalid')`, [customer, company])
}, 180000)
afterAll(async () => { await db?.close() })

it('visar felen före rättningen', async () => {
  const draft = await override('replacement', '1', 'Före', false)
  expect(await override('replacement', '1', 'Före', true)).toBe(draft)
  expect(await row('tenant_legal_overrides', draft)).toMatchObject({ status: 'draft' })
  await template('terms', '1', 'Samma text', false)
  await expect(template('privacy', '1', 'Samma text', false)).rejects.toThrow('content_sha256')
  await db.exec(readFileSync('supabase/migrations/20270120679701_legal_version_publication_identity.sql', 'utf8'))
})

describe('bolagets egna texter', () => {
  it('publicerar det sparade utkastet när texten skickas igen', async () => {
    const draft = await override('replacement', '2', 'Text A', false)
    expect(await override('replacement', '2', 'Text A', false)).toBe(draft)
    expect(await override('replacement', '2', 'Text A', true)).toBe(draft)
    expect(await row('tenant_legal_overrides', draft)).toMatchObject({ status: 'published', reviewed_by: actor })
    expect(await override('replacement', '2', 'Text A', true)).toBe(draft)
    expect(await effective()).toBe(draft)
  })
  it('skapar en egen version för annat läge, annat namn och återinförd text', async () => {
    const first = await effective()
    const addendum = await override('addendum', '2', 'Text A', true)
    expect(addendum).not.toBe(first)
    expect(await row('tenant_legal_overrides', addendum)).toMatchObject({ legal_mode: 'addendum', status: 'published' })
    expect(await effective()).toBe(addendum)
    const again = await override('replacement', '2', 'Text A', true)
    expect([first, addendum]).not.toContain(again)
    expect(await effective()).toBe(again)
    const named = await override('replacement', '3', 'Text A', true)
    expect(await row('tenant_legal_overrides', named)).toMatchObject({ version_label: '3' })
    expect(await row('tenant_legal_overrides', first)).toMatchObject({ status: 'published', legal_mode: 'replacement' })
  })
  it('blandar inte ihop bolag', async () => {
    const theirs = await override('replacement', '3', 'Text A', true, other)
    expect((await row('tenant_legal_overrides', theirs)).company_id).toBe(other)
  })
})

it('standardmallar: samma text i två moduler, och publicering av ett utkast', async () => {
  const terms = await template('terms', '1', 'Samma text', true)
  expect(await row('legal_template_versions', terms)).toMatchObject({ status: 'published' })
  const privacy = await template('privacy', '1', 'Samma text', true)
  expect(privacy).not.toBe(terms)
  const newer = await template('terms', '2', 'Ny text', true)
  const back = await template('terms', '1', 'Samma text', true)
  expect(Number((await row('legal_template_versions', back)).version_number)).toBeGreaterThan(Number((await row('legal_template_versions', newer)).version_number))
  await expect(ask(`update legal_template_versions set body='ändrad' where id=$1`, [terms])).rejects.toThrow('immutable_version')
})

it('godkänner bara den juridikprofil som granskaren såg', async () => {
  await ask(`update companies set org_number='5560000001',support_email='bolag@example.invalid',phone='08-123456',website='https://example.invalid',
    address_line_1='Provgatan 1',postal_code='11122',city='Stockholm',country_code='SE',legal_name='Prov AB' where id=$1`, [company])
  await ask('select gridex_rebuild_company_legal_profile($1,$2,false)', [company, actor])
  const sha = () => one<string>('select source_company_snapshot_sha256 from tenant_legal_profiles where company_id=$1', [company])
  const seen = await sha()
  await ask(`update companies set city='Malmö' where id=$1`, [company])
  const review = (hash: string | null) => one<Record<string, unknown>>('select gridex_review_company_legal_profile_v2($1,$2,$3)', [company, actor, hash])
  for (const stale of [seen, null]) expect(await review(stale)).toEqual({ company_id: company, changed_since_review: true })
  expect(await one('select reviewed_at from tenant_legal_profiles where company_id=$1', [company])).toBeNull()
  expect(await sha()).not.toBe(seen)
  const missing = await one<string[]>('select missing_fields from tenant_legal_profiles where company_id=$1', [company])
  if (missing.length) await expect(review(await sha())).rejects.toThrow('tenant_legal_profile_incomplete')
  else expect(await review(await sha())).toMatchObject({ company_id: company, review_required: false })
})

describe('webbavtalets tider', () => {
  // Provet gäller avtalstiderna. Rader för pris och produkt utanför provet saknas, så främmande nycklar prövas inte.
  const create = async (terms: Record<string, unknown>) => {
    await db.exec('set session_replication_role=replica')
    try { return await insertContract(terms) } finally { await db.exec('set session_replication_role=origin') }
  }
  const insertContract = (terms: Record<string, unknown>) => one<{ contract: Record<string, unknown> }>('select gridex_create_website_customer_contract($1,$2)', [company, {
    public_contract_offer_id: offer, offer_reference: 'prov-offer', customer_id: customer, price_option_reference: 'prov-option', contract_name: 'Prov', ...terms }])
  beforeAll(async () => {
    await db.exec(readFileSync('supabase/migrations/20270120679702_website_contract_terms_from_offer.sql', 'utf8'))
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
    await ask(`insert into contract_price_options(company_id,contract_product_version_id,price_plan_version_id,contract_publication_version_id,option_reference,option_code,customer_name,contract_type,binding_months,notice_months,auto_renew_enabled,status)
      values($1,$2,$3,$4,'prov-option','prov-option','Prov','fixed',24,3,false,'active')`, [company, version, planVersion, publication])
    await db.exec('set session_replication_role=origin')
  })
  it('tar tiderna från det valda prisalternativet', async () => {
    expect((await create({})).contract).toMatchObject({ binding_months: 24, notice_months: 3 })
    expect((await create({ binding_months: 24, notice_months: 3 })).contract).toMatchObject({ binding_months: 24, notice_months: 3 })
    expect((await create({ price_option_reference: null })).contract).toMatchObject({ binding_months: 12, notice_months: 1 })
  })
  it.each([{ binding_months: 0 }, { binding_months: 12 }, { notice_months: 1 }])('nekar avvikande %o', async (terms) => {
    await expect(create(terms)).rejects.toThrow('website_contract_terms_differ_from_offer')
  })
})
