// Rättningarna 20270120679550–554 mot hela databasschemat: pausade bolag, kontrollens larm, avstängda
// funktioner, avsändare per miljö, valda jobb och skydd mot nya hinder medan en fil tas bort.
// Alla namn, id och adresser är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { orgNumber, seedCaptureCatalogs } from './helpers/captureCatalogs'
import { applyForwardMigration } from './helpers/forwardMigration'
import { seed, uid } from './helpers/newBusinessGateDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

const ADMIN = uid(1), OWNER = uid(2), PURGE = '7e5e0000-0000-4000-8000-00000000d0a1'
const migrations = [
  '20270120679550_tenant_lifecycle_reactivation', '20270120679551_reconciliation_findings_scope',
  '20270120679552_company_capability_and_actor_profile', '20270120679553_selected_background_jobs',
  '20270120679554_customer_file_deletion_hold',
]
let db: PGlite
let next = 100
const id = () => uid(next++)
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0]

async function company(status: string) {
  const company = id()
  await seed(db, `insert into companies(id,name,legal_name,org_number,status,lifecycle_status,is_active,external_tenant_reference,primary_contact_email)
    values ('${company}','Bolag ${next}','Bolag ${next}','${orgNumber(next)}','${status}','${status === 'paused' ? 'suspended' : status}',${status === 'active'},'tenant_${String(next).padStart(36, '0')}','info@bolag.test')`)
  return company
}
const transition = async (company: string, target: string) => (await one<{ r: Record<string, unknown> }>(
  `select canonical_transition_tenant_lifecycle($1,$2,null,'Prov av statusbyte',$3,gen_random_uuid()::text) r`, [company, target, ADMIN])).r

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  for (const name of migrations) await applyForwardMigration(db, name)
  await seed(db, `
    insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values ('${ADMIN}','admin@person.test',now(),'{}'),('${OWNER}','agare@person.test',now(),'{}'),('${PURGE}','system@person.test',null,'{"system_account":true}') on conflict (id) do nothing;
    insert into user_profiles(id,email,full_name,user_status) values ('${ADMIN}','admin@person.test','Admin','active'),('${OWNER}','agare@person.test','Ägare','active');
    insert into admin_users(user_id,role,is_active) values ('${ADMIN}','super_admin',true)`)
  await seedCaptureCatalogs(db)
}, 300_000)
afterAll(async () => { await db?.close() })

