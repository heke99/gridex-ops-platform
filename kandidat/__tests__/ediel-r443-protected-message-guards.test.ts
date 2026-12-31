// r443: R19, G2-SKYDDAD-ID
// Vanlig personal kan inte läsa Ediel-meddelanden, utgående begäranden eller inkommande mejl om en
// skyddad kund med sin egen session, och kundintaget lämnas över utan att säga varför.
// Verkligt: supabase/schema.sql plus radens fyra migrationer i PGlite, radreglerna som authenticated,
// databasklienten med maskningen, dubblettsökningen och importens förhandsgranskning.
// Utbytt gräns: inloggningen och importens AI-tolkning.
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { selectAs } from './helpers/twoTenantNativeSql'

const io = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.example.test'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-key'
  return { db: null as unknown as PGlite, user: '', company: '' }
})
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/customers/adminIntakeScope', () => ({ requireAdminCustomerIntakeContext: async () => ({ actor: { userId: io.user }, companyId: io.company }) }))
vi.mock('@/app/admin/customers/actions.part-3', () => ({ recordDocumentAiExtractionForImport: async () => undefined }))

import { findIntakeDuplicateMatches, INTAKE_FOR_AUTHORISED_HANDLER, mapUnknownErrorToIntakeState } from '@/app/admin/customers/actions.part-2'
import { previewCustomerImportAction } from '@/app/admin/customers/actions.part-4'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { customerFileAccess, protectedCustomerAccess, registerProtectedIdentity, readProtectedIdentityCases, revokeProtectedIdentity } from '@/lib/customers/protectedIdentity'
import { supabaseService } from '@/lib/supabase/service'
import { applyForwardMigration } from './helpers/forwardMigration'

