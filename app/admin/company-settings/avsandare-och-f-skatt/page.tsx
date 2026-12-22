import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import CompanySettingsActionForm from '@/components/admin/companies/CompanySettingsActionForm'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { readCompanyFTax } from '@/lib/tenant/companyFTax'
import { getCompanyEmailSettings, getEffectiveSender } from '@/lib/email/companyEmailSettings'
import { getCompanyDnsRecords } from '@/lib/email/dnsRecords'
import { DNS_RECORD_STATUS_LABEL, describeCompanySenderStatus, describeSenderInUse } from '@/lib/email/companySenderStatus'
import { CopyButton, CopyDnsRecordsButton } from '@/components/admin/email/CopyButtons'
import VerifiedSenderRequiredBanner from '@/components/admin/email/VerifiedSenderRequiredBanner'
import { isVerifiedSenderRequiredError } from '@/lib/email/verifiedSenderRule'
import { userFacingMessage } from '@/lib/http/userMessage'
import {
  checkCompanySenderVerificationAction,
  saveCompanyFTaxAction,
  saveCompanySenderAction,
  startCompanySenderVerificationAction,
} from './actions'

async function currentSender(companyId: string) {
  try {
    const sender = await getEffectiveSender(companyId, { audience: 'customer' })
    return { ...describeSenderInUse(sender), error: null }
  } catch (error) {
    return { from: null, kind: null, replyTo: null, error: isVerifiedSenderRequiredError(error) && error.message
      ? error.message
      : userFacingMessage(error, { fallback: 'Avsändaren kunde inte läsas.', context: 'sender-settings-page' }) }
  }
}

const STATUS_TONE: Record<string, string> = {
  not_started: 'border-slate-300 bg-white text-slate-800',
  pending_dns: 'border-amber-300 bg-amber-50 text-amber-950',
  verified: 'border-emerald-300 bg-emerald-50 text-emerald-950',
  failed: 'border-rose-300 bg-rose-50 text-rose-950',
  disabled: 'border-slate-300 bg-slate-100 text-slate-800',
}

const STATUS_SYMBOL: Record<string, string> = { not_started: '○', pending_dns: '…', verified: '✓', failed: '✕', disabled: '–' }

export const dynamic = 'force-dynamic'

/**
 * Owner decisions A and B (2026-12-19): the selected company's F-tax approval and, below, its own
 * customer-service sender. Same access as /admin/company-settings: the page key company.settings
 * to read, tenants.invite or users.write (or platform admin) to change. Only the selected company
 * is read or written; the actions check the posted company against the same guard.
 */
