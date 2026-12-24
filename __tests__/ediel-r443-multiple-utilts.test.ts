// PROV.A14. Actual inbound processor with finite mailbox storage ports. No SMTP or outbox emulation.
import {createHash} from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'

const io = vi.hoisted(() => ({
  rpc: vi.fn().mockResolvedValue({ data: null, error: null }), from: vi.fn(), tenant: vi.fn(), parse: vi.fn(), link: vi.fn(), unresolved: vi.fn(),
  safe: vi.fn(), status: vi.fn(), task: vi.fn(),
}))
// Ärendet om filen har egna prov med riktig databas (r4456-file-contrl-every-family).
vi.mock('@/lib/inbound-mail/unreadableMailCase', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/inbound-mail/unreadableMailCase')>(), recordRejectedInterchangeCase: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/inbound-mail/inboundStatusUpdater', () => ({
  updateInboundEmailProcessingStatus: io.status, createParseResult: io.parse,
  createInboundEdielMessage: io.link, createUnresolvedInboundEdielMessage: io.unresolved, applySafeInboundStatusUpdate: io.safe,
}))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: io.task }))
vi.mock('@/lib/inbound-mail/inboundTenantResolver', () => ({ resolveTenantForInboundEdiel: io.tenant }))

const at = '2026-12-10T09:00:00.000Z'
import {parseInterchange} from '@/lib/ediel/core/parsedInterchange'
import { buildUtiltsOutboundDraft } from '@/lib/ediel/utilts'
const base = {
  code: 'E73' as const,
  environment: 'test' as const,
  senderEdielId: '11111',
  receiverEdielId: '22222',
  externalReference: 'S11-DOC',
  transactionReference: 'S11-TX',
}
const payload = {
  legalSenderEdielId: '33333',
  legalReceiverEdielId: '44444',
  meterPointId: '735999100001686670',
  gridAreaId: 'TES',
  periodStart: '2026-09-30T00:00:00+01:00',
  periodEnd: '2026-10-01T00:00:00+01:00',
}
const envelope = (families = ['UTILTS']) => [
  "UNA:+.? '", "UNB+UNOC:3+91100:ZZ+21660:ZZ+260831:1811+REF1++23-DDQ-E66-S++1'",
  ...families.map((family, i) => family === 'UTILTS'
    ? "UNH+" + (i + 1) + "+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+DOC" + i + "+9+AB'DTM+137:202608311811:203'IDE+24+ITEM" + i +
      "'SEQ+Z01+1'QTY+136:1000:KWH'UNT+7+" + (i + 1) + "'"
    : "UNH+" + (i + 1) + "+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC+9'UNT+3+" + (i + 1) + "'"),
  "UNZ+" + families.length + "+REF1'",
].join('')
const sha = (raw: string) => createHash('sha256').update(raw).digest('hex')
const raw = envelope(['UTILTS','UTILTS'])
const run = () => processInboundEmailMessage({ inboundEmailMessageId: 'mail1' })
function setup(mode: string, stored?: Record<string, unknown>, attachments: unknown[] = []) {
  vi.clearAllMocks()
  io.tenant.mockResolvedValue({ status: 'unassigned', companyId: null, reasons: [], candidates: [], evidence: [] })
  io.parse.mockResolvedValue('parse1')
  const mail = { id: 'mail1', company_id: mode === 'bound' ? 'A' : null, environment: 'test', mailbox_id: 'mb-shared',
    received_at: at, updated_at: at, raw_email: null, body_text: 'Ediel', raw_edifact_payload: raw, has_attachments: false,
    ...stored, match_payload: { previous: true }, ediel_mailboxes: { id: 'mb-shared', company_id: null, environment: 'test', metadata: { scope: 'platform_shared' } } }
  const writes: Record<string, unknown>[] = []
  const lookups: Record<string, string>[] = []
  const guards: Record<string, unknown> = {}
  io.from.mockImplementation((table: string) => {
    let patch = false
    const filters: Record<string, string> = {}
    return {
      select() { return this }, order() { return this }, limit() { return this },
      eq(key: string, value: string) { if (patch) guards[key] = value; else filters[key] = value; return this },
      is(key: string, value: unknown) { guards[key] = value; return this },
      update(values: Record<string, unknown>) { patch = true; writes.push(values); return this },
      async maybeSingle() { return { data: patch && mode === 'race' ? null : mail, error: null } },
      then(resolve: (result: unknown) => void, reject: (error: Error) => void) {
        if (table === 'ediel_message_payloads') return resolve({data:[{id:'failed',encrypted_payload_ref:'bound'}],error:null})
        if (table === 'inbound_email_attachments') return resolve({ data: attachments, error: null })
        if (table !== 'inbound_email_messages') return resolve({ data: [], error: null })
        lookups.push(filters)
        if (mode === 'empty') return resolve({ data: [], error: null })
        if (mode === 'malformed') return resolve({ data: [{}], error: null })
        if (mode === 'missing') return resolve({ data: null, error: null })
        if (mode === 'throw') return reject(Error('private transport error'))
        if (mode === 'other') return resolve({ data: [{ id: 'mail2' }], error: null })
        if (mode === 'first') return resolve({ data: [{ id: 'mail1' }], error: null })
        if (mode === 'repeat') return resolve({ data: [{ id: 'mail1' }, { id: 'mail2' }], error: null })
        return resolve({ data: null, error: { message: 'private lookup error' } })
      },
    }
  })
  return { writes, lookups, guards }
}
it.each([['2','1','positive'],['1','4','negative']] as const)('A14 two physical UTILTS with UNZ %s keep one CONTRL plan and no business routing', async (count, action, outcome) => {
  const payload = raw.replace('UNZ+2+', 'UNZ+' + count + '+')
  expect(payload.match(/UNH\+/g)).toHaveLength(2)
  expect(payload.match(/UNT\+7\+/g)).toHaveLength(2)
  const {writes, guards, lookups} = setup('first', {raw_edifact_payload:payload, sender_ediel_id:'91100',interchange_reference:'REF1'})
  expect(await run()).toMatchObject({status:'manual_review',companyId:null,parseResultId:null})
  expect(lookups).toEqual([{environment:'test',sender_ediel_id:'91100',interchange_reference:'REF1'}])
  expect(guards).toEqual({id:'mail1', company_id:null, updated_at:at})
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({processing_status:'manual_review', match_status:'utilts_packaging_review',
    match_payload:{previous:true,authorizesBusinessEffect:false,interchangeService:{ombudContrl:{
      status:'planned',dispatch:'technical_endpoint_contrl',sent:false,outcome,sender:{id:'21660'},receiver:{id:'91100'},
    }}}})
  const {interchangeService:{ombudContrl:plan}} = writes[0].match_payload as {interchangeService:{ombudContrl:{rawPayload:string;rawPayloadSha256:string}}}
  expect(plan.rawPayloadSha256).toBe(sha(plan.rawPayload))
  const response = parseInterchange(plan.rawPayload)
  expect(response.messages.map(m=>m.family)).toEqual(['CONTRL'])
  expect(response.segments.filter(s=>s.tag==='UCI').map(s=>s.raw)).toEqual(['UCI+REF1+91100:ZZ+21660:ZZ+'+action])
  expect(io.rpc.mock.calls).toEqual([['ediel_read_unattributed_technical_intake_v1', {p_actor_user_id:null,p_inbound_email_message_id:'mail1',p_source_message_id:null}]])
  for(const effect of [io.tenant,io.parse,io.link,io.unresolved,io.safe,io.status,io.task])expect(effect).not.toHaveBeenCalled()
})

it('A14 outgoing supplier E73 has a single message and matching UNT and UNZ counts',async()=>{
  const draft=await buildUtiltsOutboundDraft({...base,applicationReference:'23-DDQ-E66-S',payload:{...payload,requestedMessageCode:'E66'}})
  const parsed=parseInterchange(draft.rawPayload!)
  expect(parsed.messages.map(m=>m.family)).toEqual(['UTILTS'])
  const tags=parsed.segments.map(s=>s.tag)
  expect(tags.filter(t=>['UNB','UNH','UNT','UNZ'].includes(t))).toEqual(['UNB','UNH','UNT','UNZ'])
  const start=tags.indexOf('UNH'),end=tags.indexOf('UNT')
  expect(parsed.segments[end].raw).toBe('UNT+'+(end-start+1)+'+'+parsed.segments[start].raw.split('+')[1])
  expect(parsed.segments[tags.indexOf('UNZ')].raw.split('+')[1]).toBe('1')
  expect(parsed.segments.find(s=>s.tag==='BGM')?.raw).toContain('BGM+E73')
})
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: vi.fn(async () => 'E5SE5A') }))
