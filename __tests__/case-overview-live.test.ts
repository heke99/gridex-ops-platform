// Sidan Ärenden och kundkortets lista mot den riktiga databasen: samma sida, radregler och läsningar som i drift.
// Alla personer, bolag och anläggningar är påhittade.
import React from 'react'
import { writeFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { applyForwardMigration } from './helpers/forwardMigration'

const io = vi.hoisted(() => ({
  db: null as unknown,
  user: '', admin: { userId: '', permissions: [] as string[], roles: [] as string[], companyId: null as string | null, isPlatformAdmin: false },
}))
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => React.createElement('a', { href, ...rest }, children) }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => io.admin, isPlatformAdminContext: (admin: { isPlatformAdmin?: boolean }) => admin.isPlatformAdmin === true,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  return { supabaseService: pgliteServiceClient(() => io.db as PGlite) }
})
// Den inloggades klient: samma frågor, men med personens egen roll och inloggning i stället för serverns.
vi.mock('@/lib/supabase/server', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  return { createSupabaseServerClient: async () => {
    const db = io.db as PGlite, user = io.user
    const session = { query: db.query.bind(db), transaction: (work: (tx: unknown) => Promise<unknown>) => db.transaction(async tx => work({
      query: tx.query.bind(tx),
      exec: async () => {
        await tx.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ role: 'authenticated', sub: user, aud: 'authenticated', aal: 'aal2', session_id: user })])
        await tx.exec('set local role authenticated')
      },
    })) }
    return pgliteServiceClient(() => session as unknown as PGlite)
  } }
})

