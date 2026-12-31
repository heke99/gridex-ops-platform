// Extracted from page.tsx; keep public imports on the facade module.
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import CustomerActionsMenu from '@/components/admin/customers/CustomerActionsMenu'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { resolveAdminWorkspaceReadScope } from '@/lib/tenant/adminWorkspaceScope'
import { listCustomersPage } from '@/lib/customers/getCustomers'
import { contractBillingSummaryLabel } from '@/lib/customers/contractBillingSummary'
import { supabaseService } from '@/lib/supabase/service'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { readSwitchActivationPresentation } from '@/lib/operations/switchActivationPresentation'
import { customerOperationsReadKind, readCustomerOperationsRows } from '@/lib/customers/operationsSummaryRead'
import { InvalidReadModelResponseError, readResult } from '@/lib/read-models/readResult'

import { type LatestCustomerContractSummary } from '@/lib/customer-contracts/db'
import type { CustomerSiteRow } from '@/lib/masterdata/types'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'
import type { OutboundRequestRow } from '@/lib/cis/types'

import type { CustomerWithOperations, CustomersPageProps } from './page.part-1'
import { PAGE_SIZE, PaginationLink, buildCustomerOperationsSummary, buildCustomersHref, contractStatusLabel, contractStatusTone, contractTypeLabel, customerDisplayName, customerStatusLabel, customerTypeLabel, formatCurrency, formatDate, matchesContractFilter, matchesOperationsFilter, normalizeContractFilter, normalizeCustomerFlagFilter, normalizeCustomerTypeFilter, normalizeOperationsFilter, normalizePage, normalizeStatusFilter, safeLatestContractsByCustomerIds, sortCustomersByOperations } from './page.part-1'

async function readRegistryCompanyNames(companyIds: string[]): Promise<Map<string, string>> {
 const names = new Map<string, string>()
 if (!companyIds.length) return names

 const result = await readResult(async () => {
  const client = await createSupabaseServerClient()
  const { data, error } = await client.from('companies').select('id,name').in('id', companyIds)
  if (error) throw error
  if (!Array.isArray(data)) throw new InvalidReadModelResponseError()
  return data
 }, { definitionVersion: 'customer_registry_company_names_v1', errorCode: 'CUSTOMER_REGISTRY_COMPANY_NAMES_UNAVAILABLE' })

 if (result.kind === 'ready') {
  const allowedIds = new Set(companyIds)
  for (const row of result.data) {
   const name = typeof row?.name === 'string' ? row.name.trim() : ''
   if (name && allowedIds.has(row.id)) names.set(row.id, name)
  }
 }
 return names
}

function duplicateReviewLabel(status: string | null | undefined): string {
 if (status === 'merged') return 'sammanslagen'
 if (status === 'not_duplicate' || status === 'confirmed_unique') return 'inte dubblett'
 return 'granskning krävs'
}

