// app/admin/operations/integrity/page.tsx
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import { getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { getCustomers } from '@/lib/customers/getCustomers'
import type { ReactNode } from 'react'
import { loadOperationsIntegrityData } from '@/lib/operations/integrityData'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { getBillingExportReadiness } from '@/lib/operations/controlTower'
import {
 runBulkQueueMissingBillingUnderlaysFromIntegrityAction,
 runBulkQueueMissingMeterValuesFromIntegrityAction,
 runBulkQueueReadyBillingExportsFromIntegrityAction,
 runBulkQueueReadySupplierSwitchesFromIntegrityAction,
} from './actions'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type {
 BillingUnderlayRow,
 GridOwnerDataRequestRow,
 MeteringValueRow,
 PartnerExportRow,
} from '@/lib/cis/types'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'
import type {
 PowerOfAttorneyRow,
 SupplierSwitchRequestRow,
} from '@/lib/operations/types'

export const dynamic = 'force-dynamic'

type DashboardRow = {
 customerId: string
 customerName: string
 customerType: string | null
 customerStatus: string | null
 email: string | null
 phone: string | null
 reason: string
 hint?: string
 customerHref: string
 workspaceHref: string
 workspaceLabel: string
 detailHref?: string
 detailLabel?: string
}

type QueueCardProps = {
 title: string
 count: number
 description: string
 href: string
 tone?: 'neutral' | 'danger' | 'warning' | 'info' | 'success'
}

type QueueSectionProps = {
 id: string
 title: string
 subtitle: string
 rows: DashboardRow[]
 emptyText: string
 workspaceHref: string
 workspaceLabel: string
 workspaceDescription: string
 bulkAction?: {
 label: string
 description: string
 form: ReactNode
 }
}

type PageProps = {
 searchParams: Promise<{
 status?: string
 action?: string
 period?: string
 message?: string
 createdCount?: string
 skippedCount?: string
 candidateCount?: string
 batchKey?: string
 }>
}

function QueueCard({
 title,
 count,
 description,
 href,
 tone = 'neutral',
}: QueueCardProps) {
 const toneClass =
 tone === 'danger'
 ? 'border-red-200 bg-red-50/70 '
 : tone === 'warning'
 ? 'border-amber-200 bg-amber-50/70 '
 : tone === 'info'
 ? 'border-emerald-200 bg-emerald-50/70 '
 : tone === 'success'
 ? 'border-emerald-200 bg-emerald-50/70 '
 : 'border-slate-200 bg-white '

 return (
 <Link
 href={href}
 className={`block rounded-3xl border p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${toneClass}`}
 >
 <div className="flex items-start justify-between gap-4">
 <div>
 <p className="text-sm font-medium text-slate-700 ">
 {title}
 </p>
 <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-950 ">
 {count}
 </p>
 </div>

 <span className="rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 ">
 Öppna
 </span>
 </div>

 <p className="mt-3 text-sm text-slate-700 ">
 {description}
 </p>
 </Link>
 )
}

function BulkActionButton({
 action,
 hiddenFields,
 label,
 chooseEdielEnvironment = false,
 variant = 'dark',
}: {
 action: (formData: FormData) => Promise<void>
 hiddenFields?: Array<{ name: string; value: string }>
 label: string
 chooseEdielEnvironment?: boolean
 variant?: 'dark' | 'warning' | 'success' | 'neutral'
}) {
 const className =
 variant === 'warning'
 ? 'rounded-2xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700'
 : variant === 'success'
 ? 'rounded-2xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700'
 : variant === 'neutral'
 ? 'rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 '
 : 'rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 '

 return (
 <form action={action}>
 {chooseEdielEnvironment && (
 <label>
 Ediel-miljö
 <select name="ediel_environment" required defaultValue="">
 <option value="" disabled>Välj miljö</option>
 <option value="test">Test</option>
 <option value="production">Produktion</option>
 </select>
 </label>
 )}
 {hiddenFields?.map((field) => (
 <input
 key={`${field.name}:${field.value}`}
 type="hidden"
 name={field.name}
 value={field.value}
 />
 ))}
 <button className={className}>{label}</button>
 </form>
 )
}

function previousMonthPeriod(): { label: string; start: string; end: string } {
 const now = new Date()
 const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
 const year = prev.getUTCFullYear()
 const month = prev.getUTCMonth()
 const start = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
 const end = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10)
 const label = `${year}-${String(month + 1).padStart(2, '0')}`

 return { label, start, end }
}

function customerDisplayName(
 customer: Awaited<ReturnType<typeof getCustomers>>[number]
): string {
 return (
 customer.full_name ??
 customer.company_name ??
 [customer.first_name, customer.last_name].filter(Boolean).join(' ').trim() ??
 'Kund'
 )
}

function isTerminalSwitchStatus(status: SupplierSwitchRequestRow['status']): boolean {
 return ['completed', 'failed', 'rejected'].includes(status)
}

