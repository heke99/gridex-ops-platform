// r443: J10, D43.1, D43.2, D43.3, D43.4, R21 (R44.3 rad 128, 145–148, 298)
// S-läge, del 3: köpost → befintlig Ediel-utkorg via befintlig createOutboxItem och
// befintlig förmågespärr (resolveCanonicalEdielPolicy), beständig utredning av S-svar och
// samstämmig ikraftträdandedag. PGlite med ediel_messages/ediel_outbox och
// energidelningsregistret ur supabase/schema.sql samt S-lägets framåtmigreringar.
// tenantDb är en tunn PGlite-adapter för just utkorgen; createOutboxItem körs oförändrad.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activate, at, caseB, claim, companyA, companyB, customerA, customerB, z13sWire, confirm, createSmodeDb, operatorA, operatorB, outboxRow, platformAdmin,
  prepare, preparedMessage, rows, seedCases, serial, z13s, type Row,
} from './helpers/smodeDb'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, now: '' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: (company: string) => ({
    from(table: string) {
      if (table !== 'ediel_outbox') throw Error(table)
      const select = (filters: [string, unknown][] = []) => ({
        eq: (key: string, value: unknown) => select([...filters, [key, value]]),
        limit: () => select(filters),
        maybeSingle: async () => {
          const where = [['company_id', company] as [string, unknown], ...filters]
          const { serial } = await import('./helpers/smodeDb')
          const { rows } = await serial(() => io.db.query(`SELECT * FROM public.ediel_outbox WHERE ${where.map(([k], i) => `${k} = $${i + 1}`).join(' AND ')}`, where.map(([, v]) => v)))
          return { data: rows[0] ?? null, error: null }
        },
      })
      return {
        upsert: (row: Record<string, unknown>, options: { onConflict: string, ignoreDuplicates: boolean }) => ({
          select: () => ({
            maybeSingle: async () => {
              expect(options).toEqual({ onConflict: 'lock_key', ignoreDuplicates: true })
              expect(row.company_id).toBe(company)
              const keys = Object.keys(row)
              const { serial } = await import('./helpers/smodeDb')
              const { rows } = await serial(() => io.db.query(`INSERT INTO public.ediel_outbox (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')})
                ON CONFLICT (lock_key) DO NOTHING RETURNING *`, keys.map(k => typeof row[k] === 'object' && row[k] !== null ? JSON.stringify(row[k]) : row[k])))
              return { data: rows[0] ?? null, error: null }
            },
          }),
        }),
        select: () => select(),
        update: () => { throw Error('update_not_expected') },
      }
    },
  }),
}))

const { createOutboxItem } = await import('@/lib/ediel/outbox/createOutboxItem')
const { resolveCanonicalEdielPolicy } = await import('@/lib/ediel/rulebook/canonicalEdielPolicy')
const { EDIEL_ENERGY_SHARING_CAPABILITY, wireEdielCapability } = await import('@/lib/ediel/core/futureCapabilityPolicy')
const { stockholmDateForInstant, stockholmLocalToUtc } = await import('@/lib/time/stockholm')
const sMode = await import('@/lib/ediel/energySharing/sMode')

const BEFORE = '2027-03-31T21:59:59Z' // 23:59:59 CEST 31 mars
const MIDNIGHT = '2027-03-31T22:00:00Z' // 00:00 CEST 1 april
const SEND_OPEN = '2027-03-31T23:00:00Z' // 1 april 00:00 i UTC+1: då får Z13S och Z18S lämnas
const AFTER = '2027-04-02T08:00:00Z'
// Önskad start efter alla provtider, så att reservationens nya F302-prövning inte håller posten.
const START = '202705010000'
let db: PGlite

