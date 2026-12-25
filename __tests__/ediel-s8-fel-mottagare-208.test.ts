import { requiresUtiltsPackagingReview } from '@/lib/ediel/operations/scenarios166'
// ediel-defect: E-FEL-MOTTAGARE-208
// r4456: SV.11, B.Q22
// SV.11 ger koden: PRODAT till fel mottagare ska besvaras med 42/208. Det ersätter den tidigare
// väntan på kodprövning. Hela svaret provas i r4456-fel-mottagare-svar. UTILTS har en egen regel.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { periodAt } from '@/lib/ediel/rules/registry'

const io = vi.hoisted(() => ({ raw: '', extra: {} as Record<string,unknown>, write:vi.fn(), guard:vi.fn(), stale:false }))
const mocks = vi.hoisted(() => ({ tenant: vi.fn(), status: vi.fn(), parse: vi.fn(async () => 'parse1'), task: vi.fn(), link: vi.fn(), unresolved: vi.fn(), safe: vi.fn() }))
// Ärendet om filen har egna prov med riktig databas (r4456-file-contrl-every-family).
vi.mock('@/lib/inbound-mail/unreadableMailCase', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/inbound-mail/unreadableMailCase')>(), recordRejectedInterchangeCase: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const result = () => table === 'inbound_email_messages'
      ? { data: { id: 'mail1', company_id: null, environment: 'test', mailbox_id: 'mb-shared', received_at: '2026-12-10T09:00:00.000Z', raw_email: null, body_text: 'Ediel', raw_edifact_payload: io.raw,
        has_attachments: false, ediel_mailboxes: { id: 'mb-shared', company_id: null, environment: 'test', metadata: { scope: 'platform_shared' } }, updated_at:AT, ...io.extra }, error: null }
      : table === 'inbound_email_attachments' ? { data: [], error: null } : { data: null, error: null }
    const query: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'in', 'order', 'limit', 'not', 'or', 'is', 'update', 'insert']) query[method] = () => query
    let updating = false
    query.update = (patch:unknown) => { updating = true; io.write(patch); return query }
    for (const method of ['eq','is']) query[method] = (...args:unknown[]) => { if (updating) io.guard(method,...args); return query }
    // The ombud reference lookup reads a collection, not the physical mail row.
    if (table === 'inbound_email_messages') query.limit = async () => ({ data: [{ id: 'mail1' }], error: null })
    query.maybeSingle = async () => io.stale && io.write.mock.calls.length ? {data:null,error:null} : result()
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

/** Koden kommer ur regeln, inte ur koden. */
const REQUIRED = { status: 'response_required', requiredResponse: 'negative_aperak', ruleId: 'PRODAT-MOTT-208-FEL-MOTTAGARE', editionHash: expect.any(String),
  ercCode: '42', fieldCode: '208', text: `Felaktigt Mottagare (Ediel-ID) ${WRONG}`, sent: false, authorizesBusinessEffect: false }

function wire(raw: string) {
  const parsed = tokenizeEdifact(raw)
  return { parsed, seg: (tag: string) => parsed.segments.filter(segment => segment.tag === tag) }
}

describe('B.Q22 – fel juridisk mottagare i PRODAT', () => {
  it.each(['E2SE6A', 'E2SE7A'])('kräver negativt APERAK med regelns kod, fältet och mottagarens id, utan egna svarsbytes %s', profile => {
    const plan = planFelMottagareAperak({ rawPayload: z04().replace('E2SE6A', profile), tenantStatus: 'unassigned',
      legalReceiverUnknown: true, receivedAt: AT, interchangeReference: 'GXREF1' })
    expect(plan).toEqual(REQUIRED)
  })

  it('bara en entydig, korrekt formaterad mottagare som inget bolag har kräver svar', () => {
    const plan = (raw: string, tenantStatus: string, legalReceiverUnknown = true) =>
      planFelMottagareAperak({ rawPayload: raw, tenantStatus, legalReceiverUnknown, receivedAt: AT, interchangeReference: 'GXREF1' }).status
    expect(plan(z04(), 'resolved')).toBe('not_applicable')
    // Ett bolag har id:t men transport, roll eller kontext är inte verifierade: hålls som förut, inget 42/208.
    expect(plan(z04(), 'unassigned', false)).toBe('not_applicable')
    expect(plan(z04(), 'ambiguous', false)).toBe('not_applicable')
    expect(planFelMottagareAperak({ rawPayload: z04(), tenantStatus: 'ambiguous', legalReceiverUnknown: true,
      receivedAt: AT, interchangeReference: 'GXREF1' })).toEqual({ status: 'held', reason: 'tenant_ambiguous' })
    expect(plan(z04('X'), 'unassigned')).toBe('held')
    expect(plan(z04().replace(`NAD+DO+${WRONG}::9+++++++SE'`, ''), 'unassigned')).toBe('held')
  })
})

