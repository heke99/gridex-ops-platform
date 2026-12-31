// r443: R19, G2-SKYDDAD-ID
// Ägarbeslut 2026-12-22: faktureringspartnern får alla uppgifter om en skyddad kund. Fakturafilen skapas och
// lämnas över, men bara den med customers.protected_identity.manage öppnar den, och varje överlämning loggas utan värden.
// Verkligt: createInvoiceFile, nedladdningen, partnerexporten och databasens egna kommandon i PGlite
// (supabase/schema.sql plus radens migrationer).
// Utbytt gräns: inloggningen, bolagets driftspärr och källdokumentens gallringskontroll.
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { selectAs } from './helpers/twoTenantNativeSql'

const io = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.example.test'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-key'
  return { db: null as unknown as PGlite, user: '', company: '' }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: io.company }) }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ userId: io.user, permissions: ['billing_underlay.export'], isPlatformAdmin: false }) }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: async () => undefined }))
vi.mock('@/lib/ediel/retention/financeCopyRetention', () => ({ requireInvoiceSourceCopiesAvailable: async () => undefined }))
vi.mock('@/lib/billing/invoiceDueDateRecord', async () => (await import('./helpers/invoiceDueDateRecordStub')).noDueDayDeviation())

import { GET as downloadFile } from '@/app/admin/billing/invoice-files/[id]/route'
import { createInvoiceFile } from '@/lib/billing/invoiceFileExport'
import { createPartnerExport } from '@/lib/cis/db-data'
import { registerProtectedIdentity, readProtectedIdentityCases } from '@/lib/customers/protectedIdentity'
import { applyForwardMigration } from './helpers/forwardMigration'