describe('PROD-111: pausat bolag kan återaktiveras', () => {
  // Avtals- och Ediel-kontrollerna har egna prov. Här svarar de som i drift: klart bara när bolaget är aktivt.
  beforeAll(() => db.exec(`
    create or replace function public.gridex_contract_platform_readiness_internal_v1(p_company_id uuid) returns jsonb language sql stable as
      $$ select jsonb_build_object('website',jsonb_build_object('can_display',c.status='active'),'applications',jsonb_build_object('can_accept',c.status='active'),
        'legal_profile',jsonb_build_object('status','ready'),'documents',jsonb_build_object('status','ready'),'customer_operations',jsonb_build_object('status','ready')) from public.companies c where c.id=p_company_id $$;
    create or replace function public.gridex_company_go_live_readiness(p_company_id uuid) returns jsonb language sql stable as $$ select '{"status":"ready"}'::jsonb $$;`))

  async function running() {
    const c = await company('active'), assignment = id(), hook = id(), job = id(), client = id(), receipt = id()
    await seed(db, `
      insert into company_memberships(company_id,user_id,role,role_key,membership_role,status,is_active) values ('${c}','${OWNER}','owner','owner','owner','active',true);
      insert into tenant_website_installation_receipts(id,company_id,api_client_id,idempotency_key,state,receipt_sha256,completed_at) values ('${receipt}','${c}','${client}','${receipt}','completed','${'a'.repeat(64)}',now());
      insert into integration_api_clients(id,metadata,company_id,name,status,key_prefix,secret_hash,launch_ready,profile_key,scopes) values ('${client}','{"go_live_flow":"canonical_tenant_website_v2","provisioning_receipt_id":"${receipt}"}','${c}','Webb','active','p${next}','h${next}',true,'tenant_website',
        array['integration_context.read','website_contracts.read','website_contracts.diagnostics','website_energy_area.resolve','website_quotes.write','website_quotes.validate','website_applications.write','website_legal.read']);
      insert into tenant_contract_assignments(id,company_id,contract_product_version_id) values ('${assignment}','${c}','${id()}');
      insert into tenant_contract_channels(assignment_id,channel,status) values ('${assignment}','website','active');
      insert into webhook_subscriptions(id,company_id,name,endpoint_url,status) values ('${hook}','${c}','Krok','https://krok.test/x','active');
      insert into customer_operation_jobs(id,company_id,customer_id,job_type,status,idempotency_key) values ('${job}','${c}','${id()}','x','queued','${job}');
      insert into company_onboarding_lifecycle(company_id,status,current_step,blocking_reasons,last_error_code) values ('${c}','in_progress','created','["x"]','fel')`)
    const state = () => one(`select c.status,
      (select status from integration_api_clients where company_id=c.id) client, (select status from webhook_subscriptions where company_id=c.id) hook,
      (select ch.status from tenant_contract_channels ch where ch.assignment_id=$2) channel, (select ch.valid_to is not null from tenant_contract_channels ch where ch.assignment_id=$2) channel_ended,
      (select status from customer_operation_jobs where company_id=c.id) job, (select status from company_onboarding_lifecycle where company_id=c.id) onboarding
      from companies c where c.id=$1`, [c, assignment])
    return { c, state }
  }

  it('paus och sedan aktivt ger tillbaka nyckel, webhook, kanal och jobb', async () => {
    const { c, state } = await running()
    expect(await transition(c, 'paused')).toMatchObject({ changed: true })
    expect(await state()).toMatchObject({ status: 'paused', client: 'paused', hook: 'paused', channel: 'paused', job: 'blocked', onboarding: 'blocked' })
    expect(await transition(c, 'active')).toMatchObject({ changed: true })
    expect(await state()).toMatchObject({ status: 'active', client: 'active', hook: 'active', channel: 'active', job: 'queued', onboarding: 'activated' })
    expect(await one('select blocking_reasons,last_error_code from company_onboarding_lifecycle where company_id=$1', [c])).toEqual({ blocking_reasons: [], last_error_code: null })
  })

  it('ett verkligt saknat krav stoppar fortfarande och allt förblir pausat', async () => {
    const { c, state } = await running()
    await transition(c, 'paused')
    await seed(db, `update company_memberships set status='suspended',is_active=false where company_id='${c}'`)
    const result = await transition(c, 'active')
    expect(result).toMatchObject({ changed: false, code: 'tenant_not_operationally_ready' })
    expect((result.blocking_reasons as { code: string }[]).map(({ code }) => code)).toEqual(['tenant_missing_admin'])
    expect(await state()).toMatchObject({ status: 'paused', client: 'paused', hook: 'paused', channel: 'paused', job: 'blocked', onboarding: 'blocked' })
  })

  it('ett bolag under uppstart prövas som förut innan det blir aktivt', async () => {
    const { c, state } = await running()
    await seed(db, `update companies set status='onboarding',lifecycle_status='onboarding',is_active=false where id='${c}'`)
    expect(await transition(c, 'active')).toMatchObject({ changed: false, code: 'tenant_not_operationally_ready' })
    expect(await state()).toMatchObject({ status: 'onboarding', onboarding: 'in_progress' })
  })

  it('PROD-201: stängning efter paus avslutar även det pausade', async () => {
    const { c, state } = await running()
    await transition(c, 'paused')
    expect(await transition(c, 'closed')).toMatchObject({ changed: true })
    expect(await state()).toEqual({ status: 'closed', client: 'revoked', hook: 'disabled', channel: 'ended', channel_ended: true, job: 'cancelled', onboarding: 'blocked' })
  })

  it('PROD-201: en krok som bolaget själv pausat ändras inte', async () => {
    const { c, state } = await running()
    await seed(db, `update webhook_subscriptions set status='paused' where company_id='${c}'`)
    await transition(c, 'closed')
    expect(await state()).toMatchObject({ status: 'closed', hook: 'paused' })
  })
})

