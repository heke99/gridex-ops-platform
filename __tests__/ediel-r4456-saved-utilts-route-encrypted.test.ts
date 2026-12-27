// r4456: TR.11, NY.55
// Administratören förbereder en profil. Nätägarens EL-källa prövas separat i databasen.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ written: [] as Record<string, unknown>[], filters: [] as unknown[][], existing: null as Record<string, unknown> | null, route: {} as Record<string, unknown> }))
const COMPANY = '10000000-0000-4000-8000-000000000001', OTHER = '10000000-0000-4000-8000-000000000002', ROUTE = '20000000-0000-4000-8000-000000000001'
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'u' }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => COMPANY }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/ediel/db', () => ({ getEdielRouteProfileByCommunicationRouteId: async () => io.existing }))
vi.mock('@/lib/cis/db', () => ({ saveCommunicationRoute: vi.fn() }))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: async () => null }))
vi.mock('@/lib/ediel/testing/retestInvalidation', () => ({ invalidateEdielAgtReadiness: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'u' } }, error: null }) },
  from: (table: string) => {
    const filters: Record<string, unknown> = {}
    const result = () => ({ data: table === 'communication_routes' && Object.entries(filters).every(([key, value]) => io.route[key] === value) ? io.route : null, error: null })
    const query = {
      select: () => query, eq: (key: string, value: unknown) => { filters[key] = value; return query }, is: () => query, order: () => query, limit: () => query,
      insert: (row: Record<string, unknown>) => { if (table === 'ediel_route_profiles') io.written.push(row); return query }, update: (row: Record<string, unknown>) => { if (table === 'ediel_route_profiles') io.written.push(row); return query },
      maybeSingle: async () => result(), single: async () => table === 'communication_routes' ? result() : { data: { id: 'new' }, error: null },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    }
    return query
  },
}) }))

import { saveEdielRouteProfileAction } from '@/app/admin/ediel/routes/actions'

const save = async (values: Record<string, string | undefined>) => {
  const form = new FormData()
  for (const [key, value] of Object.entries({ communicationRouteId: ROUTE, environment: 'production', messageFamily: 'UTILTS', isEnabled: 'true', encryptionMode: 'none', ...values })) if (value !== undefined) form.set(key, value)
  await saveEdielRouteProfileAction(form)
  return io.written[0]
}
beforeEach(() => { io.written = []; io.existing = null; io.route = { id: ROUTE, company_id: COMPANY } })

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
    await expect(save({ allowUnencryptedProduction: 'true', allowUnencryptedProductionExpiresAt: '2099-01-01', allowUnencryptedProductionReason: 'x' })).rejects.toThrow('UTILTS i produktion krypteras alltid')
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

describe('UTILTS till en registrerad nätägare utan bilateralt avtal', () => {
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
  it.each([{ certificate_id: 'x' }, { transport_security_mode: 'encrypted' }, { security_policy_status: 'needs_verification' },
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
