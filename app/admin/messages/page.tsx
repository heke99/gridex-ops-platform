import { OperationFailure } from '@/components/admin/OperationFailure'
import AdminActionsMenu from "@/components/admin/ui/AdminActionsMenu"
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess, isPlatformAdminContext } from '@/lib/admin/guards'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { supabaseService } from '@/lib/supabase/service'
import { gridexBusinessMessageLabel } from '@/lib/ediel/businessLabels'
import { formatAdminDateTime } from '@/lib/ui/format'
import type { EdielMessageRow } from '@/lib/ediel/types'

export const dynamic = 'force-dynamic'

type PageProps = {
  searchParams: Promise<{
    q?: string
    direction?: string
    family?: string
    status?: string
    from?: string
    to?: string
    grid_owner?: string
    customer_id?: string
  }>
}

// Represents an outbound_request row without a linked ediel_message
type PendingOutboundRow = {
  _rowKind: 'outbound'
  id: string
  company_id: string | null
  source_type: string | null
  source_id: string | null
  request_type: string | null
  status: string | null
  customer_id: string | null
  site_id: string | null
  grid_owner_id: string | null
  message_family: string | null
  message_code: string | null
  ediel_route_profile_id: string | null
  failure_reason: string | null
  created_at: string | null
}

// Represents a grid_owner_data_request row that is stuck/pending
type PendingGodrRow = {
  _rowKind: 'godr'
  id: string
  company_id: string | null
  customer_id: string | null
  site_id: string | null
  grid_owner_id: string | null
  request_scope: string | null
  status: string | null
  created_at: string | null
}

function firstParam(v: string | string[] | undefined): string | null {
  if (Array.isArray(v)) return v[0] ?? null
  return v ?? null
}

function statusLabel(status: string | null | undefined): string {
  const labels: Record<string, string> = {
    draft: 'Utkast',
    queued: 'I kö',
    prepared: 'Förberett',
    sent: 'Skickat',
    received: 'Mottaget',
    awaiting_contrl: 'Väntar kvittens',
    awaiting_aperak: 'Väntar på mottagningsbesked',
    acknowledged: 'Mottagandet bekräftat',
    failed: 'Misslyckat',
    cancelled: 'Avbrutet',
    parsed: 'Inläst',
    validated: 'Kontrollerat',
  }
  return labels[String(status ?? '')] ?? 'Status behöver granskas'
}

function statusTone(status: string | null | undefined): string {
  const s = String(status ?? '')
  if (['sent', 'acknowledged', 'validated', 'received'].includes(s)) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  }
  if (['draft', 'queued', 'prepared', 'parsed', 'awaiting_contrl', 'awaiting_aperak'].includes(s)) {
    return 'border-amber-200 bg-amber-50 text-amber-700'
  }
  if (['failed', 'cancelled'].includes(s)) {
    return 'border-red-200 bg-red-50 text-red-700'
  }
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

function directionLabel(direction: string | null): string {
  if (direction === 'outbound') return 'Utgående'
  if (direction === 'inbound') return 'Inkommande'
  return direction ?? '—'
}

