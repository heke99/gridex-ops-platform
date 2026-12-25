// r4456: NY.55, C07, TR.12, TR.14, TR.15
// Larm för egna certifikat med berörda bolag, och för meddelanden som hålls för mottagarens certifikat. Larmcronen, larmkön och
// utkorgen körs mot hela schemat i PGlite. Bara leverantören av e-post är utbytt.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

type Mail = { to: string; subject: string; text: string; html: string }
const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'avsandare@example.invalid'
  process.env.NEXT_PUBLIC_APP_URL = 'https://ops.example.invalid'
  process.env.CRON_SECRET = 'secret'
  return { db: null as unknown as PGlite, send: vi.fn() }
})
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/email/providers', () => ({ EmailProviderBeforeRequestError: class extends Error {}, getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: async () => ({ deferred: 0 }) }))

import { GET as alarmCron } from '@/app/api/cron/ediel/alarm-mail/route'
import type { EdielCertificateTrustAuthority } from '@/lib/ediel/security/certificateTrust'
import { assertCrlAllowsEncryptedSend } from '@/lib/ediel/security/crl/crlSendGate'
import { selectRecipientCertificateSet } from '@/lib/ediel/security/outboundRecipientCertificate'
import { describeOutboxError } from '@/lib/ediel/outbox/sendOutboxItem'
import { SmtpCertificateRejectedBeforeSmtpError } from '@/lib/ediel/transport/smtpOutcome'
import { A, ADMIN, B, C, createAlarmMailDatabase, DRIFT, DRIFT_A, id, PERSON, seed as seedDatabase } from './helpers/alarmMailDatabase'

const DAY = 86_400_000
const seed = (sql: string) => seedDatabase(io.db, sql)
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const tick = async (later = true) => {
  if (later) await seed(`update tenant_email_outbox set created_at=created_at-interval '6 minutes'`)
  const response = await alarmCron(new NextRequest('https://ops.example.invalid/api/cron/ediel/alarm-mail', { headers: { authorization: 'Bearer secret' } }))
  expect((await response.json()).ok).toBe(true)
}
const mails = () => io.send.mock.calls.map(([mail]) => mail as Mail)
const kinds = async () => (await rows<{ kind: string }>('select kind from gridex_ops_alarm_mail_queue_v1() order by kind,event_key')).map(row => row.kind)
const own = (n: number, days: number | null, values: { company?: string; status?: string; usage?: string } = {}) => seed(`insert into ediel_certificates(id,company_id,scope,certificate_fingerprint,secret_reference,p12_secret_ref,usage,environment,status,valid_to,display_name)
  values('${id(n)}',${values.company ? `'${values.company}','tenant_owned'` : `null,'platform_shared'`},'f${n}','hemlig-referens','hemlig-p12','${values.usage ?? 'inbound_private'}','production','${values.status ?? 'active'}',${days === null ? 'null' : `'${new Date(Date.now() + days * DAY).toISOString()}'`},'hemligt namn')`)
const renewal = (n: number, status: string, handler = ADMIN) => seed(`insert into ediel_certificate_renewal_cases(id,company_id,certificate_id,environment,fingerprint_sha256,issued_at,expires_at,handler_user_id,handler_email,edition,address,next_address,status,opened_at,opened_by,updated_by,review_status,ordered_at,order_reference)
  select '${id(n + 500)}',company_id,id,'production','${'a'.repeat(64)}',now()-interval '700 days',now()+interval '40 days','${handler}','x@example.invalid','T','a@example.invalid','a@example.invalid','${status}',now(),'${ADMIN}','${ADMIN}','order',now(),'o' from ediel_certificates where id='${id(n)}'`)
const held = (n: number, error: string, values: { family?: string; status?: string; minutes?: number; company?: string; message?: string; direction?: string } = {}) => seed(`insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,status) values('${id(n)}','${values.company ?? A}','${values.direction ?? 'outbound'}','${values.family ?? 'PRODAT'}','Z03','production','${values.message ?? 'queued'}');
  insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,environment,last_error,created_at,queued_at) values('${id(n + 1)}','${values.company ?? A}','${id(n)}','${values.status ?? 'blocked'}','k${n}','production','${error}',now()-interval '${values.minutes ?? 1} minutes',now()-interval '${values.minutes ?? 1} minutes')`)

