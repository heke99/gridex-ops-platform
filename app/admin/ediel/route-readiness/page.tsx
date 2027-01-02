import { adminProblem } from '@/lib/admin/adminProblem'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { isMissingSchemaError, routeReadinessLabel, routeReadinessNextStep, type RouteReadinessStatus } from '@/lib/launch/readiness'
import {
  bulkRouteReadinessByStatusAction,
  createRouteManualReviewAction,
  importSupplierContactsCsvAction,
  markContactOnlySupplierAction,
  markRouteNotRelevantAction,
  saveSupplierContactAction,
  verifyActorRouteForManualSendAction,
  materializeCompanyGridOwnerRouteAction,
  approveFirstProductionSendAction,
  bulkMaterializeOperationalRoutesAction,
} from './actions'
import { ProductionRoutes } from './ProductionRoutes'
import { loadProductionRouteOverview } from '@/lib/ediel/productionRouteOverview'
import { CLOSED_ROUTES_SHOWN, ClosedRoutes, type ClosedRoute } from './ClosedRoutes'

export const dynamic = 'force-dynamic'

// The certificate directory can be slow to answer when a company's routes are checked.
export const maxDuration = 300

type RouteReadinessRow = {
  actor_id: string
  actor_name: string | null
  legal_name: string | null
  org_number: string | null
  actor_status: string | null
  match_status: string | null
  visible_to_tenants: boolean | null
  actor_role: string | null
  message_family: string | null
  requirement_level: string | null
  route_id: string | null
  application_reference: string | null
  environment: string | null
  subaddress: string | null
  communication_type: string | null
  communication_address: string | null
  edi_charset: string | null
  edi_syntax: string | null
  party_id: string | null
  interchange_party_id: string | null
  requires_poa: boolean | null
  is_verified: boolean | null
  auto_send_allowed: boolean | null
  route_status: string | null
  route_source: string | null
  route_updated_at: string | null
  readiness_status: RouteReadinessStatus
  next_step: string | null
}

type ContactRow = {
  actor_id: string
  contact_type: string
  email: string | null
  phone: string | null
  is_verified: boolean
}

type CompanyRouteReadinessRow = {
  company_id: string
  grid_owner_id: string | null
  grid_owner_name: string | null
  grid_owner_ediel_id: string | null
  platform_actor_route_id: string | null
  message_family: string | null
  message_code: string | null
  environment: string | null
  operational_route_ready: boolean | null
  send_ready: boolean | null
  blocker_code: string | null
  readiness_message: string | null
  sender_settings_id: string | null
  production_send_lock_status: string | null
}

const ORDER: RouteReadinessStatus[] = [
  'critical_missing_route',
  'not_sendable',
  'needs_review',
  'recommended_missing_route',
  'optional_missing_route',
  'ready_verified_manual_send',
  'ready_auto_send_allowed',
  'not_required',
]

