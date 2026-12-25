// r4456: 25.6b
// Automationskontot prövas på samma sätt som månadskörningen i databasen gör, och ett nekat bolag
// får ett ärende medan de andra bolagen körs. Alla uppgifter är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { applyPendingMigrations } from './helpers/companyIsolationDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole, type SqlFault } from './helpers/pgliteServiceClient'
import { clientA, clientB, companies, gridex } from './helpers/supplyReceptionStack'
import { runMonthlyBillingAutomation } from '@/lib/billing/monthlyAutomation'
import { readMonthlyBillingActorCase } from '@/lib/billing/monthlyBillingActorCase'
import { automationAccountPanel } from '@/app/admin/system-health/automationAccountPanel'

const io = vi.hoisted(() => ({ service: {} as Record<string, unknown>, prepare: vi.fn(async () => ({ underlays: 1, created: 1, blocked: 0, failed: 0 })) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io.service, renewMonthlyBillingLease: vi.fn(async () => true) }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: vi.fn() }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ getBillingPeriodLock: async () => null }))
vi.mock('@/lib/metering/monthlyAutopilot', () => ({ runMeteringMarketDataAutopilot: async () => ({ review: 0, stopped: 0, requested: 0 }) }))
vi.mock('@/lib/billing/underlayEngine', () => ({ generateBillingUnderlaysForMonth: async () => ({ results: [] }) }))
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({ prepareInvoiceDraftsForReview: io.prepare }))

const account = 'a0000000-0000-4000-8000-00000000a001'
const email = 'automation@example.invalid'
let db: PGlite

const connect = (fault?: SqlFault) => Object.assign(io.service, pgliteServiceClient(() => db, fault ? { fault } : undefined), {
  auth: { admin: { getUserById: async (id: string) => id === account
    ? { data: { user: { id, email, email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null }
    : { data: { user: null }, error: { message: 'User not found', status: 404 } } } },
})
const asOwner = async (sql: string, params: unknown[] = []) => {
  await db.exec('reset role; set session_replication_role=replica')
  try { await db.query(sql, params) } finally { await db.exec('set session_replication_role=origin; set role service_role') }
}
const join = (companyId: string, status = 'active', active = true) =>
  asOwner('insert into company_memberships(company_id,user_id,status,is_active) values($1,$2,$3,$4)', [companyId, account, status, active])
const alerts = async () => (await db.query<{ company_id: string; status: string; title: string; message: string }>(
  'select company_id,status,title,message from dashboard_alerts order by created_at')).rows
const panel = async () => renderToStaticMarkup(await automationAccountPanel())

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyPendingMigrations(db)
  await db.exec(`select pg_catalog.set_config('search_path','public, extensions',false),
    pg_catalog.set_config('request.jwt.claims','{"role":"service_role"}',false),pg_catalog.set_config('request.jwt.claim.role','service_role',false)`)
  await prepareServiceRole(db)
  await db.exec('set session_replication_role=replica')
  for (const c of companies) {
    await db.query(`insert into companies(id,name,status,is_active,billing_automation_enabled,invoice_export_enabled,
      invoice_export_target_system,billing_provider_environment) values($1,$2,'active',true,$3,true,'file_export','test')`, [c.id, c.key, true])
  }
  await db.query('insert into auth.users(id,email) values($1,$2)', [account, email])
  await db.query("insert into user_profiles(id,email,user_status) values($1,$2,'active')", [account, email])
}, 600_000)
beforeEach(async () => {
  connect()
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', account)
  for (const table of ['company_memberships', 'dashboard_alerts', 'admin_users', 'billing_automation_runs', 'automation_locks']) await asOwner(`delete from ${table}`)
  await asOwner("update user_profiles set user_status='active'")
  await asOwner('update companies set is_active=true, billing_automation_enabled=true')
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })
afterAll(async () => { await db?.close() })

it('ger det nekade bolaget ett ärende, kör de andra och stänger ärendet när behörigheten är ordnad', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await join(gridex.id); await join(clientB.id)
  await join(clientA.id, 'active', false)
  const first = await runMonthlyBillingAutomation({ billingMonth: '2026-10' })
  expect(first).toMatchObject({ processed: 3, completed: 2, failed: 1, results: [
    { companyId: gridex.id, status: 'completed' },
    { companyId: clientA.id, status: 'failed', automationRunId: null, error: 'Automationskontot saknar behörighet till bolaget. Ett ärende finns på fakturasidan.' },
    { companyId: clientB.id, status: 'completed' },
  ] })
  await runMonthlyBillingAutomation({ billingMonth: '2026-10' })
  const open = await alerts()
  expect(open).toMatchObject([{ company_id: clientA.id, status: 'open' }])
  expect(open[0].message).toContain('Fakturorna för 2026-10 har inte förberetts')
  expect(open[0].message).toContain('Be plattformsadministratören göra automationskontot till plattformsadministratör eller aktiv medlem i bolaget.')
  expect(JSON.stringify([first, open])).not.toMatch(new RegExp(`${account}|${email}|monthly_billing_actor_forbidden`))
  expect(await readMonthlyBillingActorCase(clientA.id)).toEqual({ title: open[0].title, message: open[0].message })
  expect(await readMonthlyBillingActorCase(clientB.id)).toBeNull()

  await asOwner('update company_memberships set is_active=true')
  expect(await runMonthlyBillingAutomation({ billingMonth: '2026-10' })).toMatchObject({ completed: 3, failed: 0 })
  expect(await alerts()).toMatchObject([{ company_id: clientA.id, status: 'resolved' }])
  expect(await readMonthlyBillingActorCase(clientA.id)).toBeNull()
}, 120_000)

