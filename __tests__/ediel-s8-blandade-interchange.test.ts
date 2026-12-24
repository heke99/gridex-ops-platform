// ediel-defect: V2-BLANDADE
// Ett interchange med UNH till olika bolag eller av blandade typer delas upp per UNH (steg 8).
// Brevraden är det fysiska interchanget och binder ett bolag; den får aldrig tillskrivas ett bolag
// när en annan UNH i den tillhör ett annat bolag. Varje bolag ser bara sin egen del.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Mail = { id: string; company_id: string | null; raw: string; split_parent_id: string | null }
const io = vi.hoisted(() => ({ mails: new Map<string, Mail>(), attributed: [] as Array<[string, string]>, rpcError: null as string | null,
  splits: [] as Array<Record<string, unknown>>, inserts: [] as Array<{ table: string; row: Record<string, unknown> }> }))
const mocks = vi.hoisted(() => ({ tenant: vi.fn(), status: vi.fn(), parse: vi.fn(async () => 'parse1'), task: vi.fn(), link: vi.fn(async () => 'msg1'),
  unresolved: vi.fn(), safe: vi.fn(), heldCase: vi.fn() }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    let mailId = 'mail1'
    const result = () => {
      if (table === 'inbound_email_attachments') return { data: [], error: null }
      if (table !== 'inbound_email_messages') return { data: null, error: null }
      const mail = io.mails.get(mailId)!
      return { data: { id: mail.id, company_id: mail.company_id, split_parent_id: mail.split_parent_id, environment: 'test', mailbox_id: 'mb-shared',
        raw_email: null, body_text: 'Ediel', raw_edifact_payload: mail.raw, has_attachments: false,
        ediel_mailboxes: { id: 'mb-shared', company_id: null, environment: 'test', metadata: { scope: 'platform_shared' } } }, error: null }
    }
    const query: Record<string, unknown> = {}
    let inserting = false
    for (const method of ['select', 'in', 'order', 'limit', 'not', 'or', 'is']) query[method] = () => query
    query.eq = (column: string, value: unknown) => { if (column === 'id' && typeof value === 'string' && io.mails.has(value)) mailId = value; return query }
    // The tenant attribution (UPDATE … WHERE company_id IS NULL) is the only company write the mock keeps.
    let pending: Record<string, unknown> | null = null
    query.update = (row: Record<string, unknown>) => { pending = row; return query }
    const applyUpdate = () => {
      const mail = io.mails.get(mailId)
      if (pending && table === 'inbound_email_messages' && mail && typeof pending.company_id === 'string' && mail.company_id === null) {
        mail.company_id = pending.company_id; io.attributed.push([mail.id, pending.company_id])
      }
      pending = null
    }
    query.insert = (row: Record<string, unknown>) => { inserting = true; io.inserts.push({ table, row }); return query }
    // The ombud reference lookup reads a collection, not the physical mail row.
    if (table === 'inbound_email_messages') query.limit = async () => ({ data: [{ id: 'mail1' }], error: null })
    query.maybeSingle = async () => { applyUpdate(); return result() }
    query.single = async () => { applyUpdate(); return result() }
    query.then = (resolve: (value: unknown) => unknown) => { applyUpdate(); return Promise.resolve(inserting ? { data: null, error: null } : result()).then(resolve) }
    return query
  },
  // gridex_ediel_split_interchange_child_v1: one company-bound child per UNH (SQL behaviour in ediel-s8-blandade-split-child-sql).
  rpc: async (name: string, args: Record<string, string>) => {
    if (name !== 'gridex_ediel_split_interchange_child_v1') return { data: null, error: null }
    io.splits.push(args)
    if (io.rpcError) return { data: null, error: { message: io.rpcError } }
    const first = `child-${args.p_company_id.slice(-2)}`, id = io.mails.has(first) ? `${first}-2` : first
    io.mails.set(id, { id, company_id: args.p_company_id, raw: args.p_raw_payload, split_parent_id: args.p_parent_id })
    return { data: id, error: null }
  },
} }))
vi.mock('@/lib/inbound-mail/inboundStatusUpdater', () => ({
  updateInboundEmailProcessingStatus: mocks.status, createParseResult: mocks.parse,
  createInboundEdielMessage: mocks.link, createUnresolvedInboundEdielMessage: mocks.unresolved, applySafeInboundStatusUpdate: mocks.safe,
}))
// Ärendet skrivs mot en riktig databas i r4456-shared-address-contrl. Här räcker att det begärs för filen.
vi.mock('@/lib/inbound-mail/unreadableMailCase', async importOriginal => ({ ...await importOriginal<object>(), recordRejectedInterchangeCase: mocks.heldCase }))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: mocks.task }))
vi.mock('@/lib/inbound-mail/inboundTenantResolver', () => ({ resolveTenantForInboundEdiel: mocks.tenant }))