function statusTone(status: RouteReadinessStatus) {
  if (status === 'critical_missing_route' || status === 'not_sendable') return 'border-red-200 bg-red-50 text-red-800'
  if (status === 'needs_review' || status === 'recommended_missing_route') return 'border-amber-200 bg-amber-50 text-amber-900'
  if (status === 'ready_auto_send_allowed') return 'border-purple-200 bg-purple-50 text-purple-800'
  if (status === 'ready_verified_manual_send') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

function field(value: string | number | boolean | null | undefined) {
  if (value === null || value === undefined || String(value).trim().length === 0) return '—'
  if (typeof value === 'boolean') return value ? 'Ja' : 'Nej'
  return String(value)
}

const terms = new Map(Object.entries({
  grid_owner: 'Nätägare', electricity_supplier: 'Elhandlare', supplier: 'Leverantör', system_supplier: 'Systemleverantör',
  PRODAT: 'Avtalsärenden', UTILTS: 'Mätvärden', CONTACT: 'Kontakt', NONE: 'Ingen',
  active: 'Aktiv', inactive: 'Inaktiv', blocked: 'Stoppad', archived: 'Arkiverad', pending: 'Väntar',
  verified: 'Kontrollerad', draft: 'Utkast', disabled: 'Avstängd', needs_review: 'Behöver kontrolleras',
  matched: 'Uppgifterna stämmer', unmatched: 'Ingen träff', ambiguous: 'Flera träffar',
  general: 'Allmän', switching: 'Leverantörsbyte', moving: 'Flytt', customer_service: 'Kundservice',
  billing: 'Fakturering', poa: 'Fullmakt', policy: 'Avtalsvillkor',
}))
function term(value?: string | null) {
  return value ? terms.get(value) ?? 'Behöver kontrolleras' : '—'
}

function summary(rows: RouteReadinessRow[]) {
  const counts = new Map<RouteReadinessStatus, number>()
  for (const row of rows) counts.set(row.readiness_status, (counts.get(row.readiness_status) ?? 0) + 1)
  return ORDER.map((status) => ({ status, count: counts.get(status) ?? 0 }))
}

async function loadRouteReadiness() {
  const result = await supabaseService
    .from('gridex_route_readiness_v')
    .select('actor_id, actor_name, legal_name, org_number, actor_status, match_status, visible_to_tenants, actor_role, message_family, requirement_level, route_id, application_reference, environment, subaddress, communication_type, communication_address, edi_charset, edi_syntax, party_id, interchange_party_id, requires_poa, is_verified, auto_send_allowed, route_status, route_source, route_updated_at, readiness_status, next_step')
    .order('readiness_status', { ascending: true })
    .order('actor_name', { ascending: true })
    .limit(500)

  if (result.error) {
    if (isMissingSchemaError(result.error)) return { rows: [] as RouteReadinessRow[], error: 'Kontrollen är inte tillgänglig ännu. Kontakta supporten.' }
    throw result.error
  }

  return { rows: (result.data ?? []) as RouteReadinessRow[], error: null as string | null }
}


type CompanyRouteFilters = {
  query: string | null
  environment: string | null
  messageFamily: string | null
  messageCode: string | null
  blockerCode: string | null
}

async function loadCompanyRouteReadiness(filters: CompanyRouteFilters) {
  let query = supabaseService
    .from('gridex_company_route_readiness_v')
    .select('company_id, grid_owner_id, grid_owner_name, grid_owner_ediel_id, platform_actor_route_id, message_family, message_code, environment, operational_route_ready, send_ready, blocker_code, readiness_message, sender_settings_id, production_send_lock_status')
    .or('operational_route_ready.eq.false,send_ready.eq.false')

  if (filters.environment) query = query.eq('environment', filters.environment)
  if (filters.messageFamily) query = query.eq('message_family', filters.messageFamily)
  if (filters.messageCode) query = query.eq('message_code', filters.messageCode)
  if (filters.blockerCode) query = query.eq('blocker_code', filters.blockerCode)
  if (filters.query) {
    const escaped = filters.query.replace(/[%,]/g, ' ').trim()
    query = query.or(`grid_owner_name.ilike.%${escaped}%,grid_owner_ediel_id.ilike.%${escaped}%`)
  }

  const result = await query
    .order('environment', { ascending: true })
    .order('grid_owner_name', { ascending: true })
    .limit(500)

  if (result.error) {
    if (isMissingSchemaError(result.error)) return [] as CompanyRouteReadinessRow[]
    throw result.error
  }
  return (result.data ?? []) as CompanyRouteReadinessRow[]
}

async function loadClosedRoutes(companies: Company[]) {
  const { data, error } = await supabaseService.from('ediel_route_profiles')
    .select('id,company_id,message_family,message_code,receiver_ediel_id,updated_at,metadata')
    .eq('environment', 'production').or('is_enabled.is.null,is_enabled.eq.true').or('is_active.is.null,is_active.eq.true')
    .or('production_mode.eq.disabled,is_production_ready.eq.false')
    .order('updated_at', { ascending: false }).order('id').limit(CLOSED_ROUTES_SHOWN)
  const routes = (data ?? []) as ClosedRoute[]
  return { routes, names: new Map(companies.map(company => [company.id, company.name])), unreadable: Boolean(error) }
}

type Company = { id: string; name: string | null; is_active: boolean | null }
async function loadCompanies() {
  const { data, error } = await supabaseService.from('companies').select('id,name,is_active').order('id').limit(1000)
  if (error) console.error('[route-readiness] companies could not be read', error)
  return error ? null : (data ?? []) as Company[]
}

async function loadContacts(actorIds: string[]) {
  if (actorIds.length === 0) return [] as ContactRow[]
  const result = await supabaseService
    .from('platform_actor_contacts')
    .select('actor_id,contact_type,email,phone,is_verified')
    .in('actor_id', actorIds)
    .limit(1000)
  if (result.error) {
    if (isMissingSchemaError(result.error)) return [] as ContactRow[]
    throw result.error
  }
  return (result.data ?? []) as ContactRow[]
}

function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0]?.trim() || null
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function renderCompanyRouteCard(row: CompanyRouteReadinessRow, technical: boolean) {
  const isProduction = row.environment === 'production'
  const isTest = row.environment === 'test'
  const operationalReady = row.operational_route_ready === true
  const materializeLabel = isProduction
    ? 'Skapa meddelandeväg för drift'
    : isTest
      ? 'Skapa meddelandeväg för prov'
      : 'Skapa meddelandeväg'
  // Approval is only valid for a production row whose operational route exists
  // and whose production lock is still locked. Never shown for test rows.
  const showApproval = isProduction && operationalReady && row.production_send_lock_status === 'locked'
  const canMaterialize = !operationalReady && Boolean(row.grid_owner_id && row.platform_actor_route_id)

  return (
    <div key={`${row.company_id}-${row.grid_owner_id}-${row.platform_actor_route_id}-${row.message_family}-${row.message_code}-${row.environment}`} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
      <div className="font-medium text-slate-950">{field(row.grid_owner_name)} · {row.message_family === 'PRODAT' ? 'Avtalsärenden' : row.message_family === 'UTILTS' ? 'Mätvärden' : 'Meddelanden'} · {isProduction ? 'Drift' : isTest ? 'Prov' : 'Kontrollera miljön'}</div>
      <p>{!operationalReady ? 'Meddelandevägen saknas eller behöver kontrolleras.' : showApproval ? 'Första utskicket väntar på godkännande.' : 'Kontrollera att utskick är tillåtna.'}</p>
      {technical && <details className="mt-1 text-xs text-slate-600"><summary>Tekniska uppgifter</summary>
        {field(row.grid_owner_ediel_id)} · {field(row.message_family)}/{field(row.message_code)} · {field(row.blocker_code)} · {field(row.production_send_lock_status)} · {row.readiness_message}
      </details>}
      <div className="mt-3 flex flex-wrap gap-2">
        {canMaterialize ? (
          <form action={materializeCompanyGridOwnerRouteAction}>
            <input type="hidden" name="companyId" value={row.company_id} />
            <input type="hidden" name="gridOwnerId" value={row.grid_owner_id ?? ''} />
            <input type="hidden" name="platformActorRouteId" value={row.platform_actor_route_id ?? ''} />
            <input type="hidden" name="messageFamily" value={row.message_family ?? 'PRODAT'} />
            <input type="hidden" name="messageCode" value={row.message_code ?? ''} />
            <input type="hidden" name="environment" value={row.environment ?? ''} />
            <button className="rounded-lg bg-slate-950 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800">{materializeLabel}</button>
          </form>
        ) : null}
        {showApproval ? (
          <form action={approveFirstProductionSendAction}>
            <input type="hidden" name="companyId" value={row.company_id} />
            <input type="hidden" name="actorSettingId" value={row.sender_settings_id ?? ''} />
            <input type="hidden" name="reason" value="Godkänd från route-readiness efter verifierad production readiness." />
            <button className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100">Godkänn första utskicket</button>
          </form>
        ) : null}
      </div>
    </div>
  )
}

