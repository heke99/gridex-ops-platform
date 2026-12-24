// r4456: R5.23, NY.27, NY.29, F34
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { renderAperakEdiel } from '@/lib/ediel/aperakEngine'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { measureUtiltsCodes, type PeakLimitScope } from '@/lib/ediel/utilts/measureCodes'
import { scheduleUtiltsCodeReview } from '@/lib/ediel/utilts/scheduleCodeReview'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { CLIENT_A, CLIENT_B, GRIDEX, seed, uid } from './helpers/newBusinessGateDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'

const after = vi.hoisted(() => vi.fn<(task: () => Promise<void>) => void>())
vi.mock('next/server', async importOriginal => ({ ...await importOriginal<typeof import('next/server')>(), after }))
vi.mock('server-only', () => ({}))
let db: PGlite
vi.mock('@/lib/supabase/service', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  return { supabaseService: pgliteServiceClient(() => db) }
})

it.each(['2026-09-30','2026-10-01','2027-04-01'])('NY.27 bevarar fält och text i skilda delar av svaret %s', date => {
  for (const [value, code, text] of [['7','42','INCORRECT DATA 7'], ['','41','MANDATORY FIELD MISSING'], ['9','','OK']]) {
    const source = energyHandoffMessage(date, CLIENT_A)
    source.raw_payload = source.raw_payload!.replace('+9+AB', '+' + value + '+AB')
    const { ackPlan } = runUtiltsRuntimeForMessage(source, { referenceDate: date })
    const errors = ackPlan.utiltsHeaderRejection?.applicationErrors ?? []
    if (code) expect(errors).toMatchObject([{ fieldCode: '204', ercCode: code, text }])
    else expect(errors).toHaveLength(0)
    const result = renderAperakEdiel({
      source: { id: source.id, messageFamily: 'UTILTS', messageCode: 'E66', rawPayload: source.raw_payload,
        messageReceivedAt: source.message_received_at, createdAt: source.created_at },
      refs: { documentReference: 'GRIDEX2607E66MSG001' }, externalReference: 'AP', transactionReference: 'DM',
      outcome: code ? 'negative' : 'positive', applicationErrors: errors, utiltsHeaderRejected: !!code,
    })
    expect(result.segments.filter(line => line.startsWith('FTX+AAO'))).toEqual([
      code ? 'FTX+AAO++204::260+' + text : 'FTX+AAO+++OK',
    ])
  }
})

function peak(company: string, n: number, value: string) {
  const source = energyHandoffMessage('2027-04-01', company)
  const raw_payload = recountEdifactUnt(source.raw_payload!.replace('QTY+136:500','QTY+42:' + value)
    .replace('MEA+AAZ++KWH','MEA+AAZ++KWT').replace('8716867000030','8716867000016')
    .replace("STS+7++21::260'", "CCI+++E07::260'CAV+E12::260'"))
  return { ...source, id: uid(n), raw_payload }
}

function expectedScope(message: ReturnType<typeof peak>): PeakLimitScope {
  return {
    companyId: message.company_id!, environment: message.environment, messageId: message.id,
    sourceSha256: createHash('sha256').update(message.raw_payload).digest('hex'),
    receivedAt: '2027-04-01T20:00:00.000Z',
    messageIndex: 0, transactionIndex: 0, observationIndex: 0,
    segmentIndex: tokenizeEdifact(message.raw_payload).segments.find(segment => segment.tag === 'QTY')!.index,
  }
}

async function findings(company: string, id: string) {
  const { rows } = await db.query<{ status: string, findings: { field: string, status: string, response: string | null }[] }>(
    "select status, outcome->'findings' findings from ediel_rule_reviews where company_id=$1 and subject_key=$2",
    [company, id],
  )
  expect(rows).toHaveLength(1)
  return { status: rows[0].status, peaks: rows[0].findings.filter(f => f.field === '521') }
}

