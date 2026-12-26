// r443: D43.1, D43.5, D43.6, R21 (R44.3 rad 145, 149, 150, 298); granskning av delivery2 punkt 1
// S-lägets serveråtgärder för handläggaren: beslut om bakåtdaterad start (Sak.S07, ett beslut för
// post och prövning), beslut om 21-dagarshållning och överlämning av Z13S och Z18S till den
// befintliga utkorgen med de verkliga beroendena (defaultSModeOutboxDeps, createOutboxItem).
// Bolaget kommer från valt bolag, aldrig från formuläret. PGlite med S-lägets framåtmigreringar.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SharingProof, SharingTransaction } from '@/lib/ediel/energySharing/profileReview'
import {
  activate, at, caseA, companyA, companyB, createSmodeDb, customerB, markSent, operatorA, operatorB, pointA, prepare, preparedMessage, rows,
  seedCases, serial, z13s, z18sWire, type Row,
} from './helpers/smodeDb'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, now: '', actor: '', company: '', guardCompany: '', assignment: { environment: 'production' } as { environment: string } | null }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) } }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: vi.fn(async () => ({ userId: io.actor })),
  requireAdminActionAccess: vi.fn(async () => ({ userId: io.actor, companyId: io.guardCompany || io.company })),
}))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: vi.fn(async () => io.company) }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      const { at } = await import('./helpers/smodeDb')
      const keys = Object.keys(args)
      try {
        const data = await at(io.db, io.now, `SELECT to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})) result`,
          keys.map(k => typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k]))
        return { data, error: null }
      } catch (error) {
        return { data: null, error: { message: (error as Error).message } }
      }
    },
  },
}))
vi.mock('@/lib/ediel/db', () => ({
  createEdielMessageEvent: vi.fn(async () => null),
  getEdielMessageById: vi.fn(async (id: string, options: { companyId: string }) => {
    const { serial } = await import('./helpers/smodeDb')
    return (await serial(() => io.db.query(`SELECT * FROM public.ediel_messages WHERE id = $1 AND company_id = $2`, [id, options.companyId]))).rows[0] ?? null
  }),
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (company: string, table: string) => {
    if (table !== 'ediel_service_assignments' || company !== io.company) throw Error(table)
    return { eq: () => ({ maybeSingle: async () => ({ data: io.assignment, error: null }) }) }
  },
}))
vi.mock('@/lib/ediel/energySharing/sModeRequest', async original => ({ ...await original<typeof import('@/lib/ediel/energySharing/sModeRequest')>() }))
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
        upsert: (row: Record<string, unknown>) => ({
          select: () => ({
            maybeSingle: async () => {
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


const sMode = await import('@/lib/ediel/energySharing/sMode')
const actions = await import('@/app/admin/ediel/energy-sharing/s-mode-actions')

const BEFORE = '2027-03-31T21:59:59Z'
const MIDNIGHT = '2027-03-31T22:00:00Z'
const SEND_OPEN = '2027-03-31T23:00:00Z' // 1 april 00:00 i UTC+1: då får Z13S och Z18S lämnas
const AFTER = '2027-04-10T08:00:00Z'
const OK = 'REDIRECT:/admin/ediel/energy-sharing?ok=1'
const ERR = (code: string) => `REDIRECT:/admin/ediel/energy-sharing?error=${code}`
let db: PGlite

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.append(key, value)
  return data
}
/** Kör åtgärden som om den anropats vid `now` (serverklocka och databasklocka). */
async function act(run: (data: FormData) => Promise<unknown>, values: Record<string, string>, now = AFTER, actor = operatorA, company = companyA, guardCompany = '') {
  io.actor = actor; io.company = company; io.guardCompany = guardCompany; io.now = now
  vi.setSystemTime(new Date(now))
  return run(form({ environment: 'test', ...values })).then(() => 'no-redirect', (error: Error) => error.message)
}
/** Överlämningen med de verkliga beroendena. Sidan bygger meddelandet själv; här ges ett färdigt för att pröva spärrarna. */
async function hand(kind: 'request' | 'relation', id: string, preparedMessageId: string, now = AFTER, actor = operatorA, company = companyA) {
  io.actor = actor; io.company = company; io.now = now
  vi.setSystemTime(new Date(now))
  const deps = await sMode.defaultSModeOutboxDeps(), base = { companyId: company, actorUserId: actor, environment: 'test' as const, preparedMessageId }
  return (kind === 'request' ? sMode.handOffSModeRequestToOutbox(deps, { ...base, requestId: id }) : sMode.handOffSModeEndToOutbox(deps, { ...base, relationId: id }))
    .then(result => result.result as string, (error: Error) => error.message)
}
const rpcAt = (now: string) => async (fn: string, args: Record<string, unknown>) => {
  const keys = Object.keys(args)
  try {
    const data = await at(db, now, `SELECT to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})) result`,
      keys.map(k => typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k]))
    return { data, error: null }
  } catch (error) {
    return { data: null, error: { message: (error as Error).message } }
  }
}
const request = async (id: unknown) => (await serial(() => db.query<Row>(`SELECT status, hold_reason, retro_decision, repeat_decision, outbox_message_id
  FROM public.ediel_energy_sharing_s_requests WHERE id = $1`, [id]))).rows[0]
const prepared = async (reference: string, start: string, now = AFTER) => (await prepare(db, now, z13s(reference, start))).request as Row

const scope = { tenant: companyA, principal: '11111', counterpart: '22222', point: pointA, reference: 'C-1', environment: 'test' } as const
const base = {
  scope, direction: 'E17', edition: 'P27', role: 'DGI', purpose: 'energy_sharing', quarter: true, partyAndMandateVerified: true,
  communicationVerified: true, permissionBasisVerified: true, agreement: 'avtal-C-1', grid: 'AAA', permission: 'right-C-1',
  customerPurpose: 'B71', requested: '202705010000', fixedEnd: null, relationStart: '202705010000', decisionTime: '202704100900',
  original: 'Z13S', schedule: { frequency: 'W', product: '8716867000030' }, customerKind: 'individual',
} as const
const proof = (profile: SharingTransaction['profile'], when: string, source: string, extra: Partial<SharingProof> = {}) =>
  ({ ...base, profile, at: when, source, ...extra }) as SharingProof
const command = { companyId: companyA, actorUserId: operatorA, environment: 'test' as const }
const z14s = { 207: '22222', 208: '11111', 209: pointA, 217: 'Z04', 222: 'W', 223: 'S19', 226: 'C-1', 260: 'AAA', 302: '202705010000',
  322: 'A74', 323: 'B71', 325: 'right-C-1', 326: '202704100900', 506: '8716867000030', 508: '15:806', 513: 'E17' }
const z18s = { 207: '11111', 208: '22222', 209: pointA, 223: 'S19', 226: 'C-1', 260: 'AAA', 324: 'B77', 325: 'right-C-1', 327: '202706010000' }

beforeAll(async () => {
  db = await createSmodeDb()
  io.db = db
  await seedCases(db)
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  await db.exec(`DELETE FROM public.ediel_rule_review_events; DELETE FROM public.ediel_rule_reviews;
    DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_relations;
    DELETE FROM public.ediel_energy_sharing_s_requests; DELETE FROM public.ediel_energy_sharing_s_activations;
    DELETE FROM public.ediel_outbox; DELETE FROM public.ediel_messages;
    DELETE FROM public.test_permissions WHERE permission = 'metering.write'`)
  await db.query(`INSERT INTO public.test_permissions VALUES ($1,$2,'metering.write')`, [operatorA, companyA])
  await activate(db, companyA, '11111')
})
afterEach(() => { vi.useRealTimers() })

describe('serveråtgärderna för egna S-begäranden', { timeout: 30_000 }, () => {
  it('bakåtdaterad start: ett beslut släpper posten och avgör Sak.S07-prövningen; fel bolag och fel indata avvisas', async () => {
    const entry = await prepared('A-1', '202704010000')
    expect(entry).toMatchObject({ status: 'held', hold_reason: 'retroactive_sak_s07' })
    const review = (await serial(() => db.query<Row>(`INSERT INTO public.ediel_rule_reviews (company_id, environment, rule_id, subject_type, subject_key,
      status, input_refs, outcome, locked_facts, rule_edition, review_hash) VALUES ($1,'test','Sak.S07','sharing_start',$2,'action_required','{}','{}',
      '{"requestedStart":"202704010000"}','ed-1',repeat('a',64)) RETURNING id`, [companyA, `${caseA}:${entry.id}`]))).rows[0].id
    expect(await act(actions.decideSModeRetroactiveAction, { request_id: String(entry.id), decision: 'maybe', decision_ref: 'b-1' })).toBe(ERR('ediel_smode_invalid_command'))
    expect(await act(actions.decideSModeRetroactiveAction, { request_id: String(entry.id), decision: 'approved', decision_ref: '' })).toBe(ERR('ediel_smode_invalid_command'))
    // Vald behörighet i ett annat bolag än det operativa: stoppas före databasen.
    expect(await act(actions.decideSModeRetroactiveAction, { request_id: String(entry.id), decision: 'approved', decision_ref: 'b-1' }, AFTER, operatorA, companyA, companyB))
      .toBe(ERR('ediel_smode_scope_mismatch'))
    // Handläggare i bolag B med A:s post: databasen ser ingen post i B.
    expect(await act(actions.decideSModeRetroactiveAction, { request_id: String(entry.id), decision: 'approved', decision_ref: 'b-1' }, AFTER, operatorB, companyB))
      .toBe(ERR('ediel_smode_activation_evidence_missing'))
    expect(await request(entry.id)).toMatchObject({ status: 'held', retro_decision: null })
    expect(await act(actions.decideSModeRetroactiveAction, { request_id: String(entry.id), decision: 'approved', decision_ref: 'besked-1' })).toBe(OK)
    expect(await request(entry.id)).toMatchObject({ status: 'ready', retro_decision: 'approved' })
    expect((await serial(() => db.query<Row>(`SELECT status, resolution_reference FROM public.ediel_rule_reviews WHERE id = $1`, [review]))).rows[0])
      .toEqual({ status: 'resolved', resolution_reference: 'besked-1' })
  })

  it('21-dagarshållning: obesvarad tidigare begäran kan släppas av en person, annars dras posten tillbaka', async () => {
    const first = await prepared('A-2', '202705010000')
    expect(await markSent(db, AFTER, String(first.id))).toMatchObject({ result: 'sent' })
    const second = await prepared('A-3', '202705010000')
    expect(second).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending' })
    expect(await act(actions.decideSModeRepeatHoldAction, { request_id: String(second.id), decision: 'approved', decision_ref: 'u-1' }))
      .toBe(ERR('ediel_smode_invalid_command'))
    expect(await act(actions.decideSModeRepeatHoldAction, { request_id: String(second.id), decision: 'release', decision_ref: 'underlag-1' })).toBe(OK)
    expect(await request(second.id)).toMatchObject({ status: 'ready', repeat_decision: 'release' })
  })

  it('överlämning av Z13S: klar post köas en gång; meddelande för annan kund och tiden före 1 april avvisas', async () => {
    const entry = await prepared('A-4', '202705010000', MIDNIGHT)
    expect(entry).toMatchObject({ status: 'ready' })
    const otherCustomer = await preparedMessage(db, companyA, { customer_id: customerB }, { requestId: String(entry.id) })
    expect(await hand('request', String(entry.id), otherCustomer))
      .toBe('ediel_smode_outbox_message_mismatch')
    const message = await preparedMessage(db, companyA, {}, { requestId: String(entry.id) })
    expect(await hand('request', String(entry.id), message, BEFORE))
      .toBe('ediel_smode_before_effective_date')
    expect(await rows(db, 'ediel_outbox')).toHaveLength(0)
    expect(await hand('request', String(entry.id), message, SEND_OPEN)).toBe('sent')
    expect(await hand('request', String(entry.id), message, AFTER)).toBe('existing')
    expect(await rows(db, 'ediel_outbox')).toEqual([expect.objectContaining({ company_id: companyA, ediel_message_id: message, status: 'queued' })])
    expect(await request(entry.id)).toMatchObject({ status: 'sent', outbox_message_id: message })
    // Bolag B kan inte lämna över A:s post.
    expect(await hand('request', String(entry.id), message, AFTER, operatorB, companyB))
      .toMatch(/^ediel_smode_/)
  })

  it('överlämning av Z18S: bara meddelandet som stämmer med avslutet köas, en gång', async () => {
    const entry = await prepared('C-1', '202705010000')
    await markSent(db, AFTER, String(entry.id))
    expect(await sMode.recordSModeResponse(rpcAt(AFTER), { ...command, scope, sourceReference: 'svar-C-1',
      tx: { at: AFTER, profile: 'Z14S', fields: z14s }, proof: proof('Z14S', AFTER, 'skickad Z13S') })).toMatchObject({ data: { result: 'approved' } })
    const end = await sMode.prepareSModeEnd(rpcAt(AFTER), { ...command, scope, tx: { at: AFTER, profile: 'Z18S', fields: z18s },
      proof: proof('Z18S', AFTER, 'godkänd relation', { termination: { reason: 'B77', time: '202706010000', status: 'A75' } }) })
    if (end.result !== 'recorded') throw new Error('ediel_smode_test_end_not_recorded')
    const relation = end.data.relation as Row
    const requestRow = (await serial(() => db.query<Row>(`SELECT * FROM public.ediel_energy_sharing_s_requests WHERE id = $1`, [entry.id]))).rows[0]
    const wrong = await preparedMessage(db, companyA, { message_code: 'Z18', raw_payload: z18sWire(relation, requestRow, { end: '202707010000' }),
      customer_id: String(requestRow.customer_id) })
    expect(await hand('relation', String(relation.id), wrong)).toBe('ediel_smode_outbox_message_mismatch')
    const z18 = await preparedMessage(db, companyA, {}, { relationId: String(relation.id) })
    expect(await hand('relation', String(relation.id), z18)).toBe('sent')
    expect(await hand('relation', String(relation.id), z18)).toBe('existing')
    expect((await rows(db, 'ediel_outbox')).filter(row => row.ediel_message_id === z18)).toHaveLength(1)
  })
  it('sidans knappar: bolaget är det valda, miljön är uppdragets, och ett fel visas som en kod', async () => {
    const asked: [string, unknown][] = [], send = await import('@/lib/ediel/energySharing/sModeRequest')
    const watch = (name: 'createSModeRequest' | 'sendSModeRequest' | 'sendSModeEnd' | 'withdrawSModeRequest', fail?: string) =>
      vi.spyOn(send, name).mockImplementation(async (_deps: unknown, input: unknown) => { asked.push([name, input]); if (fail) throw new Error(fail); return {} as never })
    watch('createSModeRequest', 'energy_sharing_network_start_missing'); watch('sendSModeRequest'); watch('sendSModeEnd'); watch('withdrawSModeRequest')
    vi.spyOn(send, 'defaultSModeRequestDeps').mockResolvedValue({} as never)
    const own = { companyId: companyA, actorUserId: operatorA }
    expect(await act(actions.createSModeRequestAction, { assignment_id: 'u-1', company_id: companyB, environment: 'test' })).toBe(ERR('energy_sharing_network_start_missing'))
    expect(await act(actions.handOffSModeRequestAction, { request_id: 'r-1', company_id: companyB })).toBe(OK)
    expect(await act(actions.handOffSModeEndAction, { relation_id: 't-1', reason: 'B79' })).toBe(OK)
    expect(await act(actions.withdrawSModeRequestAction, { request_id: 'r-1', reason: 'Fel start' })).toBe(OK)
    expect(asked).toEqual([
      ['createSModeRequest', { ...own, environment: 'production', assignmentId: 'u-1' }],
      ['sendSModeRequest', { ...own, environment: 'test', requestId: 'r-1' }],
      ['sendSModeEnd', { ...own, environment: 'test', relationId: 't-1', reason: 'B79' }],
      ['withdrawSModeRequest', { ...own, environment: 'test', requestId: 'r-1', reason: 'Fel start' }],
    ])
    io.assignment = null
    expect(await act(actions.createSModeRequestAction, { assignment_id: 'u-2' })).toBe(ERR('energy_sharing_assignment_not_found'))
    expect(asked).toHaveLength(4)
    vi.restoreAllMocks()
  })
  it('ett andra tryck säger att den redan är lämnad, inte att något sparades', async () => {
    const send = await import('@/lib/ediel/energySharing/sModeRequest')
    vi.spyOn(send, 'defaultSModeRequestDeps').mockResolvedValue({} as never)
    vi.spyOn(send, 'sendSModeRequest').mockResolvedValueOnce({ result: 'sent' } as never).mockResolvedValue({ result: 'existing' } as never)
    vi.spyOn(send, 'sendSModeEnd').mockResolvedValue({ result: 'existing' } as never)
    const already = OK.replace('ok=1', 'ok=already_handed')
    expect(await act(actions.handOffSModeRequestAction, { request_id: 'r-1' })).toBe(OK)
    expect(await act(actions.handOffSModeRequestAction, { request_id: 'r-1' })).toBe(already)
    expect(await act(actions.handOffSModeEndAction, { relation_id: 't-1', reason: 'B79' })).toBe(already)
    vi.restoreAllMocks()
  })
})