const STATUS_BANNERS: Record<string, string> = {
  production_routes_opened: 'Bolagets sändningsvägar är prövade och öppna. Inget meddelande har skickats.',
  production_routes_some_closed: 'Bolagets sändningsvägar är prövade. Några är fortfarande stängda. Orsakerna visas nedan.',
  production_routes_remaining: 'Alla sändningsvägar hann inte prövas. Tryck på knappen igen för att fortsätta.',
  production_routes_failed: 'Bolagets sändningsvägar kunde inte prövas. Försök igen.',
  route_profile_production_approved: 'Sändningsvägen är godkänd och öppen för sändning.',
  route_profile_approval_failed: 'Sändningsvägen kunde inte godkännas. Den kan ha ändrats under tiden. Läs om sidan och försök igen.',
  route_profile_approved_without_log: 'Sändningsvägen är godkänd, men händelsen kunde inte sparas i loggen. Meddela driften.',
  receiver_certificate_missing: 'Sändningsvägen är fortfarande stängd: mottagarens certifikat saknas eller kan inte användas.',
  production_send_locked: 'Sändningsvägen är fortfarande stängd: produktionssändning är inte frisläppt för bolaget.',
  transport_security_needs_verification: 'Sändningsvägen är fortfarande stängd: den är inte kontrollerad för säker överföring.',
  production_ack_tls_required: 'Sändningsvägen är fortfarande stängd: kvittenser kräver en okrypterad sändningsväg med TLS.',
  communication_route_inactive: 'Sändningsvägen är inte aktiverad.',
  security_policy_not_approved: 'Sändningsvägen är fortfarande stängd: säkerhetskraven är inte uppfyllda.',
  production_smime_required: 'Sändningsvägen är fortfarande stängd: den är inte inställd på kryptering.',
  production_prodat_smime_required: 'Sändningsvägen är fortfarande stängd: den är inte inställd på kryptering.',
  materialized: 'Meddelandevägen har skapats.',
  production_approved: 'Första produktionssändningen godkändes.',
  platform_route_missing: 'Nätägaren saknar en kontrollerad meddelandeväg.',
  grid_owner_missing: 'Nätägaren saknas i registret.',
  grid_owner_actor_mismatch: 'Meddelandevägen hör till en annan aktör än nätägaren.',
  platform_route_not_verified: 'Meddelandevägen är inte kontrollerad och aktiv ännu.',
  platform_route_environment_mismatch: 'Meddelandevägen gäller en annan miljö.',
  sender_settings_missing: 'Avsändarinställning saknas för bolag/miljö.',
  ambiguous_sender_settings: 'Flera avsändarinställningar matchar – välj entydig.',
  route_materialization_postcheck_failed: 'Uppgifterna sparades men kontrollen är inte klar.',
  route_materialization_failed: 'Meddelandevägen kunde inte skapas. Kontrollera avsändare och mottagare.',
  operational_route_missing: 'Skapa meddelandevägen innan du godkänner drift.',
  invalid_environment: 'Ogiltig miljö angavs.',
  missing_required_identifiers: 'Välj bolag, nätägare och meddelandeväg.',
  missing_company: 'Bolag saknas.',
  production_approval_failed: 'Produktionsgodkännandet kunde inte sparas.',
  communication_route_insert_failed: 'Meddelandevägen kunde inte skapas.',
  communication_route_update_failed: 'Meddelandevägen kunde inte uppdateras.',
  ediel_route_profile_insert_failed: 'Inställningarna för utskick kunde inte skapas.',
  ediel_route_profile_update_failed: 'Inställningarna för utskick kunde inte uppdateras.',
  company_market_party_route_insert_failed: 'Bolagets meddelandeväg kunde inte skapas.',
  company_market_party_route_update_failed: 'Bolagets meddelandeväg kunde inte uppdateras.',
  schema_mismatch: 'Tjänsten behöver uppdateras innan uppgifterna kan sparas.',
  duplicate_route_conflict: 'Det finns redan en aktiv meddelandeväg med samma uppgifter.',
  sender_settings_ambiguous: 'Flera avsändare passar. Välj vilken som ska användas.',
  bulk_dry_run_completed: 'Förslaget är klart. Du hittar resultatet i händelseloggen.',
  bulk_no_candidates_dry_run: 'Kontrollen hittade inga meddelandevägar som saknas.',
  bulk_no_candidates_apply: 'Alla meddelandevägar finns redan.',
  bulk_materialized_and_repaired: 'Meddelandevägar har skapats och saknade kopplingar har rättats.',
  bulk_partially_materialized: 'Bara en del av meddelandevägarna kunde skapas.',
  bulk_materialization_failed: 'Meddelandevägarna kunde inte skapas.',
  bulk_materialization_blocked: 'Vissa krav är inte uppfyllda. Inga meddelandevägar skapades.',
  platform_route_missing_or_not_verified: 'Kontrollera mottagarens adress och meddelandeväg.',
  ediel_identity_missing: 'Avsändarens eller mottagarens nummer saknas.',
}

