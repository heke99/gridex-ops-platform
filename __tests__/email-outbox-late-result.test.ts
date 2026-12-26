import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, send: vi.fn(), policy: vi.fn(), event: vi.fn(), failWrites: 0 }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db, {
  fault: ({ kind, target }) => {
    if (kind === 'update' && target === 'tenant_email_outbox' && io.failWrites > 0) {
      io.failWrites--
      throw new Error('synthetic_write_failure')
    }
  },
}) }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: io.policy }))
vi.mock('@/lib/gdpr/restriction', () => ({ isCustomerProcessingRestricted: async () => false }))
vi.mock('@/lib/email/resendWebhookEvents', () => ({ replayPendingResendEventsForMessage: async () => undefined }))
vi.mock('@/lib/email/emailDomainEvents', () => ({ emitCommunicationSentDomainEvents: io.event }))

import { supabaseService } from '@/lib/supabase/service'
import { markCommunicationFailed } from '@/lib/email/communicationLogs'
import { processTenantEmailOutbox, requeueUncertainTenantEmail, sendContractSignatureEmailNow, sendTenantEmailNow } from '@/lib/email/emailOutbox'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const scope = { companyId: id(1), customerId: id(2), contractId: id(3), signatureRequestId: id(4), communicationLogId: id(5) }
const mail = id(6)
const read = async () => (await io.db.query(`select * from tenant_email_outbox where id = '${mail}'`)).rows[0]
const tick = () => processTenantEmailOutbox({ companyId: scope.companyId })
const requeue = () => requeueUncertainTenantEmail({ outboxId: mail, companyId: scope.companyId, actorUserId: id(7) })
const receipt = { status: 'sent', providerMessageId: 'new-receipt' }

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs'])
  await io.db.exec(`set session_replication_role = replica;
    insert into companies(id,name,status) values('${id(1)}','A','active');
    insert into customers(id,company_id,status) values('${id(2)}','${id(1)}','active');
    insert into customer_contracts(id,company_id,customer_id,status) values('${id(3)}','${id(1)}','${id(2)}','pending_signature');
    insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,expires_at,recipient_email)
      values('${id(4)}','${id(1)}','${id(2)}','${id(3)}',repeat('a',64),now()+interval '1 day','recipient@example.invalid');
    set session_replication_role = origin;`)
}, 300_000)
afterAll(async () => { await io.db?.close() })

beforeEach(async () => {
  io.event.mockReset().mockResolvedValue(undefined)
  io.policy.mockReset().mockResolvedValue({ allowed: true })
  io.send.mockReset().mockResolvedValue(receipt)
  io.failWrites = 0
  await io.db.exec(`set session_replication_role = replica;
    delete from tenant_email_outbox where id = '${mail}';
    delete from communication_logs where id = '${id(5)}';
    insert into communication_logs(id,company_id,customer_id,contract_id,event_key,recipient_email,metadata)
      values('${id(5)}','${id(1)}','${id(2)}','${id(3)}','contract.signature_requested','recipient@example.invalid','{"signature_request_id":"${id(4)}"}');
    insert into tenant_email_outbox(id,company_id,customer_id,communication_log_id,email_type,to_email,from_email,subject,html_body)
      values('${mail}','${id(1)}','${id(2)}','${id(5)}','contract.signature_requested','recipient@example.invalid','sender@example.invalid','Test','Test');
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
  await tick()
  expect(io.event).toHaveBeenCalledTimes(1)
  expect(await state()).toMatchObject({
    status: 'sent', provider_message_id: receipt.providerMessageId, log_status: 'sent', log_receipt: receipt.providerMessageId,
  })
  await tick()
  expect(io.send).toHaveBeenCalledTimes(1)
})

it('bevarar ett lagrat kvitto om svaret från skrivningen går förlorat', async () => {
  const commit = io.db.transaction.bind(io.db)
  io.send.mockImplementationOnce(async () => {
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      await commit(callback)
      throw new Error('after_commit')
    })
    return receipt
  })
  try {
    expect(await sendContractSignatureEmailNow(scope)).toEqual({ status: 'sent' })
    expect(await state()).toMatchObject({ status: 'sent', provider_message_id: receipt.providerMessageId })
    await tick()
    expect(io.send).toHaveBeenCalledTimes(1)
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
