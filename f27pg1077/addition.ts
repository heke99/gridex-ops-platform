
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
