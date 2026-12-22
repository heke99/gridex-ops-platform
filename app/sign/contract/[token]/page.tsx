import { showsCustomersOwnData } from '@/lib/customers/protectedCustomerMask'
import { DYNAMIC_PRICE_RISK_INFORMATION, DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
import type { Metadata } from 'next'
import {
  loadOnlineSignaturePriceConsent,
  loadOnlineSignatureReceipt,
  loadOnlineSignaturePoaTerms,
  loadOnlineSignaturePoaValidity,
  loadSignedReceiptChoices,
  loadSigningEarlyStartOffer,
  ONLINE_POA_SCOPES,
  ONLINE_POA_TERMS_VERSION,
} from '@/lib/customer-contracts/onlineSigning'
import { EARLY_START_REQUEST_TEXT, EARLY_START_TEXT_VERSION } from '@/lib/customer-legal/portalWithdrawal'
import { loadContractConfirmationState } from '@/lib/customer-contracts/confirmationDelivery'
import { passedSigningDate } from '@/lib/customer-contracts/signingDates'
import { signingRefusalText } from '@/lib/customer-contracts/signingRefusal'
import { isRejectedSignatureLink } from '@/lib/customer-contracts/signatureReceiptReadError'
import { loadVerifiedCompanySupportMailto } from './companyContact'
import { signContractAction } from './actions'
import SignSubmitButton from './SignSubmitButton'
import SigningPageWithdrawal from './SigningPageWithdrawal'
import { loadSigningPageWithdrawalView } from '@/lib/customer-legal/signingPageWithdrawal'
import SigningSalesChannel from './SigningSalesChannel'
import { loadSigningSalesChannel } from '@/lib/customer-contracts/salesChannelStore'
import SigningIdentityCheck, { showsSigningIdentityStop, signingIdentityNotice, SigningIdentityStopped } from './SigningIdentityCheck'
import { loadSigningIdentityView } from '@/lib/customer-contracts/signingIdentity'
import { portalContractTypeLabel } from '@/lib/customer-portal/labels'
import { canonicalLegalModuleLabel, isCanonicalLegalModule } from '@/lib/legal/canonicalModules'
import { poaValidityCustomerText } from '@/lib/customers/poaValidity'
import { POA_PURPOSE_INTRO, poaPurposeLabels } from '@/lib/customers/poaPurposes'
import { QUARTER_HOUR_PRICE_CONSENT_HEADING, QUARTER_HOUR_PRICE_CONSENT_LABEL } from '@/lib/pricing/quarterHourPriceConsent'
import { quarterHourPriceConsentSummary } from '@/lib/customer-contracts/contractDocumentTerms'
import { ContractDocumentView } from '@/components/contract-documents/ContractDocumentView'
import { loadSigningPageContractDocument, type SigningPageContractDocument } from '@/lib/customer-contracts/signingPageContractDocument'
import { AgreementSummarySection, AgreementTermList, FixedPriceInformationSection } from '@/components/customer-contracts/AgreementSummaryView'
import { loadAgreementSummary } from '@/lib/customer-contracts/agreementSummaryData'
import { templateSigningErrorText } from '@/lib/customer-contracts/templateSigningChoices'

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

/** An optional read: a failure (or a missing loader) shows less, never a wrong claim. */
async function optional<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load()
  } catch {
    return null
  }
}

