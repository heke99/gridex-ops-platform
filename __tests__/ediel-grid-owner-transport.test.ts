import { describe, expect, it } from 'vitest'
import { evaluateProductionTransportSecurity, type EdielRouteRuntimeRow } from '@/lib/ediel/config'
import { gridOwnerUtiltsMatches, gridOwnerUtiltsTlsAllowed } from '@/lib/ediel/gridOwnerTransport'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'

const route = {
  environment: 'production', message_standard: 'edifact', message_family: 'UTILTS', payload_format: 'edifact',
  company_id: 'company-a', grid_owner_id: 'owner-a', communication_route_id: 'route-a', route_profile_id: 'profile-a',
  sender_ediel_id: '99001', receiver_ediel_id: '99002', target_email: 'grid@example.invalid',
  endpoint: 'grid@example.invalid', route_type: 'ediel_partner', route_scope: 'meter_values', target_system: 'production_ediel',
  is_enabled: true, communication_route_active: true, default_test_flag: 0, security_policy_status: 'approved',
  tls_required: true, transport_security_mode: 'unencrypted', encryption_mode: 'none', signing_mode: 'none',
  certificate_required: false, receiver_certificate_id: null, certificate_id: null,
  application_reference: '23-DDQ-E66-S', allow_unencrypted_production: false,
} as const satisfies Partial<EdielRouteRuntimeRow>

const profile = {
  ...route, id: route.route_profile_id, transport_type: 'smtp', is_active: true, smtp_to: route.target_email,
  production_mode: 'live', is_production_ready: true, receiver_email: route.target_email,
} as unknown as EdielRouteProfileRow
const own = {
  companyId: route.company_id, legal: route.sender_ediel_id, transport: route.sender_ediel_id,
  legalActorId: 'actor', transportActorId: 'actor', transportRelationId: null,
}
const message = {
  ...route, receiver_email: route.target_email, message_code: 'E73', test_flag: 0, direction: 'outbound',
} as unknown as EdielMessageRow

