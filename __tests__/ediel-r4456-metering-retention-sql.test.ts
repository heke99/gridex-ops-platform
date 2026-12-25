// r4456: SV.09, R5.14
// Hur länge mätvärden ska sparas, och att ingen befintlig brytare raderar dem.
// Hela schemat i PGlite, migreringen ovanpå. Allt är påhittade uppgifter.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCustomerDataPurgeForCompanies } from '@/lib/gdpr/customerDataPurgeCron'
import { runDataAttributionRetentionForCompanies } from '@/lib/gdpr/dataAttributionRetention'
import type { Rpc } from '@/lib/gdpr/portalRetentionCron'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const BEFORE = 'supabase/migrations/20261226200000_ediel_z15c_keep_closed_permission.sql'
const MIGRATION = 'supabase/migrations/20261227700000_metering_value_retention_period.sql'
const id = (n: number) => `d2160000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), ACTOR_A = id(3), ACTOR_B = id(4), READER_A = id(5)
vi.setConfig({ testTimeout: 120_000 })

type Row = { facilityId: string, meteringPointId: string | null, calendarYear: number, periodStart: string, periodEnd: string, roles: string[], permissionIds: string[]
  earliestErasureDay: string | null, erasable: boolean, reasonCodes: string[], records: number }
type List = { companyId: string, day: string, deletionActivated: boolean, policy: { otherMonths: number, accountingMonths: number, fiscalYearEnd: string | null }, rows: Row[], nextFacility: string | null }

let db: PGlite, serial = 0
const query = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
/** Bara fixturrader: utan främmande nycklar och triggrar. Koden som prövas körs alltid med dem på. */
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  try { return await db.query(sql, args) } finally { await db.exec('set session_replication_role = origin') }
}
async function insert(table: string, row: Record<string, unknown>) {
  const keys = Object.keys(row)
  await seed(`insert into ${table}(${keys.join(',')}) values(${keys.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
}
async function asService<T>(sql: string, args: unknown[] = []) {
  await db.exec('set role service_role')
  try { return (await db.query<T>(sql, args)).rows } finally { await db.exec('reset role') }
}
/** Samma anrop som jobben gör genom databasklienten, med tjänsterollen. */
const rpc = (async (name: string, args: Record<string, unknown>) => {
  const [{ many }] = await query<{ many: boolean }>(`select bool_or(proretset) many from pg_proc where proname=$1`, [name])
  try {
    const rows = await asService<{ r: unknown }>(`select to_jsonb(r) r from public.${name}(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(',')}) r`, Object.values(args))
    return { data: many ? rows.map(row => row.r) : rows[0]?.r ?? null, error: null }
  } catch (error) { return { data: null, error: { message: (error as Error).message } } }
}) as unknown as Rpc

const customer = async (own: { company?: string, hold?: boolean } = {}) => {
  const row = { id: randomUUID(), company_id: own.company ?? A, customer_type: 'private', status: 'active', customer_number: `K-${++serial}`, full_name: 'Testkund', legal_hold: own.hold ?? false }
  await insert('customers', row)
  return row.id
}
type Point = { id: string, facility: string, customer: string, company: string }
async function point(own: { company?: string, customer?: string } = {}): Promise<Point> {
  const company = own.company ?? A, holder = own.customer ?? await customer({ company })
  const row = { id: randomUUID(), facility: `7359990000${String(++serial).padStart(8, '0')}`, customer: holder, company }
  await insert('metering_points', { id: row.id, company_id: company, customer_id: holder, site_id: id(9), metering_point_id: row.facility })
  return row
}
/** Ett mätvärde så som mottagningen sparar det: originalrad och normaliserad rad. */
async function value(at: Point, start: string, end: string, own: { app?: string | null, billing?: string, permission?: string, customer?: string | null } = {}) {
  const app = own.app === undefined ? '23-DDQ-E66-S' : own.app, message = app === null ? null : randomUUID(), metering = randomUUID(), normalized = randomUUID()
  const holder = own.customer === undefined ? at.customer : own.customer
  if (message) await insert('ediel_messages', { id: message, company_id: at.company, environment: 'test', direction: 'inbound', message_family: 'UTILTS', message_code: 'E66', status: 'received', application_reference: app })
  await insert('metering_values', { id: metering, company_id: at.company, customer_id: holder, metering_point_id: at.id, read_at: end, period_start: start, period_end: end, quantity_kwh: 4711.5,
    source_ediel_message_id: message, source_transaction_id: metering, permission_id: own.permission ?? null, billing_status: own.billing ?? 'pending_match', status: holder ? 'stored' : 'quarantined' })
  await insert('normalized_metering_values', { id: normalized, company_id: at.company, customer_id: holder, metering_point_id: at.id, facility_id: at.facility, period_start: start, period_end: end, quantity_kwh: 4711.5,
    source_type: 'ediel', source_message_id: message, source_transaction_reference: metering, source_metering_value_id: metering, billing_status: own.billing ?? 'pending_match' })
  return { metering, normalized }
}
const MARCH_2027 = ['2027-03-01T00:00:00+01:00', '2027-04-01T00:00:00+02:00'] as const
/** Fakturaunderlag för mätpunkten och perioden, och fakturan om den har gått ut. */
async function invoice(at: Point, start: string, end: string, own: { issued?: string | null, values?: { metering: string, normalized: string } } = {}) {
  const underlay = randomUUID()
  await insert('billing_underlays', { id: underlay, company_id: at.company, customer_id: at.customer, metering_point_id: at.id, underlay_year: Number(start.slice(0, 4)), underlay_month: Number(start.slice(5, 7)),
    billing_period_start: start, billing_period_end: end, status: 'exported' })
  if (own.values) await insert('billing_underlay_items', { id: randomUUID(), company_id: at.company, billing_underlay_id: underlay, metering_point_id: at.id, period_start: start, period_end: end, meter_value_id: own.values.metering,
    source_normalized_metering_value_id: own.values.normalized, quantity: 4711.5, unit: 'kWh', snapshot_line_hash: 'f'.repeat(64) })
  if (own.issued !== null) await insert('customer_invoices', { id: randomUUID(), company_id: at.company, customer_id: at.customer, billing_underlay_id: underlay, status: 'paid', issued_at: own.issued ?? '2027-04-10T08:00:00Z', invoice_reference: `F-${++serial}`, partner_invoice_reference: `P-${serial}` })
  return underlay
}
async function permission(at: Point, own: { status?: string, site?: string, start?: string, end?: string | null, permissionEnd?: string | null, hold?: boolean, customer?: string } = {}) {
  const permissionId = randomUUID()
  await insert('metering_permissions', { id: permissionId, company_id: at.company, customer_id: own.customer ?? at.customer, status: own.status ?? 'ended', data_legal_hold: own.hold ?? false })
  await insert('metering_permission_sites', { id: randomUUID(), company_id: at.company, metering_permission_id: permissionId, customer_id: own.customer ?? at.customer, metering_point_id: at.id, facility_id: at.facility,
    status: own.site ?? 'ended', start_at: own.start ?? '2022-01-01T00:00:00Z', end_at: own.end === undefined ? '2028-01-01T00:00:00Z' : own.end, permission_end_at: own.permissionEnd ?? null })
  return permissionId
}
async function pages(day: string, company = A, limit = 200) {
  const found: List[] = []
  for (let after: string | null = null; ;) {
    const [{ r }]: { r: List }[] = await asService<{ r: List }>('select public.gridex_metering_retention_list_v1($1,$2,$3,$4) r', [company, day, after, limit])
    found.push(r)
    if (!(after = r.nextFacility)) return found
  }
}
const list = async (at: Point, day: string) => (await pages(day, at.company)).flatMap(page => page.rows).filter(row => row.facilityId === at.facility)
const day = async (company: string, end: string, role: string | null, booked: string | null = null) =>
  (await asService<{ d: string | null }>('select public.gridex_metering_earliest_erasure_day_v1($1,$2,$3,$4)::text d', [company, end, role, booked]))[0].d
const fiscalYear = (company: string, actor: string, end: string | null) => asService<{ r: Record<string, unknown> }>('select public.gridex_set_company_fiscal_year_end_v1($1,$2,$3) r', [company, actor, end])
const counts = async () => (await query<{ m: number, n: number }>('select (select count(*)::int from metering_values) m,(select count(*)::int from normalized_metering_values) n'))[0]

// Rader som fanns före ändringen.
const old = Object.fromEntries(['standard', 'standardByAudit', 'standardWithoutEnd', 'agreed', 'agreedThenClosed', 'emptyReceipt', 'realReceipt', 'neverEnded', 'agreedExactThenClosed', 'agreedAtClosing', 'agreedInReceipt', 'standardInReceipt'].map((key, i) => [key, id(100 + i)])) as Record<
  'standard' | 'standardByAudit' | 'standardWithoutEnd' | 'agreed' | 'agreedThenClosed' | 'emptyReceipt' | 'realReceipt' | 'neverEnded' | 'agreedExactThenClosed' | 'agreedAtClosing' | 'agreedInReceipt' | 'standardInReceipt', string>
async function oldPermission(key: keyof typeof old, own: { status?: string, end?: string | null, erase: string, erased?: string }) {
  await insert('metering_permissions', { id: old[key], company_id: A, customer_id: id(20), status: own.status ?? 'ended', approved_end_at: own.end ?? null, data_erase_at: own.erase, data_erased_at: own.erased ?? null })
}
const log = (key: keyof typeof old, type: string, action: string, before: object | null, after: object, at = '2026-11-01T03:00:00Z') =>
  query('insert into audit_logs(company_id,entity_type,entity_id,action,old_values,new_values,created_at) values($1,$2,$3,$4,$5,$6,$7)', [A, type, old[key], action, before, after, at])
const audit = (key: keyof typeof old, before: object, after: object, at: string) => log(key, 'metering_permissions', 'metering_permissions_update', before, after, at)
const receipt = (key: keyof typeof old, values: number) => log(key, 'metering_permission', 'metering_permission.data_erased', null, { metering_values: values, normalized_metering_values: values, e66_stage_effects: 0 })

beforeAll(async () => {
  // Schemat före ändringen, så att provet gäller även när exporten har gjorts om.
  db = await createFullCanonicalDatabase('fea58bd51f')
  // Grundrader som inte ingår i schemaexporten: revisionsjournalen för tillståndstabellerna.
  await db.exec(`alter role service_role with bypassrls; set timezone='UTC'; set row_security=on;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await seed(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[ACTOR_A, ACTOR_B, READER_A]])
  await seed(`insert into user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[ACTOR_A, ACTOR_B, READER_A]])
  await seed(`insert into companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [A, B])
  await seed(`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now()),($3,$4,'member','active',true,now()),($1,$5,'member','active',true,now())`,
    [A, ACTOR_A, B, ACTOR_B, READER_A])
  await seed(`insert into permissions(key,name,is_active) values('billing.settings.manage','billing.settings.manage',true),('metering.read','metering.read',true) on conflict do nothing`)
  await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select m.u,m.c,p.id,p.key,'allow','active',true
    from (values($1::uuid,$2::uuid,'billing.settings.manage'),($3,$4,'billing.settings.manage'),($5,$2,'metering.read')) m(u,c,k) join permissions p on p.key=m.k`, [ACTOR_A, A, ACTOR_B, B, READER_A])
  // Grundraderna från 20261205100000 ingår inte i schemaexporten.
  await seed(`insert into customer_data_purge_policies(company_id,category,retention_months,basis,source) values(null,'customer_monthly_metrics',24,'end_of_statistics_month','owner decision 2026-12-04'),
    (null,'normalized_metering_values',36,'end_of_metering_period','owner decision 2026-12-04'),(null,'customer_case_attachments',12,'last_case_closure','owner decision 2026-12-04')`)
  await seed(`insert into customer_data_purge_policies(company_id,category,actor_role,retention_months,basis,source,decided_by) values($1,'normalized_metering_values',null,48,'end_of_metering_period','eget beslut',$2),
    ($3,'normalized_metering_values','provroll',90,'end_of_metering_period','eget beslut',$4)`, [A, ACTOR_A, B, ACTOR_B])

  await insert('customers', { id: id(20), company_id: A, customer_type: 'private', status: 'active', customer_number: 'K-0', full_name: 'Testkund' })
  await oldPermission('standard', { end: '2026-10-01T00:00:00Z', erase: '2026-10-31T00:00:00Z' })
  await oldPermission('standardByAudit', { end: '2026-09-01T00:00:00Z', erase: '2026-10-31T00:00:00Z' })
  await audit('standardByAudit', { status: 'active', data_erase_at: null }, { status: 'ended', approved_end_at: '2026-10-01T00:00:00+00:00', data_erase_at: '2026-10-31T00:00:00+00:00' }, '2026-10-01T09:00:00Z')
  await oldPermission('standardWithoutEnd', { erase: '2027-01-14T09:00:02Z' })
  await audit('standardWithoutEnd', { status: 'ended', data_erase_at: null }, { status: 'ended', data_erase_at: '2027-01-14T09:00:02+00:00' }, '2026-12-15T09:00:00Z')
  await oldPermission('agreed', { status: 'active', end: '2027-06-01T00:00:00Z', erase: '2027-09-01T00:00:00Z' })
  await oldPermission('agreedThenClosed', { end: '2027-06-01T00:00:00Z', erase: '2027-09-01T00:00:00Z' })
  await audit('agreedThenClosed', { status: 'active', data_erase_at: null }, { status: 'active', data_erase_at: '2027-09-01T00:00:00+00:00' }, '2026-10-01T09:00:00Z')
  await audit('agreedThenClosed', { status: 'active', data_erase_at: '2027-09-01T00:00:00+00:00' }, { status: 'ended', data_erase_at: '2027-09-01T00:00:00+00:00' }, '2026-11-01T09:00:00Z')
  // Avtalad tid som råkar vara slutet plus 30 dagar, på ett tillstånd som aldrig har avslutats.
  await oldPermission('neverEnded', { status: 'active', end: '2027-06-01T00:00:00Z', erase: '2027-07-01T00:00:00Z' })
  // Samma tid, skriven medan tillståndet var öppet och avslutad senare.
  const agreedExact = { approved_end_at: '2027-06-01T00:00:00+00:00', data_erase_at: '2027-07-01T00:00:00+00:00' }
  await oldPermission('agreedExactThenClosed', { end: '2027-06-01T00:00:00Z', erase: '2027-07-01T00:00:00Z' })
  await audit('agreedExactThenClosed', { status: 'active', data_erase_at: null }, { status: 'active', ...agreedExact }, '2026-10-01T09:00:00Z')
  await audit('agreedExactThenClosed', { status: 'active', ...agreedExact }, { status: 'ended', ...agreedExact }, '2026-11-01T09:00:00Z')
  // Avtalad tid i samma ändring som avslutet.
  await oldPermission('agreedAtClosing', { end: '2026-10-01T00:00:00Z', erase: '2027-10-01T00:00:00Z' })
  await audit('agreedAtClosing', { status: 'active', data_erase_at: null }, { status: 'ended', approved_end_at: '2026-10-01T00:00:00+00:00', data_erase_at: '2027-10-01T00:00:00+00:00' }, '2026-10-01T09:00:00Z')
  // Utan rad i loggen avgör mottagningens kvitto.
  for (const [key, before] of [['agreedInReceipt', { status: 'active', ...agreedExact }], ['standardInReceipt', { status: 'active', data_erase_at: null }]] as const) {
    await oldPermission(key, { end: '2027-06-01T00:00:00Z', erase: '2027-07-01T00:00:00Z' })
    await insert('gridex_received_sources.permission_transitions', { source_message_id: randomUUID(), company_id: A, permission_id: old[key], payload_hash: 'a'.repeat(64), previous_state: before, previous_sites: '[]',
      resulting_state: { status: 'ended', market_state_version: 1, ...agreedExact }, resulting_sites: '[]', applied_at: '2026-11-01T09:00:00Z', actor_user_id: ACTOR_A })
  }
  await oldPermission('emptyReceipt', { end: '2026-10-01T00:00:00Z', erase: '2026-10-31T00:00:00Z', erased: '2026-11-01T03:00:00Z' })
  await receipt('emptyReceipt', 0)
  await oldPermission('realReceipt', { end: '2026-10-01T00:00:00Z', erase: '2026-10-31T00:00:00Z', erased: '2026-11-01T03:00:00Z' })
  await receipt('realReceipt', 3)

  await db.exec(readFileSync(BEFORE, 'utf8'))
  await db.exec(readFileSync(MIGRATION, 'utf8'))
}, 180_000)
afterAll(async () => { await db?.close() })

