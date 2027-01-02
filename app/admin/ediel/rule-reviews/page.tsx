import { adminProblem } from '@/lib/admin/adminProblem'
// Interna regelprövningar (R44.3): bevakade frister och frågor som en person ska avgöra.
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import Link from 'next/link'
import { z } from 'zod'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { edielCodeLabel } from '@/lib/ediel/codeLabels'
import { RULE_REVIEW_PERMISSION } from '@/lib/ediel/reviews/ruleReviewAccess'
import { RULE_REVIEW_LABELS, RULE_REVIEW_RESULTS, RULE_REVIEW_STATUS_LABELS, RULE_REVIEW_SUBJECT_LABELS, heldReplyFacts, ruleReviewError } from '@/lib/ediel/reviews/ruleReviewText'
import { isDocumentableRule } from '@/lib/metering/meteringDeadlineReviews'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatAdminDate, formatAdminDateTime } from '@/lib/ui/format'
import { isUuid } from '@/lib/validation/uuid'
import { resolveRuleReviewAction, reviewHeldEndingAction, takeRuleReviewAction } from './actions'
import { UtiltsFindings } from './UtiltsFindings'
import { FactForm, type ReportOption } from './FactForm'

export const dynamic = 'force-dynamic'
const title = 'Prövningar och frister'
const field = 'block rounded border px-2 py-1'
const loggedOnly = (row: Review) => row.subject_type === 'utilts_code_review' && row.status === 'observed'

type Review = { id: string, rule_id: string, subject_type: string, documentation: Record<string, unknown>, environment: string, status: string, due_on: string | null, due_at: string | null, metering_point_id: string | null
  input_refs: Record<string, unknown> | null, outcome: Record<string, unknown>, responsible_user_id: string | null, first_reviewed_at: string, resolution: string | null, resolution_reference: string | null }

function heldEnding(row: Review) {
  if (row.rule_id === 'KQ7') return row.subject_type === 'held_reply' && row.outcome.result === 'held_reply_unanswered'
    && ['Z05', 'Z15'].includes(String(row.input_refs?.messageCode))
  if (row.rule_id !== 'NY.44') return false
  if (row.subject_type === 'permission_ending') return row.outcome.result === 'held_z15_answered'
  // Äldre hållna återtaganden angav bara utfallet.
  return row.subject_type === 'permission_ending_withdrawal' && (typeof row.input_refs?.heldReason === 'string'
    || ['z15c_permission_stopped', 'z15c_status_differs', 'z15c_repeated', 'z15c_end_date_differs',
      'z15c_ending_not_matched', 'z15c_not_applied'].includes(String(row.outcome.result)))
}

function EndingReview({ row }: { row: Review }) {
  const deviation = row.documentation?.endingDeviation
  if (row.documentation?.endingEffectId) return (
    <div role="status" className="text-sm">
      <p>Avslutet har behandlats. Kontrollera svaret på meddelandet innan du avgör prövningen.</p>
      {typeof deviation === 'string' && RULE_REVIEW_RESULTS[deviation] ? <p>{RULE_REVIEW_RESULTS[deviation]}</p> : null}
    </div>
  )
  return (
    <form action={reviewHeldEndingAction} className="space-y-2 rounded border p-3 text-sm">
      <input type="hidden" name="review_id" value={row.id} />
      <p>Kontrollera originalet och uppgifterna för anläggningen. Beskedet verkställs bara om det klarar alla kontroller. Kontrollera svaret på meddelandet separat.</p>
      <label className="block">Vad har du kontrollerat? Ange inga personuppgifter.
        <input name="note" required maxLength={1000} className={field} />
      </label>
      <button type="submit" className="rounded border px-3 py-1">Kontrollera och verkställ</button>
    </form>
  )
}

