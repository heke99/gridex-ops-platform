// Ägarbeslut 2027-01-02: bolagets ägare och bolagsansvariga skapar egna avtal och skickar dem för underskrift.
// Kundtjänst registrerar nya kunder med avtal från prislistan och skickar avtalet. Ingen når ett annat bolag.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, configureSupplyFixture, principals } from './helpers/agentSupplyChain'
import { id, quietly, smtpEnvironment } from './helpers/supplyReceptionStack'
import { newCompany, registrar } from './helpers/customerStartCatalog'
import { installJourneyMigrations } from './helpers/collection13Journey'
import { publishContractVersionAction, saveContractOfferAction } from '@/app/admin/contracts/actions'
import { sendContractSignatureLinkAction } from '@/app/admin/customers/[id]/contracts/[contractId]/signature/actions'
import { createCustomerAction } from '@/app/admin/customers/actions.part-3'
import { previewCustomerImportAction } from '@/app/admin/customers/actions.part-4'
import { createCustomerFromWebsiteApplicationAction } from '@/app/admin/website-applications/actions'
import { mergeCustomersAction } from '@/app/admin/customers/duplicates/actions'
import { listIntakeGridOwners, listIntakePriceAreas } from '@/lib/grid-owners/intakeGridOwners'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { initialIntakeActionState } from '@/app/admin/customers/actionState'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { listContractOffers } from '@/lib/customer-contracts/db'

const blocked = vi.hoisted(() => vi.fn(async () => { throw Error('Extern leverans förbjuden') }))
const matching = vi.hoisted(() => ({ hideNext: false }))
vi.mock('@/lib/customers/matchingService', async (original) => {
  const real = await original<typeof import('@/lib/customers/matchingService')>()
  return { ...real, matchCustomerIdentity: async (input: Parameters<typeof real.matchCustomerIdentity>[0]) => {
    const result = await real.matchCustomerIdentity(input)
    if (!matching.hideNext) return result
    matching.hideNext = false
    return { ...result, candidates: [] }
  } }
})
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: blocked }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(Error(decodeURIComponent(url.replaceAll('+', ' '))), { url }) },
  unstable_rethrow: (e: { url?: string }) => { if (e?.url) throw e },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
vi.mock('@/lib/errors/safeActionErrors', async original => {
  const real = await original<typeof import('@/lib/errors/safeActionErrors')>()
  return { ...real, toSafeContractErrorPersisted: async (error: unknown) => 'Fel: ' + ((error as Error).message ?? JSON.stringify(error)) }
})
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-02' })
const path = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
const A = { id: id(4500), actor: id(4504), key: 'Provel', n: 1 as const, brp: '52005', ediel: '42005', grid: id(4501), route: id(4502), profile: id(4503) }
const B = { id: id(4600), actor: id(4604), key: 'Provel B', n: 2 as const, brp: '52006', ediel: '42006', grid: id(4601), route: id(4602), profile: id(4603) }
const OWNER = id(4701), AGENT = id(4702), MANAGER = id(4703), BOTH = id(4704)
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await stack.db().query<T>(sql, params)).rows
const outcome = (run: Promise<unknown>) => run.then(value => value as { message?: string }, error => error as Error)

async function member(user: string, grants: Array<[string, string]>) {
  const db = stack.db()
  await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [user, user.slice(-4) + '@example.invalid'])
  await db.query(`insert into user_profiles(id,email,full_name,user_status,must_change_password) values ($1,$2,'Prov','active',false)`, [user, user.slice(-4) + '@example.invalid'])
  for (const [company, role] of grants) await quietly(db, `
    insert into company_memberships(user_id,company_id,status,is_active,accepted_at,role_key,membership_role)
      values ('${user}','${company}','active',true,'2026-10-28','${role}','${role.startsWith('customer_service') ? 'support' : role}');
    insert into user_roles(company_id,user_id,role,role_id,status,is_active)
      select '${company}','${user}',key,id,'active',true from roles where key='${role}'`)
}

beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  vi.stubEnv('PUBLIC_SIGNING_BASE_URL', 'https://example.invalid')
  let time = Date.parse('2026-10-28T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++time)
  try {
    await chain.start({ journey: true })
    const db = stack.db()
    await db.exec('grant usage on schema extensions to service_role')
    await db.exec(path('20260819070622_pr164_review_remediation_v2').match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
    await db.exec(path('20260802203000_canonical_runtime_consistency_hardening').match(/insert into public\.canonical_tenant_access_role_mapping[\s\S]*?;/i)![0])
    await db.exec(readFileSync('scripts/sql/staff-native-role-catalog-fixture.sql', 'utf8'))
    await db.exec("insert into roles(key,name,scope,is_active) values ('owner','Ägare','company',true),('customer_service_manager','Chef','company',true) on conflict (key) do nothing")
    await db.exec(path('20260522_customer_flow_access_repair'))
    await db.exec(path('20260924003708_communication_permission_registry_completion'))
// Rättigheterna finns i drift sedan tidigare. Schemaexporten har inga rader.
    await db.exec("insert into permissions(key,name,is_active) values ('contracts.read','Läsa avtal',true),('contracts.write','Ändra avtal',true),('pricing.read','Läsa pris',true),('pricing.write','Ändra pris',true) on conflict (key) do nothing")
    // I drift har ägaren bolagsansvarigs rader och kundtjänst sin rolls rader sedan tidigare. Avtals- och prisrätterna kommer bara från migreringen.
    for (const [role, source] of [['owner', 'company_admin'], ['customer_service_agent', 'customer_service_agent'], ['customer_service_manager', 'customer_service_manager']]) {
      await db.query(`insert into role_permissions(role_id,role_key,permission_id,permission_key,effect) select r.id,r.key,p.id,p.key,'allow' from roles r join permissions p on p.key = any($2)
        where r.key=$1 and not exists (select from role_permissions x where x.role_id=r.id and x.permission_id=p.id)`,
        [role, getRoleProfilePermissions(source).filter(key => !/^(contracts|pricing)\./.test(key))])
    }
    await installJourneyMigrations(db)
    await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'registrering@example.invalid',now())", [registrar])
    await db.query("insert into user_profiles(id,email,user_status,must_change_password) values ($1,'registrering@example.invalid','active',false)", [registrar])
    await db.query("insert into admin_users(user_id,role,is_active) values ($1,'super_admin',true)", [registrar])
    for (const c of [A, B]) {
      await newCompany(db, c.id, c.actor, c.n)
      await db.query("update company_email_settings set verification_status='verified',verified_at=now(),sender_mode='verified_domain',readiness_status='ready' where company_id=$1", [c.id])
      await configureSupplyFixture(db, c, 'file_export')
      await quietly(db, `update companies set status='active',is_active=true,operating_environment='test',lifecycle_status='active',is_paused=false where id='${c.id}';
        insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on)
        values ('${c.id}','test','${principals[0].actor}','ediel_transport_agent',true,'2025-01-01','EDI-${c.ediel}','2025-01-01','{electricity_supplier}','2025-01-01')`)
    }
    await member(OWNER, [[A.id, 'owner']])
    await member(AGENT, [[A.id, 'customer_service_agent']])
    await member(MANAGER, [[A.id, 'customer_service_manager']])
    await member(BOTH, [[A.id, 'owner'], [B.id, 'customer_service_manager']])
    await quietly(db, `
      insert into tenant_legal_profiles(company_id,completeness_status,review_required) select id,'complete',false from companies on conflict(company_id) do update set completeness_status='complete',review_required=false;
      insert into legal_requirement_rules(customer_type,contract_type,channel,required_module_keys,status) select 'both',t,'all',array['general_terms','power_of_attorney'],'active'
        from unnest(array['fixed','variable_monthly','variable_hourly','variable_quarterly']) t;
      insert into legal_templates(id,module_key,status,name) values ('${id(6441)}','general_terms','active','Villkor'),('${id(6442)}','power_of_attorney','active','Fullmakt') on conflict do nothing;
      insert into legal_template_versions(legal_template_id,version_number,title,body,content_sha256,status,locked_at,published_at)
        select id,1,name,'Påhittade villkor',encode(sha256(convert_to('Påhittade villkor','UTF8')),'hex'),'published',now(),now() from legal_templates where module_key in ('general_terms','power_of_attorney')`)
    await db.exec(`alter view platform_go_live_readiness_v rename to riktig_vy;
      create table platform_go_live_readiness_v as select * from riktig_vy where false;
      insert into platform_go_live_readiness_v(company_id,has_actor_setting,has_brp,has_prodat_route,has_utilts_route,has_sender_identity) select id,true,true,true,true,true from companies;
      grant select on platform_go_live_readiness_v to service_role;
      alter view gridex_tenant_email_dispatch_readiness_v rename to riktig_epostvy;
      create table gridex_tenant_email_dispatch_readiness_v as select * from riktig_epostvy where false;
      insert into gridex_tenant_email_dispatch_readiness_v(company_id,event_key,enabled,template_active,can_send,domain_status,sender_email)
        select company_id,e,true,true,true,'verified',sender_email from company_email_settings, unnest(array['contract.confirmation_sent','contract.signature_requested']) e where company_id in ('${A.id}','${B.id}');
      grant select on gridex_tenant_email_dispatch_readiness_v to service_role`)
  } finally { clock.mockRestore() }
}, 600_000)
afterAll(async () => {
  await stack.stop()
  vi.unstubAllEnvs()
  expect(blocked).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

const TYPES = ['fixed', 'variable_monthly', 'variable_hourly', 'variable_quarterly'] as const
type Type = (typeof TYPES)[number]
function offerForm(company: string, name: string, offerId?: string) {
  const form = new FormData()
  for (const [k, v] of Object.entries({
    company_id: company, name, contract_type: 'fixed', customer_type: 'both', fixed_price_ore_per_kwh: '117', monthly_fee_sek: '30', invoice_fee_sek: '0',
    price_areas: 'SE3', commercial_components_json: '[]', invoice_delivery_methods_json: '["email"]', default_binding_months: '0', default_notice_months: '1',
    price_options_json: JSON.stringify([{
      price_option_reference: 'standard', option_code: 'standard', customer_name: name, customer_type: 'both', default: true, selection_required: false,
      internal_description: null, contract_type: 'fixed', binding_months: 0, notice_months: 1, auto_renew_enabled: false, renewal_term_months: null,
      valid_from: null, valid_to: null, earliest_start_date: null, latest_start_date: null, status: 'active', sort_order: 0, version_number: 1,
      area_prices: [{ price_row_reference: 'standard_se3', price_area: 'SE3', amount: 117, unit: 'ore_per_kwh', vat_treatment: 'standard', valid_from: null, valid_to: null, metadata: {} }], metadata: {},
    }]),
    ...(offerId ? { id: offerId } : {}),
  })) form.set(k, v)
  return form
}
const save = (company: string, name: string, offerId?: string) => outcome(saveContractOfferAction({ status: 'idle', message: null }, offerForm(company, name, offerId)))
function publish(company: string, offer: string) {
  const form = new FormData()
  form.set('company_id', company); form.set('id', offer)
  return outcome(publishContractVersionAction(form))
}

let customers = 0
function gs1(n: number) {
  const body = '73599988800' + String(1000 + n).padStart(6, '0')
  const sum = [...body].reduce((total, digit, i) => total + Number(digit) * (i % 2 === 0 ? 3 : 1), 0)
  return body + (10 - sum % 10) % 10
}
function person(n: number) {
  const body = '900101' + String(200 + n).padStart(3, '0')
  const sum = [...body].reduce((total, digit, i) => { const v = Number(digit) * (i % 2 === 0 ? 2 : 1); return total + (v > 9 ? v - 9 : v) }, 0)
  return '19' + body + (10 - sum % 10) % 10
}
type Price = { offer: string } | { type: Type }
function intakeForm(company: typeof A | typeof B, price: Price, extra: Record<string, string> = {}) {
  const point = gs1(++customers), email = point + '@example.invalid'
  const form = new FormData()
  for (const [k, v] of Object.entries({
    companyId: company.id, intakeFlowType: 'switch', customerType: 'private', firstName: 'Syntetisk', lastName: 'Kund' + customers,
    personalNumber: person(customers), email, street: 'Provgatan ' + customers, postalCode: '12345', city: 'Provstad', country: 'SE',
    facilityId: point, meterPointId: point, gridAreaCode: 'TES', gridOwnerId: company.grid, priceAreaCode: 'SE3',
    requestedStartMode: 'specific_date', contractStartDate: new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10), contractSigningMethod: 'draft',
    ...('offer' in price ? { contractOfferId: price.offer } : {
      contractTypeOverride: price.type, overrideReason: 'Provavtal', monthlyFeeSek: '30', invoiceFeeSek: '0',
      ...(price.type === 'fixed' ? { fixedPriceOrePerKwh: '117' } : { spotMarkupOrePerKwh: '5' }),
    }),
    ...extra,
  })) form.set(k, v)
  return { form, email }
}
async function register(company: typeof A | typeof B, price: Price, extra: Record<string, string> = {}) {
  const { form, email } = intakeForm(company, price, extra)
  const result = await createCustomerAction(initialIntakeActionState, form)
  expect(result.status, JSON.stringify(result)).toBe('success')
  const sign = new FormData()
  sign.set('customer_id', result.createdCustomerId!)
  sign.set('contract_id', result.createdContractId!)
  sign.set('signature_command_id', randomUUID())
  sign.set('recipient_email', email)
  return { result, customer: result.createdCustomerId!, contract: result.createdContractId!, send: () => outcome(sendContractSignatureLinkAction(sign)) }
}
const requests = async (contract: string) => (await rows('select 1 from customer_contract_signature_requests where customer_contract_id=$1', [contract])).length

it.each([['ägare', OWNER], ['bolagsansvarig', A.actor]])('%s skapar avtal, tar det i bruk och skickar både prislista och eget pris', async (name, user) => {
  stack.signIn(user, A.id)
  const saved = await save(A.id, 'Fast pris ' + name)
  expect(saved.message).toContain('edit_offer=')
  const offer = new URL((saved as Error & { url: string }).url, 'http://localhost').searchParams.get('edit_offer')!
  expect((await listContractOffers({ companyId: A.id, activeOnly: true })).some(row => row.id === offer)).toBe(false)
  expect((await publish(A.id, offer)).message).toContain('success=')
  expect((await listContractOffers({ companyId: A.id, activeOnly: true })).some(row => row.id === offer)).toBe(true)
  expect(await listContractOffers({ companyId: B.id, activeOnly: true })).toEqual([])
  const listed = await register(A, { offer })
  expect((await listed.send()).message).toContain('sent=1')
  expect(await requests(listed.contract)).toBe(1)
  for (const type of TYPES) {
    const own = await register(A, { type })
    expect((await own.send()).message, type).toContain('sent=1')
    expect(await requests(own.contract), type).toBe(1)
  }
}, 300_000)

it.each([['kundtjänst', AGENT], ['kundtjänstchef', MANAGER]])('%s skickar sparade avtal men får inte skapa avtal eller skicka eget pris', async (_name, user) => {
  stack.signIn(user, A.id)
  const before = await rows('select id from contract_offers')
  expect((await save(A.id, 'Otillåtet')).message).not.toContain('edit_offer=')
  const [offer] = await listContractOffers({ companyId: A.id, activeOnly: true })
  expect((await publish(A.id, offer.id)).message).toContain('error=')
  expect(await rows('select id from contract_offers')).toEqual(before)
  // Chefen kan som förut spara ett utkast med eget pris. Ingen av dem får skicka det.
  stack.signIn(MANAGER, A.id)
  const own = await register(A, { type: 'fixed' })
  const listed = await register(A, { offer: offer.id })
  stack.signIn(user, A.id)
  expect((await own.send()).message).toContain('Bolagets ägare eller en bolagsansvarig behöver först färdigställa')
  expect(await requests(own.contract)).toBe(0)
  expect((await listed.send()).message).toContain('sent=1')
}, 300_000)

it('ägarens rätt i ett bolag gäller inte i ett annat, inte ens för den som har en annan roll där', async () => {
  const [offer] = await listContractOffers({ companyId: A.id, activeOnly: true })
  // Plattformens mall är ett avtal utan bolag.
  const template = '00000000-0000-4000-8000-00000000f001'
  await stack.db().exec(`set session_replication_role=replica;
    insert into contract_offers select (jsonb_populate_record(o, jsonb_build_object('id','${template}','company_id',null,'slug','plattformsmall','lifecycle_status','draft'))).* from contract_offers o where id='${offer.id}';
    set session_replication_role=origin`)
  const before = await rows('select id,company_id,updated_at from contract_offers order by id')
  expect(before.some(row => row.id === template && row.company_id === null)).toBe(true)
  for (const [user, selected, target] of [[OWNER, A.id, B.id], [BOTH, A.id, B.id], [BOTH, B.id, B.id], [BOTH, B.id, A.id]] as const) {
    stack.signIn(user, selected)
    expect((await save(target, 'Fel bolag')).message, selected + target).not.toContain('edit_offer=')
    expect((await publish(target, offer.id)).message, selected + target).toContain('error=')
  }
  // Ett annat bolags avtal och en mall utan bolag går inte att ändra via det egna bolaget.
  stack.signIn(B.actor, B.id)
  for (const foreign of [offer.id, template]) {
    expect((await save(B.id, 'Övertaget', foreign)).message).toContain('hittades inte')
    expect((await publish(B.id, foreign)).message).toContain('error=')
  }
  expect(await rows('select id,company_id,updated_at from contract_offers order by id')).toEqual(before)
  // Eget pris i bolag B skickas inte med ägarens rätt från bolag A.
  stack.signIn(BOTH, B.id)
  const own = await register(B, { type: 'fixed' })
  expect((await own.send()).message).toContain('färdigställa')
  expect(await requests(own.contract)).toBe(0)
}, 300_000)

const org = (n: number) => {
  const body = '556900' + String(100 + n).padStart(3, '0')
  const sum = [...body].reduce((total, digit, i) => { const v = Number(digit) * (i % 2 === 0 ? 2 : 1); return total + (v > 9 ? v - 9 : v) }, 0)
  return body + (10 - sum % 10) % 10
}
const business = (n: number) => ({ customerType: 'business', firstName: '', lastName: '', personalNumber: '', companyName: 'Provföretaget ' + n + ' AB', orgNumber: org(n) })
const moveIn = () => ({ intakeFlowType: 'move_in', requestedStartMode: '', moveInDate: new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10) })