describe('SV.09: tidigaste dag', () => {
  it('räknar mätvärden som inte är räkenskapsinformation sex kalenderår efter året de avser', async () => {
    expect(await day(A, '2027-06-15T10:00:00Z', 'supplier')).toBe('2034-01-01')
    // Decembers värden slutar vid årsskiftet i svensk tid och hör till det gamla året.
    expect(await day(A, '2028-01-01T00:00:00+01:00', 'supplier')).toBe('2034-01-01')
    expect(await day(A, '2028-01-01T00:15:00+01:00', 'supplier')).toBe('2035-01-01')
    expect(await day(A, '2022-07-01T00:00:00+02:00', 'energy_service')).toBe('2029-01-01')
  })

  it('släpper inget i energitjänsterollen, eller med okänd roll, före 2029', async () => {
    for (const role of ['energy_service', null, 'annat']) expect(await day(A, '2019-07-01T00:00:00+02:00', role)).toBe('2029-01-01')
    expect(await day(A, '2019-07-01T00:00:00+02:00', 'supplier')).toBe('2026-01-01')
  })

  it('räknar räkenskapsinformation sju kalenderår efter räkenskapsårets slut, och försiktigt utan räkenskapsår', async () => {
    const [, end] = MARCH_2027
    // Fakturadatum + 18 månader når 2028.
    expect(await day(B, end, 'supplier', '2027-07-10')).toBe('2037-01-01')
    expect(await day(B, end, 'supplier', '2027-04-10')).toBe('2036-01-01')
    await fiscalYear(B, ACTOR_B, '2027-12-31')
    expect(await day(B, end, 'supplier', '2027-04-10')).toBe('2035-01-01')
    expect(await day(B, end, 'supplier', '2027-07-10')).toBe('2035-01-01')
    expect(await day(B, end, 'supplier', '2028-01-10')).toBe('2036-01-01')
    // En bokföring före det angivna räkenskapsåret säger inställningen inget om.
    expect(await day(B, '2026-04-01T00:00:00+02:00', 'supplier', '2026-07-10')).toBe('2036-01-01')
    // Brutet räkenskapsår.
    await fiscalYear(B, ACTOR_B, '2027-06-30')
    expect(await day(B, end, 'supplier', '2027-06-30')).toBe('2035-01-01')
    expect(await day(B, end, 'supplier', '2027-07-01')).toBe('2036-01-01')
    // Bolag A har inget angivet och påverkas inte.
    expect(await day(A, end, 'supplier', '2027-04-10')).toBe('2036-01-01')
    await fiscalYear(B, ACTOR_B, null)
    expect(await day(B, end, 'supplier', '2027-04-10')).toBe('2036-01-01')
  })

  it('tiden är en inställning per bolag som bara kan förlängas', async () => {
    const set = (company: string, actor: string, category: string, months: number) => asService('select public.gridex_set_customer_data_purge_policy_v1($1,$2,$3,null,$4,$5)', [company, actor, category, months, 'provbeslut'])
    await db.exec('begin')
    try {
      await set(B, ACTOR_B, 'metering_values_other', 84)
      expect(await day(B, '2027-06-15T10:00:00Z', 'supplier')).toBe('2035-01-01')
      expect(await day(A, '2027-06-15T10:00:00Z', 'supplier')).toBe('2034-01-01')
      await set(B, ACTOR_B, 'metering_values_accounting', 96)
      expect(await day(B, MARCH_2027[1], 'supplier', '2027-04-10')).toBe('2037-01-01')
    } finally { await db.exec('rollback') }
    await expect(set(B, ACTOR_B, 'metering_values_other', 60)).rejects.toThrow('customer_data_purge_override_shorter_than_default')
    await expect(set(B, ACTOR_B, 'metering_values_accounting', 72)).rejects.toThrow('customer_data_purge_override_shorter_than_default')
    await expect(set(B, ACTOR_A, 'metering_values_other', 84)).rejects.toThrow('customer_data_purge_actor_not_company_member')
    // Den gamla kortare tiden för samma värden går inte längre att ställa in.
    await expect(set(B, ACTOR_B, 'normalized_metering_values', 36)).rejects.toThrow('customer_data_purge_override_shorter_than_default')
  })

  it('utan beslutad tid finns ingen dag, och inget blir gallringsbart', async () => {
    const at = await point(), [start, end] = MARCH_2027
    await value(at, start, end)
    await db.exec('begin')
    try {
      await db.query(`delete from customer_data_purge_policies where category='metering_values_other'`)
      expect(await day(A, end, 'supplier')).toBeNull()
      expect(await list(at, '2060-01-01')).toMatchObject([{ earliestErasureDay: null, erasable: false, reasonCodes: ['no_decided_retention_period'] }])
    } finally { await db.exec('rollback') }
  })
})