/** Ärendereferensen är den uppgift nätföretaget känner igen. Meddelandet länkas för den som får öppna det. */
function WithdrawalSource({ refs, guard }: { refs: Review['input_refs'], guard: { permissions: string[], isPlatformAdmin: boolean } }) {
  const reference = typeof refs?.caseReference === 'string' ? refs.caseReference : null
  const href = isUuid(refs?.edielMessageId) ? `/admin/ediel/messages/${String(refs?.edielMessageId)}` : null
  const link = href && canOpenAdminHref(guard, href) ? <Link href={href} className="underline">Öppna meddelandet</Link> : null
  return reference || link ? <p className="text-sm">{reference ? `Ärendereferens ${reference}` : ''}{reference && link ? ' · ' : ''}{link}</p> : null
}

/** Bytet som prövningen gäller. Bytessidan prövar själv bolaget; länken visas bara för den som får öppna den. */
function SwitchLink({ refs, guard }: { refs: Review['input_refs'], guard: { permissions: string[], isPlatformAdmin: boolean } }) {
  const href = isUuid(refs?.switchRequestId) ? `/admin/operations/switches/${String(refs?.switchRequestId)}` : null
  return href && canOpenAdminHref(guard, href) ? <p className="text-sm"><Link href={href} className="underline">Öppna bytet</Link></p> : null
}

/** Vad nätföretaget angav i ett avslut som avviker: koder med klartext och datum. */
function EndingFacts({ refs }: { refs: Review['input_refs'] }) {
  const text = (key: string) => typeof refs?.[key] === 'string' ? String(refs[key]) : null
  const facts = [text('messageType'), text('permissionStatus') && `status ${edielCodeLabel('permission_status', text('permissionStatus'))}`,
    text('endReason') && `orsak ${edielCodeLabel('permission_end_reason', text('endReason'))}`,
    text('endDate') && `slutdatum ${formatAdminDate(text('endDate'))}`].filter(Boolean)
  return facts.length ? <p className="text-sm">Nätföretaget angav {facts.join(' · ')}{text('requestedEndDate') ? `. Vi begärde slutdatum ${formatAdminDate(text('requestedEndDate'))}` : ''}.</p> : null
}

function ReviewSource({ subject, refs, guard }: { subject: string; refs: Review['input_refs']; guard: { permissions: string[]; isPlatformAdmin: boolean } }) {
  const message = subject === 'late_metering' ? refs?.edielMessageId : subject === 'production_partial' ? refs?.sourceMessageId : null
  const links = [
    isUuid(message) && { path: '/admin/messages/'+message, label: 'Öppna meddelandet' },
    subject === 'production_partial' && isUuid(refs?.requestId) && { path: '/admin/operations/grid-owner-requests/'+refs?.requestId, label: 'Öppna nätägarbegäran' },
    subject === 'production_withdrawal' && isUuid(refs?.customerId) && { path: '/admin/customers/'+refs?.customerId+'?tab=billing-metering', label: 'Öppna kundens mätvärden' },
    subject === 'sharing_start' && isUuid(refs?.energySharingCaseId) && { path: '/admin/ediel/energy-sharing', label: 'Öppna energidelning' },
  ]
  return <>{links.map(link => link && canOpenAdminHref(guard, link.path) ? <p key={link.path} className="text-sm"><Link href={link.path} className="underline">{link.label}</Link></p> : null)}</>
}

const reportRows = z.array(z.strictObject({ id: z.uuid(), received_at: z.iso.datetime({ offset: true }).nullable() })).max(100)

// Plattformsadmin får bara den begränsade M08-listan. För övriga gäller som tidigare
// sessionens radregler. Växla aldrig läsväg vid tomt svar eller fel.
async function reportOptions(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  companyId: string, environment: string, isPlatformAdmin: boolean): Promise<ReportOption[] | null> {
  if (environment !== 'test' && environment !== 'production') return null
  try {
    const query = isPlatformAdmin
      ? supabase.rpc('gridex_m08_report_options_v1', { p_company_id: companyId, p_environment: environment }).select('id,received_at')
      : supabase.from('inbound_email_messages').select('id,received_at').eq('company_id', companyId).eq('environment', environment)
    const result = await query.order('received_at', { ascending: false, nullsFirst: false }).order('id').limit(100)
    if (result.error) return null
    const rows = reportRows.safeParse(result.data)
    if (!rows.success) return null
    return rows.data.map(row => ({ id: row.id, label: `${formatAdminDateTime(row.received_at)} · referens ${row.id.slice(0, 8)}` }))
  } catch {
    return null
  }
}

