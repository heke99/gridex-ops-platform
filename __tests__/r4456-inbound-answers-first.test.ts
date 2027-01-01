// r4456: 6.3, NY.54, TR.08
// PRODAT, APERAK och övriga UTILTS besvaras före arbetet med E66-filerna, för alla bolag. Det som tiden inte
// räcker till står först i nästa körning. PRODAT 27-A s. 15 och UTILTS 25-A-5 s. 101.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({
  insertFailure: vi.fn(),
  rpc: vi.fn(), qualify: vi.fn(), mailboxes: vi.fn(), queue: vi.fn(),
  processMessage: vi.fn(),
  diagnosticMessageIds: vi.fn(),
  poll: vi.fn(),
  recent: vi.fn(),
  originalMail: vi.fn(),
  overdue: vi.fn(), customerWork: vi.fn(), updateJob: vi.fn(), jobEvent: vi.fn(),
  selected: [] as Array<{id: string; environment: string; company_id: string | null}>,
  history: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/inbound-mail/readyDurableE66', () => ({ readyNextDurableE66: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/normalizeDurableE66', () => ({ normalizeNextDurableE66: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/draftDurableE66Aperak', () => ({ draftNextDurableE66Aperak: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/runMixedDurableE66', () => ({ runNextMixedDurableE66: async () => ({ state: 'idle' }) }))
vi.mock('@/lib/inbound-mail/qualifyDurableE66', () => ({ qualifyNextDurableE66: ports.qualify }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: ports.rpc,
    from(table: string) {
      if (table === 'inbound_email_messages' && ports.originalMail.getMockImplementation()) return ports.originalMail()
      if (table === 'inbound_ediel_parse_results' && ports.recent.getMockImplementation()) return ports.recent()
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        not: () => query,
        lt: () => query,
        lte: () => query,
        is: () => query,
        or: () => query,
        order: () => query,
        limit: () => query,
        then: (resolve: (read: { data: unknown[]; count: number; error: null }) => unknown) =>
          Promise.resolve({ data: table === 'ediel_inbound_poll_runs' ? ports.history : [], count: 0, error: null }).then(resolve),
        insert: async (row: Record<string, unknown>) => {
          expect(table).toBe('ediel_inbound_poll_runs')
          if (ports.insertFailure()) return { error: { message: "sensitive-details" } }
          ports.history.push({ ...row, id: 'synthetic-run' })
          return { error: null }
        },
      }
      return query
    },
  },
}))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-1', async original => ({
  ...await original<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-1')>(),
  listConfiguredEdielMailboxes: ports.mailboxes,
  selectDueEdielMailboxes: () => ({ selected: ports.selected, due: ports.selected, skippedLocked: [], skippedNotDue: [] }),
}))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async original => ({
  ...await original<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>(),
  processQueuedInboundProcessingJobs: ports.queue,
  pollEdielMailbox: ports.poll,
  ensureDiagnosticEdielMessagesForInboundEmails: ports.diagnosticMessageIds,
  listSplitPartEdielMessageIds: async () => [],
}))
vi.mock('@/lib/ediel/flows/inboundProcessing', () => ({ processInboundEdielMessage: ports.processMessage }))
vi.mock('@/lib/inbound-mail/inboundOverdueMonitor', () => ({ createInboundOverdueTasks: ports.overdue }))
vi.mock('@/lib/customer-operations/automation.part-1', async original => ({
  ...await original<typeof import('@/lib/customer-operations/automation.part-1')>(), updateJob: ports.updateJob,
}))
vi.mock('@/lib/customer-operations/automation.part-2', () => ({ processInboundResponse: ports.customerWork }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: ports.jobEvent }))


