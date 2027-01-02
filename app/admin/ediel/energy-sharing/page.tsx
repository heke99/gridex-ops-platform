import { adminProblem } from '@/lib/admin/adminProblem'
// V2-ED-DDQ: manuellt register för energidelning (anmälan → granskning → komplettering → bekräftelse).
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  ENERGY_SHARING_PERMISSION,
  ENERGY_SHARING_POINT_TYPE_LABELS,
  ENERGY_SHARING_POINT_TYPES,
  ENERGY_SHARING_STATUS_LABELS,
  energySharingNextStatuses,
  isEnergySharingStatus,
} from '@/lib/ediel/energySharing/manualCases'
import { PAGE_SIZE, readComplete } from '@/lib/ediel/energySharing/completeRead'
import { PointTests } from './PointTests'
import type { PointTest } from '@/lib/ediel/energySharing/pointTest'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { sModeEffectiveAt } from '@/lib/ediel/energySharing/sMode'
import { PairReview, type Review } from './PairReview'
import { ServiceLinks, type ServiceLinkOverview } from './ServiceLinks'
import { PointRegistration } from './PointRegistration'
import { registerEnergySharingCaseAction, setEnergySharingStartAction, transitionEnergySharingCaseAction } from './actions'
import { SModeActivationForm } from './SModeActivationForm'
import { SModeInboundList, type SModeInboundRow } from './SModeInboundList'
import { SModeRequestList, type SModeActiveRow, type SModeEndRow, type SModeRequestRow } from './SModeRequestList'
import { formatAdminDate, formatAdminDateTime } from '@/lib/ui/format'