describe('R5.14: listan över värden som får gallras', () => {
  it('visar 2027 års värden utan faktura 2034-01-01, och dagen före som för tidiga', async () => {
    const at = await point()
    await value(at, ...MARCH_2027)
    await value(at, '2027-12-01T00:00:00+01:00', '2028-01-01T00:00:00+01:00')
    expect(await list(at, '2034-01-01')).toEqual([{ facilityId: at.facility, meteringPointId: at.id, calendarYear: 2027, periodStart: '2027-02-28T23:00:00+00:00', periodEnd: '2027-12-31T23:00:00+00:00', roles: ['supplier'],
      permissionIds: [], earliestErasureDay: '2034-01-01', erasable: true, reasonCodes: [], records: 4 }])
    expect(await list(at, '2033-12-31')).toMatchObject([{ erasable: false, reasonCodes: ['within_retention_period'] }])
  })

  it('visar energitjänstens värden för juni 2022 först 2029-01-01, med tillståndet', async () => {
    const at = await point(), permissionId = await permission(at)
    await value(at, '2022-06-01T00:00:00+02:00', '2022-07-01T00:00:00+02:00', { app: '23-DGI-E66-S' })
    expect(await list(at, '2029-01-01')).toMatchObject([{ calendarYear: 2022, roles: ['energy_service'], permissionIds: [permissionId], earliestErasureDay: '2029-01-01', erasable: true, reasonCodes: [] }])
    expect(await list(at, '2028-12-31')).toMatchObject([{ erasable: false, reasonCodes: ['within_retention_period'] }])
  })

  it('behåller äldre värden när någon kopia hör till energitjänsten eller har okänd källa', async () => {
    const at = await point(), unknown = await point()
    await value(at, '2019-06-01T00:00:00+02:00', '2019-07-01T00:00:00+02:00')
    await value(at, '2019-06-01T00:00:00+02:00', '2019-07-01T00:00:00+02:00', { app: '23-DGI-E66-S' })
    await value(unknown, '2019-06-01T00:00:00+02:00', '2019-07-01T00:00:00+02:00', { app: null })
    expect(await list(at, '2028-12-31')).toMatchObject([{ roles: ['energy_service', 'supplier'], earliestErasureDay: '2029-01-01', reasonCodes: ['within_retention_period'] }])
    expect(await list(unknown, '2028-12-31')).toMatchObject([{ roles: ['unknown'], earliestErasureDay: '2029-01-01', reasonCodes: ['within_retention_period'] }])
  })

  it('behåller fakturerade värden till sju år efter räkenskapsårets slut', async () => {
    const at = await point({ company: B }), other = await point({ company: B })
    await invoice(at, '2027-03-01', '2027-04-01', { values: await value(at, ...MARCH_2027) })
    await value(other, ...MARCH_2027)
    expect(await list(at, '2034-01-01')).toMatchObject([{ earliestErasureDay: '2036-01-01', reasonCodes: ['accounting_information'] }])
    expect(await list(other, '2034-01-01')).toMatchObject([{ erasable: true, reasonCodes: [] }])
    await fiscalYear(B, ACTOR_B, '2027-12-31')
    expect(await list(at, '2034-12-31')).toMatchObject([{ earliestErasureDay: '2035-01-01', reasonCodes: ['accounting_information'] }])
    expect(await list(at, '2035-01-01')).toMatchObject([{ erasable: true, reasonCodes: [] }])
    await fiscalYear(B, ACTOR_B, null)
  })

  it('en faktura för nästa månad gör inte månaden före till räkenskapsinformation', async () => {
    const at = await point()
    await value(at, ...MARCH_2027)
    await invoice(at, '2027-04-01', '2027-05-01')
    expect(await list(at, '2034-01-01')).toMatchObject([{ erasable: true, reasonCodes: [] }])
  })

  it('behåller värden i fakturaunderlag eller med fakturerad status när fakturadatum saknas', async () => {
    const pending = await point(), billed = await point()
    await invoice(pending, '2027-03-01', '2027-04-01', { issued: null, values: await value(pending, ...MARCH_2027) })
    await value(billed, ...MARCH_2027, { billing: 'invoiced' })
    for (const at of [pending, billed]) expect(await list(at, '2060-01-01')).toMatchObject([{ earliestErasureDay: null, erasable: false, reasonCodes: ['accounting_information', 'accounting_date_missing'] }])
  })

  it('räknar från exporten när fakturan skickades av en partner', async () => {
    const at = await point()
    const underlay = await invoice(at, '2027-03-01', '2027-04-01', { issued: null, values: await value(at, ...MARCH_2027) })
    await insert('invoice_export_items', { id: randomUUID(), company_id: A, export_run_id: randomUUID(), customer_id: at.customer, billing_underlay_id: underlay, status: 'sent', sent_at: '2027-04-10T08:00:00Z', period_start: '2027-03-01', period_end: '2027-04-01' })
    expect(await list(at, '2035-12-31')).toMatchObject([{ earliestErasureDay: '2036-01-01', reasonCodes: ['accounting_information'] }])
    expect(await list(at, '2036-01-01')).toMatchObject([{ erasable: true, reasonCodes: [] }])
  })

  it('behåller värden när en av flera fakturor saknar datum', async () => {
    const at = await point()
    await value(at, ...MARCH_2027)
    await invoice(at, '2027-03-01', '2027-03-15')
    expect(await list(at, '2036-01-01')).toMatchObject([{ erasable: true, reasonCodes: [] }])
    await invoice(at, '2027-03-16', '2027-03-31', { issued: null })
    expect(await list(at, '2060-01-01')).toMatchObject([{ earliestErasureDay: null, erasable: false, reasonCodes: ['accounting_information', 'accounting_date_missing'] }])
  })

  it('hittar kundens samlingsfaktura och en faktura utan eget underlag', async () => {
    const grouped = await point(), loose = await point(), reader = await point()
    await value(grouped, ...MARCH_2027)
    const underlay = await invoice(grouped, '2027-03-01', '2027-04-01', { issued: null }), sent = randomUUID()
    await insert('customer_invoices', { id: sent, company_id: A, customer_id: grouped.customer, status: 'sent', issued_at: '2027-04-10T08:00:00Z', invoice_reference: `F-${++serial}`, partner_invoice_reference: `P-${serial}` })
    await insert('gridex_invoice_groups.sources', { company_id: A, billing_underlay_id: underlay, invoice_id: sent, snapshot: {} })
    await value(loose, ...MARCH_2027)
    await value(reader, ...MARCH_2027, { app: '23-DGI-E66-S' })
    for (const at of [loose, reader]) await insert('customer_invoices', { id: randomUUID(), company_id: A, customer_id: at.customer, status: 'sent', issued_at: '2027-04-10T08:00:00Z', period_start: '2027-03-01', period_end: '2027-03-31', invoice_reference: `F-${++serial}`, partner_invoice_reference: `P-${serial}` })
    for (const at of [grouped, loose]) expect(await list(at, '2035-12-31')).toMatchObject([{ earliestErasureDay: '2036-01-01', reasonCodes: ['accounting_information'] }])
    // Energitjänstens egna värden ingår inte i kundens elfaktura.
    expect(await list(reader, '2034-01-01')).toMatchObject([{ erasable: true, reasonCodes: [] }])
  })

  it('behåller värden med laglig spärr på kunden eller tillståndet', async () => {
    const held = await point({ customer: await customer({ hold: true }) }), byPermission = await point()
    await permission(byPermission, { hold: true })
    for (const at of [held, byPermission]) {
      await value(at, ...MARCH_2027)
      expect(await list(at, '2034-01-01')).toMatchObject([{ earliestErasureDay: '2034-01-01', erasable: false, reasonCodes: ['legal_hold'] }])
    }
  })

  it('behåller värden som ett annat gällande tillstånd täcker', async () => {
    const at = await point(), ended = await permission(at), valid = await permission(at, { status: 'active', site: 'approved', end: null })
    await value(at, ...MARCH_2027, { app: '23-DGI-E66-S' })
    expect(await list(at, '2034-01-01')).toMatchObject([{ permissionIds: [ended, valid].sort(), erasable: false, reasonCodes: ['other_valid_permission'] }])
    // Tillståndets anläggning tog slut före dagen, eller täcker en annan tid.
    await seed(`update metering_permission_sites set permission_end_at='2033-06-01Z' where metering_permission_id=$1`, [valid])
    expect(await list(at, '2034-01-01')).toMatchObject([{ erasable: true, reasonCodes: [] }])
    await seed(`update metering_permission_sites set permission_end_at=null, start_at='2029-01-01Z' where metering_permission_id=$1`, [valid])
    expect(await list(at, '2034-01-01')).toMatchObject([{ permissionIds: [ended], erasable: true, reasonCodes: [] }])
  })

  it('behåller värden vid öppen tvist, begränsad behandling och rättelse', async () => {
    const disputed = await point(), partner = await point(), contract = await point(), restricted = await point(), corrected = await point()
    await insert('invoice_export_items', { id: randomUUID(), company_id: A, export_run_id: randomUUID(), customer_id: disputed.customer, status: 'disputed', period_start: '2027-03-01', period_end: '2027-04-01' })
    await insert('invoice_export_items', { id: randomUUID(), company_id: A, export_run_id: randomUUID(), customer_id: partner.customer, status: 'sent', provider_status: 'disputed', period_start: '2027-03-01', period_end: '2027-04-01' })
    await insert('customer_cases', { id: randomUUID(), company_id: A, customer_id: contract.customer, case_type: 'contract_validity_disputed', status: 'open', title: 'Prov' })
    await insert('customer_processing_restrictions', { id: randomUUID(), company_id: A, customer_id: restricted.customer, status: 'active', reference: 'GDPR18-20270401-0000ABCD', gridex_role: 'controller', request_channel: 'customer',
      reason_code: 'accuracy_contested', reason: 'Påhittat skäl för provet', categories: ['identity_master'], operations: ['communications'], effective_from: '2027-04-01T00:00:00Z', reassessment_responsible: ACTOR_A, reassessment_due: '2027-05-01', applied_by: ACTOR_A })
    const first = await value(corrected, ...MARCH_2027)
    for (const at of [disputed, partner, contract, restricted]) await value(at, ...MARCH_2027)
    await insert('billing_adjustment_cases', { id: randomUUID(), company_id: A, original_billing_underlay_id: randomUUID(), source_normalized_metering_value_id: first.normalized, reason: 'prov', currency: 'SEK' })
    for (const [at, reason] of [[disputed, 'open_dispute'], [partner, 'open_dispute'], [contract, 'open_dispute'], [restricted, 'processing_restriction_active'], [corrected, 'correction_basis']] as const) {
      expect(await list(at, '2034-01-01'), reason).toMatchObject([{ erasable: false, reasonCodes: [reason] }])
    }
    await seed(`update customer_cases set status='closed' where customer_id=$1`, [contract.customer])
    // Ett beslut om att häva gäller inte förrän begränsningen är hävd.
    await seed(`update customer_processing_restrictions set status='lift_decided',lift_decided_at='2027-05-01Z',lift_decided_by=$2,lift_rationale='Påhittat skäl för provet' where customer_id=$1`, [restricted.customer, ACTOR_A])
    expect(await list(restricted, '2034-01-01')).toMatchObject([{ erasable: false, reasonCodes: ['processing_restriction_active'] }])
    await seed('delete from customer_processing_restrictions where customer_id=$1', [restricted.customer])
    for (const at of [contract, restricted]) expect(await list(at, '2034-01-01')).toMatchObject([{ erasable: true, reasonCodes: [] }])
  })

  it('behåller värden vars kund inte finns', async () => {
    const at = await point({ customer: randomUUID() })
    await value(at, ...MARCH_2027)
    expect(await list(at, '2034-01-01')).toMatchObject([{ erasable: false, reasonCodes: ['customer_unresolved'] }])
  })

  it('tar med sparade serier, även utan egen mätpunkt', async () => {
    const at = await point(), foreign = '735999000099999999', period = { period_start: '2027-02-28T23:00:00Z', period_end: '2027-03-31T22:00:00Z' }
    await insert('meter_reading_series', { id: randomUUID(), company_id: A, metering_point_id: at.id, attributed_customer_id: at.customer, dedupe_key: randomUUID(), ...period })
    await insert('meter_reading_series', { id: randomUUID(), company_id: A, external_metering_point_id: foreign, dedupe_key: randomUUID(), ...period })
    await insert('meter_reading_series', { id: randomUUID(), company_id: A, external_metering_point_id: foreign, series_kind: 'request', dedupe_key: randomUUID(), ...period })
    // Ett annat bolags serie för samma anläggning räknas aldrig med.
    await insert('meter_reading_series', { id: randomUUID(), company_id: B, external_metering_point_id: foreign, dedupe_key: randomUUID(), ...period })
    expect(await list(at, '2034-01-01')).toMatchObject([{ records: 1, roles: ['unknown'], erasable: true }])
    expect(await list({ ...at, facility: foreign }, '2034-01-01')).toMatchObject([{ meteringPointId: null, records: 1, reasonCodes: ['customer_unresolved'] }])
  })

  it('lämnar aldrig ut mätvärden, bläddrar per anläggning och säger att raderingen är av', async () => {
    const all = await pages('2034-01-01', A), small = await pages('2034-01-01', A, 2)
    expect(all).toHaveLength(1)
    expect(small.length).toBeGreaterThan(2)
    expect(small.flatMap(page => page.rows)).toEqual(all[0].rows)
    expect(all[0]).toMatchObject({ companyId: A, day: '2034-01-01', deletionActivated: false, policy: { otherMonths: 72, accountingMonths: 84, fiscalYearEnd: null } })
    // Slumpade id kan innehålla siffrorna 4711, därför prövas texten utan id.
    expect(JSON.stringify(all).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '')).not.toContain('4711')
    for (const args of [[null, '2034-01-01', null, 10], [A, null, null, 10], [A, '2034-01-01', null, 0], [A, '2034-01-01', null, 201]]) {
      await expect(asService('select public.gridex_metering_retention_list_v1($1,$2,$3,$4)', args)).rejects.toThrow('metering_retention_invalid_query')
    }
  })

  it('håller isär bolagen åt båda håll', async () => {
    const ours = await point(), theirs = await point({ company: B, customer: ours.customer }), shared = ours.facility
    await seed('update metering_points set metering_point_id=$1 where id=$2', [shared, theirs.id])
    await value(ours, ...MARCH_2027)
    await value({ ...theirs, facility: shared, customer: await customer({ company: B }) }, ...MARCH_2027)
    // Bara B har faktura, laglig spärr och gällande tillstånd på samma anläggning.
    await invoice({ ...theirs, facility: shared }, '2027-03-01', '2027-04-01')
    await permission({ ...theirs, facility: shared }, { status: 'active', site: 'approved', end: null, hold: true })
    expect(await list(ours, '2034-01-01')).toMatchObject([{ meteringPointId: ours.id, permissionIds: [], erasable: true, reasonCodes: [], records: 2 }])
    const [own] = await list({ ...theirs, facility: shared }, '2034-01-01')
    expect(own).toMatchObject({ meteringPointId: theirs.id, erasable: false, records: 2 })
    expect(own.reasonCodes).toEqual(expect.arrayContaining(['accounting_information', 'legal_hold', 'other_valid_permission']))
  })

  it('bara servern får läsa listan och räkna dagen', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const sql of [`select public.gridex_metering_retention_list_v1('${A}','2034-01-01')`, `select public.gridex_metering_earliest_erasure_day_v1('${A}',now(),'supplier')`,
        `select public.gridex_set_company_fiscal_year_end_v1('${A}','${ACTOR_A}','2027-12-31')`, 'select * from public.company_fiscal_year_ends']) {
        await db.exec(`set role ${role}`)
        try { await expect(db.query(sql), `${role}: ${sql}`).rejects.toThrow('permission denied') } finally { await db.exec('reset role') }
      }
    }
    for (const sql of [`insert into public.company_fiscal_year_ends(company_id,fiscal_year_end,decided_by) values('${A}','2027-12-31','${ACTOR_A}')`, `select * from public.gridex_metering_retention_periods_v1('${A}','2034-01-01',null,false)`]) {
      await expect(asService(sql)).rejects.toThrow('permission denied')
    }
  })
})

