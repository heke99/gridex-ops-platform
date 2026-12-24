// r4456: AV05
// Överenskommelsen bakom ett eget Z03H prövas mot de verkliga funktionerna i databasen. Alla namn, nummer och
// intyg är syntetiska. Intyget signeras med samma funktion som databasen kontrollerar det med.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { productionForm } from './helpers/r443ProductionForm'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), HANDLER = id(3), REVIEWER = id(4), GRID = id(5), OTHER_GRID = id(6), DSO = id(7), OTHER_DSO = id(8)
const CUSTOMER = id(9), SITE = id(10), POINT = id(11), CONTRACT = id(12), SWITCH = id(13), LEGAL = id(14), PACK = id(15), NEXT_PACK = id(16)
const OBJECT = '735999000000000011', KEY = 'synthetic issuer key for tests only, 32+ bytes'
const MIGRATION = 'supabase/migrations/20270103400000_ediel_z03h_bilateral_agreement.sql'
const READ = ['communication.read', 'communication.write', 'contracts.read', 'metering.read', 'metering.write']

let db: PGlite
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ v: T }>(sql, params)).rows[0]?.v
const refused = async (work: () => Promise<unknown>) => {
  await db.exec('savepoint attempt')
  const message = await work().then(() => 'inget stopp', (error: Error) => error.message)
  await db.exec('rollback to savepoint attempt')
  return message
}

type Terms = { company?: string; environment?: string; grid?: string; kind?: string; first?: string; last?: string | null; reference?: string; consequence?: string; actor?: string }
const register = ({ company = COMPANY, environment = 'production', grid = GRID, kind = 'normal_start_h', first = '2026-04-01', last = '2027-12-31', reference = 'Syntetisk överenskommelse 1', consequence = 'start_supply', actor = HANDLER }: Terms = {}) =>
  one<{ agreementId: string }>('select public.gridex_register_bilateral_prodat_agreement_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) v',
    [company, environment, actor, grid, kind, first, last, reference, consequence]).then(row => row!.agreementId)
const withdraw = (agreement: string, company = COMPANY) =>
  one('select public.gridex_withdraw_bilateral_prodat_agreement_v1($1,$2,$3,$4) v', [company, HANDLER, agreement, 'Uppsagd av nätföretaget'])
const choose = (use = true, environment = 'production', company = COMPANY) =>
  one<Record<string, unknown>>('select public.gridex_choose_bilateral_switch_h_v1($1,$2,$3,$4,$5) v', [company, SWITCH, HANDLER, environment, use])
const qualify = (environment = 'production', company = COMPANY) =>
  one<Record<string, unknown> | null>('select public.ediel_qualify_bilateral_prodat_switch_preparation_v1($1,$2,$3,$4) v', [company, SWITCH, HANDLER, environment])
const variant = () => one<string>("select prodat_variant||'/'||prodat_reason v from public.supplier_switch_requests where id=$1", [SWITCH])

