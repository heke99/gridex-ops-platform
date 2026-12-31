// OPS-092: samma fil läses en gång, varje original behåller sin hänvisning, och långa stycken delas lika.
import { createHash } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeDb> }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table) } }))
import { prepareManualMailDocuments } from '@/lib/inbound-mail/manualMailDocumentParser'
import { createManualMailSourceCorpus } from '@/lib/inbound-mail/manualMailEvidenceSources'
import { readManualMailDocumentsWithAi, recordManualMailDocumentReading } from '@/lib/inbound-mail/manualMailDocumentReading'

const config = { enabled: true, apiKey: 'synthetic' }
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
async function pdf(pages: number, title: string) {
  const document = await PDFDocument.create()
  document.setTitle(title); document.setCreationDate(new Date(0)); document.setModificationDate(new Date(0))
  for (let page = 0; page < pages; page++) document.addPage([100, 100])
  return Buffer.from(await document.save())
}
const file = (mimePart: number, bytes: Buffer, filename = `svar-${mimePart}.pdf`, contentType = 'application/pdf') => ({ mimePart, filename, contentType, sizeBytes: bytes.length,
  sha256: sha(bytes), sourceRole: 'attachment', contentBase64: bytes.toString('base64'), text: null })
type Sent = { attachment_id: string; expected_pages: number }
const provider = (seen: Sent[][], answer: (id: string, page: number) => string) => async (_url: unknown, options?: RequestInit) => {
  const sent = JSON.parse(String(options!.body)).input[0].content.filter((entry: { type: string }) => entry.type === 'input_text').map((entry: { text: string }) => JSON.parse(entry.text)) as Sent[]
  seen.push(sent)
  const pages = sent.flatMap(entry => Array.from({ length: entry.expected_pages }, (_, index) => ({ attachment_id: entry.attachment_id, page: index + 1, text: answer(entry.attachment_id, index + 1), complete: true, uncertain: false })))
  return new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify({ pages }) }] }], usage: { input_tokens: 10, output_tokens: 5 } }))
}
const input = async (attachments: unknown[]) => {
  const documents = await prepareManualMailDocuments(attachments)
  const value = { inboundId: 'brev', companyId: 'bolag-a', customerId: 'kund', requestId: 'fraga', authoredText: 'Se bilagor.', senderCredible: true,
    rawSourceHash: '1'.repeat(64), sourceFingerprint: '2'.repeat(64), extractorVersion: documents.extractorVersion, manifest: documents.manifest, visuals: documents.visuals }
  io.db.tables.manual_inbound_messages = [{ id: 'brev', company_id: 'bolag-a', customer_id: 'kund', request_id: 'fraga', resolution_status: 'matched', extracted_payload: {
    source_fingerprint: value.sourceFingerprint, sender_credible: true, sender_verification: { status: 'verified', version: 1, method: 'dkim', raw_sha256: value.rawSourceHash },
    manual_automation: { sourceHash: sha(Buffer.from(value.authoredText)), documentEligibility: { eligible: true, raw_sha256: value.rawSourceHash } } } }]
  return { documents, value }
}
beforeEach(() => { io.db = createFakeDb({ manual_inbound_messages: [] }) })

