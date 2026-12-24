// r4456: NY.42
// Exercise actual read functions. Simulate the upstream site view
// with an independently expiring link, without firing any refresh job.
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { canonicalSchema, functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'

const id = (n: number) => '21710000-0000-4000-8000-' + String(n).padStart(12,'0')
const a=id(1), b=id(2), point=id(3), site=id(4), customer=id(5)

it('cuts off cached and live totals at expiry, refreshes the right revision on lock and reopening',async()=>{
  const db=new PGlite()
  const scalar=async(sql:string)=>Object.values((await db.query<Record<string,unknown>>(sql)).rows[0])[0]
  const refresh=()=>db.exec(`select gridex_ediel_ack_replay.refresh_locked_metering_months_v1('${a}','${site}')`)
  const revision=(owner=a)=>scalar(`select revision from customer_consumption_cache_revisions where company_id='${owner}'`)
  const month=(owner=a)=>scalar(`select kwh from metering_point_monthly_consumption where company_id='${owner}'`)
  const analytics=(owner=a)=>scalar(`select kwh from gridex_analytics_point_month_internal('${owner}','2027-01-01')`)
  const forecast=(owner=a)=>scalar(`select total_kwh from gridex_forecast_metering_period_totals_v1('${owner}','${point}','2027-01-01','2027-02-01')`)
  const rebuild=()=>db.exec(`select gridex_rebuild_metering_monthly_consumption('${a}','2027-01-01','2027-01-01')`)
  try {
    await db.exec(`
      CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
      CREATE SCHEMA gridex_ediel_ack_replay;
      CREATE TABLE metering_points(id uuid,company_id uuid,customer_id uuid,grid_owner_id uuid,bidding_zone_code text);
      CREATE TABLE metering_values(id uuid,company_id uuid,metering_point_id uuid,period_start timestamptz,
        source_message_id uuid,source_ediel_message_id uuid,permission_id uuid,value_kwh numeric,quantity_kwh numeric,quantity numeric,is_current boolean DEFAULT true,reading_type text);
      CREATE TABLE normalized_metering_values(id uuid,company_id uuid,source_metering_value_id uuid,customer_id uuid,facility_id text);
      CREATE TABLE gridex_ediel_ack_replay.metering_value_permission_links(company_id uuid,permission_site_id uuid,
        metering_value_id uuid,normalized_metering_value_id uuid,facility_id text,deadline timestamptz);
      CREATE TABLE ediel_messages(id uuid,company_id uuid,message_received_at timestamptz,application_reference text);
      CREATE VIEW metering_values_readable_v1 AS SELECT * FROM metering_values m WHERE m.permission_id is null AND NOT EXISTS(
        SELECT FROM ediel_messages e WHERE e.company_id=m.company_id AND e.id=m.source_message_id
          AND e.application_reference LIKE '23-DGI-E66-%') AND NOT EXISTS(
        SELECT FROM gridex_ediel_ack_replay.metering_value_permission_links l WHERE l.company_id=m.company_id
        AND l.metering_value_id=m.id AND l.deadline<=clock_timestamp());
      ${tableDdl('public.metering_point_monthly_consumption')}
      ${tableDdl('public.customer_consumption_cache_revisions')}
      ${['gridex_analytics_point_month_internal','gridex_customer_portfolio_forecast_accuracy','gridex_customer_portfolio_point_forecast_internal',
        'gridex_forecast_metering_period_totals_v1','gridex_rebuild_metering_monthly_consumption'].map(name=>functionDdl('public.'+name)).join('\n')}
      ALTER TABLE normalized_metering_values ADD metering_point_id uuid, ADD period_start timestamptz, ADD period_end timestamptz, ADD quantity_kwh numeric,
        ADD source_type text,ADD quality_status text,ADD created_at timestamptz,ADD revision_status text,ADD direction text,
        ADD source_message_id uuid,ADD supply_period_id uuid,ADD status text;

      CREATE FUNCTION gridex_metering_value_is_final_v1(text,text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
      CREATE FUNCTION gridex_metering_day_direction_v1(uuid,uuid,uuid,timestamptz,timestamptz)
        RETURNS TABLE(direction text,supply_id uuid) LANGUAGE sql AS $$SELECT 'consumption'::text,null::uuid$$;
      CREATE FUNCTION gridex_data_quality_source_exists_v1(uuid,text,uuid,boolean) RETURNS boolean LANGUAGE sql AS 'SELECT true';
      CREATE VIEW normalized_metering_values_readable_v1 AS SELECT n.* FROM normalized_metering_values n
        JOIN metering_values_readable_v1 m ON m.company_id=n.company_id AND m.id=n.source_metering_value_id;
      ${['gridex_metering_day_values_v1','gridex_missing_metering_points_v1','gridex_scan_data_quality_v1']
        .map(name=>functionDdl('public.'+name)).join('\n')}
      INSERT INTO metering_points VALUES ('${point}','${a}','${customer}',null,'SE1'),('${point}','${b}','${customer}',null,'SE1');
      INSERT INTO metering_values(id,company_id,metering_point_id,period_start,value_kwh)
        VALUES ('${id(10)}','${a}','${point}','2027-01-03',20),('${id(11)}','${a}','${point}','2027-01-04',7),
          ('${id(12)}','${b}','${point}','2027-01-03',31);
      INSERT INTO ediel_messages(company_id,id,application_reference) VALUES ('${b}','${id(20)}','23-DGI-E66-T');
      INSERT INTO metering_values(id,company_id,metering_point_id,period_start,value_kwh,source_message_id)
        VALUES ('${id(21)}','${b}','${point}','2027-01-03',14,'${id(20)}');
      INSERT INTO normalized_metering_values VALUES ('${id(13)}','${a}','${id(10)}','${customer}','site');
      UPDATE normalized_metering_values SET metering_point_id='${point}',period_start='2027-01-03',period_end='2027-01-04',
        revision_status='current',direction='consumption';
      INSERT INTO customer_consumption_cache_revisions(company_id,customer_id,facility_id)
        VALUES ('${a}','${customer}','site'),('${b}','${customer}','site');
      INSERT INTO gridex_ediel_ack_replay.metering_value_permission_links
        VALUES ('${a}','${site}','${id(10)}','${id(13)}','site',clock_timestamp()+interval '1 hour');
      INSERT INTO metering_point_monthly_consumption(company_id,metering_point_id,month,kwh,value_count)
        VALUES ('${b}','${point}','2027-01-01',45,2);
    `)
    expect(await month(b)).toBe('45')
    const filename='20270120170001_metering_locked_reads.sql'
    // Load the captured objects and ACLs. The initial refresh is a SELECT,
    // which applyForwardMigration does not replay.
    const view=canonicalSchema.match(/^CREATE VIEW gridex_ediel_ack_replay\.readable_months_v1 [^;]*;/m)![0]
    const acl=canonicalSchema.match(/^(?:REVOKE|GRANT) .+?gridex_ediel_ack_replay\.(?:readable_point_month_v1|refresh_locked_metering_months_v1|readable_months_v1)\b.*;$/gm)!
    await db.exec([
      functionDdl('gridex_ediel_ack_replay.readable_point_month_v1'), view,
      functionDdl('gridex_ediel_ack_replay.refresh_locked_metering_months_v1'), ...acl,
    ].join('\n'))
    await applyForwardMigration(db, filename)
    const refreshAll=topLevelStatements(readMigration(filename)).filter(sql=>sql.startsWith('SELECT gridex_ediel_ack_replay.refresh_locked_metering_months_v1'))
    expect(refreshAll).toHaveLength(1)
    await db.exec(refreshAll[0])
    for(const role of ['anon','authenticated','service_role']) {
      expect(await scalar(`select has_table_privilege('${role}','gridex_ediel_ack_replay.readable_months_v1','select')`)).toBe(false)
      expect(await scalar(`select has_function_privilege('${role}','gridex_ediel_ack_replay.refresh_locked_metering_months_v1(uuid,uuid)','execute')`)).toBe(false)
    }
    expect(await month(b)).toBe('31')
    await db.exec('begin')
    await rebuild()
    const dayValues=()=>scalar(`select count(*)::int from gridex_metering_day_values_v1('${a}','${point}','${customer}','2027-01-03','2027-01-04')`)
    expect(await dayValues()).toBe(1)
    expect(await month()).toBe('27')
    expect(await analytics()).toBe('27')
    const before=await revision(), other=await revision(b)
    await db.exec('update gridex_ediel_ack_replay.metering_value_permission_links set deadline=clock_timestamp()')
    expect(await forecast()).toBe('7')
    expect(await dayValues()).toBe(0)
    expect(await analytics()).toBe('7')
    expect(await forecast(b)).toBe('31')
    expect(await analytics(b)).toBe('31')
    await refresh()
    expect(await month()).toBe('7')
    expect(await revision()).not.toBe(before)
    expect(await revision(b)).toBe(other)
    const locked=await revision()
    await db.exec('update gridex_ediel_ack_replay.metering_value_permission_links set deadline=null')
    await refresh()
    expect(await revision()).not.toBe(locked)
    expect(await month()).toBe('27')
    await db.exec(`update metering_values set is_current=false where id='${id(11)}';
      update gridex_ediel_ack_replay.metering_value_permission_links set deadline=clock_timestamp()`)
    await rebuild()
    expect(await month()).toBe('0')
    expect(await month(b)).toBe('31')
    expect(await scalar('select count(*)::integer from metering_values')).toBe(4)
    await db.exec(`update metering_values set period_start='2027-02-01' where id='${id(11)}'`)
    expect(await scalar(`select count(*)::int from gridex_missing_metering_points_v1('${a}','2027-01-01')`)).toBe(1)
    await db.exec('rollback')
  } finally { await db.close() }
},30000)