beforeAll(async () => {
  io.db = await createAlarmMailDatabase(['20270102200000_ediel_crl_overdue_alarm', '20270102202000_ediel_certificate_affected_companies', '20270102211000_ediel_certificate_alarms',
    '20270120545100_alarm_delivery_recipient'])
  await seed(`insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value) select c,'production',gen_random_uuid(),'EdielId',v from (values('${A}'::uuid,'11111'),('${B}'::uuid,'22222'),('${C}'::uuid,'33333')) x(c,v)`)
}, 300_000)
afterAll(() => io.db?.close())
beforeEach(async () => {
  io.send.mockReset().mockResolvedValue({ status: 'sent', providerMessageId: 'fake' })
  await seed(`delete from ops_alarm_mails; delete from tenant_email_outbox; delete from ediel_outbound_requeues; update companies set status='active'; delete from ediel_outbox; delete from ediel_messages; delete from ediel_certificate_renewal_cases; delete from ediel_certificates; delete from ediel_mailboxes; delete from ediel_drift_alarms;
    insert into ediel_mailboxes(id,company_id,mailbox_name,email_address,is_shared_platform_mailbox,environment,is_active) values('${id(50)}',null,'m','gemensam@example.invalid',true,'production',true),('${id(51)}','${C}','m','egen@example.invalid',false,'production',true)`)
})

