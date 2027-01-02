import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import type { LegacyAutoHold, PreviousElectricityHold } from '@/lib/actor-registry/legacyAutoHolds'

const status = {
  active: 'Aktiv', blocked: 'Spärrad', inactive: 'Inaktiv', needs_review: 'Behöver granskas',
}

function field(value: string | null) {
  return value === null ? 'Saknas' : value || 'Tomt'
}

function change(before: string, after: string) {
  return before === after ? before + ' (oförändrat)' : before + ' → ' + after
}

export function LegacyAutoHolds({ rows }: { rows: readonly LegacyAutoHold[] }) {
  const active = rows.filter(row => row.before.status === 'active')
  const automatic = active.filter(row => row.before.autoSend).length
  const other = rows.length - active.length
  return <section className="space-y-2 rounded-lg border border-slate-200 p-3">
    <h3 className="font-semibold">Äldre nätägarvägar i produktion</h3>
    {!rows.length ? <p>Simuleringen hittade inga äldre vägar som behöver spärras på grund av saknad marknad.</p> : <>
      <p>Marknaden saknas på dessa vägar. Förslaget gäller även nätägare som saknas i den nya filen.</p>
      <p className="font-medium">Från aktiv till behöver granskas · {active.length} vägar</p>
      <p>Automatisk sändning skulle stängas av på {automatic} av dessa. Den är redan av på {active.length - automatic}.</p>
      {other > 0 && <p>Ytterligare {other} vägar skulle behålla sin status men få automatisk sändning avstängd.</p>}
      <p>Det här är en simulering. Inget har ändrats eller skickats. En ny väg måste prövas separat.</p>
      <div role="region" aria-label="Föreslagna ändringar per väg" tabIndex={0} className="max-h-96 overflow-auto">
        <table className="w-full min-w-[60rem] text-left text-sm">
          <caption className="py-2 text-left">Alla berörda vägar ({rows.length}) · Nuvarande värde → Förslag</caption>
          <thead className="sticky top-0 bg-slate-100">
            <tr>{['Ediel-id', 'Meddelande', 'Adress', 'Underadress', 'Referens', 'Status', 'Automatisk sändning', 'Verifierad']
              .map(label => <th key={label} scope="col" className="p-2">{label}</th>)}</tr>
          </thead>
          <tbody>{rows.map((row, index) => <tr key={index} className="border-t align-top [&>*]:p-2">
            <th scope="row">{row.edielId}</th>
            <td>{edielMessageTypeLabel(row.family)}</td>
            {[row.address, row.subaddress, row.reference].map((value, i) =>
              <td key={i} className="whitespace-pre-wrap [overflow-wrap:anywhere]"><bdi>{field(value)}</bdi></td>)}
            <td>{change(status[row.before.status], status[row.after.status])}</td>
            <td>{change(row.before.autoSend ? 'På' : 'Av', 'Av')}</td>
            <td>{change(row.before.verified ? 'Ja' : 'Nej', row.after.verified ? 'Ja' : 'Nej')}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </section>
}

const reasonLabels = {
  missing_owner: 'Nätägaren saknas i den nya filen.',
  held_owner: 'Nätägaren behöver granskas.',
  held_family: 'Meddelandetypen saknar en godtagbar väg.',
  changed_wire: 'Adressen eller de tekniska uppgifterna ändras.',
}
const outcomeLabels = {
  no_replacement: 'Ingen ersättande väg',
  same_id_new_wire: 'Nya uppgifter på samma väg-id',
  separate_route: 'Separat ersättande väg',
}

function RouteState({ state }: { state: PreviousElectricityHold['before'] }) {
  return <ul>
    <li>{status[state.status]}</li>
    <li>{state.verified ? 'Verifierad' : 'Ej verifierad'}</li>
    <li>Automatisk sändning {state.autoSend ? 'på' : 'av'}</li>
  </ul>
}

function RouteAddress({ route }: { route: Pick<PreviousElectricityHold, 'address' | 'subaddress' | 'reference'> }) {
  return <dl className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
    <dt className="font-medium">Adress</dt><dd><bdi>{route.address}</bdi></dd>
    <dt className="font-medium">Underadress</dt><dd><bdi>{field(route.subaddress)}</bdi></dd>
    <dt className="font-medium">Referens</dt><dd><bdi>{field(route.reference)}</bdi></dd>
  </dl>
}

export function PreviousElectricityHolds({ rows, hasPrevious }: {
  rows: readonly PreviousElectricityHold[]; hasPrevious: boolean
}) {
  const automatic = rows.filter(row => row.before.autoSend).length
  return <section className="space-y-2 rounded-lg border border-slate-200 p-3">
    <h3 className="font-semibold">Elvägar från föregående fil</h3>
    {!rows.length ? <p>{hasPrevious
      ? 'Ingen elväg från föregående fil behöver spärras i simuleringen.'
      : 'Det finns ingen tidigare publicerad elfil att jämföra med.'}</p> : <>
      <p>Berörda elvägar · {rows.length}. Automatisk sändning skulle stängas av på {automatic}.</p>
      <p>Det här är en simulering. Den gamla sändrätten följer aldrig med till en ersättare, även om väg-id är samma.</p>
      {rows.map((row, i) => <details key={i} className="rounded-lg border border-slate-200 p-3">
        <summary className="cursor-pointer font-medium">
          Ediel-id {row.edielId} · {edielMessageTypeLabel(row.family)} · {outcomeLabels[row.disposition]}
        </summary>
        <p className="my-2">{reasonLabels[row.reason]}</p>
        <div className="grid gap-2 text-sm sm:grid-cols-3">
          <div className="min-w-0 rounded-lg bg-slate-50 p-3">
            <h4 className="font-medium">Före</h4>
            <RouteState state={row.before}/><RouteAddress route={row}/>
          </div>
          <div className="min-w-0 rounded-lg bg-amber-50 p-3">
            <h4 className="font-medium">Spärr under bytet</h4>
            <RouteState state={row.held}/>
            {row.disposition !== 'same_id_new_wire' && <p>Den gamla vägen förblir spärrad.</p>}
          </div>
          <div className="min-w-0 rounded-lg bg-slate-50 p-3">
            <h4 className="font-medium">Efter simulering</h4>
            {row.after ? <><RouteState state={row.after}/><RouteAddress route={row.after}/></> : <p>Ingen ersättande väg</p>}
          </div>
        </div>
      </details>)}
    </>}
  </section>
}
