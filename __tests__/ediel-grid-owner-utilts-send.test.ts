import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielRouteRuntimeRow } from '@/lib/ediel/config'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'
import { gridOwnerReceiptBlocked, receiptTransportFamily, resolveGridOwnerUtiltsTransport } from '@/lib/ediel/transport/gridOwnerUtilts'

const db = vi.hoisted(() => ({ runtime: vi.fn(), actors: vi.fn() }))
vi.mock('@/lib/ediel/config', () => ({ getEdielRouteRuntimeByCommunicationRouteId: db.runtime }))
vi.mock('@/lib/ediel/utilts/e73LocationReview', () => ({ verifyE73TransportSender: db.actors }))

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
const message = {
  ...route, receiver_email: route.target_email, message_code: 'E73', test_flag: 0, direction: 'outbound',
} as unknown as EdielMessageRow

const represented = { ...message, sender_ediel_id: '99003', unb_sender_id: '99003' }
const mandate = { legalActorId: 'company', transportActorId: 'agent', transportRelationId: 'mandate' }

beforeEach(() => {
  db.runtime.mockReset().mockResolvedValue(route)
  db.actors.mockReset().mockResolvedValue(mandate)
})

describe('Nätägarens identitet och aktuellt ombud', () => {
  it('läser bolagets väg och behörighet vid varje kontroll', async () => {
    const read = () => resolveGridOwnerUtiltsTransport(represented, profile)
    const result = await read()
    expect(result?.sender).toMatchObject({ ...mandate, legal: '99001', transport: '99003' })
    expect(db.runtime).toHaveBeenCalledWith('route-a', { companyId: 'company-a' })
    expect(db.actors).toHaveBeenCalledWith({
      companyId: 'company-a', legalSender: '99001', transportSender: '99003', role: 'DDQ',
    })
    db.actors.mockRejectedValueOnce(new Error('utilts_e73_agreement_required'))
    await expect(read()).rejects.toThrow('utilts_e73_agreement_required')
    db.runtime.mockResolvedValueOnce({ ...route, tls_required: false })
    await expect(read()).rejects.toThrow('grid_owner_utilts_tls_required')
  })

  it('kontrollerar även den företrädda parten när den är ett energitjänsteföretag', async () => {
    const request = { ...represented, application_reference: '23-DGI-E66-T' }
    const selected = { ...profile, application_reference: null }
    db.runtime.mockResolvedValueOnce({ ...route, application_reference: null })
    const result = await resolveGridOwnerUtiltsTransport(request, selected)
    expect(result?.sender.transportRelationId).toBe('mandate')
    expect(db.actors).toHaveBeenCalledWith({
      companyId: 'company-a', legalSender: '99001', transportSender: '99003', role: 'DGI',
    })
  })

  it('tillåter egen sändning endast för den egna aktören', async () => {
    db.actors.mockResolvedValueOnce({ legalActorId: 'company', transportActorId: 'company', transportRelationId: null })
    const result = await resolveGridOwnerUtiltsTransport(message, profile)
    expect(result?.sender.transportRelationId).toBe(null)
    await expect(resolveGridOwnerUtiltsTransport(message, profile)).rejects.toThrow('grid_owner_utilts_tls_required')
  })

  it.each([
    null, { ...route, company_id: 'company-b' }, { ...route, grid_owner_id: 'owner-b' },
    { ...route, target_email: 'other@example.invalid' }, { ...route, certificate_id: 'stale' },
    { ...route, route_profile_id: 'other' }, { ...route, security_policy_status: 'blocked' },
  ])('stoppar borttagen eller ändrad väg %j', async changed => {
    db.runtime.mockResolvedValueOnce(changed)
    await expect(resolveGridOwnerUtiltsTransport(represented, profile)).rejects.toThrow('grid_owner_utilts_tls_required')
  })

  it.each([
    { company_id: null }, { route_profile_id: null }, { communication_route_id: null }, { unb_receiver_id: '99005' },
    { receiver_email: 'other@example.invalid' }, { message_code: 'E74' }, { sender_ediel_id: null },
  ])('stoppar ofullständigt eller ändrat uppdrag %j', async changed => {
    await expect(resolveGridOwnerUtiltsTransport({ ...represented, ...changed }, profile)).rejects.toThrow('grid_owner_utilts_tls_required')
  })

  it.each([
    { message_family: 'CONTRL', message_code: 'CONTRL' }, { message_family: 'APERAK', message_code: 'APERAK' },
    { message_family: 'UTILTS', message_code: 'ERR' }, { message_family: 'UTILTS_ERR', message_code: 'ERR' },
  ] satisfies Partial<EdielMessageRow>[])('håller kvittens %j utanför E73', async changed => {
    const ack = { ...message, ...changed }
    const reply = { ...profile, message_family: 'EDIEL_ACK' }
    const dedicated = { ...ack, grid_owner_id: null }
    expect(receiptTransportFamily(ack)).toBe(changed.message_code === 'ERR' ? 'UTILTS_ERR' : changed.message_family)
    expect(await resolveGridOwnerUtiltsTransport(ack, reply)).toBe(null)
    expect(gridOwnerReceiptBlocked(ack, profile, 'none')).toBe(false)
    expect(gridOwnerReceiptBlocked(ack, profile, 'smime')).toBe(true)
    expect(gridOwnerReceiptBlocked(ack, null, 'none')).toBe(true)
    expect(gridOwnerReceiptBlocked(dedicated, reply, 'none')).toBe(false)
    expect(gridOwnerReceiptBlocked(dedicated, { ...reply, tls_required: false }, 'none')).toBe(true)
    expect(gridOwnerReceiptBlocked(dedicated, { ...reply, encryption_mode: 'smime' }, 'smime')).toBe(true)
    expect(db.runtime).not.toHaveBeenCalled()
    expect(db.actors).not.toHaveBeenCalled()
  })

  it('öppnar inget undantag för test, PRODAT eller andra motparter', async () => {
    expect(await resolveGridOwnerUtiltsTransport({ ...message, environment: 'test' }, profile)).toBe(null)
    expect(await resolveGridOwnerUtiltsTransport({ ...message, message_family: 'PRODAT' }, profile)).toBe(null)
    expect(await resolveGridOwnerUtiltsTransport({ ...message, grid_owner_id: null }, profile)).toBe(null)
    expect(db.runtime).not.toHaveBeenCalled()
  })
})

