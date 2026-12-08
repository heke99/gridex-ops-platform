// ediel-defect: G2-D-TENANT-ACK-OMBUD
// The certificate that decrypted an S/MIME mail (a company-bound
// ediel_certificates row, or EDIEL_SMIME_CERT_COMPANY_ID) proves which key
// opened it, not which tenant the EDIFACT inside belongs to. A platform-shared
// mailbox stores such mail without a company; only the EDIFACT resolver decides.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ stored: [] as Array<Record<string, unknown>>, payloads: [] as Array<Record<string, unknown>>,
  smimeCalls: [] as Array<Record<string, unknown>> }))
const CERT_COMPANY = '00000000-0000-4000-8000-0000000000b1'
vi.mock('@/lib/ediel/aiBiPersonalDataStorage', () => ({ requireAiBiPersonalDataStorage: async () => null }))
vi.mock('@/lib/ediel/transport/smime', () => ({ unpackInboundSmimeIfNeeded: async (input: Record<string, unknown>) => {
  io.smimeCalls.push(input)
  return { detected: true, securityStatus: 'decrypted', encryptedPayloadRef: 'inbound-smime://fixture', validationError: null,
    decryptedText: "Content-Type: text/plain\r\n\r\nUNB+UNOC:3+99903:14+21660:14+261201:1000+NOI0001'UNH+1+CONTRL:2:2:UN'UCI+GXI0001+21660:14+99903:14+1'UNT+3+1'UNZ+1+NOI0001'",
    // The key that opened the mail is registered to one company.
    matchedCompanyId: '00000000-0000-4000-8000-0000000000b1', matchedCertificateId: 'cert-x', matchedOwnerEdielId: '21660',
    matchedOwnerSubaddress: null, recipientFingerprint: 'f'.repeat(64), recipientSerialNumber: '01', evidence: null }
} }))
vi.mock('@/lib/inbound-mail/edielInboundProcessor', () => ({ processInboundEmailMessage: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    if (table !== 'ediel_message_payloads') throw new Error(`unexpected_table_${table}`)
    return { insert: async (row: Record<string, unknown>) => { io.payloads.push(row); return { error: null } } }
  },
  rpc: async (name: string, args: { p_message: Record<string, unknown> }) => {
    if (name !== 'gridex_store_verified_imap_intake_v1') throw new Error(`unexpected_rpc_${name}`)
    io.stored.push(args.p_message)
    return { data: { id: `mail-${io.stored.length}`, deduped: false }, error: null }
  },
} }))

import { storeMailboxFetchMessage } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import type { EdielMailboxRow } from '@/lib/inbound-mail/edielMailboxPoller.part-1'

const sharedMailbox = { id: 'mb-shared', company_id: null, environment: 'production', metadata: { scope: 'platform_shared' } } as unknown as EdielMailboxRow
const companyMailbox = { id: 'mb-company', company_id: '00000000-0000-4000-8000-0000000000c1', environment: 'production', metadata: {} } as unknown as EdielMailboxRow
const encrypted = Buffer.from('Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name=smime.p7m\r\n\r\nMIAGCSqGSIb3DQEHA6CAMIACAQAx')
const store = (mailbox: EdielMailboxRow, uid: number) => storeMailboxFetchMessage({ mailbox,
  message: { uid, source: encrypted, envelope: { subject: 'Ediel' }, internalDate: new Date('2026-12-01T10:00:00Z') },
  transport: { accountScope: 'a'.repeat(64), folder: 'INBOX', uidValidity: 1 } })

beforeEach(() => { io.stored = []; io.payloads = []; io.smimeCalls = [] })

it('a platform-shared mailbox stores mail decrypted by a company-bound certificate without a tenant', async () => {
  await store(sharedMailbox, 1)
  expect(io.smimeCalls).toEqual([expect.objectContaining({ companyId: null })])
  expect(io.stored).toHaveLength(1)
  expect(io.stored[0]).toMatchObject({ company_id: null, observed_mailbox_company_id: null, dedupe_scope: 'mailbox_only' })
  // The payload trail keeps the certificate as evidence only.
  expect(io.payloads).toEqual([expect.objectContaining({ company_id: null, security_status: 'decrypted',
    metadata: expect.objectContaining({ matchedCompanyId: CERT_COMPANY, matchedCertificateId: 'cert-x' }) })])
})

it('a company-owned mailbox keeps its own company, never the certificate company', async () => {
  await store(companyMailbox, 2)
  expect(io.stored[0]).toMatchObject({ company_id: companyMailbox.company_id })
  expect(io.payloads[0]).toMatchObject({ company_id: companyMailbox.company_id })
})
