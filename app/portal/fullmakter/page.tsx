import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { listPortalPowersOfAttorney, type PortalPowerOfAttorney } from '@/lib/customer-portal/portalPowersOfAttorney'
import { formatDate } from '@/lib/customer-portal/format'
import { revokePortalPowerOfAttorneyAction } from './actions'

export const dynamic = 'force-dynamic'

// Samlad åtgärdsplan 2026-12-19, row 13v: Mina fullmakter. The status is the
// same rule staff see (poaValidityStatus); revoking goes through the shared
// revocation command as the customer's own act.

const NOTICES: Record<string, { tone: 'ok' | 'error'; text: string }> = {
  klar: { tone: 'ok', text: 'Fullmakten är återkallad. Vi använder den inte längre.' },
  redan: { tone: 'ok', text: 'Fullmakten var redan återkallad.' },
  bekrafta: { tone: 'error', text: 'Bekräfta att du vill återkalla fullmakten.' },
  avslutad: { tone: 'error', text: 'Fullmakten har redan upphört (utgången, ersatt eller avslagen) och kan inte återkallas.' },
  saknas: { tone: 'error', text: 'Fullmakten hittades inte bland dina fullmakter, eller så får ditt konto inte återkalla den.' },
  skal: { tone: 'error', text: 'Skälet får vara högst 1000 tecken.' },
  fel: { tone: 'error', text: 'Fullmakten kunde inte återkallas. Läs om sidan och försök igen.' },
}

function tone(state: PortalPowerOfAttorney['state']) {
  if (state === 'valid') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (state === 'upcoming' || state === 'not_yet_valid' || state === 'awaiting_signature') return 'border-sky-200 bg-sky-50 text-sky-800'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

export default async function PortalPowersOfAttorneyPage({
  searchParams,
}: {
  searchParams?: Promise<{ aterkallelse?: string | string[] }>
} = {}) {
  const context = await getCustomerPortalContext()
  const { aterkallelse } = await searchParams ?? {}
  const notice = typeof aterkallelse === 'string' ? NOTICES[aterkallelse] ?? null : null
  let items: PortalPowerOfAttorney[] = []
  let unavailable = false
  try {
    items = await listPortalPowersOfAttorney(context)
  } catch {
    unavailable = true
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Mina fullmakter</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Här ser du de fullmakter du har gett oss, vad de omfattar och om de gäller. Du kan när som helst
          återkalla en fullmakt. Efter återkallelsen använder vi den inte längre, men det som redan gjorts med
          stöd av den står kvar.
        </p>
      </section>

      {notice ? (
        <p role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`rounded-2xl border p-4 text-sm ${notice.tone === 'error' ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
          {notice.text}
        </p>
      ) : null}
      {unavailable ? <p role="alert" className="text-sm text-slate-700">Fullmakterna kan inte visas just nu. Försök igen.</p> : null}

      <section className="space-y-4">
        {items.map((item) => (
          <article key={item.id} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-950">Fullmakt {item.reference ?? ''}</h2>
                {item.siteLabel ? <p className="mt-1 text-sm text-slate-600">{item.siteLabel}</p> : null}
                <p className="mt-1 text-sm text-slate-600">
                  Giltighet: {item.periodLabel}
                  {item.revokedAt ? ` · Återkallad ${formatDate(item.revokedAt)}` : ''}
                </p>
              </div>
              <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${tone(item.state)}`}>{item.stateLabel}</span>
            </div>
            {item.purposes.length ? (
              <div className="mt-4 text-sm text-slate-700">
                <p className="font-semibold">Fullmakten omfattar:</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {item.purposes.map((purpose) => <li key={purpose}>{purpose}</li>)}
                </ul>
              </div>
            ) : null}
            {item.canRevoke ? (
              <form action={revokePortalPowerOfAttorneyAction} className="mt-5 space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <input type="hidden" name="power_of_attorney_id" value={item.id} />
                <label className="block text-sm text-slate-700">
                  Skäl (frivilligt)
                  <textarea name="reason" maxLength={1000} rows={2}
                    className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-2 text-sm" />
                </label>
                <label className="flex items-start gap-2 text-sm text-slate-800">
                  <input type="checkbox" name="confirm" value="ja" required className="mt-1" />
                  <span>Jag vill återkalla den här fullmakten.</span>
                </label>
                <button type="submit"
                  className="rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-black">
                  Återkalla fullmakten
                </button>
              </form>
            ) : null}
          </article>
        ))}
        {!unavailable && items.length === 0 ? (
          <p className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-600">Du har inga fullmakter hos oss.</p>
        ) : null}
      </section>
    </div>
  )
}
