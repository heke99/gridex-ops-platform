// r4456: AV05
// Avtalet bakom ett eget Z03H prövas mot de verkliga funktionerna i databasen: avstängt från början, godkänt av en
// superadmin, bara inom sina dagar och bara för rätt bolag, miljö och nätföretag. Alla namn och nummer är syntetiska.
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { productionForm } from './helpers/r443ProductionForm'

vi.setConfig({ testTimeout: 60_000 })
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), HANDLER = id(3), ADMIN = id(4), GRID = id(5), OTHER_GRID = id(6), DSO = id(7), OTHER_DSO = id(8)
const CUSTOMER = id(9), SITE = id(10), POINT = id(11), CONTRACT = id(12), SWITCH = id(13), LEGAL = id(14), PACK = id(15), NEXT_PACK = id(16)
const OBJECT = '735999000000000011'
const MIGRATION = '20270103400000_ediel_z03h_bilateral_agreement.sql'
const READ = ['communication.read', 'communication.write', 'contracts.read', 'metering.read', 'metering.write']
const day = (offset: number) => addCalendarDays(currentStockholmCalendarDate(), offset)
const START = day(40)
// Utgåvan som gäller i dag på marknaden, och den som inte gäller.
const EDITIONS = [['26.A', '3'], ['27.A', '1']]
const [GUIDE, OTHER_GUIDE] = day(0) >= '2027-04-01' ? [EDITIONS[1], EDITIONS[0]] : EDITIONS

let db: PGlite
let before: Record<string, string>, after: Record<string, string>, untouched: Record<string, number>
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ v: T }>(sql, params)).rows[0]?.v
const refused = async (work: () => Promise<unknown>) => {
  await db.exec('savepoint attempt')
  const message = await work().then(() => 'inget stopp', (error: Error) => error.message)
  await db.exec('rollback to savepoint attempt')
  return message
}
// Tillståndet före ett steg som annars inte går att nå utan att vänta. Triggrar är av bara under satsen.
const arrange = (sql: string) => db.exec(`set local session_replication_role = replica; ${sql}; set local session_replication_role = origin`)

type Terms = { company?: string; environment?: string; grid?: string; first?: string | null; last?: string | null; reference?: string; actor?: string }
const register = ({ company = COMPANY, environment = 'production', grid = GRID, first = day(-30), last = day(300), reference = 'Syntetiskt avtal 1', actor = HANDLER }: Terms = {}) =>
  one<{ agreementId: string; status: string }>('select public.gridex_register_bilateral_prodat_agreement_v1($1,$2,$3,$4,$5,$6,$7) v',
    [company, environment, actor, grid, first, last, reference]).then(row => row!.agreementId)
const approve = (agreement: string, { actor = ADMIN, company = COMPANY, reason = 'Avtalet är läst och påskrivet av båda parter' } = {}) =>
  one<{ status: string }>('select public.gridex_approve_bilateral_prodat_agreement_v1($1,$2,$3,$4) v', [company, actor, agreement, reason])
const withdraw = (agreement: string, { company = COMPANY, actor = HANDLER, reason = 'Uppsagt av nätföretaget' } = {}) =>
  one('select public.gridex_withdraw_bilateral_prodat_agreement_v1($1,$2,$3,$4) v', [company, actor, agreement, reason])
const list = (actor = HANDLER, company = COMPANY) =>
  one<Record<string, unknown>[]>('select public.gridex_list_bilateral_prodat_agreements_v1($1,$2) v', [company, actor])
const choose = (use = true, environment = 'production', company = COMPANY, actor = HANDLER) =>
  one<Record<string, unknown>>('select public.gridex_choose_bilateral_switch_h_v1($1,$2,$3,$4,$5) v', [company, SWITCH, actor, environment, use])
const qualify = (environment = 'production', company = COMPANY) =>
  one<Record<string, unknown> | null>('select public.ediel_qualify_bilateral_prodat_switch_preparation_v1($1,$2,$3,$4) v', [company, SWITCH, HANDLER, environment])
