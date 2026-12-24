import { inferEdielFileName } from '@/lib/ediel/classify'
import { AI_LIST_FORMAT_VERSION } from '@/lib/ediel/aiListFormat'
import { buildInnerEdifactMimeForSmime, buildSinglePartEdielBase64Mime, sanitizeMimeToken } from '@/lib/ediel/transport/index.part-1'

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
      if (table === 'customers') return { select: () => ({ eq: (tenantKey: string, company: string) => ({
        or: (filter: string) => ({ limit: async () => cards(tenantKey, company, filter) }),
      }) }) }
      if (table === 'customer_protected_identities') {
        return { select: (column: string) => ({
          eq: (tenantKey: string, company: string) => {
            expect(tenantKey).toBe('company_id')
            return { in: (key: string, ids: string[]) => ({
              is: (state: string, value: null) => ({ limit: () => protection(company,table,column,key,ids,state,value) }),
            }), eq: (key: string, customer: string) => ({
              is: (state: string, value: null) => ({
                limit: (cap: number) => protection(company,table,column,key,customer,state,value,cap),
              }),
            }) }
          },
        }) }
      }
      if (table === 'customer_contracts' || table === 'supplier_switch_requests') {
        const scope = {company_id:'a', customer_id:'customer', site_id:'site', metering_point_id:'point', requested_start_date:'2027-01-15'}
        const data = table === 'customer_contracts' ? {...scope,id:'contract',status:'signed',requested_start_mode:'specific_date'}
          : {...scope,id:'switch',grid_owner_id:'owner',customer_contract_id:'contract',status:'queued',lifecycle_blocked:false,outbound_z03_message_id:'m',request_type:'switch',prodat_variant:'L',prodat_reason:'Z22'}
        const filters: Record<string, string> = {}
        return {select(){return this},eq(key:string,value:string){filters[key]=value;return this},async maybeSingle(){
          expect(filters.company_id).toBe(scope.company_id)
          return {data,error:null}
        }}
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
    vi.useRealTimers()
    mailboxGate.active = true
    mailboxGate.replyTo = 'sender@example.invalid'
  })
  it.each(['unchanged','expiresDuringCert','validDuringCert','profile','certificate','tls','to','from','source','sameSet','rotated','removed','replaced','revoked','replyChanged','rawReply','attachmentReply','attachmentOk','attachmentChanged','attachmentMissing'] as const)(
    'checks the actual envelope and the fresh route after packaging: %s', async fault => {
      attempt.accepted.mockReset().mockResolvedValue(null)
      attempt.route.mockReset().mockResolvedValue({})
      mailboxGate.active = true
      mailboxGate.replyTo = 'returns@example.invalid'
      const attachment = fault.startsWith('attachment')
      const timed = fault==='expiresDuringCert' || fault==='validDuringCert'
      const expiry = '2026-12-14T12:00:01.000Z'
      if (timed) vi.useFakeTimers({toFake:['Date'], now: Date.parse(expiry)-2})
      const encrypted = timed || ['sameSet','rotated','removed','replaced'].includes(fault)
      const leaf = (id:string,hex:string) => ({id,serialNumber:'01',publicCertificatePem:'synthetic',fingerprintSha256:hex.repeat(64)})
      const primary = leaf('cert','a')
      let recipients = [primary,leaf('second','b')]
      selectRecipient.mockReset().mockImplementation(async () => ({...primary,raw:{},recipientCertificates:recipients}))
      const profile = {id:'profile',direction:'outbound',valid_from:null,valid_to:timed ? expiry : null,metadata:{bilateralSmimeException:encrypted},transport_security_mode:encrypted ? 'encrypted' : 'unencrypted',tls_required:true,receiver_certificate_id:'cert'}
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
        // Advance only during the last recipient lookup. The route and keys stay identical.
        if (timed) selectRecipient.mockImplementationOnce(async () => {
          vi.setSystemTime(Date.parse(expiry) - (fault==='validDuringCert' ? 1 : 0))
          return {...primary,raw:{},recipientCertificates:recipients}
        })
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
      const allowed = fault==='validDuringCert' || fault==='unchanged' || fault==='sameSet' || fault==='attachmentOk'
      await expect(sendEdielMessageViaSmtp(row,{actorUserId:'staff',smtpMimeMode:attachment ? 'nodemailer-attachment' : undefined})).rejects.toThrow(
        fault==='revoked' ? 'ediel_original_mailbox_smtp_custody_required' : allowed ? 'synthetic provider boundary' : 'ediel_ack_transport_binding_changed')
      expect(av07.fence).toHaveBeenCalledOnce()
      expect(provider).toHaveBeenCalledTimes(allowed ? 1 : 0)
      expect(selectRecipient).toHaveBeenCalledTimes(encrypted ? 3 : 0)
    })
})
// R44.3 AV05 and R10. A lone own Z03 with Z25 goes on to the agreement check in z03StartAuthority
// (ediel-r4456-z03h-agreement.test.ts). Z04, Z05 and mixed messages with Z25 are always stopped here.
it.each([
  ['Z03', 'Z25', false], ['Z04', 'Z25', true], ['Z05', 'Z25', true],
  ['Z08', 'Z25', false], ['Z03', 'Z22', false], ['Z03', 'Z23', false], ['Z03', 'Z24', false],
  ['Z03', 'Z22\'LIN+2\'CCI++Z13\'CAV+Z25', true],
  ['Z03', "Z25'UNT+6+1'UNH+2+PRODAT:D:97A:UN:E2SE7A'BGM+Z08+N'LIN+1'CCI++Z13'CAV+Z25", true],
  ['Z08', "Z25'UNT+6+1'UNH+2+PRODAT:D:97A:UN:E2SE7A'BGM+Z05+N'LIN+1'CCI++Z13'CAV+Z25", true],
  ['Z03', "Z22'UNT+6+1'UNH+2+PRODAT:D:97A:UN:E2SE7A'BGM+Z08+N'LIN+1'CCI++Z13'CAV+Z25", false],
  ['Z03', "Z22'CCI++Z25'CAV+B79", false],
] as const)('checks AV05 per physical message for %s / %s', async (code, reason, blocked) => {
  attempt.route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
  attempt.accepted.mockReset().mockResolvedValue(null)
  const raw_payload = "UNB+UNOC:3+1+2+261214:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+" +
    code + "+M'LIN+1'CCI++Z13'CAV+" + reason + "'UNT+6+1'UNZ+1+I'"
  const message = { id: 'm', company_id: 'a', environment: 'test', receiver_email: 'one@example.invalid',
    message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z08', raw_payload }
  await expect(sendEdielMessageViaSmtp(message as Parameters<typeof sendEdielMessageViaSmtp>[0],
    { actorUserId: 'staff' })).rejects.toThrow(blocked ? 'AV05' : 'synthetic route boundary')
  expect(attempt.accepted).toHaveBeenCalledOnce()
  expect(attempt.route).toHaveBeenCalledTimes(blocked ? 0 : 1)
})

it.each(['test','production'] as const)('checks queued PRODAT F249 in %s', async environment => {
  attempt.route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
  attempt.accepted.mockReset().mockResolvedValue(null)
  const raw_payload = "UNB+UNOC:3+1+2+261214:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+M'DTM+329:19990101:102'UNT+4+1'UNZ+1+I'"
  const message = { id:'m',company_id:'a',environment,receiver_email:'one@example.invalid',
    message_standard:'edifact',message_family:'PRODAT',message_code:'Z03',raw_payload }
  await expect(sendEdielMessageViaSmtp(message as Parameters<typeof sendEdielMessageViaSmtp>[0],
    {actorUserId:'staff'})).rejects.toThrow(environment === 'test' ? 'synthetic route boundary' : 'F249')
})

vi.mock('@/lib/ediel/transport/sendLock', () => ({assertEdielSendLock:vi.fn()}))
// Only the final gate tests below stand in for the message's own source checks; every other test runs the real ones.
const ownSources = vi.hoisted(() => ({qualified:false}))
vi.mock('@/lib/ediel/production/meteringMethodChangeSource', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/ediel/production/meteringMethodChangeSource')>()
  return {...real, assertMeteringMethodChangeSendSource:async (...args: Parameters<typeof real.assertMeteringMethodChangeSendSource>) =>
    ownSources.qualified ? null : real.assertMeteringMethodChangeSendSource(...args)}
})
vi.mock('@/lib/ediel/production/requestedChangeSource', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/ediel/production/requestedChangeSource')>()
  return {...real, assertRequestedChangeSendSource:async (...args: Parameters<typeof real.assertRequestedChangeSendSource>) =>
    ownSources.qualified ? null : real.assertRequestedChangeSendSource(...args)}
})
vi.mock('@/lib/ediel/testing/tgtReportingPermissionContext', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/ediel/testing/tgtReportingPermissionContext')>()
  return {...real, loadTgtReportingValidationContext:async (...args: Parameters<typeof real.loadTgtReportingValidationContext>) =>
    ownSources.qualified ? undefined : real.loadTgtReportingValidationContext(...args)}
})
vi.mock('@/lib/ediel/production/dateEventContext', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/ediel/production/dateEventContext')>()
  return {...real, loadProdatDateEventValidationContext:async (...args: Parameters<typeof real.loadProdatDateEventValidationContext>) =>
    ownSources.qualified ? undefined : real.loadProdatDateEventValidationContext(...args)}
})
vi.mock('@/lib/ediel/recovery/reportingContext', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/ediel/recovery/reportingContext')>()
  return {...real, loadRecoveryReportingValidationContext:async (...args: Parameters<typeof real.loadRecoveryReportingValidationContext>) =>
    ownSources.qualified ? undefined : real.loadRecoveryReportingValidationContext(...args)}
})
vi.mock('@/lib/ediel/prodat/prodatDeathStatusAuthority', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/ediel/prodat/prodatDeathStatusAuthority')>()
  return {...real, deathStatusSendIssue:(...args: Parameters<typeof real.deathStatusSendIssue>) =>
    ownSources.qualified ? null : real.deathStatusSendIssue(...args)}
})
const protection = vi.hoisted(() => vi.fn())
const cards = vi.hoisted(() => vi.fn<(...scope: string[]) => { data: unknown; error: unknown }>(() => ({data:[],error:null})))
const queuedSwitch = {switch_request_id:'switch',source_operation_id:'switch',customer_id:'customer',
  site_id:'site',metering_point_id:'point',grid_owner_id:'owner'}

