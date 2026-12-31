import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
// GDPR art. 18: no restriction in this billing test (proven in gdpr-invoice-export-*).
vi.mock('@/lib/gdpr/invoiceExportRestriction', async () => (await import('./helpers/invoiceExportRestrictionStub')).noInvoiceExportRestrictions())

const fixture = vi.hoisted(() => ({
  restart: vi.fn(), operational: vi.fn(), access: vi.fn(), pageAccess: vi.fn(), membershipScope: vi.fn(), lifecycle: vi.fn(),
  companyRead: vi.fn(), prepare: vi.fn(), approve: vi.fn(), path: vi.fn(), unexpectedRead: vi.fn(),
  readIntent: vi.fn(), readFrozen: vi.fn(), createFile: vi.fn(), recover: vi.fn(), revalidate: vi.fn(),
  readSelection: vi.fn(), reviewRows: vi.fn(), rpc: vi.fn(), corrected: [] as Record<string, unknown>[],
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: fixture.revalidate }))
vi.mock('next/navigation', () => ({
  redirect: (target: string) => { throw new Error(target) },
  unstable_rethrow: () => {},
}))
vi.mock('@/lib/admin/guards', () => ({
  requireCompanyOperationalActionAccess: fixture.operational,
  requireAdminActionAccess: fixture.access,
  requireAdminPageKeyAccess: fixture.pageAccess,
  isPlatformAdminContext: (access: { isPlatformAdmin?: boolean }) => access.isPlatformAdmin === true,
}))
vi.mock('@/lib/tenant/scope', () => ({
  getOperationalCompanyScope: fixture.membershipScope,
  requireOperationalCompanyId: async () => (await fixture.membershipScope()).companyId,
  TenantCompanyRequiredError: Error,
}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: fixture.lifecycle }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
    from: () => ({ select: () => ({ eq: fixture.companyRead }) }),
  }),
}))
vi.mock('@/lib/billing/providers/registry', async original => ({
  ...await original<typeof import('@/lib/billing/providers/registry')>(),
  loadTenantInvoiceProviderSelection: fixture.path,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: fixture.unexpectedRead, rpc: fixture.rpc },
}))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: fixture.pageAccess }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: async () => true, canPresentCompanyOperationalAction: async () => true }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/ui/AdminActionsMenu', () => ({ default: () => null }))
vi.mock('@/app/admin/billing/ConsolidatedInvoiceReview', () => ({ default: () => null }))
vi.mock('@/lib/billing/invoiceApprovalSelection', async original => ({
  ...await original<typeof import('@/lib/billing/invoiceApprovalSelection')>(),
  readInvoiceApprovalSelection: fixture.readSelection,
}))
vi.mock('@/lib/billing/invoiceReviewData', () => ({
  invoiceReviewActivePath: (selection: { invoice_export_target_system?: string; billing_provider_environment?: string } | null) =>
    selection ? { provider: selection.invoice_export_target_system, environment: selection.billing_provider_environment } : null,
  listInvoiceReviewRows: fixture.reviewRows,
}))
const defaultRows = [{
  underlayId: 'underlay-a', customerId: 'customer-a', customerName: 'Syntetisk kund',
  status: 'ready_for_review', amountIncVat: 33, totalKwh: 10, statusLabel: 'Klar för granskning',
}]
vi.mock('@/lib/billing/monthlyAutomation', () => ({ runMonthlyBillingAutomationForCompany: fixture.restart }))
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({ prepareInvoiceDraftsForReview: fixture.prepare }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({ approveAndSendReadyInvoicesForMonth: fixture.approve }))
vi.mock('@/lib/billing/consolidatedInvoiceAdmin', () => ({}))
// Listan från databasen prövas i r443-corrected-underlay-exits-sql.test.ts.
vi.mock('@/lib/billing/correctedInvoiceHolds', () => ({ listCorrectedInvoiceHolds: async () => fixture.corrected }))
vi.mock('@/lib/billing/invoiceFileExport', () => ({
  createInvoiceFile: fixture.createFile,
  readFrozenInvoiceFileIntent: fixture.readFrozen,
  listInvoiceFiles: async () => [],
}))
vi.mock('@/lib/billing/invoiceFileIntentToken', () => ({
  readSignedInvoiceFileIntent: fixture.readIntent,
  signInvoiceFileMonthLockNotice: vi.fn(),
}))
vi.mock('@/lib/billing/invoiceFileReplayRecovery', () => ({
  isInvoiceFileRecoveryId: () => false,
  recoverInvoiceFileReceipt: fixture.recover,
}))

