// Verkliga servervyer med syntetisk inloggning och ett lokalt register.
// Samtliga familjer, även historiska APERAK-rader, når den riktiga versionsmotorn.
import { renderToReadableStream } from 'react-dom/server'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'
import { createFakeSupabase } from './helpers/supabaseMock'

const companyId = '24200000-0000-4000-8000-000000000001'
const company = { id: companyId, name: 'Provbolag', status: 'active', lifecycle_status: 'active', is_active: true }
const admin = {
  userId: '24200000-0000-4000-8000-000000000002', email: 'admin@example.invalid',
  companyId, roles: ['super_admin'], isPlatformAdmin: true,
  permissions: ['communication.read', 'communication.write', 'customers.read', 'contracts.read'],
}
const rows = [
  ['AI_LIST', 'AI', 'ai_list', 'Ver20140401', 'both', true],
  ['AI_LIST', 'AI_LIST', 'ai_list', 'CSV_SEMICOLON_2025-10-01', 'both', false],
  ['AI_LIST', 'BI', 'ai_list', 'Ver20140401', 'both', true],
  ['APERAK', 'APERAK', 'edifact', 'E2SE3B', 'both', true],
  ['APERAK', 'APERAK', 'edifact', 'E2SE6A', 'both', true],
  ['APERAK', 'APERAK', 'edifact', 'E5SE5A', 'both', false],
  ['CONTRL', 'CONTRL', 'edifact', 'D96A', 'both', true],
  ['CONTRL', 'CONTRL', 'edifact', 'E5SE5A', 'both', false],
  ['CONTRL', 'CONTRL', 'edifact', 'E5SE5A', 'inbound', false],
  ['NBS_XML', 'NBS_XML', 'xml', 'NBS_XML_ACTIVE', 'both', true],
  ['PRODAT', 'Z03', 'edifact', '16B', 'both', false],
  ['PRODAT', 'Z03', 'edifact', '26A', 'both', true],
  ['PRODAT', 'Z03', 'edifact', 'E5SE5A', 'outbound', false],
  ['PRODAT', 'Z03', 'edifact', 'PENDING', 'both', false],
  ['PRODAT', 'Z04', 'edifact', '16B', 'both', false],
  ['PRODAT', 'Z04', 'edifact', '26A', 'both', true],
  ['PRODAT', 'Z05', 'edifact', '16B', 'both', false],
  ['PRODAT', 'Z05', 'edifact', '26A', 'both', true],
  ['PRODAT', 'Z05', 'edifact', 'E5SE5A', 'outbound', false],
  ['PRODAT', 'Z05', 'edifact', 'PENDING', 'both', false],
  ['PRODAT', 'Z06', 'edifact', '16B', 'both', false],
  ['PRODAT', 'Z06', 'edifact', '26A', 'both', true],
  ['PRODAT', 'Z09', 'edifact', '16B', 'both', false],
  ['PRODAT', 'Z09', 'edifact', '26A', 'both', true],
  ['PRODAT', 'Z09', 'edifact', 'E5SE5A', 'outbound', false],
  ['PRODAT', 'Z10', 'edifact', '16B', 'both', false],
  ['PRODAT', 'Z10', 'edifact', '26A', 'both', true],
  ['UTILTS', 'E30', 'edifact', 'E5SE5A', 'inbound', true],
  ['UTILTS', 'E30', 'edifact', 'E5SE6B', 'inbound', false],
  ['UTILTS', 'E66', 'edifact', 'E5SE5A', 'inbound', true],
  ['UTILTS', 'E66', 'edifact', 'E5SE6B', 'both', false],
  ['UTILTS', 'E73', 'edifact', 'E5SE5A', 'outbound', true],
  ['UTILTS', 'E73', 'edifact', 'E5SE6B', 'both', false],
  ['UTILTS', 'S02', 'edifact', 'E5SE5A', 'inbound', true],
  ['UTILTS', 'S02', 'edifact', 'E5SE6B', 'both', false],
  ['UTILTS_ERR', 'UTILTS_ERR', 'edifact', 'E5SE5A', 'both', true],
] as const
const rules = rows.map(([message_family, message_code, message_standard, version_code, direction, is_active], i) => ({
  id: '24200000-0000-4000-8000-' + String(i + 100).padStart(12, '0'),
  message_family, message_code, message_standard, version_code, direction, is_active,
  valid_from: '2026-01-01', valid_to: null, requires_contrl: false, requires_aperak: false,
  supports_negative_response: false, notes: null,
}))
const tables = { companies: [company], ediel_message_rules: rules }
const { client, calls } = createFakeSupabase({ tables })
const rpc = vi.fn((name: string, input: { p_message_family?: string, p_message_code?: string }) => {
  const match = rules.find(r => r.message_family === input?.p_message_family && r.message_code === input.p_message_code && r.is_active)
  if (name === 'ediel_resolve_message_rule') return { data: match ?? null, error: null }
  if (name === 'ediel_resolve_inbound_message_rules') return { data: match ? [match] : [], error: null }
  const reads: Record<string, unknown> = {
    gridex_customer_portfolio_summary: [],
    gridex_customer_application_runtime_contract_v1: { ready: false, checks: {} },
    ediel_read_self_billing_v1: { settings: null, agreement: null, series: null },
    ediel_read_compensation_settings_v1: null,
    ediel_read_production_settings_v1: {
      today: '2026-12-29', open: false, decisions: [], terms: {}, offerGaps: [],
      supplyStartGaps: [{ code: 'receipt_terms_missing' }], shutdown: { counts: {}, missingFlows: [] },
    },
    ediel_production_supply_start_gaps_v1: [{ code: 'receipt_terms_missing' }],
    gridex_admin_operations_contacts_v1: { contacts: [], differentInTest: false },
    gridex_ediel_rule_edition_status_v1: {
      currentDataHash: EDIEL_RULE_EDITION_PUBLISHED.dataHash, currentOrdinal: 1, codeOrdinal: 1,
    },
    gridex_ediel_platform_recipient_trust_overview_v1: { proposals: [], editions: [], crlAlarms: [] },
    gridex_ediel_certificate_trust_admin_overview_v1: { proposals: [], plaintextAlarms: [], crlAlarms: [] },
    ediel_new_business_overview_v1: {
      mayApprove: true, companies: [],
      settings: { enforcementEnabled: true, systems: { PRODAT: {}, UTILTS: {} } },
    },
    ediel_test_companies_v1: { mayMark: false, marks: [], candidates: [] },
    ediel_production_attestation_view_v1: { companyId, mayAttest: false, items: [], platform: [], attestations: [] },
    ediel_production_activation_options_v1: {
      companyId, capabilities: [], heldMessages: 0, heldDigest: null, ownChanges: [], mayActivate: true,
    },
    ediel_attested_actor_tests_v1: [], ediel_list_company_brp_v1: [],
    gridex_admin_agent_activation_actor_v1: false, gridex_agent_publication_v1: null,
    gridex_platform_agent_v1: { ediel_id: '41234', actor_id: admin.userId },
    gridex_network_contact_v1: null,
    gridex_admin_supplier_areas_v1: { ready: false, expected: ['TES'], areas: [] },
    ediel_reply_route_overview_v1: { open: 0, missing: 1, closed: 0, unclear: [], blockers: {}, problems: [] },
    ediel_test_system_reply_routes_v1: 0,
    canonical_ediel_production_evidence_readiness: {
      items: ['TGT', 'RESTORE_REPLAY', 'AGT', 'SHADOW_PRODUCTION', 'LIVE_TENANT_INTEGRITY']
        .map(type => ({ type, status: 'missing', faults: [] })),
    },
    canonical_capture_ediel_configuration_snapshot: { id: companyId, configuration_hash: 'a'.repeat(64) },
    gridex_company_go_live_readiness: null,
  }
  if (!Object.hasOwn(reads, name)) throw Error('Oväntad databasfunktion ' + name)
  const result = { data: reads[name], error: null }
  return { ...result, single: () => result, maybeSingle: () => result }
})
const db = {
  auth: { getUser: async () => ({ data: { user: { id: admin.userId, email: admin.email } }, error: null }) },
  from: (table: string) => {
    const query = client.from(table)
    return Object.assign(query, {
      single: () => query.maybeSingle(),
      range: (start: number, end: number) => query.limit(end + 1 - start),
      neq: () => query, not: () => query,
      gte: () => query, lte: () => query,
    })
  },
  rpc,
}
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: async () => admin,
  requireAdminPageAccess: async () => admin,
  requireAdminPageKeyAccess: async () => admin,
  isPlatformAdminContext: () => true,
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminSelectedCompanyReadScope: async () => ({ companyId, companyName: company.name, isPlatformAdmin: true }),
}))
// Sidan för e-post gör annars riktiga DNS- och TCP-uppslag.
vi.mock('@/lib/ediel/mailReadiness', async original => {
  const lane = {
    sender: 'admin@example.invalid', statuses: [], requiredRecords: [], lastCheckedAt: '2026-12-29T10:00:00Z',
  }
  return {
    ...await original<object>(),
    getMailReadiness: async () => ({
      ediel: { ...lane, lane: 'ediel', provider: 'strato' },
      events: { ...lane, lane: 'events', provider: 'resend' },
    }),
  }
})
vi.mock('@/lib/tenant/scope', async original => ({
  ...await original<object>(),
  getOperationalCompanyScope: async () => ({ companyId, companyName: company.name }),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => db }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: db }))
