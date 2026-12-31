import { applyForwardMigration } from './helpers/forwardMigration'
// r443: IN.16
// Rad 166: nekad åtkomst loggas minimerat, och databasens RLS håller uppgifter utan
// känd ägare borta från bolagen. Riktiga rutter, riktiga vakter, riktiga klienter och
// riktiga databasfunktioner och policyer ur supabase/schema.sql i PGlite. Syntetiska data.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getManualMailReviewDetail, getManualMailReviewQueue } from '@/lib/inbound-mail/manualMailReviewQueue'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { applyProtectedCustomerRegister } from './helpers/protectedCustomerRegister'

const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))

const id = (n: number) => `66000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), adminA = id(11), adminB = id(12), clerkB = id(13), reviewer = id(14)
const roleAdmin = id(21), roleClerk = id(22), job = id(31), mailUnknown = id(41), mailA = id(42), mailB = id(43), auditUnknown = id(51), auditA = id(52)
const bytes = Buffer.from('%PDF-1.7 fullmakt')
const attachments = JSON.stringify([{ mimePart: 2, filename: 'fullmakt.pdf', contentType: 'application/pdf', sizeBytes: bytes.length,
  contentBase64: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') }])

let exportGET: typeof import('@/app/api/ediel/beneficiary/exports/[jobId]/route').GET
let attachmentGET: typeof import('@/app/api/admin/mail-review/[id]/attachments/[part]/route').GET
let servicesGET: typeof import('@/app/api/ediel/services/commands/route').GET

beforeAll(async () => {
  await stack.start(async db => {
    // Svaren maskeras för skyddade kunder (R19), så registret måste finnas.
    await applyProtectedCustomerRegister(db)
    await applyForwardMigration(db, '20270120679278_manual_mail_controlled_open.sql')
    await applyForwardMigration(db, '20270120679950_manual_mail_original_part')
    await db.exec(`set session_replication_role = replica;
insert into public.companies(id, name, status) values ('${companyA}', 'Bolag A', 'active'), ('${companyB}', 'Bolag B', 'active');
insert into auth.users(id, email, email_confirmed_at) select u::uuid, 'person-' || right(u, 2) || '@example.invalid', now() from unnest(array['${adminA}','${adminB}','${clerkB}','${reviewer}']) u;
insert into public.user_profiles(id, user_status) select u::uuid, 'active' from unnest(array['${adminA}','${adminB}','${clerkB}','${reviewer}']) u;
insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values
  ('${companyA}', '${adminA}', 'admin', 'active', true, now()), ('${companyB}', '${adminB}', 'admin', 'active', true, now()), ('${companyB}', '${clerkB}', 'member', 'active', true, now());
insert into public.admin_users(user_id, role, is_active) values ('${reviewer}', 'platform_admin', true);
insert into public.roles(id, key, name, scope) values ('${roleAdmin}', 'company_admin', 'Bolagsadmin', 'company'), ('${roleClerk}', 'syntetisk_kontorist', 'Kontorist', 'company');
insert into public.permissions(key, name, is_active) select k, k, true from unnest(array['metering.read','documents.read','audit.read']) k on conflict do nothing;
insert into public.role_permissions(role_id, role_key, permission_id, permission_key) select r.id, r.key, p.id, p.key
  from public.roles r join public.permissions p on (r.key, p.key) in (('company_admin','metering.read'),('company_admin','audit.read'),('syntetisk_kontorist','documents.read'));
insert into public.user_roles(user_id, company_id, role, role_id) values ('${adminA}', '${companyA}', 'company_admin', '${roleAdmin}'),
  ('${adminB}', '${companyB}', 'company_admin', '${roleAdmin}'), ('${clerkB}', '${companyB}', 'syntetisk_kontorist', '${roleClerk}');
insert into gridex_ediel_exports.jobs(id, beneficiary_company_id, actor_user_id, idempotency_key, grant_id, expected_grant_version, series_id, purpose, fields, start_at, end_at, page_limit)
  values ('${job}', '${companyA}', '${adminA}', '${id(32)}', '${id(33)}', 1, '${id(34)}', 'analys', array['quantity'], '2026-01-01', '2026-02-01', 100);
insert into public.manual_inbound_messages(id, company_id, mailbox, from_email, subject, body_text, received_at, provider_message_id, resolution_status, attachments) values
  ('${mailUnknown}', null, 'gemensam', 'avsandare@example.invalid', 'Okänd ägare', 'Personuppgift i råbrev', now(), 'm1', 'unmatched', '${attachments}'),
  ('${mailA}', '${companyA}', 'gemensam', 'a@example.invalid', 'Bolag A', 'Text A', now(), 'm2', 'ambiguous', '[]'),
  ('${mailB}', '${companyB}', 'gemensam', 'b@example.invalid', 'Bolag B', 'Text B', now(), 'm3', 'ambiguous', '[]');
