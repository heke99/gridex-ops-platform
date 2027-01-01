import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { approveRouteProfileForProduction, evaluateRouteProfileProductionReadiness } from '@/lib/ediel/routeProfileProductionReadiness'
import { materializeCompanyGridOwnerRoute, materializePlatformActorRoute } from '@/lib/ediel/routeMaterializer'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  source: vi.fn(), dispatch: vi.fn(), sender: vi.fn(), actor: vi.fn(), from: vi.fn(), rpc: vi.fn(), ready: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/actor-registry/registryMarketSource', () => ({
  readRegistryRouteSource: io.source, requireElRegistryRouteSource: io.source, requireRegistryDispatchSource: io.dispatch,
}))
vi.mock('@/lib/ediel/senderSettingsResolver', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/senderSettingsResolver')>(), resolveSenderSettings: io.sender,
}))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: io.actor }))
vi.mock('@/lib/ediel/companyRouteReadiness', () => ({ getCompanyGridOwnerRouteReadiness: io.ready }))

const uid = (n: number) => `90000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uid(1), owner = uid(2), registry = uid(3), actor = uid(4), setting = uid(5)
const channel = uid(6), profile = uid(7), mapping = uid(8), smtp = 'network@example.invalid'
const scope = { companyId: company, gridOwnerId: owner, platformActorRouteId: registry }
const open = () => approveRouteProfileForProduction({ routeProfileId: profile, actorUserId: uid(9) })
const check = () => evaluateRouteProfileProductionReadiness({ routeProfileId: profile, applyFixes: true })
const prepare = () => materializeCompanyGridOwnerRoute(scope)
const bulk = () => materializePlatformActorRoute({ platformActorRouteId: registry })
const tables: Record<string, Row> = {}
let writes: Row[], source: Row, sender: Row, identity: Row, result: Row, ready: Row

function storage(table: string) {
  if (!tables[table]) throw new Error('unexpected_table_' + table)
  const filters: Array<[string, unknown]> = []
  let patch: Row | null = null
  const read = () => {
    const row = tables[table]
    if (table === 'gridex_company_route_readiness_v') {
      expect(filters).toEqual([['company_id', company], ['grid_owner_id', owner], ['platform_actor_route_id', registry],
        ['environment', 'production'], ['message_family', 'UTILTS'], ['sender_settings_id', setting]])
    }
    if (!filters.every(([key, value]) => row[key] === value)) return null
    if (patch) {
      expect(table).toBe('ediel_route_profiles')
      expect(filters).toEqual([['company_id', company], ['id', profile], ['route_version', 5]])
      writes.push(patch)
      Object.assign(row, patch)
    }
    return { ...row }
  }
  const query = {
    select: (columns?: string) => {
      if (table === 'company_market_party_routes') expect(columns?.split(',')).toContain('metadata')
      return query
    },
    or: () => query,
    update(values: Row) { patch = values; return query },
    eq(key: string, value: unknown) { filters.push([key, value]); return query },
    async maybeSingle() { return { data: read(), error: null } },
    then(resolve: (result: unknown) => void) {
      const row = read()
      const data = row ? [row] : []
      if (table === 'ediel_mailboxes' && row?.duplicate) data.push({ ...row, id: uid(99) })
      if (table === 'ediel_mailboxes' && row?.additional) data.push({ ...row, id: uid(98), ...row.additional as Row })
      resolve({ data, error: null })
    },
  }
  return query
}

afterEach(() => vi.unstubAllEnvs())
beforeEach(() => {
  vi.stubEnv('EDIEL_SMTP_USER', 'sender@example.invalid')
  vi.stubEnv('EDIEL_SMTP_FROM', 'sender@example.invalid')
  vi.stubEnv('EDIEL_SMTP_PASS', 'syntetiskt')
  vi.clearAllMocks()
  writes = []
  const receiver = '99002'
  const metadata = { platform_actor_route_id: registry, platform_market_actor_id: actor, sender_settings_id: setting }
  const current = { company_id: company, environment: 'production', is_active: true }
  sender = { ...current, id: setting, ediel_id: '99001', actor_role: 'supplier', production_send_lock_enabled: true,
    first_production_send_approved: true, default_application_reference: '23-DDQ-PRODAT' }
  tables.ediel_actor_settings = sender
  identity = { actor: sender, legalActorEdielId: '99001', senderEdielId: '99003', actorRole: 'supplier' }
  source = { actorId: actor, routeId: registry, market: 'EL', legalEdielId: receiver, roles: ['grid_owner'],
    wire: { actorId: actor, family: 'UTILTS', environment: 'production', subaddress: null, address: smtp,
      partyId: receiver, interchangePartyId: receiver, transport: 'smtp', applicationReference: null } }
  tables.companies = { id: company, production_mailbox: 'sender@example.invalid', ediel_shared_transport_mode: 'shared_platform_mailbox' }
  tables.ediel_mailboxes = { ...current, id: uid(15), company_id: null, is_shared_platform_mailbox: true, email_address: 'sender@example.invalid' }
  tables.ediel_route_profiles = { ...current, id: profile, mailbox: 'sender@example.invalid', communication_route_id: channel, route_version: 5, metadata,
    environment_type: 'production', message_family: 'UTILTS', message_standard: 'edifact', payload_format: 'edifact',
    transport_type: 'smtp', sender_ediel_id: '99001', receiver_ediel_id: receiver, application_reference: null,
    is_enabled: true, security_policy_status: 'not_checked', default_test_flag: 0, tls_required: true,
    encryption_mode: 'none', transport_security_mode: 'unencrypted', certificate_required: false, receiver_email: smtp,
    smtp_to: smtp, is_production_ready: false, production_mode: 'disabled' }
  tables.communication_routes = { ...current, id: channel, environment_type: 'production', grid_owner_id: owner,
    route_group: 'grid_owner', market_party_role: 'grid_owner', route_scope: 'meter_values', route_type: 'ediel_partner',
    target_system: 'production_ediel', auth_config: metadata, endpoint: smtp, target_email: smtp, counterparty_ediel_id: receiver }
  tables.grid_owners = { ...current, id: owner, platform_market_actor_id: actor, ediel_id: receiver, lifecycle_status: 'active',
    not_seen_in_latest_import: false, actor_registry_status: 'verified', manual_review_required: false, excluded_from_electricity_scope: false }
  tables.platform_actor_routes = { id: registry, actor_id: actor, registry_market: 'EL', environment: 'production',
    message_family: 'UTILTS', application_reference: null, status: 'active', is_verified: true, auto_send_allowed: true,
    party_id: receiver, interchange_party_id: receiver, communication_address: smtp, communication_type: 'smtp', subaddress: null,
    metadata: { subaddress_status: 'not_required_confirmed', blank_subaddress_requires_review: false } }
  tables.company_market_party_routes = { ...current, id: mapping, market_party_id: actor, platform_actor_route_id: registry,
    communication_route_id: channel, route_profile_id: profile, message_family: 'UTILTS', active: true }
  result = { ...current, result_status: 'materialized', message_family: 'UTILTS', message_code: null, grid_owner_id: owner,
    grid_owner_ediel_id: receiver, platform_actor_route_id: registry, communication_route_id: channel, ediel_route_profile_id: profile,
    company_market_party_route_id: mapping, repaired_outbound_count: 0, repaired_customer_info_count: 0 }
  ready = { ...result, operational_route_ready: true, sender_settings_id: setting, platform_market_actor_id: actor }
  io.from.mockImplementation(storage)
  io.actor.mockResolvedValue(identity)
  io.sender.mockResolvedValue({ status: 'resolved', setting: sender, matches: [sender] })
  io.source.mockResolvedValue(source)
  io.dispatch.mockResolvedValue(source)
  io.rpc.mockResolvedValue({ data: [result], error: null })
  tables.gridex_company_route_readiness_v = ready
})

describe('Nätägarens UTILTS-profil i produktion', () => {
  it('förbereder varje bolag genom exakt en avgränsad transaktion utan att öppna profilen', async () => {
    expect((await prepare()).status).toBe('materialized')
    expect((await bulk())[0].status).toBe('materialized')
    expect(io.rpc).toHaveBeenCalledTimes(2)
    for (const call of io.rpc.mock.calls) {
      expect(call).toEqual(['gridex_materialize_company_operational_routes', {
        p_company_id: company, p_grid_owner_id: owner, p_platform_actor_route_id: registry,
        p_message_family: 'UTILTS', p_message_code: null, p_environment: 'production', p_dry_run: false,
      }])
    }
    expect(writes).toEqual([])
  })

  it.each(['23-DDQ-E66-S', '23-DDQ-E66-T', '23-DDQ-S02-S', '23-DGI-E66-T'])('binder E73, inställning och referens %s', async reference => {
    const role = reference.includes('DGI') ? 'energy_service_company' : 'supplier'
    sender.actor_role = role
    identity.actorRole = role
    const entry = tables.platform_actor_routes
    entry.application_reference = reference
    entry.metadata = { subaddress_status: 'not_required_confirmed', message_code: 'E73' }
    Object.assign(source.wire as Row, { applicationReference: reference })
    Object.assign(tables.ediel_route_profiles, { message_code: 'E73', application_reference: reference })
    result.message_code = ready.message_code = tables.company_market_party_routes.message_code = 'E73'
    expect((await prepare()).status).toBe('materialized')
    expect(io.rpc.mock.calls[0][1].p_message_code).toBe('E73')
    expect((await open()).ready).toBe(true)
    expect(io.actor).toHaveBeenCalledWith('production', company, role, 'UTILTS')
  })

  it('lämnar profilen stängd vid fel SMTP-konto', async () => {
    vi.stubEnv('EDIEL_SMTP_USER', 'other@example.invalid')
    expect(await open()).toMatchObject({ ready: false, blockers: [{ code: 'missing_production_transport' }] })
    expect(writes).toEqual([])
  })

  it('godkänner aldrig en inaktuell version och försöker inte igen på en version som användaren inte har sett', async () => {
    io.dispatch.mockImplementation(async () => {
      tables.ediel_route_profiles.route_version = 6
      return source
    })
    await expect(open()).rejects.toThrow('route_profile_changed_during_check')
    expect(io.dispatch).toHaveBeenCalledTimes(1)
    expect(writes).toEqual([])
  })

  it('försöker aldrig med separata skrivningar vid konflikt, avbrott eller försök att reparera andra ärenden', async () => {
    io.rpc.mockResolvedValueOnce({ data: [], error: null })
    expect((await prepare()).status).toBe('blocked')
    io.rpc.mockResolvedValueOnce({ data: null, error: new Error('conflict') })
    expect((await prepare()).status).toBe('blocked')
    result.repaired_outbound_count = 1
    expect((await prepare()).status).toBe('blocked')
    result.repaired_outbound_count = 0
    ready.sender_settings_id = uid(22)
    expect((await prepare()).status).toBe('blocked')
    expect(writes).toEqual([])
  })

  it('stoppar fel marknadsroll, egen mottagare och obekräftad tom underadress före första skrivningen', async () => {
    source.roles = ['supplier']
    expect((await prepare()).status).toBe('blocked')
    source.roles = ['grid_owner']
    identity.senderEdielId = source.legalEdielId
    expect((await prepare()).status).toBe('blocked')
    identity.senderEdielId = '99003'
    tables.platform_actor_routes.metadata = {}
    expect((await prepare()).status).toBe('blocked')
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('kräver godkännande av samma version och styrkt EL-källa även när ombudet har ett annat id', async () => {
    expect((await check()).ready).toBe(false)
    expect(writes).toEqual([])
    expect((await open()).ready).toBe(true)
    expect(io.dispatch).toHaveBeenCalledWith({ companyId: company, communicationRouteId: channel, routeProfileId: profile,
      environment: 'production', messageFamily: 'UTILTS', applicationReference: null })
    expect(tables.ediel_route_profiles).toMatchObject({ production_mode: 'live', is_production_ready: true,
      security_policy_status: 'approved', sender_ediel_id: '99001', metadata: { receiver_subaddress_status: 'not_required_confirmed' } })
    expect((await check()).ready).toBe(true)
    expect((await open()).ready).toBe(true)
    expect(writes).toHaveLength(1)
  })

  it.each([
    { message_code: 'E73', business_code: 'ERR' }, { message_code: 'ERR', certificate_id: uid(20) },
    { is_production_route: false }, { mailbox: null }, { mailbox_id: uid(31) }, { mailbox: 'other@example.invalid' },
    { is_enabled: false }, { is_active: false }, { is_test_route: true }, { default_test_flag: 1 },
    { security_policy_status: 'blocked' }, { security_policy_status: null }, { production_mode: 'shadow' },
    { metadata: { quarantineReason: 'held' } }, { metadata: { preparedForApproval: true } },
    { transport_security_mode: 'needs_verification' }, { tls_required: false }, { signing_mode: 'smime' },
    { certificate_required: true }, { receiver_certificate_id: uid(23) }, { certificate_id: uid(23) },
    { encryption_mode: 'smime', transport_security_mode: 'required_encrypted', receiver_certificate_id: uid(23) },
    { sender_ediel_id: '99003' }, { counterparty_ediel_id: '99004' }, { receiver_email: 'other@example.invalid' },
    { business_code: 'E74' }, { message_code: 'E66' }, { application_reference: '23-DGI-E66-S' },
    { receiver_subaddress: 'PRODAT' }, { subaddress_required: true }, { valid_to: '2021-01-01' },
  ])('lämnar spärrad eller motsägande profil orörd %j', async changed => {
    Object.assign(tables.ediel_route_profiles, changed)
    expect((await open()).ready).toBe(false)
    expect(writes).toEqual([])
  })

  it.each([
    ['communication_routes', { endpoint: 'other@example.invalid' }], ['communication_routes', { is_active: false }],
    ['communication_routes', { route_scope: 'customer_masterdata' }], ['communication_routes', { grid_owner_id: null }],
    ['grid_owners', { manual_review_required: true }], ['grid_owners', { company_id: uid(24) }],
    ['platform_actor_routes', { is_verified: false }], ['platform_actor_routes', { auto_send_allowed: false }],
    ['ediel_mailboxes', { is_active: false }], ['ediel_mailboxes', { company_id: uid(31) }],
    ['ediel_mailboxes', { duplicate: true }], ['ediel_mailboxes', { is_shared_platform_mailbox: false }],
    ['companies', { ediel_shared_transport_mode: 'disabled' }], ['companies', { ediel_shared_transport_mode: 'company_specific_mailbox' }],
    ['companies', { production_mailbox: 'other@example.invalid' }],
    ['company_market_party_routes', { metadata: { message_code: 'E73' } }],
    ['platform_actor_routes', { metadata: {} }], ['company_market_party_routes', { message_code: 'E73' }],
    ['communication_routes', { company_id: uid(22) }], ['platform_actor_routes', { registry_market: 'GAS' }], ['company_market_party_routes', { active: false }],
    ['company_market_party_routes', { company_id: uid(24) }], ['company_market_party_routes', { route_profile_id: uid(24) }],
    ['company_market_party_routes', { platform_actor_route_id: uid(24) }], ['company_market_party_routes', { message_code: 'ERR' }],
  ] as const)('kräver rätt koppling i %s för %j', async (table, change) => {
    Object.assign(tables[table], change)
    expect((await open()).ready).toBe(false)
    expect(writes).toEqual([])
  })

  it.each([
    { tls_required: false }, { tlsRequired: true, tls_required: false }, { encryption_mode: 'smime' },
    { bilateralSmimeException: true }, { allowNonProdatSmime: true }, { signing_mode: 'smime' },
    { requires_certificate: true }, { requiresCertificate: 'yes' }, { requires_certificate: '1' },
    { certificateRequired: false, requires_certificate: 'true' },
    { certificateRequired: true }, { receiver_certificate_id: uid(15) }, { sourceTargetConflict: true },
    { representation_requires_mandate: true }, { transportSecurityMode: 'encrypted' },
  ])('stoppar en ändrad registerväg innan bolagets profil godkänns %j', async metadata => {
    tables.platform_actor_routes.metadata = { subaddress_status: 'not_required_confirmed', ...metadata }
    expect((await open()).ready).toBe(false)
    expect(writes).toEqual([])
  })

  it.each([{ company_id: company }, { company_id: null }])('väljer adress efter bolag före delning %j', async extra => {
    tables.ediel_mailboxes.additional = { ...extra, email_address: 'another@example.invalid' }
    expect((await open()).ready).toBe(false)
    expect(writes).toEqual([])
    if (extra.company_id === null) {
      tables.ediel_mailboxes.company_id = company
      expect((await open()).ready).toBe(true)
    }
  })

  it('kräver en sparad avsändarinställning även när bara en inställning finns', async () => {
    const saved = { platform_actor_route_id: registry, platform_market_actor_id: actor }
    tables.ediel_route_profiles.metadata = saved
    expect((await open()).ready).toBe(false)
    tables.ediel_route_profiles.metadata = { ...saved, actor_setting_id: setting }
    expect((await open()).ready).toBe(false)
    tables.ediel_route_profiles.metadata = { ...saved, sender_settings_id: setting, actor_setting_id: uid(22) }
    expect((await open()).ready).toBe(false)
    expect(writes).toEqual([])
    tables.ediel_route_profiles.metadata = saved
    tables.ediel_route_profiles.actor_setting_id = setting
    expect((await open()).ready).toBe(true)
  })

  it('godtar bolagets egen brevlåda och kräver en oförändrad avsändarinställning', async () => {
    tables.companies.ediel_shared_transport_mode = 'company_specific_mailbox'
    Object.assign(tables.ediel_mailboxes, { company_id: company, is_shared_platform_mailbox: false })
    tables.ediel_route_profiles.mailbox_id = uid(15)
    identity.mailbox = 'other@example.invalid'
    expect((await open()).ready).toBe(false)
    identity.mailbox = 'sender@example.invalid'
    expect((await open()).ready).toBe(true)
    expect(writes).toHaveLength(1)
  })

  it.each([{ tls_required: false }, { signing_mode: 'smime' }, { encryption_mode: 'smime' },
    { transport_security_mode: 'encrypted' }, { certificate_required: true }, { certificate_id: uid(15) },
    { production_mode: 'disabled' }, { is_active: false }])('rapporterar inte en osäker separat kvittensprofil som klar %j', async delta => {
    Object.assign(tables.ediel_route_profiles, { message_family: 'EDIEL_ACK', production_mode: 'live', is_production_ready: true })
    expect((await check()).ready).toBe(true)
    Object.assign(tables.ediel_route_profiles, delta)
    expect((await check()).ready).toBe(false)
    expect((await open()).ready).toBe(false)
    expect(writes).toEqual([])
  })

  it('låter inte saknade kanaluppgifter göra en nätägare till en annan motpart', async () => {
    Object.assign(tables.communication_routes, { grid_owner_id: null, route_group: null, market_party_role: null })
    Object.assign(tables.ediel_route_profiles, {
      encryption_mode: 'smime', transport_security_mode: 'required_encrypted', receiver_certificate_id: uid(23),
    })
    for (const roles of [['grid_owner'], [], ['electricity_supplier', 'grid_owner']]) {
      source.roles = roles
      const result = await open()
      expect(result.ready).toBe(false)
      expect(result.blockers.map(issue => issue.code)).toContain('registry_route_not_verified')
    }
    expect(io.source).toHaveBeenCalledWith(registry)
    expect(writes).toEqual([])
  })

  it('godtar aldrig gårdagens avsändarlås eller en annan EL-källa', async () => {
    sender.first_production_send_approved = false
    expect((await open()).ready).toBe(false)
    sender.first_production_send_approved = true
    source.market = 'GAS'
    expect((await open()).ready).toBe(false)
    source.market = 'EL'
    source.routeId = uid(22)
    expect((await open()).ready).toBe(false)
    expect(writes).toEqual([])
  })
})

it('kräver angivet certifikat vid godkännande och ny läsning av avtalad E73', async () => {
  const id = uid(21)
  const agreement = { company_id: company, grid_owner_id: owner, sender_ediel_id: '99001',
    receiver_ediel_id: '99002', agreement_reference: 'E73-A' }
  const stored = tables.ediel_route_profiles
  // Start with the actual prepared profile, save through the form action, then
  // exercise the separate approval and subsequent transport checks on its result.
  const save = vi.fn((changes: Row) => {
    const expected: Row = {}
    const q = {
      eq: (key: string, value: unknown) => { expected[key] = value; return q },
      select: () => q,
      single: async () => {
        expect(expected).toEqual({ id: profile, company_id: company, communication_route_id: channel, route_version: 5 })
        Object.assign(stored, changes)
        return { data: { id: profile }, error: null }
      },
    }
    return q
  })
  const access = vi.fn(async () => ({ userId: uid(9) }))
  vi.doMock('next/cache', () => ({ revalidatePath: vi.fn() }))
  vi.doMock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: access }))
  vi.doMock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => company }))
  vi.doMock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: vi.fn() }))
  vi.doMock('@/lib/ediel/db', () => ({ getEdielRouteProfileByCommunicationRouteId: async () => ({ ...stored }) }))
  vi.doMock('@/lib/ediel/testing/retestInvalidation', () => ({ invalidateEdielAgtReadiness: vi.fn() }))
  vi.doMock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: uid(9) } }, error: null }) },
    from: (table: string) => table === 'ediel_route_profiles' ? { update: save } : storage(table),
  }) }))
  const { saveEdielRouteProfileAction } = await import('@/app/admin/ediel/routes/actions')
  const form = new FormData()
  for (const [k,v] of Object.entries({ communicationRouteId: channel, environment: 'production', defaultTestFlag: '0',
    messageFamily: 'UTILTS', businessCode: 'E73', isEnabled: 'true', receiverEdielId: '99002', utiltsAgreement: 'true',
    utiltsAgreementReference: agreement.agreement_reference, encryptionMode: 'smime', transportSecurityMode: 'required_encrypted',
    certificateRequired: 'true', receiverCertificateId: id })) form.set(k, v)
  access.mockRejectedValueOnce(new Error('platform_admin_required'))
  await expect(saveEdielRouteProfileAction(form)).rejects.toThrow('platform_admin_required')
  expect(save).not.toHaveBeenCalled()
  await saveEdielRouteProfileAction(form)
  expect(save).toHaveBeenCalledTimes(1)
  expect(stored).toMatchObject({ metadata: { bilateral_utilts_smime: agreement, sender_settings_id: setting },
    signing_mode: 'none', allow_unencrypted_production: false, transport_security_mode: 'required_encrypted',
    encryption_mode: 'smime', certificate_required: true, certificate_id: id, receiver_certificate_id: id,
    production_mode: 'disabled', security_policy_status: 'not_checked', is_production_ready: false })
  const select = vi.spyOn(await import('@/lib/ediel/security/outboundRecipientCertificate'), 'resolveOutboundRecipientCertificate')
  try {
    select.mockRejectedValueOnce(new Error('receiver_certificate_missing'))
      .mockResolvedValueOnce({ raw: { id: uid(22) } } as never)
      .mockResolvedValueOnce({ raw: { id }, fingerprintSha256: 'a'.repeat(64) } as never)
      .mockRejectedValueOnce(new Error('receiver_certificate_revoked'))
    expect((await open()).ready).toBe(false)
    expect((await open()).ready).toBe(false)
    expect(writes).toEqual([])
    expect(await open()).toMatchObject({ ready: true, evidence: { encryptionMode: 'smime', certificate: { id } } })
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ companyId: company, routeProfileId: profile,
      receiverEdielId: '99002', messageFamily: 'UTILTS', businessCode: 'E73', environment: 'production',
      certificateId: id, smtpTo: smtp }))
    expect((await check()).ready).toBe(false)
    expect(writes).toHaveLength(1)
    expect(stored).toMatchObject({ encryption_mode: 'smime', certificate_id: id, receiver_certificate_id: id,
      metadata: { bilateral_utilts_smime: agreement } })
  } finally { select.mockRestore() }
})
