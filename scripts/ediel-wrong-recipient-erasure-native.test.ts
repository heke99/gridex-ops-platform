// r4456: SV.11, IN.09
// Tömningen på riktig Postgres: verkliga ägare, roller, spärrar och PostgREST. Bara påhittade uppgifter, och ingenting sänds.
import { spawn } from 'node:child_process'
import { DB } from './helpers/utiltsConsumptionNativeSql'
import { nativeLockProcess, nativeLockProcessEnv } from './helpers/native-lock-process'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { eraseAnsweredWrongRecipientContent, readWrongRecipientErasureSetting, saveWrongRecipientErasureSetting } from '@/lib/ediel/operations/wrongRecipientErasure'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'
import type { EdielMailboxRow } from '@/lib/inbound-mail/edielMailboxPoller.part-1'
import { storeMailboxFetchMessage } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import { supabaseService } from '@/lib/supabase/service'
import { decisionNativeSql as sql, decisionUser, literal } from './helpers/ediel-decision-original-native-fixture'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))

const SENDER = '7350000000001', WRONG = '7300000000099'
const company = randomUUID(), other = randomUUID(), mailboxId = randomUUID()
const list = <T,>(query: string) => sql<T[]>(`SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]') FROM (${query}) q`)
let operator = '', outsider = '', receiver = '', settingAtBirth: unknown

beforeAll(async () => {
  settingAtBirth = list('SELECT enabled, updated_by FROM public.ediel_wrong_recipient_erasure_settings')
  sql(`INSERT INTO public.companies(id,name,status) VALUES(${literal(company)},'PROV tekniskt bolag','active'),(${literal(other)},'PROV annat bolag','active')`)
  operator = (await decisionUser(company, ['communication.read', 'communication.write', 'communication.send', 'ediel.send'], randomUUID() + 'Aa1!')).id
  outsider = (await decisionUser(other, ['communication.write'], randomUUID() + 'Aa1!')).id
  sql(`INSERT INTO public.admin_users(user_id,role,is_active) VALUES(${literal(operator)},'super_admin',true)`)
  receiver = sql<string>(`SELECT to_jsonb(min(n)::text) FROM generate_series(50000,59999) n WHERE NOT EXISTS(SELECT FROM public.tenant_actor_identifiers WHERE identifier_value=n::text)
    AND NOT EXISTS(SELECT FROM public.platform_actor_identifiers WHERE identifier_value=n::text)`)
  const route = (family: string) => {
    const id = randomUUID()
    return `INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,environment_type,target_system,target_email,is_active)
      VALUES(${literal(id)},${literal(company)},'PROV ${family}','ediel_ack','production','production_ediel','sender@example.invalid',true);
      INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,environment,is_active,is_enabled,message_family,business_code,sender_ediel_id,sender_sub_address,receiver_ediel_id,application_reference,mailbox,smtp_host,smtp_port)
      VALUES(${literal(company)},${literal(id)},'production',true,true,'${family}','${family}',${literal(receiver)},'SUB1','${SENDER}','23-DDQ-PRODAT','ediel@example.invalid','smtp.example.invalid',465);`
  }
  sql(`INSERT INTO public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      VALUES(${literal(company)},'production',${literal(operator)},'EdielId',${literal(receiver)},now()-interval '9 days');
    INSERT INTO public.ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,mailbox_type,is_active,is_shared_platform_mailbox)
      VALUES(${literal(mailboxId)},NULL,'production','PROV Ediel','ediel@example.invalid','shared',true,true);
    ${route('CONTRL')} ${route('APERAK')}`)
  // Utgåvan med svarsregeln publiceras av samlingen. Här publiceras den bara i den tillfälliga provdatabasen.
  const generator = createRequire(import.meta.url)('./generate-ediel-rule-edition-sql.cjs') as { buildEdition: (root: string) => { sourceSha256: string }; renderBlock: (edition: unknown) => string }
  sql(`SET client_min_messages=warning;BEGIN;${generator.renderBlock(generator.buildEdition(process.cwd()))}\nCOMMIT;`)
  for (const [key, value] of Object.entries({ EDIEL_EMAIL_PROVIDER: 'strato', EMAIL_PROVIDER: 'resend', EDIEL_SMTP_FROM: 'ediel@example.invalid', EDIEL_SMTP_HOST: 'smtp.example.invalid',
    EDIEL_SMTP_PORT: '465', EDIEL_SMTP_USER: 'fixture', EDIEL_SMTP_PASS: 'fixture' })) vi.stubEnv(key, value)
}, 180_000)
afterEach(async () => {
  expect(delivery).not.toHaveBeenCalled()
  await saveWrongRecipientErasureSetting({ enabled: false, reason: 'Provet är klart', actorUserId: operator })
})

