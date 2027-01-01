import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { APPROVER, CLIENT_A, CLIENT_B, PLATFORM_ADMIN, createNewBusinessDatabase, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'

const size = process.env.GRIDEX_SEND_REVIEW_350 === '1' ? 350 : 12
const decision = uid(9501), plan = uid(9502)
const migration = '20270120680645_grid_owner_send_review'

// Samma publicering används före och efter ändringen. Riktiga uppslag görs för
// nätägare, väg, registerkälla och mottagarcertifikat. All data är påhittad.
async function register(db: PGlite) {
  await seed(db, `
    create temp table owners as select n,gen_random_uuid() actor,(34000+n)::text eid,'Nät '||n as name,
      'nat'||n||'@prov.example.invalid' address,repeat('b',64) sha from generate_series(1,${size}) n;
    insert into public.platform_market_actors(id,name,status,match_status,country_code,visible_to_tenants)
      select actor,name,'active','verified','SE',true from owners;
    insert into public.platform_actor_roles(actor_id,actor_role,is_active) select actor,'grid_owner',true from owners;
    insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
      select actor,'EdielId',eid,true from owners;
    insert into public.grid_owners(name,owner_code,ediel_id,platform_market_actor_id,communication_email,actor_registry_status,
      verified_for_customer_flow,supplier_switch_ready,prodat_ready_for_customer_flow,utilts_ready_for_metering_flow)
      select name,eid,eid,actor,address,'verified',true,true,true,true from owners;
    insert into public.platform_actor_routes(actor_id,environment,message_family,status,is_verified,auto_send_allowed,
      communication_type,communication_address,party_id,interchange_party_id,registry_market,metadata)
      select actor,'production',family,'active',true,false,'smtp',address,eid,eid,'EL','{"subaddress_status":"not_required_confirmed"}'
        from owners cross join unnest(array['PRODAT','UTILTS']) family;
    insert into public.platform_actor_certificates(actor_id,ediel_id,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
      select actor,eid,'valid',lpad(to_hex(n),64,'0'),now()-interval '2 days',now()+interval '1 month','syntetiskt prov' from owners;
    insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
      values (repeat('b',64),repeat('c',64),'prov','companies_xml','${APPROVER}',gen_random_uuid(),gen_random_uuid(),'{}');
    insert into gridex_registry_import.xml_file_decisions(id,preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at)
      values ('${decision}',gen_random_uuid(),'${APPROVER}',repeat('b',64),repeat('c',64),repeat('d',64),now()-interval '1 hour');
    insert into gridex_registry_import.market_current(actor_id,market,source_sha256)
      select actor,'EL',sha from owners;
    insert into gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record)
      select actor,'EL',sha,encode(sha256(convert_to(data::text,'UTF8')),'hex'),data from (
        select actor,sha,jsonb_build_object('countryCode','SE','edielId',eid,'roles',array['grid_owner'],'name',name) data from owners
      ) src;
    insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
      select r.id,r.actor_id,'EL',m.source_sha256,m.record_sha256,gridex_registry_import.route_tuple_v1(r)
      from public.platform_actor_routes r join gridex_registry_import.market_records m using(actor_id);
    insert into gridex_registry_import.route_market_current(route_id,source_sha256)
      select route_id,source_sha256 from gridex_registry_import.route_market_sources;
    insert into gridex_registry_import.publication_plans(id,decision_id,publication,publication_sha256)
      select '${plan}','${decision}',p,encode(sha256(convert_to(p::text,'UTF8')),'hex') from (select jsonb_build_object('version',1,
        'entries',(select jsonb_agg(jsonb_build_object('edielId',eid,'role','grid_owner','status','candidate','reasons','[]'::jsonb) order by eid) from owners),
        'routes',(select jsonb_agg(jsonb_build_object('edielId',eid,'family',r.message_family,'status','candidate','reason',null,
          'routeSha256',gridex_certificate_trust.ca_route_digest_v1(eid,r)) order by eid,r.message_family)
          from public.platform_actor_routes r join owners on actor=r.actor_id)) p) x;
    insert into gridex_registry_import.electricity_sources(plan_id,file_time,installed_by)
      values ('${plan}',now()-interval '1 hour','${APPROVER}');`)
  await db.exec('analyze')
}

// En äldre lokal rad med en enda överensstämmande nyckel ska fortfarande stoppa
// kopplingen för det egna bolaget. Övriga bolag får inte ärva spärren.
async function checkLocalHolds(db: PGlite) {
  const binding = async () => (await db.query<{ own: boolean; other: boolean }>(`
    select gridex_ediel_readiness.verified_grid_owner_binding_v1($1,r.id,g.id) as own,
           gridex_ediel_readiness.verified_grid_owner_binding_v1($2,r.id,g.id) as other
    from public.platform_actor_routes r join public.grid_owners g on g.platform_market_actor_id=r.actor_id
    where r.party_id='34001' and r.message_family='PRODAT' and g.company_id is null`, [CLIENT_A, CLIENT_B])).rows
  await db.exec('begin')
  try {
    await seed(db, `
      update public.platform_market_actors set org_number='9999990001' where id=(select actor from owners where n=1);
      with changed as (
        update gridex_registry_import.market_records set record=record||'{"orgNumber":"9999990001"}'::jsonb,
          record_sha256=encode(sha256(convert_to((record||'{"orgNumber":"9999990001"}'::jsonb)::text,'UTF8')),'hex')
        where actor_id=(select actor from owners where n=1) returning actor_id, record_sha256)
      update gridex_registry_import.route_market_sources z set record_sha256=c.record_sha256 from changed c where c.actor_id=z.actor_id;`)
    expect(await binding()).toEqual([{ own: true, other: true }])
    for (const match of [
      'platform_market_actor_id=(select actor from owners where n=1)', "ediel_id=' 34001 '", "name='Nät 1 AB'",
      "org_number='999999-0001'", "organization_number='999999 0001'",
    ]) {
      await db.exec('savepoint lokal')
      await seed(db, `
        insert into public.grid_owners(company_id,name,owner_code,manual_review_required)
          values ('${CLIENT_A}','Annan','lokal',true);
        update public.grid_owners set ${match} where owner_code='lokal';`)
      expect(await binding(), match).toEqual([{ own: false, other: true }])
      await db.exec('rollback to savepoint lokal; release savepoint lokal')
    }
  } finally { await db.exec('rollback') }
}

type Review = { planId: string; items: { family: string; state: string; reason: string | null }[] }

// Läs även efter nästa schemafångst med den ursprungliga funktionen i en transaktion som rullas tillbaka.
const original = topLevelStatements(readFileSync('supabase/migrations/20270120680241_grid_owner_send_approval.sql', 'utf8'))
  .find(s => s.startsWith('CREATE FUNCTION public.ediel_grid_owner_send_review_v1('))!

async function timed(db: PGlite, old = false, actor = APPROVER) {
  await db.exec('begin')
  try {
    if (old) await db.exec(original.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
    await db.exec('set local role service_role')
    const start = performance.now(), cpuStart = process.cpuUsage()
    const { rows } = await db.query<{ value: Review }>('select public.ediel_grid_owner_send_review_v1($1) value', [actor])
    const cpu = process.cpuUsage(cpuStart)
    return { value: rows[0].value, elapsed: Math.round(performance.now() - start), cpu: Math.round((cpu.user + cpu.system) / 1000) }
  } finally { await db.exec('rollback') }
}

it(`${size} nätägare ger samma svar utan låset som stoppar andra granskare`, async () => {
  const db = await createNewBusinessDatabase()
  try {
    await applyPendingMigrations(db, '20270120680645')
    await register(db)
    const before = await timed(db, true)
    expect(before.value.planId).toBe(plan)
    expect(before.value.items).toHaveLength(2 * size)
    expect(before.value.items.filter(i => i.family === 'PRODAT' && i.reason === 'certificate_missing')).toHaveLength(size)
    expect(before.value.items.filter(i => i.family === 'UTILTS' && i.reason === 'issuer_lists_missing')).toHaveLength(size)
    await checkLocalHolds(db)
    await applyForwardMigration(db, migration)
    const after = await timed(db)
    console.info(`${size} nätägare, före ${before.elapsed} ms (CPU ${before.cpu} ms), efter ${after.elapsed} ms (CPU ${after.cpu} ms)`)
    expect(after.value).toEqual(before.value)
    await checkLocalHolds(db)
    await expect(timed(db, false, PLATFORM_ADMIN)).rejects.toMatchObject({ code: '42501' })
    await expect(db.query('select public.ediel_grid_owner_send_review_v1($1)', [APPROVER])).rejects.toMatchObject({ code: '42501' })
    await db.exec(`update auth.users set banned_until=now()+interval '1 hour' where id='${APPROVER}'`)
    await expect(timed(db)).rejects.toMatchObject({ code: '42501' })
    await db.exec(`update auth.users set banned_until=null where id='${APPROVER}'`)

    // PGlite har en enda anslutning. Stoppa därför både det gamla låsanropet
    // och varje försök till UPDATE, även om en deltransaktion skulle ångras.
    const { rows } = await db.query<{ prosrc: string }>(
      "select prosrc from pg_proc where oid='public.ediel_grid_owner_send_review_v1(uuid)'::regprocedure")
    expect(rows[0].prosrc).not.toMatch(/\bLOCK\s+(?:TABLE\s+)?(?:ONLY\s+)?[\w.]+\s+IN\b/i)
    await db.exec(`
      create or replace function gridex_certificate_trust.lock_ca_root_v1(p_actor uuid) returns void language plpgsql
        as $$ begin raise exception 'prov_stoppa_beslutslas'; end $$;
      create function public.prov_stoppa_vagandring() returns trigger language plpgsql
        as $$ begin raise exception 'prov_stoppa_vagandring'; end $$;
      create trigger prov_stoppa_vagandring before update on public.platform_actor_routes
        for each statement execute function public.prov_stoppa_vagandring();`)
    await expect(timed(db, true)).rejects.toThrow('prov_stoppa_beslutslas')
    expect((await timed(db)).value).toEqual(before.value)
  } finally { await db.close() }
}, 600_000)