const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
  const keys = Object.keys(args)
  try {
    const data = await at(db, io.now, `SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) result`,
      keys.map(k => typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k]))
    return { data, error: null }
  } catch (error) {
    return { data: null, error: { message: (error as Error).message } }
  }
})
const approvingGate = vi.fn((input: Parameters<typeof resolveCanonicalEdielPolicy>[0]) => {
  // Provets godkännande gäller bara samma indata som den riktiga spärren får.
  expect(input).toMatchObject({ family: 'PRODAT', messageCode: 'Z13', direction: 'outbound', requestedCapability: 'energy_sharing',
    subtypeOrReasonCode: 'S19', applicationReference: '23-DGI-PRODAT', capabilityActivation: { dgiRoleVerified: true } })
  return {} as ReturnType<typeof resolveCanonicalEdielPolicy>
})
const deps = (now: string, capabilityGate?: typeof resolveCanonicalEdielPolicy) => {
  io.now = now
  return {
    rpc, now: () => new Date(now), createOutboxItem, capabilityGate,
    loadMessage: async (id: string, company: string) =>
      (await serial(() => db.query<Row>(`SELECT * FROM public.ediel_messages WHERE id = $1 AND company_id = $2`, [id, company]))).rows[0] as never ?? null,
  }
}
const handOff = (now: string, requestId: string, messageId: string, gate?: typeof resolveCanonicalEdielPolicy, company = companyA) =>
  sMode.handOffSModeRequestToOutbox(deps(now, gate), { companyId: company, actorUserId: company === companyA ? operatorA : operatorB,
    environment: 'test', requestId, preparedMessageId: messageId })
const ready = async (reference: string, company = companyA) =>
  (await prepare(db, MIDNIGHT, z13s(reference, START), company, company === companyA ? operatorA : operatorB,
    company === companyA ? undefined : caseB)).request as Row
const request = async (id: unknown) => (await db.query<Row>(`SELECT * FROM public.ediel_energy_sharing_s_requests WHERE id = $1`, [id])).rows[0]

beforeAll(async () => {
  db = await createSmodeDb()
  io.db = db
  await seedCases(db)
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  rpc.mockClear(); approvingGate.mockClear()
  await db.exec(`DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_relations;
    DELETE FROM public.ediel_energy_sharing_s_requests; DELETE FROM public.ediel_energy_sharing_s_activations;
    DELETE FROM public.ediel_outbox; DELETE FROM public.ediel_messages;`)
  await activate(db, companyA, '11111')
})

