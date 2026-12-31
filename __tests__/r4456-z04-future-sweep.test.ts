// r4456: 12.11, SC-037. Current normal-switch activation and sweep in PostgreSQL.
// Contract/receipt authority, membership, unrelated deadline work and the final
// write port are synthetic. No external service, producer or clock admission.
import {PGlite} from '@electric-sql/pglite'
import {afterAll, beforeAll, expect, it} from 'vitest'
import {functionDdl, readMigration, tableDdl} from './helpers/canonicalPgliteSchema'
import {getVerifiedSupplierSwitchActivationReadiness} from '@/lib/operations/supplierSwitchActivation'

const db = new PGlite()
const id = (n:number) => '12110000-0000-4000-8000-' + String(n).padStart(12,'0')

beforeAll(async () => {
  await db.exec(`
    set check_function_bodies=on;
    create schema gridex_received_sources;
    create schema gridex_bilateral_prodat;
    create schema gridex_ediel_source_rules;
    create schema gridex_ediel_inbound_context;
    ${tableDdl('gridex_received_sources.normal_switch_confirmations')}
    ${tableDdl('gridex_received_sources.normal_supply_activations')}
    ${tableDdl('gridex_received_sources.normal_activation_sweep_cursors')}
    create table user_profiles(id uuid, user_status text);
    create table company_memberships(company_id uuid, user_id uuid, status text, is_active boolean, accepted_at timestamptz);
    create table ediel_messages(id uuid,company_id uuid,direction text,environment text,raw_payload text,immutable_payload_hash text,immutable_rendered_at timestamptz);
    create table gridex_received_sources.supply_source_transitions(company_id uuid,source_message_id uuid,payload_hash text,qualified_switch_ids uuid[]);
    create table customer_contracts(id uuid,customer_id uuid,company_id uuid,metering_point_id uuid,status text);
    create table supplier_switch_requests(id uuid,company_id uuid,inbound_z04_message_id uuid,outbound_z03_message_id uuid,
      status text,lifecycle_blocked boolean,customer_id uuid,metering_point_id uuid,contract_id uuid,customer_contract_id uuid,site_id uuid,customer_site_id uuid);
    create table customer_supply_periods(id uuid,company_id uuid,status text,source_message_id uuid,source_switch_request_id uuid,customer_id uuid,
      metering_point_id uuid,contract_id uuid,customer_contract_id uuid,start_date date,market_start_at timestamptz,market_end_at timestamptz,metadata jsonb,market_state_version bigint);
    create table tenant_ediel_profiles(id uuid,company_id uuid,environment text,market text,is_enabled boolean,valid_from timestamptz,valid_to timestamptz);
    create table tenant_actor_roles(id uuid,company_id uuid,environment text,role_code text,actor_id uuid,valid_from timestamptz,valid_to timestamptz);
    create table tenant_actor_identifiers(id uuid,company_id uuid,environment text,identifier_type text,identifier_value text,actor_id uuid,valid_from timestamptz,valid_to timestamptz);
    create function gridex_actor_has_company_permission(uuid,uuid,text) returns boolean language sql as
      $$select $3='metering.write' and exists(select from public.company_memberships where user_id=$1 and company_id=$2)$$;
    create function gridex_bilateral_prodat.lock_supply_v1() returns void language sql as $$select$$;
    create function gridex_bilateral_prodat.recorded_supply_current_v1(uuid,uuid) returns boolean language sql as $$select true$$;
    create function ediel_require_contract_records_available_v1(uuid,uuid) returns void language sql as $$select$$;
    create function ediel_require_source_bytes_available_v1(uuid,uuid) returns void language sql as $$select$$;
    create function gridex_ediel_inbound_context.require_v1(uuid,uuid) returns void language sql as $$select$$;
    create function gridex_ediel_source_rules.require_v1(uuid,uuid) returns void language sql as $$select$$;
    create function gridex_received_sources.sent_source_is_current_v1(public.ediel_messages) returns boolean language sql as $$select true$$;
    create function gridex_received_sources.production_contract_hash_v1(public.customer_contracts) returns text language sql as $$select md5($1::text)$$;
    create function gridex_received_sources.advance_supply_before_normal_switch_v1(uuid,uuid,int) returns jsonb language sql as $$select '{"updated":0}'::jsonb$$;
    create function gridex_received_sources.activate_supply_before_source_guard_v1(uuid,uuid,uuid,date,uuid,text)
    returns table(supply_period_id uuid,supplier_switch_request_id uuid,contract_id uuid) language sql as $$
      update public.customer_supply_periods p set status='active'
      where p.company_id=$1 and p.source_switch_request_id=$2 and p.source_message_id=$3 and p.start_date=$4
      returning p.id,p.source_switch_request_id,p.contract_id
    $$;
    ${functionDdl('public.activate_customer_supply_v1', readMigration('20270120679503_ediel_company_readiness_repairs.sql'))}
    ${functionDdl('public.ediel_advance_supply_deadlines_v1')}
  `)
},60_000)
afterAll(async () => { await db.close() })