import { processInboundEmailMessage, planInterchangeTenantSplit } from '@/lib/inbound-mail/edielInboundProcessor'

const A = '00000000-0000-4000-8000-0000000000a1'
const B = '00000000-0000-4000-8000-0000000000b1'
const UNA = "UNA:+.? '"
const UNB = 'UNB+UNOC:3+7350000000001:14+21660:14+261210:1000+ICREF1++23-DDQ-PRODAT'
// R44.5.6 (B.Q3, NY.54): hela filen prövas före delningen. Meddelandena måste därför vara giltiga (D:97A med LIN).
const prodat = (ref: string, code: string, doc: string, receiver: string) =>
  `UNH+${ref}+PRODAT:D:97A:UN:E2SE6A'BGM+${code}+${doc}+9'DTM+137:202612101000:203'NAD+DO+${receiver}::9'LIN+1'UNT+6+${ref}'`
const resolved = (companyId: string) => ({ status: 'resolved', companyId, reasons: [], candidates: [companyId], evidence: [], shared: null })

const setRaw = (raw: string) => io.mails.set('mail1', { id: 'mail1', company_id: null, raw, split_parent_id: null })

beforeEach(() => {
  vi.clearAllMocks()
  io.inserts = []
  io.mails = new Map()
  io.attributed = []
  io.splits = []
  io.rpcError = null
  mocks.tenant.mockImplementation(async (input: { parsed: { rawPayload: string } }) =>
    resolved(input.parsed.rawPayload.includes('NAD+DO+7300000000002') ? B : A))
})