// Admin-safe next action per reason code. Raw SQL/constraint detail stays in
// the audit log; the UI only shows a controlled, actionable hint.
const NEXT_ACTIONS: Record<string, string> = {
  communication_route_insert_failed: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  communication_route_update_failed: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  ediel_route_profile_insert_failed: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  ediel_route_profile_update_failed: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  company_market_party_route_insert_failed: 'Kontrollera om en tidigare meddelandeväg redan kan användas.',
  company_market_party_route_update_failed: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  schema_mismatch: 'Kontakta supporten.',
  duplicate_route_conflict: 'Kontrollera om en tidigare meddelandeväg redan kan användas.',
  route_materialization_postcheck_failed: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  sender_settings_missing: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  sender_settings_ambiguous: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  platform_route_not_verified: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  platform_route_environment_mismatch: 'Kontrollera om du arbetar med prov eller drift.',
  grid_owner_actor_mismatch: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  operational_route_missing: 'Välj bolag och kontrollera nätägarens uppgifter.',
  bulk_partially_materialized: 'Se händelseloggen, rätta uppgifterna och visa förslaget igen.',
  bulk_materialization_failed: 'Se händelseloggen, rätta uppgifterna och visa förslaget igen.',
  bulk_materialization_blocked: 'Se händelseloggen, rätta uppgifterna och visa förslaget igen.',
  platform_route_missing_or_not_verified: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
  ediel_identity_missing: 'Kontrollera bolagets avsändare och nätägarens adress innan du försöker igen.',
}

