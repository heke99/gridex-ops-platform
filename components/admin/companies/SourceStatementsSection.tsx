import Link from 'next/link'
import type { ReactNode } from 'react'
import AdminDisclosurePanel from '@/components/admin/ui/AdminDisclosurePanel'
import CompanySettingsActionForm from '@/components/admin/companies/CompanySettingsActionForm'
import {
  decideBalanceRegistryExtractAction, decideSourceIssuerAction, registerBalanceAgreementAction, registerBalanceRegistryExtractAction, registerSourceIssuerAction, setSourceReviewerAction,
  submitOwnSourceStatementAction, withdrawSourceIssuerAction,
} from '@/app/admin/company-settings/source-statement-actions'
import { loadSourceStatementOverview, SOURCE_STATEMENT_RIGHTS, type SourceStatementOverview } from '@/lib/operations/sourceStatements'
import type { EdielEnvironment } from '@/lib/ediel/types'

type Person = { id: string; name: string }
type Props = { companyId: string; environment: EdielEnvironment; userId: string; permissions: readonly string[]; isPlatformAdmin: boolean; users: Person[] }

const FIELD = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm'
const LABEL = 'block text-sm font-semibold text-slate-800'
const BUTTON = 'w-fit rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'
const PANEL = 'mt-3 rounded-2xl border border-slate-200 p-3'
const day = (value: string | null) => (value ? new Date(value).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }) : 'tills vidare')
/** The stored end is the first moment after the last valid day. */
const lastDay = (value: string) => day(new Date(new Date(value).getTime() - 1).toISOString())
const REVIEW_LABEL: Record<string, string> = { 'ediel.source.review': 'Bolagets uppgifter och registerutdrag', 'ediel.network_registry.review': 'Nätägarens underlag' }

function Input({ label, name, type = 'text', required = true, hint, ...rest }: { label: string; name: string; type?: string; required?: boolean; hint?: string; pattern?: string }) {
  return <label className={LABEL}>{label}<input name={name} type={type} required={required} className={FIELD} {...rest} />{hint ? <span className="mt-1 block font-normal text-slate-600">{hint}</span> : null}</label>
}
const Document = ({ label }: { label: string }) => <label className={LABEL}>{label}<input name="document" type="file" accept="application/pdf" required className={FIELD} /></label>
const DocumentLink = ({ id, name }: { id: string; name: string }) => <a className="font-semibold text-emerald-800 underline" href={`/api/admin/source-statements/documents/${id}`} target="_blank" rel="noreferrer">{name}</a>