it.each([['kundtjänst', AGENT], ['kundtjänstchef', MANAGER]])('%s registrerar privatkund och företag, byte och inflytt, och skickar avtalet', async (name, user) => {
  stack.signIn(user, A.id)
  const [offer] = await listContractOffers({ companyId: A.id, activeOnly: true })
  await expect(requireAdminPageKeyAccess('customers.intake')).resolves.toMatchObject({ userId: user })
  // Samma val i formuläret som bolagsansvarig får. Provmiljön har inget nätägarregister.
  const choices = async (actor: string) => { stack.signIn(actor, A.id); return [await listIntakeGridOwners(A.id, actor), await listIntakePriceAreas(A.id, actor)] }
  const expected = await choices(A.actor)
  expect(await choices(user)).toEqual(expected)
  const step = user === AGENT ? 0 : 2
  for (const [label, extra] of [['privat byte', {}], ['privat inflytt', moveIn()], ['företag byte', business(step)], ['företag inflytt', { ...business(step + 1), ...moveIn() }]] as const) {
    const saved = await register(A, { offer: offer.id }, extra)
    const [row] = await rows(`select c.company_id, c.customer_type, k.status, (select count(*)::int from metering_points m join customer_sites s on s.id=m.site_id where s.customer_id=c.id) as points
      from customers c join customer_contracts k on k.customer_id=c.id where k.id=$1`, [saved.contract])
    expect(row, name + label).toMatchObject({ company_id: A.id, customer_type: label.startsWith('privat') ? 'private' : 'business', status: 'draft', points: 1 })
    expect((await saved.send()).message, name + label).toContain('sent=1')
    expect(await requests(saved.contract), name + label).toBe(1)
  }
  // Länken kan också skickas direkt när kunden skapas.
  const direct = await register(A, { offer: offer.id }, { contractSigningMethod: 'send_for_signing' })
  expect(direct.result.signingLinkSkipReason).toBeNull()
  expect(await requests(direct.contract)).toBe(1)
}, 300_000)

