import Link from 'next/link'
import { setCompanyMeteringMailAction } from '@/app/admin/platform/go-live/metering-mail-actions'
import PendingButton from '@/components/admin/PendingButton'
import type { CompanyBrpStatus } from '@/lib/ediel/production/companyBrpStatus'

const box = 'space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800'
const warning = 'rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900'

const BRP_TEXT: Record<Exclude<CompanyBrpStatus['status'], 'ready'>, string> = {
  missing: 'Balansansvarig saknas. Välj vem som är balansansvarig för bolaget.',
  ended: 'Valet av balansansvarig har gått ut. Ändra slutdatumet eller välj en ny.',
  not_verified: 'Den valda balansansvariga finns inte som aktiv balansansvarig i aktörsregistret. Kontrollera numret eller välj en annan.',
  not_started: 'Den valda balansansvariga gäller inte än. Byten som börjar tidigare stannar.',
  not_registered: 'Valet av balansansvarig är inte klart. Öppna valet och spara det igen.',
}

/** Det som måste vara valt innan bolagets första leverantörsbyte och första faktura. null: kunde inte läsas. */
export function CompanyStartSettings({ companyId, brp, meteringMail }: {
  companyId: string; brp: CompanyBrpStatus | null; meteringMail: boolean | null
}) {
  const choose = <Link href={`/admin/companies/${companyId}#brp`} className="font-semibold underline">{brp?.status === 'missing' ? 'Välj balansansvarig' : 'Öppna valet av balansansvarig'}</Link>
  return <>
    <section id="balansansvarig" className={box}>
      <h2 className="text-lg font-semibold text-slate-950">Balansansvarig</h2>
      <p>Bolagets val gäller direkt för hela Sverige. Inget avtal eller dokument behövs.</p>
      {!brp ? <p role="alert">Det gick inte att läsa valet av balansansvarig. Läs in sidan igen.</p> : <>
        {brp.brpEdielId ? <p>Vald: <strong>{brp.brpName ?? 'Namn saknas'} ({brp.brpEdielId})</strong>{brp.validFrom ? ` från ${brp.validFrom}` : ''}</p> : null}
        {brp.status === 'ready' ? <p className="font-semibold text-emerald-900">Balansansvarig är klar.</p>
          : <p role="alert" className={warning}>{BRP_TEXT[brp.status]} Kundens byte kan inte anmälas innan det är klart.</p>}
        <p>{choose}</p>
      </>}
    </section>
    <section id="matvardesmejl" className={box}>
      <h2 className="text-lg font-semibold text-slate-950">Mejl till nätägaren när mätvärden saknas</h2>
      <p>När mätvärden för en kund saknas kan systemet mejla nätägaren och be om dem. Mejl skickas bara när du har slagit på det för bolaget.</p>
      {meteringMail === null ? <p role="alert">Det gick inte att läsa om mejlen är på. Läs in sidan igen.</p> : <>
        {meteringMail ? <p className="font-semibold text-emerald-900">Mejlen är på.</p>
          : <p role="alert" className={warning}>Mejlen är av. Saknade mätvärden måste begäras för hand, och fakturan väntar till dess.</p>}
        <form action={setCompanyMeteringMailAction.bind(null, companyId)}>
          <input type="hidden" name="enabled" value={meteringMail ? 'off' : 'on'} />
          <PendingButton className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white" pendingLabel="Sparar">
            {meteringMail ? 'Stäng av mejl till nätägaren' : 'Slå på mejl till nätägaren'}
          </PendingButton>
        </form>
      </>}
    </section>
  </>
}
