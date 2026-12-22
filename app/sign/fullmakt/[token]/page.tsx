import type { Metadata } from 'next'
import { showsCustomersOwnData } from '@/lib/customers/protectedCustomerMask'
import {
  completePoaSigningLinkFollowUp, openPoaSigningLink, readPoaSigningLinkFollowUp,
  type PoaSigningLinkFollowUp, type PoaSigningLinkRead, type PoaSigningLinkView,
} from '@/lib/customers/poaSigningLink'
import { acceptFullmaktAction } from './actions'
import AcceptFullmaktButton from './AcceptFullmaktButton'
import {
  FULLMAKT_METHOD_NOTICE,
  fullmaktRefusalText,
  fullmaktSignerStatement,
  fullmaktSubmitErrorText,
  fullmaktTermRows,
} from './fullmaktTerms'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export const metadata: Metadata = {
  title: 'Godkänn fullmakt',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

function dateTime(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(date)
}

async function followUpOnView(view: PoaSigningLinkView): Promise<PoaSigningLinkFollowUp | null> {
  const state = await readPoaSigningLinkFollowUp(view).catch(() => null)
  if (state && state.archive === 'archived' && state.confirmation === 'queued') return state
  return completePoaSigningLinkFollowUp(view).catch(() => null)
}

function Notice({ title, body, retryHref }: { title: string; body: string; retryHref?: string }) {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-950">
      <div className="mx-auto max-w-2xl rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mt-3 text-sm leading-6 text-slate-700">{body}</p>
        {retryHref ? <a className="mt-5 inline-block font-semibold text-slate-900 underline" href={retryHref}>Försök igen med samma länk</a> : null}
      </div>
    </main>
  )
}

export default async function FullmaktSigningPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams?: Promise<{ error?: string; accepted?: string }>
}) {
  // The holder of the personal link reads the authorisation about themselves.
  showsCustomersOwnData()
  const { token } = await params
  const { error } = (searchParams ? await searchParams : {}) as { error?: string }
  const selfHref = `/sign/fullmakt/${encodeURIComponent(token)}`

  let read: PoaSigningLinkRead
  try {
    read = await openPoaSigningLink(token)
  } catch {
    return <Notice title="Fullmakten kunde inte hämtas just nu" body="Försök igen med samma länk. Kontakta din elhandlare om problemet kvarstår." retryHref={selfHref} />
  }
  if (!read.ok) {
    const text = fullmaktRefusalText(read.code)
    return <Notice title={text.title} body={text.body} />
  }

  const { view } = read
  const terms = view.terms
  const accepted = view.status === 'accepted'
  // An accepted link runs its archive and confirmation again only while one of
  // them is still pending; a completed follow-up is only read (both are idempotent).
  const followUp = accepted ? await followUpOnView(view) : null
  const submitError = accepted ? null : fullmaktSubmitErrorText(error)
  const holderName = terms.holder?.name ?? 'elhandlaren'

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950 sm:py-12">
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="text-sm font-medium text-slate-600">{holderName}</div>
          <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">{accepted ? 'Fullmakten är godkänd' : 'Granska och godkänn fullmakten'}</h1>
          <p className="mt-3 text-sm leading-6 text-slate-700">
            {accepted
              ? `Godkännandet registrerades ${dateTime(view.acceptedAt)}.`
              : `Ditt avtal är redan signerat. För att ${holderName} ska kunna genomföra leverantörsbytet behövs också din fullmakt.`}
          </p>
        </header>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold">Fullmakt</h2>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
            {fullmaktTermRows(terms).map((row) => (
              <div key={row.label} className={row.items ? 'sm:col-span-2' : undefined}>
                <dt className="text-slate-500">{row.label}</dt>
                {row.items ? (
                  <dd className="mt-1 font-medium">
                    <ul className="list-disc space-y-1 pl-5">{row.items.map((item) => <li key={item}>{item}</li>)}</ul>
                  </dd>
                ) : <dd className="mt-1 font-medium">{row.value}</dd>}
              </div>
            ))}
          </dl>
          <p className="mt-4 text-sm leading-6 text-slate-800">{fullmaktSignerStatement(terms)}</p>
          {terms.legal_text?.body ? (
            <details className="mt-4 rounded-2xl border border-slate-200 p-4" open={!accepted}>
              <summary className="cursor-pointer font-medium">{terms.legal_text.title ?? 'Fullmaktstext'}</summary>
              <div className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">{terms.legal_text.body}</div>
            </details>
          ) : null}
          <p className="mt-4 text-xs leading-5 text-slate-500">Kontrollkod för villkoren: <span className="break-all">{view.termsSha256}</span></p>
        </section>

        {accepted ? (
          <section className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6">
            <h2 className="text-lg font-semibold text-emerald-950">Tack, fullmakten är registrerad</h2>
            <p className="mt-2 text-sm leading-6 text-emerald-900">
              {followUp?.confirmation === 'queued'
                ? 'En bekräftelse med fullmakten som PDF är på väg till din e-post.'
                : 'Bekräftelsen med fullmakten som PDF skickas så snart den är klar. Godkännandet är giltigt.'}
            </p>
            <p className="mt-2 text-sm leading-6 text-emerald-900">Du kan när som helst återkalla fullmakten genom att kontakta din elhandlare.</p>
          </section>
        ) : (
          <section className="rounded-3xl border border-slate-900 bg-slate-950 p-6 text-white shadow-sm">
            <p className="text-sm leading-6 text-slate-200">{FULLMAKT_METHOD_NOTICE}</p>
            <p className="mt-2 text-xs text-slate-400">Länken gäller till {dateTime(view.expiresAt)} och kan bara användas en gång.</p>
            {submitError ? <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm text-red-900">{submitError}</p> : null}
            <form action={acceptFullmaktAction} className="mt-5">
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="terms_sha256" value={view.termsSha256} />
              <label className="mb-5 flex items-start gap-3 text-sm leading-6">
                <input type="checkbox" name="consent" value="yes" required className="mt-1 size-4 shrink-0" />
                <span>Jag har läst fullmakten ovan och ger {holderName} fullmakt enligt den.</span>
              </label>
              <AcceptFullmaktButton />
            </form>
          </section>
        )}
      </div>
    </main>
  )
}
