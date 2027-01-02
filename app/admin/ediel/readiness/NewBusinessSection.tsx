import { adminProblem } from '@/lib/admin/adminProblem'
import 'server-only'
import { edielSmtpConfig } from '@/lib/ediel/mailReadiness'
import { chooseEdielSmtpFrom, mailboxRelayPolicy, selectRelaySender } from '@/lib/ediel/transport/smtpFromMailbox'
import { approvePortalStatusAction, markTestCompanyAction, registerPortalStatusAction, savePortalSystemAction, setNewBusinessGateAction, unmarkTestCompanyAction } from './newBusinessActions'
import { PORTAL_FEEDBACK, type MessageFamily, type NewBusinessCompany, type NewBusinessFamily, type NewBusinessOverview, type TestCompanies } from '@/lib/tenant/edielPortalStatus'
import { formatAdminDateTime } from '@/lib/ui/format'

const FIELD = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900'
const LABEL = 'text-sm font-semibold text-slate-900'
const BUTTON = 'rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white'
const FAMILIES: readonly MessageFamily[] = ['PRODAT', 'UTILTS']
const ROLE = { supplier: 'elhandlare', esco: 'energitjänst' } as const
const FAMILY = { PRODAT: 'Avtalsärenden (nya affärer)', UTILTS: 'Mätvärden E66' } as const
const STATUS: Readonly<Record<string, string>> = { approved: 'Godkänd', under_test: 'Under test', not_approved: 'Ej godkänd' }
const TONE: Readonly<Record<string, string>> = {
  approved: 'border-emerald-200 bg-emerald-50 text-emerald-900', under_test: 'border-amber-200 bg-amber-50 text-amber-900', not_approved: 'border-red-200 bg-red-50 text-red-900',
}
const MISSING: Readonly<Record<string, string>> = {
  portal_approved_with_evidence: 'portalens status Godkänd med bevis',
  portal_approved_with_evidence_after_change: 'ett nytt bevis på Godkänd, daterat efter ändringen',
  super_admin_approval: 'godkännande av en superadmin',
  production_identity: 'entydiga uppgifter i drift',
}
// Spärren på elavtal frågar alltid efter elhandel. Därför har varje bolag en sådan rad.
const SUPPLIER_ROW = 'Raden för elhandlare gäller elavtal: nya avtal, uppsägningar och hävningar. Den visas även för bolag som bara har energitjänst.'
const IDENTITY = [
  ['legalEdielId', 'Bolagets Ediel-id'], ['unbEdielId', 'Id i UNB'], ['transportAgentEdielId', 'Ombudets Ediel-id'],
  ['edielAddress', 'Ediel-adress'], ['systemName', 'System'], ['systemVersion', 'Version'],
] as const
const identityLabel = (key: string) => IDENTITY.find(([name]) => name === key)?.[1] ?? key
const companyLabel = (company: NewBusinessCompany) => `${company.companyName ?? company.companyId} · ${ROLE[company.actorRole]}`

function Evidence({ reference }: { reference: string }) {
  return /^https:\/\//i.test(reference)
    ? <a href={reference} target="_blank" rel="noopener noreferrer" className="break-all underline">{reference}</a>
    : <span className="break-all">{reference}</span>
}

// Samma enkla adress eller visningsnamn med adress som mail_address_v1.
// Visa aldrig andra delar av ett SMTP-huvud eller en lista med flera adresser.
function senderAddress(value: string | null | undefined): string | null {
  if (!value || /[\r\n]/.test(value)) return null
  const text = value.trim().toLowerCase()
  const address = /^(?:"[^"]*"\s*|[^"<>@,;]*)<([^<>@,;]+@[^<>@,;]+)>$/.exec(text)?.[1]?.trim() ?? text
  return /^[^\s"<>@,;]+@[^\s"<>@,;]+$/.test(address) ? address : null
}