it.each(['active','activated','unavailable','clear'])('rechecks ordinary customer export before dispatch: %s', async fault => {
  attempt.accepted.mockReset().mockResolvedValue(null)
  const raw_payload = "UNB+UNOC:3+1+2+261214:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+M'LIN+1'DTM+92:202701150000:203'CCI++Z13'CAV+Z22'UNT+7+1'UNZ+1+I'"
  const row = { id:'m',company_id:'a',environment:'test',direction:'outbound',receiver_email:'one@example.invalid',
    message_standard:'edifact',message_family:'PRODAT',message_code:'Z03',...queuedSwitch,raw_payload }
  attempt.route.mockReset().mockResolvedValue({customerMasterdataContext:{companyId:'a',customerId:'customer',environment:'test',rawPayload:raw_payload}})
  protection.mockReset().mockResolvedValue({data:[],error:null})
  if (fault==='active') protection.mockResolvedValueOnce({data:[{}]})
  if (fault==='unavailable') protection.mockResolvedValueOnce({data:null,error:{}})
  const provider = vi.fn()
  av07.fence.mockReset().mockImplementation(async input => {
    if (fault==='activated') protection.mockResolvedValue({data:[{}]})
    await input.finalProviderGate?.({})
    provider()
    throw Error('synthetic provider boundary')
  })
  await expect(sendEdielMessageViaSmtp(row as Parameters<typeof sendEdielMessageViaSmtp>[0],{actorUserId:'staff'}))
    .rejects.toThrow(fault==='clear' ? 'synthetic provider boundary' : 'prodat_protected_identity_source_required')
  expect(protection).toHaveBeenCalledWith('a','customer_protected_identities','revoked_at,protection_class','customer_id','customer','revoked_at',null,500)
  expect(provider).toHaveBeenCalledTimes(fault==='clear'?1:0)
})

