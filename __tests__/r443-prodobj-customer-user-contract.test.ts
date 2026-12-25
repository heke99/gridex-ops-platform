// r443: prod-objekt
// Main 72 (kundärenden, dokumenttolkning, användare) plus behörighetsdatumen och de
// värdebärande prodkolumnerna ur granskningen av de 246 osäkra objekten. Hela GEN-exporten
// laddas i PGlite; den verkliga koden anropas genom supabase-js mot riktig SQL, före och
// efter framåtmigreringen 20261222500100.
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteRestFetch, type RestLogEntry } from './helpers/r443PgliteRest'

const holder = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({
  get supabaseService() { return holder.client },
  SUPABASE_SERVICE_URL: 'http://pglite.local',
}))

const { createLifecycleDecisionFromCase } = await import('@/lib/operations/switchLifecycleBlocks')
const { listCustomerPortalAccountsByCustomerId } = await import('@/lib/customer-portal/admin')
const { createDocumentAiExtraction, reviewDocumentAiExtraction } = await import('@/lib/customers/documentAiExtraction')
const { getAdminUserById, overrideValidity } = await import('@/lib/rbac/getAdminUserById')
const { clearTemporaryPasswordFlags } = await import('@/lib/auth/directAccountProvisioning')

const MIGRATION = fs.readFileSync('supabase/migrations/20261222500100_prodobj_customer_user_contract.sql', 'utf8')
// Schemafångsten före migreringen. Dagens schema.sql innehåller den redan.
const PRE_MIGRATION_CAPTURE = 'f35faac22d84ae4fad09744bc047f95af2d21fed'
const COMPANY_A = '0a000000-0000-4000-8000-00000000000a'
const COMPANY_B = '0b000000-0000-4000-8000-00000000000b'
const CUSTOMER_A = '3a000000-0000-4000-8000-00000000000a'
const CUSTOMER_B = '3b000000-0000-4000-8000-00000000000b'
const USER = '4a000000-0000-4000-8000-00000000000a'
const ADMIN = '4b000000-0000-4000-8000-00000000000b'

type Db = { db: PGlite; client: SupabaseClient; log: RestLogEntry[] }

async function seedRow(db: PGlite, table: string, row: Record<string, unknown>) {
  const keys = Object.keys(row).map((key) => `"${key}"`).join(', ')
  await db.query(`insert into ${table} (${keys}) select ${keys} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(row)])
}

async function database(migrated: boolean): Promise<Db> {
  const db = await createFullCanonicalDatabase(migrated ? undefined : PRE_MIGRATION_CAPTURE)
  if (migrated) await db.exec(MIGRATION)
  await db.exec(`insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace on conflict do nothing`)
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into auth.users(id, email, email_confirmed_at) values ($1, 'user@example.invalid', now()), ($2, 'admin@example.invalid', now())`, [USER, ADMIN])
  await db.query(`insert into public.user_profiles(id, user_status) values ($1, 'active'), ($2, 'active')`, [USER, ADMIN])
  await db.query(`insert into public.companies(id, name, status) values ($1, 'Synthetic A', 'active'), ($2, 'Synthetic B', 'active')`, [COMPANY_A, COMPANY_B])
  await seedRow(db, 'public.customers', { id: CUSTOMER_A, company_id: COMPANY_A, customer_type: 'private', status: 'active' })
  await seedRow(db, 'public.customers', { id: CUSTOMER_B, company_id: COMPANY_B, customer_type: 'private', status: 'active' })
  await seedRow(db, 'public.customer_portal_accounts', { company_id: COMPANY_A, customer_id: CUSTOMER_A, user_id: USER, match_method: 'manual', ...(migrated ? { notes: 'A-notering' } : {}) })
  await seedRow(db, 'public.customer_portal_accounts', { company_id: COMPANY_B, customer_id: CUSTOMER_B, user_id: ADMIN, match_method: 'manual' })
  await db.exec('set session_replication_role = origin')
  const log: RestLogEntry[] = []
  const client = createClient('http://pglite.local', 'service-role-test', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: pgliteRestFetch(() => db, log) },
  })
  return { db, client, log }
}

let before: Db
let after: Db
const use = (target: Db) => { holder.client = target.client; return target }

beforeAll(async () => {
  before = await database(false)
  after = await database(true)
}, 900_000)
afterAll(async () => { await before?.db.close(); await after?.db.close() })

const withdrawalCase = (id: string, companyId: string, customerId: string) => ({
  id, company_id: companyId, customer_id: customerId, case_type: 'withdrawal', title: 'Ånger',
  metadata: { receivedChannel: 'phone', notes: 'Kunden ringde' }, withdrawal_requested_at: '2026-12-20T09:00:00.000Z',
  created_at: '2026-12-20T09:30:00.000Z', metering_point_id: null, site_id: null, customer_contract_id: null,
})

