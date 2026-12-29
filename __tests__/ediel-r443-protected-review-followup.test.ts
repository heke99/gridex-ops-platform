// r443: R19, G2-SKYDDAD-ID, PROV.A05, C01, C02, C03, C05, R09
// Säkerhetsgranskningen av 928f18d3c1. Riktiga inloggade klienter mot hela schemat med radregler (nativeRestStack):
// vanlig personal, den behöriga handläggaren, granskaren och ett annat bolag. Endast syntetiska data.
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { applyForwardMigration } from './helpers/forwardMigration'
import { applyProtectedCustomerRegister } from './helpers/protectedCustomerRegister'

const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))

const uid = (n: number) => `7a000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const alfa = uid(0xa), beta = uid(0xb), handler = uid(0xa1), ordinary = uid(0xa2), lawyer = uid(0xa3), foreign = uid(0xb1), reviewer = uid(0xe)
const person = uid(0xc1), neighbour = uid(0xc2), foreignPerson = uid(0xc3)
const site = uid(0xf1), openSite = uid(0xf2), foreignSite = uid(0xf3), point = uid(0xe1), openPoint = uid(0xe2), foreignPoint = uid(0xe3)
const contract = uid(0x51), openContract = uid(0x52), foreignContract = uid(0x53), mail = uid(0x61), document = uid(0x71)
const testMail = '7b000000-0000-4000-8000-000000000098'
const REPEATED = ['20261223530000', '20261223540000', '20261223550000', '20261223560000', '20261223570000', '20261223580000']
const file = (version: string) => fs.readFileSync(`supabase/migrations/${fs.readdirSync('supabase/migrations').find(name => name.startsWith(version))}`, 'utf8')
const PDF = '%PDF-1.7 Fullmakt Skyddet Testperson'
const attachment = { mimePart: 1, filename: 'fullmakt-skyddet-testperson.pdf', contentType: 'application/pdf', contentBase64: Buffer.from(PDF).toString('base64'),
  sizeBytes: Buffer.byteLength(PDF), sha256: createHash('sha256').update(PDF).digest('hex') }
const rows = async <T>(sql: string, args: unknown[] = []) => (await stack.db().query<T>(sql, args)).rows
const as = async (user: string, company = alfa) => { stack.signIn(user, company); return createSupabaseServerClient() }
async function resolve(node: unknown): Promise<ReactElement> {
  if (Array.isArray(node)) return await Promise.all(node.map(resolve)) as unknown as ReactElement
  if (!node || typeof node !== 'object' || !('props' in node)) return node as ReactElement
  const element = node as ReactElement<{ children?: unknown }>
  if (typeof element.type === 'function' && element.type.constructor.name === 'AsyncFunction') return resolve(await (element.type as (props: unknown) => Promise<unknown>)(element.props))
  const { cloneElement } = await import('react')
  return element.props.children === undefined ? element : cloneElement(element, undefined, ...[await resolve(element.props.children)].flat())
}

/** One row about the protected customer and one about a neighbour, per table named in the review. */
const GUARDED: [string, string, Record<string, string>][] = [
  ['ediel_messages', 'external_reference', { direction: 'inbound', message_family: 'PRODAT', message_code: 'Z04', raw_payload: 'NAD+UD+Skyddet' }],
  ['ediel_message_intents', 'message_reference', { message_family: 'PRODAT', message_code: 'Z03', business_process: 'x', sender_ediel_id: '1', receiver_ediel_id: '2', application_reference: 'a', interchange_reference: 'i' }],
  ['manual_inbound_messages', 'subject', {}],
  ['outbound_requests', 'external_reference', { request_type: 'supplier_switch', channel_type: 'email_manual', status: 'queued' }],
  ['grid_owner_data_requests', 'notes', { request_scope: 'meter_values' }],
  ['customer_events', 'event_type', {}],
  ['customer_invoice_lines', 'description', {}],
  ['customer_operation_tasks', 'title', { task_type: 'x' }],
  ['customer_legal_records', 'legal_basis', { kind: 'estate_case', occurred_on: '2026-12-01' }],
]

beforeAll(async () => {
  await stack.start(async db => {
    await applyProtectedCustomerRegister(db)
    // The new ones can be run again.
    for (const version of REPEATED) await db.exec(file(version))
    await applyForwardMigration(db, '20270120679163_manual_mail_controlled_open.sql')
    // Journal triggers that also run in replica mode need seed rows outside the schema export.
    for (const table of ['customer_sites', 'metering_points', 'customer_contracts', ...GUARDED.map(([name]) => name)]) await db.exec(`alter table public.${table} disable trigger user`)
    await db.exec(`alter role service_role with bypassrls; set session_replication_role = replica`)
    const users = [handler, ordinary, lawyer, foreign, reviewer]
    await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [users])
    await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [users])
    await db.query(`insert into public.companies(id,name,status,lifecycle_status,is_active) values($1,'Bolag Alfa','active','active',true),($2,'Bolag Beta','active','active',true)`, [alfa, beta])
    await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) select c,u,'member','active',true,now()
      from (values($1::uuid,$2::uuid),($1,$3),($1,$4),($5,$6)) m(c,u)`, [alfa, handler, ordinary, lawyer, beta, foreign])
    await db.query(`insert into public.admin_users(user_id,role,is_active) values($1,'platform_admin',true)`, [reviewer])
    await db.exec(`insert into public.permissions(key,name,is_active) select k,k,true from unnest(array['documents.read','poa.read','metering.write','customers.read','contracts.write']) k on conflict do nothing`)
    const grant = async (user: string, company: string, keys: string[]) => {
      const role = uid(0x900 + parseInt(user.slice(-2), 16)), key = `syntetisk_${user.slice(-2)}`
      await db.query(`insert into public.roles(id,key,name,scope) values($1,$2,$2,'company')`, [role, key])
      await db.query(`insert into public.role_permissions(role_id,role_key,permission_id,permission_key) select $1,$2,p.id,p.key from public.permissions p where p.key=any($3)`, [role, key, keys])
      await db.query(`insert into public.user_roles(user_id,company_id,role,role_id) values($1,$2,$3,$4)`, [user, company, key, role])
    }
    const daily = ['documents.read', 'poa.read', 'metering.write', 'customers.read']
    await grant(ordinary, alfa, daily)
    await grant(handler, alfa, [...daily, 'contracts.write', 'customers.protected_identity.manage'])
    await grant(lawyer, alfa, [...daily, 'contracts.write'])
    await grant(foreign, beta, [...daily, 'contracts.write', 'customers.protected_identity.manage'])
    await db.query(`insert into public.customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','K-1','Skyddet Testperson'),
      ($3,$2,'private','active','K-2','Vanlig Granne'),($4,$5,'private','active','K-1','Annan Kund')`, [person, alfa, neighbour, foreignPerson, beta])
    // Varje mätpunkt har anläggning och mätpunkts-id, varje fakturarad en faktura (NOT NULL i produktionen).
    await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name) values($1,$2,$3,'A'),($4,$2,$5,'B'),($6,$7,$8,'C')`,
      [site, alfa, person, openSite, neighbour, foreignSite, beta, foreignPerson])
    await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) values($1,$2,$3,$9,'735999000000007101'),
      ($4,$2,$5,$10,'735999000000007102'),($6,$7,$8,$11,'735999000000007103')`, [point, alfa, person, openPoint, neighbour, foreignPoint, beta, foreignPerson, site, openSite, foreignSite])
    const invoiceOf: Record<string, string> = { [person]: uid(0x81), [neighbour]: uid(0x82) }
    await db.query(`insert into public.customer_invoices(id,company_id,customer_id,invoice_reference,partner_invoice_reference) values($1,$2,$3,'F-1','F-1'),($4,$2,$5,'F-2','F-2')`,
      [invoiceOf[person], alfa, person, invoiceOf[neighbour], neighbour])
    await db.query(`insert into public.customer_contracts(id,company_id,customer_id) values($1,$2,$3),($4,$2,$5),($6,$7,$8)`, [contract, alfa, person, openContract, neighbour, foreignContract, beta, foreignPerson])
    for (const [table, label, more] of GUARDED) for (const [name, customer] of [['customer.skyddad', person], ['customer.granne', neighbour]]) {
      const values: Record<string, string> = { ...more, company_id: alfa, customer_id: customer, [label]: name }
      if (table === 'ediel_message_intents') values.idempotency_key = name
      if (table === 'customer_invoice_lines') values.invoice_id = invoiceOf[customer]
      const keys = Object.keys(values)
      await db.query(`insert into public.${table}(${keys.join(',')}) values(${keys.map((_, i) => `$${i + 1}`).join(',')})`, keys.map(key => values[key]))
    }
    await db.query(`insert into public.ediel_messages(company_id,site_id,external_reference,direction,message_family,message_code) values($1,$2,'skyddad.bara-anläggning','inbound','PRODAT','Z04')`, [alfa, site])
    // En begäran har alltid en kund (NOT NULL i produktionen); appen skriver anläggningens kund.
    await db.query(`insert into public.grid_owner_data_requests(company_id,customer_id,site_id,notes,request_scope) values($1,$3,$2,'skyddad.bara-anläggning','meter_values')`, [alfa, site, person])
    await db.query(`insert into public.customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by) values($1,$2,'U-1','2026-12-01',$3)`, [alfa, person, handler])
    await db.query(`insert into public.manual_inbound_messages(id,company_id,mailbox,from_email,subject,provider_message_id,resolution_status,processing_state,attachments)
      values($1,null,'gemensam','avsandare@example.invalid','Fullmakt','m1','ambiguous','needs_review',$2)`, [mail, JSON.stringify([attachment])])
    await db.query(`insert into public.inbound_email_messages(id,company_id,environment,subject,from_address,received_at) values
      ($1,$2,'production','Om Skyddet Testperson','anhorig@example.invalid','2026-12-20T08:00:00Z'),
      ($3,$2,'test','Om Skyddet Testperson','anhorig@example.invalid','2026-12-21T08:00:00Z')`, [uid(0x62), alfa, testMail])
    await db.query(`insert into public.ediel_rule_reviews(company_id,environment,rule_id,subject_type,subject_key,status,input_refs,outcome,rule_edition,review_hash)
      values($1,'production','M08','metering_error','x','action_required','{}','{}','EMH 26B',$2)`, [alfa, 'a'.repeat(64)])
    await db.query(`insert into public.customer_authorization_documents(id,company_id,customer_id,document_type,status,title,file_path)
      values($1,$2,$3,'power_of_attorney','active','x',$4)`, [document, alfa, neighbour, `companies/${alfa}/customers/${neighbour}/authorizations/${document}.json`])
    await db.query(`insert into public.ediel_producer_mandates(company_id,environment,producer_customer_id,metering_point_id,operations,scope_description,document_reference,document_id,valid_from,recorded_by)
      values($1,'production',$2,$3,'{start}','Uppdrag','DOK-7',$4,'2027-01-01',$5)`, [alfa, neighbour, openPoint, document, handler])
    await db.exec('set session_replication_role = origin')
  })
}, 600_000)
afterAll(async () => { await stack.stop() })

