// masterplan: TEN-04, AT-TEN-04
// masterplan: TEN-11, AT-TEN-11
import { beforeEach, expect, it, vi } from 'vitest'
import { extractMarketActorEdielIdFromRawPayload, resolveInboundTenantFromIdentifiers } from '@/lib/ediel/tenant/resolveInboundTenant'

const io = vi.hoisted(() => ({ rows: {} as Record<string, Array<Record<string, unknown>>>, identity: vi.fn(), countUnavailable: false }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({ resolveCanonicalTenantEdielIdentityWithEvidence: io.identity }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const filters: Array<[string, unknown]> = []
  const rows = () => (io.rows[table] ?? []).filter(row => filters.every(([key, value]) => row[key] === value))
  const result = () => ({ data: rows(), error: null, count: io.countUnavailable ? null : rows().length })
  const chain = { select: () => chain, eq: (key: string, value: unknown) => { filters.push([key, value]); return chain }, limit: () => chain,
    abortSignal: () => chain, maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve) }
  return chain
} } }))
const input = { environment: 'production', receiverEdielId: '54321', marketActorEdielId: '54321', messageFamily: 'PRODAT', messageCode: 'Z04' }
const identity = (companyId: string) => ({ companyId, environment: 'production', legalActorId: `${companyId}-legal`, legalEdielId: '54321', transportActorId: `${companyId}-legal`, transportEdielId: '54321', roleCodes: ['electricity_supplier'], representedByTransportAgent: false, transportRelationId: null })
beforeEach(() => {
  io.rows = { tenant_actor_identifiers: [{ company_id: 'tenant-b', environment: 'production', identifier_type: 'EdielId', identifier_value: '54321', valid_from: '2000-01-01', valid_to: null }] }
  io.countUnavailable = false
  io.identity.mockReset(); io.identity.mockImplementation(async ({ companyId }) => ({ identity: identity(companyId), evidence: { completeness: 'exact_count' } }))
})
it('derives the tenant from current legal identity and actual transport, not company metadata', async () => {
  const result = await resolveInboundTenantFromIdentifiers(input)
  expect(result).toMatchObject({ status: 'resolved', companyId: 'tenant-b', source: 'verified_legal_identity' })
  expect(io.identity).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'tenant-b', requireExactCounts: true }))
})
it('holds an incorrectly persisted company instead of applying business validation in that tenant', async () => {
  expect(await resolveInboundTenantFromIdentifiers({ ...input, existingCompanyId: 'tenant-a' })).toMatchObject({ status: 'ambiguous', companyId: null })
})
it('a stronger transport-route hint cannot replace a different verified legal actor', async () => {
  io.rows.communication_routes = [{ id: 'route', company_id: 'tenant-a' }]
  expect(await resolveInboundTenantFromIdentifiers({ ...input, communicationRouteId: 'route' })).toMatchObject({ status: 'resolved', companyId: 'tenant-b' })
})
it('holds multiple tenants sharing one legal actor without a uniquely qualified original', async () => {
  io.rows.tenant_actor_identifiers.push({ ...io.rows.tenant_actor_identifiers[0], company_id: 'tenant-a' })
  expect(await resolveInboundTenantFromIdentifiers(input)).toMatchObject({ status: 'ambiguous', companyId: null })
})
it('holds stale local identity and unsupported local roles without fabricating sender object errors', async () => {
  io.identity.mockRejectedValue(new Error('local_profile_missing'))
  expect(await resolveInboundTenantFromIdentifiers(input)).toMatchObject({ status: 'unresolved', companyId: null })
  io.identity.mockResolvedValue({ identity: { ...identity('tenant-b'), roleCodes: ['energy_service_company'] }, evidence: {} })
  expect(await resolveInboundTenantFromIdentifiers(input)).toMatchObject({ status: 'unresolved', companyId: null })
})
it('requires explicit transport representation while preserving the separate legal recipient', async () => {
  expect(await resolveInboundTenantFromIdentifiers({ ...input, receiverEdielId: '99999' })).toMatchObject({ status: 'unresolved' })
  io.identity.mockResolvedValue({ identity: { ...identity('tenant-b'), transportEdielId: '99999', transportActorId: 'agent', representedByTransportAgent: true, transportRelationId: 'mandate' }, evidence: {} })
  expect(await resolveInboundTenantFromIdentifiers({ ...input, receiverEdielId: '99999' })).toMatchObject({ status: 'resolved', companyId: 'tenant-b' })
})
it('missing or truncated candidate evidence cannot create a default tenant', async () => {
  io.countUnavailable = true
  expect(await resolveInboundTenantFromIdentifiers({ ...input, existingCompanyId: 'tenant-a' })).toMatchObject({ status: 'unresolved', companyId: null })
  expect(io.identity).not.toHaveBeenCalled()
})
it('reads source recipient roles using actual UNA and never falls back to sender MS or customer UD', () => {
  expect(extractMarketActorEdielIdFromRawPayload("UNH+1+UTILTS:D:04A:UN:E5SE5A'NAD+MS+11111::9'NAD+UD+22222::9'" )).toBeNull()
  expect(extractMarketActorEdielIdFromRawPayload("UNA;*.! ~UNH*1*PRODAT;D;97A;UN;E2SE6A~NAD*DO*54321;;9~")).toBe('54321')
  expect(extractMarketActorEdielIdFromRawPayload("UNH+1+UTILTS:D:04A:UN:E5SE5A'NAD+MR+54321::9'NAD+MR+22222::9'" )).toBeNull()
})