function FeedbackBanner({
 status,
 action,
 period,
 message,
 createdCount,
 skippedCount,
 candidateCount,
 batchKey,
}: {
 status: string | undefined
 action: string | undefined
 period: string | undefined
 message: string | undefined
 createdCount: string | undefined
 skippedCount: string | undefined
 candidateCount: string | undefined
 batchKey: string | undefined
}) {
 if (!status || !action) return null

 const actionLabelMap: Record<string, string> = {
 bulk_queue_missing_meter_values: 'Köa saknade mätvärden',
 bulk_queue_missing_billing_underlays: 'Köa saknade billing-underlag',
 bulk_queue_ready_supplier_switches: 'Köa redo switchar',
 bulk_queue_ready_billing_exports: 'Skapa redo exportkörning',
 }

 const actionLabel = actionLabelMap[action] ?? action
 const periodLabel = period ? ` för ${period}` : ''

 const created = createdCount ? Number(createdCount) : null
 const skipped = skippedCount ? Number(skippedCount) : null
 const candidates = candidateCount ? Number(candidateCount) : null

 if (status === 'success') {
 return (
 <section className="rounded-3xl border border-emerald-200 bg-emerald-50 px-6 py-5 shadow-sm ">
 <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
 <div>
 <h2 className="text-base font-semibold text-emerald-900 ">
 Åtgärden kördes klart
 </h2>
 <p className="mt-1 text-sm text-emerald-800 ">
 {actionLabel}
 {periodLabel} har körts.
 </p>

 <div className="mt-3 flex flex-wrap gap-2 text-xs">
 {typeof created === 'number' ? (
 <span className="rounded-full border border-emerald-300 px-3 py-1 text-emerald-900 ">
 Skapade: {created}
 </span>
 ) : null}
 {typeof skipped === 'number' ? (
 <span className="rounded-full border border-emerald-300 px-3 py-1 text-emerald-900 ">
 Hoppade över: {skipped}
 </span>
 ) : null}
 {typeof candidates === 'number' ? (
 <span className="rounded-full border border-emerald-300 px-3 py-1 text-emerald-900 ">
 Kandidater: {candidates}
 </span>
 ) : null}
 {batchKey ? (
 <span className="rounded-full border border-emerald-300 px-3 py-1 font-mono text-emerald-900 ">
 Körning: {batchKey}
 </span>
 ) : null}
 </div>
 </div>

 <div className="flex flex-wrap gap-3">
 <Link
 href="/admin/outbound"
 className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
 >
 Visa utskick
 </Link>
 <Link
 href="/admin/operations"
 className="rounded-2xl border border-emerald-300 px-4 py-2.5 text-sm font-semibold text-emerald-900 hover:bg-emerald-100 "
 >
 Öppna operations
 </Link>
 </div>
 </div>
 </section>
 )
 }

 return (
 <section className="rounded-3xl border border-red-200 bg-red-50 px-6 py-5 shadow-sm ">
 <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
 <div>
 <h2 className="text-base font-semibold text-red-900 ">
 Åtgärden misslyckades
 </h2>
 <p className="mt-1 text-sm text-red-800 ">
 {actionLabel}
 {periodLabel} gick inte igenom.
 </p>
 {message ? (
 <p className="mt-2 text-sm text-red-700 ">
 Felmeddelande: {message}
 </p>
 ) : null}
 </div>

 <div className="flex flex-wrap gap-3">
 <Link
 href="/admin/billing"
 className="rounded-2xl border border-red-300 px-4 py-2.5 text-sm font-semibold text-red-900 hover:bg-red-100 "
 >
 Öppna billing
 </Link>
 <Link
 href="/admin/outbound"
 className="rounded-2xl bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800"
 >
 Visa utskick
 </Link>
 </div>
 </div>
 </section>
 )
}

type IntegrityAccess = {
 switches: boolean
 meterValues: boolean
 billingUnderlays: boolean
 partnerExports: boolean
 queueSwitches: boolean
 queueMeterValues: boolean
 queueBillingUnderlays: boolean
 queueExports: boolean
}