// Use PostgreSQL's one transaction instant, so that a future of even one
// microsecond cannot become due during the assertions. No clock changes.
for (const reason of ['Z22', 'Z23']) it(reason + ' respects the exact start, company, cancellation, expired role and replay', async () => {
  await db.exec('begin')
  try {
    for (const n of [1,2,3]) {
      const company=id(n), actor=id(10+n), start=n===1?"now()+interval '1 microsecond'":'now()'
      await db.exec(`
        insert into user_profiles values ('${actor}','active');
        insert into company_memberships values ('${company}','${actor}','active',true,now());
        insert into tenant_ediel_profiles values(gen_random_uuid(),'${company}','test','electricity',true,now(),null);
        insert into tenant_actor_roles values(gen_random_uuid(),'${company}','test','electricity_supplier','${actor}',now()-interval '1 day',${n===3?'now()':'null'});
        insert into tenant_actor_identifiers values(gen_random_uuid(),'${company}','test','EdielId','10000','${actor}',now(),null);
        insert into ediel_messages values
          ('${id(20+n)}','${company}','inbound','test','Z04-${reason}',null,null),
          ('${id(30+n)}','${company}','outbound','test','Z03-${reason}',encode(sha256(convert_to('Z03-${reason}','UTF8')),'hex'),now());
        insert into customer_contracts values('${id(40+n)}','${id(50+n)}','${company}','${id(60+n)}','signed');
        insert into supplier_switch_requests values('${id(70+n)}','${company}','${id(20+n)}','${id(30+n)}','accepted',false,
          '${id(50+n)}','${id(60+n)}','${id(40+n)}','${id(40+n)}','${id(90+n)}','${id(90+n)}');
        insert into customer_supply_periods values('${id(80+n)}','${company}','confirmed_by_grid_owner','${id(20+n)}','${id(70+n)}',
          '${id(50+n)}','${id(60+n)}','${id(40+n)}','${id(40+n)}',current_date,${start},null,'{}',1);
        insert into gridex_received_sources.supply_source_transitions values('${company}','${id(20+n)}',
          encode(sha256(convert_to('Z04-${reason}','UTF8')),'hex'),array['${id(70+n)}'::uuid]);
        insert into gridex_received_sources.normal_switch_confirmations
        select p.source_message_id,p.id,p.company_id,s.id,s.outbound_z03_message_id,m.immutable_payload_hash,c.id,
          gridex_received_sources.production_contract_hash_v1(c),jsonb_build_object('reason','${reason}'),
          jsonb_build_object('legalActorId','${actor}','legalEdielId','10000'),p.market_start_at,to_jsonb(p),to_jsonb(s),now()
        from customer_supply_periods p join supplier_switch_requests s on s.id=p.source_switch_request_id
        join customer_contracts c on c.id=p.contract_id join ediel_messages m on m.id=s.outbound_z03_message_id where p.company_id='${company}';
      `)
    }
    const sweep = async (n:number, actor=n) => (await db.query<{n:number}>(
      "select (ediel_advance_supply_deadlines_v1($1,$2)->>'normalActivated')::int n",[id(n),id(10+actor)])).rows[0].n
    const activate = (n:number) => db.query('select * from activate_customer_supply_v1($1,$2,$3,null,$4)',[id(n),id(70+n),id(20+n),id(10+n)])
    for (const [n, reason] of [[1,'not_due'],[3,'current_legal_actor_required']] as const) {
      expect(await sweep(n)).toBe(0)
      await db.exec('savepoint control')
      await expect(activate(n)).rejects.toThrow('normal_supply_activation_'+reason)
      await db.exec('rollback to control')
    }
    expect(await sweep(2,1)).toBe(0)
    await db.exec(`savepoint cancelled; update supplier_switch_requests set status='cancelled_before_start' where company_id='${id(2)}'`)
    expect(await sweep(2)).toBe(0)
    await expect(activate(2)).rejects.toThrow('normal_supply_activation_current_confirmation_changed')
    await db.exec('rollback to cancelled')
    // Ett eget id för en annan aktör i bolaget stoppar inte starten. Två id på den juridiska aktören gör det.
    await db.exec(`savepoint tva_id; insert into tenant_actor_identifiers values(gen_random_uuid(),'${id(2)}','test','EdielId','20000','${id(12)}',now(),null)`)
    await expect(activate(2)).rejects.toThrow('normal_supply_activation_current_legal_actor_required')
    await db.exec(`rollback to tva_id; insert into tenant_actor_identifiers values(gen_random_uuid(),'${id(2)}','test','EdielId','20000','${id(99)}',now(),null)`)
    expect(await sweep(2)).toBe(1)
    expect(await sweep(2)).toBe(0)
    expect((await activate(2)).rows).toMatchObject([{supply_period_id:id(82),supplier_switch_request_id:id(72)}])
    expect((await db.query('select company_id,period_id,source_message_id from gridex_received_sources.normal_supply_activations')).rows)
      .toEqual([{company_id:id(2),period_id:id(82),source_message_id:id(22)}])
    expect((await db.query('select id from customer_supply_periods where status=\'active\'')).rows).toEqual([{id:id(82)}])
  } finally { await db.exec('rollback') }
})

it.each(['2027-01-15','2027-03-28','2027-07-15','2027-10-31'])('verified market start on %s', day => {
  const request = {status:'accepted' as const,inbound_z04_message_id:id(22),confirmed_start_date:day,requested_start_date:day}
  const instant = Date.parse(day+'T00:00:00+01:00')
  const proof = new Date(instant).toISOString().replace('000Z','000000Z')
  const check = (instantMs:number) => getVerifiedSupplierSwitchActivationReadiness(request,proof,new Date(instantMs)).ready
  expect(check(instant-1)).toBe(false)
  expect(check(instant)).toBe(true)
  expect(check(instant+1)).toBe(true)
})
