// r4456: 3.13, PM.02
// Ett annullerat Z09D som aldrig har lämnat systemet släpper mätpunkten, och händelsen kan få ett nytt utkast.
// Hela schemat med alla spärrar på vid annulleringen, två bolag, start i sommartid och vintertid. Inget sänds.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { CAPTURE_BEFORE_COLLECTION_12, createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { draft, insertMessage, prepareProductionDrafts, reserve, scope, type Kind, type SqlRunner } from './helpers/productionDraftDatabase'
import { cancellationRefusal } from '@/lib/ediel/production/draftCancellation'

let db: PGlite
const run = () => db as unknown as SqlRunner
const ids = () => ({ intent: randomUUID(), request: randomUUID(), message: randomUUID() })
const rows = async (sql: string, args: unknown[] = []) => (await db.query<Record<string, unknown>>(sql, args)).rows
const cancel = (message: string, reason = 'Kasserat') => rows(`update ediel_messages set status='cancelled',failure_reason=$2 where id=$1`, [message, reason])
const periods = (n: number) => rows('select start_event_id "start",end_event_id "end",end_at is not null ended from gridex_received_sources.production_contract_periods where company_id=$1 order by start_at', [scope(n).company])
const origins = async (n: number) => (await rows('select message_id from gridex_received_sources.production_contract_origins where company_id=$1 order by message_id', [scope(n).company])).map(row => row.message_id)
const seed = (sql: string) => db.exec(`set session_replication_role=replica; ${sql}; set session_replication_role=origin;`)
const queued = async (n: number, message: string, status = 'queued') => {
  const item = randomUUID()
  await seed(`insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,message_family,message_code,environment) values('${item}','${scope(n).company}','${message}','${status}','${item}','PRODAT','Z09','production');
    update ediel_messages set status='queued' where id='${message}'`)
  return item
}
async function make(n: number, kind: Kind) {
  const own = ids()
  expect(await draft(run(), n, kind, own)).toMatchObject({ status: 'reserved', messageId: null })
  return own
}
const migrations = ['20270120523000_production_draft_release', '20270120565001_cancelled_prodat_outbox'] as const
beforeAll(async () => { db = await createFullCanonicalDatabase(); await prepareProductionDrafts(run()) }, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await seed(`delete from gridex_received_sources.production_contract_origins; delete from gridex_received_sources.production_contract_periods;
  delete from gridex_ediel_transport.attempts; delete from ediel_outbox; delete from ediel_messages; delete from ediel_message_intents; delete from outbound_requests;
  do $$ begin if to_regclass('gridex_received_sources.production_contract_releases') is not null then delete from gridex_received_sources.production_contract_releases; end if; end $$`) })

it('före ändringen sitter mätpunkten fast när utkastet är annullerat', async () => {
  // Den nuvarande bilden innehåller redan ändringen. Läget före den finns bara i den tidigare bilden.
  const captured = isCaptured(migrations[0] + '.sql'), current = db
  if (captured) { db = await createFullCanonicalDatabase(CAPTURE_BEFORE_COLLECTION_12); await prepareProductionDrafts(run()) }
  const own = await make(1, 'start')
  await cancel(own.message)
  expect(await periods(1)).toHaveLength(1)
  expect(await reserve(run(), 1, 'start', own)).toMatchObject({ messageId: own.message })
  const later = ids()
  expect(await draft(run(), 1, 'later', later)).toMatchObject({ status: 'held', missing: ['production_contract_overlapping_owned_period'] })
  if (captured) {
    await db.exec(readFileSync(`supabase/migrations/${migrations[0]}.sql`, 'utf8'))
    const fresh = await make(2, 'start')
    expect(await periods(2)).toHaveLength(1)
    await cancel(fresh.message)
    expect(await periods(2)).toEqual([])
    await db.close(); db = current
  }
  for (const name of migrations) await applyForwardMigration(db, name)
}, 180_000)

