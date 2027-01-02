import { formatSwedishTime } from '@/lib/time/swedishTime'
import { WithdrawalPreview } from './SwitchWithdrawalWarning'
import type { WithdrawalBySite } from '@/lib/customer-operations/switchWithdrawalPreview'
import Link from 'next/link'
import type { ComponentProps } from 'react'
import { GridOwnerLinkPanel } from './GridOwnerLinkPanel'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type {
  CustomerAuthorizationDocumentRow,
  PowerOfAttorneyRow,
  SupplierSwitchRequestRow,
} from '@/lib/operations/types'
import type { CustomerInfoRequestRow } from '@/lib/onboarding/infoRequests'
import CustomerOperationAutomationForm from '@/components/admin/customers/CustomerOperationAutomationForm'
import CustomerProcessTimeline from '@/components/admin/customers/CustomerProcessTimeline'
import {
  dryRunZ01RepairAction,
  repairZ01CustomerInfoRequestAction,
} from '@/app/admin/customers/[id]/business-actions'
import {
  buildCustomerCardSnapshot,
  type CustomerCardSnapshot,
} from '@/lib/customers/customerCardSnapshot'
import { meteringPointIdentityLabel } from '@/lib/customers/meteringIdentity'
import { buildCustomerCardWorkflow, type CustomerWorkflowStep } from '@/lib/customer-operations/customerCardWorkflow'
import { buildTenantCustomerCardView } from '@/lib/customer-operations/customerCardTenantView'
import type { EdielDispatchStateResult } from '@/lib/ediel/intent/dispatchState'
import type { EdielProcessNextAction } from '@/lib/ediel/operations/processNextAction'
import {
  buildCustomerBusinessActionPlan,
  buildCustomerBusinessStatusCards,
  tenantBusinessActionStatusLabel,
} from '@/lib/customer-operations/customerBusinessActions'
import { customerStatusToneClass } from '@/lib/customer-operations/customerActionRegistry'
import type { ManualRequestSummary } from '@/lib/customer-operations/manualRequestSummary'

export type Z01RepairEvent = {
  id: string
  event_type: string
  message: string | null
  payload: Record<string, unknown> | null
  created_at: string | null
}

type Props = {
  withdrawalBySite?: WithdrawalBySite
  customerId: string
  companyId?: string | null
  sites: CustomerSiteRow[]
  meteringPoints: MeteringPointRow[]
  powersOfAttorney?: PowerOfAttorneyRow[]
  documents?: CustomerAuthorizationDocumentRow[]
  infoRequests?: CustomerInfoRequestRow[]
  contracts?: CustomerContractRow[]
  switchRequests?: SupplierSwitchRequestRow[]
  snapshot?: CustomerCardSnapshot
  isPlatformAdmin?: boolean
  z01RepairEvents?: Z01RepairEvent[]
  dispatchState?: EdielDispatchStateResult | null
  processDecisions?: ReadonlyMap<string, EdielProcessNextAction> | null
  manualRequests?: ManualRequestSummary[]
  gridOwnerLink?: ComponentProps<typeof GridOwnerLinkPanel> | null
  billingUnderlays?: Array<Record<string, unknown>>
  isTestData?: boolean
  showTechnicalDiagnostics?: boolean
  /**
   * The same policy the start commands enforce on the server (masterdata.write, or platform admin).
   * Without it a ready action is shown as status only, never as a command (OPS-1811-03).
   */
  canStartOperations?: boolean
}

function recipientResolutionModeLabel(mode: string | null): string {
  switch (mode) {
    case 'real_grid_owner_contact':
      return 'Riktig nätägarkontakt'
    case 'safe_recipient_override':
      return 'Säker intern mottagare (override)'
    case 'manual_override':
      return 'Manuellt vald mottagare'
    case 'missing_contact':
      return 'Kontakt saknas'
    default:
      return 'Okänd mottagarupplösning'
  }
}

function manualRequestDate(value: string | null | undefined): string {
  if (!value) return '—'
  try {
    return formatSwedishTime(value, { dateStyle: 'medium' })
  } catch {
    return '—'
  }
}

