import { adminProblem } from '@/lib/admin/adminProblem'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/supabase/database.types'
import { undecidedMessages } from '@/components/admin/undecidedMessages'
import { readFacilityRequestDiagnostics } from '@/lib/customers/facilityRequestDiagnostics'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { mailFailure, mailStatus } from '@/lib/ui/mailLabels'
import { requestLabel, requestStatus } from './labels'
import ManualMailAiReading from './ManualMailAiReading'
import { testManualMailAiConnection } from './actions'
import SubmitButton from '@/components/admin/customers/document-card/SubmitButton'

export const dynamic = 'force-dynamic'

type RequestRow = {
  id: string
  company_id: string
  customer_id: string | null
  customer_site_id: string | null
  grid_owner_id: string | null
  request_type: string
  channel: string | null
  status: string | null
  dispatch_status: string | null
  case_reference: string | null
  recipient_email: string | null
  from_email: string | null
  reply_to: string | null
  poa_id: string | null
  confidence_score: number | null
  last_error_code: string | null
  last_error_message: string | null
  created_at: string | null
  updated_at: string | null
}

type OutboxRow = {
  id: string
  request_id: string | null
  status: string
  provider: string
  provider_message_id: string | null
  attempts: number
  last_error: string | null
  to_email: string
  from_email: string | null
  sent_at: string | null
}

type DiagnosticsViews = Pick<Database['public']['Views'], 'gridex_manual_mail_diagnostics_v1'>
type DiagnosticsDb = Pick<SupabaseClient<{
  public: { Tables: Record<never, never>; Views: DiagnosticsViews; Functions: Record<never, never> }
}>, 'from'>
type InboundRow = DiagnosticsViews['gridex_manual_mail_diagnostics_v1']['Row']

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  try {
    return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(value))
  } catch {
    return '—'
  }
}

function shortId(value: string | null | undefined): string {
  return value ? value.slice(0, 8) : '—'
}

function resolutionLabel(value: string | null): string {
  if (value === 'matched') return 'Matchad'
  if (value === 'ambiguous') return 'Tvetydig'
  if (value === 'ignored') return 'Ej betrodd'
  return 'Ej matchad'
}

export default async function ManualRequestDiagnosticsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const context = await requirePlatformAdminAccess()
  const params = await searchParams
  const aiTest = typeof params.ai_test === 'string' ? params.ai_test : null
  const aiTestMessages: Record<string, string> = {
    ok: 'AI-testet lyckades: tjänsten läste avtalslutet i ett syntetiskt svar. Ingen kunddata eller e-post användes.',
    not_configured: 'AI-nyckeln saknas i den körande servermiljön. Kontrollera Production-inställningen och driftsättningen.',
    authentication: 'AI-nyckelns behörighet behöver kontrolleras. Responses API måste tillåta anrop.',
    rate_limited: 'Anropsgränsen nåddes. Vänta en minut innan nästa anslutningstest.',
    provider_unavailable: 'AI-tjänsten kunde inte nås eller avvisade anropet. Kontrollera leverantörens inställningar.',
    transport_error: 'AI-anropet kunde inte slutföras.', invalid_output: 'AI-svaret klarade inte kontrollen av det syntetiska avtalslutet.',
  }
  const supabase = await createSupabaseServerClient()
  const diagnostics: DiagnosticsDb = supabase

  const [requestsResult, inboundResult] = await Promise.all([
    supabase
      .from('grid_owner_information_requests')
      .select('id,company_id,customer_id,customer_site_id,grid_owner_id,request_type,channel,status,dispatch_status,case_reference,recipient_email,from_email,reply_to,poa_id,confidence_score,last_error_code,last_error_message,created_at,updated_at')
      .eq('channel', 'manual_email')
      .order('updated_at', { ascending: false })
      .limit(100),
    diagnostics
      .from('gridex_manual_mail_diagnostics_v1')
      .select('id,company_id,request_id,grid_owner_id,customer_id,customer_site_id,metering_point_id,resolution_status,tenant_resolution_method,entity_resolution_method,intent,business_process,processing_state,from_email,to_email,subject,provider_message_id,in_reply_to,confidence_score,received_at,extracted_payload')
      .order('received_at', { ascending: false })
      .limit(150),
  ])

  const requests = (requestsResult.error ? [] : requestsResult.data ?? []) as RequestRow[]
  const inboundUnavailable = inboundResult.error || inboundResult.data?.some(row => !row.id)
  const recentInbound: InboundRow[] = inboundUnavailable ? [] : inboundResult.data ?? []
  const requestIds = requests.map((row) => row.id)
  const requestDiagnostics = await readFacilityRequestDiagnostics(supabase, requestIds)

  const outboxResult = requestIds.length
    ? await supabase
        .from('manual_email_outbox')
        .select('id,request_id,status,provider,provider_message_id,attempts,last_error,to_email,from_email,sent_at')
        .in('request_id', requestIds)
        .limit(300)
    : { data: [], error: null }

  const outboxByRequest = new Map<string, OutboxRow[]>()
  for (const row of (outboxResult.error ? [] : outboxResult.data ?? []) as OutboxRow[]) {
    if (!row.request_id) continue
    const list = outboxByRequest.get(row.request_id) ?? []
    list.push(row)
    outboxByRequest.set(row.request_id, list)
  }

  const inboundByRequest = new Map<string, InboundRow[]>()
  for (const row of recentInbound) {
    if (!row.request_id) continue
    const list = inboundByRequest.get(row.request_id) ?? []
    list.push(row)
    inboundByRequest.set(row.request_id, list)
  }

  const undecided = await undecidedMessages({ table: 'manual_inbound_messages' })
  const unresolvedCount = recentInbound.filter((row) => row.resolution_status !== 'matched').length

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Manuella informationsbegäranden – diagnostik"
        subtitle="Kontrollera att nätägarens svar har kopplats till rätt bolag och kund. Endast för plattformsadministratörer."
        userEmail={context.email}
        workspaceName="Gridex Platform"
        workspaceMode="platform"
      />

      <main className="space-y-6 p-6 lg:p-8">
        <nav aria-label="Mejlhantering" className="flex flex-wrap gap-4"><Link href="/admin/mail-review" className="font-semibold underline">Mejlgranskning – alla svar som behöver kontrolleras</Link><Link href="/admin/powers-of-attorney" className="underline">Fullmakter</Link></nav>
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-black text-slate-950">AI-läsning av mejlsvar</h2>
          <p className="mt-1 text-sm text-slate-600">AI lämnar förslag med källcitat för granskning. Testet använder en fast exempeltext och skickar inga mejl.</p>
          <form action={testManualMailAiConnection} className="mt-3">
            <SubmitButton idleLabel="Testa AI-anslutningen" pendingLabel="Testar AI-anslutningen…" />
          </form>
          {aiTest && aiTestMessages[aiTest] ? <p role="status" className={`mt-3 text-sm ${aiTest === 'ok' ? 'text-emerald-800' : 'text-amber-800'}`}>{aiTestMessages[aiTest]}</p> : null}
        </section>
        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">Manuella ärenden</div>
            <div className="mt-2 text-3xl font-black text-slate-950">{requestsResult.error ? '—' : requests.length}</div>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">Senaste inkommande</div>
            <div className="mt-2 text-3xl font-black text-slate-950">{inboundUnavailable ? '—' : recentInbound.length}</div>
          </div>
          <div className="rounded-3xl border border-amber-200 bg-amber-50 p-5 shadow-sm">
            <div className="text-xs font-bold uppercase tracking-[0.12em] text-amber-800">Behöver korrelationskontroll</div>
            <div className="mt-2 text-3xl font-black text-amber-950">{inboundUnavailable ? '—' : unresolvedCount}</div>
          </div>
        </section>

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="font-black text-slate-950">Nätägarärenden</h2>
            <p className="mt-1 text-sm text-slate-500">Utgående mejl, meddelande-ID och svar för varje begäran.</p>
            {outboxResult.error ? <p role="alert" className="mt-1 text-sm text-amber-800">{adminProblem('GX-MANUAL-REQUESTS-01', 'Utgående mejl kunde inte läsas.')}</p> : null}
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-[0.12em] text-slate-500">
                <tr>
                  <th className="px-4 py-3">Ärende</th>
                  <th className="px-4 py-3">Status och utskick</th>
                  <th className="px-4 py-3">Adresser</th>
                  <th className="px-4 py-3">Utgående</th>
                  <th className="px-4 py-3">Inkommande</th>
                  <th className="px-4 py-3">Fullmakt / Confidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {requests.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-600">
                    {requestsResult.error ? <p role="alert">{adminProblem('GX-MANUAL-REQUESTS-02', 'Manuella begäranden kunde inte läsas.')}</p> : 'Inga manuella begäranden ännu.'}
                  </td></tr>
                ) : requests.map((row) => {
                  const outbox = outboxByRequest.get(row.id) ?? []
                  const inbound = inboundByRequest.get(row.id) ?? []
                  return (
                    <tr key={row.id} id={`request-${row.id}`} className="align-top hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-950">{row.case_reference ?? row.id.slice(0, 8)}</div>
                        <div className="mt-1 text-xs text-slate-500">{requestLabel(row.request_type)}</div>
                        <div className="mt-1 text-xs text-slate-400">bolag {shortId(row.company_id)} · kund {shortId(row.customer_id)} · anläggning {shortId(row.customer_site_id)}</div>
                        <div className="text-xs text-slate-400">Uppdaterad {formatDate(row.updated_at)}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <div className="font-semibold">{requestStatus(row.status)}</div>
                        <div className="text-slate-500">Utskick: {mailStatus(row.dispatch_status)}</div>
                        {row.last_error_code ? <div className="mt-1 text-red-700">{mailFailure(row.last_error_code ?? row.last_error_message ?? requestDiagnostics.get(row.id)?.last_error_message)}</div> : null}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <div>till: {row.recipient_email ?? '—'}</div>
                        <div>från: {row.from_email ?? '—'}</div>
                        <div>Svarsadress: {row.reply_to ?? '—'}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {outboxResult.error ? adminProblem('GX-MANUAL-REQUESTS-03', 'Kunde inte läsas') : outbox.length === 0 ? '—' : outbox.map((o) => (
                          <div key={o.id} className="mb-2">
                            <span className="font-semibold">{mailStatus(o.status)}</span> · försök {o.attempts}
                            <div className="break-all text-slate-500">{o.provider_message_id ?? 'meddelande-ID saknas'}{o.sent_at ? ` · ${formatDate(o.sent_at)}` : ''}</div>
                            {o.last_error ? <div className="text-red-700">{mailFailure(o.last_error)}</div> : null}
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {inboundUnavailable ? adminProblem('GX-MANUAL-REQUESTS-04', 'Kunde inte läsas') : inbound.length === 0 ? '—' : inbound.map((i) => (
                          <div key={i.id} className="mb-2">
                            <span className="font-semibold">{resolutionLabel(i.resolution_status)}</span>
                            <div className="text-slate-500">{requestLabel(i.intent)} · {requestStatus(i.processing_state ?? 'received')}</div>
                            <div className="text-slate-500">{i.from_email ?? '—'} · säkerhet {i.confidence_score ?? '—'} · {formatDate(i.received_at)}</div>
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <div>Fullmakt: {row.poa_id ? row.poa_id.slice(0, 8) : 'saknas'}</div>
                        <div className="text-slate-500">Tolkningssäkerhet: {row.confidence_score ?? '—'}</div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="font-black text-slate-950">Inkommande korrelationskö</h2>
            <p className="mt-1 text-sm text-slate-500">Här visas de senaste manuella mejlen, även svar utan GX-FIR och mejl som ännu saknar säker koppling till bolag eller kund.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-[0.12em] text-slate-500">
                <tr>
                  <th className="px-4 py-3">Mottaget</th>
                  <th className="px-4 py-3">Korrelation</th>
                  <th className="px-4 py-3">Bolag, kund och anläggning</th>
                  <th className="px-4 py-3">Process</th>
                  <th className="px-4 py-3">Svarsreferenser</th>
                  <th className="px-4 py-3">Avsändare</th>
                  <th className="px-4 py-3">AI-läsning</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {recentInbound.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-600">
                    {inboundUnavailable ? <p role="alert">{adminProblem('GX-MANUAL-REQUESTS-05', 'Inkommande mejl kunde inte läsas.')}</p> : 'Inga inkommande manuella mail ännu.'}
                  </td></tr>
                ) : recentInbound.map((row) => (
                  <tr key={row.id} id={`request-${row.id}`} className="align-top hover:bg-slate-50">
                    <td className="px-4 py-3 text-xs text-slate-700">
                      <div className="font-semibold">{formatDate(row.received_at)}</div>
                      <div className="mt-1 max-w-[280px] truncate text-slate-500">{row.subject ?? '(utan ämne)'}</div>
                      <div className="text-slate-400">mail {shortId(row.id)}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      <div className="font-bold">{resolutionLabel(row.resolution_status)}</div>
                      <div className="mt-1 text-slate-500">Bolag via: {requestLabel(row.tenant_resolution_method)}</div>
                      <div className="text-slate-500">Ärende via: {requestLabel(row.entity_resolution_method)}</div>
                      <div className="text-slate-500">Status: {requestStatus(row.processing_state ?? 'received')}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      <div>bolag {shortId(row.company_id)}</div>
                      <div>kund {shortId(row.customer_id)}</div>
                      <div>anläggning {shortId(row.customer_site_id)}</div>
                      <div>mätpunkt {shortId(row.metering_point_id)}</div>
                      <div>begäran {shortId(row.request_id)}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      <div className="font-semibold">{requestLabel(row.intent)}</div>
                      <div className="text-slate-500">{requestLabel(row.business_process)}</div>
                      <div className="text-slate-500">Tolkningssäkerhet {row.confidence_score ?? '—'}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      <div className="max-w-[260px] break-all">Svar på: {row.in_reply_to ?? '—'}</div>
                      <div className="mt-1 max-w-[260px] break-all text-slate-500">Meddelande-ID: {row.provider_message_id ?? '—'}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      <div className="break-all">{row.from_email ?? '—'}</div>
                      <div className="mt-1 break-all text-slate-500">till {row.to_email ?? '—'}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      <ManualMailAiReading payload={row.extracted_payload} companyId={row.company_id} customerId={row.customer_id} requestId={row.request_id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        {undecided}
      </main>
    </div>
  )
}