const ENERGY_SHARING_ERROR_LABELS: Record<string, string> = {
  ediel_smode_new_reference_required: 'Ange en ny referens. Den förra gäller ett tidigare beslut.',
  sharing_test_invalid: 'Kontrollera miljö och deltagarbeslut. Ange rapportreferens, besked och bekräfta provets omfattning endast när rapport finns.',
  energy_sharing_end_date_required: 'Ange sista delningsdagen. Den får inte ligga före delningens start.',
  energy_sharing_external_invalid: 'Kontrollera uttagspunktens id, andel, giltighetstid och referens till anmälan.',
  energy_sharing_external_conflict: 'Kontrollera vilken elhandlare som ansvarar för uttagspunkten under perioden.',
  energy_sharing_review_invalid: 'Kontrollera valda punkter, andel, underlag och samtliga villkor.',
  energy_sharing_review_missing: 'Det finns ingen aktuell prövning att återkalla. Läs in sidan igen.',
  energy_sharing_review_dates: 'Kontrollera giltighetstiden, nätavtalets start, begärans datum och delningens startdag.',
  energy_sharing_customer_invalid: 'Kunden hittades inte i valt bolag.',
  energy_sharing_metering_point_invalid: 'Anläggnings-id ska bestå av 18 siffror.',
  energy_sharing_note_required: 'Skriv en anteckning om varför ärendet ändras.',
  energy_sharing_note_too_long: 'Anteckningen får vara högst 1 000 tecken.',
  energy_sharing_notified_at_invalid: 'Kontrollera datum och klockslag. Om tiden inträffar två gånger behöver du välja sommartid eller vintertid.',
  energy_sharing_point_type_invalid: 'Välj om punkten tar ut eller matar in el.',
  energy_sharing_share_invalid: 'Andelen måste vara större än 0 och högst 1, till exempel 0.25.',
  energy_sharing_start_date_invalid: 'Startdatumet är inte giltigt.',
  sharing_start_question_open: 'Startdatumet är låst medan frågan om starten är öppen. Avgör frågan först.',
  energy_sharing_validity_invalid: 'Ange ett giltigt från-datum och ett till-datum som inte är före från-datumet.',
  energy_sharing_invalid_command: 'Ärendet kunde inte ändras. Ladda om sidan och försök igen.',
  energy_sharing_share_total_exceeded: 'Andelarna för ärendets punkter får tillsammans vara högst 1.',
  energy_sharing_case_closed: 'Ärendet är avslutat och kan inte ändras.',
  energy_sharing_case_not_found: 'Ärendet hittades inte i valt bolag. Ladda om sidan.',
  energy_sharing_transition_invalid: 'Ärendet kan inte flyttas till den statusen från sin nuvarande status. Ladda om sidan.',
  energy_sharing_cases_one_open_per_point: 'Det finns redan ett öppet ärende för anläggningen.',
  energy_sharing_customer_not_in_company: 'Kunden tillhör inte valt bolag.',
  energy_sharing_point_not_in_company: 'Anläggningen tillhör inte valt bolag.',
  energy_sharing_forbidden: 'Du saknar behörighet att ändra energidelning i valt bolag.',
  energy_sharing_retention_invalid_command: 'Åtgärden kunde inte genomföras. Ladda om sidan och försök igen.',
  energy_sharing_assignment_not_found: 'Uppdraget hittades inte i valt bolag. Ladda om sidan.',
  energy_sharing_link_scope_mismatch: 'Uppdraget passar inte ärendet. Kund, miljö och anläggning måste vara samma och uppdraget måste gälla löpande mätvärden.',
  energy_sharing_already_linked: 'Uppdraget är redan kopplat till ett annat öppet ärende.',
  energy_sharing_link_already_requested: 'Mätvärden är redan begärda för uppdraget. Det kan inte kopplas i efterhand.',
  ediel_smode_before_effective_date: 'Den nya begäran kan göras från den 1 april 2027.',
  ediel_smode_activation_evidence_missing: 'Bolaget är inte öppnat för energidelning från den 1 april 2027. En superadmin öppnar det på den här sidan.',
  ediel_smode_forbidden: 'Du saknar behörighet att ändra energidelning i valt bolag.',
  ediel_smode_duplicate: 'Det finns redan en begäran för kunden och anläggningen. Kontrollera den överst på sidan.',
  ediel_smode_reference_conflict: 'Det finns redan en begäran med andra uppgifter. Dra tillbaka den först.',
  ediel_smode_request_not_ready: 'Begäran är inte klar att lämna. Läs orsaken vid begäran.',
  ediel_smode_request_not_withdrawable: 'Begäran kan inte dras tillbaka. Den kan redan vara lämnad till utkorgen.',
  ediel_smode_outbox_message_conflict: 'Begäran är redan lämnad till utkorgen. Ladda om sidan.',
  ediel_smode_relation_already_ending: 'Tillståndet håller redan på att avslutas. Ladda om sidan.',
  ediel_smode_end_reason_invalid: 'Välj orsak till avslutet.',
  energy_sharing_request_held: 'Begäran får inte sändas ännu. Läs orsaken vid begäran.',
  energy_sharing_request_changed: 'Uppgifterna har ändrats sedan begäran gjordes. Dra tillbaka den och gör en ny.',
  energy_sharing_request_review_required: 'Begäran stämmer inte med underlaget. Kontrollera avtal, nätavtal och startdag.',
  energy_sharing_end_review_required: 'Avslutet stämmer inte med det godkända tillståndet. Kontrollera tillståndet.',
  energy_sharing_assignment_evidence_required: 'Uppdragets avtal, nätavtal och övriga bevis är inte granskade och godkända. Granska dem först.',
  energy_sharing_agreement_terms_required: 'Avtalets uppgifter är inte fullständiga. Ange syfte, hur ofta värden ska rapporteras, slut, kundtyp, avtalets nummer och mätning per kvart.',
  energy_sharing_product_required: 'Uppdraget måste gälla aktiv energi och ingen annan produkt.',
  energy_sharing_own_identity_required: 'Bolagets eget Ediel-id saknas, är inte entydigt eller är ett annat än det bolaget är öppnat med.',
  energy_sharing_network_identity_required: 'Nätföretagets Ediel-id saknas eller är inte entydigt.',
  energy_sharing_route_required: 'Det finns ingen godkänd väg till nätföretaget med bolagets eget Ediel-id.',
  energy_sharing_customer_details_required: 'Kundens namn, land och person- eller organisationsnummer måste vara entydiga.',
  energy_sharing_protected_customer: 'Kunden har skyddade uppgifter. Begäran får hanteras för hand.',
  energy_sharing_activation_required: 'Bolaget är inte öppnat för energidelning från den 1 april 2027.',
  energy_sharing_before_april: 'Den nya begäran kan göras från den 1 april 2027.',
  energy_sharing_case_not_confirmed: 'Ärendet är inte bekräftat.',
  energy_sharing_case_start_missing: 'Ärendet saknar startdatum. Fyll i det.',
  energy_sharing_case_start_mismatch: 'Ärendet och uppdraget har olika startdatum. Rätta det som är fel.',
  energy_sharing_start_outside_window: 'Starten är för tidig. Den får ligga högst tre år bakåt och varken före nätavtalets start eller före den 1 januari 2027.',
  energy_sharing_waiting_for_start_day: 'Begäran får sändas först på startdagen.',
  energy_sharing_network_start_missing: 'Nätavtalets startdag saknas i granskat underlag.',
  energy_sharing_quarter_metering_required: 'Uppdraget måste gälla mätvärden per kvart.',
  energy_sharing_role_unknown: 'Rollen är okänd. Lägg till anläggningen som uttags- eller inmatningspunkt.',
  energy_sharing_failed: 'Åtgärden kunde inte genomföras. Kontrollera uppgifterna och försök igen.',
}

