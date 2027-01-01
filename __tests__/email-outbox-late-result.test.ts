import { EmailProviderRefusedError } from '@/lib/email/providers/refusal'
import { createHash, randomBytes } from 'node:crypto'
import { makeSigningUrl, queueProof, serverPolicy } from '@/lib/customer-contracts/signingOrigin'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite, send: vi.fn(), policy: vi.fn(), event: vi.fn(), replay: vi.fn(),
  sender: vi.fn(), failWrites: 0, failLogs: 0, onInsert: vi.fn(), onLogRead: vi.fn(), onOutboxWrite: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error(url), { digest: 'NEXT_REDIRECT' }) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: id(7) }) }))
vi.mock('@/lib/email/bootstrap', () => ({}))
vi.mock('@/lib/email/emailEvents', () => ({}))
vi.mock('@/lib/email/domainVerification', () => ({}))
vi.mock('@/lib/email/companyEmailSettings', () => ({ getEffectiveSender: io.sender }))
vi.mock('@/lib/email/emailTemplates', () => ({ getCompanyEmailTemplate: async (company: string, key: string) =>
  key === 'contract.signature_requested' ? (company === scope.companyId ? invitation : null) : { template_key: 'test_email' } }))
vi.mock('@/lib/email/templateRenderer', () => ({ renderEmailTemplate: () => ({ subject: 'Test', html: 'Test', text: 'Test' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db, {
  fault: ({ kind, target }) => {
    if (kind === 'insert') io.onInsert(target)
    if (kind === 'rpc' && target === 'gridex_queue_company_email_v1') io.onInsert(target)
    if (kind === 'select' && target === 'communication_logs') io.onLogRead()
    if (kind === 'update' && target === 'tenant_email_outbox') io.onOutboxWrite()
    if (kind === 'update' && target === 'tenant_email_outbox' && io.failWrites > 0) {
      io.failWrites--
      throw new Error('synthetic_write_failure')
    }
    if (kind === 'update' && target === 'communication_logs' && io.failLogs > 0) {
      io.failLogs--
      throw new Error('synthetic_log_failure')
    }
  },
}) }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: io.policy }))
vi.mock('@/lib/gdpr/restriction', () => ({ isCustomerProcessingRestricted: async () => false }))
vi.mock('@/lib/email/resendWebhookEvents', () => ({ replayPendingResendEventsForMessage: io.replay }))
vi.mock('@/lib/email/emailDomainEvents', () => ({ emitCommunicationSentDomainEvents: io.event }))

import { supabaseService } from '@/lib/supabase/service'
import { sendCompanyTestEmailAction } from '@/app/admin/companies/[id]/email-actions'
import { sendCompanyEmail } from '@/lib/email/sendCompanyEmail'
import { markCommunicationFailed } from '@/lib/email/communicationLogs'
import { enqueueTenantEmail, processTenantEmailOutbox, requeueUncertainTenantEmail, sendContractSignatureEmailNow, sendTenantEmailNow } from '@/lib/email/emailOutbox'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const scope = { companyId: id(1), customerId: id(2), contractId: id(3), signatureRequestId: id(4), communicationLogId: id(5) }
const mail = id(6)
const token = randomBytes(32).toString('hex')
const invitation = {
  id: id(70), company_id: scope.companyId, template_key: 'contract.signature_requested', language: 'sv', is_active: true,
  subject: 'Test', body_html: '<p><a href="{{signing_url}}">Signera</a></p>', body_text: 'Signera {{signing_url}}',
  updated_at: '2026-10-01T10:00:00.000Z',
}
function signingFixture() {
  const snapshot = { ...invitation, template_id: invitation.id }
  const policy = serverPolicy(scope.companyId, snapshot, invitation.updated_at)
  const url = makeSigningUrl(scope, policy, token)
  const body = { subject: invitation.subject, html: invitation.body_html.replace('{{signing_url}}', url),
    text: invitation.body_text.replace('{{signing_url}}', url) }
  const metadata = { contract_id: scope.contractId, signature_request_id: scope.signatureRequestId,
    template_snapshot: { ...snapshot, signing_origin: queueProof(scope, policy, body, url) } }
  return { body, metadata }
}
const read = async () => (await io.db.query(`select * from tenant_email_outbox where id = '${mail}'`)).rows[0]
const tick = () => processTenantEmailOutbox({ companyId: scope.companyId })
const requeue = () => review(mail)
const receipt = { status: 'sent', providerMessageId: 'new-receipt' }
const sender = { from: 'sender@example.invalid', senderEmail: 'sender@example.invalid', mode: 'platform' }

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await applyForwardMigration(io.db, '20270120679051_company_email_receipt')
  await applyForwardMigration(io.db, '20270120679071_email_review_attempt')
  await applyForwardMigration(io.db, '20270120679297_hold_signed_contract_mail_revision')
  await prepareServiceRole(io.db)
  // Ett stoppat första utskick blir ett ärende, och ärendets spår behöver katalograderna från migreringarna.
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await io.db.exec(`set session_replication_role = replica;
    insert into companies(id,name,status) values('${id(1)}','A','active');
    insert into customers(id,company_id,status,email) values('${id(2)}','${id(1)}','active','recipient@example.invalid');
    insert into customer_contracts(id,company_id,customer_id,status) values('${id(3)}','${id(1)}','${id(2)}','pending_signature');
    insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,expires_at,recipient_email,metadata)
      values('${id(4)}','${id(1)}','${id(2)}','${id(3)}','${createHash('sha256').update(token).digest('hex')}',now()+interval '1 day',
        'recipient@example.invalid','{"signature_command_log_id":"${id(5)}","signature_command_outbox_id":"${mail}"}');
    set session_replication_role = origin;`)
}, 300_000)
afterAll(async () => { await io.db?.close() })

afterEach(() => { vi.unstubAllEnvs() })
beforeEach(async () => {
  vi.stubEnv('PUBLIC_SIGNING_BASE_URL', 'https://sign.example.invalid')
  const { body, metadata } = signingFixture()
  io.event.mockReset().mockResolvedValue(undefined)
  io.replay.mockReset().mockResolvedValue(undefined)
  io.sender.mockReset().mockResolvedValue(sender)
  io.onInsert.mockReset()
  io.onLogRead.mockReset()
  io.onOutboxWrite.mockReset()
  io.policy.mockReset().mockResolvedValue({ allowed: true })
  io.send.mockReset().mockResolvedValue(receipt)
  io.failWrites = 0
  io.failLogs = 0
  await io.db.exec(`set session_replication_role = replica;
    delete from tenant_email_outbox where id = '${mail}' or email_type='test_email';
    delete from communication_logs where id = '${id(5)}' or event_key='test_email';
    insert into communication_logs(id,company_id,customer_id,contract_id,event_key,recipient_email,provider,metadata,template_key,template_version,subject)
      values('${id(5)}','${id(1)}','${id(2)}','${id(3)}','contract.signature_requested','recipient@example.invalid','resend',
        '${JSON.stringify(metadata)}','${invitation.template_key}','${invitation.updated_at}','Test');
    insert into tenant_email_outbox(id,company_id,customer_id,communication_log_id,email_type,to_email,from_email,subject,html_body,text_body)
      values('${mail}','${id(1)}','${id(2)}','${id(5)}','contract.signature_requested','recipient@example.invalid','sender@example.invalid',
        'Test','${body.html}','${body.text}');
    set session_replication_role = origin;`)
})

async function expire() {
  await io.db.exec(`update tenant_email_outbox set locked_at=now()-interval '16 minutes' where id='${mail}'`)
  await tick()
}

