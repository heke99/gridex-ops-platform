import { adminProblem } from '@/lib/admin/adminProblem'
import type { GuardResult } from '@/lib/admin/guards'
import { readAutomationAccountAccess, type AutomationAccountAccess } from '@/lib/customer-operations/automationAccountAccess'

const issueText = (issue: NonNullable<AutomationAccountAccess['issue']>, account: string, setting: string) => issue === 'verification_unavailable'
  ? adminProblem('GX-AUTOMATION-ACCOUNT', account+' kunde inte kontrolleras.')
  : ({
  missing: `${account} är inte inställt. Lägg in ${setting} i driftmiljön.`,
  invalid_uuid: `${account} är fel inställt. Rätta ${setting} i driftmiljön.`,
  user_not_found: `Det inställda ${account.replace('Automation', 'automation')} finns inte. Rätta ${setting} i driftmiljön.`,
  user_inactive: `${account} är obekräftat, borttaget eller spärrat. Aktivera kontot eller välj ett annat.`,
  profile_missing: `${account} saknar personalprofil. Lägg upp kontot som användare.`,
  profile_inactive: `${account}s personalprofil är inte aktiv. Aktivera användaren.`,
})[issue]

/** Visas bara för plattformsadministratörer. Kontots id och e-post visas aldrig. */
export async function automationAccountPanel(admin?: GuardResult) {
  const check = admin
    ? await (await import('@/lib/customer-operations/switchAccountCheck')).checkSelectedSwitchAccount(admin)
    : null
  const { issue, edielIssue, platformAdmin, missingCompanies } = await readAutomationAccountAccess()
  const ready = !issue && (platformAdmin === true || missingCompanies?.length === 0)
  return <section aria-labelledby="automation-account-heading" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
    <h2 id="automation-account-heading" className="text-lg font-semibold">Automationskontot</h2>
    <p>Kontot kör automatiken, till exempel månadskörningen av fakturor. Det läggs till som medlem i varje bolag automatiskt.</p>
    {issue ? <p role="alert" className="font-semibold text-red-900">{issueText(issue, 'Automationskontot', 'GRIDEX_AUTOMATION_USER_ID')}</p> : <p>Kontot finns och är aktivt.</p>}
    {platformAdmin === null ? <p role="alert" className="text-red-900">{adminProblem('GX-SYSTEM-HEALTH-D156', 'Det gick inte att kontrollera om kontot är plattformsadministratör. Läs in sidan igen.')}</p>
      : <p>{platformAdmin ? 'Kontot är plattformsadministratör.' : 'Kontot är inte plattformsadministratör.'}</p>}
    {missingCompanies === null && <p role="alert" className="text-red-900">{adminProblem('GX-SYSTEM-HEALTH-D157', 'Det gick inte att kontrollera vilka bolag kontot är medlem i. Läs in sidan igen.')}</p>}
    {missingCompanies && missingCompanies.length > 0 && <div className="text-amber-900">
      <p className="font-semibold">Kontot är inte aktiv medlem i {missingCompanies.length === 1 ? 'ett aktivt bolag' : `${missingCompanies.length} aktiva bolag`}:</p>
      <ul className="mt-1 list-disc pl-5">
        {missingCompanies.map((company, index) => <li key={index}>{company.name}{platformAdmin === false && company.monthlyBilling ? ' – månadskörningen nekas' : ''}</li>)}
      </ul>
      <p className="mt-1">Nya bolag läggs till automatiskt vid nästa körning. Står ett bolag kvar här är kontot avstängt i bolaget. Aktivera det på bolagets sida.</p>
    </div>}
    {ready && <p className="font-semibold text-emerald-900">Månadskörning. Kontot får köra för alla aktiva bolag.</p>}
    {check && <div>
      <h3 className="font-semibold">Leverantörsbyte i valt bolag</h3>
      <p>Kontrollen gäller jobb utan angiven utförare. Den ger ingen rätt att skicka meddelanden.</p>
      <p role="status" className={check === 'account_verified' ? 'text-emerald-900' : 'text-amber-900'}>{check === 'unverified' ? adminProblem('GX-AUTOMATION-ACCESS','Behörigheten kunde inte verifieras.') : {
        select_company: 'Välj ett bolag för att kontrollera behörigheten.',
        account_invalid: 'Kontrollera automationskontot ovan.',
        membership_required: 'Kontrollera att kontot har en aktiv profil och ett accepterat medlemskap i bolaget.',
        communication_denied: 'Kontot saknar skrivbehörighet för kommunikation.',
        operations_denied: 'Kontot saknar skrivbehörighet för drift.',
        company_inactive: 'Bolaget är inte öppet för ändringar.',
        account_verified: 'Automationskontot har behörighet för drift och kommunikation i valt bolag.',
      }[check]}</p>
    </div>}
    <h3 className="font-semibold">Kontot för Ediel-automatiken</h3>
    <p>Kontot står för automatiska Ediel-åtgärder, till exempel hämtning av inkommande meddelanden och utskick från kön.</p>
    {edielIssue ? <p role="alert" className="font-semibold text-red-900">{issueText(edielIssue, 'Ediel-kontot', 'EDIEL_AUTOMATION_ACTOR_USER_ID')}</p>
      : <p>Ediel-kontot finns och är aktivt.</p>}
  </section>
}
