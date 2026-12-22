import type { Metadata } from 'next'
import { showsCustomersOwnData } from '@/lib/customers/protectedCustomerMask'
import { loadSigningPageWithdrawalView, type SigningPageWithdrawalView } from '@/lib/customer-legal/signingPageWithdrawal'
import { WITHDRAWAL_CONFIRM_LABEL, WITHDRAWAL_FUNCTION_LABEL } from '@/lib/customer-legal/withdrawalInformation'
import { withdrawalPagePath } from '@/lib/customer-legal/withdrawalLinks'
import { withdrawalReceiptOutcomeText } from '@/lib/customer-legal/withdrawalReceiptEmail'
import { formatStockholmTime } from '@/lib/customer-legal/portalWithdrawal'
import { confirmWithdrawalAction } from './actions'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export const metadata: Metadata = {
  title: WITHDRAWAL_FUNCTION_LABEL,
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

function Shell({ title, company, children }: { title: string; company?: string; children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-950">
      <div className="mx-auto max-w-2xl space-y-4 rounded-3xl border border-slate-200 bg-white p-8 text-sm leading-6 text-slate-700 shadow-sm">
        {company ? <p className="font-medium text-slate-600">{company}</p> : null}
        <h1 className="text-2xl font-semibold text-slate-950">{title}</h1>
        {children}
      </div>
    </main>
  )
}

const buttonClass = 'inline-block rounded-full border border-slate-900 px-5 py-2.5 font-semibold text-slate-900'

function periodText(view: SigningPageWithdrawalView): string {
  const { assessment } = view
  if (assessment.kind === 'in_time') return `Du kan ångra avtalet inom 14 dagar från att du tecknade det, till och med ${assessment.lastDay}. Du behöver inte ange något skäl.`
  if (assessment.kind === 'review' && assessment.lastDay) {
    return `Den ordinarie ångerfristen gällde till och med ${assessment.lastDay}. Har du inte fått fullständig information om ångerrätten kan du ha rätt att ångra avtalet även senare. `
      + 'Du kan skicka din ånger här. Vi går igenom den och kontaktar dig om vad som gäller.'
  }
  return 'Du kan skicka din ånger här. Vi går igenom den och kontaktar dig om vad som gäller.'
}

function receiptEmailText(state: NonNullable<SigningPageWithdrawalView['receipt']>['receiptEmail'], email: string | null): string {
  if (state === 'queued') return `Vi skickar också kvittot till ${email ?? 'din e-postadress'}.`
  if (state === 'held') return 'Vi kan inte skicka kvittot med e-post just nu. Du får det så snart det går. Spara eller skriv ut den här sidan.'
  if (state === 'no_email') return 'Vi har ingen e-postadress till dig. Spara eller skriv ut den här sidan.'
  return 'Kvittot har inte kunnat skickas med e-post. Spara eller skriv ut den här sidan.'
}

const OUTCOME_ERROR: Record<string, string> = {
  bekrafta: 'Kryssa i rutan för att bekräfta att du vill ångra avtalet.',
  fel: 'Vi kunde inte registrera din ånger. Ingenting har skickats. Försök igen eller kontakta din elhandlare.',
}

export default async function WithdrawalPage({ params, searchParams }: {
  params: Promise<{ token: string }>
  searchParams?: Promise<{ steg?: string | string[]; utfall?: string | string[] }>
}) {
  // The holder of the personal link reads the agreement about themselves.
  showsCustomersOwnData()
  const { token } = await params
  const query = searchParams ? await searchParams : {}
  let view: SigningPageWithdrawalView | null
  try {
    view = await loadSigningPageWithdrawalView(token)
  } catch (error) {
    console.error('[signing-page-withdrawal] not readable', error instanceof Error ? error.message : error)
    return (
      <Shell title="Avtalet kunde inte hämtas just nu">
        <p>Försök igen med samma länk. Du kan också ångra avtalet genom att meddela din elhandlare på annat sätt.</p>
      </Shell>
    )
  }
  if (!view) {
    return (
      <Shell title="Länken kan inte användas">
        <p>Kontrollera att du har öppnat hela länken. Du kan också ångra avtalet på Mina sidor under Mina avtal, eller genom att meddela din elhandlare på annat sätt.</p>
      </Shell>
    )
  }
  if (view.receipt) {
    const { receipt } = view
    return (
      <Shell title="Vi har tagit emot din ånger" company={view.companyName}>
        <dl role="status" className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
          <div><dt>Ditt meddelande</dt><dd className="font-semibold">Jag vill ångra avtalet.</dd></div>
          <div><dt>Mottaget</dt><dd className="font-semibold">{receipt.receivedAt ? `${formatStockholmTime(receipt.receivedAt)} (svensk tid)` : receipt.receivedOn}</dd></div>
          <div><dt>Kvittonummer</dt><dd className="font-semibold">{receipt.reference}</dd></div>
          {view.customerName ? <div><dt>Namn</dt><dd className="font-semibold">{view.customerName}</dd></div> : null}
          <div><dt>Avtal</dt><dd className="font-semibold">{view.contractName}</dd></div>
        </dl>
        <p>{withdrawalReceiptOutcomeText(receipt)}</p>
        <p>{receiptEmailText(receipt.receiptEmail, view.maskedEmail)}</p>
      </Shell>
    )
  }
  if (view.staffRegistered) {
    return <Shell title="Ångern är redan registrerad" company={view.companyName}><p>Det finns redan en ånger för avtalet. Kontakta din elhandlare om du har frågor.</p></Shell>
  }
  if (view.assessment.kind === 'ended') {
    return (
      <Shell title="Ångerrätten har upphört" company={view.companyName}>
        <p>Rätten att ångra avtalet gällde till och med {view.assessment.endedOn}. Kontakta din elhandlare om du vill avsluta avtalet, eller om du anser att du inte har fått information om ångerrätten.</p>
      </Shell>
    )
  }
  if (view.assessment.kind === 'none') {
    return <Shell title="Avtalet kan inte ångras här" company={view.companyName}><p>Kontakta din elhandlare om du har frågor om avtalet.</p></Shell>
  }

  const facts: Array<[string, string]> = [
    ['Namn', view.customerName ?? 'Uppgift saknas'],
    ['Avtal', view.contractNumber ? `${view.contractName} (${view.contractNumber})` : view.contractName],
    ...(view.signedOn ? [['Tecknat', view.signedOn] as [string, string]] : []),
    ['Kvittot skickas med e-post till', view.maskedEmail ?? 'Vi har ingen e-postadress till dig. Du får kvittot här på sidan.'],
  ]
  const outcome = typeof query.utfall === 'string' ? OUTCOME_ERROR[query.utfall] : undefined
  const list = (
    <dl className="space-y-2">
      {facts.map(([label, value]) => <div key={label}><dt className="text-slate-500">{label}</dt><dd className="font-semibold text-slate-950">{value}</dd></div>)}
    </dl>
  )
  if (query.steg !== 'bekrafta') {
    return (
      <Shell title={WITHDRAWAL_FUNCTION_LABEL} company={view.companyName}>
        {outcome ? <p role="alert" className="text-red-900">{outcome}</p> : null}
        <p>{periodText(view)}</p>
        {list}
        <p>Stämmer inte uppgifterna? Kontakta din elhandlare innan du går vidare.</p>
        <a className={buttonClass} href={`${withdrawalPagePath(token)}?steg=bekrafta`}>Uppgifterna stämmer, gå vidare</a>
      </Shell>
    )
  }
  return (
    <Shell title="Bekräfta att du ångrar avtalet" company={view.companyName}>
      {outcome ? <p role="alert" className="text-red-900">{outcome}</p> : null}
      {list}
      <form action={confirmWithdrawalAction} className="space-y-4">
        <input type="hidden" name="token" value={token} />
        <label className="flex items-center gap-2 font-semibold text-slate-900">
          <input type="checkbox" name="confirm" value="ja" required />
          Jag vill ångra avtalet
        </label>
        <button type="submit" className={buttonClass}>{WITHDRAWAL_CONFIRM_LABEL}</button>
      </form>
      <a className="inline-block underline" href={withdrawalPagePath(token)}>Tillbaka</a>
    </Shell>
  )
}