describe('överlämning köpost → Ediel-utkorg', { timeout: 30_000 }, () => {
  it('avvisas före 2027-04-01 00:00 Europe/Stockholm utan anrop och utan utkorgsrad', async () => {
    const entry = await ready('H-1')
    const message = await preparedMessage(db, companyA, {}, { requestId: String(entry.id) })
    await expect(handOff(BEFORE, String(entry.id), message, approvingGate)).rejects.toThrow('ediel_smode_before_effective_date')
    expect(rpc).not.toHaveBeenCalled()
    await expect(claim(db, BEFORE, String(entry.id), message)).rejects.toThrow('ediel_smode_before_effective_date')
    expect(await rows(db, 'ediel_outbox')).toHaveLength(0)
    expect(await request(entry.id)).toMatchObject({ status: 'ready', outbox_message_id: null })
  })

  it.each([SEND_OPEN, AFTER])('den riktiga förmågespärren godkänner S19 vid %s med bolagets eget bevis', async now => {
    const entry = await ready('H-2')
    const message = await preparedMessage(db, companyA, {}, { requestId: String(entry.id) })
    const gate = vi.fn(resolveCanonicalEdielPolicy)
    const sent = await handOff(now, String(entry.id), message, gate)
    expect(sent).toMatchObject({ result: 'sent', request: { status: 'sent', outbox_message_id: message } })
    // Spärren får bolagets eget lagrade bevis, inte en flagga, i renderarens provläge.
    expect(gate.mock.calls[0][0]).toMatchObject({ subtypeOrReasonCode: 'S19', referenceDate: stockholmDateForInstant(now),
      capabilityActivation: { dgiRoleVerified: true, companyId: companyA, environment: 'test',
        evidence: { companyId: companyA, environment: 'test', role: 'DGI', purpose: 'energy_sharing', quarterMeteringVerified: true,
          testedAssociationCode: 'E2SE7A', effectiveFrom: '2027-04-01', revoked: false } },
      mode: 'catalog_evidence' })
    const policy = gate.mock.results[0].value as ReturnType<typeof resolveCanonicalEdielPolicy>
    expect(policy).toMatchObject({ subtype: 'S', transactionReasonCode: 'S19', code: 'Z13', businessResponses: ['PRODAT:Z14:S', 'PRODAT:Z14:N'] })
    expect(await rows(db, 'ediel_outbox')).toHaveLength(1)
    // Utan explicit spärr används samma riktiga spärr; omkörning är idempotent.
    expect((await handOff(now, String(entry.id), message)).result).toBe('existing')
    expect(await rows(db, 'ediel_outbox')).toHaveLength(1)
  })

  it('den riktiga spärren avvisar S19 utan bolagets eget bevis för dagen; ingen utkorgsrad skapas', async () => {
    const entry = await ready('H-2b')
    const message = await preparedMessage(db, companyA, {}, { requestId: String(entry.id) })
    // Samma riktiga spärr, men med ett annat bolags (B:s) prövning av A:s bevis.
    const borrowed = vi.fn((input: Parameters<typeof resolveCanonicalEdielPolicy>[0]) =>
      resolveCanonicalEdielPolicy({ ...input, capabilityActivation: { ...input.capabilityActivation!, companyId: companyB } }))
    await expect(handOff(AFTER, String(entry.id), message, borrowed)).rejects.toThrow('ediel_energy_sharing_activation_held:activation_evidence_missing')
    const flagOnly = vi.fn((input: Parameters<typeof resolveCanonicalEdielPolicy>[0]) =>
      resolveCanonicalEdielPolicy({ ...input, capabilityActivation: { dgiRoleVerified: true, companyId: companyA, environment: 'test' } }))
    await expect(handOff(AFTER, String(entry.id), message, flagOnly)).rejects.toThrow('activation_evidence_missing')
    const activationA = (testedAssociationCode: string, effectiveFrom: string) => ({ dgiRoleVerified: true, companyId: companyA, environment: 'test',
      evidence: { activationId: 'x', companyId: companyA, environment: 'test', role: 'DGI', purpose: 'energy_sharing', quarterMeteringVerified: true,
        testedFamilies: ['PRODAT', 'APERAK'], testedMessages: ['Z13', 'Z14', 'Z15', 'Z18'], testedAssociationCode, effectiveFrom, revoked: false } })
    const z13 = (referenceDate: string, subtypeOrReasonCode: string, capabilityActivation: ReturnType<typeof activationA> | null, mode: 'send' | 'catalog_evidence') =>
      () => resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z13', direction: 'outbound', referenceDate, subtypeOrReasonCode, mode,
        requestedCapability: subtypeOrReasonCode === 'S19' ? 'energy_sharing' : null, applicationReference: '23-DGI-PRODAT', capabilityActivation })
    // Januaribeviset (P26) öppnar inte S19: dagen före ikraftträdandet finns ingen S19, dagen efter saknas versionsprovet.
    expect(z13('2027-03-31', 'S19', activationA('E2SE6A', '2027-01-15'), 'catalog_evidence')).toThrow('prodat_subtype_unknown:S19')
    expect(z13('2027-04-02', 'S19', activationA('E2SE6A', '2027-01-15'), 'catalog_evidence')).toThrow('activation_evidence_missing')
    expect(z13('2027-04-02', 'S19', null, 'catalog_evidence')).toThrow('ediel_energy_sharing_activation_held')
    expect(z13('2027-04-02', 'S19', activationA('E2SE7A', '2027-04-01'), 'catalog_evidence')()).toMatchObject({ subtype: 'S', transactionReasonCode: 'S19' })
    // Produktion (send): F321/F323 avgörs på det renderade meddelandet; förhandsbeslutet visar dem obestämda för S19 som för V.
    const pending = (policy: ReturnType<typeof resolveCanonicalEdielPolicy>) =>
      policy.prodatDependentConditions.filter(c => ['321', '323'].includes(c.fieldNumber)).map(c => `${c.id}:${c.status}`)
    expect(pending(z13('2027-04-02', 'S19', activationA('E2SE7A', '2027-04-01'), 'send')())).toEqual(['Z13:321:undetermined', 'Z13:323:undetermined'])
    expect(pending(z13('2027-04-02', 'V', null, 'send')())).toEqual(['Z13:321:undetermined', 'Z13:323:undetermined'])
    // Datum och bevis gäller lika i send-läget.
    expect(z13('2027-03-31', 'S19', activationA('E2SE7A', '2027-04-01'), 'send')).toThrow('ediel_energy_sharing_activation_held:activation_evidence_missing')
    expect(z13('2027-04-02', 'S19', null, 'send')).toThrow('ediel_energy_sharing_activation_held')
    expect(await rows(db, 'ediel_outbox')).toHaveLength(0)
    expect(await request(entry.id)).toMatchObject({ status: 'ready', sent_at: null, outbox_item_id: null })
  })

  it('utan bolagets aktiveringsbevis avvisar databasen före spärren', async () => {
    await activate(db, companyB, '11111')
    const entry = await ready('H-3', companyB)
    await at(db, AFTER, `SELECT to_jsonb(public.gridex_ediel_smode_revoke_activation_v1($1,$2,'test','P27')) result`, [companyB, platformAdmin])
    await expect(handOff(AFTER, String(entry.id), await preparedMessage(db, companyB, {}, { requestId: String(entry.id) }), approvingGate, companyB))
      .rejects.toThrow('ediel_smode_activation_evidence_missing')
    expect(approvingGate).not.toHaveBeenCalled()
    expect(await rows(db, 'ediel_outbox')).toHaveLength(0)
  })

  it.each([SEND_OPEN, AFTER])('godkänd spärr vid %s ger en utkorgsrad per köpost; omkörning är idempotent', async now => {
    const entry = await ready('H-4')
    const message = await preparedMessage(db, companyA, {}, { requestId: String(entry.id) })
    const first = await handOff(now, String(entry.id), message, approvingGate)
    expect(first).toMatchObject({ result: 'sent', request: { status: 'sent', outbox_message_id: message } })
    const [outbox] = await rows(db, 'ediel_outbox')
    expect(outbox).toMatchObject({ company_id: companyA, ediel_message_id: message, lock_key: entry.queue_key, status: 'queued', environment: 'test' })
    expect(first.request).toMatchObject({ outbox_item_id: outbox.id })
    const second = await handOff(now, String(entry.id), message, approvingGate)
    expect(second.result).toBe('existing')
    expect(approvingGate).toHaveBeenCalledOnce()
    expect(await rows(db, 'ediel_outbox')).toHaveLength(1)
  })

  it.each([SEND_OPEN, AFTER])('R21: samtidig överlämning av två köposter till samma motpart och kund vid %s ger en utkorgsrad', async now => {
    const entries = [await ready('K-1'), await ready('K-2')]
    const messages = [await preparedMessage(db, companyA, {}, { requestId: String(entries[0].id) }), await preparedMessage(db, companyA, {}, { requestId: String(entries[1].id) })]
    const results = await Promise.all(entries.map((entry, i) => handOff(now, String(entry.id), messages[i], approvingGate)))
    expect(results.map(result => result.result).sort()).toEqual(['held', 'sent'])
    expect(await rows(db, 'ediel_outbox')).toHaveLength(1)
    const held = results.find(result => result.result === 'held')!
    expect(held.request).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending', outbox_message_id: null })
    // Den hållna posten nådde aldrig förmågespärren eller utkorgen; omkörning avvisas.
    expect(approvingGate).toHaveBeenCalledOnce()
    await expect(handOff(now, String(held.request.id), messages[1], approvingGate)).rejects.toThrow('ediel_smode_request_not_ready')
    expect(await rows(db, 'ediel_outbox')).toHaveLength(1)
  })

  it('avbrott mellan utkorg och kvittens: omkörning återanvänder samma utkorgsrad', async () => {
    const entry = await ready('H-5')
    const message = await preparedMessage(db, companyA, {}, { requestId: String(entry.id) })
    const broken = { ...deps(AFTER, approvingGate), rpc: vi.fn(async (fn: string, args: Record<string, unknown>) =>
      fn === 'gridex_ediel_smode_outbox_confirm_v1' ? { data: null, error: { message: 'avbrott' } } : rpc(fn, args)) }
    await expect(sMode.handOffSModeRequestToOutbox(broken, { companyId: companyA, actorUserId: operatorA, environment: 'test',
      requestId: String(entry.id), preparedMessageId: message })).rejects.toThrow('avbrott')
    expect(await request(entry.id)).toMatchObject({ status: 'ready', outbox_message_id: message, outbox_item_id: null })
    expect((await handOff(AFTER, String(entry.id), message, approvingGate)).result).toBe('sent')
    expect(await rows(db, 'ediel_outbox')).toHaveLength(1)
  })

  it('annat bolags meddelande, utkorgsrad eller aktör avvisas', async () => {
    await activate(db, companyB, '11111')
    const entry = await ready('H-6')
    const foreign = await preparedMessage(db, companyB)
    await expect(handOff(AFTER, String(entry.id), foreign, approvingGate)).rejects.toThrow('ediel_smode_outbox_message_invalid')
    await expect(claim(db, AFTER, String(entry.id), foreign)).rejects.toThrow('ediel_smode_outbox_message_invalid')
    for (const patch of [{ direction: 'inbound' }, { message_code: 'Z14' }, { environment: 'production' }, { status: 'sent' }]) {
      await expect(claim(db, AFTER, String(entry.id), await preparedMessage(db, companyA, patch, { requestId: String(entry.id) }))).rejects.toThrow('ediel_smode_outbox_message_invalid')
    }
    await expect(claim(db, AFTER, String(entry.id), await preparedMessage(db, companyB), companyB, operatorB)).rejects.toThrow('ediel_smode_request_not_found')
    await expect(claim(db, AFTER, String(entry.id), await preparedMessage(db), companyA, operatorB)).rejects.toThrow('ediel_smode_forbidden')
    const own = await preparedMessage(db, companyA, {}, { requestId: String(entry.id) })
    await claim(db, AFTER, String(entry.id), own)
    const foreignOutbox = await outboxRow(db, companyB, foreign, String(entry.queue_key))
    await expect(confirm(db, AFTER, String(entry.id), foreignOutbox)).rejects.toThrow('ediel_smode_outbox_item_invalid')
    // Ett meddelande kan bara bindas till sin egen köpost: en annan post (annan F226/F208) avvisas redan i jämförelsen.
    const other = (await prepare(db, MIDNIGHT, z13s('H-7', START, { 208: '33333' }))).request as Row
    await expect(claim(db, AFTER, String(other.id), own)).rejects.toThrow('ediel_smode_outbox_message_mismatch')
    expect(await request(entry.id)).toMatchObject({ status: 'ready', outbox_item_id: null })
  })

  it('granskning punkt 3: meddelandets kund, F207/F208, F223, F226 och F302 jämförs med posten i SQL', async () => {
    const entry = await ready('B-1')
    const wire = (patch: Parameters<typeof z13sWire>[1]) => z13sWire(entry, patch)
    const bad: Array<Record<string, string>> = [
      { raw_payload: wire({}), customer_id: customerB },
      { raw_payload: wire({}) },
      { raw_payload: wire({ counterpart: '33333' }), customer_id: customerA },
      { raw_payload: wire({ principal: '99999' }), customer_id: customerA },
      { raw_payload: wire({ reference: 'B-2' }), customer_id: customerA },
      { raw_payload: wire({ start: '202712010000' }), customer_id: customerA },
      { raw_payload: wire({ reason: 'S17' }), customer_id: customerA },
      { raw_payload: wire({}).replace("'LIN+1'", "'LIN+1'LIN+2'"), customer_id: customerA },
      { raw_payload: wire({}).replace("RFF+LI:B-1'", "RFF+LI:B-1'RFF+LI:B-9'"), customer_id: customerA },
    ]
    for (const patch of bad) {
      const outcome = await claim(db, AFTER, String(entry.id), await preparedMessage(db, companyA, patch)).then(() => 'claimed', (error: Error) => error.message)
      expect(outcome, JSON.stringify(patch)).toBe('ediel_smode_outbox_message_mismatch')
    }
    expect(await request(entry.id)).toMatchObject({ status: 'ready', outbox_message_id: null })
    // Kundens 21-dagarsprövning räknas aldrig på en annan kund: inget bundet, ingen händelse.
    expect((await rows(db, 'ediel_energy_sharing_s_events', companyA)).filter(e => e.request_id === entry.id && e.outcome === 'claimed')).toEqual([])
    expect(await claim(db, AFTER, String(entry.id), await preparedMessage(db, companyA, {}, { requestId: String(entry.id) }))).toMatchObject({ result: 'claimed' })
  })

  it('spärrad köpost kan inte överlämnas', async () => {
    const held = (await prepare(db, AFTER, z13s('H-8', '202703010000'))).request as Row
    expect(held.status).toBe('held')
    await expect(handOff(AFTER, String(held.id), await preparedMessage(db), approvingGate)).rejects.toThrow('ediel_smode_request_not_ready')
    expect(approvingGate).not.toHaveBeenCalled()
  })
})

