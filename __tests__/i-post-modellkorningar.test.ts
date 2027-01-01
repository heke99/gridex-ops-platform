// OPS-050 och OPS-093: ett betalt svar från modellen går inte förlorat när brevet ändras samtidigt.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeDb>, rpc: [] as Array<{ name: string; args: Record<string, unknown> }>,
  answers: [] as Array<{ data: unknown; error: { code?: string } | null }>, beforeQuery: () => undefined as void }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => { io.beforeQuery(); return io.db.client.from(table) },
  rpc: async (name: string, args: Record<string, unknown>) => { io.rpc.push({ name, args }); return io.answers.shift() ?? { data: 'sparad', error: null } },
} }))
import { recordManualMailAiReading } from '@/lib/inbound-mail/manualMailAiRecording'
import { recordManualMailDocumentReading } from '@/lib/inbound-mail/manualMailDocumentReading'

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const config = { enabled: true, apiKey: 'synthetic' }
const reply = (value: unknown) => new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify(value) }] }], usage: { input_tokens: 200, output_tokens: 100 } }))
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('syntetisk')])
const text = 'Avtalet löper till 2027-03-31.'
const reading = { inboundId: 'brev', companyId: 'bolag-a', customerId: 'kund', requestId: 'fraga', authoredText: text, senderCredible: true }
const visual = { attachmentId: 'del-1', sha256: sha(png), mimeType: 'image/png' as const, filename: 'a.png', contentBase64: png.toString('base64'), pageCount: 1, kind: 'image' as const }
const document = { ...reading, rawSourceHash: '1'.repeat(64), sourceFingerprint: '2'.repeat(64), extractorVersion: 'v1', visuals: [visual],
  manifest: [{ attachmentId: 'del-1', mimePart: 1, sha256: sha(png), mimeType: 'image/png', filename: 'a.png', sizeBytes: png.length, sourceRole: 'attachment' as const, pageCount: 1 }] }
let calls = 0
const paths = [
  ['tolkning', () => recordManualMailAiReading(reading, config, async () => { calls++; return reply({ outcome: 'contract_information', outcome_source: 0, review_reasons: [], fields: [{ field: 'contract_end', value: '2027-03-31', source: 0 }] }) }),
    (payload: Row) => payload.ai_read_only as Row],
  ['bilaga', () => recordManualMailDocumentReading(document, config, async () => { calls++; return reply({ pages: [{ attachment_id: 'del-1', page: 1, text: 'Avgift 100 kr', complete: true, uncertain: false }] }) }),
    (payload: Row) => (payload.manual_automation as Row).documentReading as Row],
] as const
const row = () => io.db.tables.manual_inbound_messages[0]
const stage = (pick: (payload: Row) => Row) => pick(row().extracted_payload as Row)
/** Någon annan ändrar brevet mellan varje läsning och skrivning efter att modellen har svarat. */
const constantConflicts = () => { let turn = 0; io.beforeQuery = () => {
  if (calls) row().extracted_payload = { ...row().extracted_payload as Row, annan_uppgift: ++turn }
} }

beforeEach(() => {
  calls = 0; io.rpc = []; io.answers = []; io.beforeQuery = () => undefined
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.db = createFakeDb({ manual_inbound_messages: [{ id: 'brev', company_id: 'bolag-a', customer_id: 'kund', request_id: 'fraga', resolution_status: 'matched', extracted_payload: {
    sender_credible: true, source_fingerprint: document.sourceFingerprint, sender_verification: { version: 1, status: 'verified', method: 'dkim', raw_sha256: document.rawSourceHash },
    manual_automation: { sourceHash: sha(text), documentEligibility: { eligible: true, raw_sha256: document.rawSourceHash } } } }] })
})

describe.each(paths)('%s', (purpose, run, pick) => {
  it('upprepade skrivkonflikter: databasen avslutar samma körning och modellen körs inte igen', async () => {
    constantConflicts()
    expect(await run()).toMatchObject({ status: 'completed', usage: { input_tokens: 200, output_tokens: 100 } })
    expect(calls).toBe(1)
    expect(io.rpc).toEqual([{ name: 'gridex_finish_manual_mail_model_run_v1', args: { p_message_id: 'brev', p_purpose: purpose, p_attempt_id: stage(pick).attempt_id, p_company_id: 'bolag-a',
      p_result: expect.objectContaining({ status: 'completed', model: expect.any(String), usage: { input_tokens: 200, output_tokens: 100 }, estimated_cost_usd: expect.any(Number) }) } }])
  })
  it('ett tillfälligt databasfel prövas igen med samma svar', async () => {
    constantConflicts()
    io.answers = [{ data: null, error: { code: '40001' } }]
    expect(await run()).toMatchObject({ status: 'completed' })
    expect(calls).toBe(1)
    expect(io.rpc).toHaveLength(2)
    expect(io.rpc[1]).toEqual(io.rpc[0])
  })
  it('har brevet flyttats sparas bara kvittot och svaret används inte', async () => {
    io.beforeQuery = () => { if (calls) row().customer_id = 'annan-kund' }
    io.answers = [{ data: 'bara_kvitto', error: null }]
    expect(await run()).toBeUndefined()
    expect(io.rpc).toHaveLength(1)
    expect(stage(pick)).toMatchObject({ status: 'processing' })
  })
  it('bokningen visar vilken modell som körs redan innan svaret finns', async () => {
    constantConflicts()
    await run()
    expect(stage(pick)).toMatchObject({ status: 'processing', model: expect.any(String) })
  })
  it('motprov: utan konflikt räcker den vanliga skrivningen, och ett omtag använder det sparade', async () => {
    expect(await run()).toMatchObject({ status: 'completed' })
    expect(await run()).toMatchObject({ status: 'completed' })
    expect(calls).toBe(1)
    expect(io.rpc).toEqual([])
    expect(stage(pick)).toMatchObject({ status: 'completed', completed_at: expect.any(String) })
  })
})
