// OPS-048 och OPS-049: ett trasigt brev stoppar inte nästa, och samma brev via två kanaler blir ett ärende.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeDb>, letters: [] as Row[], broken: new Set<number>(), fetched: [] as number[],
  reads: [] as string[], usable: true, dropConnection: new Set<number>(), verified: true }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const q = io.db.client.from(table) as Record<string, (...args: unknown[]) => unknown>
    const calls: unknown[] = []
    return new Proxy(q, { get(target, key: string, self) {
      const fn = target[key]
      if (typeof fn !== 'function') return fn
      return (...args: unknown[]) => {
        if (key === 'then' || key === 'maybeSingle') { io.reads.push(`${table}:${JSON.stringify(calls)}`); return fn.apply(target, args) }
        calls.push([key, args]); fn.apply(target, args); return self
      }
    } })
  },
  rpc: async () => ({ data: false, error: null }),
} }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/email/manualOperationsMailbox', () => ({ resolveManualMailboxSecret: () => 'synthetic-password' }))
vi.mock('@/lib/inbound-mail/manualSenderVerification', () => ({ verifyManualMailSender: async (source: Uint8Array) => io.verified ? {
  version: 1, status: 'verified', method: 'dkim', raw_sha256: createHash('sha256').update(source).digest('hex'), from_email: 'svar@natbolag.example',
  signing_domain: 'natbolag.example', signed_headers: ['from', 'subject', 'in-reply-to', 'references'], verified_at: '2026-12-31T10:00:00Z' } : { status: 'unverified' } }))
vi.mock('imapflow', async () => ({ ImapFlow: class extends (await import('node:events')).EventEmitter {
  usable = true
  get mailbox() { return { uidValidity: BigInt(7), uidNext: Math.max(0, ...io.letters.map(letter => Number(letter.uid))) + 1 } }
  async connect() {} async logout() {}
  async getMailboxLock() { return { release() {} } }
  async search(query: { seen?: boolean; uid?: string }) {
    if (query.seen === false) return io.letters.filter(letter => !letter.seen).map(letter => letter.uid)
    return io.letters.filter(letter => Number(letter.uid) >= Number(query.uid!.split(':')[0])).map(letter => letter.uid)
  }
  async fetchOne(uid: string) {
    io.fetched.push(Number(uid))
    if (io.dropConnection.has(Number(uid))) { this.usable = false; throw new Error('connection closed') }
    if (io.broken.has(Number(uid))) throw new Error('synthetic unreadable letter')
    return io.letters.find(letter => String(letter.uid) === uid) ?? false
  }
  async messageFlagsAdd(uid: number) { const letter = io.letters.find(row => row.uid === uid); if (letter) letter.seen = true }
} }))

import { ingestManualInboundEmail, type ManualInboundEmail } from '@/lib/inbound-mail/manualInboundIngestion'
import { runManualInboundMailEngine } from '@/lib/inbound-mail/manualMailboxPoller'

const start = new Date('2026-12-31T10:00:00Z')
const raw = (uid: number, body = `Svar ${uid}`) => Buffer.from(`From: svar@natbolag.example\r\nSubject: Fraga ${uid}\r\nMessage-ID: <brev-${uid}@natbolag.example>\r\nContent-Type: text/plain\r\n\r\n${body}`)
const letter = (uid: number, body?: string): Row => ({ uid, internalDate: start, source: raw(uid, body), envelope: { messageId: `<brev-${uid}@natbolag.example>`, subject: `Fraga ${uid}`,
  from: [{ address: 'svar@natbolag.example' }], to: [{ address: 'post@example.test' }] } })