describe('utredning av S-svar sparas', { timeout: 30_000 }, () => {
  const scope = { tenant: companyA, principal: '11111', counterpart: '22222', point: '735999999999999001', reference: 'U-1', environment: 'test' } as const
  const tx = { at: AFTER, profile: 'Z14S' as const, fields: { 207: '22222', 208: '11111', 223: 'S19', 226: 'U-1' } }
  const command = { companyId: companyA, actorUserId: operatorA, environment: 'test' as const, scope, proof: null, sourceReference: 'svar-U-1', tx }

  it('granskarens utredning blir en beständig händelse, idempotent per källa och inom bolaget', async () => {
    await ready('U-1')
    io.now = AFTER
    const first = await sMode.recordSModeResponse(rpc, command)
    expect(first).toMatchObject({ result: 'investigate', review: { reason: 'basis', grantAccess: false }, data: { result: 'investigate' } })
    expect(await sMode.recordSModeResponse(rpc, command)).toMatchObject({ result: 'investigate', data: { result: 'duplicate' } })
    const events = (await rows(db, 'ediel_energy_sharing_s_events')).filter(event => event.profile === 'Z14S')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ company_id: companyA, outcome: 'investigate', reason: 'review:basis', source_reference: 'svar-U-1',
      request_id: (await rows(db, 'ediel_energy_sharing_s_requests'))[0].id })
    expect(await rows(db, 'ediel_energy_sharing_s_relations')).toHaveLength(0)
    await expect(sMode.recordSModeResponse(rpc, { ...command, tx: { ...tx, fields: { ...tx.fields, 207: '9' } } })).rejects.toThrow('ediel_smode_source_conflict')
    // Samma källa i bolag B kopplas aldrig till A:s begäran.
    await activate(db, companyB, '11111')
    const other = await sMode.recordSModeResponse(rpc, { ...command, companyId: companyB, actorUserId: operatorB, scope: { ...scope, tenant: companyB } })
    expect(other.data).toMatchObject({ result: 'investigate', event: { company_id: companyB, request_id: null } })
  })

  it('före gränsen och utan aktiveringsbevis sparas ingenting', async () => {
    await expect(sMode.recordSModeResponse(rpc, { ...command, tx: { ...tx, at: BEFORE } })).rejects.toThrow('ediel_smode_before_effective_date')
    io.now = AFTER
    await expect(sMode.recordSModeResponse(rpc, { ...command, companyId: companyB, actorUserId: operatorB, scope: { ...scope, tenant: companyB } }))
      .rejects.toThrow('ediel_smode_activation_evidence_missing')
    expect(await rows(db, 'ediel_energy_sharing_s_events', companyB)).toHaveLength(0)
  })
})