it('bevarar ett nyare kvitto när det första signeringsförsöket får ett sent anslutningsfel', async () => {
  let second
  io.send.mockImplementationOnce(async () => {
    await expire()
    await requeue()
    second = await sendTenantEmailNow(mail)
    throw new Error('first_provider_timeout')
  })
  const first = await sendContractSignatureEmailNow(scope)
  expect(second).toEqual({ ok: true, messageId: receipt.providerMessageId })
  expect(io.send).toHaveBeenCalledTimes(2)
  expect(await read()).toMatchObject({ status: 'sent', provider_message_id: receipt.providerMessageId, delivery_uncertain_at: null })
  expect(first).toEqual({ status: 'sent' })
})

it.each(['failed', 'blocked_tenant_state'])('reserverar även ett manuellt försök från %s innan leverantören anropas', async status => {
  await io.db.query(`update tenant_email_outbox set status=$1,email_type='customer_notice' where id=$2`, [status,mail])
  const result = await Promise.all([sendTenantEmailNow(mail), sendTenantEmailNow(mail)])
  expect(io.send).toHaveBeenCalledTimes(1)
  expect(result.filter(item => item.ok)).toHaveLength(1)
  expect(await state()).toMatchObject({
    status: 'sent', lock_token: null, provider_message_id: receipt.providerMessageId,
    log_status: 'sent', log_receipt: receipt.providerMessageId,
  })
})

const state = async () => (await io.db.query(`select t.status,t.lock_token,t.provider_message_id,
  c.status log_status,c.provider_message_id log_receipt from tenant_email_outbox t join communication_logs c
  on c.id=t.communication_log_id and c.company_id=t.company_id where t.id='${mail}'`)).rows[0]

it.each(['accepted', 'failed', 'write_error'])('skyddar logg och utkorg mot ett sent utfall från ett äldre köjobb (%s)', async outcome => {
  await io.db.query("update tenant_email_outbox set email_type='customer_notice',max_attempts=1 where id=$1", [mail])
  let winner
  io.send.mockImplementationOnce(async () => {
    await expire()
    await requeue()
    winner = await tick()
    if (outcome === 'failed') throw new Error('first_provider_error')
    if (outcome === 'write_error') io.failWrites = 1
    return { status: 'sent', providerMessageId: 'old-receipt' }
  })
  const stale = await tick()
  expect(winner).toMatchObject({ sent: 1 })
  expect(await state()).toMatchObject({
    status: 'sent', provider_message_id: receipt.providerMessageId, log_status: 'sent', log_receipt: receipt.providerMessageId,
  })
  expect(stale).toMatchObject({ sent: 0, failed: 0, retried: 0 })
  expect(io.event).toHaveBeenCalledTimes(1)
})

it('lämnar ett yngre, ännu pågående försök i fred när signeringsmejlet får ett sent leverantörsfel', async () => {
  io.send.mockImplementationOnce(async () => {
    await io.db.query("update tenant_email_outbox set lock_token=$1 where id=$2 and status='processing'", [id(8),mail])
    throw new Error('first_provider_error')
  })
  await tick()
  expect(await state()).toMatchObject({ status: 'processing', lock_token: id(8), log_status: 'queued' })
})

it('behåller handläggarens omköning vid ett sent fel', async () => {
  io.send.mockImplementationOnce(async () => {
    await expire()
    await requeue()
    throw new Error('first_provider_error')
  })
  await tick()
  expect(await state()).toMatchObject({ status: 'queued', lock_token: null, log_status: 'queued' })
})

it('bevarar äldre leveranskvitto vid ett nytt osäkert utfall utan eget kvitto', async () => {
  await io.db.query("update tenant_email_outbox set status='delivery_uncertain',provider_message_id='prior' where id=$1", [mail])
  await requeue()
  io.send.mockRejectedValueOnce(new Error('provider_error'))
  await tick()
  expect(await state()).toMatchObject({ status: 'delivery_uncertain', provider_message_id: 'prior' })
})

it.each([1, 2])('skyddar en senare avbruten leverans vid spärrkontroll %i', async check => {
  if (check === 2) io.policy.mockResolvedValueOnce({ allowed: true })
  io.policy.mockImplementationOnce(async () => {
    await io.db.query("update tenant_email_outbox set status='cancelled', lock_token=null, locked_at=null, locked_by=null where id=$1", [mail])
    return { allowed: false, reason_code: 'tenant_paused', company_status: 'paused' }
  })
  await tick()
  expect(io.send).not.toHaveBeenCalled()
  expect(await state()).toMatchObject({ status: 'cancelled', lock_token: null })
})

it('sparar leverantörens kvitto som osäkert när det egna försökets första skrivning misslyckas', async () => {
  io.send.mockImplementationOnce(async () => {
    io.failWrites = 1
    return receipt
  })
  await tick()
  expect(await state()).toMatchObject({ status: 'delivery_uncertain', provider_message_id: receipt.providerMessageId, log_status: 'queued' })
  await tick()
  expect(io.send).toHaveBeenCalledTimes(1)
})

it('behåller kvittot om loggen är sparad men nästa steg misslyckas', async () => {
  io.event.mockRejectedValueOnce(new Error('after_log'))
  expect(await sendTenantEmailNow(mail)).toEqual({ ok: true, messageId: receipt.providerMessageId })
  expect(io.event).toHaveBeenCalledTimes(1)
  expect(io.replay).toHaveBeenCalledExactlyOnceWith(receipt.providerMessageId)
  expect(await state()).toMatchObject({
    status: 'sent', provider_message_id: receipt.providerMessageId, log_status: 'sent', log_receipt: receipt.providerMessageId,
  })
  await tick()
  expect(io.send).toHaveBeenCalledTimes(1)
})

it.each(['outbox', 'log', 'log_before_commit'])('kopplar kvittot trots svarsförlust eller avbrott vid %s', async fault => {
  const commit = io.db.transaction.bind(io.db)
  io.send.mockImplementationOnce(async () => {
    if (fault === 'log_before_commit') {
      io.failLogs = 1
      return receipt
    }
    const tx = vi.spyOn(io.db, 'transaction')
    if (fault === 'log') tx.mockImplementationOnce(commit)
    tx.mockImplementationOnce(async callback => {
      await commit(callback)
      throw new Error('after_commit')
    })
    return receipt
  })
  try {
    expect(await sendContractSignatureEmailNow(scope)).toEqual({ status: 'sent' })
    expect(await state()).toMatchObject({
      status: 'sent', provider_message_id: receipt.providerMessageId, log_status: 'sent', log_receipt: receipt.providerMessageId,
    })
    await tick()
    expect(io.send).toHaveBeenCalledTimes(1)
    expect(io.event).toHaveBeenCalledTimes(1)
    expect(io.replay).toHaveBeenCalledExactlyOnceWith(receipt.providerMessageId)
  } finally { vi.restoreAllMocks() }
})

it.each([
  ['failed', true], ['failed', false], ['queued', true], ['queued', false],
] as const)('ignorerar gammalt svar för %s trots samma status efter nytt försök (tillåtet %s)', async (status, allowed) => {
  await io.db.query(`update tenant_email_outbox set status=$1,email_type='customer_notice',max_attempts=$2 where id=$3`,
    [status, status === 'failed' ? 1 : 5, mail])
  let newer
  io.policy.mockImplementationOnce(async () => {
    io.send.mockRejectedValueOnce(new Error('new_attempt_failed'))
    await sendTenantEmailNow(mail)
    newer = await read()
    return { allowed, reason_code: 'tenant_paused', company_status: 'paused' }
  })
  const stale = await sendTenantEmailNow(mail)
  expect(newer).toMatchObject({ status, attempts: 1 })
  expect(io.send).toHaveBeenCalledTimes(1)
  expect(await read()).toEqual(newer)
  expect(stale.ok).toBe(false)
})

it('tar inte ett köjobb vars planerade tid flyttats fram medan behörigheten kontrollerades', async () => {
  io.policy.mockImplementationOnce(async () => {
    await io.db.query("update tenant_email_outbox set next_attempt_at=now()+interval '1 hour' where id=$1", [mail])
    return { allowed: true }
  })
  expect(await tick()).toMatchObject({ sent: 0, skipped: 1 })
  expect(io.send).not.toHaveBeenCalled()
})

