// Lag 2005:59 2 kap. 2 § p 10 och 4 §: bolagets tillägg till ångertexten får inte stoppa signeringslänkar,
// och en egen hel text får inte ersätta standardtexten. Kör de riktiga migreringarna mot hela schemat.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const migration = (file: string) => readFileSync(`supabase/migrations/${file}`, 'utf8')
const definition = (file: string, name: string) => {
  const sql = migration(file)
  const from = sql.search(new RegExp(String.raw`create (or replace )?function public\.${name}\(`))
  const quote = sql.slice(from).match(/\$[a-z_]*\$/)![0]
  const body = sql.indexOf(quote, from) + quote.length
  return `${sql.slice(from, sql.indexOf(quote, body) + quote.length)};`
}
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), ACTOR = id(3), PRODUCT = id(10), VERSION = id(20), OLD_VERSION = id(21), CUSTOMER = id(30), COMPANY_CUSTOMER = id(31)
const RIGHT = 'withdrawal_right'

let db: PGlite
let next = 100
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0]
const scalar = async <T>(sql: string, params: unknown[] = []) => Object.values((await one<Record<string, T>>(sql, params)) ?? {})[0] as T
async function asService<T>(run: () => Promise<T>): Promise<T> {
  await db.exec('set role service_role')
  try { return await run() } finally { await db.exec('reset role') }
}
async function unlocked<T>(run: () => Promise<T>): Promise<T> {
  await db.exec('set session_replication_role = replica')
  try { return await run() } finally { await db.exec('set session_replication_role = origin') }
}
const standard = (module: string) => scalar<string>(`select v.id from public.legal_template_versions v join public.legal_templates t on t.id=v.legal_template_id
  where t.module_key=$1 and v.status='published' order by v.version_number desc limit 1`, [module])
const choose = async (choice: string, version: string | null = null, base: string | null = null, module = RIGHT) => asService(() => scalar<{ status: string }>(
  `select public.gridex_apply_tenant_legal_choice_v1($1,$2,$3,'{}',null,null,$4,$5,$6,$7,null,$8)`,
  [A, module, choice, version, version && 'Mer om ångerrätt', version && 'Ring oss gärna, eller mejla,\nså hjälper vi dig.', base, ACTOR]))
const materialize = () => scalar<string>('select public.gridex_materialize_legal_bundle_version($1,$2,null,$3)', [A, VERSION, ACTOR])
const contract = (bundle: string, customer = CUSTOMER) => unlocked(async () => {
  const contractId = id(++next)
  await db.query('insert into public.customer_contracts(id,company_id,customer_id,legal_bundle_version_id) values ($1,$2,$3,$4)', [contractId, A, customer, bundle])
  return contractId
})
const complete = (contractId: string, company = A) => asService(() => scalar<boolean>('select public.gridex_contract_withdrawal_information_complete_v1($1,$2)', [company, contractId]))
/** The refusal of a mailed signing link, or 'accepted'. */
async function link(contractId: string, customer = CUSTOMER) {
  await db.exec('begin')
  try {
    await db.query(`select set_config('gridex.signature_api_contract',$1,true)`, [contractId])
    await db.query('insert into public.test_signature_requests(company_id,customer_id,customer_contract_id,channel) values ($1,$2,$3,$4)', [A, customer, contractId, 'api'])
    return 'accepted'
  } catch (error) { return (error as Error).message } finally { await db.exec('rollback') }
}
const change = (bundle: string, sql: string, module = RIGHT) => unlocked(() =>
  db.query(`update public.legal_bundle_version_documents set ${sql} where legal_bundle_version_id=$1 and module_key=$2`, [bundle, module]))
const blockers = async (operation = 'publish_version', offer = id(40)) => (await asService(() => scalar<{ blockers: Array<{ code: string; message: string }> }>(
  `select public.gridex_validate_contract_readiness_v2($1,$2,$3,$4)`, [A, offer, operation, operation === 'publish_version' ? null : 'internal']))).blockers
  .filter((row) => row.code.startsWith('withdrawal_'))
