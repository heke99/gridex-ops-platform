import { REQUESTED_METHODS } from '@/lib/ediel/production/registeredContractSource'
import { registerContractSourceAction } from './actions'

const label = 'block min-w-0 text-sm font-medium'
const control = 'mt-1 block min-h-11 w-full min-w-0 rounded border border-slate-400 bg-white px-3 font-normal'
const button = 'min-h-11 rounded bg-slate-900 px-4 py-2 text-white sm:col-span-2 sm:justify-self-start'

function Common({ kind, contractId }: { kind: string; contractId: string }) {
  return <>
    <input type="hidden" name="kind" value={kind} />
    <label className={label}>Avtals-ID<input name="contractId" required defaultValue={contractId} className={control} /></label>
    <label className={label}>Miljö<select name="environment" required defaultValue="" className={control}><option value="">Välj miljö</option><option value="test">Test</option><option value="production">Produktion</option></select></label>
    <label className={label}>Det signerade avtalets PDF (högst 10 MB)<input name="agreement" type="file" accept="application/pdf" required className={control} /></label>
    <label className={label}>Var i avtalet uppgiften står<input name="sourceReference" required maxLength={500} className={control} /></label>
    <label className={label}>Avtalets version<input name="sourceVersion" required maxLength={100} className={control} /></label>
  </>
}

/** En behörig handläggare kan kontrollera ett registrerat avtal mot originalet. */
export default function RegisteredContractForms({ contractId }: { contractId: string }) {
  return (
    <section aria-labelledby="ur-avtalet" className="space-y-3 rounded border p-4">
      <h2 id="ur-avtalet" className="text-lg font-semibold">Registrera uppgifter ur avtalet</h2>
      <p>Leverantörsbytet behöver begärd mätmetod. Börjar leveransen en annan dag än i dag behövs också kundens uppgifter enligt avtalet. Bolaget måste ha en godkänd balansansvarig som täcker nätområdet. Kontrollera dina sparade uppgifter mot originalet innan de används.</p>
      <details>
        <summary>Begärd mätmetod</summary>
        <form action={registerContractSourceAction} className="mt-3 grid gap-4 sm:grid-cols-2">
          <Common kind="contract_requested_method" contractId={contractId} />
          <label className={label}>Mätmetod<select name="requestedMethod" required defaultValue="" className={control}><option value="">Välj mätmetod</option>{Object.entries(REQUESTED_METHODS).map(([code, name]) => <option key={code} value={code}>{name} ({code})</option>)}</select></label>
          <button className={button}>Spara för kontroll mot originalet</button>
        </form>
      </details>
      <details>
        <summary>Kundens uppgifter</summary>
        <p className="mt-3">Rätta eller förnya godkända uppgifter genom att registrera en ny version, till exempel ”1, rättad”. Den ersätter den förra från sin första dag, som inte får vara tidigare än den förras. Flyttar kunden in senare: ange den nya adressen och inflyttningsdagen. Uppgifterna används inte för något före den dagen.</p>
        <form action={registerContractSourceAction} className="mt-3 grid gap-4 sm:grid-cols-2">
          <Common kind="masterdata_declaration" contractId={contractId} />
          <label className={label}>Kundtyp<select name="identityType" required defaultValue="" className={control}><option value="">Välj kundtyp</option><option value="person">Privatperson</option><option value="organization">Företag</option></select></label>
          <label className={label}>Personnummer (12 siffror) eller organisationsnummer<input name="identity" required maxLength={20} className={control} /></label>
          <label className={label}>Efternamn eller företagsnamn<input name="name" required maxLength={70} className={control} /></label>
          <label className={label}>Förnamn för privatperson<input name="firstName" maxLength={35} className={control} /></label>
          <p className="sm:col-span-2">Fyll i minst en adressrad. Skriv varje del som i avtalet, inklusive Box eller c/o.</p>
          <label className={label}>Gatuadress<input name="street" maxLength={35} className={control} /></label>
          <label className={label}>Box<input name="box" maxLength={35} className={control} /></label>
          <label className={label}>C/o<input name="careOf" maxLength={35} className={control} /></label>
          <label className={label}>Postnummer<input name="postalCode" required maxLength={9} className={control} /></label>
          <label className={label}>Ort<input name="city" required maxLength={35} className={control} /></label>
          <label className={label}>Landskod<input name="country" required defaultValue="SE" pattern="[A-Z]{2}" className={control} /></label>
          <label className={label}>Uppgifterna gäller från<input name="validFrom" type="date" required className={control} /></label>
          <button className={button}>Spara för kontroll mot originalet</button>
        </form>
      </details>
    </section>
  )
}
