// r4456: TR.11, NY.55
// Ruttprofilen som administratören sparar för hand: UTILTS i produktion krypteras alltid. Databasen är utbytt.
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

describe('UTILTS-rutten som sparas för hand', () => {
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
