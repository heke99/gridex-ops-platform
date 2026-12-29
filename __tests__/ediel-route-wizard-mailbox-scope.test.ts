// Real Server Action and PostgREST builder. Synthetic rows only, no database or SMTP.
import { PostgrestClient } from '@supabase/postgrest-js'
import { describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ client: null as unknown, revalidate: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.client } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('next/cache', () => ({ revalidatePath: io.revalidate }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(url) },
  unstable_rethrow: vi.fn(),
}))
import { createProductionRouteFromWizardAction } from '@/app/admin/platform/go-live/[companyId]/route-wizard/actions'

type Row = Record<string, unknown>
type Scenario = {
  actors?: Row[]; actorCount?: number
  reference?: string; defaultReference?: string
  rows: Row[]; address?: string; actorAddress?: string; role?: string; storedRole?: string; primary?: string; routes?: Row[]
  truncate?: boolean; incomplete?: boolean; unfiltered?: boolean; profiles?: Row[]; profileCount?: number; updatedCount?: number
}
const companyId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const own = {
  id: 'own', company_id: companyId, environment: 'production', is_active: true,
  email_address: 'local@example.invalid', mailbox_name: 'Local', is_shared_platform_mailbox: false,
}
const shared = { ...own, id: 'shared', company_id: null, is_shared_platform_mailbox: true, email_address: 'shared@example.invalid' }
const foreign = { ...own, id: 'foreign', company_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', is_shared_platform_mailbox: true }

function arrange(input: Scenario) {
  const calls: Array<{ table: string; method: string; query: URLSearchParams; body: Row; prefer: string | null }> = []
  io.revalidate.mockClear()
  io.client = new PostgrestClient('http://synthetic.invalid/rest/v1', { retry: false, fetch: async (url, init = {}) => {
    const { pathname, searchParams: query } = new URL(String(url))
    const table = pathname.split('/').at(-1)!
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(String(init.body)) as Row : {}
    const prefer = new Headers(init.headers).get('prefer')
    calls.push({ table, method, query, body, prefer })
    if (method === 'GET') {
      if (table === 'companies') return Response.json([{ id: companyId, production_mailbox: input.address ?? null, ediel_primary_production_route_profile_id: input.primary ?? null }])
      if (table === 'ediel_actor_settings' && input.actors) return Response.json(input.actors, {
        headers: { 'content-range': '*/' + (input.actorCount ?? input.actors.length) },
      })
      if (table === 'ediel_actor_settings') return Response.json([{
        application_reference: input.reference, default_application_reference: input.defaultReference,
        id: 'actor', ediel_id: 'SYNTH', role: input.storedRole ?? null, actor_role: input.role ?? 'supplier', mailbox: input.actorAddress ?? null,
      }])
      if (table === 'communication_routes') {
        const rows = input.routes ?? []
        return Response.json(rows, { headers: { 'content-range': '*/' + rows.length } })
      }
      if (table === 'ediel_route_profiles') {
        const rows = input.profiles ?? []
        const headers = new Headers()
        if (prefer?.includes('count=exact')) headers.set('content-range', '*/' + (input.profileCount ?? rows.length))
        return Response.json(rows, { headers })
      }
      if (table === 'ediel_mailboxes') {
        const scoped = query.get('or') === `(company_id.eq."${companyId}",and(company_id.is.null,is_shared_platform_mailbox.eq.true))`
        const eligible = input.unfiltered ? input.rows : input.rows.filter(row =>
          (!scoped || row.company_id === companyId || (row.company_id === null && row.is_shared_platform_mailbox === true)) &&
          (!query.has('environment') || query.get('environment') === 'eq.' + String(row.environment)) &&
          (!query.has('is_active') || query.get('is_active') === 'eq.' + String(row.is_active)),
        )
        const data = eligible.slice(0, input.truncate ? 1 : Number(query.get('limit') ?? 1000))
        const headers = new Headers()
        if (!input.incomplete && prefer?.includes('count=exact')) headers.set('content-range', '*/' + eligible.length)
        return Response.json(data, { headers })
      }
    }
    if (method === 'POST' && table === 'gridex_prepare_onboarding_routes_v1' && input.actors) return Response.json(true)
    if (method === 'POST' && table === 'canonical_save_ediel_actor_profile') return Response.json({})
    if (method === 'POST' && table === 'production_route_wizard_runs') return new Response(null, { status: 201 })
    if (['ediel_route_profiles', 'communication_routes'].includes(table)) {
      if (method === 'POST') return Response.json({ id: 'new-' + table + '-' + String(body.message_family ?? body.route_scope) })
      if (method === 'PATCH') {
        const headers = new Headers()
        const ids = query.get('id')?.split(',').length ?? 0
        if (prefer?.includes('count=exact')) headers.set('content-range', '*/' + (input.updatedCount ?? ids))
        return new Response(null, { status: 204, headers })
      }
    }
    throw new Error('Unexpected mocked table or operation')
  } })
  const form = new FormData()
  form.set('company_id', companyId)
  form.append('message_family', 'PRODAT')
  form.append('message_family', 'UTILTS')
  // An untrusted transport override must never decide the binding.
  form.set('mailbox_id', 'foreign')
  form.set('target_email', 'foreign@example.invalid')
  return { calls, form }
}

describe('Production route wizard mailbox scope', () => {
  it.each([
    { name: 'own after foreign rows', rows: [...Array.from({ length: 60 }, () => foreign), own], chosen: own },
    { name: 'explicit sharing only', rows: [shared], chosen: shared },
    { name: 'case-insensitive configured address', rows: [shared, own], address: own.email_address.toUpperCase(), chosen: own },
    { name: 'role-specific address', rows: [shared, own], role: 'energy_service_company', address: own.email_address, actorAddress: shared.email_address, chosen: shared },
  ])('$name', async scenario => {
    const { calls, form } = arrange(scenario)
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=created')
    const lookup = calls.find(call => call.table === 'ediel_mailboxes')!
    expect(lookup.query.get('or')).toBe(`(company_id.eq."${companyId}",and(company_id.is.null,is_shared_platform_mailbox.eq.true))`)
    expect(lookup.query.get('environment')).toBe('eq.production')
    expect(lookup.query.get('is_active')).toBe('eq.true')
    expect(lookup.prefer).toContain('count=exact')
    const profiles = calls.filter(call => call.table === 'ediel_route_profiles' && call.method === 'POST')
    expect(profiles).toHaveLength(2)
    for (const { body } of profiles) expect(body).toMatchObject({
      company_id: companyId, mailbox_id: scenario.chosen.id, production_mode: 'shadow',
      transport_mode: scenario.chosen.company_id === null ? 'shared_platform_mailbox' : 'company_specific_mailbox',
    })
    // r4456: TR.11, NY.55. UTILTS is created encrypted, like PRODAT, without a permission for plaintext.
    for (const { body } of profiles) expect(body).toMatchObject({ encryption_mode: 'smime', allow_unencrypted_production: false, tls_required: true })
    expect(calls.find(call => call.table === 'canonical_save_ediel_actor_profile')?.body.p_command)
      .toMatchObject({ company_id: companyId, production_mailbox: scenario.chosen.email_address })
    expect(io.revalidate).toHaveBeenCalled()
  })

  it.each([
    { name: 'foreign even when flagged as shared', rows: [foreign], unfiltered: true },
    { name: 'unmarked platform', rows: [{ ...shared, is_shared_platform_mailbox: false }] },
    { name: 'missing sharing flag', rows: [{ ...shared, is_shared_platform_mailbox: null }] },
    { name: 'inactive', rows: [{ ...own, is_active: false }], unfiltered: true },
    { name: 'test mailbox', rows: [{ ...shared, environment: 'test' }], unfiltered: true },
    { name: 'unknown owner', rows: [{ ...shared, company_id: undefined }], unfiltered: true },
    { name: 'missing id', rows: [{ ...shared, id: null }] },
    { name: 'invalid address', rows: [{ ...own, email_address: 'Display name only' }] },
    { name: 'portal address', rows: [{ ...own, email_address: 'synthetic@ediel.se' }] },
    { name: 'unconfigured mixed scope', rows: [shared, own] },
    { name: 'unconfigured reverse order', rows: [own, shared] },
    { name: 'duplicate address', address: own.email_address, rows: [own, { ...shared, email_address: own.email_address.toUpperCase() }] },
    { name: 'stale company binding', rows: [shared], address: own.email_address },
    { name: 'supplier actor disagrees', rows: [shared, own], address: own.email_address, actorAddress: shared.email_address },
    { name: 'truncated response', rows: [shared, own], truncate: true },
    { name: 'unknown count', rows: [own], incomplete: true },
  ])('blocks $name before any route mutation', async scenario => {
    const { calls, form } = arrange(scenario)
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=blocked')
    const writes = calls.filter(call => call.method !== 'GET')
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ table: 'production_route_wizard_runs', body: { company_id: companyId, status: 'blocked' } })
    expect(io.revalidate).not.toHaveBeenCalled()
  })
})

