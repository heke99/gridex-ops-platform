// r4456: 19.4d
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import Trace from '@/app/admin/platform/contract-trace/page'
import Imports from '@/app/admin/customers/imports/page'
import Cases from '@/components/admin/ediel/EdielInboundCasesPanel'
import { ProductionReadinessPanel } from '@/components/admin/ediel/ProductionReadinessViews'

const state = vi.hoisted(() => ({ platform: true }))
const problem = 'unexpected_failure synthetic detail'
const batch = { id: 'batch', company_id: 'a', created_at: '2026-02-01', status: 'failed' }
const row = Object.freeze({ id: 'row', import_batch_id: 'batch', created_at: '2026-02-01', row_number: 1,
  status: 'failed', customer_id: 'customer', issues: { missingFields: ['customer_number'] }, error_message: problem })
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageAccess: async () => ({ companyId: 'a', permissions: ['customers.read'], roles: [], isPlatformAdmin: state.platform }),
  isPlatformAdminContext: () => state.platform,
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: 'a' }) }))
vi.mock('@/lib/tenant/scope', () => ({ listPlatformCompanies: async () => [{ id: 'a', name: 'Testel' }] }))
vi.mock('@/lib/contracts/flowTrace', () => ({ traceContractFlow: async () => [
  { key: 'one', label: 'Kund', error: problem, rows: [] },
  { key: 'two', label: 'Avtal', error: null, rows: [{ id: 'step', status: 'pending_review', blocker_code: 'missing_authorization' }] },
] }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  rpc: async () => ({ data: [batch] }),
  from(table: string) {
    const query = {
      select: () => query, eq: () => query, in: () => query, order: () => query,
      limit: async () => ({ data: table === 'customer_import_batches' ? [batch] : [row, {...row, id: 'rejected', row_number: 2, status:'rejected', error_message:'Dubblett enligt kundens brev'}], error: null }),
    }
    return query
  },
}) }))
vi.mock('@/app/admin/customers/actions', () => ({
  createCustomerFromImportRowAction: vi.fn(), linkCustomerImportRowToExistingCustomerAction: vi.fn(),
  rejectCustomerImportRowAction: vi.fn(),
}))
vi.mock('@/app/admin/ediel/actions', () => ({ approveEdielInboundCaseAction: vi.fn(), rejectEdielInboundCaseAction: vi.fn() }))
vi.mock('@/app/admin/platform/actor-testing/actions', () => ({
  approveFirstLiveSendAction: vi.fn(), pauseProductionEdielAction: vi.fn(),
  runProductionDryRunAction: vi.fn(), runProductionReadinessAction: vi.fn(),
}))
vi.mock('@/components/admin/go-live/ProductionApprovalPanel', () => ({ ProductionChoiceFields: () => null }))

function visible(html: string) {
  return html.split(/<details(?![^>]*\bopen\b)[^>]*>[\s\S]*?<\/details>/).join('').split(/<[^>]+>/).join('')
}

it('skiljer på visad åtgärd och teknisk felsökning av avtalskedjan', async () => {
  state.platform = true
  const html = renderToStaticMarkup(await Trace({ searchParams: Promise.resolve({ company_id: 'a', q: 'step' }) }))
  expect(visible(html)).toContain('Kontrollera fullmakten')
  expect(visible(html)).toContain('Väntar på granskning')
  expect(visible(html)).not.toMatch(/unexpected_failure|missing_authorization|pending_review/)
  expect(html).toContain(problem)
  expect(html).toContain('missing_authorization')
  state.platform = false
  expect(renderToStaticMarkup(await Trace({}))).not.toContain(problem)
})

it.each([true, false])('visar bara tekniska importuppgifter för plattformsadministratör %s', async platform => {
  state.platform = platform
  const html = renderToStaticMarkup(await Imports())
  expect(html).toContain('Saknas: Kundnummer')
  expect(html).toContain('Dubblett enligt kundens brev')
  expect(html).toContain('Kontrollera importfilen')
  expect(html.includes(problem)).toBe(platform)
  if (platform) expect(html).toMatch(/<details[^>]*><summary[^>]*>Teknisk information<\/summary>[^]*unexpected_failure/)
  expect(row.error_message).toBe(problem)
})

it('visar nästa steg för ett misslyckat PRODAT-ärende med oförändrat ärende-id', () => {
  const cases = [{ id: 'original', status: 'failed', message_code: 'Z04', message_family: 'PRODAT',
    case_type: 'Z04', failure_reason: problem, proposed_action: {} }] as unknown as ComponentProps<typeof Cases>['cases']
  const html = renderToStaticMarkup(createElement(Cases, { cases }))
  expect(html).toContain('Granska originalmeddelandet')
  expect(html).toContain('name="caseId" value="original"')
  expect(html).not.toMatch(/>failed<|unexpected_failure/)
  expect(cases[0].failure_reason).toBe(problem)
})

