// r4456: 0.4
// Ett mejl som inte går att läsa och saknar känt bolag ska ge exakt ett synligt ärende, även när
// posten hämtas av jobbet. Riktig jobbrutt, motor, processor, sidor, klienter, RLS och databas
// (supabase/schema.sql i PGlite), och den riktiga veckokontrollen. Endast syntetiska uppgifter.
import { applyE66Series } from './helpers/e66SeriesMigrations'
import { applyForwardMigration } from './helpers/forwardMigration'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'

const stack = createNativeRestStack()
const id = (n: number) => `a0400000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(1), platform = id(11), member = id(12), actor = id(13), operator = id(14), mailbox = id(20)
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: async () => 'a0400000-0000-4000-8000-000000000013' }))

import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { cancelEdielMessageAction, recalculateInboundAckAction } from '@/app/admin/ediel/actions'
import { reprocessInboundEmailAction, resolveInboundManualReviewAction } from '@/app/admin/inbound-mail/actions'
import { getCompanyActorConfiguration } from '@/lib/ediel/companyActorConfiguration'
import { parseCanonicalEdielPayload } from '@/lib/ediel/core/canonicalMessage'
import { evaluateInboundEdielRequest } from '@/lib/ediel/inboundRequestAutomation'
import { storeInboundEmail } from '@/lib/inbound-mail/edielMailboxPoller'
import { ensureDiagnosticEdielMessagesForInboundEmails, storeMailboxFetchMessage } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import { recordUnreadableInboundMail } from '@/lib/inbound-mail/unreadableMailCase'
import { countUnattributedItems, listUnattributedCases, listUnattributedNotices } from '@/lib/ediel/operations/unattributedNotices'
import { unattributedDb } from '@/lib/supabase/tenantDb'

const gate = readFileSync('scripts/sql/tenant-isolation-invariants.sql', 'utf8').replace(/^\\set.*$/gm, '')
type Case = { id: string; company_id: string | null; status: string; issue_type: string; reason: string; environment: string; source_message_id: string; mail: string; resolution_status: string | null; resolved_by: string | null }
type Message = { id: string; company_id: string | null; status: string; message_standard: string; raw_payload: string | null; inbound_email_message_id: string }
const rows = async <T,>(sql: string, params: unknown[] = []) => (await stack.db().query<T>(sql, params)).rows
const cases = () => rows<Case>(`select id, company_id, status, issue_type, reason, environment, source_message_id, resolution_status, resolved_by,
  extracted_identifiers->>'inboundEmailMessageId' mail from ediel_unresolved_items order by created_at, id`)
const messages = () => rows<Message>('select id, company_id, status, message_standard, raw_payload, inbound_email_message_id from ediel_messages order by created_at, id')
const job = async (mail: string) => (await rows<{ status: string; attempts_count: number }>('select status, attempts_count from inbound_processing_jobs where inbound_email_message_id = $1', [mail]))[0]
/** Bara provets utgångsläge. Raderna som prövas skrivs alltid av den riktiga koden. */
const seed = (sql: string) => stack.db().exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)

const EDIFACT = "UNB+UNOC:3+11111:ZZ+22222:ZZ+261222:0800+PROV1'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+X+9'UNT+3+1'UNZ+1+PROV1'"
let serial = 0
/** Ett mejl utan Ediel-innehåll, sparat av den riktiga mottagningen. */
async function receive(over: { bodyText?: string; companyId?: string; rawEdifactPayload?: string } = {}) {
  serial += 1
  const bodyText = over.bodyText ?? `Hej, här kommer ett vanligt brev nummer ${serial}.`
  const messageId = `<prov-${serial}@example.invalid>`
  const stored = await storeInboundEmail({
    mailboxId: mailbox, companyId: over.companyId ?? null, environment: 'production', internetMessageId: messageId,
    fromAddress: 'avsandare@example.invalid', toAddress: 'ediel@example.invalid', subject: 'Prov', receivedAt: '2026-12-22T08:00:00.000Z',
    rawEmail: ['From: avsandare@example.invalid', 'To: ediel@example.invalid', 'Subject: Prov', `Message-ID: ${messageId}`, 'Content-Type: text/plain; charset=utf-8', '', bodyText, ''].join('\r\n'),
    bodyText, rawEdifactPayload: over.rawEdifactPayload ?? null, attachments: [],
  } as unknown as Parameters<typeof storeInboundEmail>[0])
  return stored.id
}
/** Ett rått mejl, läst och sparat precis som när brevlådan hämtas. */
async function fetchRaw(contentHeaders: string, body: string) {
  serial += 1
  const source = Buffer.from(['From: avsandare@example.invalid', 'To: ediel@example.invalid', 'Subject: Prov', `Message-ID: <prov-${serial}@example.invalid>`,
    'MIME-Version: 1.0', contentHeaders, '', body].join('\r\n'))
  return (await storeMailboxFetchMessage({
    mailbox: { id: mailbox, company_id: null, environment: 'production', mailbox_name: 'Gemensam', email_address: 'ediel@example.invalid', is_shared_platform_mailbox: true, metadata: { scope: 'platform_shared' } },
    message: { uid: serial, internalDate: new Date('2026-12-22T08:00:00.000Z'), source },
  } as unknown as Parameters<typeof storeMailboxFetchMessage>[0])).id
}
/** Ett krypterat mejl vars innehåll inte går att läsa. Avsändarens egen bilaga har ett eget filnamn. */
const fetchEncrypted = () => fetchRaw('Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name="brev-fran-avsandaren.p7m"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="brev-fran-avsandaren.p7m"',
  Buffer.from('inte ett giltigt kuvert').toString('base64') + '\r\n')
/** Bilagor som mottagningen redan har sparat. */
const attach = (mail: string, count: number, over: { filename: string; mime_type: string; metadata: object }) => stack.db().query(
  `insert into inbound_email_attachments(inbound_email_message_id, filename, mime_type, metadata) select $1, $2, $3, $4::jsonb from generate_series(1, $5)`,
  [mail, over.filename, over.mime_type, JSON.stringify(over.metadata), count])
type Run = { ok: boolean; result: Record<string, unknown> }
async function runJob(): Promise<Run> {
  const response = await POST(new NextRequest('https://ops.example.invalid/api/internal/inbound-mail/cron?environment=production', { method: 'POST', headers: { authorization: 'Bearer prov' } }))
  expect(response.status).toBe(200)
  return await response.json() as Run
}
/** Ett fel i databasen när ärendet för just detta mejl sparas. */
const breakCase = (mail: string) => stack.db().exec(`create or replace function public.prov_stop() returns trigger language plpgsql as $f$ begin
  if new.extracted_identifiers->>'inboundEmailMessageId' = '${mail}' then raise exception 'prov: kan inte sparas'; end if; return new; end $f$;
  create trigger prov_stop before insert on ediel_unresolved_items for each row execute function public.prov_stop()`)
const repairCase = () => stack.db().exec('drop trigger if exists prov_stop on ediel_unresolved_items')
/** F-3-raderna ur den riktiga veckokontrollen. */
async function f3(): Promise<string[]> {
  try { await stack.db().exec(gate) } catch (error) {
    const message = (error as Error).message
    if (!message.startsWith('Tenant isolation invariants failed')) throw error
    return message.split('\n').filter(line => line.includes('F-3:')).map(line => line.replace(/^\s*-\s*/, ''))
  } finally { await stack.db().exec('rollback').catch(() => undefined) }
  return []
}
const mailPage = async (mail: string) => renderToStaticMarkup(await (await import('@/app/admin/inbound-mail/[id]/page')).default({ params: Promise.resolve({ id: mail }) }) as ReactElement)
const messagePage = async (message: string) => renderToStaticMarkup(await (await import('@/app/admin/ediel/messages/[id]/page')).default({ params: Promise.resolve({ id: message }), searchParams: Promise.resolve({}) } as never) as ReactElement)
/** Knappen "Processa om" på mejlets sida. */
async function reprocess(mail: string) {
  stack.signIn(operator, companyA)
  const form = new FormData()
  form.set('id', mail)
  await expect(reprocessInboundEmailAction(form)).rejects.toMatchObject({ digest: expect.stringContaining(`/admin/inbound-mail/${mail}`) })
}
/** Formuläret på mejlets sida. Saknas det går granskningen inte att avsluta i gränssnittet. */
async function concludeInUi(mail: string, next: string) {
  stack.signIn(operator, companyA)
  const jobId = /name="job_id" value="([^"]+)"/.exec(await mailPage(mail))?.[1]
  expect(jobId, 'formuläret för granskning finns på mejlets sida').toBeTruthy()
  const form = new FormData()
  form.set('job_id', String(jobId)); form.set('inbound_email_message_id', mail); form.set('resolution', 'Kontrollerat i provet'); form.set('next_status', next)
  await resolveInboundManualReviewAction(form)
}
const page = async () => renderToStaticMarkup(await (await import('@/app/admin/ediel/unresolved/page')).default({}) as ReactElement)

beforeAll(async () => {
  vi.stubEnv('CRON_SECRET', 'prov')
  await stack.start(async db => {
    // Jobbet kör rensningen i 1.8b. Går att köra om när schema.sql har fångat migreringarna.
    for (const file of ['20261227200000_ediel_wrong_recipient_negative_aperak.sql', '20261227300000_ediel_wrong_recipient_erasure.sql', '20261231500000_ediel_wrong_recipient_log_redaction.sql', '20261231700000_ops_alarm_mail_wrong_recipient.sql']) await applyForwardMigration(db, file)
    await applyE66Series(db)
    await db.exec(`set session_replication_role = replica;
