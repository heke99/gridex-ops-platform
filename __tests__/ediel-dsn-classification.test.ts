// masterplan: TR-04, AT-TR-04, SC-062
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseInboundEmailContent } from '@/lib/inbound-mail/edielEmailParser'
import { splitMimeParts } from '@/lib/inbound-mail/edielMailboxPoller.part-1'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'
import { isDeliveryStatusNotification } from '@/lib/inbound-mail/dsnClassifier'
import { ensureDiagnosticEdielMessagesForInboundEmails, listEdielMessageIdsForInboundEmails } from '@/lib/inbound-mail/edielMailboxPoller.part-2'

const mocks = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), task: vi.fn(), tenant: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: mocks.from,
  rpc: async (name: string, args: Record<string, unknown>) => {
    if (name !== 'ediel_read_unattributed_technical_intake_v1') throw new Error(`Undeclared DSN fixture RPC: ${name}`)
    expect(args).toEqual({ p_inbound_email_message_id: 'mail1', p_source_message_id: null, p_actor_user_id: null })
    // This ordinary mail has no protected technical birth; null grants no authority.
    return { data: null, error: null }
  },
} }))
vi.mock('@/lib/inbound-mail/inboundStatusUpdater', () => ({
  updateInboundEmailProcessingStatus: mocks.update,
  createParseResult: vi.fn(), createInboundEdielMessage: vi.fn(),
  createUnresolvedInboundEdielMessage: vi.fn(), applySafeInboundStatusUpdate: vi.fn(),
}))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: mocks.task }))
vi.mock('@/lib/inbound-mail/inboundTenantResolver', () => ({ resolveTenantForInboundEdiel: mocks.tenant }))

const edi = "UNB+UNOC:3+21660:ZZ+27700:ZZ+260915:1200+REF1'UNH+1+PRODAT:D:96A:UN:E2SE6A'BGM+Z01+DOC1+9'UNT+3+1'UNZ+1+REF1'"
function report(type = 'delivery-status', returned = edi) {
  return [
    'MIME-Version: 1.0', `Content-Type: multipart/report; boundary="bounce";`,
    ` report-type="${type}"`, '', '--bounce', 'Content-Type: text/plain', '',
    'Delivery failed.', '--bounce', `Content-Type: message/${type}`, '',
    'Final-Recipient: rfc822; recipient@example.test', 'Action: failed', 'Status: 5.1.1',
    '', '--bounce', 'Content-Type: message/rfc822', '',
    'Content-Type: application/EDIFACT', '', returned, '--bounce--', '',
  ].join('\r\n')
}

