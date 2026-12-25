const field = 'w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm', label = 'text-xs font-bold text-slate-700'

/** PB.06: vem som berörs av en ändring och när de fick veta det. */
export default function NoticeFields({ today, notifiedOn, required }: { today: string; notifiedOn: string | null; required: boolean }) {
  return (
    <fieldset className="grid gap-3 rounded-2xl border border-slate-200 p-4">
      <legend className="px-1 text-xs font-bold text-slate-700">Besked om nya villkor</legend>
      {notifiedOn && <p className="text-sm">För den sparade versionen fick kunderna besked {notifiedOn}.</p>}
      <label className="grid gap-1"><span className={label}>Vilka berörs av den nya versionen?</span>
        <select name="notice_scope" required={required} defaultValue="" className={field}>
          <option value="" disabled={required}>Välj vilka som berörs</option>
          <option value="none">Inga pågående tillsvidareavtal ändras</option>
          <option value="business">Endast företag med tillsvidareavtal</option>
          <option value="consumer">Även konsumenter med tillsvidareavtal</option>
        </select>
      </label>
      <label className="grid gap-1"><span className={label}>Dag då alla berörda fick besked</span>
        <input type="date" name="notified_on" max={today} className={field} />
      </label>
      <p className="text-sm text-slate-700">Lämna dagen tom om inga pågående tillsvidareavtal ändras. Annars måste kunderna få besked minst två veckor i förväg. För konsumenter krävs minst två månader.</p>
    </fieldset>
  )
}
