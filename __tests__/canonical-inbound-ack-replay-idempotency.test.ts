// masterplan: ACK-01
// Replay idempotency of the canonical inbound ACK updater against a stateful fake store:
// a reprocessed e-mail must not duplicate audit events, a failed event insert must not be
// silent, and an exact replay from another e-mail must still complete the outbound update.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  failNext: {} as Record<string, string | undefined>,
  seq: 0,
  tasks: [] as Row[],
  concurrentAck: undefined as Row | undefined,
  beforeUpdate: undefined as ((table: string) => void) | undefined,
  rpcCalls: [] as Row[],
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    // Test double of gridex_apply_negative_ack_to_latest_send_v1; its SQL is proven
    // in ack-negative-latest-send-guard-sql.test.ts and the native run.
    rpc: async (name: string, params: Row) => {
      // Filen har bara sänts en gång. Ny sändning av samma fil prövas i r4456-requeue-bound-message.
      if (name === 'gridex_hold_contrl_after_resend_v1') return { data: null, error: null }
      db.rpcCalls.push({ name, ...params })
      const positive = name === 'gridex_apply_positive_ack_to_latest_send_v1'
      if (!positive && name !== 'gridex_apply_negative_ack_to_latest_send_v1') return { data: null, error: { message: 'unknown rpc' } }
      const failure = db.failNext['outbound_requests:update']
      if (failure) { db.failNext['outbound_requests:update'] = undefined; return { data: null, error: { code: 'XX000', message: failure } } }
      const row = (db.tables.outbound_requests ?? []).find((r) => r.company_id === params.p_company_id && r.id === params.p_outbound_request_id)
      if (!row) return { data: 'missing', error: null }
      const latest = (db.tables.ediel_messages ?? [])
        .filter((m) => m.company_id === params.p_company_id && m.direction === 'outbound' && m.outbound_request_id === params.p_outbound_request_id
          && !['CONTRL', 'APERAK', 'UTILTS_ERR'].includes(String(m.message_family)))
        .sort((a, b) => String(b.message_sent_at ?? '').localeCompare(String(a.message_sent_at ?? '')) || String(b.id).localeCompare(String(a.id)))[0]
      if (latest?.id !== params.p_outbound_message_id) return { data: 'superseded_send', error: null }
      if (positive) {
        if (['confirmed', 'business_response_received'].includes(String(row.status))) return { data: 'business_response', error: null }
        if (['syntax_rejected', 'application_rejected'].includes(String(row.status))) return { data: 'rejected', error: null }
        Object.assign(row, { status: params.p_status, response_payload: params.p_response_payload, failure_reason: null, acknowledged_at: params.p_acknowledged_at, failed_at: null })
        return { data: 'applied', error: null }
      }
      const allowed = params.p_allowed_statuses as string[] | null
      if (allowed && !allowed.includes(String(row.status))) return { data: 'status_mismatch', error: null }
      Object.assign(row, { status: params.p_status, response_payload: params.p_response_payload, failure_reason: params.p_failure_reason, acknowledged_at: null, failed_at: params.p_failed_at })
      return { data: 'applied', error: null }
    },
    from: (table: string) => {
      const filters: Array<(row: Row) => boolean> = []
      let op: 'select' | 'insert' | 'update' = 'select'
      let payload: Row | null = null
      let lim = Infinity
      let single = false
      const orders: Array<[string, boolean]> = []
      const rows = () => (db.tables[table] ??= [])
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return q },
        contains: (key: string, value: Row) => { filters.push((row) => Object.entries(value).every(([k, v]) => (row[key] as Row | undefined)?.[k] === v)); return q },
        or: (expr: string) => {
          // Supports the null-safe guard form `col.is.null,col.neq.value`.
          const clauses = expr.split(',').map((clause) => clause.split('.'))
          filters.push((row) => clauses.some(([key, op, value]) =>
            op === 'is' ? (row[key] ?? null) === null
              : op === 'eq' ? row[key] === value
              : op === 'neq' && row[key] !== null && row[key] !== undefined && row[key] !== value))
          return q
        },
        is: (key: string, value: null) => { filters.push((row) => (row[key] ?? null) === value); return q },
        in: (key: string, list: unknown[]) => { filters.push((row) => list.includes(row[key])); return q },
        not: (key: string, _op: string, list: string) => { filters.push((row) => !list.includes(JSON.stringify(row[key]))); return q },
        limit: (n: number) => { lim = n; return q },
        order: (key: string, options?: { ascending?: boolean }) => { orders.push([key, options?.ascending !== false]); return q },
        maybeSingle: () => { single = true; return q },
        insert: (row: Row) => { op = 'insert'; payload = row; return q },
        update: (row: Row) => { op = 'update'; payload = row; return q },
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
          const run = () => {
            const failure = db.failNext[`${table}:${op}`]
            if (failure) { db.failNext[`${table}:${op}`] = undefined; return { data: null, error: { code: 'XX000', message: failure } } }
            if (op === 'insert') {
              if (table === 'ediel_messages' && db.concurrentAck) {
                rows().push({ ...payload, ...db.concurrentAck })
                db.concurrentAck = undefined
                return { data: null, error: { code: '23505', message: 'duplicate ACK' } }
              }
              const row = { id: `${table}-${++db.seq}`, ...payload }
              rows().push(row)
              return { data: { id: row.id }, error: null }
            }
            if (op === 'update') db.beforeUpdate?.(table)
            const hits = rows().filter((row) => filters.every((f) => f(row)))
            if (op === 'update') hits.forEach((row) => Object.assign(row, payload))
            for (const [key, ascending] of [...orders].reverse()) {
              hits.sort((a, b) => (String(a[key] ?? '') < String(b[key] ?? '') ? -1 : String(a[key] ?? '') > String(b[key] ?? '') ? 1 : 0) * (ascending ? 1 : -1))
            }
            const limited = hits.slice(0, lim)
            return { data: single ? limited[0] ?? null : limited, count: hits.length, error: null }
          }
          return Promise.resolve().then(run).then(resolve, reject)
        },
      }
      return q
    },
  },
}))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: async (task: Row) => { db.tasks.push(task); return 'task' } }))