describe.each([[1, 2], [2, 1]])('bolag %i', (n, other) => {
  it('ett annullerat startutkast släpper perioden, loggas och kan göras om', async () => {
    const own = await make(n, 'start'), foreign = await make(other, 'start')
    await cancel(own.message)
    expect(await periods(n)).toEqual([])
    expect(await origins(n)).toEqual([])
    expect(await rows(`select message_id,event_id,company_id,environment,intent_id,outbound_request_id,start_event_id,period_end_at,reserved_by from gridex_received_sources.production_contract_releases`)).toEqual([{
      message_id: own.message, event_id: scope(n).start, company_id: scope(n).company, environment: 'production', intent_id: own.intent, outbound_request_id: own.request,
      start_event_id: scope(n).start, period_end_at: null, reserved_by: scope(n).actor }])
    expect(await rows('select status,failure_reason from outbound_requests where id=$1', [own.request])).toEqual([{ status: 'cancelled', failure_reason: 'Kasserat' }])
    // Det andra bolagets utkast för samma slags händelse är orört.
    expect([await periods(other), await origins(other)]).toEqual([[{ start: scope(other).start, end: null, ended: false }], [foreign.message]])
    const again = await make(n, 'start')
    expect(await origins(n)).toEqual([again.message])
    expect(await periods(n)).toEqual([{ start: scope(n).start, end: null, ended: false }])
    expect(await rows('select id,status from ediel_messages where company_id=$1 order by status', [scope(n).company])).toEqual([{ id: own.message, status: 'cancelled' }, { id: again.message, status: 'draft' }])
    // Även det nya utkastet kan kasseras.
    await cancel(again.message)
    expect(await periods(n)).toEqual([])
    expect(await rows('select count(*)::int n from ediel_outbox')).toEqual([{ n: 0 }])
  })
  it('ett annullerat slututkast öppnar perioden igen och kan göras om', async () => {
    const start = await make(n, 'start'), end = await make(n, 'end')
    expect(await periods(n)).toEqual([{ start: scope(n).start, end: scope(n).end, ended: true }])
    await cancel(end.message)
    expect(await periods(n)).toEqual([{ start: scope(n).start, end: null, ended: false }])
    expect(await origins(n)).toEqual([start.message])
    const again = await make(n, 'end')
    expect(await periods(n)).toEqual([{ start: scope(n).start, end: scope(n).end, ended: true }])
    expect(await origins(n)).toEqual([start.message, again.message].sort())
  })
  it('samma väg gäller ett köat meddelande', async () => {
    const own = await make(n, 'start'), item = await queued(n, own.message)
    await cancel(own.message)
    expect(await rows('select status from ediel_outbox where id=$1', [item])).toEqual([{ status: 'superseded' }])
    expect(await periods(n)).toEqual([])
    await make(n, 'start')
  })
  it.each(['skickat', 'osäkert'])('ett %s meddelande behåller reservationen', async state => {
    const own = await make(n, 'start')
    if (state === 'skickat') await seed(`update ediel_messages set status='sent',message_sent_at=now() where id='${own.message}'`)
    else {
      await queued(n, own.message, 'sending')
      await seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at)
        values(gen_random_uuid(),'${own.message}','${scope(n).company}','production','${scope(n).actor}','{}','{}',now())`)
    }
    const kept = async () => { expect(await periods(n)).toHaveLength(1); expect(await origins(n)).toEqual([own.message])
      expect(await rows('select count(*)::int n from gridex_received_sources.production_contract_releases')).toEqual([{ n: 0 }]) }
    const error = await cancel(own.message).catch((cause: unknown) => cause)
    expect(cancellationRefusal(error)).toMatch(/kan inte annulleras/)
    await kept()
    // Släppet prövar själv om meddelandet kan ha lämnat systemet, även utan utkorgens spärr.
    await db.exec('alter table ediel_messages disable trigger cancel_prodat_outbox')
    try { await cancel(own.message); await kept() } finally { await db.exec('alter table ediel_messages enable trigger cancel_prodat_outbox') }
  })
  it('en start med reserverat slut, och ett slut med ett senare avtal, annulleras i rätt ordning', async () => {
    const start = await make(n, 'start'), end = await make(n, 'end')
    expect(cancellationRefusal(await cancel(start.message).catch((cause: unknown) => cause))).toMatch(/Avtalets slut/)
    const later = await make(n, 'later')
    expect(cancellationRefusal(await cancel(end.message).catch((cause: unknown) => cause))).toMatch(/senare avtal/)
    expect(await periods(n)).toHaveLength(2)
    for (const own of [later, end, start]) await cancel(own.message)
    expect(await periods(n)).toEqual([])
  })
})

it('ett försök som började före annulleringen får inte reservera om', async () => {
  const own = await make(1, 'start')
  await cancel(own.message)
  await expect(reserve(run(), 1, 'start', own)).rejects.toThrow('production_contract_draft_discarded')
  expect(await periods(1)).toEqual([])
})
it('reservation och logg kan inte raderas eller ändras, och servern läser inte loggen', async () => {
  const own = await make(1, 'start'), foreign = await make(2, 'start')
  await expect(rows('delete from gridex_received_sources.production_contract_origins')).rejects.toThrow('production_contract_origin_immutable')
  await cancel(own.message)
  await expect(rows('delete from gridex_received_sources.production_contract_origins')).rejects.toThrow('production_contract_origin_immutable')
  expect(await origins(2)).toEqual([foreign.message])
  for (const sql of ['delete from', 'truncate']) await expect(rows(`${sql} gridex_received_sources.production_contract_releases`)).rejects.toThrow(/immutable/)
  await expect(rows(`update gridex_received_sources.production_contract_releases set released_by=null`)).rejects.toThrow(/immutable/)
  expect(await rows(`select r from unnest(array['anon','authenticated','service_role']) r where has_table_privilege(r,'gridex_received_sources.production_contract_releases','select,insert,update,delete')
    or has_function_privilege(r,'gridex_received_sources.release_cancelled_production_draft_v1()','execute')`)).toEqual([])
})
it('en annullering som rullas tillbaka släpper inget, och ett meddelande utan reservation påverkas inte', async () => {
  const own = await make(1, 'start')
  await db.exec('begin'); await cancel(own.message); await db.exec('rollback')
  expect(await periods(1)).toHaveLength(1)
  const loose = ids()
  await insertMessage(run(), 2, 'start', loose)
  await cancel(loose.message)
  expect(await rows('select count(*)::int n from gridex_received_sources.production_contract_releases')).toEqual([{ n: 0 }])
})
it('okända fel visas inte som ett nekande', () => {
  expect(cancellationRefusal({ code: '55P03', message: 'x' })).toMatch(/Försök igen/)
  for (const error of [null, new Error('ediel_prodat_cancellation_transport_started'), { code: '23514', message: 'toString' }]) expect(cancellationRefusal(error)).toBeNull()
})