export async function AdminCustomersPage({
 searchParams,
}: CustomersPageProps) {
 const context = await requireAdminPageKeyAccess('customers.list')

 const [resolvedSearchParams, companyScope, tenantScope] = await Promise.all([
 searchParams,
 getOperationalCompanyScope(context.userId),
 // The registry follows the visible workspace: a platform admin's selected company view reads only that company (UI01.05).
 resolveAdminWorkspaceReadScope(context),
 ])
 const query = (resolvedSearchParams.q ?? '').trim()
 const opsFilter = normalizeOperationsFilter(resolvedSearchParams.ops)
 const statusFilter = normalizeStatusFilter(resolvedSearchParams.status)
 const requestedContractFilter = normalizeContractFilter(resolvedSearchParams.contract)
 const customerTypeFilter = normalizeCustomerTypeFilter(resolvedSearchParams.customerType)
 const requestedFlagFilter = normalizeCustomerFlagFilter(resolvedSearchParams.flag)
 const page = normalizePage(resolvedSearchParams.page)

 const scopedCompanyId = tenantScope.companyId
 const canOpen = (requirement: Parameters<typeof hasPermissionRequirement>[1]) =>
   tenantScope.isPlatformAdmin || hasPermissionRequirement(context.permissions, requirement)
 // Only roles that may register get the button; read roles would land on a page that says no.
 const canCreateCustomer = canOpen(getAdminPageRequirement('customers.intake'))
 const canOpenSwitchWorkspace = canOpen(getAdminPageRequirement('operations.switches'))
 const canReadContracts = canOpen({ anyOf: ['contracts.read'] })
 // Utan rätt att läsa avtal får varken listan eller filtret visa vilka avtal kunden har.
 const contractFilter = canReadContracts ? requestedContractFilter : 'all'
 const flagFilter = !canReadContracts && ['multi_contract', 'consolidated_invoice', 'billing_ready'].includes(requestedFlagFilter) ? 'all' : requestedFlagFilter

 if (!tenantScope.isPlatformAdmin && !scopedCompanyId) {
 return (
 <div className="min-h-screen">
 <AdminHeader
 title="Kundregister"
 subtitle="Ditt konto är inte kopplat till något bolag. Kontakta din administratör."
 userEmail={context.email}
 workspaceName={tenantScope.isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName}
 workspaceMode={tenantScope.isPlatformAdmin ? 'platform' : 'tenant'}
 />
 <div className="p-8">
 <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-amber-950 shadow-sm">
 <h2 className="text-lg font-semibold">Bolagskoppling saknas</h2>
 <p className="mt-2 text-sm leading-6">
 Kontot har kundbehörighet men saknar aktiv koppling till ett elhandelsbolag. Koppla användaren till rätt bolag innan kundregistret visas.
 </p>
 {canOpen(getAdminPageRequirement('company.settings')) ? (
 <Link href="/admin/company-settings" className="mt-4 inline-flex rounded-2xl bg-amber-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-800">
 Öppna bolagsinställningar
 </Link>
 ) : null}
 </section>
 </div>
 </div>
 )
 }

  const pageResult = await listCustomersPage({
    query,
    page,
    pageSize: PAGE_SIZE,
    status: statusFilter,
    contractFilter,
    customerType: customerTypeFilter,
    flag: flagFilter,
    companyId: scopedCompanyId,
    // Tenants never see test/dirty rows in the normal registry; platform
    // admins see everything (and can filter with flag=test_customers).
    excludeTestData: !tenantScope.isPlatformAdmin,
  })

 const customers = pageResult.rows
 const customerIds = customers.map((customer) => customer.id)

 const selectedCompanyIds = [...new Set(customers.flatMap(customer => customer.company_id ? [customer.company_id] : []))]
 const isGlobalRegistry = tenantScope.isPlatformAdmin && !scopedCompanyId
 const scopedCompanyName = scopedCompanyId && scopedCompanyId === companyScope.companyId ? companyScope.companyName?.trim() : undefined
 const companyNamesPromise = readRegistryCompanyNames(
  scopedCompanyId ? (scopedCompanyName ? [] : [scopedCompanyId]) : selectedCompanyIds,
 )
 const [sitesRead, requestsRead, outboundRead, latestContractsByCustomerId] =
 customerIds.length > 0
 ? await Promise.all([
 readCustomerOperationsRows<CustomerSiteRow>(() => {
 let query = supabaseService
 .from('customer_sites')
 .select('id, company_id, customer_id, site_name, facility_id, status, grid_owner_id, grid_area_code, price_area_code, created_at, updated_at', { count: 'exact' })
 .in('customer_id', customerIds)
 if (scopedCompanyId) query = query.eq('company_id', scopedCompanyId)
 else query = query.in('company_id', selectedCompanyIds)
 return query.order('created_at', { ascending: false }).limit(150)
 }, customers, 'sites'),
 readCustomerOperationsRows<SupplierSwitchRequestRow>(() => {
 let query = supabaseService
 .from('supplier_switch_requests')
 .select('id, company_id, customer_id, site_id, metering_point_id, request_type, status, external_reference, failure_reason, submitted_at, completed_at, failed_at, paused_at, lifecycle_blocked, lifecycle_block_source, lifecycle_block_id, inbound_z04_message_id, confirmed_start_date, requested_start_date, created_at, updated_at', { count: 'exact' })
 .in('customer_id', customerIds)
 if (scopedCompanyId) query = query.eq('company_id', scopedCompanyId)
 else query = query.in('company_id', selectedCompanyIds)
 return query.order('created_at', { ascending: false }).limit(150)
 }, customers, 'requests'),
 readCustomerOperationsRows<OutboundRequestRow>(() => {
 let query = supabaseService
 .from('outbound_requests')
 .select('id, company_id, customer_id, site_id, metering_point_id, request_type, source_type, source_id, status, channel_type, external_reference, failure_reason, queued_at, prepared_at, sent_at, acknowledged_at, failed_at, created_at, updated_at', { count: 'exact' })
 .eq('request_type', 'supplier_switch')
 .in('customer_id', customerIds)
 if (scopedCompanyId) query = query.eq('company_id', scopedCompanyId)
 else query = query.in('company_id', selectedCompanyIds)
 return query.order('created_at', { ascending: false }).limit(150)
 }, customers, 'outbound'),
 canReadContracts ? safeLatestContractsByCustomerIds(customerIds, scopedCompanyId) : new Map<string, LatestCustomerContractSummary>(),
 ])
 : [
 await readCustomerOperationsRows<CustomerSiteRow>(() => Promise.resolve({ data: [], error: null, count: 0 }), [], 'sites'),
 await readCustomerOperationsRows<SupplierSwitchRequestRow>(() => Promise.resolve({ data: [], error: null, count: 0 }), [], 'requests'),
 await readCustomerOperationsRows<OutboundRequestRow>(() => Promise.resolve({ data: [], error: null, count: 0 }), [], 'outbound'),
 new Map<string, LatestCustomerContractSummary>(),
 ]
 const companyNames = await companyNamesPromise
 const workspaceName = isGlobalRegistry
  ? 'Gridex Platform'
  : scopedCompanyName || (scopedCompanyId && companyNames.get(scopedCompanyId)) || 'Valt bolag'

 const sites = sitesRead.kind === 'unavailable' ? [] : sitesRead.data
 const switchRequests = requestsRead.kind === 'unavailable' ? [] : requestsRead.data
 const outboundRequests = outboundRead.kind === 'unavailable' ? [] : outboundRead.data

 const operationsReadKinds = new Map(customers.map(customer => [customer.id, customerOperationsReadKind({
 customerId: customer.id,
 companyId: scopedCompanyId && customer.company_id !== scopedCompanyId ? null : customer.company_id,
 sites: sitesRead, requests: requestsRead, outbound: outboundRead,
 })]))
 const activationRequests = switchRequests.filter(request =>
 request.status === 'accepted' && operationsReadKinds.get(request.customer_id) === 'ready')
 const switchActivation = activationRequests.length
 ? await readSwitchActivationPresentation(await createSupabaseServerClient(), activationRequests, { companyId: scopedCompanyId })
 : null

 const customersWithOperations: CustomerWithOperations[] = customers.map(
 (customer) => ({
 ...customer,
 operations: buildCustomerOperationsSummary({
 customerId: customer.id,
 companyId: customer.company_id,
 readKind: operationsReadKinds.get(customer.id),
 sites,
 switchRequests,
 outboundRequests,
 activationByRequestId: switchActivation?.byRequestId,
 }),
 })
 )

 const sortedCustomers = sortCustomersByOperations(customersWithOperations)

 const customersMatchingOps = sortedCustomers.filter((customer) =>
 matchesOperationsFilter(customer.operations, opsFilter) || customer.operations.readKind !== 'ready'
 )

 const filteredCustomers = customersMatchingOps.filter((customer) =>
 matchesContractFilter(latestContractsByCustomerId.get(customer.id) ?? null, contractFilter)
 )

 const blockedCustomers = sortedCustomers.filter(
 (customer) => customer.operations.readKind === 'ready' && customer.operations.blocked > 0
 ).length

 const readyToExecuteCustomers = sortedCustomers.filter(
 (customer) => customer.operations.readKind === 'ready' && customer.operations.readyToExecute > 0
 ).length

 const awaitingResponseCustomers = sortedCustomers.filter(
 (customer) => customer.operations.readKind === 'ready' && customer.operations.awaitingResponse > 0
 ).length

 const awaitingDispatchCustomers = sortedCustomers.filter(
 (customer) => customer.operations.readKind === 'ready' && customer.operations.awaitingDispatch > 0
 ).length

 const queuedForOutboundCustomers = sortedCustomers.filter(
 (customer) => customer.operations.readKind === 'ready' && customer.operations.queuedForOutbound > 0
 ).length

 const failedCustomers = sortedCustomers.filter(
 (customer) => customer.operations.readKind === 'ready' && customer.operations.failed > 0
 ).length

 const activeOperationsCustomers = sortedCustomers.filter(
 (customer) => customer.operations.readKind === 'ready' && customer.operations.activeOpen > 0
 ).length

 const noSignalCustomers = sortedCustomers.filter(
 (customer) => customer.operations.readKind === 'ready' && customer.operations.activeOpen === 0
 ).length
 const unknownOperationsCustomers = sortedCustomers.filter(customer => customer.operations.readKind !== 'ready').length

 const latestContracts = Array.from(latestContractsByCustomerId.values()) as LatestCustomerContractSummary[]
 const noContractCustomers = customersMatchingOps.filter(
 (customer) => !latestContractsByCustomerId.get(customer.id)
 ).length
 const pendingSignatureContractsOnPage = latestContracts.filter(
 (row) => row?.status === 'pending_signature'
 ).length
 const signedContractsOnPage = latestContracts.filter((row) => row?.status === 'signed').length
 const activeContractsOnPage = latestContracts.filter((row) => row?.status === 'active').length
 const closedContractsOnPage = latestContracts.filter((row) =>
 row ? ['terminated', 'cancelled', 'expired'].includes(row.status) : false
 ).length

 const showingFrom =
 pageResult.total === 0 ? 0 : (pageResult.page - 1) * pageResult.pageSize + 1
 const showingTo = Math.min(pageResult.page * pageResult.pageSize, pageResult.total)

 const pageNumbers: number[] = []
 const startPage = Math.max(1, pageResult.page - 2)
 const endPage = Math.min(pageResult.totalPages, pageResult.page + 2)

 for (let current = startPage; current <= endPage; current += 1) {
 pageNumbers.push(current)
 }

 const hasFilters = opsFilter !== 'all' || statusFilter !== 'all' || contractFilter !== 'all' || customerTypeFilter !== 'all' || flagFilter !== 'all'
 const filterClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700'
 const paginationHref = (target: number) => buildCustomersHref({ q: query, ops: opsFilter, status: statusFilter, contract: contractFilter, customerType: customerTypeFilter, flag: flagFilter, page: target })

 return (
 <div className="min-h-screen">
 <AdminHeader title="Kundregister" subtitle="Hitta en kund och följ nästa steg." userEmail={context.email}
  workspaceName={workspaceName} workspaceMode={isGlobalRegistry ? 'platform' : 'tenant'} />
 <div className="space-y-4 p-4 sm:p-6">
   <div className="flex flex-wrap items-center justify-between gap-3">
     <div className="min-w-0 text-sm text-slate-600">
       <span className="font-semibold text-slate-900">{isGlobalRegistry ? 'Alla bolag' : workspaceName}</span>
       <span className="ml-2">{pageResult.total} matchande kunder</span>
     </div>
     <div className="flex items-center gap-2">
       {canCreateCustomer ? <Link href="/admin/customers/intake" className="inline-flex min-h-10 items-center rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700">Ny kund</Link> : null}
       {canReadContracts ? <CustomerActionsMenu ariaLabel="Fler kundvyer"><Link href="/admin/contracts">{tenantScope.isPlatformAdmin ? 'Avtalskatalog' : 'Tecknade avtal'}</Link></CustomerActionsMenu> : null}
     </div>
   </div>

   <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm md:grid-cols-5">
     {[
       ['Matchande kunder', pageResult.total],
       ['Kundposter med aktiv status', pageResult.counts.active],
       ['Inaktiva kunder', pageResult.counts.inactive],
       ...(canReadContracts ? [['Aktiva avtal på sidan', activeContractsOnPage]] : []),
       ['Ärendeuppföljning på sidan', unknownOperationsCustomers ? 'Kan inte fastställas' : activeOperationsCustomers],
     ].map(([label, count]) => <div key={label}><dt className="text-xs text-slate-600">{label}</dt><dd className="mt-1 text-xl font-semibold tabular-nums text-slate-950">{count}</dd></div>)}
   </dl>
   {unknownOperationsCustomers > 0 ? <section role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
     <p className="font-semibold">Vissa kunders ärendestatus kunde inte fastställas.</p>
     <p className="mt-1">{unknownOperationsCustomers} kunder saknar komplett underlag. De visas för granskning även när ett ärendefilter är valt. Filterantal gäller endast kunder med komplett underlag.</p>
   </section> : null}

   <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
     <div className="border-b border-slate-200 p-4">
       <form method="get" className="space-y-3">
         <div className="flex flex-wrap items-end gap-2">
           <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium text-slate-700">
             <span>Sök kund</span>
             <input name="q" type="search" defaultValue={query} placeholder="Namn, kundnummer, e-post eller anläggning…" className={filterClass} />
           </label>
           <button className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700">Sök</button>
           {query || hasFilters ? <Link href="/admin/customers" className="rounded-xl px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Rensa</Link> : null}
         </div>
         <details open={hasFilters} className="rounded-xl border border-slate-200">
           <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Filter{hasFilters ? ' · aktiva' : ''}</summary>
           <div className="grid gap-3 px-3 pb-3 sm:grid-cols-2 lg:grid-cols-5">
             <label className="grid gap-1 text-xs font-medium text-slate-600">Kundstatus
               <select aria-label="Kundstatus" name="status" defaultValue={statusFilter} className={filterClass}>
                 <option value="all">Alla kundstatusar ({pageResult.counts.all})</option>
                 {(['draft', 'pending_verification', 'active', 'inactive', 'moved', 'terminated', 'blocked', 'archived'] as const).map((value) => <option key={value} value={value}>{customerStatusLabel(value)} ({pageResult.counts[value]})</option>)}
               </select>
             </label>
             <label className="grid gap-1 text-xs font-medium text-slate-600">Kundtyp
               <select aria-label="Kundtyp" name="customerType" defaultValue={customerTypeFilter} className={filterClass}>
                 <option value="all">Alla kundtyper</option><option value="private">Privatperson</option><option value="business">Företag</option><option value="association">Förening</option>
               </select>
             </label>
             {canReadContracts ? <label className="grid gap-1 text-xs font-medium text-slate-600">Avtal
               <select aria-label="Avtal" name="contract" defaultValue={contractFilter} className={filterClass}>
                 <option value="all">Alla avtalslägen</option><option value="none">Utan avtal ({noContractCustomers})</option><option value="pending_signature">Väntar signering ({pendingSignatureContractsOnPage})</option><option value="signed">Signerat ({signedContractsOnPage})</option><option value="active">Aktivt ({activeContractsOnPage})</option><option value="closed">Avslutat ({closedContractsOnPage})</option>
               </select>
             </label> : null}
             <label className="grid gap-1 text-xs font-medium text-slate-600">Operations på sidan
               <select aria-label="Operations på sidan" name="ops" defaultValue={opsFilter} className={filterClass}>
                 <option value="all">Alla operations</option><option value="blocked">Blockerade ({blockedCustomers})</option><option value="ready_to_execute">Redo att slutföra ({readyToExecuteCustomers})</option><option value="awaiting_response">Väntar svar ({awaitingResponseCustomers})</option><option value="awaiting_dispatch">Väntar utskick ({awaitingDispatchCustomers})</option><option value="queued_for_outbound">Saknar utskick ({queuedForOutboundCustomers})</option><option value="failed">Kräver åtgärd ({failedCustomers})</option><option value="active_open">Aktiva signaler ({activeOperationsCustomers})</option><option value="no_signal">Ingen signal ({noSignalCustomers})</option>
               </select>
             </label>
             <label className="grid gap-1 text-xs font-medium text-slate-600">Kundflagga
               <select aria-label="Kundflagga" name="flag" defaultValue={flagFilter} className={filterClass}>
                 <option value="all">Alla kundflaggor</option><option value="possible_duplicate">Möjlig dubblett</option><option value="multi_site">Flera anläggningar</option>{canReadContracts ? <><option value="multi_contract">Flera avtal</option><option value="consolidated_invoice">Samlingsfaktura på alla avtal</option><option value="billing_ready">Faktureringsklar</option></> : null}<option value="missing_authorization">Saknar fullmakt</option><option value="missing_grid_owner">Saknar nätägare</option><option value="ready_for_switch">Redo för leverantörsbyte</option>{tenantScope.isPlatformAdmin ? <option value="test_customers">Testkunder</option> : null}
               </select>
             </label>
           </div>
           <p className="px-3 pb-3 text-xs text-slate-600">Välj filter och tryck Sök. Ärendestatusar filtreras och prioriteras på den aktuella sidan.</p>
         </details>
       </form>
       <p className="mt-3 text-xs text-slate-600">Visar {filteredCustomers.length} kunder på sida {pageResult.page} av {pageResult.totalPages}{query ? ` för “${query}”` : ''}. Prioriterade ärenden visas först.</p>
     </div>

     <table className="w-full table-fixed text-sm">
       <caption className="sr-only">Kunder med anläggningar, senaste avtal och ärendestatus</caption>
       <thead className="sr-only bg-slate-50 text-left text-xs text-slate-600 md:not-sr-only md:table-header-group"><tr>{['Kund', 'Anläggningar', 'Senaste avtal', 'Ärendestatus', 'Åtgärder'].map((label) => <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>)}</tr></thead>
       <tbody className="block md:table-row-group">
         {filteredCustomers.length === 0 ? <tr className="block md:table-row"><td colSpan={5} className="block px-4 py-10 text-center text-slate-600 md:table-cell">Inga kunder matchade sökningen eller filtren på denna sida.</td></tr> : filteredCustomers.map((customer) => {
           const operations = customer.operations
           const latestContract = latestContractsByCustomerId.get(customer.id) ?? null
           return (
             <tr key={customer.id} className="grid grid-cols-2 gap-y-1 border-t border-slate-100 p-2 hover:bg-slate-50/50 md:table-row md:p-0">
               <td className="col-span-2 min-w-0 px-2 py-2 align-top md:w-[28%] md:px-4 md:py-4">
                 <div className="flex flex-wrap items-center gap-2">
                   <Link href={`/admin/customers/${customer.id}`} className="break-words font-semibold text-slate-950 hover:text-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">{customerDisplayName(customer)}</Link>
                   <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${customer.status === 'blocked' ? 'bg-red-50 text-red-800' : customer.status === 'active' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{customerStatusLabel(customer.status)}</span>
                 </div>
                 <p className="mt-1 text-xs text-slate-600">{customer.customer_number ?? 'Kundnummer saknas'} · {customerTypeLabel(customer.customer_type)}</p>
                 {isGlobalRegistry ? <p className="mt-1 break-words text-xs text-slate-600">{customer.company_id
                   ? `Bolag: ${companyNames.get(customer.company_id) ?? 'Bolagsnamn saknas'}`
                   : 'Bolagskoppling saknas'}</p> : null}
                 {customer.possible_duplicate ? <p className="mt-1 text-xs font-medium text-amber-800">Möjlig dubblett · {duplicateReviewLabel(customer.duplicate_review_status)}</p> : null}
                 {canReadContracts ? <p className="mt-1 text-xs text-slate-600">{contractBillingSummaryLabel(customer.contract_billing_summary)}</p> : null}
                 <details className="mt-2 text-xs text-slate-600">
                   <summary className="cursor-pointer font-medium hover:text-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Kontakt och identitet</summary>
                   <dl className="mt-2 space-y-1 break-words"><div><dt className="inline font-medium">E-post: </dt><dd className="inline">{customer.email || '—'}</dd></div><div><dt className="inline font-medium">Telefon: </dt><dd className="inline">{customer.phone || '—'}</dd></div><div><dt className="inline font-medium">Personnummer: </dt><dd className="inline">{customer.personal_number || '—'}</dd></div>{tenantScope.isPlatformAdmin ? <div><dt className="inline font-medium">Kund-ID: </dt><dd className="inline break-all">{customer.id}</dd></div> : null}</dl>
                 </details>
               </td>
               <td className="min-w-0 px-2 py-2 align-top text-xs text-slate-600 md:px-4 md:py-4">
                 <p className="mb-1 font-medium text-slate-500 md:hidden">Anläggningar</p>
                 <p><span className="font-semibold tabular-nums text-slate-900">{customer.site_count}</span> totalt · {customer.active_site_count} aktiva</p>
                 <p className="mt-1">{customer.metering_point_count} mätpunkter · {customer.active_metering_point_count} aktiva</p>
               </td>
               <td className="min-w-0 break-words px-2 py-2 align-top text-xs text-slate-600 md:w-[23%] md:px-4 md:py-4">
                 <p className="mb-1 font-medium text-slate-500 md:hidden">Senaste avtal</p>
                 {latestContract ? <><p className="font-medium text-slate-900">{latestContract.contract_name}</p><span className={`mt-1 inline-flex rounded-full border px-2 py-0.5 font-semibold ${contractStatusTone(latestContract.status)}`}>{contractStatusLabel(latestContract.status)}</span><details className="mt-2"><summary className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Avtalsuppgifter</summary><p className="mt-1">{contractTypeLabel(latestContract.contract_type)} · Start {formatDate(latestContract.starts_at)}</p><p>Månadsavgift {formatCurrency(latestContract.monthly_fee_sek)} · Fakturaavgift {formatCurrency(latestContract.invoice_fee_sek)}</p></details></> : canReadContracts ? 'Inget avtal ännu' : 'Du saknar behörighet att se avtal.'}
               </td>
               <td className="col-span-2 min-w-0 px-2 py-2 align-top md:w-[24%] md:px-4 md:py-4">
                 <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${operations.primaryTone}`}>{operations.primaryLabel}</span>
                 {operations.readKind === 'ready' && operations.activeOpen > 0 ? <span className="ml-2 text-xs text-slate-600">{operations.activeOpen} öppna</span> : null}
                 <p className="mt-1 text-xs leading-5 text-slate-600">{operations.primaryDescription}</p>
                 {operations.readKind === 'ready' ? <details className="mt-1 text-xs text-slate-600"><summary className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Ärendedetaljer</summary><p className="mt-1">{operations.priorityLabel} · Blockerade {operations.blocked} · Redo {operations.readyToExecute} · Väntar svar {operations.awaitingResponse} · Väntar nätägarens bekräftelse {operations.awaitingMarketConfirmation} · Väntar startdatum {operations.awaitingEffectiveDate} · Väntar utskick {operations.awaitingDispatch} · Saknar utskick {operations.queuedForOutbound} · Kräver åtgärd {operations.failed}</p></details> : <p className="mt-1 text-xs text-amber-800">Antal och ärendefilter kan inte verifieras för denna kund.</p>}
               </td>
               <td className="col-span-2 px-2 py-2 text-right align-top md:px-4 md:py-4">
                 <CustomerActionsMenu ariaLabel={`Åtgärder för ${customerDisplayName(customer)}`}>
                   <Link href={`/admin/customers/${customer.id}`}>Öppna kundkort</Link>
                   {canReadContracts ? <Link href={`/admin/customers/${customer.id}?tab=contracts#contracts`}>Avtal</Link> : null}
                   {operations.primaryHref.startsWith('/admin/operations') && !canOpenSwitchWorkspace ? null : <Link href={operations.primaryHref}>Rätt arbetsyta</Link>}
                 </CustomerActionsMenu>
               </td>
             </tr>
           )
         })}
       </tbody>
     </table>
     <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4">
       <p className="text-xs text-slate-600">Register {showingFrom}–{showingTo} av {pageResult.total} · Max {PAGE_SIZE} per sida</p>
       <nav aria-label="Kundregistrets sidor" className="flex flex-wrap gap-1">
         <PaginationLink label="Föregående" href={paginationHref(Math.max(1, pageResult.page - 1))} disabled={pageResult.page <= 1} />
         {pageNumbers.map((pageNumber) => <PaginationLink key={pageNumber} label={String(pageNumber)} href={paginationHref(pageNumber)} active={pageNumber === pageResult.page} />)}
         <PaginationLink label="Nästa" href={paginationHref(Math.min(pageResult.totalPages, pageResult.page + 1))} disabled={pageResult.page >= pageResult.totalPages} />
       </nav>
     </div>
   </section>
 </div>
 </div>
 )
}