vi.mock('@/lib/ediel/operations/alarmMail', () => ({ readAlarmMailStatus: async () => null }))
vi.mock('@/lib/ediel/operations/wrongRecipientErasure', () => ({ readWrongRecipientErasureSetting: async () => null }))

const outside = vi.fn(() => { throw Error('Externa anrop är inte tillåtna') })
beforeEach(() => {
  calls.length = 0
  rpc.mockClear()
  vi.stubGlobal('fetch', outside)
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T10:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  expect(outside).not.toHaveBeenCalled()
  expect(rpc.mock.results.filter(result => result.type === 'throw')).toEqual([])
  expect(calls.filter(call => call.operation !== 'select')).toEqual([])
})

async function render(page: Promise<ReactNode>) {
  const errors: unknown[] = []
  const stream = await renderToReadableStream(await page, { onError: error => { errors.push(error) } })
  await stream.allReady
  const html = await new Response(stream).text()
  expect(errors).toEqual([])
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
}

it('öppnar Ediel-inställningar med 36 regler och håller tre APERAK-versioner isär', async () => {
  const page = (await import('@/app/admin/ediel/settings/page')).default
  const text = await render(page({ searchParams: Promise.resolve({}) }))
  expect(rules).toHaveLength(36)
  expect(text).toContain('Ediel-inställningar')
  expect(text).toMatch(/APERAK för PRODAT edifact aktiva regler 1 Outbound selected E2SE6A/)
  expect(text).toMatch(/APERAK för UTILTS edifact aktiva regler 0 Outbound selected E5SE5A/)
  expect(text).toContain('E2SE3B · Källfamiljen för APERAK kan inte fastställas.')
  expect(text).not.toContain('ediel_aperak_source_family_required')
  expect(text).not.toContain('Det gick inte att läsa versionen för den här regeln.')
}, 30000)