import { approveAndSendReadyInvoicesAction, prepareInvoiceDraftsAction, restartMonthlyBillingAction } from '@/app/admin/billing/actions'
import { InvoiceApprovalSelectionChangedError } from '@/lib/billing/invoiceApprovalSelection'
import BillingPage from '@/app/admin/billing/page'
import { submitInvoiceFile } from '@/app/admin/billing/invoice-files/submit'

const exportPermission = 'billing_underlay.export'
const month = '2026-10'
const context = (companyId: string | null, isPlatformAdmin = false, permissions = [exportPermission]) => ({
  companyId, userId: 'actor', roles: [], isPlatformAdmin, permissions,
})
const request = () => {
  const data = new FormData()
  data.set('billing_month', month)
  data.set('export_intent_v2', 'fixture-signed-v2')
  return data
}
const approvalRequest = (companyId = 'company-a', actorUserId = 'actor') => {
  const data = request()
  data.set('expected_company_id', companyId)
  data.set('expected_actor_user_id', actorUserId)
  data.set('expected_provider', 'file_export')
  data.set('expected_environment', 'test')
  data.set('approval_selection_sha256', shownSelection)
  return data
}
const shownSelection = 'f'.repeat(64)
const providerPath = (provider = 'file_export', environment = 'test') => ({
  invoice_export_target_system: provider, billing_provider_environment: environment, invoice_export_enabled: false,
})
const setContext = (selected: ReturnType<typeof context>) => {
  fixture.pageAccess.mockResolvedValue(selected)
  fixture.access.mockImplementation(async (requirement: string[]) => {
    expect(requirement).toEqual([exportPermission])
    if (!selected.isPlatformAdmin && !selected.permissions.includes(exportPermission)) throw new Error('Forbidden')
    return selected
  })
}
const fileIntent = (companyId: string) => ({
  companyId, actorUserId: 'actor', billingMonth: month, intentId: 'intent-a', scope: { selectedRows: ['frozen-a'] },
})

beforeEach(() => {
  vi.resetAllMocks()
  fixture.reviewRows.mockResolvedValue(defaultRows)
  setContext(context('company-a'))
  fixture.membershipScope.mockResolvedValue({ companyId: 'company-b' })
  fixture.companyRead.mockReturnValue({ maybeSingle: async () => ({ data: providerPath(), error: null }) })
  fixture.path.mockResolvedValue(providerPath())
  fixture.unexpectedRead.mockImplementation(() => { throw new Error('Unexpected effect read in test') })
  fixture.approve.mockResolvedValue({ approved: 1, sent: 0, failed: 0, approveOnly: true })
  fixture.readIntent.mockReturnValue(fileIntent('company-a'))
  fixture.readFrozen.mockResolvedValue(null)
  fixture.createFile.mockResolvedValue({ fileId: 'file-a' })
  fixture.readSelection.mockResolvedValue({ entries: [{ invoiceExportItemId: 'item-a', approved: false }], sha256: shownSelection })
})

it.each([
  ['an entitled tenant in A', 'company-a', false],
  ['an entitled tenant in B', 'company-b', false],
  ['the platform-selected company A', 'company-a', true],
])('approves only the shown selection, without a new preparation, in %s', async (_, companyId, platform) => {
  setContext(context(companyId, platform, platform ? [] : [exportPermission]))
  await expect(approveAndSendReadyInvoicesAction(approvalRequest(companyId))).rejects.toThrow('mode=file')
  // OPS-1811-08: preparing again could add rows the case handler never saw.
  expect(fixture.prepare).not.toHaveBeenCalled()
  expect(fixture.approve).toHaveBeenCalledExactlyOnceWith({ companyId, actorUserId: 'actor', billingMonth: month,
    reviewedSelectionSha256: shownSelection, expectedPath: { provider: 'file_export', environment: 'test' } })
  expect(fixture.lifecycle).toHaveBeenCalledWith(companyId)
  expect(fixture.companyRead).toHaveBeenCalledWith('id', companyId)
  expect(fixture.membershipScope).not.toHaveBeenCalled()
})