it('kundtjänst kan inte registrera i ett annat bolag, sätta pris, ändra, importera eller slå ihop kunder', async () => {
  stack.signIn(AGENT, A.id)
  const [offer] = await listContractOffers({ companyId: A.id, activeOnly: true })
  const before = await rows('select id,company_id,updated_at from customers order by id')
  const refused = async (price: Price, extra: Record<string, string> = {}) => {
    const result = await createCustomerAction(initialIntakeActionState, intakeForm(A, price, extra).form)
    expect(result.status).toBe('error')
    return result.fieldErrors
  }
  for (const type of TYPES) expect(await refused({ type })).toHaveProperty('contractOfferId')
  for (const extra of [{ monthlyFeeSek: '0' }, { fixedPriceOrePerKwh: '1' }, { bindingMonths: '12' }, { optionalFeeLines: 'Rabatt | -100 | sek' }, { overrideReason: 'Rabatt' }]) {
    expect(await refused({ offer: offer.id }, extra), JSON.stringify(extra)).toHaveProperty('contractOfferId')
  }
  expect(await refused({ offer: offer.id }, { duplicateResolution: 'update_existing' })).toHaveProperty('duplicateResolution')
  expect(await refused({ offer: offer.id }, { contractSigningMethod: 'uploaded_signed' })).toHaveProperty('contractSigningMethod')
  const merge = new FormData()
  merge.set('primaryCustomerId', String(before[0].id)); merge.append('sourceCustomerIds', String(before[1].id)); merge.set('reason', 'Prov')
  await expect(mergeCustomersAction(merge)).rejects.toThrow('Forbidden')
  expect(JSON.stringify(await outcome(previewCustomerImportAction({} as never, new FormData())))).not.toContain('"status":"success"')
  await expect(requireAdminPageKeyAccess('users.list')).rejects.toThrow()
  const [rights] = await rows<{ erase: boolean; write: boolean; create: boolean; price: boolean; register: boolean; other: boolean }>(`select gridex_actor_has_company_permission($1,$2,'customers.erasure.execute') erase,
    gridex_actor_has_company_permission($1,$2,'customers.write') as write, gridex_actor_has_company_permission($1,$2,'contracts.create') as create, gridex_actor_has_company_permission($1,$2,'pricing.write') price,
    gridex_actor_has_company_permission($1,$2,'customers.register') register, gridex_actor_has_company_permission($1,$3,'customers.register') other`, [AGENT, A.id, B.id])
  expect(rights).toEqual({ erase: false, write: false, create: false, price: false, register: true, other: false })
  // Det valda bolaget i webbläsaren ger ingen rätt i bolag B.
  stack.signIn(AGENT, B.id)
  const other = await outcome(createCustomerAction(initialIntakeActionState, intakeForm(B, { offer: offer.id }).form))
  expect(JSON.stringify(other)).not.toContain('"status":"success"')
  await expect(listIntakeGridOwners(B.id, AGENT)).rejects.toThrow()
  expect(await rows('select id,company_id,updated_at from customers order by id')).toEqual(before)
}, 300_000)

