import { noticePeriodText } from '@/lib/customer-contracts/noticePeriod'
import { getEarlyStartOffer, hasWithdrawalInformation } from '@/lib/customer-legal/earlyStartRequest'
import { showsCustomersOwnData } from '@/lib/customers/protectedCustomerMask'
import { dynamicPriceContractType, isDynamicPriceContract } from '@/lib/customer-legal/obligations'
import { DYNAMIC_PRICE_RISK_INFORMATION, DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
import type { Metadata } from 'next'
import {
  frozenPriceSummary,
  loadOnlineSignatureReceipt,
  loadOnlineSignaturePoaTerms,
  ONLINE_POA_TERMS_VERSION,
} from '@/lib/customer-contracts/onlineSigning'
import { contractMeteringMethod } from '@/lib/customer-contracts/contractMeteringMethod'
import { pricingFacts } from '@/lib/customer-contracts/frozenPriceDisplay'
import { loadContractConfirmationState } from '@/lib/customer-contracts/confirmationDelivery'
import { getNewBusinessWait } from '@/lib/customer-contracts/waitingNewBusiness'
import { isRejectedSignatureLink } from '@/lib/customer-contracts/signatureReceiptReadError'
import { loadVerifiedCompanySupportMailto } from './companyContact'
import { signContractAction } from './actions'
import { WebsitePaymentOrder } from '@/components/website/WebsitePaymentOrder'
import SignSubmitButton from './SignSubmitButton'
import CompanySignerFields from './CompanySignerFields'
import { portalContractTypeLabel } from '@/lib/customer-portal/labels'
import { canonicalLegalModuleLabel, isCanonicalLegalModule } from '@/lib/legal/canonicalModules'

const CONFIRMATION_TEXT = {
  queued: 'Avtalsbekräftelsen är köad för utskick till din e-postadress.',
  pending: 'Avtalsbekräftelsen förbereds och skickas till din e-postadress så snart den är klar. Signeringen är giltig.',
  failed: 'Avtalsbekräftelsen kunde inte skickas automatiskt. Signeringen är giltig. Kontakta din elhandlare om du inte får bekräftelsen.',
  unknown: 'Status för avtalsbekräftelsen saknas just nu, så vi kan inte bekräfta att den skickats. Signeringen är giltig.',
} as const

export const dynamic = 'force-dynamic'
export const revalidate = 0

export const metadata: Metadata = {
  title: 'Signera elavtal',
  robots: { index: false, follow: false },
}

function dateTime(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Europe/Stockholm',
  }).format(date)
}

function dateOnly(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'long',
    timeZone: 'Europe/Stockholm',
  }).format(date)
}

const CONTRACT_TYPE_LABELS: Record<string, string> = {
  fixed: 'Fast pris',
  variable: 'Rörligt pris',
  spot: 'Timpris (spot)',
  hourly: 'Timpris',
  mixed: 'Mixat pris',
  portfolio: 'Portföljpris',
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value : ''
}