function SenderComparison({ company, family }: { company: NewBusinessCompany; family: NewBusinessFamily }) {
  if (family.portalStatus !== 'approved') return null
  const approved = senderAddress(family.evidence?.edielAddress)
  if (!approved) return <p className="mt-2">Det går inte att läsa den godkända adressen i portalbeviset.</p>

  // current_portal_identity_v1 har redan valt bolagets aktiva produktionsadresser,
  // eller de delade när bolaget saknar egna. Bara den valda adressen jämförs.
  const { from, user } = edielSmtpConfig()
  const message = { company_id: company.companyId, environment: 'production' }
  const mailboxes = (company.current.edielAddresses ?? []).map(email_address => ({ company_id: company.companyId, email_address }))
  const candidate = chooseEdielSmtpFrom(message, mailboxes, from)
  const actual = from && senderAddress(selectRelaySender(candidate, from, mailboxRelayPolicy(user)).from)
  if (!actual) return <p className="mt-2">Det går inte att avgöra avsändaradressen i drift.</p>
  if (actual === approved) return null

  return (
    <div role="status" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
      <p className="font-semibold">Avsändaradressen skiljer sig från den som Edielportalen har godkänt.</p>
      <p className="mt-1 break-all">För vanliga utskick utan särskilt vald avsändare används <strong>{actual}</strong>. Portalen har godkänt <strong>{approved}</strong>.</p>
    </div>
  )
}

function Family({ company, family, name, mayApprove }: { company: NewBusinessCompany; family: NewBusinessFamily; name: MessageFamily; mayApprove: boolean }) {
  const { decision } = family
  const waiting = family.portalStatus === 'approved' && !family.approvedBy && (decision.reasonCode === 'super_admin_approval_missing' || decision.basis === 'attested')
  return (
    <div className={`rounded-2xl border p-4 text-sm ${TONE[decision.status ?? 'not_approved']}`}>
      <p className="font-bold">{FAMILY[name]}: {STATUS[decision.status ?? 'not_approved']}</p>
      <p className="mt-1">{decision.message}</p>
      <SenderComparison company={company} family={family} />
      {decision.missing.length > 0 ? <p className="mt-1">Saknas: {decision.missing.map((code) => MISSING[code] ?? code).join(', ')}.</p> : null}
      {decision.differs.length > 0 ? <p className="mt-1">Stämmer inte med beviset: {decision.differs.map(identityLabel).join(', ')}.</p> : null}
      {decision.unresolved.length > 0 ? <p className="mt-1">Går inte att avgöra i drift: {decision.unresolved.map(identityLabel).join(', ')}.</p> : null}
      {decision.evidenceAfter && decision.status === 'under_test' ? <p className="mt-1">Beviset måste vara nyare än {formatAdminDateTime(decision.evidenceAfter)}.</p> : null}
      {decision.deadlineAt ? <p className="mt-1 font-semibold">Godkänt senast: {formatAdminDateTime(decision.deadlineAt)}.</p> : null}
      {family.portalStatus ? (
        <dl className="mt-3 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
          <dt>Portalen</dt><dd>{STATUS[family.portalStatus]}, {formatAdminDateTime(family.portalStatusAt)}</dd>
          <dt>Bevis</dt><dd>{family.evidenceReference ? <Evidence reference={family.evidenceReference} /> : '—'}</dd>
          {IDENTITY.map(([key, label]) => <div key={key} className="contents"><dt>{label}</dt><dd>{family.evidence?.[key] ?? '—'}</dd></div>)}
          <dt>Registrerat av</dt><dd>{family.registeredByName ?? family.registeredBy ?? '—'}, {formatAdminDateTime(family.registeredAt)}</dd>
          <dt>Godkänt av</dt><dd>{family.approvedBy ? `${family.approvedByName ?? family.approvedBy}, ${formatAdminDateTime(family.approvedAt)}` : '—'}</dd>
        </dl>
      ) : null}
      {waiting && !mayApprove ? <p className="mt-3 font-semibold">En superadmin måste godkänna beviset.</p> : null}
      {waiting && mayApprove && family.registeredAt ? (
        <form action={approvePortalStatusAction} className="mt-3">
          <input type="hidden" name="companyId" value={company.companyId} />
          <input type="hidden" name="actorRole" value={company.actorRole} />
          <input type="hidden" name="messageFamily" value={name} />
          <input type="hidden" name="evidenceRegisteredAt" value={family.registeredAt} />
          <p className="mb-2">Datumet {formatAdminDateTime(family.portalStatusAt)} är angivet av {family.registeredByName ?? 'den som registrerade'}. Kontrollera det mot beviset innan du godkänner.</p>
          <button className={BUTTON}>Godkänn beviset</button>
        </form>
      ) : null}
    </div>
  )
}