import { applyCanonicalInboundAckStatusUpdate } from '@/lib/inbound-mail/canonicalInboundAckStatusUpdater'
import { parseEdifactPayload, type ParsedEdifactEnvelope } from '@/lib/inbound-mail/edielEmailParser'

const parsed = {
  messageFamily: 'CONTRL', messageCode: 'CONTRL', references: { UCI_ACTION: ['1'] },
  rawPayload: "UNH+1+CONTRL:2:2:UN:EDIEL2'", senderEdielId: '7300000000002', receiverEdielId: '7300000000001',
  interchangeReference: 'C-1', applicationReference: null, bgmReference: null, transactionReference: null, errorCodes: [], freeText: [],
} as unknown as ParsedEdifactEnvelope
const matched = { status: 'matched', entityType: 'outbound_request', entityId: 'outbound-1', candidates: [{}] } as never
const noPoint = { status: 'unmatched', candidates: [] } as never
const run = (mail: string) => applyCanonicalInboundAckStatusUpdate({
  companyId: 'company', environment: 'test', parsed, outboundMatch: matched, meteringPointMatch: noPoint,
  inboundEmailMessageId: mail, receivedAt: '2026-11-30T10:00:00.000Z',
})
const events = () => db.tables.ediel_message_events ?? []
const request = () => db.tables.outbound_requests!.find((row) => row.id === 'outbound-1')!

beforeEach(() => {
  db.seq = 0
  db.failNext = {}
  db.tasks = []
  db.beforeUpdate = undefined
  db.concurrentAck = undefined
  db.rpcCalls = []
  db.tables = {
    outbound_requests: [{ id: 'outbound-1', company_id: 'company', status: 'sent' }],
  }
})

