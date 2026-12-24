// r4456: NY.44
// Raden för ett återtaget avslut på sidan Prövningar och frister. Sidan, vakterna och
// radreglerna är de riktiga, mot hela schemat i PGlite. Bara syntetiska uppgifter.
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { RULE_REVIEW_LABELS, RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'
import { createNativeRestStack } from './helpers/nativeRestStack'

const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const uid = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ALFA = uid(1), BETA = uid(2), STAFF = uid(3), FOREIGN = uid(4), PLATFORM = uid(5), CUSTOMER = uid(6), SITE = uid(7), POINT = uid(8), MESSAGE = uid(9)
const NO_DEADLINE = 'Ingen frist kan räknas på underlaget'

beforeAll(async () => {
  await stack.start(async db => {
    // Journalens seedrader ingår inte i schemaexporten.
    await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
        join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
      insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
    await db.exec('alter role service_role with bypassrls; set session_replication_role = replica')
    await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[STAFF, FOREIGN, PLATFORM]])
    await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[STAFF, FOREIGN, PLATFORM]])
    await db.query(`insert into public.companies(id,name,status,lifecycle_status,is_active) values($1,'Bolag Alfa','active','active',true),($2,'Bolag Beta','active','active',true)`, [ALFA, BETA])
    await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now()),($3,$4,'member','active',true,now())`, [ALFA, STAFF, BETA, FOREIGN])
    await db.query(`insert into public.admin_users(user_id,role,is_active) values($1,'platform_admin',true)`, [PLATFORM])
    await db.exec(`insert into public.permissions(key,name,is_active) values('metering.write','metering.write',true) on conflict do nothing`)
    for (const [user, company, role, key] of [[STAFF, ALFA, uid(10), 'syntetisk_a'], [FOREIGN, BETA, uid(11), 'syntetisk_b']]) {
      await db.query(`insert into public.roles(id,key,name,scope) values($1,$2,$2,'company')`, [role, key])
      await db.query(`insert into public.role_permissions(role_id,role_key,permission_id,permission_key) select $1,$2,p.id,p.key from public.permissions p where p.key='metering.write'`, [role, key])
      await db.query(`insert into public.user_roles(user_id,company_id,role,role_id) values($1,$2,$3,$4)`, [user, company, key, role])
    }
    await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','K-1','Testkund Alfa')`, [CUSTOMER, ALFA])
    await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name) values($1,$2,$3,'A')`, [SITE, ALFA, CUSTOMER])
    await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) values($1,$2,$3,$4,'735999000000007201')`, [POINT, ALFA, CUSTOMER, SITE])
    const review = (id: string, rule: string, subject: string, refs: object, outcome: object, point: string | null) =>
      db.query(`insert into public.ediel_rule_reviews(id,company_id,environment,rule_id,subject_type,subject_key,metering_point_id,status,input_refs,outcome,rule_edition,review_hash)
        values($1,$2,'test',$3,$4,$5,$6,'action_required',$7,$8,'R44.5.6',$9)`, [id, ALFA, rule, subject, id, point, refs, outcome, id.replaceAll('-', '').repeat(2)])
    await review(uid(20), 'NY.44', 'permission_ending_withdrawal', { edielMessageId: MESSAGE, permissionId: uid(12), segmentIndex: 5, caseReference: 'LI-4711' }, { result: 'z15c_consent_revoked' }, POINT)
    await review(uid(21), 'M08', 'metering_error', {}, {}, null)
    await db.exec('set session_replication_role = origin')
  })
}, 180_000)
afterAll(async () => { await stack.stop() })

/** Raderna som användaren ser, en sträng per prövning. */
async function rows(user: string, company: string) {
  stack.signIn(user, company)
  const { default: Page } = await import('@/app/admin/ediel/rule-reviews/page')
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) })).split('<li').slice(1)
}

describe('NY.44 på sidan Prövningar och frister', { timeout: 60_000 }, () => {
  it('visar skälet, mätpunkten och ärendereferensen, utan frist och utan länk som bolagets personal inte får öppna', async () => {
    const list = await rows(STAFF, ALFA), row = list.find(html => html.includes('(NY.44)'))!
    expect(list).toHaveLength(2)
    expect(row).toContain(RULE_REVIEW_LABELS['NY.44'])
    expect(row).toContain(RULE_REVIEW_RESULTS.z15c_consent_revoked)
    expect(row).toContain('mätpunkt 735999000000007201 · prövad första gången')
    expect(row).toContain('Ärendereferens LI-4711')
    expect(row).not.toContain(NO_DEADLINE)
    expect(row).not.toContain('/admin/ediel/messages/')
    expect(row).not.toContain('Testkund Alfa')
    expect(row).toContain('Avgör')
    // Andra regler utan frist visar fortfarande att den saknas.
    expect(list.find(html => html.includes('(M08)'))).toContain(`${NO_DEADLINE} · prövad första gången`)
  })
  it('länkar till meddelandet för den som får öppna det', async () => {
    const row = (await rows(PLATFORM, ALFA)).find(html => html.includes('(NY.44)'))!
    expect(row).toContain(`href="/admin/ediel/messages/${MESSAGE}"`)
    expect(row).toContain('Ärendereferens LI-4711')
  })
  it('ett annat bolag ser inte prövningen', async () => {
    expect(await rows(FOREIGN, BETA)).toEqual([])
  })
})
