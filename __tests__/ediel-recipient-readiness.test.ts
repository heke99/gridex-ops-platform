// masterplan: TR-06, AT-TR-06, IMP-05, AT-IMP-05
// Collective IMP05 proof with address-binding and route-version-readiness.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielCertificateTrustAuthority } from '@/lib/ediel/security/certificateTrust'
import { createSyntheticEdielRecipientFixture } from './helpers/syntheticEdielRecipientFixture'

type Row = Record<string, unknown>
const database = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  authority: null as EdielCertificateTrustAuthority | null,
  updates: [] as Row[],
  writeError: null as Error | null,
  onRouteRead: null as (() => void) | null,
}))

// Only the external database is substituted. Readiness selection calls the
// actual resolver, source-authority binding, recipient-set and PKIX/CRL guard.
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  async rpc(name: string, args: Row) {
    if (name !== 'gridex_ediel_certificate_trust_read_v1') throw new Error(`unexpected_rpc:${name}`)
    const authority = database.authority
    const matches = authority && args.p_company_id === authority.companyId
      && args.p_environment === authority.environment && args.p_receiver_ediel_id === authority.receiverEdielId
    return { data: matches ? authority : null, error: null }
  },
  from(table: string) {
    if (!(table in database.tables)) throw new Error(`unexpected_table:${table}`)
    if (table === 'communication_routes') database.onRouteRead?.()
    const filters: Array<(row: Row) => boolean> = []
    let maximum = Infinity
    let payload: Row | null = null
    let executed = false
    let affected: Row[] = []
    const execute = () => {
      if (!executed) {
        executed = true
        affected = database.tables[table].filter(row => filters.every(filter => filter(row))).slice(0, maximum)
        if (payload) {
          if (table !== 'ediel_route_profiles') throw new Error('unexpected_write')
          database.updates.push(payload)
          const update = payload
          affected.forEach(row => Object.assign(row, update, typeof row.route_version === 'number' ? { route_version: row.route_version + 1 } : {}))
        }
      }
      return { data: affected, error: null }
    }
    const query = {
      select() { if (payload && database.writeError) throw database.writeError; return query },
      eq(column: string, value: unknown) { filters.push(row => row[column] === value); return query },
      not(column: string, _operator: string, value: unknown) { filters.push(row => (row[column] ?? null) !== value); return query },
      in(column: string, values: unknown[]) { filters.push(row => values.includes(row[column])); return query },
      gt(column: string, value: string) { filters.push(row => String(row[column]) > value); return query },
      or(expression: string) {
        const owned = expression.match(/^company_id\.eq\.([^,]+),company_id\.is\.null$/)
        if (owned) { filters.push(row => (row.company_id ?? null) === null || row.company_id === owned[1]); return query }
        if (expression === 'message_family.is.null,message_family.neq.EDIEL_ACK') { filters.push(row => row.message_family !== 'EDIEL_ACK'); return query }
        const tenant = expression.match(/^company_id\.eq\.([^,]+),and\(company_id\.is\.null,scope\.eq\.platform_shared\)$/)
        if (!tenant) throw new Error(`unexpected_or:${expression}`)
        filters.push(row => row.company_id === tenant[1] || (row.company_id === null && row.scope === 'platform_shared'))
        return query
      },
      order() { return query },
      limit(count: number) { maximum = count; return query },
      update(value: Row) { payload = value; return query },
      async maybeSingle() {
        const result = execute()
        return { data: result.data[0] ? { ...result.data[0] } : null, error: result.data.length > 1 ? new Error('ambiguous_read') : null }
      },
      then(resolve: (value: { data: Row[]; error: null }) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve(execute()).then(resolve, reject)
      },
    }
    return query
  },
} }))

import { approveRouteProfileForProduction, evaluateRouteProfileProductionReadiness, refreshProductionRouteProfileReadiness } from '@/lib/ediel/routeProfileProductionReadiness'

const companyId = '10000000-0000-4000-8000-000000000001'
const otherCompanyId = '20000000-0000-4000-8000-000000000002'
const receiverEdielId = '91100'
let fixture: ReturnType<typeof createSyntheticEdielRecipientFixture>
beforeAll(() => { fixture = createSyntheticEdielRecipientFixture({ subjectEmail: 'synthetic-receiver@example.invalid' }) })
afterAll(() => { fixture?.dispose() })