const KEY = 'customers.protected_identity.manage'
const uid = (n: number) => `7b000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const alfa = uid(0xa), beta = uid(0xb), handler = uid(0xa1), ordinary = uid(0xa2), foreign = uid(0xb1)
const person = uid(0xc1), neighbour = uid(0xc2)
const run = uid(0x11), sites = [uid(0x21), uid(0x22)], points = [uid(0x31), uid(0x32)], items = [uid(0x41), uid(0x42)]
const hash = 'c'.repeat(64), calculation = 'a'.repeat(64), approvedAt = '2026-11-02T10:00:00.000Z'
const DETAILS = ['Skyddet Testperson', 'Hemliga gatan 1', '11122', 'Teststad']

const rows = async <T>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
async function insert(table: string, values: Record<string, unknown>) {
  const keys = Object.keys(values)
  await io.db.query(`insert into public.${table}(${keys.join(',')}) values(${keys.map((_, i) => `$${i + 1}`).join(',')})`,
    keys.map(key => values[key] !== null && typeof values[key] === 'object' ? JSON.stringify(values[key]) : values[key]))
}
const download = (user: string, id: string, company = alfa) => {
  Object.assign(io, { user, company })
  return downloadFile(new NextRequest(`https://ops.example.test/admin/billing/invoice-files/${id}?format=json`), { params: Promise.resolve({ id }) })
}
const handovers = () => rows<{ actor_user_id: string; metadata: Record<string, string> }>(
  `select actor_user_id,metadata from public.audit_logs where action='protected_identity.sent_to_billing_partner' order by created_at`)

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const db = io.db
  for (const file of fs.readdirSync('supabase/migrations').filter(name => /^(202612235[0-4]|20261226600000)/.test(name)).sort()) await applyForwardMigration(db, file)
  // The two that are not yet applied anywhere can be run again.
  for (const file of ['20261223530000_protected_customer_message_guards.sql', '20261223540000_protected_customer_billing_partner.sql']) await db.exec(fs.readFileSync(`supabase/migrations/${file}`, 'utf8'))
  await applyForwardMigration(db, '20270120680511_contract_notice_days')
  await db.exec('alter role service_role with bypassrls; grant usage on schema extensions to service_role; grant execute on all functions in schema extensions to service_role')
  // Finance journals, retention and source locks need seed rows outside the schema export. The hold guard and the transfer log stay on.
  for (const table of ['customer_contracts', 'pricing_runs', 'invoice_export_runs', 'customer_sites', 'metering_points', 'invoice_export_items', 'customer_invoices', 'invoice_export_files', 'invoice_export_file_transfers', 'partner_exports', 'billing_underlays']) {
    await db.exec(`alter table public.${table} disable trigger user`)
  }
  await db.exec('set session_replication_role = replica')
  const users = [handler, ordinary, foreign]
  await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [users])
  await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [users])
  await insert('companies', { id: alfa, name: 'ALFA', status: 'active', invoice_export_target_system: 'file_export', billing_provider_environment: 'test', invoice_export_enabled: true })
  await insert('companies', { id: beta, name: 'BETA', status: 'active' })
  await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values
    ($1,$2,'member','active',true,now()),($1,$3,'admin','active',true,now()),($4,$5,'admin','active',true,now())`, [alfa, handler, ordinary, beta, foreign])
  await db.exec(`insert into public.permissions(key,name) values('billing_underlay.export','e') on conflict do nothing`)
  await db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select m.u,m.c,p.id,p.key,'allow','active',true from (values($1::uuid,$2::uuid,true),($3,$2,false),($4,$5,true)) m(u,c,h)
    join public.permissions p on p.key='billing_underlay.export' or (p.key='${KEY}' and m.h)`, [handler, alfa, ordinary, foreign, beta])
  await insert('invoice_export_runs', { id: run, company_id: alfa, billing_month: '2026-11', provider: 'file_export', environment: 'test' })
  for (const [index, customer] of [person, neighbour].entries()) {
    const own = customer === person, name = own ? DETAILS[0] : 'Vanlig Granne', street = own ? DETAILS[1] : 'Öppna vägen 2'
    const approval = { status: 'approved', approved_by: handler, approved_at: approvedAt, review_hash: hash, calculation_snapshot_sha256: calculation }
    const [contract, underlay, pricing, invoice] = [uid(0x50 + index), uid(0x60 + index), uid(0x70 + index), uid(0x80 + index)]
    await insert('customers', { id: customer, company_id: alfa, customer_type: 'private', status: 'active', customer_number: `K-${index + 1}`, full_name: name,
      personal_number: own ? '199001011239' : '198001011230', email: own ? 'hemlig@example.test' : 'granne@example.test', billing_street: street, billing_postal_code: DETAILS[2], billing_city: DETAILS[3] })
    await insert('customer_sites', { id: sites[index], company_id: alfa, customer_id: customer, site_name: street, street, postal_code: DETAILS[2], city: DETAILS[3] })
    await insert('metering_points', { id: points[index], company_id: alfa, customer_id: customer, site_id: sites[index], customer_site_id: sites[index], metering_point_id: `73599900000000881${index}` })
    await insert('customer_contracts', { id: contract, company_id: alfa, customer_id: customer, contract_name: 'Avtal',
      invoice_recipient: name, billing_street: street, billing_postal_code: DETAILS[2], billing_city: DETAILS[3], billing_country: 'SE' })
    await insert('billing_underlays', { id: underlay, company_id: alfa, customer_id: customer, customer_contract_id: contract, customer_site_id: sites[index], site_id: sites[index],
      metering_point_id: points[index], status: 'validated', readiness_status: 'ready', missing_values_count: 0, total_kwh: 10, price_area: 'SE3', underlay_year: 2026, underlay_month: 11 })
    await insert('pricing_runs', { id: pricing, company_id: alfa, customer_id: customer, billing_underlay_id: underlay, status: 'locked', locked_at: '2026-11-01T00:00:00Z', total_ex_vat: 100, vat_amount: 25, total_inc_vat: 125 })
    await insert('invoice_export_items', { id: items[index], company_id: alfa, export_run_id: run, customer_id: customer, customer_contract_id: contract, billing_underlay_id: underlay, pricing_run_id: pricing,
      status: 'pending', provider: 'file_export', environment: 'test', metadata: { approval }, total_kwh: 10, amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125 })
    // The frozen invoice address of the approved draft.
    await insert('billing_export_run_items', { id: items[index], company_id: alfa, billing_export_run_id: uid(0x12), customer_id: customer, invoice_recipient: name,
      invoice_address_snapshot: { recipient: name, email: null, street, postal_code: DETAILS[2], city: DETAILS[3], country: 'SE' } })
    await insert('customer_invoices', { id: invoice, company_id: alfa, customer_id: customer, invoice_export_item_id: items[index], invoice_reference: `REF-${index + 1}`,
      partner_invoice_reference: `pending:${items[index]}`, price_area_code: 'SE3',
      calculation_snapshot: {}, calculation_snapshot_sha256: calculation, total_kwh: 10, amount_inc_vat: 125, status: 'draft', metadata: { approval } })
  }
  await db.exec(`alter table public.customer_sites enable trigger customer_sites_protected_identity_flag;
    alter table public.invoice_export_items enable trigger zzz_gdpr_invoice_export_restriction_guard;
    alter table public.invoice_export_file_transfers enable trigger protected_customer_partner_handover;
    alter table public.partner_exports enable trigger zzz_gdpr_processing_restriction_guard;
    alter table public.partner_exports enable trigger protected_customer_partner_guard;
    alter table public.partner_exports enable trigger protected_customer_partner_handover;`)
  await db.exec('set session_replication_role = origin')
  const { committedServiceFetch } = await import('./helpers/committedServiceBridge')
  const bridge = committedServiceFetch(() => io.db)
  // The bridge only acknowledges inserts; the partner export is stored for real.
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== 'POST' || !/\/partner_exports(\?|$)/.test(String(input))) return bridge(input, init)
    try {
      await io.db.query(`insert into public.partner_exports(company_id,customer_id,site_id,export_kind,target_system,status,payload,created_by,updated_by,adapter_key,payload_version)
        select r.company_id,r.customer_id,r.site_id,r.export_kind,r.target_system,r.status,r.payload,r.created_by,r.updated_by,r.adapter_key,r.payload_version from jsonb_populate_record(null::public.partner_exports,$1) r`, [String(init.body)])
    } catch (error) { return Response.json({ code: (error as { code?: string }).code, message: (error as Error).message }, { status: 400 }) }
    return Response.json((await io.db.query('select * from public.partner_exports order by created_at desc limit 1')).rows[0], { status: 201 })
  })
  await registerProtectedIdentity({ companyId: alfa, actorUserId: handler }, { customerId: person, evidenceReference: 'UNDERLAG-1', evidenceDate: '2026-12-01' })
}, 240_000)
afterAll(async () => { vi.unstubAllGlobals(); await io.db?.close() })
beforeEach(() => Object.assign(io, { user: ordinary, company: alfa }))