describe('Svenska kraftnät 24.A §3.1, produktionsväg till nätägare utan bilateralt S/MIME-avtal', () => {
  it('godtar en verifierad TLS-väg för UTILTS utan mottagarcertifikat', () => {
    expect(gridOwnerUtiltsMatches(route, profile, message, own)).toBe(true)
    expect(evaluateProductionTransportSecurity({ runtime: route })).toMatchObject({ ok: true, overrideActive: false })
  })

  it('skiljer på bolagets eget id och ombudets id i UNB', () => {
    const viaAgent = { ...message, sender_ediel_id: '99003', unb_sender_id: '99003', unb_receiver_id: route.receiver_ediel_id }
    const authorised = { ...own, transport: '99003', transportActorId: 'agent', transportRelationId: 'mandate' }
    expect(gridOwnerUtiltsMatches(route, profile, viaAgent, authorised)).toBe(true)
    expect(gridOwnerUtiltsMatches({ ...route, endpoint: null }, profile, viaAgent, authorised)).toBe(false)
    expect(gridOwnerUtiltsMatches(route, profile,
      { ...message, sender_ediel_id: route.receiver_ediel_id }, { ...authorised, transport: route.receiver_ediel_id })).toBe(false)
    for (const other of [
      own, { ...authorised, legal: '99003' }, { ...authorised, companyId: 'company-b' },
      { ...authorised, transport: '99004' }, { ...authorised, transportActorId: own.legalActorId },
      { ...authorised, transportRelationId: null }, { ...authorised, transportRelationId: '' },
    ]) {
      expect(gridOwnerUtiltsMatches(route, profile, viaAgent, other)).toBe(false)
    }
  })

  it('kräver en stödd referens i meddelandet även när profilen är generell', () => {
    const generic = { ...route, application_reference: null }
    const selected = { ...profile, application_reference: null }
    for (const reference of ['23-DDQ-E66-S', '23-DDQ-E66-T', '23-DGI-E66-T', '23-DDQ-S02-S']) {
      expect(gridOwnerUtiltsMatches(generic, selected, { ...message, application_reference: reference }, own)).toBe(true)
    }
    for (const reference of [null, '', '23-DGI-E66-S', '23-DDQ-PRODAT', '23-DDQ-E31-S']) {
      expect(gridOwnerUtiltsMatches(generic, selected, { ...message, application_reference: reference }, own)).toBe(false)
    }
  })

  it.each([
    { tls_required: false }, { tls_required: null }, { transport_security_mode: 'needs_verification' },
    { transport_security_mode: 'required_encrypted' }, { transport_security_mode: null },
    { certificate_required: true }, { receiver_certificate_id: 'old' }, { certificate_id: 'old' },
    { encryption_mode: 'smime', certificate_id: 'old' }, { signing_mode: 'smime' }, { allow_unencrypted_production: true },
    { communication_route_active: false }, { is_enabled: false }, { security_policy_status: 'blocked' },
    { company_id: null }, { target_email: null }, { grid_owner_id: null }, { receiver_ediel_id: null },
    { route_profile_id: '' }, { route_scope: 'supplier_switch' }, { receiver_sub_address: 'PRODAT' },
    { application_reference: '23-DGI-E66-S' }, { sender_ediel_id: route.receiver_ediel_id }, { endpoint: 'other@example.invalid' },
    { business_code: 'E74' }, { subaddress_required: true },
    { default_test_flag: 1 }, { message_standard: 'xml' }, { application_reference: '23-DDQ-E31-S' },
  ] satisfies Partial<EdielRouteRuntimeRow>[])('håller ofullständig eller motstridig väg %j', change => {
    const runtime = { ...route, ...change }
    expect(gridOwnerUtiltsTlsAllowed(runtime)).toBe(false)
    expect(evaluateProductionTransportSecurity({ runtime }).ok).toBe(false)
  })

  it.each([
    { company_id: 'company-b' }, { direction: 'inbound' }, { environment: 'test' }, { test_flag: 1 },
    { message_family: 'PRODAT' }, { message_family: 'UTILTS_ERR' }, { message_code: 'ERR' }, { message_code: 'E74' },
    { communication_route_id: 'route-b' }, { route_profile_id: 'profile-b' }, { grid_owner_id: 'owner-b' },
    { receiver_email: 'other@example.invalid' }, { receiver_ediel_id: '99003' }, { sender_ediel_id: '99003' },
    { unb_sender_id: '99003' }, { unb_receiver_id: '99003' },
    { unb_sender_subaddress: 'X' }, { unb_receiver_subaddress: 'X' },
    { application_reference: '23-DDQ-E66-T' }, { receiver_sub_address: 'PRODAT' },
  ] satisfies Partial<EdielMessageRow>[])('lånar aldrig en annan parts eller ett annat meddelandes profil %j', change => {
    expect(gridOwnerUtiltsMatches(route, profile, { ...message, ...change }, own)).toBe(false)
  })

  it.each([
    { production_mode: 'disabled' }, { production_mode: 'shadow' }, { is_production_ready: false },
    { receiver_email: 'other@example.invalid' }, { counterparty_ediel_id: '99003' }, { own_ediel_id: '99003' }, { subaddress_required: true },
    { own_subaddress: 'X' }, { counterparty_subaddress: 'X' },
    { id: 'other' }, { is_active: false }, { smtp_to: 'other@example.invalid' }, { message_code: 'E74' },
    { company_id: 'company-b' }, { tls_required: false }, { receiver_certificate_id: 'old' },
  ])('stoppar byte av profil mellan läsningarna %j', change => {
    expect(gridOwnerUtiltsMatches(route, { ...profile, ...change }, message, own)).toBe(false)
  })

  it('kräver fortsatt S/MIME för vanlig PRODAT och använder aldrig ett UTILTS-undantag', () => {
    const prodat = { ...route, message_family: 'PRODAT' }
    expect(evaluateProductionTransportSecurity({ runtime: route, messageFamily: 'PRODAT' }).ok).toBe(false)
    expect(evaluateProductionTransportSecurity({ runtime: prodat }).ok).toBe(false)
    expect(evaluateProductionTransportSecurity({ runtime: {
      ...prodat, transport_security_mode: 'required_encrypted', encryption_mode: 'smime',
      certificate_required: true, certificate_id: 'recipient',
    } }).ok).toBe(true)
  })

  it('känner igen en sparad ERR-kvittens och kräver TLS även för PRODAT', () => {
    const err = { ...route, business_code: 'ERR' }
    expect(evaluateProductionTransportSecurity({ runtime: err }).ok).toBe(true)
    expect(evaluateProductionTransportSecurity({ runtime: err, messageFamily: 'UTILTS' }).ok).toBe(false)
    expect(evaluateProductionTransportSecurity({ runtime: {
      ...route, message_family: 'PRODAT', tls_required: false, encryption_mode: 'smime',
      certificate_required: true, transport_security_mode: 'required_encrypted', certificate_id: 'recipient',
    } }).ok).toBe(false)
  })

  it.each(['CONTRL', 'APERAK', 'UTILTS_ERR'])('kvittensen %s går över TLS utan S/MIME', messageFamily => {
    const runtime = { ...route, message_family: messageFamily }
    expect(evaluateProductionTransportSecurity({ runtime, messageFamily }).ok).toBe(true)
    const reply = { ...runtime, grid_owner_id: null, route_scope: 'ediel_ack', message_family: 'EDIEL_ACK' }
    expect(evaluateProductionTransportSecurity({ runtime: reply, messageFamily }).ok).toBe(true)
    expect(evaluateProductionTransportSecurity({ runtime: reply }).ok).toBe(true)
    expect(evaluateProductionTransportSecurity({ runtime: reply, messageFamily: 'PRODAT' }).ok).toBe(false)
    for (const profile of [runtime, reply, { ...reply, message_family: null }]) {
      for (const tls_required of [true, false]) {
        const smime = {
          ...profile, tls_required, encryption_mode: 'smime' as const, certificate_id: 'cert',
          transport_security_mode: 'required_encrypted',
        }
        expect(evaluateProductionTransportSecurity({ runtime: smime, messageFamily }).ok).toBe(false)
      }
      for (const change of [{ tls_required: false }, { certificate_required: true }, { signing_mode: 'smime' }]) {
        expect(evaluateProductionTransportSecurity({ runtime: { ...profile, ...change }, messageFamily }).ok).toBe(false)
      }
    }
  })
})

