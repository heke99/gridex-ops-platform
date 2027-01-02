// Avtal med handskrivet pris i kundformuläret: från formuläret, genom kundregistreringen i databasen, till att avtalet är klart att skickas för underskrift.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createDatabaseBefore } from './helpers/signingChainDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { CLIENT_A, REGISTRAR, seed } from './helpers/newBusinessGateDatabase'

const io = vi.hoisted(() => ({ db: null as unknown, commands: [] as Array<{ price_snapshot: { snapshot_json: Record<string, unknown> } }>, sent: [] as unknown[], hint: null as string | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  const client = pgliteServiceClient(() => io.db as never)
  // I drift följer databasens skäl (hint) med i svaret. Provklienten lämnar det inte vidare, så det hämtas här från samma databasfel.
  const database = { query: (...input: unknown[]) => (io.db as { query: (...values: unknown[]) => unknown }).query(...input), transaction: (run: never) => (io.db as { transaction: (run: never) => Promise<unknown> }).transaction(run).catch((error: { hint?: string }) => { io.hint = error.hint ?? null; throw error }) }
  const withHint = pgliteServiceClient(() => database as never)
  return { supabaseService: { ...client, rpc: async (name: string, args: Record<string, unknown>) => { io.hint = null; const result = await withHint.rpc(name, args); return result.error ? { ...result, error: { ...result.error, hint: io.hint } } : result } } }
})
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ autoSendSigningLinkAfterCreate: vi.fn() }))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ candidates: [] }) }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ normalizeGridOwnerIdToOps: async () => ({ opsGridOwnerId: null }) }))
vi.mock('@/lib/customers/canonicalOnboarding', async original => ({ ...await original<Record<string, unknown>>(),
  onboardCustomerGraph: async (command: never) => { io.commands.push(command); throw Error('kommandot är sparat') } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: REGISTRAR }) }))