it('reports file approval lock retries separately without forwarding diagnostics', async () => {
  fixture.approve.mockResolvedValueOnce({
    approved: 1, sent: 0, failed: 1, approvalBusy: 2, approveOnly: true,
    errors: [{ invoiceExportItemId: 'private-export-item', error: 'private-sql-detail' }],
  })
  await expect(approveAndSendReadyInvoicesAction(approvalRequest())).rejects.toThrow(
    new Error('/admin/billing?month=2026-10&sent=0&failed=1&approved=1&mode=file&approval_busy=2'),
  )
})

it.each([false, true])('separates price review, transient retry, and provider review in the redirect with file mode=%s', async approveOnly => {
  fixture.approve.mockResolvedValueOnce({
    approved: 1, sent: 0, failed: 1, approvalBusy: 2, approvalPriceReview: 3, approvalProviderReview: 1, approveOnly,
    errors: [{ invoiceExportItemId: 'private-export-item', error: 'private-sql-detail' }],
  })
  await expect(approveAndSendReadyInvoicesAction(approvalRequest())).rejects.toThrow(
    new Error('/admin/billing?month=2026-10&sent=0&failed=1&approved=1' +
      (approveOnly ? '&mode=file' : '') + '&approval_busy=2&approval_price_review=3&approval_provider_review=1'),
  )
})

it('does not prepare or approve for a reader, an unselected platform, or a paused selected company', async () => {
  setContext(context('company-a', false, ['billing_underlay.read']))
  await expect(approveAndSendReadyInvoicesAction(approvalRequest())).rejects.toThrow('Forbidden')
  setContext(context(null, true, []))
  await expect(approveAndSendReadyInvoicesAction(approvalRequest())).rejects.toThrow('Välj ett bolag')
  setContext(context('company-a', true, []))
  fixture.lifecycle.mockRejectedValue(new Error('Pausat bolag'))
  await expect(approveAndSendReadyInvoicesAction(approvalRequest())).rejects.toThrow('Pausat bolag')
  expect(fixture.companyRead).not.toHaveBeenCalled()
  expect(fixture.prepare).not.toHaveBeenCalled()
  expect(fixture.approve).not.toHaveBeenCalled()
})

const staleRedirect = '/admin/billing?month=2026-10&approval_scope_changed=1'

it('carries the rendered company, authenticated actor and configured path in the ordinary forward-only form', async () => {
  const html = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ month, approval_scope_changed: '1' }) }))
  expect(html).toContain('Godkänn 1 klara fakturor')
  expect(html).toContain('Bolagsvalet, inloggningen eller fakturavägen har ändrats.')
  expect(html).toContain('name="expected_company_id" value="company-a"')
  expect(html).toContain('name="expected_actor_user_id" value="actor"')
  expect(html).toContain('name="expected_provider" value="file_export"')
  expect(html).toContain('name="expected_environment" value="test"')
})

it.each([
  { name: 'missing', months: [] },
  { name: 'invalid', months: ['2026-13'] },
  { name: 'ambiguous', months: ['2026-10', '2026-11'] },
])('rejects a $name billing month before preparing or dispatching invoices', async ({ months }) => {
  const data = approvalRequest()
  data.delete('billing_month')
  for (const submittedMonth of months) data.append('billing_month', submittedMonth)

  await expect(approveAndSendReadyInvoicesAction(data)).rejects.toThrow(
    new Error('/admin/billing?approval_month_invalid=1'),
  )
  expect(fixture.lifecycle).not.toHaveBeenCalled()
  expect(fixture.companyRead).not.toHaveBeenCalled()
  expect(fixture.prepare).not.toHaveBeenCalled()
  expect(fixture.approve).not.toHaveBeenCalled()
})

