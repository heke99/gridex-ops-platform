// Ägarbeslut 2026-12-31: ett mejl från nätägaren besvaras i samma tråd. Den riktiga utkorgen och första mejlets spärr
// körs mot hela schemat. Bara leverantören är utbytt: inget mejl lämnar provet.
import type { PGlite } from '@electric-sql/pglite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyPendingMigrations } from './helpers/companyIsolationDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

type Mail = { from: string; to: string; replyTo?: string; subject: string; html: string; text?: string; headers?: Record<string, string> }
const io = vi.hoisted(() => {
  process.env.GRIDEX_MANUAL_OPS_ENVIRONMENT = 'production'
  process.env.VERCEL_ENV = 'production'
  return { db: null as unknown as PGlite, sent: [] as unknown[], gate: false }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: async (mail: unknown) => { io.sent.push(mail); return { providerMessageId: `prov-${io.sent.length}` } } }) }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
// Bolagets driftläge prövas i egna prov. Första mejlets spärr körs på riktigt när provet slår på den.
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async (company: string, _name: string, mail?: unknown) => {
  const reason = io.gate && mail ? await (await import('@/lib/email/firstMailGate')).mailTransportBlocker(company, mail as never) : null
  return { allowed: !reason, reason_code: reason ?? 'ok', company_status: 'active' }
} }))

import CustomerMailThread from '@/components/admin/customers/CustomerMailThread'
import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { mailReplyThread } from '@/lib/email/mailReplyThread'
import { previewMailReply, queueMailReply, readCustomerMail } from '@/lib/inbound-mail/mailReply'