async function application(company: string, customer: Record<string, string>, point = gs1(++customers)) {
  await rows(`update companies set metadata=coalesce(metadata,'{}')||'{"website_portal_identity_mode":"post_auth_allowed"}' where id=$1`, [company])
  const [row] = await rows<{ id: string }>(`insert into website_customer_applications(company_id,external_customer_id,status,payload) values ($1,$2,'needs_information',$3) returning id`,
    [company, 'prov-' + randomUUID(), JSON.stringify({ customer, site: { street: 'Provgatan 9', postal_code: '12345', city: 'Provstad', facility_id: point, price_area_code: 'SE3' }, metering_point: { metering_point_id: point } })])
  const form = new FormData()
  form.set('application_id', row.id)
  return { id: row.id, point, create: () => outcome(createCustomerFromWebsiteApplicationAction(form)) }
}
const applicant = (n: number, extra: Record<string, string> = {}) => ({ customer_type: 'private', first_name: 'Webb', last_name: 'Ansökare' + n, personal_number: person(n), email: `webb${n}@example.invalid`, ...extra })
const linked = async (id: string) => (await rows<{ customer_id: string | null }>('select customer_id from website_customer_applications where id=$1', [id]))[0].customer_id
const customerState = async () => [await rows('select id,company_id,updated_at from customers order by id'), await rows('select id,customer_id,updated_at from customer_sites order by id'), await rows('select id from customer_match_review_cases order by id')]