const status = async (offer: string) => (await asService(() => db.query<{ offer_id: string; outdated_modules: string[]; withdrawal_problem: string | null }>(
  'select * from public.gridex_published_offer_legal_status_v1($1)', [A]))).rows.find((row) => row.offer_id === offer)!
const publishOffer = (bundle: string, version = VERSION, customerType = 'private') => unlocked(async () => {
  const offer = id(++next)
  await db.query(`insert into public.contract_offers(id,company_id,offer_version,name,slug,contract_type,customer_type,energy_direction,lifecycle_status,contract_product_id,
    contract_product_version_id,legal_bundle_version_id,vat_rate,version_snapshot) values ($1::uuid,$2,'v1','Rörligt',$1::text,'variable_monthly',$6,'consumption','published',$3,$4,$5,0.25,'{}')`,
  [offer, A, PRODUCT, version, bundle, customerType])
  return offer
})

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`set check_function_bodies = on; set session_replication_role = replica;
    delete from public.legal_template_versions;
    insert into public.legal_templates(module_key,name) values ('withdrawal_right','Ångerrätt'),('withdrawal_form','Ångerblankett'),('billing_terms','Fakturavillkor') on conflict (module_key) do update set name=excluded.name;
    insert into public.companies(id,name) values ('${A}','Bolag A'),('${B}','Bolag B');
    insert into public.tenant_legal_profiles(company_id,legal_name,customer_service_email,postal_address,completeness_status,review_required) values
      ('${A}','Bolag A 100 %_AB','kund@example.test','{"street":"Provgatan 1","postal_code":"11111","city":"Prov"}','complete',false);
    insert into public.customers(id,company_id,customer_type) values ('${CUSTOMER}','${A}','private'),('${COMPANY_CUSTOMER}','${A}','business');
    insert into public.contract_products(id,product_code,name,product_category,company_id) values ('${PRODUCT}','r','Rörligt','electricity','${A}');
    insert into public.contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,content_sha256,energy_direction,required_legal_modules) values
      ('${VERSION}','${PRODUCT}',1,'private','variable_monthly','monthly','a','consumption',array['withdrawal_form','withdrawal_right']),
      ('${OLD_VERSION}','${PRODUCT}',2,'private','variable_monthly','monthly','b','consumption',array['billing_terms']);
    set session_replication_role = origin;
    alter table public.domain_events disable trigger user;
    insert into gridex_correction_process.epochs(table_name) select distinct tgrelid::regclass::text from pg_trigger where tgname='e035_process_after_write' on conflict do nothing;`)
  await db.exec(migration('20261224872000_withdrawal_information_standard_modules.sql'))
  await db.exec(migration('20261224911000_legal_text_version_identity_and_audit.sql'))
  await db.exec(migration('20261224912000_legal_text_choice_per_product.sql'))
  await db.exec(`create table public.customer_contract_sales_channels(company_id uuid, customer_contract_id uuid, seq int, customer_kind text, sales_channel text);
    create function public.gridex_sales_channel_customer_kind_v1(p_type text, p_org text) returns text language sql as $$select case p_type when 'business' then 'business' else 'consumer' end$$;`)
  await db.exec(definition('20261224873000_customer_withdrawal_links_and_late_review.sql', 'gridex_withdrawal_information_proof_v1'))
  await db.exec(definition('20261224931000_telephone_offer_attachment_and_withdrawal_information.sql', 'gridex_contract_withdrawal_information_complete_v1'))
  await db.exec(definition('20261224931000_telephone_offer_attachment_and_withdrawal_information.sql', 'gridex_signature_request_offer_guard_v1'))
  // An own whole text that was published before the rule existed.
  await asService(() => db.query(`select public.gridex_create_tenant_legal_override($1,'withdrawal_form','replacement','gammal','Egen blankett','Egen blankett',true,$2)`, [A, ACTOR]))
  if (process.env.WITHOUT_FIX !== '1') await db.exec(migration('20261224991500_withdrawal_text_with_company_addendum.sql'))
  await db.exec(`create table public.test_signature_requests(company_id uuid, customer_id uuid, customer_contract_id uuid, channel text);
    create trigger guard before insert on public.test_signature_requests for each row execute function public.gridex_signature_request_offer_guard_v1();`)
  await unlocked(() => db.exec(`insert into public.contract_offers(id,company_id,offer_version,name,slug,contract_type,customer_type,energy_direction,lifecycle_status,contract_product_id,
    contract_product_version_id,vat_rate,version_snapshot) values ('${id(40)}','${A}','v1','Utkast','utkast','variable_monthly','private','consumption','draft','${PRODUCT}','${VERSION}',0.25,'{}')`))
}, 300_000)
afterAll(async () => { await db?.close() })