it('prövar avtalet för den juridiska avsändaren oberoende av aktuellt ombud', async () => {
  const company_id = '98200000-0000-4000-8000-000000000001'
  const grid_owner_id = '98200000-0000-4000-8000-000000000002'
  const id = '98200000-0000-4000-8000-000000000003'
  const agreement = { company_id, grid_owner_id, sender_ediel_id: route.sender_ediel_id,
    receiver_ediel_id: route.receiver_ediel_id, agreement_reference: 'E73-A' }
  const current = { ...route, company_id, grid_owner_id, metadata: { bilateral_utilts_smime: agreement },
    transport_security_mode: 'required_encrypted', encryption_mode: 'smime' as const,
    certificate_required: true, certificate_id: id, receiver_certificate_id: id }
  const outbound = { ...represented, company_id, grid_owner_id }
  const read = () => resolveGridOwnerUtiltsTransport(outbound, { ...profile, ...current })
  await expect(resolveGridOwnerUtiltsTransport({ ...outbound, grid_owner_id: null }, { ...profile, ...current }))
    .rejects.toThrow('grid_owner_utilts_tls_required')
  db.runtime.mockResolvedValue(current)
  await expect(read()).resolves.toMatchObject({ protection: {
    mode: 'smime', mime: 'ediel-smime-enveloped', certificateId: id, reference: 'E73-A',
  } })
  expect(db.actors).toHaveBeenCalledWith({ companyId: company_id, legalSender: '99001', transportSender: '99003', role: 'DDQ' })
  db.runtime.mockResolvedValueOnce({ ...current, metadata: { bilateral_utilts_smime: {
    ...agreement, sender_ediel_id: outbound.sender_ediel_id,
  } } })
  await expect(read()).rejects.toThrow('grid_owner_utilts_tls_required')
  db.actors.mockRejectedValueOnce(new Error('utilts_e73_agreement_required'))
  await expect(read()).rejects.toThrow('utilts_e73_agreement_required')
})
