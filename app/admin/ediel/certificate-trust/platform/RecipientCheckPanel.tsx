import PendingButton from '@/components/admin/PendingButton'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { readRecipientCheckOverview } from '@/lib/ediel/security/publishedRecipientRun'
import { runRecipientChecksNowAction } from './recipient-check-actions'

const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'short' })
const why: Record<string, string> = {
  certificate_revoked: 'Nätägarens certifikat är spärrat. Nätägaren måste skaffa ett nytt.',
  weak_key: 'Certifikatet har för svag nyckel. Nätägaren måste byta certifikat.',
  wrong_certificate: 'Certifikatet är av fel slag för Ediel. Nätägaren måste byta certifikat.',
  issuer_not_approved: 'Certifikatet kommer från en utfärdare som inte är godkänd. Kontrollera utfärdarna högst upp på sidan.',
  // Sparat av en äldre version när kontrollprogrammet saknades på servern.
  certificate_check_failed: 'Kontrollen gick inte att köra hos oss. Det är inte nätägarens fel. Systemet kontrollerar igen automatiskt.',
  certificate_not_verified: 'Kontrollen kunde inte bekräfta certifikatet. Systemet provar igen inom ett dygn. Kontakta nätägaren om felet är kvar.',
  dates: 'Certifikatet gäller inte i dag. Nätägaren behöver ett certifikat som gäller.',
  no_certificate: 'Vi har inget certifikat för nätägaren ännu.',
  no_directory_answer: 'Nätägarens adress finns inte i certifikatkatalogen. Be nätägaren kontrollera sina uppgifter där.',
  unusable_set: 'Svaret från certifikatkatalogen går inte att använda. Be nätägaren kontrollera sina certifikat där.',
  inventory: 'Registret och katalogen skiljer sig. Kontrollera med nätägaren vilket certifikat som gäller.',
  details_conflict: 'Uppgifterna om nätägarens certifikat är ofullständiga eller säger emot varandra. Kontrollera nätägaren i registret.',
  route_mismatch: 'Certifikatet hör till en annan adress. Kontrollera nätägarens adress i registret.',
  route_unclear: 'Nätägarens adress är inte kontrollerad ännu. Kontrollera nätägaren i registret.',
  register_unclear: 'Uppgifterna i registerfilen är oklara. Kontrollera nätägaren i registret.',
  address: 'Adressen i registerfilen går inte att använda. Kontrollera nätägaren i registret.',
  duplicate: 'Flera nätägare har samma uppgifter i registret. Kontrollera vilken som gäller.',
}
const unknown = 'Kontrollen kunde inte bekräfta certifikatet. Kontrollera nätägaren i registret.'

export default async function RecipientCheckPanel({ started = false }: { started?: boolean }) {
  const { userId } = await requirePlatformAdminAccess()
  const view = await readRecipientCheckOverview(userId).catch(() => null)
  return <section id="certifikatkontroll" className="space-y-3 rounded-lg border p-4">
    <h2 className="text-xl font-semibold">Kontroll av nätägarnas certifikat</h2>
    <p>Systemet kontrollerar certifikaten automatiskt, några åt gången. Du behöver inte ha sidan öppen.
      Resultatet gäller alla bolag, även bolag som läggs till senare. Inget godkänns och inget skickas.</p>
    {!view ? <p role="alert">Det gick inte att läsa läget. Läs in sidan igen.</p> : view.total === 0
      ? <p>Ingen registerfil är publicerad ännu. Kontrollen börjar när den är publicerad.</p> : <>
      <dl className="grid gap-3 sm:grid-cols-3">
        {([['Klara', view.done], ['Behöver åtgärd', view.attention.length], ['Väntar på kontroll', view.waiting]] as const).map(([label, count]) =>
          <div key={label}><dt>{label}</dt><dd className="text-2xl font-semibold">{count}</dd></div>)}
      </dl>
      {!view.issuer ? <p role="alert">Kontrollen står still. Godkänn en utfärdare högst upp på sidan, så startar den av sig själv.</p>
        : !view.reviewer ? <p role="alert">Kontrollen står still. Den som godkände utfärdarna är inte längre superadmin. Klicka på Kör nu, eller låt en superadmin godkänna utfärdarna på nytt.</p>
        : view.running ? <p role="status">En kontroll pågår nu.</p>
        : view.waiting > 0 ? <p role="status">Nästa omgång startar inom fem minuter.</p> : null}
      {started && <p role="status">Kontrollen är startad på servern. Läs in sidan igen om en stund för att se hur det går.</p>}
      {view.lastAt && <p className="text-sm">Senaste kontrollen var klar {date.format(new Date(view.lastAt))}. Nätägare som behöver åtgärd kontrolleras igen en gång per dygn.</p>}
      {view.issuer && !view.running && <form action={runRecipientChecksNowAction}>
        <PendingButton className="rounded-md bg-slate-900 px-4 py-2 font-medium text-white" pendingLabel="Startar">Kör nu</PendingButton>
      </form>}
      {view.attention.length > 0 && <details>
        <summary className="cursor-pointer font-semibold">Visa vad som behöver åtgärdas ({view.attention.length})</summary>
        <ul className="mt-2 divide-y text-sm">{view.attention.map((item, index) => <li className="break-words py-2" key={index}>
          <strong>{item.name ?? 'Namn saknas'}</strong>{item.receiver && <> · Ediel-id {item.receiver}</>}
          <span className="block">{item.retry ? 'Kontrollen blev inte klar. Systemet försöker igen automatiskt.' : why[item.reason] ?? unknown}</span>
        </li>)}</ul>
      </details>}
    </>}
  </section>
}