it('kundtjänst gör en ny kund av en webbansökan, privat och företag, men kopplar aldrig till en befintlig', async () => {
  stack.signIn(AGENT, A.id)
  const company = { customer_type: 'business', company_name: 'Webbföretaget AB', org_number: org(50), email: 'webbforetag@example.invalid' }
  const created: Array<Awaited<ReturnType<typeof application>>> = []
  for (const customer of [applicant(700), company]) {
    const item = await application(A.id, customer)
    expect((await item.create()).message).toContain('success=')
    const [row] = await rows('select c.company_id from customers c join customer_sites s on s.customer_id=c.id where c.id=$1', [await linked(item.id)])
    expect(row).toEqual({ company_id: A.id })
    created.push(item)
  }
  const before = await customerState()
  // Samma ansökan igen, samma person, samma företag och samma anläggning stoppas utan ändring.
  expect((await created[0].create()).message).toContain('redan kopplad')
  const existing = [await application(A.id, applicant(700)), await application(A.id, { ...company, company_name: 'Annat namn AB' }), await application(A.id, applicant(701), created[0].point)]
  for (const item of existing) {
    expect((await item.create()).message).toContain('verkar redan finnas i bolaget')
    expect(await linked(item.id)).toBeNull()
  }
  expect(await customerState()).toEqual(before)
  // Hinner kunden registreras efter kontrollen stoppar databasen: kontrollen får här ett tomt svar.
  const late = await application(A.id, applicant(700))
  matching.hideNext = true
  expect((await late.create()).message).toContain('verkar redan finnas i bolaget')
  expect(matching.hideNext).toBe(false)
  expect(await linked(late.id)).toBeNull()
  // En ansökan hos bolag B går inte att nå från A, och inte heller genom att välja B.
  const foreign = await application(B.id, applicant(702))
  for (const selected of [A.id, B.id]) {
    stack.signIn(AGENT, selected)
    expect((await foreign.create()).message).not.toContain('success=')
  }
  expect(await linked(foreign.id)).toBeNull()
  // Kunder och anläggningar är orörda. Det sena försöket ligger som ett ärende för en ansvarig.
  const after = await customerState()
  expect(after.slice(0, 2)).toEqual(before.slice(0, 2))
  expect(after[2]).toHaveLength(before[2].length + 1)
  // Samma e-post räcker inte för att stoppa en annan person, och kundtjänstchefen skapar kunder som förut.
  for (const [user, customer] of [[AGENT, applicant(703, { email: 'webb700@example.invalid' })], [MANAGER, applicant(704)]] as const) {
    stack.signIn(user, A.id)
    const item = await application(A.id, customer)
    expect((await item.create()).message).toContain('success=')
    expect(await linked(item.id)).not.toBe(await linked(created[0].id))
  }
}, 300_000)