describe('kontrollernas larm', () => {
  const findings = async (c: string) => Object.fromEntries((await db.query<{ finding_key: string; status: string }>(
    `select finding_key,status from platform_reconciliation_findings where company_id=$1`, [c])).rows.map(row => [row.finding_key, row.status]))
  const site = (c: string, area: string | null, site = id()) => seed(db, `insert into customer_sites(id,company_id,customer_id,site_name,status,grid_owner_id,grid_area_code,price_area_code,resolution_status)
    values ('${site}','${c}','${id()}','Plats','active','${id()}','ABC',${area ? `'${area}'` : 'null'},'resolved')`).then(() => site)

  it('PROD-262 och PROD-05: saknat elområde larmar, främmande larm ligger kvar, egna löses', async () => {
    const c = await company('active')
    const missing = await site(c, null), fine = await site(c, 'SE3')
    await seed(db, `insert into platform_reconciliation_findings(company_id,finding_key,category,severity,entity_type,status,title) values
      ('${c}','provisioning-dead-letter','provisioning','critical','company','open','x'),('${c}','site-network:${fine}','network_owner','critical','customer_site','open','x')`)
    await db.query('select * from gridex_run_end_to_end_reconciliation($1)', [c])
    expect(await findings(c)).toEqual({ [`site-network:${missing}`]: 'open', [`site-network:${fine}`]: 'resolved', 'provisioning-dead-letter': 'open' })
  })

  it('PROD-01, PROD-31 och PROD-40: bara verkliga fel larmar', async () => {
    const quiet = await company('onboarding'), loud = await company('onboarding')
    const old = `'2026-01-01T00:00:00Z'::timestamptz`
    await seed(db, `
      insert into canonical_provisioning_requests(idempotency_key,company_id,request_payload,created_at) values ('start-${quiet}','${quiet}','{}',${old}),('start-${loud}','${loud}','{}',${old});
      insert into company_provisioning_jobs(company_id,job_key,idempotency_key,created_at,updated_at) values ('${quiet}','legal_profile','start-${quiet}',${old},${old}),('${loud}','ediel_readiness_revalidate','start-${loud}',${old},${old});
      insert into company_memberships(company_id,user_id,role,role_key,membership_role,status,is_active) values ('${quiet}','${PURGE}','viewer','viewer','viewer','active',true),('${loud}','${OWNER}','viewer','viewer','viewer','active',true);
      insert into event_outbox(company_id,domain_event_id,destination_type,status) values ('${loud}','${id()}','webhook','dead_letter')`)
    for (const c of [quiet, loud]) await db.query('select canonical_run_architecture_reconciliation($1)', [c])
    const open = async (c: string) => Object.entries(await findings(c)).filter(([key, status]) => status === 'open' && !key.startsWith('check-error')).map(([key]) => key).sort()
    expect(await open(quiet)).toEqual([])
    expect(await open(loud)).toEqual(['active-membership-missing-role', 'event-outbox-dead-letter', 'stuck-provisioning'])
  })

  it('PROD-40: interna händelser läggs inte i webhookkön men bolagets statusbyte gör det', async () => {
    const c = await company('active')
    for (const [type, topic] of [['TENANT_PROVISIONING_STARTED', 'tenant.provisioning.started'], ['TENANT_LIFECYCLE_CHANGED', 'tenant.lifecycle.changed']]) {
      const event = id()
      await db.query(`insert into canonical_domain_events(id,company_id,event_type,aggregate_type,aggregate_id,aggregate_version,idempotency_key,payload) values ($1::uuid,$2::uuid,$3,'company',$2::uuid,1,($1::uuid)::text,'{}')`, [event, c, type])
      await db.query(`insert into canonical_event_outbox(company_id,domain_event_id,topic,idempotency_key,payload) values ($1,$2::uuid,$3,($2::uuid)::text,'{}')`, [c, event, topic])
    }
    expect((await db.query(`select e.event_type from event_outbox o join domain_events e on e.id=o.domain_event_id where o.company_id=$1`, [c])).rows).toEqual([{ event_type: 'tenant.lifecycle.changed' }])
    expect(await one(`select count(*)::int n from domain_events where company_id=$1`, [c])).toEqual({ n: 2 })
    expect(await one(`select count(*)::int n from canonical_event_outbox where company_id=$1 and status='processed'`, [c])).toEqual({ n: 2 })
  })

  it('PROD-151: en saknad tabell redovisas som fel', async () => {
    const check = () => one(`select status from gridex_ops_health_checks_v2() where check_key='workflow:missing_atomic_commit_marker'`)
    expect(await check()).toEqual({ status: 'ok' })
    await db.exec('alter table customer_application_provisioning_steps rename to tillfalligt_borta')
    try { expect(await check()).toEqual({ status: 'blocking' }) } finally { await db.exec('alter table tillfalligt_borta rename to customer_application_provisioning_steps') }
  })
})