export default async function ContractSigningPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams?: Promise<{ error?: string }>
}) {
  // The holder of the personal link reads the agreement about themselves.
  showsCustomersOwnData()
  const { token } = await params
  const errorParam = (searchParams ? await searchParams : {}).error
  const signError = errorParam === 'not_signed'
  const offerClosed = errorParam === 'offer_closed'
  const newAgreementNeeded = errorParam === 'new_agreement_needed'
  const outcomeUnknown = errorParam === 'outcome_unknown'

  let receipt: Awaited<ReturnType<typeof loadOnlineSignatureReceipt>> | null = null
  try {
    receipt = await loadOnlineSignatureReceipt(token)
  } catch (error) {
    const rejectedLink = isRejectedSignatureLink(error)
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-950">
        <div className="mx-auto max-w-2xl rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-2xl font-semibold">
            {rejectedLink ? 'Signeringslänken kan inte användas' : 'Avtalet kunde inte hämtas just nu'}
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-700">
            {rejectedLink
              ? 'Länken är ogiltig, har löpt ut eller har ersatts av en ny signeringslänk. Kontakta din elhandlare om du behöver en ny länk.'
              : 'Vi kunde inte kontrollera avtalet. Försök igen med samma länk. Kontakta din elhandlare om problemet kvarstår.'}
          </p>
          {!rejectedLink && (
            <a className="mt-5 inline-block font-semibold text-slate-900 underline" href={`/sign/contract/${encodeURIComponent(token)}`}>
              Försök igen med samma länk
            </a>
          )}
        </div>
      </main>
    )
  }

  const signed = Boolean(receipt.signed_at)
  const commitment = pricingFacts(receipt.pricing_snapshot ?? {})
  const meteringMethod = contractMeteringMethod(receipt.contract_type, receipt.pricing_snapshot)
  const confirmationState = signed
    ? await loadContractConfirmationState({
        companyId: receipt.company_id,
        signatureRequestId: receipt.request_id,
      }).catch(() => null)
    : null
  const supportHref = confirmationState === 'failed'
    ? await loadVerifiedCompanySupportMailto(receipt.company_id).catch(() => null)
    : null
  // NY.68: utan godkänt aktörstest väntar avtalet. Kunden får veta det före och efter godkännandet.
  const wait = signed ? null : await getNewBusinessWait({
    companyId: receipt.company_id, customerId: receipt.customer_id, contractId: receipt.contract_id, action: 'contract_sign',
  }).catch(() => null)
  const approved = wait?.waiting?.requestKey === receipt.request_id ? wait.waiting : null
  const earlyStart = !receipt.legal_versions.some(row => hasWithdrawalInformation(row.module_key ?? row.type)) || signed || approved || !wait || receipt.used_at || receipt.already_signed ? null
    : await getEarlyStartOffer({
      companyId: receipt.company_id, customerId: receipt.customer_id, contractId: receipt.contract_id,
    }).catch(() => null)
  const legalVersions = receipt.legal_versions
  const poaTerms = signed || approved ? null : await loadOnlineSignaturePoaTerms(receipt).catch(() => null)
  const cannotSign = receipt.can_be_signed === false

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950 sm:py-12">
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="text-sm font-medium text-slate-600">{receipt.company_name}</div>
          <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">
            {signed ? 'Avtalet är signerat' : approved ? 'Ditt godkännande är sparat' : 'Granska och signera ditt elavtal'}
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-700">
            {signed
              ? `Signeringen registrerades ${dateTime(receipt.signed_at)}.`
              : approved ? 'Avtalet är inte tecknat ännu.'
              : 'Granska avtalet, priset och villkoren innan du bekräftar din beställning.'}
          </p>
        </header>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold">Avtal</h2>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-slate-500">Kund</dt>
              <dd className="mt-1 font-medium">{receipt.customer_name}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Kundnummer</dt>
              <dd className="mt-1 font-medium">{receipt.customer_number ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Avtal</dt>
              <dd className="mt-1 font-medium">{receipt.contract_name}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Avtalsnummer</dt>
              <dd className="mt-1 font-medium">{receipt.contract_number ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Avtalstyp</dt>
              <dd className="mt-1 font-medium">{CONTRACT_TYPE_LABELS[receipt.contract_type] ?? portalContractTypeLabel(receipt.contract_type)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Elområde</dt>
              <dd className="mt-1 font-medium">{receipt.price_area ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Planerad leveransstart</dt>
              {receipt.switchStart && (
                <dd className="mt-1">
                  {receipt.switchStart.mode === 'specific_date' ? 'Du har valt ett bestämt datum.' : 'Du har valt snarast möjligt. Datumet är beräknat.'}
                  {' '}Nätägaren bekräftar startdagen. Om valet är fel, kontakta din elhandlare innan du signerar.
                </dd>
              )}
              <dd className="mt-1 font-medium">{dateOnly(receipt.starts_at)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Signeringslänk giltig till</dt>
              <dd className="mt-1 font-medium">{dateTime(receipt.expires_at)}</dd>
            </div>
          </dl>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold">Pris som gäller för avtalet</h2>
          <p className="mt-3 text-sm leading-6 text-slate-800">
            {frozenPriceSummary(receipt.pricing_snapshot)}
          </p>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
            {([['Bindningstid', commitment.bindingMonths, null, 'Ingen bindningstid'], ['Uppsägningstid', commitment.noticeMonths, commitment.noticeDays, 'Ingen uppsägningstid']] as const).map(([label, months, days, none]) => (
              <div key={label}>
                <dt className="text-slate-500">{label}</dt>
                <dd className="mt-1 font-medium">{!days && months === 0 ? none : noticePeriodText({ notice_months: months, notice_days: days }) ?? 'Uppgift saknas. Fråga din elhandlare innan du signerar.'}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold">Villkor och juridiska dokument</h2>
          <p className="mt-2 text-sm leading-6 text-slate-700">
            Det här är villkoren som hör till ditt avtal.
          </p>
          <div className="mt-4 space-y-3">
            {legalVersions.map((version, index) => {
              const id = stringValue(
                version.id ?? version.legal_bundle_version_document_id,
              )
              const moduleKey = stringValue(version.module_key)
              const title = stringValue(version.title) || (isCanonicalLegalModule(moduleKey) ? canonicalLegalModuleLabel(moduleKey) : '') || `Dokument ${index + 1}`
              const body = stringValue(version.body ?? version.rendered_body)
              const hash = stringValue(version.document_sha256 ?? version.body_sha256)
              return (
                <details key={id || `${title}-${index}`} className="rounded-2xl border border-slate-200 p-4">
                  <summary className="cursor-pointer font-medium">{title}</summary>
                  {body ? (
                    <div className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">
                      {body}
                    </div>
                  ) : null}
                  {hash ? (
                    <div className="mt-3 break-all text-xs text-slate-500">Kontrollkod: {hash}</div>
                  ) : null}
                </details>
              )
            })}
          </div>
        </section>

        {signed ? (
          <section className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6">
            <h2 className="text-lg font-semibold text-emerald-950">Signeringen är registrerad</h2>
            <p className="mt-2 text-sm leading-6 text-emerald-900">
              Avtalet, priset och villkoren är nu sparade. {CONFIRMATION_TEXT[confirmationState ?? 'unknown']}
            </p>
            {confirmationState === null ? (
              <a className="mt-3 inline-block text-sm font-semibold text-emerald-950 underline" href={`/sign/contract/${encodeURIComponent(token)}`}>
                Läs in status igen
              </a>
            ) : null}
            {supportHref ? (
              <p className="mt-3 text-sm leading-6 text-emerald-900">
                <a className="font-semibold underline" href={supportHref}>Kontakta {receipt.company_name}</a>
              </p>
            ) : null}
            <a className="mt-4 mr-5 inline-block text-sm font-semibold text-emerald-950 underline" href={`/sign/contract/${encodeURIComponent(token)}/pdf`}>
              Hämta avtalet som PDF
            </a>
            <a className="mt-4 inline-block text-sm font-semibold text-emerald-950 underline" href="/portal">
              Gå till Mina sidor
            </a>
            {receipt.signature_snapshot_sha256 ? (
              <p className="mt-3 break-all text-xs text-emerald-800">
                Kontrollkod för signeringen: {receipt.signature_snapshot_sha256}
              </p>
            ) : null}
          </section>
        ) : approved ? (
          <section role="status" className="rounded-3xl border border-amber-300 bg-amber-50 p-6">
            <h2 className="text-lg font-semibold text-amber-950">Avtalet väntar</h2>
            <p className="mt-2 text-sm leading-6 text-amber-950">
              Vi tog emot ditt godkännande {dateTime(approved.requestedAt)}. {receipt.company_name} {approved.status === 'needs_handler'
                ? 'behöver gå igenom avtalet innan det kan tecknas, och hör av sig till dig.'
                : 'väntar på ett godkännande innan avtalet kan tecknas. Du behöver inte göra något mer.'} När avtalet är tecknat får du en bekräftelse, och ångerfristen räknas från den dagen.
            </p>
            <p className="mt-2 text-sm leading-6 text-amber-950">
              Har du ändrat dig? Kontakta {receipt.company_name}, så tecknas inte avtalet.
            </p>
          </section>
        ) : cannotSign ? (
          <section role="status" className="rounded-3xl border border-amber-300 bg-amber-50 p-6">
            <h2 className="text-lg font-semibold text-amber-950">Avtalet kan inte signeras här</h2>
            <p className="mt-2 text-sm leading-6 text-amber-950">
              {`${receipt.company_name} kan inte ta emot signeringen av det här avtalet just nu. Kontakta ${receipt.company_name} om du behöver ett nytt avtal.`}
            </p>
          </section>
        ) : (
          <section className="rounded-3xl border border-slate-900 bg-slate-950 p-6 text-white shadow-sm">
            <p className="text-sm leading-6 text-slate-200">
              När du trycker på knappen godkänner du avtalet med det pris och de villkor som visas ovan. Vi sparar signeringens tidpunkt, IP-adress, webbläsaruppgifter och kontrollkoder som bevis.
            </p>
            {wait?.held ? (
              <p role="status" className="mt-4 rounded-2xl bg-amber-100 p-3 text-sm text-amber-950">
                {receipt.company_name} väntar på ett godkännande och kan inte teckna avtalet direkt. Ditt godkännande sparas, och avtalet tecknas när bolagets godkännande är klart. Du får en bekräftelse då.
              </p>
            ) : null}
            {errorParam === 'review_start' ? (
              <p role="alert" className="mt-4 rounded-2xl bg-amber-100 p-3 text-sm text-amber-950">
                Startvalet kunde inte bekräftas. Kontrollera startdatum och villkor på nytt innan du signerar.
              </p>
            ) : null}
            {signError ? (
              <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm text-red-900">
                Avtalet kunde inte signeras. Försök igen, eller kontakta din elhandlare om felet kvarstår. Du behöver inte begära en ny länk för ett tillfälligt fel.
              </p>
            ) : null}
            {offerClosed ? (
              <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm text-red-900">
                Avtalet är inte signerat. Elhandlaren tar just nu inte emot nya avtal om elproduktion. Kontakta din elhandlare om du har frågor.
              </p>
            ) : null}
            {newAgreementNeeded ? (
              <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm text-red-900">
                Avtalet är inte signerat. Det innehåller en fakturaavgift som inte får finnas i nya avtal. Be din elhandlare om ett nytt avtal.
              </p>
            ) : null}
            {outcomeUnknown ? (
              <div role="status" className="mt-4 rounded-2xl bg-amber-100 p-3 text-sm text-amber-950">
                <p>Vi kunde inte bekräfta om signeringen sparades. Läs in sidan igen med samma länk innan du signerar på nytt. Om avtalet redan är signerat visas det då.</p>
                <a className="mt-2 inline-block font-semibold underline" href={`/sign/contract/${encodeURIComponent(token)}`}>
                  Läs in avtalet igen
                </a>
              </div>
            ) : null}
            <form action={signContractAction} className="mt-5">
              <input type="hidden" name="token" value={token} />
              {receipt.switchStart && <input type="hidden" name="switch_start_basis" value={receipt.switchStart.basis} />}
              <input type="hidden" name="power_of_attorney_terms_version" value={ONLINE_POA_TERMS_VERSION} />
              {isDynamicPriceContract(receipt.consent_contract_type ?? dynamicPriceContractType(receipt.contract_type, receipt.pricing_snapshot)) ? (
                <fieldset className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
                  <legend className="px-1 font-semibold">Avtal med dynamiskt elpris – risker</legend>
                  <input type="hidden" name="dynamic_price_risk_version" value={DYNAMIC_PRICE_RISK_VERSION} />
                  <ul className="list-disc space-y-1 pl-5">
                    {DYNAMIC_PRICE_RISK_INFORMATION.map((line) => <li key={line}>{line}</li>)}
                  </ul>
                  <label className="mt-3 flex items-start gap-3">
                    <input type="checkbox" name="dynamic_price_consent" value="yes" required className="mt-1 size-4 shrink-0" />
                    <span>Jag har tagit del av informationen om riskerna och samtycker särskilt till ett avtal med dynamiskt elpris.</span>
                  </label>
                </fieldset>
              ) : null}
              {earlyStart?.text.trim() && Number.isSafeInteger(earlyStart.version) && earlyStart.version > 0 ? (
                <label className="mb-5 flex items-start gap-3 text-sm leading-6">
                  <input type="checkbox" name="early_start_request" value={earlyStart.version}
                    className="mt-1 size-4 shrink-0" />
                  <span>{earlyStart.text}{receipt.switchStart && ' Det här valet är frivilligt. Ditt val av startdatum innebär inte i sig att du begär leverans under ångerfristen.'}</span>
                </label>
              ) : null}
              {meteringMethod ? (
                <p className="mb-5 text-sm leading-6">
                  <input type="hidden" name="requested_metering_method" value={meteringMethod.code} />
                  <span className="font-semibold">Mätmetod enligt ditt avtal: {meteringMethod.label}.</span> {meteringMethod.text}
                </p>
              ) : (
                <label className="mb-5 block text-sm leading-6">
                  Mätmetod enligt ditt avtal
                  <select name="requested_metering_method" defaultValue="" className="mt-1 block w-full rounded border p-2">
                    <option value="">Jag behöver hjälp att kontrollera detta</option>
                    <option value="Z04">Avtalet kräver kvartsmätning</option>
                    <option value="Z03">Nätägaren avgör mätmetoden</option>
                  </select>
                  Om uppgiften är oklar kan du ändå signera. Vi kontrollerar den innan bytet går vidare.
                </label>
              )}
              {poaTerms?.siteAddress ? (
                <p className="mb-4 text-sm leading-6">Anläggning: {poaTerms.siteAddress}. {poaTerms.facilityId ? `Anläggnings-ID: ${poaTerms.facilityId}.` : 'Anläggnings-ID hämtas från nätägaren med din fullmakt.'}</p>
              ) : null}
              {poaTerms?.available && poaTerms.organization ? (
                <CompanySignerFields required={poaTerms.required} />
              ) : null}
              {poaTerms?.available ? (
                <label className="mb-5 flex items-start gap-3 text-sm leading-6">
                  <input type="checkbox" name="power_of_attorney_accepted" value="yes" required={poaTerms.required}
                    className="mt-1 size-4 shrink-0" />
                  <span>Jag ger {receipt.company_name} fullmakt för anläggningen som hör till detta avtal att hämta anläggnings-, mät- och avtalsuppgifter från nätägare och nuvarande elhandlare samt genomföra leverantörsbytet enligt avtalet och fullmaktstexten ovan. Fullmakten gäller från signeringsdagen till och med dagen före motsvarande datum om tolv månader och kan återkallas. {poaTerms.required ? 'Fullmakt krävs för detta avtal.' : 'Fullmakten är valfri; du kan signera avtalet utan att markera rutan.'}</span>
                </label>
              ) : null}
              {!poaTerms || (poaTerms.required && !poaTerms.available) ? (
                <div role="alert">
                  <p>Fullmaktsvillkoren kunde inte verifieras. Försök igen eller kontakta din elhandlare.</p>
                  <a className="mt-3 inline-block font-semibold underline" href={`/sign/contract/${encodeURIComponent(token)}`}>
                    Försök igen med samma länk
                  </a>
                </div>
              ) : <>
                {receipt.order_terms && <WebsitePaymentOrder terms={receipt.order_terms} />}
                <SignSubmitButton label={receipt.order_terms?.payment_obligation.button} />
              </>}
            </form>
          </section>
        )}
      </div>
    </main>
  )
}
