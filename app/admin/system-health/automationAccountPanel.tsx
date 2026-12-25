import { readAutomationAccountAccess, type AutomationAccountAccess } from '@/lib/customer-operations/automationAccountAccess'

const issueText = (issue: NonNullable<AutomationAccountAccess['issue']>, account: string, setting: string) => ({
  missing: `${account} är inte inställt. Lägg in ${setting} i driftmiljön.`,
  invalid_uuid: `${account} är fel inställt. Rätta ${setting} i driftmiljön.`,
  user_not_found: `Det inställda ${account.replace('Automation', 'automation')} finns inte. Rätta ${setting} i driftmiljön.`,
  user_inactive: `${account} är obekräftat, borttaget eller spärrat. Aktivera kontot eller välj ett annat.`,
  profile_missing: `${account} saknar personalprofil. Lägg upp kontot som användare.`,
  profile_inactive: `${account}s personalprofil är inte aktiv. Aktivera användaren.`,
  verification_unavailable: `${account} kunde inte kontrolleras. Läs in sidan igen.`,
})[issue]

/** Visas bara för plattformsadministratörer. Kontots id och e-post visas aldrig. */
export async function automationAccountPanel() {
  const { issue, edielIssue, platformAdmin, missingCompanies } = await readAutomationAccountAccess()
  const ready = !issue && (platformAdmin === true || missingCompanies?.length === 0)
  return <section aria-labelledby="automation-account-heading" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
    <h2 id="automation-account-heading" className="text-lg font-semibold">Automationskontot</h2>
    <p>Kontot kör automatiken, till exempel månadskörningen av fakturor. Det måste vara plattformsadministratör eller aktiv medlem i varje bolag.</p>
    {issue ? <p role="alert" className="font-semibold text-red-900">{issueText(issue, 'Automationskontot', 'GRIDEX_AUTOMATION_USER_ID')}</p> : <p>Kontot finns och är aktivt.</p>}
    {platformAdmin === null ? <p role="alert" className="text-red-900">Det gick inte att kontrollera om kontot är plattformsadministratör. Läs in sidan igen.</p>
      : <p>{platformAdmin ? 'Kontot är plattformsadministratör.' : 'Kontot är inte plattformsadministratör.'}</p>}
    {missingCompanies === null && <p role="alert" className="text-red-900">Det gick inte att kontrollera vilka bolag kontot är medlem i. Läs in sidan igen.</p>}
    {missingCompanies && missingCompanies.length > 0 && <div className="text-amber-900">
      <p className="font-semibold">Kontot är inte aktiv medlem i {missingCompanies.length === 1 ? 'ett aktivt bolag' : `${missingCompanies.length} aktiva bolag`}:</p>
      <ul className="mt-1 list-disc pl-5">
        {missingCompanies.map((company, index) => <li key={index}>{company.name}{platformAdmin === false && company.monthlyBilling ? ' – månadskörningen nekas' : ''}</li>)}
      </ul>
      <p className="mt-1">Gör kontot till plattformsadministratör eller lägg till det som aktiv medlem i bolagen.</p>
    </div>}
    {ready && <p className="font-semibold text-emerald-900">Kontot får köra för alla aktiva bolag.</p>}
    <h3 className="font-semibold">Kontot för Ediel-automatiken</h3>
    <p>Kontot står för automatiska Ediel-åtgärder, till exempel hämtning av inkommande meddelanden och utskick från kön.</p>
    {edielIssue ? <p role="alert" className="font-semibold text-red-900">{issueText(edielIssue, 'Ediel-kontot', 'EDIEL_AUTOMATION_ACTOR_USER_ID')}</p>
      : <p>Ediel-kontot finns och är aktivt.</p>}
  </section>
}
