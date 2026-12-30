import { expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { resolveCanonicalRouteContext } from '@/lib/ediel/core/routeRegistry'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'
import { assertCurrentProdatSender, resolveSmtpRouteProfile } from '@/lib/ediel/transport/index.part-2'
import { outboundSenderSubaddressMatches as matches } from '@/lib/ediel/outbox/outboundSenderSubaddress'

const business = (sender: string, address: string | null, legal = sender) => ({
  direction: 'outbound', environment: 'production', message_standard: 'edifact',
  message_family: 'PRODAT', message_code: 'Z03',
  sender_sub_address: address, unb_sender_subaddress: address,
  raw_payload: `UNA:+.? 'UNB+UNOC:3+${sender}:ZZ${address ? ':' + address : ''}+54321:ZZ:PRODAT+261015:1200+123'UNH+1+PRODAT:D:97A:UN:E2SE6A'NAD+FR+${legal}:160:SVK+++++++SE'UNT+3+1'UNZ+1+123'`,
} as const)

it.each([['12345', '12345'], ['99001', '12345']])('compares only the registered transport subaddress for %s / %s', (sender, legal) => {
  const absent = business(sender, null, legal)
  const named = business(sender, 'EL', legal)
  for (const key of ['sender_subaddress', 'sender_sub_address', 'own_subaddress'] as const) {
    for (const empty of [null, '', '  ']) {
      expect(matches(absent, { [key]: empty })).toBe(true)
      expect(matches(named, { [key]: empty })).toBe(false)
    }
    expect(matches(absent, { [key]: 'EL' })).toBe(false)
    expect(matches(named, { [key]: 'EL' })).toBe(true)
    expect(matches(named, { [key]: 'SCH' })).toBe(false)
  }
  expect(matches(named, { sender_subaddress: 'EL', own_subaddress: 'SCH' })).toBe(false)
  expect(matches({ ...absent, raw_payload: named.raw_payload }, {})).toBe(false)
  expect(matches({ ...named, raw_payload: absent.raw_payload }, { sender_subaddress: 'EL' })).toBe(false)
  expect(matches({ ...absent, unb_sender_subaddress: 'EL' }, {})).toBe(false)
  expect(matches({ ...absent, raw_payload: '' }, {})).toBe(false)
  expect(matches({ ...absent, raw_payload: absent.raw_payload.repeat(2) }, {})).toBe(false)
  expect(matches({ ...absent, raw_payload: absent.raw_payload + absent.raw_payload.slice(9) }, {})).toBe(false)
})

it('requires an empty sender subaddress for E73 even when the profile and file agree', () => {
  for (const value of [null, 'EL']) {
    const row = business('12345', value)
    const raw_payload = row.raw_payload.replace('54321:ZZ:PRODAT', '54321:ZZ')
      .replace('PRODAT:D:97A:UN:E2SE6A', 'UTILTS:D:02B:UN:E5SE5A').replace('FR+12345:160:SVK+++++++SE', 'MS+12345:SVK:260')
    const request = { ...row, raw_payload, message_family: 'UTILTS', message_code: 'E73' } as const
    expect(matches(request, { sender_sub_address: value })).toBe(value === null)
  }
})

it('leaves test routes and receipt matching to their existing controls', () => {
  const row = business('12345', null)
  const mismatch = { sender_subaddress: 'EL' }
  expect(matches({ ...row, environment: 'test' }, mismatch)).toBe(true)
  expect(matches({ ...row, message_family: 'UTILTS', message_code: 'ERR' }, mismatch)).toBe(true)
  expect(matches({ ...row, message_family: 'CONTRL' }, mismatch)).toBe(true)
  expect(matches({ ...row, message_family: 'APERAK' }, mismatch)).toBe(true)
})

const lookups = vi.hoisted(() => ({ runtime: vi.fn(), profile: vi.fn(), actor: vi.fn() }))
vi.mock('@/lib/ediel/config', async load => ({
  ...await load<typeof import('@/lib/ediel/config')>(),
  getEdielRouteRuntimeByCommunicationRouteId: lookups.runtime,
}))
vi.mock('@/lib/ediel/db', async load => ({
  ...await load<typeof import('@/lib/ediel/db')>(),
  getEdielRouteProfileByCommunicationRouteId: lookups.profile,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw Error('unexpected database read') } } }))

