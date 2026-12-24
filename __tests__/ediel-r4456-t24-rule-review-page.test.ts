// r4456: T24
// Raden för ett leverantörsbyte på sidan Prövningar och frister: rubrik, utfall och länk till bytet.
// Sidan, vakterna och radreglerna är de riktiga, mot hela schemat i PGlite. Bara syntetiska uppgifter.
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SWITCH_T24_LABEL, SWITCH_T24_REVIEW_RESULTS } from '@/lib/ediel/operations/switchT24Text'
import { createNativeRestStack } from './helpers/nativeRestStack'

const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const uid = (n: number) => `7c000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ALFA = uid(1), BETA = uid(2), STAFF = uid(3), FOREIGN = uid(4), METERING = uid(5), SWITCH = uid(6)
const RESULTS = Object.keys(SWITCH_T24_REVIEW_RESULTS)

beforeAll(async () => {
  await stack.start(async db => {
    await db.exec('alter role service_role with bypassrls; set session_replication_role = replica')
    const users = [STAFF, FOREIGN, METERING]
    await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [users])
    await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [users])
    await db.query(`insert into public.companies(id,name,status,lifecycle_status,is_active) values($1,'Bolag Alfa','active','active',true),($2,'Bolag Beta','active','active',true)`, [ALFA, BETA])
    await db.exec(`insert into public.permissions(key,name,is_active) values('metering.write','metering.write',true),('switching.read','switching.read',true) on conflict do nothing`)
    for (const [user, company, role, key, permissions] of [[STAFF, ALFA, uid(10), 'syntetisk_a', ['metering.write', 'switching.read']],
      [FOREIGN, BETA, uid(11), 'syntetisk_b', ['metering.write', 'switching.read']], [METERING, ALFA, uid(12), 'syntetisk_c', ['metering.write']]] as const) {
      await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now())`, [company, user])
      await db.query(`insert into public.roles(id,key,name,scope) values($1,$2,$2,'company')`, [role, key])
      await db.query(`insert into public.role_permissions(role_id,role_key,permission_id,permission_key) select $1,$2,p.id,p.key from public.permissions p where p.key=any($3)`, [role, key, permissions])
      await db.query(`insert into public.user_roles(user_id,company_id,role,role_id) values($1,$2,$3,$4)`, [user, company, key, role])
    }
    for (const [i, result] of [...RESULTS, 'switch_24h_okänd'].entries()) {
      const id = uid(100 + i)
      await db.query(`insert into public.ediel_rule_reviews(id,company_id,environment,rule_id,subject_type,subject_key,status,input_refs,outcome,rule_edition,review_hash)
        values($1,$2,'test','T24','outbound_request',$3,'action_required',$4,$5,'R44.5.6',$6)`,
      [id, ALFA, id, { switchRequestId: i === 1 ? '../../customers' : i === 2 ? null : SWITCH }, { result }, id.replaceAll('-', '').repeat(2)])
    }
    await db.exec('set session_replication_role = origin')
  })
}, 180_000)
afterAll(async () => { await stack.stop() })

async function rows(user: string, company: string) {
  stack.signIn(user, company)
  const { default: Page } = await import('@/app/admin/ediel/rule-reviews/page')
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) })).split('<li').slice(1)
}

describe('T24 på sidan Prövningar och frister', { timeout: 60_000 }, () => {
  it('visar rubrik och en text för varje utfall, och aldrig en okänd kod', async () => {
    const list = await rows(STAFF, ALFA)
    expect(list).toHaveLength(RESULTS.length + 1)
    for (const row of list) expect(row).toContain(`${SWITCH_T24_LABEL} (T24)`)
    for (const text of Object.values(SWITCH_T24_REVIEW_RESULTS)) expect(list.filter(row => row.includes(text))).toHaveLength(1)
    expect(list.join('')).not.toContain('switch_24h_')
  })
  it('länkar till bytet, men inte när ärendet saknar ett giltigt byte', async () => {
    const list = await rows(STAFF, ALFA)
    expect(list.filter(row => row.includes(`href="/admin/operations/switches/${SWITCH}"`))).toHaveLength(list.length - 2)
    expect(list.filter(row => row.includes('Öppna bytet'))).toHaveLength(list.length - 2)
  })
  it('visar ingen länk för den som inte får läsa byten, och ett annat bolag ser inget', async () => {
    const list = await rows(METERING, ALFA)
    expect(list).toHaveLength(RESULTS.length + 1)
    expect(list.join('')).not.toContain('/admin/operations/switches/')
    expect(await rows(FOREIGN, BETA)).toEqual([])
  })
})
