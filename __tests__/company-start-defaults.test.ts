import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { CLIENT_A, CLIENT_B, GRIDEX, REGISTRAR, createNewBusinessDatabase, seed, uid } from './helpers/newBusinessGateDatabase'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration, isCaptured, topLevelStatements } from './helpers/forwardMigration'

const migration = '20270120680646_company_start_defaults.sql'
const fresh = uid(2701)
let db: PGlite
const steps = async (id: string) => (await db.query<{ task_key: string; status: string }>(
  'select task_key, status from public.company_onboarding_tasks where company_id=$1 order by task_key', [id],
)).rows
const expected = [
  'api_client_scopes', 'brp_settings', 'customer_automation_readiness', 'legal_default_package',
  'production_certificate', 'production_ediel_actor_settings', 'production_route_readiness', 'shared_mailbox_transport',
  'test_ediel_actor_settings', 'test_route_readiness', 'website_portal_integration',
].map(task_key => ({ task_key, status: 'pending' }))

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await loadRetentionCatalogs(db)
  // En äldre kundmiljö har ett eget beslut och en egen publicerad text. B är pausat.
  await seed(db, `
    update public.companies set status='paused', is_paused=true where id='${CLIENT_B}';
    insert into public.company_onboarding_tasks(company_id, task_key, title, category, status)
      values ('${CLIENT_A}','brp_settings','Behåll','brp','complete');
    insert into public.legal_text_versions(company_id,type,version,title,body,status)
      values ('${CLIENT_A}','terms','1','Eget val','Befintlig text','published');
    insert into public.platform_default_legal_templates(type,version,title,body,status)
      select t,'1','Exempel','Syntetisk mall','published'
      from unnest(array['terms','privacy_policy','withdrawal','price_terms','power_of_attorney']) t`)
  await applyForwardMigration(db, migration)
  // En schemafångst innehåller funktionerna men inte de tidigare bolagen eller engångsfyllningen.
  if (isCaptured(migration)) {
    const fill = topLevelStatements(readFileSync('supabase/migrations/' + migration, 'utf8')).find(sql => sql.startsWith('DO $fill$'))
    if (!fill) throw Error('Startlistans engångsfyllning saknas')
    await db.exec(fill)
  }
}, 300_000)
afterAll(async () => { await db?.close() })

it('kompletterar äldre listor utan att ändra egna beslut eller öppna ett pausat bolag', async () => {
  expect(await steps(GRIDEX)).toEqual(expected)
  expect(await steps(CLIENT_A)).toEqual(expected.map(step => step.task_key === 'brp_settings' ? { ...step, status: 'complete' } : step))
  expect(await steps(CLIENT_B)).toEqual([])
  await db.query("update public.companies set status='active', is_paused=false where id=$1", [CLIENT_B])
  expect(await steps(CLIENT_B)).toEqual(expected)
  await db.query("update public.companies set status='active' where id=$1", [CLIENT_A])
  expect(await steps(CLIENT_A)).toHaveLength(11)
  expect((await db.query('select title,status from public.company_onboarding_tasks where company_id=$1 and task_key=$2', [CLIENT_A, 'brp_settings'])).rows)
    .toEqual([{ title: 'Behåll', status: 'complete' }])
  expect((await db.query('select body,status from public.legal_text_versions where company_id=$1', [CLIENT_A])).rows)
    .toEqual([{ body: 'Befintlig text', status: 'published' }])
})

it('kan inte startas som anrop från en användare eller tjänst', async () => {
  const result = await db.query(`select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    and has_function_privilege(oid,'public.gridex_prepare_company_start_v1()','execute')`)
  expect(result.rows).toEqual([])
})

it('provisionerar ett nytt bolag två gånger med samma nyckel utan att publicera, godkänna eller skicka', async () => {
  const cmd = {
    actor_user_id: REGISTRAR, company_id: fresh, name: 'Syntetisk Elhandel', slug: 'syntetisk-elhandel',
    organization_number: '999990-1235', primary_contact_email: 'kontakt@leverantor.test',
    idempotency_key: 'syntetisk-ny-27', industry: 'electricity_supplier', metadata: { test_company: true },
  }
  await db.exec('set role service_role')
  try {
    for (let i = 0; i < 2; i++) {
      const result = await db.query('select public.canonical_provision_company($1) as result', [JSON.stringify(cmd)])
      expect(result.rows[0]).toMatchObject({ result: { company_id: fresh, external_delivery_queued: false } })
    }
  } finally { await db.exec('reset role') }
  expect(await steps(fresh)).toEqual(expected)
  const state = await db.query(`select status, operating_environment, country_code, ediel_route_resolution_mode,
    ediel_manual_receiver_locked, ediel_production_enabled, billing_automation_enabled, invoice_export_enabled
    from public.companies where id=$1`, [fresh])
  expect(state.rows).toEqual([{ status: 'onboarding', operating_environment: 'test', country_code: 'SE',
    ediel_route_resolution_mode: 'automatic', ediel_manual_receiver_locked: true,
    ediel_production_enabled: false, billing_automation_enabled: false, invoice_export_enabled: false }])
  for (const table of ['legal_text_versions', 'legal_bundles', 'tenant_legal_overrides', 'tenant_contract_assignments',
    'ediel_actor_settings', 'ediel_brp_settings', 'ediel_route_profiles', 'integration_api_clients', 'company_invitations', 'ediel_outbox']) {
    expect((await db.query(`select 1 from public.${table} where company_id=$1`, [fresh])).rows, table).toEqual([])
  }
  expect((await db.query('select type from public.platform_default_legal_templates')).rows).toHaveLength(5)
}, 60_000)
