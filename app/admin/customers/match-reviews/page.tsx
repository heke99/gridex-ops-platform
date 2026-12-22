import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { canPresentCompanyOperationalAction } from '@/lib/admin/actionPresentation'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import {
  CUSTOMER_MATCH_REVIEW_DECISION_ACCESS,
  customerMatchReviewErrorMessage,
  isCustomerMatchReviewErrorCode,
  listOpenCustomerMatchReviewCases,
  type MatchReviewApplication,
  type MatchReviewCandidate,
  type OpenMatchReviewCase,
} from '@/lib/customers/matchReviewCases'
import { isWebsitePortalClaimErrorCode, listWaitingWebsitePortalClaims, websitePortalClaimErrorMessage } from '@/lib/customers/websitePortalClaims'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { formatAdminDate, formatAdminDateTime } from '@/lib/ui/format'
import { decideCustomerMatchReviewAction } from './actions'
import { PortalClaims } from './PortalClaims'

export const dynamic = 'force-dynamic'

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

const DONE_MESSAGES: Record<string, string> = {
  link_customer: 'Ansökan är kopplad till den valda kunden.',
  create_separate: 'En ny kund har skapats för ansökan.',
  reject: 'Ansökan har avvisats. Ingen kund eller avtal skapades.',
  portal_approve: 'Inloggningen är godkänd. Kunden kan nu använda Mina sidor med den.',
  portal_reject: 'Inloggningen är nekad. Ingenting ändrades på kunden.',
}

function single(value: string | string[] | undefined): string | null {
  return typeof value === 'string' ? value : null
}

function notice(params: Record<string, string | string[] | undefined>): { kind: 'done' | 'error'; message: string } | null {
  const done = single(params.klart)
  if (done && DONE_MESSAGES[done]) return { kind: 'done', message: DONE_MESSAGES[done] }
  const failed = single(params.fel)
  if (failed) {
    return {
      kind: 'error',
      message: isCustomerMatchReviewErrorCode(failed)
        ? customerMatchReviewErrorMessage(failed)
        : isWebsitePortalClaimErrorCode(failed) ? websitePortalClaimErrorMessage(failed) : 'Beslutet kunde inte sparas. Försök igen.',
    }
  }
  return null
}

function customerTypeLabel(value: string | null): string {
  if (value === 'business' || value === 'company') return 'Företag'
  if (value === 'association') return 'Förening'
  return 'Privatperson'
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="break-words text-sm text-slate-900">{value || '—'}</dd>
    </div>
  )
}

function ApplicationDetails({ application }: { application: MatchReviewApplication }) {
  return (
    <dl className="mt-2 grid gap-2 sm:grid-cols-2">
      <Detail label="Namn" value={application.name} />
      <Detail label="Kundtyp" value={customerTypeLabel(application.customerType)} />
      {application.maskedPersonalNumber || !application.orgNumber ? <Detail label="Personnummer" value={application.maskedPersonalNumber} /> : null}
      {application.orgNumber ? <Detail label="Organisationsnummer" value={application.orgNumber} /> : null}
      <Detail label="E-post" value={application.email} />
      <Detail label="Telefon" value={application.phone} />
      <Detail label="Adress" value={application.address} />
      <Detail label="Anläggnings-id" value={application.facilityId} />
      <Detail label="Erbjudande" value={application.offerReference} />
      <Detail label="Önskat startdatum" value={application.requestedStartDate ? formatAdminDate(application.requestedStartDate) : null} />
      <Detail label="Inflyttningsdatum" value={application.moveInDate ? formatAdminDate(application.moveInDate) : null} />
    </dl>
  )
}

function CandidateCard({ candidate }: { candidate: MatchReviewCandidate }) {
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-slate-50 p-3">
      <p className="break-words font-semibold text-slate-950">{candidate.name}</p>
      <dl className="mt-2 grid gap-2 sm:grid-cols-2">
        <Detail label="Kundnummer" value={candidate.customerNumber} />
        <Detail label={candidate.orgNumber ? 'Organisationsnummer' : 'Personnummer'} value={candidate.orgNumber ?? candidate.maskedPersonalNumber} />
        <Detail label="E-post" value={candidate.email} />
        <Detail label="Telefon" value={candidate.phone} />
      </dl>
      {candidate.sameIdentityAsApplication ? (
        <p className="mt-2 text-xs font-semibold text-amber-900">Samma person- eller organisationsnummer som i ansökan.</p>
      ) : null}
      {candidate.merged ? (
        <p className="mt-2 text-xs font-semibold text-red-800">Kunden har slagits ihop med en annan kund och kan inte väljas.</p>
      ) : null}
      <Link href={`/admin/customers/${candidate.id}`} className="mt-3 inline-flex rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
        Öppna kundkortet
      </Link>
    </div>
  )
}