describe('V2-BLANDADE: UNH till olika bolag i samma interchange', () => {
  it('varje bolag får en egen bolagsbunden barnrad med bara sin UNH; föräldern förblir otillskriven', async () => {
    setRaw(`${UNA}${UNB}'${prodat('M1', 'Z04', 'DOC1', '7300000000001')}${prodat('M2', 'Z06', 'DOC2', '7300000000002')}UNZ+2+ICREF1'`)
    const outcome = await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })
    expect(outcome).toMatchObject({ companyId: null })
    // One child per UNH, created for the company that UNH's own bytes resolved to.
    expect(io.splits.map(args => [args.p_parent_id, args.p_company_id])).toEqual([['mail1', A], ['mail1', B]])
    expect(io.splits[0].p_unh_message).toMatch(/^UNH\+M1\+.*DOC1.*UNT\+6\+M1'$/)
    expect(io.splits[0].p_unh_message).not.toContain('DOC2')
    expect(io.splits[1].p_unh_message).not.toContain('DOC1')
    // Each part is processed on its own child under its own company; no part carries the other's content.
    const parsed = mocks.parse.mock.calls.map(call => (call as unknown as [{ inboundEmailMessageId: string; companyId: string; parsed: { rawPayload: string } }])[0])
    expect(parsed.map(entry => [entry.inboundEmailMessageId, entry.companyId])).toEqual([['child-a1', A], ['child-b1', B]])
    expect(parsed[0].parsed.rawPayload).not.toContain('DOC2')
    expect(parsed[1].parsed.rawPayload).not.toContain('DOC1')
    // The child owns no interchange: the CONTRL plan stays with the parent.
    expect((mocks.parse.mock.calls[0] as unknown as [{ interchangeService: Record<string, unknown> }])[0].interchangeService)
      .toMatchObject({ splitParentId: 'mail1', ombudContrl: { status: 'held', sent: false } })
    // The parent is never attributed and its status rows carry no company and no message content.
    expect(io.mails.get('mail1')!.company_id).toBeNull()
    expect(io.attributed.filter(([mail]) => mail === 'mail1')).toEqual([])
    for (const call of mocks.status.mock.calls.filter(call => call[0].inboundEmailMessageId === 'mail1')) expect(call[0].companyId ?? null).toBeNull()
    const last = mocks.status.mock.calls.filter(call => call[0].inboundEmailMessageId === 'mail1').at(-1)![0]
    expect(last).toMatchObject({ companyId: null, matchStatus: 'interchange_split_per_unh' })
    // NY.54: utan ett tekniskt original (här saknas aktören) hålls filens CONTRL med ett ärende på filen.
    expect(mocks.heldCase).toHaveBeenCalledWith(expect.objectContaining({ mailId: 'mail1', cause: 'interchange_file_contrl_held' }))
    expect(last.matchPayload.originalsPerUnh).toEqual([
      expect.objectContaining({ index: 0, transactionReference: 'M1', companyId: A, childInboundEmailMessageId: 'child-a1' }),
      expect.objectContaining({ index: 1, transactionReference: 'M2', companyId: B, childInboundEmailMessageId: 'child-b1' }),
    ])
    expect(JSON.stringify(last.matchPayload)).not.toMatch(/DOC1|DOC2|UNH\+/)
  })

  it('utan alla barnrader behandlas inget och föräldern hålls otillskriven', async () => {
    setRaw(`${UNA}${UNB}'${prodat('M1', 'Z04', 'DOC1', '7300000000001')}${prodat('M2', 'Z06', 'DOC2', '7300000000002')}UNZ+2+ICREF1'`)
    io.rpcError = 'ediel_split_unh_not_in_parent'
    expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toMatchObject({ status: 'manual_review', companyId: null })
    expect(mocks.parse).not.toHaveBeenCalled()
    expect(mocks.link).not.toHaveBeenCalled()
    expect(mocks.status.mock.lastCall?.[0]).toMatchObject({ inboundEmailMessageId: 'mail1', companyId: null, matchStatus: 'interchange_split_mixed_tenants' })
    expect(io.attributed).toEqual([])
  })

  it('blandade typer till samma bolag delas upp per UNH och behandlas var för sig under bolaget', async () => {
    setRaw(`${UNA}${UNB}'${prodat('M1', 'Z04', 'DOC1', '7300000000001')}${prodat('M2', 'Z06', 'DOC2', '7300000000001')}UNZ+2+ICREF1'`)
    await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })
    // En gång per UNH i filen och en gång på varje barnrad.
    expect(mocks.tenant).toHaveBeenCalledTimes(4)
    expect(mocks.parse).toHaveBeenCalledTimes(2)
    const parsed = mocks.parse.mock.calls.map(call => (call as unknown as [{ companyId: string; parsed: { rawPayload: string; messageCode: string } }])[0])
    expect(parsed.map(entry => [entry.companyId, entry.parsed.messageCode])).toEqual([[A, 'Z04'], [A, 'Z06']])
    expect(parsed[0].parsed.rawPayload).not.toContain('DOC2')
    expect(parsed[1].parsed.rawPayload).not.toContain('DOC1')
    // R44.5.6 (NY.54): databasen tar emot ett original per brevrad. Varje UNH får därför en egen barnrad även när bolaget är detsamma.
    expect(io.splits.map(args => [args.p_parent_id, args.p_company_id])).toEqual([['mail1', A], ['mail1', A]])
    expect(mocks.parse.mock.calls.map(call => (call as unknown as [{ inboundEmailMessageId: string }])[0].inboundEmailMessageId)).toEqual(['child-a1', 'child-a1-2'])
    expect(io.mails.get('mail1')!.company_id).toBeNull()
  })
})

describe('planInterchangeTenantSplit', () => {
  it('ett bolag för alla UNH är en enda tillskrivning; olika bolag eller ett olöst UNH är blandat', () => {
    expect(planInterchangeTenantSplit([{ status: 'resolved', companyId: A }, { status: 'resolved', companyId: A }])).toEqual({ kind: 'single', companyId: A })
    expect(planInterchangeTenantSplit([{ status: 'resolved', companyId: A }, { status: 'resolved', companyId: B }])).toEqual({ kind: 'mixed', companyIds: [A, B] })
    expect(planInterchangeTenantSplit([{ status: 'resolved', companyId: A }, { status: 'unresolved', companyId: null }])).toEqual({ kind: 'mixed', companyIds: [A] })
    expect(planInterchangeTenantSplit([{ status: 'unresolved', companyId: null }, { status: 'ambiguous', companyId: null }])).toEqual({ kind: 'single', companyId: null })
  })
})