const mailbox = () => io.db.tables.manual_communication_mailboxes[0]
const stored = () => io.db.tables.manual_inbound_messages
const round = async (minutes = 5) => { vi.setSystemTime(new Date(Date.now() + minutes * 60_000)); io.fetched = []; return runManualInboundMailEngine() }

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(start); vi.stubEnv('MANUAL_MAIL_AI_ENABLED', '0')
  io.letters = []; io.broken = new Set(); io.dropConnection = new Set(); io.fetched = []; io.reads = []; io.verified = true
  io.db = createFakeDb({ manual_communication_mailboxes: [{ id: 'mailbox-1', company_id: null, environment: 'production', is_active: true, is_verified: true,
    imap_host: 'imap.example.test', imap_username: 'post@example.test', from_email: 'post@example.test', last_polled_at: null, poll_interval_minutes: 5, locked_at: null, metadata: {} }],
  manual_inbound_messages: [], inbound_operation_events: [], grid_owner_information_requests: [], grid_owner_contact_channels: [], platform_actor_contacts: [],
  customers: [], customer_sites: [], metering_points: [], manual_email_outbox: [], communication_log_events: [] })
  const db = io.db.client as { from: (table: string) => Record<string, unknown> }, from = db.from
  db.from = table => { const q = from(table); q.not = () => q; const eq = q.eq as (c: string, v: unknown) => unknown
    q.eq = (c: string, v: unknown) => c === 'metadata' && typeof v === 'string' ? (isDeepStrictEqual(mailbox().metadata, JSON.parse(v)) ? q : eq('id', 'none')) : eq(c, v)
    const or = q.or as (e: string) => unknown
    q.or = (e: string) => { or(e.replace(/(locked_at\.lt\.)(.*)$/, '$1"$2"')); return q }
    return q }
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('OPS-048: ett brev i taget', () => {
  it('tar det viktiga brevet efter ett oläsbart i samma varv och visar felet utan att kalla varvet lyckat', async () => {
    await round()
    const success = mailbox().last_successful_poll_at
    io.letters = [letter(10), letter(11), letter(12)]; io.broken.add(10)
    const result = await round()
    expect(result).toMatchObject({ fetched: 2, ingested: 2, deadLettered: 0 })
    expect(result.errors).toHaveLength(1)
    expect(stored().map(row => row.subject)).toEqual(['Fraga 11', 'Fraga 12'])
    expect(mailbox().last_successful_poll_at).toBe(success)
    expect(mailbox().last_error).toMatch(/^Brev som inte kunde läsas in: 1\b.*10/)
  })
  it('försöker igen med det brevet även när det är markerat som läst och senare brev är klara', async () => {
    await round()
    io.letters = [letter(10), letter(11)]; io.broken.add(10)
    await round()
    io.letters[0].seen = true; io.broken.clear(); io.letters.push(letter(12))
    expect(await round()).toMatchObject({ ingested: 2, errors: [] })
    expect(stored().map(row => row.subject).sort()).toEqual(['Fraga 10', 'Fraga 11', 'Fraga 12'])
    expect(mailbox().last_error).toBeNull()
    expect(mailbox().last_successful_poll_at).toBe(new Date().toISOString())
  })
  it('sparar datum och avsändare medan brevet saknas och tar bort dem när det är inläst', async () => {
    await round()
    io.letters = [letter(10)]
    const real = io.db.client.from
    io.db.client.from = table => { if (table === 'manual_inbound_messages') throw new Error('synthetic storage failure'); return real(table) }
    expect((await round()).errors).toHaveLength(1)
    expect(Object.values((mailbox().metadata as { message_attempts: Record<string, unknown> }).message_attempts)).toEqual([
      expect.objectContaining({ uid: 10, sender: 'svar@natbolag.example', received_at: start.toISOString() })])
    io.db.client.from = real
    await round()
    expect(JSON.stringify(mailbox().metadata)).not.toContain('svar@natbolag.example')
  })
  it('ger upp de täta omtagen efter fem försök men behåller brevet, visar det och prövar igen nästa dygn', async () => {
    await round()
    io.letters = [letter(10)]; io.broken.add(10)
    for (let attempt = 0; attempt < 4; attempt++) expect((await round()).deadLettered).toBe(0)
    expect((await round()).deadLettered).toBe(1)
    expect(await round()).toMatchObject({ errors: [] })
    expect(io.fetched).toEqual([])
    expect(mailbox().last_error).toMatch(/10/)
    io.broken.clear()
    expect(await round(24 * 60)).toMatchObject({ ingested: 1, errors: [] })
    expect(stored()).toHaveLength(1)
    expect(mailbox().last_error).toBeNull()
  })
  it('avslutar varvet när allt faller, så att ett driftavbrott inte förbrukar alla brevens försök', async () => {
    await round()
    io.letters = [10, 11, 12, 13, 14].map(uid => letter(uid)); io.letters.forEach(row => io.broken.add(Number(row.uid)))
    await round()
    expect(io.fetched).toEqual([10, 11, 12])
    io.broken.clear()
    await round()
    expect(stored()).toHaveLength(5)
  })
  it('ett brev som bryter förbindelsen räknas och står inte i vägen nästa varv', async () => {
    await round()
    io.letters = [letter(10), letter(11)]; io.dropConnection.add(10)
    await round()
    expect(io.fetched).toEqual([10])
    expect(await round()).toMatchObject({ ingested: 1 })
    expect(stored().map(row => row.subject)).toEqual(['Fraga 11'])
  })
  it('nya brev går före gamla omtag när varvet är fullt, men omtagen får alltid plats', async () => {
    vi.stubEnv('MANUAL_INBOUND_MESSAGE_LIMIT_PER_MAILBOX', '4')
    await round()
    io.letters = [letter(10), letter(11)]; io.broken = new Set([10, 11])
    await round()
    io.letters.push(...[20, 21, 22, 23, 24].map(uid => letter(uid)))
    await round()
    expect(io.fetched).toEqual([20, 21, 10, 11])
  })
  it('motprov: ett varv utan fel är lyckat', async () => {
    io.letters = [letter(10)]
    expect(await round()).toMatchObject({ ingested: 1, errors: [] })
    expect(mailbox()).toMatchObject({ last_error: null, last_successful_poll_at: new Date().toISOString(), locked_at: null })
  })
})

