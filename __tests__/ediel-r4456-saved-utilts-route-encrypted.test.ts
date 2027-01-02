// r4456: TR.11, NY.55
// Administratören förbereder en profil. Nätägarens EL-källa prövas separat i databasen.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ written: [] as Record<string, unknown>[], saveChannel: vi.fn(),
  actor: null as { legalActorEdielId?: string; senderEdielId: string } | null,
  source: {} as Record<string, unknown>, entry: {} as Record<string, unknown>,
  existing: null as Record<string, unknown> | null, route: {} as Record<string, unknown> }))
const COMPANY = '10000000-0000-4000-8000-000000000001', OTHER = '10000000-0000-4000-8000-000000000002', ROUTE = '20000000-0000-4000-8000-000000000001'
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'u' }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => COMPANY }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/ediel/db', () => ({ getEdielRouteProfileByCommunicationRouteId: async () => io.existing }))
vi.mock('@/lib/actor-registry/registryMarketSource', () => ({ requireElRegistryRouteSource: async () => io.source }))
vi.mock('@/lib/ediel/routeMaterializer', () => ({ getPlatformActorRoute: async () => io.entry }))
vi.mock('@/lib/cis/db', () => ({ saveCommunicationRoute: io.saveChannel }))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: async () => io.actor }))
vi.mock('@/lib/ediel/testing/retestInvalidation', () => ({ invalidateEdielAgtReadiness: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'u' } }, error: null }) },
  from: (table: string) => {
    const filters: Record<string, unknown> = {}
    const result = () => ({ data: table === 'communication_routes' && Object.entries(filters).every(([key, value]) => io.route[key] === value) ? io.route : null, error: null })
    const query = {
      select: () => query, eq: (key: string, value: unknown) => { filters[key] = value; return query }, is: () => query, order: () => query, limit: () => query,
      insert: (row: Record<string, unknown>) => { if (table === 'ediel_route_profiles' || table === 'communication_routes') io.written.push(row); return query }, update: (row: Record<string, unknown>) => { if (table === 'ediel_route_profiles' || table === 'communication_routes') io.written.push(row); return query },
      maybeSingle: async () => result(), single: async () => table === 'communication_routes' ? result() : { data: { id: 'new' }, error: null },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    }
    return query
  },
}) }))

import { createEdielBootstrapRouteAction, saveEdielRouteProfileAction, saveEdielCommunicationRouteAction,
  quickFixEdielTargetEmailAction, quickFixEdielRouteActivationAction, quickFixEdielProfileBasicsAction } from '@/app/admin/ediel/routes/actions'

const save = async (values: Record<string, string | undefined>) => {
  const form = new FormData()
  for (const [key, value] of Object.entries({ communicationRouteId: ROUTE, environment: 'production', messageFamily: 'UTILTS', isEnabled: 'true', encryptionMode: 'none', ...values })) if (value !== undefined) form.set(key, value)
  await saveEdielRouteProfileAction(form)
  return io.written[0]
}
beforeEach(() => {
  io.written = []; io.existing = null; io.route = { id: ROUTE, company_id: COMPANY }
  io.actor = { legalActorEdielId: '11001', senderEdielId: '54321' }
  io.saveChannel.mockReset().mockResolvedValue({ id: ROUTE })
})

