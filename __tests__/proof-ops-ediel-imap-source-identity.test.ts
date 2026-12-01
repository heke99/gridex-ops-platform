// finding: OPS-1711-50, OPS-1811B-24, OPS-1811B-25
// A verified IMAP fetch is stored under account/folder/UIDVALIDITY/UID with a
// separate hash of the undecoded mailbox bytes, through the atomic SQL owner
// and without an early business-reference dedupe in the application.
import { beforeEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'

const io = vi.hoisted(() => ({ stored: [] as Array<Record<string, unknown>>, tableReads: [] as string[] }))
vi.mock('@/lib/ediel/aiBiPersonalDataStorage', () => ({ requireAiBiPersonalDataStorage: async () => null }))
vi.mock('@/lib/ediel/transport/smime', () => ({ unpackInboundSmimeIfNeeded: async () => ({ detected: false, decryptedText: null }) }))
vi.mock('@/lib/inbound-mail/edielInboundProcessor', () => ({ processInboundEmailMessage: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => { io.tableReads.push(table); throw new Error(`unexpected_table_${table}`) },
  rpc: async (name: string, args: { p_message: Record<string, unknown> }) => {
    if (name !== 'gridex_store_verified_imap_intake_v1') throw new Error(`unexpected_rpc_${name}`)
    io.stored.push(args.p_message)
    return { data: { id: `mail-${io.stored.length}`, deduped: false }, error: null }
  },
} }))

import { storeMailboxFetchMessage } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import type { EdielMailboxRow } from '@/lib/inbound-mail/edielMailboxPoller.part-1'

const mailbox = { id: 'mb-1', company_id: 'co-1', environment: 'test', metadata: {} } as unknown as EdielMailboxRow
const edifact = "UNB+UNOC:3+SENDER:14+RECEIVER:14+261201:1000+REF1'UNH+1+UTILTS:D:02B:UN:E5SE1C'UNT+2+1'UNZ+1+REF1'"
const fetchMessage = (uid: number, source: Buffer) => ({ uid, source, envelope: { subject: 'x' }, internalDate: new Date('2026-12-01T10:00:00Z') })
const store = (uidValidity: number, message: ReturnType<typeof fetchMessage>) =>
  storeMailboxFetchMessage({ mailbox, message, transport: { accountScope: 'a'.repeat(64), folder: 'INBOX', uidValidity } })

beforeEach(() => { io.stored = []; io.tableReads = [] })

it('OPS-1711-50: two originals with the same UID in different UIDVALIDITY epochs get distinct transport identities', async () => {
  await store(1, fetchMessage(7, Buffer.from(`Subject: a\r\n\r\n${edifact}`)))
  await store(2, fetchMessage(7, Buffer.from(`Subject: b\r\n\r\n${edifact}`)))
  const [first, second] = io.stored
  expect(first).toMatchObject({ imap_uid: 7, imap_uid_validity: 1, imap_folder: 'INBOX' })
  expect(second).toMatchObject({ imap_uid: 7, imap_uid_validity: 2, imap_folder: 'INBOX' })
  expect(first.internet_message_id).not.toBe(second.internet_message_id)
  expect(first.raw_mailbox_bytes_sha256).not.toBe(second.raw_mailbox_bytes_sha256)
})

it('OPS-1811B-25: the raw hash binds the undecoded bytes even when two encodings decode to the same text', async () => {
  const latin1 = Buffer.concat([Buffer.from('Subject: x\r\n\r\nV'), Buffer.from([0xe5]), Buffer.from('r')])
  const utf8 = Buffer.from('Subject: x\r\n\r\nVår', 'utf8')
  await store(1, fetchMessage(1, latin1))
  await store(1, fetchMessage(2, utf8))
  const [a, b] = io.stored
  expect(a.raw_email).toBe(b.raw_email)
  expect(a.raw_mailbox_bytes_sha256).toBe(createHash('sha256').update(latin1).digest('hex'))
  expect(b.raw_mailbox_bytes_sha256).toBe(createHash('sha256').update(utf8).digest('hex'))
  expect(a.raw_mailbox_bytes_sha256).not.toBe(b.raw_mailbox_bytes_sha256)
})

it('OPS-1811B-24: a new physical mail with an already known business reference goes to the atomic owner without app-side dedupe', async () => {
  await store(1, fetchMessage(10, Buffer.from(`Subject: a\r\n\r\n${edifact}`)))
  await store(1, fetchMessage(11, Buffer.from(`Subject: a\r\n\r\n${edifact}`)))
  expect(io.tableReads).toEqual([])
  expect(io.stored.map(row => row.imap_uid)).toEqual([10, 11])
})