describe('NY.55 och C07 larm för egna certifikat', () => {
  it('ett gemensamt certifikat 40 dagar före slutet: mejlet till driften nämner de två bolag som berörs och vem som saknar ansvarig', async () => {
    await own(100, 40)
    await tick(); await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].to).toBe(DRIFT)
    expect(mails()[0].text).toMatch(/går snart ut och förnyelsen är inte beställd\.\nGemensamt certifikat för plattformen\. Berörda bolag: Bolag A, Bolag B \(ansvarig saknas\)\.\nSista beställningsdag: /)
    expect(mails()[0].text).not.toContain('Bolag C')
    expect(JSON.stringify([mails(), await rows('select * from tenant_email_outbox'), await rows('select * from ops_alarm_mails')])).not.toMatch(/hemlig/)
    // 14 dagar kvar: den kritiska gränsen ger ett eget mejl.
    await seed(`update ediel_certificates set valid_to=now()+interval '14 days'`)
    expect(await rows('select kind,urgent from gridex_ops_alarm_mail_queue_v1()')).toEqual([{ kind: 'certificate_expiring', urgent: true }])
  }, 60_000)
  it('larmar för ett certifikat som gick ut i går, även när statusen redan är utgången', async () => {
    await own(100, -1, { status: 'expired' })
    await tick(); await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].text).toMatch(/har gått ut och inget nytt är laddat\.\n.*Bolag A, Bolag B.*\nCertifikatet gick ut \d{4}-/)
  }, 60_000)
  it('beställt men inte laddat larmar vid den kritiska gränsen, inte 40 dagar före', async () => {
    await own(100, 40); await renewal(100, 'ordered')
    expect(await kinds()).toEqual([])
    await seed(`update ediel_certificates set valid_to=now()+interval '10 days'`)
    await tick(); await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].text).toMatch(/beställt men inte laddat\.\n.*\nCertifikatet går ut /)
    await seed(`delete from ops_alarm_mails; update ediel_certificate_renewal_cases set status='installed', installed_at=now(), installed_certificate_id='${id(101)}', installed_fingerprint_sha256='${'b'.repeat(64)}', follow_up_on=current_date+1`)
    expect(await kinds()).toEqual([])
    await seed(`update ediel_certificates set valid_to=now()-interval '1 day'`)
    expect(await kinds()).toEqual([])
  }, 60_000)
  it('ett utgånget certifikat larmar inte när ett annat med samma användning gäller, men ett annat bolags räknas inte', async () => {
    await own(100, -1, { company: A }); await own(101, 300, { company: B }); await own(102, 300, { company: A, usage: 'sender_signing' })
    expect(await kinds()).toEqual(['certificate_expired'])
    await own(103, 300, { company: A })
    expect(await kinds()).toEqual([])
  })
  it('ersättaren måste gälla nu och i samma miljö', async () => {
    await own(100, -1); await own(101, 300)
    expect(await kinds()).toEqual([])
    await seed(`update ediel_certificates set valid_from=now()+interval '1 day' where id='${id(101)}'`)
    expect(await kinds()).toEqual(['certificate_expired'])
    await seed(`update ediel_certificates set valid_from=null,environment='test' where id='${id(101)}'`)
    expect(await kinds()).toEqual(['certificate_expired'])
  })
  it('ett bolag som nu använder det gemensamma certifikatet, eller är avslutat, larmar inte för sitt gamla', async () => {
    await own(100, -900, { company: A }); await own(101, 300)
    expect(await kinds()).toEqual([])
    await own(102, -900, { company: C })
    expect(await kinds()).toEqual(['certificate_expired'])
    await seed(`update companies set status='closed' where id='${C}'`)
    expect(await kinds()).toEqual([])
  })
  it('larmet går till den ansvariga i ärendet före bolagets driftkontakt', async () => {
    await own(100, -1, { company: A }); await renewal(100, 'ordered', ADMIN)
    await tick()
    expect(mails().map(mail => mail.to)).toEqual(['admin@example.invalid'])
  }, 60_000)
  it('saknat slutdatum larmar, men inte för arkiverade certifikat eller motpartens', async () => {
    await own(100, null); await own(101, null, { status: 'archived' }); await own(102, null, { usage: 'recipient_encryption' }); await own(103, -5, { status: 'archived' })
    expect(await kinds()).toEqual(['certificate_end_date_missing'])
    await tick()
    expect(mails()[0].text).toMatch(/saknar slutdatum\..*\n.*\nIngen frist är registrerad\./)
  }, 60_000)
  it('bolagets eget certifikat nämner bara bolaget och går till dess ansvariga', async () => {
    await own(100, -1, { company: A }); await own(101, -1, { company: B })
    await tick()
    const toA = mails().filter(mail => mail.to === DRIFT_A), toDrift = mails().filter(mail => mail.to === DRIFT)
    expect([toA.length, toDrift.length, mails().length]).toEqual([1, 1, 2])
    expect(toA[0].text).toContain('\nBolag: Bolag A.\n'); expect(toA[0].text).not.toMatch(/Bolag [BC]/)
    expect(toDrift[0].text).toContain('\nBolag: Bolag B.\n'); expect(toDrift[0].text).not.toMatch(/Bolag [AC]/)
  }, 60_000)
  it('ett bolags användare som ansvarig i ärendet får aldrig ett gemensamt certifikats bolagslista', async () => {
    await own(100, 10); await renewal(100, 'ordered', PERSON)
    await tick()
    expect(mails().map(mail => mail.to)).toEqual([DRIFT])
  }, 60_000)
})