describe('egen session och en skyddad kund (granskningens punkt 1)', { timeout: 30_000 }, () => {
  it.each(GUARDED)('%s: vanlig personal ser bara grannens rad, den behöriga och tjänstekontot ser båda, ett annat bolag inget', async (table, label) => {
    const sessionSource = table === 'manual_inbound_messages' ? 'gridex_manual_mail_review_v1' : table
    const read = async (client: { from: (table: string) => unknown }, source = sessionSource) => {
      const { data, error } = await (client.from(source) as ReturnType<typeof supabaseService.from>).select(label).in(label, ['customer.skyddad', 'customer.granne']).order(label)
      expect(error).toBeNull()
      return (data as unknown as Record<string, string>[]).map(row => row[label])
    }
    expect(await read(await as(ordinary))).toEqual(['customer.granne'])
    expect(await read(await as(handler))).toEqual(['customer.granne', 'customer.skyddad'])
    expect(await read(await as(foreign, beta))).toEqual([])
    expect(await read(supabaseService, table)).toEqual(['customer.granne', 'customer.skyddad'])
  })

  it('även den behöriga handläggaren måste gå via granskningsvyn för ämnesraden', async () => {
    const { data, error } = await (await as(handler)).from('manual_inbound_messages').select('subject')
    expect(data).toBeNull()
    expect(error?.code).toBe('42501')
  })

  it('en rad som bara pekar på kundens anläggning är också stängd', async () => {
    for (const [table, label] of [['ediel_messages', 'external_reference'], ['grid_owner_data_requests', 'notes']] as const) {
      const find = async (user: string) => ((await ((await as(user)).from(table) as ReturnType<typeof supabaseService.from>).select(label).eq(label, 'skyddad.bara-anläggning')).data ?? []).length
      expect([table, await find(ordinary), await find(handler)]).toEqual([table, 0, 1])
    }
  })

  it('varje tabell med kund och innehåll som en session kan läsa har regeln i databasen', async () => {
    const open = await rows<{ t: string }>(`select c.relname t from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p')
      and has_any_column_privilege('authenticated',c.oid,'select')
      and exists(select from pg_attribute a where a.attrelid=c.oid and a.attname='customer_id' and a.atttypid='uuid'::regtype and not a.attisdropped)
      and exists(select from pg_attribute a where a.attrelid=c.oid and a.atttypid in ('text'::regtype,'jsonb'::regtype) and not a.attisdropped
        and a.attname ~ '(^|_)(payload|snapshot|title|description|notes?|body|text|message|subject|comments?|email|phone|street|city|address|recipient|signer|details)(_|$)'
        and a.attname !~ '(_id|_status|_hash|_sha256|_type|_code|_key|_source|_version|_method|_by|_at)$')
      and not exists(select from pg_policy p where p.polrelid=c.oid and p.polname='protected_customer_select_guard' and not p.polpermissive) order by 1`)
    expect(open).toEqual([])
  })
})