describe('Production route wizard replacement', () => {
  it('keeps transport separate from the unresolved grid owner', async () => {
    const { calls, form } = arrange({ rows: [shared] })
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=created')
    const routes = calls.filter(call => call.method === 'POST' && call.table === 'communication_routes')
    expect(routes).toHaveLength(2)
    for (const { body } of routes) expect(body).toMatchObject({ company_id: companyId, grid_owner_id: null, target_email: null })
    const profiles = calls.filter(call => call.method === 'POST' && call.table === 'ediel_route_profiles')
    expect(profiles).toHaveLength(2)
    for (const { body } of profiles) expect(body).toMatchObject({ mailbox_id: shared.id, mailbox: shared.email_address, receiver_ediel_id: null })
  })

  it('only replaces shadow profiles belonging to this wizard and tenant', async () => {
    const profile = {
      id: 'wizard', actor_setting_id: 'actor', environment: 'production', communication_route_id: 'wizard-route', message_family: 'PRODAT',
      production_mode: 'shadow', metadata: { source: 'platform_go_live_route_wizard' },
    }
    const { calls, form } = arrange({ rows: [own], profiles: [
      profile,
      { ...profile, id: 'old-actor', actor_setting_id: 'retired', communication_route_id: 'old-route' },
      { ...profile, id: 'live', communication_route_id: 'live-route', production_mode: 'live' },
      { ...profile, id: 'registry', communication_route_id: 'registry-route', metadata: { platform_actor_route_id: 'existing' } },
      { ...profile, id: 'other', environment: 'test', communication_route_id: 'shared-route', metadata: {} },
      { ...profile, id: 'reused', communication_route_id: 'shared-route' },
    ] })
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=created')
    const patches = calls.filter(call => call.method === 'PATCH')
    expect(patches).toHaveLength(2)
    const update = patches.find(call => call.table === 'ediel_route_profiles')!
    expect(update.body).toMatchObject({ production_mode: 'disabled', is_enabled: false, is_active: false })
    expect(update.query.get('id')).toBe('in.(wizard,reused)')
    expect(update.query.get('environment')).toBe('eq.production')
    expect(update.query.get('production_mode')).toBe('eq.shadow')
    expect(update.query.get('actor_setting_id')).toBe('eq.actor')
    expect(update.query.get('company_id')).toBe('eq.' + companyId)
    const route = patches.find(call => call.table === 'communication_routes')!
    expect(route.query.get('company_id')).toBe('eq.' + companyId)
    expect(route.query.get('id')).toBe('in.(wizard-route)')
    expect(route.query.get('grid_owner_id')).toBe('is.null')
  })

  it.each([
    { name: 'truncated profile list', profileCount: 2, updatedCount: 1, expectedUpdates: 0 },
    { name: 'profile no longer matches', profileCount: 1, updatedCount: 0, expectedUpdates: 1 },
  ])('stops before changing communication routes on $name', async scenario => {
    const { calls, form } = arrange({
      ...scenario, rows: [own], profiles: [{
        id: 'wizard', actor_setting_id: 'actor', environment: 'production', communication_route_id: 'wizard-route', message_family: 'PRODAT',
        production_mode: 'shadow', metadata: { source: 'platform_go_live_route_wizard' },
      }],
    })
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=failed')
    expect(calls.filter(call => call.method === 'PATCH' && call.table === 'ediel_route_profiles')).toHaveLength(scenario.expectedUpdates)
    expect(calls.some(call => call.table === 'communication_routes' && call.method !== 'GET')).toBe(false)
    expect(calls.some(call => call.table === 'canonical_save_ediel_actor_profile')).toBe(false)
    expect(io.revalidate).not.toHaveBeenCalled()
  })
})