// R19. Z13, Z18 and the AI list carry the ordinary number and name but have no masterdata context.
// Z09 at a death (E34) also carries them, and has no masterdata context either.
it.each([['Z13','active'],['Z18','active'],['Z18','unavailable'],['Z13','clear'],['Z09','active'],['Z09','clear'],['Z08','active'],['AI','active'],['AI','clear']] as const)('holds a queued %s for a protected customer: %s', async (code, fault) => {
  attempt.accepted.mockReset().mockResolvedValue(null)
  attempt.route.mockReset().mockResolvedValue({})
  protection.mockReset().mockResolvedValue(fault === 'active' ? {data:[{}]} : fault === 'unavailable' ? {data:null,error:{}} : {data:[],error:null})
  av07.fence.mockReset()
  const raw_payload = `UNB+UNOC:3+1+2+261214:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${code}+M'LIN+1'NAD+UD+199001011239:SE2:260++X'UNT+5+1'UNZ+1+I'`
  const row = { id:'m',company_id:'a',customer_id:'customer',environment:'test',direction:'outbound',receiver_email:'one@example.invalid',
    ...(code === 'AI' ? {message_standard:'ai_list',message_family:'AI_LIST',message_code:'AI',raw_payload:'AI;synthetic'}
      : {message_standard:'edifact',message_family:'PRODAT',message_code:code,raw_payload}) }
  const sent = sendEdielMessageViaSmtp(row as Parameters<typeof sendEdielMessageViaSmtp>[0],{actorUserId:'staff'})
  if (fault === 'clear') await expect(sent).rejects.not.toThrow('prodat_protected_identity_source_required')
  else await expect(sent).rejects.toThrow('prodat_protected_identity_source_required')
  expect(protection).toHaveBeenCalledWith('a','customer_protected_identities','revoked_at,protection_class','customer_id','customer','revoked_at',null,500)
  expect(av07.fence).not.toHaveBeenCalled()
})