describe('redan registrerad kvittens i produktion', () => {
  const receiptForm = () => {
    const form = new FormData()
    for (const [k, v] of Object.entries({ id: ROUTE, routeId: ROUTE, activateRoute: 'true', enableEdiel: 'true',
      route_scope: 'meter_values', route_name: 'E73', route_type: 'ediel_partner', target_system: 'production_ediel',
      targetEmail: 'ny@motpart.example', is_active: 'true' })) form.set(k, v)
    return form
  }
  beforeEach(() => {
    Object.assign(io.route, { route_scope: 'ediel_ack', environment_type: 'production' })
    io.existing = { id: 'existing', company_id: COMPANY, communication_route_id: ROUTE, environment: 'production',
      message_family: 'EDIEL_ACK', application_reference: null, tls_required: true, transport_security_mode: 'unencrypted',
      encryption_mode: 'none', signing_mode: 'none', certificate_required: false, security_policy_status: 'approved',
      is_active: true, metadata: { materialized_from: 'ediel_reply_routes', replyFamily: 'UTILTS' } }
  })
  it.each([false, true])('bevarar referens, godkännande, adress och aktivering när is_enabled är %s', async active => {
    io.route.is_active = active
    io.existing = { ...io.existing, is_enabled: active, is_production_ready: active }
    await expect(save({ messageFamily: 'EDIEL_ACK', isEnabled: String(active) })).rejects.toThrow('ordinarie prövningen')
    await expect(save({ messageFamily: 'UTILTS', businessCode: 'ERR' })).rejects.toThrow('ordinarie prövningen')
    await expect(save({ environment: 'test', messageFamily: 'CONTRL' })).rejects.toThrow('ordinarie prövningen')
    for (const action of [saveEdielCommunicationRouteAction, quickFixEdielTargetEmailAction, quickFixEdielRouteActivationAction, quickFixEdielProfileBasicsAction]) {
      await expect(action(receiptForm())).rejects.toThrow('ordinarie prövningen')
    }
    expect(io.saveChannel).not.toHaveBeenCalled()
    expect(io.written).toEqual([])
  })
  it('kontrollerar TLS och certifikatkravet före spärren för vanliga ändringar', async () => {
    await expect(save({ messageFamily: 'EDIEL_ACK', encryptionMode: 'smime' })).rejects.toThrow('TLS utan S/MIME')
    io.existing = { ...io.existing, tls_required: false }
    await expect(quickFixEdielRouteActivationAction(receiptForm())).rejects.toThrow('TLS utan S/MIME')
    expect(io.written).toEqual([])
  })
})

describe('UTILTS för andra mottagare än registrerade nätägare', () => {
  it.each([{}, { transportSecurityMode: 'unencrypted' }, { businessCode: 'E66' }, { messageFamily: 'utilts' }])('krypteras i produktion: %o', async values => {
    expect(await save(values)).toMatchObject({ company_id: COMPANY, encryption_mode: 'smime', transport_security_mode: 'required_encrypted', certificate_required: true, allow_unencrypted_production: false })
  })
  it('en rutt som redan finns blir krypterad när den sparas om', async () => {
    io.existing = { id: 'old', message_family: 'UTILTS', encryption_mode: 'none' }
    expect(await save({ messageFamily: '', encryptionMode: '' })).toMatchObject({ encryption_mode: 'smime', transport_security_mode: 'required_encrypted' })
  })
  it('behåller ett läge som väntar på kontroll', async () => {
    expect(await save({ transportSecurityMode: 'needs_verification' })).toMatchObject({ encryption_mode: 'smime', transport_security_mode: 'needs_verification' })
  })
  it('nekar undantaget för okrypterad produktion och sparar inget', async () => {
    await expect(save({ allowUnencryptedProduction: 'true', allowUnencryptedProductionExpiresAt: '2099-01-01', allowUnencryptedProductionReason: 'x' })).rejects.toThrow('Mätvärden krypteras alltid vid sändning i drift')
    expect(io.written).toEqual([])
  })
  it.each([{ messageFamily: 'CONTRL' }, { messageFamily: 'APERAK' }, { businessCode: 'ERR' }, { environment: 'test' }])('ändrar inte %o', async values => {
    expect(await save(values)).toMatchObject({ encryption_mode: 'none', transport_security_mode: 'unencrypted', certificate_required: false })
  })
  it.each([{ message_code: 'ERR' }, { business_code: 'ERR' }])('ändrar inte en sparad kvittens: %o', async code => {
    io.existing = { id: 'old', message_family: 'UTILTS', encryption_mode: 'none', ...code }
    expect(await save({})).toMatchObject({ encryption_mode: 'none', transport_security_mode: 'unencrypted' })
  })
  it.each([{ message_code: 'ERR' }, { business_code: 'ERR' }])('en ny kod i formuläret går före den sparade kvittensen: %o', async code => {
    io.existing = { id: 'old', message_family: 'UTILTS', encryption_mode: 'none', ...code }
    expect(await save({ businessCode: 'E66' })).toMatchObject({ encryption_mode: 'smime', transport_security_mode: 'required_encrypted' })
  })
  it('efter bytet till en ny kod avgör den, även när kodfältet är tomt', async () => {
    io.existing = { id: 'old', message_family: 'UTILTS', encryption_mode: 'none', business_code: 'E66', message_code: 'ERR' }
    expect(await save({})).toMatchObject({ encryption_mode: 'smime', transport_security_mode: 'required_encrypted' })
  })
  it('ett annat bolags rutt kan inte sparas', async () => {
    io.route = { id: ROUTE, company_id: OTHER }
    await expect(save({})).rejects.toThrow()
    expect(io.written).toEqual([])
  })
})