it('accepts canonical ESCO role for UTILTS E66 at verified own legal and transport receiver', async () => {
  io.identity.mockResolvedValue({ identity: { ...identity('tenant-b'), roleCodes: ['energy_service_company'] }, evidence: { completeness: 'exact_count' } })
  expect(await resolveInboundTenantFromIdentifiers({ ...input, messageFamily: 'UTILTS', messageCode: 'E66' })).toMatchObject({ status: 'resolved', companyId: 'tenant-b', source: 'verified_legal_identity' })
})
it('keeps an ESCO E66 wrong legal receiver denied even with matching transport receiver', async () => {
  io.identity.mockResolvedValue({ identity: { ...identity('tenant-b'), roleCodes: ['energy_service_company'] }, evidence: { completeness: 'exact_count' } })
  expect(await resolveInboundTenantFromIdentifiers({ ...input, messageFamily: 'UTILTS', messageCode: 'E66', marketActorEdielId: '99999' })).toMatchObject({ status: 'unresolved', companyId: null })
  expect(io.identity).not.toHaveBeenCalled()
})

it.each(['E66', 'S02'])('accepts canonical supplier identity for UTILTS %s', async (messageCode) => {
  expect(await resolveInboundTenantFromIdentifiers({ ...input, messageFamily: 'UTILTS', messageCode })).toMatchObject({ status: 'resolved', companyId: 'tenant-b', source: 'verified_legal_identity' })
})
it('denies ESCO identity for supplier-only UTILTS S02', async () => {
  io.identity.mockResolvedValue({ identity: { ...identity('tenant-b'), roleCodes: ['energy_service_company'] }, evidence: { completeness: 'exact_count' } })
  expect(await resolveInboundTenantFromIdentifiers({ ...input, messageFamily: 'UTILTS', messageCode: 'S02' })).toMatchObject({ status: 'unresolved', companyId: null })
})

it.each(['tenant-a', 'tenant-b'])('holds the complete delivery if the identity of %s is unreadable', async unavailable => {
  io.rows.tenant_actor_identifiers.push({ ...io.rows.tenant_actor_identifiers[0], company_id: 'tenant-a' })
  const readable = unavailable === 'tenant-a' ? 'tenant-b' : 'tenant-a'
  io.identity.mockImplementation(async ({ companyId }) => {
    if (companyId === unavailable) throw new Error('tenant_ediel_evidence_incomplete')
    return { identity: identity(companyId), evidence: { completeness: 'exact_count' } }
  })
  const result = await resolveInboundTenantFromIdentifiers({ ...input, existingCompanyId: readable, mailboxCompanyId: readable })
  expect(result).toMatchObject({ status: 'unresolved', companyId: null, source: null, confidence: 0 })
  expect(result.candidateCompanyIds.sort()).toEqual(['tenant-a', 'tenant-b'])
  expect(result.legalReceiverUnknown).not.toBe(true)
})

it('allows a verified receiver when the other complete identity has a different transport', async () => {
  io.rows.tenant_actor_identifiers.push({ ...io.rows.tenant_actor_identifiers[0], company_id: 'tenant-a' })
  io.identity.mockImplementation(async ({ companyId }) => ({
    identity: { ...identity(companyId), transportEdielId: companyId === 'tenant-a' ? '99999' : '54321' },
    evidence: { completeness: 'exact_count' },
  }))
  expect(await resolveInboundTenantFromIdentifiers(input)).toMatchObject({ status: 'resolved', companyId: 'tenant-b' })
})