function ActionStrip({
 period,
 access,
}: {
 period: { label: string; start: string; end: string }
 access: IntegrityAccess
}) {
 const links = [
 { href: '/admin/operations/switches?stage=blocked', label: 'Blockerade leverantörsbyten', show: access.switches },
 { href: '/admin/operations/switches?requestType=switch', label: 'Alla öppna byten', show: access.switches },
 { href: '/admin/operations/switches?requestType=move_in', label: 'Inflyttningar', show: access.switches },
 { href: '/admin/operations/switches?requestType=move_out_takeover', label: 'Utflyttningar', show: access.switches },
 { href: `/admin/outbound/missing-meter-values?period=${period.label}`, label: 'Saknade mätvärden', show: access.meterValues },
 { href: `/admin/outbound/missing-billing-underlays?period=${period.label}`, label: 'Saknade fakturaunderlag', show: access.billingUnderlays },
 { href: '/admin/partner-exports', label: 'Exporter till fakturapartner', show: access.partnerExports },
 { href: '/admin/operations/ready-to-execute', label: 'Redo att köra', show: access.switches },
 ].filter((link) => link.show)
 const hasBulkActions = access.queueMeterValues || access.queueBillingUnderlays || access.queueSwitches || access.queueExports
 return (
 <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
 <div>
 <h2 className="text-lg font-semibold text-slate-950 ">
 Snabbvägar{hasBulkActions ? ' och massåtgärder' : ''}
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 {hasBulkActions
 ? 'Hoppa direkt till rätt kö eller kör massåtgärder utan att lämna sidan.'
 : 'Hoppa direkt till rätt kö.'}
 </p>
 </div>

 <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700 ">
 Aktiv kontrollperiod: <strong>{period.label}</strong>
 </div>
 </div>

 {links.length > 0 ? (
 <div className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
 {links.map((link) => (
 <Link
 key={link.href}
 href={link.href}
 className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4 text-sm font-semibold text-slate-900 transition hover:bg-slate-100 "
 >
 {link.label}
 </Link>
 ))}
 </div>
 ) : null}

 {hasBulkActions ? (
 <div className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
 {access.queueMeterValues ? (
 <BulkActionButton
 action={runBulkQueueMissingMeterValuesFromIntegrityAction}
 chooseEdielEnvironment
 hiddenFields={[{ name: 'period_month', value: period.label }]}
 label={`Köa saknade mätvärden ${period.label}`}
 variant="warning"
 />
 ) : null}

 {access.queueBillingUnderlays ? (
 <BulkActionButton
 action={runBulkQueueMissingBillingUnderlaysFromIntegrityAction}
 hiddenFields={[{ name: 'period_month', value: period.label }]}
 label={`Köa fakturaunderlag ${period.label}`}
 variant="warning"
 />
 ) : null}

 {access.queueSwitches ? (
 <form action={runBulkQueueReadySupplierSwitchesFromIntegrityAction}>
 <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 ">
 Köa alla klara leverantörsbyten
 </button>
 </form>
 ) : null}

 {access.queueExports ? (
 <BulkActionButton
 action={runBulkQueueReadyBillingExportsFromIntegrityAction}
 hiddenFields={[{ name: 'period_month', value: period.label }]}
 label={`Skapa exportkörning ${period.label}`}
 variant="success"
 />
 ) : null}
 </div>
 ) : null}
 </section>
 )
}

