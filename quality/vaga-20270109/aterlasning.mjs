// Endast påhittade rader i minnet. Ingen anslutningssträng eller fil med kunddata.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const db = new PGlite()
const A = '00000000-0000-4000-8000-000000005301'
const B = '00000000-0000-4000-8000-000000005302'
const shared = ['energy_geodata_versions', 'energy_geodata_features_staging', 'platform_grid_area_geometries']
const owned = ['customer_site_resolution', 'website_contract_quotes', 'customer_portal_events', 'customer_portal_api_access_logs']
const digest = value => createHash('sha256').update(value).digest('hex')

async function exportRows(place, tenant) {
  const bundle = {}
  for (const table of tenant ? owned : shared) {
    // Behåll datum, precision och JSON-värden på databasens sida.
    const { rows } = await db.query(`select count(*)::int as n, coalesce(jsonb_agg(r order by r.id),'[]')::text as body
      from ${place}.${table} r ${tenant ? 'where company_id=$1' : ''}`, tenant ? [tenant] : [])
    bundle[table] = rows[0]
  }
  return JSON.stringify({ tenant, bundle })
}

async function restore(tenant, data, expected) {
  assert.equal(digest(data), expected, 'Skadat underlag')
  const archive = JSON.parse(data)
  assert.equal(archive.tenant, tenant, 'Fel bolag')
  await db.transaction(async tx => {
    for (const table of tenant ? owned : shared) {
      const { n, body } = archive.bundle[table]
      assert(n > 0)
      const result = await tx.query(`insert into kopia.${table} select * from jsonb_populate_recordset(null::kopia.${table},$1)
        ${tenant ? 'where company_id=$2' : ''}`, tenant ? [body, tenant] : [body])
      assert.equal(result.affectedRows, n, 'Fel antal')
    }
  })
  assert.equal(await exportRows('kopia', tenant), data)
}

try {
  await db.exec('create schema prov; create schema kopia')
  for (const table of [...shared, ...owned]) {
    const start = schema.indexOf('CREATE TABLE public.' + table + ' (')
    assert(start >= 0)
    const ddl = schema.slice(start, schema.indexOf('\n);', start) + 3)
      .replace('public.' + table, 'prov.' + table)
      .replace('geometry extensions.geometry(MultiPolygon,3006)', 'geometry text')
    await db.exec(ddl + ` alter table prov.${table} add primary key(id);
      create table kopia.${table} (like prov.${table} including all);`)
  }
  await db.exec(`
    insert into prov.energy_geodata_versions(version_key,status,coverage_status,feature_count)
      values ('kartversion-A','superseded','complete',1),('kartversion-B','verified','complete',1);
    insert into prov.energy_geodata_features_staging(geodata_version_id,feature_id,geometry_geojson)
      select id,'yta-1','{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]}'::jsonb from prov.energy_geodata_versions;
    insert into prov.platform_grid_area_geometries(grid_area_code,source_feature_id,geometry_geojson,is_active,geodata_version_id)
      select 'TES',feature_id,geometry_geojson,status='verified',v.id from prov.energy_geodata_features_staging f
      join prov.energy_geodata_versions v on v.id=f.geodata_version_id;
  `)
  for (const tenant of [A,B]) {
    await db.query(`insert into prov.customer_site_resolution(company_id,price_area,grid_area_code,geodata_version,input_snapshot)
      select $1,$2,'TES',version_key,jsonb_build_object('postnummer',$3::text) from prov.energy_geodata_versions`,
    [tenant,tenant === A ? 'SE1' : 'SE2',tenant === A ? '11111' : '22222'])
    await db.query(`insert into prov.website_contract_quotes(company_id,quote_reference,offer_reference,customer_type,price_area,
      grid_area_code,annual_consumption_kwh,start_date,pricing_snapshot_schema_version,quote_snapshot,valid_until,
      energy_resolution_id,geodata_version,energy_direction)
      select company_id,'offert-'||geodata_version,'prov','private',price_area,grid_area_code,1234.125,'2027-01-01',
      'prov','{}','2026-12-10',id,geodata_version,'consumption' from prov.customer_site_resolution where company_id=$1`, [tenant])
    await db.query(`insert into prov.customer_portal_events(company_id,customer_id,event_type,created_at)
      values ($1,gen_random_uuid(),'prov','2024-01-01')`, [tenant])
    await db.query(`insert into prov.customer_portal_api_access_logs(company_id,route,action,created_at)
      values ($1,'/prov','prov','2024-01-01')`, [tenant])
  }
  const common = await exportRows('prov',null)
  const a = await exportRows('prov',A)
  const b = await exportRows('prov',B)
  await restore(null, common, digest(common))
  await restore(B, b, digest(b))
  await assert.rejects(restore(A,b,digest(b)), /Fel bolag/)
  await assert.rejects(restore(A,a + ' ',digest(a)), /Skadat underlag/)
  const mixed = JSON.parse(a)
  mixed.bundle.customer_portal_events = JSON.parse(b).bundle.customer_portal_events
  const damaged = JSON.stringify(mixed)
  await assert.rejects(restore(A,damaged,digest(damaged)), /Fel antal/)
  await restore(A,a,digest(a))
  assert.equal(await exportRows('kopia',B), b)
  assert.equal(await exportRows('kopia',null), common)
  for (const [tenant, expected] of [[A,a],[B,b]]) {
    assert.equal(await exportRows('prov',tenant), expected)
    const links = await db.query(`select count(*)::int as n from kopia.website_contract_quotes q
      join kopia.customer_site_resolution r on r.id=q.energy_resolution_id and r.company_id=q.company_id and r.geodata_version=q.geodata_version
      join kopia.energy_geodata_versions v on v.version_key=r.geodata_version
      join kopia.platform_grid_area_geometries g on g.geodata_version_id=v.id and g.grid_area_code=r.grid_area_code
      join kopia.energy_geodata_features_staging f on f.geodata_version_id=v.id and f.feature_id=g.source_feature_id
      where q.company_id=$1 and f.geometry_geojson=g.geometry_geojson`,[tenant])
    assert.equal(links.rows[0].n,2)
  }
  assert.equal(await exportRows('prov',null),common)
  console.log('Två bolag. Sex gemensamma rader och sex per bolag. Alla värden och fyra offertkedjor stämmer. Tre motprov avvisade.')
} finally { await db.close() }