it.each([
  ['PRODAT', 'Z04', '23-DDQ-PRODAT', 'electricity_supplier'],
  ['PRODAT', 'Z14', '23-DGI-PRODAT', 'energy_service_company'],
  ['UTILTS', 'E66', '23-DDQ-E66-T', 'electricity_supplier'],
  ['UTILTS', 'E66', '23-DGI-E66-T', 'energy_service_company'],
])('compares both subaddresses on the current incoming %s %s route for %s', async (family, code, ref, role) => {
  const box = '00000000-0000-4000-8000-000000000022'
  const own = '21660'
  const sender = '99903'
  const otherRole = role === 'electricity_supplier' ? 'energy_service_company' : 'electricity_supplier'
  io.rows.tenant_actor_identifiers[0].identifier_value = own
  const roles = (roleCodes: string[]) => io.identity.mockResolvedValue({
    identity: { ...identity('tenant-b'), legalEdielId: own, transportEdielId: own, roleCodes },
    evidence: { completeness: 'exact_count' },
  })
  roles([role, otherRole])
  const base = { ...input, mailboxId: box, receiverEdielId: own, marketActorEdielId: own, senderEdielId: sender,
    messageFamily: family, messageCode: code, applicationReference: ref }
  const route = { id: 'current', company_id: 'tenant-b', environment: 'production', mailbox_id: box, direction: 'inbound',
    own_ediel_id: own, counterparty_ediel_id: sender, message_family: family, message_code: code,
    application_reference: ref, is_active: true, is_enabled: true }
  const matched = { status: 'resolved', companyId: 'tenant-b' }
  const held = { status: 'unresolved', companyId: null }
  io.rows.ediel_actor_settings = [role, otherRole].map(actor_role => ({
    id: actor_role, actor_role, company_id: 'tenant-b', environment: 'production', ediel_id: own, is_active: true,
  }))
  for (const empty of [null, '', '  ']) {
    io.rows.ediel_route_profiles = [{ ...route, own_subaddress: empty, counterparty_subaddress: empty }]
    const result = await resolveInboundTenantFromIdentifiers({ ...base, receiverSubaddress: empty })
    expect(result).toMatchObject(matched)
    expect(result.evidence.filter(item => item.source === 'ediel_actor_settings').map(item => item.details.actorSettingId)).toEqual([role])
    expect(await resolveInboundTenantFromIdentifiers({ ...base, receiverSubaddress: 'OTHER' })).toMatchObject(held)
    expect(await resolveInboundTenantFromIdentifiers({ ...base, senderSubaddress: 'OTHER' })).toMatchObject(held)
    expect(await resolveInboundTenantFromIdentifiers({ ...base, receiverEdielId: '99902' })).toMatchObject(held)
  }
  for (const patch of [{ own_subaddress: 'OTHER' }, { receiver_sub_address: 'OTHER' }, { counterparty_subaddress: 'OTHER' },
    { sender_sub_address: 'OTHER' }, { subaddress_required: true }]) {
    io.rows.ediel_route_profiles = [{ ...route, ...patch }, { ...route, id: 'foreign', company_id: 'tenant-a' },
      { ...route, id: 'other-role', application_reference: ref.includes('DDQ') ? ref.replace('DDQ', 'DGI') : ref.replace('DGI', 'DDQ') }]
    expect(await resolveInboundTenantFromIdentifiers(base)).toMatchObject(held)
    expect(await resolveInboundTenantFromIdentifiers({ ...base, mailboxId: null, mailbox: box })).toMatchObject(held)
  }
  io.rows.ediel_route_profiles = [route]
  roles([otherRole])
  expect(await resolveInboundTenantFromIdentifiers(base)).toMatchObject(held)
})