const KEY = 'customers.protected_identity.manage'
const uid = (n: number) => `7d000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const alfa = uid(0xa), beta = uid(0xb), handler = uid(0xa1), ordinary = uid(0xa2), foreignHandler = uid(0xb1)
const person = uid(0xc1), neighbour = uid(0xc2), flagged = uid(0xc3), foreignPerson = uid(0xc4)
const [site, openSite, flaggedSite] = [uid(0xf1), uid(0xf2), uid(0xf3)]
const [point, openPoint, leftPoint] = [uid(0xe1), uid(0xe2), uid(0xe3)] // leftPoint: the person has moved, the neighbour lives there now
const [switchRequest, dataRequest, infoRequest] = [uid(0x71), uid(0x72), uid(0x73)]
const BIG = 20_000

const rows = async <T>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
/** Names of the rows a person sees with their own session. */
async function visible(userId: string, table: string, column: string) {
  const answer = await selectAs(io.db, { role: 'authenticated', userId }, `select ${column} n from public.${table} where ${column} like 'M-%' order by 1`)
  expect(answer.error).toBeNull()
  return (answer.data as { n: string }[]).map(row => row.n)
}

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const db = io.db
  for (const file of fs.readdirSync('supabase/migrations').filter(name => /^(202612235[0-8]|20261226600000)/.test(name)).sort()) await applyForwardMigration(db, file)
  await applyForwardMigration(db, '20270120679277_manual_mail_controlled_open.sql')
  await db.exec('alter role service_role with bypassrls; grant usage on schema extensions to service_role; grant usage on schema auth to authenticated; grant execute on all functions in schema extensions to service_role')
  // Journal and custody triggers need seed rows that are not part of the schema export.
  for (const table of ['customer_sites', 'metering_points', 'ediel_messages', 'outbound_requests', 'manual_inbound_messages', 'supplier_switch_requests', 'grid_owner_data_requests',
    'grid_owner_information_requests', 'customer_supply_periods']) await db.exec(`alter table public.${table} disable trigger user`)
  await db.exec('set session_replication_role = replica')
  const users = [handler, ordinary, foreignHandler]
  await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [users])
  await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [users])
  await db.query(`insert into public.companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [alfa, beta])
  await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values
    ($1,$2,'member','active',true,now()),($1,$3,'admin','active',true,now()),($4,$5,'member','active',true,now())`, [alfa, handler, ordinary, beta, foreignHandler])
  await db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select m.u,m.c,p.id,p.key,'allow','active',true from (values($1::uuid,$2::uuid),($3,$4)) m(u,c) join public.permissions p on p.key='${KEY}'`, [handler, alfa, foreignHandler, beta])
  await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name,personal_number,email,phone) values
    ($1,$2,'private','active','K-1','Skyddet Testperson','REDACTED_NUMBER','hemlig@example.test','0700000001'),
    ($3,$2,'private','active','K-2','Vanlig Granne','REDACTED_NUMBER','granne@example.test','0700000002'),
    ($4,$2,'private','active','K-3','Flaggad Kund','REDACTED_NUMBER','flagga@example.test','0700000003'),
    ($5,$6,'private','active','B-1','Annan Kund','REDACTED_NUMBER','annan@example.test',null)`, [person, alfa, neighbour, flagged, foreignPerson, beta])
  await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name,facility_id,protected_identity) values
    ($1,$2,$3,'A','735999260731000007',false),($4,$2,$5,'B','735999260731000014',false),($6,$2,$7,'C','735999260731000021',true)`,
  [site, alfa, person, openSite, neighbour, flaggedSite, flagged])
  await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) values($1,$2,$3,$4,'735999000000007001'),($5,$2,$6,$7,'735999000000007002'),($8,$2,$6,$7,'735999000000007003')`,
    [point, alfa, person, site, openPoint, neighbour, openSite, leftPoint])
  await db.query(`insert into public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date,end_date) values($1,$2,$3,'2025-01-01','2025-12-31')`, [alfa, person, leftPoint])
  await db.query(`insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name) values($1,$2,$3,$4,$5,'ALFA')`, [switchRequest, alfa, person, site, point])
  await db.query(`insert into public.grid_owner_data_requests(id,company_id,customer_id,request_scope) values($1,$2,$3,'meter_values')`, [dataRequest, alfa, person])
  await db.query(`insert into public.grid_owner_information_requests(id,company_id,customer_id) values($1,$2,$3)`, [infoRequest, alfa, person])
  const message = (reference: string, links: Record<string, string>, company = alfa) => db.query(`insert into public.ediel_messages(company_id,direction,message_family,message_code,external_reference,raw_payload${
    Object.keys(links).map(key => `,${key}`).join('')}) values($1,'inbound','PRODAT','Z04',$2,'NAD+UD+REDACTED_NUMBER+++Skyddet Testperson'${Object.keys(links).map((_, i) => `,$${i + 3}`).join('')})`, [company, reference, ...Object.values(links)])
  await message('M-customer', { customer_id: person })
  await message('M-site', { site_id: site })
  await message('M-point', { metering_point_id: point })
  await message('M-former-point', { metering_point_id: leftPoint })
  await message('M-switch', { switch_request_id: switchRequest })
  await message('M-data-request', { grid_owner_data_request_id: dataRequest })
  await message('M-info-request', { grid_owner_information_request_id: infoRequest })
  await message('M-flagged-site', { site_id: flaggedSite })
  await message('M-open', { customer_id: neighbour, metering_point_id: leftPoint })
  await message('M-open-point', { metering_point_id: openPoint })
  await message('M-unlinked', {})
  await message('M-beta', { customer_id: foreignPerson }, beta)
  await db.query(`insert into public.ediel_messages(company_id,direction,message_family,message_code,external_reference,customer_id,metering_point_id)
    select $1,'inbound','UTILTS','E66','stor-'||n,case when n%2=0 then $2::uuid end,case when n%2=1 then $3::uuid end from generate_series(1,${BIG}) n`, [alfa, neighbour, openPoint])
  // En begäran har alltid en kund (customer_id är NOT NULL i produktionen): appen skriver anläggningens,
  // mätpunktens och bytets kund, så M-site, M-point och M-source bär den skyddade kunden.
  await db.query(`insert into public.outbound_requests(company_id,request_type,channel_type,status,external_reference,customer_id,customer_site_id,metering_point_id,source_type,source_id) values
    ($1,'supplier_switch','email_manual','queued','M-customer',$2,null,null,null,null),($1,'supplier_switch','email_manual','queued','M-site',$2,$3,null,null,null),($1,'supplier_switch','email_manual','queued','M-point',$2,null,$4,null,null),
    ($1,'supplier_switch','email_manual','queued','M-source',$2,null,null,'supplier_switch_request',$5),($1,'supplier_switch','email_manual','queued','M-open',$6,null,null,null,null)`, [alfa, person, site, point, switchRequest, neighbour])
  await db.query(`insert into public.manual_inbound_messages(company_id,subject,customer_id,request_id) values($1,'M-customer',$2,null),($1,'M-request',null,$3),($1,'M-open',$4,null)`, [alfa, person, infoRequest, neighbour])
  await db.exec('set session_replication_role = origin; analyze public.ediel_messages')
  const { committedServiceFetch } = await import('./helpers/committedServiceBridge')
  vi.stubGlobal('fetch', committedServiceFetch(() => io.db))
  await registerProtectedIdentity({ companyId: alfa, actorUserId: handler }, { customerId: person, evidenceReference: 'UNDERLAG-1', evidenceDate: '2026-12-01' })
}, 240_000)
afterAll(async () => { vi.unstubAllGlobals(); await io.db?.close() })

const ALL = ['M-customer', 'M-data-request', 'M-flagged-site', 'M-former-point', 'M-info-request', 'M-open', 'M-open-point', 'M-point', 'M-site', 'M-switch', 'M-unlinked']
describe('radregler för meddelanden om en skyddad kund (R19)', () => {
  it('vanlig personal ser inga rader om kunden, inte heller när bara anläggning, mätpunkt eller begäran pekar dit', async () => {
    // M-unlinked saknar koppling och kan gälla kunden: dolt i det här bolaget tills det är avgjort (20261223580000).
    expect(await visible(ordinary, 'ediel_messages', 'external_reference')).toEqual(['M-open', 'M-open-point'])
    expect(await visible(ordinary, 'outbound_requests', 'external_reference')).toEqual(['M-open'])
    const denied = await selectAs(io.db, { role: 'authenticated', userId: ordinary }, 'select subject from public.manual_inbound_messages')
    expect(denied.error).not.toBeNull()
    expect(await visible(ordinary, 'gridex_manual_mail_review_v1', 'subject')).toEqual(['M-open'])
  }, 30_000)

  it('den behöriga ser bolagets rader, ett annat bolag ser bara sina egna', async () => {
    expect(await visible(handler, 'ediel_messages', 'external_reference')).toEqual(ALL)
    expect(await visible(handler, 'outbound_requests', 'external_reference')).toEqual(['M-customer', 'M-open', 'M-point', 'M-site', 'M-source'])
    expect(await visible(handler, 'gridex_manual_mail_review_v1', 'subject')).toEqual(['M-customer', 'M-open', 'M-request'])
    expect(await visible(foreignHandler, 'ediel_messages', 'external_reference')).toEqual(['M-beta'])
    expect(await visible(foreignHandler, 'outbound_requests', 'external_reference')).toEqual([])
  }, 30_000)

  it('tjänstekontots flöden läser allt, och funktionerna bakom reglerna kan inte anropas direkt', async () => {
    const all = await selectAs(io.db, { role: 'service_role' }, `select count(*)::int n from public.ediel_messages where external_reference like 'M-%'`)
    expect(all.data).toEqual([{ n: ALL.length + 1 }])
    for (const call of ['gridex_protected_customers.links_v1(true)', 'gridex_protected_customers.hidden_links_from_caller_v1(true)', 'public.gridex_protected_customer_links_v1()']) {
      expect((await selectAs(io.db, { role: 'authenticated', userId: ordinary }, `select ${call}`)).error?.code, call).toBe('42501')
    }
  }, 30_000)

  it('en lista med 20 000 rader läser den dolda mängden en gång per länkkolumn, aldrig per rad', async () => {
    const plan = (await selectAs(io.db, { role: 'authenticated', userId: ordinary }, `explain (analyze, format json) select id from public.ediel_messages`)).data as { 'QUERY PLAN': { Plan: Plan; 'Execution Time': number }[] }[]
    type Plan = { 'Node Type': string; 'Subplan Name'?: string; 'Actual Loops': number; Filter?: string; Plans?: Plan[] }
    const [{ Plan: top }] = plan[0]['QUERY PLAN']
    const nodes: Plan[] = []
    const walk = (node: Plan) => { nodes.push(node); node.Plans?.forEach(walk) }
    walk(top)
    const scan = nodes.find(node => node.Filter?.includes('SubPlan'))!
    expect(scan.Filter).toMatch(/hashed SubPlan/)
    expect(scan.Filter!.replace(/hashed SubPlan/g, '')).not.toContain('SubPlan') // no per-row subplan
    expect(nodes.filter(node => node['Subplan Name']).every(node => node['Actual Loops'] <= 1)).toBe(true)
  }, 30_000)

  it('sidan maskerar också en rad som bara pekar på kundens anläggning, men inte grannens rad om samma mätpunkt', async () => {
    const page = withProtectedCustomerMask(async () => (await supabaseService.from('ediel_messages').select('external_reference,raw_payload').eq('company_id', alfa)
      .in('external_reference', ['M-site', 'M-switch', 'M-open', 'M-open-point']).order('external_reference')).data)
    expect(await page()).toEqual([
      { external_reference: 'M-open', raw_payload: expect.stringContaining('Skyddet') }, { external_reference: 'M-open-point', raw_payload: expect.stringContaining('Skyddet') },
      { external_reference: 'M-site', raw_payload: 'Begränsade uppgifter' }, { external_reference: 'M-switch', raw_payload: 'Begränsade uppgifter' }])
    const opened = withProtectedCustomerMask(async () => {
      await protectedCustomerAccess({ companyId: alfa, actorUserId: handler, customerId: person, subject: 'case' })
      return (await supabaseService.from('ediel_messages').select('raw_payload').eq('external_reference', 'M-site')).data
    })
    expect(JSON.stringify(await opened())).toContain('Skyddet')
  }, 30_000)
})

it('varje öppning av brev eller handling för en skyddad kund journalförs med rätt skyddspost', async () => {
  await io.db.exec('begin')
  try {
    await io.db.exec(`set local session_replication_role = replica;
      insert into public.permissions(key,name,is_active) values ('documents.read','documents.read',true) on conflict do nothing;
      insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select '${handler}','${alfa}',id,key,'allow','active',true from public.permissions where key='documents.read';
      update public.manual_inbound_messages set attachments=jsonb_build_array(jsonb_build_object(
        'mimePart',1,'filename','brev.txt','sizeBytes',1,'contentBase64','Zg==','sha256',encode(sha256(decode('Zg==','base64')),'hex')));
      set local session_replication_role = origin; set local row_security = on`)
    const journal = () => rows<{ actor_user_id: string }>(`select a.actor_user_id from public.audit_logs a join public.customer_protected_identities p
      on p.id::text=a.entity_id and p.company_id=a.company_id
      where a.entity_type='customer_protected_identity' and a.action='protected_identity.document_viewed'
        and p.company_id=$1 and p.customer_id=$2 and a.metadata->>'rule'='R19'`, [alfa, person])
    for (const subject of ['M-customer', 'M-request']) {
      const [{ id }] = await rows<{ id: string }>('select id from public.manual_inbound_messages where subject=$1', [subject])
      for (const mimePart of [null, 1]) {
        const before = await journal()
        for (const user of [ordinary, foreignHandler, handler]) {
          await rows("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: 'authenticated', sub: user })])
          await io.db.exec('set local role authenticated')
          const [{ letter }] = await rows<{ letter: unknown }>('select public.gridex_read_manual_mail_v1($1,$2,$3) as letter', [id, alfa, mimePart])
          await io.db.exec('reset role')
          if (user === handler) expect(letter).toMatchObject(mimePart === null ? { subject } : { contentBase64: 'Zg==' })
          else expect(letter).toBeNull()
          const after = await journal()
          expect(after).toHaveLength(before.length + Number(user === handler))
          expect(after.every(row => row.actor_user_id === handler)).toBe(true)
        }
      }
    }
  } finally { await io.db.exec('rollback') }
}, 30_000)

it('en transportkopia eller en mejlbilaga prövas även när meddelandet bara pekar på kundens anläggning eller begäran', async () => {
  const id = async (table: string, column: string, name: string) => (await rows<{ id: string }>(`select id from public.${table} where ${column}=$1`, [name]))[0].id
  const files = [await id('ediel_messages', 'external_reference', 'M-site'), await id('manual_inbound_messages', 'subject', 'M-request'), await id('manual_inbound_messages', 'subject', 'M-customer')]
  for (const file of files) {
    expect([await customerFileAccess({ companyId: alfa, userId: ordinary }, file), await customerFileAccess({ companyId: alfa, userId: handler }, file),
      await customerFileAccess({ companyId: beta, userId: foreignHandler }, file)]).toEqual(['denied', 'allowed', 'none'])
  }
  expect(await customerFileAccess({ companyId: alfa, userId: ordinary }, await id('ediel_messages', 'external_reference', 'M-open'))).toBe('none')
}, 30_000)

describe('kundintag med en skyddad kunds uppgifter (R19)', () => {
  const intake = (user: string, more: Record<string, unknown>) => findIntakeDuplicateMatches({ companyId: alfa, actorUserId: user, customerType: 'private', ...more } as never)

  it('ett känt personnummer eller anläggnings-id stoppas neutralt och hamnar hos den behöriga', async () => {
    for (const known of [{ personalNumber: 'REDACTED_NUMBER' }, { facilityId: '735999260731000007' }]) {
      const error = await intake(ordinary, known).then(() => null, (reason: unknown) => reason)
      const state = mapUnknownErrorToIntakeState(error)
      expect(state).toMatchObject({ status: 'error', message: 'Kundintaget kan inte slutföras här. Lämna ärendet till en behörig handläggare.', fieldErrors: {}, createdCustomerId: null })
      expect(JSON.stringify(state)).not.toMatch(/finns|redan|matchar|skydd|K-1/i)
    }
    const [open] = await readProtectedIdentityCases({ companyId: alfa, actorUserId: handler })
    expect(open.history.filter(event => event.action === 'protected_identity.intake_denied').map(event => event.by)).toEqual([ordinary, ordinary])
  }, 30_000)

  it('namn, e-post och telefon röjer ingenting, den behöriga ser träffen och en vanlig dubblett visas som förut', async () => {
    expect(await intake(ordinary, { email: 'hemlig@example.test', phone: '0700000001' })).toEqual([])
    expect(await intake(handler, { personalNumber: 'REDACTED_NUMBER' })).toMatchObject([{ customerId: person, message: 'Personnummer matchar kund K-1 i detta bolag.' }])
    expect(await intake(ordinary, { personalNumber: 'REDACTED_NUMBER' })).toMatchObject([{ customerId: neighbour, message: 'Personnummer matchar kund K-2 i detta bolag.' }])
  }, 30_000)

  it('importens förhandsgranskning använder samma neutrala text och kallar inte raden dubblett', async () => {
    Object.assign(io, { user: ordinary, company: alfa })
    const data = new FormData()
    data.set('bulkPayload', ['customer_type;first_name;last_name;personal_number;email', 'private;Skyddet;Testperson;REDACTED_NUMBER;ny1@example.test',
      'private;Vanlig;Granne;REDACTED_NUMBER;ny2@example.test', 'private;Ny;Person;REDACTED_NUMBER;hemlig@example.test'].join('\n'))
    const { rows: preview, message } = await previewCustomerImportAction({ status: 'idle' } as never, data)
    expect(preview?.length, message ?? '').toBe(3)
    expect(preview![0]).toMatchObject({ status: 'requires_review', duplicateWarnings: [] })
    expect(preview![0].warnings).toContain(INTAKE_FOR_AUTHORISED_HANDLER)
    expect(preview![1]).toMatchObject({ status: 'duplicate_warning', duplicateWarnings: ['Möjlig dubblett hittades i kundregistret.'] })
    expect(preview![2].duplicateWarnings).toEqual([])
  }, 30_000)

  it('när skyddet upphör syns raderna igen, men inte för en anläggning som fortfarande är flaggad', async () => {
    const [open] = await readProtectedIdentityCases({ companyId: alfa, actorUserId: handler })
    await revokeProtectedIdentity({ companyId: alfa, actorUserId: handler }, open.id, 'Skyddet upphörde')
    expect(await visible(ordinary, 'ediel_messages', 'external_reference')).toEqual(ALL.filter(name => name !== 'M-flagged-site'))
    expect(await rows('select 1 from public.customer_protected_identities where revoked_at is null')).toEqual([])
  }, 30_000)
})