it('tar inte ett inaktuellt meddelande om bara versionen ändrats under kontrollen', async () => {
  io.policy.mockImplementationOnce(async () => {
    await io.db.query("update tenant_email_outbox set updated_at=updated_at+interval '1 hour' where id=$1", [mail])
    return { allowed: true }
  })
  expect(await tick()).toMatchObject({ sent: 0, skipped: 1 })
  expect(io.send).not.toHaveBeenCalled()
})

it.each(['tick','direct','signature'])('ett skrivavbrott efter transport får inte ge automatisk omsändning (%s)', async mode => {
  const fail = () => { throw new Error('synthetic_client_interruption') }
  io.send.mockImplementationOnce(async () => {
    vi.spyOn(supabaseService, 'from').mockImplementationOnce(fail).mockImplementationOnce(fail)
    return receipt
  })
  try {
    if (mode === 'tick') await tick()
    else if (mode === 'direct') await sendTenantEmailNow(mail)
    else await sendContractSignatureEmailNow(scope)
    expect(await state()).toMatchObject({ status: 'processing', log_status: 'queued' })
    await expire()
    expect(await state()).toMatchObject({ status: 'delivery_uncertain' })
    await tick()
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it('behåller ett nyare kvitto om det förra försöket hann skriva failed i utkorgen före den sena loggningen', async () => {
  await io.db.query("update tenant_email_outbox set email_type='customer_notice',max_attempts=1 where id=$1", [mail])
  const commit = io.db.transaction.bind(io.db)
  let second
  io.send.mockImplementationOnce(async () => {
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      const result = await commit(callback)
      second = await sendTenantEmailNow(mail)
      return result
    })
    throw new Error('first_provider_error')
  })
  try {
    await tick()
    expect(second).toEqual({ ok: true, messageId: receipt.providerMessageId })
    expect(await state()).toMatchObject({
      status: 'sent', provider_message_id: receipt.providerMessageId, log_status: 'sent', log_receipt: receipt.providerMessageId,
    })
  } finally { vi.restoreAllMocks() }
})

it('behåller leverantörens möjlighet att korrigera en accepterad försändelse till misslyckad', async () => {
  await tick()
  const result = await markCommunicationFailed(scope.communicationLogId, 'provider_update')
  expect(result).toMatchObject({ status: 'failed', provider_message_id: receipt.providerMessageId })
})

it.each([
  [true, 'queued'], [false, 'queued'], [true, 'sent'], [false, 'sent'],
] as const)('ändrar aldrig det andra bolagets logg (lyckat %s, ursprung %s)', async (accepted, status) => {
  await io.db.exec(`set session_replication_role=replica;
    insert into companies(id,name,status) values('${id(11)}','B','active') on conflict do nothing;
    update communication_logs set company_id='${id(11)}',status='${status}',provider_message_id=case when '${status}'='sent' then 'other' end
      where id='${id(5)}';
    update tenant_email_outbox set email_type='customer_notice',max_attempts=1 where id='${mail}';
    set session_replication_role=origin;`)
  if (!accepted) io.send.mockRejectedValueOnce(new Error('provider_error'))
  await tick()
  const logs = await io.db.query('select status,provider_message_id from communication_logs where id=$1', [scope.communicationLogId])
  expect(logs.rows).toEqual([{ status, provider_message_id: status === 'sent' ? 'other' : null }])
  expect(io.event).not.toHaveBeenCalled()
})

it('en annan kunds eller annat bolags signeringslogg kan inte ligga till grund för ett utskick', async () => {
  await io.db.exec(`set session_replication_role=replica;
    insert into companies(id,name,status) values('${id(11)}','B','active') on conflict do nothing;
    update communication_logs set company_id='${id(11)}' where id='${id(5)}';
    set session_replication_role=origin;`)
  expect(await sendContractSignatureEmailNow(scope)).toEqual({ status: 'not_found' })
  await tick()
  expect(io.send).not.toHaveBeenCalled()
  const logs = await io.db.query('select status from communication_logs where id=$1', [scope.communicationLogId])
  expect(logs.rows).toEqual([{ status: 'queued' }])
})

it('bevarar loggens slutliga felbesked från leverantören när det kommer ett sent positivt besked', async () => {
  await io.db.query("update communication_logs set status='failed',provider_message_id='provider-receipt' where id=$1", [scope.communicationLogId])
  await tick()
  expect(await state()).toMatchObject({ status: 'sent', log_status: 'failed', log_receipt: 'provider-receipt' })
  expect(io.event).not.toHaveBeenCalled()
})

it.each(['before', 'after'])('ett omtag får ett kvitto när det första felet loggas %s utkorgens nya kvitto', async order => {
  await io.db.query("update tenant_email_outbox set email_type='customer_notice',max_attempts=1 where id=$1", [mail])
  const commit = io.db.transaction.bind(io.db)
  io.send.mockRejectedValueOnce(new Error('first_provider_error'))
  if (order === 'after') {
    // Drop the first log write, then release it just before the second log write.
    io.failLogs = 1
    io.send.mockImplementationOnce(async () => {
      vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
        const result = await commit(callback)
        await markCommunicationFailed(scope.communicationLogId, 'first_provider_error', scope.companyId)
        return result
      })
      return receipt
    })
  }
  try {
    expect(await tick()).toMatchObject({ failed: 1 })
    expect(await state()).toMatchObject({ status: 'failed', log_status: order === 'before' ? 'failed' : 'queued' })
    expect(await sendTenantEmailNow(mail)).toEqual({ ok: true, messageId: receipt.providerMessageId })
    expect(await read()).toMatchObject({ attempts: 1, failed_at: null, dead_letter_at: null })
    expect(await state()).toMatchObject({
      status: 'sent', provider_message_id: receipt.providerMessageId, log_status: 'sent', log_receipt: receipt.providerMessageId,
    })
    expect(io.event).toHaveBeenCalledTimes(1)
    expect(io.replay).toHaveBeenCalledExactlyOnceWith(receipt.providerMessageId)
  } finally { vi.restoreAllMocks() }
})

const testInput = { companyId: scope.companyId, eventKey: 'test_email', templateKey: 'test_email', to: 'recipient@example.invalid' }
const testTick = () => processTenantEmailOutbox({ companyId: scope.companyId, emailType: 'test_email' })
const testState = async () => (await io.db.query(`select t.status,c.status log_status,c.provider_message_id log_receipt
  from tenant_email_outbox t join communication_logs c on c.id=t.communication_log_id and c.company_id=t.company_id
  where t.company_id=$1 and t.email_type='test_email'`, [scope.companyId])).rows

it.each(['retry', 'cron'])('testknappen lämnar leveransbeskedet åt utkorgen vid %s', async mode => {
  const form = new FormData()
  form.set('company_id', scope.companyId)
  form.set('to', testInput.to)
  if (mode === 'retry') io.send.mockRejectedValueOnce(new Error('temporary_failure'))
  else io.policy.mockImplementationOnce(async () => { await testTick(); return { allowed: true } })
  await expect(sendCompanyTestEmailAction(form)).rejects.toThrow(/\?error=/)
  if (mode === 'retry') {
    expect(await testState()).toEqual([{ status: 'queued', log_status: 'queued', log_receipt: null }])
    await io.db.exec("update tenant_email_outbox set next_attempt_at=now()-interval '1 minute' where email_type='test_email'")
    await testTick()
  }
  expect(await testState()).toEqual([{ status: 'sent', log_status: 'sent', log_receipt: receipt.providerMessageId }])
  expect(io.event).toHaveBeenCalledTimes(1)
  expect(io.send).toHaveBeenCalledTimes(mode === 'retry' ? 2 : 1)
})