export default async function CompanySenderAndFTaxPage() {
  const context = await requireAdminPageKeyAccess('company.settings')
  const scope = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
  const companyId = scope.companyId
  const canWrite = scope.isPlatformAdmin || context.permissions.some((permission) => permission === 'tenants.invite' || permission === 'users.write')
  const fTax = companyId ? await readCompanyFTax(companyId) : null
  const fTaxChoice = fTax?.approved === true ? 'yes' : fTax?.approved === false ? 'no' : ''
  const [emailSettings, dnsRecords, sender] = companyId && fTax
    ? await Promise.all([getCompanyEmailSettings(companyId), getCompanyDnsRecords(companyId), currentSender(companyId)])
    : [null, [], null]
  const status = describeCompanySenderStatus(emailSettings, dnsRecords)

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Avsändare och F-skatt"
        subtitle="Bolagets egen kundtjänstavsändare för e-post och uppgiften om F-skatt på fakturor."
        userEmail={context.email}
      />
      <div className="min-w-0 space-y-4 p-4 lg:p-6">
        <Link href="/admin/company-settings" className="text-sm font-semibold text-emerald-800 hover:underline">
          ← Tillbaka till bolagsinställningar
        </Link>
        {!companyId || !fTax ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800 shadow-sm">
            Kontot saknar aktiv bolagskoppling. Välj ett bolag innan inställningarna kan visas.
          </section>
        ) : (
          <>
          <section id="avsandare" aria-labelledby="avsandare-rubrik" className="rounded-2xl border border-slate-200 bg-white p-4">
            <h2 id="avsandare-rubrik" className="text-lg font-semibold text-slate-950">Kundtjänstavsändare för e-post</h2>
            <p className="mt-1 text-sm text-slate-700">
              E-post till kunder skickas bara från bolagets egen avsändare på bolagets verifierade domän.
            </p>
            <p className="mt-2 rounded-2xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
              <strong>Tills domänen är verifierad</strong> skickas ingen e-post till kunderna – inte heller avtalsbekräftelser, ångermeddelanden
              eller andra juridiska utskick. Mejlen väntar och skickas automatiskt, äldst först, när domänen är verifierad. Juridiska och
              kritiska mejl får dessutom en uppgift om att skicka informationen per post. Plattformens avsändare används bara för interna
              mejl, till exempel testmejl till personalen; inställningen för plattformens avsändare gäller numera bara sådana mejl.
              E-post skickas aldrig från en adress som inte är verifierad.
            </p>
            <div className="mt-3">
              <VerifiedSenderRequiredBanner companyId={companyId} verificationHref="#avsandare-verifiering" />
            </div>
            <dl className="mt-3 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800 md:grid-cols-3">
              <div>
                <dt className="font-semibold">Domänstatus</dt>
                <dd data-status={status.key}>
                  <span className={`mr-2 inline-block rounded-full border px-2 py-0.5 text-xs font-bold ${STATUS_TONE[status.key]}`}>
                    <span aria-hidden="true">{STATUS_SYMBOL[status.key]} </span>{status.label}
                  </span>
                  {emailSettings?.domain ? <span className="font-mono text-xs">{emailSettings.domain}</span> : null}
                  <p className="mt-1 text-slate-700">{status.explanation}</p>
                </dd>
              </div>
              <div>
                <dt className="font-semibold">Avsändare som används nu</dt>
                <dd>
                  {sender?.from ? (<><span className="break-all font-mono text-xs">{sender.from}</span><br /><span className="text-slate-700">{sender.kind}</span></>) : (sender?.error ?? sender?.kind ?? '–')}
                </dd>
              </div>
              <div>
                <dt className="font-semibold">Svarsadress</dt>
                <dd className="break-all">{sender?.replyTo ?? 'Ingen svarsadress angiven'}</dd>
              </div>
            </dl>
            {status.reasons.length > 0 ? (
              <div role="alert" className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
                <p className="font-semibold">Därför misslyckades verifieringen</p>
                <ul className="mt-1 list-disc pl-5">
                  {status.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                </ul>
              </div>
            ) : null}

            <ol id="avsandare-verifiering" className="mt-4 space-y-4" aria-label="Så verifierar ni domänen">
              <li className="rounded-2xl border border-slate-200 p-3">
                <h3 className="text-base font-semibold text-slate-950">Steg 1. Ange domän och avsändare</h3>
                <p className="mt-1 text-sm text-slate-700">
                  Domänen är den del av e-postadressen som står efter @, till exempel <span className="font-mono">ertbolag.se</span>.
                  Avsändaradressen måste ligga på den domänen. Byter ni domän börjar verifieringen om.
                </p>
                <CompanySettingsActionForm action={saveCompanySenderAction} canWrite={canWrite} className="mt-3 grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
                  <input type="hidden" name="company_id" value={companyId} />
                  <label className="grid gap-1 text-sm font-medium text-slate-800">
                    Domän som verifieras
                    <input type="text" name="domain" defaultValue={emailSettings?.domain ?? ''} placeholder="ertbolag.se" autoComplete="off" aria-describedby="domain-hint" className="rounded-xl border border-slate-300 px-3 py-2" />
                    <span id="domain-hint" className="text-xs font-normal text-slate-600">Utan https:// och www.</span>
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-800">
                    Avsändaradress
                    <input type="email" name="sender_email" defaultValue={emailSettings?.sender_email ?? ''} placeholder="kundtjanst@ertbolag.se" className="rounded-xl border border-slate-300 px-3 py-2" />
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-800">
                    Avsändarnamn
                    <input type="text" name="sender_name" required maxLength={120} defaultValue={emailSettings?.sender_name ?? ''} className="rounded-xl border border-slate-300 px-3 py-2" />
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-800">
                    Svarsadress (reply-to)
                    <input type="email" name="reply_to_email" defaultValue={emailSettings?.reply_to_email ?? ''} className="rounded-xl border border-slate-300 px-3 py-2" />
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-800">
                    Kundtjänstens e-post
                    <input type="email" name="support_email" defaultValue={emailSettings?.support_email ?? ''} className="rounded-xl border border-slate-300 px-3 py-2" />
                  </label>
                  <div className="col-span-full">
                    <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Spara avsändare</button>
                  </div>
                </CompanySettingsActionForm>
              </li>

              <li className="rounded-2xl border border-slate-200 p-3">
                <h3 className="text-base font-semibold text-slate-950">Steg 2. Lägg in DNS-posterna hos er domänleverantör</h3>
                {!emailSettings?.domain ? (
                  <p className="mt-1 text-sm text-slate-700">Spara domänen i steg 1 först.</p>
                ) : dnsRecords.length === 0 ? (
                  <>
                    <p className="mt-1 text-sm text-slate-700">Hämta posterna som ska läggas in för <span className="font-mono">{emailSettings.domain}</span>.</p>
                    <CompanySettingsActionForm action={startCompanySenderVerificationAction} canWrite={canWrite} className="mt-2">
                      <input type="hidden" name="company_id" value={companyId} />
                      <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Visa DNS-poster</button>
                    </CompanySettingsActionForm>
                  </>
                ) : (
                  <>
                    <p className="mt-1 text-sm text-slate-700">
                      Logga in hos den som hanterar domänen (till exempel Loopia, One.com eller Binero) och skapa varje post nedan med exakt
                      den typ, det namn och det värde som visas. Använd kopieringsknapparna eller markera texten.
                    </p>
                    {dnsRecords.some((record) => record.record_type === 'TXT' && /^v=spf1\b/i.test(record.value.trim())) ? (
                      <p role="note" className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                        <strong>Finns det redan en SPF-post?</strong> Den är en TXT-post som börjar med <code className="font-mono text-xs">v=spf1</code>. Ett och samma namn får bara ha en
                        sådan post, annars kan även er vanliga e-post stoppas. Skapa då ingen ny. Lägg i stället till delen som börjar med{' '}
                        <code className="font-mono text-xs">include:</code> från värdet nedan i den post som finns, före slutet (till exempel <code className="font-mono text-xs">~all</code>).
                      </p>
                    ) : null}
                    <div className="mt-2"><CopyDnsRecordsButton records={dnsRecords.map((record) => ({ type: record.record_type, name: record.name, value: record.value, priority: record.priority }))} /></div>
                    <div className="mt-3 overflow-x-auto">
                      <table className="min-w-full text-left text-sm text-slate-800">
                        <caption className="sr-only">DNS-poster som ska läggas in för {emailSettings.domain}</caption>
                        <thead><tr><th scope="col" className="pr-3">Typ</th><th scope="col" className="pr-3">Namn</th><th scope="col" className="pr-3">Värde</th><th scope="col" className="pr-3">Prioritet</th><th scope="col">Status</th></tr></thead>
                        <tbody>
                          {dnsRecords.map((record) => (
                            <tr key={record.id} className="border-t border-slate-200 align-top">
                              <td className="py-2 pr-3 font-semibold">{record.record_type}</td>
                              <td className="py-2 pr-3">
                                <code className="block select-all break-all rounded bg-slate-100 px-1 font-mono text-xs">{record.name}</code>
                                <CopyButton value={record.name} label="Kopiera namn" ariaLabel={`Kopiera namnet för ${record.record_type}-posten ${record.name}`} />
                              </td>
                              <td className="py-2 pr-3">
                                <code className="block select-all break-all rounded bg-slate-100 px-1 font-mono text-xs">{record.value}</code>
                                <CopyButton value={record.value} label="Kopiera värde" ariaLabel={`Kopiera värdet för ${record.record_type}-posten ${record.name}`} />
                              </td>
                              <td className="py-2 pr-3">{record.priority ?? '–'}</td>
                              <td className="py-2">{DNS_RECORD_STATUS_LABEL[record.status] ?? record.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </li>

              <li className="rounded-2xl border border-slate-200 p-3">
                <h3 className="text-base font-semibold text-slate-950">Steg 3. Klicka på Kontrollera</h3>
                <p className="mt-1 text-sm text-slate-700">
                  Det kan ta från några minuter upp till ett dygn innan nya DNS-poster syns. Kontrollen görs av servern mot e-postleverantören;
                  först när den godkänner domänen används bolagets egen avsändare.
                </p>
                {emailSettings?.domain && dnsRecords.length > 0 ? (
                  <CompanySettingsActionForm action={checkCompanySenderVerificationAction} canWrite={canWrite} className="mt-2">
                    <input type="hidden" name="company_id" value={companyId} />
                    <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Kontrollera</button>
                  </CompanySettingsActionForm>
                ) : (
                  <p className="mt-2 text-sm text-slate-600">Knappen visas när DNS-posterna i steg 2 är framtagna.</p>
                )}
              </li>
            </ol>
          </section>
          <section id="f-skatt" className="rounded-2xl border border-slate-200 bg-white p-4">
            <h2 className="text-lg font-semibold text-slate-950">F-skatt</h2>
            <p className="mt-1 text-sm text-slate-700">
              Skrivs ut som ”Godkänd för F-skatt” i säljaruppgifterna på fakturor som skickas via Capway när bolaget är godkänt.
              Inte angivet betyder att Capway-anslutningens tidigare inställning används tills uppgiften fylls i.
            </p>
            {fTax.legalCompanyId ? (
              <p className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                Arbetsytan visar det juridiska bolagets uppgift: <strong>{fTaxChoice === 'yes' ? 'Godkänd för F-skatt' : fTaxChoice === 'no' ? 'Inte godkänd' : 'Inte angivet'}</strong>.
                Ändra den på det juridiska bolaget.
              </p>
            ) : (
              <CompanySettingsActionForm action={saveCompanyFTaxAction} canWrite={canWrite} className="mt-4 grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3">
                <input type="hidden" name="company_id" value={companyId} />
                <label className="grid gap-1 text-sm font-medium text-slate-800">
                  Godkänd för F-skatt
                  <select name="f_tax_approved" defaultValue={fTaxChoice} className="rounded-xl border border-slate-300 px-3 py-2">
                    <option value="">Inte angivet</option>
                    <option value="yes">Ja</option>
                    <option value="no">Nej</option>
                  </select>
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-800">
                  Godkänd från/kontrollerad (valfritt)
                  <input type="date" name="f_tax_approved_on" defaultValue={fTax.approvedOn ?? ''} className="rounded-xl border border-slate-300 px-3 py-2" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-800">
                  Verifieringsanteckning (valfritt)
                  <input type="text" name="f_tax_verification_note" maxLength={500} defaultValue={fTax.note ?? ''}
                    placeholder="t.ex. Kontrollerad mot Skatteverket" className="rounded-xl border border-slate-300 px-3 py-2" />
                </label>
                <div className="col-span-full">
                  <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Spara F-skatt</button>
                </div>
              </CompanySettingsActionForm>
            )}
          </section>
          </>
        )}
      </div>
    </div>
  )
}