function ReviewFacts({ row, reports }: { row: Review, reports: ReportOption[] | null | undefined }) {
  if (row.status === 'resolved' || row.subject_type === 'supply_settlement_class') return null
  if (!isDocumentableRule(row.rule_id) && !['Sak.S07', 'J13', 'J12'].includes(row.rule_id)) return null
  if (row.rule_id === 'M08') {
    if (!reports) return <p role="alert">{adminProblem('GX-EDIEL-RULE-REVIEWS-01', 'Redovisningarna kunde inte läsas. Försök igen innan du sparar uppgifterna.')}</p>
    // Ett saknat standardval i en select skulle annars skickas som ”Inte mottagen”.
    const saved = row.documentation?.reportMessageId
    if (saved != null && !reports.some(option => option.id === saved)) {
      return <p role="alert">Den sparade redovisningen finns inte bland de valbara alternativen. Uppgifterna kan inte ändras här.</p>
    }
  }
  return <FactForm reviewId={row.id} ruleId={row.rule_id} documentation={row.documentation} reports={row.rule_id === 'M08' ? reports ?? [] : []} />
}

export default async function RuleReviewsPage({ searchParams }: { searchParams: Promise<{ error?: string, ok?: string, view?: string, id?: string }> }) {
  const guard = await requireAdminPageAccess({ allOf: [RULE_REVIEW_PERMISSION] })
  const params = await searchParams
  if (!guard.companyId) return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1><p>Välj ett bolag.</p></main>
  const supabase = await createSupabaseServerClient()
  let query = supabase.from('ediel_rule_reviews' as never)
    .select('id,rule_id,subject_type,documentation,environment,status,due_on,due_at,metering_point_id,input_refs,outcome,responsible_user_id,first_reviewed_at,resolution,resolution_reference')
    .eq('company_id', guard.companyId)
  if (typeof params.id === 'string' && isUuid(params.id)) query = query.eq('id', params.id)
  else if (params.view !== 'all') query = query.in('status', ['action_required', 'late'])
  const { data, error } = await query.order('due_at', { ascending: true, nullsFirst: false }).order('first_reviewed_at', { ascending: false }).limit(200)
  const rows = (data ?? []) as Review[]
  const pointIds = [...new Set(rows.map(row => row.metering_point_id).filter((id): id is string => Boolean(id)))]
  const { data: points } = pointIds.length
    ? await supabase.from('metering_points').select('id,metering_point_id,meter_point_id').eq('company_id', guard.companyId).in('id', pointIds) : { data: [] }
  const pointNumber = new Map(((points ?? []) as { id: string, metering_point_id: string | null, meter_point_id: string | null }[])
    .map(row => [row.id, row.metering_point_id ?? row.meter_point_id ?? null]))
  const companyId = guard.companyId
  const environments = new Set(error ? [] : rows.filter(row => row.rule_id === 'M08' && row.status !== 'resolved').map(row => row.environment))
  const reports = new Map(await mapWithConcurrency([...environments], 6, async environment =>
    [environment, await reportOptions(supabase, companyId, environment, guard.isPlatformAdmin)] as const))
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p>Handläggare som får ändra mätuppgifter kan ta ansvar för en prövning och registrera beslut.</p>
      <p>Systemet prövar frister och regler och sparar underlaget. Det som är oklart eller försenat avgör du här. Inget skickas eller ändras automatiskt.</p>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label>Visa<select name="view" defaultValue={params.view === 'all' ? 'all' : ''} className={field}><option value="">Kräver åtgärd</option><option value="all">Alla</option></select></label>
        <button type="submit" className="rounded border px-3 py-1">Visa</button>
      </form>
      {params.error ? <p role="alert" className="text-red-700">{ruleReviewError(String(params.error))}</p> : null}
      {params.ok ? <p role="status">Sparat.</p> : null}
      {error ? <p role="alert">{adminProblem('GX-EDIEL-RULE-REVIEWS-02', 'Prövningarna kunde inte läsas med aktuell bolagsbehörighet.', 'access')}</p> : rows.length === 0 ? <p>Inget att hantera.</p> : (
        <ul className="divide-y rounded border" aria-label="Prövningar">
          {rows.map(row => (
            <li key={row.id} className="space-y-2 p-3">
              <p className="font-medium">{loggedOnly(row) ? 'Kontroll av mätvärden' : RULE_REVIEW_SUBJECT_LABELS[row.subject_type] ?? RULE_REVIEW_LABELS[row.rule_id] ?? row.rule_id} ({row.rule_id}) · {RULE_REVIEW_STATUS_LABELS[row.status] ?? row.status}</p>
              <p className="text-sm">
                {row.due_on ? `Senast ${formatAdminDate(row.due_on)} · ` : row.due_at ? `Senast ${formatAdminDateTime(row.due_at)} · ` : row.rule_id === 'NY.44' || row.subject_type === 'utilts_code_review' ? '' : 'Ingen frist kan räknas på underlaget · '}
                {row.metering_point_id && pointNumber.get(row.metering_point_id) ? `mätpunkt ${pointNumber.get(row.metering_point_id)} · ` : ''}
                {`prövad första gången ${formatAdminDateTime(row.first_reviewed_at)} · ${row.environment === 'test' ? 'test' : 'produktion'}`}
                {row.responsible_user_id === guard.userId ? ' · du är ansvarig' : row.responsible_user_id ? ' · har en ansvarig' : ' · saknar ansvarig'}
              </p>
              {row.status !== 'resolved' && !row.documentation?.endingEffectId && typeof row.outcome.result === 'string' && RULE_REVIEW_RESULTS[row.outcome.result] ? <p className="text-sm">{RULE_REVIEW_RESULTS[row.outcome.result]}</p> : null}
              {row.status !== 'resolved' && heldEnding(row) ? <EndingReview row={row} /> : null}
              {row.subject_type === 'utilts_code_review' ? <UtiltsFindings outcome={row.outcome} showCodes={guard.isPlatformAdmin} /> : null}
              {row.subject_type === 'permission_ending' ? <EndingFacts refs={row.input_refs} /> : null}
              {row.subject_type === 'held_reply' && !row.documentation?.endingEffectId ? <p className="text-sm">{heldReplyFacts(row.input_refs)}</p> : null}
              {row.rule_id === 'NY.44' || row.subject_type === 'held_reply' || row.subject_type === 'utilts_code_review' ? <WithdrawalSource refs={row.input_refs} guard={guard} /> : null}
              <ReviewSource subject={row.subject_type} refs={row.input_refs} guard={guard} />
              {row.rule_id === 'T24' ? <SwitchLink refs={row.input_refs} guard={guard} /> : null}
              {row.resolution ? <p className="text-sm">Beslut: {row.resolution}{row.resolution_reference ? ` (${row.resolution_reference})` : ''}</p> : null}
              <ReviewFacts row={row} reports={reports.get(row.environment)} />
              {row.status !== 'resolved' && !loggedOnly(row) ? (
                <div className="flex flex-wrap items-end gap-3 text-sm">
                  {row.responsible_user_id !== guard.userId ? <form action={takeRuleReviewAction}><input type="hidden" name="review_id" value={row.id} /><button type="submit" className="rounded border px-3 py-1">Ta ansvar</button></form> : null}
                  {row.rule_id === 'J12' ? null : <form action={resolveRuleReviewAction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="review_id" value={row.id} />
                    <label>Beslut och skäl (inga personuppgifter)<input name="note" required maxLength={1000} className={field} /></label>
                    <label>Referens till beskedet<input name="reference" maxLength={300} className={field} /></label>
                    <button type="submit" className="rounded border px-3 py-1">{heldEnding(row) && !row.documentation?.endingEffectId ? 'Avgör utan att verkställa' : 'Avgör'}</button>
                  </form>}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