describe('PROD-103 och PROD-102: bolagets funktioner', () => {
  const decision = (c: string, operation: string) => one(`select allowed,reason_code from canonical_tenant_operation_decision($1,$2)`, [c, operation])
  it('uttryckligt avstängd vinner, ännu inte inställd går via webbplatsens nyckel', async () => {
    const c = await company('active')
    await seed(db, `insert into integration_api_clients(company_id,name,status,key_prefix,secret_hash,profile_key) values ('${c}','Webb','active','q${next}','h','tenant_website');
      insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values ('${c}','email_outbound',false,'disabled'),('${c}','webhooks',false,'not_configured')`)
    expect(await decision(c, 'email.send')).toEqual({ allowed: false, reason_code: 'capability_not_ready' })
    expect(await decision(c, 'webhook.deliver')).toEqual({ allowed: true, reason_code: 'allowed_by_tenant_api_bundle' })
  })
  it('förbereda produktion kräver aktivt bolag', async () => {
    expect(await decision(await company('onboarding'), 'production.prepare')).toMatchObject({ allowed: false })
    expect(await decision(await company('active'), 'production.prepare')).toMatchObject({ allowed: true })
    expect(await decision(await company('onboarding'), 'production.pause')).toMatchObject({ allowed: true })
  })
})

describe('PROD-114 och PROD-115: aktörsprofil', () => {
  const save = (c: string, command: Record<string, unknown>) => db.query('select canonical_save_ediel_actor_profile($1::jsonb)', [JSON.stringify({ company_id: c, actor_user_id: ADMIN, idempotency_key: id(), actor_role: 'supplier', ...command })])
  const mail = async (c: string) => Object.fromEntries((await db.query<{ environment: string; f: string; r: string }>(`select environment,smtp_from_email f,smtp_reply_to_email r from ediel_actor_settings where company_id=$1 and is_active`, [c])).rows.map(row => [row.environment, [row.f, row.r]]))
  it('avsändare sparas bara i vald miljö och svarsadressen ligger kvar', async () => {
    const c = await company('active')
    await save(c, { production_ediel_id: '11111', smtp_from_email: 'prod@bolag.test', production_smtp_reply_to_email: 'svar@bolag.test' })
    await save(c, { test_ediel_id: '22222', smtp_from_email: 'test@bolag.test' })
    expect(await mail(c)).toEqual({ production: ['prod@bolag.test', 'svar@bolag.test'], test: ['test@bolag.test', 'test@bolag.test'] })
    await save(c, { production_mailbox: 'inkorg' })
    expect(await mail(c)).toEqual({ production: ['prod@bolag.test', 'svar@bolag.test'], test: ['test@bolag.test', 'test@bolag.test'] })
  })
  it('esco sparas som energitjänsteföretag, okänd roll nekas', async () => {
    const c = await company('active')
    await save(c, { actor_role: 'esco', test_ediel_id: '33333' })
    expect(await one(`select actor_role from ediel_actor_settings where company_id=$1`, [c])).toEqual({ actor_role: 'energy_service_company' })
    await expect(save(c, { actor_role: 'other', test_ediel_id: '33333' })).rejects.toThrow('unsupported_actor_role')
  })
})