describe('ikraftträdandedagen', { timeout: 30_000 }, () => {
  it('förmågekonstanten (lag) och registret (tråden) styr olika saker; S-läget följer den senare', async () => {
    expect(EDIEL_ENERGY_SHARING_CAPABILITY.effectiveFrom).toBe('2027-01-01')
    expect(sMode.S_MODE_WIRE_EFFECTIVE_FROM).toBe('2027-04-01')
    expect(sMode.S_MODE_EFFECTIVE_FROM).toBe('2027-04-01')
    // Databasens gräns är samma dag, 00:00 svensk lokal tid.
    const [year, month, day] = sMode.S_MODE_EFFECTIVE_FROM.split('-').map(Number)
    const boundary = stockholmLocalToUtc({ year, month, day })
    expect(boundary.toISOString()).toBe('2027-03-31T22:00:00.000Z')
    for (const [instant, expected] of [[new Date(boundary.getTime() - 1000), false], [boundary, true]] as const) {
      expect(await at(db, instant.toISOString(), `SELECT public.gridex_ediel_smode_effective_v1(public.gridex_ediel_smode_now_v1()) result`)).toBe(expected)
    }
    // P 26.A har ingen S19 på tråden; före 1 april finns alltså ingen S-profil att undanta.
    expect(wireEdielCapability({ messageCode: 'Z14', subtypeOrReasonCode: 'S19', referenceDate: '2027-03-31' })).toBeNull()
    expect(wireEdielCapability({ messageCode: 'Z14', subtypeOrReasonCode: 'S19', referenceDate: '2027-04-01' })).toBe('energy_sharing')
  })

  it.each([['2027-02-01T12:00:00Z', '2027-02-01'], [BEFORE, '2027-03-31']])(
    'mellan lagens dag och trådens dag släpper S-lägets aktivering inte förmågan (%s)', (instant, referenceDate) => {
      const row = { id: 'act-a', company_id: companyA, environment: 'test', revoked_at: null, effective_from: '2027-04-01', dgi_ediel_id: '11111',
        role: 'DGI', purpose: 'energy_sharing', quarter_metering_ref: 'kvart', tested_families: ['PRODAT', 'APERAK'], edition: 'P27' as const,
        tested_messages: ['Z13', 'Z14', 'Z15', 'Z18'], tested_association_code: 'E2SE7A' }
      expect(() => resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z13', direction: 'outbound', referenceDate,
        requestedCapability: 'energy_sharing', capabilityActivation: sMode.sModeCapabilityActivation(row, instant, { companyId: companyA, environment: 'test' }) }))
        .toThrow(/ediel_energy_sharing_activation_held:activation_evidence_missing/)
    })
})

