// r443: NK09, G22
// Rad 177 och 275: hela exportkedjan för bolagsstatistik i ett gemensamt prov.
// Riktiga exportrutter och sidor, riktiga vakter (canonical_authenticated_tenant_context),
// riktigt bolagsurval (gridex_list_readable_whitelabel_platforms,
// gridex_whitelabel_portfolio_overview), riktiga måttfrågor och riktig csv/xlsx mot
// supabase/schema.sql i PGlite (helpers/nativeRestStack). Endast syntetiska data.
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import * as XLSX from 'xlsx'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { applyProtectedCustomerRegister } from './helpers/protectedCustomerRegister'

const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))

const id = (n: number) => `77000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const own = id(1), childB = id(2), childC = id(3), foreign = id(4), partnerHome = id(5)
const partnerPlatform = id(11), otherPlatform = id(12)
const admin = id(21), partner = id(22), superAdmin = id(23), technician = id(24)
const role = { company_admin: id(31), white_label_platform_admin: id(32), super_admin: id(33), integration_only: id(34) }

type Mode = 'company' | 'whitelabel' | 'platform'
type Line = { company: string; key: string; current: number | null; previous: number | null }
const paths: Record<Mode, string> = { company: '/admin/analytics/activity', whitelabel: '/admin/whitelabel/activity', platform: '/admin/platform/analytics/activity' }
const routes = {} as Record<Mode, (request: Request) => Promise<Response>>
const pages = {} as Record<Mode, (props: { searchParams: Promise<Record<string, string>> }) => Promise<ReactElement>>

// Alla mått som får lämna systemet. Ett nytt mått måste läggas till här medvetet.
const FIXED_KEYS = [
  'Nya och återkommande kunder', 'Avslut', 'Aktiva kunder vid periodstart', 'Aktiva kunder vid periodslut',
  'Nettoförändring av aktiva kunder', 'Kundbortfall (%)', 'Nya kunder vid första signering', 'Unika mätpunkter med mätvärden',
  'Registrerade nätbegäranden för mätvärden och fakturaunderlag', 'Aktuella E66-mätserier med start i perioden',
  'Mätvärden för perioden (aktuella versioner)', 'Preliminära eller beräknade mätvärden', 'Reviderade mätvärden',
  'Bevakningsdygn per mätpunkt under perioden, öppna nu', 'Registrerade kundposter', 'Signerade avtal', 'Aktiva avtal nu',
  'Uppsägningar (alla typer)', 'Avvisade och avbrutna avtal', 'Aktiva mättillstånd nu', 'Avslutade mättillstånd nu',
  'Varav temporära E66-värden (21)', 'Varav fastställda beräknade E66-värden (56)', 'Ediel skickade', 'Ediel mottagna',
  'Godkända utskick', 'Avvisade utskick', 'Inväntar kvittens', 'Tidsatta godkända kvittenser', 'Tidsatta valideringar',
  'Svarstid till godkänd kvittens (min)', 'Handläggning till validering (min)',
]
const MANDATE = { signed: 'Signerade fullmakter', sent: 'Fullmakter med status skickad nu', created: 'Skapade fullmakter' }
const HEADERS = ['Bolag', 'Nyckeltal', 'Värde', 'Föregående', 'Från', 'Till', 'Föregående från', 'Föregående till']

beforeAll(async () => {
  await stack.start(async db => {
    await applyProtectedCustomerRegister(db)
    await db.exec(`set session_replication_role = replica;
insert into public.white_label_platforms(id, name) values ('${partnerPlatform}', 'Partnerplattformen'), ('${otherPlatform}', 'Annan plattform');
insert into public.companies(id, name, status, lifecycle_status, is_active, white_label_platform_id) values
  ('${own}', 'Eget Elbolag', 'active', 'active', true, null), ('${childB}', 'Underbolag Björk', 'active', 'active', true, '${partnerPlatform}'),
  ('${childC}', 'Underbolag Cypress', 'active', 'active', true, '${partnerPlatform}'), ('${foreign}', 'Främmande Bolag', 'active', 'active', true, '${otherPlatform}'),
  ('${partnerHome}', 'Partnerns Kontor', 'active', 'active', true, null);
-- Triggrarna är avstängda här. I drift skriver databasen perioden när bolaget kopplas till plattformen.
insert into public.white_label_company_periods(company_id, white_label_platform_id, valid_from, company_name, company_status)
  select id, white_label_platform_id, '2026-01-01', name, status from public.companies where white_label_platform_id is not null;