it('refuses an end user message in production that names no customer, and reads nothing for a Z09 without end user data', async () => {
  attempt.accepted.mockReset().mockResolvedValue(null)
  attempt.route.mockReset().mockResolvedValue({})
  protection.mockReset().mockResolvedValue({data:[{}]})
  const send = (environment: string, party: string) => sendEdielMessageViaSmtp({ id:'m',company_id:'a',customer_id:null,environment,direction:'outbound',
    receiver_email:'one@example.invalid',message_standard:'edifact',message_family:'PRODAT',message_code:'Z09',
    raw_payload:`UNB+UNOC:3+1+2+261214:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z09+M'LIN+1'${party}UNT+5+1'UNZ+1+I'` } as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0],{actorUserId:'staff'})
  await expect(send('production', "NAD+UD+199001011239:SE2:260++X'")).rejects.toThrow('ediel_end_user_customer_required')
  await expect(send('production', '')).rejects.not.toThrow('ediel_end_user_customer_required')
  expect(protection).not.toHaveBeenCalled()
})

// R19. The hold above is read before the send is prepared. Protection registered after that, but before the provider
// is reached, must also stop a message whose only customer source is its own customer_id.
it.each((['AI','Z09','Z13','Z18'] as const).flatMap(code => [[code,'activated'],[code,'clear']] as const))('rechecks a queued %s inside the final provider gate: %s', async (code, fault) => {
  attempt.accepted.mockReset().mockResolvedValue(null)
  attempt.route.mockReset().mockResolvedValue({})
  protection.mockReset().mockResolvedValue({data:[],error:null})
  const provider = vi.fn()
  av07.fence.mockReset().mockImplementation(async input => {
    if (fault === 'activated') protection.mockResolvedValue({data:[{}]})
    await input.finalProviderGate?.({})
    provider()
    throw Error('synthetic provider boundary')
  })
  const row = { id:'m',company_id:'a',customer_id:'customer',environment:'test',direction:'outbound',receiver_email:'one@example.invalid',
    ...(code === 'AI' ? { message_standard:'ai_list',message_family:'AI_LIST',message_code:'AI',sender_ediel_id:'12345',receiver_ediel_id:'54321',
      file_name:'AI.csv',mime_type:'text/csv',raw_payload:`AI;54321;Grid;12345;Supplier;202612141200;;20261201;20270101;${AI_LIST_FORMAT_VERSION}\r\n` }
      : { message_standard:'edifact',message_family:'PRODAT',message_code:code,
        raw_payload:`UNB+UNOC:3+1+2+261214:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${code}+M'LIN+1++735123456789012345:::9'${code === 'Z09' ? "CCI++Z13'CAV+E34'" : ''}NAD+UD+199001011239:SE2:260++X'UNT+${code === 'Z09' ? 7 : 5}+1'UNZ+1+I'` }) }
  ownSources.qualified = true
  try {
    await expect(sendEdielMessageViaSmtp(row as Parameters<typeof sendEdielMessageViaSmtp>[0],{actorUserId:'staff'}))
      .rejects.toThrow(fault === 'clear' ? 'synthetic provider boundary' : 'prodat_protected_identity_source_required')
  } finally { ownSources.qualified = false }
  expect(av07.fence).toHaveBeenCalledOnce()
  expect(provider).toHaveBeenCalledTimes(fault === 'clear' ? 1 : 0)
})