it('bevarar leverantörens slutliga fel, kvitto och underlag för samma händelsenyckel', async () => {
  const initial = await sendCompanyEmail({ ...testInput, metadata: { revision: 1 } })
  expect(initial.ok).toBe(true)
  expect(await testTick()).toMatchObject({ sent: 1 })
  await markCommunicationFailed(initial.log.id, 'provider_update')
  const history = () => io.db.query('select * from communication_logs where id=$1', [initial.log.id])
  const before = (await history()).rows
  const repeated = await sendCompanyEmail({ ...testInput, metadata: { revision: 2 } })
  expect((await history()).rows).toEqual(before)
  expect(repeated).toMatchObject({ ok: false, log: { status: 'failed', provider_message_id: receipt.providerMessageId } })
  await testTick()
  expect(io.send).toHaveBeenCalledTimes(1)
})

it('nollställer aldrig ett kvitto som tillkom mellan läsning och återanvändning', async () => {
  io.sender.mockRejectedValueOnce(new Error('sender_missing'))
  const initial = await sendCompanyEmail(testInput)
  expect(initial.ok).toBe(false)
  io.sender.mockImplementationOnce(async () => {
    await io.db.query("update communication_logs set status='failed', provider_message_id='prior',sent_at=now() where id=$1", [initial.log.id])
    return sender
  })
  await sendCompanyEmail(testInput).catch(() => undefined)
  const history = await io.db.query('select status,provider_message_id from communication_logs where id=$1', [initial.log.id])
  expect(history.rows).toEqual([{ status: 'failed', provider_message_id: 'prior' }])
  expect(await testState()).toHaveLength(0)
})

it('återläser köposten utan att skapa en till när kvittensen på köläggningen tappas', async () => {
  const commit = io.db.transaction.bind(io.db)
  io.onInsert.mockImplementation(target => {
    if (target !== 'tenant_email_outbox' && target !== 'gridex_queue_company_email_v1') return
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      await commit(callback)
      throw new Error('after_insert')
    })
  })
  try {
    const first = await sendCompanyEmail(testInput)
    io.onInsert.mockReset()
    const again = await sendCompanyEmail(testInput)
    expect(await testState()).toEqual([{ status: 'queued', log_status: 'queued', log_receipt: null }])
    expect(first.ok).toBe(true)
    expect(again).toMatchObject({ ok: true, duplicate: true, log: { id: first.log.id } })
    await testTick()
    expect(io.send).toHaveBeenCalledTimes(1)
    expect(await testState()).toEqual([{ status: 'sent', log_status: 'sent', log_receipt: receipt.providerMessageId }])
  } finally { vi.restoreAllMocks() }
})

it('bevarar en tidigare köpost även när lokalt loggfel redan rapporterats', async () => {
  const first = await sendCompanyEmail(testInput)
  await markCommunicationFailed(first.log.id, 'lost_insert_response', scope.companyId)
  await sendCompanyEmail(testInput)
  await testTick()
  expect(io.send).toHaveBeenCalledTimes(1)
  expect(await testState()).toEqual([{ status: 'sent', log_status: 'sent', log_receipt: receipt.providerMessageId }])
})

it('förbrukar inte ett äldre leverantörsbesked om det gäller ett annat kvitto när det ska skrivas', async () => {
  const { processResendWebhookEvent } = await vi.importActual<typeof import('@/lib/email/resendWebhookEvents')>('@/lib/email/resendWebhookEvents')
  const commit = io.db.transaction.bind(io.db)
  await io.db.query("update communication_logs set status='sent', provider='resend',provider_message_id='prior' where id=$1", [scope.communicationLogId])
  io.onInsert.mockImplementation(target => {
    if (target !== 'communication_log_events') return
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      const row = await commit(callback)
      await io.db.query('update communication_logs set provider_message_id=$1 where id=$2', [receipt.providerMessageId,scope.communicationLogId])
      return row
    })
  })
  try {
    await processResendWebhookEvent({
      type: 'email.failed', created_at: new Date().toISOString(), data: { email_id: 'prior' },
    } as never, { id: 'previous-event', timestamp: '1', signature: 'v1,x' }).catch(() => undefined)
    expect(await state()).toMatchObject({ log_status: 'sent', log_receipt: receipt.providerMessageId })
    const events = await io.db.query("select processed_at from communication_log_events where provider_event_id='previous-event'")
    expect(events.rows).toEqual([{ processed_at: null }])
  } finally { vi.restoreAllMocks() }
})

it.each(['direct', 'signature', 'event'])('knyter lagrat kvitto till loggen efter längre loggavbrott utan ny transport (%s)', async mode => {
  const prior = mode === 'event' ? await sendCompanyEmail(testInput) : null
  io.failLogs = 10
  const result = await (prior ? testTick() : tick())
  expect(result).toMatchObject({ sent: 1, errors: [{ error: expect.stringContaining('Kommunikationsloggen') }] })
  expect(io.event).not.toHaveBeenCalled()
  expect(io.replay).not.toHaveBeenCalled()
  io.failLogs = 0
  for (let i = 0; i < 2; i++) {
    if (mode === 'signature') expect(await sendContractSignatureEmailNow(scope)).toEqual({ status: 'sent' })
    else if (mode === 'event') expect(await sendCompanyEmail(testInput)).toMatchObject({
      ok: true, duplicate: true, log: { id: prior!.log.id, status: 'sent', provider_message_id: receipt.providerMessageId },
    })
    else expect(await sendTenantEmailNow(mail)).toEqual({ ok: true, messageId: receipt.providerMessageId })
  }
  expect(io.send).toHaveBeenCalledTimes(1)
  expect(io.event).toHaveBeenCalledTimes(1)
  expect(io.replay).toHaveBeenCalledExactlyOnceWith(receipt.providerMessageId)
  const status = await io.db.query(`select t.sent_at = c.sent_at same_time, c.status, c.provider_message_id
    from tenant_email_outbox t join communication_logs c on c.id=t.communication_log_id
    where c.id=$1`, [prior?.log.id ?? scope.communicationLogId])
  expect(status.rows).toEqual([{ same_time: true, status: 'sent', provider_message_id: receipt.providerMessageId }])
})