const params = Promise.resolve({ companyId })
const searchParams = Promise.resolve({ companyId, company: companyId, environment: 'production' })
const pages: [string, () => Promise<ReactNode>][] = [
  ['Globala Ediel-regler', async () => (await import('@/app/admin/platform/ediel/rules/page')).default()],
  ['Ediel-versioner', async () => (await import('@/app/admin/platform/ediel/versions/page')).default()],
  ['Ediel runtimekontroll', async () => (await import('@/app/admin/platform/ediel/runtime/page')).default()],
  ['Ediel Readiness', async () => (await import('@/app/admin/ediel/readiness/page')).default({ searchParams })],
  ['Route-readiness', async () => (await import('@/app/admin/ediel/route-readiness/page')).default({ searchParams })],
  ['Aktörsgodkännande (AGT)', async () => (await import('@/app/admin/ediel/agt/page')).default({ searchParams })],
  ['L1 · PRODAT L1 · Z03', async () => (await import('@/app/admin/ediel/agt/[testCaseCode]/page')).default({
    params: Promise.resolve({ testCaseCode: 'L1' }), searchParams,
  })],
  ['Ediel certifiering', async () => (await import('@/app/admin/ediel/certification/page')).default()],
  ['Ediels testcenter', async () => (await import('@/app/admin/ediel/test-center/page')).default({})],
  ['Ediel certifikat', async () => (await import('@/app/admin/ediel/certificates/page')).default({})],
  ['Förtroendeutgåvor och CRL-larm', async () => (await import('@/app/admin/ediel/certificate-trust/page')).default()],
  ['Nätägarnas gemensamma mottagarcertifikat', async () => (await import('@/app/admin/ediel/certificate-trust/platform/page')).default({ searchParams: Promise.resolve({}) })],
  ['Ediel mail readiness', async () => (await import('@/app/admin/ediel/mail-readiness/page')).default()],
  ['Ediel mailboxes', async () => (await import('@/app/admin/ediel/mailboxes/page')).default()],
  ['Ediel Systemtest', async () => (await import('@/app/admin/ediel/system-tests/page')).default({ searchParams })],
  ['Ediel-aktörsregister', async () => (await import('@/app/admin/ediel/actors/page')).default({})],
  ['Ediel routes', async () => (await import('@/app/admin/ediel/routes/page')).default({})],
  ['Anslut elhandlare', async () => (await import('@/app/admin/ediel/ny-elhandlare/page')).default({ searchParams })],
  ['Anslutningsstatus för Ediel', async () => (await import('@/app/admin/ediel/anslutningsstatus/page')).default({ searchParams: Promise.resolve({}) })],
  ['Ediel-ombud och avtal', async () => (await import('@/app/admin/ediel/ombud/page')).default({ searchParams })],
  ['Kontaktprofil · Provbolag', async () => (await import('@/app/admin/ediel/kontaktprofil/page')).default({ searchParams })],
  ['BRP i undertecknat avtal', async () => (await import('@/app/admin/ediel/signed-brp-declarations/page')).default({ searchParams })],
  ['Aktörstester', async () => (await import('@/app/admin/platform/actor-testing/page')).default()],
  ['Bolag på plattformen', async () => (await import('@/app/admin/companies/page')).default({})],
  ['Fakturaintegrationer', async () => (await import('@/app/admin/billing/integrations/page')).default({ searchParams: Promise.resolve({}) })],
  ['Bolagsöversikt · Provbolag', async () => (await import('@/app/admin/companies/[id]/page')).default({ params: Promise.resolve({ id: companyId }) })],
  ['Tester &amp; certifiering · Provbolag', async () => (await import('@/app/admin/platform/companies/[companyId]/testing/page')).default({ params })],
  ['Aktörstester · Provbolag', async () => (await import('@/app/admin/platform/actor-testing/[companyId]/page')).default({ params })],
  ['Bevispaket · Provbolag', async () => (await import('@/app/admin/platform/actor-testing/[companyId]/evidence/page')).default({ params })],
  ['Starta bolag i drift', async () => (await import('@/app/admin/platform/go-live/page')).default()],
  ['Produktionssättning · Provbolag', async () => (await import('@/app/admin/platform/go-live/[companyId]/page')).default({ params })],
  ['Ediel production routes · Provbolag', async () => (await import('@/app/admin/platform/go-live/[companyId]/route-wizard/page')).default({ params })],
]

it.each(pages)('öppnar %s', async (heading, load) => {
  const text = await render(load())
  expect(text).toContain(heading)
  expect(text).not.toContain('Uppgifterna kunde inte läsas')
  if (heading === 'Anslut elhandlare') expect(text).toContain('Godkännande för drift')
  if (heading === 'Produktionssättning · Provbolag') {
    expect(text).toContain('Godkänn med bevis från Edielportalen')
    expect(text).toContain('Bolaget har ingen roll som elhandlare eller energitjänsteföretag i produktion.')
    expect(text).not.toContain('kunde inte laddas')
  }
}, 30000)