describe('r443 prod-objekt kund: livscykelbeslut från kundärende', () => {
  it('main utan migreringen tappar beslutet tyst (null, ingen faktureringsspärr)', async () => {
    const target = use(before)
    expect(await createLifecycleDecisionFromCase(target.client as never, withdrawalCase('5a000000-0000-4000-8000-00000000000a', COMPANY_A, CUSTOMER_A) as never, ADMIN)).toBeNull()
    expect((await target.db.query(`select count(*)::int as n from public.customer_lifecycle_decisions`)).rows).toEqual([{ n: 0 }])
  })

  it('med migreringen sparas mottagningsdatum, kanal, notering och källärende, idempotent per ärende och bolag', async () => {
    const target = use(after)
    const caseA = withdrawalCase('5a000000-0000-4000-8000-00000000000a', COMPANY_A, CUSTOMER_A)
    const first = await createLifecycleDecisionFromCase(target.client as never, caseA as never, ADMIN)
    expect(first).toBeTruthy()
    expect(await createLifecycleDecisionFromCase(target.client as never, caseA as never, ADMIN)).toBe(first)
    await createLifecycleDecisionFromCase(target.client as never, withdrawalCase('5b000000-0000-4000-8000-00000000000b', COMPANY_B, CUSTOMER_B) as never, ADMIN)
    const rows = (await target.db.query(`select company_id, customer_id, billing_blocked, received_channel, notes, source_customer_case_id, received_at
      from public.customer_lifecycle_decisions order by company_id`)).rows as Array<Record<string, unknown>>
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ company_id: COMPANY_A, customer_id: CUSTOMER_A, billing_blocked: true, received_channel: 'phone', notes: 'Kunden ringde', source_customer_case_id: caseA.id })
    expect(new Date(rows[0].received_at as string).toISOString()).toBe(caseA.withdrawal_requested_at)
    expect(rows[1]).toMatchObject({ company_id: COMPANY_B, customer_id: CUSTOMER_B })
  })
})

describe('r443 prod-objekt kund: portalkonton och dokumenttolkning', () => {
  it('portalkontolistan läser notes och bara det egna bolaget; utan migreringen felar läsningen', async () => {
    use(before)
    await expect(listCustomerPortalAccountsByCustomerId(CUSTOMER_A, { companyId: COMPANY_A })).rejects.toBeTruthy()
    use(after)
    const rows = await listCustomerPortalAccountsByCustomerId(CUSTOMER_A, { companyId: COMPANY_A })
    expect(rows.map((row) => (row as { notes?: string }).notes)).toEqual(['A-notering'])
    expect(await listCustomerPortalAccountsByCustomerId(CUSTOMER_A, { companyId: COMPANY_B })).toEqual([])
  })

  it('tolkningen sparas med parser- och källfält och godkänns bara inom bolaget', async () => {
    use(after)
    const created = await createDocumentAiExtraction({
      companyId: COMPANY_A, actorUserId: ADMIN, customerId: CUSTOMER_A, rawText: 'Fullmakt för anläggning 735999999999999999',
      storagePath: 'a/fullmakt.pdf', mimeType: 'application/pdf', parserVendor: 'synthetic', parserVersion: 'v9',
    }) as Record<string, unknown>
    expect(created).toMatchObject({ company_id: COMPANY_A, ocr_status: 'staged', parser_vendor: 'synthetic', parser_version: 'v9', storage_path: 'a/fullmakt.pdf', mime_type: 'application/pdf', conflict_reasons: [], bounding_boxes: {} })
    expect(created.source_file_sha256).toMatch(/^[0-9a-f]{64}$/)
    await expect(reviewDocumentAiExtraction({ companyId: COMPANY_B, actorUserId: ADMIN, extractionId: String(created.id), status: 'approved_for_apply' })).rejects.toBeTruthy()
    await expect(reviewDocumentAiExtraction({ companyId: COMPANY_A, actorUserId: ADMIN, extractionId: String(created.id), status: 'approved_for_apply' })).rejects.toThrow('Bekräfta fullmaktens mottagare')
    const approved = await reviewDocumentAiExtraction({ companyId: COMPANY_A, actorUserId: ADMIN, extractionId: String(created.id), status: 'approved_for_apply', recipientConfirmed: true, reviewNotes: 'Mottagaren står i originalet.' }) as Record<string, unknown>
    expect(approved).toMatchObject({ status: 'approved_for_apply', approved_by: ADMIN })
    expect(approved.approved_at).toBeTruthy()
  })
})