describe('TR.12, TR.14 och TR.15 larm för meddelanden som hålls', () => {
  it.each([
    ['UTILTS', 'crl_missing_encrypted_send_stopped', 'held_certificate_crl', 'finns någon spärrlista'],
    ['PRODAT', 'certificate_trust_pkix_or_fresh_authenticated_crl_failed', 'held_certificate_unusable', 'saknas, är spärrat eller inte'],
    ['PRODAT', 'receiver_certificate_status_revoked', 'held_certificate_revoked', 'är spärrat'],
    ['UTILTS', 'receiver_certificate_missing', 'held_certificate_unusable', 'saknas, är spärrat eller inte kan användas'],
    ['UTILTS', 'Sändning stoppad: mottagarcertifikatet är inte användbart för S/MIME: utgånget', 'held_certificate_unusable', 'saknas, är spärrat eller inte kan användas'],
    ['PRODAT', 'prodat_receiver_not_ready:missing_or_invalid_certificate', 'held_certificate_unusable', 'saknas, är spärrat eller inte kan användas'],
  ])('%s med %s: ett mejl till bolagets ansvariga', async (family, error, kind, text) => {
    await held(200, error, { family })
    expect(await kinds()).toEqual([kind])
    await tick(); await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].to).toBe(DRIFT_A)
    expect(mails()[0].text).toContain(text); expect(mails()[0].text).toContain('Bolag: Bolag A.'); expect(mails()[0].text).not.toContain(error)
  }, 60_000)
  it('när katalogen inte svarar syns meddelandet först när det har väntat i 30 minuter', async () => {
    await held(200, 'receiver_certificate_directory_unavailable', { status: 'queued', minutes: 29 })
    expect(await kinds()).toEqual([])
    await seed(`update ediel_outbox set queued_at=queued_at-interval '1 minute'`)
    expect(await kinds()).toEqual([])
    await seed(`update ediel_outbox set created_at=created_at-interval '1 minute'`)
    expect(await kinds()).toEqual(['held_certificate_directory'])
    // Köad på nytt efter flera dygn: väntan räknas från den nya köningen.
    await seed(`update ediel_outbox set created_at=now()-interval '5 days',queued_at=now()`)
    expect(await kinds()).toEqual([])
    await seed(`update ediel_outbox set status='failed'`)
    expect(await kinds()).toEqual(['held_certificate_directory_stopped'])
  })
  it('larmar inte för andra fel, för sända eller köade meddelanden och inte för kvittenser', async () => {
    await held(200, 'route_not_active'); await held(210, 'receiver_certificate_missing', { status: 'queued' }); await held(220, 'receiver_certificate_missing', { family: 'APERAK' })
    await held(230, 'receiver_certificate_missing', { status: 'sent' }); await held(240, 'receiver_certificate_missing', { status: 'superseded' })
    expect(await kinds()).toEqual([])
  })
  it('felen som den riktiga koden sparar larmar med rätt orsak', async () => {
    const authority = { recipientFingerprints: ['a'.repeat(64)] } as unknown as EdielCertificateTrustAuthority, scope = { companyId: A, environment: 'production' as const, receiverEdielId: '22222' }
    const failures: [string, () => Promise<unknown>][] = [
      ['held_certificate_crl', () => assertCrlAllowsEncryptedSend({ message: { id: id(990), company_id: A, environment: 'production', message_family: 'UTILTS', message_code: 'E66' } as never, receiverEdielId: '22222', actorUserId: ADMIN, requireAuthority: true })],
      ['held_certificate_unusable', () => selectRecipientCertificateSet({ rows: [], scope, authority })],
      ['held_certificate_unusable', () => selectRecipientCertificateSet({ rows: [], scope, authority: { ...authority, recipientFingerprints: [] } })],
    ]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const [index, [kind, fail]] of failures.entries()) {
      const error = describeOutboxError(await fail().then(() => 'inget fel', (reason: unknown) => reason))
      await held(200 + index * 10, error, { status: 'failed' })
      expect([error, await kinds()]).toEqual([error, [kind]])
      await seed('delete from ediel_outbox')
    }
    warn.mockRestore()
  })
  it.each(['Obligatoriskt mottagarcertifikat är inte giltigt i aktuell scope.', 'certificate_policy_oid_missing', 'Sändning stoppad: receiver_certificate_owner_mismatch.', 'Certifikatet är spärrat, inaktivt eller har ogiltiga/ännu inte giltiga tidsgränser.',
    'certificate_missing: Certifikat saknas. Välj certifikat', 'S/MIME-kryptering misslyckades med Node/forge-fallback. x', 'CMS saknar recipientInfo.', 'Sending blocked: S/MIME envelope does not include expected receiver certificate for 22222.'])('%s räknas som mottagarens certifikat', async error => {
    await held(200, error, { status: 'failed' })
    expect(await kinds()).toEqual(['held_certificate_unusable'])
  })
  it.each([
    ['ruttens inställning', 'Sändning stoppad: Ediel i produktion kräver required_encrypted/S/MIME för alla meddelandefamiljer.'],
    ['e-postserverns certifikat', describeOutboxError(SmtpCertificateRejectedBeforeSmtpError.fromTlsHandshake(Object.assign(new Error('x'), { code: 'CERT_HAS_EXPIRED' })))],
    ['bolagets egen inställning', 'production_smime_required'],
  ])('ett fel på %s är inte mottagarens certifikat', async (_what, error) => {
    await held(200, error, { status: 'failed' })
    expect(error).toMatch(/ertifi|smime|S\/MIME/)
    expect(await kinds()).toEqual([])
  })
  it('ett meddelande som är sänt, avbrutet, ersatt eller inkommande larmar inte', async () => {
    for (const [index, message] of ['sent', 'provider_accepted', 'delivered', 'acknowledged', 'cancelled'].entries()) await held(300 + index * 10, 'receiver_certificate_missing', { message })
    await held(400, 'receiver_certificate_missing', { direction: 'inbound' }); await held(410, 'receiver_certificate_missing'); await held(420, 'receiver_certificate_missing')
    expect(await kinds()).toEqual(['held_certificate_unusable', 'held_certificate_unusable'])
    await seed(`insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,environment,sent_at) values('${id(415)}','${A}','${id(410)}','sent','k415','production',now());
      insert into ediel_outbound_requeues(company_id,original_message_id,original_outbox_id,original_status,original_interchange_reference,new_message_id,new_outbox_id,new_interchange_reference,actor_user_id,reason,original_may_have_left)
      values('${A}','${id(420)}','${id(421)}','failed','A1','${id(430)}','${id(431)}','A2','${ADMIN}','synthetic',false)`)
    expect(await kinds()).toEqual([])
  })
  it('en Z08H som en senare har ersatt larmar inte, men ersättaren gör det, och ett annat bolags Z08H räknas inte', async () => {
    const rescission = async (n: number, company: string, minutes: number) => {
      await held(n, 'receiver_certificate_status_revoked', { company })
      await seed(`update ediel_messages set message_code='Z08' where id='${id(n)}';
        insert into gridex_supply_rescission.mandates(id,company_id,environment,artifact_id,review_id,scope,source_hash) values('${id(n + 5)}','${company}','production','${id(n + 6)}','${id(n + 7)}','{"contractId":"${id(900)}"}','syntetisk');
        insert into gridex_supply_rescission.outbound_operations(message_id,company_id,environment,actor_user_id,mandate_id,payload_hash,capability,creation_txid,recorded_at) values('${id(n)}','${company}','production','${ADMIN}','${id(n + 5)}','syntetisk','{}',1,now()-interval '${minutes} minutes')`)
    }
    const alarming = async () => (await rows<{ event_key: string }>('select event_key from gridex_ops_alarm_mail_queue_v1()')).map(row => row.event_key.split(':')[1]).sort()
    try {
      await rescission(700, A, 30); await rescission(720, B, 10)
      expect(await alarming()).toEqual([id(701), id(721)])
      await rescission(710, A, 20)
      expect(await alarming()).toEqual([id(711), id(721)])
    } finally { await seed('delete from gridex_supply_rescission.outbound_operations; delete from gridex_supply_rescission.mandates') }
  })
  it('många meddelanden efter varandra samlas och ger inte ett mejl var', async () => {
    await held(200, 'receiver_certificate_missing')
    await tick()
    for (const n of [210, 220, 230]) { await held(n, 'receiver_certificate_missing'); await tick(false) }
    expect(mails()).toHaveLength(1)
    await tick()
    expect(mails().map(mail => mail.subject)).toEqual(['Larm i Gridex OPS: åtgärd behövs', '3 larm i Gridex OPS: åtgärd behövs'])
  }, 60_000)
  it('ett nytt fel av annan typ mejlas en gång, men samma fel mejlas inte igen när raden ändras', async () => {
    await held(200, 'receiver_certificate_missing')
    await tick()
    await seed('update ediel_outbox set updated_at=now()'); await tick()
    expect(mails()).toHaveLength(1)
    await seed(`update ediel_outbox set last_error='receiver_certificate_status_revoked'`); await tick(); await tick()
    expect(mails()).toHaveLength(2)
  }, 60_000)
  it('ett certifikatlarm är brådskande men inte ett hållet meddelande, och ett annat bolags rad räknas inte', async () => {
    await own(100, -1); await held(200, 'receiver_certificate_missing')
    expect(await rows('select kind,urgent from gridex_ops_alarm_mail_queue_v1() order by kind')).toEqual([{ kind: 'certificate_expired', urgent: true }, { kind: 'held_certificate_unusable', urgent: false }])
    await seed(`update ediel_messages set company_id='${B}'`)
    expect(await kinds()).toEqual(['certificate_expired'])
  })
  it('det som redan var stoppat när larmet infördes mejlas inte, men larmar om det köas om och stoppas igen', async () => {
    await held(200, 'receiver_certificate_missing', { minutes: 400_000 }); await own(100, -1)
    const file = readFileSync('supabase/migrations/20270102211000_ediel_certificate_alarms.sql', 'utf8')
    await io.db.exec(file.slice(file.indexOf('INSERT INTO public.ops_alarm_mails'), file.indexOf('RESET lock_timeout')))
    expect(await kinds()).toEqual(['certificate_expired'])
    await seed('update ediel_outbox set queued_at=now()')
    expect(await kinds()).toEqual(['certificate_expired', 'held_certificate_unusable'])
  })
  it('varje bolag får bara sina egna meddelanden', async () => {
    await held(200, 'receiver_certificate_missing'); await held(210, 'receiver_certificate_missing', { company: B })
    await tick()
    expect(mails().map(mail => [mail.to, /Bolag: (Bolag \w)/.exec(mail.text)![1], mail.text.match(/Bolag: /g)!.length]).sort()).toEqual([[DRIFT_A, 'Bolag A', 1], [DRIFT, 'Bolag B', 1]].sort())
  }, 60_000)
})