function QueueSection({
 id,
 title,
 subtitle,
 rows,
 emptyText,
 workspaceHref,
 workspaceLabel,
 workspaceDescription,
 bulkAction,
}: QueueSectionProps) {
 return (
 <section
 id={id}
 className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm "
 >
 <div className="border-b border-slate-200 px-6 py-5 ">
 <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
 <div>
 <h2 className="text-lg font-semibold text-slate-950 ">
 {title}
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 {subtitle}
 </p>
 </div>

 <div className="flex flex-wrap gap-3">
 <Link
 href={workspaceHref}
 className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 "
 >
 {workspaceLabel}
 </Link>
 <Link
 href="/admin/customers/segments"
 className="rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 "
 >
 Kundsegment
 </Link>
 </div>
 </div>

 <p className="mt-3 text-xs text-slate-700 ">
 {workspaceDescription}
 </p>

 {bulkAction ? (
 <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 ">
 <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
 <div>
 <div className="text-sm font-semibold text-slate-900 ">
 {bulkAction.label}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 {bulkAction.description}
 </div>
 </div>
 <div>{bulkAction.form}</div>
 </div>
 </div>
 ) : null}
 </div>

 {rows.length === 0 ? (
 <div className="p-10 text-center text-sm text-slate-700 ">
 {emptyText}
 </div>
 ) : (
 <div className="overflow-x-auto">
 <table className="min-w-full text-sm">
 <thead className="bg-slate-50 ">
 <tr className="border-b border-slate-200 text-left ">
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Kund
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Typ / status
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Kontakt
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Orsak
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Nästa arbetsyta
 </th>
 </tr>
 </thead>
 <tbody>
 {rows.map((row) => (
 <tr
 key={`${id}:${row.customerId}:${row.reason}`}
 className="border-b border-slate-100 align-top "
 >
 <td className="px-6 py-4">
 <div className="font-medium text-slate-950 ">
 {row.customerName}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 {row.customerId}
 </div>
 </td>

 <td className="px-6 py-4 text-slate-700 ">
 <div>{row.customerType ?? '—'}</div>
 <div className="mt-1 text-xs text-slate-700 ">
 {row.customerStatus ?? '—'}
 </div>
 </td>

 <td className="px-6 py-4 text-slate-700 ">
 <div>{row.email ?? '—'}</div>
 <div className="mt-1 text-xs text-slate-700 ">
 {row.phone ?? '—'}
 </div>
 </td>

 <td className="px-6 py-4 text-slate-700 ">
 <div>{row.reason}</div>
 {row.hint ? (
 <div className="mt-1 text-xs text-slate-700 ">
 {row.hint}
 </div>
 ) : null}
 </td>

 <td className="px-6 py-4">
 <div className="flex flex-wrap gap-2">
 {row.detailHref && row.detailLabel ? (
 <Link
 href={row.detailHref}
 className="inline-flex items-center rounded-2xl border border-emerald-300 px-4 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 "
 >
 {row.detailLabel}
 </Link>
 ) : null}

 <Link
 href={row.workspaceHref}
 className="inline-flex items-center rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 "
 >
 {row.workspaceLabel}
 </Link>

 <Link
 href={row.customerHref}
 className="inline-flex items-center rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 "
 >
 Öppna kund
 </Link>
 </div>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 )}
 </section>
 )
}

export default async function AdminOperationsIntegrityPage({
 searchParams,
}: PageProps) {
 const context = await requireAdminPageKeyAccess('operations.integrity')
 const tenantScope = await resolveAdminTenantReadScope(context)
 const canRead = (key: Parameters<typeof getAdminPageRequirement>[0]) =>
 tenantScope.isPlatformAdmin || hasPermissionRequirement(context.permissions, getAdminPageRequirement(key))
 // Each bulk form is offered only when its server action would accept this user.
 const [queueSwitches, queueMeterValues, queueBillingUnderlays, queueExports] = await Promise.all([
 canPresentAdminAction(['switching.write']),
 canPresentAdminAction({ allOf: ['metering.write', 'communication.write'] }),
 canPresentAdminAction(['billing_underlay.write']),
 canPresentAdminAction(['billing_underlay.write', 'partner_exports.write']),
 ])
 const integrityAccess: IntegrityAccess = {
 switches: canRead('operations.switches'),
 meterValues: canRead('outbound.missing_meter_values'),
 billingUnderlays: canRead('outbound.missing_billing_underlays'),
 partnerExports: canRead('partner_exports.workspace'),
 queueSwitches,
 queueMeterValues,
 queueBillingUnderlays,
 queueExports,
 }
 const companyId = tenantScope.companyId

 const resolvedSearchParams = await searchParams

 const supabase = await createSupabaseServerClient()
 const {
 data: { user },
 } = await supabase.auth.getUser()

 const customers = await getCustomers({ query: '', companyId })
 const customerIds = customers.map((customer) => customer.id)

const {
 sites,
 contracts,
 switchRequests,
 dataRequests,
 billingUnderlays,
 partnerExports,
 allMeteringValues,
 meteringPoints,
 powersOfAttorney,
} = await loadOperationsIntegrityData(customerIds, companyId)

 const period = previousMonthPeriod()

 const sitesByCustomerId = new Map<string, CustomerSiteRow[]>()
 const meteringPointsBySiteId = new Map<string, MeteringPointRow[]>()
 const contractsByCustomerId = new Map<string, CustomerContractRow[]>()
 const switchesByCustomerId = new Map<string, SupplierSwitchRequestRow[]>()
 const dataRequestsByCustomerId = new Map<string, GridOwnerDataRequestRow[]>()
 const underlaysByCustomerId = new Map<string, BillingUnderlayRow[]>()
 const exportsByCustomerId = new Map<string, PartnerExportRow[]>()
 const valuesByMeteringPointId = new Map<string, MeteringValueRow[]>()
 const powersOfAttorneyByCustomerId = new Map<string, PowerOfAttorneyRow[]>()

 for (const site of sites) {
 const current = sitesByCustomerId.get(site.customer_id) ?? []
 current.push(site)
 sitesByCustomerId.set(site.customer_id, current)
 }

 for (const point of meteringPoints) {
 const current = meteringPointsBySiteId.get(point.site_id) ?? []
 current.push(point)
 meteringPointsBySiteId.set(point.site_id, current)
 }

 for (const contract of contracts) {
 const current = contractsByCustomerId.get(contract.customer_id) ?? []
 current.push(contract)
 contractsByCustomerId.set(contract.customer_id, current)
 }

 for (const request of switchRequests) {
 const current = switchesByCustomerId.get(request.customer_id) ?? []
 current.push(request)
 switchesByCustomerId.set(request.customer_id, current)
 }

 for (const request of dataRequests) {
 const current = dataRequestsByCustomerId.get(request.customer_id) ?? []
 current.push(request)
 dataRequestsByCustomerId.set(request.customer_id, current)
 }

 for (const underlay of billingUnderlays) {
 const current = underlaysByCustomerId.get(underlay.customer_id) ?? []
 current.push(underlay)
 underlaysByCustomerId.set(underlay.customer_id, current)
 }

 for (const partnerExport of partnerExports) {
 const current = exportsByCustomerId.get(partnerExport.customer_id) ?? []
 current.push(partnerExport)
 exportsByCustomerId.set(partnerExport.customer_id, current)
 }

 for (const value of allMeteringValues) {
 const current = valuesByMeteringPointId.get(value.metering_point_id) ?? []
 current.push(value)
 valuesByMeteringPointId.set(value.metering_point_id, current)
 }

for (const powerOfAttorney of powersOfAttorney) {
 const current = powersOfAttorneyByCustomerId.get(powerOfAttorney.customer_id) ?? []
 current.push(powerOfAttorney)
 powersOfAttorneyByCustomerId.set(powerOfAttorney.customer_id, current)
 }

 const mismatchRows: DashboardRow[] = []
 const waitingActivationRows: DashboardRow[] = []
 const moveRows: DashboardRow[] = []
 const switchRows: DashboardRow[] = []
 const missingMeterValuesRows: DashboardRow[] = []
 const importErrorRows: DashboardRow[] = []
 const readyForExportRows: DashboardRow[] = []

 for (const customer of customers) {
 const customerSites = sitesByCustomerId.get(customer.id) ?? []
 const customerContracts = contractsByCustomerId.get(customer.id) ?? []
 const customerSwitches = switchesByCustomerId.get(customer.id) ?? []
 const customerDataRequests = dataRequestsByCustomerId.get(customer.id) ?? []
 const customerUnderlays = underlaysByCustomerId.get(customer.id) ?? []
 const customerExports = exportsByCustomerId.get(customer.id) ?? []
 const customerPowers = powersOfAttorneyByCustomerId.get(customer.id) ?? []

 const customerHref = `/admin/customers/${customer.id}`

 const baseRow = {
 customerId: customer.id,
 customerName: customerDisplayName(customer),
 customerType: customer.customer_type,
 customerStatus: customer.status,
 email: customer.email,
 phone: customer.phone,
 customerHref,
 }

 const hasSignedOrActiveContract = customerContracts.some((contract) =>
 ['signed', 'active'].includes(contract.status)
 )

 if (hasSignedOrActiveContract && customerSites.length === 0) {
 mismatchRows.push({
 ...baseRow,
 reason: 'Kunden har signerat/aktivt avtal men saknar anläggning.',
 hint: 'Skapa site innan flödet går vidare.',
 workspaceHref: customerHref,
 workspaceLabel: 'Rätta kundkort',
 })
 }

 if (customerSites.length > 0) {
 const sitesWithoutMeteringPoint = customerSites.filter((site) => {
 const sitePoints = meteringPointsBySiteId.get(site.id) ?? []
 return sitePoints.length === 0
 })

 if (sitesWithoutMeteringPoint.length > 0) {
 mismatchRows.push({
 ...baseRow,
 reason: `${sitesWithoutMeteringPoint.length} anläggning(ar) saknar mätpunkt.`,
 hint: sitesWithoutMeteringPoint
 .map((site) => site.site_name)
 .slice(0, 3)
 .join(', '),
 workspaceHref: customerHref,
 workspaceLabel: 'Lägg till mätpunkt',
 })
 }
 }

 const readinessIssues = customerSites.flatMap((site) => {
 const readiness = evaluateSiteSwitchReadiness({
 site,
 meteringPoints: meteringPointsBySiteId.get(site.id) ?? [],
 powersOfAttorney: customerPowers,
 requireSupplyStartType: true,
 })

 if (readiness.isReady) return []

 return readiness.issues.map((issue) => ({
 siteName: site.site_name,
 title: issue.title,
 }))
 })

 if (readinessIssues.length > 0) {
 mismatchRows.push({
 ...baseRow,
 reason: "Kundens uppgifter behöver kompletteras innan leverantörsbytet kan fortsätta.",
 hint: readinessIssues
 .slice(0, 3)
 .map((issue) => `${issue.siteName}: ${issue.title}`)
 .join(' • '),
 workspaceHref: '/admin/operations/switches?stage=blocked',
 workspaceLabel: 'Öppna blockerad kö',
 })
 }

 const waitingContracts = customerContracts.filter((contract) =>
 ['pending_signature', 'signed'].includes(contract.status)
 )

 if (waitingContracts.length > 0 && customer.status !== 'active') {
 waitingActivationRows.push({
 ...baseRow,
 reason: `${waitingContracts.length} avtal väntar på aktivering eller slutsteg.`,
 hint: waitingContracts
 .slice(0, 3)
 .map((contract) => `${contract.contract_name} (${contract.status})`)
 .join(' • '),
 workspaceHref: customerHref,
 workspaceLabel: 'Öppna kund & avtal',
 })
 }

 const openMoveRequests = customerSwitches.filter(
 (request) =>
 ['move_in', 'move_out_takeover'].includes(request.request_type) &&
 !isTerminalSwitchStatus(request.status)
 )

 if (openMoveRequests.length > 0) {
 const firstMoveRequest = openMoveRequests[0]
 moveRows.push({
 ...baseRow,
 reason: `${openMoveRequests.length} öppna flyttärende(n).`,
 hint: openMoveRequests
 .slice(0, 3)
 .map((request) => `${request.request_type} • ${request.status}`)
 .join(' • '),
 workspaceHref: `/admin/operations/switches/${firstMoveRequest.id}`,
 workspaceLabel: "Visa leverantörsbyte",
 detailHref: customerHref,
 detailLabel: 'Öppna kundkort',
 })
 }

 const openSwitchRequests = customerSwitches.filter(
 (request) => request.request_type === 'switch' && !isTerminalSwitchStatus(request.status)
 )

 if (openSwitchRequests.length > 0) {
 const firstSwitchRequest = openSwitchRequests[0]
 switchRows.push({
 ...baseRow,
 reason: `${openSwitchRequests.length} öppna leverantörsbyte(n).`,
 hint: openSwitchRequests
 .slice(0, 3)
 .map((request) => `${request.status}`)
 .join(' • '),
 workspaceHref: `/admin/operations/switches/${firstSwitchRequest.id}`,
 workspaceLabel: "Visa leverantörsbyte",
 detailHref: customerHref,
 detailLabel: 'Öppna kundkort',
 })
 }

 const missingMeterValuePoints = customerSites.flatMap((site) => {
 const sitePoints = meteringPointsBySiteId.get(site.id) ?? []

 return sitePoints.filter((point) => {
 const values = valuesByMeteringPointId.get(point.id) ?? []

 const hasValueInPeriod = values.some((value) => {
 const periodStart = value.period_start ?? ''
 const periodEnd = value.period_end ?? ''

 return (
 (periodStart && periodStart >= period.start && periodStart <= period.end) ||
 (periodEnd && periodEnd >= period.start && periodEnd <= period.end)
 )
 })

 return !hasValueInPeriod
 })
 })

 if (missingMeterValuePoints.length > 0) {
 const firstMeterRequest =
 customerDataRequests.find(
 (request) =>
 request.request_scope === 'meter_values' &&
 ['pending', 'sent', 'received', 'failed'].includes(request.status)
 ) ?? null

 missingMeterValuesRows.push({
 ...baseRow,
 reason: `${missingMeterValuePoints.length} mätpunkt(er) saknar mätvärden för ${period.label}.`,
 hint: missingMeterValuePoints
 .slice(0, 3)
 .map((point) => point.meter_point_id)
 .join(' • '),
 workspaceHref: firstMeterRequest
 ? `/admin/operations/grid-owner-requests/${firstMeterRequest.id}`
 : `/admin/outbound/missing-meter-values?period=${period.label}`,
 workspaceLabel: firstMeterRequest
 ? "Visa första begäran"
 : 'Öppna mätvärdeskö',
 detailHref: firstMeterRequest ? customerHref : undefined,
 detailLabel: firstMeterRequest ? 'Öppna kundkort' : undefined,
 })
 }

 const failedDataRequests = customerDataRequests.filter(
 (request) => request.status === 'failed'
 )
 const failedUnderlays = customerUnderlays.filter(
 (underlay) => underlay.status === 'failed'
 )
 const failedExports = customerExports.filter(
 (partnerExport) => partnerExport.status === 'failed'
 )

 if (
 failedDataRequests.length > 0 ||
 failedUnderlays.length > 0 ||
 failedExports.length > 0
 ) {
 const firstFailedDataRequest = failedDataRequests[0] ?? null

 importErrorRows.push({
 ...baseRow,
 reason: 'Kunden har import- eller handoff-fel.',
 hint: [
 failedDataRequests.length > 0 ? `${failedDataRequests.length} request-fel` : null,
 failedUnderlays.length > 0 ? `${failedUnderlays.length} billing-fel` : null,
 failedExports.length > 0 ? `${failedExports.length} export-fel` : null,
 ]
 .filter(Boolean)
 .join(' • '),
 workspaceHref: firstFailedDataRequest
 ? `/admin/operations/grid-owner-requests/${firstFailedDataRequest.id}`
 : customerHref,
 workspaceLabel: firstFailedDataRequest
 ? "Visa misslyckad begäran"
 : 'Felsök kundkort',
 detailHref: firstFailedDataRequest ? customerHref : undefined,
 detailLabel: firstFailedDataRequest ? 'Öppna kundkort' : undefined,
 })
 }

 const exportMap = new Map(
 customerExports
 .filter((row) => row.billing_underlay_id)
 .map((row) => [row.billing_underlay_id as string, row])
 )

 const readyUnderlays = customerUnderlays.filter((underlay) =>
 getBillingExportReadiness({
 underlay,
 existingExport: exportMap.get(underlay.id) ?? null,
 }).isReady
 )

 if (readyUnderlays.length > 0) {
 const firstReadyUnderlay = readyUnderlays[0]

 readyForExportRows.push({
 ...baseRow,
 reason: `${readyUnderlays.length} billing-underlag redo för partnerexport.`,
 hint: readyUnderlays
 .slice(0, 3)
 .map(
 (underlay) =>
 `${underlay.underlay_year ?? '—'}-${String(
 underlay.underlay_month ?? ''
 ).padStart(2, '0')}`
 )
 .join(' • '),
 workspaceHref: firstReadyUnderlay?.source_request_id
 ? `/admin/operations/grid-owner-requests/${firstReadyUnderlay.source_request_id}`
 : '/admin/partner-exports',
 workspaceLabel: firstReadyUnderlay?.source_request_id
 ? "Visa ursprunglig begäran"
 : 'Öppna exportkö',
 detailHref: firstReadyUnderlay?.source_request_id ? customerHref : undefined,
 detailLabel: firstReadyUnderlay?.source_request_id ? 'Öppna kundkort' : undefined,
 })
 }
 }

 return (
 <div className="min-h-screen">
 <AdminHeader
 title="Kunddataintegritet"
 subtitle="Samlad kontrollvy för mismatch, väntar aktiv, flytt, byte, saknade mätvärden, importfel och redo för export."
 userEmail={user?.email ?? null}
 />

 <div className="space-y-6 p-8">
 <FeedbackBanner
 status={resolvedSearchParams.status}
 action={resolvedSearchParams.action}
 period={resolvedSearchParams.period}
 message={resolvedSearchParams.message}
 createdCount={resolvedSearchParams.createdCount}
 skippedCount={resolvedSearchParams.skippedCount}
 candidateCount={resolvedSearchParams.candidateCount}
 batchKey={resolvedSearchParams.batchKey}
 />

 <ActionStrip period={period} access={integrityAccess} />

 <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
 <QueueCard
 title="Kunder med mismatch"
 count={mismatchRows.length}
 description="Kunder med ofullständiga uppgifter eller anläggningskopplingar."
 href="#mismatch"
 tone="danger"
 />
 <QueueCard
 title="Väntar aktiv"
 count={waitingActivationRows.length}
 description="Kunder med avtal i pending_signature eller signed som ännu inte är hela vägen aktiva."
 href="#waiting-activation"
 tone="warning"
 />
 <QueueCard
 title="Flytt"
 count={moveRows.length}
 description="Kunder med öppna move_in eller move_out_takeover."
 href="#moves"
 tone="info"
 />
 <QueueCard
 title="Byte"
 count={switchRows.length}
 description="Kunder med öppna leverantörsbyten."
 href="#switches"
 tone="info"
 />
 <QueueCard
 title={`Saknat mätunderlag (${period.label})`}
 count={missingMeterValuesRows.length}
 description="Kunder vars mätpunkter saknar mätvärden för föregående period."
 href="#missing-meter-values"
 tone="warning"
 />
 <QueueCard
 title="Importfel"
 count={importErrorRows.length}
 description="Kunder med failed requests, failed billing underlays eller failed partner exports."
 href="#import-errors"
 tone="danger"
 />
 <QueueCard
 title="Redo för export"
 count={readyForExportRows.length}
 description="Kunder med billing-underlag som är klara att skickas vidare till partner."
 href="#ready-for-export"
 tone="success"
 />
 <QueueCard
 title="Kundsegment"
 count={customers.length}
 description="Hoppa till kundsegment för signerat, väntar aktiv, flytt och byte."
 href="/admin/customers/segments"
 tone="neutral"
 />
 </section>

 <QueueSection
 id="mismatch"
 title="Kunder med mismatch"
 subtitle="Kunder vars avtal och anläggningsuppgifter behöver granskas."
 rows={mismatchRows}
 emptyText="Inga mismatch-kunder hittades."
 workspaceHref="/admin/operations/switches?stage=blocked"
 workspaceLabel="Öppna blockerad kö"
 workspaceDescription="Bästa första arbetsytan här är blockerade switchar eller kundkortet om site/mätpunkt saknas."
 bulkAction={integrityAccess.queueSwitches ? {
 label: "Hantera klara leverantörsbyten",
 description:
 'Köar alla redan redo supplier switches i ett svep utan att du behöver öppna varje kund för sig.',
 form: (
 <form action={runBulkQueueReadySupplierSwitchesFromIntegrityAction}>
 <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 ">
 Köa alla redo switchar
 </button>
 </form>
 ),
 } : undefined}
 />

 <QueueSection
 id="waiting-activation"
 title="Kunder som väntar aktiv"
 subtitle="Kunder med pending_signature eller signed där kundflödet ännu inte nått aktivt läge."
 rows={waitingActivationRows}
 emptyText="Inga kunder väntar på aktivering just nu."
 workspaceHref="/admin/customers/segments?segment=pending_activation"
 workspaceLabel="Öppna segmentet väntar aktiv"
 workspaceDescription="Börja i kundkortet och kontrollera avtal, switchstatus och om anläggning/mätpunkt är färdigregistrerad."
 />

 <QueueSection
 id="moves"
 title="Kunder med flytt"
 subtitle="Öppna move_in eller move_out_takeover som ännu inte är avslutade."
 rows={moveRows}
 emptyText="Inga öppna flyttärenden hittades."
 workspaceHref="/admin/operations/switches?requestType=move_in"
 workspaceLabel="Öppna flyttkö"
 workspaceDescription="Öppna leverantörsbytet för att följa ärendet. Kundens övriga uppgifter finns på kundkortet."
 />

 <QueueSection
 id="switches"
 title="Kunder med byte"
 subtitle="Öppna leverantörsbyten som fortfarande kräver uppföljning."
 rows={switchRows}
 emptyText="Inga öppna leverantörsbyten hittades."
 workspaceHref="/admin/operations/switches?requestType=switch"
 workspaceLabel="Öppna bytekö"
 workspaceDescription="Öppna raden för att följa leverantörsbytet."
 bulkAction={integrityAccess.queueSwitches ? {
 label: 'Masskö för redo byten',
 description:
 "Förbered utskick för leverantörsbyten som är klara att gå vidare.",
 form: (
 <form action={runBulkQueueReadySupplierSwitchesFromIntegrityAction}>
 <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 ">
 Köa redo byten
 </button>
 </form>
 ),
 } : undefined}
 />

 <QueueSection
 id="missing-meter-values"
 title={`Kunder med saknat mätpunktsunderlag (${period.label})`}
 subtitle="Kunder vars mätpunkter saknar registrerade mätvärden för föregående månad."
 rows={missingMeterValuesRows}
 emptyText="Alla kunder med mätpunkter har mätvärden för perioden."
 workspaceHref={`/admin/outbound/missing-meter-values?period=${period.label}`}
 workspaceLabel="Öppna mätvärdeskö"
 workspaceDescription="Öppna begäran från raden. Ärenden utan en begäran kan hanteras från kön."
 bulkAction={integrityAccess.queueMeterValues ? {
 label: `Köa saknade mätvärden för ${period.label}`,
 description:
 'Skapar bulk requests för alla saknade mätvärden i perioden utan att duplicera redan registrerat underlag.',
 form: (
 <BulkActionButton
 action={runBulkQueueMissingMeterValuesFromIntegrityAction}
 chooseEdielEnvironment
 hiddenFields={[{ name: 'period_month', value: period.label }]}
 label={`Köa mätvärden ${period.label}`}
 variant="warning"
 />
 ),
 } : undefined}
 />

 <QueueSection
 id="import-errors"
 title="Kunder med importfel"
 subtitle="Failed nätägarförfrågningar, failed billing underlays eller failed partner exports."
 rows={importErrorRows}
 emptyText="Inga importfel hittades."
 workspaceHref="/admin/operations/integrity#import-errors"
 workspaceLabel="Stanna i importfel-kön"
 workspaceDescription="Öppna den misslyckade begäran för att granska orsaken."
 />

 <QueueSection
 id="ready-for-export"
 title="Kunder redo för export"
 subtitle="Billing-underlag som är mottagna/validerade och ännu inte har aktiv partnerexport."
 rows={readyForExportRows}
 emptyText="Inga kunder är redo för export just nu."
 workspaceHref="/admin/partner-exports"
 workspaceLabel="Öppna exportkö"
 workspaceDescription="Öppna den ursprungliga begäran för att följa ärendet."
 bulkAction={integrityAccess.queueExports ? {
 label: `Skapa exportkörning för ${period.label}`,
 description:
 'Skapar partner exports för alla redo billing-underlag i vald period, men hoppar över sådant som redan har aktiv export.',
 form: (
 <BulkActionButton
 action={runBulkQueueReadyBillingExportsFromIntegrityAction}
 hiddenFields={[{ name: 'period_month', value: period.label }]}
 label={`Skapa exportkörning ${period.label}`}
 variant="success"
 />
 ),
 } : undefined}
 />

 <QueueSection
 id="missing-billing-underlays"
 title={`Saknade billing-underlag (${period.label})`}
 subtitle="Den här körningen hjälper dig att köa underlagsförfrågningar för mätpunkter som ännu inte fått faktureringsunderlag."
 rows={[]}
 emptyText={integrityAccess.queueBillingUnderlays ? "Använd knappen för att köa saknade fakturaunderlag för vald period." : "Öppna kön för saknade fakturaunderlag för att se perioden."}
 workspaceHref={`/admin/outbound/missing-billing-underlays?period=${period.label}`}
 workspaceLabel="Öppna billing-underlagskö"
 workspaceDescription="Bra när mätvärden finns men billing-underlag ännu inte kommit in från nätägaren."
 bulkAction={integrityAccess.queueBillingUnderlays ? {
 label: `Köa saknade billing-underlag för ${period.label}`,
 description:
 'Skapar bulk billing-underlagsrequests för vald period utan att duplicera redan existerande underlag.',
 form: (
 <BulkActionButton
 action={runBulkQueueMissingBillingUnderlaysFromIntegrityAction}
 hiddenFields={[{ name: 'period_month', value: period.label }]}
 label={`Köa billing-underlag ${period.label}`}
 variant="warning"
 />
 ),
 } : undefined}
 />
 </div>
 </div>
 )
}