describe('UTILTS till en registrerad nätägare', () => {
  const values = { defaultTestFlag: '0', receiverEdielId: '91101', senderEdielId: '11001', businessCode: 'E73' }
  const address = 'nat@motpart.example'
  const existing = { id: 'existing', company_id: COMPANY, communication_route_id: ROUTE, route_version: 3, environment: 'production',
    message_family: 'UTILTS', is_active: true, is_enabled: true, production_mode: 'disabled', security_policy_status: 'not_checked',
    transport_type: 'smtp', tls_required: true, certificate_required: false, encryption_mode: 'none', receiver_email: address,
    default_test_flag: 0, message_standard: 'edifact', payload_format: 'edifact' }
  beforeEach(() => {
    Object.assign(io.route, { grid_owner_id: 'grid', market_party_role: 'grid_owner', route_group: 'grid_owner', environment_type: 'production',
      route_scope: 'meter_values', route_type: 'ediel_partner', target_system: 'production_ediel', target_email: address, endpoint: address,
      counterparty_ediel_id: '91101', is_active: true })
  })
  it.each([{ messageFamily: 'UTILTS' }, { messageFamily: 'utilts', businessCode: 'ERR' }, { route_scope: 'meter_values' },
    { messageFamily: 'UTILTS', environment: 'test', environmentType: 'production' }])('avvisar ofullständig snabbstart före första skrivning %o', async changed => {
    const form = new FormData()
    for (const [key, value] of Object.entries({ environment: 'production', grid_owner_id: 'grid', ...changed })) {
      if (value) form.set(key, value)
    }
    await expect(createEdielBootstrapRouteAction(form)).rejects.toThrow('Använd aktörsregistrets inställningar för nätägarens mätvärden och kvittenser.')
    expect(io.saveChannel).not.toHaveBeenCalled()
    expect(io.written).toEqual([])
  })
  it('använder bolagets eget id även när ombudet står för transporten', async () => {
    expect(await save({ ...values, senderEdielId: undefined })).toMatchObject({ sender_ediel_id: '11001', own_ediel_id: '11001' })
  })
  it('kräver en styrkt egen identitet, aldrig ombudets id', async () => {
    await expect(save({ ...values, senderEdielId: '54321' })).rejects.toThrow('eget Ediel-id')
    io.actor = { senderEdielId: '54321' }
    await expect(save(values)).rejects.toThrow('eget Ediel-id')
    expect(io.written).toEqual([])
  })
  it.each(['23-DDQ-E66-S','23-DDQ-E66-T','23-DDQ-S02-S','23-DGI-E66-T'])('tillåter rätt E73-referens %s', async reference => {
    expect(await save({ ...values, applicationReference: reference })).toMatchObject({ application_reference: reference })
  })
  it.each(['23-DGI-E66-S','23-DEA-E66-T','23-DDK-E66-S'])('nekar annan referens %s', async reference => {
    await expect(save({ ...values, applicationReference: reference })).rejects.toThrow('applikationsreferens')
    expect(io.written).toEqual([])
  })
  it.each([{ encryptionMode: 'smime' }, { transportSecurityMode: 'required_encrypted' }, { signingMode: 'smime' },
    { certificateRequired: 'true' }, { certificateId: 'x' }, { receiverCertificateId: 'x' }])('nekar kvittens med certifikatkrav %o', async changed => {
    for (const receipt of [{ businessCode: 'ERR' }, { messageFamily: 'UTILTS_ERR' }, { messageFamily: 'CONTRL' }, { messageFamily: 'APERAK' }]) {
      await expect(save({ ...values, ...receipt, ...changed })).rejects.toThrow('TLS utan S/MIME')
    }
    io.route = { id: ROUTE, company_id: COMPANY, route_scope: 'ediel_ack' }
    await expect(save({ messageFamily: 'EDIEL_ACK', ...changed })).rejects.toThrow('TLS utan S/MIME')
    expect(io.written).toEqual([])
  })
  function registerReceiver() {
    io.route.auth_config = { platform_actor_route_id: 'route', platform_market_actor_id: 'owner' }
    io.source = { actorId: 'owner', roles: ['grid_owner'], legalEdielId: '91101', wire: { interchangePartyId: '91101',
      family: 'UTILTS', environment: 'production', transport: 'smtp', subaddress: null, applicationReference: null, address } }
    io.entry = { actor_id: 'owner', party_id: '91101', interchange_party_id: '91101', communication_address: address, is_verified: true,
      auto_send_allowed: true, status: 'active', communication_type: 'smtp', subaddress: null, application_reference: null,
      message_family: 'UTILTS', environment: 'production', metadata: { subaddress_status: 'not_required_confirmed' } }
  }
  describe('S/MIME enligt separat överenskommelse', () => {
    const owner = '30000000-0000-4000-8000-000000000001'
    const cert = '40000000-0000-4000-8000-000000000002'
    const encrypted = { ...values, utiltsAgreement: 'true', utiltsAgreementReference: 'NAT/2026-04',
      encryptionMode: 'smime', transportSecurityMode: 'required_encrypted', certificateRequired: 'true', receiverCertificateId: cert }
    const contract = { company_id: COMPANY, grid_owner_id: owner, sender_ediel_id: '11001',
      receiver_ediel_id: '91101', agreement_reference: 'NAT/2026-04' }
    beforeEach(() => {
      registerReceiver()
      io.route.grid_owner_id = owner
      io.existing = { ...existing, is_production_ready: false, metadata: { platform_actor_route_id: 'route',
        platform_market_actor_id: 'owner', receiver_subaddress_status: 'not_required_confirmed', sender_settings_id: 'sender' } }
    })

    it('binder ett avtal till rätt bolag och nätägare och kräver en ny prövning', async () => {
      expect(await save(encrypted)).toMatchObject({
        metadata: { bilateral_utilts_smime: contract, platform_actor_route_id: 'route', receiver_subaddress_status: 'not_required_confirmed' },
        tls_required: true, transport_security_mode: 'required_encrypted', encryption_mode: 'smime', signing_mode: 'none',
        receiver_certificate_id: cert, certificate_id: cert, certificate_required: true, allow_unencrypted_production: false,
        production_mode: 'disabled', security_policy_status: 'not_checked', is_production_ready: false, updated_by: 'u',
      })
      expect(io.written).toHaveLength(1)
      expect(io.saveChannel).not.toHaveBeenCalled()
    })
    it('låter en avstängd TLS-profil få avtal utan att tappa källuppgifter', async () => {
      io.existing = { ...existing, is_production_ready: false, actor_setting_id: 'sender', metadata: { platform_actor_route_id: 'route' } }
      expect(await save(encrypted)).toMatchObject({ metadata: { bilateral_utilts_smime: contract, platform_actor_route_id: 'route' },
        tls_required: true, encryption_mode: 'smime', production_mode: 'disabled', is_production_ready: false })
    })
    it('nekar registrering innan bolagets väg har förberetts', async () => {
      for (const profile of [null, existing, { ...io.existing, is_enabled: false }, { ...io.existing, is_production_ready: true },
        { ...io.existing, production_mode: 'live' }, { ...io.existing, metadata: { platform_actor_route_id: 'route' } }]) {
        io.existing = profile
        await expect(save(encrypted)).rejects.toThrow()
      }
      expect(io.written).toEqual([])
    })
    it.each([{ utiltsAgreement: 'false' }, { utiltsAgreementReference: '' }, { utiltsAgreementReference: ' ' },
      { utiltsAgreementReference: 'https://ex.invalid/?a=1' }, { utiltsAgreementReference: 'a'.repeat(81) },
      { certificateRequired: 'false' }, { receiverCertificateId: '' }, { receiverCertificateId: 'x' }, { certificateId: owner },
      { encryptionMode: 'none' }, { signingMode: 'smime' }, { transportSecurityMode: 'unencrypted' },
      { receiverEdielId: '91102' }, { businessCode: 'ERR' }, { messageFamily: 'PRODAT' }, { environment: 'test' }])(
      'nekar ofullständig eller felriktad konfiguration %o', async changed => {
        await expect(save({ ...encrypted, ...changed })).rejects.toThrow()
        expect(io.written).toEqual([])
      })
    it('vägrar nedgradering, utbyte av motpart och avtal på ett annat bolag', async () => {
      io.existing = { ...existing, is_production_ready: false, metadata: { bilateral_utilts_smime: contract,
        sender_settings_id: 'sender', platform_actor_route_id: 'route' }, company_id: COMPANY,
        receiver_ediel_id: '91101', sender_ediel_id: '11001', encryption_mode: 'smime', signing_mode: 'none',
        transport_security_mode: 'required_encrypted', certificate_required: true, certificate_id: cert,
        receiver_certificate_id: cert, allow_unencrypted_production: false }
      await expect(save(values)).rejects.toThrow('befintligt S/MIME-avtal')
      io.route.grid_owner_id = OTHER
      await expect(save(encrypted)).rejects.toThrow('befintligt S/MIME-avtal')
      io.route.company_id = OTHER
      await expect(save(encrypted)).rejects.toThrow('annat bolag')
      expect(io.written).toEqual([])
    })
  })

  it('överför en styrkt tom underadress till själva profilen', async () => {
    registerReceiver()
    expect(await save(values)).toMatchObject({ is_production_ready: false, metadata: { receiver_subaddress_status: 'not_required_confirmed',
      platform_actor_route_id: 'route', platform_market_actor_id: 'owner' } })
  })
  it.each([{ is_verified: false }, { actor_id: 'other' }, { metadata: {} }, { subaddress: 'PRODAT' },
    { metadata: { subaddress_status: 'not_required_confirmed', sourceTargetConflict: true } },
    { metadata: { subaddress_status: 'not_required_confirmed', blank_subaddress_requires_review: true } }])('nekar motstridigt underlag %o', async changed => {
    registerReceiver()
    Object.assign(io.entry, changed)
    await expect(save(values)).rejects.toThrow('EL-registret')
    expect(io.written).toEqual([])
  })
  it('förbereder en profil med TLS och kräver godkännande före utskick', async () => {
    expect(await save(values)).toMatchObject({ message_family: 'UTILTS', encryption_mode: 'none', signing_mode: 'none',
      tls_required: true, transport_security_mode: 'unencrypted', certificate_id: null, receiver_certificate_id: null, certificate_required: false,
      smtp_to: address, receiver_email: address, application_reference: null, sender_sub_address: null, allow_unencrypted_production: false,
      is_production_ready: false, production_mode: 'disabled', security_policy_status: 'not_checked' })
  })
  it('behåller en giltig referens vid ändring', async () => {
    io.existing = { ...existing, application_reference: '23-DDQ-E66-T' }
    expect(await save(values)).toMatchObject({ application_reference: '23-DDQ-E66-T', encryption_mode: 'none', tls_required: true })
  })
  it.each([{ receiverEdielId: '91102' }, { businessCode: 'E66' }, { encryptionMode: 'smime' }, { encryptionMode: 'pgp' },
    { receiverCertificateId: 'x' }, { certificateRequired: 'true' }, { signingMode: 'smime' }, { transportSecurityMode: 'needs_verification' },
    { transportSecurityMode: 'required_encrypted' }, { senderSubAddress: 'TEST' }, { receiverSubAddress: 'TEST' },
    { defaultTestFlag: '1' }, { applicationReference: '23-DDQ-PRODAT' }])('nekar motstridiga uppgifter %o', async changed => {
    await expect(save({ ...values, ...changed })).rejects.toThrow()
    expect(io.written).toEqual([])
  })
  it.each([{ grid_owner_id: null }, { market_party_role: 'supplier' }, { route_scope: 'ediel_ack' }, { is_active: false },
    { company_id: OTHER }, { target_email: 'annan@motpart.example' }])('nekar en annan väg %o', async changed => {
    Object.assign(io.route, changed)
    await expect(save(values)).rejects.toThrow()
    expect(io.written).toEqual([])
  })
  it.each([{ certificate_id: 'x' }, { receiver_certificate_id: 'x' }, { encryption_mode: 'smime' }, { certificate_required: true }, { transport_security_mode: 'encrypted' }, { security_policy_status: 'needs_verification' },
    { production_mode: 'live' }, { tls_required: false }, { is_enabled: false }, { metadata: { quarantineReason: 'x' } }])('skriver aldrig över %o', async changed => {
    io.existing = { ...existing, ...changed }
    await expect(save(values)).rejects.toThrow()
    expect(io.written).toEqual([])
  })
  it.each([{ businessCode: 'ERR' }, { messageFamily: 'PRODAT' }, { environment: 'test' }])('låter inte formuläret byta avtal för en befintlig väg %o', async changed => {
    io.existing = existing
    await expect(save({ ...values, ...changed })).rejects.toThrow()
    expect(io.written).toEqual([])
  })
  it('låter AGT och kvittenser använda sin egen inställning', async () => {
    for (const change of [{ environment: 'test' }, { businessCode: 'ERR' }]) {
      io.written = []
      expect(await save({ ...values, ...change })).toMatchObject({ encryption_mode: 'none', security_policy_status: 'test_unencrypted_allowed' })
    }
  })
})

