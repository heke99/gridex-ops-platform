import Link from 'next/link'
import { notFound } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import { hasPermissionRequirement } from '@/lib/admin/accessModel'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import {
  agreementChoiceStatus, allowedOutcomes, CONTRACT_FOLLOW_UP_RESULTS, LAST_RESORT_EFFECT_LABELS, LAST_RESORT_OUTCOMES,
  LAST_RESORT_READ_PERMISSIONS, LAST_RESORT_REASONS, LAST_RESORT_WRITE_PERMISSIONS,
} from '@/lib/ediel/lastResort/caseModel'
import { LastResortError, readLastResortCase } from '@/lib/ediel/lastResort/caseService'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { formatAdminDate, formatAdminDateTime } from '@/lib/ui/format'
import { closeLastResortCaseAction, recordLastResortChoiceAction, recordLastResortStepAction, reviewLastResortCaseAction } from '../actions'
import { CREDIT_CONDITIONS, BASIS_SOURCES, LAST_RESORT_PATH, readFeedback } from '../feedback'
import { Feedback, field, ForecastFields, RequestFields } from '../parts'

export const dynamic = 'force-dynamic'

const CHOICE_LABELS: Record<string, string> = {
  awaiting_choice: 'Användaren har inte valt avtal ännu', matched: 'Valet stämmer med det marknadsförda utbudet',
  review: 'Valet behöver kontrolleras', outside_choice_threshold: 'Fritt val enligt 11 kap. 30 § gäller inte vid 100 000 kWh eller mer',
  separate_voluntary_review: 'Pröva ett frivilligt avtal separat',
}
const TASK_STATUS: Record<string, string> = { open: 'Öppen', in_progress: 'Pågår', blocked: 'Blockerad', done: 'Klar', cancelled: 'Avbruten' }

function eventLabel(kind: string, section: number | null) {
  return kind === 'request' ? 'Begäran om leverans (12 kap. 4 §)' : `Anmälan om övertagande (11 kap. ${section} §)`
}