describe('kön', () => {
  it('ingen klientroll kan läsa larmen, och tjänsten når bara kön', async () => {
    const can = async (role: string) => (await rows<{ f: string }>(`select f from unnest(array['public.gridex_ops_alarm_mail_queue_v1()','gridex_certificate_trust.certificate_alarms_v1()','gridex_certificate_trust.affected_company_names_v1(uuid)']) f where has_function_privilege('${role}',f,'execute')`)).map(row => row.f)
    expect(await can('anon')).toEqual([]); expect(await can('authenticated')).toEqual([])
    expect(await can('service_role')).toEqual(['public.gridex_ops_alarm_mail_queue_v1()'])
  })
  it('lagren under finns kvar: spärrlistan och de äldre larmen', async () => {
    const body = (await rows<{ prosrc: string }>(`select prosrc from pg_proc where oid='public.gridex_ops_alarm_mail_queue_v1()'::regprocedure`))[0].prosrc
    expect(body).toContain('crl_alarms_v1')
    await seed(`insert into ediel_drift_alarms(id,company_id,environment,alarm_kind,alarm_key,severity,summary) values('${id(900)}','${A}','production','ack_deadline_overdue','k','critical','x')`)
    expect(await kinds()).toEqual(['ack_overdue'])
  })
  it('migreringen stannar när spärrlistans larm saknas', async () => {
    await io.db.exec('begin; drop function public.gridex_ops_alarm_mail_queue_v1()')
    await expect(io.db.exec(readFileSync('supabase/migrations/20270102211000_ediel_certificate_alarms.sql', 'utf8'))).rejects.toThrow('ediel_certificate_alarms_require')
    await io.db.exec('rollback')
  })
})
