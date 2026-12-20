import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { utiltsErrGatewayFixture } from './helpers/utiltsErrGatewayFixture'
import { seedOriginalMailboxNative } from '../scripts/helpers/originalMailboxNative'

vi.mock('@/lib/ediel/inbound/receptions', () => ({ recordInboundReception: vi.fn() }))
vi.mock('@/lib/inbound-mail/inboundStatusUpdater', () => ({ createParseResult: async () => randomUUID() }))

const literal = (value: unknown) => "'" + String(value).replaceAll("'", "''") + "'"
const companyId = randomUUID()
const input = {
  companyId, environment: 'test' as const, smtpFrom: 'esco-native@example.invalid',
  raw: utiltsErrGatewayFixture({ company: companyId, transactions: [{ reference: 'MAIL-1', outcome: 'accepted' }] }).raw_payload!,
  reuseCompanyMailbox: true,
}

it('retains one own ESCO mailbox but distinct received messages and parses', async () => {
  const boxes: string[] = []
  const sql = <T>(statement: string): T => (statement.startsWith('SELECT') ? boxes : undefined) as T
  const first = await seedOriginalMailboxNative(sql, literal, input)
  boxes.push(first.mailboxId)
  const second = await seedOriginalMailboxNative(sql, literal, { ...input, raw: input.raw.replaceAll('MAIL-1', 'MAIL-2') })
  expect(second.mailboxId).toBe(first.mailboxId)
  expect(second.inboundEmailMessageId).not.toBe(first.inboundEmailMessageId)
  expect(second.parseResultId).not.toBe(first.parseResultId)
  expect(second.sourcePayloadHash).not.toBe(first.sourcePayloadHash)
})

it('rejects ambiguous ESCO mailbox registrations before storing a new message', async () => {
  const writes: string[] = []
  const sql = <T>(statement: string): T => {
    if (statement.startsWith('SELECT')) return [randomUUID(), randomUUID()] as T
    writes.push(statement)
    return undefined as T
  }
  await expect(seedOriginalMailboxNative(sql, literal, input)).rejects.toThrow('native_ambiguous_company_mailbox')
  expect(writes).toEqual([])
})
