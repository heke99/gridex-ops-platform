// Verkliga servervyer med syntetisk inloggning och ett lokalt register.
// Samtliga familjer, även historiska APERAK-rader, når den riktiga versionsmotorn.
import { renderToReadableStream } from 'react-dom/server'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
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
const messages: Record<string, unknown>[] = []
const tables = { companies: [company], ediel_message_rules: rules, ediel_messages: messages }
const errorsByTable: Record<string, { message:string }> = {}
const { client, calls } = createFakeSupabase({ tables, errorsByTable })
const rpc = vi.fn((name: string, input: Record<string, unknown>) => {
  if (name === 'gridex_outbound_pause_view_v1') return { data: { stopped: false, revision: 0, history: [] }, error: null }
  if (name === 'gridex_platform_mail_freeze_v1') {
    expect(input).toStrictEqual({})
    return { data: { globallyFrozen: true, frozenChannels: [], updatedAt: '2027-01-01T10:00:00Z' }, status: 200, error: null }
  }
  if (name === 'gridex_first_z03_status_v1') {
    expect(input).toStrictEqual({ p_company_id: companyId })
    return { data: { companyId, choice: null, allowed: false, pending: false, bindingId: null }, status: 200, error: null }
  }
  if (name === 'gridex_company_brp_status_v1') {
    expect(input).toStrictEqual({ p_company_id: companyId, p_environment: 'production' })
    return { data: { companyId, environment: 'production', status: 'missing', brpEdielId: null, brpName: null, validFrom: null }, status: 200, error: null }
  }
  if (name === 'gridex_answer_alarm_recipient_view_v1') {
    expect(input).toStrictEqual({ p_company: companyId })
    return { data: { companyId, currentUserId: null, chosenUnavailable: false, owners: [], notSent: 0, candidates: [] }, status: 200, error: null }
  }
  if (name === 'gridex_first_mail_overview_v1' || name === 'gridex_first_send_owner_view_v1') {
    expect(input).toStrictEqual({ p_company: companyId })
    return { data: name === 'gridex_first_mail_overview_v1' ? { ownerUserId: null, decisions: [] }
      : { companyId, currentMembershipId: null, currentName: null, startsOver: false, candidates: [] }, status: 200, error: null }
  }
  if (name === 'gridex_portfolio_actor_is_superadmin') {
    expect(input).toStrictEqual({ p_actor_user_id: admin.userId })
    return { data: false, status: 200, error: null }
  }
  if (name === 'ediel_read_business_ack_status_v1') {
    const source = messages.find(row => row.id === input.p_source_message_id)
    if (!source) throw Error('Okänt provmeddelande')
    return { data: {
      version: 1, companyId, sourceMessageId: source.id, sourceDirection: source.direction,
      environment: source.environment, ackFamily: null, heldOriginalIds: [],
      messages: messages.filter(row => row.message_family === 'APERAK' && row.related_message_id === source.id),
    }, error: null }
  }
  const match = rules.find(r => r.message_family === input?.p_message_family && r.message_code === input.p_message_code && r.is_active)
  if (name === 'ediel_resolve_message_rule') return { data: match ?? null, error: null }
  if (name === 'ediel_resolve_inbound_message_rules') return { data: match ? [match] : [], error: null }
  const reads: Record<string, unknown> = {
    gridex_read_utilts_issuer_identity_authority_v1: { mailChecks: {} },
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
    ediel_list_ca_root_decisions_v1: [],
    ediel_grid_owner_send_review_v1: null,
    ediel_recipient_check_overview_v1: { total: 0, done: 0, waiting: 0, issuer: false, reviewer: false, running: false, lastAt: null, attention: [] },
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
    gridex_platform_company_counts_v1: {},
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
// Prova hela utfärdarpanelen utan att kontakta katalogen eller läsa någon P12.
vi.mock('@/lib/ediel/security/issuerCandidates', () => ({
  readEdielIssuerCandidates: async () => [
    { version: 'v2', ok: false, code: 'ediel_issuer_candidate_unavailable' },
    { version: 'v3', ok: false, code: 'ediel_issuer_candidate_unavailable' },
  ] satisfies import('@/lib/ediel/security/issuerCandidates').EdielIssuerRead[],
}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: async () => admin,
  requireAdminPageAccess: async () => admin,
  requireAdminPageKeyAccess: async () => admin,
  isPlatformAdminContext: () => true,
}))
vi.mock('@/lib/tenant/adminScope', async original => ({
  ...await original<object>(),
  resolveAdminSelectedCompanyReadScope: async () => ({ companyId, companyName: company.name, isPlatformAdmin: true }),
}))
// Isolera versionsspärren. Transporten tillåter alltid sändning i dessa sidprov.
vi.mock('@/lib/ediel/sendContextConsistency', async original => ({
  ...await original<object>(),
  validateEdielSendContext: async () => ({
    ok: true, blockingIssues: [], warnings: [], resolvedEncryptionMode: 'smime',
    resolvedSmtpMimeMode: 'ediel-smime-enveloped', sendButtonLabel: 'Skicka provmeddelande',
  }),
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
// Ladda sidans beroenden före första APERAK-fallet. Alla fall har samma
// tidsgräns för själva läsningen och renderingen, även vid kall start.
beforeAll(async () => {
  vi.stubGlobal('fetch', outside)
  try {
    await import('@/app/admin/ediel/messages/[id]/page')
    expect(outside).not.toHaveBeenCalled()
    expect(calls).toEqual([])
    expect(rpc).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
}, 120_000)

beforeEach(() => {
  messages.length = 0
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

async function renderHtml(page: Promise<ReactNode>) {
  const errors: unknown[] = []
  const stream = await renderToReadableStream(await page, { onError: error => { errors.push(error) } })
  await stream.allReady
  const html = await new Response(stream).text()
  expect(errors).toEqual([])
  return html
}

function textContent(html: string) {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

async function render(page: Promise<ReactNode>) {
  return textContent(await renderHtml(page))
}

it('öppnar Ediel-inställningar med 36 regler och håller tre APERAK-versioner isär', async () => {
  const page = (await import('@/app/admin/ediel/settings/page')).default
  const text = await render(page({ searchParams: Promise.resolve({}) }))
  expect(rules).toHaveLength(36)
  expect(text).toContain('Ediel-inställningar')
  expect(text).toMatch(/APERAK för PRODAT edifact aktiva regler 1 Vald för utskick E2SE6A/)
  expect(text).toMatch(/APERAK för UTILTS edifact aktiva regler 0 Vald för utskick E5SE5A/)
  expect(text).toContain('E2SE3B · Källfamiljen för APERAK kan inte fastställas.')
  expect(text).not.toContain('ediel_aperak_source_family_required')
  expect(text).not.toContain('Det gick inte att läsa versionen för den här regeln.')
}, 30000)

it('öppnar Kontroll av Ediel och visar varje APERAK-version eller dess radfel', async () => {
  const page = (await import('@/app/admin/platform/ediel/runtime/page')).default
  const html = await renderHtml(page())
  expect(textContent(html)).toContain('Kontroll av Ediel')
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map(row => textContent(row[1]))
  function singleRow(label: string) {
    const matches = rows.filter(row => row.includes(label))
    expect(matches, label).toHaveLength(1)
    return matches[0]
  }
  const prodat = singleRow('APERAK för PRODAT')
  const utilts = singleRow('APERAK för UTILTS')
  expect(prodat).toContain('E2SE6A')
  expect(prodat).not.toContain('E5SE5A')
  expect(utilts).toContain('E5SE5A')
  expect(utilts).not.toContain('E2SE6A')
  const historical = singleRow('E2SE3B')
  expect(historical).toContain('Källfamiljen för APERAK kan inte fastställas.')
  expect(historical).not.toMatch(/E2SE6A|E5SE5A/)
}, 30000)

const messageId = '24200000-0000-4000-8000-000000000003'
const originalId = '24200000-0000-4000-8000-000000000004'
type Direction = 'inbound' | 'outbound'
function message(family: string, direction: Direction, date = '2026-12-10') {
  const sent = date + 'T09:00:00Z'
  return {
    id: messageId, company_id: companyId, environment: 'production', direction,
    status: direction === 'outbound' ? 'draft' : 'received',
    message_family: family, message_standard: 'edifact',
    message_code: family === 'PRODAT' ? 'Z03' : family === 'UTILTS' ? 'E30' : family,
    message_version: null, related_message_id: null,
    created_at: '2026-12-29T09:00:00Z', message_created_at: sent, message_received_at: sent,
    parsed_payload: {}, validation_report: {},
  }
}

async function openMessage(...records: Record<string, unknown>[]) {
  messages.push(...records)
  const page = (await import('@/app/admin/ediel/messages/[id]/page')).default
  const html = await renderHtml(page({ params: Promise.resolve({ id: messageId }) }))
  const text = textContent(html)
  expect(text).toContain('Versionskontroll')
  expect(text).not.toMatch(/ediel_aperak_source_family_required|ediel_guide_resolution_missing|utilts_profile_not_effective/)
  const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .filter(button => button[1].includes('aria-busy'))
    .map(button => ({ label: textContent(button[2]), disabled: /\bdisabled=/.test(button[1]) }))
  return { text, buttons }
}

function expectUnknown(result: Awaited<ReturnType<typeof openMessage>>, hasSendButton: boolean) {
  expect(result.text).toContain('Versionskontroll Versionen kan inte fastställas')
  expect(result.text).not.toContain('Vald version')
  expect(result.text).not.toContain('Konfigurerat transportläge')
  expect(result.buttons).toEqual(hasSendButton ? [{ label: 'Skick blockerat', disabled: true }] : [])
}

for (const direction of ['inbound', 'outbound'] as const) {
  const opposite = direction === 'inbound' ? 'outbound' : 'inbound'
  const outbound = direction === 'outbound'
  const ack = { ...message('APERAK', direction), related_message_id: originalId }
  const original = { ...message('PRODAT', opposite), id: originalId }
  const ready = outbound ? [{ label: 'Skicka provmeddelande', disabled: false }] : []

  it.each([
    ['PRODAT', 'E2SE6A'], ['UTILTS', 'E5SE5A'], ['UTILTS_ERR', 'E5SE5A'],
  ])(direction + ' APERAK följer originalet %s', async (family, version) => {
    const result = await openMessage(ack, { ...message(family, opposite), id: originalId })
    expect(result.text).toContain('Versionskontroll Vald version ' + version)
    expect(result.text).toContain('Öppna relaterat meddelande')
    expect(result.buttons).toEqual(ready)
  }, 30000)

  it.each([
    { reason: 'saknad länk', link: null, row: original },
    { reason: 'annat id', link: originalId, row: { ...original, id: admin.userId } },
    { reason: 'annat bolag', link: originalId, row: { ...original, company_id: admin.userId } },
    { reason: 'annan miljö', link: originalId, row: { ...original, environment: 'test' } },
    { reason: 'samma riktning', link: originalId, row: { ...original, direction } },
    { reason: 'annan familj', link: originalId, row: { ...original, message_family: 'CONTRL' } },
    { reason: 'annan standard', link: originalId, row: { ...original, message_standard: 'email' } },
  ])(direction + ' APERAK utan användbart original ($reason)', async ({ link, row }) => {
    const result = await openMessage({
      ...ack, related_message_id: link, message_version: 'E2SE6A',
      parsed_payload: { canonicalSourceMessageFamily: 'PRODAT' },
    }, row)
    expectUnknown(result, outbound)
  }, 30000)

  it.each([
    ['PRODAT', '26A'], ['UTILTS', 'E5SE5A'],
  ])(direction + ' %s behöver inget länkat original', async (family, version) => {
    const result = await openMessage(message(family, direction))
    expect(result.text).toContain('Versionskontroll Vald version ' + version)
    expect(result.buttons).toEqual(ready)
  }, 30000)

  it.each([
    ['PRODAT', '2026-03-15'], ['UTILTS', '2025-05-15'],
  ])(direction + ' äldre %s från %s går att öppna utan gissad version', async (family, date) => {
    const result = await openMessage({ ...message(family, direction, date), message_version: '16B' })
    expectUnknown(result, outbound)
  }, 30000)
}

it('håller även sändning av relaterad kvittens spärrad vid oklar version', async () => {
  const result = await openMessage(message('PRODAT', 'inbound', '2026-03-15'),
    { ...message('APERAK', 'outbound'), id: originalId, related_message_id: messageId })
  expectUnknown(result, true)
}, 30000)

const params = Promise.resolve({ companyId })
const searchParams = Promise.resolve({ companyId, company: companyId, environment: 'production' })
const pages: [string, () => Promise<ReactNode>][] = [
  ['Globala Ediel-regler', async () => (await import('@/app/admin/platform/ediel/rules/page')).default()],
  ['Ediel-versioner', async () => (await import('@/app/admin/platform/ediel/versions/page')).default()],
  ['Förberedelser för Ediel', async () => (await import('@/app/admin/ediel/readiness/page')).default({ searchParams })],
  ['Kontroll av meddelandevägar', async () => (await import('@/app/admin/ediel/route-readiness/page')).default({ searchParams })],
  ['Aktörsgodkännande (AGT)', async () => (await import('@/app/admin/ediel/agt/page')).default({ searchParams })],
  ['L1 · PRODAT L1 · Z03', async () => (await import('@/app/admin/ediel/agt/[testCaseCode]/page')).default({
    params: Promise.resolve({ testCaseCode: 'L1' }), searchParams,
  })],
  ['Ediel certifiering', async () => (await import('@/app/admin/ediel/certification/page')).default()],
  ['Ediels testcenter', async () => (await import('@/app/admin/ediel/test-center/page')).default({})],
  ['Ediel certifikat', async () => (await import('@/app/admin/ediel/certificates/page')).default({})],
  ['Förtroendeutgåvor och CRL-larm', async () => (await import('@/app/admin/ediel/certificate-trust/page')).default()],
  ['Nätägarnas gemensamma mottagarcertifikat', async () => (await import('@/app/admin/ediel/certificate-trust/platform/page')).default({ searchParams: Promise.resolve({}) })],
  ['Kontrollera mejl för Ediel', async () => (await import('@/app/admin/ediel/mail-readiness/page')).default()],
  ['Brevlådor för Ediel', async () => (await import('@/app/admin/ediel/mailboxes/page')).default()],
  ['Ediel Systemtest', async () => (await import('@/app/admin/ediel/system-tests/page')).default({ searchParams })],
  ['Ediel-aktörsregister', async () => (await import('@/app/admin/ediel/actors/page')).default({})],
  ['Meddelandevägar', async () => (await import('@/app/admin/ediel/routes/page')).default({})],
  ['Anslut elhandlare', async () => (await import('@/app/admin/ediel/ny-elhandlare/page')).default({ searchParams })],
  ['Anslutningsstatus för Ediel', async () => (await import('@/app/admin/ediel/anslutningsstatus/page')).default({ searchParams: Promise.resolve({}) })],
  ['Ediel-ombud och avtal', async () => (await import('@/app/admin/ediel/ombud/page')).default({ searchParams })],
  ['Kontaktprofil · Provbolag', async () => (await import('@/app/admin/ediel/kontaktprofil/page')).default({ searchParams })],
  ['Balansansvarig', async () => (await import('@/app/admin/ediel/signed-brp-declarations/page')).default({ searchParams })],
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
  if (heading === 'Aktörsgodkännande (AGT)') expect(text).toContain('Aktörstest för energitjänsteföretag')
  if (heading === 'Bolagsöversikt · Provbolag') {
    expect(rpc).toHaveBeenCalledWith('gridex_portfolio_actor_is_superadmin', { p_actor_user_id: admin.userId })
    expect(text).not.toMatch(/Inställningen för månadsfakturering kunde inte läsas|Slå på månadsfakturering|Stäng av månadsfakturering/)
  }
  if (heading === 'Anslut elhandlare') expect(text).toContain('Godkännande för drift')
  if (heading === 'Nätägarnas gemensamma mottagarcertifikat') {
    const read = 'ediel_list_ca_root_decisions_v1'
    expect(rpc.mock.calls.filter(([name]) => name === read)).toStrictEqual([
      [read, { p_actor_user_id: admin.userId, p_environment: 'production' }],
    ])
    expect(text).toContain('Utfärdare för Ediel')
    expect(text).not.toContain('Det gick inte att läsa vilka utfärdare som är godkända')
    for (const issuer of ['Steria AB · EDIEL CA v2', 'Expisoft AB · EDIEL CA v3']) {
      expect(text).toContain(issuer + ' · Roten eller spärrlistan kunde inte kontrolleras. Inget nytt beslut kan fattas.')
    }
  }
  if (heading === 'Produktionssättning · Provbolag') {
    expect(text).toContain('Kör driftkontroll')
    expect(rpc.mock.calls.some(([name]) => name === 'canonical_capture_ediel_configuration_snapshot')).toBe(false)
    expect(rpc).toHaveBeenCalledWith('gridex_first_z03_status_v1', { p_company_id: companyId })
    expect(text).toContain('Den första anmälan kan inte godkännas här.')
    expect(text).not.toContain('Jag godkänner den första anmälan')
    expect(rpc).toHaveBeenCalledWith('gridex_answer_alarm_recipient_view_v1', { p_company: companyId })
    expect(rpc).toHaveBeenCalledWith('gridex_first_mail_overview_v1', { p_company: companyId })
    expect(rpc).toHaveBeenCalledWith('gridex_first_send_owner_view_v1', { p_company: companyId })
    expect(text).toContain('Ingen är utsedd.')
    expect(text).toContain('Balansansvarig saknas. Välj vem som är balansansvarig för bolaget.')
    expect(text).toContain('Slå på mejl till nätägaren')
    expect(text).not.toContain('Det gick inte att läsa')
    expect(text).toContain('Godkänn med bevis från Edielportalen')
    expect(text).toContain('Bolaget har ingen roll som elhandlare eller energitjänsteföretag i produktion.')
    expect(text).not.toContain('kunde inte laddas')
  }
}, 30000)

it.each([
  { isPlatformAdmin: true, roles: ['super_admin'], visible: true },
  { isPlatformAdmin: true, roles: ['platform_admin'], visible: false },
  { isPlatformAdmin: false, roles: ['super_admin'], visible: false },
])('visar koder i startkontrollen enbart för superadmin ($isPlatformAdmin, $roles)', async ({ isPlatformAdmin, roles, visible }) => {
  const page = (await import('@/app/admin/platform/go-live/[companyId]/page')).default
  const previous = { isPlatformAdmin: admin.isPlatformAdmin, roles: admin.roles }
  try {
    Object.assign(admin, { isPlatformAdmin, roles })
    const html = await renderHtml(page({ params }))
    expect(html).toContain('Prova meddelandevägen')
    expect(html.includes('Registrera godkänt prov för anläggningslistan')).toBe(visible)
    expect(html.includes('supplier_switch_or_facility_data')).toBe(visible)
    expect(html.includes('selected_metering_point_grid_owner')).toBe(visible)
    const details = html.match(/<details(?![^>]*\bopen\b)[^>]*><summary[^>]*>Visa tekniska detaljer<\/summary>[^]*?<\/details>/g) ?? []
    expect(details.some(row => row.includes('supplier_switch_or_facility_data') && row.includes('PRODAT'))).toBe(visible)
  } finally {
    Object.assign(admin, previous)
  }
})

if (process.env.GRIDEX_MOBILE_CHECK === '1') it('375 px och tangentbord', async () => {
  const { mobileCheck } = await import('./helpers/mobileCheck')
  await mobileCheck(await renderHtml((await import('@/app/admin/platform/go-live/page')).default()))
}, 60_000)

it('varnar vid ofullständig aktörslista och XML-historik utan att lämna ut databasfelet', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    errorsByTable.platform_actor_import_runs = {message:'private@example.invalid'}
    const text = await render((await import('@/app/admin/ediel/actors/page')).default({}))
    for (const code of ['GX-AKTOR-LISTA', 'GX-AKTOR-XML']) {
      expect(text).toContain(code)
      expect(logged).toHaveBeenCalledWith('gridex_admin_problem', { code, action:'read' })
    }
    expect(text).toContain('Ladda om sidan en gång')
    expect(text).toContain('Nätägare som kräver åtgärd')
    expect(text).not.toContain('private@example.invalid')
    expect(JSON.stringify(logged.mock.calls)).not.toContain('private@example.invalid')
  } finally {
    delete errorsByTable.platform_actor_import_runs
    logged.mockRestore()
  }
})