describe('valda jobb', () => {
  it('PROD-55: ett jobb som gett upp köas om med logg, bara av plattformens administratör', async () => {
    const c = await company('onboarding'), job = id()
    await seed(db, `insert into company_provisioning_jobs(id,company_id,job_key,idempotency_key,status,attempt_count,dead_letter_at) values ('${job}','${c}','ediel_readiness_revalidate','k','dead_letter',5,now())`)
    const requeue = (actor: string, inCompany = c) => one<{ r: unknown }>(`select gridex_requeue_company_provisioning_job_v1($1,$2,$3,'Felet är rättat') r`, [inCompany, job, actor])
    await expect(requeue(OWNER)).rejects.toThrow('actor_not_authorized')
    await expect(requeue(ADMIN, await company('active'))).rejects.toThrow('provisioning_job_not_found')
    expect((await requeue(ADMIN)).r).toEqual({ changed: true, status: 'pending' })
    expect((await requeue(ADMIN)).r).toEqual({ changed: false, status: 'pending' })
    expect(await one(`select count(*)::int n from audit_logs where entity_id=$1 and action='company_provisioning.job_requeued'`, [job])).toEqual({ n: 1 })
    expect((await db.query<{ id: string }>(`select id from canonical_claim_company_provisioning_jobs('w',20,300)`)).rows.map(row => row.id)).toContain(job)
  })
  it('PROD-29: det valda jobbet tas, inte det som står först, och bara i rätt bolag', async () => {
    const c = await company('active'), first = id(), chosen = id()
    await seed(db, `insert into customer_operation_jobs(id,company_id,customer_id,job_type,status,priority,idempotency_key) values ('${first}','${c}','${id()}','x','queued',1,'${first}'),('${chosen}','${c}','${id()}','x','queued',200,'${chosen}')`)
    const claim = async (inCompany: string) => (await db.query<{ id: string }>(`select id from gridex_claim_customer_operation_job_v1('w',$1,$2)`, [inCompany, chosen])).rows.map(row => row.id)
    expect(await claim(await company('active'))).toEqual([])
    expect(await claim(c)).toEqual([chosen])
    expect(await claim(c)).toEqual([])
    expect(await one('select status from customer_operation_jobs where id=$1', [first])).toEqual({ status: 'queued' })
  })
})

describe('PROD-107: nytt hinder medan en fil tas bort', () => {
  let c: string, customer: string, queue: string
  beforeEach(async () => {
    c = await company('active'); customer = id(); queue = id()
    await seed(db, `insert into customers(id,company_id,full_name) values ('${customer}','${c}','Påhittad');
      insert into customer_data_purge_storage_queue(id,company_id,customer_id,run_id,source_table,source_id,bucket,storage_path,path_sha256,status,lease_expires_at)
      values ('${queue}','${c}','${customer}','${id()}','customer_case_attachments','${id()}','b','p','${'a'.repeat(64)}','deleting',now()+interval '1 minute')`)
  })
  const hold = () => db.query(`update customers set legal_hold=true, legal_hold_reason='Tvist' where id=$1`, [customer])
  it('nekas under borttagningen och går igenom efteråt', async () => {
    await expect(hold()).rejects.toThrow('customer_file_deletion_in_progress')
    await seed(db, `update customer_data_purge_storage_queue set status='failed',lease_expires_at=null where id='${queue}'`)
    await hold()
    expect(await one('select legal_hold from customers where id=$1', [customer])).toEqual({ legal_hold: true })
  })
  it('andra ändringar av kunden och andra kunder påverkas inte', async () => {
    await db.query(`update customers set full_name='Nytt namn' where id=$1`, [customer])
    const other = id()
    await seed(db, `insert into customers(id,company_id,full_name) values ('${other}','${c}','Annan')`)
    await db.query(`update customers set legal_hold=true where id=$1`, [other])
  })
})