function authority(): EdielCertificateTrustAuthority {
  return {
    companyId, environment: 'production', receiverEdielId,
    registrationId: 'synthetic-readiness-registration', registerVersion: 'synthetic-unit-v1',
    originalReference: 'synthetic://readiness-unit-only', originalSha256: 'a'.repeat(64),
    authorizationReference: 'synthetic://does-not-authorize-live-traffic',
    validFrom: new Date(Date.now() - 60_000).toISOString(), validTo: new Date(Date.now() + 86_400_000).toISOString(),
    recipientFingerprints: [fixture.fingerprint], anchors: [fixture.anchorPem], intermediates: [], crls: [fixture.cleanCrl],
  }
}

beforeEach(() => {
  database.authority = authority()
  database.updates = []; database.writeError = null; database.onRouteRead = null
  database.tables = { ediel_route_profiles: [], communication_routes: [], ediel_certificates: [] }
})

function arrange(selection: 'explicit' | 'candidate', changes: Row = {}) {
  database.tables.ediel_certificates = [{
    id: 'recipient', company_id: companyId, scope: 'tenant_owned', environment: 'production',
    usage: 'outbound_recipient', purpose: 'encryption', owner_ediel_id: receiverEdielId,
    owner_subaddress: 'PRODAT', message_family: 'PRODAT', business_code: 'Z04', status: 'active',
    public_certificate_pem: fixture.leafPem, fingerprint_sha256: fixture.fingerprint,
    valid_from: fixture.leaf.validFrom, valid_to: fixture.leaf.validTo, ...changes,
  }]
  const profile: Row = {
    id: 'profile', company_id: companyId, communication_route_id: 'communication-route',
    is_enabled: true, is_active: true, is_production_ready: true, production_mode: 'live',
    environment: 'production', transport_mode: 'smtp', encryption_mode: 'smime',
    allow_unencrypted_production: false, application_reference: 'synthetic-system-reference',
    sender_ediel_id: 'synthetic-sender', receiver_ediel_id: receiverEdielId,
    receiver_message_subaddress: 'PRODAT', receiver_subaddress: null, receiver_sub_address: null,
    message_family: 'PRODAT', business_code: 'Z04', message_code: 'Z04',
    smtp_to: 'synthetic-receiver@example.invalid', receiver_email: 'synthetic-receiver@example.invalid',
    receiver_certificate_id: selection === 'explicit' ? 'recipient' : null, certificate_id: null,
    security_policy_status: 'approved',
    metadata: {
      production_send_lock_status: 'approved', receiver_certificate_status: 'approved',
      receiver_certificate_id: 'previous-recipient', receiver_certificate_fingerprint: 'b'.repeat(64),
    },
  }
  database.tables.ediel_route_profiles = [profile]
  database.tables.communication_routes = [{
    id: 'communication-route', company_id: companyId, is_active: true,
    target_email: 'synthetic-receiver@example.invalid', counterparty_ediel_id: receiverEdielId,
  }]
  return profile
}

const evaluate = (persist: boolean) => evaluateRouteProfileProductionReadiness({
  routeProfileId: 'profile', actorUserId: 'synthetic-admin', applyFixes: persist, approveProduction: persist,
})