insert into public.audit_logs(id, company_id, actor_user_id, actor_type, entity_type, entity_id, action, request_id, correlation_id, resource_type, resource_id) values
  ('${auditUnknown}', null, '${reviewer}', 'user', 'manual_inbound_message', '${mailUnknown}', 'syntetisk', 'r1', 'c1', 'manual_inbound_message', '${mailUnknown}'),
  ('${auditA}', '${companyA}', '${adminA}', 'user', 'manual_inbound_message', '${mailA}', 'syntetisk', 'r2', 'c2', 'manual_inbound_message', '${mailA}');
set session_replication_role = origin;`)
  })
  ;({ GET: exportGET } = await import('@/app/api/ediel/beneficiary/exports/[jobId]/route'))
  ;({ GET: attachmentGET } = await import('@/app/api/admin/mail-review/[id]/attachments/[part]/route'))
  ;({ GET: servicesGET } = await import('@/app/api/ediel/services/commands/route'))
}, 600_000)
afterAll(async () => { await stack.stop() })
beforeEach(async () => { stack.unsupported.length = 0; await stack.db().exec(`delete from public.audit_logs where action = 'access_denied'`) })

const readExport = () => exportGET(new NextRequest(`https://ops.example.test/api/ediel/beneficiary/exports/${job}?company=${companyA}`, { headers: { 'x-company-id': companyA } }),
  { params: Promise.resolve({ jobId: job }) })
const readAttachment = (mail: string) => attachmentGET(new Request('https://ops.example.test/a'), { params: Promise.resolve({ id: mail, part: '2' }) })
type Denial = { company_id: string | null; actor_user_id: string; entity_type: string; entity_id: string; old_values: unknown; new_values: unknown; metadata: Record<string, unknown> }
const denials = async () => (await stack.db().query<Denial>(
  `select company_id, actor_user_id, entity_type, entity_id, old_values, new_values, metadata from public.audit_logs where action = 'access_denied' order by created_at`)).rows
/** Hela raden är aktör, eget bolag, begärt objekt, åtgärd och skäl; triggern lägger bara till spårnings-id. */
function minimal(row: Denial, expected: { actor: string; company: string | null; type: string; object: string; operation: string; reason: string }) {
  const { request_id, correlation_id, ...metadata } = row.metadata
  expect([typeof request_id, typeof correlation_id]).toEqual(['string', 'string'])
  expect({ ...row, metadata }).toEqual({ company_id: expected.company, actor_user_id: expected.actor, entity_type: expected.type, entity_id: expected.object,
    old_values: null, new_values: null, metadata: { operation: expected.operation, reason: expected.reason, actor_type: 'user', resource_type: expected.type, resource_id: expected.object } })
}

describe('IN.16 nekad åtkomst loggas minimerat', { timeout: 30_000 }, () => {
  it('annat bolags exportjobb: 403 och en rad med aktör, eget bolag, objekt-id och skäl', async () => {
    stack.signIn(adminB, companyB)
    const response = await readExport()
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'Exporten kunde inte auktoriseras eller läsas.' })
    const rows = await denials()
    expect(rows).toHaveLength(1)
    minimal(rows[0], { actor: adminB, company: companyB, type: 'ediel_beneficiary_export', object: job, operation: 'read', reason: 'ediel_export_not_found' })
    // Varken ägarbolaget, namn, adress eller begärda uppgifter hamnar i loggen.
    expect(JSON.stringify(rows)).not.toMatch(new RegExp(`${companyA}|Bolag|@|analys|quantity|2026-01-01`))
    expect(stack.unsupported).toEqual([])
  })

  it('saknad behörighet loggas redan i vakten, innan exporten läses', async () => {
    stack.signIn(clerkB, companyB)
    expect((await readExport()).status).toBe(403)
    const [row, ...rest] = await denials()
    expect(rest).toEqual([])
    minimal(row, { actor: clerkB, company: companyB, type: 'ediel_beneficiary_export', object: job, operation: 'read', reason: 'permission_required' })
  })

  it('uppdrag i ett annat bolag nekas och loggas utan databasens feltext', async () => {
    stack.signIn(adminB, companyB)
    const assignment = id(61)
    expect((await servicesGET(new NextRequest(`https://ops.example.test/api/ediel/services/commands?assignmentId=${assignment}`))).status).toBe(403)
    const [row, ...rest] = await denials()
    expect(rest).toEqual([])
    minimal(row, { actor: adminB, company: companyB, type: 'ediel_service_assignment', object: assignment, operation: 'read', reason: 'ediel_service_assignment_unavailable' })
  })

  it('utloggad användare ger 401 utan rad, och ett objekt-id som inte är ett id sparas inte', async () => {
    stack.signIn(null)
    expect((await readExport()).status).toBe(401)
    expect(await denials()).toEqual([])
    stack.signIn(adminB, companyB)
    const response = await attachmentGET(new Request('https://ops.example.test/a'), { params: Promise.resolve({ id: 'anna@example.invalid', part: '2' }) })
    expect(response.status).toBe(403)
    expect((await denials()).map(row => row.entity_id)).toEqual(['invalid_reference'])
  })

  it('loggen över nekanden läses inte med en egen session, bara genom tjänsten', async () => {
    stack.signIn(adminB, companyB)
    expect((await readExport()).status).toBe(403)
    const visible = async () => (await (await createSupabaseServerClient()).from('audit_logs').select('id').eq('action', 'access_denied')).error?.code
    // 20261223570000: tabellen är stängd för egna sessioner; appen läser den genom tjänsten.
    expect(await visible()).toBe('42501')
    stack.signIn(adminA, companyA)
    expect(await visible()).toBe('42501')
    stack.signIn(reviewer)
    expect(await visible()).toBe('42501')
    expect(await denials()).toHaveLength(1)
  })
})

