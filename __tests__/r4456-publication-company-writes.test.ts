// Serviceanropen saknar bolagsargument. Skrivningarna ska följa källraden även
// när två bolag använder samma produktkod. Kör bara berörda delar av 680563.
import { isCaptured } from './helpers/forwardMigration'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { canonicalSchema, functionDdl, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const db = new PGlite()
const sync = 'gridex_sync_public_offer_to_canonical'
const seed = 'gridex_seed_publication_price_option_template_v2'
const tables = [
  'companies', 'tenant_legal_profiles', 'legal_requirement_rules', 'legal_templates', 'legal_template_versions',
  'tenant_legal_overrides', 'legal_bundle_versions', 'legal_bundle_version_documents', 'price_plan_versions',
  'public_contract_offers', 'contract_offers', 'contract_products', 'contract_product_versions', 'tenant_contract_assignments',
  'tenant_contract_channels', 'contract_publications', 'contract_publication_versions', 'contract_price_options', 'audit_logs',
]
const companies = [14, 30].map(days => ({
  days, company: crypto.randomUUID(), offer: crypto.randomUUID(), plan: crypto.randomUUID(),
  version: crypto.randomUUID(), source: crypto.randomUUID(), actor: crypto.randomUUID(),
}))

beforeAll(async () => {
  const file = '20270120680563_offer_notice_days.sql'
  const migration = readMigration(file)
  const patches = migration.match(/SELECT pg_temp\.notice_days_patch\('public\.gridex_(?:sync_public_offer_to_canonical|seed_publication_price_option_template_v2)\([\s\S]*?\$new\$\);/g)!
  expect(patches).toHaveLength(5)
  const required = 'public.gridex_required_legal_modules'
  const second = canonicalSchema.slice(canonicalSchema.indexOf('CREATE FUNCTION ' + required) + 1)
  await db.exec(`
    create role service_role;
    create schema extensions;
    create function extensions.digest(text,text) returns bytea language sql as $$select sha256(convert_to($1,'UTF8'))$$;
    ${functionDdl('public.gridex_normalize_org_number')}
    ${functionDdl('public.gridex_new_external_tenant_reference')}
    ${tables.map(name => tableDdl('public.' + name)).join('\n')}
    ${tableIndexes('public.contract_products').join('\n')}
    ${functionDdl(required, second)}
    ${functionDdl(required)}
    ${['gridex_render_legal_document','gridex_materialize_legal_bundle_version','gridex_safe_nonnegative_numeric',
      'gridex_supported_price_areas_v1','gridex_normalize_audit_context_v1',sync,seed].map(name => functionDdl('public.' + name)).join('\n')}
    create trigger audit_logs_normalize_context_v1 before insert or update on public.audit_logs for each row execute function public.gridex_normalize_audit_context_v1();
    ${isCaptured(file) ? '' : [migration.slice(0, migration.indexOf('SELECT pg_temp.notice_days_patch')), ...patches, 'commit;'].join('\n')}
    insert into legal_requirement_rules(customer_type,contract_type,channel,required_module_keys)
      values('private','variable_monthly','website',array['terms']);
  `)
  const series = crypto.randomUUID()
  for (const c of companies) {
    await db.exec(`
      insert into companies(id,name) values('${c.company}','Bolag ${c.days}');
      insert into tenant_legal_profiles(company_id) values('${c.company}');
      insert into price_plan_versions(id,company_id,price_plan_id,version_number,content_sha256,snapshot_json)
        values('${c.version}','${c.company}','${c.plan}',1,repeat('a',64),'{"price_area":"SE3"}');
      insert into public_contract_offers(id,company_id,public_name,energy_direction,contract_type,customer_type,
        version_series_id,version_number,publication_status,price_plan_id,price_plan_version_id,notice_days,notice_months,valid_from)
        values('${c.offer}','${c.company}','Erbjudande ${c.days}','consumption','variable_monthly','private',
        '${series}',1,'draft','${c.plan}','${c.version}',${c.days},0,'2027-01-01');
    `)
  }
}, 30000)
afterAll(() => db.close())

it.each(companies)('tjänsten skapar publicering och prismall i rätt bolag med $days dagars uppsägning', async c => {
  await db.exec('begin')
  try {
    const otherOffers = async () => (await db.query('select * from public_contract_offers where company_id<>$1', [c.company])).rows
    const untouched = await otherOffers()
    expect(untouched).toHaveLength(1)
    await db.exec('set local role service_role')
    const publication = (await db.query<{ id: string }>(`select public.${sync}($1) id`, [c.offer])).rows[0].id
    await db.exec('reset role')
    expect((await db.query(`select p.company_id, a.company_id as tenant, v.notice_days, v.price_plan_version_id,
      v.commercial_snapshot->'notice_days' as days, b.id as publication
      from contract_products p join contract_product_versions v on v.contract_product_id=p.id
      join tenant_contract_assignments a on a.contract_product_version_id=v.id
      join contract_publications r on r.assignment_id=a.id join contract_publication_versions b on b.contract_publication_id=r.id`)).rows)
      .toEqual([{ company_id: c.company, tenant: c.company, notice_days: c.days, price_plan_version_id: c.version, days: c.days, publication }])

    // Prismallen utgår från en intern källoffert på samma produkt- och prisversion.
    await db.query(`insert into contract_offers(id,company_id,name,slug,offer_version,vat_rate,contract_product_version_id,price_plan_version_id)
      select $1,$2,'Elavtal','prov',1,0.25,contract_product_version_id,price_plan_version_id from contract_publication_versions where id=$3`,
      [c.source, c.company, publication])
    await db.query(`update contract_publication_versions set publication_snapshot=jsonb_build_object('source_contract_offer_id',$1::uuid) where id=$2`, [c.source, publication])
    await db.exec('set local role service_role')
    const result = (await db.query<{ r: { template_price_option_id: string } }>(`select public.${seed}($1,$2) r`, [publication, c.actor])).rows[0].r
    expect(result).toMatchObject({ ok: true, changed: true, publication_version_id: publication })
    await db.exec('reset role')
    expect((await db.query('select id,company_id,price_plan_version_id,notice_days from contract_price_options')).rows)
      .toEqual([{ id: result.template_price_option_id, company_id: c.company, price_plan_version_id: c.version, notice_days: c.days }])
    expect((await db.query('select company_id,actor_user_id,entity_id from audit_logs')).rows)
      .toEqual([{ company_id: c.company, actor_user_id: c.actor, entity_id: result.template_price_option_id }])
    expect(await otherOffers()).toEqual(untouched)
  } finally { await db.exec('rollback') }
})