describe.each(['explicit', 'candidate'] as const)('production recipient readiness via %s', selection => {
  it('approves only the actually trusted own recipient and records its fingerprint', async () => {
    const profile = arrange(selection)
    const result = await evaluate(true)
    expect(result).toMatchObject({
      ready: true, status: 'ready', blockers: [],
      updates: { receiver_certificate_id: 'recipient', security_policy_status: 'approved', is_production_ready: true, production_mode: 'live' },
      evidence: { certificate: { id: 'recipient', fingerprintSha256: fixture.fingerprint, ownerEdielId: receiverEdielId } },
    })
    expect(profile).toMatchObject({
      company_id: companyId, receiver_certificate_id: 'recipient', security_policy_status: 'approved',
      metadata: { receiver_certificate_status: 'approved', receiver_certificate_id: 'recipient', receiver_certificate_fingerprint: fixture.fingerprint },
    })
    expect(database.updates).toHaveLength(1)
  })

  it('records the verified PEM fingerprint instead of a forged stored label without changing the row', async () => {
    const forgedFingerprint = 'f'.repeat(64)
    const profile = arrange(selection, { fingerprint_sha256: forgedFingerprint })
    const rawRow = database.tables.ediel_certificates[0]
    const result = await evaluate(true)
    expect(result.ready).toBe(true)
    expect(result.evidence.certificate).toMatchObject({ id: 'recipient', fingerprintSha256: fixture.fingerprint })
    expect(profile.metadata).toMatchObject({ receiver_certificate_fingerprint: fixture.fingerprint })
    expect(rawRow.fingerprint_sha256).toBe(forgedFingerprint)
  })

  it.each([
    { name: 'foreign company', change: { company_id: otherCompanyId } },
    { name: 'wrong business code', change: { business_code: 'Z03' } },
    { name: 'wrong receiver message subaddress', change: { owner_subaddress: 'OTHER' } },
  ])('blocks $name and withdraws cached security approval', async ({ change }) => {
    const profile = arrange(selection, change)
    const result = await evaluate(true)
    expect(result.ready).toBe(false)
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: 'receiver_certificate_missing' }))
    expect(result.evidence.certificate).toEqual({})
    expect(result.updates).toMatchObject({ security_policy_status: 'blocked', is_production_ready: false, production_mode: 'disabled' })
    expect(profile).toMatchObject({ security_policy_status: 'blocked', is_production_ready: false, production_mode: 'disabled', metadata: { receiver_certificate_status: 'blocked', receiver_certificate_id: null, receiver_certificate_fingerprint: null } })
    expect(database.updates).toHaveLength(1)
  })

  it.each(['missing authority', 'unregistered leaf', 'revoked leaf'] as const)('blocks %s and cannot persist cached certificate approval', async failure => {
    const profile = arrange(selection)
    database.authority = failure === 'missing authority' ? null : {
      ...authority(),
      ...(failure === 'unregistered leaf' ? { recipientFingerprints: ['b'.repeat(64)] } : { crls: [fixture.revokedCrl] }),
    }
    const result = await evaluate(true)
    expect(result.ready).toBe(false)
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: 'receiver_certificate_missing' }))
    expect(result.evidence.certificate).toEqual({})
    expect(result.updates).toMatchObject({ security_policy_status: 'blocked', is_production_ready: false, production_mode: 'disabled' })
    expect(profile).toMatchObject({ security_policy_status: 'blocked', is_production_ready: false, production_mode: 'disabled', metadata: { receiver_certificate_status: 'blocked', receiver_certificate_id: null, receiver_certificate_fingerprint: null } })
    expect(database.updates).toHaveLength(1)
  })

  it('reports held trust during read-only checks without writing the profile', async () => {
    const profile = arrange(selection)
    database.authority = null
    const result = await evaluate(false)
    expect(result.ready).toBe(false)
    expect(result.updates.security_policy_status).toBe('blocked')
    expect(profile.security_policy_status).toBe('approved')
    expect(database.updates).toEqual([])
  })
})

// r4456: TR.11. Nätägarens certifikat är registrerat som PRODAT och används också för UTILTS.
describe('UTILTS readiness with the certificate registered as PRODAT', () => {
  const utilts = (changes: Row = {}) => {
    const profile = arrange('explicit', { business_code: null, ...changes })
    Object.assign(profile, { application_reference: '23-DDQ-E66-S', message_family: 'UTILTS', message_code: 'E66', business_code: 'E66', receiver_message_subaddress: null })
    return evaluate(false)
  }
  it('is ready', async () => {
    expect(await utilts()).toMatchObject({ ready: true, blockers: [], evidence: { certificate: { id: 'recipient' } } })
  })
  it('a route without a business code uses its message code, also against a certificate for one code', async () => {
    for (const [message_code, ready] of [['E66', true], ['E31', false]] as const) {
      const profile = arrange('explicit', { business_code: null, message_family: 'UTILTS', message_type: 'E66', owner_subaddress: null })
      Object.assign(profile, { application_reference: '23-DDQ-E66-S', message_family: 'UTILTS', message_code, business_code: null, receiver_message_subaddress: null })
      expect((await evaluate(false)).ready).toBe(ready)
    }
  })
  it.each([['of another company', { company_id: otherCompanyId }], ['limited to one PRODAT code', { message_type: 'Z01' }], ['for another subaddress', { owner_subaddress: 'OTHER' }], ['of another receiver', { owner_ediel_id: '99999' }]])(
    'is held with a certificate %s', async (_name, changes) => { expect((await utilts(changes)).ready).toBe(false) })
})