it('behandlar ett redan mottaget leveransbesked när kvittot lagrats men svaret tappats', async () => {
  const webhook = await vi.importActual<typeof import('@/lib/email/resendWebhookEvents')>('@/lib/email/resendWebhookEvents')
  io.replay.mockImplementationOnce(webhook.replayPendingResendEventsForMessage)
  const commit = io.db.transaction.bind(io.db)
  io.send.mockImplementationOnce(async () => {
    const event = await webhook.processResendWebhookEvent({
      type: 'email.delivered', created_at: new Date().toISOString(), data: { email_id: receipt.providerMessageId },
    } as never, { id: 'early-delivery', timestamp: '1', signature: 'v1,x' })
    expect(event.pendingCorrelation).toBe(true)
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      await commit(callback)
      throw new Error('after_commit')
    })
    return receipt
  })
  try {
    expect(await sendTenantEmailNow(mail)).toEqual({ ok: true, messageId: receipt.providerMessageId })
    expect(await state()).toMatchObject({ log_status: 'delivered', log_receipt: receipt.providerMessageId })
    const events = await io.db.query("select processed_at is not null processed from communication_log_events where provider_event_id='early-delivery'")
    expect(events.rows).toEqual([{ processed: true }])
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it.each(['same', 'other'])('två anrop före första köläggningen behåller samma underlag och ett enda utskick (%s)', async recipient => {
  const request = { ...testInput, customerId: scope.customerId }
  const commit = io.db.transaction.bind(io.db)
  io.onInsert.mockImplementationOnce(target => {
    if (target !== 'communication_logs' && target !== 'gridex_queue_company_email_v1') return
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      const row = await commit(callback)
      await sendCompanyEmail({ ...request, to: recipient === 'same' ? request.to : 'other@example.invalid' })
      return row
    })
  })
  try {
    await sendCompanyEmail(request)
    await testTick()
    const rows = await io.db.query(`select t.to_email,c.recipient_email,c.provider_message_id from tenant_email_outbox t
      join communication_logs c on c.id=t.communication_log_id where t.email_type='test_email'`)
    expect(rows.rows).toEqual([{ to_email: request.to, recipient_email: request.to, provider_message_id: receipt.providerMessageId }])
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it('ett äldre misslyckat försök får aldrig leverera till ett tidigare adressval efter nytt omtag', async () => {
  const request = { ...testInput, customerId: scope.customerId }
  await sendCompanyEmail(request)
  const prior = await io.db.query<{id: string}>("update tenant_email_outbox set max_attempts=1 where email_type='test_email' returning id")
  io.send.mockRejectedValueOnce(new Error('first_provider_error'))
  expect(await testTick()).toMatchObject({ failed: 1 })
  const current = await sendCompanyEmail({ ...request, to: 'other@example.invalid' })
  expect(current.ok).toBe(true)
  expect((await sendTenantEmailNow(prior.rows[0].id)).ok).toBe(false)
  expect(io.send).toHaveBeenCalledTimes(1)
  await testTick()
  expect(io.send).toHaveBeenCalledTimes(2)
  expect(io.send).toHaveBeenLastCalledWith(expect.objectContaining({ to: 'other@example.invalid' }))
  expect(await io.db.query('select recipient_email,provider_message_id from communication_logs where id=$1', [current.log.id]))
    .toMatchObject({ rows: [{ recipient_email: 'other@example.invalid', provider_message_id: receipt.providerMessageId }] })
})

it('låser rätt bolag, logg, version och mottagare i en transaktion', async () => {
  const grant = await io.db.query(`select rolname from pg_roles where rolname in ('service_role','anon','authenticated')
    and has_function_privilege(oid,'public.gridex_queue_company_email_v1(uuid,jsonb,jsonb,text)','execute')`)
  expect(grant.rows).toEqual([{ rolname: 'service_role' }])
  await io.db.query(`insert into public.communication_logs(id,company_id,status,event_key,template_key,idempotency_key,recipient_email)
    values ($1,$2,'failed','test_email','test_email','test-key','recipient@example.invalid')`, [id(45),scope.companyId])
  const log = { id: id(45), company_id: scope.companyId, status: 'queued', event_key: 'test_email', template_key: 'test_email',
    idempotency_key: 'test-key', recipient_email: testInput.to, subject: 'Test' }
  const outbox = { id: id(46), company_id: scope.companyId, communication_log_id: log.id, email_type: 'test_email',
    to_email: testInput.to, from_email: sender.from, subject: 'Test', html_body: 'Test', status: 'queued' }
  const reserve = (change = {}, prior = {}) => supabaseService.rpc('gridex_queue_company_email_v1', {
    p_company_id: scope.companyId, p_log: { ...log, ...prior }, p_outbox: { ...outbox, ...change }, p_expected_status: 'failed',
  })
  expect((await reserve({ company_id: id(11) })).error?.code).toBe('42501')
  expect((await reserve({ to_email: 'other@example.invalid' })).error?.code).toBe('22023')
  expect((await reserve({}, { expected_revision: id(99) })).data).toBeNull()
  expect((await reserve({ id: mail })).error?.code).toBe('23505')
  expect((await io.db.query('select status from communication_logs where id=$1', [log.id])).rows).toEqual([{ status: 'failed' }])
  expect(await reserve()).toMatchObject({ error: null, data: { id: log.id, status: 'queued', metadata: { company_email_revision: outbox.id } } })
  expect((await reserve()).data).toBeNull()
  expect(await testState()).toHaveLength(1)
})

it('en samtidig ny köpost vinner mellan adresskontroll och manuell reservation', async () => {
  const request = { ...testInput, customerId: scope.customerId }
  const first = await sendCompanyEmail(request)
  const prior = await io.db.query<{id: string}>("update tenant_email_outbox set max_attempts=1 where email_type='test_email' returning id")
  io.send.mockRejectedValueOnce(new Error('first_provider_error'))
  expect(await testTick()).toMatchObject({ failed: 1 })
  const commit = io.db.transaction.bind(io.db)
  io.onLogRead.mockImplementationOnce(() => {
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      const row = await commit(callback)
      await sendCompanyEmail({ ...request, to: 'other@example.invalid' })
      return row
    })
  })
  try {
    expect((await sendTenantEmailNow(prior.rows[0].id)).ok).toBe(false)
    expect(await markCommunicationFailed(first.log.id, 'late_failure', scope.companyId, prior.rows[0].id)).toBeNull()
    expect(io.send).toHaveBeenCalledTimes(1)
    expect((await io.db.query('select status,lock_token from tenant_email_outbox where id=$1', [prior.rows[0].id])).rows)
      .toEqual([{ status: 'failed', lock_token: null }])
    expect(await testTick()).toMatchObject({ sent: 1 })
    expect(io.send).toHaveBeenLastCalledWith(expect.objectContaining({ to: 'other@example.invalid' }))
  } finally { vi.restoreAllMocks() }
})

it('bevarar manuellt omtag av samma köpost med samma mottagare', async () => {
  await sendCompanyEmail(testInput)
  const prior = await io.db.query<{id: string}>("update tenant_email_outbox set max_attempts=1 where email_type='test_email' returning id")
  io.send.mockRejectedValueOnce(new Error('first_provider_error'))
  expect(await testTick()).toMatchObject({ failed: 1 })
  expect(await sendTenantEmailNow(prior.rows[0].id)).toEqual({ ok: true, messageId: receipt.providerMessageId })
  expect(await testState()).toEqual([{ status: 'sent', log_status: 'sent', log_receipt: receipt.providerMessageId }])
  expect(io.send).toHaveBeenCalledTimes(2)
  expect(io.send.mock.calls[0][0].idempotencyKey).toEqual(io.send.mock.calls[1][0].idempotencyKey)
})

it('visar lagrat kvitto utan kommunikationslogg vid tappat svar efter skrivning', async () => {
  await io.db.query("update tenant_email_outbox set communication_log_id=null,email_type='customer_notice' where id=$1", [mail])
  const commit = io.db.transaction.bind(io.db)
  io.send.mockImplementationOnce(async () => {
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      await commit(callback)
      throw new Error('after_commit')
    })
    return receipt
  })
  try {
    expect(await sendTenantEmailNow(mail)).toEqual({ ok: true, messageId: receipt.providerMessageId })
    expect(io.send).toHaveBeenCalledTimes(1)
    expect(io.event).not.toHaveBeenCalled()
  } finally { vi.restoreAllMocks() }
})