describe('mottagningen sparar prövningsbehovet i teknisk förvaring utan affärseffekt', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.tenant.mockResolvedValue({ status: 'unassigned', companyId: null, reasons: ['Inget bolag har NAD+DO'], candidates: [], evidence: [],
      shared: { status: 'unresolved', companyId: null, legalReceiverUnknown: true } })
  })

  it('behåller manuell granskning och SV.11 vid obekräftad incidentregistrering', async () => {
    io.raw = z04()
    mocks.unresolved.mockResolvedValueOnce(null)
    expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1', actorUserId: 'actor1' }))
      .toMatchObject({ status: 'manual_review', companyId: null })
    expect(mocks.status).toHaveBeenCalledWith(expect.objectContaining({ companyId: null,
      status: 'manual_review', errorMessage: expect.stringMatching(/SV\.11.*Underrätta avsändaren.*vidare.*incidentregistrering/) }))
    expect(mocks.link).not.toHaveBeenCalled()
    expect(mocks.safe).not.toHaveBeenCalled()
  })

  it('SV.11 noteras direkt utan svarsbytes; inget bolag, inget original med affärseffekt', async () => {
    io.raw = z04()
    expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toMatchObject({ status: 'manual_review', companyId: null })
    expect(mocks.parse).toHaveBeenCalledOnce()
    const parseInput = (mocks.parse.mock.calls[0] as unknown as [{ companyId: string | null; interchangeService: Record<string, unknown> }])[0]
    expect(parseInput.companyId).toBeNull()
    expect(parseInput.interchangeService.felMottagareAperak).toEqual(REQUIRED)
    expect(mocks.status).toHaveBeenCalledWith(expect.objectContaining({ companyId: null,
      status: 'manual_review', errorMessage: expect.stringMatching(/SV\.11.*Underrätta avsändaren.*vidare/) }))
    expect(mocks.unresolved).toHaveBeenCalledWith(expect.objectContaining({ companyId: null,
      reasons: expect.arrayContaining([expect.stringMatching(/SV\.11.*Underrätta avsändaren.*vidare/)]) }))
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

const multiUtilts = "UNA:+.? 'UNB+UNOC:3+7350000000001:14+21660:ZZ:SUB1+261210:1000+ICREF1++23-DDQ-UTILTS'" +
    [1,2].map(n => `UNH+M${n}+UTILTS:D:02B:UN:E5SE5A'BGM+E66+DOC${n}+9'DTM+137:202612101000:203'IDE+24+TX${n}'SEQ+Z01+1'QTY+136:1:KWH'UNT+7+M${n}'`).join('') + "UNZ+2+ICREF1'"
it('PROV.A14 keeps one technical plan and holds a multi-UTILTS exchange before attribution', async () => {
  vi.clearAllMocks()
  io.raw = multiUtilts
  expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toMatchObject({ status: 'manual_review', companyId: null })
  expect(mocks.tenant).not.toHaveBeenCalled()
  expect(mocks.link).not.toHaveBeenCalled()
  expect(io.guard).toHaveBeenCalledWith('eq','id','mail1')
  expect(io.guard).toHaveBeenCalledWith('is','company_id',null)
  expect(io.guard).toHaveBeenCalledWith('eq','updated_at',AT)
  expect(io.write).toHaveBeenCalledOnce()
  expect(io.write.mock.calls[0][0]).not.toHaveProperty('company_id')
  expect(io.write).toHaveBeenCalledWith(expect.objectContaining({
    match_status: 'utilts_packaging_review',
    match_payload: expect.objectContaining({authorizesBusinessEffect:false,interchangeService:expect.objectContaining({
      ombudContrl:expect.objectContaining({status:'planned',sent:false})
    })})
  }))
})

it.each(['bound','test','race'])('PROV.A14 protects existing attribution and origin during %s', async mode => {
  vi.clearAllMocks()
  io.raw = multiUtilts
  io.stale = mode === 'race'
  io.extra = mode === 'bound' ? {company_id:'bound'} : mode === 'test' ? {
    company_id:'bound', mailbox_id:null, body_text:null, processing_status:'received',match_status:'test_center_raw_import',
    match_payload:{source:'test_center_raw_edifact_import_v1',test_center_customer_id:'customer',
      external_side_effects_allowed:false,sha256:createHash('sha256').update(io.raw).digest('hex')}
  } : {}
  try {
    const run = processInboundEmailMessage({inboundEmailMessageId:'mail1',
      testCenterTenantBinding:mode==='test'?{companyId:'bound',customerId:'customer'}:null})
    if (mode === 'bound') expect(await run).toMatchObject({status:'manual_review',companyId:null})
    else await expect(run).rejects.toThrow(mode === 'race' ? 'inbound_packaging_source_changed' : 'Test Center-underlaget väntar')
    expect(mocks.status).not.toHaveBeenCalled()
    expect(mocks.tenant).not.toHaveBeenCalled()
    if (mode !== 'race') expect(io.write).not.toHaveBeenCalled()
  } finally { io.stale=false; io.extra={} }
})

describe('B.Q3 packaging before routing', () => {
  const prodat = (n: number) => multiUtilts.replace('UNH+M' + n + '+UTILTS', 'UNH+M' + n + '+PRODAT')
  it.each([1, 2])('holds a mixed exchange when message %i is PRODAT', n => {
    expect(requiresUtiltsPackagingReview(prodat(n))).toBe(true)
  })
  it('leaves PRODAT batching to the normal splitter', () => {
    expect(requiresUtiltsPackagingReview(prodat(1).replace('UNH+M2+UTILTS', 'UNH+M2+PRODAT'))).toBe(false)
  })
  it('does not hold a single UTILTS for packaging', () => {
    const single = multiUtilts.replace(/UNH\+M2.*?UNT\+7\+M2'/, '').replace('UNZ+2', 'UNZ+1')
    expect(requiresUtiltsPackagingReview(single)).toBe(false)
  })
})
it.each([[multiUtilts,'1'],[multiUtilts.replace('UNZ+2','UNZ+1'),'4'],[multiUtilts.replace('UNT+7+M2','UNT+8+M2'),'4']])('A14 validates complete interchange %s',async (payload,code)=>{
  vi.clearAllMocks()
  io.raw=payload
  expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toMatchObject({status:'manual_review',companyId:null})
  expect(io.write).toHaveBeenCalledOnce()
  const plan=io.write.mock.calls[0][0].match_payload.interchangeService.ombudContrl
  expect(plan.sent).toBe(false)
  const segments=plan.rawPayload.split("'") as string[]
  expect(segments.filter(s=>s.startsWith('UCI+'))).toEqual(['UCI+ICREF1+7350000000001:14+21660:ZZ:SUB1+'+code])
  expect(segments.filter(s=>s.startsWith('UNH+'))).toHaveLength(1)
  expect(segments.filter(s=>s.startsWith('UNZ+1+'))).toHaveLength(1)
  expect(mocks.tenant).not.toHaveBeenCalled()
  expect(mocks.link).not.toHaveBeenCalled()
})

it('PROV.A14 preserves the first technical plan on a later pass of the same original', async () => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  try {
    io.raw = multiUtilts
    vi.setSystemTime(new Date('2026-12-10T09:00:10Z'))
    await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })
    const first = JSON.parse(JSON.stringify(io.write.mock.calls[0][0]))
    expect(first.match_payload.interchangeService.ombudContrl).toMatchObject({ status: 'planned', sent: false })
    io.extra = first
    vi.setSystemTime(new Date('2026-12-10T09:07:10Z'))
    expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toMatchObject({ status: 'manual_review', companyId: null })
    expect(io.write).toHaveBeenCalledOnce()
    expect(io.write.mock.calls.at(-1)?.[0].match_payload.interchangeService.ombudContrl)
      .toEqual(first.match_payload.interchangeService.ombudContrl)
    expect(mocks.tenant).not.toHaveBeenCalled()
  } finally {
    io.extra = {}
    vi.useRealTimers()
  }
})