it('kör de andra bolagen även när ärendet inte kan sparas', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  await join(clientA.id); await join(clientB.id)
  connect(({ target }) => { if (target === 'gridex_upsert_dashboard_alert_v1') throw new Error('test internal details') })
  const result = await runMonthlyBillingAutomation({ billingMonth: '2026-11' })
  expect(result).toMatchObject({ completed: 2, failed: 1, results: [
    { companyId: gridex.id, error: 'Månadskörningen kunde inte slutföras för bolaget.' }, { status: 'completed' }, { status: 'completed' }] })
  expect(log).toHaveBeenCalledWith('[monthly-billing] actor_case_failed', { companyId: gridex.id, periodMonth: '2026-11' })
  expect(JSON.stringify([result, log.mock.calls])).not.toContain('test internal details')
}, 120_000)

it('skapar inget ärende om automationskontot när en annan person nekas eller när felet är ett annat', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await runMonthlyBillingAutomation({ billingMonth: '2026-12', actorUserId: clientA.actor })
  connect(({ target }) => { if (target === 'gridex_begin_monthly_billing_run_v1') throw new Error('annat fel') })
  expect(await runMonthlyBillingAutomation({ billingMonth: '2026-12' })).toMatchObject({ failed: 3 })
  expect(await alerts()).toEqual([])
}, 120_000)

it('visar samma svar som månadskörningen, utan kontots id och e-post', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await join(gridex.id); await join(clientB.id, 'suspended')
  await asOwner('update companies set billing_automation_enabled=false where id=$1', [clientB.id])
  const html = await panel()
  expect(html).toContain('Kontot finns och är aktivt.')
  expect(html).toContain('Kontot är inte plattformsadministratör.')
  expect(html).toContain('2 aktiva bolag')
  expect(html).toContain(`<li>${clientA.key} – månadskörningen nekas</li><li>${clientB.key}</li>`)
  expect(html).not.toContain(gridex.key)
  expect(html).not.toContain('Kontot får köra för alla aktiva bolag.')
  expect(await runMonthlyBillingAutomation({ billingMonth: '2026-09' })).toMatchObject({ results: [
    { companyId: gridex.id, status: 'completed' }, { companyId: clientA.id, status: 'failed' }] })

  await asOwner('update companies set is_active=false where id=any($1)', [[clientA.id, clientB.id]])
  const members = await panel()
  expect(members).toContain('Kontot får köra för alla aktiva bolag.')

  await asOwner('update companies set is_active=true, billing_automation_enabled=true')
  await asOwner("insert into admin_users(user_id,role,is_active) values($1,'platform_admin',true)", [account])
  const admin = await panel()
  expect(admin).toContain('Kontot är plattformsadministratör.')
  expect(admin).toContain('Kontot får köra för alla aktiva bolag.')
  expect(await runMonthlyBillingAutomation({ billingMonth: '2026-09' })).toMatchObject({ completed: 3 })
  for (const text of [html, members, admin]) expect(text).not.toMatch(new RegExp(`${account}|${email}`))
}, 120_000)

it('säger vad som är fel med kontot och påstår aldrig klart när något inte kunde läsas', async () => {
  await asOwner("insert into admin_users(user_id,role,is_active) values($1,'platform_admin',true)", [account])
  await asOwner("update user_profiles set user_status='disabled'")
  const inactive = await panel()
  expect(inactive).toContain('personalprofil är inte aktiv')
  expect(inactive).toContain('Kontot är inte plattformsadministratör.')
  expect(inactive).toContain('3 aktiva bolag')

  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', '')
  expect(await panel()).toContain('Automationskontot är inte inställt.')
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', 'b0000000-0000-4000-8000-00000000b001')
  const unknown = await panel()
  expect(unknown).toContain('Det inställda automationskontot finns inte.')
  expect(unknown).not.toContain('b0000000')

  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', account)
  await asOwner("update user_profiles set user_status='active'")
  connect(({ target }) => { if (target === 'canonical_actor_is_platform_admin' || target === 'company_memberships') throw new Error('test internal details') })
  const unread = await panel()
  expect(unread).toContain('Det gick inte att kontrollera om kontot är plattformsadministratör.')
  expect(unread).toContain('Det gick inte att kontrollera vilka bolag kontot är medlem i.')
  expect(unread).not.toMatch(/får köra för alla|är inte plattformsadministratör|test internal details/)
}, 120_000)
