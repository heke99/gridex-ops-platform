import { approveFirstZ03Action, changeZ03AutomationAction } from '@/app/admin/platform/go-live/first-z03-actions'
import PendingButton from '@/components/admin/PendingButton'
import type { FirstZ03Status } from '@/lib/ediel/production/firstZ03Consent'
import type { FirstSwitchContracts } from '@/lib/ediel/production/firstSwitchContracts'

/** Ägarens beslut om bolagets första anmälan. Kunden och avtalet väljs med namn, aldrig med id. */
export function FirstZ03Consent({ companyId, status, contracts }: { companyId: string; status: FirstZ03Status | null; contracts: FirstSwitchContracts | null }) {
  const view = status?.companyId === companyId ? status : null
  return <section id="forsta-anmalan" className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
    <h2 className="text-lg font-semibold text-slate-950">Godkänn första anmälan om leverantörsbyte</h2>
    <p>Gör det här innan den första kunden signerar. Ett leverantörsbyte ska anmälas direkt när villkoren är uppfyllda.
      Är ni och kunden oense om avtalet gäller måste ni vänta.</p>
    {!view ? <p role="alert">Det gick inte att läsa beslutet. Vänta med den första kunden och läs in sidan igen.</p>
      : view.allowed ? <p>Den första anmälan är mottagen. Varje nytt avtal kontrolleras innan det anmäls.</p>
      : view.pending ? <p>Du har godkänt den första kunden och det valda avtalet. Övriga kunder får vänta tills den första anmälan är mottagen.</p>
      : !view.bindingId ? <p>Den första anmälan kan inte godkännas här. Bolaget behöver vara godkänt för drift, och bara den ägare som är registrerad för bolaget kan godkänna.</p>
      : !contracts ? <p role="alert">Avtalen kunde inte läsas. Läs in sidan igen.</p>
      : !contracts.rows.length ? <p>Det finns inget osignerat elavtal att välja. Skapa avtalet på kundkortet först och kom sedan tillbaka hit.</p>
      : <form action={approveFirstZ03Action.bind(null, companyId, view.bindingId)} className="space-y-3">
          <label className="block font-medium">Kund och avtal
            <select name="contract_choice" required defaultValue="" className="mt-1 block w-full max-w-xl rounded-xl border border-slate-300 px-3 py-2 font-normal">
              <option value="" disabled>Välj kund och avtal</option>
              {contracts.rows.map(row => <option key={row.contractId} value={`${row.customerId}/${row.contractId}`}>{row.customer}: {row.contract}</option>)}
            </select>
          </label>
          {contracts.more ? <p>Listan visar de 200 senaste osignerade avtalen.</p> : null}
          <label className="block"><input type="checkbox" required name="first_z03" value="approve" /> Jag godkänner den första anmälan för just den här kunden och det här avtalet.
            När den är mottagen får kommande anmälningar skickas automatiskt om alla kontroller är godkända och automatiken är på.</label>
          <p>Inget skickas när du godkänner. Kundens avtal påverkas inte.</p>
          <PendingButton className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white" pendingLabel="Sparar">Godkänn första anmälan om leverantörsbyte</PendingButton>
        </form>}
    {view?.choice && <form className="space-y-2 border-t border-slate-200 pt-3" action={changeZ03AutomationAction.bind(null,
      companyId, view.choice.bindingId, view.choice.version, !view.choice.enabled)}>
      <h3 className="font-semibold">Skicka kommande anmälningar automatiskt</h3>
      <p>{view.choice.enabled
        ? 'På. Det första avtalet kräver alltid ägarens godkännande före signering. En anmälan som redan är på väg kan hinna skickas när du stänger av.'
        : 'Av. En behörig handläggare behöver själv anmäla varje byte. Se till att någon kan göra det direkt när kunden signerar.'}</p>
      <p>När du slår på gäller det bara nya signeringar. Tidigare stoppade eller oklara anmälningar startas inte om.</p>
      <input type="hidden" name="automation" value={view.choice.enabled ? 'off' : 'on'} />
      <PendingButton className="min-h-11 rounded-xl border border-slate-300 px-4 py-2 font-semibold" pendingLabel="Sparar">
        {view.choice.enabled ? 'Sluta skicka automatiskt' : 'Skicka kommande anmälningar automatiskt'}
      </PendingButton>
    </form>}
  </section>
}
