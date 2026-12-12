// ediel-defect: E-FEL-MOTTAGARE-208
// Ägarbeslut: när NAD+DO är ett juridiskt id som inget bolag bakom ombudet har, svarar ombudet
// (originalets UNB-mottagare, t.ex. 21660) med negativt APERAK 42/208 med vänd UNB (P-35; P 27.A r1
// s. 90). Meddelandet ligger kvar i teknisk förvaring utan affärseffekt. Regeln
// PRODAT-MOTT-208-FEL-MOTTAGARE startar i läget logg: svaret planeras och sparas, men skickas inte.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { periodAt } from '@/lib/ediel/rules/registry'

const io = vi.hoisted(() => ({ raw: '' }))
const mocks = vi.hoisted(() => ({ tenant: vi.fn(), status: vi.fn(), parse: vi.fn(async () => 'parse1'), task: vi.fn(), link: vi.fn(), unresolved: vi.fn(), safe: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const result = () => table === 'inbound_email_messages'
      ? { data: { id: 'mail1', company_id: null, environment: 'test', mailbox_id: 'mb-shared', received_at: '2026-12-10T09:00:00.000Z', raw_email: null, body_text: 'Ediel', raw_edifact_payload: io.raw,
        has_attachments: false, ediel_mailboxes: { id: 'mb-shared', company_id: null, environment: 'test', metadata: { scope: 'platform_shared' } } }, error: null }
      : table === 'inbound_email_attachments' ? { data: [], error: null } : { data: null, error: null }
    const query: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'in', 'order', 'limit', 'not', 'or', 'is', 'update', 'insert']) query[method] = () => query
    query.maybeSingle = async () => result()
    query.single = async () => result()
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve)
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

import { planFelMottagareAperak } from '@/lib/ediel/ack/ombudFelMottagare'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'

const AT = '2026-12-10T09:00:00.000Z'
const WRONG = '7300000000099'
const z04 = (receiver = WRONG) => ["UNA:+.? '", "UNB+UNOC:3+7350000000001:14+21660:ZZ:SUB1+261210:1000+ICREF1++23-DDQ-PRODAT'",
  "UNH+M1+PRODAT:D:96B:UN:E2SE6A'", "BGM+Z04+DOC1+9'", "DTM+137:202612101000:203'", "NAD+FR+7350000000001::9+++++++SE'", `NAD+DO+${receiver}::9+++++++SE'`,
  "LIN+1++735999000000000001:::9'", "RFF+LI:OBJ1'", "LIN+2++735999000000000002:::9'", "RFF+LI:OBJ2'", "UNT+10+M1'", "UNZ+1+ICREF1'"].join('')

function wire(raw: string) {
  const parsed = tokenizeEdifact(raw)
  return { parsed, seg: (tag: string) => parsed.segments.filter(segment => segment.tag === tag) }
}