describe('DSN classification before EDIFACT extraction', () => {
  beforeEach(() => vi.clearAllMocks())
  it('does not extract a returned original from a DSN MIME envelope', () => {
    expect(splitMimeParts(report()).rawEdifactPayload).toBeNull()
  })
  it('does not re-extract a DSN original from previously stored attachment payloads', () => {
    expect(parseInboundEmailContent({ rawEmail: report(), attachmentText: edi })).toBeNull()
  })
  it('classifies an attachment-only DSN before extracting its returned original', () => {
    expect(parseInboundEmailContent({ attachmentText: report() })).toBeNull()
  })
  it('classifies a DSN wrapped in a forwarded MIME message', () => {
    const wrapped = `Content-Type: multipart/mixed; boundary=outer\r\n\r\n--outer\r\nContent-Type: message/rfc822\r\n\r\n${report()}\r\n--outer--\r\n`
    expect(splitMimeParts(wrapped).rawEdifactPayload).toBeNull()
    expect(parseInboundEmailContent({ rawEmail: wrapped })).toBeNull()
  })
  it.each(["UTF-8''outer", "UTF-8''outer%2Dboundary"])(
    'classifies a forwarded DSN before extracting its returned original through RFC2231 boundary*=%s', encoded => {
      const boundary = decodeURIComponent(encoded.replace("UTF-8''", ''))
      const wrapped = `Content-Type: multipart/mixed; boundary*=${encoded}\r\n\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n${report()}\r\n--${boundary}--\r\n`
      expect(isDeliveryStatusNotification(wrapped)).toBe(true)
      expect(splitMimeParts(wrapped)).toMatchObject({ rawEdifactPayload: null, attachments: [] })
      expect(parseInboundEmailContent({ rawEmail: wrapped, attachmentText: edi })).toBeNull()
    },
  )
  it('holds an uninspectable multipart wrapper before a returned business original can be extracted', () => {
    const wrapped = `Content-Type: multipart/mixed; boundary*=UTF-8''outer%ZZ\r\n\r\n--outer%ZZ\r\nContent-Type: message/rfc822\r\n\r\n${report()}\r\n--outer%ZZ--\r\n`
    expect(isDeliveryStatusNotification(wrapped)).toBe(true)
    expect(parseInboundEmailContent({ rawEmail: wrapped, attachmentText: edi })).toBeNull()
  })
  it.each(['delivery-status', 'global-delivery-status'])('recognizes %s with folded MIME headers', (type) => {
    expect(parseInboundEmailContent({ rawEmail: report(type) })).toBeNull()
  })
  it('recognizes a delivery-status MIME part without the report-type parameter', () => {
    expect(splitMimeParts(report().replace(' report-type="delivery-status"', '')).rawEdifactPayload).toBeNull()
  })
  it('preserves ordinary EDIFACT and does not classify another report type as DSN', () => {
    expect(parseInboundEmailContent({ rawEmail: `Content-Type: application/EDIFACT\r\n\r\n${edi}` })?.messageCode).toBe('Z01')
    expect(splitMimeParts(report('disposition-notification')).rawEdifactPayload).toContain('BGM+Z01')
  })
  it('does not classify MIME-looking prose or a forwarded DSN as a delivery report', () => {
    const ordinary = `Content-Type: text/plain\r\n\r\nContent-Type: message/delivery-status\r\n${edi}`
    expect(parseInboundEmailContent({ rawEmail: ordinary })?.messageCode).toBe('Z01')
  })
  it('preserves AI list body text', () => {
    expect(splitMimeParts('Content-Type: text/plain\r\n\r\nAI;facility;period;value').bodyText).toBe('AI;facility;period;value')
  })
  it('does not create diagnostic business messages for quarantined DSNs', async () => {
    const insert = vi.fn(() => { throw new Error('DSN must not become an Ediel message') })
    mocks.from.mockImplementation((table) => {
      const rows = table === 'inbound_email_messages' ? [{ id: 'mail1', match_status: 'dsn_transport_review', raw_email: report(), body_text: report() }] : []
      const query = { select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), insert,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve) }
      return query
    })
    expect(await ensureDiagnosticEdielMessagesForInboundEmails(['mail1'])).toEqual([])
    expect(insert).not.toHaveBeenCalled()
  })
  it('does not recreate a quarantined DSN from an old parse result', async () => {
    const insert = vi.fn(() => { throw new Error('Old DSN parse result must not become a business message') })
    mocks.from.mockImplementation((table) => {
      const rows = table === 'inbound_email_messages' ? [{ id: 'mail1', match_status: 'dsn_transport_review', raw_email: report() }] :
        table === 'inbound_ediel_parse_results' ? [{ id: 'parse1', inbound_email_message_id: 'mail1', raw_payload: edi, message_family: 'PRODAT' }] : []
      return { select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), insert,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve) }
    })
    expect(await ensureDiagnosticEdielMessagesForInboundEmails(['mail1'])).toEqual([])
    expect(insert).not.toHaveBeenCalled()
  })
  it.each([[null], ['bad'], [{inbound_email_message_id: 'foreign'}], [{inbound_email_message_id: null}]] as const)('rejects malformed or foreign parse %#', async (parse) => {
    mocks.from.mockImplementation((table: string) => {
      const data = table === 'inbound_email_messages' ? [{ id: 'legacy', environment: 'test' }]
        : table === 'inbound_ediel_parse_results' ? [parse]
        : [{ id: 'single', inbound_email_message_id: 'legacy', direction: 'inbound', environment: 'test', raw_payload: edi }]
      return {
        select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, count: 1, error: null }).then(resolve),
      }
    })
    await expect(listEdielMessageIdsForInboundEmails(['legacy'])).rejects.toThrow('annat original')
  })
  it.each([
    ['ediel_messages', 2], ['inbound_ediel_parse_results', 2],
    ['ediel_messages', null], ['inbound_ediel_parse_results', null],
  ] as const)('rejects incomplete sibling results from %s with count %s', async (truncated, count) => {
    mocks.from.mockImplementation((table: string) => {
      const data = table === 'inbound_email_messages' ? [{ id: 'legacy', environment: 'test' }]
        : [{ id: 'single', inbound_email_message_id: 'legacy', direction: 'inbound', environment: 'test', raw_payload: edi }]
      return {
        select: vi.fn(function (this: unknown, _fields: string, options?: { count: string }) {
          if (table === truncated) expect(options?.count).toBe('exact')
          return this
        }),
        in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data, count: table === truncated ? count : 1, error: null }).then(resolve),
      }
    })
    await expect(listEdielMessageIdsForInboundEmails(['legacy'])).rejects.toThrow('Ofullständigt underlag')
  })
  it('does not synthesize a diagnostic from a held parse or a sibling of the same original', async () => {
    const multi = "UNB+UNOC:3+ONE+TWO+261210:1010+R'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66'UNT+3+1'UNH+2+PRODAT:D:97A:UN:E2SE6A'BGM+Z03'UNT+3+2'UNZ+2+R'"
    const insert = vi.fn()
    mocks.from.mockImplementation((table: string) => {
      const data = table === 'inbound_email_messages' ? [{ id: 'legacy', received_at: '2026-10-25T01:02:03Z', environment: 'test' }]
        : table === 'ediel_messages' ? [] : table === 'inbound_ediel_parse_results' ? [
          { id: 'sibling', inbound_email_message_id: 'legacy', raw_payload: edi },
          { id: 'held', inbound_email_message_id: 'legacy', raw_payload: multi },
        ] : null
      if (!data) throw new Error('Unexpected fallback')
      return {
        select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), insert,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, count: data.length, error: null }).then(resolve),
      }
    })
    await expect(ensureDiagnosticEdielMessagesForInboundEmails(['legacy'])).resolves.toEqual([])
    expect(mocks.from).toHaveBeenCalledWith('inbound_ediel_parse_results')
    expect(insert).not.toHaveBeenCalled()
  })
  it.each([listEdielMessageIdsForInboundEmails, ensureDiagnosticEdielMessagesForInboundEmails])(
    'keeps held interchanges out of diagnostic replay even with a legacy message (%#)', async (lookup) => {
      const multi = "UNB+UNOC:3+ONE+TWO+261210:1010+R'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66'UNT+3+1'UNH+2+UTILTS:D:02B:UN:E5SE5A'BGM+E66'UNT+3+2'UNZ+2+R'"
      const mail = [
        { id: 'packaging', match_status: 'utilts_packaging_review' },
        { id: 'reference', match_status: 'interchange_reuse_review' },
        { id: 'attributed', raw_edifact_payload: multi },
        { id: 'legacy' }, { id: 'parse-only' }, { id: 'safe' },
      ]
      const consulted: string[][] = []
      mocks.from.mockImplementation((table: string) => {
        if (!['inbound_email_messages', 'ediel_messages', 'inbound_ediel_parse_results'].includes(table)) throw new Error('Unexpected diagnostic write path')
        let ids: string[] = []
        let columns: string[] = []
        const query = {
          select: vi.fn((fields: string) => { columns = fields.split(','); return query }),
          in: vi.fn((_key: string, values: string[]) => { ids = values; consulted.push(ids); return query }),
          order: vi.fn().mockReturnThis(),
          then: (resolve: (value: unknown) => unknown) => {
            const rows = table === 'inbound_ediel_parse_results'
              ? [{ inbound_email_message_id: 'parse-only', raw_payload: multi }].filter(row => ids.includes(row.inbound_email_message_id))
              : mail.filter(row => ids.includes(row.id)).map(row => table === 'inbound_email_messages'
              ? { ...row, environment: 'test' }
              : { id: 'message-' + row.id, direction: 'inbound', environment: 'test', inbound_email_message_id: row.id,
                raw_payload: row.id === 'legacy' ? multi : edi })
            const data = rows.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => columns.includes(key))))
            return Promise.resolve({ data, count: data.length, error: null }).then(resolve)
          },
        }
        return query
      })
      expect(await lookup(mail.map(row => row.id))).toEqual(['message-safe'])
      expect(consulted[1]).toEqual(['legacy', 'parse-only', 'safe'])
    },
  )
  it.each([listEdielMessageIdsForInboundEmails, ensureDiagnosticEdielMessagesForInboundEmails])(
    'filters DSNs once and reads existing business messages once in newest-first order (%#)', async (lookup) => {
      const calls: Array<{ table: string; ids: string[]; order?: unknown }> = []
      mocks.from.mockImplementation((table: string) => {
        if (!['inbound_email_messages', 'ediel_messages', 'inbound_ediel_parse_results'].includes(table)) throw new Error(`Unexpected query: ${table}`)
        const call: typeof calls[number] = { table, ids: [] }
        calls.push(call)
        let columns = ''
        const query = {
          select: vi.fn((selected: string) => { columns = selected; return query }),
          in: vi.fn((_column: string, ids: string[]) => { call.ids = ids; return query }),
          order: vi.fn((column: string, options: unknown) => { call.order = [column, options]; return query }),
          then: (resolve: (value: unknown) => unknown) => {
            const rows = table === 'inbound_ediel_parse_results' ? [] : table === 'inbound_email_messages' ? [
              { id: 'safe', environment: 'test', raw_email: edi },
              { id: 'dsn', match_status: 'dsn_transport_review' },
              { id: 'raw-dsn', raw_email: report() },
              { id: 'body-dsn', body_text: report() },
            ] : [
              { id: 'newest', inbound_email_message_id: 'safe', environment: 'test', direction: 'inbound' },
              { id: 'older', inbound_email_message_id: 'safe', environment: 'test', direction: 'inbound' },
              { id: null, inbound_email_message_id: 'safe' },
            ]
            const data = rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => columns.split(',').includes(key))))
            return Promise.resolve({ data, count: data.length, error: null }).then(resolve)
          },
        }
        return query
      })
      expect(await lookup(['safe', 'dsn', 'raw-dsn', 'body-dsn', 'missing', 'safe', ''])).toEqual(['newest', 'older'])
      expect(calls).toEqual([
        { table: 'inbound_email_messages', ids: ['safe', 'dsn', 'raw-dsn', 'body-dsn', 'missing'] },
        { table: 'ediel_messages', ids: ['safe'], order: ['created_at', { ascending: false }] },
        { table: 'inbound_ediel_parse_results', ids: ['safe'] },
      ])
    },
  )
  it.each([listEdielMessageIdsForInboundEmails, ensureDiagnosticEdielMessagesForInboundEmails])(
    'fails closed before business lookup when DSN screening fails (%#)', async (lookup) => {
      const failure = new Error('screening unavailable')
      mocks.from.mockReturnValue({ select: vi.fn().mockReturnThis(), in: vi.fn().mockResolvedValue({ data: null, error: failure }) })
      await expect(lookup(['mail1'])).rejects.toBe(failure)
      expect(mocks.from).toHaveBeenCalledTimes(1)
      expect(mocks.from).toHaveBeenCalledWith('inbound_email_messages')
    },
  )
  it('creates diagnostics only for missing screened mail while retaining existing message order', async () => {
    const inserted: Array<Record<string, unknown>> = []
    const selections: Array<[string, string[]]> = []
    mocks.from.mockImplementation((table: string) => {
      let values: string[] = []
      let inserting = false
      const query = {
        select: vi.fn().mockReturnThis(),
        in: vi.fn((_column: string, ids: string[]) => { values = ids; selections.push([table, ids]); return query }),
        order: vi.fn().mockReturnThis(),
        insert: vi.fn((rows: Array<Record<string, unknown>>) => { inserting = true; inserted.push(...rows); return query }),
        then: (resolve: (value: unknown) => unknown) => {
          let data: Array<Record<string, unknown>>
          if (table === 'inbound_email_messages') data = [{ id: 'existing', environment: 'test', raw_email: edi }, { id: 'new', received_at: '2026-10-25T01:02:03Z', environment: 'production', raw_email: edi }, { id: 'dsn', raw_email: report() }]
          else if (table === 'inbound_ediel_parse_results') data = [{ id: 'parse-new', inbound_email_message_id: 'new', company_id: 'company-a', raw_payload: edi, message_family: 'PRODAT' }].filter((row) => values.includes(row.inbound_email_message_id))
          else if (table === 'ediel_messages') data = inserting ? [{ id: 'created' }] : [
            { id: 'newest-existing', inbound_email_message_id: 'existing', environment: 'test', direction: 'inbound' },
            { id: 'older-existing', inbound_email_message_id: 'existing', environment: 'test', direction: 'inbound' },
          ]
          else throw new Error(`Unexpected query: ${table}`)
          return Promise.resolve({ data, count: data.length, error: null }).then(resolve)
        },
      }
      return query
    })
    expect(await ensureDiagnosticEdielMessagesForInboundEmails(['existing', 'new', 'dsn'])).toEqual(['newest-existing', 'older-existing', 'created'])
    expect(selections).toEqual([
      ['inbound_email_messages', ['existing', 'new', 'dsn']],
      ['ediel_messages', ['existing', 'new']],
      ['inbound_ediel_parse_results', ['existing']],
      ['inbound_ediel_parse_results', ['new']],
    ])
    expect(inserted).toHaveLength(1)
    expect(inserted[0]).toMatchObject({ inbound_email_message_id: 'new', company_id: 'company-a', raw_payload: edi, environment: 'production' })
  })
  it('holds unscoped or conflicting parent environments before creating a diagnostic', async () => {
    const parents = [
      {id: 'legacy', environment: null, raw_email: edi},
      {id: 'conflict', environment: 'production', ediel_mailboxes: {environment: 'test'}, raw_email: edi},
    ]
    mocks.from.mockImplementation((table: string) => {
      if (table !== 'inbound_email_messages') throw new Error(`Unexpected diagnostic query: ${table}`)
      return {select: vi.fn().mockReturnThis(), in: vi.fn().mockResolvedValue({data: parents, error: null})}
    })
    await expect(ensureDiagnosticEdielMessagesForInboundEmails(['legacy', 'conflict'])).resolves.toEqual([])
    expect(mocks.from.mock.calls).toEqual([['inbound_email_messages']])
  })
  it('preserves an already mislabelled historical diagnostic without reusing or replacing it', async () => {
    mocks.from.mockImplementation((table: string) => {
      const rows = table === 'inbound_email_messages' ? [{id: 'parent', received_at: '2026-10-25T01:02:03Z', environment: 'production', raw_email: edi}]
        : table === 'ediel_messages' ? [{id: 'historic', inbound_email_message_id: 'parent', environment: 'test', direction: 'inbound'}] : null
      if (!rows) throw new Error(`Unexpected diagnostic query: ${table}`)
      return {
        select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({data: rows, count: rows.length, error: null}).then(resolve),
      }
    })
    await expect(listEdielMessageIdsForInboundEmails(['parent'])).resolves.toEqual([])
    await expect(ensureDiagnosticEdielMessagesForInboundEmails(['parent'])).resolves.toEqual([])
    expect(mocks.from.mock.calls).toEqual([['inbound_email_messages'], ['ediel_messages'], ['inbound_email_messages'], ['ediel_messages']])
  })
  it.each([listEdielMessageIdsForInboundEmails, ensureDiagnosticEdielMessagesForInboundEmails])(
    'propagates existing-message lookup errors without attempting diagnostic creation (%#)', async (lookup) => {
      const failure = new Error('message lookup unavailable')
      mocks.from.mockImplementation((table: string) => ({
        select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(table === 'inbound_email_messages'
          ? { data: [{ id: 'safe', environment: 'test', raw_email: edi }], error: null }
          : { data: null, error: failure }).then(resolve),
      }))
      await expect(lookup(['safe'])).rejects.toBe(failure)
      expect(mocks.from.mock.calls).toEqual([['inbound_email_messages'], ['ediel_messages']])
    },
  )
  it('routes stored DSNs to transport review before attachment loading or tenant/business processing', async () => {
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'mail1', company_id: null, raw_email: report(), raw_edifact_payload: edi }, error: null }) }
    mocks.from.mockImplementation((table) => {
      if (table !== 'inbound_email_messages') throw new Error(`Unexpected business query: ${table}`)
      return query
    })
    expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toEqual({ status: 'manual_review', companyId: null, parseResultId: null })
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ matchStatus: 'dsn_transport_review' }))
    expect(mocks.tenant).not.toHaveBeenCalled()
    expect(mocks.from).toHaveBeenCalledTimes(1)
  })
})

