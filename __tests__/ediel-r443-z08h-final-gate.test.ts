// r443: C01, C05, C02, C03, C04, C06, C07, C08
// Z08H: avbrottsprövningen och efterhandskontrollen läses om i finalProviderGate, omedelbart
// före leverantören, på samma sätt som Z01, Z03 och skyddade kunder.
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport/index.part-2'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const registrations = vi.hoisted(() => [] as Array<{company_id: string | null, email_address: string, is_shared_platform_mailbox: boolean}>)
vi.mock('@/lib/supabase/service', () => {
  const originals = new Map<string, Blob>()
  return { supabaseService: {
    rpc: async (name:string) => name === 'gridex_ediel_ops04_controlled_flow_probe_v1'
      ? {data:{companyId:'a',environment:'test',messageId:'m',controlled:false},error:null} : {error:null},
    storage: { from: () => ({
      upload: async (path: string, data: Buffer) => {
        if (originals.has(path)) throw new Error('duplicate storage key')
        originals.set(path, new Blob([new Uint8Array(data)]))
        return { error: null }
      },
      download: async (path: string) => ({ data: originals.get(path) }),
    }) },
    from: (table: string) => {
      if (table === 'ediel_mailboxes') return {
        select() { return this }, eq() { return this }, ilike() { return this }, limit() { return this },
        or: async () => ({ data: registrations, error: null }),
      }
      if (table === 'ediel_message_payloads') {
        return { insert: (row: { company_id: string }) => ({
          select: () => ({ single: async () => ({ data: { id: row.company_id } }) }),
        }) }
      }
      if (table !== 'ediel_messages') throw new Error(table)
      const match: Record<string, string> = {}
      return {
        select() { return this },
        eq(key: string, value: string) { match[key] = value; return this },
        maybeSingle: async () => ({ data: { ...match, direction: 'outbound' } }),
      }
    },
  } }
})

const attempt = vi.hoisted(() => ({ route: vi.fn(), accepted: vi.fn() }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: attempt.accepted }))
vi.mock('@/lib/ediel/production/sendValidationSources', () => ({ readFreshEdielSendValidationSources: attempt.route }))
vi.mock('@/lib/ediel/transport/productionRecipient', () => ({ assertNoConfiguredPortalRecipient: vi.fn() }))
vi.mock('@/lib/ediel/utilts/positiveAckAuthority', () => ({assertUtiltsPositiveAckAuthorityForSend:async () => {}}))
// These tests exercise the transport gates only. No real CMS or SMTP I/O.
const selectRecipient = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/security/outboundRecipientCertificate')>(),
  resolveOutboundRecipientCertificate:selectRecipient,
}))
vi.mock('@/lib/ediel/security/crl/crlSendGate', () => ({assertCrlAllowsEncryptedSend:async () => {}}))
vi.mock('@/lib/ediel/transport/cmsRecipientSet', () => ({inspectCmsRecipientCertificateSet:() => ({expectedReceiverPresent:true})}))
const mailboxGate = vi.hoisted(() => ({onLookup:vi.fn(),active:true,replyTo:'sender@example.invalid'}))
const av07 = vi.hoisted(() => ({ check: vi.fn(), profile:vi.fn(), fence: vi.fn(), repair: vi.fn() }))
vi.mock('@/lib/ediel/flows/utiltsSupplierRequest', () => ({ assertSealedE73Agreement: av07.check }))
vi.mock('@/lib/ediel/transport/acceptedProjectionRepair', () => ({ repairAcceptedEdielMessageProjection: av07.repair }))
vi.mock('@/lib/ediel/testing/negativeFixtureAuthority', () => ({ resolveSourceQualifiedNegativeFixtureForMessage: async () => null }))
vi.mock('@/lib/ediel/rulebook/sendGuards', () => ({ assertRegistryRulebookAllowsSend: async () => null }))
vi.mock('@/lib/ediel/core/sourceRulePackEvidence', () => ({ captureEdielSourceRulePackEvidence: async () => null }))
vi.mock('@/lib/ediel/sources/correctionOutboundDispatch', () => ({ sendCorrectionFencedEmail: av07.fence }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: async () => {}, getEdielRouteProfileByCommunicationRouteId:av07.profile }))
vi.mock('@/lib/ediel/transport/smtpFromMailbox', () => ({
  resolveEdielSmtpFrom: async () => {
    mailboxGate.onLookup()
    return { from: 'sender@example.invalid', source: 'configured_default' }
  },
  raiseSmtpFromFallbackAlarm: async () => false,
}))
vi.mock('@/lib/ediel/mailReadiness', () => ({
  assertEdielSmtpReadiness: () => ({ from: 'sender@example.invalid', replyTo: mailboxGate.replyTo, provider: 'test' }),
}))
vi.mock('@/lib/ediel/transport/index.part-1', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/transport/index.part-1')>(),
  assertRouteTransportSecurity: async () => {},
  storeTransportPayloadSnapshot: async () => {},
  encryptSmimeEnvelopedData: async () => Buffer.from('synthetic'),
  inspectCmsRecipientInfo: async () => ({expectedReceiverPresent:true,serialNumbers:['01']}),
}))

