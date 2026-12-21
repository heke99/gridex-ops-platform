import { canPresentAdminAction, canPresentAdminLink, canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import AdminDisclosurePanel from "@/components/admin/ui/AdminDisclosurePanel"
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { completeFacilityLookupAction, markFacilityLookupSentManuallyAction } from '@/app/admin/facility-requests/actions'
import {
  facilityMissingFieldLabel,
  facilityStatusLabel,
  listFacilityWorkQueue,
  type FacilityWorkQueuePriority,
  type FacilityWorkQueueRow,
  type FacilityWorkQueueStatus,
} from '@/lib/facility/workQueue'
import { ACTIVE_FACILITY_LOOKUP_STATUSES, canMarkFacilityLookupSentManually, canRegisterFacilityLookupResponse } from '@/lib/facility/facilityLookupStatus'
import { isCompanyWritableInTenantWorkspace } from '@/lib/tenant/lifecycle'
import { formatStatusLabel } from '@/lib/ui/format'
import { getAdminPageRequirement } from '@/lib/admin/accessModel'

type FacilityLookupRequestRow = {
  id: string
  company_id: string
  customer_id: string | null
  customer_site_id: string | null
  grid_owner_id: string | null
  grid_area_code: string | null
  price_area: string | null
  status: string | null
  channel: string | null
  requires_poa: boolean | null
  facility_id: string | null
  metering_point_id: string | null
  requested_fields: string[] | null
  case_reference: string | null
  recipient_email: string | null
  poa_id: string | null
  sent_at: string | null
  created_at: string | null
  updated_at: string | null
  customer?: { customer_number?: string | null; full_name?: string | null; first_name?: string | null; last_name?: string | null; company_name?: string | null; email?: string | null } | null
  site?: { street?: string | null; postal_code?: string | null; city?: string | null; site_name?: string | null } | null
  grid_owner?: { name?: string | null; ediel_id?: string | null; owner_code?: string | null } | null
}

function customerName(row: FacilityLookupRequestRow): string {
  const customer = row.customer
  return customer?.company_name?.trim() || customer?.full_name?.trim() || [customer?.first_name, customer?.last_name].filter(Boolean).join(' ').trim() || customer?.email?.trim() || customer?.customer_number?.trim() || 'Kund'
}

function siteName(row: FacilityLookupRequestRow): string {
  return row.site?.site_name?.trim() || [row.site?.street, row.site?.postal_code, row.site?.city].filter(Boolean).join(', ') || 'Anläggning'
}

function normalizeRequestedFields(value: string[] | null | undefined): string[] {
  return Array.isArray(value) ? value : []
}

// Tenant-facing operational status (Swedish). No technical Ediel/EDIFACT details.
function operationalStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case 'ready_to_send_manual_email': return 'Redo att skickas'
    case 'manual_email_queued': return 'E-post köad'
    case 'manual_email_sent': return 'E-post skickad'
    case 'waiting_manual_response': return 'Väntar på svar'
    case 'manual_response_received': return 'Svar mottaget'
    case 'manual_response_parsed': return 'Svar tolkat'
    case 'blocked_missing_poa': return 'Fullmakt saknas'
    case 'blocked_missing_grid_owner_contact': return 'Kontaktväg saknas'
    case 'completed': return 'Klar'
    case 'needs_review': return 'Behöver granskning'
    case 'waiting_response': return 'Väntar på svar'
    case 'sent': return 'Skickad'
    case 'ready_to_send': return 'Redo att skickas'
    case 'cancelled': return 'Avbruten'
    default: return 'Utkast'
  }
}

// Operational channel label (Swedish). Manual e-mail vs Ediel vs manual review.
function channelLabel(channel: string | null | undefined): string {
  switch (channel) {
    case 'manual_email':
    case 'email': return 'E-post'
    case 'ediel':
    case 'ediel_prodat': return 'Ediel'
    case 'manual_phone': return 'Telefon'
    case 'ai_list': return 'AI-lista'
    case 'manual_upload': return 'Manuell uppladdning'
    default: return 'Manuell granskning'
  }
}

