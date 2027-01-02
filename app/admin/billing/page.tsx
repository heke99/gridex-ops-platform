import { adminProblem } from '@/lib/admin/adminProblem'
import { invoiceFileParts } from '@/lib/billing/invoiceFileParts'
import { INVOICE_DRAFT_VOIDED, INVOICE_DRAFT_VOID_MESSAGES } from '@/lib/billing/invoiceDraftVoidMessages'
import { interruptedBillingRun, restartBillingPermissions } from '@/lib/billing/monthRecovery'
import { readMonthlyBillingActorCase } from '@/lib/billing/monthlyBillingActorCase'
import { monthIncompleteMessage } from '@/lib/billing/monthIncomplete'
import { invoiceGroupPreparationMessages, readInvoiceGroupPreparationCode } from '@/lib/billing/invoiceGroupPreparationFeedback'
import { randomUUID } from 'node:crypto'
import { canPresentCompanyOperationalAction, canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import { hasInvoiceFileDownloadPermission } from '@/lib/billing/invoiceFileAccess'
import Link from 'next/link'
import InternalMonthlyDrafts from './InternalMonthlyDrafts'
import { invoiceReviewPage, InvoiceReviewNavigation } from './InvoiceReviewNavigation'
import ConsolidatedInvoiceReview from './ConsolidatedInvoiceReview'
import { listCorrectedInvoiceHolds } from '@/lib/billing/correctedInvoiceHolds'
import RestrictedInvoiceHolds from './RestrictedInvoiceHolds'
import InvoiceFileHandoffControl from './InvoiceFileHandoffControl'
import { invoiceFileHandoffMessage, listInvoiceFileHandoffs, type InvoiceFileHandoff } from '@/lib/billing/invoiceFileHandoff'
import CorrectedInvoiceHolds from './CorrectedInvoiceHolds'
import { listInvoiceExportRestrictionHolds } from '@/lib/gdpr/invoiceExportRestriction'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { invoiceReviewActivePath, listInvoiceReviewRows, type InvoiceReviewStatus } from '@/lib/billing/invoiceReviewData'
import { readInvoiceEdielReviewSources } from '@/lib/billing/readInvoiceEdielReview'
import { parseBillingMonth, previousStockholmBillingMonth } from '@/lib/time/stockholm'
import { approveAndSendReadyInvoicesAction, prepareInvoiceDraftsAction, restartMonthlyBillingAction } from './actions'
import { readInvoiceApprovalSelection } from '@/lib/billing/invoiceApprovalSelection'
import { listInvoiceFiles, loadInvoiceFilePeriodReconciliation, loadInvoiceFileReceipt, previewInvoiceFileGroups, previewInvoiceFileSelection } from '@/lib/billing/invoiceFileExport'
import { InvoiceProviderConfigError, isFileProvider, loadTenantInvoiceProviderSelection } from '@/lib/billing/providers/registry'
import { loadInvoiceFileEffects } from '@/lib/billing/invoiceFileReconciliation'
import { readInvoiceFileMonthLockNotice, signInvoiceFileIntent } from '@/lib/billing/invoiceFileIntentToken'
import AdminActionsMenu from '@/components/admin/ui/AdminActionsMenu'
import { loadCompanyBillingSettings } from '@/lib/billing/billingSettings'
import { BILLING_SETTINGS_MISSING_LABELS } from '@/lib/billing/billingSettingsModel'

export const dynamic = 'force-dynamic'

type PageProps = {
  searchParams: Promise<{
    month?: string
    customer?: string
    group_after?: string
    invoice_page?: string | string[]
    sent?: string
    failed?: string
    group_error?: string | string[]
    fee_invoice?: string | string[]
    fee_draft_voided?: string | string[]
    draft_void?: string | string[]
    approved?: string
    approval_busy?: string | string[]
    approval_price_review?: string | string[]
    approval_correction_review?: string | string[]
    approval_provider_review?: string | string[]
    dispatch_frozen?: string | string[]
    approval_scope_changed?: string | string[]
    approval_month_invalid?: string | string[]
    approval_selection_changed?: string | string[]
    month_incomplete?: string | string[]
    prepared?: string | string[]
    draft_created?: string
    draft_existing?: string
    draft_blocked?: string
    draft_failed?: string
    mode?: string
    file?: string | string[]
    file_error?: string
    file_month_lock_notice?: string | string[]
    held?: string | string[]
    corrected?: string | string[]
    restricted_review?: string | string[]
    file_stopped?: string | string[]
    released?: string | string[]
    still_restricted?: string | string[]
    release_error?: string | string[]
    payment_period_invoice?: string | string[]
    payment_period_due?: string | string[]
    payment_period_updated?: string | string[]
    handoff?: string | string[]
    handoff_error?: string | string[]
  }>
}

const statusStyle: Record<InvoiceReviewStatus, string> = {
  missing_meter_values: 'bg-amber-50 text-amber-800 ring-amber-200',
  blocked: 'bg-rose-50 text-rose-800 ring-rose-200',
  preparing: 'bg-slate-50 text-slate-700 ring-slate-200',
  ready_for_review: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  approved: 'bg-blue-50 text-blue-800 ring-blue-200',
  file_created: 'bg-slate-50 text-slate-800 ring-slate-300',
  sent: 'bg-slate-900 text-white ring-slate-900',
  failed: 'bg-rose-50 text-rose-800 ring-rose-200',
}

const FILE_ERRORS: Record<string, string> = {
  invoice_distribution_paper_address_missing: 'Pappersfaktura har valts men den frysta fakturaadressen är ofullständig. Ingen fil skapades.',
  invoice_distribution_email_missing: 'Faktura via e-post har valts men en bekräftad fryst faktura-e-post saknas. Ingen fil skapades.',
  invoice_distribution_email_invalid: 'En faktura i urvalet har en ogiltig fryst faktura-e-post. Rätta adressen och godkänn fakturan på nytt. Ingen fil skapades.',
  invoice_file_delivery_unverified: 'Det valda leveranssättet kan inte verifieras i det godkända fakturaunderlaget. Ingen fil skapades.',
  invoice_file_delivery_unsupported: 'Filexporten stöder inte fakturans valda leveranssätt. Ingen fil skapades.',
  invoice_distribution_missing: 'Fakturan saknar bekräftad faktura-e-post eller komplett fryst fakturaadress. Ingen fil skapades.',
  invoice_file_intent_scope_mismatch: 'Begäran hör till en annan fakturaperiod, leverantör eller miljö. Ladda om sidan för att skapa en ny fil.',
  invoice_file_month_invalid: 'Fakturamånaden kunde inte verifieras. Ingen fil skapades.',
  invoice_file_intent_invalid: 'Begäran att skapa fakturafil är ogiltig. Ladda om sidan och försök igen.',
  invoice_file_recovery_unavailable: 'Det sparade exportkvittot kunde inte läsas. Försök igen.',
  invoice_file_empty: 'Det finns inga godkända fakturor att lägga i en fil. Godkänn fakturorna först.',
  invoice_file_items_changed: 'Någon faktura ändrades medan filen skapades. Ingen fil skapades; försök igen.',
  invoice_file_contract_case_hold: 'En faktura i urvalet omfattas av ett aktivt avtalsstopp. Ingen fil skapades.',
  invoice_file_selection_changed: 'Urvalet innehåller ett ändrat godkännande eller saknar granskningsbevis. Granska fakturorna på nytt.',
  invoice_file_selection_too_large: 'Urvalet är större än vad en fakturafil får innehålla.',
  invoice_file_artifacts_too_large: 'Fakturafilen överskrider storleksgränsen.',
  invoice_file_finance_lock_busy: 'Fakturaarkivet är tillfälligt upptaget. Försök igen om en stund.',
  billing_source_correction_required: 'Mätvärdena har rättats för en faktura i urvalet. Ingen fil skapades. Fakturan hålls nu utanför, och övriga kan läggas i en ny fil.',
  invoice_correction_source_busy: 'Fakturaunderlaget är tillfälligt låst. Försök igen om en stund. Ingen fil skapades.',
  invoice_file_provider_not_active: 'Filexport är inte vald och aktiverad under Fakturering → Integrationer.',
  nordfin_client_id_missing: 'Nordfins ClientId saknas. Ange det under Fakturering → Integrationer.',
  nordfin_invoice_number_required: 'En godkänd Nordfinfaktura saknar ett giltigt sparat fakturanummer. Ingen fil skapades.',
  invoice_file_all_restricted: 'Alla valda fakturor är spärrade för granskning (GDPR art. 18). Ingen fil skapades.',
  invoice_file_restriction_check_failed: 'Kontrollen av begränsning av behandling (GDPR) kunde inte göras. Ingen fil skapades. Försök igen.',
}

const CURRENT_PERIOD_LABELS = {
  open: 'Fakturaperioden är öppen.',
  locked: 'Fakturaperioden är låst.',
  exported: 'Fakturaperioden är markerad som exporterad.',
  closed: 'Fakturaperioden är stängd.',
  reopened: 'Fakturaperioden är återöppnad.',
}

const RECONCILIATION_LABELS = {
  pending: 'Månadslåsningen väntar på avstämning.',
  locked: 'Avstämningen låste perioden vid körningen.',
  incomplete: 'Underlagen var ofullständiga när avstämningen kördes.',
  superseded: 'En senare periodändring hade företräde vid avstämningen.',
  already_locked: 'Fakturaperioden var redan låst vid avstämningen.',
}

const EXPORT_EFFECTS_LABELS = {
  pending: 'Äldre exportstatus väntar på uppdatering.',
  applied: 'Äldre exportstatus har uppdaterats.',
  held: 'Äldre exportstatus kräver granskning.',
}

function money(value: number | null) {
  if (value === null) return '—'
  return new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' }).format(value)
}

function quantity(value: number | null) {
  if (value === null) return '—'
  return `${new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 3 }).format(value)} kWh`
}

function productLabel(contractType: string | null, contractName: string | null) {
  if (contractName) return contractName
  switch (contractType) {
    case 'fixed': return 'Fastpris'
    case 'variable_hourly': return 'Timpris'
    case 'variable_quarterly': return 'Kvartspris'
    case 'portfolio': return 'Portfölj'
    case 'variable_monthly': return 'Månadspris'
    default: return contractType ?? '—'
  }
}

function batchResultCount(value: unknown): number {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return 0
  const count = Number(value)
  return Number.isSafeInteger(count) ? count : 0
}

const noticeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Owner decision 2026-12-03: the draft whose term is too short, or the draft just updated to the required period. */
function readPaymentPeriodNotice(params: { payment_period_invoice?: string | string[]; payment_period_due?: string | string[];
  payment_period_updated?: string | string[] }) {
  const single = (raw: string | string[] | undefined) => typeof raw === 'string' ? raw : null
  const invoice = single(params.payment_period_invoice)
  const updated = single(params.payment_period_updated)
  const due = single(params.payment_period_due)
  if (invoice && noticeUuid.test(invoice)) {
    return { kind: 'too_short' as const, invoiceId: invoice.toLowerCase(), requiredDueDate: due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null }
  }
  if (updated && noticeUuid.test(updated)) return { kind: 'updated' as const, invoiceId: updated.toLowerCase(), requiredDueDate: null }
  return undefined
}

export default async function AdminBillingPage({ searchParams }: PageProps) {
  const admin = await requirePermissionServer('billing_underlay.read')
  const params = await searchParams
  const draftFailures = batchResultCount(params.draft_failed)
  const draftBlocked = batchResultCount(params.draft_blocked)
  const approvalsInBatch = batchResultCount(params.approved)
  const receivedGroupErrors = new Set(Array.isArray(params.group_error) ? params.group_error : [params.group_error])
  const groupErrors = [...receivedGroupErrors].flatMap(raw => {
    const code = raw ? readInvoiceGroupPreparationCode(raw) : null
    return code ? [invoiceGroupPreparationMessages[code]] : []
  })
  const approvalFailures = batchResultCount(params.failed)
  const approvalsToRetry = batchResultCount(params.approval_busy)
  const approvalsForPriceReview = batchResultCount(params.approval_price_review)
  const approvalsForCorrectionReview = batchResultCount(params.approval_correction_review)
  const approvalsForProviderReview = batchResultCount(params.approval_provider_review)
  const dispatchesFrozen = Math.min(approvalFailures, batchResultCount(params.dispatch_frozen))
  // GDPR art. 18: invoices held as restricted_review in this batch, file build or stopped handoff.
  const restrictedInBatch = batchResultCount(params.restricted_review)
  const heldFromFile = batchResultCount(params.held)
  const correctedInFile = batchResultCount(params.corrected)
  const releasedHolds = batchResultCount(params.released)
  const stillRestricted = batchResultCount(params.still_restricted)
  const stoppedFileId = typeof params.file_stopped === 'string' && /^[0-9a-f-]{36}$/i.test(params.file_stopped) ? params.file_stopped : null
  let selectedMonth = previousStockholmBillingMonth()
  if (params.month) {
    try { selectedMonth = parseBillingMonth(params.month).value } catch { selectedMonth = previousStockholmBillingMonth() }
  }

  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  const scope = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  const companyId = scope.companyId
  const canDownloadFiles = hasInvoiceFileDownloadPermission(admin.permissions)
  const canExport = await canPresentOperationalAction(['billing_underlay.export'], companyId)
  // The group-invoice actions also require a writable membership in this company (H33).
  const canApproveGroupInvoices = canExport && companyId !== null && companyId !== undefined &&
    await canPresentCompanyOperationalAction(['billing_underlay.export'], companyId)
  const financeReviewPermission = 'billing_adjustment.full_credit_decide'
  const canOpenFinanceReview = admin.permissions.includes(financeReviewPermission) &&
    await canPresentOperationalAction([financeReviewPermission], companyId)
  const receiptLookup = companyId && params.file !== undefined && canDownloadFiles
    ? loadInvoiceFileReceipt(companyId, params.file).then(
        (file) => ({ file, unavailable: false }),
        () => ({ file: null, unavailable: true }),
      )
    : null

  // A saved dispatch-period receipt belongs to the company and month even after provider settings change.
  const [providerSelection, dispatchPeriod] = companyId
    ? await Promise.all([
      loadTenantInvoiceProviderSelection(companyId).catch(() => null),
      import('@/lib/billing/invoiceDispatchPeriodReconciliation')
        .then(async ({ readInvoiceDispatchPeriodStatus }) => ({ receipt: await readInvoiceDispatchPeriodStatus(companyId, selectedMonth), unavailable: false }))
        .catch(() => ({ receipt: null, unavailable: true })),
    ])
    : [null, null]
  const billingSettingsMissing = companyId
    ? await loadCompanyBillingSettings(companyId).then(settings => settings.missing, () => null)
    : null
  // Missing company payment terms/profile get an actionable notice linking to the settings page; with
  // complete settings the native refusal keeps its generic message (e.g. an older frozen configuration).
  const groupTermsMissing = receivedGroupErrors.has('invoice_group_issuer_terms_missing') && billingSettingsMissing?.length !== 0
  const otherGroupErrors = groupTermsMissing
    ? groupErrors.filter(message => message !== invoiceGroupPreparationMessages.invoice_group_issuer_terms_missing)
    : groupErrors
  const activePath = invoiceReviewActivePath(providerSelection)
  // GDPR art. 18: invoices held as restricted_review (null when the list cannot be read).
  const restrictedHolds = companyId && user && canDownloadFiles
    ? await listInvoiceExportRestrictionHolds({ companyId, actorUserId: user.id }).catch(() => null)
    : undefined
  const customerFilter = params.customer?.trim() || null
  const actorCase = companyId ? await readMonthlyBillingActorCase(companyId).catch(() => undefined) : null
  // Customer view: only that customer's rows are read. The month counters, batch approval and
  // file creation that need the whole company month are shown only without a customer filter.
  const interrupted = companyId && canExport && !customerFilter && activePath &&
    await canPresentCompanyOperationalAction(restartBillingPermissions, companyId)
    ? await interruptedBillingRun(companyId, selectedMonth).catch(() => undefined) : null
  const allRows = companyId ? await listInvoiceReviewRows({ companyId, billingMonth: selectedMonth, activePath, customerId: customerFilter }, 'overview') : []
  const scopedRows = customerFilter ? allRows.filter((row) => row.customerId === customerFilter) : allRows
  const { rows, ...navigation } = invoiceReviewPage(scopedRows, params.invoice_page)
  // A competing draft or export failure can mask a missing-value status.
  // The scoped RPC decides whether the underlying E66 source needs review.
  const edielSourceReviews = companyId
    ? await readInvoiceEdielReviewSources(companyId, admin.userId, rows.filter(row =>
      row.edielSourceNeedsReview || row.status === 'missing_meter_values' || row.status === 'blocked' || row.status === 'failed',
    ).map(row => row.underlayId))
    : null
  const readyCount = allRows.filter((row) => row.status === 'ready_for_review').length
  const approvedCount = allRows.filter((row) => row.hasApprovedCalculation).length
  const fileCreatedCount = allRows.filter((row) => row.status === 'file_created').length
  const sentCount = allRows.filter((row) => row.status === 'sent').length
  const flaggedCount = allRows.filter((row) => ['missing_meter_values', 'blocked', 'failed'].includes(row.status)).length
  const missingMeterCount = allRows.filter((row) => row.status === 'missing_meter_values').length
  const fileProvider = isFileProvider(providerSelection?.invoice_export_target_system) ? providerSelection.invoice_export_target_system : null
  const fileMode = fileProvider !== null
  // OPS-1811-08: the button carries the exact selection the server will approve; the action refuses a changed one.
  const approvalSelection = canExport && companyId && !customerFilter && activePath
    ? await readInvoiceApprovalSelection({ companyId, billingMonth: selectedMonth, ...activePath }).catch(() => null)
    : null
  const batchCount = approvalSelection
    ? (fileMode ? approvalSelection.entries.filter(entry => !entry.approved).length : approvalSelection.entries.length)
    : 0
  const fileEnvironment = providerSelection?.billing_provider_environment ?? null
  // OPS-1711-39: a failed history read is shown as unknown, never as an empty history.
  const invoiceFilesLookup: Promise<{ files: Awaited<ReturnType<typeof listInvoiceFiles>>; unavailable: boolean }> = companyId
    ? listInvoiceFiles(companyId).then(files => ({ files, unavailable: false }), () => ({ files: [], unavailable: true }))
    : Promise.resolve({ files: [], unavailable: false })
  let fileIntents: { intentId: string; token: string; count: number; includesGroups: boolean }[] | null = null
  let filePreviewError: string | null = null
  // OPS-1711-38: the file covers the company's whole month, so it is offered only in the month overview.
  if (companyId && !customerFilter && user && canExport && admin.permissions.includes('billing_underlay.export') && fileProvider &&
      (fileEnvironment === 'test' || fileEnvironment === 'production') && providerSelection?.invoice_export_enabled === true) {
    try {
      const [selection, groups] = await Promise.all([
        previewInvoiceFileSelection({ companyId, billingMonth: selectedMonth, provider: fileProvider, environment: fileEnvironment }),
        fileProvider === 'file_export'
          ? previewInvoiceFileGroups({ companyId, billingMonth: selectedMonth, environment: fileEnvironment, actorUserId: user.id })
          : Promise.resolve([]),
      ])
      fileIntents = invoiceFileParts({ provider: fileProvider, environment: fileEnvironment, selection, groups }).map(scope => {
        const intentId = randomUUID()
        return {
          intentId,
          token: signInvoiceFileIntent({ intentId, companyId, actorUserId: user.id, billingMonth: selectedMonth, scope }),
          count: scope.selection.length + (scope.groups?.length ?? 0),
          includesGroups: Boolean(scope.groups?.length),
        }
      })
    } catch (error) {
      filePreviewError = (error instanceof InvoiceProviderConfigError && Object.hasOwn(FILE_ERRORS, error.code)
        ? adminProblem('GX-BILLING-PREVIEW', FILE_ERRORS[error.code], 'verify') : undefined) ??
        adminProblem('GX-BILLING-PREVIEW-READ', 'Godkända fakturor kunde inte hämtas just nu.')
    }
  }
  const correctedHolds = companyId && !customerFilter && user && canExport && fileProvider && fileEnvironment
    ? await listCorrectedInvoiceHolds({ companyId, billingMonth: selectedMonth, provider: fileProvider, environment: fileEnvironment, actorUserId: user.id }).catch(() => null)
    : undefined
  const { files: invoiceFiles, unavailable: invoiceFilesUnavailable } = await invoiceFilesLookup
  const receipt = await receiptLookup
  const archivedFile = receipt?.file
  const archiveVersion = archivedFile?.artifact_archive_version
  const isLegacyArchive = archiveVersion === null
  const isVersionedExport = archiveVersion === 2 && archivedFile?.preparation_kind !== 'mixed_neutral_v1'
  // null when the handoffs cannot be read, never shown as "not handed over".
  const newFileIds = [...invoiceFiles, ...(archivedFile ? [archivedFile] : [])].filter(file => file.handoff_phase === 'created').map(file => file.id)
  const handoffs: Map<string, InvoiceFileHandoff> | null = companyId && newFileIds.length
    ? await listInvoiceFileHandoffs(companyId, newFileIds).catch(() => null) : new Map()
  const handoffOf = (id: string) => newFileIds.includes(id) ? handoffs?.get(id) ?? null : undefined
  const archivedHandoff = archivedFile ? handoffOf(archivedFile.id) : undefined
  const handoffPending = archivedFile?.handoff_phase === 'created' && !archivedHandoff?.confirmedAt
  const [period, effects] = companyId && archivedFile && isVersionedExport
    ? await Promise.all([
        loadInvoiceFilePeriodReconciliation(companyId, archivedFile).catch(() => null),
        handoffPending ? Promise.resolve(null) : loadInvoiceFileEffects(companyId, archivedFile.id, archivedFile.row_count, archivedFile.environment).catch(() => null),
      ])
    : [null, null]
  const legacyLockNotice = companyId && user && archivedFile && isLegacyArchive && archivedFile.billing_month === selectedMonth
    ? readInvoiceFileMonthLockNotice({ companyId, actorUserId: user.id, billingMonth: selectedMonth, fileId: archivedFile.id }, params.file_month_lock_notice)
    : false

  return (
    <div className="min-h-screen bg-slate-50/60">
      <AdminHeader
        title="Fakturor"
        subtitle="Mätvärden och priser förbereds automatiskt. Granska klara fakturor och skicka endast de kunder som passerar alla kontroller."
        userEmail={user?.email ?? null}
      />

      <main className="space-y-4 p-4 lg:p-6">
        {canOpenFinanceReview ? (
          <Link href="/admin/billing/full-credit-reviews" className="inline-block text-sm font-semibold underline">
            Ekonomigranskning av helkredit
          </Link>
        ) : null}

        {!companyId ? (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            Välj ett bolag innan du granskar eller skickar fakturor.
          </section>
        ) : null}

        {companyId && (groupTermsMissing || (billingSettingsMissing?.length ?? 0) > 0) ? (
          <section role={groupTermsMissing ? 'alert' : undefined} aria-labelledby="billing-settings-missing-heading"
            className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
            <h2 id="billing-settings-missing-heading" className="font-semibold">Betalvillkor eller fakturaprofil saknas för bolaget</h2>
            <p className="mt-1">
              {groupTermsMissing
                ? 'Samlingsfakturan kunde inte beredas eftersom bolagets betalvillkor och fakturaprofil inte är sparade.'
                : 'Samlingsfakturor kan inte beredas förrän bolagets betalvillkor och fakturaprofil är sparade.'}
              {billingSettingsMissing?.length ? ` Saknas: ${billingSettingsMissing.map(field => BILLING_SETTINGS_MISSING_LABELS[field].toLowerCase()).join(', ')}.` : ''}
            </p>
            <p className="mt-2">
              <Link href="/admin/billing/settings" className="font-semibold underline">Ange faktureringsinställningar</Link>
            </p>
          </section>
        ) : null}

        {companyId && canExport && typeof params.draft_void === 'string' && INVOICE_DRAFT_VOIDED.includes(params.draft_void) ? (
          <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{INVOICE_DRAFT_VOID_MESSAGES[params.draft_void]}</p>
        ) : null}
        {companyId && canExport && params.fee_draft_voided === '1' ? (
          <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            Utkastet är makulerat och priset är släppt. Beräkna månadens underlag på nytt och förbered sedan fakturorna igen.
          </p>
        ) : null}
        {companyId && canExport && otherGroupErrors.length > 0 ? (
          <section role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-900">
            <h2 className="font-semibold">Samlingsfakturor som behöver åtgärdas</h2>
            <ul className="mt-1 list-disc pl-5">
              {otherGroupErrors.map(message => <li key={message}>{message}</li>)}
            </ul>
          </section>
        ) : null}

        {params.approval_month_invalid === '1' ? (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
            Fakturamånaden kunde inte verifieras. Inga fakturor godkändes eller skickades.
          </p>
        ) : null}

        {params.approval_scope_changed === '1' ? (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
            Bolagsvalet, inloggningen eller fakturavägen har ändrats. Granska fakturorna i den aktuella vyn innan du försöker igen.
          </p>
        ) : null}

        {params.approval_selection_changed === '1' ? (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
            Urvalet av fakturor har ändrats sedan sidan visades. Inga fakturor godkändes eller skickades. Granska den aktuella listan och godkänn igen.
          </p>
        ) : null}

        {companyId && !activePath && <InternalMonthlyDrafts companyId={companyId} billingMonth={selectedMonth} rows={scopedRows} />}
        {actorCase === undefined ? (
          <p role="status">{adminProblem('GX-BILLING-01', 'Det gick inte att kontrollera om månadskörningen har ett öppet ärende. Läs in sidan igen.')}</p>
        ) : actorCase ? (
          <section role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-900">
            <h2 className="font-semibold">{actorCase.title}</h2>
            <p className="mt-1">{actorCase.message}</p>
          </section>
        ) : null}
        {interrupted === undefined ? (
          <p role="alert">{adminProblem('GX-BILLING-02', 'Det gick inte att kontrollera månadskörningen. Läs in sidan igen.')}</p>
        ) : interrupted && companyId ? (
          <form action={restartMonthlyBillingAction} className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
            <p role="alert">{interrupted.status === 'interrupted' ? 'Månadskörningen avbröts när låset löpte ut.' : 'Månadskörningen misslyckades.'}
              {' '}Starta om för {selectedMonth} för att kontrollera mätvärden och förbereda fakturautkast. Inga fakturor skickas.</p>
            <input type="hidden" name="billing_month" value={selectedMonth} />
            <input type="hidden" name="expected_company_id" value={companyId} />
            <input type="hidden" name="expected_actor_user_id" value={admin.userId} />
            <input type="hidden" name="expected_provider" value={providerSelection?.invoice_export_target_system ?? ''} />
            <input type="hidden" name="expected_environment" value={providerSelection?.billing_provider_environment ?? ''} />
            <input type="hidden" name="retry_run_id" value={interrupted.id} />
            <button className="h-11 rounded-xl border border-amber-400 bg-white px-5 font-semibold hover:bg-amber-100">Starta om månadskörningen</button>
          </form>
        ) : null}
        {params.month_incomplete === '1' && !interrupted ? (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">{monthIncompleteMessage}</p>
        ) : null}
        {params.prepared === '1' ? (
          <p role={draftFailures ? 'alert' : 'status'} className="rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm text-slate-800">
            {draftFailures ? 'Det gick inte att förbereda alla utkast. Kontrollera felen i listan.' :
              draftBlocked ? 'Vissa underlag behöver granskas. Öppna de stoppade underlagen i listan och kontrollera vad som saknas.' : 'Fakturaunderlagen har uppdaterats.'}
            {params.draft_created !== undefined ? <span className="block">
              Skapade {batchResultCount(params.draft_created)} · Befintliga {batchResultCount(params.draft_existing)} · Stoppade {draftBlocked} · Misslyckade {draftFailures}
            </span> : null}
            {' '}Nya utkast godkänns först när de har visats i listan.
          </p>
        ) : null}

        {companyId && (params.sent || params.failed) ? (
          <section role="status" className="space-y-1 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm shadow-sm">
            {params.mode === 'file'
              ? <p><strong>Godkända i körningen: {approvalsInBatch}.</strong> Övriga fel: {approvalFailures}.</p>
              : <p>Batch klar: <strong>{params.sent ?? '0'} skickade</strong>, {approvalFailures - dispatchesFrozen} misslyckade och {params.approved ?? '0'} nygodkända.</p>}
            {restrictedInBatch > 0 ? (
              <p>Spärrade för granskning (GDPR art. 18): {restrictedInBatch}. De skickades inte; övriga fakturor i batchen fortsatte.</p>
            ) : null}
            {params.mode !== 'file' && dispatchesFrozen > 0 ? (
              <p>Bolagets utskicksspärr stoppade {dispatchesFrozen} fakturautskick.</p>
            ) : null}
            {approvalsForPriceReview > 0 ? (
              <p>Prisgranskning krävs för {approvalsForPriceReview} fakturautkast. Kontrollera nya prisversioner och beräkna om underlaget före godkännande.</p>
            ) : null}
            {approvalsForCorrectionReview > 0 ? (
              <p>Registrerad mäträttelse behöver granskas för {approvalsForCorrectionReview} fakturautkast. Avgör rättelsen under <Link href="/admin/operations/tasks" className="underline">Uppgifter</Link>.</p>
            ) : null}
            {approvalsForProviderReview > 0 ? (
              <p>
                Leverantör eller miljö behöver stämmas av för {approvalsForProviderReview} fakturautkast.
                {' '}Stäm av tidigare reservationer i fakturalistan.
                {' '}Kontrollera valet under <Link href="/admin/billing/integrations" className="underline">Integrationsinställningarna</Link>.
              </p>
            ) : null}
            {approvalsToRetry > 0 ? (
              <p>Väntar på omtag: {approvalsToRetry}. Uppgifterna var tillfälligt låsta. Försök godkänna igen om en stund.</p>
            ) : null}
            {params.mode === 'file' && approvalsInBatch > 0 ? (
              <p>Fakturafilen omfattar bara godkända fakturor. Överlämningen till fakturaleverantören följs upp separat.</p>
            ) : null}
          </section>
        ) : null}

        {dispatchPeriod?.receipt || dispatchPeriod?.unavailable ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm" aria-labelledby="invoice-dispatch-period-heading">
            <h2 id="invoice-dispatch-period-heading" className="font-semibold">Avstämning av skickade fakturor</h2>
            <p className="mt-1" role="status">
              {dispatchPeriod.unavailable ? adminProblem('GX-BILLING-03', 'Avstämningen kunde inte läsas. Försök igen.')
                : dispatchPeriod.receipt?.reopened ? 'Fakturaperioden har öppnats igen.'
                  : dispatchPeriod.receipt?.failed ? 'Senaste avstämningen kunde inte slutföras. Ett nytt försök är planerat.'
                  : dispatchPeriod.receipt?.companyInactive ? 'Avstämningen väntar tills bolaget är aktivt.'
                    : dispatchPeriod.receipt?.status === 'superseded' ? 'En senare periodändring har företräde.'
                    : dispatchPeriod.receipt?.status === 'pending' ? 'Perioden väntar på verifierade leveranskvitton.'
                      : 'Fakturaperioden låstes vid avstämningen.'}
            </p>
          </section>
        ) : null}

        {stoppedFileId ? (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            Fakturafil {stoppedFileId} stoppades före överlämning:{heldFromFile > 0 || correctedInFile === 0
              ? ` ${heldFromFile} ${heldFromFile === 1 ? 'faktura omfattas' : 'fakturor omfattas'} av en begränsning av behandling (GDPR art. 18) och spärrades för granskning.` : ''}
            {correctedInFile > 0 ? ` ${correctedInFile} ${correctedInFile === 1 ? 'faktura' : 'fakturor'} har rättade mätvärden och hålls utanför nya filer. Vad som behöver göras står under Rättade mätvärden och i uppgiften.` : ''}
            {' '}Filen lämnas inte ut.
            {params.file ? ' En ny fil med övriga fakturor har skapats (visas nedan); inga fakturor har skickats om.' : ' Övriga fakturor kan läggas i en ny fil.'}
          </p>
        ) : heldFromFile > 0 && receipt?.file ? (
          <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            Fakturafilen innehåller {receipt.file.row_count} fakturor. {heldFromFile} {heldFromFile === 1 ? 'faktura spärrades' : 'fakturor spärrades'} för granskning
            (GDPR art. 18) och ingår inte i filen.
          </p>
        ) : null}
        {releasedHolds > 0 || stillRestricted > 0 || params.release_error ? (
          <p role="status" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
            {params.release_error ? adminProblem('GX-BILLING-04', 'Fakturan kunde inte släppas. Försök igen.', 'verify')
              : `Släppta för export: ${releasedHolds}.${stillRestricted > 0 ? ` Fortfarande begränsade: ${stillRestricted}.` : ''}`}
          </p>
        ) : null}
        {restrictedHolds !== undefined ? (
          <RestrictedInvoiceHolds holds={restrictedHolds} billingMonth={selectedMonth} canRelease={canExport} />
        ) : null}

        {correctedHolds !== undefined ? <CorrectedInvoiceHolds holds={correctedHolds} /> : null}

        {typeof params.handoff_error === 'string' ? (
          <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900">{invoiceFileHandoffMessage(params.handoff_error)}</p>
        ) : null}

        {receipt?.file ? (
          <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900" aria-labelledby="invoice-file-receipt-heading">
            <h2 id="invoice-file-receipt-heading" className="font-semibold">{isLegacyArchive ? 'Äldre fakturafil' : 'Arkiverad fakturafil'}</h2>
            <p className="mt-1">
              {receipt.file.billing_month} · {receipt.file.row_count} fakturor{receipt.file.environment === 'test' ? ' · test' : ''}
            </p>
            <p className="mt-1 break-all">Fil-ID {receipt.file.id}</p>
            <p>{handoffPending ? 'Fil skapad. Leveranskvitto saknas.' : archivedHandoff?.confirmedAt ? 'Filen är lämnad. Fakturorna räknas som skickade.' : 'Överlämning ej styrkt.'}</p>
            <div className="mt-2"><InvoiceFileHandoffControl fileId={receipt.file.id} billingMonth={receipt.file.billing_month} handoff={archivedHandoff} canChange={canExport} /></div>
            {receipt.file.handoff_recipient ? <p>Fryst mottagarkonto {receipt.file.handoff_recipient}</p> : null}
            <p className="mt-1">Kontrollsumma för fakturaraderna <code className="break-all">{receipt.file.rows_sha256}</code></p>
            {isLegacyArchive ? <p className="mt-1">När filen kan hämtas återskapas den från sparade fakturarader.</p> : null}
            <a href={`/admin/billing/invoice-files/${receipt.file.id}`} className="mt-2 inline-block font-semibold underline">Ladda ner fakturafilen</a>
          </section>
        ) : receipt ? (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            {receipt.unavailable ? adminProblem('GX-BILLING-RECEIPT-READ', 'Kvittot kunde inte hämtas just nu.', 'verify') : 'Fakturafilen hittades inte.'}
          </p>
        ) : null}

        {period ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm" aria-labelledby="invoice-file-period-heading">
            <h2 id="invoice-file-period-heading" className="font-semibold">Månadslåsning</h2>
            <p className="mt-1">{CURRENT_PERIOD_LABELS[period.currentPeriodStatus]}</p>
            <p className="mt-1" role={period.retryingAfterFailure ? 'alert' : undefined}>
              {period.retryingAfterFailure
                ? 'Senaste avstämningen kunde inte slutföras. Den väntar på ett nytt försök.'
                : period.awaitingHandoff ? 'Månadslåsningen väntar på att någon bekräftar att filen är lämnad.'
                : period.awaitingUndo ? 'Månadslåsningen väntar tills ingen fil i månaden går att ångra längre.' : RECONCILIATION_LABELS[period.status]}
            </p>
          </section>
        ) : isVersionedExport || legacyLockNotice ? (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            {legacyLockNotice
              ? 'Månadslåsningen kunde inte bekräftas efter exporten. Kontrollera fakturaperiodens status innan du fortsätter.'
              : 'Månadslåsets status kunde inte hämtas. Fakturafilen ligger kvar i arkivet.'}
          </p>
        ) : null}

        {effects ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm" aria-labelledby="invoice-file-effects-heading">
            <h2 id="invoice-file-effects-heading" className="font-semibold">Fakturans efterarbete</h2>
            <p className="mt-1" role={effects.retryingAfterFailure || effects.status === 'held' ? 'alert' : undefined}>
              {effects.retryingAfterFailure
                ? 'Äldre exportstatus kunde inte uppdateras. Den väntar på ett nytt försök.'
                : EXPORT_EFFECTS_LABELS[effects.status]}
            </p>
            <p className="mt-1">{effects.expectedEventCount ? `Sparade fakturahändelser ${effects.eventCount} av ${effects.expectedEventCount}.` : 'Testfil: inga händelser skickas till bolagets system.'}</p>
            {effects.missingFanoutCount > 0 ? (
              <p role="alert" className="mt-1">
                Köpost saknas för {effects.missingFanoutCount} {effects.missingFanoutCount === 1 ? 'fakturahändelse' : 'fakturahändelser'}.
              </p>
            ) : null}
          </section>
        ) : isVersionedExport && !handoffPending ? (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            {adminProblem('GX-BILLING-05', 'Fakturans efterarbete kunde inte läsas.')}
          </p>
        ) : null}

        {companyId && (fileMode || invoiceFiles.length > 0 || invoiceFilesUnavailable) ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="invoice-file-heading">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h2 id="invoice-file-heading" className="font-semibold text-slate-950">{!fileMode ? 'Fakturafiler' : fileProvider === 'nordfin' ? 'Fakturafil till Nordfin' : 'Fakturafil till fakturaleverantör'}</h2>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
                  {!fileMode ? 'Bolaget skapar inte längre fakturafiler. Tidigare filer finns kvar här.' : fileIntents?.some(part => part.includesGroups)
                    ? 'Valda fakturor sparas i ett neutralt underlag. Överlämning och leveransstatus kräver ett separat kvitto.'
                    : 'Godkända fakturor läggs i en fil som du läser in hos fakturaleverantören. Varje fil kan laddas ner igen med samma innehåll.'}
                </p>
                {fileEnvironment === 'test' ? <p className="mt-2 text-xs font-semibold text-amber-700">Testmiljö: filen är märkt för test.</p> : null}
                {fileIntents ? (
                  <p className="mt-2 text-sm text-slate-700">
                    Omfattar bolagets alla valda fakturor för {selectedMonth} · miljö: {fileEnvironment === 'production' ? 'produktion' : 'test'} · mottagare: {fileProvider === 'nordfin' ? 'Nordfin' : 'fakturaleverantör'} · {fileIntents.reduce((total, part) => total + part.count, 0)} underlag
                  </p>
                ) : null}
                {fileMode && customerFilter ? (
                  <p className="mt-2 text-sm text-slate-700">
                    Fakturafilen gäller hela bolagets månad, inte bara vald kund.{' '}
                    <Link href={`/admin/billing?month=${selectedMonth}#invoice-file-heading`} className="underline">Skapa den från månadsöversikten</Link>
                  </p>
                ) : null}
              </div>
              {fileIntents ? <div className="space-y-3">
                {fileIntents.length > 1 ? <p className="max-w-md text-sm text-slate-700">
                  Månadens fakturor är uppdelade i {fileIntents.length} filer med högst 1 000 underlag per fil. Skapa en fil i taget. När sidan laddas om visas bara återstående underlag. Inget skickas automatiskt.
                </p> : null}
                {fileIntents.map((fileIntent, index) => <form key={fileIntent.intentId} action="/admin/billing/invoice-files/create" method="post">
                <input type="hidden" name="billing_month" value={selectedMonth} />
                <input type="hidden" name="export_intent_v2" value={fileIntent.token} />
                <input type="hidden" name="export_receipt_v2" value={fileIntent.intentId} />
                <button
                  disabled={fileIntent.count === 0}
                  className="h-11 rounded-xl bg-slate-950 px-5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {fileIntents.length > 1
                    ? `Skapa fil ${index + 1} av ${fileIntents.length}${fileIntent.includesGroups ? ' · neutral fil' : ''}`
                    : fileIntent.includesGroups ? 'Skapa neutral månadsfil' : 'Skapa fakturafil'} ({fileIntent.count} valda)
                </button>
              </form>)}
              </div> : fileMode && !canExport && !customerFilter ? <p className="text-sm text-slate-600">Läsbehörighet. En behörig handläggare behöver skapa fakturafilen.</p> : null}
            </div>
            {fileMode && providerSelection?.invoice_export_enabled !== true ? (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Aktivera utskick under <Link href="/admin/billing/integrations" className="underline">Fakturering → Integrationer</Link> innan filer kan skapas.</p>
            ) : null}
            {filePreviewError ? (
              <p role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{filePreviewError}</p>
            ) : null}
            {!receipt?.file && params.file_error ? (
              <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{adminProblem('GX-BILLING-FILE', FILE_ERRORS[params.file_error] ?? 'Fakturafilen kunde inte skapas.', 'verify')}</p>
            ) : null}
            {invoiceFilesUnavailable ? (
              <p role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                {adminProblem('GX-BILLING-06', 'Tidigare fakturafiler kunde inte läsas.')}{' '}
                <Link href={`/admin/billing?month=${selectedMonth}${customerFilter ? `&customer=${encodeURIComponent(customerFilter)}` : ''}`} className="underline">Försök igen</Link>
              </p>
            ) : null}
            {invoiceFiles.length > 0 ? (
              <details open={Boolean(receipt?.file)} className="mt-4 text-sm">
                <summary className="cursor-pointer font-semibold text-slate-800">Tidigare fakturafiler ({invoiceFiles.length})</summary>
                {!canDownloadFiles ? (
                  <p className="mt-2 text-sm text-slate-600">Nedladdning kräver exportbehörighet.</p>
                ) : null}
              <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
                {invoiceFiles.map((file) => (
                  <li key={file.id} className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${receipt?.file?.id === file.id ? 'bg-emerald-50/60' : ''}`}>
                    <span>
                      <span className="font-semibold text-slate-900">{file.billing_month}</span>
                      <span className="ml-2 text-slate-600">{file.row_count} fakturor · {money(Number(file.total_inc_vat))}</span>
                      <span className="ml-2 text-xs text-slate-500">{new Date(file.created_at).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' })}{file.environment === 'test' ? ' · test' : ''}</span>
                      {file.artifact_archive_version === null ? <span className="ml-2 text-xs text-slate-600">Äldre format</span> : null}
                    </span>
                    <InvoiceFileHandoffControl fileId={file.id} billingMonth={file.billing_month} handoff={handoffOf(file.id)} canChange={canExport} />
                    {canDownloadFiles ? (
                      <AdminActionsMenu label="Ladda ner" ariaLabel={`Ladda ner fakturafil för ${file.billing_month}`}>
                        {(file.preparation_kind === 'mixed_neutral_v1' ? (['json'] as const) : file.provider === 'nordfin' ? (['nordfin_xml', 'xlsx', 'csv'] as const) : (['csv', 'xlsx', 'json'] as const)).map((format) => (
                          <a key={format} href={`/admin/billing/invoice-files/${file.id}?format=${format}`} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50">
                            {format === 'xlsx' ? 'Excel' : format === 'nordfin_xml' ? 'Nordfin XML' : format.toUpperCase()}
                          </a>
                        ))}
                      </AdminActionsMenu>
                    ) : null}
                  </li>
                ))}
              </ul>
              </details>
            ) : null}
          </section>
        ) : null}

        <section className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-wrap items-end gap-3">
            <form method="get" className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-sm font-medium text-slate-700">
                Fakturamånad
                <input
                  type="month"
                  name="month"
                  defaultValue={selectedMonth}
                  className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-slate-500"
                />
              </label>
              {customerFilter ? <input type="hidden" name="customer" value={customerFilter} /> : null}
              <button className="h-10 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">Visa</button>
            </form>
            {customerFilter ? (
              <Link href={`/admin/billing?month=${selectedMonth}`} className="h-10 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                Visa alla kunder
              </Link>
            ) : null}
          </div>

          {canExport && companyId && !customerFilter && activePath ? (
            <div className="flex flex-wrap items-end gap-3">
              <form action={prepareInvoiceDraftsAction}>
                <input type="hidden" name="billing_month" value={selectedMonth} />
                <input type="hidden" name="expected_company_id" value={companyId} />
                <input type="hidden" name="expected_actor_user_id" value={admin.userId} />
                <input type="hidden" name="expected_provider" value={providerSelection?.invoice_export_target_system ?? ''} />
                <input type="hidden" name="expected_environment" value={providerSelection?.billing_provider_environment ?? ''} />
                <button className="h-11 rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-800 hover:bg-slate-50">Uppdatera fakturaunderlag</button>
              </form>
              {approvalSelection && batchCount > 0 ? (
                <form action={approveAndSendReadyInvoicesAction}>
                  <input type="hidden" name="billing_month" value={selectedMonth} />
                  <input type="hidden" name="expected_company_id" value={companyId} />
                  <input type="hidden" name="expected_actor_user_id" value={admin.userId} />
                  <input type="hidden" name="expected_provider" value={providerSelection?.invoice_export_target_system ?? ''} />
                  <input type="hidden" name="expected_environment" value={providerSelection?.billing_provider_environment ?? ''} />
                  <input type="hidden" name="approval_selection_sha256" value={approvalSelection.sha256} />
                  <button className="h-11 rounded-xl bg-slate-950 px-5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800">
                    {fileMode ? `Godkänn ${batchCount} klara fakturor` : `Godkänn och skicka ${batchCount} klara fakturor`}
                  </button>
                </form>
              ) : null}
              {!approvalSelection ? <p role="alert" className="text-sm text-amber-900">{adminProblem('GX-BILLING-07', 'Urvalet för godkännande kunde inte läsas. Ladda om sidan.')}</p> : null}
            </div>
          ) : null}
        </section>

        {!customerFilter ? (
          <section className="grid grid-cols-2 gap-2 xl:grid-cols-5">
            {[
              ['Klara för granskning', readyCount, 'Kan öppnas och kontrolleras innan utskick.'],
              ['Flaggade', flaggedCount, missingMeterCount ? `${missingMeterCount} saknar kompletta mätvärden.` : 'Kräver åtgärd före fakturering.'],
              ['Godkända beräkningar', approvedCount, 'Räknas oavsett leveransstatus.'],
              ['Filskapade', fileCreatedCount, 'Sparade i fakturafil. Överlämning följs upp separat.'],
              ['Skickade', sentCount, 'Bekräftade av fakturapartnern.'],
            ].map(([label, count, help]) => (
              <div key={String(label)} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between gap-3"><p className="text-sm font-medium text-slate-600">{label}</p><p className="text-2xl font-semibold text-slate-950">{count}</p></div>
                <p className="mt-1 text-xs leading-5 text-slate-600">{help}</p>
              </div>
            ))}
          </section>
        ) : null}

        {companyId ? <ConsolidatedInvoiceReview
          companyId={companyId} billingMonth={selectedMonth} customerId={customerFilter}
          afterInvoiceId={params.group_after} canApprove={canApproveGroupInvoices}
          paymentPeriod={readPaymentPeriodNotice(params)}
          feeLockedInvoiceId={typeof params.fee_invoice === 'string' ? params.fee_invoice.toLowerCase() : null}
          canPrepareCorrection={canApproveGroupInvoices && canDownloadFiles && user?.id === admin.userId}
        /> : null}

        <section id="fakturaunderlag" className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="font-semibold text-slate-950">{customerFilter ? 'Kundens fakturor' : `Kunder · ${selectedMonth}`}</h2>
              <p className="mt-1 text-xs text-slate-500">Flaggade kunder skickas aldrig med i batchen.</p>
            </div>
            <AdminActionsMenu label="Inställningar">
              <Link href="/admin/billing/integrations" className="hover:text-slate-950">Teknisk integration</Link>
            </AdminActionsMenu>
          </div>

          <InvoiceReviewNavigation {...navigation} month={selectedMonth} customer={customerFilter} />
          {rows.length === 0 ? (
            <div className="px-5 py-12 text-center text-sm text-slate-500">Inga faktureringsunderlag finns för urvalet ännu.</div>
          ) : (
            <div className="min-w-0">
              <table className="w-full table-fixed text-left text-sm [&_td]:min-w-0 [&_td]:break-words max-xl:[&_tr]:grid max-xl:[&_tr]:grid-cols-2 max-xl:[&_td]:px-4 max-xl:[&_td]:py-2 max-xl:[&_tbody_tr]:p-2">
                <thead className="sr-only bg-slate-50 text-xs uppercase tracking-wide text-slate-600 xl:not-sr-only xl:table-header-group">
                  <tr>
                    <th className="px-5 py-3 font-semibold">Kund</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Avtal</th>
                    <th className="px-4 py-3 font-semibold">Elområde</th>
                    <th className="px-4 py-3 text-right font-semibold">Förbrukning</th>
                    <th className="px-4 py-3 text-right font-semibold">Att fakturera</th>
                    <th className="px-5 py-3 text-right font-semibold">Granska</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row) => (
                    <tr key={row.underlayId} className="align-top hover:bg-slate-50/60">
                      <td className="px-5 py-4">
                        <Link href={`/admin/customers/${row.customerId}?tab=billing-metering`} className="font-semibold text-slate-950 hover:underline">{row.customerName}</Link>
                        <div className="mt-1 text-xs text-slate-500">{row.customerNumber ?? 'Kundnummer saknas'}</div>
                      </td>
                      <td className="px-4 py-4">
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${statusStyle[row.status]}`}>{row.statusLabel}</span>
                        {row.hasApprovedCalculation && row.status !== 'approved' ? <p className="mt-1 text-xs text-slate-700">Granskning: Godkänd</p> : null}
                        {row.blocker ? <p className="mt-2 max-w-xs text-xs leading-5 text-amber-900">{row.blocker}</p> : null}
                        {row.competingDrafts?.length ? (
                          <ul className="mt-2 space-y-1 text-xs" aria-label="Utkast från annan fakturaväg">
                            {row.competingDrafts.map(draft => (
                              <li key={draft.invoiceExportItemId}>
                                <Link href={`/admin/billing/invoices/${draft.invoiceExportItemId}#reservation`} className="font-medium underline">
                                  Granska utkast via {draft.provider ?? 'okänd leverantör'} ({draft.environment ?? 'okänd miljö'})
                                </Link>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {row.edielSourceNeedsReview || edielSourceReviews?.has(row.underlayId) ? (
                          <p className="mt-2 max-w-xs text-xs leading-5 text-amber-900">
                            Mätvärdenas Ediel-källa behöver granskas innan underlaget kan faktureras.
                          </p>
                        ) : null}
                        {scope.isPlatformAdmin && edielSourceReviews?.get(row.underlayId) ? (
                          <Link href={`/admin/ediel/messages/${edielSourceReviews.get(row.underlayId)}`} className="mt-2 inline-block text-xs font-medium underline">
                            Granska Ediel-originalet
                          </Link>
                        ) : null}
                      </td>
                      <td className="px-4 py-4 text-slate-700"><span className="mb-1 block text-xs font-medium text-slate-600 xl:hidden">Avtal</span>{productLabel(row.contractType, row.contractName)}</td>
                      <td className="px-4 py-4 font-medium text-slate-700"><span className="mb-1 block text-xs font-medium text-slate-600 xl:hidden">Elområde</span>{row.priceArea ?? '—'}</td>
                      <td className="px-4 py-4 tabular-nums text-slate-700 xl:text-right"><span className="mb-1 block text-xs font-medium text-slate-600 xl:hidden">Förbrukning</span>{quantity(row.totalKwh)}</td>
                      <td className="px-4 py-4 font-semibold tabular-nums text-slate-950 xl:text-right"><span className="mb-1 block text-xs font-medium text-slate-600 xl:hidden">Att fakturera</span>{money(row.amountToPay ?? row.amountIncVat)}{row.amountToPay == null ? null : <span className="block text-xs font-normal text-slate-600">{row.amountToPay === 0 ? 'Reglerad med produktion' : 'Efter produktion'}, el {money(row.amountIncVat)}</span>}</td>
                      <td className="px-5 py-4 text-right">
                        {row.invoiceExportItemId ? (
                          <Link href={`/admin/billing/invoices/${row.invoiceExportItemId}${row.reservationReview ? '#reservation' : ''}`} className="inline-flex rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50">{row.reservationReview ? 'Stäm av reservation' : 'Visa faktura'}</Link>
                        ) : (
                          <span className="text-xs text-slate-400">Ej klar</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