describe('samma fil flera gånger', () => {
  it('fem likadana filer om tre sidor läses som en och varje original får sina egna sidor', async () => {
    const same = await pdf(3, 'samma')
    const { documents, value } = await input([1, 2, 3, 4, 5].map(part => file(part, same)))
    expect(documents).toMatchObject({ status: 'completed', reasons: [] })
    expect(documents.visuals).toHaveLength(5)
    const seen: Sent[][] = []
    const reading = await recordManualMailDocumentReading(value, config, provider(seen, (_id, page) => `Sida ${page}: brytavgift ${page}00 kr`) as typeof fetch)
    expect(seen).toEqual([[{ attachment_id: documents.manifest[0].attachmentId, expected_pages: 3 }]])
    if (reading?.status !== 'completed') throw new Error('reading not completed')
    expect(reading.units.map(unit => [unit.attachmentId, unit.locator, unit.text])).toEqual(documents.manifest.flatMap(entry =>
      [1, 2, 3].map(page => [entry.attachmentId, `page:${page}`, `Sida ${page}: brytavgift ${page}00 kr`])))
    // Omtag: det sparade svaret räcker, även för kopiorna.
    expect(await recordManualMailDocumentReading(value, config, async () => { throw new Error('ny läsning') })).toEqual(reading)
    expect(seen).toHaveLength(1)
  })
  it('motprov: filer som bara ser lika ut läses var för sig och byter aldrig uppgifter', async () => {
    const [a, b] = [await pdf(1, 'a'), await pdf(1, 'b')]
    const { documents, value } = await input([file(1, a), file(2, b), file(3, a)])
    const seen: Sent[][] = []
    const reading = await readManualMailDocumentsWithAi(value.visuals, config, provider(seen, id => id === documents.manifest[0].attachmentId ? 'Kund A 100 kr' : 'Kund B 200 kr') as typeof fetch)
    expect(seen[0].map(entry => entry.attachment_id)).toEqual([documents.manifest[0].attachmentId, documents.manifest[1].attachmentId])
    expect(reading).toMatchObject({ units: [{ attachmentId: documents.manifest[0].attachmentId, text: 'Kund A 100 kr' }, { attachmentId: documents.manifest[1].attachmentId, text: 'Kund B 200 kr' },
      { attachmentId: documents.manifest[2].attachmentId, text: 'Kund A 100 kr' }] })
  })
  it('motprov: olika filer över sidgränsen går fortfarande till granskning', async () => {
    const files = await Promise.all([1, 2, 3, 4, 5].map(async part => file(part, await pdf(3, `fil ${part}`))))
    expect(await prepareManualMailDocuments(files)).toMatchObject({ status: 'needs_review', reasons: ['document_pdf_page_limit'] })
  })
  it('ett sparat svar där två kopior skiljer sig används inte', async () => {
    const same = await pdf(1, 'samma'), { value } = await input([file(1, same), file(2, same)])
    await recordManualMailDocumentReading(value, config, provider([], () => 'Avgift 100 kr') as typeof fetch)
    const row = io.db.tables.manual_inbound_messages[0].extracted_payload as { manual_automation: { documentReading: { units: Array<{ text: string }> } } }
    row.manual_automation.documentReading.units[1].text = 'Avgift 900 kr'
    expect(await recordManualMailDocumentReading(value, config, async () => { throw new Error('ny läsning') })).toBeUndefined()
  })
  it('samma innehåll med ett filnamn som säger något annat prövas för sig', async () => {
    const same = Buffer.from('Avgift 100 kr')
    expect(await prepareManualMailDocuments([file(1, same, 'a.txt', 'text/plain'), file(2, same, 'b.xlsm', 'text/plain')])).toMatchObject({ status: 'needs_review', reasons: ['document_macros_unsupported'] })
    expect((await prepareManualMailDocuments([file(1, same, 'a.txt', 'text/plain'), file(2, same, 'b.txt', 'text/plain')])).units.map(unit => unit.attachmentId)).toEqual([`part:1:${sha(same)}`, `part:2:${sha(same)}`])
  })
})

describe('långa stycken', () => {
  const words = (length: number, end = '') => `${'villkor '.repeat(Math.ceil(length / 8))}`.slice(0, length - end.length - 1) + `x${end}`
  const viaText = async (text: string) => {
    const documents = await prepareManualMailDocuments([file(1, Buffer.from(text), 'a.txt', 'text/plain')])
    if (documents.status !== 'completed') return documents.reasons
    const corpus = createManualMailSourceCorpus('', documents.units, documents.manifest)
    return corpus.ok ? corpus.catalog.map(entry => entry.text) : corpus.reasons
  }
  const viaOcr = (text: string) => {
    const hash = 'a'.repeat(64), corpus = createManualMailSourceCorpus('', [{ attachmentId: 'part:1', sha256: hash, origin: 'pdf_ocr', locator: 'page:1', text }],
      [{ attachmentId: 'part:1', mimePart: 1, sha256: hash, mimeType: 'application/pdf', filename: 'a.pdf', sizeBytes: 10, sourceRole: 'attachment', pageCount: 1 }])
    return corpus.ok ? corpus.catalog.map(entry => entry.text) : corpus.reasons
  }
  it.each([1999, 2000, 2001, 4500])('%i tecken delas lika i båda vägarna utan att något försvinner', async length => {
    const text = words(length), pieces = viaOcr(text)
    expect(await viaText(text)).toEqual(pieces)
    expect(pieces).toHaveLength(Math.ceil(length / 2000))
    expect(pieces.join(' ')).toBe(text)
  })
  it('ett belopp delas aldrig mitt i, och inte från ordet före', async () => {
    const text = `${words(1992)} avgift 1 250 kr per år`, pieces = viaOcr(text)
    expect(await viaText(text)).toEqual(pieces)
    expect(pieces.some(piece => piece.includes('avgift 1 250 kr'))).toBe(true)
  })
  it('motprov: ett stycke utan säker delning går till granskning i båda vägarna', async () => {
    const text = '1234 '.repeat(500)
    expect(await viaText(text)).toEqual(['document_unit_text_limit'])
    expect(viaOcr(text)).toEqual(['document_source_paragraph_limit'])
  })
})