it('testknappen föregriper inte ett schemalagt omtag när första körningen redan fått ett övergående fel', async () => {
  const form = new FormData()
  form.set('company_id', scope.companyId)
  form.set('to', testInput.to)
  const commit = io.db.transaction.bind(io.db)
  io.send.mockRejectedValueOnce(new Error('temporary_failure'))
  io.onInsert.mockImplementation(target => {
    if (target !== 'tenant_email_outbox') return
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      const row = await commit(callback)
      await testTick()
      return row
    })
  })
  try {
    await expect(sendCompanyTestEmailAction(form)).rejects.toThrow(/\?error=/)
    expect(await testState()).toEqual([{ status: 'queued', log_status: 'queued', log_receipt: null }])
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it('kopplar ett leveransfel vars första uppslag saknar kvitto och vars lagring sker efter avstämningen', async () => {
  const webhook = await vi.importActual<typeof import('@/lib/email/resendWebhookEvents')>('@/lib/email/resendWebhookEvents')
  io.replay.mockImplementation(webhook.replayPendingResendEventsForMessage)
  const commit = io.db.transaction.bind(io.db)
  let release!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  let pending!: ReturnType<typeof webhook.processResendWebhookEvent>
  const eventId = 'failed-after-replay'
  io.send.mockImplementationOnce(async () => {
    let checked!: () => void
    const lookup = new Promise<void>(resolve => { checked = resolve })
    io.onLogRead.mockImplementationOnce(() => {
      vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
        const row = await commit(callback)
        checked()
        await pause
        return row
      })
    })
    pending = webhook.processResendWebhookEvent({
      type: 'email.failed', created_at: new Date().toISOString(), data: { email_id: receipt.providerMessageId },
    } as never, { id: eventId, timestamp: '1', signature: 'v1,x' })
    await lookup
    return receipt
  })
  try {
    expect(await sendTenantEmailNow(mail)).toEqual({ ok: true, messageId: receipt.providerMessageId })
    expect(await state()).toMatchObject({ log_status: 'sent' })
    expect(io.replay).toHaveBeenCalledExactlyOnceWith(receipt.providerMessageId)
    expect((await io.db.query('select id from communication_log_events where provider_event_id=$1', [eventId])).rows).toHaveLength(0)
    release()
    const result = await pending
    expect(result).toMatchObject({ tracked: true, matchedLogId: scope.communicationLogId })
    expect(await state()).toMatchObject({ log_status: 'failed', log_receipt: receipt.providerMessageId })
    const events = await io.db.query('select company_id,communication_log_id,processed_at is not null processed from communication_log_events where provider_event_id=$1', [eventId])
    expect(events.rows).toEqual([{ company_id: scope.companyId, communication_log_id: scope.communicationLogId, processed: true }])
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { release(); vi.restoreAllMocks() }
})

it.each(['direct', 'signature', 'event'])('ett befintligt omtag återupptar oavslutat felbesked efter avbrott i avstämningen (%s)', async mode => {
  const webhook = await vi.importActual<typeof import('@/lib/email/resendWebhookEvents')>('@/lib/email/resendWebhookEvents')
  const eventId = 'failed-pending-' + mode
  const providerMessageId = 'message-' + mode
  const prior = mode === 'event' ? await sendCompanyEmail(testInput) : null
  const logId = prior?.log.id ?? scope.communicationLogId
  io.replay.mockImplementationOnce(async message => {
    io.failLogs = 1
    return webhook.replayPendingResendEventsForMessage(message)
  }).mockImplementation(webhook.replayPendingResendEventsForMessage)
  io.send.mockImplementationOnce(async () => {
    await webhook.processResendWebhookEvent({
      type: 'email.failed', created_at: new Date().toISOString(), data: { email_id: providerMessageId },
    } as never, { id: eventId, timestamp: '1', signature: 'v1,x' })
    return { status: 'sent', providerMessageId }
  })
  const check = () => io.db.query(`select l.status, e.processed_at is not null processed
    from communication_log_events e join communication_logs l on l.id=e.communication_log_id and l.company_id=e.company_id
    where e.provider_event_id=$1 and l.id=$2 and l.provider_message_id=$3`, [eventId,logId,providerMessageId])
  await (prior ? testTick() : tick())
  expect((await check()).rows).toEqual([{ status: 'sent', processed: false }])
  if (prior) await sendCompanyEmail(testInput)
  else if (mode === 'signature') await sendContractSignatureEmailNow(scope)
  else await sendTenantEmailNow(mail)
  expect((await check()).rows).toEqual([{ status: 'failed', processed: true }])
  expect(io.event).toHaveBeenCalledTimes(1)
  expect(io.send).toHaveBeenCalledTimes(1)
})

it.each(['queued','sent','processing','delivery_uncertain'])('ett äldre fel för samma adress får inte sändas när samma logg utan version har en ny köpost (%s)', async status => {
  const first = await sendCompanyEmail(testInput)
  const old = await io.db.query<{id: string}>("update tenant_email_outbox set max_attempts=1 where email_type='test_email' returning id")
  io.send.mockRejectedValueOnce(new Error('first_provider_error'))
  expect(await testTick()).toMatchObject({ failed: 1 })
  const current = await sendCompanyEmail(testInput)
  expect(current.log.id).toBe(first.log.id)
  await io.db.query("update communication_logs set metadata=metadata-'company_email_revision' where id=$1", [first.log.id])
  if (status === 'sent') expect(await testTick()).toMatchObject({ sent: 1 })
  else if (status !== 'queued') await io.db.query("update tenant_email_outbox set status=$1 where email_type='test_email' and status='queued'", [status])
  const before = await testState()
  const result = await sendTenantEmailNow(old.rows[0].id)
  expect(result.ok).toBe(false)
  expect(io.send).toHaveBeenCalledTimes(status === 'sent' ? 2 : 1)
  expect(await testState()).toEqual(before)
})

it.each(['email.delivered', 'email.failed'])('skyddar äldre loggens leverantörsbesked även när den andra köposten saknas (%s)', async type => {
  const webhook = await vi.importActual<typeof import('@/lib/email/resendWebhookEvents')>('@/lib/email/resendWebhookEvents')
  const first = await sendCompanyEmail(testInput)
  const old = await io.db.query<{id: string}>("update tenant_email_outbox set max_attempts=1 where email_type='test_email' returning id")
  io.send.mockRejectedValueOnce(new Error('first_provider_error'))
  expect(await testTick()).toMatchObject({ failed: 1 })
  await sendCompanyEmail(testInput)
  await io.db.query("update communication_logs set metadata=metadata-'company_email_revision' where id=$1", [first.log.id])
  expect(await testTick()).toMatchObject({ sent: 1 })
  const applied = await webhook.processResendWebhookEvent({
    type, created_at: new Date().toISOString(), data: { email_id: receipt.providerMessageId },
  } as never, { id: 'terminal-' + type, timestamp: '1', signature: 'v1,x' })
  expect(applied.matchedLogId).toBe(first.log.id)
  await io.db.query("delete from tenant_email_outbox where communication_log_id=$1 and status='sent'", [first.log.id])
  expect((await sendTenantEmailNow(old.rows[0].id)).ok).toBe(false)
  expect(io.send).toHaveBeenCalledTimes(2)
  expect(await testState()).toEqual([{ status: 'failed', log_status: type.split('.')[1], log_receipt: receipt.providerMessageId }])
})

async function legacyPair(changedAddress: boolean) {
  const first = await sendCompanyEmail({ ...testInput, customerId: scope.customerId })
  const logId = first.log.id
  const old = await io.db.query<{id: string,provider_idempotency_key: string}>(
    'select id,provider_idempotency_key from tenant_email_outbox where communication_log_id=$1', [logId])
  const to = changedAddress ? 'current@example.invalid' : testInput.to
  // Before the atomic queue operation, two INSERTs could share a log while
  // carrying independent provider keys, even after an address change.
  await io.db.query("update communication_logs set metadata=metadata-'company_email_revision',recipient_email=$1 where id=$2", [to,logId])
  const latest = await enqueueTenantEmail({
    companyId: scope.companyId, customerId: scope.customerId, communicationLogId: logId,
    emailType: testInput.eventKey, to, from: sender.from, subject: 'Test', html: 'Updated',
  })
  expect(latest.provider_idempotency_key).not.toEqual(old.rows[0].provider_idempotency_key)
  return { logId, oldId: old.rows[0].id, latest, to }
}