describe('E-FEL-MOTTAGARE-208: fel juridisk mottagare ger planerat APERAK 42/208 från ombudet', () => {
  it('UNB vänds, FR/DO speglar originalet och varje anläggning får ERC 42 med A904 208', () => {
    const plan = planFelMottagareAperak({ rawPayload: z04(), tenantStatus: 'unassigned', legalReceiverUnknown: true, receivedAt: AT, interchangeReference: 'GXREF1', createdAt: new Date(AT) })
    expect(plan).toMatchObject({ status: 'planned', ruleId: 'PRODAT-MOTT-208-FEL-MOTTAGARE', mode: 'logg', sent: false, authorizesBusinessEffect: false,
      legalReceiver: WRONG, sender: { id: '21660', qualifier: 'ZZ', subAddress: 'SUB1' }, receiver: { id: '7350000000001', qualifier: '14', subAddress: null } })
    if (plan.status !== 'planned') throw new Error('planned')
    const { parsed, seg } = wire(plan.rawPayload)
    const unb = seg('UNB')[0]
    expect(segmentComposite(unb, 2, parsed.una)).toEqual(['21660', 'ZZ', 'SUB1'])
    expect(segmentComposite(unb, 3, parsed.una)[0]).toBe('7350000000001')
    expect(segmentComposite(seg('UNH')[0], 2, parsed.una).slice(0, 4)).toEqual(['APERAK', 'D', '96A', 'UN'])
    expect(segmentComposite(seg('BGM')[0], 3, parsed.una)[0]).toBe('27')
    expect(seg('RFF').filter(s => segmentComposite(s, 1, parsed.una)[0] === 'ACW').map(s => segmentComposite(s, 1, parsed.una)[1])).toEqual(['DOC1'])
    expect(seg('NAD').map(s => [segmentComposite(s, 1, parsed.una)[0], segmentComposite(s, 2, parsed.una)[0]])).toEqual([['FR', WRONG], ['DO', '7350000000001']])
    expect(seg('ERC').map(s => segmentComposite(s, 1, parsed.una)[0])).toEqual(['42', '42'])
    expect(seg('FTX').map(s => segmentComposite(s, 3, parsed.una)[0])).toEqual(['208', '208'])
    expect(seg('RFF').filter(s => segmentComposite(s, 1, parsed.una)[0] === 'LI').map(s => segmentComposite(s, 1, parsed.una)[1])).toEqual(['OBJ1', 'OBJ2'])
    expect(plan.rawPayloadSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(periodAt('PRODAT-MOTT-208-FEL-MOTTAGARE', AT).lage).toBe('logg')
  })

  it('bara en entydig, korrekt formaterad mottagare som inget bolag har ger svaret', () => {
    const plan = (raw: string, tenantStatus: string, legalReceiverUnknown = true) =>
      planFelMottagareAperak({ rawPayload: raw, tenantStatus, legalReceiverUnknown, receivedAt: AT, interchangeReference: 'GXREF1' }).status
    expect(plan(z04(), 'resolved')).toBe('not_applicable')
    // Ett bolag har id:t men transport, roll eller kontext är inte verifierade: hålls som förut, inget 42/208.
    expect(plan(z04(), 'unassigned', false)).toBe('not_applicable')
    expect(plan(z04(), 'ambiguous', false)).toBe('not_applicable')
    expect(plan(z04('X'), 'unassigned')).toBe('held')
    expect(plan(z04().replace(`NAD+DO+${WRONG}::9+++++++SE'`, ''), 'unassigned')).toBe('held')
  })
})

describe('mottagningen sparar planen i teknisk förvaring utan affärseffekt', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.tenant.mockResolvedValue({ status: 'unassigned', companyId: null, reasons: ['Inget bolag har NAD+DO'], candidates: [], evidence: [],
      shared: { status: 'unresolved', companyId: null, legalReceiverUnknown: true } })
  })

  it('tolkningsraden får den planerade kvittensen; inget bolag, inget original med affärseffekt', async () => {
    io.raw = z04()
    expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toMatchObject({ status: 'manual_review', companyId: null })
    expect(mocks.parse).toHaveBeenCalledOnce()
    const parseInput = (mocks.parse.mock.calls[0] as unknown as [{ companyId: string | null; interchangeService: Record<string, unknown> }])[0]
    expect(parseInput.companyId).toBeNull()
    expect(parseInput.interchangeService.felMottagareAperak).toMatchObject({ status: 'planned', mode: 'logg', sent: false, authorizesBusinessEffect: false,
      dispatch: 'ombud_technical_endpoint', legalReceiver: WRONG })
    expect(mocks.link).not.toHaveBeenCalled()
    expect(mocks.safe).not.toHaveBeenCalled()
    expect(mocks.unresolved).toHaveBeenCalledOnce()
  })
})