const setting = (enabled: boolean) => saveWrongRecipientErasureSetting({ enabled, reason: 'Prov i tillfällig databas', actorUserId: operator })
const answersOf = (source: string) => `ediel_message_id IN(SELECT id FROM public.ediel_messages WHERE direction='outbound' AND related_message_id=${literal(source)})`
const sent = (source: string) => sql(`BEGIN;ALTER TABLE public.ediel_outbox DISABLE TRIGGER USER;UPDATE public.ediel_outbox SET status='sent',sent_at=now() WHERE ${answersOf(source)};
  ALTER TABLE public.ediel_outbox ENABLE TRIGGER USER;ALTER TABLE public.ediel_messages DISABLE TRIGGER USER;UPDATE public.ediel_messages SET message_sent_at=now(),status='sent' WHERE direction='outbound' AND related_message_id=${literal(source)};
  ALTER TABLE public.ediel_messages ENABLE TRIGGER USER;COMMIT;`)
/** Tabellerna där anläggningen fortfarande går att läsa, i hela databasen: i klartext, base64 (alla lägen) och hex. */
const traces = (object: string) => {
  const forms = [object, Buffer.from(object).toString('hex'), ...[0, 1, 2].map(pad => Buffer.from('x'.repeat(pad) + object).toString('base64').slice(pad ? 4 : 0, -4))]
  return sql<string[]>(`CREATE TEMP TABLE found(t text);DO $$DECLARE r record;hit boolean;BEGIN
  FOR r IN SELECT format('%I.%I',n.nspname,c.relname) t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r' AND c.relpersistence='p' AND (n.nspname IN('public','storage','auth') OR n.nspname LIKE 'gridex%') LOOP
    EXECUTE format('SELECT EXISTS(SELECT FROM %s x WHERE to_jsonb(x)::text ~ %L)',r.t,'${forms.map(form => form.replace(/[+]/g, '[+]')).join('|')}') INTO hit;IF hit THEN INSERT INTO found VALUES(r.t);END IF;
  END LOOP;END$$;SELECT coalesce(jsonb_agg(t ORDER BY t),'[]') FROM found`)
}
type LogRow = { id: string; entity_type: string; entity_id: string; old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null } & Record<string, unknown>
const log = (where = "l.entity_type IN ('ediel_messages','prov')") => new Map(list<{ l: LogRow }>(`SELECT to_jsonb(l) l FROM public.audit_logs l WHERE ${where}`).map(({ l }) => [l.id, l]))

async function answered(extra = '') {
  const ref = randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(), object = `735999${String(Date.now()).slice(-6)}${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`
  const wire = ["UNA:+.? '", `UNB+UNOC:3+${SENDER}:14+${receiver}:ZZ:SUB1+261210:1000+${ref}++23-DDQ-PRODAT'`, "UNH+M1+PRODAT:D:97A:UN:E2SE6A'", `BGM+Z04+DOC${ref}+9'`, "DTM+137:202612101000:203'",
    `NAD+FR+${SENDER}:160:SVK+++++++SE'`, `NAD+DO+${WRONG}:160:SVK+++++++SE'`, `LIN+1++${object}:::9'`, "RFF+LI:OBJ1'", "UNT+8+M1'", `UNZ+1+${ref}'`].join('')
  const mailbox = sql<EdielMailboxRow>(`SELECT to_jsonb(m) FROM public.ediel_mailboxes m WHERE id=${literal(mailboxId)}`)
  const stored = await storeMailboxFetchMessage({ mailbox, actorUserId: operator, message: { internalDate: new Date(),
    source: Buffer.from(`From: sender@example.invalid\r\nTo: ediel@example.invalid\r\nMessage-ID: <${ref}@example.invalid>\r\nMIME-Version: 1.0\r\n${extra ? `Content-Type: multipart/mixed; boundary="b1"\r\n\r\n--b1\r\nContent-Type: text/plain\r\n\r\n${extra}\r\n--b1\r\nContent-Type: application/edifact\r\n\r\n${wire}\r\n--b1--\r\n` : `Content-Type: application/edifact\r\n\r\n${wire}`}`) } })
  expect(await processInboundEmailMessage({ inboundEmailMessageId: stored.id, actorUserId: operator })).toMatchObject({ status: 'manual_review', companyId: null })
  const [original] = list<{ id: string }>(`SELECT id FROM public.ediel_messages WHERE inbound_email_message_id=${literal(stored.id)} AND direction='inbound'`)
  await processInboundEdielMessage({ actorUserId: operator, edielMessageId: original.id })
  const answers = list<{ message_family: string; ack_outcome: string; company_id: string }>(`SELECT message_family, ack_outcome, company_id FROM public.ediel_messages WHERE related_message_id=${literal(original.id)} AND direction='outbound' ORDER BY 1`)
  const why = JSON.stringify({ answers, decision: await supabaseService.rpc('ediel_decide_prodat_wrong_recipient_v1' as never, { p_source_message_id: original.id, p_actor_user_id: operator } as never).then(({ data, error }) => error?.message ?? data),
    events: list(`SELECT event_type, event_status, message FROM public.ediel_message_events WHERE ediel_message_id=${literal(original.id)} ORDER BY created_at`), cases: list(`SELECT issue_type, status, reason FROM public.ediel_unresolved_items WHERE source_message_id=${literal(original.id)}`) })
  expect(answers.map(item => `${item.message_family} ${item.company_id === company}`), why).toEqual(['APERAK true', 'CONTRL true'])
  expect(answers[0].ack_outcome).toBe('negative')
  return { id: original.id, mail: stored.id, object, wire }
}