export default async function LastResortCasePage({ params, searchParams }: {
  params: Promise<{ caseId: string }>
  searchParams: Promise<{ ok?: string | string[]; error?: string | string[] }>
}) {
  const access = await requireAdminPageAccess({ allOf: LAST_RESORT_READ_PERMISSIONS })
  const { caseId } = await params
  const feedback = readFeedback(await searchParams)
  if (!access.companyId || !UUID_PATTERN.test(caseId)) notFound()
  const bundle = await readLastResortCase({ companyId: access.companyId, actorUserId: access.userId }, caseId).catch((error: unknown) => {
    if (error instanceof LastResortError && error.code === 'last_resort_case_not_found') return null
    throw error
  })
  if (!bundle?.case) notFound()

  const { state } = bundle.case
  const { review, steps } = state
  const open = !['resolved', 'cancelled', 'closed'].includes(bundle.case.status)
  const canWrite = open && (access.isPlatformAdmin || hasPermissionRequirement(access.permissions, { allOf: LAST_RESORT_WRITE_PERMISSIONS }))
  const names = new Map(bundle.responsibles.map(person => [person.id, person.name]))
  const owners = new Map(bundle.gridOwners.map(owner => [owner.id, owner.name]))
  const link = bundle.links.find(source => source.id === review.linkSourceId)
  const publication = bundle.publications.find(source => source.id === review.publicationSourceId)
  const choice = agreementChoiceStatus(review)
  const user = state.direction === 'withdrawal'
  const draft = bundle.tasks.find(task => task.type === 'last_resort_information')?.draft
  const outcomes = allowedOutcomes(state)
  const target = <><input type="hidden" name="case_id" value={caseId} /><input type="hidden" name="revision" value={state.revision} /></>
  const offerNames = new Map((state.kind === 'request' ? bundle.offers : []).map(offer => [offer.id, `${offer.name} · version ${offer.version}`]))
  const facts: [string, string][] = [
    ['Händelse', eventLabel(state.kind, state.section)],
    [state.kind === 'takeover' ? 'Anmälningsdag' : 'Händelsedag', state.day],
    ...(state.noticeStartDay ? [['Startdag i meddelandet (210)', state.noticeStartDay] as [string, string]] : []),
    ...(state.dateDecision ? [['Motivering till anmälningsdagen', state.dateDecision] as [string, string]] : []),
    ...(steps.takeover ? [
      ['Bekräftat övertagande', `${steps.takeover.confirmedOn} · ${steps.takeover.reference}`] as [string, string],
      ['Meddelande till balansansvarig', steps.takeover.brpReference ?? 'Referens saknas'] as [string, string],
    ] : []),
    ...(steps.information ? [[user ? 'Information till elanvändaren' : 'Information till elproducenten',
      `${steps.information.informedOn} · ${steps.information.channel} · ${steps.information.reference}`] as [string, string]] : []),
    ['Gren', user ? 'Uttag (förbrukning)' : 'Inmatning (produktion)'],
    ['Anläggning', `${bundle.point.reference ?? 'id saknas'} · nätområde ${state.gridAreaCode ?? 'saknas'}`],
    ['Underlag', `${BASIS_SOURCES[state.basis.source] ?? state.basis.source}: ${state.basis.reference}`],
    ...(user ? [['Årsprognos', state.forecast ? `${state.forecast.kwh.replace('.', ',')} kWh · ${state.forecast.source} · ${state.forecast.reference}` : 'Okänd'] as [string, string]] : []),
    ...(state.kind === 'request' ? [
      ['Nätavtal', state.gridAgreementReference ?? 'Underlag saknas'] as [string, string],
      ['Betalningsvillkor', state.creditCondition ? CREDIT_CONDITIONS[state.creditCondition] : 'Ej angivet'] as [string, string],
      ['Betalning', state.compensationReference ?? 'Underlag saknas'] as [string, string]]
      : [['Anmäld av', (state.notifyingGridOwnerId && owners.get(state.notifyingGridOwnerId)) || 'Okänd systemansvarig'] as [string, string]]),
    ['Områdesversion', link ? `${link.areaCode} · version ${link.areaVersion} · ${link.sourceReference}` : 'Ingen vald'],
    ['Publicerad leverantör', publication ? `${publication.supplierName} (${publication.supplierOrgNumber}, Ediel ${publication.supplierEdielId}) · ${publication.publisher}, publicerad ${publication.publishedOn}` : 'Ingen vald'],
    ...('balanceFrom' in review.decision ? [['Övertagande och balansansvar från', review.decision.balanceFrom] as [string, string]] : []),
    ...(choice ? [['Avtalsval', CHOICE_LABELS[choice] ?? choice] as [string, string]] : []),
    ...(state.kind === 'request' && state.choice ? [
      ['Erbjudna avtal', state.choice.offeredIds?.map(id => offerNames.get(id) ?? id).join(', ') || 'Utbudet saknas. Bekräfta valet på nytt före avslut.'] as [string, string],
      ['Kundens val', `${offerNames.get(state.choice.offerId) ?? state.choice.offerId} · ${state.choice.selectedOn} · ${state.choice.reference}`] as [string, string],
    ] : []),
    ['Ansvarig', names.get(state.responsibleUserId) ?? 'Personen är inte längre aktiv i bolaget'],
    ['Intern måldag', state.dueOn],
    ['Regelutgåva', `${review.edition.id} version ${review.edition.version} · ${review.edition.source}`],
    ['Prövad', review.reviewedOn],
  ]

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader title={bundle.case.title} subtitle={`${state.day} · ${state.environment === 'test' ? 'testmiljö' : 'produktion'}`} />
      <Link className="underline" href={LAST_RESORT_PATH}>Alla ärenden</Link>
      <Feedback value={feedback} />

      <section aria-labelledby="utfall" className="rounded border-l-4 border-teal-700 bg-white p-4">
        <h2 id="utfall" className="text-lg font-semibold">{state.close ? LAST_RESORT_OUTCOMES[state.close.outcome] : LAST_RESORT_EFFECT_LABELS[review.effect]}</h2>
        {state.close && <p className="mt-1">{state.close.note}</p>}
        {!state.close && review.reasons.length > 0 && <ul className="mt-2 list-disc pl-5">{review.reasons.map(reason => <li key={reason}>{LAST_RESORT_REASONS[reason]}</li>)}</ul>}
        {review.effect === 'urgent' && open && <p className="mt-2">Ingen leverantör är vald. <Link className="underline" href={`${LAST_RESORT_PATH}/areas`}>Komplettera områdesuppgifterna</Link>. Ärendet prövas på nytt när de är granskade.</p>}
      </section>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
        {facts.map(([label, value]) => <div key={label} className="contents"><dt className="font-medium">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}
      </dl>

      {state.kind === 'request' && review.effect === 'deliver_on_request' && <p className="rounded bg-blue-50 p-3 text-sm">
        Kunden får välja fritt bland alla avtal som bolaget erbjuder och marknadsför. Registrera valet och teckna avtalet.
        Anmäl sedan leveransen i det ordinarie flödet med Z03L eller Z03LK innan leveransen startar. Inget skickas här.
      </p>}

      <section aria-labelledby="uppgifter" className="space-y-3">
        <h2 id="uppgifter" className="text-lg font-semibold">Uppgifter</h2>
        {bundle.tasks.length === 0 ? <p>Ärendet har inga uppgifter.</p> : <ul className="divide-y rounded border border-slate-300">
          {bundle.tasks.map(task => <li key={task.id} className="space-y-1 p-3 text-sm">
            <p className="font-medium">{task.title} · {TASK_STATUS[task.status] ?? task.status}</p>
            <p>{task.description}</p>
            <p>Senast {formatAdminDate(task.dueAt)} · {task.assignedTo ? names.get(task.assignedTo) ?? 'okänd person' : 'ingen ansvarig'}</p>
          </li>)}
        </ul>}
      </section>

      {draft && !steps.information && open && <section aria-labelledby="utkast" className="space-y-2">
        <h2 id="utkast" className="text-lg font-semibold">Utkast till information</h2>
        <p className="text-sm">Systemet skickar inte utkastet. Fyll i det som saknas, lämna informationen till {user ? 'elanvändaren' : 'elproducenten'} och registrera den nedan.</p>
        <pre className="whitespace-pre-wrap rounded border border-slate-300 bg-slate-50 p-4 font-sans text-sm">{draft}</pre>
      </section>}

      {canWrite && <>
        {review.effect === 'takeover' && !steps.takeover && <form action={recordLastResortStepAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Registrera genomfört övertagande</h2>
          {target}<input type="hidden" name="step" value="takeover" />
          <label className={field.label}>Dag då övertagandet bekräftades<input name="on" type="date" required className={field.control} /></label>
          <label className={field.label}>Referens till bekräftelsen<input name="reference" required maxLength={500} autoComplete="off" className={field.control} /></label>
          <label className={field.wide}>Referens till meddelandet till den balansansvariga
            <input name="brp_reference" required maxLength={500} autoComplete="off" className={field.control} />
          </label>
          <button type="submit" className={field.submit}>Registrera övertagande</button>
        </form>}

        {review.effect === 'takeover' && !steps.information && <form action={recordLastResortStepAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Registrera lämnad information</h2>
          {target}<input type="hidden" name="step" value="information" />
          <p className="text-sm sm:col-span-2">{user
            ? 'Informera elanvändaren om villkoren snarast och ange när ett nytt avtal ska tecknas med valfri leverantör.'
            : 'Informera elproducenten om villkoren för att ta emot el så snart som möjligt.'}</p>
          <label className={field.label}>Informationen lämnades<input name="on" type="date" required className={field.control} /></label>
          <label className={field.label}>Kanal<input name="channel" required maxLength={100} autoComplete="off" className={field.control} /></label>
          <label className={field.wide}>Referens till det som lämnades<input name="reference" required maxLength={500} autoComplete="off" className={field.control} /></label>
          {user && <>
            <label className={field.wide}>Villkoren svarar mot avtalet<OfferSelect name="terms_offer_id" offers={bundle.offers} /></label>
            <label className={field.label}>Uppsägningstid i dagar, högst 14<input name="notice_days" inputMode="numeric" required maxLength={3} autoComplete="off" className={field.control} /></label>
            <label className={field.label}>Är priset per kWh bestämt för en viss tidsperiod?
              <select name="price_fixed" required defaultValue="" className={field.control}><option value="">Välj svar</option><option value="no">Nej</option><option value="yes">Ja</option></select>
            </label>
            <label className={field.label}>Sista dag i uppmaningen att teckna nytt avtal<input name="contract_by" type="date" required aria-describedby="contract-by-help" className={field.control} />
              <span id="contract-by-help" className="mt-1 block font-normal">Lagen anger ingen längd. Ange dagen som står i informationen.</span></label>
          </>}
          <button type="submit" className={field.submit}>Registrera information</button>
        </form>}

        {review.effect === 'takeover' && user && steps.information && !steps.contractFollowUp && <form action={recordLastResortStepAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Följ upp avtalsuppmaningen</h2>
          {target}<input type="hidden" name="step" value="contractFollowUp" />
          <label className={field.label}>Uppföljning gjord<input name="on" type="date" required className={field.control} /></label>
          <label className={field.label}>Resultat<select name="result" required defaultValue="" className={field.control}><option value="">Välj resultat</option>
            {Object.entries(CONTRACT_FOLLOW_UP_RESULTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className={field.wide}>Referens<input name="reference" required maxLength={500} autoComplete="off" className={field.control} /></label>
          <button type="submit" className={field.submit}>Registrera uppföljning</button>
        </form>}

        {user && ['deliver_on_request', 'takeover'].includes(review.effect) && choice !== 'outside_choice_threshold' && <form action={recordLastResortChoiceAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Registrera användarens val av avtal</h2>
          {target}
          <label className={field.wide}>Avtal ur det marknadsförda utbudet<OfferSelect name="offer_id" offers={bundle.offers} value={state.choice?.offerId} /></label>
          <label className={field.label}>Dag för valet<input name="selected_on" type="date" required defaultValue={state.choice?.selectedOn} className={field.control} /></label>
          <label className={field.label}>Referens<input name="reference" required maxLength={500} autoComplete="off" defaultValue={state.choice?.reference} className={field.control} /></label>
          <button type="submit" className={field.submit}>Registrera val</button>
        </form>}

        <form action={reviewLastResortCaseAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Komplettera och pröva igen</h2>
          {target}
          {user && <ForecastFields value={state.forecast} />}
          {state.kind === 'request' && <RequestFields agreement={state.gridAgreementReference} condition={state.creditCondition} />}
          {state.kind === 'request' && <label className={field.wide}>Underlag för betalningen
            <input name="compensation_reference" maxLength={500} autoComplete="off" defaultValue={state.compensationReference ?? ''} className={field.control} /></label>}
          {state.kind === 'takeover' && <label className={field.wide}>Systemansvarig som gjorde anmälan
            <select name="notifying_grid_owner_id" required defaultValue={state.notifyingGridOwnerId ?? ''} className={field.control}><option value="">Välj systemansvarig</option>
              {bundle.gridOwners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}{owner.edielId ? ` · ${owner.edielId}` : ''}</option>)}</select></label>}
          <label className={field.label}>Ansvarig person
            <select name="responsible_user_id" required defaultValue={names.has(state.responsibleUserId) ? state.responsibleUserId : ''} className={field.control}><option value="">Välj ansvarig</option>
              {bundle.responsibles.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
          <label className={field.label}>Intern måldag<input name="due_on" type="date" required defaultValue={state.dueOn} className={field.control} /></label>
          <button type="submit" className={field.submit}>Pröva igen</button>
        </form>

        <form action={closeLastResortCaseAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h2 className="text-lg font-semibold sm:col-span-2">Avsluta ärendet</h2>
          {target}
          <label className={field.label}>Resultat<select name="outcome" required defaultValue="" className={field.control}><option value="">Välj resultat</option>
            {outcomes.map(value => <option key={value} value={value}>{LAST_RESORT_OUTCOMES[value]}</option>)}</select></label>
          {outcomes.includes('contract_started') && <label className={field.label}>Undertecknat avtal
            <select name="contract_id" defaultValue="" className={field.control}><option value="">Välj avtal</option>
              {bundle.contracts.map(contract => <option key={contract.id} value={contract.id}>{contract.number ?? contract.id}</option>)}</select></label>}
          <label className={field.wide}>Anteckning, inga personnummer<textarea name="note" required maxLength={1000} className={`${field.control} py-2`} /></label>
          <button type="submit" className={field.submit}>Avsluta</button>
        </form>
      </>}

      <section aria-labelledby="historik" className="space-y-3">
        <h2 id="historik" className="text-lg font-semibold">Historik</h2>
        <ol className="divide-y rounded border border-slate-300">
          {bundle.events.map(event => <li key={event.id} className="p-3 text-sm">
            <p className="font-medium">{event.message}</p>
            <p>{formatAdminDateTime(event.createdAt)}{event.createdBy ? ` · ${names.get(event.createdBy) ?? 'annan användare'}` : ''}
              {event.payload.state ? ` · ${LAST_RESORT_EFFECT_LABELS[event.payload.state.review.effect]}` : ''}</p>
          </li>)}
        </ol>
      </section>
    </main>
  )
}

function OfferSelect({ name, offers, value }: { name: string; offers: { id: string; name: string; version: number }[]; value?: string }) {
  return <select name={name} required defaultValue={value ?? ''} className={field.control}>
    <option value="">Välj avtal</option>
    {offers.map(offer => <option key={offer.id} value={offer.id}>{offer.name} · version {offer.version}</option>)}
  </select>
}