insert into auth.users(id, email_confirmed_at) select u::uuid, now() from unnest(array['${admin}','${partner}','${superAdmin}','${technician}']) u;
insert into public.user_profiles(id, user_status) select u::uuid, 'active' from unnest(array['${admin}','${partner}','${superAdmin}','${technician}']) u;
insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values
  ('${own}', '${admin}', 'admin', 'active', true, now()), ('${partnerHome}', '${partner}', 'member', 'active', true, now()),
  ('${own}', '${technician}', 'member', 'active', true, now());
insert into public.white_label_platform_memberships(white_label_platform_id, user_id, membership_role, status) values ('${partnerPlatform}', '${partner}', 'viewer', 'active');
insert into public.admin_users(user_id, role, is_active) values ('${superAdmin}', 'super_admin', true);
insert into public.roles(id, key, name, scope) values ('${role.company_admin}', 'company_admin', 'Bolagsadmin', 'company'),
  ('${role.white_label_platform_admin}', 'white_label_platform_admin', 'Partneradmin', 'platform'),
  ('${role.super_admin}', 'super_admin', 'Superadmin', 'platform'), ('${role.integration_only}', 'syntetisk_integration', 'Bara integrationer', 'company');
insert into public.permissions(key, name, is_active) select k, k, true from unnest(array['reports.read','whitelabel.read','integrations.read','pricing.read']) k on conflict do nothing;
insert into public.role_permissions(role_id, role_key, permission_id, permission_key)
  select r.id, r.key, p.id, p.key from public.roles r join public.permissions p on (r.key, p.key) in
    (('company_admin','reports.read'),('company_admin','pricing.read'),('white_label_platform_admin','reports.read'),('white_label_platform_admin','whitelabel.read'),
     ('super_admin','reports.read'),('super_admin','whitelabel.read'),('syntetisk_integration','integrations.read'));
insert into public.user_roles(user_id, company_id, role, role_id) values
  ('${admin}', '${own}', 'company_admin', '${role.company_admin}'), ('${partner}', '${partnerHome}', 'white_label_platform_admin', '${role.white_label_platform_admin}'),
  ('${superAdmin}', null, 'super_admin', '${role.super_admin}'), ('${technician}', '${own}', 'syntetisk_integration', '${role.integration_only}');`)
    // Avtal och leveransperioder har alltid-på-triggrar för rättelseprocessen; underlaget är bara läsdata här.
    for (const table of ['customer_contracts', 'customer_supply_periods']) await db.exec(`alter table public.${table} disable trigger user`)
    // Olika antal per bolag, så en förväxling eller en summa över fel bolag syns direkt.
    let n = 1000
    const counts: Array<[string, number]> = [[own, 1], [childB, 2], [childC, 3], [foreign, 5]]
    for (const [company, times] of counts) {
      for (let i = 0; i < times; i++) {
        const customer = id(n++)
        await db.exec(`insert into public.customers(id, company_id, created_at) values ('${customer}', '${company}', '2026-03-05T10:00:00Z');
insert into public.customer_contracts(id, company_id, customer_id, status, contract_type, signed_at, invoice_fee_sek)
  values ('${id(n++)}', '${company}', '${customer}', 'active', 'variable_monthly', '2026-03-10T10:00:00Z', 987.65);
insert into public.powers_of_attorney(id, company_id, customer_id, status, created_at, signed_at)
  values ('${id(n++)}', '${company}', '${customer}', 'signed', '2026-03-04T10:00:00Z', '2026-03-06T10:00:00Z'),
         ('${id(n++)}', '${company}', '${customer}', 'sent', '2026-02-11T10:00:00Z', null);
insert into public.customer_supply_periods(id, company_id, customer_id, metering_point_id, start_date)
  values ('${id(n++)}', '${company}', '${customer}', '${id(n++)}', '2026-03-15');