import { runInboundEdielMailEngine } from '@/lib/inbound-mail/edielMailboxPoller'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(5), mailboxId = id(6), actorUserId = id(1), E66 = id(2)
const received = new Map<string, number>()
let waiting: string[] = [], finished: string[][] = [], claimFailures = 0

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2027-04-01T06:00:00Z'), toFake: ['Date'] })
  received.clear()
  ports.history.length = 0; ports.selected.length = 0; waiting = []; finished = []; claimFailures = 0
  ports.overdue.mockReset().mockResolvedValue(0)
  ports.queue.mockReset().mockResolvedValue({ processed: 0, failed: 0 })
  for (const port of [ports.customerWork, ports.updateJob, ports.jobEvent]) port.mockReset()
  for (const port of [ports.poll, ports.recent, ports.originalMail, ports.insertFailure, ports.rpc, ports.qualify, ports.processMessage, ports.diagnosticMessageIds]) port.mockReset()
  ports.mailboxes.mockReset().mockResolvedValue([{ id: mailboxId, environment: 'production' }])
  // Väntelistan i minnet. Databasens egna regler prövas i r4456-inbound-answers-waiting.
  ports.rpc.mockImplementation(async (name: string, args: { p_sources?: string[]; p_done?: string[] }) => {
    if (name === 'gridex_prepare_e66_scheduler_v1') return { data: { scopes: [{ companyId: A, mailboxId }], ownedSources: [] }, error: null }
    if (name === 'gridex_drain_sealed_e66_request_v1' || name === 'gridex_set_e66_stop_v1') return { data: null, error: null }
    if (name === 'gridex_claim_inbound_answers_v1') {
      if (claimFailures > 0) {
        claimFailures -= 1
        return { data: null, error: { message: 'canceling statement due to statement timeout' } }
      }
      waiting = [...new Set([...waiting, ...args.p_sources!])]
      for (const source of waiting) if (!received.has(source)) received.set(source, Date.now())
      const oldestSeconds = waiting.length ? Math.floor((Date.now() - received.get(waiting[0])!) / 1000) : 0
      return { data: { token: id(77), sources: waiting.slice(0, 400), waiting: waiting.length, oldestSeconds }, error: null }
    }
    if (name === 'gridex_finish_inbound_answers_v1') {
      for (const source of args.p_done!) received.delete(source)
      finished.push(args.p_done!); waiting = waiting.filter(own => !args.p_done!.includes(own))
      return { data: waiting.length, error: null }
    }
    return { data: [], error: null }
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

/** En schemalagd körning. Bolag A har alltid fler E66-filer. Tiderna är vad en tur och ett svar tar. */
async function round(fetched: string[], ms: { turn: number; answer: number }) {
  const start = Date.now(), order: string[] = [], at: Record<string, number> = {}
  let turns = 0, lastTurn = 0
  ports.diagnosticMessageIds.mockResolvedValue(fetched)
  ports.qualify.mockImplementation(async () => {
    turns += 1; lastTurn = Date.now() - start; order.push('E66'); vi.setSystemTime(Date.now() + ms.turn)
    return { state: 'qualified', sourceId: E66 }
  })
  ports.processMessage.mockImplementation(async ({ edielMessageId }: { edielMessageId: string }) => {
    order.push(edielMessageId); at[edielMessageId] = Date.now() - start; vi.setSystemTime(Date.now() + ms.answer)
    return { id: edielMessageId, message_family: 'PRODAT', tenant_resolution_status: 'tenant_resolved', processing_status: 'processed' }
  })
  const result = await runInboundEdielMailEngine({ actorUserId, environment: 'production', allowMissingMailboxConfig: true, createDiagnosticMessagesForUnresolved: true, resumeDurableE66: true })
  return { order, at, turns, lastTurn, used: Date.now() - start, result }
}

// Riktig arbetarkö med tre platser och sex sekunder per jobb. Samtidiga jobb delar samma klocka.
function customerQueue(claimMs = 0, terminalizeMs = 0) {
  vi.stubEnv('CUSTOMER_OPERATION_JOB_CONCURRENCY', '3')
  vi.stubEnv('CUSTOMER_OPERATION_JOB_PROCESS_LIMIT', '20')
  const start = Date.now(), claims: number[] = []
  const pending = Array.from({ length: 20 }, (_, n) => id(800 + n))
  const read = ports.rpc.getMockImplementation()!
  const wait = async (ms: number) => {
    const end = Date.now() + ms
    await Promise.resolve()
    vi.setSystemTime(Math.max(Date.now(), end))
  }
  let first = true
  ports.rpc.mockImplementation(async (name, args) => {
    if (name === 'gridex_prepare_e66_scheduler_v1') {
      if (!first) return { data: { scopes: [], ownedSources: [] }, error: null }
      first = false
    }
    if (name === 'gridex_terminalize_exhausted_customer_operation_jobs') {
      await wait(terminalizeMs)
      return { data: 0, error: null }
    }
    if (name === 'gridex_claim_customer_operation_jobs') {
      const job = pending.shift()
      if (!job) return { data: [], error: null }
      claims.push(Date.now() - start)
      await wait(claimMs)
      return { data: [{ id: job, lock_token: job, company_id: A, customer_id: id(90), job_type: 'apply_inbound_grid_owner_response' }], error: null }
    }
    if (name === 'gridex_customer_processing_restricted_v1') return { data: false, error: null }
    return read(name, args)
  })
  ports.customerWork.mockImplementation(async () => { await wait(6_000); return { status: 'completed' } })
  return { pending, claims }
}

it('efter en lång E66-tur hinner hämtningen avslutas inom 300 s och femminutersjobbet tar kundkön', async () => {
  const { pending, claims } = customerQueue()
  const { lastTurn, used, result } = await round([id(7)], { turn: 45_000, answer: 219_000 })
  expect(lastTurn).toBe(219_000)
  expect(used).toBeLessThan(300_000)
  expect(used).toBe(264_000)
  expect(result.debug.customerOperationJobs).toBeNull()
  expect(ports.overdue).toHaveBeenCalledOnce()
  const calls = ports.rpc.mock.calls.map(([name]) => name)
  expect(calls).toEqual(expect.arrayContaining([
    'gridex_switch_t24_candidates_v1', 'gridex_z03l_deadline_candidates_v1',
    'gridex_brp_loss_watch_candidates_v1', 'gridex_settle_rescission_notices_v1',
  ]))
  expect(calls).not.toContain('gridex_terminalize_exhausted_customer_operation_jobs')
  expect(ports.history).toHaveLength(1)
  expect(claims).toEqual([])
  expect(pending).toHaveLength(20)
  const { processCustomerOperationJobs } = await import('@/lib/customer-operations/automation')
  const start = Date.now()
  expect(await processCustomerOperationJobs({ workerId: 'customer-operations-cron:prov', limit: 20 })).toMatchObject({ claimed: 20, completed: 20, errors: [] })
  expect(Date.now() - start).toBe(42_000)
  expect(pending).toEqual([])
})

it('kundjobb som tas vid 199 s görs klara även om låsen bekräftas först vid 201 s', async () => {
  const { pending, claims } = customerQueue(2_000)
  const { used, result } = await round([id(7)], { turn: 1_000, answer: 198_000 })
  expect(claims).toEqual([199_000, 199_000, 199_000])
  expect(used).toBe(207_000)
  expect(result.debug.customerOperationJobs).toMatchObject({ claimed: 3, completed: 3, errors: [] })
  expect(ports.updateJob.mock.calls.map(([job, patch]) => [job.id, patch.status, patch.lock_token])).toEqual(
    [800, 801, 802].map(n => [id(n), 'completed', null]))
  expect(ports.jobEvent.mock.calls.map(([event]) => event.customerOperationJobId)).toEqual([id(800), id(801), id(802)])
  expect(pending).toHaveLength(17)
  expect(pending[0]).toBe(id(803))
})

it('om kontrollen av jobb utan försök kvar tar sista sekunden hämtas inga nya kundjobb', async () => {
  const { pending, claims } = customerQueue(0, 1_000)
  const { used } = await round([id(7)], { turn: 1_000, answer: 198_000 })
  expect(used).toBe(200_000)
  expect(claims).toEqual([])
  expect(pending).toHaveLength(20)
})

it('om arbetaren laddas klart vid tidsgränsen lämnas även jobb utan försök kvar till nästa körning', async () => {
  const { claims } = customerQueue()
  const { processCustomerOperationJobs } = await import('@/lib/customer-operations/automation')
  await processCustomerOperationJobs({ workerId: 'prov', claimUntil: Date.now() })
  expect(ports.rpc.mock.calls.map(([name]) => name)).not.toContain('gridex_terminalize_exhausted_customer_operation_jobs')
  expect(claims).toEqual([])
})

it('bolag B:s PRODAT besvaras direkt fast bolag A har en lång kö av E66', async () => {
  const { order, at, turns, lastTurn } = await round([id(3)], { turn: 20_000, answer: 1_000 })
  expect(order[0]).toBe(id(3))
  expect(at[id(3)]).toBeLessThan(5_000)
  // Resten av körningen går till E66, och ingen tur börjar så sent att den inte hinner klart före 300 sekunder.
  expect(turns).toBeGreaterThan(5)
  expect(lastTurn).toBeLessThan(220_000)
  expect(finished).toEqual([[id(3)]])
})

it('det som tiden inte räcker till står först i nästa körning, och E66 får sin tid i varje körning', async () => {
  const many = Array.from({ length: 30 }, (_, n) => id(100 + n))
  const first = await round(many, { turn: 20_000, answer: 10_000 })
  const answered = first.order.filter(own => own !== 'E66')
  expect(answered).toEqual(many.slice(0, answered.length))
  expect(answered.length).toBeGreaterThan(10)
  expect(answered.length).toBeLessThan(30)
  expect(first.turns).toBeGreaterThan(0)
  expect(first.used).toBeLessThan(300_000)
  expect(waiting).toEqual(many.slice(answered.length))
  // Nästa körning hämtar inget av dem ur brevlådan. De kommer ändå, och före det nya.
  const second = await round([id(900)], { turn: 20_000, answer: 1_000 })
  expect(second.order.slice(0, 31 - answered.length)).toEqual([...many.slice(answered.length), id(900)])
  expect(waiting).toEqual([])
})

it('väntelistan kan inte läsas: de hämtade meddelandena besvaras ändå', async () => {
  claimFailures = Infinity
  const { order } = await round([id(3)], { turn: 20_000, answer: 1_000 })
  expect(order[0]).toBe(id(3))
  expect(finished).toEqual([])
})

it.each([0, 1])('två låsfel på samma PRODAT väntar till en körning med tom inkorg, antal fel på väntelistan %i', async failures => {
  claimFailures = failures
  const prodat = id(7), ms = { turn: 20_000, answer: 100 }
  const lock = { code: '55P03', message: 'lås upptaget' }
  ports.processMessage.mockRejectedValueOnce(lock).mockRejectedValueOnce(lock)
  await round([prodat], ms)
  expect(ports.processMessage).toHaveBeenCalledTimes(2)
  expect(waiting).toEqual([prodat])
  expect((await round([], ms)).order.filter(item => item !== 'E66')).toEqual([prodat])
  expect(waiting).toEqual([])
  expect((await round([], ms)).order.filter(item => item !== 'E66')).toEqual([])
})

it('ett definitivt fel väntar inte kvar som ett avbrott', async () => {
  const ms = { turn: 20_000, answer: 100 }
  ports.processMessage.mockRejectedValueOnce(new Error('routing_unresolved'))
  await round([id(7)], ms)
  expect((await round([], ms)).order.filter(item => item !== 'E66')).toEqual([])
  expect(ports.processMessage).toHaveBeenCalledTimes(1)
})

it('efter en sista lagring på 45 s startar inga fler förberedelser vid 265 s', async () => {
  const read = ports.rpc.getMockImplementation()!
  const message = vi.spyOn(await import('@/lib/ediel/db'), 'getEdielMessageById').mockResolvedValue(null)
  const start = Date.now()
  ports.rpc.mockImplementation(async (name, args) => {
    if (name === 'gridex_e66_waiting_replies_v1') {
      vi.setSystemTime(Date.now() + 1_000)
      return { data: [{ sourceId: E66, companyId: A, transactionId: 'TN1', code: 'E10' }], error: null }
    }
    return read(name, args)
  })
  try {
    const { lastTurn } = await round([id(7)], { turn: 45_000, answer: 219_000 })
    expect(lastTurn).toBe(219_000)
    expect(message).not.toHaveBeenCalled()
  } finally { message.mockRestore() }
  expect(Date.now() - start).toBe(265_000)
  // Endast den första läsningen, innan ordinarie meddelanden besvarades.
  for (const rpc of ['gridex_e66_without_contrl_v1', 'gridex_pending_e66_replies_v1']) {
    expect(ports.rpc.mock.calls.filter(([name]) => name === rpc)).toHaveLength(1)
  }
})

it.each([
  [199_000, 2_000, 201_000],
  [200_000, 20_000, 200_000],
  [219_000, 2_000, 219_000],
  [285_000, 20_000, null],
] as const)('väntande mejlkopior delar körningens fasta tidsgräns när %i ms har gått', async (spent, delay, firstTurn) => {
  const address = 'svar@example.invalid'
  vi.stubEnv('EDIEL_SMTP_FROM', address)
  ports.mailboxes.mockResolvedValue([{ id: mailboxId, company_id: null, environment: 'production', email_address: address }])
  const mail = await import('@/lib/inbound-mail/interchangeReferenceReuse')
  const list = vi.spyOn(mail, 'listSameMail').mockImplementation(async () => {
    vi.setSystemTime(Date.now() + delay)
    return [{ id: id(8), mailbox_id: mailboxId, environment: 'production', company_id: null,
      updated_at: new Date().toISOString(), match_payload: { sameMailAnswerPending: true } }]
  })
  const original = vi.spyOn(mail, 'originalOfSameMail').mockResolvedValue(null)
  try {
    const { lastTurn, turns, used } = await round([id(7)], { turn: 45_000, answer: spent })
    expect(turns).toBe(firstTurn === null ? 0 : 1)
    if (firstTurn !== null) expect(lastTurn).toBe(firstTurn)
    expect(used).toBeLessThan(300_000)
    expect(list).toHaveBeenCalledTimes(spent < 200_000 ? 1 : 0)
    expect(original).not.toHaveBeenCalled()
  } finally { list.mockRestore(); original.mockRestore(); vi.unstubAllEnvs() }
})

// E02, OPS-082: databasen tar högst 100 brevlådor per anrop.
describe('fler brevlådor än databasen tar per anrop', () => {
  it.each([[100, 1], [101, 2], [250, 3]])('%i brevlådor behandlas alla, i %i delar', async (count, parts) => {
    const all = Array.from({ length: count }, (_, n) => id(1000 + n)), last = all[count - 1]
    ports.mailboxes.mockResolvedValue(all.map(own => ({ id: own, environment: 'production' })))
    const base = ports.rpc.getMockImplementation()!, seen = new Map<string, string[]>(), calls = new Map<string, number>()
    let open = true
    ports.rpc.mockImplementation(async (name: string, args: { p_mailboxes?: string[] }) => {
      if (!args.p_mailboxes) return base(name, args)
      if (args.p_mailboxes.length > 100) return { data: null, error: { message: 'e66_scheduler_scope_required' } }
      seen.set(name, [...new Set([...(seen.get(name) ?? []), ...args.p_mailboxes])]); calls.set(name, (calls.get(name) ?? 0) + 1)
      if (name !== 'gridex_prepare_e66_scheduler_v1') return base(name, args)
      return { data: { scopes: open && args.p_mailboxes.includes(last) ? [{ companyId: A, mailboxId: last }] : [], ownedSources: [] }, error: null }
    })
    ports.diagnosticMessageIds.mockResolvedValue([])
    ports.qualify.mockImplementation(async () => { open = false; return { state: 'idle' } })
    const result = await runInboundEdielMailEngine({ actorUserId, environment: 'production', allowMissingMailboxConfig: true, createDiagnosticMessagesForUnresolved: true, resumeDurableE66: true })
    expect(result.debug.autoProcessErrors).toEqual([])
    expect(ports.qualify).toHaveBeenCalledWith(expect.objectContaining({ mailboxId: last }), expect.anything(), false, expect.anything())
    expect(seen.size).toBeGreaterThanOrEqual(5)
    for (const [name, mailboxes] of seen) expect([name, mailboxes.length]).toEqual([name, count])
    expect(calls.get('gridex_set_e66_stop_v1')).toBe(parts)
  })
})

// E02, OPS-032: ett reserverat jobb har redan förbrukat ett försök.
describe('reserverade mottagningsjobb', () => {
  const queue = (total: number, ms: number) => {
    const start = Date.now(), reserved: { at: number; count: number }[] = []
    let left = total, worst = 0
    ports.queue.mockImplementation(async ({ limit }: { limit: number }) => {
      const count = Math.min(limit, left)
      left -= count; reserved.push({ at: Date.now() - start, count }); worst = Math.max(worst, count)
      vi.setSystemTime(Date.now() + count * ms)
      return { processed: count, failed: 0 }
    })
    return { reserved, left: () => left, worst: () => worst, used: () => Date.now() - start }
  }
  it('långsamma jobb reserveras få åt gången och inget reserveras efter 130 s', async () => {
    const own = queue(200, 6_000)
    await round([], { turn: 70_000, answer: 0 })
    expect(own.worst()).toBeLessThanOrEqual(10)
    expect(own.reserved.every(row => row.at < 130_000)).toBe(true)
    // Det som inte hann påbörjas är aldrig reserverat och kan tas direkt av nästa körning.
    expect(own.left()).toBe(200 - own.reserved.reduce((sum, row) => sum + row.count, 0))
    expect(own.used()).toBeLessThan(300_000)
  })
  it('snabba jobb hinns alla med i samma körning', async () => {
    const own = queue(120, 100)
    const { result } = await round([], { turn: 70_000, answer: 0 })
    expect(own.left()).toBe(0)
    expect(result.processedJobs).toBe(120)
  })
  it('körhistoriken visar också kundjobben', async () => {
    customerQueue()
    ports.diagnosticMessageIds.mockResolvedValue([])
    ports.qualify.mockResolvedValue({ state: 'idle' })
    await runInboundEdielMailEngine({ actorUserId, environment: 'production', allowMissingMailboxConfig: true, createDiagnosticMessagesForUnresolved: true, resumeDurableE66: true })
    expect(ports.history.at(-1)).toMatchObject({ metadata: { customerOperationJobs: { claimed: 20, completed: 20, errors: [] } } })
  })
})

it('larmar genast för tusen väntande svar och hämtar resten i senare körningar', async () => {
  const sources = Array.from({ length: 1000 }, (_, i) => id(10_000 + i))
  // Start every six minutes, allowing for a full previous run and a later scheduled tick.
  const arrival = Date.now()
  for (const source of sources) received.set(source, arrival)
  const runAt = async (minute: number, ids: string[]) => {
    vi.setSystemTime(arrival + minute * 60_000)
    const result = await round(ids, { turn: 20_000, answer: 300 })
    expect(result.used).toBeLessThan(360_000)
    for (const started of Object.values(result.at)) expect(minute * 60_000 + started + 300).toBeLessThan(30 * 60_000)
    return result
  }
  const first = await runAt(6, sources)
  expect(first.result.debug.answerQueueWarning).toEqual({ reason: 'large_queue', waiting: 1000, oldestSeconds: 360 })
  expect(ports.history[0]).toMatchObject({ status: 'warning', metadata: { answerQueueWarning: { waiting: 1000 } } })
  expect(finished[0]).toHaveLength(400)
  const second = await runAt(12, [])
  expect(second.result.debug.answerQueueWarning).toEqual({ reason: 'waiting_ten_minutes', waiting: 600, oldestSeconds: 720 })
  const third = await runAt(18, [])
  expect(third.result.debug.answerQueueWarning).toEqual({ reason: 'waiting_ten_minutes', waiting: 200, oldestSeconds: 1080 })
  expect(finished.flat()).toEqual(sources)
  expect(waiting).toEqual([])
})

it.each([[599, undefined], [600, 'waiting_ten_minutes'], [1800, 'deadline_reached']] as const)(
  'bevakar även ett enda gammalt svar efter %i sekunder', async (oldestSeconds, reason) => {
    const { claimInboundAnswers } = await import('@/lib/inbound-mail/inboundAnswerQueue')
    ports.rpc.mockResolvedValueOnce({ data: { token: id(77), sources: [], waiting: 1, oldestSeconds }, error: null })
    const claim = await claimInboundAnswers('production', [])
    expect(claim.warning?.reason).toBe(reason)
  })

it('varnar före tidsgränsen även när tusen långsamma svar inte hinns med', async () => {
  const sources = Array.from({ length: 1000 }, (_, i) => id(20_000 + i))
  const arrival = Date.now()
  for (const source of sources) received.set(source, arrival)
  for (const minute of [6, 12, 18, 24]) {
    vi.setSystemTime(arrival + minute * 60_000)
    const result = await round(minute === 6 ? sources : [], { turn: 20_000, answer: 10_000 })
    expect(result.result.debug.answerQueueWarning?.reason).toBe(minute < 12 ? 'large_queue' : 'waiting_ten_minutes')
    expect(Date.now() - arrival).toBeLessThan(30 * 60_000)
  }
  expect(waiting.length).toBeGreaterThan(0)
  expect([...finished.flat(), ...waiting]).toEqual(sources)
})