// r4456: F12. The same question for the customer's own registration, also when it cannot be read in full.
it.each([[[{protection_class:'secrecy_marking'}],true],[[{protection_class:'fictitious_identity'}],true],[[{protection_class:'secrecy_marking'},{protection_class:'population_registration'}],false],
  [[{protection_class:'unknown'}],false],[Array(500).fill({protection_class:'secrecy_marking'}),false]] as const)('holds a queued Z13 by the type of protection: %#', async (data, sends) => {
  attempt.accepted.mockReset().mockResolvedValue(null)
  attempt.route.mockReset().mockResolvedValue({})
  protection.mockReset().mockResolvedValue({data,error:null})
  av07.fence.mockReset().mockRejectedValue(Error('synthetic provider boundary'))
  ownSources.qualified = true
  try {
    await expect(sendEdielMessageViaSmtp({ id:'m',company_id:'a',customer_id:'customer',environment:'test',direction:'outbound',receiver_email:'one@example.invalid',
      message_standard:'edifact',message_family:'PRODAT',message_code:'Z13',
      raw_payload:"UNB+UNOC:3+1+2+261214:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z13+M'LIN+1++735123456789012345:::9'NAD+UD+199001011239:SE2:260++X'UNT+5+1'UNZ+1+I'" } as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0],{actorUserId:'staff'}))
      .rejects.toThrow(sends ? 'synthetic provider boundary' : 'prodat_protected_identity_source_required')
  } finally { ownSources.qualified = false }
})

