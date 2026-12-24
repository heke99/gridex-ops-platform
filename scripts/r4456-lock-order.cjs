// r4456: 13.6
// Run with pg on NODE_PATH. Use a disposable local PostgreSQL instance and
// an idle, empty schema template. Only the private clone receives fixtures.
// node scripts/r4456-lock-order.cjs /absolute/socket/dir port template [--before]
const { Client } = require('pg')
const { randomUUID } = require('node:crypto')
const assert = require('node:assert/strict')
const [host,port,template] = process.argv.slice(2)
assert.ok(host?.startsWith('/') && /^\d+$/.test(port) && /^[a-z][a-z0-9_]+$/.test(template))
const database = 'lock_test_' + randomUUID().replaceAll('-','')
const client = name => new Client({ host, port:Number(port), database:name, user:'postgres', ssl:false })
const admin = client('postgres'), a = client(database), b = client(database)
const uuid = () => randomUUID()
const actor = uuid(), runtime = uuid()
const companies = [uuid(), uuid(), uuid()].map(company => ({
  company, customer:uuid(), activation:uuid(), message:uuid(), box:uuid(), site:uuid(),
  point:uuid(), period:uuid(), value:uuid(), contract:uuid(), request:uuid(),
}))
const [own, other] = companies
async function setup() {
  // Synthetic actor, edition and time at the edge of the test DB. No lock
  // function or body being tested is replaced.
  await a.query(`begin;
    set local session_replication_role=replica;
    insert into user_profiles(id,user_status) values ('${actor}','active');
    insert into gridex_ediel_local_wait.runtimes_v1(id,installation_id,database_identity,postmaster_started_at,build_sha256,
      smtp_endpoint,smtp_endpoint_sha256,valid_from,valid_until)
      values ('${runtime}',gen_random_uuid(),'fixture',now(),repeat('a',64),'{}',repeat('b',64),now(),now()+interval '1 minute');
    create or replace function public.gridex_ediel_smode_now_v1() returns timestamptz language sql stable
      as $$ select '2027-04-01T10:00Z'::timestamptz $$;
    create or replace function public.gridex_ediel_smode_version_tested_v1(p_code text,p_at timestamptz)
      returns boolean language sql stable as $$ select p_code='E2SE7A' $$;
    create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid,p_company_id uuid,p_permission text)
      returns boolean language sql as $$ select p_actor_user_id='${actor}' and p_company_id='${own.company}'
      and p_permission in ('ediel.energy_sharing.manage','ediel.send') $$;`)
  for (const t of companies) {
    await a.query(`
      insert into companies(id,name,status,is_active) values('${t.company}','Test','active',true);
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values('${t.company}','${actor}','admin','active',true,now());
      insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,status)
        values('${t.contract}','${t.company}','${t.customer}','${t.site}','${t.point}','signed');
      insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,contract_id,requested_start_date,incoming_supplier_name)
        values('${t.request}','${t.company}','${t.customer}','${t.site}','${t.point}','${t.contract}','2027-01-02','Test');
      insert into ediel_messages(id,company_id,direction,message_family,message_code,status,raw_payload)
        values('${t.message}','${t.company}','outbound','PRODAT','Z03','queued','fixture');
      insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,start_date)
        values('${t.period}','${t.company}','${t.customer}','${t.point}','${t.contract}','2027-01-02');
      insert into gridex_received_sources.normal_switch_confirmations(source_message_id,period_id,company_id,switch_id,
        original_message_id,original_payload_hash,contract_id,protected_contract_hash,source_object,legal_context,market_start_at,
        confirmed_period,confirmed_switch)
        values(gen_random_uuid(),'${t.period}','${t.company}','${t.request}','${t.message}',repeat('a',64),'${t.contract}',
          repeat('b',64),'{}','{}',now(),'{}','{}');
      insert into normalized_metering_values(id,company_id,metering_point_id,period_start,period_end,quantity_kwh,source_type)
        values('${t.value}','${t.company}','${t.point}',now(),now()+interval '1 hour',1,'ediel');
      insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,message_family,message_code)
        values('${t.box}','${t.company}','${t.message}','queued','${t.box}','PRODAT','Z03');
      insert into ediel_energy_sharing_s_activations(id,company_id,environment,dgi_ediel_id,
        dgi_role_verification_ref,legal_authority_decision_ref,process_authority_decision_ref,capability_owner_register_ref,
        individual_test_result_ref,role,purpose,quarter_metering_ref,tested_families,tested_messages,edition,tested_association_code,
        effective_from,recorded_by) values('${t.activation}','${t.company}','test','11111','test','test','test','test','test','DGI',
        'energy_sharing','test',array['PRODAT','APERAK'],array['Z13','Z14','Z15','Z18'],'P27','E2SE7A','2027-04-01','${actor}');
      insert into ediel_energy_sharing_s_requests(company_id,environment,case_id,activation_id,reference,principal,counterpart,customer_id,
        agreement,requested_start,frequency,product,direction,measurement_method,fields,queue_key,status,hold_reason,hold_until,prepared_at,prepared_by)
        select '${t.company}','test',gen_random_uuid(),'${t.activation}',dso,'11111',dso,'${t.customer}',
          'test','202704020000','W','8716867000030','E17','Z04','{}','smode-z13s-'||repeat(substr(dso,1,1),64),
          'held','future_start','2027-04-01',prepared,'${actor}' from (values
          ('33333',now()-interval '1 minute'),('22222',now())) v(dso,prepared);`)
  }
  await a.query('commit')
}

