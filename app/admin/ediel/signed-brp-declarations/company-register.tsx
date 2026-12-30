import type { CompanyBrpRow } from '@/lib/ediel/production/brpRegister'
import { registerCompanyBrpAction, reviewCompanyBrpAction, revokeCompanyBrpAction } from './actions'

const label = 'block min-w-0 text-sm font-medium'
const control = 'mt-1 block min-h-11 w-full min-w-0 rounded border border-slate-400 bg-white px-3 font-normal'
const button = 'min-h-11 rounded bg-slate-900 px-4 py-2 text-white'

const DIRECTIONS = { both: 'Förbrukning och produktion', consumption: 'Förbrukning', production: 'Produktion' } as const
const STATUS = {
  registered: 'Väntar på godkännande av en annan person', approved: 'Godkänd', rejected: 'Avvisad', withdrawn: 'Återtagen', revoked: 'Återkallad',
} as const
const OK: Record<string, string> = {
  registered: 'Uppgifterna är registrerade. En annan behörig person behöver godkänna uppgifterna.',
  existing: 'Uppgifterna väntar redan på godkännande.',
  approved: 'Balansansvarig är godkänd och gäller under den angivna tiden.',
  rejected: 'Uppgiften är avvisad.',
  withdrawn: 'Uppgiften är återtagen.',
  revoked: 'Balansansvarig är återkallad. Meddelanden som behöver uppgiften stoppas tills en ny är godkänd.',
}
const ERRORS: Record<string, string> = {
  company_brp_partial: 'Några uppgifter sparades. Kontrollera listan och registrera de nätområden och riktningar som saknas.',
  company_brp_registration_invalid: 'Kontrollera uppgifterna. Alla fält utom sista dag är obligatoriska, Ediel-id har fem siffror och sista dagen kan inte vara före första.',
  company_brp_original_invalid: 'Välj avtalet eller bekräftelsen som PDF eller text, högst 10 MB.',
  company_brp_grid_owner_not_verified: 'Nätägarens Ediel-id finns inte som en verifierad och aktiv nätägare i aktörsregistret.',
  company_brp_balance_responsible_not_verified: 'Balansansvarigs Ediel-id finns inte som en verifierad och aktiv balansansvarig i aktörsregistret.',
  company_brp_separate_reviewer_required: 'Den som registrerade uppgiften får inte granska den. En annan behörig person måste göra det.',
  company_brp_period_already_registered: 'En godkänd period överlappar uppgiften. Kontrollera datum, område och riktning.',
  company_brp_already_reviewed: 'Uppgiften är redan granskad eller återtagen.',
  company_brp_already_closed: 'Uppgiften är redan avvisad, återtagen eller återkallad.',
  company_brp_review_invalid: 'Ange beslut och skäl. Ladda om sidan om uppgiften har ändrats.',
  company_brp_not_found: 'Uppgiften hittades inte i valt bolag.',
  company_brp_forbidden: 'Du saknar behörighet att registrera eller ändra balansansvarig i valt bolag.',
  company_brp_reviewer_forbidden: 'Du saknar behörighet att granska balansansvarig i valt bolag.',
}

export function companyBrpFeedback(params: { ok?: string | string[]; error?: string | string[] }): { failed: boolean; text: string } | null {
  if (typeof params.error === 'string') return { failed: true, text: ERRORS[params.error] ?? 'Åtgärden kunde inte genomföras. Kontrollera uppgifterna och försök igen.' }
  if (typeof params.ok === 'string' && Object.hasOwn(OK, params.ok)) return { failed: false, text: OK[params.ok] }
  return null
}

type Defaults = { environment: 'test' | 'production'; gridAreaCode: string }

// Länken ger bara synliga, ändringsbara förslag. Bolaget bestäms av inloggningen.
export function companyBrpDefaults(companyId: string, params: {
  companyId?: string | string[]; environment?: string | string[]; gridAreaCode?: string | string[]
}): Defaults | undefined {
  const { environment, gridAreaCode } = params
  if (params.companyId !== companyId || (environment !== 'test' && environment !== 'production')) return
  if (typeof gridAreaCode !== 'string' || !gridAreaCode.trim() || gridAreaCode.length > 35 || /[\r\n]/.test(gridAreaCode)) return
  return { environment, gridAreaCode: gridAreaCode.trim() }
}

