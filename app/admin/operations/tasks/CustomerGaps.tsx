import Link from 'next/link'
import type { AnswerView } from '@/lib/ediel/answers/gridOwnerAnswer'
import { formatAdminDateTime } from '@/lib/ui/format'
import { isUuid } from '@/lib/validation/uuid'

const link = 'font-semibold underline underline-offset-2'

export function CustomerGaps({ view, showLinks }: { view: AnswerView; showLinks: boolean }) {
  const gaps = view.customerGaps
  if (view.code !== 'Z04' || !gaps || (!gaps.missing && !gaps.pending)) return null
  return <aside className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
    <h3 className="font-semibold">Kunduppgifter att kontrollera</h3>
    <p>Vid en okänd anläggning kan systemet inte svara nej automatiskt så länge de här uppgifterna är ofullständiga.</p>
    {gaps.missing ? <>
      <p>En eller flera kunder saknar personnummer eller organisationsnummer. Fyll i numret på kundkortet så att det finns kvar vid nästa kontroll.</p>
      {showLinks && gaps.customerIds.length > 0 ? <ul>
        {gaps.customerIds.filter(isUuid).map((id, i) => <li key={id}>
          <Link className={link} prefetch={false} href={`/admin/customers/${id}`}>Öppna kund {i + 1} som saknar id-nummer</Link>
        </li>)}
      </ul> : <p>Be en kollega med rätt behörighet att kontrollera kunduppgifterna.</p>}
      {showLinks && gaps.customerIds.length >= 50 ? <p>Högst 50 kunder visas åt gången.</p> : null}
    </> : null}
    {gaps.pending ? <>
      <p>Inlästa uppgifter väntar på att kopplas till rätt kund. Kontrollera kundnumret innan du kopplar uppgifterna.</p>
      {showLinks ? <ul>{gaps.imports.map(row => <li key={row.id}>
        Inläsning {formatAdminDateTime(row.at)} · {row.id.slice(0, 8)} – {row.candidate && isUuid(row.candidate)
          ? <Link className={link} prefetch={false} href={`/admin/customers/${row.candidate}`}>Kontrollera kunden med samma kundnummer</Link>
          : 'Det finns inget entydigt kundkort att visa.'}
      </li>)}</ul> : null}
      {showLinks && gaps.imports.length >= 50 ? <p>De 50 äldsta inläsningarna visas.</p> : null}
    </> : null}
    <p>Granska sedan ärendet och svara nätägaren här.</p>
  </aside>
}