it.each(['incoming', 'outgoing'])('compares only aliases belonging to each party on a two-way route stored as %s', async orientation => {
  const own = input.receiverEdielId
  const grid = '99903'
  const box = 'box'
  const ref = '23-DDQ-PRODAT'
  const incoming = orientation === 'incoming'
  const route = { id: 'both', company_id: 'tenant-b', environment: 'production', mailbox_id: box, direction: 'both',
    own_ediel_id: own, counterparty_ediel_id: grid, sender_ediel_id: incoming ? grid : own, receiver_ediel_id: incoming ? own : grid,
    message_family: input.messageFamily, message_code: input.messageCode, application_reference: ref, is_active: true, is_enabled: true }
  const run = (receiverSubaddress: string | null, senderSubaddress: string | null) => resolveInboundTenantFromIdentifiers({
    ...input, mailboxId: box, senderEdielId: grid, applicationReference: ref, receiverSubaddress, senderSubaddress,
  })
  for (const address of ['SCH', 'PRODAT']) {
    for (const [local, remote] of [[null, address], [address, null]]) {
      const sender = incoming ? remote : local
      const receiver = incoming ? local : remote
      io.rows.ediel_route_profiles = [{ ...route, own_subaddress: local, counterparty_subaddress: remote,
        sender_subaddress: sender, sender_sub_address: sender, receiver_subaddress: receiver,
        receiver_sub_address: receiver, receiver_message_subaddress: receiver, subaddress_required: receiver !== null }]
      expect(await run(local, remote)).toMatchObject({ status: 'resolved', companyId: 'tenant-b' })
      for (const result of [await run('OTHER', remote), await run(local, 'OTHER'), await run(remote, local), await run(null, null)]) {
        expect(result).toMatchObject({ status: 'unresolved', companyId: null })
      }
    }
  }
})

it('preserves conflicts with a missing reference or family, even when a less specific route matches', async () => {
  const route = { id: 'current', company_id: 'tenant-b', environment: 'production', mailbox_id: 'box', direction: 'inbound',
    own_ediel_id: input.receiverEdielId, counterparty_ediel_id: '99903', own_subaddress: 'PRODAT',
    message_family: input.messageFamily, message_code: input.messageCode, application_reference: '23-DDQ-PRODAT',
    is_active: true, is_enabled: true }
  const generic = { id: 'unspecified', application_reference: null, message_family: null, own_subaddress: 'OTHER' }
  for (const applicationReference of [route.application_reference, null]) {
    const run = (receiverSubaddress: string) => resolveInboundTenantFromIdentifiers({
      ...input, mailboxId: route.mailbox_id, senderEdielId: route.counterparty_ediel_id, applicationReference, receiverSubaddress,
    })
    for (const missing of [{ application_reference: null }, { message_family: null }, { application_reference: null, message_family: null }]) {
      io.rows.ediel_route_profiles = [{ ...route, ...missing }]
      expect(await run('OTHER')).toMatchObject({ status: 'unresolved', companyId: null })
      expect(await run('PRODAT')).toMatchObject({ status: 'resolved', companyId: 'tenant-b' })
    }
    io.rows.ediel_route_profiles = [route, { ...route, ...generic }]
    expect(await run('OTHER')).toMatchObject({ status: 'unresolved', companyId: null })
  }
})

it.each([
  ['23-DDQ-E66-T', 'electricity_supplier', 'energy_service_company'],
  ['23-DGI-E66-T', 'energy_service_company', 'electricity_supplier'],
])('requires the exact E66 role for %s on a shared transport', async (applicationReference, role, other) => {
  const request = { ...input, messageFamily: 'UTILTS', messageCode: 'E66', applicationReference }
  const lookup = (matching: string[]) => io.identity.mockImplementation(async ({ companyId }) => ({
    identity: { ...identity(companyId), roleCodes: [matching.includes(companyId) ? role : other, 'grid_owner'] },
    evidence: { completeness: 'exact_count' },
  }))
  lookup([])
  expect(await resolveInboundTenantFromIdentifiers(request)).toMatchObject({ status: 'unresolved', companyId: null })
  io.rows.tenant_actor_identifiers.push({ ...io.rows.tenant_actor_identifiers[0], company_id: 'tenant-a' })
  lookup(['tenant-a'])
  expect(await resolveInboundTenantFromIdentifiers(request)).toMatchObject({ status: 'resolved', companyId: 'tenant-a' })
  expect(await resolveInboundTenantFromIdentifiers({ ...request, existingCompanyId: 'tenant-b' })).toMatchObject({ companyId: null })
  lookup(['tenant-a', 'tenant-b'])
  expect(await resolveInboundTenantFromIdentifiers(request)).toMatchObject({ status: 'ambiguous', companyId: null })
})

it('preserves ordinary supplier E31 reception', async () => {
  const request = { ...input, messageFamily: 'UTILTS', messageCode: 'E31', applicationReference: '23-DDQ-E31-S' }
  expect(await resolveInboundTenantFromIdentifiers(request)).toMatchObject({ status: 'resolved', companyId: 'tenant-b' })
})
