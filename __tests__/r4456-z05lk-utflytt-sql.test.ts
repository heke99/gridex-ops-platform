// r4456: PM.10, NY.63, KQ7
import { expect, test } from 'vitest'
import { apply, db, end, parties, query, seed, setupMoveOut, start } from './helpers/z05lkMoveOut'

setupMoveOut([
  '20261229000000_ediel_production_direction_and_consumption_link', '20261229100000_ediel_production_company_settings', '20261229500000_ediel_production_receipt_obligation',
  '20270120250000_z05lk_independent_end',
  '20270120250001_z05lk_ack_scope',
  '20270120250002_z05lk_effect_scope',
  '20270120541700_ediel_held_ending_review',
])

const [a, b, c] = parties

async function periods(point: string) {
  return query(`select p.company_id, p.id, p.source_message_id, p.source_end_message_id, p.market_state_version,
    p.end_date::text, p.market_end_at at time zone 'Europe/Stockholm' = timestamp '2027-07-01' as midnight,
    p.market_end_at = timestamptz '2027-06-30 22:00Z' as exact, p.status
    from public.customer_supply_periods p join public.metering_points m on m.id=p.metering_point_id
    where m.ediel_metering_point_id=$1 order by p.company_id`, [point])
}

async function counts(source: string) {
  return (await query(`select
    (select count(*)::int from gridex_received_sources.supply_source_transitions where source_message_id=$1) transitions,
    (select count(*)::int from gridex_received_sources.supply_object_effect_receipts where source_message_id=$1) effects,
    (select count(*)::int from gridex_bilateral_prodat.closure_end_receipts where source_message_id=$1) closures,
    (select count(*)::int from gridex_received_sources.supply_end_followups where source_message_id=$1) followups,
    (select count(*)::int from public.ediel_messages where related_message_id=$1 and direction='outbound') outbound`, [source]))[0]
}

async function checkAck(company: string, source: string) {
  const [{ hash }] = await query<{hash: string}>(
    'select payload_hash hash from gridex_received_sources.sources where company_id=$1 and source_message_id=$2', [company, source])
  await db.exec('set role service_role')
  try {
    await query('select public.ediel_require_prodat_bilateral_positive_source_v1($1,$2)', [company, source])
    await query('select public.ediel_require_recorded_prodat_bilateral_ack_source_v1($1,$2,$3)', [company, source, hash])
  } finally { await db.exec('reset role') }
}

test('Z05LK utan egen begäran avslutar båda riktningarna per bolag och behåller samma kvitton vid omkörning', async () => {
  const x = '735999999999999001', y = '735999999999999002'
  for (const party of parties) {
    await start(party, x)
    await start(party, y, 'production')
  }
  for (const [i, party] of parties.entries()) {
    const before = [await periods(x), await periods(y)]
    const source = await end(party, [{ point: x }, { point: y }])
    const result = await apply(party, source)
    expect(result).toMatchObject({ applied: true, idempotent: false })
    expect(new Set(result.effectReceiptIds).size).toBe(2)
    const after = [await periods(x), await periods(y)]
    for (const [j, rows] of after.entries()) {
      expect(rows).toHaveLength(3)
      expect(rows[i]).toMatchObject({ company_id: party.company, source_end_message_id: source,
        end_date: '2027-06-30', midnight: true, exact: true, market_state_version: 1 })
      expect(rows.filter((_, n) => n !== i)).toEqual(before[j].filter((_, n) => n !== i))
    }
    await checkAck(party.company, source)
    expect(await apply(party, source)).toMatchObject({ applied: true, idempotent: true, effectReceiptIds: result.effectReceiptIds })
    expect([await periods(x), await periods(y)]).toEqual(after)
    expect(await counts(source)).toEqual({ transitions: 1, effects: 2, closures: 0, followups: 0, outbound: 0 })
  }
})