function ReasonField({ id }: { id: string }) {
  return (
    <label htmlFor={id} className="mt-3 grid min-w-0 gap-1 text-xs font-semibold">
      Motivering
      <textarea id={id} name="reason" required maxLength={1000} rows={2} placeholder="Beskriv kort vad du har kontrollerat" className="min-w-0 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
    </label>
  )
}

/** The decision is saved but the application is not finished: submits the same decision again. */
function FinishForm({ reviewCase, companyId }: { reviewCase: OpenMatchReviewCase; companyId: string }) {
  const { unfinished } = reviewCase
  if (!unfinished) return null
  return (
    <form action={decideCustomerMatchReviewAction}>
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="caseId" value={reviewCase.id} />
      <input type="hidden" name="decision" value={unfinished.decision} />
      <input type="hidden" name="selectedCustomerId" value={unfinished.selectedCustomerId ?? ''} />
      <input type="hidden" name="identityVerified" value={unfinished.decision === 'link_customer' ? 'yes' : ''} />
      <input type="hidden" name="reason" value={unfinished.reason} />
      <button className="mt-3 rounded-xl bg-emerald-800 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-900">Slutför ansökan</button>
    </form>
  )
}

function DecisionForms({ reviewCase, companyId }: { reviewCase: OpenMatchReviewCase; companyId: string }) {
  const selectable = reviewCase.candidates.filter((candidate) => !candidate.merged)
  const hidden = (decision: string) => (
    <>
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="caseId" value={reviewCase.id} />
      <input type="hidden" name="decision" value={decision} />
    </>
  )
  return (
    <div className="mt-4 grid gap-3 lg:grid-cols-3">
      {reviewCase.rejectOnly ? (
        <p className="text-sm text-slate-700 lg:col-span-2">Ansökan är redan avslutad under Webbansökningar. Avvisa den här för att stänga kontrollen.</p>
      ) : (<>
      <details className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
        <summary className="cursor-pointer font-semibold">Koppla till befintlig kund</summary>
        {selectable.length ? (
          <form action={decideCustomerMatchReviewAction} className="mt-3">
            {hidden('link_customer')}
            <p className="text-xs leading-5">Ansökan, anläggningen och avtalet läggs på den kund du väljer. Kundens egna uppgifter ändras inte.</p>
            <fieldset className="mt-3 space-y-2">
              <legend className="text-xs font-semibold">Välj kund</legend>
              {selectable.map((candidate, index) => (
                <label key={candidate.id} className="flex items-center gap-2 text-xs">
                  <input type="radio" name="selectedCustomerId" value={candidate.id} required defaultChecked={index === 0 && selectable.length === 1} />
                  {candidate.name}{candidate.customerNumber ? ` (kundnummer ${candidate.customerNumber})` : ''}
                </label>
              ))}
            </fieldset>
            <label className="mt-3 flex items-start gap-2 text-xs">
              <input type="checkbox" name="identityVerified" value="yes" required className="mt-0.5" />
              Jag har kontrollerat att ansökan gäller den här kunden.
            </label>
            <ReasonField id={`reason-link-${reviewCase.id}`} />
            <button className="mt-3 rounded-xl bg-emerald-800 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-900">Koppla till befintlig kund</button>
          </form>
        ) : (
          <p className="mt-3 text-xs leading-5">Ingen av de föreslagna kunderna kan väljas.</p>
        )}
      </details>
      <details className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
        <summary className="cursor-pointer font-semibold">Skapa ny kund</summary>
        <form action={decideCustomerMatchReviewAction} className="mt-3">
          {hidden('create_separate')}
          <p className="text-xs leading-5">Används när ansökan gäller en annan person eller ett annat företag än de föreslagna kunderna. Har en befintlig kund fel person- eller organisationsnummer rättar du det på kundkortet först.</p>
          <ReasonField id={`reason-create-${reviewCase.id}`} />
          <button className="mt-3 rounded-xl bg-sky-800 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-900">Skapa ny kund</button>
        </form>
      </details>
      </>)}
      <details className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-950">
        <summary className="cursor-pointer font-semibold">Avvisa</summary>
        <form action={decideCustomerMatchReviewAction} className="mt-3">
          {hidden('reject')}
          <p className="text-xs leading-5">Ansökan avslutas utan att någon kund eller något avtal skapas.</p>
          <ReasonField id={`reason-reject-${reviewCase.id}`} />
          <button className="mt-3 rounded-xl bg-red-800 px-3 py-2 text-sm font-semibold text-white hover:bg-red-900">Avvisa ansökan</button>
        </form>
      </details>
    </div>
  )
}

