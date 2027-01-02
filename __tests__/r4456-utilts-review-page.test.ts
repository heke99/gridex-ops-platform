// r4456: NY.05, F04, F05, NY.29. Real review receipt, tenant guards and rendered default view.
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { measureUtiltsCodes } from '@/lib/ediel/utilts/measureCodes'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { createNativeRestStack } from './helpers/nativeRestStack'

const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const uid = (n: number) => `74000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uid(1), platform = uid(20), message = uid(21)
const staff = (n: number) => uid(n + 10)

beforeAll(async () => {
  await stack.start(async db => {
    await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
      insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
      alter role service_role with bypassrls; set session_replication_role = replica`)
    const users = [platform, staff(1), staff(2), staff(3)]
    await db.query('insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()', [users])
    await db.query("insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'", [users])
    await db.query("insert into public.admin_users(user_id,role,is_active) values($1,'platform_admin',true)", [platform])
    await db.exec(`insert into public.permissions(key,name,is_active) values('metering.write','metering.write',true) on conflict do nothing;
      insert into public.roles(id,key,name,scope) values('${uid(30)}','meter_test','meter_test','company');
      insert into public.role_permissions(role_id,role_key,permission_id,permission_key)
        select '${uid(30)}','meter_test',id,key from public.permissions where key='metering.write'`)
    for (const n of [1, 2, 3]) {
      await db.query("insert into public.companies(id,name,status,lifecycle_status,is_active) values($1,$2,'active','active',true)", [uid(n), 'Test ' + n])
      await db.query("insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now())", [uid(n), staff(n)])
      await db.query("insert into public.user_roles(user_id,company_id,role,role_id) values($1,$2,'meter_test',$3)", [staff(n), uid(n), uid(30)])
    }
    await db.exec('set session_replication_role = origin')
  })
  const source = { ...energyHandoffMessage('2026-12-10', company), id: message,
    raw_payload: "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+DOC+9'IDE+24+SECRET'DTM+354:60:806'SEQ++1'QTY+220:2'SEQ++2'QTY+42:0'UNT+9+1'",
  }
  await measureUtiltsCodes(source)
  await measureUtiltsCodes(source)
  const observed = { ...energyHandoffMessage('2026-12-10', uid(2)), id: uid(22),
    raw_payload: "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+DOC+9'IDE+24+SECRET'DTM+354:60:806'STS+7++E88::260'SEQ++1'QTY+42:7'UNT+8+1'",
  }
  await measureUtiltsCodes(observed)
  await measureUtiltsCodes(observed)
}, 180_000)
afterAll(async () => { await stack.stop() })

async function page(user: string, tenant = company, view?: string) {
  stack.signIn(user, tenant)
  const { default: Page } = await import('@/app/admin/ediel/rule-reviews/page')
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ view }) }))
}

it('visar en uppgift med avvikelser och möjliga svar även vid upprepad prövning', async () => {
  const html = await page(staff(1))
  expect(html.match(/Kontrollera mätvärdesmeddelandet/g)).toHaveLength(1)
  expect(html).toContain('Ta ansvar')
  expect(html).toContain('Avgör')
  expect(html).toContain('Skulle ge ett avslag till nätägaren')
  expect(html).not.toContain('UTILTS-ERR E97')
  expect(html).toContain('Kontrollera vilken gräns som gäller för maxeffekten')
  expect(html).toContain('Kontrollera avtalet om timvärden')
  // Handläggaren ser klartext. Plattformens administratör har koderna i en hopfälld detalj.
  expect(html).not.toMatch(/Teknisk detalj|fält \d{3}/)
  const technical = await page(platform)
  for (const code of ['F05 · fält 527', 'NY.29 · fält 521', 'F04 · fält 508']) {
    expect(technical).toContain('<details><summary>Teknisk detalj</summary><p>' + code)
  }
  expect(html).not.toContain('SECRET')
  expect(html).not.toContain('/admin/ediel/messages/')
  expect(html).not.toContain('Ingen frist kan räknas')
}, 60_000)

it('visar källan bara med meddelandebehörighet och rätt bolag', async () => {
  expect(await page(platform)).toContain('/admin/ediel/messages/' + message)
  for (const n of [2,3]) expect(await page(staff(n), uid(n))).toContain('Inget att hantera.')
}, 60_000)

it('behåller rena observationer i historiken utan att öppna en uppgift', async () => {
  expect(await page(staff(2), uid(2))).toContain('Inget att hantera.')
  const html = await page(staff(2), uid(2), 'all')
  expect(html).not.toMatch(/Teknisk detalj|fält \d{3}/)
  const technical = await page(platform, uid(2), 'all')
  expect(technical.match(/F04 · fält 508/g)).toHaveLength(1)
  expect(technical.match(/NY.29 · fält 521/g)).toHaveLength(1)
  expect(html).toContain('Prövad')
  expect(html).toContain('Bara en notering')
  expect(html).not.toContain('Kontrollera mätvärdesmeddelandet')
  expect(html).not.toContain('Ta ansvar')
  expect(html).not.toContain('Avgör')
  expect(html).not.toContain('Skulle ge')
  expect(html).not.toContain('SECRET')
}, 60_000)