// R19. Merging customer cards moves the message to the main card but leaves the protection on the merged one.
describe('a protected customer card merged with the customer of the message', () => {
  afterEach(() => { cards.mockReset().mockImplementation(() => ({data:[],error:null})); ownSources.qualified = false })
  const merge = { id:'protected',merged_into_customer_id:'customer' }
  const older = { id:'older',merged_into_customer_id:'protected' }
  const chain = (_key: string, _company: string, filter: string) => ({ error:null, data:
    [{id:'customer',merged_into_customer_id:null},merge,older].filter(card => filter.includes(card.id) || filter.includes(card.merged_into_customer_id ?? '-')) })
  const send = async (merged: () => unknown, before: 'queued'|'activated') => {
    attempt.accepted.mockReset().mockResolvedValue(null)
    attempt.route.mockReset().mockResolvedValue({})
    let active = before === 'queued'
    protection.mockReset().mockImplementation(async (...scope: unknown[]) => Array.isArray(scope[4]) && active ? merged() : {data:[],error:null})
    ownSources.qualified = true
    const provider = vi.fn()
    av07.fence.mockReset().mockImplementation(async input => { active = true; await input.finalProviderGate?.({}); provider(); throw Error('synthetic provider boundary') })
    const row = { id:'m',company_id:'a',customer_id:'customer',environment:'test',direction:'outbound',receiver_email:'one@example.invalid',
      message_standard:'edifact',message_family:'PRODAT',message_code:'Z13',
      raw_payload:"UNB+UNOC:3+1+2+261214:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z13+M'LIN+1++735123456789012345:::9'NAD+UD+199001011239:SE2:260++X'UNT+5+1'UNZ+1+I'" }
    const error = await sendEdielMessageViaSmtp(row as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0],{actorUserId:'staff'}).catch((e: Error) => e)
    return { message:(error as Error).message, provider:provider.mock.calls.length, entered:av07.fence.mock.calls.length }
  }
  it.each([['queued',0],['activated',1]] as const)('holds the message through the whole chain, %s', async (before, entered) => {
    cards.mockImplementation(chain)
    expect(await send(() => ({data:[{}],error:null}), before)).toEqual({ message:'prodat_protected_identity_source_required', provider:0, entered })
    expect(protection).toHaveBeenCalledWith('a','customer_protected_identities','revoked_at,protection_class','customer_id',['protected','older'],'revoked_at',null)
    expect(cards.mock.calls.every(([key,company]) => key === 'company_id' && company === 'a')).toBe(true)
  })
  // r4456: F12. Secrecy marking and fictitious details keep the ordinary id; a type that is not known holds the message.
  it.each([['secrecy_marking',1],['fictitious_identity',1],['population_registration',0],['unknown',0],[null,0]] as const)('reads the type of protection on the merged card: %s', async (protection_class, provider) => {
    cards.mockImplementation(chain)
    expect(await send(() => ({data:[{protection_class}],error:null}), 'queued')).toMatchObject({ provider, message: provider ? 'synthetic provider boundary' : 'prodat_protected_identity_source_required' })
    expect(await send(() => ({data:[{protection_class},{protection_class:'population_registration'}],error:null}), 'activated')).toMatchObject({ provider:0 })
  })
  // r4456: R19. A full page may hide a row that replaces the ordinary id.
  it.each([[499,1],[500,0]])('holds when the protection rows of the merged cards may be cut off: %i rows', async (count, provider) => {
    cards.mockImplementation(chain)
    expect(await send(() => ({data:Array(count).fill({protection_class:'secrecy_marking'}),error:null}), 'queued')).toMatchObject({ provider })
  })
  it('sends when no merged card is protected', async () => {
    cards.mockImplementation(chain)
    expect(await send(() => ({data:[],error:null}), 'queued')).toMatchObject({ message:'synthetic provider boundary', provider:1 })
  })
  it.each([
    ['the merged cards cannot be read', () => ({data:null,error:new Error('x')})],
    ['the list may be cut off', () => ({data:Array.from({length:500},(_, i) => ({id:`c${i}`,merged_into_customer_id:null})),error:null})],
    // r4456: R19. No single read is full, but the person has more cards than one read of the register may name.
    ['the person has too many cards', (_key: string, _company: string, filter: string) => ({data:[{id:'customer',merged_into_customer_id:null},
      ...Array.from({length:300},(_, i) => filter.includes('a0') ? {id:`b${i}`,merged_into_customer_id:'a0'} : {id:`a${i}`,merged_into_customer_id:'customer'})],error:null})],
  ])('holds the message when %s', async (_name, read) => {
    cards.mockImplementation(read)
    expect(await send(() => ({data:[],error:null}), 'queued')).toMatchObject({ message:'prodat_protected_identity_source_required', provider:0 })
  })
})