describe('prövningssidan (punkt 2)', { timeout: 30_000 }, () => {
  it('visar mottagna mejl med bara tid och referens', async () => {
    // Schemat har ingen tillåtande läsregel för mejltabellen: en egen session får inga rader alls.
    expect((await (await as(ordinary)).from('inbound_email_messages').select('id,subject,from_address')).data).toEqual([])
    // Även om en sådan regel läggs till visar sidan bara tid och referens.
    await stack.db().exec('create policy syntetisk_lasregel on public.inbound_email_messages for select to authenticated using (true)')
    const { default: Page } = await import('@/app/admin/ediel/rule-reviews/page')
    const html = renderToStaticMarkup(await resolve(await Page({ searchParams: Promise.resolve({}) })))
    expect(html).toContain(`referens ${uid(0x62).slice(0, 8)}`)
    expect(html).toContain(uid(0x62))
    expect(html).not.toContain(testMail)
    expect(html).not.toContain(`referens ${testMail.slice(0, 8)}`)
    for (const secret of ['Skyddet', 'anhorig@example.invalid']) expect(html).not.toContain(secret)
    await stack.db().exec('drop policy syntetisk_lasregel on public.inbound_email_messages')
  })
})

describe('tilldelad mejlbilaga med okänd kund (punkt 3)', { timeout: 30_000 }, () => {
  const download = async (user: string, id: string) => {
    stack.signIn(user, alfa)
    const { GET } = await import('@/app/api/admin/assigned-mail-documents/[decisionId]/route')
    return GET(new Request('https://ops.example.test/d'), { params: Promise.resolve({ decisionId: id }) })
  }
  const list = async (user: string) => {
    stack.signIn(user, alfa)
    const { default: Page } = await import('@/app/admin/powers-of-attorney/page')
    return renderToStaticMarkup(await resolve(await Page({ searchParams: Promise.resolve({}) })))
  }
  const link = async (user: string, id: string, number: string) => {
    stack.signIn(user, alfa)
    const { linkMailAttachmentCustomerAction } = await import('@/app/admin/powers-of-attorney/actions')
    const form = new FormData(); form.set('decision_id', id); form.set('customer_number', number)
    return linkMailAttachmentCustomerAction(null, form)
  }
  let decision = ''
  it('är stängd för alla utom den behöriga och granskaren, även filnamnet', async () => {
    decision = (await rows<{ r: { decisionId: string } }>(`select public.gridex_decide_manual_mail_attachment_v1($1,$2,1,$3,'assigned',$4,'Organisationsnumret',null) r`, [reviewer, mail, attachment.sha256, alfa]))[0].r.decisionId
    const page = await list(ordinary)
    expect(page).toContain('Handling för behörig handläggare')
    for (const secret of [attachment.filename, `assigned-mail-documents/${decision}`]) expect(page).not.toContain(secret)
    expect((await download(ordinary, decision)).status).toBe(403)
    expect(await list(handler)).toContain(attachment.filename)
    expect(await (await download(handler, decision)).text()).toBe(PDF)
    const may = (user: string) => rows<{ r: boolean }>('select gridex_protected_customers.may_read_mail_part_v1($1,$2,null,$3) r', [user, alfa, reviewer]).then(found => found[0].r)
    expect([await may(reviewer), await may(ordinary)]).toEqual([true, false])
  })

  it('bara den behöriga eller granskaren kopplar kunden, och bara till en kund i bolaget', async () => {
    expect(await link(ordinary, decision, 'K-2')).toEqual({ ok: false, message: 'Bara granskaren som tilldelade bilagan eller en behörig handläggare kan koppla kunden.' })
    expect(await link(handler, decision, 'K-9')).toEqual({ ok: false, message: 'Ingen kund i bolaget har det kundnumret.' })
    expect(await link(handler, decision, 'K-1')).toEqual({ ok: true, message: 'Kunden är kopplad till bilagan.' })
    // Kopplad till en skyddad kund: fortfarande stängd, och försöket finns i kundens logg.
    expect((await download(ordinary, decision)).status).toBe(403)
    expect(await rows(`select actor_user_id from public.audit_logs where action='protected_identity.document_denied'`)).toEqual([{ actor_user_id: ordinary }])
    expect((await download(handler, decision)).status).toBe(200)
    // Granskaren rättar kopplingen till en vanlig kund: då gäller den vanliga regeln.
    await stack.db().query('select public.gridex_link_mail_attachment_customer_v1($1,$2,$3)', [reviewer, decision, 'K-2'])
    expect(await list(ordinary)).toContain(attachment.filename)
    expect(await (await download(ordinary, decision)).text()).toBe(PDF)
    expect(JSON.stringify(await rows(`select * from public.audit_logs where action='mail_attachment_decision.customer_linked'`))).not.toMatch(/K-1|K-2|7a000000-0000-4000-8000-000000000193/)
  })
})