insert into public.companies(id, name, status, lifecycle_status, is_active) values ('${companyA}', 'Bolag Alfa', 'active', 'active', true);
insert into auth.users(id, email_confirmed_at) select u::uuid, now() from unnest(array['${platform}','${member}','${actor}','${operator}']) u;
insert into public.user_profiles(id, user_status) select u::uuid, 'active' from unnest(array['${platform}','${member}','${actor}','${operator}']) u;
insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values ('${companyA}', '${member}', 'admin', 'active', true, now()), ('${companyA}', '${operator}', 'admin', 'active', true, now());
insert into public.roles(id, key, name, scope) values ('${id(30)}', 'company_admin', 'Bolagsadmin', 'company');
insert into public.permissions(id, key, name) values ('${id(31)}', 'ediel.write', 'Ediel');
insert into public.role_permissions(role_id, role_key, permission_id, permission_key) values ('${id(30)}', 'company_admin', '${id(31)}', 'ediel.write');
insert into public.user_roles(company_id, user_id, role, role_id) values ('${companyA}', '${member}', 'company_admin', '${id(30)}');
insert into public.admin_users(user_id, role, is_active) values ('${platform}', 'platform_admin', true), ('${operator}', 'platform_admin', true);
insert into public.ediel_mailboxes(id, environment, mailbox_name, email_address, is_active, is_shared_platform_mailbox, last_polled_at, poll_interval_minutes)
  values ('${mailbox}', 'production', 'Gemensam', 'ediel@example.invalid', false, true, now(), 60);