describe('räkenskapsårets slut per bolag', () => {
  it('sparas av den som får ändra bolagets faktureringsinställningar och hamnar i loggen', async () => {
    expect((await fiscalYear(A, ACTOR_A, '2027-04-30'))[0].r).toEqual({ fiscalYearEnd: '2027-04-30' })
    expect((await pages('2034-01-01', A))[0].policy.fiscalYearEnd).toBe('2027-04-30')
    expect((await pages('2034-01-01', B))[0].policy.fiscalYearEnd).toBeNull()
    await fiscalYear(A, ACTOR_A, null)
    expect(await query(`select actor_user_id,old_values,new_values from audit_logs where company_id=$1 and action='company.fiscal_year_end_set' order by created_at,new_values nulls last`, [A])).toEqual(expect.arrayContaining([
      { actor_user_id: ACTOR_A, old_values: { fiscal_year_end: null }, new_values: { fiscal_year_end: '2027-04-30' } }, { actor_user_id: ACTOR_A, old_values: { fiscal_year_end: '2027-04-30' }, new_values: { fiscal_year_end: null } }]))
  })

  it('avvisas utan behörighet, för annat bolag och för en dag som inte är en månads sista', async () => {
    for (const [company, actor] of [[A, READER_A], [A, ACTOR_B], [B, ACTOR_A], [A, null]] as const) await expect(fiscalYear(company, actor as string, '2027-12-31')).rejects.toThrow('company_fiscal_year_end_forbidden')
    for (const end of ['2027-12-30', '1999-12-31', '2099-12-31']) await expect(fiscalYear(A, ACTOR_A, end)).rejects.toThrow('company_fiscal_year_end_invalid')
    expect(await query('select * from company_fiscal_year_ends where company_id=$1', [A])).toEqual([])
  })
})