it.each(['Z03', 'Z09', 'Z13', 'Z18', 'E73'])('holds %s at the queue and on a fresh SMTP profile read', async code => {
  const request = business('99001', null, '12345')
  lookups.actor.mockResolvedValue({ actor: { id: 'actor', company_id: 'company-a' }, senderEdielId: '99001' })
  const row = { ...request, sender_ediel_id: '99001',
    application_reference: code === 'E73' ? '23-DDQ-E66-T' : code === 'Z13' || code === 'Z18' ? '23-DGI-PRODAT' : '23-DDQ-PRODAT',
    company_id: 'company-a', communication_route_id: 'route-a',
    message_code: code, message_family: code === 'E73' ? 'UTILTS' : 'PRODAT', receiver_ediel_id: '54321',
    raw_payload: code === 'E73' ? request.raw_payload.replace('54321:ZZ:PRODAT', '54321:ZZ')
      .replace('PRODAT:D:97A:UN:E2SE6A', 'UTILTS:D:02B:UN:E5SE5A').replace('FR+12345:160:SVK+++++++SE', 'MS+12345:SVK:260')
      : request.raw_payload,
  } as EdielMessageRow
  const profile = { company_id: row.company_id, communication_route_id: row.communication_route_id, environment: row.environment,
    receiver_ediel_id: row.receiver_ediel_id, is_enabled: true, communication_route_active: true, sender_sub_address: null }
  const changed = { ...profile, sender_sub_address: 'OTHER' }
  lookups.runtime.mockResolvedValue(changed)
  await expect(evaluateEdielRouteContract(row)).resolves.toMatchObject({ ok: false, blocker: 'route_sender_subaddress_mismatch' })
  lookups.profile.mockResolvedValueOnce(profile).mockResolvedValueOnce(changed).mockResolvedValueOnce(null)
  await expect(resolveSmtpRouteProfile(row)).resolves.toEqual(profile)
  expect(lookups.profile).toHaveBeenLastCalledWith('route-a', { companyId: 'company-a' })
  await expect(resolveSmtpRouteProfile(row)).rejects.toThrow('route_sender_subaddress_mismatch')
  await expect(resolveSmtpRouteProfile(row)).rejects.toThrow('route_profile_missing')
})

vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: lookups.actor }))

it.each(['12345', '99001'])('checks the live transport actor for sender %s even if every saved alias and the file agree', async sender => {
  const request = business(sender, 'EL', '12345')
  const row = { ...request, sender_ediel_id: sender, unb_sender_id: sender, application_reference: '23-DDQ-PRODAT',
    company_id: 'company-a', communication_route_id: 'route-a', receiver_ediel_id: '54321' } as EdielMessageRow
  const profile = { company_id: row.company_id, communication_route_id: row.communication_route_id, environment: row.environment,
    actor_setting_id: 'actor', receiver_ediel_id: row.receiver_ediel_id, is_enabled: true, communication_route_active: true,
    sender_sub_address: 'EL', sender_subaddress: 'EL', own_subaddress: 'EL' }
  const actor = { id: 'actor', company_id: row.company_id, sender_subaddress_prodat: 'EL' }
  lookups.profile.mockResolvedValue(profile)
  lookups.runtime.mockResolvedValue(profile)
  lookups.actor.mockResolvedValue({ actor, senderEdielId: sender })
  await expect(resolveSmtpRouteProfile(row)).resolves.toEqual(profile)
  expect(lookups.actor).toHaveBeenLastCalledWith('production', 'company-a', 'supplier', 'PRODAT')
  for (const change of [{ sender_subaddress_prodat: null }, { sender_subaddress_prodat: 'SCH' },
    { company_id: 'company-b' }, { id: 'different' }]) {
    lookups.actor.mockResolvedValue({ actor: { ...actor, ...change }, senderEdielId: sender })
    await expect(resolveSmtpRouteProfile(row)).rejects.toThrow('route_sender_subaddress_mismatch')
    await expect(evaluateEdielRouteContract(row)).resolves.toMatchObject({ ok: false, blocker: 'route_sender_subaddress_mismatch' })
  }
  lookups.actor.mockResolvedValue({ actor, senderEdielId: '99999' })
  await expect(resolveSmtpRouteProfile(row)).rejects.toThrow('route_sender_subaddress_mismatch')
})

