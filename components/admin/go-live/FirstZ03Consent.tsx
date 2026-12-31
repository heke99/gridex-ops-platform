import { approveFirstZ03Action, changeZ03AutomationAction } from '@/app/admin/platform/go-live/first-z03-actions'
import type { FirstZ03Status } from '@/lib/ediel/production/firstZ03Consent'

export function FirstZ03Consent({ companyId, status }: { companyId: string; status: FirstZ03Status | null }) {
  const view = status?.companyId === companyId ? status : null
  return <section id="forsta-z03" className="space-y-3 rounded-xl border p-5">
    <h2 className="text-lg font-semibold">Första Z03 före kundstart</h2>
    <p>Kontrollera detta innan ni tar emot kundens accept. Ett leverantörsbyte ska anmälas direkt när villkoren är uppfyllda.
      Vid tvist om avtalets giltighet måste ni vänta.</p>
    {!view ? <p role="alert">Det gick inte att kontrollera beslutet. Avvakta med kundstart.</p>
      : view.allowed ? <p>Första Z03 har tagits emot av transporttjänsten. Alla avtal kontrolleras före sändning.</p>
      : view.pending ? <p>Godkännandet gäller enbart den första kunden och det valda avtalet. Övriga kunder måste vänta tills första Z03 har ett godkänt transportkvitto.</p>
      : view.bindingId ? <form action={approveFirstZ03Action.bind(null, companyId, view.bindingId)} className="space-y-3">
          <p>Skapa ett osignerat avtalsutkast och kontrollera kunden och avtalet i kundkortet.
            Ange deras interna id. Ange aldrig personnummer.</p>
          <label className="block">Kundens id <input name="customer_id" required maxLength={36} autoComplete="off" /></label>
          <label className="block">Avtalsutkastets id <input name="contract_id" required maxLength={36} autoComplete="off" /></label>
          <label className="block"><input type="checkbox" required name="first_z03" value="approve" /> Jag godkänner första Z03 för just denna kund och detta avtal i bolaget.
            Efter godkänt transportkvitto får följande Z03 skickas automatiskt när alla kontroller är godkända och automatiken är på.</label>
          <p>Beslutet skickar inget meddelande och godkänner inga kundavtal.</p>
          <button type="submit" className="rounded-lg border px-4 py-2">Godkänn första Z03</button>
        </form>
      : <p>Första Z03 är spärrat. Kontrollera driftgodkännandet och att rätt ägare har ett aktivt uppdrag för just bolaget.
          Endast den registrerade ägaren kan godkänna.</p>}
    {view?.choice && <form className="space-y-2 border-t pt-3" action={changeZ03AutomationAction.bind(null,
      companyId, view.choice.bindingId, view.choice.version, !view.choice.enabled)}>
      <h3 className="font-semibold">Automatisk Z03 för bolaget</h3>
      <p>{view.choice.enabled
        ? 'På. Det första avtalet kräver alltid ägarens godkännande före signering. Ett redan påbörjat utskick kan hinna slutföras när du stänger av.'
        : 'Av. En behörig handläggare behöver själv skicka efter alla ordinarie kontroller. Ordna omedelbar handläggning innan kunden signerar.'}</p>
      <p>När du slår på gäller det bara nya signeringar. Tidigare stoppade eller oklara utskick startas inte om.</p>
      <button type="submit" className="rounded-lg border px-4 py-2" name="automation" value={view.choice.enabled ? 'off' : 'on'}>
        {view.choice.enabled ? 'Stäng av automatisk Z03' : 'Slå på automatisk Z03'}
      </button>
    </form>}
  </section>
}