test.each([
  ['Z22', 'production', '735999999999999022'],
  ['Z23', 'production', '735999999999999023'],
  ['Z23', 'consumption', '735999999999999024'],
])('fristående %s (%s) med passerat slut ger precis ett uppföljningsärende', async (reason, direction, point) => {
  const o = await start(b, point, direction)
  const source = await end(b, [{ point: o.point, end: '202607012300' }], '54321', reason)
  const result = await apply(b, source)
  expect(result.applied).toBe(true)
  await checkAck(b.company, source)
  if (reason === 'Z23') {
    expect(await query('select gridex_bilateral_prodat.recorded_closure_end_current_v1($1,$2) ok', [b.company, source])).toEqual([{ ok: true }])
  }
  expect(await apply(b, source)).toMatchObject({ applied: true, idempotent: true, effectReceiptIds: result.effectReceiptIds })
  const receipt = result.effectReceiptIds![0]
  await db.exec('set role service_role')
  try {
    const followup = async () => (await query<{r: {caseId: string; status: string}}>(
      'select public.ediel_project_supply_end_followup_v1($1,$2,$3) r', [b.company, receipt, b.actor]))[0].r
    const first = await followup()
    expect(first).toMatchObject({ status: 'created', caseId: expect.any(String) })
    expect(await followup()).toMatchObject({ status: 'existing', caseId: first.caseId })
  } finally { await db.exec('reset role') }
  expect(await query(`select company_id,customer_id,metering_point_id,reason_category from public.customer_cases
    where source_ediel_message_id=$1`, [source])).toEqual([{ company_id: b.company, customer_id: b.customer,
    metering_point_id: o.meter, reason_category: 'final_metering_and_billing' }])
  expect(await counts(source)).toEqual({ transitions: 1, effects: 1, closures: 0, followups: 1, outbound: 0 })
})

const faults = ['identity', 'area', 'sender', 'unconfirmed', 'other-company']
test.each(faults)('ingen ändring vid %s', async fault => {
  const point = '73599999999999904' + faults.indexOf(fault)
  const o = await start(fault === 'other-company' ? c : a, point)
  if (fault === 'unconfirmed') await seed('delete from gridex_received_sources.supply_source_transitions where source_message_id=$1', [o.source])
  const source = await end(a, [{ point, identity: fault === 'identity' ? 'PERSON-B' : undefined,
    area: fault === 'area' ? 'ALT' : undefined }], fault === 'sender' ? '54322' : undefined)
  const before = await periods(point)
  const result = await apply(a, source)
  expect(result.partition).toMatchObject([{ disposition: 'held', reason: fault === 'unconfirmed' || fault === 'other-company'
    ? 'z05_accepted_relationship_baseline_required' : expect.stringMatching(/^z05_(accepted_relationship_baseline_required|original_object_mismatch)$/) }])
  expect(result.applied).toBe(false)
  expect(await periods(point)).toEqual(before)
  expect(await counts(source)).toEqual({ transitions: 0, effects: 0, closures: 0, followups: 0, outbound: 0 })
})

test('fristående utflytt för förbrukning vid svenskt månadsskifte ger uppföljning först när leveransen slutat', async () => {
  const meter = await start(a, '735999999999999098')
  const source = await end(a, [meter])
  const result = await apply(a, source)
  expect(result).toMatchObject({ applied: true, idempotent: false })
  expect(await periods(meter.point)).toMatchObject([{ id: meter.period, source_message_id: meter.source,
    source_end_message_id: source, end_date: '2027-06-30', exact: true, midnight: true }])
  await checkAck(a.company, source)
  await db.exec('set role service_role')
  try {
    const [row] = await query<{due: boolean; r: {status: string}}>(`select now() >= timestamptz '2027-06-30 22:00Z' due,
      public.ediel_project_supply_end_followup_v1($1,$2,$3) r`, [a.company, result.effectReceiptIds![0], a.actor])
    expect(row.r).toMatchObject(row.due ? { status: 'created' } : {
      status: 'not_applicable', reason: 'scheduled_end', dueAt: '2027-06-30T22:00:00+00:00',
    })
  } finally { await db.exec('reset role') }
})

test('fel kund på mittersta raden håller endast den raden även när hela meddelandet körs igen', async () => {
  const x = await start(c, '735999999999999091')
  const y = await start(c, '735999999999999092')
  const z = await start(c, '735999999999999093', 'production')
  const before = await periods(y.point)
  const source = await end(c, [x, { point: y.point, identity: 'PERSON-B' }, z])
  const result = await apply(c, source)
  expect(result).toMatchObject({ applied: true, idempotent: false, partition: [
    { object: { objectId: x.point }, disposition: 'applied' },
    { object: { objectId: y.point }, disposition: 'held', reason: 'z05_accepted_relationship_baseline_required' },
    { object: { objectId: z.point }, disposition: 'applied' },
  ] })
  expect(new Set(result.effectReceiptIds).size).toBe(2)
  expect(await periods(y.point)).toEqual(before)
  expect(await apply(c, source)).toEqual({ ...result, idempotent: true })
  for (const o of [x, z]) expect(await periods(o.point)).toMatchObject([{ id: o.period,
    source_end_message_id: source, market_state_version: 1, exact: true }])
  expect(await periods(y.point)).toEqual(before)
  expect(await counts(source)).toEqual({ transitions: 1, effects: 2, closures: 0, followups: 0, outbound: 0 })
})