function energySharingErrorLabel(code: string): string {
  return adminProblem('GX-EDIEL-ENERGY-SHARING-01', ENERGY_SHARING_ERROR_LABELS[code] ?? 'Åtgärden kunde inte genomföras. Kontrollera uppgifterna och försök igen.', 'verify')
}

export const dynamic = 'force-dynamic'

const title = 'Energidelning (manuell rutin)'

type CaseRow = {
  id: string
  customer_id: string | null
  metering_point_id: string
  status: string
  notified_at: string
  sharing_start_date: string | null
  sharing_end_date: string | null
  handler_note: string | null
  confirmed_at: string | null
  retain_until: string | null
}

type PointRow = {
  id: string
  case_id: string
  metering_point_id: string
  point_type: string
  external_supplier: boolean
  share: string | number
  valid_from: string
  valid_to: string | null
}

const pointTypeLabel = (type: string) =>
  (ENERGY_SHARING_POINT_TYPES as readonly string[]).includes(type) ? ENERGY_SHARING_POINT_TYPE_LABELS[type as keyof typeof ENERGY_SHARING_POINT_TYPE_LABELS] : type
const OPEN_STATUSES = ['anmald', 'granskning', 'komplettering', 'bekraftad']
const closed = (status: string) => status === 'avvisad' || status === 'avslutad'