describe('raderingen är inte påslagen', () => {
  /** Precis det de gamla jobben raderade: en passerad raderingstid, och ett fakturerat värde äldre än 36 månader. */
  async function exposed(company = A) {
    const at = await point({ company }), permissionId = await permission(at), values = await value(at, '2020-03-01T00:00:00+01:00', '2020-04-01T00:00:00+02:00', { billing: 'invoiced', permission: permissionId })
    await invoice(at, '2020-03-01', '2020-04-01', { values, issued: '2020-04-10T08:00:00Z' })
    const uncollected = await point({ company }), ended = await permission(uncollected)
    await value(uncollected, '2020-03-01T00:00:00+01:00', '2020-04-01T00:00:00+02:00', { app: '23-DGI-E66-S', permission: ended })
    await seed(`update metering_permissions set data_erase_at='2021-01-01Z' where id=any($1::uuid[])`, [[permissionId, ended]])
    return [permissionId, ended]
  }
  const erased = (permissions: string[]) => query(`select id from metering_permissions where id=any($1::uuid[]) and data_erased_at is not null`, [permissions])
  const logged = () => query(`select action from audit_logs where action='metering_permission.data_erased' and entity_id<>all($1)`, [[old.emptyReceipt, old.realReceipt]])

  it('databasens båda raderingsfunktioner tar inget mätvärde när de körs skarpt', async () => {
    const permissions = await exposed(), before = await counts()
    const sharp = [await rpc('gridex_purge_permission_data_v1', { p_company_id: A, p_actor_user_id: ACTOR_A, p_dry_run: false }),
      await rpc('gridex_purge_permission_data_v1', { p_company_id: A, p_actor_user_id: ACTOR_A, p_dry_run: false, p_now: '2099-01-01T00:00:00Z' })]
    const { data } = await rpc<{ summary: unknown[] }>('gridex_purge_customer_derived_data_v1', { p_company_id: A, p_actor_user_id: ACTOR_A, p_categories: ['normalized_metering_values'], p_dry_run: false })
    expect(await counts()).toEqual(before)
    expect(await erased(permissions)).toEqual([])
    expect(await logged()).toEqual([])
    for (const { error } of sharp) expect(error?.message).toBe('permission_data_retention_deletion_not_activated')
    expect(data!.summary).toMatchObject([{ category: 'normalized_metering_values', purged: 0 }])
    const reasons = await query<{ reason_codes: string[] }>(`select reason_codes from gridex_customer_data_purge_candidates_v1($1,array['normalized_metering_values'])`, [A])
    expect(reasons.length).toBeGreaterThan(0)
    expect(reasons.every(row => row.reason_codes.includes('metering_deletion_not_activated'))).toBe(true)
  })

  it('de schemalagda jobben tar inget mätvärde när de körs skarpt', async () => {
    const permissions = [...await exposed(), ...await exposed(B)], before = await counts()
    const attribution = await runDataAttributionRetentionForCompanies({ companyIds: [A, B], actorUserId: ACTOR_A, dryRun: false, rpc })
    const [derived] = await runCustomerDataPurgeForCompanies({ companyIds: [A], actorUserId: ACTOR_A, dryRun: false, rpc, storage: { remove: async () => { throw new Error('inga filer') } } as never })
    expect(await counts()).toEqual(before)
    expect(await erased(permissions)).toEqual([])
    expect(await logged()).toEqual([])
    for (const outcome of attribution) expect(outcome).toMatchObject({ ok: true, permissionData: { mode: 'dry_run', deletionActivated: false }, customerLegal: { mode: 'execute' } })
    expect(derived).toMatchObject({ ok: true, purge: { complete: true } })
    expect(derived.purge!.summary).not.toContainEqual(expect.objectContaining({ category: 'normalized_metering_values' }))
  })

  it('torrkörningen räknar vad som får gallras och varför resten behålls', async () => {
    const run = async (now: string, company = A) => (await asService<{ r: { due: number, kept: number, keptByReason: Record<string, number> } }>('select public.gridex_purge_permission_data_v1($1,null,true,$2) r', [company, now]))[0].r
    expect(await run('2025-12-31T12:00:00Z', B)).toMatchObject({ companyId: B, mode: 'dry_run', deletionActivated: false, due: 0 })
    const later = await run('2034-01-01T12:00:00Z', B)
    const rows = (await pages('2034-01-01', B)).flatMap(page => page.rows).filter(row => !row.reasonCodes.includes('within_retention_period'))
    expect(later.due).toBe(rows.filter(row => row.erasable).length)
    expect(later.keptByReason.accounting_information).toBeGreaterThan(0)
    await expect(asService('select public.gridex_purge_permission_data_v1(null,null,true)')).rejects.toThrow('permission_data_retention_invalid_command')
    // Det andra jobbets torrkörning räknar samma värden med den nya tiden, inte med 36 månader.
    const at = await point(), young = await value(at, '2022-06-01T00:00:00+02:00', '2022-07-01T00:00:00+02:00'), booked = await value(at, '2022-05-01T00:00:00+02:00', '2022-06-01T00:00:00+02:00', { billing: 'invoiced' })
    const reasons = Object.fromEntries((await query<{ record_id: string, reason_codes: string[] }>(`select record_id,reason_codes from gridex_customer_data_purge_candidates_v1($1,array['normalized_metering_values'])`, [A])).map(row => [row.record_id, row.reason_codes]))
    expect(reasons[young.normalized]).toEqual(['pending_invoicing', 'within_retention_period', 'metering_deletion_not_activated'])
    expect(reasons[booked.normalized]).toEqual(['accounting_information', 'within_retention_period', 'metering_deletion_not_activated'])
  })

  it('ett tillstånd som avslutas får ingen raderingstid', async () => {
    const at = await point(), permissionId = await permission(at, { status: 'active', site: 'approved' })
    await db.query(`update metering_permissions set status='ended' where id=$1`, [permissionId])
    expect(await query('select status,data_erase_at from metering_permissions where id=$1', [permissionId])).toEqual([{ status: 'ended', data_erase_at: null }])
  })
})