export default async function CustomerMatchReviewsPage({ searchParams }: PageProps) {
  const admin = await requireAdminPageKeyAccess('customers.list')
  const scope = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  const params = searchParams ? await searchParams : {}
  const companyId = scope.companyId
  const [cases, portalClaims] = companyId
    ? await Promise.all([listOpenCustomerMatchReviewCases(companyId), listWaitingWebsitePortalClaims(companyId)])
    : [[], []]
  // Same company-bound check as the decision action.
  const canDecide = companyId ? await canPresentCompanyOperationalAction(CUSTOMER_MATCH_REVIEW_DECISION_ACCESS, companyId) : false
  const message = notice(params)

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Kontrollera kund"
        subtitle="Ansökningar där kunduppgifterna liknar en kund ni redan har."
        userEmail={admin.email}
        workspaceName={scope.companyName}
        workspaceMode={scope.isPlatformAdmin ? 'platform' : 'tenant'}
      />
      <main className="min-w-0 space-y-4 p-4 lg:p-6">
        {message ? (
          <div role={message.kind === 'error' ? 'alert' : 'status'} className={`rounded-2xl border p-4 text-sm font-semibold ${message.kind === 'error' ? 'border-red-200 bg-red-50 text-red-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
            {message.message}
          </div>
        ) : null}

        {companyId ? <PortalClaims claims={portalClaims} companyId={companyId} canDecide={canDecide} /> : null}

        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-950">Ansökningar att kontrollera</h2>
          <p className="mt-1 text-sm text-slate-700">
            Ingenting kopplas automatiskt. Jämför uppgifterna i ansökan med de föreslagna kunderna och välj om ansökan ska kopplas till en befintlig kund, få en ny kund eller avvisas.
          </p>
          <Link href="/admin/customers/duplicates" className="mt-2 inline-flex text-sm font-semibold text-emerald-800 underline">Se kunder som kan ha registrerats flera gånger</Link>
        </section>

        {!companyId ? (
          <section className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600">Välj ett bolag för att se ansökningar att kontrollera.</section>
        ) : cases.length === 0 ? (
          <section className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600">Det finns inga ansökningar att kontrollera just nu.</section>
        ) : (
          cases.map((reviewCase) => (
            <article key={reviewCase.id} id={`arende-${reviewCase.id}`} className="min-w-0 break-words rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="text-base font-semibold text-slate-950">Ansökan från {reviewCase.application?.name ?? 'okänd sökande'}</h3>
                <span className="text-xs text-slate-600">Inkom {formatAdminDateTime(reviewCase.application?.submittedAt ?? reviewCase.createdAt)}</span>
              </div>
              <div className="mt-3 grid gap-4 xl:grid-cols-2">
                <section aria-label="Uppgifter i ansökan">
                  <h4 className="text-sm font-semibold text-slate-800">Uppgifter i ansökan</h4>
                  {reviewCase.application ? <ApplicationDetails application={reviewCase.application} /> : <p className="mt-2 text-sm text-slate-600">Ansökan hittades inte.</p>}
                </section>
                <section aria-label="Befintliga kunder som liknar ansökan">
                  <h4 className="text-sm font-semibold text-slate-800">Befintliga kunder som liknar ansökan</h4>
                  <div className="mt-2 space-y-2">
                    {reviewCase.candidates.length
                      ? reviewCase.candidates.map((candidate) => <CandidateCard key={candidate.id} candidate={candidate} />)
                      : <p className="text-sm text-slate-600">De föreslagna kunderna hittades inte.</p>}
                  </div>
                </section>
              </div>
              {reviewCase.unfinished ? (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                  <p>Beslutet är sparat, men ansökan är inte slutförd.{canDecide ? '' : ' Någon med behörighet behöver slutföra den.'}</p>
                  {canDecide ? <FinishForm reviewCase={reviewCase} companyId={companyId} /> : null}
                </div>
              ) : !reviewCase.decidable ? (
                <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">Ansökan kan inte avgöras här. Kontrollera den under Webbansökningar.</p>
              ) : canDecide ? (
                <DecisionForms reviewCase={reviewCase} companyId={companyId} />
              ) : (
                <p className="mt-4 text-sm text-slate-600">Du kan se ansökan men inte fatta beslut om den.</p>
              )}
            </article>
          ))
        )}
      </main>
    </div>
  )
}