const variant = () => one<string>("select prodat_variant||'/'||prodat_reason v from public.supplier_switch_requests where id=$1", [SWITCH])
const count = (table: string) => one<number>(`select count(*)::int v from ${table}`)
const grounded = (profile: unknown, at = START) => one<boolean>('select gridex_bilateral_prodat.ground_current_v1($1,$2,$3::date) v', [profile, COMPANY, at])
async function approved(terms: Terms = {}) {
  const agreement = await register(terms)
  expect(await approve(agreement)).toMatchObject({ status: 'approved' })
  return agreement
}
// Ett godkänt avtal vars sista dag passerade i går. Godkännandet är gjort medan avtalet gällde.
async function expired() {
  const agreement = await register({ first: day(-60), last: day(-2) })
  await arrange(`update public.tenant_bilateral_agreements set is_enabled=true where id='${agreement}'`)
  await db.exec(`set local timezone='UTC'; insert into gridex_bilateral_prodat.start_h_decisions(company_id,environment,agreement_id,decision,agreement,actor_user_id,reason,decided_at)
    select company_id,environment,id,'approved',to_jsonb(a),'${ADMIN}','Läst',now()-interval '50 days' from public.tenant_bilateral_agreements a where id='${agreement}'`)
  return agreement
}
const functions = async () => Object.fromEntries((await db.query<{ name: string; body: string }>(`select p.oid::regprocedure::text name, md5(to_jsonb(p)::text) body from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace where n.nspname not in ('pg_catalog','information_schema') and p.prokind='f'`)).rows.map(row => [row.name, row.body]))

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyPendingMigrations(db, MIGRATION)
  before = await functions()
  await applyForwardMigration(db, MIGRATION)
  after = await functions()
  await applyForwardMigration(db, '20270120600200_ediel_z03h_unsent_replacement.sql')
  untouched = { avtal: (await count('public.tenant_bilateral_agreements'))!, beslut: (await count('gridex_bilateral_prodat.start_h_decisions'))!, underlag: (await count('gridex_bilateral_prodat.profile_versions'))! }
  await db.exec(`
    -- Bytets övriga spärrar (avtal, fullmakt, villkor) prövas i egna prov.
    create or replace function public.gridex_assert_supplier_switch_ready(p_company_id uuid, p_contract_id uuid) returns jsonb language sql as $$ select '{"ready":true}'::jsonb $$;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
    set session_replication_role = replica;
    insert into public.companies(id,name,status) values ('${COMPANY}','Syntetbolaget','active'),('${OTHER}','Annat syntetbolag','active');
    insert into auth.users(id,email,email_confirmed_at) values ('${HANDLER}','a@example.invalid',now()),('${ADMIN}','b@example.invalid',now());
    insert into public.admin_users(user_id,role,is_active) values ('${ADMIN}','super_admin',true);
    insert into public.user_profiles(id,user_status) values ('${HANDLER}','active'),('${ADMIN}','active') on conflict(id) do update set user_status='active';
    insert into public.company_memberships(company_id,user_id,status,is_active,accepted_at) select c::uuid,u::uuid,'active',true,now() from unnest(array['${COMPANY}','${OTHER}']) c, unnest(array['${HANDLER}']) u;
    insert into public.permissions(key,name) select k,k from unnest(array['${[...READ, 'ediel.bilateral_profile.review'].join("','")}']) k on conflict(key) do nothing;
    insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,is_active,status)
      select u::uuid,c::uuid,p.id,p.key,'allow',true,'active' from unnest(array['${COMPANY}','${OTHER}']) c, unnest(array['${HANDLER}']) u, public.permissions p where p.key in ('${READ.join("','")}');
    insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified,valid_from) values ('${DSO}','EdielId','54321',true,'2000-01-01'),('${OTHER_DSO}','EdielId','54322',true,'2000-01-01');
    insert into public.grid_owners(id,company_id,name,owner_code,ediel_id,environment,is_active,platform_market_actor_id) values
      ('${GRID}','${COMPANY}','Syntetnät','SN1','54321','production',true,'${DSO}'),('${OTHER_GRID}','${COMPANY}','Annat syntetnät','SN2','54322','production',true,'${OTHER_DSO}'),
      ('${id(20)}','${COMPANY}','Syntetnät','SN1T','54321','test',true,'${DSO}');
    insert into public.customers(id,company_id,personal_number) values ('${CUSTOMER}','${COMPANY}','199001012385');
    insert into public.customer_sites(id,company_id,customer_id,site_name,grid_owner_id) values ('${SITE}','${COMPANY}','${CUSTOMER}','Syntetplats','${GRID}'),('${id(21)}','${COMPANY}','${CUSTOMER}','Syntetplats test','${id(20)}');
    insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,ediel_metering_point_id,grid_owner_ediel_id,grid_area_code) values
      ('${POINT}','${COMPANY}','${CUSTOMER}','${SITE}','${SITE}','${OBJECT}','${OBJECT}','54321','TES'),
      ('${id(22)}','${COMPANY}','${CUSTOMER}','${SITE}','${SITE}','735999000000000028','735999000000000028','54321','TEA'),
      ('${id(23)}','${COMPANY}','${CUSTOMER}','${id(21)}','${id(21)}','735999000000000035','735999000000000035','54321','TES');
    insert into public.customer_contracts(id,company_id,customer_id,metering_point_id,status,contract_version,signed_version,signed_at,document_sha256,signature_snapshot)
      values ('${CONTRACT}','${COMPANY}','${CUSTOMER}','${POINT}','signed','1','1',now(),'${'d'.repeat(64)}','{"company_id":"${COMPANY}","customer_id":"${CUSTOMER}","contract_id":"${CONTRACT}"}');
    update public.customer_contracts set signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex') where id='${CONTRACT}';
    insert into public.customer_contract_documents(company_id,customer_contract_id,document_type,document_sha256,verified_at) values ('${COMPANY}','${CONTRACT}','signed_contract_pdf','${'d'.repeat(64)}',now());
    insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,contract_id,customer_contract_id,request_type,status,requested_start_date,incoming_supplier_name,prodat_variant,prodat_reason)
      values ('${SWITCH}','${COMPANY}','${CUSTOMER}','${SITE}','${POINT}','${GRID}','${CONTRACT}','${CONTRACT}','switch','draft','${START}','Syntetbolaget','L','Z22');
    insert into public.ediel_rule_packs(id,market,family,guide_version,guide_revision,unh_association_code,valid_from,status,source_document,source_hash) values
      ('${PACK}','electricity','PRODAT','${GUIDE[0]}','${GUIDE[1]}','E2SE6A','2026-04-01','active','Syntetisk','${'e'.repeat(64)}'),
      ('${NEXT_PACK}','electricity','PRODAT','${OTHER_GUIDE[0]}','${OTHER_GUIDE[1]}','E2SE7A','2026-04-02','active','Syntetisk, fel dag','${'f'.repeat(64)}');
  `)
  for (const environment of ['test', 'production']) await db.exec(`
    insert into public.tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values ('${COMPANY}','${environment}','electricity',true,'2000-01-01');
    insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${COMPANY}','${environment}','${LEGAL}','electricity_supplier','2000-01-01');
    insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${COMPANY}','${environment}','${LEGAL}','EdielId','12345','2000-01-01');`)
  for (const pack of [PACK, NEXT_PACK]) await db.exec(`
    insert into public.ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled) values
      ('${pack}','Z03','H','outbound','syntet','${pack}:Z03H','{}',true),('${pack}','Z04','H','inbound','syntet','${pack}:Z04H','{}',true),('${pack}','Z05','H','inbound','syntet','${pack}:Z05H','{}',true);
    insert into public.ediel_rule_pack_sources(rule_pack_id,source_type,priority,title,source_hash) values ('${pack}','technical_guide',3,'Syntetisk','${'f'.repeat(64)}');
    insert into public.ediel_ack_rules(rule_pack_id,message_code,inbound_family,syntax_response,application_response,deadline_minutes) values ('${pack}','*','PRODAT','CONTRL','APERAK',30);`)
  await db.exec(`insert into public.ediel_field_rules(message_family,message_code,field_key,field_label,segment_path,requirement)
      select 'PRODAT',c,'z03h-prov-'||c,'Syntetiskt fält','CCI','required' from unnest(array['Z03','Z04','Z05']) c;
    insert into public.ediel_field_rules(message_family,message_code,field_key,field_label,segment_path,requirement,version,valid_from,rule_key)
      select 'PRODAT',c,'z03h-april-'||c,'Syntetiskt fält','CCI','required','27A','2027-04-01','prodat_27a_z03h_prov_'||c
      from unnest(array['Z03','Z04','Z05']) c;
    set session_replication_role = origin;`)
}, 240_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