it('översätter beredskap utan att ändra behörighet, bekräftelsefras eller sändningsspärr', () => {
  const readiness = { companyId: 'a', score: 0, status: 'blocked',
    summary: { environment: 'test', productionLockLocked: true, actorRole: 'electricity_supplier' },
    latestCheck: {}, latestDryRun: {}, auditEvents: [], nextActions: [],
    blockingIssues: [{ code: 'check', message: problem }], warnings: [],
  } as unknown as ComponentProps<typeof ProductionReadinessPanel>['readiness']
  const html = renderToStaticMarkup(createElement(ProductionReadinessPanel, {
    readiness, returnPath: '/admin', canManageProduction: false, activationOptions: null,
  }))
  expect(html).toContain('Sändningsspärren är aktiv')
  expect(html).toContain('Kontrollera underlaget')
  expect(html).toContain('APPROVE FIRST LIVE SEND')
  expect(html).not.toMatch(/>electricity_supplier<|unexpected_failure/)
  expect(html.match(/<button[^>]*disabled/g)?.length).toBeGreaterThanOrEqual(3)
})

it.each([
  ['PRODAT_OBJECT_APPLICATION_SOURCE_REQUIRED', 'Originalmeddelandet saknas'],
  ['PRODAT_REGISTER_INVESTIGATION_REQUIRED', 'Utred registerkoden'],
  ['PRODAT_DIRECTION_OPPOSITE: Den befintliga anläggningen eller mätpunkten har en annan riktning än meddelandet. Inget har sparats.', 'en annan riktning än meddelandet. Inget har sparats.'],
])('förklarar stopp i ärendet %s', (failure_reason, description) => {
  const cases = [{ id: 'original', status: 'failed', message_code: 'Z04', message_family: 'PRODAT',
    case_type: 'Z04', failure_reason, proposed_action: {} }] as unknown as ComponentProps<typeof Cases>['cases']
  const html = renderToStaticMarkup(createElement(Cases, { cases }))
  expect(visible(html)).toContain(description)
  expect(html).not.toContain('PRODAT_')
  expect(cases[0].failure_reason).toBe(failure_reason)
})

it.each([
  ['ediel_new_business_handler_required: Aktörstestet för bolaget är inte godkänt. En handläggare måste ta ärendet, eftersom det har en frist.', 'Aktörstestet för bolaget är inte godkänt. En handläggare måste ta ärendet, eftersom det har en frist.'],
  ['Ersatt av en senare Z08H', 'Ersatt av en senare Z08H'],
  ['production_send_locked', 'Produktionsutskick är inte godkänt ännu.'],
  ['receiver_certificate_directory_unavailable', 'provas igen automatiskt'],
  ['prodat_receiver_not_ready:missing_or_invalid_certificate,route_not_verified', 'Mottagarens certifikat saknas eller är ogiltigt.'],
  ['prodat_receiver_not_ready:synthetic', 'Mottagaren är inte redo'],
  ['canonical_production_not_live:paused', 'Pausad'],
  ['first_live_send_approval_required', 'Godkänn det första'],
  ['receiver_ediel_id_missing', 'Mottagarens Ediel-id saknas'],
])('visar det faktiska sändningshindret %s', (message, description) => {
  const readiness = { companyId: 'a', score: 0, status: 'blocked',
    summary: { environment: 'test', productionLockLocked: true, actorRole: 'electricity_supplier' },
    latestCheck: {}, latestDryRun: {}, auditEvents: [], nextActions: [message],
    blockingIssues: [{ code: 'check', message }], warnings: [],
  } as unknown as ComponentProps<typeof ProductionReadinessPanel>['readiness']
  const html = renderToStaticMarkup(createElement(ProductionReadinessPanel, {
    readiness, returnPath: '/admin', canManageProduction: false, activationOptions: null,
  }))
  expect(visible(html)).toContain(description)
  if (message.includes('_')) expect(html).not.toContain(message)
})

it('behåller drifthinder och antal i både listan och nästa steg', () => {
  const blockingIssues = [
    { code: 'production_lock_active', message: 'Production send är låst tills activation/resume låser upp.' },
    { code: 'failed_messages', message: '13 failed outbound production messages blockerar go-live.' },
    { code: 'actor_ediel_legacy_mismatch', message: 'Actor settings 12345 är source-of-truth. Äldre bolagsfält visar 12346 och bör rättas.' },
    { code: 'production_lock_active', message: 'Sändningen spärrad tills nätägaren har verifierat adressen.' },
  ]
  const readiness = { companyId: 'a', score: 0, status: 'blocked',
    summary: { environment: 'test', productionLockLocked: true, actorRole: 'electricity_supplier' },
    latestCheck: {}, latestDryRun: {}, auditEvents: [], nextActions: blockingIssues.map(issue => issue.message),
    blockingIssues, warnings: [],
  } as unknown as ComponentProps<typeof ProductionReadinessPanel>['readiness']
  const html = visible(renderToStaticMarkup(createElement(ProductionReadinessPanel, {
    readiness, returnPath: '/admin', canManageProduction: true, activationOptions: null,
  })))
  expect(html).toContain('13 misslyckade utskick')
  expect(html).toContain('12345')
  expect(html).toContain('12346')
  expect(html).toContain('Sändningen spärrad tills nätägaren har verifierat adressen.')
  expect(html).not.toMatch(/Production send|failed outbound|source-of-truth|activation\/resume/)
})