describe('NY.29 och F34 i efterhandsloggen', () => {
  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    await prepareServiceRole(db)
    await db.exec(addProductionConstraints())
    await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
      insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
    await seed(db, `insert into companies(id,name,status,is_active) values ('${GRIDEX}','Gridex elhandel','active',true),
      ('${CLIENT_A}','Bolag A','active',true),('${CLIENT_B}','Bolag B','active',true)`)
  }, 180_000)
  afterAll(async () => { await db?.close() })

  it('loggar bara ett utfall per intygad förekomst och håller tre bolag isär vid omkörning', async () => {
    const a = peak(CLIENT_A, 41, '0')
    const b = peak(CLIENT_B, 42, '0')
    const own = peak(GRIDEX, 43, '9.001')
    const proofA = { ...expectedScope(a), limit: '9' }
    const proofOwn = { ...expectedScope(own), limit: '9' }
    const lookup = vi.fn((scope: PeakLimitScope) => scope.companyId === GRIDEX ? proofOwn : proofA)
    for (const message of [a, b, own]) {
      const before = runUtiltsRuntimeForMessage(message).ackPlan
      expect(before).toMatchObject({ aperakOutcome: 'positive', shouldSendUtiltsErr: false })
      for (let i = 0; i < 2; i++) {
        lookup.mockClear()
        scheduleUtiltsCodeReview(message, lookup)
        expect(lookup).not.toHaveBeenCalled()
        await after.mock.lastCall![0]()
        expect(lookup).toHaveBeenCalledExactlyOnceWith(expectedScope(message))
      }
      expect(runUtiltsRuntimeForMessage(message).ackPlan).toEqual(before)
    }
    expect(await findings(CLIENT_A, a.id)).toMatchObject({ status: 'action_required', peaks: [{ response: 'UTILTS-ERR E97' }] })
    expect(await findings(CLIENT_B, b.id)).toMatchObject({ status: 'observed', peaks: [{ status: 'review', response: null }] })
    expect(await findings(GRIDEX, own.id)).toMatchObject({ status: 'action_required', peaks: [{ response: 'UTILTS-ERR E90' }] })
    const { rows } = await db.query(`select company_id, ediel_message_id, outcome, error_code from ediel_rule_log_measurements
      where rule_id='UTILTS-NY-29-V1' order by ediel_message_id`)
    expect(rows).toEqual([
      { company_id: CLIENT_A, ediel_message_id: a.id, outcome: 'would_reject', error_code: '521 UTILTS-ERR E97' },
      { company_id: GRIDEX, ediel_message_id: own.id, outcome: 'would_reject', error_code: '521 UTILTS-ERR E90' },
    ])
  })

  it('kräver rätt bolag, miljö, underlag, mottagningstid och alla fyra positioner', async () => {
    const changes: Partial<PeakLimitScope>[] = [
      { companyId: CLIENT_B }, { environment: 'production' }, { messageId: uid(99) },
      { sourceSha256: '0'.repeat(64) }, { receivedAt: '2027-04-01T20:00:01.000Z' },
      { messageIndex: 1 }, { transactionIndex: 1 }, { observationIndex: 1 }, { segmentIndex: 0 },
    ]
    for (const [index, mismatch] of changes.entries()) {
      const message = peak(CLIENT_A, 50 + index, '0')
      const lookup = vi.fn(() => ({ ...expectedScope(message), ...mismatch, limit: '9' }))
      expect(await measureUtiltsCodes(message, lookup)).toEqual([])
      expect(lookup).toHaveBeenCalledOnce()
      expect(await findings(CLIENT_A, message.id)).toMatchObject({ status: 'observed', peaks: [{ response: null }] })
    }
  })

  it('godtar inte en uppgift i filens metadata, ett otillgängligt uppslag eller en ogiltig gräns', async () => {
    const lookups = [undefined, () => null, () => { throw Error('offline') }, (scope: PeakLimitScope) => ({ ...scope, limit: 'fel' })]
    for (const [index, lookup] of lookups.entries()) {
      const message = peak(CLIENT_A, 70 + index, '0')
      message.parsed_payload = { peakLimit: { ...expectedScope(message), limit: '9' } }
      expect(await measureUtiltsCodes(message, lookup)).toEqual([])
      expect(await findings(CLIENT_A, message.id)).toMatchObject({ status: 'observed', peaks: [{ response: null }] })
    }
  })

  it('använder ett intyg för den första observationen enbart där, även med samma värde i nästa', async () => {
    const source = peak(CLIENT_A, 65, '0')
    source.raw_payload = recountEdifactUnt(source.raw_payload.replace("UNT+", "SEQ++2'\nQTY+42:0'\nUNT+"))
    const proof = { ...expectedScope(source), limit: '9' }
    const lookup = vi.fn(() => proof)
    expect(await measureUtiltsCodes(source, lookup)).toEqual([{ ruleId: 'UTILTS-NY-29-V1', vidFel: '521 UTILTS-ERR E97' }])
    expect(lookup).toHaveBeenCalledTimes(2)
    expect((await findings(CLIENT_A, source.id)).peaks).toMatchObject([
      { observationIndex: 0, status: 'error', response: 'UTILTS-ERR E97' },
      { observationIndex: 1, status: 'review', response: null },
    ])
  })

  it('lämnar energi, frånvarande värden, besvarade meddelanden och värden på gränsen utan sådan felkod', async () => {
    const lookup = vi.fn((scope: PeakLimitScope) => ({ ...scope, limit: '9' }))
    const source = peak(CLIENT_A, 61, '0')
    const energy = energyHandoffMessage('2027-04-01', CLIENT_A)
    for (const message of [
      { ...source, ack_outcome: 'positive' as const }, peak(CLIENT_A, 62, 'NULL'),
      { ...peak(CLIENT_A, 66, '0'), message_received_at: null, created_at: '' },
      { ...energy, id: uid(63), raw_payload: energy.raw_payload!.replace('136:500', '136:0') },
    ]) {
      expect((await measureUtiltsCodes(message, lookup)).filter(m => m.ruleId === 'UTILTS-NY-29-V1')).toEqual([])
    }
    expect(lookup).not.toHaveBeenCalled()
    expect(await measureUtiltsCodes(peak(CLIENT_A, 64, '9.000'), lookup)).toEqual([])
    expect(lookup).toHaveBeenCalledOnce()
  })
})