describe('SV.11 tömning efter sänt svar, riktig databas', () => {
  it('är av från början och kan bara slås på av en plattformsadministratör', async () => {
    expect(settingAtBirth).toEqual([{ enabled: false, updated_by: null }])
    expect(await saveWrongRecipientErasureSetting({ enabled: true, reason: 'Prov i tillfällig databas', actorUserId: outsider })).toBe('not_saved')
    expect(await readWrongRecipientErasureSetting()).toMatchObject({ enabled: false })
    const message = await answered()
    sent(message.id)
    expect(await eraseAnsweredWrongRecipientContent()).toEqual({ erased: 0 })
    expect(traces(message.object)).toContain('public.ediel_messages')
  })

  it('tömmer bara det besvarade meddelandet, och en andra körning gör inget mer', async () => {
    const done = await answered(), waiting = await answered()
    sent(done.id)
    expect(await setting(true)).toBe('saved')
    expect((await eraseAnsweredWrongRecipientContent()).erased).toBeGreaterThanOrEqual(1)
    expect(traces(done.object)).toEqual([])
    expect(traces(waiting.object)).toContain('public.ediel_messages')
    expect(list(`SELECT raw_payload, immutable_payload_hash IS NOT NULL hash FROM public.ediel_messages WHERE id=${literal(done.id)}`)).toEqual([{ raw_payload: null, hash: true }])
    expect(await eraseAnsweredWrongRecipientContent()).toEqual({ erased: 0 })
  })

  it('spärrarna släpper inte igenom en tömning utan kvitto eller en ändring av ett tömt original', async () => {
    const message = await answered()
    const empty = `UPDATE public.ediel_messages SET raw_payload=NULL,parsed_payload='{}',validation_report='{}' WHERE id=${literal(message.id)}`
    expect(() => sql(empty)).toThrow()
    sent(message.id)
    expect(await setting(true)).toBe('saved')
    expect((await eraseAnsweredWrongRecipientContent()).erased).toBeGreaterThanOrEqual(1)
    expect(() => sql(`UPDATE public.ediel_messages SET raw_payload='x' WHERE id=${literal(message.id)}`)).toThrow()
    expect(() => sql(`DELETE FROM public.ediel_messages WHERE id=${literal(message.id)}`)).toThrow()
  })

  it('tar bort innehållet ur ändringsloggen men behåller raderna, och andras rader är identiska', async () => {
    const done = await answered(), waiting = await answered()
    sql(`INSERT INTO public.audit_logs(company_id,entity_type,entity_id,action,old_values,system_actor) VALUES(${literal(other)},'ediel_messages',${literal(randomUUID())},'prov','{"raw_payload":"annat bolag"}','prov'),
      (NULL,'prov',${literal(done.id)},'prov','{"raw_payload":"annan tabell"}','prov')`)
    sent(done.id)
    expect(await setting(true)).toBe('saved')
    const before = log()
    // Två körningar samtidigt ger samma resultat som en.
    const runs = await Promise.all([eraseAnsweredWrongRecipientContent(), eraseAnsweredWrongRecipientContent()])
    expect(runs[0].erased + runs[1].erased).toBe(1)
    const after = log(), strip = (values: LogRow['old_values']) => values && { ...values, raw_payload: 0, parsed_payload: 0, validation_report: 0 }
    const sha = createHash('sha256').update(done.wire).digest('hex')
    let copies = 0
    for (const [id, row] of before) {
      const now = after.get(id)!
      if (row.entity_type !== 'ediel_messages' || row.entity_id !== done.id) { expect(now).toEqual(row); continue }
      expect({ ...now, old_values: strip(now.old_values), new_values: strip(now.new_values) }).toEqual({ ...row, old_values: strip(row.old_values), new_values: strip(row.new_values) })
      for (const values of [now.old_values, now.new_values]) if (values) { expect(values.raw_payload).toMatchObject({ removed: true, rule: 'SV.11', sha256: sha }); copies += 1 }
    }
    expect(copies).toBeGreaterThan(0)
    expect(traces(done.object)).toEqual([])
    expect(traces(waiting.object)).toContain('public.audit_logs')
    expect(await eraseAnsweredWrongRecipientContent()).toEqual({ erased: 0 })
    expect(log()).toEqual(after)
  })

  it('rullar tillbaka allt när loggen nekar mitt i', async () => {
    const message = await answered()
    sent(message.id)
    expect(await setting(true)).toBe('saved')
    const state = () => [[...log(`l.entity_id=${literal(message.id)}`).values()], list(`SELECT raw_payload FROM public.ediel_messages WHERE id=${literal(message.id)}`), list(`SELECT raw_email FROM public.inbound_email_messages WHERE id=${literal(message.mail)}`),
      list(`SELECT * FROM gridex_unattributed_intake.wrong_recipient_erasures WHERE source_message_id=${literal(message.id)}`)]
    const before = state()
    sql(`CREATE FUNCTION public.prov_stopp() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'prov_stopp'; END $$;CREATE TRIGGER prov_stopp BEFORE UPDATE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.prov_stopp()`)
    try { expect(await eraseAnsweredWrongRecipientContent()).toEqual({ erased: 0 }) } finally { sql('DROP TRIGGER prov_stopp ON public.audit_logs;DROP FUNCTION public.prov_stopp()') }
    expect(state()).toEqual(before)
    expect(await eraseAnsweredWrongRecipientContent()).toEqual({ erased: 1 })
    expect(traces(message.object)).toEqual([])
  })

  it('ny körad väntar på en samtidig tömning och ser kvittot när låset släpps', async () => {
    const message = await answered(), name = 'erasure-' + randomUUID()
    sent(message.id)
    expect(await setting(true)).toBe('saved')
    const [reply] = list<{ id: string; route_profile_id: string }>(`SELECT id, route_profile_id FROM public.ediel_messages
      WHERE company_id=${literal(company)} AND related_message_id=${literal(message.id)} AND message_family='APERAK'`)
    const writer = spawn('psql', [DB, '-XAtq', '-v', 'ON_ERROR_STOP=1'], { env: { ...nativeLockProcessEnv(), PGAPPNAME: name } })
    const lock = nativeLockProcess(writer, { marker: 'ERASED', markerError: 'erasure_not_observed' })
    try {
      writer.stdin.write(`BEGIN; SET LOCAL ROLE service_role;
        SELECT public.ediel_erase_wrong_recipient_content_v1(25);
        RESET ROLE; SELECT 'ERASED' FROM gridex_unattributed_intake.wrong_recipient_erasures
        WHERE source_message_id=${literal(message.id)};\n`)
      await lock.ready
      const insert = supabaseService.from('ediel_outbox').insert({ company_id: company, ediel_message_id: reply.id,
        message_family: 'APERAK', environment: 'production', route_profile_id: reply.route_profile_id,
        status: 'queued', lock_key: randomUUID() }).select('status,blocked_reason').single().then(value => value)
      const blocked = () => sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM pg_stat_activity w, pg_stat_activity r
        WHERE w.application_name=${literal(name)} AND w.pid=ANY(pg_blocking_pids(r.pid)) AND r.query ILIKE '%ediel_outbox%'))`)
      const until = Date.now() + 5000
      while (!blocked() && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 25))
      expect(blocked()).toBe(true)
      await lock.release('COMMIT')
      const result = await insert
      expect(result.error).toBeNull()
      expect(result.data).toEqual({ status: 'blocked', blocked_reason: 'ediel_wrong_recipient_answer_already_sent' })
    } finally { await lock.dispose() }
  }, 30_000)

  it('körad och svar går att uppdatera efter tömningen, men svaret kan inte köas igen och kvittot inte ändras', async () => {
    const message = await answered()
    sent(message.id)
    expect(await setting(true)).toBe('saved')
    expect((await eraseAnsweredWrongRecipientContent()).erased).toBe(1)
    const outbox = (status: string) => sql(`UPDATE public.ediel_outbox SET status='${status}' WHERE ${answersOf(message.id)}`)
    for (const status of ['delivery_uncertain', 'failed', 'superseded', 'sent']) expect(() => outbox(status), status).not.toThrow()
    for (const status of ['draft', 'prepared', 'queued', 'sending']) {
      outbox(status)
      expect(list(`SELECT status, blocked_reason, blocked_at IS NOT NULL AS timed FROM public.ediel_outbox
        WHERE company_id=${literal(company)} AND ${answersOf(message.id)}`), status)
        .toEqual(Array(2).fill({ status: 'blocked', blocked_reason: 'ediel_wrong_recipient_answer_already_sent', timed: true }))
    }
    expect(list(`SELECT company_id, status FROM public.ediel_manual_review_items
      WHERE issue_type='ediel_wrong_recipient_answer_already_sent' AND ${answersOf(message.id)}`))
      .toEqual(Array(2).fill({ company_id: company, status: 'open' }))
    // Samma väg som driften: tjänsterollen.
    for (const family of ['APERAK', 'CONTRL']) {
      const { error } = await supabaseService.from('ediel_messages').update({ contrl_status: 'received', status: 'acknowledged' } as never).eq('related_message_id', message.id).eq('message_family', family)
      expect(error?.message ?? null, family).toBeNull()
      expect(() => sql(`UPDATE public.ediel_messages SET receiver_email='annan@example.invalid' WHERE related_message_id=${literal(message.id)} AND message_family='${family}'`), family).toThrow()
    }
    for (const change of ['UPDATE gridex_unattributed_intake.wrong_recipient_erasures SET payload_sha256=repeat(\'0\',64)', 'DELETE FROM gridex_unattributed_intake.wrong_recipient_erasures', 'TRUNCATE gridex_unattributed_intake.wrong_recipient_erasures']) {
      expect(() => sql(change), change).toThrow('ediel_wrong_recipient_receipt_immutable')
    }
  })

  it('ett mejl med annat innehåll, eller till en mottagare som har blivit vår, ligger kvar och blir ett ärende', async () => {
    const letter = await answered('Avtal mellan parterna'), ours = await answered()
    sent(letter.id)
    expect(await setting(true)).toBe('saved')
    expect(await eraseAnsweredWrongRecipientContent()).toEqual({ erased: 0 })
    sql(`UPDATE public.companies SET production_ediel_id='${WRONG}' WHERE id=${literal(other)}`)
    try { sent(ours.id); expect(await eraseAnsweredWrongRecipientContent()).toEqual({ erased: 0 }) } finally { sql(`UPDATE public.companies SET production_ediel_id=NULL WHERE id=${literal(other)}`) }
    for (const message of [letter, ours]) {
      expect(traces(message.object)).toContain('public.ediel_messages')
      expect(list(`SELECT status FROM public.ediel_unresolved_items WHERE issue_type='ediel_wrong_recipient_mail_kept' AND inbound_email_message_id=${literal(message.mail)}`)).toEqual([{ status: 'open' }])
    }
  })

  it('ingen annan väg till loggen har öppnats', async () => {
    const message = await answered()
    for (const role of ['anon', 'authenticated', 'gridex_ediel_retention_owner']) {
      expect(() => sql(`BEGIN;SET LOCAL ROLE ${role};UPDATE public.audit_logs SET old_values=NULL WHERE entity_id=${literal(message.id)};COMMIT;`), role).toThrow()
    }
    for (const role of ['anon', 'authenticated', 'service_role', 'gridex_ediel_retention_owner']) {
      expect(() => sql(`BEGIN;SET LOCAL ROLE ${role};SELECT to_jsonb(gridex_unattributed_intake.redact_wrong_recipient_log_v1(${literal(message.id)}));COMMIT;`), role).toThrow()
    }
    // Inte ens ägaren kan rensa utan kvitto.
    expect(() => sql(`SELECT to_jsonb(gridex_unattributed_intake.redact_wrong_recipient_log_v1(${literal(message.id)}))`)).toThrow('ediel_wrong_recipient_log_receipt_required')
    expect(sql(`SELECT to_jsonb(count(*)) FROM pg_trigger WHERE tgrelid='public.audit_logs'::regclass AND NOT tgisinternal AND tgenabled='O'`)).toBe(3)
  })
})