// r4456: TR.11. En rutt som nattjobbet har stängt kan godkännas igen, med samma krav som första gången.
describe.each(['PRODAT', 'UTILTS'])('a closed %s route', family => {
  const closed = async () => {
    const profile = arrange('explicit', { business_code: null })
    if (family === 'UTILTS') Object.assign(profile, { application_reference: '23-DDQ-E66-S', message_family: 'UTILTS', message_code: 'E66', business_code: 'E66', receiver_message_subaddress: null })
    database.authority = null
    expect(await refreshProductionRouteProfileReadiness()).toMatchObject({ checked: 1, ready: 0, blocked: 1, errors: [] })
    expect(profile).toMatchObject({ is_production_ready: false, production_mode: 'disabled', security_policy_status: 'blocked' })
    database.authority = authority()
    return profile
  }
  const approve = () => approveRouteProfileForProduction({ routeProfileId: 'profile', actorUserId: 'synthetic-admin' })
  it('stays closed in the nightly job and in a check, and is opened by an approval', async () => {
    const profile = await closed()
    expect((await refreshProductionRouteProfileReadiness()).ready).toBe(0)
    expect((await evaluate(false)).blockers.map(blocker => blocker.code)).toEqual(['production_route_profile_not_ready'])
    expect(profile).toMatchObject({ is_production_ready: false, production_mode: 'disabled' })
    expect(await approve()).toMatchObject({ ready: true, blockers: [] })
    expect(profile).toMatchObject({ is_production_ready: true, production_mode: 'live', security_policy_status: 'approved', updated_by: 'synthetic-admin', metadata: { production_readiness_blockers: [] } })
    expect((await refreshProductionRouteProfileReadiness()).ready).toBe(1)
  })
  it('is opened when only one of the two fields says closed', async () => {
    const profile = await closed(); profile.is_production_ready = true
    expect((await evaluate(false)).ready).toBe(false)
    await approve(); expect(profile.production_mode).toBe('live')
  })
  it('is not opened when the route changed during the check, or when the save fails', async () => {
    const profile = await closed(); profile.route_version = 4
    database.onRouteRead = () => { Object.assign(profile, { route_version: 5, metadata: { production_send_lock_status: 'locked' } }) }
    await expect(approve()).rejects.toThrow('route_profile_changed_during_check')
    expect(profile).toMatchObject({ production_mode: 'disabled', metadata: { production_send_lock_status: 'locked' } })
    database.onRouteRead = null; profile.metadata = { production_send_lock_status: 'approved' }; database.writeError = new Error('synthetic_write_error')
    await expect(approve()).rejects.toThrow('synthetic_write_error')
    expect(profile.production_mode).toBe('disabled')
  })
  it.each<[string, (profile: Row) => void, string]>([
    ['the certificate is not trusted', () => { database.authority = null }, 'receiver_certificate_missing'],
    ['the certificate belongs to another company', () => { database.tables.ediel_certificates[0].company_id = otherCompanyId }, 'receiver_certificate_missing'],
    ['sending is not released', profile => { profile.metadata = { production_send_lock_status: 'locked' } }, 'production_send_locked'],
    ['the route is not encrypted', profile => { profile.encryption_mode = 'none' }, family === 'PRODAT' ? 'production_prodat_smime_required' : 'production_smime_required'],
    ['an old plaintext permission remains', profile => { Object.assign(profile, { encryption_mode: 'none', allow_unencrypted_production: true }) }, family === 'PRODAT' ? 'production_prodat_smime_required' : 'production_smime_required'],
    ['the transport is not verified', profile => { profile.transport_security_mode = 'needs_verification' }, 'transport_security_needs_verification'],
    ['the route is switched off by hand', profile => { profile.is_enabled = false }, 'route_profile_disabled'],
    ['the route is inactive', profile => { profile.is_active = false }, 'route_profile_inactive'],
    ['the communication route is inactive', () => { database.tables.communication_routes[0].is_active = false }, 'communication_route_inactive'],
  ])('is not opened when %s', async (_name, change, code) => {
    const profile = await closed(); change(profile)
    const result = await approve()
    expect(result.ready).toBe(false); expect(result.blockers.map(blocker => blocker.code)).toContain(code)
    expect(profile).toMatchObject({ is_production_ready: false, production_mode: 'disabled' })
  })
})