describe('en egen hel ångertext', () => {
  it('som redan finns stoppar publiceringen med orsaken i klartext, och standardvalet löser det', async () => {
    expect(await blockers()).toEqual([expect.objectContaining({ code: 'withdrawal_information_own_text', message: expect.stringContaining('"Ångerblankett" har bolagets egen hela text') })])
    const bundle = await materialize()
    expect(await scalar<string[]>('select unresolved_variables from public.legal_bundle_versions where id=$1', [bundle])).toContain('missing_document:withdrawal_form')
    await choose('standard', null, null, 'withdrawal_form')
    expect(await blockers()).toEqual([])
  })

  it('kan inte skapas, publiceras eller väljas, men tillägg och andra avtalsdelar går', async () => {
    const create = (module: string, mode: string, publish: boolean) => asService(() =>
      db.query('select public.gridex_create_tenant_legal_override($1,$2,$3,$4,$5,$5,$6,$7)', [A, module, mode, `v${++next}`, 'Text', publish, ACTOR]))
    for (const part of ['withdrawal_right', 'withdrawal_form']) {
      for (const publish of [false, true]) await expect(create(part, 'replacement', publish)).rejects.toThrow('withdrawal_standard_required')
      await expect(choose('own_replacement', `egen${++next}`, null, part)).rejects.toThrow('withdrawal_standard_required')
    }
    // Not even with a text that was already published.
    await expect(asService(() => db.query(`select public.gridex_apply_tenant_legal_choice_v1($1,'withdrawal_form','own_replacement','{}',null,null,'gammal','Egen blankett','Egen blankett',null,null,$2)`, [A, ACTOR])))
      .rejects.toThrow('withdrawal_standard_required')
    await create('billing_terms', 'replacement', true)
    await create('withdrawal_right', 'addendum', false)
  })
})

describe('standardtexten med bolagets tillägg', () => {
  it('är fullständig ångerinformation: länken går iväg och beviset håller', async () => {
    const plain = await contract(await materialize())
    expect(await complete(plain)).toBe(true)
    expect(await choose('standard_with_addendum', 'v1', await standard(RIGHT))).toMatchObject({ status: 'published' })
    const bundle = await materialize()
    const signed = await contract(bundle)
    expect((await one<{ rendered_body: string }>('select rendered_body from public.legal_bundle_version_documents where legal_bundle_version_id=$1 and module_key=$2', [bundle, RIGHT])).rendered_body)
      .toContain('\n\nTillägg från Bolag A 100 %_AB\nRing oss gärna')
    expect(await complete(signed)).toBe(true)
    expect(await complete(signed, B)).toBe(false)
    expect(await link(signed)).toBe('accepted')
    expect(await blockers()).toEqual([])
    await unlocked(async () => {
      const request = id(++next)
      await db.query(`insert into public.customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,used_at,token_hash,recipient_email,expires_at) values ($1::uuid,$2,$3,$4,now(),encode(sha256($1::text::bytea),'hex'),'k@example.test',now()+interval '3 days')`, [request, A, CUSTOMER, signed])
      await db.query(`update public.customer_contracts set signed_at=now(), signature_snapshot=jsonb_build_object('signature_request_id',$2::text) where id=$1`, [signed, request])
    })
    expect(Object.keys(await asService(() => scalar<object>('select public.gridex_withdrawal_information_proof_v1($1,array[$2::uuid])', [A, signed])))).toEqual([signed])
  })

  it.each([
    ['standardtexten ändrad', `rendered_body = replace(rendered_body, 'inom 14 dagar', 'inom 7 dagar')`, 'outdated'],
    ['tillägget före standardtexten', `rendered_body = 'Tillägg från Bolag A' || E'\\n' || rendered_body`, 'outdated'],
    ['utan tilläggets rubrik', `rendered_body = replace(rendered_body, 'Tillägg från', 'Från')`, 'outdated'],
    ['bolagets e-post saknas', `rendered_body = replace(rendered_body, 'kund@example.test', '')`, 'company_details'],
    ['en okänd standardversion', `legal_template_version_id = null`, 'own_text'],
  ])('godtas inte: %s', async (_, sql, reason) => {
    const bundle = await materialize()
    await change(bundle, sql)
    const contractId = await contract(bundle)
    try {
      const changed = await scalar<string | null>('select public.gridex_legal_bundle_withdrawal_problem_v1($1)', [bundle])
      expect(changed).toBe(reason)
      expect(await complete(contractId)).toBe(false)
      expect(await link(contractId)).toBe(`sales_channel_withdrawal_information_${reason}`)
      expect(await link(contractId, COMPANY_CUSTOMER)).toBe('accepted')
    } finally {
      // The bundle is reused by its hash; give the next test a new one.
      await unlocked(() => db.query(`update public.legal_bundle_versions set content_sha256 = id::text where id=$1`, [bundle]))
    }
  })
})