describe('avstängt från början', () => {
  it('migreringen lägger inga rader', () => { expect(untouched).toEqual({ avtal: 0, beslut: 0, underlag: 0 }) })
  it('ändrar bara de fem funktionerna för H och lägger till sina egna', () => {
    if (isCaptured(MIGRATION)) return
    const h = (names: string[]) => names.map(name => name.replace(/\(.*/, '')).sort()
    expect(h(Object.keys(before).filter(name => before[name] !== after[name]))).toEqual(['ground_current_v1', 'own_source_capability_v1', 'recorded_profile_authority_v1', 'scope_v1', 'source_capability_v1']
      .map(name => `gridex_bilateral_prodat.${name}`))
    expect(h(Object.keys(after).filter(name => !(name in before)))).toEqual([
      ...['guide_applies_v1', 'open_start_h_ground_v1', 'sent_start_h_v1', 'start_h_approved_v1', 'start_h_editor_v1', 'start_h_recorded_v1', 'start_h_source_v1'].map(name => `gridex_bilateral_prodat.${name}`),
      ...['gridex_approve_bilateral_prodat_agreement_v1', 'gridex_choose_bilateral_switch_h_v1', 'gridex_list_bilateral_prodat_agreements_v1', 'gridex_register_bilateral_prodat_agreement_v1', 'gridex_withdraw_bilateral_prodat_agreement_v1']].sort())
  })
  it('ett bolag utan avtal kan inte välja H, och bytet är oförändrat', async () => {
    expect(await list()).toEqual([])
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    expect(await variant()).toBe('L/Z22')
  })
  it('ett nytt bolag har det av', async () => {
    await arrange(`insert into public.companies(id,name,status) values ('${id(90)}','Nytt syntetbolag','active')`)
    expect(await list(ADMIN, id(90))).toEqual([])
    expect(await count('public.tenant_bilateral_agreements')).toBe(0)
  })
})

describe('H på ett byte kräver ett avtal som en superadmin har godkänt', () => {
  it.each(['production', 'test'])('fungerar i %s när avtalet gäller där', async environment => {
    if (environment === 'test') await db.exec(`update public.customer_sites set grid_owner_id='${id(20)}' where id='${SITE}'`)
    await approved({ environment, grid: environment === 'test' ? id(20) : GRID })
    expect(await choose(true, environment)).toMatchObject({ variant: 'H', reason: 'Z25' })
    expect(await qualify(environment)).toMatchObject({ environment, switchId: SWITCH, gridAreaCode: 'TES', receiverEdielId: '54321', senderEdielId: '12345', rulePackId: PACK, sourceVersion: GUIDE.join(':r') })
    expect(await one('select z03_variant v from public.supplier_switch_requests where id=$1', [SWITCH])).toBe('H')
    await choose(true, environment)
    expect(await count(`public.supplier_switch_events where switch_request_id='${SWITCH}' and event_type='bilateral_h_chosen'`)).toBe(1)
    expect(await count('gridex_bilateral_prodat.profile_versions')).toBe(1)
    expect(await choose(false, environment)).toMatchObject({ variant: 'L', reason: 'Z22' })
  })
  it('fungerar också med de spärrar och nycklar som bara finns i driften', async () => {
    const own = <T extends { table: string }>(rows: T[]) => rows.filter(({ table }) => table === 'public.supplier_switch_requests')
    const checks = own(productionForm.checks)
    await db.exec(own(productionForm.constraints).filter(({ name }) => !checks.some(check => check.name === name))
      .concat(checks.map(({ table, name, production }) => ({ table, name, definition: production })))
      .map(({ table, name, definition }) => `alter table ${table} drop constraint if exists "${name}"; alter table ${table} add constraint "${name}" ${definition};`).join('\n'))
    await approved()
    expect(await choose()).toMatchObject({ variant: 'H', reason: 'Z25' })
    expect(await choose(false)).toMatchObject({ variant: 'L', reason: 'Z22' })
  })
  it('ett registrerat avtal räcker inte utan godkännande', async () => {
    const agreement = await register()
    expect(await list()).toMatchObject([{ id: agreement, status: 'waiting', gridCompany: 'Syntetnät' }])
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    // Att bara slå på raden, förbi godkännandet, räcker inte heller.
    await arrange(`update public.tenant_bilateral_agreements set is_enabled=true where id='${agreement}'`)
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
  })
  it.each([['en handläggare', HANDLER], ['en okänd person', id(99)]])('%s kan inte godkänna', async (_, actor) => {
    const agreement = await register()
    expect(await refused(() => approve(agreement, { actor }))).toContain('bilateral_agreement_superadmin_required')
  })
  it('en avstängd superadmin kan inte godkänna', async () => {
    const agreement = await register()
    await arrange(`update public.admin_users set is_active=false where user_id='${ADMIN}'`)
    expect(await refused(() => approve(agreement))).toContain('bilateral_agreement_superadmin_required')
  })
  it('en superadmin räcker: samma person får registrera och godkänna, men måste skriva vad som är kontrollerat', async () => {
    const agreement = await register({ actor: ADMIN })
    expect(await refused(() => approve(agreement, { reason: '' }))).toContain('bilateral_agreement_review_note_required')
    await approve(agreement)
    expect(await choose()).toMatchObject({ variant: 'H' })
    expect(await db.query('select decision,actor_user_id,reason from gridex_bilateral_prodat.start_h_decisions')).toMatchObject({ rows: [{ decision: 'approved', actor_user_id: ADMIN }] })
    expect(await count(`public.audit_logs where entity_id='${agreement}' and action='bilateral_prodat_agreement_approved' and actor_user_id='${ADMIN}'`)).toBe(1)
  })
  it('två försök samtidigt ger ett godkännande', async () => {
    const agreement = await register()
    await db.exec('commit')
    try {
      const outcomes = await Promise.allSettled([approve(agreement), approve(agreement)])
      expect(outcomes.map(o => o.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(String((outcomes.find(o => o.status === 'rejected') as PromiseRejectedResult).reason)).toContain('bilateral_agreement_already_approved')
      expect(await count('gridex_bilateral_prodat.start_h_decisions')).toBe(1)
    } finally {
      await db.exec('begin'); await arrange(`delete from gridex_bilateral_prodat.start_h_decisions; delete from public.tenant_bilateral_agreements; delete from public.audit_logs where entity_id='${agreement}'`); await db.exec('commit; begin')
    }
  })
  it('godkännandet tar samma lås som sändningen, så att ett samtidigt försök väntar', async () => {
    const agreement = await register()
    await approve(agreement)
    expect(await one("select array_agg(distinct mode) v from pg_locks where relation='gridex_bilateral_prodat.artifacts'::regclass and granted")).toContain('ShareRowExclusiveLock')
  })
  it('fel roll: den som inte får arbeta med avtal kan varken registrera, återkalla, läsa eller välja', async () => {
    const agreement = await approved()
    await arrange(`update public.user_permissions set is_active=false where permission_key in ('contracts.read','communication.write')`)
    expect(await refused(() => register({ reference: 'Avtal 2' }))).toContain('bilateral_agreement_actor_forbidden')
    expect(await refused(() => withdraw(agreement))).toContain('bilateral_agreement_actor_forbidden')
    expect(await refused(() => list())).toContain('bilateral_agreement_actor_forbidden')
    expect(await refused(() => choose())).toContain('bilateral_switch_actor_forbidden')
  })
  it('gäller inte i den andra miljön', async () => {
    await approved()
    expect(await refused(() => choose(true, 'test'))).toContain('bilateral_switch_agreement_not_current')
  })
  it('gäller inte för ett annat bolag', async () => {
    const agreement = await approved()
    expect(await refused(() => choose(true, 'production', OTHER))).toContain('bilateral_switch_not_found')
    expect(await refused(() => withdraw(agreement, { company: OTHER }))).toContain('bilateral_agreement_not_found')
    expect(await refused(() => approve(agreement, { company: OTHER }))).toContain('bilateral_agreement_not_found')
    expect(await refused(() => register({ company: OTHER }))).toContain('bilateral_agreement_grid_company_required')
    expect(await list(HANDLER, OTHER)).toEqual([])
    await choose()
    expect(await qualify('production', OTHER)).toBeNull()
  })
  it('gäller inte för ett annat nätföretag', async () => {
    await approved({ grid: OTHER_GRID })
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    await approved()
    await choose()
    await arrange(`update public.metering_points set grid_owner_ediel_id='54322' where id='${POINT}'`)
    expect(await qualify()).toBeNull()
  })
  it('gäller inte före sin första dag', async () => {
    const agreement = await approved({ first: day(5) })
    expect(await list()).toMatchObject([{ id: agreement, status: 'future' }])
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
  })
  it('gäller inte efter sin sista dag, och kan inte godkännas i efterhand', async () => {
    const late = await register({ first: day(-60), last: day(-2) })
    expect(await refused(() => approve(late))).toContain('bilateral_agreement_expired')
    await withdraw(late)
    await expired()
    expect((await list())!.map(a => a.status).sort()).toEqual(['expired', 'withdrawn'])
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
  })
  it('startdagen måste också ligga inom avtalet, och ett avtal utan sista dag gäller tills vidare', async () => {
    const short = await approved({ last: day(20) })
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    await db.exec(`update public.supplier_switch_requests set requested_start_date='${day(10)}' where id='${SWITCH}'`)
    expect(await choose()).toMatchObject({ variant: 'H' })
    await withdraw(short)
    await db.exec(`update public.supplier_switch_requests set requested_start_date='${START}' where id='${SWITCH}'`)
    await approved({ last: null })
    expect(await choose()).toMatchObject({ variant: 'H' })
  })
  it('stoppas direkt när avtalet återkallas, och ett nytt avtal återupplivar inget gammalt godkännande', async () => {
    const agreement = await approved()
    await choose()
    const { profileVersionId: profile } = (await qualify())!
    expect(await grounded(profile)).toBe(true)
    await withdraw(agreement)
    expect(await list()).toMatchObject([{ status: 'withdrawn' }])
    expect(await qualify()).toBeNull()
    expect(await grounded(profile)).toBe(false)
    expect(await refused(() => withdraw(agreement))).toContain('bilateral_agreement_not_found')
    expect(await refused(() => approve(agreement))).toContain('bilateral_agreement_not_found')
    // Raden slås på igen förbi reglerna. Återkallelsen gäller ändå.
    await db.exec('savepoint back')
    await arrange(`update public.tenant_bilateral_agreements set is_enabled=true where id='${agreement}'`)
    expect(await grounded(profile)).toBe(false)
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    await db.exec('rollback to savepoint back')
    const again = await register()
    expect(again).not.toBe(agreement)
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    await approve(again)
    expect(await choose()).toMatchObject({ variant: 'H' })
    expect((await qualify())!.profileVersionId).not.toBe(profile)
  })
  it('en ändrad avtalsrad eller en ändrad part stoppar tills H väljs på nytt', async () => {
    const agreement = await approved()
    await choose()
    await db.exec('savepoint changed')
    await arrange(`update public.tenant_bilateral_agreements set source_reference='Annat avtal' where id='${agreement}'`)
    expect(await qualify()).toBeNull()
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    await db.exec('rollback to savepoint changed')
    await arrange(`update public.tenant_actor_roles set valid_from=valid_from+interval '1 second' where company_id='${COMPANY}'`)
    expect(await qualify()).toBeNull()
    expect(await choose()).toMatchObject({ variant: 'H' })
    expect(await qualify()).not.toBeNull()
  })
  it.each([
    ['ett inflyttningsbyte', "request_type='move_in'", 'bilateral_switch_type_required'],
    ['ett byte som redan har ett Z03', `outbound_z03_message_id='${id(30)}'`, 'bilateral_switch_not_open'],
    ['ett pausat byte', 'paused_at=now()', 'bilateral_switch_not_open'],
  ])('går inte att välja på %s', async (_name, change, expected) => {
    await approved()
    await arrange(`update public.supplier_switch_requests set ${change} where id='${SWITCH}'`)
    expect(await refused(() => choose())).toContain(expected)
  })
})

describe('avtalets uppgifter', () => {
  it('knyts till nätföretagets juridiska part, är avstängda och loggas', async () => {
    const agreement = await register({ last: null })
    expect(await one('select to_jsonb(a) v from public.tenant_bilateral_agreements a where id=$1', [agreement])).toMatchObject({
      company_id: COMPANY, environment: 'production', counterparty_actor_id: DSO, capability_code: 'PRODAT:BILATERAL:normal_start_h', is_enabled: false, valid_to: null })
    expect(await one('select action v from public.audit_logs where entity_id=$1 and company_id=$2', [agreement, COMPANY])).toBe('bilateral_prodat_agreement_registered')
  })
  it.each([
    [{ reference: ' ' }, 'bilateral_agreement_invalid'], [{ first: null }, 'bilateral_agreement_invalid'],
    [{ first: '2027-01-02', last: '2027-01-01' }, 'bilateral_agreement_invalid'], [{ environment: 'annan' }, 'bilateral_agreement_invalid'],
    [{ environment: 'test' }, 'bilateral_agreement_grid_company_required'], [{ actor: id(99) }, 'bilateral_agreement_actor_forbidden'],
  ] as [Terms, string][])('stoppas: %j', async (terms, expected) => { expect(await refused(() => register(terms))).toContain(expected) })
  it('ett ombud i stället för nätföretagets egen part stoppas, och samma uppgifter sparas inte två gånger', async () => {
    const agreement = await register()
    expect(await refused(() => register())).toContain('bilateral_agreement_already_registered')
    await arrange(`update public.grid_owners set platform_market_actor_id='${OTHER_DSO}' where id='${GRID}'`)
    expect(await refused(() => register({ reference: 'Syntetiskt avtal 3' }))).toContain('bilateral_agreement_grid_company_required')
    expect(await refused(() => approve(agreement))).toContain('bilateral_agreement_grid_company_required')
  })
  it('två avtal som överlappar kan inte båda godkännas', async () => {
    await approved()
    const second = await register({ reference: 'Syntetiskt avtal 2', first: day(100), last: null })
    expect(await refused(() => approve(second))).toContain('bilateral_agreement_overlap')
    const next = await register({ reference: 'Syntetiskt avtal 3', first: day(301), last: null })
    expect(await approve(next)).toMatchObject({ status: 'approved' })
  })
  it('beslutet går inte att ändra eller ta bort, och tabellen är stängd för alla roller', async () => {
    await approved()
    for (const change of ["update gridex_bilateral_prodat.start_h_decisions set reason='x'", 'delete from gridex_bilateral_prodat.start_h_decisions', 'truncate gridex_bilateral_prodat.start_h_decisions'])
      expect(await refused(() => db.exec(change))).not.toBe('inget stopp')
    expect(await one("select array[relrowsecurity,relforcerowsecurity] v from pg_class where oid='gridex_bilateral_prodat.start_h_decisions'::regclass")).toEqual([true, true])
    for (const role of ['anon', 'authenticated', 'service_role'])
      expect(await one("select bool_or(has_table_privilege($1,'gridex_bilateral_prodat.start_h_decisions',p)) v from unnest(array['select','insert','update','delete','truncate']) p", [role])).toBe(false)
  })
  it('bara servern får anropa de fem funktionerna, och ingen de inre. Alla har fast sökväg', async () => {
    const rows = (await db.query<{ name: string; open: boolean[]; path: boolean; volatile: string; locks: boolean }>(`select p.oid::regprocedure::text name, provolatile::text volatile,
      p.prosrc ~ '(lock_\\w+_v1|actor_v1|FOR (UPDATE|SHARE))' locks, coalesce(p.proconfig::text ~ 'search_path=pg_catalog',false) path,
      array[has_function_privilege('anon',p.oid,'execute'),has_function_privilege('authenticated',p.oid,'execute'),has_function_privilege('service_role',p.oid,'execute')] open
      from pg_proc p where p.oid::regprocedure::text = any($1)`, [Object.keys(after).filter(name => /start_h_|guide_applies|bilateral_prodat_agreements?_v1|choose_bilateral_switch_h/.test(name))])).rows
    // De tolv från avtalsmigreringen, och ersättningen av ett bekräftat byte som inte har gått ut (20270120600200).
    expect(rows).toHaveLength(14)
    expect(rows.map(row => row.name.replace(/\(.*/, ''))).toEqual(expect.arrayContaining(['start_h_replacement_v1', 'unsent_start_h_v1'].map(name => `gridex_bilateral_prodat.${name}`)))
    for (const row of rows) {
      expect(row, row.name).toMatchObject({ path: true, open: [false, false, !row.name.startsWith('gridex_bilateral_prodat.')] })
      if (row.locks) expect(row.volatile, row.name).toBe('v')
    }
  })
})

describe('utgåvan av handboken följer dagen', () => {
  it('en utgåva som inte gäller i dag används aldrig, även om den ligger aktiv i databasen', async () => {
    await arrange(`update public.ediel_rule_packs set status='retired' where id='${PACK}'`)
    await approved()
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
  })
  it.each([
    ['26.A', '3', '2026-03-31', false], ['26.A', '3', '2026-04-01', true], ['26.A', '4', '2027-03-31', true], ['26.A', '4', '2027-04-01', false],
    ['27.A', '1', '2027-03-31', false], ['27.A', '1', '2027-04-01', true], ['26.A', '5', '2026-12-01', false], ['27.A', null, '2027-05-01', false],
  ])('%s r%s den %s: %s', async (version, revision, on, applies) => {
    expect(await one('select gridex_bilateral_prodat.guide_applies_v1($1,$2,$3) v', [version, revision, on])).toBe(applies)
  })
})

describe('svar på ett redan sänt Z03H', () => {
  const ANSWER = id(41), SENT = id(40)
  const wire = (reason = 'Z25', li = 'LI1') => `UNB+UNOC:3+54321:ZZ+12345:ZZ+261224:1000+I++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+D'NAD+FR+54321:160:SVK'NAD+DO+12345:160:SVK'LIN+1++${OBJECT}:::9'DTM+92:${START.replaceAll('-', '')}0000:203'CCI++Z13'CAV+${reason}'CCI++Z23'CAV+Z75'RFF+LI:${li}'RFF+Z05:TES'NAD+UD+199001012385'UNT+14+1'UNZ+1+I'`
  // Meddelandets egna kontroller (original, mottagare, regelval, provider) har egna prov. Här står deras utfall fast,
  // så att bara avtalet och kopplingen till det sända meddelandet avgör.
  async function sent(accepted = true) {
    await db.exec(`
      create or replace function gridex_ediel_inbound_context.require_v1(p_company_id uuid, p_message_id uuid) returns jsonb language sql as $$ select '{"actorRole":"electricity_supplier","legalEdielId":"12345","legalActorId":"${LEGAL}","code":"Z04"}'::jsonb $$;
      create or replace function gridex_ediel_source_rules.require_v1(p_company_id uuid, p_message_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
      create or replace function gridex_ediel_transport.accepted_source_basis_v1(p_message public.ediel_messages) returns jsonb language sql as $$ select ${accepted ? "'{}'::jsonb" : 'null::jsonb'} $$;`)
    const { profileVersionId: profile, sourceHash, sourceGrammarHash } = (await qualify())!
    const object = { objectId: OBJECT, lineItemReference: 'LI1', profileVersionId: profile, process: 'normal_start_h', sourceHash, sourceGrammarHash }
    await arrange(`insert into public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,immutable_payload_hash,immutable_rendered_at,message_sent_at,created_by)
        values ('${SENT}','${COMPANY}','production','outbound','edifact','PRODAT','Z03','sent','eget Z03H',encode(sha256('eget Z03H'),'hex'),now(),now(),'${HANDLER}');
      insert into gridex_bilateral_prodat.outbound_operations(message_id,company_id,environment,actor_user_id,payload_hash,capability,creation_txid)
        values ('${SENT}','${COMPANY}','production','${HANDLER}',encode(sha256('eget Z03H'),'hex'),'${JSON.stringify({ messageCode: 'Z03', objects: [object] })}',1)`)
    return profile
  }
  async function answer(reason = 'Z25', li = 'LI1') {
    const raw = wire(reason, li).replaceAll("'", "''")
    await arrange(`insert into public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,message_received_at,canonical_rule_pack_id,rule_profile_version_id,rule_pack_checksum)
        select '${ANSWER}','${COMPANY}','production','inbound','edifact','PRODAT','Z04','received','${raw}',now()+interval '1 minute','${PACK}',id,'${'e'.repeat(64)}' from public.ediel_message_profiles where rule_pack_id='${PACK}' and message_code='Z04';
      insert into gridex_received_sources.sources(source_message_id,company_id,environment,origin,raw_payload,payload_hash) values ('${ANSWER}','${COMPANY}','production','database_insert','${raw}',encode(sha256(convert_to('${raw}','UTF8')),'hex'))`)
    const whole = await one<{ objects: Record<string, string>[] } | null>('select gridex_received_sources.normal_switch_wire_v1($1) v', [wire(reason, li)])
    expect(whole?.objects).toMatchObject([{ point: OBJECT, li, reason, gridArea: 'TES' }])
    return {
      own: await one<Record<string, unknown> | null>('select gridex_bilateral_prodat.own_source_capability_v1(m,$2,$3) v from public.ediel_messages m where id=$1', [ANSWER, whole, whole!.objects[0]]),
      message: await one<{ objects: Record<string, unknown>[] } | null>('select gridex_bilateral_prodat.source_capability_v1(m) v from public.ediel_messages m where id=$1', [ANSWER]),
    }
  }
  it.each(['gäller', 'är återkallat', 'har fått en annan utgåva'])('tas emot när avtalet %s', async state => {
    const agreement = await approved()
    await choose()
    const profile = await sent()
    if (state === 'är återkallat') await withdraw(agreement)
    if (state === 'har fått en annan utgåva') await arrange(`update public.ediel_rule_packs set status='retired' where id='${PACK}'`)
    expect(await grounded(profile)).toBe(state === 'gäller')
    const { own, message } = await answer()
    expect(own).toMatchObject({ process: 'normal_start_h', objectId: OBJECT, lineItemReference: 'LI1', profileVersionId: profile })
    expect(message).toMatchObject({ subtype: 'H', messageCode: 'Z04', objects: [{ profileVersionId: profile }] })
    // Underlaget för kvittens, historik och en leverans som svaret startade finns kvar.
    expect(await one('select gridex_bilateral_prodat.recorded_profile_authority_v1($1,$2) v', [profile, COMPANY])).toBe(true)
    expect(await one('select gridex_bilateral_prodat.recorded_profile_authority_v1($1,$2) v', [profile, OTHER])).toBe(false)
  })
  it('ett svar utan ett eget sänt Z03H får inget stöd av ett återkallat avtal', async () => {
    const agreement = await approved()
    await choose(); await sent()
    await withdraw(agreement)
    expect(await answer('Z25', 'LI2')).toEqual({ own: null, message: null })
  })
  it('ett Z03H som aldrig lämnade systemet räknas inte som sänt', async () => {
    const agreement = await approved()
    await choose(); await sent(false)
    await withdraw(agreement)
    expect(await answer()).toEqual({ own: null, message: null })
  })
  it('ett vanligt Z04 får samma svar som före, med och utan avtal', async () => {
    await approved()
    await choose(); await sent()
    expect(await answer('Z22')).toEqual({ own: null, message: null })
  })
  it('ett köat Z03H kan inte skickas efter en återkallelse', async () => {
    const agreement = await approved()
    await choose(); await sent()
    await withdraw(agreement)
    expect(await one('select gridex_bilateral_prodat.outbound_capability_v1($1,$2,$3,$4) v', [COMPANY, HANDLER, 'production', z03('Z25')])).toBeNull()
  })
})

const z03 = (reason: string) => `UNB+UNOC:3+12345:ZZ+54321:ZZ+261224:1000+I++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+D'NAD+FR+12345:160:SVK'NAD+DO+54321:160:SVK'LIN+1++${OBJECT}:::9'DTM+92:${START.replaceAll('-', '')}0000:203'CCI++Z13'CAV+${reason}'RFF+LI:LI1'RFF+Z05:TES'NAD+UD+199001012385'UNT+12+1'UNZ+1+I'`
describe('själva meddelandet', () => {
  const allowed = (raw = z03('Z25'), environment = 'production') => one<{ objects: Record<string, unknown>[] } | null>('select gridex_bilateral_prodat.outbound_capability_v1($1,$2,$3,$4) v', [COMPANY, HANDLER, environment, raw])
  it('Z03H får bara skapas medan avtalet gäller', async () => {
    expect(await allowed()).toBeNull()
    const agreement = await approved()
    await choose()
    expect(await allowed()).toMatchObject({ messageCode: 'Z03', objects: [{ objectId: OBJECT, process: 'normal_start_h', switchId: SWITCH }] })
    expect(await allowed(z03('Z25'), 'test')).toBeNull()
    expect(await allowed(z03('Z25').replaceAll('54321', '54322'))).toBeNull()
    await withdraw(agreement)
    expect(await allowed()).toBeNull()
  })
  it.each(['Z22', 'Z23', 'Z24'])('Z03 med %s berörs inte av avtalet', async reason => {
    const check = () => refused(() => db.query(`select gridex_bilateral_prodat.require_outbound_original_v1(jsonb_populate_record(null::public.ediel_messages,$1),true)`, [{ direction: 'outbound', company_id: COMPANY, environment: 'production', raw_payload: z03(reason) }]))
    expect(await check()).toBe('inget stopp')
    await approved(); await choose()
    expect(await check()).toBe('inget stopp')
    expect(await allowed(z03(reason))).toBeNull()
  })
})

describe('ersätta eget osänt Z03H', () => {
  const OLD = id(501), REQUEST = id(502), INTENT = id(503), NEW_INTENT = id(504)
  const original = z03('Z25'), fresh = original.replace('LI:LI1', 'LI:LI2')
  const allowed = (raw = fresh) => one<{ payloadHash: string; objects: Record<string, string>[] } | null>(
    'select gridex_bilateral_prodat.outbound_capability_v1($1,$2,$3,$4) v', [COMPANY, HANDLER, 'production', raw])
  async function queued() {
    const agreement = await approved()
    await choose()
    const cap = (await allowed(original))!
    await arrange(`
      insert into public.outbound_requests(id,company_id,customer_id,request_type,source_type,source_id,operation_id,status,payload)
        values ('${REQUEST}','${COMPANY}','${CUSTOMER}','supplier_switch','supplier_switch_request','${SWITCH}','${SWITCH}','queued','{"environment":"production"}');
      insert into public.ediel_messages(id,company_id,direction,message_standard,message_family,message_code,environment,customer_id,site_id,metering_point_id,raw_payload,immutable_payload_hash,created_by,intent_id,switch_request_id,outbound_request_id,status,rule_profile_version_id,rule_pack_checksum,canonical_rule_pack_id,communication_route_id,route_profile_id,application_reference,source_operation_id,immutable_rendered_at)
        values ('${OLD}','${COMPANY}','outbound','edifact','PRODAT','Z03','production','${CUSTOMER}','${SITE}','${POINT}','${original.replaceAll("'", "''")}','${cap.payloadHash}','${HANDLER}','${INTENT}','${SWITCH}','${REQUEST}','queued','${id(22)}','syntetisk','${PACK}','${id(30)}','${id(31)}','23-DDQ-PRODAT','${SWITCH}',now());
      insert into public.ediel_outbox(company_id,environment,ediel_message_id,lock_key,status)
        values ('${COMPANY}','production','${OLD}','${OLD}','queued');
      insert into gridex_bilateral_prodat.outbound_operations(message_id,company_id,environment,actor_user_id,payload_hash,capability,creation_txid)
        values ('${OLD}','${COMPANY}','production','${HANDLER}','${cap.payloadHash}','${JSON.stringify(cap)}',txid_current());
      insert into gridex_bilateral_prodat.outbound_receipts(message_id,company_id,witness_id,payload_hash)
        values ('${OLD}','${COMPANY}','${id(505)}','${cap.payloadHash}');
      insert into gridex_received_sources.switch_originals(message_id,company_id,switch_id,intent_id,outbound_request_id,payload_hash,contract_id,contract_hash,original_object,previous_switch,resulting_switch,actor_user_id)
        values ('${OLD}','${COMPANY}','${SWITCH}','${INTENT}','${REQUEST}','${cap.payloadHash}','${CONTRACT}','${cap.objects[0].contractHash}','{"li":"LI1","reason":"Z25"}','{"status":"draft"}','{}','${HANDLER}');
      update public.supplier_switch_requests set status='queued',outbound_z03_message_id='${OLD}',rff_li_reference='LI1' where id='${SWITCH}';
      insert into public.ediel_message_intents(id,company_id,environment,message_family,message_code,business_process,sender_ediel_id,receiver_ediel_id,application_reference,customer_id,customer_site_id,supplier_switch_request_id,operation_id,metering_point_id,interchange_reference,message_reference,transaction_reference,payload,idempotency_key,validation_status,created_by)
        values ('${NEW_INTENT}','${COMPANY}','production','PRODAT','Z03','supplier_switch','12345','54321','23-DDQ-PRODAT','${CUSTOMER}','${SITE}','${SWITCH}','${SWITCH}','${OBJECT}','I','1','LI2','{"replacesMessageId":"${OLD}","forceRegenerate":true,"transactionSubtype":"H","reasonForTransaction":"Z25"}','syntetisk','validated','${HANDLER}')
    `)
    return agreement
  }
  it('det nya utkastet får eget LI innan originalet släpps, bara medan avtalet gäller', async () => {
    const agreement = await queued()
    expect(await allowed()).toMatchObject({ objects: [{ switchId: SWITCH, contractId: CONTRACT, pointId: POINT, lineItemReference: 'LI2' }] })
    expect(await allowed(original)).not.toBeNull()
    expect(await allowed(fresh.replace('LI:LI2', 'LI:LI3'))).toBeNull()
    expect(await allowed(fresh.replace('BGM+Z03', 'BGM+Z08'))).toBeNull()
    await withdraw(agreement)
    expect(await allowed()).toBeNull()
    expect(await one('select outbound_z03_message_id v from public.supplier_switch_requests where id=$1', [SWITCH])).toBe(OLD)
  })
  // Behåll de riktiga kontrollerna av avtal och ägarskap, skapandet av originalet och själva köbytet.
  // Simulera det omgivande regelunderlaget, bindningen och köläggningen lokalt. Inget lämnar databasen.
  it('det osända originalet ligger kvar tills utkast och utskick byts i ett steg', async () => {
    await queued()
    await db.exec(`
      set local session_replication_role = replica;
      alter table public.audit_logs enable always trigger audit_logs_normalize_context_v1;
      alter table public.ediel_messages enable always trigger ediel_bilateral_prodat_original_owner;
      create or replace function gridex_ediel_outbound_owner.prepare_v1(p_input jsonb) returns jsonb language sql as $f$
        insert into gridex_ediel_outbound_owner.witnesses(company_id,actor_user_id,environment,payload_sha256,family,code,context,evidence)
        values ('${COMPANY}','${HANDLER}','production',encode(sha256(convert_to(p_input->>'rawPayload','UTF8')),'hex'),'PRODAT','Z03','{}','{}')
        returning jsonb_build_object('witnessId',id) $f$;
      create or replace function gridex_ediel_source_rules.capture_v1(p_company_id uuid, p_message_id uuid) returns jsonb language sql as $f$
        insert into gridex_ediel_outbound_owner.consumptions(witness_id,source_message_id,company_id,environment,payload_sha256)
          select witness_id,message_id,company_id,'production',payload_hash from gridex_bilateral_prodat.outbound_receipts where message_id=p_message_id;
        insert into gridex_ediel_source_rules.receipts(source_message_id,company_id,environment,direction,payload_sha256,evidence)
          select message_id,company_id,'production','outbound',payload_hash,'{}' from gridex_bilateral_prodat.outbound_receipts where message_id=p_message_id;
        update public.ediel_messages set immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),immutable_rendered_at=now()
          where id=p_message_id returning '{}'::jsonb $f$;
      create or replace function public.ediel_bind_switch_original_v1(p_company_id uuid,p_switch_id uuid,p_message_id uuid,p_actor_user_id uuid) returns jsonb language plpgsql as $f$
        begin
          if (select outbound_z03_message_id from public.supplier_switch_requests where id=p_switch_id) is not null then raise exception 'already_bound'; end if;
          perform gridex_bilateral_prodat.require_outbound_original_v1(m,false) from public.ediel_messages m where m.id=p_message_id;
          insert into gridex_received_sources.switch_originals(message_id,company_id,switch_id,intent_id,outbound_request_id,payload_hash,contract_id,contract_hash,original_object,previous_switch,resulting_switch,actor_user_id)
            select m.id,m.company_id,p_switch_id,m.intent_id,m.outbound_request_id,m.immutable_payload_hash,'${CONTRACT}',op.capability#>>'{objects,0,contractHash}',
              jsonb_build_object('li',op.capability#>>'{objects,0,lineItemReference}','reason','Z25'),'{"status":"draft"}','{}',p_actor_user_id
            from public.ediel_messages m join gridex_bilateral_prodat.outbound_operations op on op.message_id=m.id where m.id=p_message_id;
          update public.supplier_switch_requests set outbound_z03_message_id=p_message_id,status='queued',
            rff_li_reference=(select original_object->>'li' from gridex_received_sources.switch_originals where message_id=p_message_id) where id=p_switch_id;
          return jsonb_build_object('status','bound','messageId',p_message_id);
        end $f$;
      create or replace function public.gridex_enqueue_normal_supplier_switch_v1(p_company_id uuid,p_switch_id uuid,p_intent_id uuid,p_message_id uuid,p_outbound_request_id uuid,p_actor_user_id uuid,p_expected_payload_hash text) returns jsonb language sql as $f$
        update public.ediel_messages set status='queued' where id=p_message_id and immutable_payload_hash=p_expected_payload_hash
          returning jsonb_build_object('status','queued','messageId',id,'authorizesProviderEntry',false,'deliveryProven',false) $f$;
    `)
    const probe = () => one('select public.ediel_replace_unsent_switch_z03_v1($1,$2,$3,$4) v', [COMPANY, SWITCH, 'production', HANDLER])
    expect(await probe()).toEqual({ status: 'released', replacesMessageId: OLD })
    const draft = { companyId: COMPANY, direction: 'outbound', messageStandard: 'edifact', messageFamily: 'PRODAT', messageCode: 'Z03',
      environment: 'production', customerId: CUSTOMER, siteId: SITE, meteringPointId: POINT, switchRequestId: SWITCH, sourceOperationId: SWITCH,
      intentId: NEW_INTENT, transportType: 'email', rulePackSnapshot: {}, contrlStatus: 'pending', aperakStatus: 'pending', utiltsErrStatus: 'not_required', rawPayload: fresh, status: 'draft', requiresContrl: true, requiresAperak: true, wasSmimeEncrypted: false, cmsExpectedReceiverPresent: false,
      canonicalRulePackId: PACK, ruleProfileVersionId: id(22), rulePackChecksum: 'syntetisk', communicationRouteId: id(30), routeProfileId: id(31), applicationReference: '23-DDQ-PRODAT' }
    const create = (d: object) => one<{ message: { id: string; status: string; outbound_request_id: string | null } }>(
      'select public.ediel_create_bilateral_prodat_original_v1($1,$2,$3) v', [COMPANY, HANDLER, d])
    expect(await refused(() => create({ ...draft, messageCode: 'Z08' }))).toBe('bilateral_prodat_outbound_operation_conflict')
    expect(await refused(() => create({ ...draft, intentId: id(1000) }))).toBe('bilateral_prodat_outbound_operation_conflict')
    const created = (await create(draft))!
    expect(created.message).toMatchObject({ status: 'draft', outbound_request_id: null })
    const next = created.message.id
    expect(await create(draft)).toMatchObject({ replayed: true, message: { id: next, status: 'draft' } })
    const swap = (message = next, raw = fresh, prior = OLD, request = id(610)) => one('select public.ediel_replace_unsent_switch_z03_v1($1,$2,$3,$4,$5,$6,$7,$8) v', [COMPANY, SWITCH, 'production', HANDLER, message,
      createHash('sha256').update(raw).digest('hex'), prior, { id: request, customer_id: CUSTOMER, operation_id: SWITCH, channel_type: 'ediel_partner',
        ack_policy: {}, blocking_reasons: [], required_admin_actions: [], route_decision_payload: {}, payload: { environment: 'production' } }])
    const current = () => one('select outbound_z03_message_id v from public.supplier_switch_requests where id=$1', [SWITCH])
    expect(await current()).toBe(OLD)
    await db.exec(`savepoint before_attempt; update public.ediel_outbox set attempts=1 where ediel_message_id='${OLD}'`)
    expect(await swap()).toMatchObject({ status: 'kept' })
    expect(await current()).toBe(OLD)
    await db.exec('rollback to savepoint before_attempt')
    expect(await swap()).toMatchObject({ status: 'queued', messageId: next, cancelledMessageIds: [OLD], authorizesProviderEntry: false, deliveryProven: false })
    expect(await current()).toBe(next)
    expect(await one('select status v from public.ediel_messages where id=$1', [OLD])).toBe('cancelled')
    expect(await one('select status v from public.ediel_outbox where ediel_message_id=$1', [OLD])).toBe('superseded')
    expect(await create(draft)).toMatchObject({ replayed: true, message: { id: next } })
    expect(await probe()).toEqual({ status: 'released', replacesMessageId: next })
    const third = { ...draft, rawPayload: fresh.replace('LI:LI2', 'LI:LI3'), intentId: id(611) }
    await db.exec(`
      insert into public.ediel_message_intents(id,company_id,environment,message_family,message_code,business_process,sender_ediel_id,receiver_ediel_id,application_reference,customer_id,customer_site_id,supplier_switch_request_id,operation_id,metering_point_id,interchange_reference,message_reference,transaction_reference,payload,idempotency_key,validation_status,created_by)
      select '${third.intentId}',company_id,environment,message_family,message_code,business_process,sender_ediel_id,receiver_ediel_id,application_reference,customer_id,customer_site_id,supplier_switch_request_id,operation_id,metering_point_id,'I3','1','LI3',payload||'{"replacesMessageId":"${next}"}','tredje','validated',created_by
        from public.ediel_message_intents where id='${NEW_INTENT}'`)
    const last = (await create(third))!.message.id
    expect(await swap(last, third.rawPayload, next, id(612))).toMatchObject({ status: 'queued', messageId: last, cancelledMessageIds: [next] })
    expect(await current()).toBe(last)
    expect(await create(third)).toMatchObject({ replayed: true, message: { id: last } })
    expect(await refused(() => create(draft))).toBe('bilateral_prodat_outbound_operation_conflict')
    expect(await count('public.ediel_messages')).toBe(3)
    expect(await count('gridex_ediel_transport.attempts')).toBe(0)
  })
  it.each([
    ['annat bolag', `update public.ediel_messages set company_id='${OTHER}'`],
    ['annan miljö', "update public.ediel_messages set environment='test'"],
    ['annan mätpunkt', `update public.ediel_messages set metering_point_id='${id(800)}'`],
    ['annat avtal', `update gridex_received_sources.switch_originals set contract_id='${id(801)}'`],
    ['ändrat avtalsunderlag', "update gridex_received_sources.switch_originals set contract_hash=repeat('a',64)"],
    ['annat ärende', `update public.ediel_messages set switch_request_id='${id(802)}'`],
    ['ändrat original', "update public.ediel_messages set raw_payload=raw_payload || 'x'"],
    ['saknat kvitto', 'delete from gridex_bilateral_prodat.outbound_receipts'],
    ['omsändning', `update gridex_received_sources.switch_originals set recovery_operation_id='${id(803)}'`],
    ['skickat', "update public.ediel_messages set status='sent'"],
    ['sändningstid', 'update public.ediel_messages set message_sent_at=now()'],
    ['osäker leverans', "update public.ediel_outbox set status='delivery_uncertain'"],
    ['påbörjat försök', 'update public.ediel_outbox set send_attempt_count=1'],
    ['tidigare transport', `insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding)
      values (gen_random_uuid(),'${OLD}','${COMPANY}','production','${HANDLER}','{}','{}')`],
    ['fel avsikt', "update public.ediel_message_intents set payload=payload-'replacesMessageId'"],
    ['fel handläggare', `update public.ediel_message_intents set created_by='${ADMIN}'`],
    ['andra meddelanden', "update public.ediel_message_intents set message_code='Z08'"],
  ])('med %s kvalificeras ingen ersättning', async (_, change) => {
    await queued()
    await arrange(change)
    expect(await allowed()).toBeNull()
  })
})