describe('r443 prod-objekt användare: behörighetsbegränsningar och lösenordsflaggor', () => {
  const insertOverride = async (target: Db, key: string, validTo: string | null, extra: Record<string, unknown> = {}) => {
    await target.db.exec('set session_replication_role = replica')
    await seedRow(target.db, 'public.user_permission_overrides', { user_id: USER, company_id: null, permission_key: key, effect: 'deny', is_active: true, valid_to: validTo, ...extra })
    await target.db.exec('set session_replication_role = origin')
  }

  it('valid_from/valid_to är de upprätthållna datumen: utgången deny nekar inte, aktiv deny nekar', async () => {
    const target = use(after)
    await target.db.exec('set session_replication_role = replica')
    await target.db.query(`insert into public.permissions(key, name, is_active) values ('customers.read', 'customers.read', true), ('invoices.read', 'invoices.read', true), ('contracts.read', 'contracts.read', true) on conflict do nothing`)
    await target.db.query(`insert into public.admin_users(user_id, role, is_active) values ($1, 'super_admin', true)`, [USER])
    await target.db.exec('set session_replication_role = origin')
    await insertOverride(target, 'customers.read', '2026-01-01T00:00:00Z')
    await insertOverride(target, 'invoices.read', '2099-01-01T00:00:00Z')
    // Äldre prodkolumn: ett expires_at i det förflutna utan valid_to är inte en upprätthållen gräns.
    await insertOverride(target, 'contracts.read', null, { expires_at: '2026-01-01T00:00:00Z' })
    const allowed = async (key: string) => (await target.db.query<{ ok: boolean }>(`select public.gridex_actor_has_company_permission($1, $2, $3) as ok`, [USER, COMPANY_A, key])).rows[0].ok
    expect(await allowed('customers.read')).toBe(true)
    expect(await allowed('invoices.read')).toBe(false)
    expect(await allowed('contracts.read')).toBe(false)

    const user = await getAdminUserById(USER)
    const byKey = Object.fromEntries((user?.overrides ?? []).map((row) => [row.permissions?.key, row]))
    expect(byKey['customers.read']).toMatchObject({ is_effective: false })
    expect(new Date(byKey['customers.read'].expires_at!).toISOString()).toBe('2026-01-01T00:00:00.000Z')
    expect(byKey['invoices.read']).toMatchObject({ is_effective: true })
    expect(byKey['contracts.read']).toMatchObject({ is_effective: true, expires_at: null })
    expect(byKey['contracts.read'].granted_at).toBeTruthy()
  })

  it('utan migreringen felar administratörens användarvy (relationen roles och granted_at/expires_at saknas)', async () => {
    use(before)
    await expect(getAdminUserById(USER)).rejects.toBeTruthy()
  })

  it('overrideValidity: gränserna är halvöppna [valid_from, valid_to)', () => {
    const now = Date.parse('2026-12-21T12:00:00Z')
    expect(overrideValidity({ valid_from: '2026-12-21T12:00:00Z', valid_to: null }, now).is_effective).toBe(true)
    expect(overrideValidity({ valid_from: null, valid_to: '2026-12-21T12:00:00Z' }, now).is_effective).toBe(false)
    expect(overrideValidity({ valid_from: '2026-12-22T00:00:00Z', valid_to: null }, now).is_effective).toBe(false)
    expect(overrideValidity({ valid_from: null, valid_to: null, granted_at: '2026-12-01T00:00:00Z' }, now)).toEqual({ granted_at: '2026-12-01T00:00:00Z', expires_at: null, is_effective: true })
  })

  it('lösenordsbyte nollställer must_change_password och sätter password_changed_at', async () => {
    const target = use(after)
    await target.db.query(`update public.user_profiles set must_change_password = true, temporary_password_set_at = now() where id = $1`, [USER])
    await clearTemporaryPasswordFlags(USER)
    const [row] = (await target.db.query<{ must_change_password: boolean; password_changed_at: unknown; temporary_password_set_at: unknown }>(
      `select must_change_password, password_changed_at, temporary_password_set_at from public.user_profiles where id = $1`, [USER])).rows
    expect(row.must_change_password).toBe(false)
    expect(row.password_changed_at).toBeTruthy()
    expect(row.temporary_password_set_at).toBeTruthy()
  })

  it('värdebärande prodkolumner finns i main: auth_email_events.message och user_profiles.temporary_password_set_at', async () => {
    const columns = async (target: Db) => (await target.db.query<{ c: string }>(`select table_name || '.' || column_name as c from information_schema.columns
      where table_schema = 'public' and (table_name, column_name) in (('auth_email_events', 'message'), ('user_profiles', 'temporary_password_set_at'), ('user_profiles', 'active_company_id')) order by 1`)).rows.map((row) => row.c)
    expect(await columns(before)).toEqual([])
    expect(await columns(after)).toEqual(['auth_email_events.message', 'user_profiles.active_company_id', 'user_profiles.temporary_password_set_at'])
    await expect(after.db.query(`update public.user_profiles set active_company_id = gen_random_uuid() where id = $1`, [USER])).rejects.toThrow(/user_profiles_active_company_id_fkey/)
  })
})