it.each(['tick','changed','two_ticks','overlap','direct'])('lämnar två äldre samtidiga köposter för samma logg till granskning (%s)', async mode => {
  const pair = await legacyPair(mode === 'changed' || mode === 'overlap')
  const history = () => io.db.query('select * from communication_logs where id=$1', [pair.logId])
  const before = (await history()).rows
  const notifications: string[] = []
  const run = async () => {
    const batch = await testTick()
    notifications.push(...batch.errors.map(({ id }) => id))
  }
  if (mode === 'overlap') {
    io.policy.mockResolvedValueOnce({ allowed: true }).mockImplementationOnce(async () => { await run(); return { allowed: true } })
  }
  if (mode === 'two_ticks') await Promise.all([run(), run()])
  else if (mode === 'direct') {
    const both = await Promise.all([sendTenantEmailNow(pair.oldId), sendTenantEmailNow(pair.latest.id)])
    for (const result of both) expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/granska/i) })
  } else await run()
  expect(io.send).not.toHaveBeenCalled()
  if (mode !== 'direct') expect(new Set(notifications)).toEqual(new Set([pair.oldId, pair.latest.id]))
  expect((await history()).rows).toEqual(before)
  const held = await io.db.query(`select status,attempts,delivery_uncertain_at is not null review,last_error,lock_token
    from tenant_email_outbox where communication_log_id=$1`, [pair.logId])
  expect(held.rows).toEqual(Array(2).fill({ status: 'delivery_uncertain', attempts: 0, review: true, last_error: expect.stringMatching(/granska/i), lock_token: null }))
  expect(await testTick()).toMatchObject({ scanned: 0, errors: [] })
  expect(io.send).not.toHaveBeenCalled()
})

it('bevarar ett redan lagrat kvitto när en äldre köpost saknar version', async () => {
  const { logId, oldId, latest } = await legacyPair(false)
  await io.db.query("update tenant_email_outbox set status='sent',sent_at=now(),provider_message_id='saved' where id=$1", [latest.id])
  await io.db.query("update communication_logs set status='delivered',sent_at=now(),delivered_at=now(),provider_message_id='saved' where id=$1", [logId])
  const before = await io.db.query('select * from communication_logs where id=$1', [logId])
  const result = await testTick()
  expect(io.send).not.toHaveBeenCalled()
  expect(result).toMatchObject({ sent: 0, skipped: 1, errors: [{ id: oldId }] })
  expect((await io.db.query('select * from communication_logs where id=$1', [logId])).rows).toEqual(before.rows)
  expect((await io.db.query('select status from tenant_email_outbox where id=$1', [oldId])).rows).toEqual([{ status: 'delivery_uncertain' }])
})

async function review(outboxId: string, actor = 7) {
  const { rows } = await io.db.query<{ delivery_review_id: string | null }>(
    'select delivery_review_id from tenant_email_outbox where company_id=$1 and id=$2', [scope.companyId, outboxId])
  return requeueUncertainTenantEmail({ outboxId, companyId: scope.companyId, actorUserId: id(actor),
    reviewedEmailAttemptId: rows[0]?.delivery_review_id })
}

it('låter en handläggare välja rätt mottagare och behåller den valda nyckeln vid omförsök', async () => {
  const { oldId, latest, to } = await legacyPair(true)
  await testTick()
  expect(await review(oldId)).toMatchObject({ ok: false })
  expect(await review(latest.id)).toMatchObject({ ok: true })
  io.send.mockRejectedValueOnce(new Error('temporary_error'))
  expect(await testTick()).toMatchObject({ retried: 1 })
  await io.db.query("update tenant_email_outbox set next_attempt_at=now()-interval '1 minute' where id=$1", [latest.id])
  expect(await testTick()).toMatchObject({ sent: 1 })
  expect(io.send).toHaveBeenCalledTimes(2)
  for (const [sent] of io.send.mock.calls) expect(sent).toMatchObject({ to, idempotencyKey: latest.provider_idempotency_key })
  expect(await review(oldId)).toMatchObject({ ok: false })
  await testTick()
  expect(io.send).toHaveBeenCalledTimes(2)
  expect(io.event).toHaveBeenCalledTimes(1)
})

it('två samtidiga handläggarval av olika rader ger högst en leverans', async () => {
  const { oldId, latest } = await legacyPair(false)
  await testTick()
  const choices = await Promise.all([review(oldId), review(latest.id, 8)])
  const approved = choices.filter(choice => choice.ok)
  expect(approved.length).toBeLessThanOrEqual(1)
  await Promise.all([testTick(), testTick()])
  expect(io.send).toHaveBeenCalledTimes(approved.length)
  if (!approved.length) {
    expect(await review(latest.id)).toMatchObject({ ok: true })
    await testTick()
  }
  expect(io.send).toHaveBeenCalledTimes(1)
  expect(io.event).toHaveBeenCalledTimes(1)
  const before = await testState()
  expect(before).toContainEqual({ status: 'sent', log_status: 'sent', log_receipt: receipt.providerMessageId })
  expect(await review(oldId)).toMatchObject({ ok: false })
  expect(await review(latest.id, 8)).toMatchObject({ ok: false })
  await testTick()
  expect(io.send).toHaveBeenCalledTimes(1)
  expect(await testState()).toEqual(before)
})

it('ett sparat handläggarval håller för svarsförlust före leveransen', async () => {
  const { oldId, latest } = await legacyPair(false)
  await testTick()
  const commit = io.db.transaction.bind(io.db)
  io.onOutboxWrite.mockImplementationOnce(() => {
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      await commit(callback)
      throw new Error('lost_review_response')
    })
  })
  try {
    await expect(review(latest.id)).rejects.toMatchObject({ message: 'lost_review_response' })
    expect(await review(oldId, 8)).toMatchObject({ ok: false })
    expect(io.send).not.toHaveBeenCalled()
    await Promise.all([testTick(), testTick()])
    expect(io.send).toHaveBeenCalledTimes(1)
    expect(io.send).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: latest.provider_idempotency_key }))
    expect(io.event).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it('en verklig transportosäkerhet på en annan köpost får aldrig tolkas som en orörd dubblett', async () => {
  const { oldId, latest } = await legacyPair(false)
  await io.db.query(`update tenant_email_outbox set status='delivery_uncertain',
    failure_reason='delivery_uncertain_after_provider_send',provider_message_id='prior' where id=$1`, [oldId])
  await testTick()
  expect(await review(latest.id)).toMatchObject({ ok: false })
  expect(io.send).not.toHaveBeenCalled()
  expect((await io.db.query('select provider_message_id from tenant_email_outbox where id=$1', [oldId])).rows)
    .toEqual([{ provider_message_id: 'prior' }])
})

it('avbruten reservation efter beslut ger ingen transport på den gamla handläggarens försök', async () => {
  const { oldId, latest } = await legacyPair(false)
  await testTick()
  expect(await review(latest.id)).toMatchObject({ ok: true })
  io.policy.mockResolvedValueOnce({ allowed: true }).mockImplementationOnce(async () => {
    await io.db.query("update tenant_email_outbox set locked_at=now()-interval '16 minutes' where id=$1 and status='processing'", [latest.id])
    await testTick()
    return { allowed: true }
  })
  await testTick()
  expect(io.send).not.toHaveBeenCalled()
  expect(await review(oldId, 8)).toMatchObject({ ok: false })
  expect(await review(latest.id)).toMatchObject({ ok: true })
  await testTick()
  expect(io.send).toHaveBeenCalledTimes(1)
  expect(io.send).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: latest.provider_idempotency_key }))
})

it('lämnar vanliga godkända omtag utan dubblettmarkering', async () => {
  await sendCompanyEmail(testInput)
  const pending = await io.db.query<{id: string}>(`update tenant_email_outbox set status='delivery_uncertain',
    failure_reason='delivery_uncertain_after_stale_processing_lock' where email_type='test_email' returning id`)
  expect(await review(pending.rows[0].id)).toMatchObject({ ok: true })
  expect((await io.db.query('select status,failure_reason from tenant_email_outbox where id=$1', [pending.rows[0].id])).rows)
    .toEqual([{ status: 'queued', failure_reason: null }])
  await testTick()
  expect(io.send).toHaveBeenCalledTimes(1)
})

