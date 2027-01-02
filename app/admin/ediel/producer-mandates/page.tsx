import { adminProblem } from '@/lib/admin/adminProblem'
// B.Q20 (R44.3 rad 286): register över mandat från elproducenter och deras ärenden.
import Link from 'next/link'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { RULE_REVIEW_PERMISSION } from '@/lib/ediel/reviews/ruleReviewAccess'
import { ruleReviewError } from '@/lib/ediel/reviews/ruleReviewText'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { formatAdminDate } from '@/lib/ui/format'
import { setProducerHandlersAction, applyForProducerAction, recordProducerProgressAction, registerProducerMandateAction, revokeProducerMandateAction } from './actions'

export const dynamic = 'force-dynamic'
const title = 'Uppdrag från elproducenter'
const field = 'block w-full rounded border px-2 py-1'

type Staff = {
  users: { id: string, name: string }[]
  assignments: { mandateId: string, handlers: string[] }[]
  alerts: { reviewId: string, mandateId: string, subjectType: string, dueOn: string | null }[]
}
type Mandate = { id: string, environment: string, producer_customer_id: string, metering_point_id: string, operations: string[], scope_description: string
  document_reference: string, valid_from: string, valid_to: string | null, revoked_at: string | null, revocation_reference: string | null }
type Case = { id: string, status: string, due_on: string | null, locked_facts: { mandateId?: string, operation?: string, requestedOn?: string }
  outcome: { result?: string, stopReason?: string | null }, documentation: Record<string, string | null>, resolution: string | null }
type Point = { id: string, customer_id: string | null, metering_point_id: string | null, meter_point_id: string | null }
type Customer = { id: string, company_name: string | null, full_name: string | null }
type Document = { id: string, customer_id: string | null, title: string | null, file_name: string | null }

const operationLabel = (value: string | undefined) => value === 'end' ? 'avslut' : 'start'