describe('ACK reception time and PRODAT version evidence', () => {
  const prodat = (positive: boolean, version = 'E2SE6A') => parseEdifactPayload(
    "UNA:+.? 'UNB+UNOC:3+54321:14+12345:14+260927:1200+I++23-DDQ-PRODAT'" +
    `UNH+1+APERAK:D:96A:UN:${version}'BGM+++${positive ? '34' : '27'}'RFF+ACW:D'` +
    (positive ? "ERC+100::260'FTX+AAO+++OK'" : "ERC+42::260'FTX+AAO++314::260+Felaktigt Sekvensnummer 4'") +
    "UNT+6+1'UNZ+1+I'",
  )
  const utilts = parseEdifactPayload(
    "UNA:+.? 'UNB+UNOC:3+54321:ZZ+12345:ZZ+270414:2359+I++23-DDQ-E66-T++1++1'" +
    "UNH+1+APERAK:D:04A:UN:E5SE5A'BGM+312+APEDOC+9'DTM+137:202704142359:203'DTM+735:?+0100:406'" +
    "DOC+E66::260+D'NAD+MS+54321:SVK:260'NAD+MR+12345:SVK:260'NAD+DDQ'ERC+100::260'FTX+AAO+++OK'" +
    "RFF+DM:DM1'RFF+ACW:ORIG'UNT+13+1'UNZ+1+I'",
  )
  const receive = (ack: ParsedEdifactEnvelope, receivedAt: string | null, mail = 'mail-A') =>
    applyCanonicalInboundAckStatusUpdate({
      companyId: 'company', environment: 'test', parsed: ack, meteringPointMatch: noPoint,
      outboundMatch: {
        status: 'matched', entityType: 'ediel_message', entityId: 'out-msg',
        candidates: [{ id: 'out-msg' }], confidence: 1, reasons: [],
      },
      inboundEmailMessageId: mail, receivedAt,
    })
  const inbound = () => db.tables.ediel_messages!.find((row) => row.direction === 'inbound')!
  const outbound = () => db.tables.ediel_messages!.find((row) => row.id === 'out-msg')!
  beforeEach(() => {
    db.tables.ediel_messages = [{ id: 'out-msg', company_id: 'company', direction: 'outbound', ack_outcome: null }]
  })

  it.each([
    ['2026-03-31T22:00:00.000Z', '2026-04-01', 'E2SE6A', 'pass'],
    ['2027-03-31T21:59:59.999Z', '2027-03-31', 'E2SE7A', 'fail'],
    ['2027-03-31T22:00:00.000Z', '2027-04-01', 'E2SE7A', 'pass'],
    ['2027-04-14T21:59:59.999Z', '2027-04-14', 'E2SE6A', 'pass'],
    ['2027-04-14T22:00:00.000Z', '2027-04-15', 'E2SE6A', 'fail'],
  ])('logs the rule at Stockholm receipt %s without changing a positive ACK', async (time, referenceDate, version, status) => {
    await expect(receive(prodat(true, version), time)).resolves.toMatchObject({ status: 'processed' })
    expect(inbound().validation_report).toMatchObject({
      prodatInboundVersion: { ruleId: 'PRODAT-VERSION-MOTTAG', referenceDate, version, status },
    })
    expect(outbound()).toMatchObject({ ack_outcome: 'positive', acknowledged_at: time })
    expect(db.tasks).toHaveLength(0)
  })

  it('keeps historical receipts outside the rule periods processable without a version verdict', async () => {
    const time = '2026-03-31T21:59:59.999Z'
    await expect(receive(prodat(true), time)).resolves.toMatchObject({ status: 'processed' })
    expect(inbound().validation_report).not.toHaveProperty('prodatInboundVersion')
    expect(outbound()).toMatchObject({ acknowledged_at: time })
  })

  it.each([
    { family: 'PRODAT positive', ack: prodat(true), retry: '2027-04-15T00:00:00Z', negative: false },
    { family: 'PRODAT negative', ack: prodat(false), retry: '2027-04-15T00:00:00Z', negative: true },
    { family: 'UTILTS', ack: utilts, retry: null, negative: false },
    { family: 'CONTRL', ack: parsed, retry: 'invalid', negative: false },
  ])('retains the original inbound and outbound timestamps for $family', async ({ family, ack, retry, negative }) => {
    const first = '2027-04-14T21:59:59.999Z'
    await receive(ack, first)
    await receive(ack, retry)
    const stamp = negative ? { failed_at: first } : { acknowledged_at: first }
    expect(inbound()).toMatchObject({ message_received_at: first, ...stamp })
    expect(outbound()).toMatchObject(stamp)
    if (family.startsWith('PRODAT')) {
      expect(inbound().validation_report).toMatchObject({
        prodatInboundVersion: { referenceDate: '2027-04-14', status: 'pass' },
      })
    } else {
      expect(inbound().validation_report).not.toHaveProperty('prodatInboundVersion')
    }
    expect(events()).toHaveLength(1)
  })
})