export default function CompanyBrpRegister({ rows, companyId, userId, canWrite, canReview, feedback, defaults }: {
  defaults?: Defaults
  /** null: listan kunde inte läsas. */
  rows: CompanyBrpRow[] | null; companyId?: string; userId: string; canWrite: boolean; canReview: boolean; feedback: ReturnType<typeof companyBrpFeedback>
}) {
  const areas = [...new Set(rows?.flatMap(row => row.gridAreaCode ? [row.gridAreaCode] : []))].sort()
  return (
    <section id="balansansvariga" aria-labelledby="balansansvariga-rubrik" className="mb-8 space-y-4">
      <h2 id="balansansvariga-rubrik" className="text-lg font-semibold">Bolagets balansansvarig</h2>
      <p>Registrera en gång för hela Sverige när avtalet gäller både förbrukning och produktion. En annan behörig person godkänner uppgiften. Ett godkänt undantag gäller före bolagets uppgift under den angivna tiden. Meddelanden som saknar giltig balansansvarig stoppas.</p>
      <p>Registreringen ändrar inga pågående leveranser. Anmäl byte av balansansvarig separat.</p>
      {feedback && <p role={feedback.failed ? 'alert' : 'status'} className={feedback.failed ? 'text-red-800' : 'text-green-800'}>{feedback.text}</p>}
      {rows === null ? <p role="alert">Registret kunde inte läsas med aktuell behörighet.</p>
        : rows.length === 0 ? <p>Ingen balansansvarig är registrerad.</p>
          : <ul className="divide-y rounded border border-slate-300">
            {rows.map(row => (
              <li key={row.registrationId} className="space-y-2 p-3">
                <p className="font-medium">{row.gridAreaCode ? <>Undantag · Nätområde {row.gridAreaCode}</> : 'Hela Sverige'} · {DIRECTIONS[row.direction]} · {row.environment === 'production' ? 'Produktionsmiljö' : 'Testmiljö'}</p>
                <p>Balansansvarig: {row.brpName ?? 'Namn saknas'} ({row.brpEdielId}){row.dsoEdielId && <><br />Nätägare: {row.dsoName ?? 'Namn saknas'} ({row.dsoEdielId})</>}<br />Gäller från {row.validFrom} {row.validThrough ? `till och med ${row.validThrough}` : 'tills vidare'}</p>
                <p className="text-sm">
                  {STATUS[row.status]}. Registrerad av {row.registeredByName ?? 'okänd person'}.
                  {row.reviewedByName ? ` Granskad av ${row.reviewedByName}: ${row.reviewReason}` : ''}
                  {row.revokedReason ? ` Skäl för återkallelse: ${row.revokedReason}` : ''}
                </p>
                <p className="text-sm"><a className="underline" href={`/api/ediel/company-brp/${row.registrationId}/original`}>Ladda ned underlaget</a> {row.sourceReference}, version {row.sourceVersion}</p>
                {row.status === 'registered' && canReview && row.registeredBy !== userId && (
                  <form action={reviewCompanyBrpAction} className="flex flex-wrap items-end gap-3">
                    <input type="hidden" name="registrationId" value={row.registrationId} />
                    <input type="hidden" name="sourceSha256" value={row.sourceSha256} />
                    <label className={`${label} grow`}>Skäl för beslutet<input name="reason" required maxLength={2000} className={control} /></label>
                    <button name="decision" value="approve" className={button}>Godkänn</button>
                    <button name="decision" value="reject" className="min-h-11 rounded border border-slate-500 px-4 py-2">Avvisa</button>
                  </form>
                )}
                {(row.status === 'registered' || row.status === 'approved') && canWrite && (
                  <details>
                    <summary>{row.status === 'approved' ? 'Återkalla balansansvarig' : 'Ta tillbaka uppgiften'}</summary>
                    <form action={revokeCompanyBrpAction} className="mt-2 flex flex-wrap items-end gap-3">
                      <input type="hidden" name="registrationId" value={row.registrationId} />
                      <label className={`${label} grow`}>Skäl<input name="reason" required maxLength={2000} className={control} /></label>
                      <button className="min-h-11 rounded border border-slate-500 px-4 py-2">{row.status === 'approved' ? 'Återkalla' : 'Ta tillbaka'}</button>
                    </form>
                  </details>
                )}
              </li>
            ))}
          </ul>}
      {canWrite && companyId && (
        <form action={registerCompanyBrpAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h3 className="font-semibold sm:col-span-2">Hela Sverige</h3>
          <input type="hidden" name="scope" value="national" />
          <input type="hidden" name="expectedCompanyId" value={companyId} />
          <label className={label}>Miljö<select name="environment" required defaultValue={defaults?.environment ?? ''} className={control}><option value="">Välj miljö</option><option value="test">Test</option><option value="production">Produktion</option></select></label>
          <label className={label}><input type="checkbox" name="direction" value="both" required /> Underlaget gäller förbrukning och produktion i hela Sverige.</label>
          <RegistrationEvidence />
        </form>
      )}
      {canWrite && (
        <details open={Boolean(defaults)}>
        <summary className="cursor-pointer font-semibold">Undantag för nätområde</summary>
        <form action={registerCompanyBrpAction} className="grid gap-4 rounded border border-slate-300 p-4 sm:grid-cols-2">
          <h3 className="font-semibold sm:col-span-2">Registrera undantag för angiven riktning</h3>
          <input type="hidden" name="scope" value="area" />
          <label className={label}>Miljö<select name="environment" required defaultValue={defaults?.environment ?? ''} className={control}><option value="">Välj miljö</option><option value="test">Test</option><option value="production">Produktion</option></select></label>
          <label className={label}>Riktning<select name="direction" required defaultValue="" className={control}><option value="">Välj riktning</option><option value="consumption">Förbrukning</option><option value="production">Produktion</option><option value="both">Förbrukning och produktion med samma underlag</option></select></label>
          {companyId && <input type="hidden" name="expectedCompanyId" value={companyId} />}
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="font-medium">Nätområden</legend>
            <p className="text-sm">Välj eller skriv in områden som har samma nätägare, balansansvarig, giltighetstid och underlag. Använd bara detta för undantag. Välj båda riktningarna bara om båda omfattas.</p>
            <div className="flex flex-wrap gap-3">
              {areas.map(code => <label key={code}><input type="checkbox" name="gridAreaCode" value={code} /> {code}</label>)}
            </div>
            <label className={label}>Nätområdeskoder, en per rad<textarea name="gridAreaCode" defaultValue={defaults?.gridAreaCode} rows={3} required={!areas.length} className={control} /></label>
          </fieldset>
          <label className={label}>Nätägarens Ediel-id<input name="dsoEdielId" required inputMode="numeric" pattern="[0-9]{5}" className={control} /></label>
          <RegistrationEvidence />
        </form>
        </details>
      )}
    </section>
  )
}

function RegistrationEvidence() {
  return <>
    <label className={label}>Balansansvarigs Ediel-id<input name="brpEdielId" required inputMode="numeric" pattern="[0-9]{5}" className={control} /></label>
    <label className={label}>Gäller från<input name="validFrom" type="date" required className={control} /></label>
    <label className={label}>Sista dag (tom om uppgiften gäller tills vidare)<input name="validThrough" type="date" className={control} /></label>
    <label className={label}>Avtal eller bekräftelse, beteckning<input name="sourceReference" required maxLength={500} className={control} /></label>
    <label className={label}>Version eller datum på underlaget<input name="sourceVersion" required maxLength={100} className={control} /></label>
    <label className={label}>Underlag, PDF eller text (högst 10 MB)<input name="source" type="file" required accept="application/pdf,text/plain,.pdf,.txt" className={control} /></label>
    <button className={`${button} sm:col-span-2 sm:justify-self-start`}>Registrera för godkännande</button>
  </>
}
