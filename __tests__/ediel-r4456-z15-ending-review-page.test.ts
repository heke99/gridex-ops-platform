// r4456: NY.44
// Raderna för ett avslut som avviker på sidan Prövningar och frister. Sidan, vakterna och
// radreglerna är de riktiga, mot hela schemat i PGlite. Bara syntetiska uppgifter.
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { RULE_REVIEW_LABELS, RULE_REVIEW_RESULTS, RULE_REVIEW_SUBJECT_LABELS } from '@/lib/ediel/reviews/ruleReviewText'
import { createNativeRestStack } from './helpers/nativeRestStack'

const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const uid = (n: number) => `7b330000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ALFA = uid(1), BETA = uid(2), STAFF = uid(3), FOREIGN = uid(4), CUSTOMER = uid(6), SITE = uid(7), POINT = uid(8), MESSAGE = uid(9)

beforeAll(async () => {
  await stack.start(async db => {
    // Journalens seedrader ingår inte i schemaexporten.
    await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
        join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
      insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
    await db.exec('alter role service_role with bypassrls; set session_replication_role = replica')
    await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[STAFF, FOREIGN]])
    await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[STAFF, FOREIGN]])
    await db.query(`insert into public.companies(id,name,status,lifecycle_status,is_active) values($1,'Bolag Alfa','active','active',true),($2,'Bolag Beta','active','active',true)`, [ALFA, BETA])
    await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now()),($3,$4,'member','active',true,now())`, [ALFA, STAFF, BETA, FOREIGN])
    await db.exec(`insert into public.permissions(key,name,is_active) values('metering.write','metering.write',true) on conflict do nothing`)
    for (const [user, company, role, key] of [[STAFF, ALFA, uid(10), 'syntetisk_a'], [FOREIGN, BETA, uid(11), 'syntetisk_b']]) {
      await db.query(`insert into public.roles(id,key,name,scope) values($1,$2,$2,'company')`, [role, key])
      await db.query(`insert into public.role_permissions(role_id,role_key,permission_id,permission_key) select $1,$2,p.id,p.key from public.permissions p where p.key='metering.write'`, [role, key])
      await db.query(`insert into public.user_roles(user_id,company_id,role,role_id) values($1,$2,$3,$4)`, [user, company, key, role])
    }
    await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','K-1','Testkund Alfa')`, [CUSTOMER, ALFA])
    await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name) values($1,$2,$3,'A')`, [SITE, ALFA, CUSTOMER])
    await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) values($1,$2,$3,$4,'735999000000007233')`, [POINT, ALFA, CUSTOMER, SITE])
    const review = (id: string, subject: string, refs: object, result: string) =>
      db.query(`insert into public.ediel_rule_reviews(id,company_id,environment,rule_id,subject_type,subject_key,metering_point_id,status,input_refs,outcome,rule_edition,review_hash)
        values($1,$2,'test','NY.44',$3,$4,$5,'action_required',$6,$7,'R44.5.6',$8)`,
      [id, ALFA, subject, id, POINT, { edielMessageId: MESSAGE, permissionId: uid(12), segmentIndex: 5, ...refs }, { result }, id.replaceAll('-', '').repeat(2)])
    await review(uid(20), 'permission_ending', { caseReference: 'LI-1', messageType: 'Z15V', permissionStatus: 'A75', endReason: 'B80' }, 'z15_no_own_termination')
    await review(uid(21), 'permission_ending', { caseReference: 'LI-2', messageType: 'Z15VH', permissionStatus: 'A75', endReason: 'B77', endDate: '2026-11-30', requestedEndDate: '2026-12-01' }, 'z15_vh_end_date_differs')
    await review(uid(22), 'permission_ending_withdrawal', { caseReference: 'LI-3' }, 'z15c_consent_revoked')
    await db.query(`insert into public.ediel_rule_reviews(id,company_id,environment,rule_id,subject_type,subject_key,status,due_at,input_refs,outcome,rule_edition,review_hash)
        values($1,$2,'test','KQ7','held_reply','M:5','action_required','2027-01-21T09:30:00Z',$3,$4,'R44.5.6',$5)`,
    [uid(23), ALFA, { edielMessageId: MESSAGE, caseReference: 'LI-4', messageCode: 'Z15', deviations: ['caseReference', 'meteringPoint'] }, { result: 'held_reply_unanswered' }, uid(23).replaceAll('-', '').repeat(2)])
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

describe('NY.44: avslut som avviker på sidan Prövningar och frister', { timeout: 60_000 }, () => {
  it('visar egen rubrik, vad nätföretaget angav, mätpunkten och ärendereferensen', async () => {
    const list = await rows(STAFF, ALFA), row = list.find(html => html.includes('LI-1'))!
    expect(list).toHaveLength(4)
    expect(row).toContain(`${RULE_REVIEW_SUBJECT_LABELS.permission_ending} (NY.44)`)
    expect(row).not.toContain(RULE_REVIEW_LABELS['NY.44'])
    expect(row).toContain(RULE_REVIEW_RESULTS.z15_no_own_termination)
    expect(row).toContain('Nätföretaget angav Z15V · status A75 – ogiltigt tillstånd · orsak B80 – tillståndet uppsagt.')
    expect(row).toContain('mätpunkt 735999000000007233 · prövad första gången')
    expect(row).toContain('Ärendereferens LI-1')
    expect(row).not.toContain('Ingen frist kan räknas på underlaget')
    expect(row).not.toContain('Testkund Alfa')
    expect(row).toContain('Avgör')
  })
  it('ett obesvarat besked (KQ7) ligger först och visar vad som är fel och när svaret senast ska vara skickat', async () => {
    const [row] = await rows(STAFF, ALFA)
    expect(row).toContain(`${RULE_REVIEW_SUBJECT_LABELS.held_reply} (KQ7)`)
    expect(row).toMatch(/Senast 2027-01-21[ ,kl.]*10[:.]30/)
    expect(row).toContain(RULE_REVIEW_RESULTS.held_reply_unanswered)
    expect(row).toContain('Z15: ärendereferensen finns inte hos oss, anläggningen finns inte hos oss.')
    expect(row).toContain('Ärendereferens LI-4')
  })
  it('erbjuder ny kontroll för ett hållet avslut men aldrig för ett redan utfört avslut', async () => {
    const list = await rows(STAFF, ALFA)
    expect(list.find(row => row.includes('LI-4'))).toContain('Kontrollera och verkställ')
    expect(list.find(row => row.includes('LI-1'))).not.toContain('Kontrollera och verkställ')
  })
  it('visar båda slutdatumen när de skiljer', async () => {
    const row = (await rows(STAFF, ALFA)).find(html => html.includes('LI-2'))!
    expect(row).toContain(RULE_REVIEW_RESULTS.z15_vh_end_date_differs)
    expect(row).toContain('Nätföretaget angav Z15VH · status A75 – ogiltigt tillstånd · orsak B77 – syftet uppnått · slutdatum 2026-11-30. Vi begärde slutdatum 2026-12-01.')
  })
  it('ett återtaget avslut har kvar sin rubrik och får ingen ny rad', async () => {
    const row = (await rows(STAFF, ALFA)).find(html => html.includes('LI-3'))!
    expect(row).toContain(`${RULE_REVIEW_LABELS['NY.44']} (NY.44)`)
    expect(row).not.toContain('Nätföretaget angav')
  })
  it('ett annat bolag ser inga av raderna', async () => {
    expect(await rows(FOREIGN, BETA)).toEqual([])
  })
})