it('stops PRODAT when its profile or active sender changed between preparation and the final provider check', async () => {
  const row = { ...business('12345', null), sender_ediel_id: '12345', company_id: 'company-a',
    application_reference: '23-DDQ-PRODAT', communication_route_id: 'route-a' } as EdielMessageRow
  const actor = { id: 'actor', company_id: 'company-a' }
  const route = { id: 'profile', company_id: 'company-a', sender_sub_address: null, sender_subaddress: null, own_subaddress: null }
  lookups.actor.mockResolvedValue({ actor, senderEdielId: '12345' })
  lookups.profile.mockResolvedValue(route)
  const prepared = (await resolveSmtpRouteProfile(row))!
  await expect(assertCurrentProdatSender(row, prepared)).resolves.toBeUndefined()
  for (const patch of [{ own_subaddress: 'OTHER' }, { sender_subaddress: 'OTHER' }, { id: 'replacement' }]) {
    lookups.profile.mockResolvedValueOnce({ ...route, ...patch })
    await expect(assertCurrentProdatSender(row, prepared)).rejects.toThrow('route_sender_subaddress_mismatch')
  }
  lookups.actor.mockResolvedValue({ actor: { ...actor, sender_subaddress_prodat: 'NEW' }, senderEdielId: '12345' })
  await expect(assertCurrentProdatSender(row, prepared)).rejects.toThrow('route_sender_subaddress_mismatch')
})

vi.mock('@/lib/cis/db-routes', () => ({ findBestCommunicationRoute: async () => ({
  id: 'route-a', company_id: 'company-a', environment_type: 'production', target_email: 'grid@example.invalid',
  route_name: 'synthetic', target_system: 'production_ediel',
}) }))

it.each(['23-DDQ-PRODAT', '23-DGI-PRODAT', '23-DDQ-E66-T'])('prevents a route from replacing the actor subaddress for %s', async ref => {
  const request = { companyId: 'company-a', environment: 'production', requestType: 'supplier_switch',
    applicationReference: ref, receiverEdielId: '54321' } as const
  const runtime = { company_id: 'company-a', environment: 'production', application_reference: ref,
    sender_sub_address: null, sender_subaddress: null, own_subaddress: null }
  lookups.actor.mockResolvedValue({ actor: { id: 'actor', company_id: 'company-a' }, senderEdielId: '12345', senderSubAddress: null })
  lookups.runtime.mockResolvedValue(runtime)
  await expect(resolveCanonicalRouteContext(request)).resolves.toMatchObject({ senderSubAddress: null })
  for (const patch of [{ sender_subaddress: 'OTHER' }, { sender_sub_address: 'OTHER' }, { own_subaddress: 'OTHER' },
    { sender_subaddress: 'OTHER', sender_sub_address: 'OTHER', own_subaddress: 'OTHER' }]) {
    lookups.runtime.mockResolvedValue({ ...runtime, ...patch })
    await expect(resolveCanonicalRouteContext(request)).rejects.toThrow('route_sender_subaddress_mismatch')
  }
})