it.each(['source', 'sent', 'bytes', 'scope', 'single', 'mailbox', 'timestamp', 'old', 'missing', 'environment', 'imap', 'multiple'])('PROV.A14 refuses to replace a retained plan after %s changes', async change => {
  vi.clearAllMocks()
  io.raw = multiUtilts
  try {
    await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })
    const first = JSON.parse(JSON.stringify(io.write.mock.calls[0][0]))
    const plan = first.match_payload.interchangeService.ombudContrl
    if (change === 'source') io.raw = multiUtilts.replace('DOC2', 'DOC3')
    if (change === 'single') {
      io.raw = multiUtilts.replace(/UNH\+M2.*?UNT\+7\+M2'/, '').replace('UNZ+2', 'UNZ+1')
      expect(io.raw.match(/UNH\+/g)).toHaveLength(1)
    }
    if (change === 'mailbox') {
      first.mailbox_id = 'another'
      first.ediel_mailboxes = { id: 'another', company_id: null, environment: 'test', metadata: { scope: 'platform_shared' } }
    }
    if (change === 'sent') plan.sent = true
    if (change === 'bytes') plan.rawPayload += ' '
    if (change === 'scope') {
      first.environment = 'production'
      first.ediel_mailboxes = { id: 'mb-shared', company_id: null, environment: 'production', metadata: { scope: 'platform_shared' } }
    }
    if (change === 'timestamp') plan.plannedAt = 'invalid'
    if (change === 'old') delete plan.plannedAt
    if (change === 'missing') { first.raw_edifact_payload = null; first.body_text = null }
    if (change === 'environment') first.environment = 'invalid'
    if (change === 'imap') first.imap_uid = 10
    if (change === 'multiple') first.raw_email = ['Content-Type: multipart/mixed; boundary="m"', '',
      ...[1, 2].flatMap(() => ['--m', 'Content-Type: application/edifact', '', multiUtilts]), '--m--', ''].join('\r\n')
    io.extra = first
    expect(await processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })).toEqual({
      status: 'manual_review', companyId: null, parseResultId: null,
    })
    expect(mocks.status).not.toHaveBeenCalled()
    expect(mocks.task).not.toHaveBeenCalled()
    expect(mocks.parse).not.toHaveBeenCalled()
    expect(mocks.link).not.toHaveBeenCalled()
    expect(io.write).toHaveBeenCalledOnce()
    expect(mocks.tenant).not.toHaveBeenCalled()
  } finally {
    io.extra = {}
  }
})
