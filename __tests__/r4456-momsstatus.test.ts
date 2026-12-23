// r4456: PB.09, NY.65
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `39000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), ADMIN_A = id(3), ADMIN_B = id(4), PLATFORM = id(5), CUSTOMER_A = id(10), CUSTOMER_B = id(20)
type Json = Record<string, unknown>
let db: PGlite
const io = vi.hoisted(() => ({ user: '', restricted: false, calls: [] as unknown[], call: null as null | ((name: string, args: Record<string, unknown>) => Promise<unknown>) }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(decodeURIComponent(url)) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: io.user }) }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async (_user: string, company: string) => company }))
vi.mock('@/lib/customers/protectedIdentity', () => ({ RESTRICTED_CUSTOMER_MESSAGE: 'Skyddad', protectedCustomerAccess: async () => io.restricted ? 'denied' : 'allowed' }))
vi.mock('@/app/admin/customers/[id]/profile-actions.part-1', () => {
  class CustomerActionError extends Error { constructor(readonly code: string, message: string) { super(message) } }
  return { CustomerActionError, getActorUserId: async () => io.user, runCustomerCardAction: async (work: () => Promise<unknown>) => { try { return await work() } catch (error) { return { status: 'error', code: (error as { code?: string }).code, message: (error as Error).message } } } }
})
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Record<string, unknown>) => io.call!(name, args) } }))
import CustomerVatStatusSection from '@/components/admin/customers/CustomerVatStatusSection'
import CompensationSettingsForm from '@/app/admin/companies/[id]/CompensationSettingsForm'
import { saveCompensationSettingsAction } from '@/app/admin/companies/[id]/production-actions'
import { registerCustomerVatStatusAction } from '@/app/admin/customers/[id]/vat-status-actions'

const value = async <T>(sql: string, params: unknown[] = []) => Object.values((await db.query<Json>(sql, params)).rows[0] ?? {})[0] as T
async function seed(sql: string, params: unknown[] = []) { await db.exec('SET session_replication_role=replica'); await db.query(sql, params); await db.exec('SET session_replication_role=origin') }
const EXEMPT = { status: 'exempt', validFrom: '2027-01-01', registeredForOtherBusiness: false, statedBy: 'Kunden', statedAt: '2026-01-02' }
const NUMBER = 'SE000000000001'
const register = (status: Json, { company = A, actor = ADMIN_A, customer = CUSTOMER_A } = {}) => value<{ id: string }>('SELECT public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)', [company, actor, customer, JSON.stringify(status)])
const read = ({ company = A, actor = ADMIN_A, customer = CUSTOMER_A } = {}) => value<Json[]>('SELECT public.ediel_read_customer_vat_statuses_v1($1,$2,$3)', [company, actor, customer])
const settings = (values: Json, actor = PLATFORM) => value('SELECT public.ediel_save_compensation_settings_v1($1,$2,$3)', [A, actor, JSON.stringify(values)])
async function refused(work: () => Promise<unknown>) {
  await db.exec('SAVEPOINT s'); try { await work() } catch (error) { await db.exec('ROLLBACK TO SAVEPOINT s'); return (error as Error).message }
  throw new Error('expected the database to refuse')
}

beforeAll(async () => {
  vi.stubGlobal('React', React)
  db = await createFullCanonicalDatabase()
  await seedTwoTenants(db, { companyA: A, companyB: B, adminA: ADMIN_A, adminB: ADMIN_B }, ['masterdata.write', 'customers.read', 'contracts.read'])
  await seed('INSERT INTO auth.users(id,email_confirmed_at) VALUES($1,now())', [PLATFORM])
  await seed("INSERT INTO public.user_profiles(id,user_status) VALUES($1,'active')", [PLATFORM])
  await seed("INSERT INTO public.admin_users(user_id,role,is_active) VALUES($1,'super_admin',true)", [PLATFORM])
  for (const [customer, company] of [[CUSTOMER_A, A], [CUSTOMER_B, B]]) await seed("INSERT INTO public.customers(id,company_id,customer_number,customer_type) VALUES($1,$2,$3,'private')", [customer, company, `K-${customer.slice(-2)}`])
  await applyForwardMigration(db, '20261229400000_ediel_customer_vat_status')
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('BEGIN'); io.user = ADMIN_A; io.restricted = false
  io.call = async (name, args) => {
    await db.exec('SAVEPOINT call')
    try {
      const keys = Object.keys(args)
      return { data: await value(`SELECT public.${name}(${keys.map((key, n) => `${key}=>$${n + 1}`).join(',')})`, keys.map(key => args[key] && typeof args[key] === 'object' ? JSON.stringify(args[key]) : args[key])), error: null }
    } catch (error) { await db.exec('ROLLBACK TO SAVEPOINT call'); return { data: null, error: { message: (error as Error).message } } }
  }
})
afterEach(async () => { await db.exec('ROLLBACK') })

describe('registering the VAT status', () => {
  it('saves who stated it, when, and from which day, and keeps the earlier row', async () => {
    await register(EXEMPT); await register({ ...EXEMPT, status: 'taxable', validFrom: '2027-02-15', vatNumber: 'se 000000-0000 01', registeredForOtherBusiness: true })
    expect(await read()).toMatchObject([{ status: 'taxable', validFrom: '2027-02-15', vatNumber: NUMBER }, { status: 'exempt', validFrom: '2027-01-01', statedBy: 'Kunden', statedAt: '2026-01-02' }])
    expect(await value("SELECT count(*)::int FROM public.audit_logs WHERE entity_type='customer_vat_status' AND company_id=$1", [A])).toBe(2)
    expect(await value<string>("SELECT string_agg(new_values::text,'') FROM public.audit_logs WHERE entity_type='customer_vat_status'")).not.toContain(NUMBER)
  })
  it.each([
    ['taxable without a VAT number', { status: 'taxable' }, 'customer_vat_status_number_mismatch'],
    ['a VAT number in the wrong form', { status: 'taxable', vatNumber: '556000' }, 'customer_vat_status_invalid'],
    ['a VAT number on an exempt customer', { vatNumber: NUMBER }, 'customer_vat_status_number_mismatch'],
    ['exempt although registered for other business', { registeredForOtherBusiness: true }, 'customer_vat_status_decision_required'],
    ['outside VAT although registered', { status: 'outside_vat', registeredForOtherBusiness: true }, 'customer_vat_status_decision_required'],
    ['exempt from a day before the decision', { registeredForOtherBusiness: true, decisionDate: '2027-01-02', decisionRef: 'Beslut' }, 'customer_vat_status_before_decision'],
    ['a decision without a reference', { registeredForOtherBusiness: true, decisionDate: '2026-01-02' }, 'customer_vat_status_invalid'],
    ['an unanswered question about other business', { registeredForOtherBusiness: null }, 'customer_vat_status_invalid'],
    ['a statement from the future', { statedAt: '2999-01-01' }, 'customer_vat_status_invalid'],
    ['nobody who stated it', { statedBy: ' ' }, 'customer_vat_status_invalid'],
    ['a missing start date', { validFrom: null }, 'customer_vat_status_invalid'],
    ['a day that does not exist', { validFrom: '2027-02-30' }, 'customer_vat_status_invalid'],
    ['an unknown status', { status: 'maybe' }, 'customer_vat_status_invalid'],
  ])('refuses %s', async (_name, change, message) => { expect(await refused(() => register({ ...EXEMPT, ...change }))).toBe(message); expect(await read()).toEqual([]) })
  it('accepts an exemption from the day of the decision', async () => {
    await register({ ...EXEMPT, registeredForOtherBusiness: true, decisionDate: '2027-01-01', decisionRef: 'Beslut 1' })
    expect(await read()).toMatchObject([{ status: 'exempt', decisionDate: '2027-01-01', decisionRef: 'Beslut 1' }])
  })
  it('never changes or removes a row', async () => {
    await register(EXEMPT)
    for (const sql of ["UPDATE gridex_production_settings.customer_vat_statuses SET status='outside_vat'", 'DELETE FROM gridex_production_settings.customer_vat_statuses', 'TRUNCATE gridex_production_settings.customer_vat_statuses'])
      expect(await refused(() => db.query(sql))).toBe('production_compensation_history_immutable')
  })
})

describe('company boundaries', () => {
  it('refuses A for B\'s customer and never shows A\'s status to B', async () => {
    await register(EXEMPT)
    expect(await refused(() => register(EXEMPT, { customer: CUSTOMER_B }))).toBe('customer_vat_status_customer_not_found')
    expect(await refused(() => register(EXEMPT, { company: B, customer: CUSTOMER_B }))).toBe('customer_vat_status_forbidden')
    expect(await refused(() => read({ company: A, actor: ADMIN_B }))).toBe('customer_vat_status_forbidden')
    expect(await read({ company: B, actor: ADMIN_B, customer: CUSTOMER_A })).toEqual([]); expect(await read({ company: B, actor: ADMIN_B, customer: CUSTOMER_B })).toEqual([])
  })
  it.each(['anon', 'authenticated'] as const)('is closed for %s', async role => {
    for (const signature of ['ediel_register_customer_vat_status_v1(uuid,uuid,uuid,jsonb)', 'ediel_read_customer_vat_statuses_v1(uuid,uuid,uuid)', 'ediel_save_compensation_settings_v1(uuid,uuid,jsonb)', 'ediel_read_compensation_settings_v1(uuid,uuid)']) {
      expect(await value("SELECT has_function_privilege($1,$2,'EXECUTE')", [role, `public.${signature}`])).toBe(false)
      expect(await value("SELECT has_function_privilege('service_role',$1,'EXECUTE')", [`public.${signature}`])).toBe(true)
    }
    for (const table of ['customer_vat_statuses', 'compensation_settings']) expect(await value("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE')", [role, `gridex_production_settings.${table}`])).toBe(false)
  })
})

describe('the customer card', () => {
  const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, item] of Object.entries({ customer_id: CUSTOMER_A, expected_company_id: A, status: 'exempt', valid_from: '2027-01-01', registered_for_other_business: 'no', stated_by: 'Kunden', stated_at: '2026-01-02', ...values })) data.set(key, item); return data }
  const act = (values: Record<string, string> = {}) => registerCustomerVatStatusAction({ status: 'idle' }, form(values))
  const card = async () => renderToStaticMarkup(await CustomerVatStatusSection({ customerId: CUSTOMER_A, companyId: A, actorUserId: ADMIN_A, canWrite: false }))
  it('says that the information is missing instead of deriving it from the customer type', async () => {
    expect(await card()).toContain('Uppgift saknas. Ingen självfaktura kan utfärdas')
    expect(await act({ valid_from: '2026-01-01' })).toEqual({ status: 'success', message: 'Momsstatusen är registrerad.' }); expect(await card()).toContain('Gäller i dag: Undantagen från moms')
  })
  it('explains the refusal and keeps an unanswered question unanswered', async () => {
    expect(await act({ registered_for_other_business: 'yes' })).toMatchObject({ status: 'error', message: expect.stringContaining('kräver Skatteverkets beslut') })
    expect(await act({ registered_for_other_business: '' })).toMatchObject({ code: 'customer_vat_status_invalid' })
    expect(await act({ customer_id: CUSTOMER_B })).toMatchObject({ message: 'Kunden hittades inte.' })
    io.restricted = true; expect(await act()).toMatchObject({ code: 'customer_restricted' }); expect(await read()).toEqual([])
  })
  it('shows a failed read as a failure, not as missing', async () => {
    io.call = async () => ({ data: null, error: { message: 'x' } }); expect(await card()).toContain('kunde inte hämtas'); expect(await card()).not.toContain('Uppgift saknas')
  })
})

describe('the company\'s settings', () => {
  const readSettings = () => value<Json | null>('SELECT public.ediel_read_compensation_settings_v1($1,$2)', [A, ADMIN_A])
  it('have no value from the start, and the proposed VAT rate counts only when somebody confirmed it', async () => {
    io.user = PLATFORM
    expect(await readSettings()).toBeFalsy()
    const data = new FormData(); for (const [key, item] of Object.entries({ company_id: A, exemption_warning_distance: '5000,50', fee_vat_percent: '25' })) data.set(key, item)
    await expect(saveCompensationSettingsAction(data)).rejects.toThrow('success=')
    expect(await readSettings()).toEqual({ exemptionWarningDistanceSek: '5000.50', feeVatPercent: null, feeVatConfirmedBy: null, feeVatConfirmedOn: null })
    data.set('fee_vat_confirmed_by', 'Ekonomi'); await expect(saveCompensationSettingsAction(data)).rejects.toThrow('error=')
    data.set('fee_vat_confirmed_on', '2026-01-02'); await expect(saveCompensationSettingsAction(data)).rejects.toThrow('success=')
    expect(await readSettings()).toMatchObject({ feeVatPercent: '25.00', feeVatConfirmedBy: 'Ekonomi' })
    // The saved confirmation follows an unchanged rate only.
    data.delete('fee_vat_confirmed_by'); data.delete('fee_vat_confirmed_on'); data.set('exemption_warning_distance', '6000')
    await expect(saveCompensationSettingsAction(data)).rejects.toThrow('success=')
    expect(await readSettings()).toMatchObject({ exemptionWarningDistanceSek: '6000.00', feeVatPercent: '25.00', feeVatConfirmedBy: 'Ekonomi', feeVatConfirmedOn: '2026-01-02' })
    data.set('fee_vat_percent', '12'); await expect(saveCompensationSettingsAction(data)).rejects.toThrow('error=')
    expect(await readSettings()).toMatchObject({ feeVatPercent: '25.00' })
  })
  it('belong to one company, are never changed and are closed to clients', async () => {
    await settings({ exemptionWarningDistanceSek: '5000' })
    const readFor = (company: string, actor: string) => value<Json | null>('SELECT public.ediel_read_compensation_settings_v1($1,$2)', [company, actor])
    expect(await readFor(A, ADMIN_A)).toMatchObject({ exemptionWarningDistanceSek: '5000.00' })
    expect(await readFor(B, ADMIN_B)).toBeFalsy()
    expect(await refused(() => readFor(A, ADMIN_B))).toBe('production_settings_forbidden')
    for (const sql of ['UPDATE gridex_production_settings.compensation_settings SET fee_vat_percent=NULL', 'DELETE FROM gridex_production_settings.compensation_settings', 'TRUNCATE gridex_production_settings.compensation_settings'])
      expect(await refused(() => db.query(sql))).toBe('production_compensation_history_immutable')
    expect((await db.query("SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS forced, has_table_privilege('authenticated',oid,'SELECT') AS app, has_table_privilege('anon',oid,'SELECT') AS anon FROM pg_class WHERE relnamespace='gridex_production_settings'::regnamespace AND relname IN ('compensation_settings','customer_vat_statuses') ORDER BY 1")).rows)
      .toEqual(['compensation_settings', 'customer_vat_statuses'].map(relname => ({ relname, rls: true, forced: true, app: false, anon: false })))
  })
  it('are written by a platform administrator only', async () => { expect(await refused(() => settings({}, ADMIN_A))).toBe('production_settings_forbidden') })
  it('ask for what is not filled in', () => {
    const html = renderToStaticMarkup(React.createElement(CompensationSettingsForm, { companyId: A, settings: { exemptionWarningDistanceSek: null, feeVatPercent: null, feeVatConfirmedBy: null, feeVatConfirmedOn: null } }))
    expect(html).toContain('Fyll i hur nära gränsen'); expect(html).toContain('inte bekräftad av redovisningsansvarig')
  })
})