describe('route wizard checks across every requested family', () => {
  it.each([
    { name: 'unsupported role', role: 'esco' },
    { name: 'whitespace in role used for canonical lookup', storedRole: ' supplier ' },
    { name: 'whitespace in fallback role used for canonical lookup', role: ' supplier ' },
    { name: 'conflicting actor roles', role: 'supplier', storedRole: 'energy_service_company' },
    { name: 'active generic route for the second family', routes: [
      { id: 'existing', route_scope: 'meter_values', target_system: 'production_ediel', is_active: true, grid_owner_id: null },
    ] },
  ])('does not change any route with $name', async scenario => {
    const { calls, form } = arrange({ ...scenario, rows: [own] })
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow(/status=(blocked|failed)/)
    expect(calls.filter(call => call.method !== 'GET' && call.table !== 'production_route_wizard_runs')).toEqual([])
  })

  it('keeps an existing PRODAT primary when adding a UTILTS template', async () => {
    const { calls, form } = arrange({ rows: [own], primary: 'live-prodat',
      profiles: [{ id: 'live-prodat', message_family: 'PRODAT', environment: 'production', production_mode: 'live' }] })
    form.set('message_family', 'UTILTS')
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=created')
    expect(calls.filter(c => c.table === 'ediel_route_profiles' && c.method === 'POST')).toHaveLength(1)
    const rpc = calls.find(c => c.table === 'canonical_save_ediel_actor_profile')
    expect(rpc).toBeDefined()
    if (rpc) {
      expect(rpc.body.p_command).not.toHaveProperty('production_primary_route_id')
      expect(rpc.body.p_command).not.toHaveProperty('production_application_reference')
      expect(rpc.body.p_command).not.toHaveProperty('production_counterparty_ediel_id')
    }
  })
})