describe('Bilateralt S/MIME-avtal för nätägarens E73', () => {
  const company_id = '98100000-0000-4000-8000-000000000001'
  const grid_owner_id = '98100000-0000-4000-8000-000000000002'
  const certificate = '98100000-0000-4000-8000-000000000003'
  const agreement = { company_id, grid_owner_id, sender_ediel_id: route.sender_ediel_id,
    receiver_ediel_id: route.receiver_ediel_id, agreement_reference: 'D/2026-01.v2' }
  const encrypted = { ...route, company_id, grid_owner_id,
    metadata: { bilateral_utilts_smime: agreement }, encryption_mode: 'smime' as const,
    transport_security_mode: 'required_encrypted', certificate_required: true,
    certificate_id: certificate, receiver_certificate_id: certificate }
  const selected = { ...profile, ...encrypted }
  const sender = { ...own, companyId: company_id }
  const request = { ...message, company_id, grid_owner_id }

  it('kräver TLS även med avtal och lämnar kvittenser utanför E73', () => {
    expect(evaluateProductionTransportSecurity({ runtime: encrypted }).ok).toBe(true)
    expect(gridOwnerUtiltsMatches(encrypted, selected, request, sender)).toBe(true)
    for (const messageFamily of ['UTILTS_ERR', 'CONTRL', 'APERAK']) {
      expect(evaluateProductionTransportSecurity({ runtime: encrypted, messageFamily }).ok).toBe(false)
    }
    for (const changed of [{ tls_required: false }, { certificate_required: false }, { certificate_id: null },
      { receiver_certificate_id: null }, { certificate_id: company_id }, { signing_mode: 'smime' },
      { metadata: {} }, { metadata: { bilateralSmimeException: true } }, { metadata: { allowNonProdatSmime: true } },
      { metadata: { ...encrypted.metadata, encryptionMode: 'none' } },
      { metadata: { ...encrypted.metadata, bilateralUtiltsSmime: agreement } }]) {
      expect(evaluateProductionTransportSecurity({ runtime: { ...encrypted, ...changed } }).ok).toBe(false)
    }
  })

  it.each([null, true, [], {}, { ...agreement, other: true }, { ...agreement, company_id: grid_owner_id },
    { ...agreement, grid_owner_id: company_id }, { ...agreement, sender_ediel_id: '99003' },
    { ...agreement, receiver_ediel_id: '99004' }, { ...agreement, agreement_reference: '' },
    { ...agreement, agreement_reference: ' A ' }, { ...agreement, agreement_reference: 'x'.repeat(81) },
    { ...agreement, agreement_reference: 'a@b' }])('håller ogiltigt avtal i båda lägen %j', invalid => {
    for (const settings of [route, encrypted]) {
      const runtime = { ...settings, company_id, grid_owner_id, metadata: { bilateral_utilts_smime: invalid } }
      expect(evaluateProductionTransportSecurity({ runtime }).ok).toBe(false)
    }
  })

  it('stoppar byte av avtal eller certifikat mellan två i övrigt giltiga läsningar', () => {
    const next = { ...encrypted, metadata: { bilateral_utilts_smime: { ...agreement, agreement_reference: 'NEW' } } }
    expect(gridOwnerUtiltsTlsAllowed(next)).toBe(true)
    expect(gridOwnerUtiltsMatches(next, selected, request, sender)).toBe(false)
    expect(gridOwnerUtiltsMatches({ ...encrypted, certificate_id: company_id, receiver_certificate_id: company_id },
      selected, request, sender)).toBe(false)
    expect(gridOwnerUtiltsMatches({ ...route, company_id, grid_owner_id }, selected, request, sender)).toBe(false)
  })
})
