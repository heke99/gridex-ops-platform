import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport/index.part-2'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
const mailboxGate = vi.hoisted(() => ({active:true,replyTo:'sender@example.invalid'}))
const ackRoute = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/config', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/config')>(), resolveQueuedEdielAckRoute:ackRoute,
}))
const av07 = vi.hoisted(() => ({ check: vi.fn(), profile:vi.fn(), fence: vi.fn(), repair: vi.fn() }))
vi.mock('@/lib/ediel/flows/utiltsSupplierRequest', () => ({ assertSealedE73Agreement: av07.check }))
vi.mock('@/lib/ediel/transport/acceptedProjectionRepair', () => ({ repairAcceptedEdielMessageProjection: av07.repair }))
vi.mock('@/lib/ediel/testing/negativeFixtureAuthority', () => ({ resolveSourceQualifiedNegativeFixtureForMessage: async () => null }))
vi.mock('@/lib/ediel/rulebook/sendGuards', () => ({ assertRegistryRulebookAllowsSend: async () => null }))
vi.mock('@/lib/ediel/core/sourceRulePackEvidence', () => ({ captureEdielSourceRulePackEvidence: async () => null }))
vi.mock('@/lib/ediel/sources/correctionOutboundDispatch', () => ({ sendCorrectionFencedEmail: av07.fence }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: async () => {}, getEdielRouteProfileByCommunicationRouteId:av07.profile }))
vi.mock('@/lib/ediel/transport/smtpFromMailbox', () => ({
  resolveBoundAckSmtpFrom: async () => {
    if (!mailboxGate.active) throw Error('ediel_original_mailbox_smtp_custody_required')
    return {from:'sender@example.invalid',source:'mailbox'}
  },
  resolveEdielSmtpFrom: async () => ({ from: 'sender@example.invalid', source: 'configured_default' }),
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

describe('bound APERAK at the final SMTP gate', () => {
  afterEach(() => {
    mailboxGate.active = true
    mailboxGate.replyTo = 'sender@example.invalid'
  })
  it.each(['unchanged','profile','certificate','tls','to','from','source','sameSet','rotated','removed','replaced','revoked','replyChanged','rawReply','attachmentReply','attachmentOk','attachmentChanged','attachmentMissing'] as const)(
    'checks the actual envelope and the fresh route after packaging: %s', async fault => {
      attempt.accepted.mockReset().mockResolvedValue(null)
      attempt.route.mockReset().mockResolvedValue({})
      mailboxGate.active = true
      mailboxGate.replyTo = 'returns@example.invalid'
      const attachment = fault.startsWith('attachment')
      const encrypted = ['sameSet','rotated','removed','replaced'].includes(fault)
      const leaf = (id:string,hex:string) => ({id,serialNumber:'01',publicCertificatePem:'synthetic',fingerprintSha256:hex.repeat(64)})
      const primary = leaf('cert','a')
      let recipients = [primary,leaf('second','b')]
      selectRecipient.mockReset().mockImplementation(async () => ({...primary,raw:{},recipientCertificates:recipients}))
      const profile = {id:'profile',metadata:{bilateralSmimeException:encrypted},transport_security_mode:encrypted ? 'encrypted' : 'unencrypted',tls_required:true,receiver_certificate_id:'cert'}
      ackRoute.mockReset().mockImplementation(async () => ({profile:{...profile}}))
      const row = {
        id:'m',company_id:'a',environment:'test',direction:'outbound',communication_route_id:'route',
        route_profile_id:'profile',related_message_id:'source',message_standard:'edifact',
        message_family:'APERAK',message_code:'APERAK',sender_email:'sender@example.invalid',
        mailbox:'sender@example.invalid',receiver_email:'one@example.invalid',
        raw_payload:"UNB+UNOC:3+1+2+261214:1200+I'UNH+1+APERAK:D:04A:UN:E5SE5A'BGM+312+M'UNT+3+1'UNZ+1+I'",
      } as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0]
      const provider = vi.fn()
      av07.fence.mockReset().mockImplementation(async input => {
        if (fault==='rotated') recipients = [primary,leaf('second','c')]
        if (fault==='removed') recipients = [primary]
        if (fault==='replaced') recipients = [primary,leaf('other','b')]
        if (fault==='sameSet') recipients = [...recipients].reverse()
        if (fault==='profile') profile.id='other'
        if (fault==='certificate') profile.receiver_certificate_id='new'
        if (fault==='tls') profile.tls_required=false
        if (fault==='source') row.related_message_id='other'
        if (fault==='revoked') mailboxGate.active=false
        if (fault==='replyChanged') mailboxGate.replyTo='changed@example.invalid'
        if (fault==='rawReply') {
          const raw = input.raw.toString('latin1')
          expect(raw).toContain('Reply-To: returns@example.invalid')
          input.raw = Buffer.from(raw.replace('returns@example.invalid','changed@example.invalid'),'latin1')
        }
        await input.finalProviderGate?.({
          ...(attachment ? {mode:'attachment',attachments:fault==='attachmentMissing' ? [] : input.attachments.map((a:{content:Buffer}) => ({...a, content:undefined,contentBase64:fault==='attachmentChanged' ? 'Yg==' : a.content.toString('base64')})),replyTo:fault==='attachmentReply' ? 'changed@example.invalid' : 'returns@example.invalid'}
            : {mode:'raw',rawBase64:input.raw.toString('base64')}),
          to:fault==='to' ? 'other@example.invalid' : input.to,
          from:fault==='from' ? 'other@example.invalid' : 'sender@example.invalid',
        })
        provider()
        throw Error('synthetic provider boundary')
      })
      const allowed = fault==='unchanged' || fault==='sameSet' || fault==='attachmentOk'
      await expect(sendEdielMessageViaSmtp(row,{actorUserId:'staff',smtpMimeMode:attachment ? 'nodemailer-attachment' : undefined})).rejects.toThrow(
        fault==='revoked' ? 'ediel_original_mailbox_smtp_custody_required' : allowed ? 'synthetic provider boundary' : 'ediel_ack_transport_binding_changed')
      expect(av07.fence).toHaveBeenCalledOnce()
      expect(provider).toHaveBeenCalledTimes(allowed ? 1 : 0)
      expect(selectRecipient).toHaveBeenCalledTimes(encrypted ? 3 : 0)
    })
})