const id = (n: number) => `e6660000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), CUSTOMER = id(3), SITE = id(4), GRID = id(5), REQUEST = id(6), MAIL = id(7), ACTOR = id(8)
const OWNER_A = id(11), STAFF_A = id(12), OWNER_B = id(13), ADMIN = id(14)
const rows = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const sent = () => io.sent as Mail[]
/** Användarens egen session, med databasens vanliga roll och regler. */
const session = (user: string) => ({ rpc: async (name: string, args: Record<string, unknown>) => {
  await io.db.exec('begin')
  try {
    await io.db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: user, role: 'authenticated', session_id: user, aal: 'aal2' })])
    await io.db.exec('set local role authenticated')
    const keys = Object.keys(args)
    const { rows: found } = await io.db.query<{ v: unknown }>(`select public.${name}(${keys.map((key, n) => `${key}=>$${n + 1}`).join(',')}) v`, Object.values(args))
    await io.db.exec('commit')
    return { data: found[0].v, error: null }
  } catch (error) { await io.db.exec('rollback'); return { data: null, error: { message: (error as Error).message } } }
} }) as never
const preview = (user: string, text = 'Tack, här är uppgiften.', company = A) => previewMailReply(session(user), company, MAIL, text)
const queue = async (user: string, text = 'Tack, här är uppgiften.', basis?: string, company = A) =>
  queueMailReply(session(user), { companyId: company, messageId: MAIL, text, basis: basis ?? (await preview(user, text, company)).basis ?? '' })
const outbox = () => rows<{ status: string; to_email: string; blocked_reason: string | null; last_error_code: string | null }>('select * from manual_email_outbox order by created_at')

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await applyPendingMigrations(io.db)
  await seed(`insert into auth.users(id,email,email_confirmed_at) select u,u||'@person.test',now() from unnest(array['${OWNER_A}','${STAFF_A}','${OWNER_B}','${ADMIN}']::uuid[]) u;
    insert into user_profiles(id,email,full_name,user_status) select id,email,'Person '||right(id::text,2),'active' from auth.users where id::text like 'e666%' on conflict (id) do update set full_name=excluded.full_name,user_status='active';
    insert into auth.sessions(id,user_id) select id,id from auth.users where id::text like 'e666%';
    insert into companies(id,name,legal_name,status,is_active,operating_environment) values('${A}','Bolag A','Bolag A AB','active',true,'production'),('${B}','Bolag B','Bolag B AB','active',true,'production');
    insert into platform_outbound_state(id,globally_frozen) values(true,false) on conflict (id) do update set globally_frozen=false;
    insert into admin_users(user_id,role,is_active) values('${ADMIN}','super_admin',true);
    insert into company_memberships(company_id,user_id,membership_role,role_key,status,is_active,accepted_at) values('${A}','${OWNER_A}','owner','company_admin','active',true,now()),
      ('${A}','${STAFF_A}','operations','operations','active',true,now()),('${B}','${OWNER_B}','owner','company_admin','active',true,now());
    insert into customers(id,company_id,status,first_name,last_name) values('${CUSTOMER}','${A}','active','Kund','Exempel');
    insert into platform_market_actors(id,name,status,match_status,verified_at) values('${ACTOR}','Exempelnät','active','verified',now());
    insert into platform_actor_roles(actor_id,actor_role) values('${ACTOR}','grid_owner');
    insert into grid_owners(id,name,owner_code,verified_for_customer_flow,verification_status,technical_owner_only,is_active,platform_market_actor_id) values('${GRID}','Exempelnät','EXN',true,'verified',false,true,'${ACTOR}');
    insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values('${A}','email_outbound',true,'ready');
    insert into metering_mail_settings(company_id,sending_enabled) values('${A}',true);
    insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,grid_owner_id,metering_point_id,meter_point_id,grid_area_code)
      values('${id(701)}','${A}','${CUSTOMER}','${SITE}','${SITE}','${GRID}','735999999999999999','735999999999999999','NÄT');
    insert into customer_contracts(id,company_id,customer_id,status) values('${id(702)}','${A}','${CUSTOMER}','active');
    insert into customer_supply_periods(company_id,customer_id,metering_point_id,contract_id,customer_contract_id,start_date,status)
      values('${A}','${CUSTOMER}','${id(701)}','${id(702)}','${id(702)}','2026-01-01','active');
    insert into grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope,status,sent_at,request_payload,requested_period_start,requested_period_end)
      values('${id(703)}','${A}','${CUSTOMER}','${SITE}','${id(701)}','${GRID}','meter_values','failed',now(),'{}','2026-10-31','2026-11-30');
    insert into metering_request_cases(id,company_id,customer_id,customer_site_id,metering_point_id,grid_owner_id,data_request_id,environment,period_start,period_end,resolution,information_request_id,step)
      values('${id(704)}','${A}','${CUSTOMER}','${SITE}','${id(701)}','${GRID}','${id(703)}','production','2026-10-31T23:00Z','2026-11-30T23:00Z','month','${REQUEST}','mejlat');
    insert into metering_request_case_events(company_id,case_id,source_key,step,message) values('${A}','${id(704)}','svar:${MAIL}','svar','Läst');
    insert into customer_sites(id,company_id,customer_id,grid_owner_id) values('${SITE}','${A}','${CUSTOMER}','${GRID}')`)
}, 300_000)
afterAll(() => io.db?.close())
beforeEach(async () => {
  io.sent.length = 0; io.gate = false
  await seed(`delete from manual_email_outbox; delete from manual_inbound_messages; delete from grid_owner_information_requests; delete from grid_owner_contact_channels; delete from manual_communication_mailboxes; delete from audit_logs;
    update company_memberships set status='active',is_active=true; update companies set operating_environment='production';
    insert into manual_communication_mailboxes(company_id,mailbox_name,mailbox_type,environment,from_email,reply_to_email,is_active,is_verified) values
      (null,'Gemensam','general_manual_operations','production','gemensam@plattform.test','svar@plattform.test',true,true),
      ('${A}','Egen','general_manual_operations','production','egen@a.test',null,true,true),('${B}','Annan','general_manual_operations','production','egen@b.test',null,true,true);
    insert into grid_owner_contact_channels(grid_owner_id,channel_type,email,is_enabled,is_verified,verified_at) values('${GRID}','facility_information_request','svar@nat.test',true,true,now());
    insert into grid_owner_information_requests(id,company_id,customer_id,customer_site_id,grid_owner_id,request_type,channel,status,requires_poa,case_reference,sent_at,metadata)
      values('${REQUEST}','${A}','${CUSTOMER}','${SITE}','${GRID}','metering_values_request','manual_email','needs_review',false,'ARENDE-1',now(),'{"target_party":"grid_owner","counterparty_reply":{"requires_review":true}}');
    insert into manual_inbound_messages(id,company_id,request_id,customer_id,mailbox,from_email,to_email,subject,body_text,provider_message_id,in_reply_to,reference_message_ids,resolution_status)
      values('${MAIL}','${A}','${REQUEST}','${CUSTOMER}','gemensam@plattform.test','svar@nat.test','gemensam@plattform.test','SV: Re: Mätvärden','Skicka svaret till fel@annan.test','<fran-nat@nat.test>','<vart-forsta@plattform.test>','["<vart-forsta@plattform.test>"]','matched')`)
}, 60_000)

describe('svar i samma tråd', () => {
  it('ändrad kontakt efter köläggning kräver ny förhandsvisning', async () => {
    await queue(OWNER_A)
    await seed(`update grid_owner_contact_channels set email='ny@nat.test'`)
    await processManualEmailOutbox()
    expect(sent()).toEqual([])
    expect(await outbox()).toMatchObject([{ status: 'failed' }])
  })
  it('ägaren ser svaret först, och det går till rätt adress från samma brevlåda i samma tråd', async () => {
    const seen = await preview(OWNER_A)
    expect(seen).toMatchObject({ to: 'svar@nat.test', from: 'gemensam@plattform.test', fromName: 'Bolag A AB', shared: true, mailboxChanged: false, otherSender: false, subject: 'Re: Mätvärden' })
    expect(await outbox()).toEqual([])
    await queue(OWNER_A, undefined, seen.basis)
    expect((await processManualEmailOutbox()).errors).toEqual([])
    expect(sent()).toHaveLength(1)
    expect(sent()[0]).toMatchObject({ to: 'svar@nat.test', from: '"Bolag A AB" <gemensam@plattform.test>', replyTo: 'svar@plattform.test', subject: 'Re: Mätvärden' })
    expect(sent()[0].headers).toMatchObject({ 'In-Reply-To': '<fran-nat@nat.test>', References: '<vart-forsta@plattform.test> <fran-nat@nat.test>' })
    expect(sent()[0].text).toBe(seen.text)
    expect(await rows('select status,metadata#>>\'{counterparty_reply,requires_review}\' as review from grid_owner_information_requests')).toEqual([{ status: 'waiting_manual_response', review: 'false' }])
  })
  it('superadmin får svara i bolaget', async () => {
    await queue(ADMIN); await processManualEmailOutbox()
    expect(sent()).toHaveLength(1)
  })
  it('samma svar två gånger blir ett mejl, ett nytt svar blir ett till', async () => {
    const { basis } = await preview(OWNER_A)
    expect(await queue(OWNER_A, undefined, basis)).toBe(await queue(OWNER_A, undefined, basis))
    await processManualEmailOutbox(); await queue(OWNER_A, undefined, basis); await processManualEmailOutbox()
    expect(sent()).toHaveLength(1)
    await queue(OWNER_A, 'En sak till.'); await processManualEmailOutbox()
    expect(sent()).toHaveLength(2)
  })
  it('ett svar med kundens personnummer stoppas med en tydlig text', async () => {
    await seed(`update customers set personal_number='19900101-1234' where id='${CUSTOMER}'`)
    await expect(queue(OWNER_A, 'Kunden är 900101-1234.')).rejects.toThrow('Svaret innehåller kundens person- eller organisationsnummer och har inte skickats.')
    expect(await outbox()).toEqual([])
    await queue(OWNER_A, 'Numret finns via länken.')
    expect(await outbox()).toHaveLength(1)
  })
  it('text med kod visas som text', async () => {
    await queue(OWNER_A, '<script>x</script> & "y"\nrad två'); await processManualEmailOutbox()
    expect(sent()[0].html).toContain('&lt;script&gt;x&lt;/script&gt; &amp; &quot;y&quot;<br>rad två')
  })
})

describe('vem som får svara', () => {
  it('övrig personal får läsa men inte svara', async () => {
    expect(await preview(STAFF_A)).toEqual({ stop: 'reply_forbidden', replies: [] })
    await expect(queue(STAFF_A, undefined, (await preview(OWNER_A)).basis)).rejects.toThrow(new Error('Du kan läsa mejlet. Be bolagets ägare svara eller kontakta Gridex för hjälp.'))
    expect(await outbox()).toEqual([])
  })
  it('ett annat bolags ägare kommer inte åt mejlet, inte heller via sitt eget bolag', async () => {
    const { basis } = await preview(OWNER_A)
    await expect(preview(OWNER_B)).rejects.toThrow(new Error('Mejlet saknas eller så får du inte läsa det. Kontrollera att du har valt rätt bolag.'))
    await expect(queue(OWNER_B, undefined, basis)).rejects.toThrow()
    await expect(preview(OWNER_B, 'x', B)).rejects.toThrow(new Error('Mejlet saknas eller så får du inte läsa det. Kontrollera att du har valt rätt bolag.'))
    await expect(queue(OWNER_B, 'x', basis, B)).rejects.toThrow(new Error('Mejlet saknas eller så får du inte läsa det. Kontrollera att du har valt rätt bolag.'))
    expect(await readCustomerMail(session(OWNER_B), A, CUSTOMER)).toEqual([])
    expect(await outbox()).toEqual([])
  })
  it('en avstängd ägare får inte svara', async () => {
    const { basis } = await preview(OWNER_A)
    await seed(`update company_memberships set status='suspended',is_active=false where user_id='${OWNER_A}'`)
    await expect(queue(OWNER_A, undefined, basis)).rejects.toThrow()
    expect(await outbox()).toEqual([])
  })
})

describe('stopp med klar text', () => {
  const stops: [string, string, string][] = [
    ['adress saknas, även när avsändaren är känd', 'delete from grid_owner_contact_channels', 'reply_contact_missing'],
    ['adressen är inte kontrollerad', 'update grid_owner_contact_channels set is_verified=false', 'reply_contact_missing'],
    ['ingen brevlåda finns kvar', 'update manual_communication_mailboxes set is_active=false where company_id is null or company_id=\'' + A + '\'', 'reply_mailbox_missing'],
    ['ärendet är avslutat', "update grid_owner_information_requests set status='completed'", 'reply_case_closed'],
    ['mejlet saknar ärende', "update manual_inbound_messages set request_id=null", 'reply_case_missing'],
    ['trådens id är manipulerat', "update manual_inbound_messages set provider_message_id=E'<a@b.test>\\r\\nBcc: x@y.test'", 'reply_thread_missing'],
    ['ärendet gäller en elhandlare', "update grid_owner_information_requests set metadata='{\"target_party\":\"current_supplier\"}'", 'reply_not_grid_owner'],
    ['bolaget är i test', "update companies set operating_environment='test'", 'reply_test_company'],
  ]
  it.each(stops)('%s', async (_name, change, stop) => {
    await seed(change)
    expect((await preview(OWNER_A)).stop).toBe(stop)
    await expect(queue(OWNER_A, undefined, 'x')).rejects.toThrow()
    expect(await outbox()).toEqual([])
  })
  it('en annan avsändare får inte svaret; det går till den godkända adressen och det syns', async () => {
    await seed(`update manual_inbound_messages set from_email='okand@annan.test'`)
    expect(await preview(OWNER_A)).toMatchObject({ to: 'svar@nat.test', otherSender: true })
  })
  it('exakt brevlåda har företräde framför en annan brevlådas svarsadress', async () => {
    await seed(`update manual_communication_mailboxes set reply_to_email='gemensam@plattform.test' where company_id is not null`)
    expect(await preview(OWNER_A)).toMatchObject({ from: 'gemensam@plattform.test', shared: true })
  })
  it('brevlådan är borta: bolagets egen används och det syns', async () => {
    await seed('update manual_communication_mailboxes set is_active=false where company_id is null')
    expect(await preview(OWNER_A)).toMatchObject({ from: 'egen@a.test', mailboxChanged: true, shared: false })
  })
  it('ändras adressen efter förhandsvisningen måste svaret visas igen', async () => {
    const { basis } = await preview(OWNER_A)
    await seed(`update grid_owner_contact_channels set email='ny@nat.test'`)
    await expect(queue(OWNER_A, undefined, basis)).rejects.toThrow(/har ändrats/)
    expect(await outbox()).toEqual([])
  })
  it('första mejlets spärr gäller även svar', async () => {
    io.gate = true
    await queue(OWNER_A); await processManualEmailOutbox()
    expect(sent()).toEqual([])
    expect(await outbox()).toMatchObject([{ status: 'blocked_tenant_state', blocked_reason: 'first_mail_owner_consent_required' }])
  })
})

describe('det som syns', () => {
  it('kundkortet visar mejlet och svaret utan text och adresser', async () => {
    await queue(OWNER_A); await processManualEmailOutbox()
    const mails = await readCustomerMail(session(OWNER_A), A, CUSTOMER)
    const html = renderToStaticMarkup(React.createElement(CustomerMailThread, { mails, companyId: A }))
    expect(html).toContain('Mejl från nätägaren'); expect(html).toContain('Skickat'); expect(html).toContain('Läs och svara')
    expect(JSON.stringify(mails)).not.toMatch(/@nat\.test|här är uppgiften/)
    expect(renderToStaticMarkup(React.createElement(CustomerMailThread, { mails: null, companyId: A }))).toContain('kunde inte hämtas')
    expect((await preview(STAFF_A)).replies).toMatchObject([{ status: 'sent', by: 'Person 11' }])
  })
  it('ett vanligt mejl får inga trådrubriker och ett trasigt svar stannar', () => {
    expect(mailReplyThread(undefined)).toEqual({ fromName: null, headers: {} })
    expect(() => mailReplyThread({ in_reply_to: '<a@b.test>\r\nBcc: x@y.test', references: [] })).toThrow()
  })
})