describe('produktion: sändningskontrollen på det renderade meddelandet före reservationen', { timeout: 30_000 }, () => {
  const message = { id: 'm-prod', company_id: companyA, environment: 'production', direction: 'outbound', message_family: 'PRODAT' } as const
  const prodDeps = (code: 'Z13' | 'Z18', renderedSendCheck?: (m: unknown) => Promise<unknown>) => {
    const stubRpc = vi.fn(async () => ({ data: { result: 'claimed' }, error: null }))
    const create = vi.fn(async () => ({ id: 'o' }))
    return { stubRpc, create, deps: { rpc: stubRpc, now: () => new Date(AFTER), createOutboxItem: create, renderedSendCheck,
      loadMessage: async () => ({ ...message, message_code: code }) as never } }
  }
  it.each(['Z13', 'Z18'] as const)('%s: utan kontroll eller när kontrollen avvisar sker ingen reservation och ingen utkorgsrad', async code => {
    const run = (d: ReturnType<typeof prodDeps>['deps']) => code === 'Z13'
      ? sMode.handOffSModeRequestToOutbox(d, { companyId: companyA, actorUserId: operatorA, environment: 'production', requestId: 'r', preparedMessageId: 'm-prod' })
      : sMode.handOffSModeEndToOutbox(d, { companyId: companyA, actorUserId: operatorA, environment: 'production', relationId: 'rel', preparedMessageId: 'm-prod' })
    const missing = prodDeps(code)
    await expect(run(missing.deps)).rejects.toThrow('ediel_smode_rendered_send_check_missing')
    const refused = prodDeps(code, vi.fn(async () => { throw Error('PRODAT D-villkor blockerar skick: PRODAT_REPORTING_UNDETERMINED') }))
    await expect(run(refused.deps)).rejects.toThrow('PRODAT D-villkor blockerar skick')
    expect(refused.deps.renderedSendCheck).toHaveBeenCalledWith(expect.objectContaining({ id: 'm-prod', message_code: code }))
    for (const d of [missing, refused]) { expect(d.stubRpc).not.toHaveBeenCalled(); expect(d.create).not.toHaveBeenCalled() }
    // Före gränsen prövas ingenting alls.
    const early = prodDeps(code, vi.fn(async () => null)); early.deps.now = () => new Date(BEFORE)
    await expect(run(early.deps)).rejects.toThrow('ediel_smode_before_effective_date')
    expect(early.deps.renderedSendCheck).not.toHaveBeenCalled()
  })
})