function longDate(isoDate: string) {
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${isoDate}T12:00:00Z`))
}

export default async function ContractSigningPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams?: Promise<{ error?: string | string[]; identity?: string | string[]; reason?: string | string[]; checkbox?: string | string[] }>
}) {
  // The holder of the personal link reads the agreement about themselves.
  showsCustomersOwnData()
  const { token } = await params
  const query: { error?: string | string[]; identity?: string | string[]; reason?: string | string[]; checkbox?: string | string[] } = searchParams ? await searchParams : {}
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)
  const errorParam = first(query.error)
  const identityParam = first(query.identity)
  const signError = errorParam === 'not_signed'
  const signErrorText = signingRefusalText(first(query.reason))
    ?? 'Avtalet kunde inte signeras. Försök igen, eller kontakta din elhandlare om felet kvarstår. Du behöver inte begära en ny länk för ett tillfälligt fel.'
  const outcomeUnknown = errorParam === 'outcome_unknown'
  // A box the customer must tick, or a changed document (the sign action stored nothing).
  const checkboxError = errorParam === 'contract_checkbox'
    ? templateSigningErrorText(first(query.reason), first(query.checkbox)) ?? 'Avtalet kunde inte signeras. Kontrollera kryssrutorna och försök igen.'
    : null

  let receipt: Awaited<ReturnType<typeof loadOnlineSignatureReceipt>> | null = null
  try {
    receipt = await loadOnlineSignatureReceipt(token)
  } catch (error) {
    // 6B: the customer stopped this link with "Stämmer inte" (the read proves it is revoked).
    if (showsSigningIdentityStop(identityParam, error)) return <SigningIdentityStopped />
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

  const passedDate = passedSigningDate(receipt)
  if (passedDate?.kind === 'end') {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-950">
        <div className="mx-auto max-w-2xl rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-2xl font-semibold">Avtalets slutdatum har passerat</h1>
          <p className="mt-3 text-sm leading-6 text-slate-700">
            Avtalet gällde till och med den {longDate(passedDate.date)} och kan därför inte signeras. Du har inte ingått något avtal. Kontakta {receipt.company_name} om du vill ha ett nytt.
          </p>
        </div>
      </main>
    )
  }

  const signed = Boolean(receipt.signed_at)
  const salesChannel = signed ? { status: 'none' as const } : await loadSigningSalesChannel(token)
  const confirmationState = signed
    ? await loadContractConfirmationState({
        companyId: receipt.company_id,
        signatureRequestId: receipt.request_id,
      }).catch(() => null)
    : null
  const supportHref = confirmationState === 'failed'
    ? await loadVerifiedCompanySupportMailto(receipt.company_id).catch(() => null)
    : null
  const legalVersions = receipt.legal_versions
  // The validity staff froze on this request. Unreadable: no fullmakt claim is shown (fail closed).
  const poaValidity = signed ? null : await loadOnlineSignaturePoaValidity(token).then(
    (value) => ({ read: true as const, value }), () => ({ read: false as const, value: null }))
  const poaTerms = signed || !poaValidity?.read ? null : await loadOnlineSignaturePoaTerms(receipt).catch(() => null)
  const withdrawalView = signed ? await optional(() => loadSigningPageWithdrawalView(token)) : null
  const signedChoices = signed ? await optional(() => loadSignedReceiptChoices(receipt)) : null
  const earlyStartOffer = signed ? null : await optional(() => loadSigningEarlyStartOffer(receipt))
  // 6B: only the masked personal number reaches the page; unreadable shows nothing.
  const identityView = await optional(() => loadSigningIdentityView(receipt))
  // Owner decision 2026-12-20: every contract priced or settled per quarter-hour (or hour), whatever
  // its type, is signed only with the consent; the signed receipt shows it (version and time).
  // Not optional before signing: an unread requirement must not hide the checkbox.
  const priceConsent = await loadOnlineSignaturePriceConsent(receipt)
  const priceConsentSummary = quarterHourPriceConsentSummary(priceConsent.consent)
  // The company's contract template frozen on this link (plan 20261219 avtalsmallar, step C).
  // Unreadable: no document, no claim about its boxes and no signing button (fail closed).
  const contractDocument: SigningPageContractDocument | { status: 'read_failed' } = await loadSigningPageContractDocument(token, receipt)
    .catch(() => ({ status: 'read_failed' as const }))
  const templateDocument = contractDocument.status !== 'none'
  // The document replaces the receipt summary only where it is shown.
  const documentShown = contractDocument.status === 'unsigned' || contractDocument.status === 'signed'
  // Ellagen 9 kap. 18 §: the summary comes before the contract. Unreadable: no signing button (fail closed).
  const summary = (await optional(() => loadAgreementSummary({
    companyId: receipt.company_id, contractId: receipt.contract_id, customerIds: [receipt.customer_id],
  })))?.summary ?? null
  const acceptedIds = signedChoices
    ? new Set([...signedChoices.sections.accepted, ...signedChoices.sections.information,
        ...(signedChoices.sections.powerOfAttorney?.document ? [signedChoices.sections.powerOfAttorney.document] : [])].map((version) => version.id))
    : null

  const legalSection = (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold">Villkor och juridiska dokument</h2>
      <p className="mt-2 text-sm leading-6 text-slate-700">
        {signed ? 'Det här är villkoren du godkände och informationen du fick när du tecknade avtalet.' : 'Det här är villkoren som hör till ditt avtal.'}
      </p>
      {signed && signedChoices?.sections.powerOfAttorney?.choice === 'not_given' ? (
        <p className="mt-2 text-sm leading-6 text-slate-700">Du lämnade ingen fullmakt när du tecknade avtalet.</p>
      ) : null}
      {signed && !signedChoices ? (
        <p role="status" className="mt-2 text-sm leading-6 text-slate-700">Vilka villkor du godkände kunde inte visas just nu. Avtalsbekräftelsen visar dem.</p>
      ) : null}
      <div className="mt-4 space-y-3">
        {legalVersions.filter((version) => {
          // After signing, only what the customer accepted or received is listed;
          // a declined fullmakt is not among the terms.
          if (!signed) return true
          if (!acceptedIds) return stringValue(version.module_key) !== 'power_of_attorney'
          return acceptedIds.has(stringValue(version.id ?? version.legal_bundle_version_document_id))
        }).map((version, index) => {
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
  )

  const summaryMissing = (
    <div role="alert" className="mt-4 text-sm leading-6">
      <p>Sammanfattningen av avtalet kunde inte hämtas just nu, så avtalet kan inte signeras. Försök igen med samma länk eller kontakta din elhandlare.</p>
      <a className="mt-3 inline-block font-semibold underline" href={`/sign/contract/${encodeURIComponent(token)}`}>
        Försök igen med samma länk
      </a>
    </div>
  )
  // Lag 2005:59 2 kap.: the price and the main terms, highlighted right before the button.
  const keyTerms = summary ? (
    <div className="mb-5 rounded-2xl border border-slate-600 p-4">
      <h2 className="text-lg font-semibold">Det här tecknar du</h2>
      <AgreementTermList items={summary.keyTerms} inverse />
    </div>
  ) : null

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950 sm:py-12">
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="text-sm font-medium text-slate-600">{receipt.company_name}</div>
          <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">
            {signed ? 'Avtalet är signerat' : 'Granska och signera ditt elavtal'}
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-700">
            {signed
              ? `Signeringen registrerades ${dateTime(receipt.signed_at)}.`
              : 'Här ser du avtalet, priset och villkoren som gäller när du trycker på Teckna elavtal med betalningsskyldighet.'}
          </p>
        </header>

        {passedDate ? (
          <p role="status" className="rounded-3xl border border-amber-300 bg-amber-50 p-6 text-sm leading-6 text-amber-950">
            Den planerade leveransstarten den {longDate(passedDate.date)} har passerat. Du kan fortfarande signera, men leveransen kan inte börja den dagen. {receipt.company_name} behöver bestämma ett nytt startdatum. Det visas på Mina sidor när nätbolaget har bekräftat det.
          </p>
        ) : null}

        {summary ? <AgreementSummarySection summary={summary} /> : signed ? (
          <p role="status" className="rounded-3xl border border-slate-200 bg-white p-6 text-sm leading-6 text-slate-700 shadow-sm">
            Sammanfattningen av avtalet kunde inte visas just nu. Ladda om sidan för att försöka igen.
          </p>
        ) : null}
        {!signed && summary?.fixedPriceInformation ? <FixedPriceInformationSection lines={summary.fixedPriceInformation} /> : null}

        {documentShown ? null : (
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
              <dd className="mt-1 font-medium">{dateOnly(receipt.starts_at)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Signeringslänk giltig till</dt>
              <dd className="mt-1 font-medium">{dateTime(receipt.expires_at)}</dd>
            </div>
          </dl>
        </section>
        )}

        {identityView ? (
          <SigningIdentityCheck token={token} view={identityView} notice={signingIdentityNotice(identityParam)} />
        ) : null}

        {contractDocument.status === 'signed' ? (
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="sr-only">Ditt signerade avtal</h2>
            <ContractDocumentView html={contractDocument.html} label="Ditt signerade avtal" />
          </section>
        ) : null}
        {signed && templateDocument && contractDocument.status !== 'signed' ? (
          <section role="status" className="rounded-3xl border border-slate-200 bg-white p-6 text-sm leading-6 text-slate-700 shadow-sm">
            Det signerade avtalet kunde inte visas just nu. Signeringen är giltig, och avtalet skickas till dig som PDF.
          </section>
        ) : null}

        {/* An unsigned template document is shown first, inside the signing form, with the terms after it. */}
        {contractDocument.status === 'unsigned' ? null : legalSection}

        {signed ? <SigningPageWithdrawal token={token} view={withdrawalView} /> : null}

        {signed ? (
          <section className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6">
            <h2 className="text-lg font-semibold text-emerald-950">Signeringen är registrerad</h2>
            <p className="mt-2 text-sm leading-6 text-emerald-900">
              Avtalet, priset och villkoren är nu sparade. {CONFIRMATION_TEXT[confirmationState ?? 'unknown']}
            </p>
            {signedChoices?.withdrawalLastDay ? (
              <p className="mt-2 text-sm leading-6 text-emerald-900">
                Du kan ångra avtalet inom 14 dagar från att du tecknade det, till och med {longDate(signedChoices.withdrawalLastDay)}.{' '}
                {signedChoices.earlyStartRequested
                  ? 'Du begärde att leveransen ska kunna börja innan ångerfristen har gått ut. Ångrar du avtalet efter att leveransen har börjat betalar du för den el som har levererats fram till dess.'
                  : 'Du begärde inte att leveransen ska börja innan ångerfristen har gått ut, så leveransen börjar tidigast dagen efter att ångerfristen har gått ut.'}
              </p>
            ) : null}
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
            <a className="mt-4 inline-block text-sm font-semibold text-emerald-950 underline" href="/portal">
              Gå till Mina sidor
            </a>
            {priceConsentSummary ? (
              <p className="mt-3 text-sm leading-6 text-emerald-900">{priceConsentSummary}</p>
            ) : null}
            {receipt.signature_snapshot_sha256 ? (
              <p className="mt-3 break-all text-xs text-emerald-800">
                Kontrollkod för signeringen: {receipt.signature_snapshot_sha256}
              </p>
            ) : null}
          </section>
        ) : templateDocument ? (
          <form action={signContractAction} className="space-y-5">
            <input type="hidden" name="token" value={token} />
            {contractDocument.status === 'unsigned' ? (
              <>
                <input type="hidden" name="contract_document_sha256" value={contractDocument.documentSha256} />
                {contractDocument.dynamicPriceConsent ? (
                  <section className="rounded-3xl border border-amber-300 bg-amber-50 p-6 text-sm leading-6 text-amber-950">
                    <h2 className="text-lg font-semibold">{QUARTER_HOUR_PRICE_CONSENT_HEADING} – risker</h2>
                    <ul className="mt-3 list-disc space-y-1 pl-5">
                      {DYNAMIC_PRICE_RISK_INFORMATION.map((line) => <li key={line}>{line}</li>)}
                    </ul>
                    <p className="mt-3">Rutan för ditt särskilda samtycke till dynamiskt elpris finns i avtalet nedan.</p>
                  </section>
                ) : null}
                <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                  <h2 className="sr-only">Avtalet att signera</h2>
                  <ContractDocumentView html={contractDocument.html} label="Avtalet att signera" />
                </section>
                {legalSection}
              </>
            ) : null}
            <section className="rounded-3xl border border-slate-900 bg-slate-950 p-6 text-white shadow-sm">
              {contractDocument.status === 'unsigned' ? (
                <p className="text-sm leading-6 text-slate-200">
                  När du trycker på Teckna elavtal med betalningsskyldighet ingår du avtalet ovan och betalar för elen enligt det pris och de villkor som står i det, med de val du har gjort i kryssrutorna. Vi sparar signeringens tidpunkt, IP-adress, webbläsaruppgifter, dina val och kontrollkoder som bevis.
                </p>
              ) : null}
              {checkboxError ? (
                <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm text-red-900">{checkboxError}</p>
              ) : null}
              {signError ? (
                <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm text-red-900">
                  {signErrorText}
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
              {contractDocument.status !== 'unsigned' || !poaTerms || (poaTerms.required && !poaTerms.available) ? (
                <div role="alert" className="mt-4 text-sm leading-6">
                  <p>{contractDocument.status === 'unsigned'
                    ? 'Fullmaktsvillkoren kunde inte verifieras. Försök igen eller kontakta din elhandlare.'
                    : 'Avtalet kunde inte hämtas eller kontrolleras just nu, så det kan inte signeras. Försök igen med samma länk eller kontakta din elhandlare.'}</p>
                  <a className="mt-3 inline-block font-semibold underline" href={`/sign/contract/${encodeURIComponent(token)}`}>
                    Försök igen med samma länk
                  </a>
                </div>
              ) : summary ? <div className="mt-5"><SigningSalesChannel view={salesChannel} token={token} error={errorParam}>{keyTerms}<SignSubmitButton /></SigningSalesChannel></div> : summaryMissing}
            </section>
          </form>
        ) : (
          <section className="rounded-3xl border border-slate-900 bg-slate-950 p-6 text-white shadow-sm">
            <p className="text-sm leading-6 text-slate-200">
              När du trycker på Teckna elavtal med betalningsskyldighet ingår du avtalet och betalar för elen enligt det pris och de villkor som visas ovan. Vi sparar signeringens tidpunkt, IP-adress, webbläsaruppgifter och kontrollkoder som bevis.
            </p>
            {signError ? (
              <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm text-red-900">
                {signErrorText}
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
              <input type="hidden" name="power_of_attorney_terms_version" value={ONLINE_POA_TERMS_VERSION} />
              {priceConsent.required ? (
                <fieldset className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
                  <legend className="px-1 font-semibold">{QUARTER_HOUR_PRICE_CONSENT_HEADING} – risker</legend>
                  <input type="hidden" name="dynamic_price_risk_version" value={DYNAMIC_PRICE_RISK_VERSION} />
                  <ul className="list-disc space-y-1 pl-5">
                    {DYNAMIC_PRICE_RISK_INFORMATION.map((line) => <li key={line}>{line}</li>)}
                  </ul>
                  <label className="mt-3 flex items-start gap-3">
                    <input type="checkbox" name="dynamic_price_consent" value="yes" required className="mt-1 size-4 shrink-0" />
                    <span>{QUARTER_HOUR_PRICE_CONSENT_LABEL}</span>
                  </label>
                </fieldset>
              ) : null}
              {earlyStartOffer?.offered ? (
                <fieldset className="mb-5 rounded-2xl border border-slate-600 p-4 text-sm leading-6">
                  <legend className="px-1 font-semibold">Leveransstart under ångerfristen</legend>
                  <p className="text-slate-200">
                    Du kan ångra avtalet inom 14 dagar från att du tecknar det. Utan din begäran börjar leveransen tidigast dagen efter att ångerfristen har gått ut.
                  </p>
                  <input type="hidden" name="early_start_text_version" value={EARLY_START_TEXT_VERSION} />
                  <label className="mt-3 flex items-start gap-3">
                    <input type="checkbox" name="early_start_requested" value="yes" className="mt-1 size-4 shrink-0" />
                    <span>{EARLY_START_REQUEST_TEXT}</span>
                  </label>
                </fieldset>
              ) : null}
              {poaTerms?.siteAddress ? (
                <p className="mb-4 text-sm leading-6">Anläggning: {poaTerms.siteAddress}. {poaTerms.facilityId ? `Anläggnings-ID: ${poaTerms.facilityId}.` : 'Anläggnings-ID hämtas från nätägaren med din fullmakt.'}</p>
              ) : null}
              {poaTerms?.available ? (
                <label className="mb-5 flex items-start gap-3 text-sm leading-6">
                  <input type="checkbox" name="power_of_attorney_accepted" value="yes" required={poaTerms.required}
                    className="mt-1 size-4 shrink-0" />
                  <span>Jag ger {receipt.company_name} fullmakt för anläggningen som hör till detta avtal enligt avtalet och fullmaktstexten ovan. {POA_PURPOSE_INTRO}
                    {/* Phrasing content only inside the label: one line per purpose. */}
                    {poaPurposeLabels(ONLINE_POA_SCOPES).map((purpose) => <span key={purpose} className="block pl-3">– {purpose}</span>)}
                    {poaValidityCustomerText(poaValidity?.value ?? null)} Fullmakten kan återkallas. {poaTerms.required ? 'Fullmakt krävs för detta avtal.' : 'Fullmakten är valfri; du kan signera avtalet utan att markera rutan.'}</span>
                </label>
              ) : null}
              {!poaTerms || (poaTerms.required && !poaTerms.available) ? (
                <div role="alert">
                  <p>Fullmaktsvillkoren kunde inte verifieras. Försök igen eller kontakta din elhandlare.</p>
                  <a className="mt-3 inline-block font-semibold underline" href={`/sign/contract/${encodeURIComponent(token)}`}>
                    Försök igen med samma länk
                  </a>
                </div>
              ) : summary ? <SigningSalesChannel view={salesChannel} token={token} error={errorParam}>{keyTerms}<SignSubmitButton /></SigningSalesChannel> : summaryMissing}
            </form>
          </section>
        )}
      </div>
    </main>
  )
}
