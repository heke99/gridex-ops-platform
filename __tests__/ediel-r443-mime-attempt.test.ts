import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport/index.part-2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inferEdielFileName } from '@/lib/ediel/classify'
import { buildInnerEdifactMimeForSmime, buildSinglePartEdielBase64Mime, sanitizeMimeToken } from '@/lib/ediel/transport/index.part-1'

afterEach(() => { vi.useRealTimers() })

describe('E48 outbound attempt names', () => {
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

it('keeps identical names and original bytes separate across companies', async () => {
  const { archiveTransportRawMime } = await import('@/lib/ediel/transport/rawMimeArchive')
  const raw = Buffer.from('Message-ID: <synthetic@example.invalid>\r\nContent-Disposition: attachment; filename=shared.edi\r\n\r\nTEST')
  const messageId = '00000000-0000-4000-8000-000000000003'
  const [a, b] = await Promise.all(['1', '2'].map(n =>
    archiveTransportRawMime(raw, { messageId, companyId: '00000000-0000-4000-8000-00000000000' + n })))
  expect(a.mimeArchiveRef).not.toBe(b.mimeArchiveRef)
  expect(a.mimeSha256).toBe(b.mimeSha256)
  expect(a.mimePayloadSnapshotId).not.toBe(b.mimePayloadSnapshotId)
})

// Simulate an empty receipt journal and stop the fresh attempt at the next
// source check. These tests never enter SMTP, certificate lookup or persistence.
const attempt = vi.hoisted(() => ({ route: vi.fn(), accepted: vi.fn() }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: attempt.accepted }))
vi.mock('@/lib/ediel/production/sendValidationSources', () => ({ readFreshEdielSendValidationSources: attempt.route }))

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

// R44.3 AV05 and R10. A queued original may have been prepared with an old bilateral receipt.
it.each([
  ['Z03', 'Z25', true], ['Z04', 'Z25', true], ['Z05', 'Z25', true],
  ['Z08', 'Z25', false], ['Z03', 'Z22', false], ['Z03', 'Z23', false], ['Z03', 'Z24', false],
  ['Z03', 'Z22\'LIN+2\'CCI++Z13\'CAV+Z25', true],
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

// No production service is used. Stop at the source check for every positive
// control and simulate an empty test-portal directory for this tenant.
vi.mock('@/lib/ediel/transport/productionRecipient', () => ({ assertNoConfiguredPortalRecipient: vi.fn() }))

it.each([
  ['quarter', 'E66', '15:806', "QTY+136:0'STS+8+21'", true],
  ['hour', 'E66', '60:806', "QTY+136:7'STS+8+21'", true],
  ['monthly', 'E66', '1:802', "QTY+136:7'STS+8+21'", true],
  ['exact', 'E66', '15:806', "QTY+136:21'", false],
  ['estimate', 'E66', '15:806', "QTY+136:7'STS+8+56'", false],
  ['missing', 'E66', '15:806', "QTY+136:NULL'STS+8+46'", false],
  ['other family', 'S07', '15:806', "QTY+136:7'STS+8+21'", false],
] as const)('E66 settlement F520 checks a queued original before transport / %s', async (_, code, res, qty, hold) => {
  attempt.route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
  attempt.accepted.mockReset().mockResolvedValue(null)
  const raw_payload = "UNB+UNOC:3+1+2+261214:1200+I'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+" + code +
    "::260+M'IDE+24+T1'LIN+++8716867000030:::9'DTM+354:" + res + "'MEA+AAZ++KWH'SEQ++1'" +
    qty + "UNT+" + (qty.includes('STS') ? 10 : 9) + "+1'UNZ+1+I'"
  const message = { id: 'm', company_id: 'a', environment: 'production', receiver_email: 'one@example.invalid',
    direction: 'outbound', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'S03',
    parsed_payload: { settlementMethod: 'Z32' }, raw_payload }
  await expect(sendEdielMessageViaSmtp(message as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0],
    { actorUserId: 'staff' })).rejects.toThrow(hold ? /E66.*(dygnsavräkning|kvalitets)/ : 'synthetic route boundary')
  expect(attempt.accepted).toHaveBeenCalledOnce()
  expect(attempt.route).toHaveBeenCalledTimes(hold ? 0 : 1)
})

it.each(['first', 'last', 'neither'] as const)(
  'E66 settlement F520 reads each original in a queued interchange with UNA / %s', async which => {
    attempt.route.mockReset().mockRejectedValue(new Error('synthetic route boundary'))
    attempt.accepted.mockReset().mockResolvedValue(null)
    const original = (ref: string, marked: boolean) =>
      'UNH;' + ref + ';UTILTS*D*02B*UN*E5SE5A~BGM;E66**260;M~IDE;24;T' + ref +
      '~LIN;;;8716867000030***9~DTM;354*15*806~MEA;AAZ;;KWH~SEQ;;1~QTY;136*5~' +
      (marked ? 'STS;8;21~UNT;10;' : 'UNT;9;') + ref + '~'
    const raw_payload = 'UNA*;.! ~UNB;UNOC*3;1;2;261214*1200;I~' +
      original('1', which === 'first') + original('2', which === 'last') + 'UNZ;2;I~'
    const message = { id: 'm', company_id: 'a', environment: 'production', receiver_email: 'one@example.invalid',
      direction: 'outbound', message_standard: 'edifact', message_family: 'UTILTS', message_code: 'E66', raw_payload }
    await expect(sendEdielMessageViaSmtp(message as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0],
      { actorUserId: 'staff' })).rejects.toThrow(which === 'neither' ? 'synthetic route boundary' : /E66.*dygnsavräkning/)
    expect(attempt.route).toHaveBeenCalledTimes(which === 'neither' ? 1 : 0)
  },
)

// AV07. The sealed source and the SMTP boundary are independent doubles.
// Existing F520 cases still carry a deliberately wrong non-E73 row code.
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

describe('AV07 at E73 SMTP entry', () => {
  const evidence = {profileId:'profile',certificateId:'cert',fingerprints:['cert:'+'a'.repeat(64)]}
  const request = "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E73::260+M'IDE+24+T'RFF+E66'UNT+5+1'"
  const raw = "UNB+UNOC:3+1+2+261214:1200+I'" + request + "UNZ+1+I'"
  const mixed = 'UNA*;.! ~UNB;UNOC*3;1;2;261214*1200;I~UNH;1;UTILTS*D*02B*UN*E5SE5A~BGM;S02**260;M~UNT;3;1~' +
    'UNH;2;UTILTS*D*02B*UN*E5SE5A~BGM;E73**260;N~UNT;3;2~UNZ;2;I~'
  const message = (message_code: string, raw_payload: string, message_standard = 'edifact') => ({
    id: 'm', communication_route_id:'route', company_id: 'a', environment: 'test', receiver_email: 'one@example.invalid',
    direction: 'outbound', message_standard, message_family: 'UTILTS', message_code, raw_payload,
    parsed_payload: { bilateralCapabilityVerified: true },
  } as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0])

  beforeEach(() => {
    attempt.accepted.mockReset().mockResolvedValue(null)
    attempt.route.mockReset().mockResolvedValue({})
    av07.profile.mockReset().mockResolvedValue({id:'profile',receiver_certificate_id:'cert'})
    av07.check.mockReset().mockRejectedValue(new Error('synthetic AV07 hold'))
    av07.fence.mockReset().mockImplementation(async input => {
      await input.finalProviderGate?.({ to:input.to, from:'sender@example.invalid' })
      throw new Error('synthetic provider boundary')
    })
    av07.repair.mockReset()
  })

  it.each([
    ['E73', raw, 'edifact'],
    ['E73', raw.replace('BGM+E73', 'BGM+S02'), 'edifact'],
    ['S02', raw, 'edifact'],
    ['S02', mixed, 'edifact'],
    ['S02', mixed, ''],
  ])('stops a fresh or conflicting request before packaging case %#', async (code, wire, standard) => {
    const row = message(code, wire, standard)
    await expect(sendEdielMessageViaSmtp(row, { actorUserId: 'staff' })).rejects.toThrow('synthetic AV07 hold')
    expect(av07.check).toHaveBeenCalledExactlyOnceWith(row, 'staff')
    expect(av07.fence).not.toHaveBeenCalled()
  })

  it('rechecks the sealed request when approval expires during a worker retry', async () => {
    const row = message('E73', raw)
    av07.check.mockResolvedValueOnce(evidence).mockResolvedValueOnce(evidence)
    await expect(sendEdielMessageViaSmtp(row, { actorUserId: 'staff',
      dispatchOwner: { kind: 'worker', outboxId: 'out', workerId: 'worker', sendAttemptId: 'attempt' },
    })).rejects.toThrow('synthetic AV07 hold')
    expect(av07.fence).toHaveBeenCalledOnce()
    expect(av07.check.mock.calls).toEqual([[row, 'staff'], [row, 'staff'], [row, 'staff']])
    expect(av07.check.mock.invocationCallOrder[2]).toBeGreaterThan(av07.fence.mock.invocationCallOrder[0])
  })

  it.each(['from','to'])('rejects a changed SMTP %s before the provider', async field => {
    av07.check.mockResolvedValue(evidence)
    av07.fence.mockImplementationOnce(async input => {
      await input.finalProviderGate({ to:input.to, from:'sender@example.invalid', [field]:'other@example.invalid' })
      throw new Error('unexpected provider entry')
    })
    await expect(sendEdielMessageViaSmtp(message('E73',raw), {actorUserId:'staff'}))
      .rejects.toThrow('utilts_e73_agreement_required')
  })

  it.each([{profileId:'other'}, {certificateId:'changed'}, {fingerprints:['cert:'+'b'.repeat(64)]}])(
    'holds changes during packaging before journal entry %j', async patch => {
      av07.check.mockResolvedValueOnce(evidence).mockResolvedValueOnce({...evidence,...patch})
      await expect(sendEdielMessageViaSmtp(message('E73',raw), {actorUserId:'staff'}))
        .rejects.toThrow('utilts_e73_agreement_required')
      expect(av07.fence).not.toHaveBeenCalled()
    })
  it('checks the actual selected recipient certificate, even if both reads agree', async () => {
    av07.check.mockResolvedValue(evidence)
    av07.profile.mockResolvedValue({id:'profile',receiver_certificate_id:'different'})
    await expect(sendEdielMessageViaSmtp(message('E73',raw), {actorUserId:'staff'}))
      .rejects.toThrow('utilts_e73_agreement_required')
    expect(av07.fence).not.toHaveBeenCalled()
  })
  it('does not classify a reference to E73 as a new request', async () => {
    const row = message('E66', raw.replace('BGM+E73', 'BGM+E66').replace('RFF+E66', 'RFF+E73'))
    await expect(sendEdielMessageViaSmtp(row, { actorUserId: 'staff' })).rejects.toThrow('synthetic provider boundary')
    expect(av07.check).not.toHaveBeenCalled()
  })

  it('repairs an observed acceptance without new authorization or another send', async () => {
    attempt.accepted.mockResolvedValueOnce({ observedAt: '2026-12-01T10:00:00Z' })
    av07.repair.mockResolvedValueOnce({ providerReceipt: { accepted: ['one@example.invalid'], messageId: 'old' } })
    await expect(sendEdielMessageViaSmtp(message('E73', raw), { actorUserId: 'staff' }))
      .resolves.toMatchObject({ delivery: 'repaired_projection', messageId: 'old' })
    expect(av07.check).not.toHaveBeenCalled()
    expect(av07.fence).not.toHaveBeenCalled()
    expect(attempt.route).not.toHaveBeenCalled()
  })
})

describe('bound APERAK at the final SMTP gate', () => {
  afterEach(() => {
    mailboxGate.active = true
    mailboxGate.replyTo = 'sender@example.invalid'
  })
  it.each(['unchanged','profile','certificate','tls','to','from','source','sameSet','rotated','removed','replaced','revoked','replyChanged','rawReply','attachmentReply','attachmentOk'] as const)(
    'checks the actual envelope and the fresh route after packaging: %s', async fault => {
      attempt.accepted.mockReset().mockResolvedValue(null)
      attempt.route.mockReset().mockResolvedValue({})
      mailboxGate.active = true
      mailboxGate.replyTo = 'returns@example.invalid'
      const attachment = fault==='attachmentReply' || fault==='attachmentOk'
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
          ...(attachment ? {mode:'attachment',replyTo:fault==='attachmentReply' ? 'changed@example.invalid' : 'returns@example.invalid'}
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
