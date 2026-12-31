import Link from 'next/link'
import { loadMeteringBusinessData, filterMeteringBusinessRows, readMeteringCustomerCardIds, METERING_REQUEST_ROW_LIMIT } from '@/lib/admin/meteringBusinessData'
import MeteringBusinessView from '@/components/admin/customers/MeteringBusinessView'
import { isPlatformAdminContext } from '@/lib/admin/guards'
import { canOpenCustomerDetail, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { requireAdminApiAccess } from '@/lib/admin/apiGuards'
import MeteringRequalificationForm from './MeteringRequalificationForm'
import MeteringReportTimeForm from '@/components/admin/customers/MeteringReportTimeForm'
import { attachMeteringReportTimes, readReceivedQuarterReports } from '@/lib/admin/meteringReportTimes'
import ReceivedQuarterReportsPanel, { RECEIVED_QUARTER_PARAM } from '@/components/admin/customers/ReceivedQuarterReportsPanel'
import AdminDisclosurePanel from "@/components/admin/ui/AdminDisclosurePanel"
// app/admin/metering/page.tsx
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePermissionServer } from '@/lib/auth/requirePermissionServer'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import {
 listAllGridOwnerDataRequests,
 listAllMeteringValues,
} from '@/lib/cis/db'
import {
 MeteringFilterBar,
 MeteringIngestForm,
 MeteringOperationalSummary,
 MeteringRequestsSection,
 MeteringValuesTable,
} from './_components'

export const dynamic = 'force-dynamic'

type PageProps = {
 searchParams: Promise<{
 q?: string
 rapporttider?: string
 }>
}

export default async function AdminMeteringPage({ searchParams }: PageProps) {
 const [context, params] = await Promise.all([
 requirePermissionServer('metering.read'),
 searchParams,
 ])
 const query = (params.q ?? '').trim()
 const isPlatformAdmin = isPlatformAdminContext(context)

 const companyScope = await resolveAdminSelectedCompanyReadScope(context)
 const companyId = companyScope.companyId
 if (!companyId) return <main className="p-4"><h1 className="text-xl font-semibold">Mätvärden</h1><p className="mt-3 text-sm">Välj ett bolag innan mätvärden läses.</p></main>

 const requalificationPermission = { allOf: ['metering.write', 'billing_underlay.write'] }
 const checkRequalificationAccess = isPlatformAdmin || hasPermissionRequirement(context.permissions, requalificationPermission)
 const [requests, values, requalificationAccess] = await Promise.all([
 listAllGridOwnerDataRequests({
 status: 'all',
 scope: 'meter_values',
 query: isPlatformAdmin ? query : '',
 companyId,
 }),
 listAllMeteringValues({
 query: isPlatformAdmin ? query : '',
 companyId,
 }),
 checkRequalificationAccess ? requireAdminApiAccess(requalificationPermission, { companyId }) : null,
 ])
 const requalificationPanel = requalificationAccess?.guard?.userId === context.userId &&
   requalificationAccess.guard.companyId === companyId ? (
   <AdminDisclosurePanel id="metering-requalify-e66" title="Pröva ett mätvärde igen" className="mx-4 my-4 rounded-2xl border border-slate-200 bg-white p-4">
     <MeteringRequalificationForm key={companyId} />
   </AdminDisclosurePanel>
 ) : null

 // R18: received quarters of one of the company's messages with the separate report instant.
 // metering.read is required above; the read is bound to the selected company.
 const quarterMessage = (params[RECEIVED_QUARTER_PARAM] ?? '').trim() || null
 const quarterMessageValid = quarterMessage !== null && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(quarterMessage)
 const quarterRows = quarterMessageValid ? await readReceivedQuarterReports(companyId, quarterMessage) : null
 const quarterPanel = <ReceivedQuarterReportsPanel messageId={quarterMessage} rows={quarterRows} invalid={quarterMessage !== null && !quarterMessageValid} />

 // PROV.A29/R18: the separate report instant is recorded by users with metering.write.
 const canRecordReportTime = isPlatformAdmin || hasPermissionRequirement(context.permissions, { allOf: ['metering.write'] })
 const reportTimePanel = (rows: typeof values) => canRecordReportTime ? (
   <AdminDisclosurePanel id="metering-report-time" title="Registrera rapporttid" className="mx-4 my-4 rounded-2xl border border-slate-200 bg-white p-4">
     <MeteringReportTimeForm companyId={companyId} values={rows} />
   </AdminDisclosurePanel>
 ) : null

 const estimateLink = isPlatformAdmin || hasPermissionRequirement(context.permissions, { anyOf: ['billing_underlay.read', 'billing.settings.manage'] }) ? (
   <p className="mx-4 mt-4 text-sm"><Link href="/admin/billing/settings#uppskattad-forbrukning" className="inline-flex min-h-11 items-center font-semibold text-emerald-800 underline">Visa kunder som faktureras på uppskattad förbrukning</Link></p>
 ) : null

 if (!isPlatformAdmin) {
   // PROV.A29: the tenant view also reads the report instant within the same company.
   const [businessData, reportedValues] = await Promise.all([
     loadMeteringBusinessData(companyId, requests, values, {
       includeCustomerCardTargets: canOpenCustomerDetail(context.permissions),
     }),
     attachMeteringReportTimes(companyId, values),
   ])
   return <div className="min-h-screen"><AdminHeader title="Mätvärden" subtitle="Förbrukning, rättelser och begärda uppgifter från nätägaren." userEmail={context.email} />{estimateLink}<MeteringBusinessView requests={filterMeteringBusinessRows(requests, businessData, query)} values={filterMeteringBusinessRows(reportedValues, businessData, query)} query={query} businessData={businessData} />{quarterPanel}{reportTimePanel(reportedValues)}{requalificationPanel}</div>
 }

 const customerCardIds = await readMeteringCustomerCardIds(companyId, requests.slice(0, METERING_REQUEST_ROW_LIMIT).map(row => row.customer_id))
 // PROV.A29: the separate report instant with its source, read within the same company.
 const reportedValues = await attachMeteringReportTimes(companyId, values)

 return (
 <div className="min-h-screen">
 <AdminHeader
 title="Mätvärden"
 subtitle="Begärda och mottagna mätvärden."
 userEmail={context.email}
 />

 <div className="min-w-0 space-y-4 p-4 lg:p-6">
 {estimateLink}
 <MeteringFilterBar query={query} />
 <MeteringOperationalSummary requests={requests} values={values} />

 <section className="space-y-4">
 <MeteringRequestsSection requests={requests} customerCardIds={customerCardIds} />
 <AdminDisclosurePanel id="metering-register-value" title="Registrera mätvärde manuellt" className="rounded-2xl border border-slate-200 bg-white p-4"><MeteringIngestForm requests={requests} /></AdminDisclosurePanel>
 </section>

 <MeteringValuesTable values={reportedValues} />
 {quarterPanel}
 {reportTimePanel(reportedValues)}
 {requalificationPanel}
 </div>
 </div>
 )
}
