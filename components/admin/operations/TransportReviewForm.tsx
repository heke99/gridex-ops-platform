// r4456: TR.05, TR.06, TR.07, TR.19, TR.23, TR.24, TR.26, C08
import React from 'react'

const control = 'mt-1 block w-full rounded border border-slate-400 bg-white p-2 text-slate-950'

function Tick({ name, children }: { name: string; children: string }) {
  return <label className="flex items-start gap-2">
    <input type="checkbox" className="mt-1" name={name} />
    {children}
  </label>
}

function Evidence() {
  return <>
    <p>Registrera endast publika id:n och uppgifter om spärrkontrollen. Underlaget stänger inte X01.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {Object.entries({
        certRef: 'Certifikatets publika id', listRef: 'Spärrlistans id', sourceRef: 'Kontrollerad källa, id',
        trustVersion: 'Tillitsversion', party: 'Partens id',
      }).map(([name, label]) => <label key={name}>{label}
        <input className={control} name={name} required maxLength={100} pattern="[A-Za-z0-9._:\x2D]{1,100}"
          title="Använd bokstäver A–Z eller a–z, siffror, punkt, understreck, kolon eller bindestreck." />
      </label>)}
      <label>Spärrlistans kontrollsumma (SHA-256)
        <input className={control} name="listChecksum" required pattern="[a-fA-F0-9]{64}" maxLength={64} title="Ange 64 hexadecimala tecken." />
      </label>
    </div>
    <fieldset className="grid gap-3 sm:grid-cols-2">
      <legend className="mb-2 font-medium">Tidpunkter i svensk tid</legend>
      {Object.entries({
        thisUpdate: 'Listan utfärdades', nextUpdate: 'Nästa uppdatering', fetchedAt: 'Listan hämtades', checkedAt: 'Kontrollen utfördes',
      }).map(([name, label]) => <label key={name}>{label}
        <input className={control} name={name} type="datetime-local" step="60" required />
      </label>)}
    </fieldset>
    <label>Kontrollens utfall
      <select className={control} name="outcome" required defaultValue="">
        <option value="" disabled>Välj utfall</option>
        <option value="good">Inte spärrat</option>
        <option value="revoked">Spärrat</option>
        <option value="unknown">Okänt</option>
        <option value="error">Kontrollen misslyckades</option>
      </select>
    </label>
  </>
}

const reviews = [
  { rule: 'TR.05', title: 'Avsändardomän', fields: <Tick name="spfPassed">Domänen klarade SPF-kontrollen.</Tick> },
  { rule: 'TR.06', title: 'Byte av e-postadress för Ediel', fields: <>
    <p>Meddela bytet minst 14 dagar i förväg och byt på en vardag.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Datum för meddelande<input className={control} type="date" name="noticeDate" required /></label>
      <label>Bytesdatum<input className={control} type="date" name="changeDate" required /></label>
    </div>
    <Tick name="bothAccepted">Båda adresserna tar emot meddelanden på bytesdagen.</Tick>
  </> },
  { rule: 'TR.07', title: 'E-postadresser per aktör', fields: <>
    <Tick name="prodatSingle">Aktören använder en enda adress för alla kund- och bytesmeddelanden.</Tick>
    <Tick name="utiltsSingle">Aktören använder en enda adress för alla mätvärden.</Tick>
    <Tick name="portalMatched">Adresserna stämmer med Edielportalen.</Tick>
  </> },
  { rule: 'TR.19', title: 'Dekryptering vid certifikatbyte', fields: <>
    <Tick name="newestFirst">Den nyaste nyckeln prövades först.</Tick>
    <Tick name="newestPassed">Dekrypteringen lyckades för det nya certifikatet.</Tick>
    <Tick name="olderPassed">Dekrypteringen lyckades för det äldre certifikatet.</Tick>
  </> },
  { rule: 'TR.23', title: 'Utväxlingslogg', fields: <>
    <label>Antal dagar som loggen sparas<input className={control} type="number" name="logDays" min="0" step="1" required /></label>
    <Tick name="reconstructed">Ett 30 dagar gammalt flöde gick att återskapa.</Tick>
    <Tick name="timestampLogged">Tidpunkt finns i loggen.</Tick>
    <Tick name="partiesLogged">Båda parterna finns i loggen.</Tick>
    <Tick name="interchangeLogged">Utväxlingens id finns i loggen.</Tick>
    <Tick name="typeLogged">Meddelandetyp finns i loggen.</Tick>
    <Tick name="receiptLogged">Kvittens finns i loggen.</Tick>
  </> },
  { rule: 'TR.24', title: 'Klockans avvikelse', fields: <>
    <label>Avvikelse i sekunder (använd minus om klockan går efter)
      <input className={control} type="number" step="any" name="offsetSeconds" required />
    </label>
    <Tick name="atomicSource">Jämförelsen utgår från ett atomur.</Tick>
  </> },
  { rule: 'TR.26', title: 'Bolagets uppgifter på Edielportalen', fields: <>
    <Tick name="certContact">Certifikatansvarig finns registrerad.</Tick>
    <Tick name="techContact">Teknisk kontakt finns registrerad.</Tick>
    <Tick name="addressesCurrent">Adresserna är aktuella.</Tick>
  </> },
  { rule: 'C08', title: 'Underlag för spärrkontroll', fields: <Evidence /> },
]

export default function TransportReviewForm({ action }: { action: (form: FormData) => Promise<void> }) {
  return <div className="space-y-3 text-sm text-slate-900">
    <p>Öppna en kontroll i taget. Markera det som är bekräftat. Tomma kryssrutor ger en varning.</p>
    {reviews.map(({ rule, title, fields }) => <details key={rule} className="rounded-lg border border-slate-300 bg-white">
      <summary className="cursor-pointer p-4 font-medium">{title} · {rule}</summary>
      <form className="grid gap-4 p-4 pt-0" action={action} aria-label={title}>
        <input type="hidden" name="rule" value={rule} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Miljö
            <select className={control} name="environment" required defaultValue="">
              <option value="" disabled>Välj miljö</option>
              <option value="test">Test</option>
              <option value="production">Produktion</option>
            </select>
          </label>
          <label>Källreferens (3–200 tecken). Ange endast ett offentligt id utan personuppgifter eller hemligheter.
            <input className={control} name="reference" required minLength={3} maxLength={200} />
          </label>
        </div>
        {fields}
        <button className="justify-self-start rounded bg-slate-900 px-4 py-2 font-medium text-white" type="submit">Registrera {rule}</button>
      </form>
    </details>)}
  </div>
}