it('visar avtalet i valt bolag även med en inaktiv profil och stoppar andra läsfel', async () => {
  const owner = '30000000-0000-4000-8000-000000000001'
  const cert = '40000000-0000-4000-8000-000000000002'
  const route = { company_id: COMPANY, route_type: 'ediel_partner', target_system: 'production_ediel',
    route_scope: 'meter_values', grid_owner_id: owner, is_active: true }
  const channels = [{ ...route, id: ROUTE, route_name: 'Nät A' }, { ...route, id: 'old', route_name: 'Äldre väg' }]
  const read = vi.fn(async (id: string, options: { companyId: string }) => {
    expect(options).toEqual({ companyId: COMPANY })
    if (id === 'old') throw Object.assign(new Error('inactive'), { code: 'ediel_route_profile_inactive' })
    return { ...route, environment: 'production', message_family: 'UTILTS', sender_ediel_id: '11001', receiver_ediel_id: '91101',
      metadata: { bilateral_utilts_smime: { company_id: COMPANY, grid_owner_id: owner, sender_ediel_id: '11001',
        receiver_ediel_id: '91101', agreement_reference: 'NAT/2026-04' } },
      encryption_mode: 'smime', transport_security_mode: 'required_encrypted', certificate_id: cert, receiver_certificate_id: cert,
      signing_mode: 'none', certificate_required: true, tls_required: true, allow_unencrypted_production: false }
  })
  vi.doMock('@/lib/ediel/config', () => ({ getEdielRouteRuntimeByCommunicationRouteId: read,
    explainEdielRouteRuntime: () => ({ issues: [], isReadyForOutbound: false }) }))
  vi.doMock('@/components/admin/AdminHeader', () => ({ default: () => null }))
  const presets: Array<{gridOwnerId: string | null}> = []
  vi.doMock('@/components/admin/ediel/EdielReceiverPresetPicker', () => ({ default: (props: {presets: typeof presets}) => {
    presets.push(...props.presets)
    return null
  } }))
  vi.doMock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ userId: 'u' }), isPlatformAdminContext: () => true }))
  vi.doMock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: COMPANY }) }))
  vi.doMock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: async () => null }))
  vi.doMock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
    from: (table: string) => {
      const q = { select: () => q, order: () => q, or: () => q, eq: (key: string, value: string) => {
        expect([key, value]).toEqual(['company_id', COMPANY])
        return q
      }, data: table === 'communication_routes' ? channels : [
        { id: owner, name: 'Äldre nätbolag', ediel_id: '91101', is_active: false },
        { id: 'active', name: 'Aktivt nätbolag', ediel_id: '91102', is_active: true },
        { id: 'unrelated', name: 'Annat avslutat nätbolag', ediel_id: '91103', is_active: false },
      ] }
      return q
    },
  }) }))
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { default: Routes } = await import('@/app/admin/ediel/routes/legacy/page')
  const html = renderToStaticMarkup(await Routes())
  const choices = Array.from(html.matchAll(/<select[^>]*name="grid_owner_id"[^>]*>([\s\S]*?)<\/select>/g), match => match[1])
  expect(choices).toHaveLength(1)
  expect(choices.every(list => list.includes('Äldre nätbolag') && list.includes('Aktivt nätbolag'))).toBe(true)
  expect(html).not.toContain('Annat avslutat nätbolag')
  expect([...new Set(presets.map(row => row.gridOwnerId))]).toEqual(['active'])
  expect(html).toContain('Profilen är inaktiv')
  expect(html).toContain('value="NAT/2026-04"')
  expect(html.match(/name="utiltsAgreement"/g)).toHaveLength(1)
  read.mockRejectedValueOnce(new Error('profile_read_failed'))
  await expect(Routes()).rejects.toThrow('profile_read_failed')
  channels.length = 0
  presets.length = 0
  const empty = renderToStaticMarkup(await Routes())
  expect(empty).toContain('Ingen specifik nätägare')
  expect(empty).toContain('Aktivt nätbolag')
  expect(empty).not.toContain('Äldre nätbolag')
  expect(empty).not.toContain('Annat avslutat nätbolag')
  expect(presets.map(row => row.gridOwnerId)).toEqual(['active'])
})

