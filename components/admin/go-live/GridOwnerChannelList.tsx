import type { GridOwnerChannel } from '@/lib/ediel/gridOwnerChannels'

const channelName = { electronic: 'elektroniskt', mail: 'mejl' } as const
export const usesMail = (channel: GridOwnerChannel) => channel.agreements === 'mail' || channel.metering === 'mail'

/** Nätägarna där minst en elektronisk väg saknas. */
export function MailGridOwners({ channels }: { channels: GridOwnerChannel[] }) {
  const mail = channels.filter(usesMail)
  if (!mail.length) return null
  return <details><summary className="cursor-pointer font-semibold">Visa nätägare med kanalen mejl ({mail.length})</summary>
    <p className="mt-2">Anmälan om leverantörsbyte eller inflyttning får inte skickas som mejl. Den ska enligt Energimarknadsinspektionens föreskrift skickas elektroniskt. Be nätägaren om en elektronisk väg innan kunden signerar.</p>
    <ul className="mt-2 space-y-1">{mail.map(({ edielId, name, agreements, metering, mailAddress }) => <li key={edielId} className="break-words">
      {name ?? 'Namn saknas'} · Ediel-id {edielId} · Godkänd · Kanal: Mejl · Avtal och leverantörsbyten: {channelName[agreements]} · Mätvärden: {channelName[metering]}
      {mailAddress ? null : <span className="block">Mejladress saknas. Lägg till den under nätägarens kontaktvägar.</span>}
    </li>)}</ul></details>
}

export function ApprovedGridOwners({ count }: { count: number }) {
  return count > 0 ? <p>{count === 1 ? 'Elnätägaren' : `Alla ${count} elnätägare`} i den senaste registerfilen är {count === 1 ? 'godkänd' : 'godkända'}. Elektronisk väg används alltid när den finns. Annars är kanalen mejl.</p> : null
}
