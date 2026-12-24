// r4456: SV.09, R5.14
// Sidan för mätvärdenas lagringstid och åtgärden för räkenskapsårets slut. Sidan, vakterna och
// databasfunktionerna är de riktiga, mot hela schemat i PGlite. Bara syntetiska uppgifter.
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { RETENTION_REASONS } from '@/lib/gdpr/meteringRetention'
import { createNativeRestStack } from './helpers/nativeRestStack'

const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', async original => ({ ...await original<object>(), redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))

const uid = (n: number) => `7d000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ALFA = uid(1), BETA = uid(2), STAFF = uid(3), READER = uid(4), FOREIGN = uid(5), PLAIN = uid(6)
const POINT_ALFA = '735999000000021601', POINT_BETA = '735999000000021602'

beforeAll(async () => {
  await stack.start(async db => {
    // Journalens seedrader ingår inte i schemaexporten.
    await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
        join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
      insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
      alter role service_role with bypassrls; set session_replication_role = replica`)
    await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[STAFF, READER, FOREIGN, PLAIN]])
    await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[STAFF, READER, FOREIGN, PLAIN]])
    await db.query(`insert into public.companies(id,name,status,lifecycle_status,is_active) values($1,'Bolag Alfa','active','active',true),($2,'Bolag Beta','active','active',true)`, [ALFA, BETA])
    await db.exec(`insert into public.permissions(key,name,is_active) values('metering.read','metering.read',true),('billing.settings.manage','billing.settings.manage',true),('customers.read','customers.read',true) on conflict do nothing`)
    for (const [n, user, company, keys] of [[10, STAFF, ALFA, ['metering.read', 'billing.settings.manage']], [11, READER, ALFA, ['metering.read']], [12, FOREIGN, BETA, ['metering.read', 'billing.settings.manage']], [13, PLAIN, ALFA, ['customers.read']]] as const) {
      const role = `syntetisk_${n}`
      await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now())`, [company, user])
      await db.query(`insert into public.roles(id,key,name,scope) values($1,$2,$2,'company')`, [uid(n), role])
      await db.query(`insert into public.role_permissions(role_id,role_key,permission_id,permission_key) select $1,$2,p.id,p.key from public.permissions p where p.key=any($3::text[])`, [uid(n), role, keys])
      await db.query(`insert into public.user_roles(user_id,company_id,role,role_id) values($1,$2,$3,$4)`, [user, company, role, uid(n)])
    }
    for (const [n, company, facility] of [[20, ALFA, POINT_ALFA], [30, BETA, POINT_BETA]] as const) {
      await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active',$3,'Testkund Hemlig')`, [uid(n), company, `K-${n}`])
      await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) values($1,$2,$3,$4,$5)`, [uid(n + 1), company, uid(n), uid(n + 2), facility])
      await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,application_reference) values($1,$2,'test','inbound','UTILTS','E66','received','23-DDQ-E66-S')`, [uid(n + 3), company])
      await db.query(`insert into public.normalized_metering_values(id,company_id,customer_id,metering_point_id,period_start,period_end,quantity_kwh,source_type,source_message_id)
        values($1,$2,$3,$4,'2027-02-28T23:00:00Z','2027-03-31T22:00:00Z',4711.5,'ediel',$5)`, [uid(n + 4), company, uid(n), uid(n + 1), uid(n + 3)])
    }
    // Fler anläggningar än en sida rymmer, i eget bolag.
    await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) select gen_random_uuid(),$1,$2,$3,'7359990000000300'||lpad(n::text,2,'0') from generate_series(1,11) n`, [BETA, uid(30), uid(32)])
    await db.query(`insert into public.normalized_metering_values(id,company_id,customer_id,metering_point_id,period_start,period_end,quantity_kwh,source_type)
      select gen_random_uuid(),company_id,customer_id,id,'2027-02-28T23:00:00Z','2027-03-31T22:00:00Z',4711.5,'ediel' from public.metering_points where metering_point_id like '7359990000000300%'`)
    await db.exec('set session_replication_role = origin')
    // Schemaexporten har ändringen eller inte. Grundraderna ingår aldrig i den.
    const [{ exported }] = (await db.query<{ exported: boolean }>(`select to_regclass('public.company_fiscal_year_ends') is not null exported`)).rows
    if (!exported) for (const migration of ['20261226200000_ediel_z15c_keep_closed_permission', '20261227700000_metering_value_retention_period']) await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, 'utf8'))
    await db.exec(`insert into public.customer_data_purge_policies(company_id,category,retention_months,basis,source) values(null,'metering_values_other',72,'end_of_metering_calendar_year','fixtur'),
      (null,'metering_values_accounting',84,'end_of_fiscal_year_calendar_year','fixtur') on conflict do nothing`)
  })
}, 180_000)
afterAll(async () => { await stack.stop() })

async function page(user: string, company: string, params: Record<string, string> = {}) {
  stack.signIn(user, company)
  const { default: Page } = await import('@/app/admin/ediel/metering-retention/page')
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }))
}
async function save(user: string, company: string, fields: Record<string, string>) {
  stack.signIn(user, company)
  const { saveFiscalYearEndAction } = await import('@/app/admin/ediel/metering-retention/actions')
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  return saveFiscalYearEndAction(form).then(() => 'ingen omdirigering', (error: Error) => error.message)
}
const OK = 'redirect:/admin/ediel/metering-retention?ok=1', denied = (code: string) => `redirect:/admin/ediel/metering-retention?error=company_fiscal_year_end_${code}`

describe('sidan Lagringstid för mätvärden', { timeout: 60_000 }, () => {
  it('visar vad som får gallras, skälet att behålla resten och att raderingen är av, utan mätvärden och kundnamn', async () => {
    const due = await page(STAFF, ALFA, { day: '2034-01-01' }), early = await page(STAFF, ALFA, { day: '2033-12-31' })
    expect(due).toContain('Raderingen av mätvärden är inte påslagen')
    expect(due).toContain(POINT_ALFA)
    expect(due).toContain('Får gallras')
    expect(due).toContain('72 månader')
    expect(due).toContain('84 månader')
    expect(due).toMatch(/energitjänsteföretag, eller i okänd roll, får inte gallras före [^<]*2029/)
    expect(early).toContain(RETENTION_REASONS.within_retention_period)
    expect(early).not.toContain('Får gallras')
    for (const html of [due, early]) expect(html).not.toMatch(/4711|Testkund Hemlig/)
    expect(due).not.toContain(POINT_BETA)
    expect(await page(FOREIGN, BETA, { day: '2034-01-01' })).not.toContain(POINT_ALFA)
  })

  it('bläddrar till nästa anläggningar med länken, för samma dag', async () => {
    const first = await page(FOREIGN, BETA, { day: '2034-01-01' }), href = /href="([^"]+)"[^>]*>Visa fler anläggningar/.exec(first)?.[1]
    expect(href).toBeDefined()
    const next = Object.fromEntries(new URLSearchParams(href!.replaceAll('&amp;', '&').split('?')[1]))
    expect(next.day).toBe('2034-01-01')
    const second = await page(FOREIGN, BETA, next), shown = (html: string) => [...new Set(html.match(/73599900\d{10}/g))]
    expect(shown(first)).toHaveLength(10)
    expect([...shown(first), ...shown(second)].sort()).toEqual([POINT_BETA, ...Array.from({ length: 11 }, (_, i) => `7359990000000300${String(i + 1).padStart(2, '0')}`)].sort())
    expect(second).not.toContain('Visa fler anläggningar')
  })

  it('stoppar den som inte får läsa mätvärden', async () => {
    await expect(page(PLAIN, ALFA)).rejects.toThrow()
  })

  it('låter den som sköter fakturainställningarna spara och ta bort räkenskapsårets slut för sitt bolag', async () => {
    expect(await page(STAFF, ALFA)).toContain('Räkenskapsårets slut är inte angivet')
    expect(await save(STAFF, ALFA, { fiscal_year_end: '2027-04-30', intent: 'save' })).toBe(OK)
    expect(await page(STAFF, ALFA)).toContain('Räkenskapsåret slutar')
    expect(await page(FOREIGN, BETA)).toContain('Räkenskapsårets slut är inte angivet')
    expect(await save(STAFF, ALFA, { intent: 'remove' })).toBe(OK.replace('ok=1', 'ok=removed'))
    expect(await page(STAFF, ALFA, { ok: 'removed' })).toContain('Räkenskapsårets slut är borttaget')
    expect(await page(STAFF, ALFA, { ok: '1' })).toContain('Räkenskapsårets slut är sparat')
    expect(await page(STAFF, ALFA)).toContain('Räkenskapsårets slut är inte angivet')
  })

  it('avvisar fel dag, saknad behörighet och ett annat bolag', async () => {
    expect(await save(STAFF, ALFA, { fiscal_year_end: '2027-04-29', intent: 'save' })).toBe(denied('invalid'))
    expect(await save(STAFF, ALFA, { fiscal_year_end: '', intent: 'save' })).toBe(denied('invalid'))
    expect(await save(READER, ALFA, { fiscal_year_end: '2027-04-30', intent: 'save' })).toBe(denied('forbidden'))
    expect(await save(STAFF, BETA, { fiscal_year_end: '2027-04-30', intent: 'save' })).not.toBe(OK)
    expect(await page(READER, ALFA)).not.toContain('name="fiscal_year_end"')
    for (const [user, company] of [[STAFF, ALFA], [FOREIGN, BETA]] as const) expect(await page(user, company)).toContain('Räkenskapsårets slut är inte angivet')
    expect(await page(STAFF, ALFA, { error: 'company_fiscal_year_end_invalid' })).toContain('den sista dagen i en månad')
  })
})
