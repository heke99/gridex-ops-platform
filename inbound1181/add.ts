
// Kör detta fall i en egen kopia med -t 'INBOUND1181' så andra prov inte redan har skapat E73.
it('INBOUND1181 spontan E66 utan E73-avtal eller begäran besvaras en gång', async () => {
  const absent = async () => {
    expect(await rows(`select
      (select count(*)::int from tenant_bilateral_agreements
         where company_id in ($1,$2) and lower(btrim(capability_code))='utilts_e73') agreements,
      (select count(*)::int from ediel_messages
         where company_id in ($1,$2) and upper(btrim(message_code))='E73') e73,
      (select count(*)::int from grid_owner_data_requests
         where company_id=$1 and metering_point_id=$3) requests`, [c.id, gridex.id, account.pointId]))
      .toEqual([{ agreements: 0, e73: 0, requests: 0 }])
  }
  const payload = single()
  expect(payload).not.toContain('RFF+ACW:')
  expect(await rows('select id from ediel_messages where raw_payload=$1', [payload])).toEqual([])
  await absent()
  send(payload)
  expect(await run(6)).toBe('[]')
  expect(await state(payload)).toMatchObject({ phase: 'complete', unqueued: 0 })
  expect(await rows(`select company_id,grid_owner_data_request_id from ediel_messages
    where raw_payload=$1 and direction='inbound' and message_code='E66' and environment='test'`, [payload]))
    .toEqual([{ company_id: c.id, grid_owner_data_request_id: null }])
  await expectAnswers(payload, positive(payload))
  expect(await rows(`select o.message_family,o.status,o.company_id from ediel_outbox o join ediel_messages m on m.id=o.source_message_id
    where m.raw_payload=$1 order by o.created_at`, [payload])).toEqual([CONTRL, APERAK].map(message_family => ({ message_family, status: 'queued', company_id: c.id })))
  expect(await cases(payload)).toEqual([])
  await absent()
  await again(payload)
  await absent()
  expect(delivery).not.toHaveBeenCalled()
}, 300000)