describe('E48 outbound attempt names', () => {
  afterEach(() => { vi.useRealTimers() })
  it.each(['edi', 'xml'] as const)('survives MIME sanitisation and retries in the same instant for %s', extension => {
    vi.useFakeTimers().setSystemTime(new Date('2027-01-03T11:00:00Z'))
    const names = new Set<string>()
    for (let i = 0; i < 32; i++) {
      const filename = inferEdielFileName({ family: 'UTILTS', code: 'E66', direction: 'outbound', extension })
      expect(filename).toMatch(/^[A-Za-z_-][A-Za-z._-]*$/)
      expect(filename.endsWith('.' + extension)).toBe(true)
      expect(sanitizeMimeToken(filename)).toBe(filename)
      names.add(filename)
    }
    expect(names.size).toBe(32)
  })

  it('distinguishes actual S/MIME names even when the clock only changes by a second', () => {
    vi.useFakeTimers().setSystemTime(new Date('2027-01-03T11:00:00Z'))
    const attachment = () => {
      const filename = inferEdielFileName({ family: 'UTILTS', code: 'E66', direction: 'outbound', extension: 'edi' })
      const bytes = buildInnerEdifactMimeForSmime({ filename, decodedPayload: "UNB+SYNTHETIC'", encoding: 'latin1' })
      return /filename=([^\r\n]+)/.exec(bytes.toString('ascii'))?.[1]
    }
    const first = attachment()
    vi.advanceTimersByTime(1000)
    expect(first).toBeTruthy()
    expect(attachment()).not.toBe(first)
  })

  it('leaves inbound fallback naming unchanged', () => {
    vi.useFakeTimers().setSystemTime(new Date('2027-01-03T11:00:00Z'))
    expect(inferEdielFileName({ family: 'PRODAT', code: 'Z04', direction: 'inbound', extension: 'edi' }))
      .toBe('inbound_PRODAT_Z04_20270103T110000.edi')
  })
})