describe('avbrottsprövningar och betalningsuppmaningar (punkt 4 och 5)', { timeout: 30_000 }, () => {
  const review = (customerId: string, contractId: string, meteringPointId: string, company = alfa) => rows<{ id: string }>('select public.gridex_record_customer_disconnection_review_v1($1,$2,$3) id', [company, JSON.stringify({
    customerId, contractId, meteringPointId, matter: 'Ärende', municipalityCode: '0180', actionOn: '2027-01-20', assessedOn: '2027-01-10', source: 'Underlag', applicableLawReviewed: true, complaint: 'none', resolution: 'none' }), lawyer])

  it('avtal och mätpunkt måste höra till samma bolag och kund', async () => {
    await expect(review(neighbour, foreignContract, openPoint)).rejects.toThrow('disconnection_review_contract_not_in_scope')
    await expect(review(neighbour, contract, openPoint)).rejects.toThrow('disconnection_review_contract_not_in_scope')
    await expect(review(neighbour, openContract, foreignPoint)).rejects.toThrow('disconnection_review_point_not_in_scope')
    await expect(review(neighbour, openContract, point)).rejects.toThrow('disconnection_review_point_not_in_scope')
    const demand = { customerId: neighbour, contractId: openContract, meteringPointId: foreignPoint, demandReference: 'U-1', noticeRecordId: uid(0x99), dispatchedOn: '2027-01-10', dispatchReference: 'REK-1',
      includesDisconnectionInformation: true, includesAlternativesInformation: true }
    const record = (values: object) => rows('select public.gridex_record_customer_payment_demand_v1($1,$2,$3)', [alfa, JSON.stringify(values), lawyer])
    await expect(record(demand)).rejects.toThrow('payment_demand_point_not_in_scope')
    await expect(record({ ...demand, contractId: foreignContract, meteringPointId: openPoint })).rejects.toThrow('payment_demand_contract_not_in_scope')
    expect(await rows('select 1 from public.customer_disconnection_reviews')).toEqual([])
    expect(await review(neighbour, openContract, openPoint)).toHaveLength(1)
    expect(await review(person, contract, point)).toHaveLength(1)
  })

  it('läses bara av den med avbrottssidans behörigheter, och en skyddad kunds rad bara av den behöriga', async () => {
    await stack.db().exec('set session_replication_role = replica')
    await stack.db().query(`insert into public.customer_payment_demands(company_id,customer_id,contract_id,metering_point_id,demand_reference,notice_record_id,dispatched_on,dispatch_reference,includes_disconnection_information,includes_alternatives_information,recorded_by)
      select $1,c,$2,$3,'U-1',$4,'2027-01-10','REK-1',true,true,$5 from unnest($6::uuid[]) c`, [alfa, contract, point, uid(0x99), lawyer, [person, neighbour]])
    await stack.db().exec('set session_replication_role = origin')
    for (const table of ['customer_disconnection_reviews', 'customer_payment_demands']) {
      const seen = async (user: string, company = alfa) => {
        const { data, error } = await ((await as(user, company)).from(table as never) as ReturnType<typeof supabaseService.from>).select('customer_id').order('customer_id')
        expect(error).toBeNull()
        return (data as unknown as { customer_id: string }[]).map(row => row.customer_id)
      }
      expect([table, await seen(ordinary), await seen(lawyer), await seen(handler), await seen(foreign, beta)]).toEqual([table, [], [neighbour], [person, neighbour], []])
      const { data } = await (supabaseService.from(table as never) as ReturnType<typeof supabaseService.from>).select('customer_id')
      expect(data).toHaveLength(2)
    }
  })
})