type Submit = { environment?: string; area?: string; kind?: string; pack?: string; from?: string; to?: string; reference?: string; signed?: boolean }
async function submit(agreement: string, { environment = 'production', area = 'TES', kind = 'normal_start_h', pack = PACK, from = '2026-04-02T00:00:00Z', to = '2027-12-01T00:00:00Z', reference = 'Syntetisk överenskommelse 1', signed = true }: Submit = {}) {
  const selector = { environment, kind, rulePackId: pack, bilateralAgreementId: agreement, gridAreaCode: area, validFrom: from, validTo: to }
  const scope = await one<{ status: string; scope: unknown }>('select public.ediel_bilateral_prodat_ground_scope_v1($1,$2,$3) v', [COMPANY, HANDLER, selector])
  if (scope?.status !== 'scoped') return null
  const bytes = Buffer.from('%PDF-1.7 syntetiskt original'), key = await one<string>('select gen_random_uuid()::text v'), representation = await one<string>('select gen_random_uuid()::text v')
  const sourceHash = await one<string>("select encode(sha256(decode($1,'hex')),'hex') v", [bytes.toString('hex')])
  if (signed) {
    await db.query("insert into gridex_bilateral_prodat.issuer_keys(id,company_id,environment,issuer_code,legal_issuer_reference,legal_authority_source_hash,receipt_signing_key,valid_from,valid_to) values($1,$2,$3,'SYNTETISK','Endast prov',$4,convert_to($5,'UTF8'),'2000-01-01','2100-01-01')", [key, COMPANY, environment, 'a'.repeat(64), KEY])
    await db.query("insert into gridex_bilateral_prodat.issuer_representations(id,company_id,environment,issuer_key_id,legal_actor_id,dso_actor_id,grid_area_code,permitted_kind,bilateral_agreement_id,legal_representation_reference,legal_authority_source_hash,valid_from,valid_to) values($1,$2,$3,$4,$5,$6,$7,$8,$9,'Endast prov',$10,'2000-01-01','2100-01-01')",
      [representation, COMPANY, environment, key, LEGAL, DSO, area, kind, agreement, 'b'.repeat(64)])
  }
  const payload = Buffer.from(JSON.stringify({ format: 'ediel_bilateral_prodat_ground_receipt_v1', issuerCode: 'SYNTETISK', receiptId: 'PROV', companyId: COMPANY, environment, scope: scope.scope, sourceHash,
    sourceReference: reference, sourceVersion: '1', legalDecisionReference: 'Endast prov', issuedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: '2099-01-01T00:00:00Z' }))
  const signatureHex = await one<string>("select encode(gridex_requested_changes.receipt_hmac_sha256_v1(decode($1,'hex'),convert_to($2,'UTF8')),'hex') v", [payload.toString('hex'), KEY])
  return one<{ artifactId: string; sourceHash: string; scopeHash: string }>('select public.ediel_archive_bilateral_prodat_ground_v1($1,$2,$3) v', [COMPANY, HANDLER, {
    ...selector, source: { bytesBase64: bytes.toString('base64'), mimeType: 'application/pdf', reference, version: '1' },
    ...(signed ? { issuerReceipt: { keyId: key, representationId: representation, payloadBase64: payload.toString('base64'), signatureHex } } : {}) }])
}
const review = (artifact: { artifactId: string; sourceHash: string; scopeHash: string }, reviewer = REVIEWER) =>
  one<{ status: string; profileVersionId?: string }>('select public.ediel_review_bilateral_prodat_ground_v1($1,$2,$3,$4) v',
    [COMPANY, reviewer, artifact.artifactId, { sourceHash: artifact.sourceHash, scopeHash: artifact.scopeHash, decision: 'approve', reason: 'Syntetisk granskning' }])
async function approved(terms: Terms = {}, scope: Submit = {}) {
  const agreement = await register(terms)
  const artifact = await submit(agreement, { environment: terms.environment, kind: terms.kind, reference: terms.reference, ...scope })
  const outcome = await review(artifact!)
  expect(outcome!.status).toBe('authorized')
  return { agreement, profile: outcome!.profileVersionId! }
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  const installed = await one<string | null>("select to_regprocedure('public.gridex_choose_bilateral_switch_h_v1(uuid,uuid,uuid,text,boolean)')::text v")
  if (!installed) await db.exec(readFileSync(MIGRATION, 'utf8'))
  await db.exec(`
    -- Bytets övriga spärrar (avtal, fullmakt, villkor) prövas i egna prov.
    create or replace function public.gridex_assert_supplier_switch_ready(p_company_id uuid, p_contract_id uuid) returns jsonb language sql as $$ select '{"ready":true}'::jsonb $$;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
    set session_replication_role = replica;
    insert into public.companies(id,name,status) values ('${COMPANY}','Syntetbolaget','active'),('${OTHER}','Annat syntetbolag','active');
    insert into auth.users(id,email,email_confirmed_at) values ('${HANDLER}','a@example.invalid',now()),('${REVIEWER}','b@example.invalid',now());
    insert into public.user_profiles(id,user_status) values ('${HANDLER}','active'),('${REVIEWER}','active') on conflict(id) do update set user_status='active';
    insert into public.company_memberships(company_id,user_id,status,is_active,accepted_at) select c::uuid,u::uuid,'active',true,now() from unnest(array['${COMPANY}','${OTHER}']) c, unnest(array['${HANDLER}','${REVIEWER}']) u;
    insert into public.permissions(key,name) select k,k from unnest(array['${[...READ, 'ediel.bilateral_profile.review'].join("','")}']) k on conflict(key) do nothing;
    insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,is_active,status)
      select u::uuid,c::uuid,p.id,p.key,'allow',true,'active' from unnest(array['${COMPANY}','${OTHER}']) c, unnest(array['${HANDLER}','${REVIEWER}']) u, public.permissions p where p.key in ('${READ.join("','")}');
    insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,is_active,status)
      select '${REVIEWER}','${COMPANY}',p.id,p.key,'allow',true,'active' from public.permissions p where p.key='ediel.bilateral_profile.review';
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
      values ('${SWITCH}','${COMPANY}','${CUSTOMER}','${SITE}','${POINT}','${GRID}','${CONTRACT}','${CONTRACT}','switch','draft','2027-02-01','Syntetbolaget','L','Z22');
    insert into public.ediel_rule_packs(id,market,family,guide_version,guide_revision,unh_association_code,valid_from,status,source_document,source_hash) values
      ('${PACK}','electricity','PRODAT','26.A','3','E2SE6A','2026-04-01','active','Syntetisk','${'e'.repeat(64)}'),
      ('${NEXT_PACK}','electricity','PRODAT','27.A','1','E2SE7A','2026-04-02','active','Syntetisk, för tidigt aktiv','${'f'.repeat(64)}');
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
    set session_replication_role = origin;`)
}, 240_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