export default async function EdielRouteReadinessPage(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const context = await requirePlatformAdminAccess()
  const technical = Boolean(context.isPlatformAdmin && context.roles?.some(isPlatformSuperAdminRole))
  const searchParams = (await props.searchParams) ?? {}
  const filters: CompanyRouteFilters = {
    query: firstParam(searchParams.q),
    environment: firstParam(searchParams.env),
    messageFamily: firstParam(searchParams.family),
    messageCode: firstParam(searchParams.mcode),
    blockerCode: firstParam(searchParams.blocker),
  }
  const statusKind = firstParam(searchParams.status)
  const bannerCode = firstParam(searchParams.code)
  const banner = statusKind
    ? {
        kind: statusKind,
        code: bannerCode,
        message: statusKind === 'error'
          ? adminProblem('GX-ROUTE-STATUS', bannerCode && Object.hasOwn(STATUS_BANNERS, bannerCode) ? STATUS_BANNERS[bannerCode] : 'Åtgärden kunde inte slutföras.', 'verify')
          : (bannerCode && Object.hasOwn(STATUS_BANNERS, bannerCode) ? STATUS_BANNERS[bannerCode] : null) ?? (statusKind === 'ok' ? 'Åtgärden lyckades.' : 'Åtgärden kunde inte slutföras.'),
        nextAction: statusKind === 'error' ? (bannerCode && Object.hasOwn(NEXT_ACTIONS, bannerCode) ? NEXT_ACTIONS[bannerCode] : null) : null,
      }
    : null

  const { rows, error } = await loadRouteReadiness()
  const companyRouteRows = await loadCompanyRouteReadiness(filters)
  const companies = await loadCompanies()
  const closedRoutes = await loadClosedRoutes(companies ?? [])
  const productionRoutes = companies && await loadProductionRouteOverview(companies.filter(company => company.is_active !== false), context.userId).catch((error: unknown) => {
    console.error('[route-readiness] production routes could not be read', error)
    return null
  })
  const testCompanyRows = companyRouteRows.filter((row) => row.environment === 'test')
  const productionCompanyRows = companyRouteRows.filter((row) => row.environment === 'production')
  const otherCompanyRows = companyRouteRows.filter((row) => row.environment !== 'test' && row.environment !== 'production')
  const contacts = await loadContacts([...new Set(rows.map((row) => row.actor_id))])
  const contactsByActor = new Map<string, ContactRow[]>()
  for (const contact of contacts) {
    const list = contactsByActor.get(contact.actor_id) ?? []
    list.push(contact)
    contactsByActor.set(contact.actor_id, list)
  }

  const sortedRows = [...rows].sort((a, b) => {
    const byStatus = ORDER.indexOf(a.readiness_status) - ORDER.indexOf(b.readiness_status)
    if (byStatus !== 0) return byStatus
    return field(a.actor_name).localeCompare(field(b.actor_name), 'sv')
  })

  return (
    <main className="space-y-6">
      <AdminHeader
        title="Kontroll av meddelandevägar"
        subtitle="Kontrollera nätägare, meddelandevägar och manuella kontakter före första utskicket. Att kontrollera flera samtidigt aktiverar inga automatiska utskick."
      />

      {error ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {error}
        </section>
      ) : null}


      {banner ? (
        <section className={`rounded-2xl border p-4 text-sm ${banner.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-800'}`}>
          <div className="font-medium">{banner.message}</div>
          {technical && banner.kind === 'error' && banner.code ? (
            <details className="mt-1 text-xs"><summary>Tekniska uppgifter</summary>{banner.code}</details>
          ) : null}
          {banner.nextAction ? (
            <div className="mt-1 text-xs">Nästa steg: {banner.nextAction}</div>
          ) : null}
        </section>
      ) : null}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700 shadow-sm">
        <h2 className="text-base font-semibold text-slate-950">Så kontrolleras bolagets meddelandevägar</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-600">
          <li>Även om nätägaren är kontrollerad behöver bolaget en egen meddelandeväg.</li>
          <li>Att skapa vägen godkänner inga utskick.</li>
          <li>När vägen för drift är klar kan du godkänna det första utskicket.</li>
          <li>Prov och drift har alltid skilda meddelandevägar.</li>
        </ul>
      </section>



      <section className="rounded-2xl border border-purple-200 bg-purple-50 p-4 shadow-sm">
        <h2 className="text-base font-semibold text-purple-950">Skapa de meddelandevägar som saknas</h2>
        <p className="mt-1 text-sm text-purple-900">
          Börja med att visa förslaget. Du kan sedan skapa meddelandevägar för kontrollerade mottagare och rätta saknade kopplingar. Inget skickas och drift godkänns inte.
        </p>
        <form action={bulkMaterializeOperationalRoutesAction} className="mt-4 grid gap-3 md:grid-cols-5">
          <input aria-label="Bolagets nummer i systemet"
            name="companyId"
            required
            defaultValue={[...new Set(companyRouteRows.map((row) => row.company_id))].length === 1 ? companyRouteRows[0]?.company_id ?? '' : ''}
            placeholder="Bolagets nummer i systemet"
            className="rounded-xl border border-purple-200 px-3 py-2 text-sm md:col-span-2"
          />
          <select aria-label="Miljö" name="environment" defaultValue={filters.environment ?? 'production'} className="rounded-xl border border-purple-200 px-3 py-2 text-sm">
            <option value="">Alla miljöer</option>
            <option value="production">Drift</option>
            <option value="test">Prov</option>
          </select>
          <select aria-label="Typ av meddelande" name="messageFamily" defaultValue={filters.messageFamily ?? 'PRODAT'} className="rounded-xl border border-purple-200 px-3 py-2 text-sm">
            <option value="">Alla typer</option>
            <option value="PRODAT">Avtalsärenden</option>
            <option value="UTILTS">Mätvärden</option>
          </select>
          <select aria-label="Läge" name="mode" defaultValue="dry-run" className="rounded-xl border border-purple-200 px-3 py-2 text-sm">
            <option value="dry-run">Visa förslag</option>
            <option value="apply">Skapa och rätta meddelandevägar</option>
          </select>
          <button className="rounded-xl bg-purple-950 px-3 py-2 text-sm font-medium text-white hover:bg-purple-900 md:col-span-1">Fortsätt</button>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-base font-semibold text-slate-950">Sök bolagets meddelandevägar</h2>
        <form className="mt-3 grid gap-2 md:grid-cols-6">
          <input aria-label="Nätägare eller Ediel-ID (t.ex. 25600)" name="q" defaultValue={filters.query ?? ''} placeholder="Nätägare eller Ediel-ID (t.ex. 25600)" className="rounded-xl border border-slate-300 px-3 py-2 text-sm md:col-span-2" />
          <select aria-label="Miljö" name="env" defaultValue={filters.environment ?? ''} className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
            <option value="">Alla miljöer</option>
            <option value="test">Prov</option>
            <option value="production">Drift</option>
          </select>
          <select aria-label="Typ av meddelande" name="family" defaultValue={filters.messageFamily ?? ''} className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
            <option value="">Alla typer</option>
            <option value="PRODAT">Avtalsärenden</option>
            <option value="UTILTS">Mätvärden</option>
          </select>
          <input aria-label="Meddelandenummer, till exempel Z01" name="mcode" defaultValue={filters.messageCode ?? ''} placeholder="Meddelandenummer, till exempel Z01" className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input aria-label="Orsak till stopp" name="blocker" defaultValue={filters.blockerCode ?? ''} placeholder="Orsak till stopp" className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <button className="rounded-xl bg-slate-950 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 md:col-span-1">Sök</button>
          <a href="/admin/ediel/route-readiness" className="rounded-xl border border-slate-300 px-3 py-2 text-center text-sm font-medium text-slate-700 hover:bg-slate-50 md:col-span-1">Rensa</a>
        </form>
      </section>

      {productionCompanyRows.length > 0 ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
          <h2 className="text-base font-semibold text-amber-950">Meddelandevägar i drift som behöver åtgärdas</h2>
          <p className="mt-1 text-sm text-amber-900">Skapa meddelandevägen innan kundens anmälan kan slutföras. Du kan godkänna första utskicket när vägen finns och utskick fortfarande är spärrade.</p>
          <div className="mt-4 grid gap-3">
            {productionCompanyRows.map((row) => renderCompanyRouteCard(row, technical))}
          </div>
        </section>
      ) : null}

      <ProductionRoutes companies={productionRoutes} />

      <ClosedRoutes {...closedRoutes} />

      {testCompanyRows.length > 0 ? (
        <section className="rounded-2xl border border-sky-200 bg-sky-50 p-4 shadow-sm">
          <h2 className="text-base font-semibold text-sky-950">Meddelandevägar för prov som behöver åtgärdas</h2>
          <p className="mt-1 text-sm text-sky-900">Prov hålls skilda från drift. Du kan inte godkänna riktiga utskick här.</p>
          <div className="mt-4 grid gap-3">
            {testCompanyRows.map((row) => renderCompanyRouteCard(row, technical))}
          </div>
        </section>
      ) : null}

      {otherCompanyRows.length > 0 ? (
        <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4 shadow-sm">
          <h2 className="text-base font-semibold text-slate-950">Meddelandevägar utan tydlig miljö</h2>
          <div className="mt-4 grid gap-3">
            {otherCompanyRows.map((row) => renderCompanyRouteCard(row, technical))}
          </div>
        </section>
      ) : null}

      {companyRouteRows.length === 0 ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600 shadow-sm">
          Inga meddelandevägar matchar ditt val.
        </section>
      ) : null}

      <section className="grid gap-3 md:grid-cols-4">
        {summary(sortedRows).map((item) => (
          <div key={item.status} className={`rounded-2xl border p-4 ${statusTone(item.status)}`}>
            <div className="text-2xl font-semibold">{item.count}</div>
            <div className="mt-1 text-sm font-medium">{routeReadinessLabel(item.status)}</div>
          </div>
        ))}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <form action={bulkRouteReadinessByStatusAction} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-base font-semibold text-slate-950">Kontrollera flera meddelandevägar</h2>
          <p className="mt-1 text-sm text-slate-600">Kör samma åtgärd på upp till 500 rader med vald status. Kontrollen startar inga automatiska utskick.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <select aria-label="Beredskapsstatus" name="readinessStatus" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              {ORDER.map((status) => <option key={status} value={status}>{routeReadinessLabel(status)}</option>)}
            </select>
            <select aria-label="Massåtgärd" name="bulkAction" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              <option value="create_review">Begär manuell granskning</option>
              <option value="verify_manual_send">Verifiera meddelandeväg för manuell sändning</option>
              <option value="mark_not_relevant">Markera ej relevant</option>
              <option value="contact_only_supplier">Använd bara kontaktuppgifter för leverantörer</option>
            </select>
            <button className="rounded-xl bg-slate-950 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800">Utför för valda rader</button>
          </div>
        </form>

        <form action={importSupplierContactsCsvAction} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-base font-semibold text-slate-950">Läs in leverantörernas kontaktuppgifter</h2>
          <p className="mt-1 text-sm text-slate-600">Kontrollerade uppgifter skyddas vid inläsning.</p>
          <details><summary>Kolumnnamn i filen</summary>actor_name, org_number, ediel_id, actor_role, contact_type, contact_email, contact_phone, contact_name, channel, source, is_verified, notes</details>
          <div className="mt-4 flex flex-col gap-3 md:flex-row md:items-center">
            <input aria-label="Fil med kontakter (CSV)" name="contactsCsv" type="file" accept=".csv,text/csv" className="text-sm text-slate-700" />
            <button className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Importera kontakter</button>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-4 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-950">Saknade och verifierade meddelandevägar</h2>
            <p className="text-sm text-slate-600">För nätägare behövs en väg för avtalsärenden. Lägg gärna till en för mätvärden. För leverantörer kan kontaktuppgifter räcka.</p>
          </div>
          <div className="flex flex-wrap gap-2"><a href="/api/admin/ediel/route-readiness/export" className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Hämta meddelandevägar som fil</a><a href="/api/admin/ediel/supplier-contacts/export" className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Hämta kontakter som fil</a></div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-3">Aktör</th>
                <th className="px-3 py-3">Roll</th>
                <th className="px-3 py-3">Typ</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Meddelandeväg</th>
                <th className="px-3 py-3">Kontakt</th>
                <th className="px-3 py-3">Åtgärd</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedRows.map((row) => {
                const actorContacts = contactsByActor.get(row.actor_id) ?? []
                const needsContact = ['optional_missing_route', 'not_required'].includes(row.readiness_status)
                return (
                  <tr key={`${row.actor_id}-${row.actor_role}-${row.message_family}-${row.route_id ?? 'missing'}`} className="align-top">
                    <td className="px-3 py-4">
                      <div className="font-medium text-slate-950">{field(row.actor_name)}</div>
                      <div className="text-xs text-slate-500">Organisationsnummer {field(row.org_number)} · {term(row.match_status)}</div>
                    </td>
                    <td className="px-3 py-4 text-slate-700">{term(row.actor_role)}</td>
                    <td className="px-3 py-4 text-slate-700">{term(row.message_family)}</td>
                    <td className="px-3 py-4">
                      <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-medium ${statusTone(row.readiness_status)}`}>{routeReadinessLabel(row.readiness_status)}</span>
                      <div className="mt-2 max-w-xs text-xs text-slate-600">{routeReadinessNextStep(row.readiness_status)}</div>
                      {technical && <details><summary>Tekniska uppgifter</summary>
                        {[row.actor_role,row.match_status,row.message_family,row.route_status].filter(Boolean).join(' · ')}
                      </details>}
                    </td>
                    <td className="px-3 py-4 text-xs text-slate-700">
                      <div>Läge: {term(row.route_status)}</div>
                      <div>Adress: {field(row.communication_address)}</div>
                      <div>Tilläggsadress: {field(row.subaddress)}</div>
                      <div>Kontrollerad: {field(row.is_verified)} · Automatiska utskick: {field(row.auto_send_allowed)}</div>
                    </td>
                    <td className="px-3 py-4 text-xs text-slate-700">
                      {actorContacts.length === 0 ? <div>—</div> : actorContacts.map((contact) => (
                        <div key={`${contact.contact_type}-${contact.email}-${contact.phone}`} className="mb-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                          {term(contact.contact_type)}: {contact.email ?? contact.phone} {contact.is_verified ? '✓' : ''}
                        </div>
                      ))}
                      {needsContact ? (
                        <form action={saveSupplierContactAction} className="mt-2 grid min-w-64 gap-2">
                          <input type="hidden" name="actorId" value={row.actor_id} />
                          <select aria-label="Kontakttyp" name="contactType" className="rounded-lg border border-slate-300 px-2 py-1 text-xs">
                            <option value="general">Allmän</option>
                            <option value="switching">Leverantörsbyte</option>
                            <option value="moving">Flytt</option>
                            <option value="customer_service">Kundservice</option>
                            <option value="policy">Avtalsvillkor</option>
                            <option value="poa">Fullmakt</option>
                            <option value="billing">Fakturering</option>
                          </select>
                          <input aria-label="kontakt@bolag.se" name="email" placeholder="kontakt@bolag.se" className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
                          <button className="rounded-lg bg-slate-900 px-2 py-1 text-xs font-medium text-white">Spara kontakt</button>
                        </form>
                      ) : null}
                    </td>
                    <td className="px-3 py-4">
                      <div className="flex flex-col gap-2">
                        {row.route_id ? (
                          <form action={verifyActorRouteForManualSendAction}>
                            <input type="hidden" name="actorId" value={row.actor_id} />
                            <input type="hidden" name="routeId" value={row.route_id} />
                            <button className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700">Verifiera manuellt</button>
                          </form>
                        ) : null}
                        <form action={createRouteManualReviewAction}>
                          <input type="hidden" name="actorId" value={row.actor_id} />
                          <input type="hidden" name="actorRole" value={row.actor_role ?? ''} />
                          <input type="hidden" name="messageFamily" value={row.message_family ?? ''} />
                          <button className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-50">Begär granskning</button>
                        </form>
                        <form action={markRouteNotRelevantAction}>
                          <input type="hidden" name="actorId" value={row.actor_id} />
                          <input type="hidden" name="actorRole" value={row.actor_role ?? ''} />
                          <input type="hidden" name="messageFamily" value={row.message_family ?? ''} />
                          <button className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">Ej relevant</button>
                        </form>
                        {['electricity_supplier', 'supplier'].includes(String(row.actor_role)) ? (
                          <form action={markContactOnlySupplierAction}>
                            <input type="hidden" name="actorId" value={row.actor_id} />
                            <button className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">Bara kontaktuppgifter</button>
                          </form>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                )
              })}
              {sortedRows.length === 0 ? (
                <tr><td colSpan={7} className="px-3 py-8 text-center text-sm text-slate-500">Inga uppgifter om meddelandevägar hittades.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
