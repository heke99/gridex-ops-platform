// r4456: 0.4
// Ett mejl som inte går att läsa och saknar känt bolag ska ge exakt ett synligt ärende, även när
// posten hämtas av jobbet. Riktig jobbrutt, motor, processor, sidor, klienter, RLS och databas
// (supabase/schema.sql i PGlite), och den riktiga veckokontrollen. Endast syntetiska uppgifter.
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
import { recalculateInboundAckAction } from '@/app/admin/ediel/actions'
import { resolveInboundManualReviewAction } from '@/app/admin/inbound-mail/actions'
import { parseCanonicalEdielPayload } from '@/lib/ediel/core/canonicalMessage'
import { evaluateInboundEdielRequest } from '@/lib/ediel/inboundRequestAutomation'
import { storeInboundEmail } from '@/lib/inbound-mail/edielMailboxPoller'
import { ensureDiagnosticEdielMessagesForInboundEmails } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import { recordUnreadableInboundMail } from '@/lib/inbound-mail/unreadableMailCase'
import { countUnattributedItems, listUnattributedCases } from '@/lib/ediel/operations/unattributedNotices'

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
async function receive(over: { bodyText?: string; companyId?: string } = {}) {
  serial += 1
  const bodyText = over.bodyText ?? `Hej, här kommer ett vanligt brev nummer ${serial}.`
  const messageId = `<prov-${serial}@example.invalid>`
  const stored = await storeInboundEmail({
    mailboxId: mailbox, companyId: over.companyId ?? null, environment: 'production', internetMessageId: messageId,
    fromAddress: 'avsandare@example.invalid', toAddress: 'ediel@example.invalid', subject: 'Prov', receivedAt: '2026-12-22T08:00:00.000Z',
    rawEmail: ['From: avsandare@example.invalid', 'To: ediel@example.invalid', 'Subject: Prov', `Message-ID: ${messageId}`, 'Content-Type: text/plain; charset=utf-8', '', bodyText, ''].join('\r\n'),
    bodyText, attachments: [],
  } as unknown as Parameters<typeof storeInboundEmail>[0])
  return stored.id
}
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
const page = async () => renderToStaticMarkup(await (await import('@/app/admin/ediel/unresolved/page')).default({}) as ReactElement)

beforeAll(async () => {
  vi.stubEnv('CRON_SECRET', 'prov')
  await stack.start(async db => {
    await db.exec(`set session_replication_role = replica;
insert into public.companies(id, name, status, lifecycle_status, is_active) values ('${companyA}', 'Bolag Alfa', 'active', 'active', true);
insert into auth.users(id, email_confirmed_at) select u::uuid, now() from unnest(array['${platform}','${member}','${actor}','${operator}']) u;
insert into public.user_profiles(id, user_status) select u::uuid, 'active' from unnest(array['${platform}','${member}','${actor}','${operator}']) u;
insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values ('${companyA}', '${member}', 'admin', 'active', true, now()), ('${companyA}', '${operator}', 'admin', 'active', true, now());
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
    await expect(page()).rejects.toThrow()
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
    expect(automation).toMatch(/>Unresolved<\/p><p[^>]*>0</)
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

  it('säger varför när mejlet inte kunde dekrypteras', async () => {
    const mail = await receive()
    await attach(mail, 1, { filename: 'smime.p7m', mime_type: 'application/pkcs7-mime', metadata: { securityStatus: 'decrypt_failed', smimeValidationError: 'certifikatet saknas' } })
    await runJob()
    expect(await cases()).toMatchObject([{ mail, reason: 'Mejlet kunde inte dekrypteras (S/MIME): certifikatet saknas' }])
    expect(await rows('select processing_status from ediel_messages')).toEqual([{ processing_status: 'smime_decrypt_failed' }])
    expect(await f3()).toEqual([])
  }, 60_000)

  it('ger ett ärende även när mejlet har för många bilagor', async () => {
    const mail = await receive()
    await attach(mail, 129, { filename: 'bilaga.txt', mime_type: 'text/plain', metadata: {} })
    await runJob()
    expect(await cases()).toMatchObject([{ mail, reason: 'Mail innehåller fler fysiska bilagor än den kompletta mottagningsgränsen.' }])
    expect(await f3()).toEqual([])
  }, 60_000)

  it('ger ett bolags mejl ett ärende i bolaget och inget utan bolag', async () => {
    const mail = await receive({ companyId: companyA })
    await runJob()
    expect(await cases()).toMatchObject([{ company_id: companyA, status: 'open', mail }])
    expect((await messages()).map(message => message.company_id)).toEqual([companyA])
    stack.signIn(platform)
    expect(await countUnattributedItems()).toBe(0)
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
    await expect(recalculateInboundAckAction(form)).rejects.toThrow('Mejlet innehåller inget läsbart Ediel-meddelande.')
    await expect(evaluateInboundEdielRequest({ messageId, companyId: companyA })).rejects.toMatchObject({ code: 'ediel_message_is_unreadable_mail', status: 422 })
    expect(await rows('select 1 from ediel_message_events')).toEqual([])
    const html = renderToStaticMarkup(await (await import('@/app/admin/ediel/messages/[id]/page')).default({ params: Promise.resolve({ id: messageId }), searchParams: Promise.resolve({}) } as never) as ReactElement)
    expect(html).toContain('Det finns ingen kvittens att räkna om.')
    expect(html).toContain(`href="/admin/inbound-mail/${mail}"`)
    expect(html).not.toContain('Räkna om ACK / runtime')
  }, 60_000)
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
  const resolve = async (mail: string, next: string) => {
    stack.signIn(operator, companyA)
    const form = new FormData()
    form.set('job_id', (await rows<{ id: string }>('select id from inbound_processing_jobs where inbound_email_message_id = $1', [mail]))[0].id)
    form.set('inbound_email_message_id', mail); form.set('resolution', 'Kontrollerat i provet'); form.set('next_status', next)
    await resolveInboundManualReviewAction(form)
  }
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

  /** Ett läsbart mejl som bedömdes som oläsbart vid en tidigare körning. */
  const earlierUnreadable = async () => {
    const mail = await receive({ bodyText: EDIFACT })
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
    await seed("update ediel_messages set raw_payload = 'Hej, ett vanligt brev.'; update ediel_unresolved_items set inbound_email_message_id = null")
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
    ['ett ärende av annan typ', "update ediel_unresolved_items set issue_type = 'tenant_not_found'", 'ediel_unresolved_items'],
    ['ett ärende som namnger ett annat mejl', `update ediel_unresolved_items set extracted_identifiers = '{"inboundEmailMessageId":"${id(91)}"}'`, 'ediel_unresolved_items'],
    ['ett ärende utan diagnos', 'update ediel_unresolved_items set source_message_id = null', 'ediel_unresolved_items'],
    ['ett ärende i fel miljö', "update ediel_unresolved_items set environment = 'test'", 'ediel_unresolved_items'],
    ['ett ärende som föreslår ett bolag', `update ediel_unresolved_items set suggested_company_id = '${companyA}'`, 'ediel_unresolved_items'],
  ])('ger rött för %s', async (_label, change, table) => {
    await receive()
    await runJob()
    await seed(change)
    expect((await f3()).join('\n')).toContain(`F-3: tenant table ${table} holds 1 row(s) with no company_id`)
  }, 60_000)
})
