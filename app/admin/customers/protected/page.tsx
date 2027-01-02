import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { PROTECTED_IDENTITY_PERMISSION, PROTECTION_CLASSES, readProtectedIdentityCases, type ProtectedIdentityCase } from '@/lib/customers/protectedIdentity'
import { formatAdminDateTime } from '@/lib/ui/format'
import { bindProtectedIdentityAction, registerProtectedIdentityAction, revokeProtectedIdentityAction } from './actions'
import { CLASS_LABELS, HISTORY_LABELS, PROTECTED_RESULTS, protectedErrorMessage } from './feedback'
import RevealGridCustomerId from './RevealGridCustomerId'

export const dynamic = 'force-dynamic'

const TITLE = 'Skyddade kunder'
const field = 'mt-1 block w-full rounded border border-slate-400 p-2'
const one = (value: string | string[] | undefined) => typeof value === 'string' ? value : undefined

function nextStep(item: ProtectedIdentityCase): string {
  if (item.protectionClass !== 'population_registration') return 'Inget. Kundens ordinarie id används i marknadens meddelanden enligt de vanliga rutinerna.'
  if (!item.points.length) return 'Kunden saknar anläggning. Lägg till anläggningen och koppla sedan nätföretagets kund-id.'
  const missing = item.points.filter(point => !point.binding).length
  if (missing) return `Nätföretagets kund-id saknas för ${missing} av ${item.points.length} anläggningar. Hämta det direkt från kunden.`
  return 'Kund-id är kopplat för alla anläggningar. Anmälan om leverantörsbyte är ändå spärrad. Reglerna säger inte vilket namn som ska anges.'
}

function Evidence() {
  return (
    <>
      <label>Underlagets referens<input name="evidence_reference" required maxLength={200} autoComplete="off" className={field} /></label>
      <label>Underlagets datum<input name="evidence_date" type="date" required className={field} /></label>
    </>
  )
}