describe('H på ett byte kräver en gällande överenskommelse', () => {
  it.each(['production', 'test'])('godkänns i %s när överenskommelsen gäller där', async environment => {
    if (environment === 'test') await db.exec(`update public.customer_sites set grid_owner_id='${id(20)}' where id='${SITE}'`)
    await approved({ environment, grid: environment === 'test' ? id(20) : GRID })
    expect(await choose(true, environment)).toMatchObject({ variant: 'H', reason: 'Z25' })
    expect(await qualify(environment)).toMatchObject({ environment, switchId: SWITCH, gridAreaCode: 'TES', receiverEdielId: '54321', senderEdielId: '12345', sourceVersion: '26.A:r3' })
    expect(await one("select z03_variant v from public.supplier_switch_requests where id=$1", [SWITCH])).toBe('H')
    expect(await one<number>("select count(*)::int v from public.supplier_switch_events where switch_request_id=$1 and event_type='bilateral_h_chosen'", [SWITCH])).toBe(1)
    await choose(true, environment)
    expect(await one<number>("select count(*)::int v from public.supplier_switch_events where switch_request_id=$1", [SWITCH])).toBe(1)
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
  it('stoppas utan överenskommelse, och bytet är oförändrat', async () => {
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    expect(await variant()).toBe('L/Z22')
  })
  it('en registrerad överenskommelse räcker inte utan granskning, och inte utan styrkt intyg', async () => {
    const agreement = await register()
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    const artifact = await submit(agreement)
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    const unsigned = await submit(agreement, { signed: false })
    expect((await review(unsigned!))!.status).toBe('held')
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    expect((await review(artifact!))!.status).toBe('authorized')
    expect(await choose()).toMatchObject({ variant: 'H' })
  })
  it('den som lämnade in kan inte granska själv', async () => {
    const artifact = await submit(await register())
    await db.exec(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,is_active,status) select '${HANDLER}','${COMPANY}',id,key,'allow',true,'active' from public.permissions where key='ediel.bilateral_profile.review'`)
    expect(await refused(() => review(artifact!, HANDLER))).toContain('bilateral_prodat_separate_reviewer_required')
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
  })
  it('gäller inte i den andra miljön', async () => {
    await approved()
    expect(await refused(() => choose(true, 'test'))).toContain('bilateral_switch_agreement_not_current')
  })
  it('gäller inte för ett annat bolag', async () => {
    const { agreement } = await approved()
    expect(await refused(() => choose(true, 'production', OTHER))).toContain('bilateral_switch_not_found')
    expect(await refused(() => withdraw(agreement, OTHER))).toContain('bilateral_agreement_not_found')
    expect(await refused(() => register({ company: OTHER }))).toContain('bilateral_agreement_grid_company_required')
    await choose()
    expect(await qualify('production', OTHER)).toBeNull()
  })
  it('gäller inte för ett annat nätföretag eller nätområde', async () => {
    await approved({}, { area: 'TEA' })
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    // Överenskommelsen med det andra nätföretaget går inte att binda till vårt nätområde.
    expect(await submit(await register({ grid: OTHER_GRID }))).toBeNull()
    await approved({ reference: 'Syntetisk överenskommelse 2' })
    expect(await choose()).toMatchObject({ variant: 'H' })
    await db.exec(`set local session_replication_role = replica; update public.metering_points set grid_owner_ediel_id='54322' where id='${POINT}'; set local session_replication_role = origin`)
    expect(await qualify()).toBeNull()
  })
  it('gäller inte efter sin sista dag och inte för en startdag utanför tiden', async () => {
    await approved({}, { to: '2027-01-15T00:00:00Z' })
    expect(await refused(() => choose())).toContain('bilateral_switch_agreement_not_current')
    await db.exec(`update public.supplier_switch_requests set requested_start_date='2027-01-10' where id='${SWITCH}'`)
    expect(await choose()).toMatchObject({ variant: 'H' })
    await db.exec(`update public.tenant_bilateral_agreements set valid_to='2026-12-01'`)
    expect(await qualify()).toBeNull()
  })
  it('slutar gälla direkt när överenskommelsen avslutas, och en ny rad återupplivar inget gammalt godkännande', async () => {
    const { agreement, profile } = await approved()
    await choose()
    expect(await qualify()).not.toBeNull()
    await withdraw(agreement)
    expect(await qualify()).toBeNull()
    expect(await one("select gridex_bilateral_prodat.ground_current_v1($1,$2,'2027-02-01') v", [profile, COMPANY])).toBe(false)
    const again = await register()
    expect(again).not.toBe(agreement)
    expect(await qualify()).toBeNull()
    expect((await review((await submit(again))!))!.status).toBe('authorized')
    expect(await qualify()).not.toBeNull()
  })
  it('en ändrad överenskommelse måste granskas på nytt', async () => {
    const { agreement } = await approved()
    await choose()
    await db.query(`update public.tenant_bilateral_agreements set terms=terms||'{"consequence":"not_agreed"}' where id=$1`, [agreement])
    expect(await qualify()).toBeNull()
  })
  it.each([
    ['ett inflyttningsbyte', "request_type='move_in'", 'bilateral_switch_type_required'],
    ['ett byte som redan har ett Z03', `outbound_z03_message_id='${id(30)}'`, 'bilateral_switch_not_open'],
    ['ett pausat byte', 'paused_at=now()', 'bilateral_switch_not_open'],
  ])('går inte att välja på %s', async (_name, change, expected) => {
    await approved()
    await db.exec(`set local session_replication_role = replica; update public.supplier_switch_requests set ${change} where id='${SWITCH}'; set local session_replication_role = origin`)
    expect(await refused(() => choose())).toContain(expected)
  })
})

describe('utgåvan av handboken följer dagen', () => {
  it('27.A går inte att binda före sin första dag, inte ens när den ligger aktiv i databasen', async () => {
    expect(await submit(await register(), { pack: NEXT_PACK })).toBeNull()
  })
  it.each([
    ['26.A', '3', '2026-03-31', false], ['26.A', '3', '2026-04-01', true], ['26.A', '4', '2027-03-31', true], ['26.A', '4', '2027-04-01', false],
    ['27.A', '1', '2027-03-31', false], ['27.A', '1', '2027-04-01', true], ['26.A', '5', '2026-12-01', false], ['27.A', null, '2027-05-01', false],
  ])('%s r%s den %s: %s', async (version, revision, day, applies) => {
    expect(await one('select gridex_bilateral_prodat.guide_applies_v1($1,$2,$3) v', [version, revision, day])).toBe(applies)
  })
})

describe('uppgifterna ur överenskommelsen', () => {
  it('knyts till nätföretagets juridiska part och skrivs i loggen', async () => {
    const agreement = await register({ last: null, consequence: 'not_agreed' })
    expect(await one('select to_jsonb(a) v from public.tenant_bilateral_agreements a where id=$1', [agreement])).toMatchObject({
      company_id: COMPANY, environment: 'production', counterparty_actor_id: DSO, capability_code: 'PRODAT:BILATERAL:normal_start_h', is_enabled: true, valid_to: null, terms: { consequence: 'not_agreed' } })
    expect(await one("select action v from public.audit_logs where entity_id=$1 and company_id=$2", [agreement, COMPANY])).toBe('bilateral_prodat_agreement_registered')
  })
  it.each([
    [{ consequence: 'end_supply' }, 'bilateral_agreement_invalid'], [{ consequence: '' }, 'bilateral_agreement_invalid'], [{ reference: ' ' }, 'bilateral_agreement_invalid'],
    [{ first: '2027-01-02', last: '2027-01-01' }, 'bilateral_agreement_invalid'], [{ kind: 'closure_request_lk' }, 'bilateral_agreement_invalid'],
    [{ environment: 'test' }, 'bilateral_agreement_grid_company_required'], [{ actor: id(99) }, 'bilateral_agreement_actor_forbidden'],
  ] as [Terms, string][])('stoppas: %j', async (terms, expected) => { expect(await refused(() => register(terms))).toContain(expected) })
  it('en transportadress i stället för nätföretagets egen part stoppas, och samma uppgifter sparas inte två gånger', async () => {
    await register()
    expect(await refused(() => register())).toContain('bilateral_agreement_already_registered')
    await db.exec(`set local session_replication_role = replica; update public.grid_owners set platform_market_actor_id='${OTHER_DSO}' where id='${GRID}'; set local session_replication_role = origin`)
    expect(await refused(() => register({ reference: 'Syntetisk överenskommelse 3' }))).toContain('bilateral_agreement_grid_company_required')
  })
  it('bara servern får anropa funktionerna', async () => {
    for (const signature of ['gridex_register_bilateral_prodat_agreement_v1(uuid,text,uuid,uuid,text,date,date,text,text)', 'gridex_withdraw_bilateral_prodat_agreement_v1(uuid,uuid,uuid,text)', 'gridex_choose_bilateral_switch_h_v1(uuid,uuid,uuid,text,boolean)'])
      expect(await one("select array[has_function_privilege('anon',$1,'execute'),has_function_privilege('authenticated',$1,'execute'),has_function_privilege('service_role',$1,'execute')] v", [`public.${signature}`])).toEqual([false, false, true])
  })
})

describe('ett svar ändrar leveransen bara när följden är överenskommen', () => {
  const answer = async (kind: 'start' | 'end', consequence: string) => {
    const { profile } = await approved({ kind: kind === 'start' ? 'normal_start_h' : 'own_end_h', consequence })
    // Meddelandets egna kontroller har egna prov. Här står deras utfall fast, så att bara följden avgör.
    await db.exec(`create or replace function gridex_bilateral_prodat.own_source_capability_v1(m public.ediel_messages, wire jsonb, own jsonb) returns jsonb language sql as
      $$ select jsonb_build_object('owner','immutable-bilateral-prodat-profile-v1','process','${kind === 'start' ? 'normal_start_h' : 'own_end_h'}','objectId',own->>'point','lineItemReference',own->>'li','profileVersionId','${profile}') $$`)
    return refused(() => db.query(`select gridex_bilateral_prodat.require_own_${kind}_v1(jsonb_populate_record(null::public.ediel_messages,$1),$2,$3)`,
      [{ company_id: COMPANY }, { code: kind === 'start' ? 'Z04' : 'Z05' }, { reason: 'Z25', point: OBJECT, li: 'LI1' }]))
  }
  it.each([['start', 'start_supply', 'inget stopp'], ['start', 'not_agreed', 'bilateral_h_start_consequence_not_agreed'], ['end', 'end_supply', 'inget stopp'], ['end', 'not_agreed', 'bilateral_h_end_consequence_not_agreed']] as const)(
    '%s med följden %s: %s', async (kind, consequence, expected) => { expect(await answer(kind, consequence)).toContain(expected) })
})
