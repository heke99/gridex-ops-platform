// ediel-defect: S12-ONBOARDING (rättningsplanen 2026-12-07, steg 12)
// Ny elhandlare bakom ombudet: X och Y skapas genom den atomiska RPC:n och kan
// sedan aktivera ombudet via steg 3:s flöde utan SQL. Kör de riktiga
// SQL-funktionerna i PGlite med syntetiska data; bara Supabase-transporten är ersatt.
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown, read: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args), from: (table: string) => port.read(table) } }))

import { DEFAULT_SUPPLIER_CAPABILITIES, onboardEdielSupplier, onboardingChecklist, onboardingNextStep, type SupplierOnboardingInput } from '@/lib/ediel/tenant/supplierOnboarding'
import { setTransportAgentStatus } from '@/lib/ediel/tenant/transportAgentAgreement'

const db = () => port.db as PGlite
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const X = uid(1), Y = uid(2), actorX = uid(41), actorY = uid(42), agent = uid(43), unverified = uid(44), grid = uid(45), actorZ = uid(46), admin = uid(5), memberX = uid(6)

async function rpc(name: string, args: Row) {
  const keys = Object.keys(args)
  if (!/^gridex_[a-z0-9_]+$/.test(name) || keys.some((key) => !/^p_[a-z_]+$/.test(key))) throw Error(`Unexpected RPC ${name}`)
  await db().exec('BEGIN;SET LOCAL ROLE service_role')
  try {
    const result = await db().query<{ result: unknown }>(`SELECT public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) result`,
      keys.map((key) => (args[key] && typeof args[key] === 'object' ? JSON.stringify(args[key]) : args[key])))
    await db().exec('COMMIT')
    return { data: JSON.parse(JSON.stringify(result.rows[0].result ?? null)), error: null }
  } catch (error) {
    await db().exec('ROLLBACK')
    return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
  }
}

const count = async (table: string, company: string) => (await db().query<{ n: number }>(`SELECT count(*)::int n FROM ${table} WHERE company_id = $1`, [company])).rows[0].n
const TABLES = ['tenant_ediel_profiles', 'tenant_actor_identifiers', 'tenant_actor_roles', 'tenant_counterparty_relations', 'ediel_brp_settings',
  'tenant_message_capabilities', 'tenant_bilateral_agreements', 'company_memberships']

