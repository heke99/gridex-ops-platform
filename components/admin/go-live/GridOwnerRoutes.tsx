import type { GridOwnerRouteStatus } from '@/lib/ediel/gridOwnerRouteStatus'
import { ApprovedGridOwners, MailGridOwners, usesMail } from './GridOwnerChannelList'

const text = (open: boolean) => open ? 'öppen' : 'stängd'

/** Vilka nätägare bolaget kan skicka till. Listan läser bara. owners är null när den inte kunde läsas. */
export function GridOwnerRoutes({ owners, live }: { owners: GridOwnerRouteStatus[] | null; live: boolean }) {
  const channels = owners?.flatMap(owner => owner.channel ?? []) ?? []
  const electronic = owners?.filter(owner => !owner.channel || !usesMail(owner.channel)) ?? []
  const ready = electronic.filter(owner => owner.agreements && owner.metering)
  const rest = electronic.filter(owner => !owner.agreements || !owner.metering)
  const list = (items: GridOwnerRouteStatus[]) => <ul className="mt-2 space-y-1">{items.map(owner => <li key={owner.edielId} className="break-words">
    {owner.name ?? 'Namn saknas'} · Ediel-id {owner.edielId}{owner.channel ? ' · Kanal: Elektroniskt' : ''} · Avtal och leverantörsbyten: {text(owner.agreements)} · Mätvärden: {text(owner.metering)}
  </li>)}</ul>
  return <section id="natagare" className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
    <h2 className="text-lg font-semibold text-slate-950">Vägar till nätägarna</h2>
    {!owners ? <p role="alert">Vägarna kunde inte läsas. Läs in sidan igen.</p> : <>
      <p>{live
        ? 'Godkända vägar öppnas automatiskt. Systemet kontrollerar dem var tionde minut. Kundens nätägare måste vara öppen innan kunden signerar.'
        : 'Vägarna öppnas automatiskt när bolaget är godkänt för produktion. Det kan ta en stund.'}</p>
      {owners.length === 0 ? <p>Bolaget har inga vägar till nätägare ännu.</p> : null}
      <ApprovedGridOwners count={channels.length}/>
      {ready.length > 0 ? <details><summary className="cursor-pointer font-semibold">Visa öppna nätägare ({ready.length})</summary>{list(ready)}</details> : null}
      {rest.length > 0 ? <details><summary className="cursor-pointer font-semibold">Visa nätägare som inte är helt öppna ({rest.length})</summary>{list(rest)}</details> : null}
      <MailGridOwners channels={channels}/>
    </>}
  </section>
}