it('GDPR-RESTRICT-06: the batch result shows sent and held invoices, and a stopped file', async () => {
  const batch = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ month, sent: '2', failed: '0', approved: '0', restricted_review: '1' }) }))
  expect(batch).toContain('2 skickade')
  expect(batch).toContain('Spärrade för granskning (GDPR art. 18): 1. De skickades inte; övriga fakturor i batchen fortsatte.')
  const stopped = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ month, file_stopped: '37000000-0000-4000-8000-000000000003', held: '1' }) }))
  expect(stopped).toContain('Fakturafil 37000000-0000-4000-8000-000000000003 stoppades före överlämning: 1 faktura omfattas')
  expect(stopped).toContain('Filen lämnas inte ut.')
  expect(stopped).not.toContain('rättade mätvärden')
  const corrected = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ month, file_stopped: '37000000-0000-4000-8000-000000000003', corrected: '2' }) }))
  expect(corrected).toContain('2 fakturor har rättade mätvärden och hålls utanför nya filer. Vad som behöver göras står under Rättade mätvärden och i uppgiften.')
  expect(corrected).toContain('Filen lämnas inte ut.')
  fixture.corrected = [{ invoiceExportItemId: 'a', groupInvoiceId: null, invoiceReference: null, customerNumber: '1001' }]
  try { expect(renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ month }) }))).toMatch(/Rättade mätvärden \(1\).*kund 1001/) } finally { fixture.corrected = [] }
  expect(corrected).not.toContain('GDPR art. 18) och spärrades')
})

it('shows feedback when a batch approval has an invalid month', async () => {
  const html = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ month, approval_month_invalid: '1' }) }))
  expect(html).toContain('Fakturamånaden kunde inte verifieras. Inga fakturor godkändes eller skickades.')
})

it.each(['other company', 'other actor', 'missing field', 'duplicate field'])('blocks %s before any operation on the newly selected scope', async reason => {
  const data = approvalRequest()
  if (reason === 'other company') setContext(context('company-b', true))
  if (reason === 'other actor') setContext({ ...context('company-a'), userId: 'new-actor' })
  if (reason === 'missing field') data.delete('expected_company_id')
  if (reason === 'duplicate field') data.append('expected_actor_user_id', 'actor')

  await expect(approveAndSendReadyInvoicesAction(data)).rejects.toThrow(new Error(staleRedirect))
  expect(fixture.lifecycle).not.toHaveBeenCalled()
  expect(fixture.companyRead).not.toHaveBeenCalled()
  expect(fixture.prepare).not.toHaveBeenCalled()
  expect(fixture.approve).not.toHaveBeenCalled()
})

it.each([
  ['capway_aptic', 'test'],
  ['file_export', 'production'],
])('blocks displayed file mode before preparing on newly configured %s and %s', async (provider, environment) => {
  fixture.companyRead.mockReturnValue({ maybeSingle: async () => ({ data: providerPath(provider, environment), error: null }) })
  await expect(approveAndSendReadyInvoicesAction(approvalRequest())).rejects.toThrow(new Error(staleRedirect))
  expect(fixture.prepare).not.toHaveBeenCalled()
  expect(fixture.approve).not.toHaveBeenCalled()
})

it('checks the chosen path again inside the actual batch delegate', async () => {
  const actual = await vi.importActual<typeof import('@/lib/billing/invoiceApprovedDispatch')>('@/lib/billing/invoiceApprovedDispatch')
  fixture.lifecycle.mockImplementation(async () => { fixture.path.mockResolvedValue(providerPath('capway_aptic')) })
  fixture.approve.mockImplementation(actual.approveAndSendReadyInvoicesForMonth)
  await expect(approveAndSendReadyInvoicesAction(approvalRequest())).rejects.toThrow(new Error(staleRedirect))
  expect(fixture.prepare).not.toHaveBeenCalled()
  expect(fixture.path).toHaveBeenCalledExactlyOnceWith('company-a')
  expect(fixture.unexpectedRead).not.toHaveBeenCalled()
})

it.each([
  ['company-a', false], ['company-b', false], ['company-a', true],
])('creates the exact signed selection for %s with platform=%s', async (companyId, platform) => {
  setContext(context(companyId, platform))
  fixture.readIntent.mockReturnValue(fileIntent(companyId))
  await expect(submitInvoiceFile(request())).resolves.toBe('/admin/billing?month=2026-10&file=file-a')
  const input = { companyId, actorUserId: 'actor', billingMonth: month, exportIntentId: 'intent-a', exportIntentScope: fileIntent(companyId).scope }
  expect(fixture.readFrozen).toHaveBeenCalledExactlyOnceWith(input)
  expect(fixture.createFile).toHaveBeenCalledExactlyOnceWith(input)
  expect(fixture.membershipScope).not.toHaveBeenCalled()
})