describe('canonical inbound ACK replay idempotency', () => {
  it('reprocessing the same e-mail after an outbound failure writes the audit event only once', async () => {
    db.failNext['outbound_requests:update'] = 'transient'
    await expect(run('mail-A')).rejects.toThrow('canonical_inbound_ack_request_update_required')
    expect(events()).toHaveLength(1)
    await expect(run('mail-A')).resolves.toMatchObject({ status: 'processed', matchStatus: 'matched' })
    expect(events()).toHaveLength(1)
    expect(db.tables.ediel_messages).toHaveLength(1)
    expect(request().status).toBe('syntax_accepted')
  })

  it('a failed audit event insert is not silent and is recovered once on reprocessing', async () => {
    db.failNext['ediel_message_events:insert'] = 'event write failed'
    await expect(run('mail-A')).rejects.toThrow()
    expect(events()).toHaveLength(0)
    expect(request().status).toBe('sent')
    await run('mail-A')
    expect(events()).toHaveLength(1)
    expect(events()[0]).toMatchObject({ company_id: 'company', event_type: 'inbound_mail_processed' })
  })

  it('an exact replay from another e-mail completes the outbound update the original crashed before', async () => {
    db.failNext['outbound_requests:update'] = 'transient'
    await expect(run('mail-A')).rejects.toThrow()
    expect(request().status).toBe('sent')
    const replay = await run('mail-B')
    expect(replay).toMatchObject({ status: 'processed', matchStatus: 'ack_exact_replay' })
    expect(request().status).toBe('syntax_accepted')
    expect(db.tables.ediel_messages).toHaveLength(1)
    expect(events()).toHaveLength(1)
  })

  it('an exact replay after a completed original stays idempotent and does not add events', async () => {
    await run('mail-A')
    await expect(run('mail-B')).resolves.toMatchObject({ status: 'processed', matchStatus: 'ack_exact_replay' })
    expect(request().status).toBe('syntax_accepted')
    expect(events()).toHaveLength(1)
    expect(db.tables.ediel_messages).toHaveLength(1)
  })

  it('a later positive ACK never degrades a rejected outbound outcome and opens a conflict task', async () => {
    for (const status of ['application_rejected', 'syntax_rejected']) {
      db.tasks = []
      db.tables.ediel_messages = [{ id: 'out-msg', company_id: 'company', direction: 'outbound', outbound_request_id: 'outbound-1', ack_outcome: 'negative', aperak_status: 'rejected' }]
      Object.assign(request(), { status, failed_at: '2026-11-29T10:00:00.000Z', acknowledged_at: null })
      db.tables.ediel_message_events = []
      const result = await run(`mail-${status}`)
      expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_outcome_conflict' })
      expect(request()).toMatchObject({ status, acknowledged_at: null, failed_at: '2026-11-29T10:00:00.000Z' })
      expect(db.tables.ediel_messages!.find((row) => row.id === 'out-msg')).toMatchObject({ ack_outcome: 'negative', aperak_status: 'rejected' })
      expect(db.tasks).toEqual([expect.objectContaining({ companyId: 'company', taskType: 'ediel_inbound_ack_conflict', priority: 'urgent' })])
    }
  })

  it('a later positive ACK matched directly to a rejected outbound message is a conflict, not a rollback', async () => {
    for (const outbound of [{ id: 'out-msg' }, { id: 'out-msg', outbound_request_id: 'outbound-1' }]) {
      db.tasks = []
      db.tables.ediel_messages = [
        { company_id: 'company', direction: 'outbound', ack_outcome: 'negative', contrl_status: 'rejected', ...outbound },
        { id: 'other-tenant', company_id: 'other', direction: 'outbound', ack_outcome: 'negative', outbound_request_id: 'outbound-1' },
      ]
      const message = { status: 'matched', entityType: 'ediel_message', entityId: 'out-msg', candidates: [outbound] } as never
      const result = await applyCanonicalInboundAckStatusUpdate({
        companyId: 'company', environment: 'test', parsed, outboundMatch: message, meteringPointMatch: noPoint,
        inboundEmailMessageId: `mail-${Object.keys(outbound).length}`, receivedAt: '2026-11-30T10:00:00.000Z',
      })
      expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_outcome_conflict' })
      expect(db.tables.ediel_messages!.find((row) => row.id === 'out-msg')).toMatchObject({ ack_outcome: 'negative', contrl_status: 'rejected' })
      expect(db.tasks).toEqual([expect.objectContaining({ taskType: 'ediel_inbound_ack_conflict' })])
    }
  })

  it('a positive ACK matched directly to an unacknowledged outbound message is still applied', async () => {
    db.tables.ediel_messages = [{ id: 'out-msg', company_id: 'company', direction: 'outbound', ack_outcome: null }]
    const message = { status: 'matched', entityType: 'ediel_message', entityId: 'out-msg', candidates: [{ id: 'out-msg' }] } as never
    await expect(applyCanonicalInboundAckStatusUpdate({
      companyId: 'company', environment: 'test', parsed, outboundMatch: message, meteringPointMatch: noPoint,
      inboundEmailMessageId: 'mail-ok', receivedAt: '2026-11-30T10:00:00.000Z',
    })).resolves.toMatchObject({ status: 'processed', matchStatus: 'matched' })
    expect(db.tables.ediel_messages!.find((row) => row.id === 'out-msg')).toMatchObject({ ack_outcome: 'positive', contrl_status: 'accepted' })
    expect(db.tasks).toEqual([])
  })

  it('a negative outcome landing between read and write is not overwritten and becomes a conflict', async () => {
    for (const outbound of [{ id: 'out-msg' }, { id: 'out-msg', outbound_request_id: 'outbound-1' }]) {
      db.tasks = []
      db.tables.ediel_messages = [{ company_id: 'company', direction: 'outbound', ack_outcome: null, ...outbound }]
      db.beforeUpdate = (table) => {
        const row = db.tables.ediel_messages!.find((candidate) => candidate.id === 'out-msg')!
        if (table === 'ediel_messages' && row.ack_outcome === null) Object.assign(row, { ack_outcome: 'negative', contrl_status: 'rejected' })
      }
      const message = { status: 'matched', entityType: 'ediel_message', entityId: 'out-msg', candidates: [outbound] } as never
      const result = await applyCanonicalInboundAckStatusUpdate({
        companyId: 'company', environment: 'test', parsed, outboundMatch: message, meteringPointMatch: noPoint,
        inboundEmailMessageId: `race-${Object.keys(outbound).length}`, receivedAt: '2026-11-30T10:00:00.000Z',
      })
      expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_outcome_conflict' })
      expect(db.tables.ediel_messages!.find((row) => row.id === 'out-msg')).toMatchObject({ ack_outcome: 'negative', contrl_status: 'rejected' })
      expect(db.tasks).toEqual([expect.objectContaining({ taskType: 'ediel_inbound_ack_conflict' })])
    }
  })

  const negativeAperak = {
    ...parsed, messageFamily: 'APERAK', messageCode: 'APERAK', references: {}, applicationReference: '23-DDQ-PRODAT', interchangeReference: 'A-NEG',
    messageTypeVersion: { type: 'APERAK', version: 'D', release: '96A', controllingAgency: 'UN', associationAssignedCode: 'E2SE6A' },
    messageFunctionCode: '27', errorCodes: ['40'], rawPayload: "UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+312+A+27'ERC+40::260'",
  } as unknown as ParsedEdifactEnvelope
  const negativeContrl = { ...parsed, references: { UCI_ACTION: ['4'] }, interchangeReference: 'C-NEG' } as unknown as ParsedEdifactEnvelope
  const switchMatch = { status: 'matched', entityType: 'outbound_request', entityId: 'outbound-1', candidates: [{ source_type: 'supplier_switch_request', source_id: 'switch-1' }] } as never
  const runAck = (ack: ParsedEdifactEnvelope, mail: string, outboundMatch: never = switchMatch) => applyCanonicalInboundAckStatusUpdate({
    companyId: 'company', environment: 'test', parsed: ack, outboundMatch, meteringPointMatch: noPoint,
    inboundEmailMessageId: mail, receivedAt: '2026-11-30T10:00:00.000Z',
  })

  it.each([['APERAK', 'application_accepted'], ['APERAK', 'confirmed'], ['CONTRL', 'syntax_accepted']] as const)(
    'an exact replay of a negative %s after the request moved on to %s changes nothing', async (family, later) => {
      const ack = family === 'APERAK' ? negativeAperak : negativeContrl
      db.tables.ediel_messages = [{ id: 'out-msg', company_id: 'company', direction: 'outbound', outbound_request_id: 'outbound-1', ack_outcome: null }]
      db.tables.supplier_switch_requests = [{ id: 'switch-1', company_id: 'company', status: 'submitted' }]
      await runAck(ack, 'mail-A')
      expect(request().status).toMatch(/rejected$/)
      // Operator corrects and resends; the request and source move on.
      Object.assign(request(), { status: later, failed_at: null, acknowledged_at: '2026-12-01T00:00:00.000Z' })
      Object.assign(db.tables.ediel_messages.find((row) => row.id === 'out-msg')!, { ack_outcome: 'positive' })
      Object.assign(db.tables.supplier_switch_requests[0]!, { status: 'accepted', failed_at: null })
      const before = JSON.stringify([request(), db.tables.ediel_messages, db.tables.supplier_switch_requests])
      await expect(runAck(ack, 'mail-B')).resolves.toMatchObject({ matchStatus: 'ack_exact_replay' })
      expect(JSON.stringify([request(), db.tables.ediel_messages, db.tables.supplier_switch_requests])).toBe(before)
    })

  // Andra steget har gjort bytet misslyckat innan ärendet hann skapas. Texten får då inte säga att bytet är oförändrat.
  it.each([['samma kvittens', 'company', true], ['en annan kvittens', 'company', false], ['samma id i ett annat bolag', 'annat-bolag', true]] as const)(
    'ett omkört negativt CONTRL när bytet redan är misslyckat av %s', async (_name, eventCompany, same) => {
      db.tables.ediel_messages = [{ id: 'out-msg', company_id: 'company', direction: 'outbound', outbound_request_id: 'outbound-1', ack_outcome: null }]
      db.tables.supplier_switch_requests = [{ id: 'switch-1', company_id: 'company', status: 'submitted' }]
      const { inboundEdielMessageId } = await runAck(negativeContrl, 'mail-A')
      expect(db.tasks[0]!.description).toMatch(/^UCI/)
      Object.assign(db.tables.supplier_switch_requests[0]!, { status: 'failed' })
      db.tables.supplier_switch_events = [{ company_id: eventCompany, switch_request_id: 'switch-1', event_status: 'failed', payload: { ackEdielMessageId: same ? inboundEdielMessageId : 'annan' } }]
      // Första körningen avbröts: händelsen och ärendet saknas.
      db.tables.ediel_message_events = []; db.tasks = []
      await runAck(negativeContrl, 'mail-A')
      expect(db.tables.supplier_switch_requests[0]!.status).toBe('failed')
      expect(db.tasks).toHaveLength(1)
      expect(db.tasks[0]!.description).toMatch(same && eventCompany === 'company' ? /^UCI/ : /ändras inte/)
    })

  it('an exact replay of a negative ACK still completes an interrupted original', async () => {
    db.tables.ediel_messages = [{ id: 'out-msg', company_id: 'company', direction: 'outbound', outbound_request_id: 'outbound-1', ack_outcome: null }]
    db.tables.supplier_switch_requests = [{ id: 'switch-1', company_id: 'company', status: 'submitted' }]
    db.failNext['supplier_switch_requests:update'] = 'transient'
    await expect(runAck(negativeAperak, 'mail-A')).rejects.toThrow()
    expect(db.tables.supplier_switch_requests[0]!.status).toBe('submitted')
    await runAck(negativeAperak, 'mail-B')
    expect(request().status).toBe('application_rejected')
    expect(db.tables.supplier_switch_requests[0]!.status).toBe('rejected')
  })

  it('a positive ACK matched directly to an outbound message of a rejected request is a conflict', async () => {
    request().status = 'application_rejected'
    db.tables.ediel_messages = [{ id: 'out-msg', company_id: 'company', direction: 'outbound', outbound_request_id: 'outbound-1', ack_outcome: null }]
    const message = { status: 'matched', entityType: 'ediel_message', entityId: 'out-msg', candidates: [{ id: 'out-msg', outbound_request_id: 'outbound-1' }] } as never
    await expect(runAck(parsed, 'mail-direct', message)).resolves.toMatchObject({ status: 'manual_review', matchStatus: 'ack_outcome_conflict' })
    expect(db.tables.ediel_messages.find((row) => row.id === 'out-msg')!.ack_outcome).toBeNull()
    expect(request().status).toBe('application_rejected')
  })

  it('the conflict task is keyed on the inbound ACK message so replays via new e-mails share one task', async () => {
    request().status = 'application_rejected'
    const customerMatch = { status: 'matched', entityType: 'outbound_request', entityId: 'outbound-1', candidates: [{ customer_id: 'customer-1' }] } as never
    const first = await runAck(parsed, 'mail-A', customerMatch)
    const second = await runAck(parsed, 'mail-B', customerMatch)
    expect(second.inboundEdielMessageId).toBe(first.inboundEdielMessageId)
    expect(db.tasks.map((task) => (task.metadata as Row).sourceId)).toEqual([
      `ediel-ack:${first.inboundEdielMessageId}`, `ediel-ack:${first.inboundEdielMessageId}`,
    ])
  })

  describe('replay correlated to an exact outbound send', () => {
    const sendRow = (id: string, sentAt: string) => ({
      id, company_id: 'company', direction: 'outbound', outbound_request_id: 'outbound-1', message_family: 'PRODAT', message_code: 'Z03',
      ack_outcome: null, message_sent_at: sentAt, created_at: sentAt,
    })
    const correlatedMatch = (sendId: string) => ({
      status: 'matched', entityType: 'outbound_request', entityId: 'outbound-1', correlatedOutboundMessageId: sendId,
      candidates: [{ source_type: 'supplier_switch_request', source_id: 'switch-1' }],
    }) as never

    it.each([
      { family: 'APERAK', ack: negativeAperak, later: 'confirmed', correlated: true },
      { family: 'APERAK', ack: negativeAperak, later: 'application_accepted', correlated: false },
      { family: 'CONTRL', ack: negativeContrl, later: 'syntax_accepted', correlated: true },
      { family: 'CONTRL', ack: negativeContrl, later: 'confirmed', correlated: false },
    ])('reprocessing the same negative $family mail after $later preserves the later outcome', async ({ ack, correlated, later }) => {
      const match = correlated ? correlatedMatch('send-1') : switchMatch
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z')]
      db.tables.supplier_switch_requests = [{ id: 'switch-1', company_id: 'company', status: 'submitted' }]
      await runAck(ack, 'mail-A', match)
      expect(request().status).toMatch(/rejected$/)
      Object.assign(request(), { status: later, failed_at: null, acknowledged_at: '2026-12-01T00:00:00.000Z' })
      Object.assign(db.tables.ediel_messages[0]!, { ack_outcome: 'positive' })
      Object.assign(db.tables.supplier_switch_requests[0]!, { status: 'accepted', failed_at: null })
      const state = () => [request(), db.tables.ediel_messages![0], db.tables.supplier_switch_requests, db.tasks, events()]
      const before = structuredClone(state())
      const result = await runAck(ack, 'mail-A', match)
      expect(state()).toEqual(before)
      expect(result.matchStatus).toBe('ack_exact_replay')
    })

    it('reprocessing the same interrupted mail finishes only the correlated send at the original time', async () => {
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z'), sendRow('send-2', '2026-11-02T10:00:00.000Z')]
      db.tables.supplier_switch_requests = [{ id: 'switch-1', company_id: 'company', status: 'submitted' }]
      db.failNext['outbound_requests:update'] = 'transient'
      await expect(runAck(negativeAperak, 'mail-A', correlatedMatch('send-2'))).rejects.toThrow('canonical_inbound_ack_request_update_required')
      await applyCanonicalInboundAckStatusUpdate({
        companyId: 'company', environment: 'test', parsed: negativeAperak, outboundMatch: correlatedMatch('send-2'),
        meteringPointMatch: noPoint, inboundEmailMessageId: 'mail-A', receivedAt: '2026-12-01T00:00:00.000Z',
      })
      expect(request()).toMatchObject({ status: 'application_rejected', failed_at: '2026-11-30T10:00:00.000Z' })
      expect(db.tables.supplier_switch_requests[0]!.status).toBe('rejected')
      expect(db.tables.ediel_messages[0]!.ack_outcome).toBeNull()
      expect(db.tables.ediel_messages[1]!.ack_outcome).toBe('negative')
      expect(events()).toHaveLength(1)
      expect(db.tasks).toHaveLength(1)
    })

    it('uses the winning receipt time and replay guard after a concurrent insert', async () => {
      const first = '2026-11-29T11:00:00.000Z'
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z')]
      db.concurrentAck = { id: 'winner', message_received_at: first, failed_at: first }
      const result = await runAck(negativeAperak, 'mail-A', correlatedMatch('send-1'))
      expect(result).toMatchObject({ matchStatus: 'ack_exact_replay', inboundEdielMessageId: 'winner' })
      expect(db.rpcCalls).toEqual([expect.objectContaining({
        p_failed_at: first, p_allowed_statuses: expect.arrayContaining(['sent', 'application_rejected']),
      })])
      expect(request()).toMatchObject({ status: 'application_rejected', failed_at: first })
      expect(db.tables.ediel_messages).toHaveLength(2)
      expect(db.tables.ediel_messages[0]).toMatchObject({ related_message_id: 'winner', failed_at: first })
    })

    it.each([
      { family: 'positive CONTRL', ack: parsed },
      { family: 'negative APERAK', ack: negativeAperak },
    ])('repairs the missing superseded-send warning on a same-mail $family retry', async ({ ack }) => {
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z'), sendRow('send-2', '2026-11-02T10:00:00.000Z')]
      const retry = () => runAck(ack, 'mail-A', correlatedMatch('send-1'))
      db.failNext['outbound_requests:update'] = 'transient'
      await expect(retry()).rejects.toThrow('canonical_inbound_ack_request_update_required')
      await expect(retry()).resolves.toMatchObject({ status: 'manual_review', matchStatus: 'ack_superseded_send' })
      await retry()
      expect(events().filter((event) => (event.payload as Row)?.supersededOutboundSend)).toHaveLength(1)
      expect(db.tasks).toHaveLength(0)
      expect(request().status).toBe('sent')
      expect(db.tables.ediel_messages[0]!.ack_outcome).toBeNull()
      expect(db.tables.ediel_messages[1]!.ack_outcome).toBeNull()
    })

    it.each([
      ['supplier_switch_request', 'supplier_switch_requests', 'submitted', 'rejected'],
      ['grid_owner_data_request', 'grid_owner_data_requests', 'sent', 'failed'],
    ])('keeps the first ACK failure time on %s and isolates the other company', async (sourceType, table, initial, failed) => {
      const match = {
        status: 'matched', entityType: 'outbound_request', entityId: 'outbound-1',
        candidates: [{ source_type: sourceType, source_id: 'source' }],
      } as never
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z')]
      db.tables[table] = [{ id: 'source', company_id: 'company', status: initial }, { id: 'source', company_id: 'other', status: initial }]
      await runAck(negativeAperak, 'mail-A', match)
      await applyCanonicalInboundAckStatusUpdate({
        companyId: 'company', environment: 'test', parsed: negativeAperak, outboundMatch: match,
        meteringPointMatch: noPoint, inboundEmailMessageId: 'mail-A', receivedAt: '2026-12-01T00:00:00.000Z',
      })
      expect(db.tables.ediel_messages[0]).toMatchObject({ id: 'send-1', ack_outcome: 'negative', failed_at: '2026-11-30T10:00:00.000Z' })
      expect(db.tables[table]![0]).toMatchObject({ status: failed, failed_at: '2026-11-30T10:00:00.000Z' })
      expect(db.tables[table]![1]).toEqual({ id: 'source', company_id: 'other', status: initial })
    })

    it('an old negative replay referencing the first send changes nothing after a resend back to sent', async () => {
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z')]
      db.tables.supplier_switch_requests = [{ id: 'switch-1', company_id: 'company', status: 'submitted' }]
      await runAck(negativeAperak, 'mail-A', correlatedMatch('send-1'))
      expect(request().status).toBe('application_rejected')
      // Corrected and resent: a new original, request and source back in flight.
      db.tables.ediel_messages.push(sendRow('send-2', '2026-11-02T10:00:00.000Z'))
      Object.assign(request(), { status: 'sent', failed_at: null })
      Object.assign(db.tables.supplier_switch_requests[0]!, { status: 'submitted', failed_at: null })
      const before = JSON.stringify([request(), db.tables.ediel_messages, db.tables.supplier_switch_requests])
      await expect(runAck(negativeAperak, 'mail-B', correlatedMatch('send-1'))).resolves.toMatchObject({ matchStatus: 'ack_exact_replay' })
      expect(JSON.stringify([request(), db.tables.ediel_messages, db.tables.supplier_switch_requests])).toBe(before)
    })

    it('a replay referencing the latest send still completes an interrupted original, on that send only', async () => {
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z'), sendRow('send-2', '2026-11-02T10:00:00.000Z')]
      db.tables.supplier_switch_requests = [{ id: 'switch-1', company_id: 'company', status: 'submitted' }]
      db.failNext['outbound_requests:update'] = 'transient'
      await expect(runAck(negativeAperak, 'mail-A', correlatedMatch('send-2'))).rejects.toThrow()
      await runAck(negativeAperak, 'mail-B', correlatedMatch('send-2'))
      expect(request().status).toBe('application_rejected')
      expect(db.tables.supplier_switch_requests[0]!.status).toBe('rejected')
      expect(db.tables.ediel_messages.find((row) => row.id === 'send-2')!.ack_outcome).toBe('negative')
      expect(db.tables.ediel_messages.find((row) => row.id === 'send-1')!.ack_outcome).toBeNull()
    })

    it('a first negative ACK for an earlier send never rejects a resent request; it is recorded once', async () => {
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z'), sendRow('send-2', '2026-11-02T10:00:00.000Z')]
      db.tables.supplier_switch_requests = [{ id: 'switch-1', company_id: 'company', status: 'submitted' }]
      const before = JSON.stringify([request(), db.tables.ediel_messages, db.tables.supplier_switch_requests])
      const result = await runAck(negativeAperak, 'mail-old', correlatedMatch('send-1'))
      expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_superseded_send' })
      const outboundState = () => JSON.stringify([request(), db.tables.ediel_messages!.filter((row) => row.direction === 'outbound'), db.tables.supplier_switch_requests])
      expect(outboundState()).toBe(JSON.stringify([JSON.parse(before)[0], JSON.parse(before)[1], JSON.parse(before)[2]]))
      const superseded = () => events().filter((event) => (event.payload as Row | undefined)?.supersededOutboundSend === true)
      expect(superseded()).toEqual([expect.objectContaining({ company_id: 'company', ediel_message_id: result.inboundEdielMessageId, event_type: 'manual_note', event_status: 'warning' })])
      await runAck(negativeAperak, 'mail-old', correlatedMatch('send-1'))
      expect(superseded()).toHaveLength(1)
      expect(outboundState()).toBe(before)
    })

    it('a first negative ACK for the latest send rejects as before, through the atomic guard', async () => {
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z'), sendRow('send-2', '2026-11-02T10:00:00.000Z')]
      db.tables.supplier_switch_requests = [{ id: 'switch-1', company_id: 'company', status: 'submitted' }]
      await expect(runAck(negativeAperak, 'mail-new', correlatedMatch('send-2'))).resolves.toMatchObject({ status: 'manual_review', matchStatus: 'negative_aperak' })
      expect(request().status).toBe('application_rejected')
      expect(db.tables.supplier_switch_requests[0]!.status).toBe('rejected')
      expect(db.rpcCalls).toEqual([expect.objectContaining({ p_company_id: 'company', p_outbound_request_id: 'outbound-1', p_outbound_message_id: 'send-2',
        p_allowed_statuses: [
          'queued', 'prepared', 'sent', 'acknowledged', 'failed', 'cancelled', 'waiting_attention',
          'syntax_accepted', 'syntax_rejected', 'application_accepted', 'application_rejected', 'functional_rejected',
        ],
      })])
    })

    it('a positive ACK for an earlier send never moves a resent request; it is recorded once', async () => {
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z'), sendRow('send-2', '2026-11-02T10:00:00.000Z')]
      const outboundState = () => JSON.stringify([request(), db.tables.ediel_messages!.filter((row) => row.direction === 'outbound')])
      const before = outboundState()
      const result = await runAck(parsed, 'mail-old-positive', correlatedMatch('send-1'))
      expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_superseded_send' })
      expect(outboundState()).toBe(before)
      const superseded = () => events().filter((event) => (event.payload as Row | undefined)?.supersededOutboundSend === true)
      expect(superseded()).toEqual([expect.objectContaining({ event_type: 'manual_note', event_status: 'warning' })])
      await runAck(parsed, 'mail-old-positive', correlatedMatch('send-1'))
      expect(superseded()).toHaveLength(1)
      expect(outboundState()).toBe(before)
    })

    it('a positive ACK for the latest send is applied through the atomic guard as before', async () => {
      db.tables.ediel_messages = [sendRow('send-1', '2026-11-01T10:00:00.000Z'), sendRow('send-2', '2026-11-02T10:00:00.000Z')]
      await expect(runAck(parsed, 'mail-latest-positive', correlatedMatch('send-2'))).resolves.toMatchObject({ status: 'processed', matchStatus: 'matched' })
      expect(request()).toMatchObject({ status: 'syntax_accepted', acknowledged_at: '2026-11-30T10:00:00.000Z', failed_at: null })
      expect(db.tables.ediel_messages.find((row) => row.id === 'send-2')).toMatchObject({ ack_outcome: 'positive' })
      expect(db.rpcCalls).toEqual([expect.objectContaining({ name: 'gridex_apply_positive_ack_to_latest_send_v1', p_outbound_message_id: 'send-2', p_status: 'syntax_accepted' })])
    })

    it('a positive ACK for the latest send after a rejection or business response keeps the guarded outcomes', async () => {
      db.tables.ediel_messages = [sendRow('send-2', '2026-11-02T10:00:00.000Z')]
      request().status = 'application_rejected'
      await expect(runAck(parsed, 'mail-conflict', correlatedMatch('send-2'))).resolves.toMatchObject({ matchStatus: 'ack_outcome_conflict' })
      expect(request().status).toBe('application_rejected')
      request().status = 'confirmed'
      await expect(runAck({ ...parsed, interchangeReference: 'C-2' } as ParsedEdifactEnvelope, 'mail-late', correlatedMatch('send-2'))).resolves.toMatchObject({ status: 'processed' })
      expect(request().status).toBe('confirmed')
      expect(db.tables.ediel_messages.find((row) => row.id === 'send-2')).toMatchObject({ ack_outcome: 'positive' })
    })

    it('a positive ACK without a correlated send keeps the request-level path (no RPC)', async () => {
      await expect(run('mail-plain')).resolves.toMatchObject({ status: 'processed', matchStatus: 'matched' })
      expect(request().status).toBe('syntax_accepted')
      expect(db.rpcCalls).toEqual([])
    })
  })
})