insert into public.ediel_messages(id, company_id, resolved_company_id, environment, test_flag, direction, message_family, message_code, status, message_sent_at, acknowledged_at)
  values ('${id(n++)}', '${company}', '${company}', 'production', 0, 'outbound', 'PRODAT', 'Z03', 'acknowledged', '2026-03-12T10:00:00Z', '2026-03-12T10:30:00Z');`)
      }
    }
    for (const table of ['customer_contracts', 'customer_supply_periods']) await db.exec(`alter table public.${table} enable trigger user`)
    await db.exec('set session_replication_role = origin')
  })
  routes.company = (await import('@/app/admin/analytics/activity/export/route')).GET
  routes.whitelabel = (await import('@/app/admin/whitelabel/activity/export/route')).GET
  routes.platform = (await import('@/app/admin/platform/analytics/activity/export/route')).GET
  pages.company = (await import('@/app/admin/analytics/activity/page')).default
  pages.whitelabel = (await import('@/app/admin/whitelabel/activity/page')).default
  pages.platform = (await import('@/app/admin/platform/analytics/activity/page')).default
}, 600_000)
afterAll(async () => { await stack.stop() })
beforeEach(() => { stack.calls.length = 0; stack.unsupported.length = 0 })

const download = (mode: Mode, query: string) => routes[mode](new Request(`https://ops.example.test${paths[mode]}/export?${query}`))

function lines(table: unknown[][]): { rows: Line[]; periods: string[] } {
  expect(table[0]).toEqual(HEADERS)
  const value = (cell: unknown) => cell === '' || cell === null || cell === undefined ? null : Number(cell)
  return {
    rows: table.slice(1).map(cells => ({ company: String(cells[0]), key: String(cells[1]), current: value(cells[2]), previous: value(cells[3]) })),
    periods: [...new Set(table.slice(1).map(cells => cells.slice(4, 8).join('|')))],
  }
}
async function csvLines(response: Response) {
  expect(response.headers.get('content-type')).toContain('text/csv')
  return lines((await response.text()).replace(/^\uFEFF/, '').trimEnd().split('\n').map(row => row.split(';').map(cell => cell.replace(/^"|"$/g, ''))))
}
async function xlsxLines(response: Response) {
  expect(response.headers.get('content-type')).toContain('spreadsheetml')
  const book = XLSX.read(new Uint8Array(await response.arrayBuffer()), { type: 'array' })
  expect(book.SheetNames).toEqual(['Verksamhetsstatistik'])
  return lines(XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1, defval: null }))
}

/** Sidan med ett urval: tabellraderna på skärmen och sidans egna exportlänkar. */
async function screen(mode: Mode, params: Record<string, string>) {
  const page = await pages[mode]({ searchParams: Promise.resolve(params) })
  const report = page.type as (props: unknown) => Promise<ReactElement>
  const html = renderToStaticMarkup(await report(page.props))
  const text = (value: string) => value.split(/<[^>]*>/).join('').replaceAll('&amp;', '&').trim()
  const rows = [...html.split('<tbody>')[1].split('</tbody>')[0].matchAll(/<tr[^>]*>(.*?)<\/tr>/g)]
    .map(match => [...match[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/g)].map(cell => text(cell[1])))
  const links = [...html.matchAll(/href="([^"]*\/export\?[^"]*)"/g)].map(match => new URL(match[1].replaceAll('&amp;', '&'), 'https://ops.example.test'))
  return { html, rows, link: (format: 'csv' | 'xlsx') => links.find(url => url.searchParams.get('format') === format)! }
}
const number = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 })
const shown = (value: number | null) => value === null ? '—' : number.format(value)

/** Samma urval på skärmen, i csv och i xlsx ger exakt samma rader. */
async function chain(mode: Mode, params: Record<string, string>) {
  const view = await screen(mode, params)
  const [csv, xlsx] = [await routes[mode](new Request(view.link('csv'))), await routes[mode](new Request(view.link('xlsx')))]
  for (const response of [csv, xlsx]) {
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  }
  const fromCsv = await csvLines(csv), fromXlsx = await xlsxLines(xlsx)
  expect(fromXlsx).toEqual(fromCsv)
  expect(view.rows.map(cells => cells.slice(0, 4))).toEqual(fromCsv.rows.map(row => [row.company, row.key, shown(row.current), shown(row.previous)]))
  expect(stack.unsupported).toEqual([])
  return { ...fromCsv, view }
}
const companies = (rows: Line[]) => [...new Set(rows.map(row => row.company))]
const value = (rows: Line[], company: string, key: string) => rows.find(row => row.company === company && row.key === key)?.current
/** Bara tillåtna mått, inget pris och ingen kostnad, i varje bolags rader. */
function allowedMetrics(rows: Line[], mandate: string) {
  for (const company of companies(rows)) {
    expect(rows.filter(row => row.company === company).map(row => row.key).sort())
      .toEqual([...FIXED_KEYS, mandate, 'Skickade PRODAT Z03'].sort())
  }
  for (const row of rows) expect(row.key).not.toMatch(/pris|kostnad|belopp|avgift|moms|marginal|\bkr\b|sek|öre/i)
  // Fakturaavgiften 987,65 finns på varje avtal i underlaget men får aldrig synas.
  for (const row of rows) expect([row.current, row.previous]).not.toContain(987.65)
}

