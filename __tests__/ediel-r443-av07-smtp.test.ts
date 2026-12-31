import type { EdielRouteRuntimeRow } from '@/lib/ediel/config'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport/index.part-2'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const registrations = vi.hoisted(() => [] as Array<{company_id: string | null, email_address: string, is_shared_platform_mailbox: boolean}>)
vi.mock('@/lib/supabase/service', async () => {
  const { createFakeSupabase } = await import('./helpers/supabaseMock')
  // Only synthetic directory rows. The role and transport are resolved by production code.
  const scope = { company_id: '98300000-0000-4000-8000-000000000001', environment: 'production',
    valid_from: '2026-01-01', valid_to: null }
  const actorTables = {
    ediel_actor_settings: [{ ...scope, id: 'settings', is_active: true, actor_role: 'supplier', ediel_id: '99001', actor_ediel_id: '99001' }],
    tenant_ediel_profiles: [{ ...scope, id: 'tenant', is_enabled: true, market: 'electricity' }],
    tenant_actor_identifiers: [{ ...scope, id: 'identifier', actor_id: 'company', identifier_type: 'EdielId', identifier_value: '99001' }],
    tenant_actor_roles: [{ ...scope, id: 'role', actor_id: 'company', role_code: 'electricity_supplier' }],
    tenant_counterparty_relations: [],
  }
  const actors = createFakeSupabase({ tables: actorTables })
  const originals = new Map<string, Blob>()
  return { supabaseService: {
    rpc: async (name:string, scope: { p_company_id: string; p_environment: string }) => name === 'gridex_ediel_ops04_controlled_flow_probe_v1'
      ? {data:{companyId:scope.p_company_id,environment:scope.p_environment,messageId:'m',controlled:false},error:null} : {error:null},
    storage: { from: () => ({
      upload: async (path: string, data: Buffer) => {
        if (originals.has(path)) throw new Error('duplicate storage key')
        originals.set(path, new Blob([new Uint8Array(data)]))
        return { error: null }
      },
      download: async (path: string) => ({ data: originals.get(path) }),
    }) },
    from: (table: string) => {
      if (Object.hasOwn(actorTables, table)) {
        const query = actors.client.from(table)
        return { select: query.select.bind(query) }
      }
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
vi.mock('@/lib/ediel/transport/smtpFromMailbox', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/transport/smtpFromMailbox')>(),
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

describe('AV07 at E73 SMTP entry', () => {
  const authority = {
    agreementId:'agreement', sourceReference:'AV07-source', actorId:'legal-sender', actorUserId:'staff',
    networkActorId:'network', mandateId:'mandate', role:'DDQ', documentId:'document', dgiSource:null,
  }
  const evidence = {authority,profileId:'profile',certificateId:'cert',fingerprints:['cert:'+'a'.repeat(64)]}
  const request = "UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E73::260+M'IDE+24+T'RFF+E66'UNT+5+1'"
  const raw = "UNB+UNOC:3+1+2+261214:1200+I'" + request + "UNZ+1+I'"
  const mixed = 'UNA*;.! ~UNB;UNOC*3;1;2;261214*1200;I~UNH;1;UTILTS*D*02B*UN*E5SE5A~BGM;S02**260;M~UNT;3;1~' +
    'UNH;2;UTILTS*D*02B*UN*E5SE5A~BGM;E73**260;N~UNT;3;2~UNZ;2;I~'
  const message = (message_code: string, raw_payload: string, message_standard = 'edifact') => ({
    id: 'm', communication_route_id:'route', company_id: 'a', environment: 'test', receiver_email: 'one@example.invalid',
    direction: 'outbound', message_standard, message_family: 'UTILTS', message_code, raw_payload,
    parsed_payload: { bilateralCapabilityVerified: true },
  } as unknown as Parameters<typeof sendEdielMessageViaSmtp>[0])

  const binding = (input: { to: string; raw?: Buffer; attachments?: {content: Buffer}[] }) => ({
    to: input.to, from: 'sender@example.invalid',
    ...(input.raw ? { mode: 'raw', rawBase64: input.raw.toString('base64') } : {
      mode: 'attachment', replyTo: mailboxGate.replyTo,
      attachments: input.attachments?.map(a => ({ ...a, content: undefined, contentBase64: a.content.toString('base64') })),
    }),
  })

  beforeEach(() => {
    mailboxGate.onLookup.mockReset()
    mailboxGate.replyTo = 'sender@example.invalid'
    attempt.accepted.mockReset().mockResolvedValue(null)
    attempt.route.mockReset().mockResolvedValue({})
    av07.profile.mockReset().mockResolvedValue({id:'profile',receiver_certificate_id:'cert'})
    av07.check.mockReset().mockRejectedValue(new Error('synthetic AV07 hold'))
    av07.fence.mockReset().mockImplementation(async input => {
      await input.finalProviderGate?.(binding(input))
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

  it.each(['required', 'downgrade', 'missing', 'changed', 'revoked', 'denied'])(
    'forces the saved bilateral S/MIME choice up to the E73 provider boundary (%s)', async mode => {
      const company_id = '98300000-0000-4000-8000-000000000001'
      const grid_owner_id = '98300000-0000-4000-8000-000000000002'
      const id = '98300000-0000-4000-8000-000000000003'
      const mailbox = 'sender@example.invalid', target_email = 'one@example.invalid'
      const agreement = { company_id, grid_owner_id, sender_ediel_id: '99001', receiver_ediel_id: '99002',
        agreement_reference: 'D/2026-01.v2' }
      const current = {
        environment: 'production', message_standard: 'edifact', message_family: 'UTILTS', payload_format: 'edifact',
        company_id, grid_owner_id, communication_route_id: 'route', route_profile_id: 'profile',
        sender_ediel_id: '99001', receiver_ediel_id: '99002', target_email, endpoint: target_email,
        route_type: 'ediel_partner', route_scope: 'meter_values', target_system: 'production_ediel',
        is_enabled: true, communication_route_active: true, default_test_flag: 0, security_policy_status: 'approved',
        tls_required: true, transport_security_mode: 'required_encrypted', encryption_mode: 'smime', signing_mode: 'none',
        certificate_required: true, receiver_certificate_id: id, certificate_id: id,
        application_reference: '23-DDQ-E66-S', allow_unencrypted_production: false, metadata: { bilateral_utilts_smime: agreement },
      } as const
      const profile = { ...current, id: 'profile', mailbox, transport_type: 'smtp', is_active: true, smtp_to: target_email,
        production_mode: 'live', is_production_ready: true, receiver_email: target_email }
      const productionRaw = "UNB+UNOC:3+99001:ZZ+99002:ZZ+261214:1200+I++23-DDQ-E66-S'" + request + "UNZ+1+I'"
      const row = { ...message('E73', productionRaw), ...current, sender_email: mailbox, test_flag: 0 as const }
      const fingerprintSha256 = 'a'.repeat(64)
      const recipient = { id, fingerprintSha256, publicCertificatePem: 'synthetic', serialNumber: '01' }
      const actors = { legalActorId: 'company', transportActorId: 'company', transportRelationId: null }
      const capability = vi.spyOn(await import('@/lib/ediel/scopedCapabilityReadiness'), 'assertScopedEdielProductionCapability')
      const routes = vi.spyOn(await import('@/lib/ediel/config'), 'getEdielRouteRuntimeByCommunicationRouteId')
      const sender = vi.spyOn(await import('@/lib/ediel/utilts/e73LocationReview'), 'verifyE73TransportSender')
      const mail = vi.spyOn(await import('@/lib/ediel/mailReadiness'), 'assertEdielSmtpReadiness')
      const crl = vi.spyOn(await import('@/lib/ediel/security/crl/crlSendGate'), 'assertCrlAllowsEncryptedSend')
      const delivered = vi.fn(), stillCurrent = vi.fn()
      try {
        if (mode === 'denied') capability.mockRejectedValue(new Error('ediel_scoped_capability_evidence_required'))
        else capability.mockResolvedValue(undefined)
        mail.mockReturnValue({ ...mail(), from: mailbox, user: mailbox })
        crl.mockResolvedValue({ assertStillCurrent: stillCurrent } as never)
        sender.mockResolvedValue(actors)
        routes.mockResolvedValue(current as EdielRouteRuntimeRow)
        registrations.push({ company_id, email_address: mailbox, is_shared_platform_mailbox: false })
        av07.profile.mockResolvedValue(profile)
        av07.check.mockResolvedValue({ profileId: 'profile', certificateId: id, fingerprints: [id + ':' + fingerprintSha256],
          authority: { ...authority, ...actors, legalSender: '99001', transportSender: '99001',
            transportAgreementReference: agreement.agreement_reference } })
        selectRecipient.mockResolvedValue({ ...recipient, raw: recipient, recipientCertificates: [recipient], skippedCertificates: [] })
        if (mode === 'missing') selectRecipient.mockRejectedValueOnce(new Error('receiver_certificate_missing'))
        av07.fence.mockImplementationOnce(async input => {
          expect(input.raw.toString('ascii')).toContain('application/pkcs7-mime')
          if (mode === 'changed') routes.mockResolvedValue({ ...current, metadata: {
            bilateral_utilts_smime: { ...agreement, agreement_reference: 'changed' },
          } } as EdielRouteRuntimeRow)
          if (mode === 'revoked') sender.mockRejectedValue(new Error('utilts_e73_agreement_required'))
          await input.finalProviderGate(binding(input))
          delivered()
          throw new Error('synthetic provider boundary')
        })
        const attempt = sendEdielMessageViaSmtp(row, { actorUserId: 'staff',
          ...(mode === 'downgrade' ? { smtpMimeMode: 'ediel-singlepart-base64' as const } : {}) })
        const reason = mode === 'denied' ? 'ediel_scoped_capability_evidence_required' : mode === 'required' ? 'synthetic provider boundary' : mode === 'missing' ? 'receiver_certificate_missing'
          : mode === 'revoked' ? 'utilts_e73_agreement_required' : 'grid_owner_utilts_tls_required'
        await expect(attempt).rejects.toThrow(reason)
        expect(capability).toHaveBeenCalledWith(row)
        expect(delivered).toHaveBeenCalledTimes(mode === 'required' ? 1 : 0)
        expect(av07.fence).toHaveBeenCalledTimes(mode === 'missing' || mode === 'downgrade' || mode === 'denied' ? 0 : 1)
        if (mode === 'required') expect(stillCurrent).toHaveBeenCalledOnce()
      } finally {
        capability.mockRestore()
        routes.mockRestore()
        sender.mockRestore()
        mail.mockRestore()
        crl.mockRestore()
        selectRecipient.mockReset()
        registrations.length = 0
      }
    })

  it.each(['own', 'shared', 'fallback', 'changed', 'revoked', 'different'])('binds E73 SMTP to the approved mailbox: %s', async mode => {
    const own = 'own@example.invalid'
    const shared = 'shared@example.invalid'
    const mailbox = mode === 'shared' ? shared : own
    const row = { ...message('E73', raw), grid_owner_id: 'grid', sender_email: mode === 'different' ? shared : mailbox }
    const sender = { legalActorId: 'legal', transportActorId: 'legal', transportRelationId: null,
      companyId: 'a', legal: '99001', transport: '99001' }
    const grid = vi.spyOn(await import('@/lib/ediel/transport/gridOwnerUtilts'), 'resolveGridOwnerUtiltsTransport')
    const readiness = await import('@/lib/ediel/mailReadiness')
    const config = readiness.assertEdielSmtpReadiness()
    const mail = vi.spyOn(readiness, 'assertEdielSmtpReadiness')
    let user = mode === 'fallback' ? shared : mailbox
    const delivered = vi.fn()
    try {
      grid.mockResolvedValue({ runtime: {} as EdielRouteRuntimeRow, sender,
        protection: {mode:'none',mime:'ediel-singlepart-base64',reference:null,certificateId:null} })
      mail.mockImplementation(() => ({ ...config, from: shared, user }))
      registrations.push({ company_id: mode === 'shared' ? null : 'a', email_address: mailbox, is_shared_platform_mailbox: mode === 'shared' })
      av07.profile.mockResolvedValue({ id: 'profile', mailbox, encryption_mode: 'none' })
      av07.check.mockResolvedValue({ profileId: 'profile', certificateId: null, fingerprints: [],
        authority: { ...authority, ...sender, legalSender: sender.legal, transportSender: sender.transport } })
      av07.fence.mockImplementationOnce(async input => {
        if (mode === 'changed') user = shared
        if (mode === 'revoked') registrations.length = 0
        await input.finalProviderGate({ ...binding(input), from: input.envelopeFrom })
        delivered(input.envelopeFrom, input.raw.toString('ascii'))
        throw new Error('synthetic provider boundary')
      })
      const sending = sendEdielMessageViaSmtp(row, { actorUserId: 'staff' })
      if (mode === 'own' || mode === 'shared') {
        await expect(sending).rejects.toThrow('synthetic provider boundary')
        expect(delivered).toHaveBeenCalledWith(mailbox, expect.stringContaining('From: ' + mailbox + '\r\n'))
      } else {
        await expect(sending).rejects.toThrow(mode === 'different' ? 'grid_owner_utilts_tls_required' : 'ediel_original_mailbox_smtp_custody_required')
        expect(delivered).not.toHaveBeenCalled()
        expect(av07.fence).toHaveBeenCalledTimes(mode === 'fallback' || mode === 'different' ? 0 : 1)
      }
    } finally {
      registrations.length = 0
      grid.mockRestore()
      mail.mockRestore()
    }
  })

  it('reaches the synthetic provider only after three matching agreement checks', async () => {
    av07.check.mockResolvedValue(evidence)
    await expect(sendEdielMessageViaSmtp(message('E73', raw), { actorUserId: 'staff' }))
      .rejects.toThrow('synthetic provider boundary')
    expect(av07.check).toHaveBeenCalledTimes(3)
    expect(av07.check.mock.invocationCallOrder[2]).toBeGreaterThan(av07.fence.mock.invocationCallOrder[0])
  })

  it.each([
    {agreementId:'replacement'}, {sourceReference:'replacement'}, {mandateId:'replacement'},
    {actorId:'replacement'}, {networkActorId:'replacement'}, {documentId:'replacement'},
    {dgiSource:{permissionRowId:'replacement'}},
  ])('stops a change of AV07 authority at the final gate with the same route and certificate: %j', async change => {
    const original = 'dgiSource' in change
      ? {...authority,role:'DGI',documentId:null,dgiSource:{permissionRowId:'original'}}
      : authority
    const accepted = {...evidence,authority:original}
    const deliver = vi.fn()
    av07.check.mockResolvedValueOnce(accepted).mockResolvedValueOnce(accepted)
      .mockResolvedValueOnce({...accepted,authority:{...original,...change}})
    av07.fence.mockImplementationOnce(async input => {
      await input.finalProviderGate(binding(input))
      deliver()
    })
    await expect(sendEdielMessageViaSmtp(message('E73',raw), {actorUserId:'staff'}))
      .rejects.toThrow('utilts_e73_agreement_required')
    expect(av07.check).toHaveBeenCalledTimes(3)
    expect(deliver).not.toHaveBeenCalled()
  })

  it.each(['nodemailer-attachment', 'ediel-singlepart-base64'])(
    'holds E73 when the mandate is revoked during the final sender lookup for %s', async smtpMimeMode => {
      let revoked = false
      const deliver = vi.fn()
      av07.check.mockImplementation(async () => {
        if (revoked) throw new Error('utilts_e73_agreement_required')
        return evidence
      })
      av07.fence.mockImplementationOnce(async input => {
        mailboxGate.onLookup.mockImplementationOnce(() => { revoked = true })
        await input.finalProviderGate(binding(input))
        deliver()
        throw new Error('unexpected provider entry')
      })
      await expect(sendEdielMessageViaSmtp(message('E73',raw), {actorUserId:'staff', smtpMimeMode}))
        .rejects.toThrow('utilts_e73_agreement_required')
      expect(revoked).toBe(true)
      expect(deliver).not.toHaveBeenCalled()
    })

  it('holds E73 when the return address changes during the last mandate check', async () => {
    av07.check.mockResolvedValueOnce(evidence).mockResolvedValueOnce(evidence).mockImplementationOnce(async () => {
      mailboxGate.replyTo = 'changed@example.invalid'
      return evidence
    })
    await expect(sendEdielMessageViaSmtp(message('E73',raw), {actorUserId:'staff'}))
      .rejects.toThrow('utilts_e73_agreement_required')
  })

  it('holds a tenant change during the final agreement lookup', async () => {
    const row = message('E73', raw)
    av07.check.mockResolvedValueOnce(evidence).mockResolvedValueOnce(evidence).mockImplementationOnce(async () => {
      Object.assign(row, { company_id: 'other' })
      return evidence
    })
    await expect(sendEdielMessageViaSmtp(row, { actorUserId: 'staff' }))
      .rejects.toThrow('utilts_e73_agreement_required')
    expect(av07.check).toHaveBeenCalledTimes(3)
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

  it.each(['nodemailer-attachment', 'ediel-singlepart-base64'])('accepts unchanged E73 return routing for %s', async smtpMimeMode => {
    av07.check.mockResolvedValue(evidence)
    await expect(sendEdielMessageViaSmtp(message('E73',raw), {actorUserId:'staff', smtpMimeMode}))
      .rejects.toThrow('synthetic provider boundary')
    expect(av07.check).toHaveBeenCalledTimes(3)
  })

  it.each(['attachment', 'raw', 'mailbox'])('holds E73 when the %s return route changes before delivery', async change => {
    const deliver = vi.fn()
    av07.check.mockResolvedValue(evidence)
    av07.fence.mockImplementationOnce(async input => {
      const actual = binding(input)
      const other = 'changed@example.invalid'
      if (change === 'attachment') Object.assign(actual, { replyTo: other })
      if (change === 'raw') {
        const mime = input.raw.toString('ascii')
        expect(mime).toContain('sender@example.invalid')
        const altered = mime.replace(/Reply-To:[^\r\n]+/i, 'Reply-To: ' + other)
        expect(altered).not.toEqual(mime)
        Object.assign(actual, { rawBase64: Buffer.from(altered, 'ascii').toString('base64') })
      }
      if (change === 'mailbox') mailboxGate.replyTo = other
      await input.finalProviderGate(actual)
      deliver()
      throw new Error('unexpected provider entry')
    })
    await expect(sendEdielMessageViaSmtp(message('E73',raw), {actorUserId:'staff',
      smtpMimeMode: change === 'attachment' ? 'nodemailer-attachment' : 'ediel-singlepart-base64'}))
      .rejects.toThrow('utilts_e73_agreement_required')
    expect(deliver).not.toHaveBeenCalled()
  })

  it.each(['from','to'])('rejects a changed SMTP %s before the provider', async field => {
    av07.check.mockResolvedValue(evidence)
    av07.fence.mockImplementationOnce(async input => {
      await input.finalProviderGate({ ...binding(input), [field]:'other@example.invalid' })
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