function poaStatusLabel(status: ManualRequestSummary['poaStatus']): string {
  if (status === 'finns') return 'Fullmakt finns'
  if (status === 'utgången') return 'Fullmakt utgången'
  return 'Fullmakt saknas'
}

function pointLabel(point: MeteringPointRow | null): string {
  return meteringPointIdentityLabel(point) ?? 'Mätpunkts-ID saknas'
}

function siteLabel(site: CustomerSiteRow | null): string {
  if (!site) return 'Ingen anläggning vald'
  return `${site.site_name}${site.facility_id ? ` · ${site.facility_id}` : ''}`
}

function primaryActionTone(status: string): string {
  if (status === 'blocked') return 'border-amber-200 bg-amber-50 text-amber-950'
  if (status === 'waiting') return 'border-sky-200 bg-sky-50 text-sky-950'
  return 'border-emerald-200 bg-emerald-50 text-emerald-950'
}

function hiddenValue(value: string | null | undefined): string {
  return typeof value === 'string' ? value : ''
}

function repairEventSummary(event: Z01RepairEvent): string {
  const payload = event.payload ?? {}
  const blocker = typeof payload.blockerCode === 'string' ? payload.blockerCode : null
  const dryRun = payload.dryRun === true ? 'Torrkörning' : null
  return [dryRun, blocker, event.message].filter(Boolean).join(' · ') || 'Begäran om kunduppgifter är registrerad.'
}

function z01PayloadAny(event: Z01RepairEvent, key: string): unknown {
  const payload = event.payload ?? {}
  return payload[key]
}

function z01EventLabel(event: Z01RepairEvent): string {
  switch (event.event_type) {
    case 'z01_repair_blocked':
      return 'Blockerad'
    case 'z01_repair_failed':
      return 'Misslyckad'
    case 'z01_repair_completed':
      return 'Slutförd'
    case 'z01_dry_run_repair':
      return 'Torrkörning'
    default:
      return event.event_type || 'Z01-händelse'
  }
}

function z01EventDateLabel(value: string | null): string {
  if (!value) return 'Tid saknas'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Ogiltigt datum'
  return formatSwedishTime(date)
}

function z01EventEdielMessageLabel(event: Z01RepairEvent): string {
  const edielMessageId = z01PayloadAny(event, 'edielMessageId') ?? z01PayloadAny(event, 'ediel_message_id')
  return typeof edielMessageId === 'string' && edielMessageId.trim() ? edielMessageId.trim() : 'ej skapat'
}

