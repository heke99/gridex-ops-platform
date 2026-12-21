import Link from 'next/link'
import type { WaitingPortalClaim } from '@/lib/customers/websitePortalClaims'
import { formatAdminDateTime } from '@/lib/ui/format'
import { decideWebsitePortalClaimAction } from './actions'

function Comparison({ label, same }: { label: string; same: boolean }) {
  return (
    <li className={same ? 'text-slate-700' : 'font-semibold text-amber-900'}>{label}: {same ? 'samma som på kundkortet' : 'stämmer inte med kundkortet'}</li>
  )
}

function DecisionForm({ claim, companyId, decision }: { claim: WaitingPortalClaim; companyId: string; decision: 'approve' | 'reject' }) {
  const approve = decision === 'approve'
  const id = `portal-${decision}-${claim.id}`
  return (
    <details className={`rounded-xl border p-3 text-sm ${approve ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-red-200 bg-red-50 text-red-950'}`}>
      <summary className="cursor-pointer font-semibold">{approve ? 'Godkänn inloggningen' : 'Neka inloggningen'}</summary>
      <form action={decideWebsitePortalClaimAction} className="mt-3">
        <input type="hidden" name="companyId" value={companyId} />
        <input type="hidden" name="claimId" value={claim.id} />
        <input type="hidden" name="decision" value={decision} />
        {approve && claim.waitingLogin ? <input type="hidden" name="loginUserId" value={claim.waitingLogin.userId} /> : null}
        <p className="text-xs leading-5">
          {approve
            ? 'Den som ansökte får se kundens avtal, fakturor och förbrukning på Mina sidor. Kontrollera med kunden på ett telefonnummer eller en e-postadress som redan finns på kundkortet.'
            : 'Den som ansökte får inte se kundens uppgifter på Mina sidor. Ansökan och avtalet ändras inte.'}
        </p>
        {approve ? (
          <label className="mt-3 flex items-start gap-2 text-xs">
            <input type="checkbox" name="identityChecked" value="yes" required className="mt-0.5" />
            Jag har kontrollerat att inloggningen tillhör kunden.
          </label>
        ) : null}
        <label htmlFor={id} className="mt-3 grid min-w-0 gap-1 text-xs font-semibold">
          Motivering
          <textarea id={id} name="reason" required maxLength={1000} rows={2} placeholder="Beskriv kort vad du har kontrollerat" className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
        </label>
        <button className={`mt-3 rounded-xl px-3 py-2 text-sm font-semibold text-white ${approve ? 'bg-emerald-800 hover:bg-emerald-900' : 'bg-red-800 hover:bg-red-900'}`}>
          {approve ? 'Godkänn inloggningen' : 'Neka inloggningen'}
        </button>
      </form>
    </details>
  )
}

export function PortalClaims({ claims, companyId, canDecide }: { claims: WaitingPortalClaim[]; companyId: string; canDecide: boolean }) {
  if (!claims.length) return null
  return (
    <section aria-labelledby="inloggningar" className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 id="inloggningar" className="text-lg font-semibold text-slate-950">Inloggningar att godkänna</h2>
      <p className="text-sm text-slate-700">
        Någon har ansökt på webbplatsen med uppgifter som hör till en kund ni redan har. Ansökan är mottagen, men den som ansökte får inte se kundens uppgifter på Mina sidor förrän ni har godkänt inloggningen. Ett rätt personnummer räcker inte som bevis.
      </p>
      {claims.map((claim) => (
        <article key={claim.id} id={`inloggning-${claim.id}`} className="min-w-0 break-words rounded-2xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-950">{claim.applicant.name ?? 'Okänd sökande'} vill logga in som {claim.customer.name}</h3>
            <span className="text-xs text-slate-600">Inkom {formatAdminDateTime(claim.createdAt)}</span>
          </div>
          <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
            <div className="min-w-0"><dt className="text-xs text-slate-500">E-post i ansökan</dt><dd>{claim.applicant.email ?? '—'}</dd></div>
            <div className="min-w-0"><dt className="text-xs text-slate-500">E-post på kundkortet</dt><dd>{claim.customer.email ?? '—'}</dd></div>
            <div className="min-w-0"><dt className="text-xs text-slate-500">Kundnummer</dt><dd>{claim.customer.customerNumber ?? '—'}</dd></div>
            <div className="min-w-0"><dt className="text-xs text-slate-500">Personnummer i ansökan, sista fyra</dt><dd>{claim.applicant.personalNumberLast4 ?? '—'}</dd></div>
          </dl>
          <ul className="mt-2 space-y-1 text-xs">
            <Comparison label="Namn" same={claim.sameName} />
            <Comparison label="E-post" same={claim.sameEmail} />
            <Comparison label="Person- eller organisationsnummer" same={claim.sameIdentityNumber} />
            {claim.siteExisted ? null : <li className="text-slate-700">Anläggningen kom från en ansökan och är inget bevis på vem den sökande är.</li>}
          </ul>
          {claim.waitingLogin ? (
            <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="font-semibold">En inloggning väntar på webbkontot</p>
              <p className="mt-1">
                Ingen var inloggad när ansökan skickades, men någon har loggat in med samma webbkonto efteråt ({formatAdminDateTime(claim.waitingLogin.since)}). E-post för inloggningen: {claim.waitingLogin.email ?? 'inte angiven'}. Inloggningens id slutar på {claim.waitingLogin.userId.slice(-8)}. Om du godkänner får just den inloggningen tillgång.
              </p>
            </div>
          ) : null}
          {claim.hasLogin || claim.waitingLogin ? null : <p className="mt-2 text-xs text-slate-700">Ingen var inloggad när ansökan skickades. Om du godkänner kopplas webbplatsens konto, och kunden får tillgång när kontot loggar in.</p>}
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold text-slate-700">
            <Link href={`/admin/customers/${claim.customer.id}`} className="rounded-xl border border-slate-300 bg-white px-3 py-2 hover:bg-slate-100">Öppna kundkortet</Link>
            {claim.applicationId ? <Link href={`/admin/website-applications/${claim.applicationId}`} className="rounded-xl border border-slate-300 bg-white px-3 py-2 hover:bg-slate-100">Öppna ansökan{claim.applicationNumber ? ` ${claim.applicationNumber}` : ''}</Link> : null}
          </div>
          {canDecide ? (
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              <DecisionForm claim={claim} companyId={companyId} decision="approve" />
              <DecisionForm claim={claim} companyId={companyId} decision="reject" />
            </div>
          ) : <p className="mt-4 text-sm text-slate-600">Du kan se inloggningen men inte fatta beslut om den.</p>}
        </article>
      ))}
    </section>
  )
}
