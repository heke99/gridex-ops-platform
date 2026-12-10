// ediel-defect: V2-BLANDADE
// Ett interchange med UNH till olika bolag eller av blandade typer delas upp per UNH (steg 8).
// Brevraden är det fysiska interchanget och binder ett bolag; den får aldrig tillskrivas ett bolag
// när en annan UNH i den tillhör ett annat bolag. Varje bolag ser bara sin egen del.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ raw: '', mailCompany: null as string | null, attributed: [] as string[], inserts: [] as Array<{ table: string; row: Record<string, unknown> }> }))
const mocks = vi.hoisted(() => ({ tenant: vi.fn(), status: vi.fn(), parse: vi.fn(async () => 'parse1'), task: vi.fn(), link: vi.fn(async () => 'msg1'),
  unresolved: vi.fn(), safe: vi.fn() }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const result = () => table === 'inbound_email_messages'
      ? { data: { id: 'mail1', company_id: io.mailCompany, environment: 'test', mailbox_id: 'mb-shared', raw_email: null,
        body_text: 'Ediel', raw_edifact_payload: io.raw, has_attachments: false,
        ediel_mailboxes: { id: 'mb-shared', company_id: null, environment: 'test', metadata: { scope: 'platform_shared' } } }, error: null }
      : table === 'inbound_email_attachments' ? { data: [], error: null } : { data: null, error: null }
    const query: Record<string, unknown> = {}
    let inserting = false
    for (const method of ['select', 'eq', 'in', 'order', 'limit', 'not', 'or', 'is']) query[method] = () => query
    // The tenant attribution (UPDATE … WHERE company_id IS NULL) is the only company write the mock keeps.
    query.update = (row: Record<string, unknown>) => {
      if (table === 'inbound_email_messages' && typeof row.company_id === 'string' && io.mailCompany === null) { io.mailCompany = row.company_id; io.attributed.push(row.company_id) }
      return query
    }
    query.insert = (row: Record<string, unknown>) => { inserting = true; io.inserts.push({ table, row }); return query }
    query.maybeSingle = async () => result()
    query.single = async () => result()
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(inserting ? { data: null, error: null } : result()).then(resolve)
    return query
  },
  rpc: async () => ({ data: null, error: null }),
} }))
vi.mock('@/lib/inbound-mail/inboundStatusUpdater', () => ({
  updateInboundEmailProcessingStatus: mocks.status, createParseResult: mocks.parse,
  createInboundEdielMessage: mocks.link, createUnresolvedInboundEdielMessage: mocks.unresolved, applySafeInboundStatusUpdate: mocks.safe,
}))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: mocks.task }))
vi.mock('@/lib/inbound-mail/inboundTenantResolver', () => ({ resolveTenantForInboundEdiel: mocks.tenant }))

import { processInboundEmailMessage, planInterchangeTenantSplit } from '@/lib/inbound-mail/edielInboundProcessor'

const A = '00000000-0000-4000-8000-0000000000a1'
const B = '00000000-0000-4000-8000-0000000000b1'
const UNA = "UNA:+.? '"
const UNB = 'UNB+UNOC:3+7350000000001:14+21660:14+261210:1000+ICREF1++23-DDQ-PRODAT'
const prodat = (ref: string, code: string, doc: string, receiver: string) =>
  `UNH+${ref}+PRODAT:D:96B:UN:E2SE6A'BGM+${code}+${doc}+9'DTM+137:202612101000:203'NAD+FR+7350000000001::9'NAD+DO+${receiver}::9'UNT+6+${ref}'`
const resolved = (companyId: string) => ({ status: 'resolved', companyId, reasons: [], candidates: [companyId], evidence: [], shared: null })

beforeEach(() => {
  vi.clearAllMocks()
  io.inserts = []
  io.mailCompany = null
  io.attributed = []
  mocks.tenant.mockImplementation(async (input: { parsed: { rawPayload: string } }) =>
    resolved(input.parsed.rawPayload.includes('NAD+DO+7300000000002') ? B : A))
})

describe('V2-BLANDADE: UNH till olika bolag i samma interchange', () => {
  it('brevraden tillskrivs inget bolag och inget bolag får en tolkningsrad med en annan UNH:s innehåll', async () => {
    io.raw = `${UNA}${UNB}'${prodat('M1', 'Z04', 'DOC1', '7300000000001')}${prodat('M2', 'Z06', 'DOC2', '7300000000002')}UNZ+2+ICREF1'`
    const outcome = await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })
    expect(outcome).toMatchObject({ status: 'manual_review', companyId: null })
    // Each UNH was resolved on its own bytes; no UNH carries another's content.
    expect(mocks.tenant).toHaveBeenCalledTimes(2)
    for (const call of mocks.tenant.mock.calls) expect((call[0].parsed.rawPayload.match(/UNH\+/g) ?? [])).toHaveLength(1)
    // No tenant row is written for the mixed interchange: no parse row, original, task or tenant attribution.
    expect(mocks.parse).not.toHaveBeenCalled()
    expect(mocks.link).not.toHaveBeenCalled()
    expect(mocks.task).not.toHaveBeenCalled()
    for (const call of mocks.status.mock.calls) expect(call[0].companyId ?? null).toBeNull()
    const last = mocks.status.mock.lastCall?.[0]
    expect(last).toMatchObject({ inboundEmailMessageId: 'mail1', companyId: null, status: 'manual_review', matchStatus: 'interchange_split_mixed_tenants' })
    // The hold names each UNH with its own company and hash; it carries no message content.
    expect(last.matchPayload.originalsPerUnh).toEqual([
      expect.objectContaining({ index: 0, transactionReference: 'M1', messageCode: 'Z04', companyId: A, rawSha256: expect.stringMatching(/^[0-9a-f]{64}$/) }),
      expect.objectContaining({ index: 1, transactionReference: 'M2', messageCode: 'Z06', companyId: B, rawSha256: expect.stringMatching(/^[0-9a-f]{64}$/) }),
    ])
    expect(JSON.stringify(last.matchPayload)).not.toMatch(/DOC1|DOC2|UNH\+/)
    expect(io.inserts.filter(entry => entry.row.company_id)).toEqual([])
    expect(io.attributed).toEqual([])
  })

  it('blandade typer till samma bolag delas upp per UNH och behandlas var för sig under bolaget', async () => {
    io.raw = `${UNA}${UNB}'${prodat('M1', 'Z04', 'DOC1', '7300000000001')}${prodat('M2', 'Z06', 'DOC2', '7300000000001')}UNZ+2+ICREF1'`
    await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })
    expect(mocks.tenant).toHaveBeenCalledTimes(2)
    expect(mocks.parse).toHaveBeenCalledTimes(2)
    const parsed = mocks.parse.mock.calls.map(call => (call as unknown as [{ companyId: string; parsed: { rawPayload: string; messageCode: string } }])[0])
    expect(parsed.map(entry => [entry.companyId, entry.parsed.messageCode])).toEqual([[A, 'Z04'], [A, 'Z06']])
    expect(parsed[0].parsed.rawPayload).not.toContain('DOC2')
    expect(parsed[1].parsed.rawPayload).not.toContain('DOC1')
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