export default async function ProtectedCustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requireAdminPageAccess({ allOf: [PROTECTED_IDENTITY_PERMISSION] })
  const params = await searchParams
  if (!access.companyId) {
    return <main className="p-6"><h1 className="text-xl font-semibold">{TITLE}</h1><p>Välj ett bolag.</p></main>
  }
  let incomplete = false
  const cases = await readProtectedIdentityCases({ companyId: access.companyId, actorUserId: access.userId }, () => { incomplete = true }).catch(() => null)
  const error = protectedErrorMessage(one(params.error))
  const ok = PROTECTED_RESULTS[one(params.ok) ?? '']

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader title={TITLE} subtitle="Registrering, nätföretagets kund-id och uppföljning. Varje läsning loggas." />
      {error ? <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p> : null}
      {ok ? <p role="status" className="rounded bg-emerald-50 p-3 text-emerald-800">{ok}</p> : null}
      <p className="text-sm">
        Välj skyddstyp. Vid skyddad folkbokföring används nätföretagets kund-id i stället för de personuppgifter kunden en
        gång lämnade (Elmarknadshandboken 26B, avsnitt 1.2.1). Vid sekretessmarkering och fingerade uppgifter används kundens
        ordinarie id enligt de vanliga rutinerna. För alla tre typerna visas uppgifterna bara för den som har behörigheten.
        Skyddet gäller alla kundkort som har slagits ihop. Skriv inga personuppgifter i referenser eller orsaker.
      </p>

      <section aria-labelledby="registrera">
        <h2 id="registrera" className="mb-2 text-lg font-semibold">Registrera skydd</h2>
        <form action={registerProtectedIdentityAction} className="grid gap-3 text-sm sm:grid-cols-3">
          <label>Kundnummer<input name="customer_ref" required maxLength={100} autoComplete="off" className={field} /></label>
          <label>Skyddstyp<select name="protection_class" required defaultValue="" className={field}>
            <option value="" disabled>Välj skyddstyp</option>
            {PROTECTION_CLASSES.map(value => <option key={value} value={value}>{CLASS_LABELS[value]}</option>)}
          </select></label>
          <Evidence />
          <button className="justify-self-start rounded border border-emerald-700 px-3 py-2">Registrera</button>
        </form>
      </section>

      <section aria-labelledby="arenden" className="space-y-3">
        <h2 id="arenden" className="text-lg font-semibold">Ärenden</h2>
        {incomplete && <p role="alert">{adminProblem('GX-CUSTOMERS-PROTECTED-02', 'Listan är ofullständig. Utgå inte från att ett saknat ärende saknar skydd.', 'repair')}</p>}
        {cases === null ? <p role="alert">{adminProblem('GX-CUSTOMERS-PROTECTED-01', 'Ärendena kunde inte läsas.')}</p> : null}
        {cases?.length === 0 ? <p className="text-sm">Inga kunder är registrerade.</p> : null}
        {cases?.map(item => (
          <article key={item.id} className="space-y-3 rounded border border-slate-300 p-4 text-sm">
            <h3 className="font-medium">
              <Link className="underline" href={`/admin/customers/${item.customerId}`}>Kund {item.customerNumber ?? 'utan kundnummer'}</Link>
              {item.revokedAt ? ' · avslutat' : ''}
            </h3>
            <p>{CLASS_LABELS[item.protectionClass]}</p>
            <p>Registrerat {formatAdminDateTime(item.registeredAt, '')} · underlag {item.evidenceReference ?? 'saknas'}{item.evidenceDate ? ` (${item.evidenceDate})` : ''}</p>
            {item.revokedAt ? <p>Avslutat {formatAdminDateTime(item.revokedAt, '')}: {item.revokeReason ?? 'orsak saknas'}</p>
              : <p><strong>Nästa steg:</strong> {nextStep(item)}</p>}
            {item.points.map(point => (
              <div key={point.meteringPointId} className="space-y-2 border-t pt-2">
                <p>Anläggning {point.objectId ?? 'utan ID'} · {point.gridOwner ? `${point.gridOwner}, Ediel-ID ${point.gridEdielId ?? 'saknas'}` : 'nätföretag saknas'}</p>
                {point.binding ? <>
                  <p>Kund-id kopplat {formatAdminDateTime(point.binding.registeredAt, '')} · underlag {point.binding.evidenceReference} ({point.binding.evidenceDate})</p>
                  <RevealGridCustomerId rowId={point.binding.id} />
                  <form action={revokeProtectedIdentityAction} className="flex flex-wrap items-end gap-3">
                    <input type="hidden" name="row_id" value={point.binding.id} />
                    <label className="grow">Orsak<input name="reason" required maxLength={200} autoComplete="off" className={field} /></label>
                    <button className="rounded border px-3 py-2">Avsluta kopplingen</button>
                  </form>
                </> : point.gridOwnerId ? (
                  <form action={bindProtectedIdentityAction} className="grid gap-3 sm:grid-cols-3">
                    <input type="hidden" name="customer_id" value={item.customerId} />
                    <input type="hidden" name="metering_point_id" value={point.meteringPointId} />
                    <label>Nätföretagets kund-id<input name="grid_customer_id" required maxLength={35} autoComplete="off" spellCheck={false} className={field} /></label>
                    <Evidence />
                    <button className="justify-self-start rounded border border-emerald-700 px-3 py-2">Koppla kund-id</button>
                  </form>
                ) : null}
              </div>
            ))}
            {!item.revokedAt ? (
              <form action={revokeProtectedIdentityAction} className="flex flex-wrap items-end gap-3 border-t pt-2">
                <input type="hidden" name="row_id" value={item.id} />
                <label className="grow">Orsak till att skyddet upphör<input name="reason" required maxLength={200} autoComplete="off" className={field} /></label>
                <button className="rounded border border-red-700 px-3 py-2">Avsluta skyddet</button>
              </form>
            ) : null}
            <details>
              <summary>Historik ({item.history.length})</summary>
              <ul>{item.history.map((event, index) => (
                <li key={index}>{formatAdminDateTime(event.at, '')} · {HISTORY_LABELS[event.action] ?? 'Händelse'}{event.by === access.userId ? ' · du' : ''}</li>
              ))}</ul>
            </details>
          </article>
        ))}
      </section>
    </main>
  )
}