describe('det som fanns före ändringen', () => {
  it('tar bort 30-dagarstiden men inte en avtalad tid, och bara kvitton på en radering som inte tog något', async () => {
    const rows = Object.fromEntries((await query<{ id: string, erase: string | null, erased: string | null }>(`select id,to_char(data_erase_at at time zone 'UTC','YYYY-MM-DD') erase,to_char(data_erased_at at time zone 'UTC','YYYY-MM-DD') erased
      from metering_permissions where id=any($1::uuid[])`, [Object.values(old)])).map(row => [row.id, [row.erase, row.erased]]))
    expect(Object.fromEntries(Object.entries(old).map(([key, permissionId]) => [key, rows[permissionId]]))).toEqual({
      standard: [null, null], standardByAudit: [null, null], standardWithoutEnd: [null, null], agreed: ['2027-09-01', null], agreedThenClosed: ['2027-09-01', null],
      neverEnded: ['2027-07-01', null], agreedExactThenClosed: ['2027-07-01', null], agreedAtClosing: ['2027-10-01', null], agreedInReceipt: ['2027-07-01', null], standardInReceipt: [null, null],
      emptyReceipt: [null, null], realReceipt: [null, '2026-11-01'],
    })
  })

  it('gör om den gamla tiden till den nya utan att korta ett längre eget beslut', async () => {
    expect(await query(`select company_id,category,actor_role,retention_months,basis from customer_data_purge_policies where category like '%metering%' order by category,company_id nulls first`)).toEqual([
      { company_id: null, category: 'metering_values_accounting', actor_role: null, retention_months: 84, basis: 'end_of_fiscal_year_calendar_year' },
      { company_id: null, category: 'metering_values_other', actor_role: null, retention_months: 72, basis: 'end_of_metering_calendar_year' },
      { company_id: A, category: 'metering_values_other', actor_role: null, retention_months: 72, basis: 'end_of_metering_calendar_year' },
      { company_id: B, category: 'metering_values_other', actor_role: 'provroll', retention_months: 90, basis: 'end_of_metering_calendar_year' }])
  })
})