export default function CustomerBusinessActionsCard({
  withdrawalBySite,
  customerId,
  companyId,
  sites,
  meteringPoints,
  powersOfAttorney = [],
  documents = [],
  infoRequests = [],
  contracts = [],
  switchRequests = [],
  snapshot: suppliedSnapshot,
  isPlatformAdmin = false,
  z01RepairEvents = [],
  dispatchState = null,
  processDecisions = null,
  manualRequests = [],
  gridOwnerLink = null,
  billingUnderlays = [],
  isTestData = false,
  showTechnicalDiagnostics = false,
  canStartOperations = false,
}: Props) {
  const snapshot =
    suppliedSnapshot ??
    buildCustomerCardSnapshot({
      sites,
      meteringPoints,
      powersOfAttorney,
      documents,
      infoRequests,
      contracts,
    })

  const workflow = buildCustomerCardWorkflow({
    customerId,
    snapshot,
    sites,
    meteringPoints,
    infoRequests,
    contracts,
    switchRequests,
    powersOfAttorney,
    manualRequests,
    isPlatformAdmin,
    dispatchState,
    processDecisions,
  })

  const actions = buildCustomerBusinessActionPlan({
    workflow,
    snapshot,
    visibility: isPlatformAdmin ? 'superadmin' : 'tenant',
  }).map(action => {
    if (!action.kind) return action
    if (!canStartOperations) {
      return { ...action, kind: undefined, description: 'Kräver behörighet att ändra kunddata. Be en handläggare med skrivbehörighet starta åtgärden.' }
    }
    const fact = action.kind === 'customer_data' ? snapshot.poaReadiness?.facility : snapshot.poaReadiness?.supplierSwitch
    const sameTarget = fact?.customerId === customerId && fact?.companyId === companyId
      && fact?.siteId === snapshot.primarySite?.id && fact?.meteringPointId === (snapshot.primaryMeteringPoint?.id ?? null)
    if (sameTarget && fact?.actorId && fact.usableNow === true) return action
    return { ...action, kind: undefined, status: 'blocked' as const,
      description: fact?.explanation ?? 'Fullmakt för vald anläggning och åtgärd behöver kontrolleras.' }
  })
  const workflowPrimaryAction = workflow.primaryAction
  const primaryAction = actions.find((action) => action.id === workflowPrimaryAction) ?? actions.find((action) => action.primary) ?? null
  const statusCards = buildCustomerBusinessStatusCards({ workflow, snapshot })
  const primarySite = snapshot.primarySite
  const primaryPoint = snapshot.primaryMeteringPoint
  const switchCompleted = switchRequests.some((request) => request.status === 'completed')
  const switchInProgress = switchRequests.some((request) =>
    ['queued', 'validated', 'ready_to_send', 'submitted', 'waiting_response', 'accepted'].includes(String(request.status ?? '')),
  )
  const billingReady = billingUnderlays.some((row) =>
    ['ready_for_invoice', 'invoiced', 'exported'].includes(String(row.invoice_readiness_status ?? row.status ?? '')),
  )
  const billingInProgress = billingUnderlays.some((row) =>
    ['draft', 'collecting', 'validated', 'ready', 'price_preview_ready'].includes(String(row.status ?? '')),
  )
  const tenantView = buildTenantCustomerCardView({
    snapshot,
    workflow,
    dispatchState,
    switchCompleted,
    switchInProgress,
    deliveryActive: switchCompleted && contracts.some((contract) => contract.status === 'active'),
    billingReady,
    billingInProgress,
  })

  // The operational customer card always uses the same six business steps.
  // Raw intent/outbox/SMTP/ACK stages only render when the separate technical
  // diagnostics mode is explicitly requested.
  const timelineSteps: CustomerWorkflowStep[] = isPlatformAdmin && showTechnicalDiagnostics
    ? workflow.workflowSteps
    : tenantView.processSteps.map((step) => ({
        id: step.id,
        label: step.label,
        explanation: step.explanation,
        status: step.status,
      }))

  const productionSafeOverride = manualRequests.some(
    (request) => request.recipientResolution?.productionSafeOverrideWarning === true,
  )

  return (
    <section className="space-y-4">
      {isPlatformAdmin && showTechnicalDiagnostics && isTestData ? (
        <div className="rounded-2xl border border-orange-300 bg-orange-50 p-4 text-sm text-orange-950">
          <p className="font-semibold">Testdata</p>
          <p className="mt-1 leading-6">
            Kunden är testdata. Den räknas inte i driften och visas inte i det vanliga kundregistret.
          </p>
        </div>
      ) : null}

      {isPlatformAdmin && showTechnicalDiagnostics && productionSafeOverride ? (
        <div className="rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-950">
          <p className="font-semibold">Produktionsutskick med säker intern mottagare</p>
          <p className="mt-1 leading-6">
            Minst en manuell nätägarbegäran i produktion skickades till en intern säker adress
            (MANUAL_GRID_OWNER_SAFE_RECIPIENT) i stället för nätägarens riktiga kontakt. Nätägaren har
            alltså INTE fått begäran.
          </p>
        </div>
      ) : null}

      <CustomerProcessTimeline
        steps={timelineSteps}
        showTechnical={isPlatformAdmin && showTechnicalDiagnostics}
      />

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">
              Nästa steg
            </p>
            <h2 className="mt-2 text-xl font-semibold text-slate-950">
              {primaryAction?.label ?? workflow.adminMessage}
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
              {primaryAction?.description ??
                workflow.nextRequiredAction ??
                'Ingen manuell åtgärd krävs just nu.'}
            </p>
            {primaryAction?.status === 'blocked' && workflow.blockerAdminMessage ? (
              <p className="mt-2 text-sm font-semibold text-amber-900">
                {workflow.blockerAdminMessage}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold text-slate-600">
              <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1">
                {siteLabel(primarySite)}
              </span>
              <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1">
                {pointLabel(primaryPoint)}
              </span>
            </div>
          </div>

          {primaryAction ? (
            <div className={`min-w-[220px] rounded-2xl border p-4 ${primaryActionTone(primaryAction.status)}`}>
              {primaryAction.kind === 'supplier_switch' && primarySite ? (
                <WithdrawalPreview preview={withdrawalBySite?.[primarySite.id]} />
              ) : null}
              {primaryAction.kind ? (
                <CustomerOperationAutomationForm
                  kind={primaryAction.kind}
                  customerId={customerId}
                  siteId={primarySite?.id}
                  meteringPointId={primaryPoint?.id}
                  idleLabel={primaryAction.label}
                  pendingLabel="Startar…"
                />
              ) : (
                <span className="inline-flex rounded-2xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-sm">
                  {tenantBusinessActionStatusLabel(primaryAction.status)}
                </span>
              )}
            </div>
          ) : null}
        </div>

        {manualRequests.length > 0 && !showTechnicalDiagnostics ? (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
            <div>
              <span className="font-semibold text-slate-950">Senaste uppgiftsbegäran:</span>{' '}
              <span className="text-slate-700">{manualRequests[0]?.statusLabel}</span>
            </div>
            {manualRequests[0]?.sentAt ? (
              <span className="text-xs font-semibold text-slate-600">Skickad {manualRequestDate(manualRequests[0].sentAt)}</span>
            ) : null}
          </div>
        ) : null}
        {gridOwnerLink && manualRequests[0] && !showTechnicalDiagnostics ? <GridOwnerLinkPanel {...gridOwnerLink} /> : null}

        {isPlatformAdmin && showTechnicalDiagnostics ? (
          <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {statusCards.map((card) => (
              <article
                key={card.id}
                className={`rounded-2xl border p-4 ${customerStatusToneClass(card.tone)}`}
              >
                <div className="text-xs font-semibold uppercase tracking-[0.14em] opacity-80">
                  {card.label}
                </div>
                <div className="mt-2 text-lg font-semibold">{card.value}</div>
                <p className="mt-2 text-xs leading-5 opacity-90">{card.description}</p>
              </article>
            ))}
          </div>
        ) : null}

        {manualRequests.length > 0 && isPlatformAdmin && showTechnicalDiagnostics ? (
          <div className="mt-6 rounded-3xl border border-slate-200 bg-slate-50 p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-600">
              Begäran till nätägare
            </p>
            <div className="mt-3 space-y-3">
              {manualRequests.map((request) => (
                <article
                  key={request.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-950">
                      {request.statusLabel}
                    </span>
                    <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
                      {request.channelLabel}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span>{poaStatusLabel(request.poaStatus)}</span>
                    {request.sentAt ? <span>Skickad: {manualRequestDate(request.sentAt)}</span> : null}
                    {request.caseReference ? <span>Ärendenummer: {request.caseReference}</span> : null}
                  </div>
                  {isPlatformAdmin && request.recipientResolution ? (
                    <div
                      className={`mt-2 rounded-xl px-3 py-2 text-xs ${
                        request.recipientResolution.productionSafeOverrideWarning
                          ? 'bg-red-50 text-red-900'
                          : 'bg-slate-50 text-slate-700'
                      }`}
                    >
                      <span className="font-semibold">
                        Mottagare: {recipientResolutionModeLabel(request.recipientResolution.mode)}
                      </span>
                      {request.recipientResolution.selectedToEmail ? (
                        <span className="ml-2">Vald: {request.recipientResolution.selectedToEmail}</span>
                      ) : null}
                      {request.recipientResolution.actualGridOwnerContactEmail &&
                      request.recipientResolution.actualGridOwnerContactEmail !== request.recipientResolution.selectedToEmail ? (
                        <span className="ml-2">
                          Nätägarens kontakt: {request.recipientResolution.actualGridOwnerContactEmail}
                        </span>
                      ) : null}
                      {request.recipientResolution.environment ? (
                        <span className="ml-2">Miljö: {request.recipientResolution.environment}</span>
                      ) : null}
                      {!request.recipientResolution.contactVerified ? (
                        <span className="ml-2">Kontakt ej verifierad</span>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          </div>
        ) : null}

        {isPlatformAdmin && showTechnicalDiagnostics && (workflow.canRunRepair || workflow.canContinueFinalization) ? (
          <div className="mt-6 rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
            <div className="flex flex-col gap-2">
              <p className="text-xs font-semibold uppercase tracking-[0.16em]">
                Tekniska åtgärder
              </p>
              <h3 className="text-lg font-semibold">
                {workflow.canContinueFinalization
                  ? 'Fortsätt begäran om kunduppgifter'
                  : 'Begäran om kunduppgifter kan fortsätta'}
              </h3>
              <p className="max-w-3xl leading-6">
                Inget skickas direkt. Begäran kontrolleras först och skickas sedan på vanligt sätt.
              </p>
            </div>

            <div className="mt-4 flex flex-wrap gap-3">
              <form action={dryRunZ01RepairAction}>
                <input type="hidden" name="company_id" value={hiddenValue(companyId)} />
                <input type="hidden" name="customer_id" value={customerId} />
                <input
                  type="hidden"
                  name="customer_info_request_id"
                  value={hiddenValue(workflow.technicalDetails.customerInfoRequestId)}
                />
                <input
                  type="hidden"
                  name="grid_owner_data_request_id"
                  value={hiddenValue(workflow.technicalDetails.gridOwnerDataRequestId)}
                />
                <input type="hidden" name="environment" value="production" />
                <button
                  type="submit"
                  className="rounded-2xl border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-950 hover:bg-amber-100"
                >
                  Granska begäran om kunduppgifter
                </button>
              </form>

              <form action={repairZ01CustomerInfoRequestAction}>
                <input type="hidden" name="company_id" value={hiddenValue(companyId)} />
                <input type="hidden" name="customer_id" value={customerId} />
                <input
                  type="hidden"
                  name="customer_info_request_id"
                  value={hiddenValue(workflow.technicalDetails.customerInfoRequestId)}
                />
                <input
                  type="hidden"
                  name="grid_owner_data_request_id"
                  value={hiddenValue(workflow.technicalDetails.gridOwnerDataRequestId)}
                />
                <input type="hidden" name="environment" value="production" />
                <button
                  type="submit"
                  className="rounded-2xl bg-amber-900 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800"
                >
                  Fortsätt begäran om kunduppgifter
                </button>
              </form>
            </div>
          </div>
        ) : null}

        {isPlatformAdmin && showTechnicalDiagnostics && z01RepairEvents.length > 0 ? (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800">
            <p className="font-semibold text-slate-950">Senaste begäran om kunduppgifter</p>
            <ul className="mt-2 space-y-2">
              {z01RepairEvents.slice(0, 3).map((event) => (
                <li key={event.id} className="rounded-xl bg-white px-3 py-2">
                  <span className="font-medium">{z01EventLabel(event)}</span>
                  <span className="ml-2 text-slate-600">{repairEventSummary(event)}</span>
                  <span className="ml-2 text-slate-500">{z01EventDateLabel(event.created_at)}</span>
                  <span className="ml-2 text-slate-500">Ediel: {z01EventEdielMessageLabel(event)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {isPlatformAdmin && showTechnicalDiagnostics ? (
          <details className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
            <summary className="cursor-pointer font-semibold text-slate-900">
              Tekniska detaljer och felsökning
            </summary>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {Object.entries(workflow.technicalDetails).map(([key, value]) =>
                value ? (
                  <div key={key} className="rounded-xl bg-white px-3 py-2 font-mono text-xs text-slate-700">
                    {key}: {value}
                  </div>
                ) : null,
              )}
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link
                href={`/admin/customers/${customerId}?tab=ediel-operations`}
                className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Öppna tekniska Ediel-detaljer
              </Link>
              <Link
                href={`/admin/customers/${customerId}?tab=data-requests`}
                className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Öppna avancerade uppgiftsärenden
              </Link>
            </div>
          </details>
        ) : null}
      </section>
    </section>
  )
}