describe('IN.16 uppgifter utan känd ägare syns inte för något bolag', { timeout: 30_000 }, () => {
  it.each([['A', adminA, companyA, mailA], ['B', adminB, companyB, mailB]])('bolag %s ser bara sitt eget mejl i sökning och ärende', async (_name, user, company, own) => {
    stack.signIn(user, company)
    const client = await createSupabaseServerClient()
    const { data, error } = await client.from('manual_inbound_messages').select('id,company_id,body_text,attachments')
    expect(error?.code).toBe('42501')
    expect(data).toBeNull()
    const ownRow = await getManualMailReviewDetail(client, own, company)
    expect(ownRow).toMatchObject({ id: own, company_id: company, body_text: user === adminA ? 'Text A' : 'Text B' })
    expect(ownRow).not.toHaveProperty('attachments')
    expect(ownRow?.extracted_payload).toEqual({})
    expect(await getManualMailReviewDetail(client, own)).toBeNull()
    expect(await getManualMailReviewDetail(client, mailUnknown, company)).toBeNull()
    expect(await getManualMailReviewDetail(client, user === adminA ? mailB : mailA, company)).toBeNull()
    expect(await getManualMailReviewDetail(client, own, user === adminA ? companyB : companyA)).toBeNull()
    expect((await getManualMailReviewQueue(client, {})).rows.map(row => row.id)).toEqual([own])
    expect(await getManualMailReviewDetail(client, mailUnknown)).toBeNull()
    expect(await getManualMailReviewDetail(client, user === adminA ? mailB : mailA)).toBeNull()
    // Räkning och filter på NULL-ägare avslöjar inte heller att brevet finns.
    expect((await client.from('manual_inbound_messages').select('id', { count: 'exact', head: true }).is('company_id', null)).count).toBe(0)
    expect((await client.from('audit_logs').select('id').in('id', [auditUnknown, auditA])).error?.code).toBe('42501')
    expect(stack.calls.at(-1)?.role).toBe('authenticated')
    expect(stack.unsupported).toEqual([])
  })

  it('ett bolag kan inte göra sig till ägare av ett ägarlöst mejl', async () => {
    stack.signIn(adminB, companyB)
    const client = await createSupabaseServerClient()
    await client.from('manual_inbound_messages').update({ company_id: companyB }).eq('id', mailUnknown)
    await client.from('manual_inbound_messages').delete().eq('id', mailUnknown)
    expect((await stack.db().query('select company_id from public.manual_inbound_messages where id = $1', [mailUnknown])).rows).toEqual([{ company_id: null }])
  })

  it('bilagan i ett ägarlöst mejl nekas båda bolagen och loggas; plattformens granskare får den', async () => {
    for (const [user, company] of [[adminA, companyA], [adminB, companyB]]) {
      stack.signIn(user, company)
      expect((await readAttachment(mailUnknown)).status).toBe(403)
    }
    const rows = await denials()
    expect(rows).toHaveLength(2)
    minimal(rows[0], { actor: adminA, company: companyA, type: 'manual_inbound_message', object: mailUnknown, operation: 'read', reason: 'platform_admin_required' })
    minimal(rows[1], { actor: adminB, company: companyB, type: 'manual_inbound_message', object: mailUnknown, operation: 'read', reason: 'platform_admin_required' })
    stack.signIn(reviewer)
    const allowed = await readAttachment(mailUnknown)
    expect(allowed.status).toBe(200)
    expect(Buffer.from(await allowed.arrayBuffer()).equals(bytes)).toBe(true)
    const client = await createSupabaseServerClient()
    expect((await getManualMailReviewDetail(client, mailUnknown))?.id).toBe(mailUnknown)
  })
})