it('assigns a fresh name on every retry without modifying the stored draft or AI list name', async () => {
  const { attachmentNameForAttempt } = await import('@/lib/ediel/transport/index.part-2')
  const message = { direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', file_name: 'stored.edi' } as const
  const a = attachmentNameForAttempt(message, 'edi')
  const b = attachmentNameForAttempt(message, 'edi')
  expect(a).not.toBe(b)
  expect(message.file_name).toBe('stored.edi')
  expect(sanitizeMimeToken(a)).toBe(a)
})

it.each(['AI_12345_54321_20270101_20270131_202702011230.csv', 'BI_12345_54321_20270101_202702011230.csv'])(
  'separates the logical list name %s from the actual MIME attempts', async original => {
    const { attachmentNameForAttempt } = await import('@/lib/ediel/transport/index.part-2')
    const message = { direction: 'outbound', message_family: 'AI_LIST', message_code: original.slice(0, 2), file_name: original } as const
    const names = [0, 1].map(() => {
      const filename = attachmentNameForAttempt(message, 'csv')
      const mime = buildSinglePartEdielBase64Mime({
        from: 'sender@example.invalid', to: 'receiver@example.invalid', subject: 'List',
        filename, contentType: 'text/csv', decodedPayload: 'synthetic', encoding: 'latin1',
      })
      const actual = /filename=([^\r\n]+)/.exec(mime.toString('ascii'))?.[1]
      expect(actual).toBe(filename)
      expect(actual).toMatch(/^[A-Za-z_-][A-Za-z._-]*\.csv$/)
      return actual
    })
    expect(names[0]).not.toBe(names[1])
    expect(message.file_name).toBe(original)
})
it.each(['bad', 'one@example.invalid,two@example.invalid', 'one@example.invalid;two@example.invalid',
  'Name <one@example.invalid>', 'one@example.invalid\r\ntwo@example.invalid', 'one@example.invalid '])(
  'holds an ambiguous fresh recipient %j before validation source lookup', async receiver_email => {
    attempt.route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
    attempt.accepted.mockReset().mockResolvedValue(null)
    const message = { id: 'm', company_id: 'a', environment: 'test', receiver_email }
    await expect(sendEdielMessageViaSmtp(message as Parameters<typeof sendEdielMessageViaSmtp>[0],
      { actorUserId: 'staff' })).rejects.toThrow(/^ediel_single_recipient_required$/)
    expect(attempt.accepted).toHaveBeenCalledOnce()
    expect(attempt.route).not.toHaveBeenCalled()
  })

it('passes a single fresh recipient to the next independent source check', async () => {
  attempt.route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
  attempt.accepted.mockReset().mockResolvedValue(null)
  const message = { id: 'm', company_id: 'a', environment: 'test', receiver_email: 'one+ddq@example.invalid' }
  await expect(sendEdielMessageViaSmtp(message as Parameters<typeof sendEdielMessageViaSmtp>[0],
    { actorUserId: 'staff' })).rejects.toThrow('synthetic route boundary')
  expect(attempt.route).toHaveBeenCalledWith(message, 'staff')
})

it('stops an ordinary attachment if the mailbox changes during route lookup', async () => {
  const row = { id: 'm', company_id: 'a', environment: 'test', direction: 'outbound',
    communication_route_id: 'route', receiver_email: 'one@example.invalid',
    message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z03', ...queuedSwitch,
    raw_payload: "UNB+UNOC:3+1+2+261214:1200+I'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+M'LIN+1'DTM+92:202701150000:203'CCI++Z13'CAV+Z22'UNT+7+1'UNZ+1+I'" }
  attempt.accepted.mockReset().mockResolvedValue(null)
  attempt.route.mockReset().mockResolvedValue({})
  av07.profile.mockReset().mockImplementationOnce(async () => {
    row.receiver_email = 'other@example.invalid'
    return null
  })
  av07.fence.mockReset().mockRejectedValue(new Error('synthetic provider boundary'))
  await expect(sendEdielMessageViaSmtp(row as Parameters<typeof sendEdielMessageViaSmtp>[0],
    { actorUserId: 'staff', smtpMimeMode: 'nodemailer-attachment' })).rejects.toThrow('ediel_single_recipient_required')
  expect(av07.profile).toHaveBeenCalledOnce()
  expect(av07.fence).not.toHaveBeenCalled()
})

it('keeps identical names and original bytes separate across companies', async () => {
  const { archiveTransportRawMime } = await import('@/lib/ediel/transport/rawMimeArchive')
  const raw = Buffer.from('Message-ID: <synthetic@example.invalid>\r\nContent-Disposition: attachment; filename=shared.edi\r\n\r\nTEST')
  const messageId = '00000000-0000-4000-8000-000000000003'
  const [a, b] = await Promise.all(['1', '2'].map(n =>
    archiveTransportRawMime(raw, { messageId, companyId: '00000000-0000-4000-8000-00000000000' + n })))
  expect(a.mimeArchiveRef).not.toBe(b.mimeArchiveRef)
  expect(a.mimeSha256).toBe(b.mimeSha256)
  expect(a.mimePayloadSnapshotId).not.toBe(b.mimePayloadSnapshotId)
  for (const archived of [a, b]) {
    // The storage mock uses the inserted company_id as the snapshot ID.
    expect(archived.mimeArchiveRef).toContain(
      `/transport/${archived.mimePayloadSnapshotId}/${messageId}/${archived.mimeSha256}.eml`,
    )
    expect(archived.mimeLength).toBe(raw.length)
  }
})