describe('NK09 och G22: statistikexport från behörighet till fil', () => {
  it('bolagsrollen får bara det egna bolaget och samma rader på skärmen, i csv och i xlsx', async () => {
    stack.signIn(admin, own)
    const { rows, periods } = await chain('company', { period: 'month', date: '2026-03-10' })
    expect(companies(rows)).toEqual(['Eget Elbolag'])
    expect(periods).toEqual(['2026-03-01|2026-03-31|2026-02-01|2026-02-28'])
    expect([value(rows, 'Eget Elbolag', 'Signerade avtal'), value(rows, 'Eget Elbolag', MANDATE.signed), value(rows, 'Eget Elbolag', 'Ediel skickade'),
      value(rows, 'Eget Elbolag', 'Nya och återkommande kunder'), value(rows, 'Eget Elbolag', 'Svarstid till godkänd kvittens (min)')]).toEqual([1, 1, 1, 1, 30])
    allowedMetrics(rows, MANDATE.signed)
    // Ingen måttfråga läser något annat bolags rader.
    const reads = stack.calls.filter(call => ['customer_contracts', 'powers_of_attorney', 'ediel_messages', 'customers', 'customer_supply_periods'].includes(call.path))
    expect(reads.length).toBeGreaterThan(5)
    for (const read of reads) expect(read.query).toContain(`company_id=eq.${own}`)
  }, 120_000)

  it('fullmaktsvalet och eget intervall i filtret följer med till båda filerna', async () => {
    stack.signIn(admin, own)
    const { rows, periods } = await chain('company', { period: 'custom', date: '2026-02-11', from: '2026-02-01', to: '2026-02-20', mandate: 'created' })
    expect(periods).toEqual(['2026-02-01|2026-02-20|2026-01-12|2026-01-31'])
    expect(value(rows, 'Eget Elbolag', MANDATE.created)).toBe(1)
    expect(value(rows, 'Eget Elbolag', 'Signerade avtal')).toBe(0)
    expect(rows.some(row => row.key === MANDATE.signed)).toBe(false)
  }, 120_000)

  it('partnern får sina två underbolag och summan, aldrig främmande bolag', async () => {
    stack.signIn(partner)
    const { rows } = await chain('whitelabel', { period: 'month', date: '2026-03-10' })
    expect(companies(rows)).toEqual(['Samtliga valda bolag', 'Underbolag Björk', 'Underbolag Cypress'])
    expect(['Samtliga valda bolag', 'Underbolag Björk', 'Underbolag Cypress'].map(name => value(rows, name, 'Signerade avtal'))).toEqual([5, 2, 3])
    expect(['Samtliga valda bolag', 'Underbolag Björk', 'Underbolag Cypress'].map(name => value(rows, name, 'Ediel skickade'))).toEqual([5, 2, 3])
    allowedMetrics(rows, MANDATE.signed)
    const reads = stack.calls.filter(call => call.path === 'customer_contracts')
    for (const read of reads) expect(read.query).toMatch(new RegExp(`company_id=eq\\.(${childB}|${childC})`))
  }, 120_000)

  it('partnerns bolagsfilter ger bara det valda underbolaget i skärm och filer', async () => {
    stack.signIn(partner)
    const { rows, view } = await chain('whitelabel', { period: 'month', date: '2026-03-10', platform: partnerPlatform, company: childC, mandate: 'sent' })
    expect(view.link('csv').searchParams.get('company')).toBe(childC)
    expect(companies(rows)).toEqual(['Underbolag Cypress'])
    expect([value(rows, 'Underbolag Cypress', 'Signerade avtal'), value(rows, 'Underbolag Cypress', MANDATE.sent)]).toEqual([3, 3])
    allowedMetrics(rows, MANDATE.sent)
  }, 120_000)

  it('plattformens superadmin får alla bolag och kan filtrera till ett', async () => {
    stack.signIn(superAdmin)
    const all = await chain('platform', { period: 'month', date: '2026-03-10' })
    expect(companies(all.rows)).toEqual(['Samtliga valda bolag', 'Eget Elbolag', 'Främmande Bolag', 'Partnerns Kontor', 'Underbolag Björk', 'Underbolag Cypress'])
    expect(value(all.rows, 'Samtliga valda bolag', 'Signerade avtal')).toBe(11)
    const one = await chain('platform', { period: 'month', date: '2026-03-10', company: foreign })
    expect(companies(one.rows)).toEqual(['Främmande Bolag'])
    expect(value(one.rows, 'Främmande Bolag', 'Signerade avtal')).toBe(5)
  }, 240_000)

  it.each<[string, string, string | null, Mode, string, number]>([
    ['bolagsroll begär annat bolag', admin, own, 'company', `expected_company_id=${foreign}`, 403],
    ['bolagsroll lägger till bolagsfilter', admin, own, 'company', `expected_company_id=${own}&company=${foreign}`, 403],
    ['bolagsroll utan bekräftat bolag', admin, own, 'company', '', 400],
    ['bolagsroll öppnar partnerexporten', admin, own, 'whitelabel', `platform=${partnerPlatform}`, 403],
    ['bolagsroll öppnar plattformsexporten', admin, own, 'platform', '', 403],
    ['partner begär främmande bolag', partner, null, 'whitelabel', `platform=${partnerPlatform}&company=${foreign}`, 403],
    ['partner begär annan plattform', partner, null, 'whitelabel', `platform=${otherPlatform}`, 403],
    ['partner öppnar plattformsexporten', partner, null, 'platform', '', 403],
    ['partner begär underbolag som eget bolag', partner, null, 'company', `expected_company_id=${childB}`, 403],
    ['roll utan statistikbehörighet', technician, own, 'company', `expected_company_id=${own}`, 403],
    ['superadmin i partnervyn', superAdmin, null, 'whitelabel', `platform=${partnerPlatform}`, 403],
  ])('nekar: %s', async (_name, user, company, mode, query, status) => {
    stack.signIn(user, company)
    for (const format of ['csv', 'xlsx']) {
      const response = await download(mode, `period=month&date=2026-03-10&format=${format}${query ? `&${query}` : ''}`)
      expect(response.status).toBe(status)
      expect(response.headers.get('content-disposition')).toBeNull()
      expect(await response.text()).toBe('Kontrollera urval och behörighet.')
    }
    // Nekandet sker innan något mått läses.
    expect(stack.calls.filter(call => ['customer_contracts', 'powers_of_attorney', 'ediel_messages'].includes(call.path))).toEqual([])
  }, 60_000)

  it('med en skyddad kund i bolaget fungerar exporten för vanlig behörighet, utan kundens uppgifter', async () => {
    const db = stack.db(), { rows: [customer] } = await db.query<{ id: string }>('select id from public.customers where company_id = $1', [own])
    stack.signIn(admin, own)
    const params = { period: 'month', date: '2026-03-10' }
    const before = await chain('company', params)
    await db.exec('set session_replication_role = replica')
    await db.query(`update public.customers set full_name = 'Skyddet Testperson' where id = $1`, [customer.id])
    await db.query(`insert into public.customer_protected_identities(company_id, customer_id, evidence_reference, evidence_date, registered_by) values ($1, $2, 'U-1', '2026-12-01', $3)`, [own, customer.id, admin])
    await db.exec('set session_replication_role = origin')
    try {
      const after = await chain('company', params)
      expect(after.rows).toEqual(before.rows)
      expect(JSON.stringify(after)).not.toMatch(new RegExp(`Skyddet|${customer.id}`))
    } finally {
      await db.exec(`set session_replication_role = replica; delete from public.customer_protected_identities; update public.customers set full_name = null where full_name is not null; set session_replication_role = origin`)
    }
  }, 120_000)

  it('återkallat partnerskap stoppar nästa export direkt', async () => {
    stack.signIn(partner)
    const query = `period=month&date=2026-03-10&platform=${partnerPlatform}&format=csv`
    expect((await download('whitelabel', query)).status).toBe(200)
    await stack.db().exec(`update public.white_label_platform_memberships set status = 'removed' where user_id = '${partner}'`)
    try { expect((await download('whitelabel', query)).status).toBe(403) } finally {
      await stack.db().exec(`update public.white_label_platform_memberships set status = 'active' where user_id = '${partner}'`)
    }
  }, 120_000)
})
