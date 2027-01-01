import {
  requeueEdielOutboundFormAction,
  setEdielActorIdentifierAction,
  setEdielMessageCapabilityAction,
  setEdielSmtpThrottleLimitAction,
} from '@/app/admin/platform/go-live/edielGateActions'

const input = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium'
const label = 'grid gap-1 text-xs font-bold text-slate-700'
const button = 'rounded-xl bg-slate-900 px-3 py-2 text-sm font-bold text-white'

function Environment() {
  return (
    <label className={label}>
      Miljö
      <select name="environment" defaultValue="production" className={input}>
        <option value="production">production</option>
        <option value="test">test</option>
      </select>
    </label>
  )
}

function Reason() {
  return (
    <label className={label}>
      Skäl (loggas)
      <input name="reason" required minLength={3} className={input} />
    </label>
  )
}

/** Minimala formulär för grindarnas adminåtgärder (Ediel-rättningsplanen steg 4).
 * Varje ändring loggas med före- och efterläge i databasen. */
export function EdielGateAdminForms({ companyId }: { companyId: string }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5" aria-labelledby="ediel-gate-admin-heading">
      <h2 id="ediel-gate-admin-heading" className="text-lg font-black text-slate-950">Ediel-grindar: adminåtgärder</h2>
      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <form action={setEdielMessageCapabilityAction} className="grid gap-3">
          <h3 className="text-sm font-black">Meddelandekapabilitet</h3>
          <input type="hidden" name="company_id" value={companyId} />
          <Environment />
          <label className={label}>Familj<input name="message_family" required placeholder="Avtalsärenden" className={input} /></label>
          <label className={label}>Kod<input name="message_code" required placeholder="Z01" className={input} /></label>
          <label className={label}>Undertyp, valfri<input name="transaction_subtype" placeholder="*" className={input} /></label>
          <label className={label}>
            Riktning
            <select name="direction" defaultValue="outbound" className={input}>
              <option value="outbound">outbound</option>
              <option value="inbound">inbound</option>
              <option value="both">both</option>
            </select>
          </label>
          <label className={label}>
            Läge
            <select name="enabled" defaultValue="true" className={input}>
              <option value="true">På</option>
              <option value="false">Av</option>
            </select>
          </label>
          <Reason />
          <button type="submit" className={button}>Spara kapabilitet</button>
        </form>

        <form action={setEdielActorIdentifierAction} className="grid gap-3">
          <h3 className="text-sm font-black">Juridiskt Ediel-id</h3>
          <input type="hidden" name="company_id" value={companyId} />
          <Environment />
          <label className={label}>Marknadsaktörens id<input name="market_actor_id" required className={input} /></label>
          <label className={label}>Ediel-id<input name="ediel_id" required inputMode="numeric" pattern="[0-9]{5,35}" className={input} /></label>
          <Reason />
          <button type="submit" className={button}>Spara identitet</button>
        </form>

        <form action={requeueEdielOutboundFormAction} className="grid gap-3">
          <h3 className="text-sm font-black">Köa om med nytt UNB/0020</h3>
          <p className="text-xs text-slate-600">För blockerad, misslyckad, osäker eller sänd men obesvarad sändning. Kan filen ha lämnat oss krävs först en kontakt med motparten, registrerad på sändningsförsökets sida i utkorgen. Originalet ändras inte.</p>
          <input type="hidden" name="company_id" value={companyId} />
          <label className={label}>Outbox-post (id)<input name="outbox_id" required className={input} /></label>
          <Reason />
          <button type="submit" className={button}>Köa om</button>
        </form>

        <form action={setEdielSmtpThrottleLimitAction} className="grid gap-3">
          <h3 className="text-sm font-black">Begränsning av antalet mejl</h3>
          <p className="text-xs text-slate-600">
            Standard är 60 i följd och 30 per minut per motpart. Lämna motpart tom för bolagets standard. Lämna båda värdena tomma för att ta bort raden. Högst 600. Kvittenser stryps aldrig, och en strypt sändning väntar bara en kort stund i kön.
          </p>
          <input type="hidden" name="company_id" value={companyId} />
          <Environment />
          <label className={label}>Motpart, valfri<input name="counterparty" placeholder="ediel:12345" pattern="(ediel|email):.+" className={input} /></label>
          <label className={label}>Antal i följd<input name="capacity" type="number" min={1} max={600} step={1} className={input} /></label>
          <label className={label}>Antal per minut<input name="refill_per_minute" type="number" min={1} max={600} step={1} className={input} /></label>
          <Reason />
          <button type="submit" className={button}>Spara strypning</button>
        </form>
      </div>
    </section>
  )
}