/** Bolagen som spärren inte stoppar, vem som markerade dem och historiken. */
function TestCompaniesBlock({ test }: { test: TestCompanies | null }) {
  if (test === null) return <p role="alert" className="text-sm font-semibold text-red-800">{adminProblem('GX-EDIEL-D103', 'Uppgifterna om testbolag kunde inte läsas.')}</p>
  const active = test.marks.filter((mark) => !mark.removedAt), ended = test.marks.filter((mark) => mark.removedAt)
  return (
    <div className="space-y-3">
      <h3 className="text-lg font-black text-slate-950">Testbolag som spärren inte stoppar</h3>
      <p className="text-sm text-slate-700">Bara en superadmin kan markera ett testbolag. Får bolaget uppgifter för produktion stoppas det igen, även om det är markerat.</p>
      {active.length === 0 ? <p className="text-sm text-slate-700">Inget bolag är markerat som testbolag.</p> : null}
      {active.map((mark) => (
        <article key={mark.id} className="rounded-2xl border border-slate-200 p-4 text-sm text-slate-900">
          <h4 className="font-bold">{mark.companyName ?? mark.companyId}</h4>
          <p className="mt-1">Markerat av {mark.markedByName ?? 'okänd person'}, {formatAdminDateTime(mark.markedAt)}: {mark.reason}</p>
          {mark.exempt ? null : <p className="mt-1 font-semibold text-red-800">Markeringen gäller inte. Bolaget har uppgifter för produktion och stoppas.</p>}
          {test.mayMark ? (
            <form action={unmarkTestCompanyAction} className="mt-3">
              <input type="hidden" name="companyId" value={mark.companyId} />
              <input type="hidden" name="markId" value={mark.id} />
              <button className={BUTTON} aria-label={`Ta bort markeringen för ${mark.companyName ?? mark.companyId}`}>Ta bort markeringen</button>
            </form>
          ) : null}
        </article>
      ))}
      {test.mayMark && test.candidates.length > 0 ? (
        <form action={markTestCompanyAction} className="grid gap-3 rounded-2xl border border-slate-200 p-4 md:grid-cols-2">
          <label className={LABEL}>Bolag<select name="companyId" required defaultValue="" className={FIELD}>
            <option value="" disabled>Välj bolag</option>
            {test.candidates.map((company) => <option key={company.companyId} value={company.companyId}>{company.companyName ?? company.companyId}</option>)}
          </select></label>
          <label className={LABEL}>Varför är det ett testbolag?<input name="reason" required minLength={5} maxLength={500} className={FIELD} /></label>
          <div><button className={BUTTON}>Markera som testbolag</button></div>
        </form>
      ) : null}
      {ended.length > 0 ? (
        <details className="text-sm text-slate-700">
          <summary>Borttagna markeringar</summary>
          <ul className="mt-2 space-y-1">
            {ended.map((mark) => <li key={mark.id}>{mark.companyName ?? mark.companyId}: markerat av {mark.markedByName ?? 'okänd person'}, {formatAdminDateTime(mark.markedAt)} ({mark.reason}). Borttaget av {mark.removedByName ?? 'okänd person'}, {formatAdminDateTime(mark.removedAt)}.</li>)}
          </ul>
        </details>
      ) : null}
    </div>
  )
}