describe('publicerade erbjudanden', () => {
  it('med det gamla villkorspaketet måste publiceras om, och aktiveringen säger varför', async () => {
    const current = await publishOffer(await materialize())
    expect(await status(current)).toMatchObject({ outdated_modules: [], withdrawal_problem: null })
    expect(await blockers('activate_channel', current)).toEqual([])

    const oldBundle = await unlocked(async () => {
      const bundle = id(++next)
      await db.query(`insert into public.legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,content_sha256,status,locked_at,rendered_snapshot)
        values ($1::uuid,$2,$3,1,'ops_standard',$1::text,'published',now(),'{}')`, [bundle, A, OLD_VERSION])
      return bundle
    })
    const old = await publishOffer(oldBundle, OLD_VERSION)
    expect(await status(old)).toMatchObject({ outdated_modules: expect.arrayContaining(['withdrawal_form', 'withdrawal_right']), withdrawal_problem: 'missing' })
    expect(await blockers('activate_channel', old)).toEqual([expect.objectContaining({ code: 'withdrawal_information_outdated', message: expect.stringContaining('Skapa en ny version') })])
    expect(await link(await contract(oldBundle))).toBe('sales_channel_withdrawal_information_incomplete')
  })

  it('med ett tillägg visas som gamla när bolagets uppgifter i texten har ändrats', async () => {
    const offer = await publishOffer(await materialize())
    await unlocked(() => db.query(`update public.tenant_legal_profiles set customer_service_email='ny@example.test' where company_id=$1`, [A]))
    expect((await status(offer)).outdated_modules).toEqual(['withdrawal_form', 'withdrawal_right'])
  })

  it('saknade bolagsuppgifter och en icke godkänd standardtext stoppar före publiceringen', async () => {
    await unlocked(() => db.query(`update public.tenant_legal_profiles set customer_service_email=null where company_id=$1`, [A]))
    expect((await blockers()).map((row) => row.code)).toContain('withdrawal_company_details_missing')
    await db.exec(`begin; delete from public.withdrawal_information_approved_versions where module_key='withdrawal_right'`)
    try {
      expect(await blockers()).toContainEqual(expect.objectContaining({ code: 'withdrawal_information_not_approved', message: expect.stringContaining('Spara tillägget på nytt') }))
    } finally { await db.exec('rollback') }
  })

  it('de nya funktionerna är bara för servern', async () => {
    expect((await db.query(`select p.proname from pg_proc p where p.pronamespace='public'::regnamespace
      and p.proname in ('gridex_withdrawal_document_problem_v1','gridex_legal_bundle_withdrawal_problem_v1','gridex_withdrawal_refusal_v1','gridex_guard_withdrawal_text_v1',
        'gridex_published_offer_legal_status_v1','gridex_pick_legal_source_v1','gridex_contract_withdrawal_information_complete_v1','gridex_validate_contract_readiness_v2')
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`)).rows).toEqual([])
  })
})