const input = (companyId: string, actorId: string, over: Partial<SupplierOnboardingInput> = {}): SupplierOnboardingInput => ({
  companyId, environment: 'test', validFrom: '2026-12-15T00:00:00+01:00', actorId, roles: ['electricity_supplier'],
  transportAgent: { actorId: agent, ediAgreementReference: 'EDI-avtal 2026 nr 21', ediAgreementSignedOn: '2026-12-01', mandateRoles: ['electricity_supplier'],
    mandateScope: 'PRODAT och UTILTS', svkApprovedOn: '2026-12-05', svkApprovalReference: 'Svk 2026-777' },
  brp: { edielId: '30001', name: 'Balans AB' },
  capabilities: [...DEFAULT_SUPPLIER_CAPABILITIES],
  bilateralAgreements: [{ counterpartyActorId: grid, capabilityCode: 'PRODAT_Z13', terms: { note: 'syntetiskt' }, sourceReference: 'Avtal 1' }],
  actorUserId: admin, ...over,
})

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE TABLE public.companies (id uuid PRIMARY KEY);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
    CREATE TABLE public.platform_actor_identifiers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL, identifier_type text NOT NULL,
      identifier_value text NOT NULL, is_verified boolean NOT NULL DEFAULT false);
    CREATE TABLE public.platform_actor_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL, actor_role text NOT NULL, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.tenant_ediel_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id),
      environment text NOT NULL CHECK (environment IN ('test','production')), market text NOT NULL DEFAULT 'electricity', is_enabled boolean NOT NULL DEFAULT false,
      valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz, metadata jsonb NOT NULL DEFAULT '{}', UNIQUE (company_id, environment, market, valid_from));
    CREATE TABLE public.tenant_actor_identifiers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id), environment text NOT NULL,
      actor_id uuid NOT NULL, identifier_type text NOT NULL, identifier_value text NOT NULL, qualifier text, subaddress text, valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz);
    CREATE UNIQUE INDEX tenant_actor_identifiers_identity_uidx ON public.tenant_actor_identifiers(company_id,environment,identifier_type,identifier_value,coalesce(subaddress,''));
    CREATE TABLE public.tenant_actor_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id), environment text NOT NULL,
      actor_id uuid NOT NULL, role_code text NOT NULL, valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz, UNIQUE (company_id, environment, actor_id, role_code, valid_from));
    CREATE TABLE public.tenant_counterparty_relations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id), environment text NOT NULL CHECK (environment IN ('test','production')),
      counterparty_actor_id uuid NOT NULL, relation_type text NOT NULL, is_enabled boolean NOT NULL DEFAULT false,
      valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz, UNIQUE (company_id, environment, counterparty_actor_id, relation_type, valid_from));
    CREATE TABLE public.ediel_brp_settings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id), environment text NOT NULL DEFAULT 'test',
      brp_ediel_id text NOT NULL, brp_name text NOT NULL, brp_email text, brp_phone text, contact_person text, is_default boolean NOT NULL DEFAULT false,
      is_active boolean NOT NULL DEFAULT true, valid_from date, valid_to date, metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.tenant_message_capabilities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id), environment text NOT NULL,
      message_family text NOT NULL, message_code text NOT NULL, transaction_subtype text NOT NULL DEFAULT '*', direction text NOT NULL CHECK (direction IN ('inbound','outbound','both')),
      business_process text, is_enabled boolean NOT NULL DEFAULT false, bilateral boolean NOT NULL DEFAULT false, valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz,
      metadata jsonb NOT NULL DEFAULT '{}', UNIQUE (company_id, environment, message_family, message_code, transaction_subtype, direction, valid_from));
    CREATE TABLE public.tenant_bilateral_agreements (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id), environment text NOT NULL,
      counterparty_actor_id uuid NOT NULL, capability_code text NOT NULL, terms jsonb NOT NULL, is_enabled boolean NOT NULL DEFAULT false, valid_from timestamptz NOT NULL,
      valid_to timestamptz, source_reference text NOT NULL, UNIQUE (company_id, environment, counterparty_actor_id, capability_code, valid_from));
    CREATE TABLE public.company_memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id), user_id uuid NOT NULL,
      role text, status text NOT NULL DEFAULT 'active', is_active boolean NOT NULL DEFAULT true, invited_by uuid, joined_at timestamptz, UNIQUE (company_id, user_id));
    CREATE TABLE public.ediel_agt_readiness (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, actor_role text NOT NULL, message_family text NOT NULL,
      readiness_status text NOT NULL DEFAULT 'not_ready', needs_retest boolean NOT NULL DEFAULT false, retest_reason text, invalidated_at timestamptz, invalidated_by uuid,
      invalidation_source text, updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.ediel_retest_invalidations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, actor_role text, message_family text,
      source_type text NOT NULL, source_id uuid, reason text NOT NULL, created_by uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
  `)
  await db().exec(readFileSync('supabase/migrations/20261208722000_ediel_transport_agent_agreement.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261212500000_ediel_supplier_onboarding_rpc.sql', 'utf8'))
  await db().query(`INSERT INTO companies VALUES ($1),($2)`, [X, Y])
  await db().query(`INSERT INTO platform_actor_identifiers(actor_id, identifier_type, identifier_value, is_verified) VALUES
    ($1,'EdielId','11001',true),($2,'EdielId','11002',true),($3,'EdielId','21660',true),($4,'EdielId','11004',false),($5,'EdielId','11006',true)`, [actorX, actorY, agent, unverified, actorZ])
  await db().query(`INSERT INTO platform_actor_roles(actor_id, actor_role) VALUES ($1,'electricity_supplier'),($2,'electricity_supplier'),($2,'energy_service_company'),($3,'electricity_supplier'),($4,'electricity_supplier')`, [actorX, actorY, unverified, actorZ])
}, 60_000)
afterAll(async () => { await db().close() })

describe('steg 12: atomisk onboarding av elhandlare bakom ombud', () => {
  it('skapar X och Y i alla tabeller, avstängt och per bolag', async () => {
    const x = await onboardEdielSupplier(input(X, actorX))
    const y = await onboardEdielSupplier(input(Y, actorY, { roles: ['electricity_supplier', 'energy_service_company'] }))
    expect(x).toMatchObject({ companyId: X, edielId: '11001', roles: ['electricity_supplier'], capabilities: DEFAULT_SUPPLIER_CAPABILITIES.length, bilateralAgreements: 1 })
    expect(y).toMatchObject({ companyId: Y, edielId: '11002', roles: ['electricity_supplier', 'energy_service_company'] })
    for (const table of TABLES.filter((t) => t !== 'company_memberships')) {
      expect(await count(table, X), table).toBeGreaterThan(0)
      expect(await count(table, Y), table).toBeGreaterThan(0)
    }
    // Medlemskap skapas bara via inbjudan (ägarbeslut 2026-12-10).
    expect(await count('company_memberships', X)).toBe(0)
    expect(await count('company_memberships', Y)).toBe(0)
    const enabled = await db().query<{ n: number }>(`SELECT (SELECT count(*) FROM tenant_ediel_profiles WHERE is_enabled) + (SELECT count(*) FROM tenant_message_capabilities WHERE is_enabled)
      + (SELECT count(*) FROM tenant_counterparty_relations WHERE is_enabled) + (SELECT count(*) FROM tenant_bilateral_agreements WHERE is_enabled) AS n`)
    expect(Number(enabled.rows[0].n)).toBe(0)
    const rel = (await db().query<Row>(`SELECT company_id, counterparty_actor_id, mandate_roles, svk_approval_reference FROM tenant_counterparty_relations WHERE company_id = $1`, [X])).rows[0]
    expect(rel).toMatchObject({ counterparty_actor_id: agent, mandate_roles: ['electricity_supplier'], svk_approval_reference: 'Svk 2026-777' })
    const audit = (await db().query<Row>(`SELECT company_id, action FROM audit_logs ORDER BY company_id`)).rows
    expect(audit).toEqual([{ company_id: X, action: 'ediel_supplier_onboarded' }, { company_id: Y, action: 'ediel_supplier_onboarded' }])
  })

  it('aktiverar ombudet via steg 3 utan SQL och kräver ny AGT', async () => {
    const relationId = (await db().query<{ id: string }>(`SELECT id FROM tenant_counterparty_relations WHERE company_id = $1`, [X])).rows[0].id
    const result = await setTransportAgentStatus({ companyId: X, relationId, enabled: true, reason: 'go-live X', actorUserId: admin })
    expect(result).toMatchObject({ changed: true, agtRequired: true })
    // Y:s relation går inte att nå via X.
    const relationY = (await db().query<{ id: string }>(`SELECT id FROM tenant_counterparty_relations WHERE company_id = $1`, [Y])).rows[0].id
    await expect(setTransportAgentStatus({ companyId: X, relationId: relationY, enabled: true, reason: 'fel bolag', actorUserId: admin })).rejects.toThrow()
  })

  it('en upprepad onboarding avvisas och ändrar inget', async () => {
    const before = await Promise.all(TABLES.map((t) => count(t, X)))
    await expect(onboardEdielSupplier(input(X, actorX))).rejects.toThrow('ediel_onboarding_already_exists')
    expect(await Promise.all(TABLES.map((t) => count(t, X)))).toEqual(before)
  })

  describe('rullar tillbaka allt vid fel', () => {
    const Z = uid(3)
    beforeEach(async () => { await db().query(`INSERT INTO companies VALUES ($1) ON CONFLICT DO NOTHING`, [Z]) })
    const nothingWritten = async () => { for (const t of TABLES) expect(await count(t, Z), t).toBe(0) }

    it.each([
      ['ediel_onboarding_actor_not_verified', { actorId: unverified }],
      ['ediel_onboarding_identifier_taken', { actorId: actorX }],
      ['ediel_onboarding_role_not_registered', { roles: ['grid_owner'] }],
      ['ediel_transport_agent_not_distinct', { transportAgent: { ...input(Z, actorZ).transportAgent, actorId: actorZ } }],
      ['ediel_transport_agent_agreement_incomplete', { transportAgent: { ...input(Z, actorZ).transportAgent, svkApprovalReference: '' } }],
      ['ediel_transport_agent_mandate_outside_roles', { transportAgent: { ...input(Z, actorZ).transportAgent, mandateRoles: ['grid_owner'] } }],
      ['ediel_onboarding_brp_invalid', { brp: { edielId: '12', name: 'x' } }],
      ['ediel_onboarding_capability_invalid', { capabilities: [{ messageFamily: 'PRODAT', messageCode: 'Z03', direction: 'sideways' as 'both' }] }],
    ])('%s', async (code, over) => {
      await expect(onboardEdielSupplier(input(Z, actorZ, over as Partial<SupplierOnboardingInput>))).rejects.toThrow(code)
      await nothingWritten()
    })

    it('avvisar direkt medlemskap; det går via inbjudan', async () => {
      const { data, error } = await rpc('gridex_admin_onboard_ediel_supplier_v1', { p_company_id: Z, p_payload: { ...input(Z, actorZ), companyId: undefined, memberUserId: memberX }, p_actor_user_id: admin })
      expect(data).toBeNull()
      expect(error?.message).toContain('ediel_onboarding_membership_via_invitation')
      await nothingWritten()
    })

    it('kräver bolag', async () => {
      await expect(onboardEdielSupplier(input('', actorY))).rejects.toThrow('ediel_onboarding_company_required')
    })
  })

  it('bara service_role får köra funktionen', async () => {
    const grants = (await db().query<{ grantee: string }>(`SELECT grantee FROM information_schema.routine_privileges WHERE routine_name = 'gridex_admin_onboard_ediel_supplier_v1' ORDER BY 1`)).rows.map((r) => r.grantee)
    expect(grants).toContain('service_role')
    expect(grants).not.toContain('authenticated')
    expect(grants).not.toContain('anon')
    expect(grants).not.toContain('PUBLIC')
  })
})

describe('checklistan', () => {
  const agt = ['PRODAT', 'UTILTS'].map(message_family => ({
    company_id: X, invalidated_at: null, blocking_issues: [], message_family, actor_role: 'supplier', readiness_status: 'approved', needs_retest: false,
    current_approval_version: 'test-version', test_resource_confirmed: true, ediel_portal_login_confirmed: true,
    application_system_selected: true, edi_system_selected: true,
  }))
  const base = {
    companyId: X, profile: { is_enabled: false }, identifiers: [{ identifier_type: 'EdielId', identifier_value: '11001' }], roles: ['electricity_supplier'],
    relation: { is_enabled: false, edi_agreement_reference: 'EDI', edi_agreement_signed_on: '2026-12-01', mandate_roles: ['electricity_supplier'], svk_approved_on: '2026-12-05', svk_approval_reference: 'Svk' },
    brp: { brp_ediel_id: '30001' }, agentVerifiedRoutes: 2, agentTrusted: true, agt, trialRunCompanies: 2,
  }
  it('visar go-live som enda kvarvarande när allt annat är klart', () => {
    expect(onboardingNextStep(onboardingChecklist(base))?.key).toBe('go_live')
  })
  it('AGT med omtest och provkörning med ett bolag är inte klara', () => {
    const items = onboardingChecklist({ ...base, agt: agt.map(row => ({ ...row, needs_retest: true })), trialRunCompanies: 1 })
    expect(items.filter((i) => !i.done).map((i) => i.key)).toEqual(['agt', 'trial_run', 'go_live'])
  })
  it.each([
    [{ edi_agreement_signed_on: null }, 'relation'], [{ edi_agreement_reference: ' ' }, 'relation'],
    [{ mandate_roles: ['energy_service_company'] }, 'relation'], [{ svk_approval_reference: ' ' }, 'svk'],
  ] as const)('B03 agreement and receipt are independent, with no go-live on missing evidence %#', (patch, key) => {
    const relation = { ...base.relation, is_enabled: true, ...patch }
    const items = onboardingChecklist({ ...base, profile: { is_enabled: true }, relation })
    expect(items.filter(i => !i.done).map(i => i.key)).toEqual([key, 'go_live'])
  })
  it.each([
    { company_id: Y }, { invalidated_at: '2026-12-01T10:00:00Z' }, { blocking_issues: ['blocked'] },
    { readiness_status: 'portal_ready' }, { actor_role: 'esco' }, { actor_role: 'energy_service_company' }, { current_approval_version: ' ' }, { needs_retest: true },
    { edi_system_selected: false }, { test_resource_confirmed: false }, { ediel_portal_login_confirmed: false },
    { application_system_selected: false }, { message_family: 'PRODAT' },
  ])('B06 incomplete or foreign evidence cannot complete the supplier checklist %#', patch => {
    const items = onboardingChecklist({ ...base, profile: { is_enabled: true }, relation: { ...base.relation, is_enabled: true },
      agt: [agt[0], { ...agt[1], ...patch }] })
    expect(items.filter(i => !i.done).map(i => i.key)).toEqual(['agt', 'go_live'])
  })
  it('B06 requires both distinct supplier families for the selected company', () => {
    for (const rows of [[agt[0]], [agt[1]], [...agt, agt[1]], agt.map(row => ({...row,company_id:Y}))]) {
      const items = onboardingChecklist({ ...base, agt: rows })
      expect(items.find(item => item.key === 'agt')?.done).toBe(false)
    }
  })
  it('B06 unrelated DGI retest does not close a complete supplier checklist', () => {
    const items = onboardingChecklist({ ...base, profile: { is_enabled: true }, relation: { ...base.relation, is_enabled: true },
      agt: [...agt, { ...agt[0], actor_role: 'energy_service_company', needs_retest: true }] })
    expect(onboardingNextStep(items)).toBeNull()
  })
  it('utan onboarding är identiteten första steget', () => {
    expect(onboardingNextStep(onboardingChecklist({ ...base, profile: null, identifiers: [] }))?.key).toBe('identity')
  })
})

vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/app/admin/ediel/ny-elhandlare/actions', () => ({ onboardSupplierAction: vi.fn() }))

it.each(['test', 'production'])('binds the actual onboarding reads to one instant, tenant and %s', async environment => {
  const calls: URL[] = []
  const client = createClient('https://onboarding.invalid', 'test-only', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async url => {
      const request = new URL(String(url))
      calls.push(request)
      if (request.pathname.endsWith('/platform_actor_certificates'))
        return Response.json([{ status: environment === 'production' ? 'valid' : 'expires_soon' }])
      if (request.pathname.endsWith('/ediel_brp_settings'))
        return Response.json(request.searchParams.get('is_default') === 'eq.true'
          ? [{ brp_ediel_id: '30001' }] : [{ brp_ediel_id: '30002' }, { brp_ediel_id: '30001' }])
      if (request.pathname.endsWith('/tenant_actor_roles')) return Response.json([{role_code:'electricity_supplier'}])
      if (request.pathname.endsWith('/ediel_agt_readiness')) {
        const ids = request.searchParams.get('company_id') === 'eq.' + X ? [X] : [X,Y]
        return Response.json(ids.flatMap(company_id => ['PRODAT','UTILTS'].map(message_family => ({
          company_id, message_family, actor_role:'supplier', readiness_status:'passed', needs_retest:false,
          test_resource_confirmed:true, current_approval_version:'v1', application_system_selected:true,
          edi_system_selected:true, ediel_portal_login_confirmed:true, invalidated_at:null, blocking_issues:[],
        }))))
      }
      if(request.pathname.endsWith('/tenant_counterparty_relations') && !request.searchParams.has('company_id'))
        return Response.json([{company_id:X},{company_id:Y}])
      const relation = request.pathname.endsWith('/tenant_counterparty_relations') && request.searchParams.has('company_id')
      const future = request.pathname.endsWith('/tenant_ediel_profiles') && request.searchParams.get('valid_from')?.startsWith('gt.')
      return Response.json(relation ? [{ counterparty_actor_id: agent }] : future ? [{ id: 'scheduled' }] : [])
    } },
  })
  port.read.mockImplementation((table: string) => client.from(table))
  const now = new Date('2027-06-30T22:30:00Z')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  try {
    const { default: Page } = await import('@/app/admin/ediel/ny-elhandlare/page')
    const page = await Page({ searchParams: Promise.resolve({ company: X, environment }) })
    const { renderToStaticMarkup } = await import('react-dom/server')
    const html = renderToStaticMarkup(page)
    expect(html).toContain('En framtida profil är redan registrerad')
    expect(html).toContain('Klar: Elhandlarens AGT-underlag')
    expect(html).toContain('Ej styrkt: Provkörning med två bolag')
    expect(html).toContain('Ej styrkt: Delat förtroende')
    expect(html).toContain('Certifikat finns i registret')
    expect(html).toContain('30001')
    expect(html).not.toContain('30002')
    expect(html).not.toContain('Bolagets uppgifter kunde inte läsas entydigt')
  } finally {
    vi.useRealTimers()
    port.read.mockReset()
  }
  const queries = (table: string) => calls.filter(url => url.pathname.endsWith('/' + table)).map(url => url.searchParams)
  for (const table of ['tenant_ediel_profiles', 'tenant_actor_roles', 'tenant_actor_identifiers', 'tenant_counterparty_relations']) {
    const current = queries(table).find(q => q.get('company_id') === 'eq.' + X && q.get('valid_from')?.startsWith('lte.'))
    expect(current?.get('environment'), table).toBe('eq.' + environment)
    expect(current?.get('valid_from')).toBe('lte.' + now.toISOString())
    expect(current?.get('or')).toBe('(valid_to.is.null,valid_to.gt.' + now.toISOString() + ')')
  }
  expect(queries('tenant_counterparty_relations')).toHaveLength(1)
  const agtQueries = queries('ediel_agt_readiness')
  expect(agtQueries).toHaveLength(1)
  expect(agtQueries[0].get('company_id')).toBe('eq.' + X)
  expect(agtQueries[0].get('actor_role')).toBe('eq.supplier')
  const [certificate] = queries('platform_actor_certificates')
  expect(certificate.get('environment')).toBe('eq.' + environment)
  expect(certificate.get('purpose')).toBe('eq.encryption')
  expect(certificate.get('valid_from')).toBe('lte.' + now.toISOString())
  expect(certificate.get('valid_to')).toBe('gt.' + now.toISOString())
  const [route] = queries('platform_actor_routes')
  expect(route.get('registry_market')).toBe('eq.EL')
  expect(route.get('status')).toBe('eq.active')
  for (const table of ['platform_actor_routes', 'platform_actor_identifiers', 'ediel_brp_settings']) {
    const [query] = queries(table)
    expect(query.getAll('or')).toEqual(['(valid_from.is.null,valid_from.lte.2027-07-01)', '(valid_to.is.null,valid_to.gte.2027-07-01)'])
  }
})