export const dynamic = 'force-dynamic'

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  try {
    return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  } catch {
    return '—'
  }
}

function priorityTone(priority: FacilityWorkQueuePriority): string {
  if (priority === 'critical') return 'border-red-200 bg-red-50 text-red-800'
  if (priority === 'high') return 'border-amber-200 bg-amber-50 text-amber-900'
  if (priority === 'low') return 'border-slate-200 bg-slate-50 text-slate-700'
  return 'border-emerald-200 bg-emerald-50 text-emerald-800'
}

function statusTone(status: FacilityWorkQueueStatus): string {
  if (status === 'ready_for_switch') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (status === 'awaiting_grid_owner') return 'border-sky-200 bg-sky-50 text-sky-800'
  if (status === 'needs_facility_data') return 'border-amber-200 bg-amber-50 text-amber-900'
  return 'border-red-200 bg-red-50 text-red-800'
}

function StatCard({ label, value, description }: { label: string; value: number; description: string }) {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-3">
      <div className="text-sm font-bold text-slate-700">{label}</div>
      <div className="mt-1 text-2xl font-black tracking-tight text-slate-950">{value}</div>
      <p className="mt-2 text-xs leading-5 text-slate-600">{description}</p>
    </div>
  )
}

function EmptyState({ canReadCustomers = false, canCreateCustomer = false }: { canReadCustomers?: boolean; canCreateCustomer?: boolean }) {
  return (
    <div className="px-6 py-12 text-center">
      <h3 className="text-lg font-bold text-slate-950">Ingen anläggningskö hittades</h3>
      <p className="mx-auto mt-2 max-w-2xl text-sm leading-6 text-slate-600">
        Inga anläggningsärenden hittades i denna lista. Kontakta ansvarig handläggare om en kund behöver följas upp.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {canReadCustomers ? <Link href="/admin/customers" className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50">Öppna kundregister</Link> : null}
        {canCreateCustomer ? <Link href="/admin/customers/intake" className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800">Skapa kund</Link> : null}
      </div>
    </div>
  )
}


function FacilityLookupRequestCard({ request, showTechnicalLinks = false, canWrite = false, canReadCustomer = false }: { request: FacilityLookupRequestRow; showTechnicalLinks?: boolean; canWrite?: boolean; canReadCustomer?: boolean }) {
  const missingFields = normalizeRequestedFields(request.requested_fields).filter((field) => {
    if (field === 'facility_id') return !request.facility_id
    if (field === 'metering_point_id') return !request.metering_point_id
    if (field === 'grid_area_code') return !request.grid_area_code
    if (field === 'price_area') return !request.price_area
    return true
  })

  return (
    <article className="rounded-3xl border border-slate-200 bg-white p-3">
      <div className="min-w-0 space-y-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-black text-slate-950">{request.customer_id && canReadCustomer ? <Link href={showTechnicalLinks ? `/admin/customers/${request.customer_id}?tab=data-requests` : `/admin/customers/${request.customer_id}`} className="hover:underline">{customerName(request)}</Link> : customerName(request)}</h3>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-700">{operationalStatusLabel(request.status)}</span>
            <span className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold text-sky-800">{channelLabel(request.channel)}</span>
            {request.poa_id
              ? <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">Fullmakt bifogas</span>
              : request.requires_poa
                ? <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900">Fullmakt saknas</span>
                : null}
          </div>
          <p className="mt-2 text-sm text-slate-700">{siteName(request)}</p>
          {request.case_reference ? (
            <p className="mt-1 text-xs font-semibold text-slate-600">Ärendenummer: {request.case_reference}{request.sent_at ? ` · Skickad ${formatDate(request.sent_at)}` : ''}</p>
          ) : null}
          <p className="mt-1 text-xs text-slate-500">
            Nätägare: {request.grid_owner?.name ?? request.grid_owner?.owner_code ?? 'saknas'} · Ediel ID: {request.grid_owner?.ediel_id ?? 'saknas'} · Nätområde: {request.grid_area_code ?? 'saknas'} · Elområde: {request.price_area ?? 'saknas'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {missingFields.length > 0 ? missingFields.map((field) => (
              <span key={field} className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900">{facilityMissingFieldLabel(field)}</span>
            )) : <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">Uppgifter mottagna</span>}
          </div>
          <p className="mt-3 text-xs text-slate-500">Uppdaterad {formatDate(request.updated_at ?? request.created_at)}</p>
        </div>

        {canWrite ? <div className="grid min-w-0 grid-cols-1 gap-2 lg:grid-cols-2 [&_input]:min-w-0 [&_input]:w-full [&_select]:min-w-0 [&_select]:w-full">
          {canMarkFacilityLookupSentManually(request.status) ? <AdminDisclosurePanel id={`facility-mark-sent-${request.id}`} title="Markera skickad manuellt" className="min-w-0 rounded-xl bg-slate-50 p-3"><form action={markFacilityLookupSentManuallyAction} className="min-w-0">
            <input type="hidden" name="request_id" value={request.id} />
            <div className="mt-3 grid gap-2 sm:grid-cols-[140px_1fr]">
              <select name="manual_channel" aria-label="Manuell kanal" defaultValue="portal" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="portal">Portal</option>
                <option value="email">E-post</option>
                <option value="phone">Telefon</option>
                <option value="other">Annat</option>
              </select>
              <input name="note" aria-label="Notering" placeholder="Kort notering" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
            </div>
            <button className="mt-3 rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800">Markera skickad</button>
          </form></AdminDisclosurePanel> : null}

          {canRegisterFacilityLookupResponse(request.status) ? <AdminDisclosurePanel id={`facility-register-reply-${request.id}`} title="Registrera svar från nätägare" className="min-w-0 rounded-xl bg-slate-50 p-3"><form action={completeFacilityLookupAction} className="min-w-0">
            <input type="hidden" name="request_id" value={request.id} />
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <input name="facility_id" aria-label="Anläggnings-ID" defaultValue={request.facility_id ?? ''} placeholder="Anläggnings-ID" className="rounded-xl border border-emerald-200 bg-white px-3 py-2 text-sm" />
              <input name="metering_point_id" aria-label="Mätpunkts-ID" defaultValue={request.metering_point_id ?? ''} placeholder="Mätpunkts-ID" className="rounded-xl border border-emerald-200 bg-white px-3 py-2 text-sm" />
              <input name="grid_area_code" aria-label="Nätområde" defaultValue={request.grid_area_code ?? ''} placeholder="Nätområde, t.ex. LKA" className="rounded-xl border border-emerald-200 bg-white px-3 py-2 text-sm" />
              <select name="price_area_code" aria-label="Elområde" defaultValue={request.price_area ?? ''} className="rounded-xl border border-emerald-200 bg-white px-3 py-2 text-sm">
                <option value="">Elområde</option>
                <option value="SE1">SE1</option>
                <option value="SE2">SE2</option>
                <option value="SE3">SE3</option>
                <option value="SE4">SE4</option>
              </select>
            </div>
            <input name="note" aria-label="Notering" placeholder="Kommentar" className="mt-2 w-full rounded-xl border border-emerald-200 bg-white px-3 py-2 text-sm" />
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800">Spara uppgifter</button>
              {/* Route readiness är en plattformsteknisk vy — visas aldrig för tenantoperatörer. */}
              {showTechnicalLinks ? <Link href="/admin/ediel/route-readiness" className="rounded-xl border border-emerald-300 px-4 py-2 text-sm font-bold text-emerald-900 hover:bg-white">Anslutningsstatus</Link> : null}
            </div>
          </form></AdminDisclosurePanel> : null}
        </div> : null}
      </div>
    </article>
  )
}

function FacilityRow({ item, canReadCustomer = false, showTechnicalLinks = false }: { item: FacilityWorkQueueRow; canReadCustomer?: boolean; showTechnicalLinks?: boolean }) {
  return (
    <tr className="hover:bg-slate-50">
      <td className="px-6 py-4 align-top">
        <div className="font-bold text-slate-950">{item.customerLabel}</div>
        <div className="mt-1 text-xs text-slate-500">{item.customerNumber ?? 'Utan kundnummer'}</div>
      </td>
      <td className="px-6 py-4 align-top">
        <div className="font-semibold text-slate-950">{item.siteLabel}</div>
        <div className="mt-1 text-xs leading-5 text-slate-600">
          Anläggnings-ID: {item.facilityId ?? 'saknas'} · Mätpunkt: {item.meteringPointLabel ?? 'saknas'}
        </div>
        <div className="mt-1 text-xs leading-5 text-slate-600">
          Nätägare: {item.gridOwnerName ?? 'saknas'} · Elområde: {item.priceAreaCode ?? 'saknas'}
        </div>
      </td>
      <td className="px-6 py-4 align-top">
        <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-bold ${statusTone(item.status)}`}>
          {facilityStatusLabel(item.status)}
        </span>
        <p className="mt-2 max-w-xl text-xs leading-5 text-slate-600">{item.description}</p>
      </td>
      <td className="px-6 py-4 align-top">
        {item.missingFields.length > 0 ? (
          <div className="flex max-w-sm flex-wrap gap-2">
            {item.missingFields.map((field) => (
              <span key={field} className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900">
                {facilityMissingFieldLabel(field)}
              </span>
            ))}
          </div>
        ) : (
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">Komplett</span>
        )}
      </td>
      <td className="px-6 py-4 align-top">
        <span className={`rounded-full border px-3 py-1 text-xs font-bold ${priorityTone(item.priority)}`}>{formatStatusLabel(item.priority)}</span>
        <div className="mt-2 text-xs text-slate-500">Uppdaterad {formatDate(item.updatedAt ?? item.createdAt)}</div>
      </td>
      <td className="px-6 py-4 align-top">
        <p className="text-sm text-slate-700">{item.nextAction}</p>
        {canReadCustomer ? <Link href={showTechnicalLinks ? item.href : `/admin/customers/${item.customerId}`} className="mt-2 inline-flex rounded-2xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50">
          Öppna kundkort
        </Link> : <p className="mt-2 text-xs text-slate-600">Kundkortet kräver kundläsbehörighet.</p>}
      </td>
    </tr>
  )
}

export default async function FacilityRequestsPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  const errorParam = (searchParams ? await searchParams : {}).error
  const errorMessage = typeof errorParam === 'string' ? errorParam.slice(0, 400) : null
  const context = await requireAdminPageKeyAccess('operations.tasks')
  const companyScope = await resolveAdminTenantReadScope(context)
  const { companyId, isPlatformAdmin } = companyScope
  const canReadCustomer = canPresentAdminLink(context, { anyOf: ['customers.read', 'masterdata.read'] })
  const canReadCustomers = canPresentAdminLink(context, { anyOf: ['customers.read'] })
  const canCreateCustomer = await canPresentOperationalAction(getAdminPageRequirement('customers.intake'), isPlatformAdmin ? context.companyId : companyId)
  const supabase = await createSupabaseServerClient()
  const queue = await listFacilityWorkQueue(supabase, companyId, { limit: 250 })

  const ACTIVE_FACILITY_REQUEST_TYPES = ['facility_lookup', 'facility_identifier_lookup']

  let facilityRequestsQuery = supabase
    .from('grid_owner_information_requests')
    .select('id,company_id,customer_id,customer_site_id,grid_owner_id,grid_area_code,price_area,status,channel,requires_poa,facility_id,metering_point_id,requested_fields,case_reference,recipient_email,poa_id,sent_at,created_at,updated_at, customer:customers!grid_owner_information_requests_customer_id_fkey(customer_number,full_name,first_name,last_name,company_name,email), site:customer_sites!grid_owner_information_requests_customer_site_id_fkey(street,postal_code,city,site_name)')
    .in('request_type', ACTIVE_FACILITY_REQUEST_TYPES)
    .in('status', ACTIVE_FACILITY_LOOKUP_STATUSES)
    .order('updated_at', { ascending: false })
    .limit(100)

  if (companyId) facilityRequestsQuery = facilityRequestsQuery.eq('company_id', companyId)

  const { data: joinedFacilityRequestsData, error: joinedFacilityRequestsError } = await facilityRequestsQuery

  let facilityRequestsData: unknown[] = (joinedFacilityRequestsData ?? []) as unknown[]
  let facilityRequestsUnavailable = false
  if (joinedFacilityRequestsError) {
    let fallbackQuery = supabase
      .from('grid_owner_information_requests')
      .select('id,company_id,customer_id,customer_site_id,grid_owner_id,grid_area_code,price_area,status,channel,requires_poa,facility_id,metering_point_id,requested_fields,case_reference,recipient_email,poa_id,sent_at,created_at,updated_at')
      .in('request_type', ACTIVE_FACILITY_REQUEST_TYPES)
      .in('status', ACTIVE_FACILITY_LOOKUP_STATUSES)
      .order('updated_at', { ascending: false })
      .limit(100)
    if (companyId) fallbackQuery = fallbackQuery.eq('company_id', companyId)
    const fallback = await fallbackQuery
    facilityRequestsUnavailable = Boolean(fallback.error)
    facilityRequestsData = facilityRequestsUnavailable ? [] : ((fallback.data ?? []) as unknown[])
  }

  const facilityRequests = (facilityRequestsData ?? []) as unknown as FacilityLookupRequestRow[]
  const writableCompanies = new Set<string>()
  const requestCompanyIds = [...new Set(facilityRequests.map((request) => request.company_id).filter(Boolean))]
  if (requestCompanyIds.length > 0 && await canPresentAdminAction(['customers.write'])) {
    const { data: companies, error: companyError } = await supabase
      .from('companies')
      .select('id,status')
      .in('id', requestCompanyIds)
    if (companyError) throw companyError

    for (const company of companies ?? []) {
      if (isCompanyWritableInTenantWorkspace(company.status)) writableCompanies.add(company.id)
    }
  }
  // Multiple customer/site foreign keys need explicit relationship hints above.
  // grid_owner_id has no PostgREST relationship, so load its display data in bulk.
  const gridOwnerIds = [...new Set(facilityRequests.flatMap((request) => request.grid_owner_id ? [request.grid_owner_id] : []))]
  if (gridOwnerIds.length > 0) {
    const { data: gridOwners, error: gridOwnersError } = await supabase
      .from('grid_owners')
      .select('id,name,ediel_id,owner_code')
      .in('id', gridOwnerIds)
    if (!gridOwnersError) {
      const gridOwnerById = new Map((gridOwners ?? []).map((owner) => [owner.id, owner]))
      for (const request of facilityRequests) {
        request.grid_owner = request.grid_owner_id ? gridOwnerById.get(request.grid_owner_id) ?? null : null
      }
    }
  }

  const missingAuthorization = queue.filter((item) => item.status === 'missing_authorization').length
  const needsFacilityData = queue.filter((item) => item.status === 'needs_facility_data').length
  const needsGridOwnerReview = queue.filter((item) => item.status === 'needs_grid_owner_review').length
  const awaitingGridOwner = queue.filter((item) => item.status === 'awaiting_grid_owner').length
  const readyForSwitch = queue.filter((item) => item.status === 'ready_for_switch').length

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Anläggningsuppgifter"
        subtitle="Kö för kunder där anläggnings-ID, mätpunkt, nätägare, elområde eller fullmakt behöver kompletteras innan leverantörsbyte."
        userEmail={context.email}
        workspaceName={isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName}
        workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
      />

      <main className="space-y-4 p-4 lg:p-6">
        {errorMessage ? (
          <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">{errorMessage}</p>
        ) : null}
        <section className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-950 shadow-sm">
          <div className="font-bold">Affärsregel</div>
          <p className="mt-1 leading-6">
            Adress och postnummer får användas som förslag. Verifierad sanning är nätområdeskod, anläggnings-ID, mätpunkt eller bekräftelse från nätägare. Systemet får inte starta leverantörsbyte när kritiska anläggningsuppgifter saknas.
          </p>
        </section>

        <section className="grid grid-cols-2 gap-2 xl:grid-cols-5">
          <StatCard label="Saknar fullmakt" value={missingAuthorization} description="Utskick stoppas tills signerad fullmakt finns." />
          <StatCard label="Saknar uppgifter" value={needsFacilityData} description="Anläggnings-ID, mätpunkt eller elområde saknas." />
          <StatCard label="Nätägare behöver verifieras" value={needsGridOwnerReview} description="Förslag måste verifieras före leverantörsbyte." />
          <StatCard label="Väntar nätägare" value={awaitingGridOwner} description="Begäran är skickad eller köad." />
          <StatCard label="Redo" value={readyForSwitch} description="Kan fortsätta mot leverantörsbyte." />
        </section>

        {facilityRequestsUnavailable ? (
          <section role="alert" className="rounded-3xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <h2 className="text-lg font-bold">Aktiva nätägarbegäranden kunde inte läsas</h2>
            <p className="mt-1">Ladda om sidan för att försöka igen.</p>
          </section>
        ) : facilityRequests.length > 0 ? (
          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-bold text-slate-950">Aktiva nätägarbegäranden</h2>
              <p className="mt-1 text-sm text-slate-600">Registrera manuellt skickade begäranden och nätägarens svar.</p>
            </div>
            <div className="grid gap-4">
              {facilityRequests.map((request) => <FacilityLookupRequestCard key={request.id} request={request} showTechnicalLinks={isPlatformAdmin} canWrite={writableCompanies.has(request.company_id)} canReadCustomer={canReadCustomer} />)}
            </div>
          </section>
        ) : null}

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-6 py-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-950">Arbetskö för anläggningsuppgifter</h2>
                <p className="mt-1 text-sm text-slate-600">Visar bara kundkopplade anläggningar med aktiv brist, väntande nätägarsvar eller nästa åtgärd.</p>
              </div>
              <Link href="/admin/work-queue" className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50">
                Öppna hela arbetskön
              </Link>
            </div>
          </div>

          {queue.length === 0 ? (
            <EmptyState canReadCustomers={canReadCustomers} canCreateCustomer={canCreateCustomer} />
          ) : (
            <div className="min-w-0">
              <table className="w-full table-fixed divide-y divide-slate-200 text-sm [&_td]:min-w-0 [&_td]:break-words max-xl:[&_tbody_tr]:grid max-xl:[&_tbody_tr]:grid-cols-1 max-xl:[&_td]:px-4 max-xl:[&_td]:py-2 max-xl:[&_tbody_tr]:p-2">
                <thead className="sr-only bg-slate-50 text-left text-xs font-bold uppercase tracking-[0.14em] text-slate-600 xl:not-sr-only xl:table-header-group">
                  <tr>
                    <th className="px-6 py-4">Kund</th>
                    <th className="px-6 py-4">Anläggning</th>
                    <th className="px-6 py-4">Status</th>
                    <th className="px-6 py-4">Saknas</th>
                    <th className="px-6 py-4">Prioritet</th>
                    <th className="px-6 py-4">Åtgärd</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {queue.map((item) => (
                    <FacilityRow key={`${item.id}-${item.status}`} item={item} canReadCustomer={canReadCustomer} showTechnicalLinks={isPlatformAdmin} />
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