describe('snabbrättning av brevlåda och aktivering', () => {
  const form = () => { const f = new FormData(); f.set('routeId', ROUTE); f.set('mailbox', 'ny@bolag.example'); f.set('enableEdiel', 'true'); return f }
  const stored = { id: 'old', company_id: COMPANY, environment: 'production', message_family: 'PRODAT', encryption_mode: 'smime', is_enabled: true,
    transport_security_mode: 'encrypted', certificate_required: false, certificate_id: 'gammalt', receiver_certificate_id: 'mottagare' }
  it.each([['brevlåda', quickFixEdielProfileBasicsAction], ['aktivering', quickFixEdielRouteActivationAction]])('%s ändrar inte det sparade skyddet', async (_, action) => {
    io.existing = stored
    await action(form())
    expect(io.written.at(-1)).toMatchObject({ transport_security_mode: 'encrypted', certificate_required: false, encryption_mode: 'smime', receiver_certificate_id: 'mottagare' })
  })
  it('en rutt utan sparat skydd får fortfarande det säkra läget', async () => {
    io.existing = { ...stored, transport_security_mode: null, certificate_required: null }
    await quickFixEdielProfileBasicsAction(form())
    expect(io.written.at(-1)).toMatchObject({ transport_security_mode: 'required_encrypted', certificate_required: true, mailbox: 'ny@bolag.example' })
  })
})