describe('producentmandat och gallring av dokument (punkt 6)', { timeout: 30_000 }, () => {
  it('dokumentet kan raderas; mandatet behåller sin referens', async () => {
    await stack.db().exec('alter table public.customer_authorization_documents disable trigger user')
    await stack.db().query('delete from public.customer_authorization_documents where id=$1', [document])
    expect(await rows('select document_id,document_reference from public.ediel_producer_mandates')).toEqual([{ document_id: null, document_reference: 'DOK-7' }])
  })

  it('den befintliga raderingen av en testkund går igenom även när mandatet pekar på fullmakten', async () => {
    const db = stack.db(), customer = uid(0xc9), testPoint = uid(0xe9), testDocument = uid(0x79)
    await db.exec('set session_replication_role = replica')
    await db.query(`insert into public.customers(id,company_id,customer_type,status,source,is_test_data) values($1,$2,'business','active','test',true)`, [customer, alfa])
    const testSite = uid(0xf9)
    await db.query(`insert into public.customer_sites(id,company_id,customer_id,site_name) values($1,$2,$3,'T')`, [testSite, alfa, customer])
    await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) values($1,$2,$3,$4,'735999000000007109')`, [testPoint, alfa, customer, testSite])
    await db.query(`insert into public.customer_authorization_documents(id,company_id,customer_id,document_type,status,title,file_path)
      values($1,$2,$3,'power_of_attorney','active','x',$4)`, [testDocument, alfa, customer, `companies/${alfa}/customers/${customer}/authorizations/${testDocument}.json`])
    await db.query(`insert into public.ediel_producer_mandates(company_id,environment,producer_customer_id,metering_point_id,operations,scope_description,document_reference,document_id,valid_from,recorded_by)
      values($1,'test',$2,$3,'{start}','Uppdrag','DOK-9',$4,'2027-01-01',$5)`, [alfa, customer, testPoint, testDocument, handler])
    await db.exec('set session_replication_role = origin')
    const { data, error } = await supabaseService.rpc('gridex_delete_test_customer_v1', { p_company_id: alfa, p_customer_id: customer, p_actor_user_id: handler })
    expect(error).toBeNull()
    expect(data).toMatchObject({ deleted: true, metering_points: 1 })
    expect(await rows(`select 1 from public.ediel_producer_mandates where document_reference='DOK-9'`)).toEqual([])
  })
})