export default async function ProducerMandatesPage({ searchParams }: { searchParams: Promise<{ error?: string, ok?: string }> }) {
  const guard = await requireAdminPageAccess({ allOf: [RULE_REVIEW_PERMISSION] })
  const params = await searchParams
  if (!guard.companyId) return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1><p>Välj ett bolag.</p></main>
  const supabase = await createSupabaseServerClient()
  const companyId = guard.companyId
  const [staffRead, mandateRead, caseRead, pointRead] = await Promise.all([
    supabase.rpc('gridex_producer_handlers_v1' as never, { p_company_id: companyId } as never),
    supabase.from('ediel_producer_mandates' as never).select('id,environment,producer_customer_id,metering_point_id,operations,scope_description,document_reference,valid_from,valid_to,revoked_at,revocation_reference')
      .eq('company_id', companyId).order('recorded_at', { ascending: false }).limit(200),
    supabase.from('ediel_rule_reviews' as never).select('id,status,due_on,locked_facts,outcome,documentation,resolution')
      .eq('company_id', companyId).eq('rule_id', 'B.Q20').eq('subject_type', 'producer_application').order('first_reviewed_at', { ascending: false }).limit(500),
    supabase.from('metering_points').select('id,customer_id,metering_point_id,meter_point_id')
      .eq('company_id', companyId).or('product_direction.eq.production,and(product_direction.is.null,measurement_type.eq.production)')
      .not('customer_id', 'is', null).order('id').limit(500),
  ])
  const mandates = (mandateRead.data ?? []) as Mandate[], cases = (caseRead.data ?? []) as Case[], points = (pointRead.data ?? []) as Point[]
  const customerIds = [...new Set([...points.map(row => row.customer_id), ...mandates.map(row => row.producer_customer_id)].filter((id): id is string => Boolean(id)))]
  const [customerRead, documentRead] = customerIds.length ? await Promise.all([
    supabase.from('customers').select('id,company_name,full_name').eq('company_id', companyId).in('id', customerIds),
    supabase.from('customer_authorization_documents').select('id,customer_id,title,file_name').eq('company_id', companyId).in('customer_id', customerIds)
      .is('archived_reason', null).order('uploaded_at', { ascending: false }).limit(300),
  ]) : [{ data: [], error: null }, { data: [], error: null }]
  const staff = staffRead.data as Staff | null
  const assignments = new Map(staff?.assignments.map(row => [row.mandateId, row.handlers]))
  const failed = [staffRead, mandateRead, caseRead, pointRead, customerRead, documentRead].some(read => read.error)
  const names = new Map(((customerRead.data ?? []) as Customer[]).map(row => [row.id, row.company_name ?? row.full_name ?? 'Kund utan namn']))
  const pointNumber = new Map(points.map(row => [row.id, row.metering_point_id ?? row.meter_point_id ?? row.id]))
  const documents = (documentRead.data ?? []) as Document[]
  const today = currentStockholmCalendarDate()
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p>Registrera ett uppdrag från en elproducent och ansök om start eller avslut för inmatningspunkten. Ansökan handläggs manuellt med nätföretaget. Uppdraget ger ingen rätt att begära mätvärden och inget skickas härifrån.</p>
      {params.error ? <p role="alert" className="text-red-700">{ruleReviewError(String(params.error))}</p> : null}
      {params.ok ? <p role="status">Sparat.</p> : null}
      {failed ? <p role="alert">{adminProblem('GX-EDIEL-PRODUCER-MANDATES-01', 'Uppgifterna kunde inte läsas med aktuell bolagsbehörighet.', 'access')}</p> : null}

      {staff?.alerts.length ? (
        <section className="rounded border p-4">
          <h2 className="font-medium">Mina öppna bevakningar</h2>
          <ul>{staff.alerts.map(item => {
            const mandate = mandates.find(row => row.id === item.mandateId)
            return <li key={item.reviewId}>
              <Link className="underline" href={`/admin/ediel/rule-reviews?id=${item.reviewId}`}>
                {item.subjectType === 'producer_mandate_end' ? 'Mandatets slut' : 'Ansökan'}
                {' · '}{mandate?.document_reference ?? item.mandateId}
                {item.dueOn ? ` · följ upp ${formatAdminDate(item.dueOn)}` : ''}
              </Link>
            </li>
          })}</ul>
        </section>
      ) : null}
      <form action={registerProducerMandateAction} className="grid gap-2 rounded border p-4 sm:grid-cols-2">
        <h2 className="text-lg font-medium sm:col-span-2">Registrera mandat</h2>
        <label className="sm:col-span-2">Producent och inmatningspunkt
          <select name="producer_point" required defaultValue="" className={field}>
            <option value="" disabled>{points.length ? 'Välj' : 'Bolaget har ingen registrerad inmatningspunkt'}</option>
            {points.map(row => <option key={row.id} value={`${row.customer_id}:${row.id}`}>{names.get(row.customer_id ?? '') ?? 'Kund'} · {pointNumber.get(row.id)}</option>)}
          </select>
        </label>
        <label>Mandatets dokumentreferens<input name="document_reference" required maxLength={300} className={field} /></label>
        <label>Arkiverat dokument (valfritt)
          <select name="document_id" defaultValue="" className={field}>
            <option value="">Inget valt</option>
            {documents.map(row => <option key={row.id} value={row.id}>{names.get(row.customer_id ?? '') ?? 'Kund'} · {row.title ?? row.file_name ?? 'Dokument'}</option>)}
          </select>
        </label>
        <label>Gäller från<input name="valid_from" type="date" required className={field} /></label>
        <label>Gäller till (valfritt)<input name="valid_to" type="date" className={field} /></label>
        <label className="sm:col-span-2">Omfattning<input name="scope_description" required minLength={3} maxLength={500} className={field} /></label>
        <fieldset className="flex flex-wrap gap-4"><legend>Mandatet omfattar</legend>
          <label><input type="checkbox" name="operations" value="start" defaultChecked /> ansökan om start</label>
          <label><input type="checkbox" name="operations" value="end" defaultChecked /> ansökan om avslut</label>
        </fieldset>
        <label>Miljö<select name="environment" defaultValue="production" className={field}><option value="production">Produktion</option><option value="test">Test</option></select></label>
        <button type="submit" className="rounded border px-3 py-1 sm:col-span-2">Registrera mandat</button>
      </form>

      {mandates.length === 0 && !failed ? <p>Inga mandat från elproducenter.</p> : (
        <ul className="divide-y rounded border" aria-label="Mandat">
          {mandates.map(row => {
            const state = row.revoked_at ? 'återkallat' : row.valid_to && row.valid_to < today ? 'har löpt ut' : row.valid_from > today ? 'gäller inte ännu' : 'gäller'
            return (
              <li key={row.id} className="space-y-2 p-3">
                <p className="font-medium">{names.get(row.producer_customer_id) ?? 'Producent'} · {pointNumber.get(row.metering_point_id) ?? 'inmatningspunkt'} · {state}</p>
                <p className="text-sm">{row.scope_description} · dokument {row.document_reference} · {formatAdminDate(row.valid_from)}–{row.valid_to ? formatAdminDate(row.valid_to) : 'tills vidare'} · {row.environment === 'test' ? 'test' : 'produktion'}{row.revocation_reference ? ` · återkallat enligt ${row.revocation_reference}` : ''}</p>
                {staff ? (
                  <form action={setProducerHandlersAction} className="space-y-2 text-sm">
                    <input type="hidden" name="mandate_id" value={row.id} />
                    <fieldset className="flex flex-wrap gap-3">
                      <legend>Handläggare som får bevakningar här</legend>
                      {staff.users.map(user => (
                        <label key={user.id}>
                          <input type="checkbox" name="handlers" value={user.id}
                            defaultChecked={assignments.get(row.id)?.includes(user.id) ?? false} /> {user.name}
                        </label>
                      ))}
                    </fieldset>
                    <button className="rounded border px-3 py-1" type="submit">Spara handläggare</button>
                  </form>
                ) : null}
                {cases.filter(item => item.locked_facts.mandateId === row.id).map(item => (
                  <div key={item.id} className="space-y-2 rounded border p-3 text-sm">
                    <p className="font-medium">Ansökan om {operationLabel(item.locked_facts.operation)} från {formatAdminDate(item.locked_facts.requestedOn ?? null)}: {item.status === 'resolved' ? 'avgjord' : item.outcome.result === 'stopped' ? 'stoppad, mandatet gäller inte' : 'handläggs med nätföretaget'}{item.due_on ? ` · följs upp ${formatAdminDate(item.due_on)}` : ''}</p>
                    {item.resolution ? <p>{item.resolution}</p> : null}
                    {item.status !== 'resolved' && item.outcome.result !== 'stopped' ? (
                      <form action={recordProducerProgressAction} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="review_id" value={item.id} />
                        <label>Nätföretaget kontaktat<input name="grid_contacted_on" type="date" defaultValue={item.documentation.gridContactedOn ?? ''} className={field} /></label>
                        <label>Nätföretagets referens<input name="grid_reference" maxLength={300} defaultValue={item.documentation.gridReference ?? ''} className={field} /></label>
                        <label>Nätföretaget svarade<input name="grid_answered_on" type="date" defaultValue={item.documentation.gridAnsweredOn ?? ''} className={field} /></label>
                        <label>Följ upp<input name="follow_up_on" type="date" defaultValue={item.documentation.followUpOn ?? ''} className={field} /></label>
                        <button type="submit" className="rounded border px-3 py-1">Spara handläggning</button>
                      </form>
                    ) : null}
                    {item.status !== 'resolved' ? <p><Link className="underline" href={`/admin/ediel/rule-reviews?id=${item.id}`}>Avgör ärendet eller ändra ansvarig</Link></p> : null}
                  </div>
                ))}
                {state === 'gäller' ? (
                  <form action={applyForProducerAction} className="flex flex-wrap items-end gap-2 text-sm">
                    <input type="hidden" name="mandate_id" value={row.id} />
                    <label>Ansökan<select name="operation" className={field}>{row.operations.slice().sort().reverse().map(value => <option key={value} value={value}>{operationLabel(value)}</option>)}</select></label>
                    <label>Från datum<input name="requested_on" type="date" required className={field} /></label>
                    <button type="submit" className="rounded border px-3 py-1">Skapa ärende</button>
                  </form>
                ) : null}
                {!row.revoked_at ? (
                  <form action={revokeProducerMandateAction} className="flex flex-wrap items-end gap-2 text-sm">
                    <input type="hidden" name="mandate_id" value={row.id} />
                    <label>Underlag för återkallelsen<input name="reference" required maxLength={300} className={field} /></label>
                    <button type="submit" className="rounded border px-3 py-1">Återkalla mandatet</button>
                  </form>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </main>
  )
}
