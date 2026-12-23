import {createHash} from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { storeMailboxFetchMessage } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'

const io = vi.hoisted(() => ({
  rpc: vi.fn().mockResolvedValue({ data: null, error: null }), from: vi.fn(), tenant: vi.fn(), parse: vi.fn(), link: vi.fn(), unresolved: vi.fn(),
  safe: vi.fn(), status: vi.fn(), task: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/inbound-mail/inboundStatusUpdater', () => ({
  updateInboundEmailProcessingStatus: io.status, createParseResult: io.parse,
  createInboundEdielMessage: io.link, createUnresolvedInboundEdielMessage: io.unresolved, applySafeInboundStatusUpdate: io.safe,
}))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: io.task }))
vi.mock('@/lib/inbound-mail/inboundTenantResolver', () => ({ resolveTenantForInboundEdiel: io.tenant }))

const at = '2026-12-10T09:00:00.000Z'
const raw = "UNA:+.? 'UNB+UNOC:3+7350000000001:14+21660:ZZ:SUB1+261210:1000+ICREF1++23-DDQ-PRODAT'" +
  "UNH+M1+PRODAT:D:96B:UN:E2SE6A'BGM+Z04+DOC1+9'DTM+137:202612101000:203'NAD+FR+7350000000001::9+++++++SE'" +
  "NAD+DO+7300000000099::9+++++++SE'LIN+1++735999000000000001:::9'RFF+LI:OBJ1'UNT+8+M1'UNZ+1+ICREF1'"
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
      in() { return this }, neq() { return this },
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
it.each(['error','throw','missing','malformed','bound','race'])('A09 holds an unavailable reference check before routing (%s)', async mode => {
  const { writes, lookups, guards } = setup(mode)
  if (mode === 'race') await expect(run()).rejects.toThrow('inbound_reuse_source_changed')
  else expect(await run()).toMatchObject({ status: 'manual_review', companyId: null, parseResultId: null })
  expect(lookups).toEqual([{ environment: 'test', sender_ediel_id: '7350000000001', interchange_reference: 'ICREF1' }])
  for (const effect of [io.tenant, io.parse, io.link, io.unresolved, io.safe, io.status, io.task]) expect(effect).not.toHaveBeenCalled()
  if (mode === 'bound') expect(writes).toEqual([])
  else {
    expect(guards).toEqual({ id: 'mail1', company_id: null, updated_at: at })
    expect(writes).toMatchObject([{ processing_status: 'manual_review', match_status: 'interchange_reuse_review',
      match_payload: { previous: true, authorizesBusinessEffect: false, interchangeService: {
        ombudContrl: { status: 'held', sent: false, reason: 'interchange_reception_unproven' },
      } } }])
    expect(writes[0]).not.toHaveProperty('company_id')
    expect(JSON.stringify(writes)).not.toMatch(/private|rawPayload|A-UNB-DUBBLETT/)
  }
})
it.each(['first','repeat'])('A09 retains the ombud plan after a successful check (%s)', async mode => {
  const { writes } = setup(mode)
  await run()
  expect(io.tenant).toHaveBeenCalledOnce()
  expect(io.parse).toHaveBeenCalledOnce()
  const plan = io.parse.mock.calls[0][0].interchangeService.ombudContrl
  expect(plan).toMatchObject({ status: 'planned', sent: false, outcome: mode === 'repeat' ? 'negative' : 'positive' })
  expect(plan.rejectingDefectIds.includes('A-UNB-DUBBLETT')).toBe(mode === 'repeat')
  expect(writes).toEqual([])
})