describe('the checks behind an approval and a customer flow', () => {
  const approve = () => approveRouteProfileForProduction({ routeProfileId: 'profile', actorUserId: 'synthetic-admin' })
  const check = () => evaluateRouteProfileProductionReadiness({ routeProfileId: 'profile', applyFixes: true })
  it.each([['UTILTS', 'ERR'], ['UTILTS_ERR', 'ERR'], ['CONTRL', null], ['APERAK', null]])('opens a %s/%s receipt route in plaintext only over TLS', async (message_family, message_code) => {
    const profile = arrange('explicit')
    Object.assign(profile, { message_family, message_code, business_code: message_code, encryption_mode: 'none', transport_security_mode: 'unencrypted', tls_required: true, production_mode: 'disabled' })
    expect(await approve()).toMatchObject({ ready: true, blockers: [] })
    profile.tls_required = false
    expect((await approve()).blockers.map(blocker => blocker.code)).toEqual(['production_ack_tls_required'])
  })
  it('the business code decides whether the route is a receipt, as when the route is saved', async () => {
    const profile = arrange('explicit')
    Object.assign(profile, { application_reference: '23-DDQ-E66-S', message_family: 'UTILTS', message_code: null, business_code: 'err', encryption_mode: 'none', transport_security_mode: 'unencrypted', tls_required: true, production_mode: 'disabled' })
    expect(await approve()).toMatchObject({ ready: true, blockers: [] })
    Object.assign(profile, { message_code: 'ERR', business_code: null, production_mode: 'disabled' })
    expect(await approve()).toMatchObject({ ready: true, blockers: [] })
    Object.assign(profile, { message_code: 'ERR', business_code: 'E66', production_mode: 'disabled' })
    expect((await approve()).blockers.map(blocker => blocker.code)).toContain('production_smime_required')
  })
  it.each<[string, Row]>([
    ['UTILTS with an old plaintext permission', { message_family: 'UTILTS', message_code: 'E66', business_code: 'E66', allow_unencrypted_production: true }],
    ['UTILTS with only the agreed mode encrypted', { message_family: 'UTILTS', message_code: 'E66', business_code: 'E66', encryption_mode: 'none', transport_security_mode: 'required_encrypted' }],
    ['PRODAT with only the agreed mode encrypted', { encryption_mode: 'none', transport_security_mode: 'required_encrypted' }],
  ])('does not open %s without a certificate', async (_name, change) => {
    const profile = Object.assign(arrange('explicit'), change); database.tables.ediel_certificates = []
    expect((await approve()).blockers.map(blocker => blocker.code)).toContain('receiver_certificate_missing')
    expect(profile.production_mode).toBe('disabled')
  })
  it('two checks at the same time both answer, and neither overwrites the other', async () => {
    const profile = arrange('explicit'); profile.route_version = 1
    expect((await Promise.all([check(), check()])).map(result => result.ready)).toEqual([true, true])
    expect(profile.route_version).toBe(2)
  })
  it('a check whose save fails for another reason is not made again', async () => {
    arrange('explicit'); database.writeError = new Error('synthetic_write_error')
    let reads = 0; database.onRouteRead = () => { reads += 1 }
    await expect(check()).rejects.toThrow('synthetic_write_error'); expect(reads).toBe(1)
  })
  it('an old plaintext permission still counts for PRODAT, and a check does not ask more than before', async () => {
    const profile = Object.assign(arrange('explicit'), { allow_unencrypted_production: true }); database.tables.ediel_certificates = []
    expect((await approve()).ready).toBe(true)
    Object.assign(profile, { allow_unencrypted_production: false, encryption_mode: 'none', transport_security_mode: 'required_encrypted' })
    expect((await check()).ready).toBe(true)
  })
  it('a check that finds nothing new leaves the route and its version alone', async () => {
    const profile = arrange('explicit'); profile.route_version = 1
    await check(); expect(profile.route_version).toBe(2)
    for (let i = 0; i < 3; i += 1) expect((await check()).ready).toBe(true)
    expect(profile.route_version).toBe(2)
    expect((await Promise.all(Array.from({ length: 12 }, check))).every(result => result.ready)).toBe(true)
  })
  it('a check that meets a closing change closes the route on the new row', async () => {
    const profile = arrange('explicit'); profile.route_version = 1
    database.onRouteRead = () => { database.onRouteRead = null; Object.assign(profile, { route_version: 2, metadata: { production_send_lock_status: 'locked' } }) }
    expect((await check()).ready).toBe(false)
    expect(profile).toMatchObject({ production_mode: 'disabled', metadata: { production_send_lock_status: 'locked' } })
  })
  it('a route that never stops changing ends with an error instead of an answer', async () => {
    const profile = arrange('explicit'); let version = 1; profile.route_version = version
    database.onRouteRead = () => { profile.route_version = ++version }
    await expect(check()).rejects.toThrow('route_profile_changed_during_check')
    expect(database.updates).toHaveLength(5)
  })
  it('a check changes neither a shadow route to live nor an open route because of its transport mode', async () => {
    const profile = arrange('explicit'); profile.production_mode = 'shadow'
    expect((await check()).ready).toBe(true); expect(profile.production_mode).toBe('shadow')
    Object.assign(profile, { production_mode: 'live', transport_security_mode: 'needs_verification' })
    expect((await check()).ready).toBe(true); expect(profile.production_mode).toBe('live')
  })
})
