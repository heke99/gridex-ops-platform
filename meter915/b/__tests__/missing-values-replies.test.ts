import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { beforeAll, describe, expect, it } from 'vitest'
import { captureManualMailboxReceipt, MANUAL_MAILBOX_RECEIPT } from '../lib/inbound-mail/manualMailboxReceipt'
import { verifyManualMailSender } from '../lib/inbound-mail/manualSenderVerification'
import { recordMissingValuesReply, type MissingValuesReply, type MissingValuesReplyStore,
  type MissingValuesQuestion, type MissingValuesDecision } from '../lib/metering/missingValues/replies'

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const thread = '<meter-001@supplier.test>'
const sender = 'values@network.test'
const inbox = 'mail@shared.test'
const period = { periodStart: '2027-02-28T23:00:00Z', periodEnd: '2027-03-31T22:00:00Z' }
const first: MissingValuesQuestion = {
  ...period, environment: 'production', companyId: 'company-a', gridOwnerId: 'owner-a',
  customerId: 'customer-a', questionId: 'q1', facilityId: 'point-1', caseNumber: 'GX-TEST-001',
  sentMessageId: thread, mailboxId: 'inbox', sentAt: '2027-04-04T07:00:00Z', sentTo: sender,
  verifiedContact: sender, open: true, authorized: true,
}
const second = { ...first, customerId: 'customer-b', facilityId: 'point-2', questionId: 'q2' }
const other = { ...first, companyId: 'company-b', customerId: 'customer-c', caseNumber: 'GX-TEST-002',
  sentMessageId: '<meter-002@supplier.test>', questionId: 'q3' }
const row = { ...period, facilityId: first.facilityId, complete: true }
const secondRow = { ...row, facilityId: second.facilityId }

// Enbart svarsadapterns transaktion ersätts. Ingen paus mellan läsning och skrivning.
function ledger(questions = [first, other], count = 20, companyId = first.companyId, complete = true, environment: 'production' | 'test' = 'production') {
  const seen = new Set<string>()
  const records: MissingValuesDecision[] = []
  const store: MissingValuesReplyStore = {
    async record(_id, decide) {
      const { decision, claim } = decide({ questions, complete, seen, reviewed: { count, companyId, environment } })
      if (decision.status !== 'duplicate') {
        for (const key of claim) {
          expect(seen.has(key)).toBe(false)
          seen.add(key)
        }
        records.push(decision)
      }
      return decision
    },
  }
  return { store, records }
}