const z08h = vi.hoisted(() => ({ qualify: vi.fn() }))
vi.mock('@/lib/ediel/production/bilateralProdatOutboundDraft', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/production/bilateralProdatOutboundDraft')>(),
  qualifyPersistedBilateralProdatOutboundOriginal: z08h.qualify,
}))

describe('Z08H i transportens sista kontroll före leverantören', () => {
  const reference = 'H' + '0'.repeat(32)
  const z08h25 = `UNB+UNOC:3+12345:14+54321:14+261001:1200+I'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z08+${reference}+9'LIN+1++735123456789012345:::9'CCI++Z13'CAV+Z25'RFF+LI:${reference}'UNT+7+M'UNZ+1+I'`
  const message = (raw_payload: string, message_code = 'Z08') => ({
    id: 'm', communication_route_id: 'route', company_id: 'a', environment: 'test', receiver_email: 'one@example.invalid',
    direction: 'outbound', message_standard: 'edifact', message_family: 'PRODAT', message_code, raw_payload, created_by: 'creator',
    parsed_payload: { bilateralCapabilityVerified: true },
  } as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0])
  const binding = (input: { to: string; raw?: Buffer; attachments?: {content: Buffer}[] }) => ({
    to: input.to, from: 'sender@example.invalid',
    ...(input.raw ? { mode: 'raw', rawBase64: input.raw.toString('base64') } : {
      mode: 'attachment', replyTo: mailboxGate.replyTo,
      attachments: input.attachments?.map(a => ({ ...a, content: undefined, contentBase64: a.content.toString('base64') })),
    }),
  })
  let gateEntered = 0
  beforeEach(() => {
    gateEntered = 0
    attempt.accepted.mockReset().mockResolvedValue(null)
    attempt.route.mockReset().mockResolvedValue({})
    av07.profile.mockReset().mockResolvedValue({ id: 'profile', receiver_certificate_id: 'cert' })
    av07.fence.mockReset().mockImplementation(async input => {
      gateEntered += 1
      await input.finalProviderGate?.(binding(input))
      throw new Error('synthetic provider boundary')
    })
    z08h.qualify.mockReset().mockResolvedValue({ qualification: {} })
  })

  it('läser om behörigheten med samma meddelande och utförare inne i den sista kontrollen', async () => {
    const row = message(z08h25)
    await expect(sendEdielMessageViaSmtp(row, { actorUserId: 'staff' })).rejects.toThrow('synthetic provider boundary')
    expect(gateEntered).toBe(1)
    expect(z08h.qualify).toHaveBeenLastCalledWith(row, 'staff')
    expect(z08h.qualify.mock.invocationCallOrder.at(-1)).toBeGreaterThan(av07.fence.mock.invocationCallOrder[0])
  }, 30_000)

  it.each([
    'betalningsstatus_andrad_efter_provning', 'kundarende_efter_provning', 'C05_klagomal_obesvarat | C05_tvistlosning_pagar',
    'efterhandskontroll_kunde_inte_lasas',
  ])('en spärr som uppstår efter kön och före leverantören stoppar sändningen: %s', async gaps => {
    let calls = 0
    // Tidigare kontroller godkänns; den sista, i finalProviderGate, ser ändringen.
    z08h.qualify.mockImplementation(async () => {
      calls += 1
      if (gateEntered > 0) throw new Error(gaps)
      return { qualification: {} }
    })
    const deliver = vi.fn()
    av07.fence.mockImplementationOnce(async input => {
      gateEntered += 1
      await input.finalProviderGate(binding(input))
      deliver()
    })
    await expect(sendEdielMessageViaSmtp(message(z08h25), { actorUserId: 'staff' })).rejects.toThrow(gaps)
    expect(deliver).not.toHaveBeenCalled()
    expect(calls).toBeGreaterThan(0)
  }, 30_000)

  it('Z08 LK och andra PRODAT får ingen Z08H-kontroll', async () => {
    for (const raw of [z08h25.replace("CAV+Z25'", "CAV+Z23'"), z08h25.replace("CCI++Z13'CAV+Z25'", '')]) {
      z08h.qualify.mockClear()
      gateEntered = 0
      await expect(sendEdielMessageViaSmtp(message(raw), { actorUserId: 'staff' })).rejects.toThrow('synthetic provider boundary')
      expect(gateEntered).toBe(1)
      expect(z08h.qualify.mock.invocationCallOrder.filter(order => order > av07.fence.mock.invocationCallOrder.at(-1)!)).toEqual([])
    }
  }, 30_000)
})