describe('fakturering av en skyddad kund (R19, ägarbeslut 2026-12-22)', () => {
  let fileId = ''
  it('fakturafilen skapas av ekonomipersonalen med kunden i, utan spärr', async () => {
    const receipt = await createInvoiceFile({ companyId: alfa, billingMonth: '2026-11', actorUserId: ordinary, exportIntentId: uid(0x99),
      exportIntentScope: { provider: 'file_export', environment: 'test', selection: items.map(itemId => ({ itemId, approvedBy: handler, approvedAt, reviewHash: hash })) },
      now: new Date('2026-11-03T12:00:00.000Z') })
    expect(receipt).toMatchObject({ rowCount: 2, replayed: false })
    expect(receipt).not.toHaveProperty('heldForReview')
    expect(await rows('select 1 from public.invoice_export_restriction_holds')).toEqual([])
    fileId = receipt.fileId
  }, 60_000)

  it('en vanlig användare kan inte öppna eller lämna över filen, och försöket loggas', async () => {
    const response = await download(ordinary, fileId)
    expect([response.status, await response.text()]).toEqual([403, 'Filen kan bara öppnas och lämnas över av en behörig handläggare.'])
    expect(await rows('select 1 from public.invoice_export_file_transfers')).toEqual([])
    expect(await handovers()).toEqual([])
    expect(await rows(`select actor_user_id from public.audit_logs where action='protected_identity.invoice_denied'`)).toEqual([{ actor_user_id: ordinary }])
    expect((await download(foreign, fileId, beta)).status).toBe(404)
  }, 30_000)

  it('den behöriga lämnar över filen med alla uppgifter, och loggen saknar värden', async () => {
    const response = await download(handler, fileId)
    expect(response.status).toBe(200)
    const body = await response.text()
    for (const detail of [...DETAILS, 'Vanlig Granne']) expect(body).toContain(detail)
    expect(body).not.toMatch(/skyddad|protected|Begränsade uppgifter/i) // the format has no such field
    expect(await handovers()).toEqual([{ actor_user_id: handler, metadata: expect.objectContaining({ rule: 'R19', channel: 'invoice_file', reference: fileId }) }])
    const audit = JSON.stringify(await rows(`select * from public.audit_logs where entity_type='customer_protected_identity'`))
    for (const secret of [...DETAILS.filter(detail => detail !== 'Teststad'), '199001011239', 'hemlig@example.test', person, 'K-1']) expect(audit).not.toContain(secret)
    const [open] = await readProtectedIdentityCases({ companyId: alfa, actorUserId: handler })
    expect(open.history.map(event => event.action)).toContain('protected_identity.sent_to_billing_partner')
  }, 30_000)

  it('partnerexporten till faktureringspartnern bär alla uppgifter, en annan partner får inget', async () => {
    const base = { actorUserId: ordinary, customerId: person, siteId: sites[0], exportKind: 'customer_snapshot' as const }
    const other = createPartnerExport({ ...base, targetSystem: 'annat_system' })
    await expect(other).rejects.toThrow('Exporten kan bara lämnas till faktureringspartnern.')
    await expect(io.db.query(`insert into public.partner_exports(company_id,customer_id,export_kind,target_system,status,adapter_key,payload_version) values($1,$2,'customer_snapshot','annat_system','queued','gridex_billing_partner_v1','partner_export_v4c')`, [alfa, person])).rejects.toThrow('customer_processing_restricted')
    expect(await rows('select 1 from public.partner_exports')).toEqual([])
    const sent = await createPartnerExport({ ...base, targetSystem: 'billing_partner' })
    const [stored] = await rows<{ payload: unknown }>('select payload from public.partner_exports where id=$1', [sent.id])
    expect(stored.payload).toMatchObject({ customer: { full_name: DETAILS[0], personal_number: '199001011239', email: 'hemlig@example.test' }, site: { street: DETAILS[1] } })
    expect(stored.payload).not.toHaveProperty('customer.restricted')
    expect((await handovers()).at(-1)).toMatchObject({ actor_user_id: ordinary, metadata: { channel: 'partner_export_queued', reference: sent.id } })
    // The stored row is hidden from the person who queued it.
    expect((await selectAs(io.db, { role: 'authenticated', userId: ordinary }, 'select id from public.partner_exports')).data).toEqual([])
  }, 30_000)

  it('den direkta kopplingen till partnern loggas när fakturan skickas', async () => {
    // The dispatch lease's own custody checks are not part of this case; only the handover log runs.
    await io.db.exec(`alter table gridex_capway_dispatch.entries drop constraint entries_company_id_item_id_fkey, disable trigger user;
      alter table gridex_capway_dispatch.entries enable trigger protected_customer_partner_handover`)
    for (const [index, item] of items.entries()) await io.db.query(`insert into gridex_capway_dispatch.entries(company_id,item_id,phase,entry_id,lease_token,actor_id,request_hash,provider_key)
      values($1,$2,'create',$3,$3,$4,$5,'k')`, [alfa, item, uid(0xf0 + index), handler, hash])
    expect((await handovers()).filter(row => row.metadata.channel === 'provider_connection').map(row => row.metadata.reference)).toEqual([uid(0xf0)])
  }, 30_000)

  it('webhookar till andra partner hålls som förut', async () => {
    await io.db.exec('set session_replication_role = replica')
    await io.db.query(`insert into public.webhook_event_processing_classifications(event_type,operation,purpose,recipient_kind,allowed_fields) values('customer.updated','partner_export','p','partner',array['event_id','event_type','created_at','organization_reference','environment','aggregate','data']) on conflict do nothing`)
    await io.db.query(`insert into public.webhook_subscriptions(id,company_id,name,endpoint_url,metadata) values($1,$2,'P','https://p.example.test','{"source":"partner_api"}')`, [uid(0x91), alfa])
    for (const [index, customer] of [person, neighbour].entries()) {
      await io.db.query(`insert into public.domain_events(id,company_id,subject_customer_id,event_type,aggregate_type,aggregate_id) values($1,$2,$3,'customer.updated','customer','x')`, [uid(0xa0 + index), alfa, customer])
      await io.db.query(`insert into public.webhook_deliveries(id,company_id,webhook_subscription_id,domain_event_id,event_type,idempotency_key) values($1,$2,$3,$4,'customer.updated',$5)`, [uid(0xb0 + index), alfa, uid(0x91), uid(0xa0 + index), `w-${index}`])
    }
    await io.db.exec('set session_replication_role = origin')
    const held = (id: string) => rows<{ r: boolean }>(`select public.gridex_outbound_item_processing_restricted_v1($1,'webhook_deliveries',$2) r`, [alfa, id]).then(found => found[0].r)
    expect([await held(uid(0xb0)), await held(uid(0xb1))]).toEqual([true, false])
  }, 30_000)

  it('den vanliga GDPR-spärren gäller som förut, även för en skyddad kund', async () => {
    const restricted = async (customer: string) => (await rows<{ r: boolean }>(`select public.gridex_customer_processing_restricted_v1($1,$2,'invoice_export') r`, [alfa, customer]))[0].r
    expect([await restricted(person), await restricted(neighbour)]).toEqual([false, false])
    await io.db.exec('set session_replication_role = replica')
    await io.db.query(`insert into public.customer_processing_restrictions(company_id,customer_id,reference,gridex_role,request_channel,reason_code,reason,categories,operations,effective_from,reassessment_responsible,reassessment_due,applied_by)
      values($1,$2,'GDPR18-20261222-ABCDEF01','controller','customer','accuracy_contested','Kunden bestrider uppgifterna.','{identity_master}','{invoice_export,partner_export}',now()-interval '1 day',$3,'2027-01-31',$3)`, [alfa, person, handler])
    await io.db.exec('set session_replication_role = origin')
    expect([await restricted(person), await restricted(neighbour)]).toEqual([true, false])
    await expect(io.db.query(`insert into public.partner_exports(company_id,customer_id,export_kind,target_system,status,adapter_key,payload_version) values($1,$2,'customer_snapshot','billing_partner','queued','gridex_billing_partner_v1','partner_export_v4c')`, [alfa, person])).rejects.toThrow('customer_processing_restricted')
  }, 30_000)
})