import CasesPage from '@/app/admin/arenden/page'
import CustomerCases from '@/components/admin/cases/CustomerCases'
import CustomerMeteringValues from '@/components/admin/cases/CustomerMeteringValues'
import CustomerMeteringDays from '@/components/admin/cases/CustomerMeteringDays'
import { ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'

const uid = (group: string, number: number) => `${group.padEnd(8, '0')}-0000-4000-8000-${String(number).padStart(12, '0')}`
const A = uid('aa', 1), B = uid('bb', 1), OWNER = uid('aa', 10), OTHER = uid('bb', 10), SUPER = uid('cc', 10)
const ANNA = uid('aa', 20), KARIN = uid('aa', 21), SECRET = uid('aa', 22), GONE = uid('aa', 23), BO = uid('bb', 20), TEN = uid('aa', 24)
const SITE = uid('aa', 30), POINT = uid('aa', 40), GRID = uid('dd', 1)
let db: PGlite

const signIn = (user: string, role: string, companyId: string | null) => {
  io.user = user
  io.admin = { userId: user, permissions: ROLE_PERMISSION_PROFILES[role].permissions, roles: [role], companyId, isPlatformAdmin: role === 'super_admin' }
}
const page = async (query: Record<string, string> = {}) => renderToStaticMarkup(await CasesPage({ searchParams: Promise.resolve(query) }))
/** Sparar sidan som underlag för en skärmbild när mappen är angiven. */
const keep = (name: string, html: string) => { if (process.env.CASE_IMAGES) writeFileSync(`${process.env.CASE_IMAGES}/${name}.html`, html) }

beforeAll(async () => {
  vi.stubGlobal('React', React)
  db = await createFullCanonicalDatabase()
  io.db = db
  for (const migration of ['20270120679850_metering_mail_cases', '20270120679900_case_overview', '20270120679901_case_read_policies_once_per_query', '20270120679902_customer_metering_days']) await applyForwardMigration(db, migration)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  const S = `at time zone 'Europe/Stockholm'`, month = `date_trunc('month', now() ${S}) - interval '1 month'`
  await db.exec(`set row_security = on; set session_replication_role = replica; alter role service_role with bypassrls; grant usage on schema auth, public, extensions to authenticated, service_role;
    insert into public.companies(id,name,status,is_active) values ('${A}','Nordprov El AB','active',true),('${B}','Sydprov El AB','active',true);
    insert into auth.users(id,email,email_confirmed_at) values ('${OWNER}','a@prov.invalid',now()),('${OTHER}','b@prov.invalid',now()),('${SUPER}','s@prov.invalid',now());
    insert into auth.sessions(id,user_id) select id, id from auth.users;
    insert into public.user_profiles(id,user_status,email,full_name) values ('${OWNER}','active','a@prov.invalid','Hanna Lind'),('${OTHER}','active','b@prov.invalid','Olle Berg'),('${SUPER}','active','s@prov.invalid','Stina Drift');
    insert into public.admin_users(user_id,role,is_active) values ('${SUPER}','super_admin',true);
    insert into public.company_memberships(company_id,user_id,membership_role,role_key,status,is_active) values
      ('${A}','${OWNER}','owner','company_owner','active',true),('${B}','${OTHER}','owner','company_owner','active',true);
    insert into public.permissions(id,key,name) values ('${uid('ff', 1)}','metering.read','Mätvärden') on conflict do nothing;
    insert into public.user_permissions(company_id,user_id,permission_id,permission_key,effect,status,is_active) select '${A}','${OWNER}', p.id, p.key, 'allow', 'active', true from public.permissions p where p.key='metering.read';
    insert into public.grid_owners(id,name,owner_code) values ('${GRID}','Provnät','PROV');
    insert into public.customers(id,company_id,customer_number,first_name,last_name,status) values ('${ANNA}','${A}','K-101','Anna','Provsson','active'),('${TEN}','${A}','K-1010','Tio','Testman','active'),
      ('${KARIN}','${A}','K-102','Karin','Exempel','active'),('${SECRET}','${A}','K-103','Hemlig','Person','active'),('${GONE}','${A}','K-104','Gunnar','Flyttad','archived'),('${BO}','${B}','S-1','Bo','Annansson','active');
    insert into public.customer_protected_identities(company_id,customer_id,registered_by) values ('${A}','${SECRET}','${SUPER}');
    insert into public.customer_sites(id,company_id,customer_id,grid_owner_id,facility_id) values ('${SITE}','${A}','${ANNA}','${GRID}','735999000000000101');
    insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) values ('${POINT}','${A}','${ANNA}','${SITE}','735999000000000101');
    insert into public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date) values ('${A}','${ANNA}','${POINT}','2026-01-01');
    insert into public.metering_values(company_id,customer_id,site_id,metering_point_id,value_kwh,read_at,period_start,period_end)
      select '${A}','${ANNA}','${SITE}','${POINT}',0.6,q,q,q + interval '1 hour' from generate_series((${month}) ${S}, (${month} + interval '28 days') ${S} - interval '1 hour', interval '1 hour') q;
    insert into public.customer_blockers(id,company_id,customer_id,blocker_type,severity,status,title,description,resolved_at,resolved_by,created_at,updated_at) values
      ('${uid('b0', 1)}','${A}','${KARIN}','missing_facility_id','blocking','open','Anläggnings-id saknas',null,null,null,'2026-12-10','2026-12-10'),
      ('${uid('b0', 2)}','${A}','${SECRET}','missing_facility_id','blocking','open','Hemlig blockering',null,null,null,'2026-12-10','2026-12-10'),
      ('${uid('b0', 3)}','${B}','${BO}','missing_power_of_attorney','critical','open','Fullmakt saknas för Bo',null,null,null,'2026-12-10','2026-12-10'),
      ('${uid('b0', 4)}','${A}','${KARIN}','missing_power_of_attorney','blocking','resolved','Fullmakt saknas',null,'2026-12-11T09:00:00Z','${OWNER}','2026-12-09','2026-12-11');
    insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,incoming_supplier_name,status,failure_reason,outbound_z03_message_id,created_at,updated_at) values
      ('${uid('72', 1)}','${A}','${ANNA}','${SITE}','${POINT}','${GRID}','Nordprov','rejected','APERAK avvisade Ediel-meddelandet.','${uid('e0', 1)}','2026-12-12','2026-12-13');
    insert into public.ediel_messages(id,company_id,customer_id,direction,message_family,message_code,ack_outcome,related_message_id,raw_payload) values
      ('${uid('e0', 1)}','${A}','${ANNA}','outbound','PRODAT','Z03','negative','${uid('e0', 2)}',null),
      ('${uid('e0', 2)}','${A}','${ANNA}','inbound','APERAK','APERAK',null,null,'UNH+1+APERAK:D:96A:UN:EDIEL1''ERC+40::260''FTX+AAO++105::260+X''UNT+9+1''');
    insert into public.grid_owner_data_requests(id,company_id,customer_id,site_id,grid_owner_id,request_scope,status,failure_reason,received_at,created_at,updated_at) values
      ('${uid('71', 1)}','${A}','${ANNA}','${SITE}','${GRID}','meter_values','sent',null,null,'2026-12-14','2026-12-14'),
      ('${uid('71', 2)}','${A}','${KARIN}',null,'${GRID}','meter_values','failed','Inbound ACK saknar källkoppling',null,'2026-12-14','2026-12-15'),
      ('${uid('71', 3)}','${A}','${ANNA}','${SITE}','${GRID}','customer_masterdata','received',null,'2026-12-03T10:00:00Z','2026-12-01','2026-12-03');
    insert into public.customer_operation_tasks(id,company_id,customer_id,task_type,status,title,description,created_at,updated_at) values
      ('${uid('70', 1)}','${A}','${GONE}','final_invoice_pending','open','Slutfaktura behöver granskas',null,'2026-12-15','2026-12-15'),
      ('${uid('70', 2)}','${A}','${ANNA}','invoice_lines_mismatch','open','Fakturans rader stämmer inte med beloppet',null,'2026-12-16','2026-12-16'),
      ('${uid('70', 3)}','${A}','${TEN}','customer_data_review','open','Kontrollera kundens adress',null,'2026-12-16','2026-12-16'),
      ('${uid('70', 5)}','${B}','${BO}','customer_data_review','open','Kontrollera Bos uppgifter',null,'2026-12-16','2026-12-16');
    insert into public.customer_operation_tasks(id,company_id,task_type,status,title,metadata,created_at,updated_at) values
      ('${uid('70', 4)}','${A}','route_missing_contact','open','Outbox: PRODAT Z03 har inte skickats','{"source":"routeDecisionEngine"}','2026-12-16','2026-12-16');
    insert into public.customer_cases(id,company_id,customer_id,case_type,status,title,source,tenant_visible,created_at,updated_at) values
      ('${uid('73', 1)}','${A}','${KARIN}','withdrawal','open','Kunden ångrar avtalet','admin',true,'2026-12-17','2026-12-17');
    insert into public.ediel_inbound_cases(id,company_id,ediel_message_id,case_type,status,message_family,message_code,created_at,updated_at) values
      ('${uid('7b', 1)}',null,'${uid('e0', 9)}','unresolved','pending_review','PRODAT','Z04','2026-12-18','2026-12-18');
    insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,incoming_supplier_name,status,created_at,updated_at)
      values ('${uid('72', 2)}','${A}','${ANNA}','${SITE}','${uid('aa', 41)}','${GRID}','Prov','submitted','2026-12-15','2026-12-16');
    insert into public.metering_request_cases(company_id,customer_id,customer_site_id,metering_point_id,grid_owner_id,data_request_id,
        period_start,period_end,resolution,status,step,updated_at)
      values ('${A}','${ANNA}','${SITE}','${POINT}','${GRID}','${uid('71', 1)}','2026-12-01','2026-12-14','hour','vantar_pa_svar','mejlat','2026-12-16');
    insert into public.customer_operation_tasks(company_id,customer_id,task_type,status,title,created_at,updated_at)
      values ('${A}','${ANNA}','missing_metering_values','open','Mätvärden saknas','2026-12-15','2026-12-16');
    insert into public.customer_invoices(company_id,customer_id,status,invoice_reference,partner_invoice_reference,period_start,updated_at)
      values ('${A}','${ANNA}','draft','TEST-84','TEST-84','2026-11-01','2026-12-15'),
        ('${A}','${ANNA}','issued','TEST-84-I','TEST-84-I','2026-10-01','2026-12-15'),
        ('${B}','${BO}','draft','TEST-84-B','TEST-84-B','2026-09-01','2026-12-15');
    set session_replication_role = origin;`)
}, 600_000)
afterAll(async () => { await db?.close(); vi.unstubAllGlobals() })

const CODES = /APERAK|PRODAT|\bZ0\d|Inbound|\bACK\b|källkoppling|[Oo]utbox|_pending|missing_/

describe('bolagsägaren', () => {
  it('ser allt som pågår i sitt bolag, även det som bara servern får läsa', async () => {
    signIn(OWNER, 'company_admin', A)
    const html = await page()
    keep('arenden-bolagsagare', html)
    for (const text of ['Anläggnings-id saknas', 'Ta reda på anläggnings-id och lägg in det.', 'Nätägaren nekade', 'Skäl: Nätägaren känner inte igen anläggningen.', 'Kontrollera anläggningsnumret och nätägaren på kundkortet.',
      'Meddelanden till nätägaren kan inte skickas', 'Begär mätvärdena igen.',
      'Kontrollera raderna och räkna om.', 'Kunden ångrar avtalet', 'Slutfaktura behöver granskas', 'Gunnar Flyttad · K-104 · arkiverad kund', 'Gäller bolaget, ingen kund', 'Provnät']) expect(html).toContain(text)
    expect(html).not.toContain('kunde inte läsas')
    expect(html).not.toMatch(CODES)
  })
  it('ser varken ett annat bolags kunder, en dold skyddad kund eller meddelanden som Gridex granskar', async () => {
    signIn(OWNER, 'company_admin', A)
    for (const flik of ['atgard', 'pagar', 'vantar', 'arkiv']) {
      const html = await page({ flik, bolag: B })
      for (const text of ['Bo ', 'Fullmakt saknas för Bo', 'Hemlig', 'K-103', 'Inkommande meddelande:', 'Sydprov']) expect([flik, html.includes(text)]).toEqual([flik, false])
    }
    signIn(OTHER, 'company_admin', B)
    const html = await page()
    expect(html).toContain('Fullmakt saknas för Bo')
    expect(html).not.toContain('Anläggnings-id saknas')
  })
  it('ser det lösta i arkivet med tid och person', async () => {
    signIn(OWNER, 'company_admin', A)
    const html = await page({ flik: 'arkiv' })
    keep('arenden-arkiv', html)
    expect(html).toContain('Löst: 2026-12-11 10:00. Av: Hanna Lind')
    expect(html).toContain('Arkiv (lösta) (2)')
  })
  it('når exakt rätt kund från kundkortet', async () => {
    signIn(OWNER, 'company_admin', A)
    const html = await page({ kund: ANNA })
    expect(html).toContain('K-101')
    expect(html).not.toContain('K-1010')
    // Fritext på numret är en sökning och får ge båda.
    expect(await page({ sok: 'K-101' })).toContain('K-1010')
  })
})

describe('superadmin', () => {
  it('ser alla bolag, inkommande meddelanden och den tekniska orsaken', async () => {
    signIn(SUPER, 'super_admin', null)
    const html = await page()
    keep('arenden-superadmin', html)
    for (const text of ['Nordprov El AB', 'Sydprov El AB', 'Fullmakt saknas för Bo', 'Inkommande meddelande', 'Inget bolag kopplat', 'Teknisk information', 'APERAK avvisade Ediel-meddelandet.']) expect(html).toContain(text)
    expect(html).not.toContain('kunde inte läsas')
  })
})

describe('kundkortet', () => {
  it('visar kundens ärenden och mätvärdenas läge', async () => {
    signIn(OWNER, 'company_admin', A)
    const html = renderToStaticMarkup(React.createElement('div', { className: 'space-y-6 p-8' }, await CustomerMeteringDays({ companyId: A, customerId: ANNA }),
      await CustomerCases({ companyId: A, customerId: ANNA, actorUserId: OWNER, isPlatformAdmin: false, permissions: io.admin.permissions })))
    keep('kundkort', html)
    const text = html.replace(/<[^>]+>/g, '').replace(/\s/g, ' ')
    expect(text).toMatch(/Mätvärden för \p{L}+: 28 av \d\d dagar/u)
    for (const part of ['Behöver åtgärd (4)', 'Väntar på svar (2)', 'Lösta (1)', 'Nätägaren nekade', 'Mejlat', 'Mätvärden saknas', 'Fakturautkast från 2026-11-01']) expect(text).toContain(part)
    expect(text).not.toContain('Karin')
  })
  it('jämför kundkortet och Ärenden med kundens byte, avslag, mejl, saknade värden och utkast i databasen', async () => {
    signIn(OWNER, 'company_admin', A)
    const counts = await db.query<{ byten: number; mejl: number; saknas: number; utkast: number }>(`
      select (select count(*)::int from supplier_switch_requests where company_id=$1 and customer_id=$2 and status in ('submitted','rejected')) byten,
        (select count(*)::int from metering_request_cases where company_id=$1 and customer_id=$2 and step='mejlat') mejl,
        (select count(*)::int from customer_operation_tasks where company_id=$1 and customer_id=$2 and task_type='missing_metering_values') saknas,
        (select count(*)::int from customer_invoices where company_id=$1 and customer_id=$2 and status='draft') utkast`, [A, ANNA])
    expect(counts.rows[0]).toEqual({ byten: 2, mejl: 1, saknas: 1, utkast: 1 })
    for (const [typ, flik, expected] of [['byte','atgard','Nätägaren nekade'], ['byte','vantar','Nätägaren ska svara.'],
      ['matvarden','atgard','Mätvärden saknas'], ['matvarden','vantar','Mejlat'], ['faktura','atgard','Fakturautkast från 2026-11-01']]) {
      const query = { typ, flik, fran: '2026-12-01', till: '2026-12-31' }
      const card = renderToStaticMarkup(await CustomerCases({ companyId: A, customerId: ANNA, actorUserId: OWNER,
        isPlatformAdmin: false, permissions: io.admin.permissions, query: { ...query, kund: BO, bolag: B } }))
      for (const html of [card, await page({ ...query, kund: ANNA })]) {
        expect(html).toContain(expected)
        expect(html).not.toContain('Fakturautkast från 2026-09')
        expect(html).not.toContain('Fakturautkast från 2026-10')
        if (typ !== 'faktura') expect(html).not.toContain('Fakturautkast')
        if (typ !== 'byte') expect(html).not.toContain('Nätägaren nekade')
      }
    }
  })
  it('når alla mätvärden över flera sidor och filtrerar på månad, anläggning och mätning', async () => {
    signIn(OWNER, 'company_admin', A)
    const totals = await db.query<{ month: string; readings: number }>(`
      select to_char(period_start at time zone 'Europe/Stockholm','YYYY-MM') as month, count(*)::int as readings
      from metering_values where company_id=$1 and customer_id=$2 and metering_point_id=$3 and reading_type='consumption'
      group by 1`, [A, ANNA, POINT])
    const { month, readings } = totals.rows[0]
    const values = async (page: number, kind = 'consumption') => renderToStaticMarkup(await CustomerMeteringValues({
      companyId: A, customerId: ANNA, points: [{ id: POINT, meter_point_id: null, site_facility_id: null }], tab: 'cases',
      query: { matmanad: month, matslag: kind, matpunkt: POINT, matsida: String(page), bolag: B, kund: BO },
    }))
    expect(readings).toBeGreaterThan(48)
    let seen = 0
    for (let page = 1; page <= Math.ceil(readings / 48); page++) {
      const html = await values(page)
      seen += html.match(/<td>0,6<\/td>/g)?.length ?? 0
      expect(html.includes('>Nästa<')).toBe(seen < readings)
      if (page === 1) expect(html).toContain(`matsida=2&amp;matmanad=${month}&amp;matpunkt=${POINT}&amp;matslag=consumption`)
    }
    expect(seen).toBe(readings)
    expect(await values(1, 'production')).toContain('Inga mätvärden')
    signIn(OTHER, 'company_admin', B)
    expect(await values(1)).not.toContain('<td>0,6</td>')
  })
})

it('visar avvisat kund-id för en äldre uppgift på kundkort och i Ärenden inom samma bolag', async () => {
  const ack = uid('e0', 17)
  const task = uid('70', 17)
  await db.query(`insert into public.ediel_messages(id,company_id,customer_id,direction,message_family,message_code,ack_outcome,raw_payload)
    values ($1,$2,$3,'inbound','APERAK','APERAK','negative',$4)`,
    [ack, A, ANNA, "UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+++34'ERC+42::260'FTX+AAO++227::260+Felaktigt kund-id 5560000009'UNT+5+1'"])
  await db.query(`insert into public.customer_operation_tasks(id,company_id,customer_id,task_type,status,title,description,metadata)
    values ($1,$2,$3,'ediel_negative_aperak','open','Negativ APERAK mottagen','BGM 34. Korrigera PRODAT-felet innan eventuell omsändning.',$4)`,
    [task, A, ANNA, { inboundEdielMessageId: ack }])
  signIn(OWNER, 'company_admin', A)
  const card = renderToStaticMarkup(await CustomerCases({ companyId: A, customerId: ANNA, actorUserId: OWNER,
    isPlatformAdmin: false, permissions: io.admin.permissions, query: { flik: 'atgard' } }))
  for (const html of [card, await page({ kund: ANNA })]) {
    expect(html).toContain('Skäl: Kund-id är felaktigt.')
    expect(html).toContain('Kontrollera personnummer eller organisationsnummer på kundkortet')
    expect(html).not.toMatch(/5560000009|BGM|PRODAT|APERAK|ERC/)
  }
  signIn(OTHER, 'company_admin', B)
  expect(await page({ bolag: A })).not.toContain('Kund-id är felaktigt')
  signIn(SUPER, 'super_admin', A)
  const platform = await page({ kund: ANNA, bolag: A })
  expect(platform).toContain('BGM 34 · ERC 42 · 227')
  expect(platform.replace(/<details[^>]*>[^]*?<\/details>/g, '')).not.toMatch(/BGM|PRODAT|APERAK|ERC/)
}, 30000)

it('113 – samma skickade länk i kundens och bolagets lista, borta efter underskrift', async () => {
  const contract = uid('fa', 31), request = uid('fa', 32)
  await db.exec(`set session_replication_role=replica;
    insert into customer_contracts(id,company_id,customer_id,status) values ('${contract}','${A}','${ANNA}','pending_signature');
    insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,recipient_email,expires_at)
      values ('${request}','${A}','${ANNA}','${contract}',repeat('b',64),'underskrift@example.invalid','2099-01-03T11:30:00Z');
    insert into communication_logs(company_id,customer_id,contract_id,event_key,recipient_email,metadata,status,sent_at,provider_message_id)
      values ('${A}','${ANNA}','${contract}','contract.signature_requested','underskrift@example.invalid',
        '{"signature_request_id":"${request}"}','sent',now(),'privat-kvitto');
    set session_replication_role=origin;`)
  signIn(OWNER, 'company_admin', A)
  const card = async () => renderToStaticMarkup(await CustomerCases({ companyId: A, customerId: ANNA, actorUserId: OWNER,
    isPlatformAdmin: false, permissions: io.admin.permissions, query: { flik: 'vantar' } }))
  const sent = 'Signeringslänken är skickad'
  for (const html of [await card(), await page({ flik: 'vantar' })]) {
    expect(html).toContain(sent)
    expect(html).toContain('Görs av: Kunden')
    expect(html).toContain('2099-01-03 12:30')
    expect(html).not.toMatch(/underskrift@example|privat-kvitto|bbbbbbbbbbbbbbb/)
  }
  expect(await page({ flik: 'vantar', kund: KARIN })).not.toContain(sent)
  signIn(OTHER, 'company_admin', B)
  expect(await page({ flik: 'vantar', bolag: A })).not.toContain(sent)
  signIn(OWNER, 'company_admin', A)
  await db.exec(`set session_replication_role=replica;
    update customer_contracts set status='signed',signed_at=now() where id='${contract}';
    set session_replication_role=origin;`)
  expect(await card()).not.toContain(sent)
  expect(await page({ flik: 'vantar' })).not.toContain(sent)
}, 30000)
