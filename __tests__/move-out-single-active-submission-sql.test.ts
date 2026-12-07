// finding: K23
// Ägarbeslut (uppföljning K23): kund-API och kundportal delar EN regel. Högst en
// aktiv utflyttsanmälan per bolag, kund och anläggning. En identisk retry med samma
// idempotensnyckel/försök ger det tidigare kvittot; en ny anmälan medan en annan är
// aktiv avvisas med move_out_already_active (HTTP 409). Testet installerar de
// faktiska migrationerna för API-kommandot (20260730153000 + framåtpatchar),
// portalkommandot (20261202170100) och rättningen 20261203010000 i PGlite.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { moveOutSingleActiveFixtureSql, stockholmDay as day } from './helpers/moveOutSingleActiveFixture'

const id = (n: number) => `6b230300-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), customer = id(2), user = id(3), session = id(4), site = id(5), client = id(6)
const otherCompany = id(11), otherCustomer = id(12), otherSite = id(13), secondSite = id(14), sameCompanyCustomer = id(15)
const sameCompanySite = id(16)
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(moveOutSingleActiveFixtureSql())
})
afterAll(async () => { await db.close() })

beforeEach(async () => {
  await db.exec(`reset test.jwt_role; truncate public.customer_cases, public.customer_portal_completions,
    gridex_portal_intake.portal_attempts, public.customers, public.customer_portal_accounts, public.customer_sites,
    public.customer_contracts, auth.users, auth.sessions, public.domain_events, public.event_outbox, public.audit_logs cascade;`)
  await db.query(`insert into public.customers(id, company_id, external_customer_id) values
    ($1,$2,'CUST-1'), ($3,$4,'CUST-2'), ($5,$2,'CUST-3')`, [customer, company, otherCustomer, otherCompany, sameCompanyCustomer])
  await db.query('insert into auth.users values ($1, null, null)', [user])
  await db.query('insert into auth.sessions values ($1, $2, null)', [session, user])
  await db.query(`insert into public.customer_portal_accounts(user_id, customer_id, company_id, is_active, status, role, activated_at)
    values ($1, $2, $3, true, 'active', 'owner', now())`, [user, customer, company])
  await db.query(`insert into public.customer_sites values ($1,$2,$3,'FAC-1'), ($4,$2,$3,'FAC-1B'), ($5,$6,$7,'FAC-1'),
    ($8,$2,$9,'FAC-3')`, [site, company, customer, secondSite, otherSite, otherCompany, otherCustomer, sameCompanySite, sameCompanyCustomer])
})

type Row = Record<string, unknown>
const api = (input: Partial<{ key: string; date: string; facility: string; companyId: string; customerId: string; reason: string }> = {}) =>
  db.query<{ r: Row }>('select public.gridex_submit_customer_move_out_v2($1::jsonb) as r', [JSON.stringify({
    company_id: input.companyId ?? company, customer_id: input.customerId ?? customer, api_client_id: client,
    idempotency_key: input.key ?? 'api-move-out-key-1', facility_reference: input.facility ?? 'FAC-1',
    requested_move_out_date: input.date ?? day(14), reason: input.reason ?? 'Flyttar',
  })]).then(result => result.rows[0]!.r)

const portal = (input: Partial<{ attempt: string; date: string; siteId: string }> = {}) => db.query<{ r: Row }>(
  'select public.gridex_submit_portal_move_out_v1($1,$2,$3,$4,$5,$6,$7,$8::date,$9) as r',
  [company, customer, user, session, input.attempt ?? id(100), input.siteId ?? site, null, input.date ?? day(14), 'Flyttar'],
).then(result => result.rows[0]!.r)

const counts = async () => (await db.query<Record<string, number>>(`select
  (select count(*)::int from public.customer_portal_completions) completions,
  (select count(*)::int from public.customer_cases) cases,
  (select count(*)::int from public.domain_events) events,
  (select count(*)::int from public.audit_logs) audits`)).rows[0]

const ALREADY_ACTIVE = /move_out_already_active/

describe('En aktiv utflyttsanmälan per bolag, kund och anläggning (API + portal)', () => {
  it('API: identisk retry med samma nyckel ger samma kvitto; en ny nyckel avvisas även med samma innehåll', async () => {
    const first = await api()
    expect(first).toMatchObject({ replayed: false, status: 'submitted' })
    await expect(api()).resolves.toMatchObject({ completion_reference: first.completion_reference, replayed: true })
    await expect(api({ key: 'api-move-out-key-2' })).rejects.toThrow(ALREADY_ACTIVE)
    await expect(api({ key: 'api-move-out-key-3', date: day(30) })).rejects.toThrow(ALREADY_ACTIVE)
    expect(await counts()).toEqual({ completions: 1, cases: 1, events: 1, audits: 1 })
  })

  it('API: samma nyckel med annat innehåll förblir en idempotenskonflikt', async () => {
    await api()
    await expect(api({ reason: 'Annat' })).rejects.toThrow(/customer_move_out_idempotency_conflict/)
    expect((await counts()).completions).toBe(1)
  })

  it('portal: samma försök spelas upp; ett nytt försök avvisas för samma och för annat datum', async () => {
    const first = await portal()
    await expect(portal()).resolves.toMatchObject({ receipt: first.receipt, caseId: first.caseId, replayed: true })
    await expect(portal({ attempt: id(101) })).rejects.toThrow(ALREADY_ACTIVE)
    await expect(portal({ attempt: id(102), date: day(30) })).rejects.toThrow(ALREADY_ACTIVE)
    expect(await counts()).toEqual({ completions: 1, cases: 1, events: 1, audits: 1 })
  })

  it('API först, sedan portal: portalen avvisas och ingen andra anmälan skapas', async () => {
    await api()
    await expect(portal()).rejects.toThrow(ALREADY_ACTIVE)
    await expect(portal({ attempt: id(103), date: day(40) })).rejects.toThrow(ALREADY_ACTIVE)
    expect(await counts()).toEqual({ completions: 1, cases: 1, events: 1, audits: 1 })
  })

  it('portal först, sedan API: API avvisas för samma och för annat datum', async () => {
    await portal()
    await expect(api()).rejects.toThrow(ALREADY_ACTIVE)
    await expect(api({ key: 'api-move-out-key-4', date: day(40) })).rejects.toThrow(ALREADY_ACTIVE)
    expect(await counts()).toEqual({ completions: 1, cases: 1, events: 1, audits: 1 })
  })

  it.each(['in_review', 'accepted'])('en anmälan i status %s är fortfarande aktiv', async status => {
    await api()
    await db.query('update public.customer_portal_completions set status = $1', [status])
    await expect(portal()).rejects.toThrow(ALREADY_ACTIVE)
    await expect(api({ key: 'api-move-out-key-5' })).rejects.toThrow(ALREADY_ACTIVE)
  })

  it.each(['rejected', 'cancelled'])('efter en avslutad anmälan (%s) får en ny anmälan göras', async status => {
    await api()
    await db.query('update public.customer_portal_completions set status = $1', [status])
    await expect(portal()).resolves.toMatchObject({ replayed: false })
    await expect(api({ key: 'api-move-out-key-6' })).rejects.toThrow(ALREADY_ACTIVE)
    expect((await counts()).completions).toBe(2)
  })

  it('spärren gäller bara samma anläggning, kund och bolag', async () => {
    await api()
    await expect(portal({ siteId: secondSite })).resolves.toMatchObject({ replayed: false })
    await expect(api({ key: 'api-other-tenant-1', companyId: otherCompany, customerId: otherCustomer }))
      .resolves.toMatchObject({ replayed: false })
    await expect(api({ key: 'api-other-customer-1', customerId: sameCompanyCustomer, facility: 'FAC-3' }))
      .resolves.toMatchObject({ replayed: false })
    const rows = await db.query<{ company_id: string; customer_id: string; site_id: string }>(
      'select company_id, customer_id, site_id from public.customer_portal_completions order by created_at')
    expect(rows.rows).toEqual([
      { company_id: company, customer_id: customer, site_id: site },
      { company_id: company, customer_id: customer, site_id: secondSite },
      { company_id: otherCompany, customer_id: otherCustomer, site_id: otherSite },
      { company_id: company, customer_id: sameCompanyCustomer, site_id: sameCompanySite },
    ])
  })

  it('en annan kunds anläggningsreferens avslöjar ingen aktiv anmälan utan ger samma 404-fel som förut', async () => {
    await api()
    await expect(api({ key: 'api-cross-customer-1', customerId: sameCompanyCustomer, facility: 'FAC-1' }))
      .rejects.toThrow(/customer_move_out_facility_not_found/)
    await expect(api({ key: 'api-cross-tenant-1', companyId: otherCompany, customerId: customer }))
      .rejects.toThrow(/customer_move_out_customer_not_found/)
  })

  it('datumfel behåller sin ordning före spärren', async () => {
    await api()
    await expect(api({ key: 'api-move-out-key-7', date: day(-1) })).rejects.toThrow(/customer_move_out_date_invalid/)
    await expect(portal({ attempt: id(104), date: day(731) })).rejects.toThrow(/portal_move_out_date_invalid/)
  })

  it('API-kommandot kräver service_role och spärrfunktionen kan inte anropas utifrån', async () => {
    await db.exec(`set test.jwt_role = 'authenticated'`)
    await expect(api()).rejects.toThrow(/customer_move_out_service_role_required/)
    await db.exec('reset test.jwt_role')
    const grants = await db.query<{ routine_name: string; grantee: string }>(`select routine_name, grantee
      from information_schema.routine_privileges where privilege_type = 'EXECUTE'
        and routine_name in ('gridex_submit_customer_move_out_v2', 'gridex_require_no_active_move_out_v1')
        and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC') order by 1, 2`)
    expect(grants.rows).toEqual([{ routine_name: 'gridex_submit_customer_move_out_v2', grantee: 'service_role' }])
  })
})
