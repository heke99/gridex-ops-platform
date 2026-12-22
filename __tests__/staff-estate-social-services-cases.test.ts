// J6: personalen registrerar dödsbo/konkursbo och underrättelse till socialnämnden på kundkortet. Åtgärderna körs mot
// de faktiska migreringarna i PostgreSQL (PGlite). Två bolag. Inte prov mot den riktiga databasens RLS.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown, company: '', platform: false, denied: false, permissions: [] as string[][] }))
const db = () => port.db as PGlite
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), B = uid(2), CUSTOMER_A = uid(11), BUSINESS_A = uid(12), CUSTOMER_B = uid(13), CONTRACT_A = uid(21), CONTRACT_NO_POINT = uid(22), CONTRACT_B = uid(23), POINT = uid(31), STAFF = uid(5)

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async (permissions: string[]) => {
    port.permissions.push(permissions)
    if (port.denied) throw new Error('Forbidden')
    return { userId: STAFF, isPlatformAdmin: port.platform }
  },
  requireCompanyOperationalActionAccess: async () => ({ userId: STAFF }),
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: port.platform ? null : port.company, isPlatformAdmin: port.platform }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Row) => {
  const keys = Object.keys(args)
  await db().exec('begin; set local role service_role')
  try {
    const result = await db().query<{ result: unknown }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) result`,
      keys.map((key) => args[key] && typeof args[key] === 'object' ? JSON.stringify(args[key]) : args[key]))
    await db().exec('commit')
    return { data: result.rows[0].result, error: null }
  } catch (error) {
    await db().exec('rollback')
    return { data: null, error: { message: (error as Error).message } }
  }
} } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string, table: string, columns: string) => {
  const where: string[] = ['company_id = $1'], params: unknown[] = [company]
  const run = async () => (await db().query<Row>(`select ${columns} from public.${table} where ${where.join(' and ')}`, params)).rows
  const query = {
    eq: (column: string, value: unknown) => { params.push(value); where.push(`${column} = $${params.length}`); return query },
    in: (column: string, values: unknown[]) => { params.push(values); where.push(`${column} = any($${params.length})`); return query },
    order: () => query, limit: () => query,
    maybeSingle: async () => ({ data: (await run())[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then((data) => ({ data, error: null })).then(resolve, reject),
  }
  return query
} }))

import { manageLegalCaseAction, registerEstateCaseAction, registerSocialServicesNoticeAction } from '@/app/admin/customers/[id]/legal-case-actions'
import { listStaffLegalCases } from '@/lib/customer-legal/staffLegalCases'

const idle = { status: 'idle' as const, message: '' }
const form = (values: Row) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, String(value)); return data }
const estate = (over: Row = {}) => form({ company_id: A, customer_id: CUSTOMER_A, notified_on: '2026-12-01', estate_kind: 'dodsbo', ...over })
const social = (over: Row = {}) => form({ company_id: A, customer_id: CUSTOMER_A, contract_id: CONTRACT_A, municipality_code: '0180', payment_demand_reference: 'BET-1',
  payment_demand_sent_on: '2026-12-01', notified_on: '2026-12-01', protected_customer: 'no', chosen_measure: 'avvaktan', ...over })
const manage = (recordId: string, over: Row) => manageLegalCaseAction(idle, form({ company_id: A, customer_id: CUSTOMER_A, record_id: recordId, ...over }))
const newContract = () => db().query('insert into public.customer_contracts (id, company_id, customer_id) values (gen_random_uuid(), $1, $2)', [A, CUSTOMER_A])
  .then(() => 'ok', (error: Error) => error.message)

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`set check_function_bodies = on; create role anon; create role authenticated; create role service_role bypassrls;
    create function public.gridex_can_read_company(uuid) returns boolean language sql stable as $$ select false $$;
    create table public.platform_table_classification (table_name text primary key, kind text, rationale text, null_company_meaning text, classified_by text);
    create table public.companies (id uuid primary key, archived_at timestamptz);
    create table public.customers (id uuid primary key, company_id uuid not null, customer_type text);
    create table public.customer_contracts (id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid);
    create table public.audit_logs (id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text not null,
      entity_id text not null, action text not null, old_values jsonb, new_values jsonb, metadata jsonb);
    grant all on all tables in schema public to service_role;`)
  await db().exec(fs.readFileSync('supabase/migrations/20261212510000_customer_legal_records.sql', 'utf8'))
  await db().exec(fs.readFileSync('supabase/migrations/20261224924000_staff_estate_and_social_services_cases.sql', 'utf8'))
  // The existing block of new contracts for an open estate, as stored in the schema.
  const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
  const start = schema.indexOf('CREATE FUNCTION public.gridex_block_contract_for_open_estate_v1()')
  await db().exec(schema.slice(start, schema.indexOf('\n$$;', start) + 4))
  await db().exec('create trigger customer_contracts_open_estate_guard before insert on public.customer_contracts for each row execute function public.gridex_block_contract_for_open_estate_v1()')
  await db().query('insert into public.companies values ($1), ($2)', [A, B])
  await db().query(`insert into public.customers values ($1, $2, 'private'), ($3, $2, 'business'), ($4, $5, 'private')`, [CUSTOMER_A, A, BUSINESS_A, CUSTOMER_B, B])
}, 60_000)
afterAll(async () => { await db().close() })
beforeEach(async () => {
  Object.assign(port, { company: A, platform: false, denied: false, permissions: [] })
  await db().exec('delete from public.customer_legal_records; delete from public.customer_contracts; delete from public.audit_logs')
  await db().query('insert into public.customer_contracts values ($1, $2, $3, $4), ($5, $2, $3, null), ($6, $7, $8, $4)', [CONTRACT_A, A, CUSTOMER_A, POINT, CONTRACT_NO_POINT, CONTRACT_B, B, CUSTOMER_B])
})

describe('dödsbo och konkursbo', () => {
  it('ett registrerat dödsbo stoppar nytt avtal tills företrädaren är kontrollerad och någon tar över', async () => {
    expect(await registerEstateCaseAction(idle, estate())).toMatchObject({ status: 'success' })
    const [record] = await listStaffLegalCases(A, CUSTOMER_A)
    expect(record).toMatchObject({ kind: 'estate_case', closedAt: null, details: { estateKind: 'dodsbo', representativeVerified: false } })
    expect(await newContract()).toContain('customer_estate_contract_blocked')
    expect(await manage(record.id, { case_action: 'update', case_kind: 'estate_case', estate_kind: 'dodsbo', representative_role: 'dodsbodelagare',
      representative_verified: 'yes', document_reference: 'BOU-17', contract_decision: 'overtas' })).toEqual({ status: 'success', message: 'Ärendet är uppdaterat.' })
    expect(await newContract()).toBe('ok')
    const audit = (await db().query<Row>(`select company_id, actor_user_id, new_values from public.audit_logs where action = 'customer_legal_case.update'`)).rows
    expect(audit).toEqual([{ company_id: A, actor_user_id: STAFF, new_values: { kind: 'estate_case', customerId: CUSTOMER_A,
      changedFields: ['contractDecision', 'documentReference', 'representativeRole', 'representativeVerified'] } }])
    expect(JSON.stringify(audit)).not.toContain('BOU-17')
  })

  it('avslutas och öppnas igen; en kund har högst ett öppet bo', async () => {
    await registerEstateCaseAction(idle, estate())
    const [record] = await listStaffLegalCases(A, CUSTOMER_A)
    expect(await registerEstateCaseAction(idle, estate({ notified_on: '2026-12-02' }))).toEqual({ status: 'error', message: 'Kunden har redan ett öppet dödsbo eller konkursbo. Uppdatera det i stället.' })
    await manage(record.id, { case_action: 'close' })
    expect(await newContract()).toBe('ok')
    expect((await manage(record.id, { case_action: 'update', case_kind: 'estate_case', estate_kind: 'dodsbo' })).message).toContain('avslutat')
    expect(await registerEstateCaseAction(idle, estate())).toMatchObject({ status: 'error', message: expect.stringContaining('samma datum') })
    await manage(record.id, { case_action: 'reopen' })
    expect(await newContract()).toContain('customer_estate_contract_blocked')
  })

  it.each([
    [{ estate_kind: '' }, 'Välj dödsbo eller konkursbo.'],
    [{ notified_on: '2999-01-01' }, 'framåt i tiden'],
    [{ contract_decision: 'fortsatter' }, 'Verifiera företrädaren innan'],
    [{ representative_role: 'forvaltare', representative_verified: 'yes' }, 'Ange underlagets nummer.'],
    [{ document_reference: '19121212-1212' }, 'inte ett personnummer'],
  ])('sparar inget när uppgifterna inte räcker: %o', async (over, message) => {
    const result = await registerEstateCaseAction(idle, estate(over))
    expect(result.status).toBe('error')
    expect(result.message).toContain(message)
    expect(await listStaffLegalCases(A, CUSTOMER_A)).toEqual([])
  })
})

describe('underrättelse till socialnämnden', () => {
  it('knyts till avtalet och dess mätpunkt från databasen', async () => {
    expect(await registerSocialServicesNoticeAction(idle, social())).toEqual({ status: 'success', message: 'Underrättelsen är registrerad.' })
    const rows = (await db().query<Row>('select company_id, contract_id, metering_point_id, details, created_by from public.customer_legal_records')).rows
    expect(rows).toEqual([{ company_id: A, contract_id: CONTRACT_A, metering_point_id: POINT, created_by: STAFF, details: { municipalityCode: '0180',
      paymentDemandReference: 'BET-1', paymentDemandSentOn: '2026-12-01', protectedCustomer: false, chosenMeasure: 'avvaktan' } }])
  })

  it('säger till när den inte skickades samtidigt som betalningsuppmaningen', async () => {
    const result = await registerSocialServicesNoticeAction(idle, social({ notified_on: '2026-12-03' }))
    expect(result).toMatchObject({ status: 'success', message: expect.stringContaining('inte samma dag') })
  })

  it('avbrott kan inte väljas för en skyddad kund, varken i formuläret eller i databasen', async () => {
    expect((await registerSocialServicesNoticeAction(idle, social({ protected_customer: 'yes', chosen_measure: 'avbrott' }))).message).toContain('skyddad kund')
    await registerSocialServicesNoticeAction(idle, social({ protected_customer: 'yes' }))
    const [record] = await listStaffLegalCases(A, CUSTOMER_A)
    await expect(db().query(`select public.gridex_manage_customer_legal_case_v1($1, $2, 'update', '{"chosenMeasure":"avbrott"}', $3)`, [A, record.id, STAFF])).rejects.toThrow('customer_legal_invalid_input')
  })

  it.each([
    [{ customer_id: BUSINESS_A }, 'bara för konsumenter'],
    [{ contract_id: CONTRACT_NO_POINT }, 'saknar koppling till en mätpunkt'],
    [{ contract_id: CONTRACT_B }, 'Avtalet hittades inte'],
    [{ municipality_code: 'Sthlm' }, 'fyra siffror'],
  ])('sparar inget: %o', async (over, message) => {
    expect((await registerSocialServicesNoticeAction(idle, social(over))).message).toContain(message)
    expect((await db().query('select 1 from public.customer_legal_records')).rows).toEqual([])
  })
})

describe('bolag och behörighet', () => {
  it('ett annat bolag varken ser, ändrar eller registrerar', async () => {
    await registerEstateCaseAction(idle, estate())
    const [record] = await listStaffLegalCases(A, CUSTOMER_A)
    port.company = B
    expect(await registerEstateCaseAction(idle, estate({ notified_on: '2026-12-02' }))).toEqual({ status: 'error', message: 'Kunden hittades inte.' })
    expect((await manageLegalCaseAction(idle, form({ company_id: B, customer_id: CUSTOMER_A, record_id: record.id, case_action: 'close' }))).message).toBe('Ärendet hittades inte för kunden.')
    expect((await registerEstateCaseAction(idle, estate({ company_id: B }))).message).toBe('Ärendet hittades inte för kunden.')
    await expect(db().query(`select public.gridex_manage_customer_legal_case_v1($1, $2, 'close', '{}', $3)`, [B, record.id, STAFF])).rejects.toThrow('customer_legal_record_not_found')
    expect((await listStaffLegalCases(A, CUSTOMER_A))[0].closedAt).toBeNull()
  })

  it('kräver masterdata.write, och funktionen är bara för servern', async () => {
    port.denied = true
    expect(await registerEstateCaseAction(idle, estate())).toEqual({ status: 'error', message: 'Du saknar behörighet att registrera det här.' })
    expect(port.permissions).toEqual([['masterdata.write']])
    const fn = 'public.gridex_manage_customer_legal_case_v1(uuid,uuid,text,jsonb,uuid)'
    expect((await db().query(`select has_function_privilege('anon', $1, 'execute') a, has_function_privilege('authenticated', $1, 'execute') b, has_function_privilege('service_role', $1, 'execute') c`, [fn])).rows)
      .toEqual([{ a: false, b: false, c: true }])
  })
})