insert into public.platform_table_classification(table_name, kind, rationale) values ('ediel_messages','tenant','prov'),('ediel_message_events','tenant','prov'),('ediel_unresolved_items','tenant','prov') on conflict do nothing;
set session_replication_role = origin;`)
  })
}, 600_000)
afterAll(async () => { vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => {
  stack.unsupported.length = 0
  await repairCase()
  await seed('delete from ediel_unresolved_items; delete from ediel_message_events; delete from ediel_messages; delete from inbound_processing_jobs; delete from inbound_email_attachments; delete from inbound_email_messages')
}, 60_000)

describe('ett oläsbart mejl hämtat av jobbet', () => {
  it('ger exakt ett ärende som plattformen ser och ett bolags användare inte ser', async () => {
    const mail = await receive()
    await runJob()
    expect(await job(mail)).toMatchObject({ status: 'manual_review' })
    const [item, ...others] = await cases()
    expect(others).toEqual([])
    expect(item).toMatchObject({ company_id: null, status: 'open', issue_type: 'inbound_mail_processing_blocked', environment: 'production', mail,
      reason: 'Mejlet saknar ett läsbart Ediel-meddelande.' })
    // Diagnosen pekar på mejlet men kopierar inte innehållet.
    expect(await messages()).toEqual([{ id: item.source_message_id, company_id: null, status: 'failed', message_standard: 'email', raw_payload: null, inbound_email_message_id: mail }])
    expect(JSON.stringify(await rows('select * from ediel_messages')) + JSON.stringify(await rows('select * from ediel_unresolved_items'))).not.toMatch(/vanligt brev|avsandare@|Subject|Prov"/)

    stack.signIn(operator, companyA)
    expect((await listUnattributedCases()).items).toMatchObject([{ id: item.id, mailId: mail }])
    const html = await page()
    expect(html).toContain('Ärenden utan bolag (1)')
    expect(html).toContain('Mejlet saknar ett läsbart Ediel-meddelande.')
    expect(html).toContain(`href="/admin/inbound-mail/${mail}"`)
    expect(html).not.toContain('Inga osäkra matchningar just nu.')
    stack.signIn(member, companyA)
    expect(await listUnattributedCases()).toEqual({ items: [], total: 0 })
    expect(await countUnattributedItems()).toBe(0)
    // Användaren är inloggad i sitt bolag och släpps in i admin. Det är plattformskontrollen som stoppar.
    await expect(page()).rejects.toMatchObject({ digest: 'NEXT_REDIRECT;replace;/admin/company-settings;307;' })
    expect(stack.unsupported).toEqual([])
  }, 60_000)

  it('ger inte fler ärenden när jobbet går igen, när körningar överlappar eller när knappen används', async () => {
    const mail = await receive()
    await Promise.all([runJob(), runJob()])
    await runJob()
    // Samma mejl behandlas igen av två arbetare samtidigt.
    await seed(`update inbound_processing_jobs set status = 'queued', review_resolved_at = null, finished_at = null where inbound_email_message_id = '${mail}'`)
    await Promise.all([runJob(), runJob(), ensureDiagnosticEdielMessagesForInboundEmails([mail])])
    expect(await cases()).toHaveLength(1)
    expect(await messages()).toHaveLength(1)
  }, 60_000)

  it('syns i plattformens nyckeltal även när ett bolag är valt', async () => {
    await receive()
    await runJob()
    stack.signIn(operator, companyA)
    expect(await countUnattributedItems()).toBe(1)
    const automation = renderToStaticMarkup(await (await import('@/app/admin/ediel/automation/page')).default() as ReactElement)
    expect(automation).toMatch(/>Osäkra matchningar<\/p><p[^>]*>0</)
    expect(automation).toMatch(/>Utan bolag<\/p><p[^>]*>1</)
    const tower = renderToStaticMarkup(await (await import('@/app/admin/ediel/control-tower/page')).default({ searchParams: Promise.resolve({}) }) as ReactElement)
    expect(tower).toMatch(/>Ärenden utan bolag<\/p><p[^>]*>1</)
  }, 60_000)

  it('visas en gång när inget bolag är valt', async () => {
    const mail = await receive()
    await runJob()
    stack.signIn(platform)
    expect((await page()).split(`/admin/inbound-mail/${mail}`)).toHaveLength(2)
  }, 60_000)

  it('säger varför när mejlet inte kunde dekrypteras, utan avsändarens filnamn', async () => {
    const mail = await fetchEncrypted()
    // Mottagningen sparar mejlets egen bilaga och en rad om dekrypteringen.
    expect((await rows<{ filename: string }>('select filename from inbound_email_attachments order by filename')).map(row => row.filename)).toEqual(['brev-fran-avsandaren.p7m', 'smime.p7m'])
    await runJob()
    expect(await cases()).toMatchObject([{ mail, reason: 'Mejlet kunde inte dekrypteras (S/MIME): S/MIME upptäcktes men den krypterade delen har ett ogiltigt CMS-format.' }])
    const [diagnosis] = await rows<{ processing_status: string; validation_report: { smimeMetadata: object } }>('select processing_status, validation_report from ediel_messages')
    expect(diagnosis.processing_status).toBe('smime_decrypt_failed')
    expect(diagnosis.validation_report.smimeMetadata).toEqual({ securityStatus: 'decrypt_failed', smimeValidationError: 'S/MIME upptäcktes men den krypterade delen har ett ogiltigt CMS-format.' })
    expect(JSON.stringify(await rows('select * from ediel_messages')) + JSON.stringify(await rows('select * from ediel_unresolved_items'))).not.toContain('brev-fran-avsandaren')
    expect(await f3()).toEqual([])
    // Mejlets sida säger samma sak även när raden om dekrypteringen inte går att läsa.
    await seed('delete from inbound_email_attachments')
    stack.signIn(platform)
    expect(await mailPage(mail)).toContain('S/MIME kunde inte dekrypteras')
  }, 60_000)

  it.each([
    ['saknad gräns i innehållstypen', 'Content-Type: multipart/mixed', 'Hej\r\n'],
    ['trasig base64', 'Content-Type: text/plain\r\nContent-Transfer-Encoding: base64', 'SGVq*!\r\n'],
    ['avbrutet mejl', 'Content-Type: multipart/mixed; boundary="prov"', '--prov\r\nContent-Type: text/plain\r\n\r\nHej'],
  ])('ger ett ärende för %s, och det går att avsluta', async (_label, headers, body) => {
    const mail = await fetchRaw(headers, body)
    await runJob()
    expect(await rows('select match_status from inbound_email_messages')).toEqual([{ match_status: 'mime_structure_quarantine' }])
    expect(await cases()).toMatchObject([{ mail, company_id: null, status: 'open', reason: 'Mejlets MIME-struktur kunde inte tolkas. Originalet är i karantän för granskning.' }])
    expect(await f3()).toEqual([])
    await reprocess(mail)
    expect(await cases()).toHaveLength(1)
    await concludeInUi(mail, 'done')
    expect((await cases()).map(item => item.status)).toEqual(['resolved'])
    expect(await f3()).toEqual([])
  }, 60_000)

  it('ger ett ärende utan miljö när mejlets miljö inte kan styrkas', async () => {
    const mail = await receive()
    await seed(`update inbound_email_messages set environment = 'test' where id = '${mail}'`)
    await reprocess(mail)
    expect(await cases()).toMatchObject([{ mail, company_id: null, status: 'open', environment: null, source_message_id: null,
      reason: 'Mejlet saknar ett läsbart Ediel-meddelande. Mejlets Ediel-miljö kunde inte styrkas. Kontrollera brevlådan.' }])
    expect(await messages()).toEqual([])
    expect(await page()).toContain(`href="/admin/inbound-mail/${mail}"`)
    expect(await f3()).toEqual([])
    // När miljön går att styrka får samma ärende sin diagnos.
    await seed(`update inbound_email_messages set environment = 'production' where id = '${mail}'`)
    await reprocess(mail)
    expect(await cases()).toMatchObject([{ status: 'open', environment: 'production', reason: 'Mejlet saknar ett läsbart Ediel-meddelande.', source_message_id: (await messages())[0].id }])
    expect(await f3()).toEqual([])
    await concludeInUi(mail, 'done')
    expect((await cases()).map(item => item.status)).toEqual(['resolved'])
  }, 60_000)

  it('ger ett ärende även när mejlet har för många bilagor', async () => {
    const mail = await receive()
    await attach(mail, 129, { filename: 'bilaga.txt', mime_type: 'text/plain', metadata: {} })
    await runJob()
    expect(await cases()).toMatchObject([{ mail, reason: 'Mail innehåller fler fysiska bilagor än den kompletta mottagningsgränsen.' }])
    expect(await f3()).toEqual([])
    // Diagnosens sida påstår inget om innehållet: mejlet lästes aldrig färdigt.
    stack.signIn(platform)
    expect(await messagePage((await messages())[0].id)).not.toContain('innehåller inget läsbart')
  }, 60_000)

  it('ger ett bolags mejl ett ärende i bolaget och inget utan bolag', async () => {
    const mail = await receive({ companyId: companyA })
    await runJob()
    expect(await cases()).toMatchObject([{ company_id: companyA, status: 'open', mail }])
    expect((await messages()).map(message => message.company_id)).toEqual([companyA])
    stack.signIn(platform)
    expect(await countUnattributedItems()).toBe(0)
    expect((await getCompanyActorConfiguration(companyA)).unresolvedInboundCount).toBe(1)
  }, 60_000)

  it('räknas inte som ett bolags omatchade post', async () => {
    await receive()
    await runJob()
    expect((await getCompanyActorConfiguration(companyA)).unresolvedInboundCount).toBe(0)
  }, 60_000)

  it('skapar inga ärenden för äldre post som redan är bedömd', async () => {
    const mail = await receive()
    await seed(`update inbound_email_messages set processing_status = 'manual_review', match_status = 'missing_payload' where id = '${mail}';
      update inbound_processing_jobs set status = 'manual_review' where inbound_email_message_id = '${mail}'`)
    await runJob()
    expect(await cases()).toEqual([])
    // Knappen för hand kan fortfarande lägga upp dem, ett per mejl.
    await ensureDiagnosticEdielMessagesForInboundEmails([mail])
    await ensureDiagnosticEdielMessagesForInboundEmails([mail])
    expect(await cases()).toHaveLength(1)
  }, 60_000)
})

describe('diagnosen är inget Ediel-meddelande', () => {
  it('tolkas aldrig, inte ens när innehållet liknar ett meddelande', async () => {
    const standard = (value: string) => value as unknown as Parameters<typeof parseCanonicalEdielPayload>[0]['standardHint']
    for (const hint of ['email', ' EMAIL ']) for (const rawPayload of [EDIFACT, '<x/>', 'a;b', null]) {
      expect(() => parseCanonicalEdielPayload({ rawPayload, direction: 'inbound', standardHint: standard(hint) })).toThrow('ediel_message_is_unreadable_mail')
    }
    expect(parseCanonicalEdielPayload({ rawPayload: EDIFACT, direction: 'inbound', standardHint: 'edifact' }).messageCode).toBe('Z04')
    expect(parseCanonicalEdielPayload({ rawPayload: EDIFACT, direction: 'inbound' }).messageCode).toBe('Z04')
  })

  it('kan inte räknas om eller besvaras, och sidan säger vad som går att göra', async () => {
    const mail = await receive({ companyId: companyA })
    await runJob()
    const [{ id: messageId }] = await messages()
    stack.signIn(operator, companyA)
    const form = new FormData()
    form.set('edielMessageId', messageId)
    await expect(recalculateInboundAckAction(form)).rejects.toThrow('Raden är ett mejl som mottagningen inte kunde läsa in, inte ett Ediel-meddelande.')
    await expect(evaluateInboundEdielRequest({ messageId, companyId: companyA })).rejects.toMatchObject({ code: 'ediel_message_is_unreadable_mail', status: 422 })
    expect(await rows('select 1 from ediel_message_events')).toEqual([])
    const html = await messagePage(messageId)
    expect(html).toContain('Det finns ingen kvittens att räkna om.')
    expect(html).toContain(`href="/admin/inbound-mail/${mail}"`)
    expect(html).not.toContain('Räkna om kvittens')
  }, 60_000)

  it.each([['utan bolag', undefined], ['i ett bolag', companyA]])('kan inte döljas %s: granskningen avslutas på mejlets sida', async (_label, companyId) => {
    await receive({ companyId })
    await runJob()
    const before = await rows('select * from ediel_messages')
    const [{ id: messageId }] = await messages()
    stack.signIn(operator, companyA)
    expect(await messagePage(messageId)).not.toContain('Dölj från arbetsvy')
    const form = new FormData()
    form.set('edielMessageId', messageId)
    await expect(cancelEdielMessageAction(form)).rejects.toThrow('Raden är ett mejl som mottagningen inte kunde läsa in. Avsluta granskningen på mejlets sida i stället.')
    expect(await rows('select * from ediel_messages')).toEqual(before)
    expect(await rows('select 1 from ediel_message_events')).toEqual([])
    expect(await f3()).toEqual([])
  }, 60_000)

  it('ett Ediel-meddelande kan fortfarande döljas', async () => {
    await seed(`insert into ediel_messages(id, company_id, direction, message_standard, message_family, message_code, environment, status) values ('${id(92)}', '${companyA}', 'inbound', 'edifact', 'OTHER', 'OTHER', 'production', 'received')`)
    stack.signIn(operator, companyA)
    expect(await messagePage(id(92))).toContain('Dölj från arbetsvy')
    const form = new FormData()
    form.set('edielMessageId', id(92))
    await cancelEdielMessageAction(form)
    expect((await messages()).map(message => message.status)).toEqual(['cancelled'])
  }, 60_000)

  it('återställs när mejlet behandlas igen om den doldes tidigare', async () => {
    const mail = await receive()
    await runJob()
    await seed("update ediel_messages set status = 'cancelled', processing_status = 'cancelled', failure_reason = 'Dold'")
    expect(await f3()).not.toEqual([])
    await reprocess(mail)
    expect(await rows('select status, processing_status, failure_reason from ediel_messages')).toEqual([{ status: 'failed', processing_status: 'missing_payload', failure_reason: 'Mejlet saknar ett läsbart Ediel-meddelande.' }])
    expect(await f3()).toEqual([])
  }, 60_000)

  it('plattformens hjälpare kan inte skriva över en rad som har ett bolag', () => {
    // En upsert möter bolagets rad på nyckeln och skulle nolla dess bolag. Den finns därför inte.
    expect(Object.keys(unattributedDb().from('ediel_messages')).sort()).toEqual(['insert', 'select', 'update'])
  })
})

describe('ett ärende som inte kan sparas', () => {
  it('räknas som misslyckat för det mejlet, stoppar inte de andra och skapas vid nästa körning', async () => {
    const broken = await receive(), other = await receive()
    await breakCase(broken)
    const run = await runJob()
    expect(run.result).toMatchObject({ processedJobs: 1, failedJobs: 1 })
    expect((await rows('select status, failed_jobs from ediel_inbound_poll_runs order by created_at desc limit 1'))[0]).toEqual({ status: 'warning', failed_jobs: 1 })
    expect((await cases()).map(item => item.mail)).toEqual([other])
    expect(await job(broken)).toMatchObject({ status: 'retry', attempts_count: 1 })
    expect(await job(other)).toMatchObject({ status: 'manual_review' })

    await repairCase()
    await seed(`update inbound_processing_jobs set updated_at = now() - interval '1 day', locked_at = null where inbound_email_message_id = '${broken}'`)
    await runJob()
    expect(await job(broken)).toMatchObject({ status: 'manual_review' })
    expect((await cases()).map(item => item.mail).sort()).toEqual([broken, other].sort())
    expect(await messages()).toHaveLength(2)
  }, 60_000)

  it('rapporteras av den manuella vägen och läks när den körs igen', async () => {
    const mail = await receive(), other = await receive()
    await seed(`update inbound_email_messages set processing_status = 'manual_review', match_status = 'missing_payload'`)
    await breakCase(mail)
    const failures: string[] = []
    await ensureDiagnosticEdielMessagesForInboundEmails([mail, other], undefined, failure => failures.push(failure))
    expect(failures).toEqual([`${mail}: unreadable_mail_case_not_saved`])
    expect((await cases()).map(item => item.mail)).toEqual([other])
    await repairCase()
    await ensureDiagnosticEdielMessagesForInboundEmails([mail, other], undefined, failure => failures.push(failure))
    expect(failures).toHaveLength(1)
    expect((await cases()).map(item => item.mail).sort()).toEqual([mail, other].sort())
  }, 60_000)
})

describe('avslut', () => {
  const resolve = concludeInUi
  it('stänger ärendet när granskningen avslutas och öppnar det inte igen av sig självt', async () => {
    const mail = await receive()
    await runJob()
    await resolve(mail, 'done')
    expect(await cases()).toMatchObject([{ status: 'resolved', resolution_status: 'manual_review_resolved', resolved_by: operator }])
    expect((await messages()).map(message => message.status)).toEqual(['cancelled'])
    await runJob()
    await ensureDiagnosticEdielMessagesForInboundEmails([mail])
    expect((await cases()).map(item => item.status)).toEqual(['resolved'])
    expect(await f3()).toEqual([])
  }, 60_000)

  it.each(['done', 'failed'])('går att öppna och avsluta igen efter %s', async next => {
    const mail = await receive()
    await runJob()
    await concludeInUi(mail, next)
    expect(await job(mail)).toMatchObject({ status: next })
    await reprocess(mail)
    expect(await cases()).toMatchObject([{ status: 'open', resolution_status: null }])
    expect(await job(mail)).toMatchObject({ status: 'manual_review' })
    await concludeInUi(mail, next)
    expect(await cases()).toMatchObject([{ status: 'resolved', resolution_status: 'manual_review_resolved' }])
    expect(await job(mail)).toMatchObject({ status: next })
    expect(await f3()).toEqual([])
  }, 60_000)

  it('går att avsluta när jobbet har gett upp efter fem försök, eller saknas', async () => {
    const mail = await receive(), withoutJob = await receive()
    await breakCase(mail)
    await seed(`update inbound_processing_jobs set attempts_count = 4 where inbound_email_message_id = '${mail}'; delete from inbound_processing_jobs where inbound_email_message_id = '${withoutJob}'`)
    await runJob()
    // Ärendet kunde inte sparas. Då får jobbet inte ge upp, annars syns mejlet ingenstans.
    expect(await job(mail)).toMatchObject({ status: 'retry', attempts_count: 5 })
    await repairCase()
    for (const item of [mail, withoutJob]) {
      await reprocess(item)
      await concludeInUi(item, 'done')
    }
    expect((await cases()).map(item => item.status)).toEqual(['resolved', 'resolved'])
  }, 60_000)

  it.each([true, false])('ett jobb som ger upp efter fem försök lämnar alltid ett öppet ärende, känd miljö: %s', async known => {
    const mail = await receive({ bodyText: EDIFACT, rawEdifactPayload: EDIFACT })
    await seed(`update inbound_processing_jobs set attempts_count = ${known ? 3 : 4} where inbound_email_message_id = '${mail}'`)
    const stop = known ? { table: 'inbound_ediel_parse_results', when: 'before insert' } : { table: 'inbound_email_messages', when: 'before update' }
    await stack.db().exec(`create or replace function public.prov_parse_stop() returns trigger language plpgsql as $f$ begin raise exception 'prov: avbruten'; end $f$;
      create trigger prov_parse_stop ${stop.when} on ${stop.table} for each row execute function public.prov_parse_stop()`)
    try {
      if (known) {
        await runJob()
        expect(await job(mail)).toMatchObject({ status: 'retry', attempts_count: 4 })
        expect((await cases()).filter(item => item.reason.startsWith('Mejlet kunde inte behandlas'))).toEqual([])
        await seed(`update inbound_processing_jobs set updated_at = now() - interval '1 day', locked_at = null`)
      }
      expect((await runJob()).result).toMatchObject({ failedJobs: 1 })
    } finally { await stack.db().exec(`drop trigger prov_parse_stop on ${stop.table}`) }
    expect((await cases()).filter(item => item.status === 'open' && item.mail === mail)).toEqual([expect.objectContaining({ company_id: null, reason: expect.stringMatching(/^Mejlet kunde inte behandlas efter 5 försök\./) })])
    await concludeInUi(mail, 'done')
    expect((await cases()).map(item => item.status)).toEqual(['resolved'])
  }, 60_000)

  it('den manuella hämtningen öppnar inget nytt ärende för en avslutad granskning, men väl för ett jobb som gav upp', async () => {
    const concluded = await receive(), gaveUp = await receive()
    await seed(`update inbound_email_messages set processing_status = 'manual_review', match_status = 'missing_payload';
      update inbound_processing_jobs set status = 'done', review_resolved_at = now(), review_resolution = 'Klar' where inbound_email_message_id = '${concluded}';
      update inbound_processing_jobs set status = 'failed', attempts_count = 5 where inbound_email_message_id = '${gaveUp}'`)
    await ensureDiagnosticEdielMessagesForInboundEmails([concluded, gaveUp])
    expect((await cases()).map(item => item.mail)).toEqual([gaveUp])
    expect(await job(concluded)).toMatchObject({ status: 'done' })
    await concludeInUi(gaveUp, 'done')
    expect((await cases()).map(item => item.status)).toEqual(['resolved'])
    expect(await f3()).toEqual([])
  }, 60_000)

  it.each([
    ['har för många bilagor', (mail: string) => attach(mail, 129, { filename: 'bilaga.txt', mime_type: 'text/plain', metadata: {} }), {}],
    ['har trasig MIME', async () => undefined, { bodyText: 'Content-Type: multipart/mixed\r\n\r\nHej' }],
  ] as const)('aviseringen om oklar part försvinner när mejlet %s och har sparad EDIFACT', async (_label, prepare, over) => {
    const mail = await receive({ ...over, rawEdifactPayload: EDIFACT })
    await prepare(mail)
    await runJob()
    stack.signIn(operator, companyA)
    expect(await listUnattributedNotices()).toMatchObject([{ reason: 'Mottagande part är oklar. Avgör vem originalet gäller.' }])
    await concludeInUi(mail, 'done')
    expect(await listUnattributedNotices()).toEqual([])
    expect(await countUnattributedItems()).toBe(0)
    expect(await cases()).toMatchObject([{ status: 'resolved', resolution_status: 'manual_review_resolved', resolved_by: operator }])
    expect(await f3()).toEqual([])
  }, 60_000)

  /** Ett läsbart mejl som bedömdes som oläsbart vid en tidigare körning. */
  const earlierUnreadable = async (rawEdifactPayload?: string) => {
    const mail = await receive({ bodyText: EDIFACT, rawEdifactPayload })
    await recordUnreadableInboundMail({ environment: 'production', attachments: [], mail: { id: mail, company_id: null, match_status: 'missing_payload' } })
    await seed(`update inbound_email_messages set processing_status = 'manual_review', match_status = 'missing_payload' where id = '${mail}'`)
    expect((await cases()).map(item => item.status)).toEqual(['open'])
    return mail
  }
  it('behåller ärendet när den nya behandlingen avbryts', async () => {
    const mail = await earlierUnreadable()
    await stack.db().exec(`create or replace function public.prov_parse_stop() returns trigger language plpgsql as $f$ begin raise exception 'prov: avbruten'; end $f$;
      create trigger prov_parse_stop before insert on inbound_ediel_parse_results for each row execute function public.prov_parse_stop()`)
    try { await runJob() } finally { await stack.db().exec('drop trigger prov_parse_stop on inbound_ediel_parse_results') }
    expect(await job(mail)).toMatchObject({ status: 'retry' })
    expect((await cases()).filter(item => item.issue_type === 'inbound_mail_processing_blocked').map(item => item.status)).toEqual(['open'])
  }, 60_000)

  it('stänger ärendet av sig självt när mejlet har blivit läsbart', async () => {
    await earlierUnreadable()
    await runJob()
    expect((await cases()).filter(item => item.issue_type === 'inbound_mail_processing_blocked')).toMatchObject([{ status: 'resolved', resolution_status: 'mail_became_readable' }])
    expect((await messages()).filter(message => message.message_standard === 'email').map(message => message.status)).toEqual(['cancelled'])
  }, 60_000)

  it('säger bara att parten är oklar när mejlet har blivit läsbart men saknar känt bolag', async () => {
    const mail = await earlierUnreadable(EDIFACT)
    const other = await receive({ bodyText: EDIFACT.replaceAll('PROV1', 'PROV2'), rawEdifactPayload: EDIFACT.replaceAll('PROV1', 'PROV2') })
    await runJob()
    const open = (await cases()).filter(item => item.status === 'open')
    const [healed] = open.filter(item => item.mail === mail), [fresh] = open.filter(item => item.mail === other)
    expect(open).toHaveLength(2)
    // Samma avisering som för ett mejl som var läsbart från början.
    expect(healed).toMatchObject({ reason: fresh.reason, issue_type: fresh.issue_type, source_message_id: fresh.source_message_id, environment: 'production' })
    expect(healed.reason).toBe('Mottagande part är oklar. Avgör vem originalet gäller.')
    stack.signIn(operator, companyA)
    const notices = await listUnattributedNotices()
    expect(notices.map(notice => notice.messageCode)).toEqual(['Z04', 'Z04'])
    expect(await page()).not.toContain('Mejlet saknar ett läsbart Ediel-meddelande.')
    expect((await f3()).filter(line => line.includes('ediel_unresolved_items'))).toEqual([])
  }, 60_000)

  it('ett mejl som bedömts klart som oläsbart får en öppen avisering när det blir läsbart men parten är oklar', async () => {
    const mail = await receive({ rawEdifactPayload: EDIFACT })
    await attach(mail, 129, { filename: 'bilaga.txt', mime_type: 'text/plain', metadata: {} })
    await runJob()
    await concludeInUi(mail, 'done')
    expect((await cases()).map(item => item.status)).toEqual(['resolved'])
    await seed(`delete from inbound_email_attachments where inbound_email_message_id = '${mail}'`)
    await reprocess(mail)
    expect((await cases()).filter(item => item.status === 'open')).toEqual([expect.objectContaining({ mail, resolution_status: null, resolved_by: null, reason: 'Mottagande part är oklar. Avgör vem originalet gäller.' })])
    stack.signIn(operator, companyA)
    expect(await listUnattributedNotices()).toHaveLength(1)
  }, 60_000)

  it('behåller ett öppet ärende när mejlet ska behandlas igen och fortfarande är oläsbart', async () => {
    const mail = await receive()
    await runJob()
    await resolve(mail, 'queued')
    expect((await cases()).map(item => item.status)).toEqual(['open'])
    await runJob()
    expect((await cases()).map(item => item.status)).toEqual(['open'])
  }, 60_000)
})

describe('veckokontrollen av bolagsgränserna', () => {
  it('godtar ärendet för ett oläsbart mejl, både öppet och avslutat', async () => {
    await receive()
    await runJob()
    expect(await cases()).toHaveLength(1)
    expect(await f3()).toEqual([])
    // Diagnoser som knappen skapade tidigare bär brevtexten, och ärendet saknar den direkta kopplingen till mejlet.
    await seed(`update ediel_messages set raw_payload = 'Hej, ett vanligt brev.', requires_contrl = true, validation_report = validation_report || '{"internetMessageId":"<a@example.invalid>","fromAddress":"avsandare@example.invalid","toAddress":null,"subject":"Prov","attachments":[{"filename":"a.txt","metadata":{}}]}';
      update ediel_unresolved_items u set inbound_email_message_id = null, raw_message_type = 'OTHER', extracted_identifiers = u.extracted_identifiers || jsonb_build_object('validationReport', (select m.validation_report from ediel_messages m))`)
    expect(await f3()).toEqual([])
    // Den tidigare automatiken noterade att den hoppade över mejlet.
    await seed(`insert into ediel_message_events(ediel_message_id, message_id, event_type, event_status, message, payload, event_payload) select m.id, m.id, 'manual_note', 'warning', 'Hoppades över.', p, p from ediel_messages m, (values ('{"direction":"inbound","standard":"email"}'::jsonb)) v(p)`)
    expect(await f3()).toEqual([])
  }, 60_000)

  it.each([
    ['en annan ediel-rad utan bolag', `insert into ediel_messages(id, direction, message_standard, message_family, message_code, environment) values ('${id(90)}', 'inbound', 'edifact', 'OTHER', 'OTHER', 'production')`, 'ediel_messages'],
    ['en diagnos utan befintligt mejl', 'delete from inbound_email_messages', 'ediel_messages'],
    ['en diagnos vars mejl har ett bolag', `update inbound_email_messages set company_id = '${companyA}'`, 'ediel_messages'],
    ['en diagnos i fel miljö', "update ediel_messages set environment = 'test'", 'ediel_messages'],
    ['en utgående rad', "update ediel_messages set direction = 'outbound'", 'ediel_messages'],
    ['en diagnos som pekar på ett annat bolag', `update ediel_messages set resolved_company_id = '${companyA}'`, 'ediel_messages'],
    ['en diagnos med ett Ediel-meddelande i innehållet', "update ediel_messages set raw_payload = 'UNB+UNOC:3+11111:ZZ+22222:ZZ+261222:0800+X'''", 'ediel_messages'],
    ['en diagnos med ett tolkat meddelande', `update ediel_messages set parsed_payload = '{"messageFamily":"PRODAT"}'`, 'ediel_messages'],
    ['en diagnos som namnger ett bolag i det tolkade innehållet', `update ediel_messages set parsed_payload = '{"companyId":"${companyA}"}'`, 'ediel_messages'],
    ['en diagnos med ett bolag i vägvalet', `update ediel_messages set routing_snapshot = '{"companyId":"${companyA}"}'`, 'ediel_messages'],
    ['en diagnos med ett bolag i metadata', `update ediel_messages set metadata = '{"companyId":"${companyA}"}'`, 'ediel_messages'],
    ['en diagnos med ett bolag i rapporten', `update ediel_messages set validation_report = validation_report || '{"companyId":"${companyA}"}'`, 'ediel_messages'],
    ['en diagnos med utbytets referens', "update ediel_messages set interchange_reference = 'PROV1'", 'ediel_messages'],
    ['en diagnos med transaktionens referens', "update ediel_messages set transaction_reference = 'PROV1'", 'ediel_messages'],
    ['en diagnos med extern referens', "update ediel_messages set external_reference = 'PROV1'", 'ediel_messages'],
    ['en diagnos med avsändarens underadress', "update ediel_messages set sender_sub_address = 'UTILTS'", 'ediel_messages'],
    ['en diagnos med en meddelandekod', "update ediel_messages set message_code = 'Z04'", 'ediel_messages'],
    ['en diagnos med en affärsprocess', "update ediel_messages set business_process = 'leverantorsbyte'", 'ediel_messages'],
    ['ett ärende av annan typ', "update ediel_unresolved_items set issue_type = 'tenant_not_found'", 'ediel_unresolved_items'],
    ['ett ärende som namnger ett annat mejl', `update ediel_unresolved_items set extracted_identifiers = '{"inboundEmailMessageId":"${id(91)}"}'`, 'ediel_unresolved_items'],
    ['ett ärende utan diagnos', 'update ediel_unresolved_items set source_message_id = null', 'ediel_unresolved_items'],
    ['ett ärende i fel miljö', "update ediel_unresolved_items set environment = 'test'", 'ediel_unresolved_items'],
    ['ett ärende som föreslår ett bolag', `update ediel_unresolved_items set suggested_company_id = '${companyA}'`, 'ediel_unresolved_items'],
    ['ett ärende med möjliga bolag', `update ediel_unresolved_items set candidate_company_ids = array['${companyA}']::uuid[]`, 'ediel_unresolved_items'],
    ['ett ärende med föreslagna träffar', `update ediel_unresolved_items set suggested_matches = '[{"companyId":"${companyA}","score":0.9}]'`, 'ediel_unresolved_items'],
    ['ett ärende med ett Ediel-meddelande i innehållet', "update ediel_unresolved_items set raw_payload = 'UNB+UNOC:3+11111:ZZ+22222:ZZ+261222:0800+X'''", 'ediel_unresolved_items'],
    ['ett ärende med en avsändare', "update ediel_unresolved_items set raw_sender = '11111'", 'ediel_unresolved_items'],
    ['ett ärende med en mottagare', "update ediel_unresolved_items set raw_receiver = '22222'", 'ediel_unresolved_items'],
    ['ett ärende med en underadress', "update ediel_unresolved_items set parsed_subaddress = 'UTILTS'", 'ediel_unresolved_items'],
    ['ett ärende med utbytets referens', "update ediel_unresolved_items set raw_interchange_reference = 'PROV1'", 'ediel_unresolved_items'],
    ['ett ärende som namnger ett bolag bland uppgifterna', `update ediel_unresolved_items set extracted_identifiers = extracted_identifiers || '{"companyId":"${companyA}"}'`, 'ediel_unresolved_items'],
    ['ett ärende med ett känt meddelande', "update ediel_unresolved_items set message_family = 'PRODAT', message_code = 'Z04'", 'ediel_unresolved_items'],
    ['ett ärende utan miljö som ändå har en diagnos', 'update ediel_unresolved_items set environment = null', 'ediel_unresolved_items'],
    ['ett ärende utan miljö och diagnos för ett mejl med bolag', `update ediel_unresolved_items set environment = null, source_message_id = null; delete from ediel_messages; update inbound_email_messages set company_id = '${companyA}'`, 'ediel_unresolved_items'],
    ['ett ärende utan miljö och diagnos med en avsändare', "update ediel_unresolved_items set environment = null, source_message_id = null, raw_sender = '11111'; delete from ediel_messages", 'ediel_unresolved_items'],
    ['ett ärende utan miljö, diagnos och mejl', 'update ediel_unresolved_items set environment = null, source_message_id = null; delete from ediel_messages; delete from inbound_email_messages', 'ediel_unresolved_items'],
    ['en kvittenshändelse på diagnosen', "insert into ediel_message_events(ediel_message_id, event_type) select id, 'contrl_sent' from ediel_messages", 'ediel_message_events'],
    ['en händelse om att diagnosen dolts', "insert into ediel_message_events(ediel_message_id, event_type) select id, 'cancelled' from ediel_messages", 'ediel_message_events'],
    ['en anteckning med andra uppgifter', `insert into ediel_message_events(ediel_message_id, event_type, event_status, payload) select id, 'manual_note', 'warning', '{"companyId":"${companyA}"}' from ediel_messages`, 'ediel_message_events'],
  ])('ger rött för %s', async (_label, change, table) => {
    await receive()
    await runJob()
    await seed(change)
    expect((await f3()).join('\n')).toContain(`F-3: tenant table ${table} holds 1 row(s) with no company_id`)
  }, 60_000)
})