// b must first wait for the resource held by a. While b is waiting, a
// must be able to acquire the next resource without waiting for b.
async function race(name, first, operation, second, outcome) {
  await a.query("begin; set local lock_timeout='400ms'")
  await b.query("begin; set local lock_timeout='8s'")
  let pending
  try {
    await a.query(first)
    pending = b.query(operation).catch(error => ({error}))
    let blocked = false
    for (let i=0; i<150 && !blocked; i++) {
      const row = (await a.query('select pg_backend_pid()=any(pg_blocking_pids($1)) blocked',[b.processID])).rows[0]
      blocked = row.blocked
      if (!blocked) await new Promise(resolve => setTimeout(resolve,10))
    }
    if (!blocked) throw (await pending).error ?? new Error('second session never waited')
    await a.query(second)
    await a.query('rollback')
    const result = await pending
    if (outcome) assert.match(result.error?.message ?? 'no refusal',outcome)
    else if (result.error) throw result.error
    console.log('PASS', name)
  } catch (error) {
    console.error('FAIL',name,error.code,error.message)
    process.exitCode = 1
  } finally {
    await a.query('rollback')
    await pending
    await b.query('rollback')
  }
}
async function run() {
  await admin.connect()
  await admin.query('create database '+database+' template '+template)
  try {
    await Promise.all([a.connect(),b.connect()])
    if (!process.argv.includes('--before')) {
      const sql = require('node:fs').readFileSync('supabase/migrations/20270120576001_ediel_lock_order.sql','utf8')
      await a.query(sql)
    }
    await setup()
    const {company,customer,request,site,point,contract,message,box} = own
    const repeat = id => `select gridex_ediel_smode_repeat_lock_v1('${company}','test','${id}','${customer}')`
    const release = c => `select gridex_ediel_smode_release_holds_v1('${c}','${actor}','test')`
    await assert.rejects(a.query(release(other.company)), {code:'42501'})
    await race('release_holds and V',repeat('22222'),release(company),repeat('33333'))
    const row = (table,id) => `select id from ${table} where company_id='${company}' and id='${id}' for update`
    const messageLock = row('ediel_messages',message), outboxLock = row('ediel_outbox',box)
    await race('switch and contract',row('supplier_switch_requests',request),
      `select gridex_retry_switch_start_v1('${company}','${customer}','${site}','${point}','${contract}','${request}',
        '2027-01-02','2027-01-05','2027-01-04',null)`,row('customer_contracts',contract))
    const billing = `select gridex_billing_source.lock_values_v1('${company}',array['${own.value}'::uuid],'${own.period}')`
    await race('billing locks original before switch',messageLock,billing,row('supplier_switch_requests',request))
    await race('billing locks switch before period',row('supplier_switch_requests',request),billing,row('customer_supply_periods',own.period))
    await race('requeue and message update',messageLock,
      `select ediel_requeue_outbound_new_interchange_v1('${company}','${box}','${actor}','test','NEW','test',null)`,
      outboxLock,/ediel_requeue_status_not_requeueable/)
    await race('local wait and message update',messageLock,
      `select gridex_ediel_local_wait.bind_outbox_v1('${runtime}','${box}',gen_random_uuid(),'${actor}',now(),1)`,
      outboxLock,/contrl|technical|source|no rows|local_wait/)
    assert.equal((await a.query('select count(*) from ediel_energy_sharing_s_requests where status=$1',['held'])).rows[0].count,'6')
  } finally {
    await Promise.all([a.end(),b.end()])
    await admin.query('drop database '+database)
  }
}
run().catch(error => { console.error(error.message); process.exitCode=1 }).finally(() => admin.end())