describe('OPS-049: samma brev via två kanaler', () => {
  const webhook = (uid: number, patch: Partial<ManualInboundEmail> = {}): ManualInboundEmail => ({ mailbox: 'post@example.test', mailboxCompanyId: null, fromEmail: 'Svar <svar@natbolag.example>',
    subject: `Fraga ${uid}`, bodyText: `Svar ${uid}`, providerMessageId: `<brev-${uid}@natbolag.example>`, attachments: [], references: [], ...patch })
  const viaImap = async (uid: number, body?: string) => { io.letters = [letter(uid, body)]; return round() }

  it('webhook först, verifierad hämtning sedan: ett ärende som får det verifierade underlaget', async () => {
    const first = await ingestManualInboundEmail(webhook(10))
    expect(first.processingState).toBe('needs_review')
    await viaImap(10)
    expect(stored()).toHaveLength(1)
    expect(stored()[0]).toMatchObject({ id: first.inboundId, extracted_payload: { sender_verification: { status: 'verified' } } })
    expect(stored()[0].correlation_evidence).not.toHaveProperty('source_collision')
  })
  it('verifierad hämtning först, webhook sedan: det sparade ärendet ändras inte av den osäkra kopian', async () => {
    await viaImap(10)
    const before = JSON.stringify(stored())
    expect((await ingestManualInboundEmail(webhook(10))).inboundId).toBe(stored()[0].id)
    expect(JSON.stringify(stored())).toBe(before)
  })
  it('samma brev-id utan vinkelparenteser är samma brev', async () => {
    await viaImap(10)
    await ingestManualInboundEmail(webhook(10, { providerMessageId: 'brev-10@natbolag.example' }))
    expect(stored()).toHaveLength(1)
  })
  it.each([['text', { bodyText: 'Annan uppgift' }], ['avsändare', { fromEmail: 'annan@natbolag.example' }], ['ämne', { subject: 'Annat' }],
    ['bilaga', { attachments: [{ filename: 'a.txt', contentType: 'text/plain', text: 'Villkor' }] }], ['bolag', { mailboxCompanyId: 'bolag-b' }]])('motprov: annan %s med samma brev-id hålls isär för granskning', async (_name, patch) => {
    await viaImap(10)
    const result = await ingestManualInboundEmail(webhook(10, patch as Partial<ManualInboundEmail>))
    expect(result).toMatchObject({ processingState: 'needs_review', companyId: null })
    expect(stored()).toHaveLength(2)
    expect(stored()[1].correlation_evidence).toMatchObject({ source_collision: true })
  })
  it('motprov: samma brev till två bolags brevlådor blir två ärenden', async () => {
    await ingestManualInboundEmail(webhook(10, { mailbox: 'a@example.test', mailboxCompanyId: 'bolag-a' }))
    await ingestManualInboundEmail(webhook(10, { mailbox: 'b@example.test', mailboxCompanyId: 'bolag-b' }))
    expect(stored()).toHaveLength(2)
  })
  it('ett bolagskopplat ärende flyttas inte av en senare kopia', async () => {
    await ingestManualInboundEmail(webhook(10))
    Object.assign(stored()[0], { company_id: 'bolag-a', resolution_status: 'matched', processing_state: 'needs_review' })
    const before = JSON.stringify(stored())
    await viaImap(10)
    expect(JSON.stringify(stored())).toBe(before)
  })
  it('de två matchningsstegen gör inget uppslag två gånger', async () => {
    Object.assign(io.letters, [])
    io.db.tables.grid_owner_information_requests = []
    io.letters = [{ ...letter(10), source: Buffer.from('From: svar@natbolag.example\r\nSubject: Re: GX-FIR-ABCDEF12\r\nIn-Reply-To: <ut-1@example.test>\r\nContent-Type: text/plain\r\n\r\nSe svar.'),
      envelope: { ...(letter(10).envelope as Row), subject: 'Re: GX-FIR-ABCDEF12' } }]
    io.reads = []
    await round()
    const lookups = io.reads.filter(read => /^(grid_owner_information_requests|manual_email_outbox|communication_log_events|customer_sites|metering_points|customers|grid_owner_contact_channels|platform_actor_contacts):/.test(read))
    expect(lookups.length).toBeGreaterThan(4)
    expect(lookups.filter((read, index) => lookups.indexOf(read) !== index)).toEqual([])
  })
})