// Riktig DKIM-kontroll av syntetiskt brev, lokal nyckel och lokal DNS-fixtur.
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const dns = async (name: string, type: string) => {
  if (name !== 'test._domainkey.network.test' || type !== 'TXT') throw Error('unexpected lookup')
  return [['v=DKIM1; k=rsa; p=' + keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')]]
}

async function makeLetter(message = 'answer-001', tamper = false, author = sender, question = first): Promise<MissingValuesReply> {
  const messageId = '<' + message + '@network.test>'
  const fields = [['From', author], ['To', inbox], ['Subject', 'Re: ['+question.caseNumber+']'],
    ['In-Reply-To', question.sentMessageId], ['References', question.sentMessageId], ['Message-ID', messageId]]
  const headers = fields.map(([k,v]) => k+': '+v+'\r\n').join('')
  const body = 'point-1 2027-02-28T23:00:00Z 2027-03-31T22:00:00Z\r\n'
  const h = fields.map(([k]) => k.toLowerCase()).join(':')
  const signing = 'DKIM-Signature: v=1; a=rsa-sha256; c=simple/simple; d=network.test; s=test; h=' + h +
    '; bh=' + createHash('sha256').update(body).digest('base64') + '; b='
  const signature = sign('sha256', Buffer.from(headers + signing), keys.privateKey).toString('base64')
  const raw = Buffer.from(signing + signature + '\r\n' + headers + '\r\n' + (tamper ? 'changed\r\n' : body))
  const receipt = captureManualMailboxReceipt({ internalDate: new Date('2027-04-05T00:00Z'), source: raw,
    mailbox: inbox, mailboxId: first.mailboxId, mailboxFingerprint: sha('inbox'), uidValidity: '1', uid: 1 })
  const senderVerification = await verifyManualMailSender(raw, { resolver: dns })
  expect(senderVerification.status).toBe(tamper ? 'unverified' : 'verified')
  return {
    sourceCollision: false, inboundId: 'in-' + message, environment: 'production', mailbox: inbox, mailboxCompanyId: null,
    [MANUAL_MAILBOX_RECEIPT]: receipt, senderVerification, fromEmail: author, messageId,
    inReplyTo: question.sentMessageId, references: [question.sentMessageId], autoReplyHeaders: {}, sourceFingerprint: sha('source:' + sha(raw)),
    extraction: { rawSha256: sha(raw), complete: true, caseSource: 'subject', caseNumbers: [question.caseNumber],
      kind: 'answer', files: [], rows: [row] },
  }
}

let letter: MissingValuesReply
beforeAll(async () => { letter = await makeLetter() })

const changed = (content: Partial<MissingValuesReply['extraction']>) =>
  ({ ...letter, extraction: { ...letter.extraction, ...content } })
const run = (input: MissingValuesReply, data = ledger()) => recordMissingValuesReply(input, data.store)
const expected = (q: MissingValuesQuestion, index = 0) => ({
  row: index, questionId: q.questionId, customerId: q.customerId, companyId: q.companyId, gridOwnerId: q.gridOwnerId,
})
const manual = async (input: MissingValuesReply, data = ledger()) => {
  const result = await run(input, data)
  expect(result.status).toBe('manual')
  expect(result.matches).toEqual([])
}

describe('Säker koppling av nätägarens svar', () => {
  it('två bolag med samma nätägare, brevlåda, anläggning och period får bara sina egna svar', async () => {
    const data = ledger([other, first])
    expect(await run(letter, data)).toEqual({ status: 'matched', matches: [expected(first)], unlinked: [] })
    await manual({ ...letter, mailboxCompanyId: other.companyId })
    await manual(changed({ caseNumbers: [other.caseNumber] }))
    await manual({ ...letter, inReplyTo: other.sentMessageId, references: [other.sentMessageId] })
    await manual({ ...letter, references: [thread, other.sentMessageId] })
  })

  it('flera anläggningar i omvänd ordning kopplas var för sig', async () => {
    expect(await run(changed({ rows: [secondRow, row] }), ledger([other, first, second]))).toEqual({
      status: 'matched', matches: [expected(second), expected(first, 1)], unlinked: [],
    })
  })

  it('samma nätägare men annan eller förfalskad adress och ändrat innehåll stoppas', async () => {
    await manual(await makeLetter('other', false, 'elsewhere@network.test'))
    await manual(await makeLetter('changed', true))
    await manual({ ...letter, fromEmail: 'elsewhere@network.test' })
    await manual({ ...letter, fromEmail: 'Elnät <values@network.test>' })
    await manual({ ...letter, sourceCollision: true })
    await manual(changed({ rawSha256: sha('another') }))
    await manual({ ...letter, [MANUAL_MAILBOX_RECEIPT]: null })
    await manual({ ...letter, senderVerification: { ...letter.senderVerification, signing_domain: 'other.test' } })
  })

  it.each(['subject','from','in-reply-to','references','message-id'])('osignerat fält %s kräver människa', async name => {
    await manual({ ...letter, senderVerification: { ...letter.senderVerification,
      signed_headers: letter.senderVerification.signed_headers.filter(k => k !== name) } })
  })

  it('ny tråd, okänt eller dubbelt ärende och ofullständigt sökresultat gissas aldrig', async () => {
    await manual({ ...letter, inReplyTo: null, references: [] })
    await manual(changed({ caseNumbers: [] }))
    await manual(changed({ caseNumbers: [first.caseNumber, other.caseNumber] }))
    await manual(letter, ledger([first, { ...other, sentMessageId: thread }]))
    await manual(letter, ledger([first], 20, first.companyId, false))
    await manual(letter, ledger([]))
  })

  it.each([
    { facilityId: 'point-0' }, { companyId: other.companyId }, { customerId: other.customerId },
    { gridOwnerId: 'other' }, { caseNumber: other.caseNumber }, { periodStart: '2027-02-28T22:00:00Z' },
    { periodEnd: '2027-03-31T22:00:00.000001Z' }, { periodEnd: '2027-03-31T22:00:00' },
    { periodStart: '2027-02-29T23:00:00Z' }, { periodEnd: period.periodStart },
  ])('avvikelse i en rad kräver granskning %#', async part => manual(changed({ rows: [{ ...row, ...part }] })))

  it('respekterar tidszon och exklusiv slutpunkt vid övergång till sommartid', async () => {
    const values = { ...row, periodStart: '2027-03-01T00:00:00+01:00', periodEnd: '2027-04-01T00:00:00+02:00' }
    expect((await run(changed({ rows: [values] }))).matches).toEqual([expected(first)])
  })

  it.each([{ open: false }, { authorized: false }, { gridOwnerId: '' }, { verifiedContact: 'new@network.test' },
    { sentAt: '2027-04-06T00:00:00Z' }, { environment: 'test' as const }, { mailboxId: 'another' },
  ])('stängd, ändrad eller obehörig fråga kopplas aldrig %#', async part =>
    manual(letter, ledger([{ ...first, ...part }])))

  it('identiteter i svaret får inte skilja två annars likadana frågor åt', async () => {
    const duplicate = { ...first, questionId: 'another', customerId: 'other' }
    await manual(changed({ rows: [{ ...row, customerId: first.customerId }] }), ledger([first, duplicate]))
    await manual(changed({ rows: [row, row] }))
  })

  it('delvis svar, frågan kvarstår. Endast säkra rader föreslås', async () => {
    const part = await run(letter, ledger([first, second]))
    expect(part).toEqual({ status: 'manual', reason: 'partial', matches: [expected(first)], unlinked: [] })
    const mix = await run(changed({ rows: [row, { ...secondRow, facilityId: 'unknown' }] }), ledger([first, second]))
    expect(mix).toEqual({ status: 'manual', reason: 'ambiguous_row', matches: [expected(first)], unlinked: [1] })
    expect((await run(changed({ rows: [{ ...row, complete: false }] }))).status).toBe('manual')
    expect((await run(changed({ kind: 'partial' }))).status).toBe('manual')
  })

  it.each(['bounce', 'forwarded', 'question', 'unknown'] as const)('sparar %s för granskning', async kind =>
    manual(changed({ kind })))

  it('autosvar räknas inte som svar', async () => {
    const result = { status: 'ignored', matches: [], unlinked: [] }
    expect(await run(changed({ kind: 'auto_reply' }))).toEqual(result)
    expect(await run({ ...letter, autoReplyHeaders: { 'Content-Type': 'multipart/report' } })).toMatchObject({
      status: 'manual', reason: 'bounce', matches: [],
    })
    expect(await run({ ...letter, autoReplyHeaders: { 'Auto-Submitted': 'auto-replied' } })).toEqual(result)
  })

  it.each(['encrypted','damaged','unsafe','unscanned'] as const)('stoppar hela brevet vid %s fil', async safety => {
    expect(await run(changed({ files: [{ safety, sha256: sha('file') }] }))).toEqual({
      status: 'manual', reason: 'unsafe_file', matches: [], unlinked: [],
    })
  })

  it('samma brev samtidigt, omkörning och kollision i Message-ID', async () => {
    const data = ledger()
    const pair = await Promise.all([run(letter, data), run({ ...letter, inboundId: 'copy' }, data)])
    expect(pair.map(p => p.status)).toEqual(['matched', 'duplicate'])
    expect((await run(letter, data)).status).toBe('duplicate')
    expect(data.records).toHaveLength(1)
    const collision = { ...await makeLetter('different'), messageId: letter.messageId }
    expect(await run(collision, data)).toMatchObject({ status: 'manual', matches: [], reason: 'message_collision' })
  })

  it('nytt brev med samma fil och fil utan källa behandlas inte som nya värden', async () => {
    const data = ledger()
    const file = { sha256: sha('file'), safety: 'clean' as const }
    const content = { files: [file], rows: [{ ...row, fileSha256: file.sha256 }] }
    expect((await run(changed(content), data)).status).toBe('matched')
    const copy = await makeLetter('copy')
    expect(await run({ ...copy, extraction: { ...copy.extraction, ...content } }, data)).toMatchObject({
      status: 'manual', reason: 'repeated_file', matches: [],
    })
    const next = await makeLetter('next', false, sender, other)
    expect(await run({ ...next, extraction: { ...next.extraction, ...content } }, data)).toMatchObject({
      status: 'manual', reason: 'repeated_file', matches: [],
    })
    await manual(changed({ rows: content.rows }))
    await manual(changed({ ...content, files: [file, file] }))
  })

  it('5f räknar entydiga kopplingar, manuella ärenden och dubblett separat', async () => {
    const same = ledger([first, other])
    const checks: [MissingValuesReply, ReturnType<typeof ledger>, MissingValuesDecision['status'], MissingValuesQuestion[]][] = [
      [letter, same, 'matched', [first]],
      [letter, same, 'duplicate', []],
      [await makeLetter('second', false, sender, other), ledger([first, other], 20, other.companyId), 'matched', [other]],
      [changed({ rows: [row, secondRow] }), ledger([first, second, other]), 'matched', [first, second]],
      [await makeLetter('wrong', false, 'wrong@network.test'), ledger(), 'manual', []],
      [changed({ rows: [{ ...row, facilityId: 'other' }] }), ledger(), 'manual', []],
      [changed({ rows: [{ ...row, periodEnd: '2027-04-02T00:00:00Z' }] }), ledger(), 'manual', []],
      [letter, ledger([first, second]), 'manual', [first]],
      [changed({ caseNumbers: [other.caseNumber] }), ledger(), 'manual', []],
      [changed({ rows: [{ ...row, customerId: other.customerId }] }), ledger(), 'manual', []],
      [changed({ rows: [{ ...row, gridOwnerId: 'other' }] }), ledger(), 'manual', []],
    ]
    const totals = { matched: 0, manual: 0, duplicate: 0, ignored: 0, wrong: 0 }
    for (const [input, data, status, candidates] of checks) {
      const decision = await run(input, data)
      totals[decision.status]++
      if (decision.status !== status || !isDeepStrictEqual(decision.matches, candidates.map(expected))) totals.wrong++
    }
    expect(totals).toEqual({ matched: 3, manual: 7, duplicate: 1, ignored: 0, wrong: 0 })
  })

  it('första tjugo riktiga svaren kontrolleras av människa, andra bolags antal ger ingen rätt', async () => {
    for (let n=0;n<20;n++) expect(await run(letter, ledger([first], n))).toMatchObject({
      status: 'manual', reason: 'initial_review', matches: [expected(first)],
    })
    expect((await run(letter, ledger([first], 20, other.companyId))).status).toBe('manual')
    expect((await run(letter, ledger([first], 20, first.companyId, true, 'test')))).toMatchObject({
      status: 'manual', reason: 'initial_review', matches: [expected(first)],
    })
    expect((await run(letter, ledger([first], 20))).status).toBe('matched')
  })
})