/** NY.68: om bolagen får göra nya affärer, vad som saknas, och spärren som administratören slår på. */
export default function NewBusinessSection({ overview, testCompanies, feedback }: { overview: NewBusinessOverview | null; testCompanies: TestCompanies | null; feedback: string | null }) {
  const message = feedback && Object.hasOwn(PORTAL_FEEDBACK, feedback) ? PORTAL_FEEDBACK[feedback] : null
  const enabled = overview?.settings.enforcementEnabled === true
  const stopped = (overview?.companies ?? []).filter((company) => company.families[0].decision.outcome !== 'tillåt')
  const stoppedCompanies = [...new Map(stopped.map((company) => [company.companyId, company])).values()]
  return (
    <section id="nya-affarer" aria-labelledby="nya-affarer-rubrik" className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <div>
        <h2 id="nya-affarer-rubrik" className="text-xl font-black text-slate-950">Får bolaget göra nya affärer?</h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
          Ett bolag är godkänt när Edielportalen visar Godkänd, beviset är registrerat och en superadmin har godkänt det, eller när en superadmin har intygat testerna på bolagets sida för produktionssättning. Ändras ombud, Ediel-adress, id i UNB, system eller version sätts Under test automatiskt.
        </p>
      </div>
      {message ? <p role="status" className="text-sm font-semibold text-slate-900">{message}</p> : null}
      {overview === null ? <p role="alert" className="text-sm font-semibold text-red-800">{adminProblem('GX-EDIEL-D104', 'Uppgifterna kunde inte läsas.')}</p> : (
        <>
          <div className={`rounded-2xl border p-4 text-sm ${enabled ? TONE.approved : TONE.not_approved}`}>
            <p role={enabled ? undefined : 'alert'} className="font-bold">{enabled ? 'Spärren är på.' : 'Spärren är av. Nya affärer stoppas inte, även om bolaget inte är godkänt.'}</p>
            {overview.settings.changedAt ? <p className="mt-1">Ändrad {formatAdminDateTime(overview.settings.changedAt)}: {overview.settings.reason}</p> : null}
            <p className="mt-1">Spärren gäller Z03, Z08, Z09, Z13 och Z18 i drift. Kvittenser, felsvar för mätvärden och trafik till testsystemet 91100 stoppas aldrig. Ett stoppat meddelande ligger kvar i utkorgen med orsaken.</p>
            <form action={setNewBusinessGateAction} className="mt-4 space-y-3">
              <input type="hidden" name="enabled" value={enabled ? 'false' : 'true'} />
              {!enabled && stoppedCompanies.length > 0 ? (
                <fieldset className="space-y-2">
                  <legend className="font-semibold">De här bolagen stoppas när spärren slås på. Bekräfta varje bolag.</legend>
                  <p>{SUPPLIER_ROW}</p>
                  {stoppedCompanies.map((company) => (
                    <label key={company.companyId} className="flex items-start gap-2">
                      <input type="checkbox" name="acknowledgedCompanyIds" value={company.companyId} required className="mt-1" />
                      <span>{company.companyName ?? company.companyId}: {stopped.filter((row) => row.companyId === company.companyId).map((row) => `${ROLE[row.actorRole]}, ${row.families[0].decision.message}`).join(' ')}</span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              {!enabled ? <p className="font-semibold">Jämför först adressen som mejlen verkligen sänds från med Ediel-adressen i Edielportalen. Är de olika stoppas alla nya affärer när spärren är på.</p> : null}
              <label className={`block ${LABEL}`}>Varför<input name="reason" required minLength={5} maxLength={500} className={FIELD} /></label>
              <button className={BUTTON}>{enabled ? 'Slå av spärren' : 'Slå på spärren'}</button>
            </form>
          </div>

          <TestCompaniesBlock test={testCompanies} />

          <div>
            <h3 className="text-lg font-black text-slate-950">System och version i Edielportalen</h3>
            <p className="mt-1 text-sm text-slate-700">Ange det som är registrerat i portalen. En driftsättning ändrar det inte. En ändring här sätter Under test för alla bolag som har ett bevis för meddelandetypen. Byter du system krävs både ett nytt systemtest (TGT) och ett nytt aktörstest (AGT).</p>
            <div className="mt-3 grid gap-4 lg:grid-cols-2">
              {FAMILIES.map((name) => (
                <form key={name} action={savePortalSystemAction} className="grid gap-3 rounded-2xl border border-slate-200 p-4 sm:grid-cols-2">
                  <input type="hidden" name="messageFamily" value={name} />
                  <label className={LABEL}>System, {name}<input name="systemName" required maxLength={200} defaultValue={overview.settings.systems[name].name ?? ''} className={FIELD} /></label>
                  <label className={LABEL}>Version, {name}<input name="systemVersion" required maxLength={100} defaultValue={overview.settings.systems[name].version ?? ''} className={FIELD} /></label>
                  {(overview.settings.attested?.[name] ?? 0) > 0 ? (
                    <p className="text-sm font-semibold text-amber-900 sm:col-span-2">
                      {overview.settings.attested![name] === 1 ? 'Ett intyg från superadmin gäller' : `${overview.settings.attested![name]} intyg från superadmin gäller`} det här systemet och den här versionen. Ändrar du något av dem avslutas {overview.settings.attested![name] === 1 ? 'det' : 'alla'}, och varje bolag måste godkännas igen.
                    </p>
                  ) : null}
                  <div><button className={BUTTON}>Spara {name}</button></div>
                </form>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-lg font-black text-slate-950">Registrera portalens status</h3>
            <p className="mt-1 text-sm text-slate-700">Skriv av det som Edielportalen visar. Vid Godkänd krävs alla uppgifter, och de jämförs med driften. Under test och Ej godkänd gäller direkt.</p>
            <form action={registerPortalStatusAction} className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <label className={LABEL}>Bolag och roll<select name="company" required defaultValue="" className={FIELD}>
                <option value="" disabled>Välj bolag</option>
                {overview.companies.map((company) => <option key={`${company.companyId}|${company.actorRole}`} value={`${company.companyId}|${company.actorRole}`}>{companyLabel(company)}</option>)}
              </select></label>
              <label className={LABEL}>Meddelandetyp<select name="messageFamily" required className={FIELD}>{FAMILIES.map((name) => <option key={name} value={name}>{FAMILY[name]}</option>)}</select></label>
              <label className={LABEL}>Portalens status<select name="portalStatus" required defaultValue="" className={FIELD}>
                <option value="" disabled>Välj status</option>
                {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              <label className={LABEL}>När portalen visade det (svensk tid)<input name="portalStatusAt" type="datetime-local" required className={FIELD} /></label>
              <label className={LABEL}>Länk till skärmbild eller fil<input name="evidenceReference" maxLength={500} className={FIELD} /></label>
              {IDENTITY.map(([key, label]) => (
                <label key={key} className={LABEL}>{label}{key === 'transportAgentEdielId' ? ' (tomt utan ombud)' : ''}<input name={key} maxLength={200} className={FIELD} /></label>
              ))}
              <div className="self-end"><button className={BUTTON}>Registrera</button></div>
            </form>
          </div>

          <div className="space-y-4">
            <h3 className="text-lg font-black text-slate-950">Status per bolag, roll och meddelandetyp</h3>
            <p className="text-sm text-slate-700">{SUPPLIER_ROW}</p>
            {overview.companies.length === 0 ? <p className="text-sm text-slate-700">Det finns bara testbolag.</p> : null}
            {overview.companies.map((company) => (
              <article key={`${company.companyId}|${company.actorRole}`} className="rounded-2xl border border-slate-200 p-4">
                <h4 className="font-bold text-slate-950">{companyLabel(company)}</h4>
                <p className="mt-1 break-words text-xs text-slate-700">
                  I drift nu: Ediel-id {company.current.legalEdielId ?? 'okänt'}, avsändarnummer för avtalsärenden {company.current.unbEdielIds?.join(', ') ?? 'okänt'}, ombud {company.current.transportAgentEdielId ?? ('transportAgentEdielId' in company.current ? 'inget' : 'okänt')}, Ediel-adress {company.current.edielAddresses?.join(', ') ?? 'okänd'}.
                </p>
                <div className="mt-3 grid gap-3 lg:grid-cols-2">
                  {FAMILIES.map((name, index) => <Family key={name} name={name} company={company} family={company.families[index]} mayApprove={overview.mayApprove} />)}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