export default async function SourceStatementsSection({ companyId, environment, userId, permissions, isPlatformAdmin, users }: Props) {
  let view: SourceStatementOverview | null = null
  try { view = await loadSourceStatementOverview(companyId, environment) } catch (error) { console.error('[source-statements] overview failed', error) }
  const canWrite = SOURCE_STATEMENT_RIGHTS.every((permission) => permissions.includes(permission))
  const personName = (id: string | null) => users.find((user) => user.id === id)?.name ?? 'Tidigare användare'
  const hidden = <><input type="hidden" name="company_id" value={companyId} /><input type="hidden" name="environment" value={environment} /></>
  const now = new Date().toISOString()

  const decision = (kind: 'registration_id' | 'extract_id', id: string, blocked: boolean, right: string): ReactNode => blocked
    ? <p className="mt-2 text-sm text-slate-600">Väntar på att en annan person godkänner.</p>
    : (
      <CompanySettingsActionForm action={kind === 'registration_id' ? decideSourceIssuerAction : decideBalanceRegistryExtractAction} canWrite={canWrite && permissions.includes(right)} className="mt-2 grid gap-2">
        {hidden}<input type="hidden" name={kind} value={id} />
        <label className={LABEL}>Beslut<select name="decision" required defaultValue="" className={FIELD}><option value="" disabled>Välj</option><option value="approve">Godkänn</option><option value="reject">Avslå</option></select></label>
        <Input label="Vad har du kontrollerat?" name="reason" />
        <button className={BUTTON}>Spara beslut</button>
      </CompanySettingsActionForm>
    )

  return (
    <section id="underlag-leverantorsbyten" aria-labelledby="underlag-rubrik" className="scroll-mt-48 rounded-2xl border border-slate-200 bg-white p-4 lg:scroll-mt-32">
      <h2 id="underlag-rubrik" className="text-lg font-semibold text-slate-950">Underlag för leverantörsbyten</h2>
      <p className="mt-1 text-sm text-slate-700">
        Innan ett byte skickas till nätägaren måste bolaget ange mätmetod, balansansvarig och kundens uppgifter för avtalet.
        En behörig person lämnar uppgifterna och en annan person granskar dem.
      </p>
      <p className="mt-2 text-sm text-slate-700">
        Miljö: <strong>{environment === 'production' ? 'Produktion' : 'Test'}</strong>{' · '}
        <Link className="font-semibold text-emerald-800 underline" href={environment === 'production' ? '/admin/company-settings?miljo=test#underlag-leverantorsbyten' : '/admin/company-settings#underlag-leverantorsbyten'}>
          Visa {environment === 'production' ? 'test' : 'produktion'}
        </Link>
      </p>
      {!canWrite ? <p className="mt-2 text-sm text-slate-600">Du kan se underlagen. För att lämna eller granska krävs behörighet att skriva kommunikation, kunder och avtal i bolaget.</p> : null}
      {!view ? <p role="alert" className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">Underlagen kunde inte läsas. Läs om sidan.</p> : (
        <>
          <AdminDisclosurePanel id="underlag-granskare" title={`1. Granskare (${view.reviewers.length})`} className={PANEL} defaultOpen={view.reviewers.length === 0}>
            {view.reviewers.length === 0 ? <p className="text-sm text-amber-900">Ingen granskare är utsedd. Plattformens administratör utser en person som inte själv lämnar uppgifterna.</p> : (
              <ul className="space-y-1 text-sm">{view.reviewers.map((row) => <li key={`${row.userId}${row.permission}`}>{personName(row.userId)}: {REVIEW_LABEL[row.permission]}</li>)}</ul>
            )}
            <p className="mt-2 text-sm text-amber-900">Tas granskarens behörighet bort slutar alla uppgifter som granskaren har godkänt att gälla. De måste då lämnas och granskas på nytt.</p>
            {isPlatformAdmin ? (
              <CompanySettingsActionForm action={setSourceReviewerAction} canWrite className="mt-3 grid gap-2">
                {hidden}
                <label className={LABEL}>Person<select name="user_id" required defaultValue="" className={FIELD}><option value="" disabled>Välj</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>
                <label className={LABEL}>Får granska<select name="permission" className={FIELD}>{Object.entries(REVIEW_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
                <label className={LABEL}>Ändring<select name="grant" className={FIELD}><option value="yes">Ge behörighet</option><option value="no">Ta bort behörighet</option></select></label>
                <Input label="Varför?" name="reason" />
                <button className={BUTTON}>Spara granskare</button>
              </CompanySettingsActionForm>
            ) : null}
          </AdminDisclosurePanel>

          <AdminDisclosurePanel id="underlag-utfardare" title="2. Behörig utfärdare" className={PANEL}>
            <p className="text-sm text-slate-700">Personen som får lämna bolagets uppgifter. Ladda upp bemyndigandet, undertecknat av firmatecknaren. En annan person godkänner.</p>
            {view.issuers.filter((row) => row.purpose === 'own_statements').map((row) => (
              <div key={row.id} className="mt-3 rounded-xl border border-slate-200 p-3 text-sm">
                <p><strong>{personName(row.representativeUserId)}</strong> · {row.authorityReference} · {day(row.validFrom)}–{lastDay(row.validTo)} · <DocumentLink id={row.id} name={row.documentName} /></p>
                <p>{row.withdrawnAt ? 'Återkallad' : row.approved === null ? 'Väntar på godkännande' : row.approved ? row.validTo <= now ? 'Giltighetstiden har passerat' : `Godkänd av ${personName(row.decidedBy)}` : `Avslagen: ${row.reason}`}</p>
                {row.approved === null ? decision('registration_id', row.id, row.registeredBy === userId || row.representativeUserId === userId, 'ediel.source.review') : null}
                {row.approved && !row.withdrawnAt ? (
                  <CompanySettingsActionForm action={withdrawSourceIssuerAction} canWrite={canWrite} className="mt-2 grid gap-2">
                    {hidden}<input type="hidden" name="registration_id" value={row.id} /><Input label="Varför återkallas bemyndigandet?" name="reason" hint="Uppgifter som lämnats med det slutar också gälla." /><button className={BUTTON}>Återkalla</button>
                  </CompanySettingsActionForm>
                ) : null}
              </div>
            ))}
            <CompanySettingsActionForm action={registerSourceIssuerAction} canWrite={canWrite} className="mt-3 grid gap-2">
              {hidden}<input type="hidden" name="purpose" value="own_statements" />
              <label className={LABEL}>Person<select name="representative_user_id" required defaultValue="" className={FIELD}><option value="" disabled>Välj</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>
              <Input label="Bemyndigandets referens" name="authority_reference" /><Input label="Gäller från" name="valid_from" type="date" /><Input label="Gäller till och med" name="valid_to" type="date" /><Document label="Bemyndigandet (pdf)" />
              <button className={BUTTON}>Registrera utfärdare</button>
            </CompanySettingsActionForm>
          </AdminDisclosurePanel>

          <AdminDisclosurePanel id="underlag-balansansvarig" title="3. Balansansvarig" className={PANEL}>
            <h3 className="text-sm font-semibold">Bolagets avtal med den balansansvariga</h3>
            <ul className="mt-1 space-y-1 text-sm">{view.balanceAgreements.map((row) => <li key={row.id}>Ediel-ID {row.brpEdielId} · {row.reference} · {day(row.validFrom)}–{day(row.validTo)} · <DocumentLink id={row.id} name={row.documentName} /></li>)}</ul>
            <CompanySettingsActionForm action={registerBalanceAgreementAction} canWrite={canWrite} className="mt-3 grid gap-2">
              {hidden}<Input label="Den balansansvarigas Ediel-ID" name="brp_ediel_id" pattern="[0-9]{5}" /><Input label="Avtalets referens" name="reference" /><Input label="Gäller från" name="valid_from" type="date" /><Input label="Gäller till och med" name="valid_to" type="date" required={false} hint="Lämna tomt om avtalet gäller tills vidare." /><Document label="Avtalet (pdf)" />
              <button className={BUTTON}>Registrera avtal</button>
            </CompanySettingsActionForm>
            <h3 className="mt-5 text-sm font-semibold">Utdrag ur Ediels aktörsregister</h3>
            <p className="text-sm text-slate-700">Utdraget ska visa att aktören är balansansvarig och vilken nätägare som har nätområdet. Hämta det från Svenska kraftnäts Edielportal.</p>
            {view.registryExtracts.map((row) => (
              <div key={row.id} className="mt-2 rounded-xl border border-slate-200 p-3 text-sm">
                <p>Ediel-ID {row.brpEdielId} · {row.networks.map((network) => network.gridAreaCode).join(', ')} · {row.registryVersion} · <DocumentLink id={row.id} name={row.documentName} /></p>
                <p>{row.approved === null ? 'Väntar på godkännande' : row.approved ? 'Godkänt' : 'Avslaget'}</p>
                {row.approved === null ? decision('extract_id', row.id, row.registeredBy === userId, 'ediel.source.review') : null}
              </div>
            ))}
            <CompanySettingsActionForm action={registerBalanceRegistryExtractAction} canWrite={canWrite} className="mt-3 grid gap-2">
              {hidden}<Input label="Den balansansvarigas Ediel-ID" name="brp_ediel_id" pattern="[0-9]{5}" /><Input label="Källa" name="source_reference" /><Input label="Registrets version eller datum" name="registry_version" />
              <fieldset className={LABEL}><legend>Nätområden</legend>{view.networks.length === 0 ? <p className="font-normal">Bolaget har inga mätpunkter med kontrollerad nätägare ännu.</p> : view.networks.map((network) => <label key={`${network.edielId}${network.gridAreaCode}`} className="mt-1 flex items-center gap-2 font-normal"><input type="checkbox" name="grid_areas" value={network.gridAreaCode} className="!w-auto" />{network.gridAreaCode} · {network.name}</label>)}</fieldset>
              <Document label="Registerutdraget (pdf)" /><button className={BUTTON}>Registrera utdrag</button>
            </CompanySettingsActionForm>
          </AdminDisclosurePanel>

          <AdminDisclosurePanel id="underlag-nataegare" title="4. Nätägarens underlag" className={PANEL}>
            <p className="text-sm text-slate-700">Uppgiften om nätägaren måste komma från nätägaren: ett daterat original, en nyckel och ett kvitto. Systemet skapar dem aldrig och kan inte kontrollera att de kommer från nätägaren. Det intygar två personer i bolaget utifrån nätägarens handling: den som registrerar nyckeln och den som godkänner den. Registrera nyckeln här och ladda sedan upp originalet och kvittot under <Link className="font-semibold text-emerald-800 underline" href="/admin/ediel/network-registry-sources">Nätregister</Link>.</p>
            <ul className="mt-2 space-y-1 text-sm">{view.networks.map((network) => <li key={`${network.edielId}${network.gridAreaCode}`}>{network.name} ({network.gridAreaCode}): {network.registrySourceCurrent ? 'underlaget gäller' : 'underlag saknas eller har gått ut'}</li>)}</ul>
            {view.issuers.filter((row) => row.purpose === 'network_registry').map((row) => (
              <div key={row.id} className="mt-3 rounded-xl border border-slate-200 p-3 text-sm">
                <p><strong>{row.networkName}</strong> · {row.authorityReference} · {day(row.validFrom)}–{lastDay(row.validTo)} · <DocumentLink id={row.id} name={row.documentName} /></p>
                <p>{row.withdrawnAt ? 'Återkallad' : row.approved === null ? 'Väntar på godkännande' : row.approved ? `Intygat av två personer i bolaget utifrån nätägarens handling: registrerat av ${personName(row.registeredBy)}, godkänt av ${personName(row.decidedBy)}` : `Avslagen: ${row.reason}`}</p>
                {row.approved && !row.withdrawnAt ? <p className="break-all text-slate-600">Nyckelreferens: {row.networkKeyId}<br />Behörighetsreferens: {row.networkRepresentationId}</p> : null}
                {row.approved === null ? <><p>Registrerat av {personName(row.registeredBy)}. Den som godkänner intygar att nyckeln och handlingen kommer från nätägaren.</p>{decision('registration_id', row.id, row.registeredBy === userId, 'ediel.network_registry.review')}</> : null}
              </div>
            ))}
            <CompanySettingsActionForm action={registerSourceIssuerAction} canWrite={canWrite} className="mt-3 grid gap-2">
              {hidden}<input type="hidden" name="purpose" value="network_registry" />
              <label className={LABEL}>Nätägare<select name="network_actor_id" required defaultValue="" className={FIELD}><option value="" disabled>Välj</option>{[...new Map(view.networks.map((network) => [network.actorId, network])).values()].map((network) => <option key={network.actorId} value={network.actorId}>{network.name}</option>)}</select></label>
              <label className={LABEL}>Nyckeln från nätägaren (hexadecimal)<input name="received_key" type="password" autoComplete="off" required className={FIELD} /></label>
              <Input label="Registerversion enligt nätägaren" name="registry_version" /><Input label="Referens till nätägarens behörighetshandling" name="authority_reference" /><Input label="Gäller från" name="valid_from" type="date" /><Input label="Gäller till och med" name="valid_to" type="date" /><Document label="Nätägarens behörighetshandling (pdf)" />
              <button className={BUTTON}>Registrera nätägarens nyckel</button>
            </CompanySettingsActionForm>
          </AdminDisclosurePanel>

          <AdminDisclosurePanel id="underlag-avtal" title={`5. Avtal som väntar på byte (${view.contracts.length})`} className={PANEL} defaultOpen>
            {view.contracts.length === 0 ? <p className="text-sm text-slate-700">Inga byten väntar på underlag.</p> : view.contracts.map((contract) => {
              const rows = [
                { kind: 'requested_method', label: 'Mätmetod', state: contract.requestedMethod, artifact: contract.requestedMethodArtifactId, review: 'contract-originals' },
                { kind: 'customer_masterdata', label: 'Kundens uppgifter', state: contract.customerMasterdata, artifact: contract.customerMasterdataArtifactId, review: 'contract-originals' },
                { kind: 'balance_responsible', label: 'Balansansvarig', state: contract.balanceResponsible, artifact: contract.balanceResponsibleArtifactId, review: 'signed-brp-declarations' },
              ] as const
              return (
                <div key={contract.contractId} className="mt-3 rounded-xl border border-slate-200 p-3 text-sm">
                  <p className="font-semibold">Avtal {contract.contractNumber ?? 'utan nummer'} · <Link className="text-emerald-800 underline" href={`/admin/customers/${contract.customerId}`}>kund {contract.customerNumber ?? 'utan nummer'}</Link> · start {contract.startDate ?? 'saknas'}</p>
                  {rows.map((row) => (
                    <div key={row.kind} className="mt-2 border-t border-slate-100 pt-2">
                      <p>{row.label}: {row.state === 'reviewed' ? `lämnad och granskad${row.artifact ? '. En ny uppgift väntar på granskning. ' : ''}` : row.state === 'waiting' ? 'väntar på granskning. ' : 'saknas'}{row.artifact ? <Link className="font-semibold text-emerald-800 underline" href={`/admin/ediel/${row.review}?artifactId=${row.artifact}`}>Granska</Link> : null}</p>
                      {row.artifact ? null : (
                        <details className="mt-1"><summary className="cursor-pointer font-semibold">{row.state === 'reviewed' ? 'Lämna en ny uppgift' : 'Lämna uppgiften'}</summary>
                          <CompanySettingsActionForm action={submitOwnSourceStatementAction} canWrite={canWrite} className="mt-2 grid gap-2">
                            {hidden}<input type="hidden" name="contract_id" value={contract.contractId} /><input type="hidden" name="kind" value={row.kind} /><input type="hidden" name="start_date" value={contract.startDate ?? ''} />
                            {row.kind === 'requested_method' ? <label className={LABEL}>Mätmetod enligt avtalet<select name="requested_method" required defaultValue="" className={FIELD}><option value="" disabled>Välj</option><option value="Z04">Avtalet kräver kvartsvärden</option><option value="Z03">Avtalet ställer inget krav, nätägaren avgör</option></select></label> : null}
                            {row.kind === 'customer_masterdata' ? <p>Namn, person- eller organisationsnummer och registrerad adress hämtas från kundkortet. Kontrollera dem där först.</p> : null}
                            {row.kind === 'customer_masterdata' && row.state === 'reviewed' ? <label className="flex items-center gap-2"><input type="checkbox" name="replace_previous" value="yes" className="!w-auto" />Den nya uppgiften ersätter den tidigare. Den tidigare gäller tills den nya har granskats och godkänts.</label> : null}
                            {row.kind === 'balance_responsible' ? <p>Hämtas från bolagets registrerade balansavtal som gäller på startdagen.</p> : null}
                            <label className="flex items-center gap-2"><input type="checkbox" name="attest" value="yes" required className="!w-auto" />Jag intygar för bolagets räkning att uppgiften är riktig enligt avtalet.</label>
                            <button className={BUTTON}>Lämna uppgiften</button>
                          </CompanySettingsActionForm>
                        </details>
                      )}
                    </div>
                  ))}
                </div>
              )
            })}
          </AdminDisclosurePanel>
        </>
      )}
    </section>
  )
}