it.each(['body', 'attachment'])('A09 requires evidence of stored UNB before routing verified IMAP %s', async source => {
  const part = source === 'body' ? ['Content-Type: text/plain', '', raw] : [
    'Content-Type: multipart/mixed; boundary="a09"', '', '--a09', 'Content-Type: text/plain', '', 'Ediel',
    '--a09', 'Content-Type: application/edifact', 'Content-Disposition: attachment; filename="message.edi"',
    'Content-Transfer-Encoding: base64', '', Buffer.from(raw).toString('base64'), '--a09--',
  ]
  io.rpc.mockResolvedValueOnce({ data: { id: 'mail1', deduped: false }, error: null })
  await storeMailboxFetchMessage({
    mailbox: {
      id: 'mb-shared', environment: 'test', company_id: null, metadata: { scope: 'platform_shared' },
      mailbox_name: 'Synthetic', email_address: null, imap_host: null, imap_port: null,
      smtp_host: null, smtp_port: null, username: null, secret_reference: null,
      is_active: true, poll_interval_minutes: 5, last_polled_at: null, last_successful_poll_at: null,
      last_error: null, locked_at: null, locked_by: null, created_at: at, updated_at: at,
    },
    message: { uid: 15, internalDate: new Date(at), source: Buffer.from(['MIME-Version: 1.0', ...part].join('\r\n')) },
    transport: { accountScope: 'a'.repeat(64), folder: 'INBOX', uidValidity: 11 },
  })
  const [rpc, { p_message: message, p_attachments: attachments }] = io.rpc.mock.calls.at(-1)!
  expect(rpc).toBe('gridex_store_verified_imap_intake_v1')
  const scope = { environment: 'test', sender_ediel_id: '7350000000001', interchange_reference: 'ICREF1' }
  expect(message).toMatchObject({ ...scope, raw_edifact_payload: raw, has_attachments: source === 'attachment' })
  if (source === 'attachment') expect(attachments).toMatchObject([{ raw_text: raw, is_edifact_candidate: true }])
  const { writes, lookups } = setup('empty', message, attachments)
  expect(await run()).toMatchObject({ status: 'manual_review', parseResultId: null })
  expect(lookups).toEqual([scope])
  expect(writes).toMatchObject([{ processing_status: 'manual_review', match_payload: { authorizesBusinessEffect: false,
    interchangeService: { ombudContrl: { status: 'held', sent: false, reason: 'interchange_reception_unproven' } } } }])
  for (const effect of [io.tenant, io.parse, io.link, io.unresolved, io.safe, io.status, io.task]) expect(effect).not.toHaveBeenCalled()
  for (const [mode, change] of [
    ['other', {}],
    ['first', { sender_ediel_id: null }],
    ['first', { interchange_reference: null }],
    ['first', { interchange_reference: 'wrong' }],
    ['first', { sender_ediel_id: '91199' }],
  ] as const) {
    const held = setup(mode, { ...message, ...change }, attachments)
    expect(await run()).toMatchObject({ status: 'manual_review', parseResultId: null })
    expect(held.writes).toMatchObject([{ match_status: 'interchange_reuse_review' }])
    expect(io.tenant).not.toHaveBeenCalled()
    expect(io.parse).not.toHaveBeenCalled()
  }
  const changed = setup('first', { ...message, id: 'mail2' }, attachments)
  await expect(run()).rejects.toThrow('inbound_reuse_source_changed')
  expect(changed.writes).toEqual([])
  expect(io.tenant).not.toHaveBeenCalled()
  expect(io.parse).not.toHaveBeenCalled()
  setup('first', message, attachments)
  await run()
  expect(io.parse.mock.calls[0][0].interchangeService.ombudContrl).toMatchObject({ status: 'planned', outcome: 'positive' })
})

const hash=(raw:string)=>createHash('sha256').update(raw).digest('hex')
const cipher='MIME-Version: 1.0\r\nContent-Type: application/pkcs7-mime; smime-type=enveloped-data\r\nContent-Transfer-Encoding: base64\r\n\r\nYWJj'
const ack="UNA:+.? 'UNB+UNOC:3+7300000000002:14+7300000000001:14+261004:1200+A-1++23-DDQ-PRODAT'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+ORIG-I+7300000000001:14+7300000000002:14+1'UNT+3+1'UNZ+1+A-1'"
it.each(['empty','error','foreign','bad-hash','repeat'])('retained S/MIME recovery %s', async mode=>{
 const {lookups}=setup(mode==='foreign'?'empty':mode,{
  company_id:'A',processing_status:'manual_review',match_status:'missing_payload',received_at_source:'imap_internal_date',
  imap_folder:'INBOX',imap_uid:10,imap_uid_validity:11,imap_account_scope:'a'.repeat(64),raw_email:cipher,
  raw_message_sha256:hash(cipher),raw_mailbox_bytes_sha256:hash(cipher),raw_edifact_payload:null,body_text:null,
  sender_ediel_id:null,interchange_reference:null,
 })
 io.rpc.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:{status:'recovered',sourceMailId:'mail1',companyId:'A',environment:'test',cipherHash:hash(cipher),clearHash:mode==='bad-hash'?'invalid':hash(ack),cleartext:ack,actorUserId:'authorized-operator'},error:null})
 io.tenant.mockResolvedValue({status:'resolved',companyId:mode==='foreign'?'B':'A',reasons:[],candidates:[],evidence:[]})
 io.parse.mockRejectedValueOnce(Error('stop-at-parse'))
 const result=await processInboundEmailMessage({inboundEmailMessageId:'mail1',lease:{id:'job',locked_by:'worker',locked_at:at}}).catch((e:Error)=>e.message)
 expect(io.rpc).toHaveBeenCalledWith('gridex_resolve_retained_smime_ack_v1',expect.objectContaining({p_company_id:'A',p_mail_id:'mail1'}))
 if(mode==='error')expect(result).toMatchObject({status:'manual_review'})
 else if(mode==='bad-hash')expect(result).toBe('retained_smime_projection_receipt_invalid')
 else if(mode==='foreign')expect(result).toBe('retained_smime_projection_tenant_mismatch')
 else{
  expect(result).toBe('stop-at-parse')
  expect(io.parse.mock.calls[0][0]).toMatchObject({companyId:'A',recoveredSmime:true,interchangeService:{findings:mode==='repeat'?expect.arrayContaining([expect.objectContaining({defectId:'A-UNB-DUBBLETT'})]):[]}})
 }
 expect(lookups).toHaveLength(mode==='bad-hash'?0:1)
 expect(io.safe).not.toHaveBeenCalled()
})