it('respekterar ett sparat leverantörskvitto på en äldre rad trots status failed', async () => {
  const { oldId, latest } = await legacyPair(false)
  await io.db.query("update tenant_email_outbox set status='failed',provider_message_id='prior' where id=$1", [oldId])
  await testTick()
  expect(io.send).not.toHaveBeenCalled()
  expect(await review(latest.id)).toMatchObject({ ok: false })
  expect((await io.db.query('select provider_message_id from tenant_email_outbox where id=$1', [oldId])).rows)
    .toEqual([{ provider_message_id: 'prior' }])
})

it.each([
  ['contract.confirmation_sent', 'contract.cooling_off_sent', 'first_mail_owner_consent_required'],
  ['contract.cooling_off_sent', 'contract.confirmation_sent', 'email_delivery_blocked'],
])('behåller spärrad %s när bara %s behöver köas om', async (held, missing, reason) => {
  const request = (eventKey: string) => ({
    ...testInput, eventKey, templateKey: eventKey, customerId: scope.customerId,
    idempotencyKey: `signed:${scope.signatureRequestId}:${eventKey}`, legalOrCritical: true,
    metadata: { signature_request_id: scope.signatureRequestId, contract_id: scope.contractId },
  })
  const first = await sendCompanyEmail(request(held))
  expect(first.ok).toBe(true)
  io.onInsert.mockImplementationOnce(() => { throw new Error('synthetic_queue_error') })
  const failed = await sendCompanyEmail(request(missing))
  expect(failed).toMatchObject({ ok: false, log: { status: 'failed' } })
  const ids = [first.log.id, failed.log.id]
  try {
    await io.db.query(`update tenant_email_outbox set status='blocked_tenant_state',blocked_at=now(),blocked_reason=$2
      where communication_log_id=$1 and status='queued' and attempts=0 and sent_at is null`, [first.log.id, reason])
    const snapshot = async () => (await io.db.query<{ mail: { id: string }, log: { id: string } }>(
      `select to_jsonb(t) mail, to_jsonb(l) log from communication_logs l join tenant_email_outbox t on t.communication_log_id=l.id
       where l.id in ($1,$2) order by l.id=$1 desc`, ids)).rows
    const before = await snapshot()
    expect(before).toMatchObject([{ mail: { status: 'blocked_tenant_state', blocked_reason: reason } }])
    const { mail: original, log } = before[0]
    for (const withMail of [true, false]) {
      const result = await supabaseService.rpc('gridex_queue_company_email_v1', {
        p_company_id: scope.companyId, p_expected_status: 'queued',
        p_log: { ...log, expected_revision: original.id, status: withMail ? 'queued' : 'failed' },
        p_outbox: withMail ? { ...original, status: 'queued', id: id(93) } : null,
      })
      expect(result).toMatchObject({ error: null, data: null })
      expect(await snapshot()).toEqual(before)
    }
    let previous: typeof before | undefined
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await sendCompanyEmail(request(held))).toMatchObject({ ok: false, error: reason, log: { id: first.log.id } })
      expect(await sendCompanyEmail(request(missing))).toMatchObject({ ok: true, log: { id: failed.log.id, status: 'queued' } })
      const rows = await snapshot()
      expect(rows).toHaveLength(2)
      expect(rows[0]).toEqual(before[0])
      expect(rows[1]).toMatchObject({ mail: { status: 'queued', attempts: 0, email_type: missing, provider_message_id: null } })
      if (previous) expect(rows).toEqual(previous)
      previous = rows
    }
    expect(io.send).not.toHaveBeenCalled()
  } finally {
    await io.db.query('delete from tenant_email_outbox where communication_log_id in ($1,$2)', ids)
    await io.db.query('delete from communication_logs where id in ($1,$2)', ids)
  }
})

it.each(['cron', 'signature'])('leverantörens nej stoppar mejlet med skäl och köar inte om det (%s)', async mode => {
  io.send.mockRejectedValue(new EmailProviderRefusedError('domain is not verified', 'mail_sender_not_approved'))
  if (mode === 'cron') await tick(); else expect(await sendContractSignatureEmailNow(scope)).toEqual({ status: 'blocked_tenant_state' })
  await tick()
  expect(io.send).toHaveBeenCalledTimes(1)
  const { rows } = await io.db.query('select status,blocked_reason,attempts,lock_token,delivery_uncertain_at from tenant_email_outbox where id=$1', [mail])
  expect(rows).toEqual([{ status: 'blocked_tenant_state', blocked_reason: 'mail_sender_not_approved', attempts: 0, lock_token: null, delivery_uncertain_at: null }])
})
it('ett avbrott hos leverantören är fortfarande en oklar leverans', async () => {
  io.send.mockRejectedValue(new Error('timeout'))
  await tick(); await tick()
  expect(io.send).toHaveBeenCalledTimes(1)
  expect((await io.db.query('select status from tenant_email_outbox where id=$1', [mail])).rows).toEqual([{ status: 'delivery_uncertain' }])
})

it.each([1, 2, 3])('låter mejlet vänta vid gemensamt stopp i kontroll %i och skickar det en gång efteråt', async check => {
  for (let i=1; i<check; i++) io.policy.mockResolvedValueOnce({allowed:true})
  io.policy.mockResolvedValue({ allowed:false, reason_code:'platform_outbound_paused' })
  const before = await read() as { attempts:number; next_attempt_at: unknown }
  await tick()
  await tick()
  expect(io.send).not.toHaveBeenCalled()
  expect(await read()).toMatchObject({ status:'queued', attempts:before.attempts, next_attempt_at:before.next_attempt_at,
    lock_token:null, locked_at:null, provider_message_id:null })
  io.policy.mockResolvedValue({allowed:true})
  await tick()
  await tick()
  expect(io.send).toHaveBeenCalledTimes(1)
  expect(await state()).toMatchObject({ status:'sent', log_status:'sent', provider_message_id:receipt.providerMessageId })
})

it('kontrollerar att signeringslänken fortfarande gäller när stoppet hävs', async () => {
  io.policy.mockResolvedValue({ allowed:false, reason_code:'platform_outbound_paused' })
  await tick()
  expect(await read()).toMatchObject({ status:'queued', attempts:0 })
  try {
    vi.setSystemTime(new Date(Date.now()+48*60*60*1000))
    io.policy.mockResolvedValue({allowed:true})
    await tick()
    expect(io.send).not.toHaveBeenCalled()
    expect(await read()).toMatchObject({ status:'cancelled', attempts:0 })
  } finally {
    vi.useRealTimers()
  }
})

it.each(['password_reset', 'company_invite', 'withdrawal_received'])('även %s väntar om stoppet börjar efter att arbetaren tagit raden', async kind => {
  // The worker client sets the SQL role locally. Model its matching PostgREST claim
  // for the withdrawal reservation, which checks auth.role() as well.
  const withdrawal = kind === 'withdrawal_received'
  if (withdrawal) await io.db.exec(`set request.jwt.claim.role = 'service_role'; set request.jwt.claims = '{"role":"service_role"}'`)
  try {
    await io.db.query('update tenant_email_outbox set email_type=$1,communication_log_id=null where id=$2', [kind,mail])
    const before = await read() as { attempts:number }
    io.policy.mockResolvedValueOnce({allowed:true}).mockResolvedValueOnce({allowed:true})
      .mockResolvedValue({ allowed:false, reason_code:'platform_outbound_paused' })
    await tick()
    expect(io.send).not.toHaveBeenCalled()
    expect(await read()).toMatchObject({status:'queued', attempts:before.attempts, lock_token:null, locked_at:null})
    if (withdrawal) {
      expect((await io.db.query('select 1 from gridex_case_confirmation.withdrawal_provider_entries where outbox_id=$1',[mail])).rows).toEqual([])
    }
    io.policy.mockResolvedValue({allowed:true})
    await tick()
    await tick()
    expect(io.send).toHaveBeenCalledTimes(1)
    expect(await read()).toMatchObject({status:'sent',provider_message_id:receipt.providerMessageId})
  } finally {
    if (withdrawal) await io.db.exec('reset request.jwt.claim.role; reset request.jwt.claims')
  }
})