describe('replacement of the current primary template', () => {
  it.each([{ reference: '23-DDQ-PRODAT' }, { defaultReference: '23-DDQ-PRODAT' }])(
    'retains the declared actor reference when creating the first primary route, %o', async reference => {
      const { calls, form } = arrange({ rows: [own], ...reference })
      await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=created')
      const command = calls.find(c => c.table === 'canonical_save_ediel_actor_profile')?.body.p_command
      expect(command).toHaveProperty('production_primary_route_id', 'new-ediel_route_profiles-PRODAT')
      expect(command).not.toHaveProperty('production_application_reference')
    },
  )

  it('retains the UTILTS primary family when refreshing both templates', async () => {
    const { calls, form } = arrange({
      rows: [own], primary: 'previous', profiles: [{
        id: 'previous', actor_setting_id: 'actor', environment: 'production',
        message_family: 'UTILTS', production_mode: 'shadow',
        metadata: { source: 'platform_go_live_route_wizard' },
      }],
    })
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=created')
    expect(calls.find(c => c.table === 'canonical_save_ediel_actor_profile')?.body.p_command)
      .toMatchObject({ production_application_reference: 'UTILTS', production_primary_route_id: 'new-ediel_route_profiles-UTILTS' })
    expect(calls.find(c => c.table === 'production_route_wizard_runs')?.body)
      .toMatchObject({ communication_route_id: 'new-communication_routes-meter_values', ediel_route_profile_id: 'new-ediel_route_profiles-UTILTS' })
  })
})

describe('separata produktionsprofiler under samma juridiska aktör', () => {
  const base = { company_id: companyId, environment: 'production', is_active: true, ediel_id: '51515', actor_ediel_id: '51515' }
  const supplier = { ...base, actor_role: 'electricity_supplier', id: 's', mailbox: own.email_address }
  const service = { ...base, actor_role: 'energy_service_company', id: 'e', mailbox: shared.email_address }
  it('onboarding binder leverantörens båda skuggrutter till just dess brevlåda', async () => {
    const { calls, form } = arrange({ rows: [shared, own], actors: [service, supplier] })
    form.set('from_onboarding', 'true')
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=created')
    expect(calls.filter(c => c.table === 'gridex_prepare_onboarding_routes_v1')).toHaveLength(2)
    const profiles = calls.filter(c => c.table === 'ediel_route_profiles' && c.method === 'POST')
    expect(profiles).toHaveLength(2)
    for (const { body } of profiles) expect(body).toMatchObject({
      actor_setting_id: 's', mailbox_id: own.id, production_mode: 'shadow', tls_required: true,
      allow_unencrypted_production: false, encryption_mode: 'smime',
    })
    expect(calls.find(c => c.table === 'canonical_save_ediel_actor_profile')?.body.p_command)
      .toMatchObject({ production_profile_id: 's', actor_role: supplier.actor_role, production_mailbox: own.email_address })
  })
  it.each([[false, 2], [true, 3]] as const)('spärrar tvetydig eller ofullständig läsning (%s, %i)', async (prepare, count) => {
    const { calls, form } = arrange({ rows: [shared, own], actors: [service, supplier], actorCount: count })
    if (prepare) form.set('from_onboarding', 'true')
    await expect(createProductionRouteFromWizardAction(form)).rejects.toThrow('status=failed')
    expect(calls.some(c => c.table === 'canonical_save_ediel_actor_profile' ||
      (['communication_routes', 'ediel_route_profiles'].includes(c.table) && c.method !== 'GET'))).toBe(false)
  })
})