it('denies a reader, a missing selection, a foreign token, and a changed action scope before creating a file', async () => {
  setContext(context('company-a', false, ['billing_underlay.read']))
  await expect(submitInvoiceFile(request())).rejects.toThrow('Forbidden')
  setContext(context('company-a', true, []))
  await expect(submitInvoiceFile(request())).rejects.toThrow('Forbidden')
  setContext(context(null, true))
  await expect(submitInvoiceFile(request())).resolves.toContain('invoice_file_intent_scope_mismatch')
  setContext(context('company-b', true))
  await expect(submitInvoiceFile(request())).resolves.toContain('invoice_file_intent_scope_mismatch')
  setContext(context('company-a', true))
  fixture.access.mockResolvedValueOnce(context('company-b', true))
  await expect(submitInvoiceFile(request())).resolves.toContain('invoice_file_intent_scope_mismatch')
  expect(fixture.createFile).not.toHaveBeenCalled()
})

it('replays the already stored file without entering the writer or lifecycle gate', async () => {
  setContext(context('company-a', true))
  fixture.readFrozen.mockResolvedValue({ fileId: 'prior-file-a' })
  await expect(submitInvoiceFile(request())).resolves.toBe('/admin/billing?month=2026-10&file=prior-file-a')
  expect(fixture.access).not.toHaveBeenCalled()
  expect(fixture.createFile).not.toHaveBeenCalled()
  expect(fixture.lifecycle).not.toHaveBeenCalled()
  expect(fixture.revalidate).not.toHaveBeenCalled()
})

// finding: OPS-1811-08
const selectionChangedRedirect = '/admin/billing?month=2026-10&approval_selection_changed=1'

it.each(['missing', 'duplicate', 'malformed'])('refuses a %s shown selection hash before any approval', async variant => {
  const data = approvalRequest()
  if (variant === 'missing') data.delete('approval_selection_sha256')
  if (variant === 'duplicate') data.append('approval_selection_sha256', shownSelection)
  if (variant === 'malformed') data.set('approval_selection_sha256', 'not-a-hash')
  await expect(approveAndSendReadyInvoicesAction(data)).rejects.toThrow(new Error(selectionChangedRedirect))
  expect(fixture.approve).not.toHaveBeenCalled()
  expect(fixture.prepare).not.toHaveBeenCalled()
})

it('answers a selection changed since display with an explained 409 redirect', async () => {
  fixture.approve.mockRejectedValueOnce(new InvoiceApprovalSelectionChangedError())
  await expect(approveAndSendReadyInvoicesAction(approvalRequest())).rejects.toThrow(new Error(selectionChangedRedirect))
  const html = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ month, approval_selection_changed: '1' }) }))
  expect(html).toContain('Urvalet av fakturor har ändrats sedan sidan visades')
})

it('renders the exact shown selection hash and count with the approval button', async () => {
  fixture.readSelection.mockResolvedValue({
    entries: [{ invoiceExportItemId: 'item-a', approved: false }, { invoiceExportItemId: 'item-b', approved: false }], sha256: 'e'.repeat(64),
  })
  const html = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ month }) }))
  expect(html).toContain(`name="approval_selection_sha256" value="${'e'.repeat(64)}"`)
  expect(html).toContain('Godkänn 2 klara fakturor')
  expect(fixture.readSelection).toHaveBeenCalledWith({ companyId: 'company-a', billingMonth: month, provider: 'file_export', environment: 'test' })
})

it('prepares drafts only through the separate preparation command', async () => {
  fixture.prepare.mockResolvedValue({ groupErrorCodes: [] })
  await expect(prepareInvoiceDraftsAction(approvalRequest())).rejects.toThrow(new Error('/admin/billing?month=2026-10&prepared=1'))
  expect(fixture.prepare).toHaveBeenCalledExactlyOnceWith({ companyId: 'company-a', billingMonth: month, environment: 'test', provider: 'file_export', actorUserId: 'actor' })
  expect(fixture.approve).not.toHaveBeenCalled()
})