function directionTone(direction: string | null): string {
  if (direction === 'outbound') return 'border-blue-200 bg-blue-50 text-blue-700'
  if (direction === 'inbound') return 'border-purple-200 bg-purple-50 text-purple-700'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

function Pill({ text, tone }: { text: string; tone?: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tone ?? 'border-slate-200 bg-slate-50 text-slate-700'}`}
    >
      {text}
    </span>
  )
}

type CustomerRow = { id: string; full_name?: string | null; customer_number?: string | null; first_name?: string | null; last_name?: string | null; company_name?: string | null }
type GridOwnerRow = { id: string; company_id: string | null; name?: string | null }

export default async function MessagesPage({ searchParams }: PageProps) {
  const access = await requireAdminPageKeyAccess('operations.tasks')
  const isPlatformAdmin = isPlatformAdminContext(access)
  const scope = await resolveAdminTenantReadScope(access)

  const params = await searchParams
  const q = firstParam(params.q)?.toLowerCase() ?? null
  const directionFilter = firstParam(params.direction)
  const familyFilter = firstParam(params.family)
  const statusFilter = firstParam(params.status)
  const fromFilter = firstParam(params.from)
  const toFilter = firstParam(params.to)
  const gridOwnerFilter = firstParam(params.grid_owner)
  const customerIdFilter = firstParam(params.customer_id)

  // Query ediel_messages
  let query = supabaseService
    .from('ediel_messages')
    .select('id,company_id,direction,message_family,message_code,message_version,status,sender_ediel_id,receiver_ediel_id,customer_id,site_id,grid_owner_id,outbound_request_id,grid_owner_data_request_id,external_reference,transaction_reference,message_sent_at,message_received_at,created_at,failure_reason')
    .order('created_at', { ascending: false })
    .limit(100)

  if (!isPlatformAdmin && scope.companyId) {
    query = query.eq('company_id', scope.companyId)
  } else if (isPlatformAdmin && scope.companyId) {
    query = query.eq('company_id', scope.companyId)
  }

  if (directionFilter) query = query.eq('direction', directionFilter)
  if (familyFilter) query = query.eq('message_family', familyFilter)
  if (statusFilter) query = query.eq('status', statusFilter)
  if (fromFilter) query = query.gte('created_at', fromFilter)
  if (toFilter) query = query.lte('created_at', toFilter + 'T23:59:59Z')
  if (gridOwnerFilter) query = query.eq('grid_owner_id', gridOwnerFilter)

  const { data: rawMessages, error: messagesError } = await query
  if (messagesError && !['42703', 'PGRST204'].includes(String((messagesError as { code?: string }).code ?? ''))) {
    throw messagesError
  }

  // Query outbound_requests without a linked ediel_message (pre-message operational rows)
  // Only show when no direction/family/status filter is active (these only apply to ediel_messages)
  const showOperationalRows = !directionFilter && !familyFilter

  let pendingOutboundRows: PendingOutboundRow[] = []
  let pendingGodrRows: PendingGodrRow[] = []

  if (showOperationalRows) {
    // Include FAILED pre-message outbound (e.g. a Z01 repair that could not be
    // prepared) so failed/repaired rows are visible even without an ediel_message.
    // Still exclude truly terminal sent/completed/cancelled rows.
    let outboundQuery = supabaseService
      .from('outbound_requests')
      .select('id,company_id,source_type,source_id,request_type,status,customer_id,site_id,grid_owner_id,message_family,message_code,ediel_route_profile_id,failure_reason,created_at,linked_ediel_messages:ediel_messages!ediel_messages_outbound_request_id_fkey(id)')
      .is('linked_ediel_messages', null)
      .not('status', 'in', '("sent","completed","cancelled")')
      .order('created_at', { ascending: false })
      .limit(50)

    if (scope.companyId) outboundQuery = outboundQuery.eq('company_id', scope.companyId)
    if (customerIdFilter) outboundQuery = outboundQuery.eq('customer_id', customerIdFilter)
    if (fromFilter) outboundQuery = outboundQuery.gte('created_at', fromFilter)
    if (toFilter) outboundQuery = outboundQuery.lte('created_at', toFilter + 'T23:59:59Z')

    const { data: outboundData, error: outboundError } = await outboundQuery
    if (!outboundError || ['42703', 'PGRST204', '42P01'].includes(String((outboundError as { code?: string }).code ?? ''))) {
      pendingOutboundRows = (outboundData ?? []).map((row) => ({
        ...(row as unknown as Omit<PendingOutboundRow, '_rowKind'>),
        _rowKind: 'outbound' as const,
      }))
    }

    let godrQuery = supabaseService
      .from('grid_owner_data_requests')
      .select('id,company_id,customer_id,site_id,grid_owner_id,request_scope,status,created_at')
      .in('status', ['pending', 'queued', 'processing', 'draft'])
      .order('created_at', { ascending: false })
      .limit(50)

    if (scope.companyId) godrQuery = godrQuery.eq('company_id', scope.companyId)
    if (customerIdFilter) godrQuery = godrQuery.eq('customer_id', customerIdFilter)
    if (gridOwnerFilter) godrQuery = godrQuery.eq('grid_owner_id', gridOwnerFilter)
    if (fromFilter) godrQuery = godrQuery.gte('created_at', fromFilter)
    if (toFilter) godrQuery = godrQuery.lte('created_at', toFilter + 'T23:59:59Z')

    const { data: godrData, error: godrError } = await godrQuery
    if (!godrError || ['42703', 'PGRST204', '42P01'].includes(String((godrError as { code?: string }).code ?? ''))) {
      pendingGodrRows = ((godrData ?? []) as PendingGodrRow[]).map((r) => ({ ...r, _rowKind: 'godr' as const }))
    }
  }

  let messages = ((rawMessages ?? []) as EdielMessageRow[])

  // Collect all customer IDs across all row kinds for name lookup
  const allCustomerIds = new Set<string>()
  messages.forEach((m) => { if (m.customer_id) allCustomerIds.add(m.customer_id) })
  pendingOutboundRows.forEach((r) => { if (r.customer_id) allCustomerIds.add(r.customer_id) })
  pendingGodrRows.forEach((r) => { if (r.customer_id) allCustomerIds.add(r.customer_id) })

  const customerMap = new Map<string, CustomerRow>()
  if (allCustomerIds.size > 0) {
    let customerQuery = supabaseService
      .from('customers')
      .select('id,full_name,first_name,last_name,company_name,customer_number')
      .in('id', [...allCustomerIds])
    if (scope.companyId) customerQuery = customerQuery.eq('company_id', scope.companyId)
    const { data: customers } = await customerQuery
    for (const c of (customers ?? []) as CustomerRow[]) {
      customerMap.set(c.id, c)
    }
  }

  // Collect all grid owner IDs
  const allGridOwnerIds = new Set<string>()
  messages.forEach((m) => { if (m.grid_owner_id) allGridOwnerIds.add(m.grid_owner_id) })
  pendingGodrRows.forEach((r) => { if (r.grid_owner_id) allGridOwnerIds.add(r.grid_owner_id) })
  pendingOutboundRows.forEach((r) => { if (r.grid_owner_id) allGridOwnerIds.add(r.grid_owner_id) })

  const gridOwnerMap = new Map<string, GridOwnerRow>()
  if (allGridOwnerIds.size > 0) {
    const { data: gos } = await supabaseService
      .from('grid_owners')
      .select('id,name,company_id')
      .in('id', [...allGridOwnerIds])
    for (const g of (gos ?? []) as GridOwnerRow[]) {
      gridOwnerMap.set(g.id, g)
    }
  }

  function customerLabel(customerId: string | null): string {
    if (!customerId) return '—'
    const c = customerMap.get(customerId)
    if (!c) return 'Kunduppgifter saknas'
    return c.company_name || c.full_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.customer_number || 'Kunduppgifter saknas'
  }

  function gridOwnerLabel(id: string | null, companyId: string | null | undefined): string {
    if (!id) return '—'
    const g = gridOwnerMap.get(id)
    if (!g || (g.company_id !== null && g.company_id !== companyId)) return 'Nätägaruppgifter saknas'
    return g.name ?? 'Nätägaruppgifter saknas'
  }

  // Search the same bounded, company-scoped records shown in this view.
  if (q) {
    const matches = (row: { company_id?: string | null; customer_id: string | null; grid_owner_id: string | null; created_at: string | null }, extra: unknown[] = []) => {
      const customer = row.customer_id ? customerMap.get(row.customer_id) : null
      return [customerLabel(row.customer_id), customer?.customer_number, gridOwnerLabel(row.grid_owner_id, row.company_id), row.created_at, formatAdminDateTime(row.created_at), ...extra]
        .filter(Boolean).join(' ').toLocaleLowerCase('sv-SE').includes(q)
    }
    messages = messages.filter(m => matches(m, [m.external_reference, m.transaction_reference, m.sender_ediel_id, m.receiver_ediel_id, m.message_family, m.message_code, m.id, gridexBusinessMessageLabel({ family: m.message_family, code: m.message_code })]))
    pendingOutboundRows = pendingOutboundRows.filter(row => matches(row))
    pendingGodrRows = pendingGodrRows.filter(row => matches(row))
  }

  const filterUrl = (overrides: Record<string, string | null>) => {
    const base: Record<string, string> = {}
    if (q) base.q = q
    if (directionFilter) base.direction = directionFilter
    if (familyFilter) base.family = familyFilter
    if (statusFilter) base.status = statusFilter
    if (fromFilter) base.from = fromFilter
    if (toFilter) base.to = toFilter
    if (gridOwnerFilter) base.grid_owner = gridOwnerFilter
    const merged: Record<string, string> = { ...base }
    for (const [k, v] of Object.entries(overrides)) {
      if (v === null) {
        delete merged[k]
      } else {
        merged[k] = v
      }
    }
    const qs = new URLSearchParams(merged).toString()
    return `/admin/messages${qs ? '?' + qs : ''}`
  }

  const MESSAGE_FAMILIES = ['PRODAT', 'UTILTS', 'CONTRL', 'APERAK']
  const STATUSES = ['draft', 'queued', 'prepared', 'sent', 'received', 'acknowledged', 'failed', 'cancelled']

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Meddelanden"
        subtitle={isPlatformAdmin ? 'EDIEL-meddelanden, utskick och kommunikationshistorik' : 'Meddelanden och utskick i kundernas ärenden'}
        workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
      />

      <main className="mx-auto min-w-0 max-w-7xl p-4 lg:p-6 [&_input]:min-w-0 [&_input]:w-full [&_select]:min-w-0 [&_select]:w-full">
        {/* Filters */}
        <form method="GET" className="mb-4 grid min-w-0 grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
          <input
            name="q" aria-label="Sök meddelanden"
            defaultValue={q ?? ''}
            placeholder={isPlatformAdmin ? "Sök referens, Ediel-ID…" : "Sök kund, kundnummer eller nätägare…"}
            className="rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />
          <select
            name="status" aria-label="Status"
            defaultValue={statusFilter ?? ''}
            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm"
          >
            <option value="">Alla statusar</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{statusLabel(s)}</option>
            ))}
          </select>
          <details open={Boolean(directionFilter || familyFilter || fromFilter || toFilter)} className="sm:col-span-2 lg:col-span-3"><summary className="cursor-pointer text-sm font-semibold text-slate-700">Fler filter</summary><div className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"><select
            name="direction" aria-label="Riktning"
            defaultValue={directionFilter ?? ''}
            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm"
          >
            <option value="">Alla riktningar</option>
            <option value="outbound">Utgående</option>
            <option value="inbound">Inkommande</option>
          </select><select
            name="family" aria-label="Meddelandetyp"
            defaultValue={familyFilter ?? ''}
            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm"
          >
            <option value="">Alla typer</option>
            {MESSAGE_FAMILIES.map((f) => (
              <option key={f} value={f}>{isPlatformAdmin ? f : ({ PRODAT: 'Kund- och anläggningsärenden', UTILTS: 'Mätvärden', CONTRL: 'Mottagningsbekräftelser', APERAK: 'Mottagningsbesked' } as Record<string, string>)[f] ?? 'Övriga meddelanden'}</option>
            ))}
          </select><input
            name="from" aria-label="Från datum"
            type="date"
            defaultValue={fromFilter ?? ''}
            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm"
          /><input
            name="to" aria-label="Till datum"
            type="date"
            defaultValue={toFilter ?? ''}
            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm"
          /></div></details>
          <button
            type="submit"
            className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
          >
            Filtrera
          </button>
          {(q || directionFilter || familyFilter || statusFilter || fromFilter || toFilter) ? (
            <Link
              href="/admin/messages"
              className="rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              Rensa filter
            </Link>
          ) : null}
        </form>

        {/* Message count */}
        <p className="mb-4 text-sm text-slate-500">
          {messages.length} meddelande{messages.length !== 1 ? 'n' : ''}
          {pendingOutboundRows.length > 0 || pendingGodrRows.length > 0
            ? ` · ${pendingOutboundRows.length + pendingGodrRows.length} utskick under förberedelse`
            : ''}
        </p>

        {/* Operational pre-message rows: outbound_requests and grid_owner_data_requests */}
        {showOperationalRows && (pendingOutboundRows.length > 0 || pendingGodrRows.length > 0) ? (
          <div className="mb-6 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Förberedelser och utskicksproblem</p>
            {pendingOutboundRows.map((row) => {
              const customerLink = row.customer_id ? `/admin/customers/${row.customer_id}` : null
              const isFailed = row.status === 'failed'
              const isZ01 = (row.request_type ?? '').startsWith('customer_masterdata') ||
                (String(row.message_family ?? '').toUpperCase() === 'PRODAT' && String(row.message_code ?? '').toUpperCase() === 'Z01')
              const typeLabel = isZ01
                ? isPlatformAdmin
                  ? 'Uppgiftsbegäran'
                  : 'Uppgiftsbegäran till nätägare'
                : isPlatformAdmin
                  ? (row.request_type ?? 'Outbound')
                  : 'Utgående kommunikation'
              return (
                <div
                  key={`outbound-${row.id}`}
                  className={`rounded-2xl border p-4 shadow-sm ${isFailed ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill text="Utgående" tone="border-blue-200 bg-blue-50 text-blue-700" />
                      <Pill text={typeLabel} tone={isZ01 ? 'border-orange-200 bg-orange-100 text-orange-800' : undefined} />
                      <Pill
                        text={isFailed ? 'Kunde inte skickas' : 'Förbereds för utskick'}
                        tone={isFailed ? 'border-red-200 bg-red-100 text-red-800' : 'border-amber-200 bg-amber-100 text-amber-800'}
                      />
                    </div>
                    <span className="text-xs text-slate-600">{formatAdminDateTime(row.created_at)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-4 text-sm text-slate-700">
                    <span>
                      <span className="font-medium">Kund:</span>{' '}
                      {customerLink ? (
                        <Link href={customerLink} className="text-emerald-700 hover:underline">
                          {customerLabel(row.customer_id)}
                        </Link>
                      ) : customerLabel(row.customer_id)}
                    </span>
                    {row.grid_owner_id ? <span><span className="font-medium">Nätägare:</span> {gridOwnerLabel(row.grid_owner_id, row.company_id)}</span> : null}
                    {row.status ? <span><span className="font-medium">Status:</span> {statusLabel(row.status)}</span> : null}
                    {isPlatformAdmin ? <span><span className="font-medium">Kommunikationsprofil:</span> {row.ediel_route_profile_id ? 'kopplad' : 'saknas'}</span> : null}
                  </div>
                  {isPlatformAdmin && row.failure_reason ? (
                    <div className="mt-2 text-sm text-red-700"><OperationFailure reason={row.failure_reason} kind="message" /></div>
                  ) : null}
                  {customerLink ? (
                    <Link href={customerLink} className="mt-2 inline-block text-xs font-medium text-emerald-700 hover:underline">
                      Öppna kundkort →
                    </Link>
                  ) : null}
                  {isPlatformAdmin ? (
                    <details className="mt-2 break-words text-xs text-slate-600"><summary className="cursor-pointer font-semibold">Tekniska referenser</summary><div className="mt-2 space-y-1 font-mono">
                      <div>Utskick: {row.id}</div>
                      {row.ediel_route_profile_id ? <div>route_profile: {row.ediel_route_profile_id}</div> : null}
                      {row.source_type ? <div>source: {row.source_type} / {row.source_id?.slice(0, 8)}</div> : null}
                    </div></details>
                  ) : null}
                </div>
              )
            })}
            {pendingGodrRows.map((row) => {
              const customerLink = row.customer_id ? `/admin/customers/${row.customer_id}` : null
              return (
                <div key={`godr-${row.id}`} className="rounded-2xl border border-orange-200 bg-orange-50 p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill text="Uppgiftsbegäran" tone="border-orange-200 bg-orange-100 text-orange-800" />
                      {isPlatformAdmin ? <Pill text={row.request_scope ?? 'Begäran om kunduppgifter'} /> : null}
                      <Pill text={row.status === 'pending' ? 'Förbereds' : row.status === 'draft' ? 'Förbereds' : 'I kö'} tone="border-amber-200 bg-amber-100 text-amber-800" />
                    </div>
                    <span className="text-xs text-slate-600">{formatAdminDateTime(row.created_at)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-4 text-sm text-slate-700">
                    <span>
                      <span className="font-medium">Kund:</span>{' '}
                      {customerLink ? (
                        <Link href={customerLink} className="text-emerald-700 hover:underline">
                          {customerLabel(row.customer_id)}
                        </Link>
                      ) : customerLabel(row.customer_id)}
                    </span>
                    <span><span className="font-medium">Nätägare:</span> {gridOwnerLabel(row.grid_owner_id, row.company_id)}</span>
                  </div>
                  {isPlatformAdmin ? (
                    <div className="mt-1 font-mono text-[10px] text-slate-600">
                      godr: {row.id}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : null}

        {/* EDIEL messages list */}
        {messages.length === 0 ? (
          <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center text-slate-500 shadow-sm">
            Inga meddelanden matchar filtret.
          </div>
        ) : (
          <div className="space-y-2">
            {messages.map((message) => {
              const dateStr = formatAdminDateTime(message.message_sent_at ?? message.message_received_at ?? message.created_at)
              const customerLink = message.customer_id
                ? `/admin/customers/${message.customer_id}`
                : null

              return (
                <div
                  key={message.id}
                  className="group min-w-0 break-words rounded-2xl border border-slate-200 bg-white p-4 shadow-sm hover:border-emerald-200 hover:shadow transition-shadow"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill
                        text={directionLabel(message.direction)}
                        tone={directionTone(message.direction)}
                      />
                      {/* Tenants see business language; raw EDIFACT family/code
                          is a platform-admin detail. */}
                      <Pill
                        text={
                          isPlatformAdmin
                            ? `${message.message_family ?? '—'} ${message.message_code ?? ''}`.trim()
                            : gridexBusinessMessageLabel(
                                { family: message.message_family, code: message.message_code },
                                'tenant',
                              )
                        }
                      />
                      <Pill
                        text={statusLabel(message.status)}
                        tone={statusTone(message.status)}
                      />
                    </div>
                    <span className="text-xs text-slate-600">{dateStr}</span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-4 text-sm text-slate-700">
                    <span>
                      <span className="font-medium">Kund:</span>{' '}
                      {customerLink ? (
                        <Link
                          href={customerLink}
                          className="text-emerald-700 hover:underline"
                        >
                          {customerLabel(message.customer_id)}
                        </Link>
                      ) : (
                        customerLabel(message.customer_id)
                      )}
                    </span>
                    <span>
                      <span className="font-medium">Motpart:</span>{' '}
                      {gridOwnerLabel(message.grid_owner_id, message.company_id)}
                    </span>
                    {isPlatformAdmin && message.external_reference ? (
                      <span className="font-mono text-xs text-slate-500">
                        {message.external_reference}
                      </span>
                    ) : null}
                    {isPlatformAdmin && message.failure_reason && message.status === 'failed' ? (
                      <div className="rounded-lg bg-red-50 px-2 py-0.5 text-xs text-red-700">
                        <OperationFailure reason={message.failure_reason} kind="message" />
                      </div>
                    ) : null}
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <Link
                      href={`/admin/messages/${message.id}`}
                      className="text-xs font-semibold text-emerald-700 hover:underline"
                    >
                      Visa detaljer →
                    </Link>
                    {isPlatformAdmin ? (
                      <>
                        {message.outbound_request_id ? (
                          <Link
                            href={`/admin/outbound?q=${message.outbound_request_id}`}
                            className="text-xs text-slate-600 hover:text-slate-600"
                          >
                            Utskick
                          </Link>
                        ) : null}
                        <span className="font-mono text-[10px] text-slate-600">{message.id}</span>
                      </>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Quick filter shortcuts */}
        <div className="mt-4">
          <AdminActionsMenu label="Snabbfilter">
          <Link href={filterUrl({ direction: 'outbound', status: null })} className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100">Utgående</Link>
          <Link href={filterUrl({ direction: 'inbound', status: null })} className="rounded-full border border-purple-200 bg-purple-50 px-3 py-1 text-xs font-semibold text-purple-700 hover:bg-purple-100">Inkommande</Link>
          <Link href={filterUrl({ status: 'failed', direction: null })} className="rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-100">Misslyckade</Link>
          <Link href={filterUrl({ status: 'sent', direction: null })} className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">Skickade</Link>
          <Link href={filterUrl({ family: 'PRODAT', status: null, direction: null })} className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100">{isPlatformAdmin ? 'PRODAT' : 'Kund- och anläggningsärenden'}</Link>
          </AdminActionsMenu>
        </div>
      </main>
    </div>
  )
}