describe('physical receipt time during diagnostic replay', () => {
  const instant = '2026-10-25T02:05:11.123456+02:00'
  it.each([true, false])('keeps only proven receipt instants with parsed source = %s', async (parsed) => {
    const mail = [instant, null, '2026-02-30T00:00:00Z'].map((received_at, index) => ({
      id: 'mail-' + index, company_id: 'company', environment: 'test', received_at,
      created_at: '2026-12-01T00:00:00Z', raw_email: edi,
    }))
    const inserted: Array<Record<string, unknown>> = []
    mocks.from.mockImplementation((table: string) => {
      let columns = '*'
      let ids = mail.map(row => row.id)
      const query = {
        select(selected: string) { columns = selected; return query },
        in(_key: string, values: string[]) { ids = values; return query },
        order() { return query },
        insert(rows: Array<Record<string, unknown>>) { inserted.push(...rows); return query },
        then(resolve: (result: unknown) => unknown) {
          const rows = table === 'inbound_email_messages' ? mail.filter(row => ids.includes(row.id))
            : table === 'inbound_ediel_parse_results' && parsed ? ids.map(id => ({
              id: 'parse-' + id, inbound_email_message_id: id, company_id: 'company',
              message_family: 'PRODAT', message_code: 'Z01', raw_payload: edi,
            })) : []
          const data = rows.map(row => Object.fromEntries(Object.entries(row)
            .filter(([key]) => columns === '*' || columns.split(',').includes(key))))
          return Promise.resolve({ data, count: data.length, error: null }).then(resolve)
        },
      }
      return query
    })
    await ensureDiagnosticEdielMessagesForInboundEmails(mail.map(row => row.id))
    expect(inserted.map(row => [row.inbound_email_message_id, row.message_received_at])).toEqual([['mail-0', instant]])
  })
})