it.each([true, false])('keeps E66 review visible behind invoice blockers, platform=%s', async platform => {
  setContext(context('company-a', platform, ['billing_underlay.read']))
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
  const row = defaultRows[0]
  fixture.reviewRows.mockResolvedValue([
    { ...row, underlayId: id(1), status: 'blocked', statusLabel: 'Konkurrerande utkast', blocker: 'Granska utkast' },
    { ...row, underlayId: id(2), status: 'failed', statusLabel: 'Överföringsfel', blocker: 'Kontrollera överföringen' },
    { ...row, underlayId: id(3), status: 'blocked', customerId: 'customer-b' },
    { ...row, underlayId: id(4) },
  ])
  fixture.rpc.mockImplementation(async (name: string) => {
    if (name !== 'gridex_read_billing_ediel_blocker_sources_v1') throw new Error('Unexpected RPC')
    return { data: [
      { underlay_id: id(1), source_message_id: id(5) },
      { underlay_id: id(2), source_message_id: null },
      { underlay_id: id(4), source_message_id: id(6) },
    ], error: null }
  })
  const html = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({ month, customer: 'customer-a' }) }))
  expect(fixture.rpc).toHaveBeenCalledWith('gridex_read_billing_ediel_blocker_sources_v1', {
    p_company_id: 'company-a', p_actor_user_id: 'actor', p_underlay_ids: [id(1), id(2)],
  })
  expect(html.match(/Mätvärdenas Ediel-källa behöver granskas/g)).toHaveLength(2)
  expect(html).toContain('Granska utkast')
  expect(html).toContain('Kontrollera överföringen')
  expect(html.includes(`/admin/ediel/messages/${id(5)}`)).toBe(platform)
  expect(html).not.toContain(id(6))
  expect(fixture.prepare).not.toHaveBeenCalled()
  expect(fixture.approve).not.toHaveBeenCalled()
  expect(fixture.createFile).not.toHaveBeenCalled()
})

// r4456: F1b
it('shows the interrupted month and restarts only that run in that company, never approval or dispatch', async()=>{
  const id = '29000000-0000-4000-8000-000000000022'
  setContext(context('company-a', false, [exportPermission,'billing_underlay.write','metering.write','communication.write']))
  fixture.operational.mockResolvedValue(context('company-a'))
  fixture.rpc.mockResolvedValue({data:{status:'interrupted',id},error:null})
  const html = renderToStaticMarkup(await BillingPage({searchParams:Promise.resolve({month})}))
  expect(html).toContain('Månadskörningen avbröts')
  expect(html).toContain('Starta om månadskörningen')
  expect(html).toContain(`name="retry_run_id" value="${id}"`)
  const form = approvalRequest()
  form.set('retry_run_id',id)
  fixture.restart.mockResolvedValue({status:'completed'})
  await expect(restartMonthlyBillingAction(form)).rejects.toThrow('prepared=1')
  expect(fixture.operational).toHaveBeenCalledWith('company-a',expect.objectContaining({allOf:expect.arrayContaining(['billing_underlay.write','metering.write','communication.write'])}))
  expect(fixture.restart).toHaveBeenCalledExactlyOnceWith({companyId:'company-a',billingMonth:month,actorUserId:'actor',retryRunId:id})
  fixture.operational.mockRejectedValue(new Error('Forbidden'))
  await expect(restartMonthlyBillingAction(form)).rejects.toThrow('Forbidden')
  form.set('expected_company_id','company-b')
  await expect(restartMonthlyBillingAction(form)).rejects.toThrow('approval_scope_changed')
  expect(fixture.restart).toHaveBeenCalledTimes(1)
  expect(fixture.approve).not.toHaveBeenCalled()
  fixture.rpc.mockResolvedValue({data:{status:'running',id},error:null})
  const running=renderToStaticMarkup(await BillingPage({searchParams:Promise.resolve({month})}))
  expect(running).not.toContain('Starta om månadskörningen')
})

it.each([0, 2])('visar utfallet från förberedelsen med %i misslyckade utan att visa resultat för utskick', async failed => {
  fixture.prepare.mockResolvedValue({ created: 4, alreadyPrepared: 3, blocked: 1, failed, groupErrorCodes: [] })
  const params = { month, prepared: '1', draft_created: '4', draft_existing: '3', draft_blocked: '1', draft_failed: String(failed) }
  await expect(prepareInvoiceDraftsAction(approvalRequest())).rejects.toThrow(new Error('/admin/billing?' + new URLSearchParams(params)))
  const html = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve(params) }))
  expect(html).toContain(`Skapade 4 · Befintliga 3 · Stoppade 1 · Misslyckade ${failed}`)
  expect(html).not.toContain('Batch klar')
  if (failed) {
    expect(html).toContain('Det gick inte att förbereda alla utkast')
    expect(html).not.toContain('Fakturaunderlagen har uppdaterats.')
  } else {
    expect(html).not.toContain('Det gick inte att förbereda alla utkast')
  }
})