describe('E-FEL-MOTTAGARE-208 för UTILTS: NAD+MR, BGM 313 på meddelandenivå', () => {
  const e66 = (receiver = '21661') => ["UNA:+.? '", "UNB+UNOC:3+91100:ZZ+21660:ZZ+261210:1000+UREF1++23-DDQ-E66-S++1'", "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
    "BGM+E66::260+UDOC1+9+AB'", "DTM+137:202612101000:203'", "DTM+735:?+0100:406'", "MKS+23+E02::260'", "NAD+MS+91100:SVK:260'", `NAD+MR+${receiver}:SVK:260'`, "NAD+DDQ'",
    "IDE+24+T1'", "LOC+172+735999260731000007::9'", "UNT+12+1'", "UNZ+1+UREF1'"].join('')

  it('ombudet svarar med vänd UNB, NAD+MS/MR speglade och ett meddelandenivåfel 42/208 utan ACW', () => {
    const plan = planFelMottagareAperak({ rawPayload: e66(), tenantStatus: 'unassigned', legalReceiverUnknown: true, receivedAt: AT, interchangeReference: 'GXREF2', createdAt: new Date(AT) })
    expect(plan).toMatchObject({ status: 'planned', ruleId: 'UTILTS-MOTT-208-FEL-MOTTAGARE', mode: 'logg', sent: false, authorizesBusinessEffect: false,
      legalReceiver: '21661', sender: { id: '21660', qualifier: 'ZZ' }, receiver: { id: '91100', qualifier: 'ZZ' } })
    if (plan.status !== 'planned') throw new Error('planned')
    const { parsed, seg } = wire(plan.rawPayload)
    expect(segmentComposite(seg('UNB')[0], 2, parsed.una)[0]).toBe('21660')
    expect(segmentComposite(seg('UNB')[0], 3, parsed.una)[0]).toBe('91100')
    expect(segmentComposite(seg('UNH')[0], 2, parsed.una).slice(0, 4)).toEqual(['APERAK', 'D', '04A', 'UN'])
    expect(segmentComposite(seg('BGM')[0], 1, parsed.una)[0]).toBe('313')
    expect(seg('DOC').map(s => segmentComposite(s, 2, parsed.una)[0])).toEqual(['UDOC1'])
    expect(seg('NAD').filter(s => segmentComposite(s, 2, parsed.una)[0]).map(s => [segmentComposite(s, 1, parsed.una)[0], segmentComposite(s, 2, parsed.una)[0]]))
      .toEqual([['MS', '21661'], ['MR', '91100']])
    expect(seg('ERC').map(s => segmentComposite(s, 1, parsed.una)[0])).toEqual(['42'])
    expect(seg('FTX').map(s => [segmentComposite(s, 3, parsed.una)[0], segmentComposite(s, 4, parsed.una)[0]])).toEqual([['208', 'INCORRECT DATA 21661']])
    expect(seg('RFF').map(s => segmentComposite(s, 1, parsed.una)[0])).toEqual(['DM'])
    expect(periodAt('UTILTS-MOTT-208-FEL-MOTTAGARE', AT).lage).toBe('logg')
  })

  it('U A509: originalets underroll (NAD+DDQ) speglas efter NAD+MR, ogiltig roll utelämnas', () => {
    const roles = (raw: string) => {
      const plan = planFelMottagareAperak({ rawPayload: raw, tenantStatus: 'unassigned', legalReceiverUnknown: true, receivedAt: AT, interchangeReference: 'GXREF3', createdAt: new Date(AT) })
      if (plan.status !== 'planned') throw new Error('planned')
      const { parsed, seg } = wire(plan.rawPayload)
      return seg('NAD').map(s => segmentComposite(s, 1, parsed.una)[0])
    }
    expect(roles(e66())).toEqual(['MS', 'MR', 'DDQ'])
    expect(roles(e66().replace("NAD+DDQ'", "NAD+XXX'"))).toEqual(['MS', 'MR'])
    expect(roles(e66().replace("NAD+DDQ'", ''))).toEqual(['MS', 'MR'])
  })

  it('en UTILTS som ett bolag har, eller utan entydig NAD+MR, får inget svar', () => {
    const status = (raw: string, unknown: boolean) => planFelMottagareAperak({ rawPayload: raw, tenantStatus: 'unassigned', legalReceiverUnknown: unknown, receivedAt: AT, interchangeReference: 'X' }).status
    expect(status(e66(), false)).toBe('not_applicable')
    expect(status(e66().replace("NAD+MR+21661:SVK:260'", ''), true)).toBe('held')
  })
})