test('ett redan avslutat objekt i ett nytt meddelande får inget nytt slut och blockerar inte nästa objekt', async () => {
  const x = await start(a, '735999999999999085')
  const y = await start(a, '735999999999999086', 'production')
  const original = await end(a, [x])
  expect(await apply(a, original)).toMatchObject({ applied: true, idempotent: false })
  const before = await periods(x.point)
  const next = await end(a, [{ point: x.point, end: '202707302300' }, y])
  const result = await apply(a, next)
  expect(result).toMatchObject({ applied: true, idempotent: false, partition: [
    { object: { objectId: x.point }, disposition: 'held', reason: 'z05_accepted_relationship_baseline_required' },
    { object: { objectId: y.point }, disposition: 'applied' },
  ] })
  expect(await apply(a, next)).toEqual({ ...result, idempotent: true })
  expect(await periods(x.point)).toEqual(before)
  expect(await periods(y.point)).toMatchObject([{ source_end_message_id: next, market_state_version: 1, exact: true }])
  for (const source of [original, next]) {
    expect(await counts(source)).toEqual({ transitions: 1, effects: 1, closures: 0, followups: 0, outbound: 0 })
  }
})

async function reviewFirstHeld(source: string) {
  const prior = await apply(a, source)
  expect(prior.partition?.[0]).toMatchObject({ disposition: 'held' })
  const part = prior.partition![0] as { object: { registers: { segmentIndex: number }[] }, reason: string }
  const index = part.object.registers[0].segmentIndex
  const alarm = {
    environment: 'test', ruleId: 'KQ7', subjectType: 'held_reply', subjectKey: source + ':' + index, status: 'action_required',
    dueAt: '2027-07-01T10:30:00Z', ruleEdition: 'R44.5.6', outcome: { result: 'held_reply_unanswered' },
    inputRefs: { edielMessageId: source, segmentIndex: index, messageCode: 'Z05', heldReason: part.reason },
  }
  await db.exec('set role service_role')
  const [{ review }] = await query<{ review: string }>("select public.gridex_ediel_rule_review_record_v1($1,$2,$3)->>'id' review", [a.company, a.actor, alarm])
  await db.exec('reset role')
  return async (party: typeof a) => {
    await db.exec('set role service_role')
    try {
      return (await query<{ result: string }>("select public.gridex_ediel_review_held_ending_v1($1,$2,$3,'Kontrollerat leveransen')->>'result' result", [party.company, party.actor, review]))[0].result
    } finally { await db.exec('reset role') }
  }
}

test('handläggaren kan verkställa hållet Z05 först när den egna leveransen stämmer', async () => {
  const point = '735999999999998051'
  const source = await end(a, [{ point }])
  const execute = await reviewFirstHeld(source)
  await start(b, point)
  await start(c, point)
  expect(await execute(a)).toBe('held')
  await expect(execute(b)).rejects.toThrow('ediel_rule_review_not_found')
  await expect(execute(c)).rejects.toThrow('ediel_rule_review_not_found')
  expect(await counts(source)).toMatchObject({ effects: 0 })
  await start(a, point)
  expect(await execute(a)).toBe('applied')
  expect(await execute(a)).toBe('unchanged')
  expect(await periods(point)).toMatchObject([{ company_id: a.company, source_end_message_id: source },
    { company_id: b.company, source_end_message_id: null }, { company_id: c.company, source_end_message_id: null }])
  expect(await counts(source)).toMatchObject({ effects: 1, transitions: 1, outbound: 0 })
  await checkAck(a.company, source)
})

test('omprövningen av en anläggning verkställer inte samtidigt en annan', async () => {
  const points = ['735999999999998052', '735999999999998053']
  const source = await end(a, points.map(point => ({ point })))
  const execute = await reviewFirstHeld(source)
  for (const point of points) await start(a, point)
  const before = await Promise.all(points.map(periods))
  expect(await execute(a)).toBe('held')
  expect(await Promise.all(points.map(periods))).toEqual(before)
  expect(await counts(source)).toEqual({ effects: 0, transitions: 0, closures: 0, followups: 0, outbound: 0 })
})