export default async function EnergySharingPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const guard = await requireAdminPageAccess({ allOf: [ENERGY_SHARING_PERMISSION] })
  const params = await searchParams
  if (!guard.companyId) {
    return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1><p>Välj ett bolag där du har behörighet att hantera energidelning.</p></main>
  }
  const supabase = await createSupabaseServerClient()
  // Öppna ärenden läses alltid fullständigt. Annars kan ett befintligt par se ut att saknas (OPS-170).
  const caseColumns = 'id,customer_id,metering_point_id,status,notified_at,sharing_start_date,sharing_end_date,handler_note,confirmed_at,retain_until'
  const open = await readComplete<CaseRow>((after) => {
    const query = supabase.from('energy_sharing_cases' as never).select(caseColumns, { count: 'exact' }).eq('company_id', guard.companyId!)
      .in('status', OPEN_STATUSES).order('id').limit(PAGE_SIZE)
    return after ? query.gt('id', after) : query
  })
  const { data: closedData, error: closedError } = await supabase
    .from('energy_sharing_cases' as never)
    .select(caseColumns)
    .eq('company_id', guard.companyId)
    .in('status', ['avvisad', 'avslutad'])
    .order('notified_at', { ascending: false })
    .limit(200)
  const error = open.error ?? closedError
  const rows = [...new Map([...open.rows, ...((closedData ?? []) as CaseRow[])].map((row) => [row.id, row])).values()]
    .sort((left, right) => Date.parse(right.notified_at) - Date.parse(left.notified_at))
  const points: PointRow[] = []
  let pointError: unknown = null
  for (let offset = 0; offset < rows.length && !pointError; offset += 200) {
    const caseIds = rows.slice(offset, offset + 200).map((row) => row.id)
    const read = await readComplete<PointRow>((after) => {
      const query = supabase.from('energy_sharing_case_points' as never)
        .select('id,case_id,metering_point_id,point_type,external_supplier,share,valid_from,valid_to', { count: 'exact' })
        .eq('company_id', guard.companyId!).in('case_id', caseIds).order('id').limit(PAGE_SIZE)
      return after ? query.gt('id', after) : query
    })
    pointError = read.error
    points.push(...read.rows)
  }
  points.sort((left, right) => left.point_type.localeCompare(right.point_type) || left.metering_point_id.localeCompare(right.metering_point_id)
    || left.valid_from.localeCompare(right.valid_from))
  const confirmedIds = rows.filter(row => row.status === 'bekraftad').map(row => row.id)
  const today = stockholmDateForInstant(new Date())
  const { data: pointTests, error: testError } = pointError || !confirmedIds.length
    ? { data: [], error: null }
    : await supabase.rpc('gridex_sharing_point_tests_v1' as never, { p_company_id: guard.companyId, p_case_ids: confirmedIds } as never)
  const { data: reviews, error: reviewError } = pointError || !confirmedIds.length
    ? { data: [], error: null }
    : await supabase.rpc('gridex_energy_sharing_pair_overview_v1' as never, { p_company_id: guard.companyId, p_case_ids: confirmedIds } as never)
  const { data: inboundData, error: inboundError } = await supabase
    .from('ediel_energy_sharing_s_inbound' as never)
    .select('id,environment,profile,hold_reason,fields,created_at')
    .eq('company_id', guard.companyId)
    .eq('status', 'held')
    .order('created_at', { ascending: true })
    .limit(200)
  // Klara begäranden läses för sig, så att många spärrade inte kan dölja en som går att lämna.
  const requestsWith = (status: 'ready' | 'held') => supabase
    .from('ediel_energy_sharing_s_requests' as never)
    .select('id,environment,reference,status,hold_reason,hold_until,requested_start,counterpart,case_id,request_points')
    .eq('company_id', guard.companyId as string)
    .eq('status', status)
    .order('prepared_at', { ascending: true })
    .limit(200)
  const [readyRequests, heldRequests] = await Promise.all([requestsWith('ready'), requestsWith('held')])
  const requestData = [...(readyRequests.data ?? []), ...(heldRequests.data ?? [])]
  const requestError = readyRequests.error ?? heldRequests.error
  const { data: endData, error: endError } = await supabase
    .from('ediel_energy_sharing_s_relations' as never)
    .select('id,environment,permission_ref,end_reason,end_time,end_queue_key,end_requested_at')
    .eq('company_id', guard.companyId)
    .eq('end_source', 'Z18S')
    .is('end_handed_off_at', null)
    .order('end_requested_at', { ascending: true })
    .limit(200)
  const { data: activeData, error: activeError } = await supabase
    .from('ediel_energy_sharing_s_relations' as never)
    .select('id,environment,permission_ref,metering_point_id,relation_start')
    .eq('company_id', guard.companyId)
    .is('end_source', null)
    .order('approved_at', { ascending: true })
    .limit(200)
  const { data: linkData, error: linkError } = await supabase.rpc('gridex_energy_sharing_link_overview_v1' as never, { p_company_id: guard.companyId } as never)
  const pointsByCase = new Map<string, PointRow[]>()
  for (const point of points) pointsByCase.set(point.case_id, [...(pointsByCase.get(point.case_id) ?? []), point])
  // En begäran gäller delningens egen anläggning och kundens övriga punkter i ärendet.
  const caseById = new Map(rows.map((row) => [row.id, row]))
  const requests = (requestData as (SModeRequestRow & { case_id: string; request_points: string[] | null })[]).map((row) => ({
    ...row, points: row.request_points ?? (caseById.has(row.case_id) ? [caseById.get(row.case_id)!.metering_point_id] : []) }))
  const sModeOpen = sModeEffectiveAt(new Date())
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p>Anmälningar om energidelning tas emot, granskas, kompletteras och bekräftas här för valt bolag. Avdrag per kvart görs inte automatiskt. Mätvärden begärs bara när bolaget har ett gällande aktiveringsbevis och ärendet är kopplat till ett uppdrag. Ligger starten framåt sänds begäran automatiskt på startdagen. Ärenden gallras 36 månader efter att de avslutats eller avvisats.</p>
      {params.error ? <p role="alert" className="text-red-700">{energySharingErrorLabel(String(params.error))}</p> : null}
      {params.ok ? <p role="status">{params.ok === 'already_handed' ? 'Den är redan lämnad till utkorgen. Inget nytt skapades.' : 'Sparat.'}</p> : null}
      {guard.isPlatformAdmin ? <SModeActivationForm /> : null}
      <SModeInboundList rows={(inboundData ?? []) as SModeInboundRow[]} failed={Boolean(inboundError)} />
      <SModeRequestList requests={requests} ends={(endData ?? []) as SModeEndRow[]} active={(activeData ?? []) as SModeActiveRow[]}
        failed={Boolean(requestError || endError || activeError)} />

      <form action={registerEnergySharingCaseAction} className="grid gap-2 rounded border p-4 sm:grid-cols-2">
        <h2 className="text-lg font-medium sm:col-span-2">Registrera anmälan</h2>
        <label>Anläggnings-id (18 siffror)<input name="metering_point_id" required pattern="[0-9]{18}" className="block w-full rounded border px-2 py-1" /></label>
        <label>Kund-id (valfritt)<input name="customer_id" className="block w-full rounded border px-2 py-1" /></label>
        <label>Anmälan mottagen (svensk tid)<input name="notified_at" type="datetime-local" required className="block w-full rounded border px-2 py-1" /></label>
        <label>Om klockslaget inträffar två gånger
          <select name="notified_offset" defaultValue="" className="block w-full rounded border px-2 py-1">
            <option value="">Inget val</option>
            <option value="120">Första gången (sommartid)</option>
            <option value="60">Andra gången (vintertid)</option>
          </select>
        </label>
        <label>Delning från (valfritt)<input name="sharing_start_date" type="date" className="block w-full rounded border px-2 py-1" /></label>
        <label className="sm:col-span-2">Anteckning (inga personnummer)<textarea name="note" maxLength={1000} className="block w-full rounded border px-2 py-1" /></label>
        <button type="submit" className="rounded border px-3 py-1 sm:col-span-2">Registrera</button>
      </form>

      {error ? (
        <p role="alert">{adminProblem('GX-EDIEL-ENERGY-SHARING-02', 'Registret kunde inte läsas med aktuell bolagsbehörighet.', 'access')}</p>
      ) : rows.length === 0 ? (
        <p>Inga ärenden om energidelning.</p>
      ) : (
        <ul className="divide-y rounded border" aria-label="Ärenden om energidelning">
          {rows.map((row) => (
            <li key={row.id} className="space-y-2 p-3">
              <p className="font-medium">{row.metering_point_id} · {isEnergySharingStatus(row.status) ? ENERGY_SHARING_STATUS_LABELS[row.status] : row.status}</p>
              <p className="text-sm">Anmäld {formatAdminDateTime(row.notified_at)}{row.sharing_start_date ? ` · delning från ${formatAdminDate(row.sharing_start_date)}` : ''}{row.sharing_end_date ? ` · sista delningsdag ${formatAdminDate(row.sharing_end_date)}` : ''}{row.confirmed_at ? ` · bekräftad ${formatAdminDateTime(row.confirmed_at)}` : ''}{row.retain_until ? ` · gallras efter ${formatAdminDate(row.retain_until)}` : ''}{row.customer_id ? ' · kopplad till kund' : ''}</p>
              {row.handler_note ? <p className="text-sm">{row.handler_note}</p> : null}
              {pointError ? (
                <p role="alert" className="text-sm">{adminProblem('GX-EDIEL-ENERGY-SHARING-03', 'Ingående punkter kunde inte läsas.')}</p>
              ) : (pointsByCase.get(row.id) ?? []).length === 0 ? (
                <p className="text-sm">Inga ingående uttags- eller inmatningspunkter registrerade.</p>
              ) : (
                <table className="w-full text-sm" aria-label={`Ingående punkter för ${row.metering_point_id}`}>
                  <thead><tr className="text-left"><th>Mätpunkts-id</th><th>Typ</th><th>Andel</th><th>Giltig</th></tr></thead>
                  <tbody>
                    {(pointsByCase.get(row.id) ?? []).map((point) => (
                      <tr key={point.id}>
                        <td>{point.metering_point_id}</td>
                        <td>{pointTypeLabel(point.point_type)}{point.external_supplier ? ' · annan elhandlare' : ''}</td>
                        <td>{(Number(point.share) * 100).toLocaleString('sv-SE', { maximumFractionDigits: 4 })} %</td>
                        <td>{point.valid_from}{point.valid_to ? ` – ${point.valid_to}` : ' –'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {closed(row.status) ? null : (
                <PointRegistration companyId={guard.companyId!} caseId={row.id} />
              )}
              {closed(row.status) ? null : (
                <form action={setEnergySharingStartAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="case_id" value={row.id} />
                  <label className="text-sm">Delning från<input name="sharing_start_date" type="date" required defaultValue={row.sharing_start_date ?? ''} className="block rounded border px-2 py-1" /></label>
                  <button type="submit" className="rounded border px-3 py-1">Spara startdatum</button>
                </form>
              )}
              {row.status === 'bekraftad' && !pointError && (testError || !Array.isArray(pointTests)
                ? <p role="alert">{adminProblem('GX-EDIEL-ENERGY-SHARING-04', 'Provrapporterna kunde inte läsas. Läs in sidan igen.')}</p>
                : <PointTests companyId={guard.companyId!} caseId={row.id} points={pointsByCase.get(row.id) ?? []}
                    today={today} tests={pointTests as PointTest[]}/>)}
              {row.status === 'bekraftad' && !pointError && (reviewError
                ? <p role="alert">{adminProblem('GX-EDIEL-ENERGY-SHARING-05', 'Prövningarna kunde inte läsas. Läs in sidan igen.')}</p>
                : <PairReview companyId={guard.companyId!} caseId={row.id} points={pointsByCase.get(row.id) ?? []}
                    reviews={((reviews ?? []) as Review[]).filter(review => review.caseId === row.id)}/>)}
              {closed(row.status) ? null : <ServiceLinks caseId={row.id} overview={linkData as ServiceLinkOverview | null} failed={Boolean(linkError)} open={sModeOpen} />}
              {isEnergySharingStatus(row.status) && energySharingNextStatuses(row.status).length > 0 ? (
                <form action={transitionEnergySharingCaseAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="case_id" value={row.id} />
                  {row.status === 'bekraftad' ? <>
                    <input type="hidden" name="company_id" value={guard.companyId!} />
                    <input type="hidden" name="to_status" value="avslutad" />
                    <label className="text-sm">Sista delningsdag (inklusive)<input name="last_day" type="date" required min={row.sharing_start_date ?? undefined} className="block rounded border px-2 py-1" /></label>
                  </> : <label className="text-sm">Ny status
                    <select name="to_status" className="block rounded border px-2 py-1">
                      {energySharingNextStatuses(row.status).map((next) => <option key={next} value={next}>{ENERGY_SHARING_STATUS_LABELS[next]}</option>)}
                    </select>
                  </label>}
                  <label className="text-sm">{row.status === 'bekraftad' ? 'Anteckning (valfritt)' : 'Anteckning (krävs vid komplettering och avvisning)'}<input name="note" maxLength={1000} className="block rounded border px-2 py-1" /></label>
                  <button type="submit" className="rounded border px-3 py-1">{row.status === 'bekraftad' ? 'Avsluta delningen' : 'Spara'}</button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