vi.mock('@/lib/ediel/productionApprovalRetry', () => ({ retryProductionApprovalAfterSave: () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('redirect'), { url, digest: 'NEXT_REDIRECT;replace' }) } }))
vi.mock('@/lib/tenant/legalDefaults', async original => ({ ...await original<object>(), seedGridexDefaultLegalPackage: async () => ({ missingTypes: [], platformPublishedCount: 1, tenantOverrideCount: 0, effectiveModuleCount: 1 }) }))
vi.mock('@/lib/legal/platformLegalTemplates', async original => ({ ...await original<object>(), copyPublishedTemplatesToCompanies: async () => [] }))
// Utskicket stannar här. Allt annat i vägen till underskrift är riktigt, med databasen.
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: async (mail: unknown) => { io.sent.push(mail); return { providerMessageId: 'prov', status: 'sent' } } }) }))
vi.mock('@/lib/email/companyEmailSettings', async original => ({ ...await original<object>(), getEffectiveSender: async () => ({ from: 'avtal@prov.test', senderEmail: 'avtal@prov.test', mode: 'platform' }) }))
vi.mock('@/lib/tenant/operationPolicy', async original => ({ ...await original<object>(), getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/platform/schemaReadiness', async original => ({ ...await original<object>(), assertPlatformSchemaReady: async () => undefined }))
import { createCustomerGraph } from '@/app/admin/customers/actions.part-2'
import { saveCompanyEdielActorAction } from '@/app/admin/companies/[id]/ediel-actions'
import { createCustomerContract } from '@/lib/customer-contracts/db'
import { contractIntervalResolution, FIXED_PRICE_AREA_REQUIRED_MESSAGE, manualPricingBasis, OWN_FEE_LINES_DRAFT_MESSAGE, OWN_FEE_LINES_MESSAGE, SHARES_MISSING_MESSAGE } from '@/lib/customer-contracts/manualPricingBasis'
import { sendOnlineContractSignatureRequest } from '@/lib/customer-contracts/onlineSigning'
import { PRICE_AREA_MISSING_MESSAGE, signingRefusalMessage } from '@/lib/customer-contracts/signingRefusal'
import { normalizeContractPricing } from '@/lib/pricing/contractPricingVersioning'

let db: PGlite, serie = 0
beforeAll(async () => {
  db = await createDatabaseBefore('20991231235959')
  io.db = db
  await prepareServiceRole(db)
  await seed(db, `insert into auth.users(id,email) values ('${REGISTRAR}','ett@person.test');
    insert into user_profiles(id,email,full_name,user_status) values ('${REGISTRAR}','ett@person.test','Person ett','active');
    insert into permissions(key,name,is_active) values ('contracts.create','Skapa avtal',true),('pricing.write','Ändra pris',true) on conflict (key) do nothing;
    insert into admin_users(user_id,role,is_active) values ('${REGISTRAR}','super_admin',true);
    insert into companies(id,name,status,is_active) values ('${CLIENT_A}','Bolag A','active',true);
    update companies set lifecycle_status='active';
    insert into tenant_legal_profiles(company_id,completeness_status,review_required) values ('${CLIENT_A}','complete',false) on conflict (company_id) do update set completeness_status='complete',review_required=false;
    insert into legal_requirement_rules(customer_type,contract_type,channel,required_module_keys,status) select 'both',t,'all',array['general_terms','power_of_attorney'],'active' from unnest(array['fixed','variable_monthly','variable_hourly','variable_quarterly','portfolio','mixed']) t;
    insert into legal_templates(id,module_key,status,name) values ('10000000-0000-4000-8000-000000000901','general_terms','active','Villkor'),('10000000-0000-4000-8000-000000000902','power_of_attorney','active','Fullmakt') on conflict do nothing;
    insert into legal_template_versions(legal_template_id,version_number,title,body,content_sha256,status,locked_at,published_at)
      select id,1,'Villkor','Påhittade villkor',encode(sha256(convert_to('Påhittade villkor','UTF8')),'hex'),'published',now(),now() from (select distinct on (module_key) * from legal_templates where module_key in ('general_terms','power_of_attorney') order by module_key) t`)
  await db.exec(readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8').match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
  // Gallringens register fylls av migreringarna, inte av schemafångsten.
  await seed(db, readFileSync('supabase/migrations/20261001070000_ediel_finance_copy_class_retention.sql', 'utf8').match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  // Bolagets driftsättning prövas i andra prov. Här är bolaget redan klart.
  await db.exec(`alter view platform_go_live_readiness_v rename to riktig_vy;
    create table platform_go_live_readiness_v as select * from riktig_vy where false;
    insert into platform_go_live_readiness_v(company_id,has_actor_setting,has_brp,has_prodat_route,has_utilts_route,has_sender_identity) values ('${CLIENT_A}',true,true,true,true,true);
    grant select on platform_go_live_readiness_v to service_role;
    alter view gridex_tenant_email_dispatch_readiness_v rename to riktig_epostvy;
    create table gridex_tenant_email_dispatch_readiness_v as select * from riktig_epostvy where false;
    insert into gridex_tenant_email_dispatch_readiness_v(company_id,event_key,enabled,template_active,can_send,domain_status,sender_email) values ('${CLIENT_A}','contract.confirmation_sent',true,true,true,'verified','avtal@prov.test')`)
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(() => { io.commands = []; io.sent = []; vi.stubEnv('PUBLIC_SIGNING_BASE_URL', 'https://avtal.prov.test') })

const intake = (values: Record<string, unknown>) => createCustomerGraph({ companyId: CLIENT_A, actorUserId: REGISTRAR, customerType: 'private', firstName: 'Påhittad', lastName: 'Kund' + ++serie,
  email: `kund${serie}@prov.test`, street: 'Provgatan 1', postalCode: '11111', city: 'Ort', country: 'SE', siteType: 'consumption', priceAreaCode: 'SE3', invoiceFeeSek: 0, optionalFeeLines: [], contractStatus: 'pending_signature', ...values } as never)

/** Kunden registreras på riktigt och avtalet görs klart för underskrift. Ger databasens svar. */
async function sign(values: Record<string, unknown>, change = '') {
  await expect(intake(values)).rejects.toThrow('kommandot är sparat')
  await db.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',false),set_config('request.jwt.claim.role','service_role',false)`)
  const result = await register()
  return prepare(result, change)
}
async function register() {
  const { rows: [{ result }] } = await db.query<{ result: { contract_id: string; customer_id: string } }>('select canonical_onboard_customer_graph($1::jsonb) result', [JSON.stringify(io.commands.at(-1))])
  return result
}
async function prepare(result: { contract_id: string; customer_id: string }, change = '') {
  if (change) await seed(db, change.replace('$id', `'${result.contract_id}'`))
  try {
    await db.query(`select gridex_prepare_signature_before_record_retention_v1($1,$2,$3,encode(sha256(convert_to($3::uuid::text,'UTF8')),'hex'),'kund@prov.test',now()+interval '2 days',$4,'internal')`, [CLIENT_A, result.customer_id, result.contract_id, REGISTRAR])
  } catch (error) { const { message, hint } = error as { message: string; hint?: string }; return { message, hinder: (JSON.parse(hint ?? '[]') as Array<{ code: string }>).map(row => row.code).sort(), hint } }
  return (await db.query(`select status,price_area_used,contract_publication_version_id is not null bundet from customer_contracts where id=$1`, [result.contract_id])).rows[0]
}

const fixed = { contractTypeOverride: 'fixed', fixedPriceOrePerKwh: 89.9 }
const signed = { status: 'pending_signature', price_area_used: 'SE3', bundet: true }
it.each([
  ['fast pris', fixed],
  ['månadspris', { contractTypeOverride: 'variable_monthly', spotMarkupOrePerKwh: 5 }],
  ['timpris', { contractTypeOverride: 'variable_hourly', spotMarkupOrePerKwh: 5 }],
  ['kvartspris', { contractTypeOverride: 'variable_quarterly', spotMarkupOrePerKwh: 5 }],
])('%s skrivet för hand går att skicka för underskrift', async (_, values) => {
  expect(await sign(values)).toEqual(signed)
}, 120_000)

it('kunden skriver under på exakt de priser som skrevs in, för sitt elområde', async () => {
  const receipt = async () => (await db.query<{ v: Record<string, unknown> }>(`select jsonb_build_object('fran',s.valid_from,'underlag',s.base_price_components_snapshot,'avgifter',(select jsonb_object_agg(p->>'component_code',p->'amount') from jsonb_array_elements(s.price_components_snapshot) p),'kalla',s.source,'upplosning',s.snapshot_json->'interval_resolution','samma',s.snapshot_json->'price_components'=s.price_components_snapshot and s.snapshot_json->'base_components'=s.base_price_components_snapshot) v
    from contract_price_snapshots s order by s.created_at desc limit 1`)).rows[0].v
  await sign({ ...fixed, monthlyFeeSek: 49, priceAreaCode: 'SE4', contractStartDate: '2027-05-07' })
  expect(await receipt()).toEqual({ fran: '2027-05-07', underlag: [expect.objectContaining({ source_type: 'fixed', price_area: 'SE4', fixed_price_sek_per_kwh: 0.899 })], avgifter: { invoice_fee: 0, monthly_fee: 49 }, kalla: 'signature_prepare', upplosning: 'fixed', samma: true })
  await sign({ contractTypeOverride: 'variable_hourly', spotMarkupOrePerKwh: 5, monthlyFeeSek: 49 })
  expect(await receipt()).toEqual({ fran: expect.any(String), underlag: [expect.objectContaining({ source_type: 'spot', price_area: 'SE3' })], avgifter: { invoice_fee: 0, monthly_fee: 49, spot_markup: 5 }, kalla: 'signature_prepare', upplosning: 'hourly', samma: true })
}, 120_000)

it('saknas något står det i formuläret och ingen kund sparas', async () => {
  const link = { requireContractSigningChoice: true, contractSigningMethod: 'send_for_signing' }
  await expect(intake({ ...fixed, priceAreaCode: null })).rejects.toMatchObject({ fieldErrors: { priceAreaCode: FIXED_PRICE_AREA_REQUIRED_MESSAGE } })
  await expect(intake({ ...fixed, fixedPriceOrePerKwh: 0 })).rejects.toMatchObject({ fieldErrors: { fixedPriceOrePerKwh: expect.stringContaining('större än 0') } })
  await expect(intake({ contractTypeOverride: 'portfolio', ...link })).rejects.toMatchObject({ fieldErrors: { contractTypeOverride: SHARES_MISSING_MESSAGE } })
  await expect(intake({ ...fixed, ...link, optionalFeeLines: [{ label: 'Extra', amount: 10, unit: 'sek' }] })).rejects.toMatchObject({ fieldErrors: { optionalFeeLines: OWN_FEE_LINES_MESSAGE } })
  expect(io.commands).toEqual([])
  // Utkast av portföljavtal och rörligt pris utan elområde går att spara som förut.
  await expect(intake({ contractTypeOverride: 'portfolio' })).rejects.toThrow('kommandot är sparat')
  await expect(intake({ contractTypeOverride: 'variable_hourly', spotMarkupOrePerKwh: 5, priceAreaCode: null })).rejects.toThrow('kommandot är sparat')
})

it('ett äldre avtal utan uppgifterna nekas fortfarande, och skälen visas på svenska', async () => {
  const old = await sign(fixed, `update customer_contracts set price_snapshot=price_snapshot-'interval_resolution'-'base_components' where id=$id`)
  expect(old).toMatchObject({ message: 'one_off_publication_refused', hinder: ['fixed_price_area_missing', 'resolution_missing'] })
  const text = signingRefusalMessage(old as never)!
  expect(text).toContain('Det fasta priset saknas för kundens elområde.')
  expect(text).toContain('räknas per månad, timme eller kvart')
  expect(text).not.toMatch(/snapshot|immutable|_|länkens läge/)
}, 120_000)

it('ett utkast med egna tillägg kan inte skickas utan att tilläggen följer med', async () => {
  expect(await sign({ ...fixed, optionalFeeLines: [{ label: 'Extra', amount: 10, unit: 'sek' }] })).toMatchObject({ message: expect.stringMatching(/Ogiltig prismodell|one_off_publication_refused/) })
}, 120_000)

it('okända svar blir aldrig ett påhittat skäl', () => {
  expect(signingRefusalMessage(null)).toBeNull()
  expect(signingRefusalMessage({ message: 'timeout' })).toBeNull()
  expect(signingRefusalMessage({ message: 'one_off_publication_refused', details: 'nytt_hinder' })).toContain('ett hinder som inte kan visas här')
})

it('upplösningen är densamma som prislistans för varje avtalstyp, och mixavtal gissas aldrig', () => {
  for (const contractType of ['fixed', 'variable_monthly', 'variable_hourly', 'variable_quarterly', 'portfolio'] as const) {
    const { snapshot } = normalizeContractPricing({ name: 'Mall', contractType, customerType: 'private', priceAreas: 'SE3', companyId: CLIENT_A, fixedPriceOrePerKwh: 80, portfolioId: '10000000-0000-4000-8000-000000000001' } as never)
    expect(contractIntervalResolution(contractType)).toBe(snapshot.interval_resolution)
  }
  expect(contractIntervalResolution('mixed')).toBeNull()
  expect(contractIntervalResolution('mixed', 'hourly')).toBe('hourly')
  expect(manualPricingBasis({ contractType: 'fixed', fixedPriceOrePerKwh: null, priceArea: 'SE3' })).toEqual({})
  expect(manualPricingBasis({ contractType: 'fixed', fixedPriceOrePerKwh: 80, priceArea: 'NO1' })).toEqual({})
  expect(manualPricingBasis({ contractType: 'variable_hourly', spotMarkupOrePerKwh: 5, priceArea: null })).toEqual({})
  expect(manualPricingBasis({ contractType: 'mixed', mixedInterval: 'hourly', priceArea: 'SE3' })).toEqual({ interval_resolution: 'hourly' })
})

it.each([['fixed', { fixedPriceOrePerKwh: 89.9 }], ['variable_hourly', { spotMarkupOrePerKwh: 5 }]])('kundkortet: ett eget avtal (%s) binds direkt', async (contractType, prices) => {
  await expect(intake({ ...fixed, existing: true })).rejects.toThrow('kommandot är sparat')
  const { customer_id, contract_id } = await register()
  const { site_id } = (await db.query<{ site_id: string }>('select coalesce(customer_site_id,site_id) site_id from customer_contracts where id=$1', [contract_id])).rows[0]
  const contract = await createCustomerContract({ companyId: CLIENT_A, customerId: customer_id, siteId: site_id, sourceType: 'manual_override', energyDirection: 'consumption', status: 'pending_signature',
    contractName: 'Eget avtal', contractType, invoiceFeeSek: 0, vatRate: 0.25, actorUserId: REGISTRAR, overrideReason: 'Prov', ...prices } as never)
  expect(contract).toMatchObject({ status: 'pending_signature', contract_publication_version_id: expect.any(String), price_area_used: 'SE3' })
}, 120_000)

/** Ett nytt påhittat organisationsnummer med rätt kontrollsiffra. */
const orgNumber = () => {
  const base = '556' + String(900000 + serie)
  const sum = [...base].reduce((total, digit, index) => { const n = Number(digit) * (index % 2 ? 1 : 2); return total + (n > 9 ? n - 9 : n) }, 0)
  return base + (10 - sum % 10) % 10
}
/** Kunden registreras och länken skickas som när handläggaren trycker på Skicka. */
async function draft(values: Record<string, unknown>) {
  await expect(intake(values)).rejects.toThrow('kommandot är sparat')
  await db.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',false),set_config('request.jwt.claim.role','service_role',false)`)
  return register()
}
const send = (who: { contract_id: string; customer_id: string }) => sendOnlineContractSignatureRequest({ companyId: CLIENT_A, customerId: who.customer_id, contractId: who.contract_id, recipientEmail: `kund${serie}@prov.test`, actorUserId: REGISTRAR })
type Stored = { status: string; area: string | null; version: string | null; snapshot: string | null; basis: unknown[] | null; fees: Record<string, number> | null }
const stored = async (id: string) => (await db.query<Stored>(`select c.status,c.price_area_used area,c.contract_product_version_id version,c.contract_price_snapshot_id snapshot,s.base_price_components_snapshot basis,
  (select jsonb_object_agg(p->>'component_code',p->'amount') from jsonb_array_elements(s.price_components_snapshot) p) fees from customer_contracts c left join contract_price_snapshots s on s.id=c.contract_price_snapshot_id where c.id=$1`, [id])).rows[0]
const setArea = (contract: string, area: string) => seed(db, `update customer_sites set price_area_code='${area}' where id=(select coalesce(customer_site_id,site_id) from customer_contracts where id='${contract}')`)

it('rörligt pris utan elområde nekas tills elområdet finns, och får då hela priset i kvittot', async () => {
  const hourly = { contractTypeOverride: 'variable_hourly', spotMarkupOrePerKwh: 5, monthlyFeeSek: 49, priceAreaCode: null }
  const who = await draft(hourly)
  await expect(send(who)).rejects.toThrow(PRICE_AREA_MISSING_MESSAGE)
  expect(PRICE_AREA_MISSING_MESSAGE).toContain('Öppna sedan avtalet, spara det och skicka igen.')
  expect(await stored(who.contract_id)).toMatchObject({ snapshot: null, version: null })
  expect(io.sent).toEqual([])
  await setArea(who.contract_id, 'SE2')
  // Databasen själv släpper inte fram ett avtal utan prisrader, även om elområdet nu finns.
  expect(await prepare(who)).toMatchObject({ message: 'one_off_publication_refused', hinder: expect.arrayContaining(['resolution_missing']) })
  await send(who)
  expect(await stored(who.contract_id)).toEqual({ status: 'pending_signature', area: 'SE2', version: expect.any(String), snapshot: expect.any(String),
    basis: [expect.objectContaining({ source_type: 'spot', price_area: 'SE2' })], fees: { invoice_fee: 0, monthly_fee: 49, spot_markup: 5 } })
}, 120_000)

it.each([['business', 'Påhittat AB'], ['association', 'Påhittad förening']])('ett %s med handskrivet pris får sin länk', async (customerType, companyName) => {
  const who = await draft({ ...fixed, monthlyFeeSek: 49, customerType, companyName, orgNumber: orgNumber() })
  expect(await stored(who.contract_id)).toMatchObject({ version: null })
  await send(who)
  expect(await stored(who.contract_id)).toMatchObject({ version: expect.any(String), fees: { monthly_fee: 49, invoice_fee: 0 } })
  expect(io.sent).toHaveLength(1)
}, 120_000)

it.each([
  [fixed, 'fixed', 89.9],
  [{ contractTypeOverride: 'variable_hourly', spotMarkupOrePerKwh: 5 }, 'spot', null],
] as const)('föreningens %s kan skickas igen efter avbruten köläggning', async (price, source, ore) => {
  const who = await draft({ ...price, monthlyFeeSek: 49, customerType: 'association', companyName: 'Provförening', orgNumber: orgNumber() })
  const before = await stored(who.contract_id)
  const offers = async () => (await db.query('select id from contract_offers where company_id=$1 order by id', [CLIENT_A])).rows
  const previous = await offers()
  // Ett fel efter att priset har förberetts, innan någon länk har kunnat skickas.
  await db.exec(`create function pg_temp.abort_signature() returns trigger language plpgsql as $$
    begin raise exception 'avbruten köläggning'; end $$;
    create trigger abort_signature before insert on customer_contract_signature_requests
      for each row execute function pg_temp.abort_signature()`)
  try {
    await expect(send(who)).rejects.toThrow()
    expect(io.sent).toEqual([])
  } finally {
    await db.exec('drop trigger abort_signature on customer_contract_signature_requests; drop function pg_temp.abort_signature()')
  }
  expect(await stored(who.contract_id)).toEqual(before)
  expect(await offers()).toEqual(previous)
  await send(who)
  expect(await stored(who.contract_id)).toMatchObject({
    version: expect.any(String), snapshot: expect.any(String),
    fees: { monthly_fee: 49, invoice_fee: 0, ...(source === 'spot' ? { spot_markup: 5 } : {}) },
    basis: [expect.objectContaining({ source_type: source, price_area: 'SE3', ...(ore ? { fixed_price_sek_per_kwh: ore / 100 } : {}) })],
  })
  expect(io.sent).toHaveLength(1)
  expect(await offers()).toHaveLength(previous.length + 1)
}, 120_000)

/** Kunden skriver under med länken, levereras hela maj 2027 och får 744 mätta timmar med 1 kWh. Avtalets kvitto är det som skapades vid underskriften. */
async function signedMonth(who: { contract_id: string; customer_id: string }) {
  const token = /sign\/contract\/([a-f0-9]{64})/.exec(JSON.stringify(io.sent.at(-1)))![1]
  await db.query(`select gridex_finalize_customer_contract_signature_v4(encode(sha256(convert_to($1,'UTF8')),'hex'),'ip-summa','Provläsare','192.0.2.8',true,'{supplier_switch,facility_information_lookup}','ops_online_poa_v1',null,'{"payment_obligation":{"version":"payment_obligation_v1","accepted":true}}')`, [token])
  const [point, period, message] = [1, 2, 3].map(() => crypto.randomUUID())
  const scope = `'${CLIENT_A}','${who.customer_id}'`
  await seed(db, `insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,measurement_type,price_area_code) select '${point}',${scope},site_id,site_id,'7359990000000${String(10000 + serie)}','consumption',price_area_used from customer_contracts where id='${who.contract_id}';
    update customer_contracts set metering_point_id='${point}',status='active' where id='${who.contract_id}';
    insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,status,start_date) values('${period}',${scope},'${point}','${who.contract_id}','active','2027-05-01');
    insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,raw_payload,message_received_at) values('${message}','${CLIENT_A}','inbound','UTILTS','E66','test','UNH+1+UTILTS:D:02B:UN:E5SE5A''','2027-06-01');
    create temp table timmar as select gen_random_uuid() v,gen_random_uuid() n,h from generate_series(timestamptz '2027-04-30 22:00Z',timestamptz '2027-05-31 21:00Z',interval '1 hour') h;
    insert into metering_values(id,company_id,customer_id,metering_point_id,value_kwh,period_start,period_end,read_at,canonical_dedupe_key,source_message_id,source_transaction_id)
      select v,${scope},'${point}',1,h,h+interval '1 hour',h+interval '1 hour',v::text,'${message}','TX1' from timmar;
    insert into normalized_metering_values(id,company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,source_transaction_reference,billing_status,billing_gate_status,billing_gate_snapshot,product_code,direction)
      select n,${scope},c.site_id,'${point}','${period}',h,h+interval '1 hour',1,'ediel_utilts','${message}',v,'TX1','billable','eligible','{"status":"eligible"}','8716867000030','consumption' from customer_contracts c,timmar where c.id='${who.contract_id}';
    insert into metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference) select '${CLIENT_A}',v,n,'${message}','TX1' from timmar;
    drop table timmar`)
  // Mätvärdenas ursprung och leveransens kvalificering har egna prov, så de två svaren är givna här som i de andra fakturaproven.
  await db.exec(`create or replace function gridex_received_sources.billing_supply_basis_v1(p_company_id uuid,p_period_id uuid,p_start timestamptz,p_end timestamptz) returns jsonb language sql as $f$ select '{"qualified":true}'::jsonb $f$;
    create or replace function gridex_billing_source.bases_v1(p_company uuid,p_values uuid[],p_precision boolean,p_capture boolean) returns jsonb language sql as $f$ select coalesce(jsonb_agg(jsonb_build_object('b',jsonb_build_object('qualified',true,'quality',null,'qualityEstablished',true,
      'productCode',n.product_code,'registerCode',n.register_code,'version',1,'reason',null,'normalizedValueId',n.id,'sourceMessageId',n.source_message_id,'quantityType','136','quantityKwh',gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))) order by v.i),'[]')
      from unnest(p_values) with ordinality v(id,i) join public.normalized_metering_values n on n.id=v.id $f$`)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const made = await generateBillingUnderlaysForMonth({ companyId: CLIENT_A, customerId: who.customer_id, meteringPointId: point, billingMonth: '2027-05', createdBy: REGISTRAR })
  expect(made.results).toEqual([expect.objectContaining({ status: 'ready_for_pricing' })])
  const { calculatePricingPreviewForUnderlay } = await import('@/lib/pricing/engine')
  return calculatePricingPreviewForUnderlay({ companyId: CLIENT_A, billingUnderlayId: made.results[0].underlayId!, persist: false })
}

it('priset och avgifterna kunden skrev under på blir fakturans rader, var och en en gång', async () => {
  const who = await draft({ ...fixed, monthlyFeeSek: 49, variableFeeOrePerKwh: 3, priceAreaCode: 'SE4', contractStartDate: '2027-05-01', personalNumber: '199001011239' })
  await send(who)
  const invoice = await signedMonth(who)
  expect(await stored(who.contract_id)).toMatchObject({ fees: { monthly_fee: 49, variable_fee: 3, invoice_fee: 0 } })
  expect(invoice.errors).toEqual([])
  expect(invoice.lines.map(line => [line.description, line.quantity, line.unit, line.unitPriceExVat, line.amountExVat])).toEqual([
    ['Fast pris (100 %)', 744, 'kWh', 0.899, 668.86], ['Månadsavgift', 1, 'månad', 49, 49], ['Rörlig avgift', 744, 'kWh', 0.03, 22.32],
  ])
  expect([invoice.totalExVat, invoice.totalIncVat]).toEqual([740.18, 925.23])
}, 120_000)

it('ett företags avtal som saknar version men är knutet till en prislista nekas fortfarande', async () => {
  const who = await draft({ ...fixed, customerType: 'business', companyName: 'Påhittat AB', orgNumber: orgNumber() })
  await seed(db, `update customer_contracts set price_plan_version_id=gen_random_uuid() where id='${who.contract_id}'`)
  await expect(send(who)).rejects.toThrow('Avtalsutkastet är äldre')
  expect(io.sent).toEqual([])
}, 120_000)

it('ett utkast som inte blir rätt av att sparas får rådet att skapa ett nytt avtal', async () => {
  const lines = await draft({ ...fixed, optionalFeeLines: [{ label: 'Extra', amount: 10, unit: 'sek' }] })
  await expect(send(lines)).rejects.toThrow(OWN_FEE_LINES_DRAFT_MESSAGE)
  expect(OWN_FEE_LINES_DRAFT_MESSAGE).toContain('Skapa ett nytt avtal')
  const locked = await draft(fixed)
  await seed(db, `update customer_contracts set contract_price_snapshot_id=gen_random_uuid(),price_snapshot=price_snapshot-'base_components' where id='${locked.contract_id}'`)
  const text = await send(locked).then(() => '', (error: Error) => error.message)
  expect(text).toContain('Det fasta priset saknas för kundens elområde. Det går inte att rätta i det här avtalet. Skapa ett nytt avtal.')
  expect(text).not.toContain('spara')
  // Ett vanligt utkast får fortfarande rådet att öppna och spara.
  expect(signingRefusalMessage({ message: 'Ogiltig prismodell.' })).toContain('Öppna avtalet, kontrollera uppgifterna och spara.')
  expect(io.sent).toEqual([])
}, 120_000)

const pressed = (action: Promise<unknown>) => action.then(() => '', (error: { url?: string }) => { if (!error.url) throw error; return decodeURIComponent(error.url) })
const fields = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
const logged = async (action: string) => (await db.query<{ entity_id: string }>('select entity_id from audit_logs where action=$1', [action])).rows.map(row => row.entity_id)

it('loggen skrivs när en ny gemensam brevlåda sparas och när villkoren kontrolleras', async () => {
  const { saveSharedMailboxProfileAction } = await import('@/app/admin/inbound-mail/actions')
  await saveSharedMailboxProfileAction(fields({ environment: 'test', mailbox_name: 'Prov', email_address: 'prov@brev.test', imap_host: 'imap.prov.test', username: 'prov', secret_reference: 'env:EDIEL_IMAP_PASS' }))
  expect(await logged('SUPERADMIN_SHARED_EDIEL_MAILBOX_SAVED')).toEqual([(await db.query<{ id: string }>('select id from ediel_mailboxes')).rows[0].id])
  const { seedDefaultLegalPackageAction } = await import('@/app/admin/companies/[id]/legal-actions')
  expect(await pressed(seedDefaultLegalPackageAction(fields({ company_id: CLIENT_A })))).toContain('?success=')
  expect(await logged('CANONICAL_LEGAL_TEMPLATES_VALIDATED_FOR_TENANT')).toEqual([CLIENT_A])
  const { copyPublishedTemplatesToTenantsAction } = await import('@/app/admin/platform/legal-templates/actions')
  expect(await pressed(copyPublishedTemplatesToTenantsAction(fields({ company_ids: CLIENT_A })))).toContain('success=')
  expect(await logged('CANONICAL_LEGAL_TEMPLATES_VALIDATED_FOR_TENANTS')).toEqual(['system'])
}, 60_000)

it('loggen skrivs när bolagets Ediel-uppgifter sparas', async () => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ company_id: CLIENT_A, environment: 'test', actor_role: 'supplier', ediel_id: '12345', is_active: 'on' })) data.set(key, value)
  const url = await saveCompanyEdielActorAction(data).then(() => '', (error: { url?: string }) => { if (!error.url) throw error; return decodeURIComponent(error.url) })
  expect(url).toContain('?success=')
  expect((await db.query(`select entity_id,company_id from audit_logs where action='SUPERADMIN_EDIEL_ACTOR_SETTINGS_SAVED'`)).rows).toEqual([{ entity_id: CLIENT_A, company_id: CLIENT_A }])
}, 60_000)
