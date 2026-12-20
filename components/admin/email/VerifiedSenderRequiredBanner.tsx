import Link from 'next/link'
import {
  HELD_CUSTOMER_EMAIL_RELEASE_MAX_AGE_DAYS,
  VERIFIED_SENDER_SETTINGS_PATH,
  readVerifiedSenderHoldSummary,
  type VerifiedSenderHoldSummary,
} from '@/lib/email/verifiedSenderHold'

// Owner decision 2026-12-20 ("Alla kundmejl"): customer mail goes only from the company's own
// verified domain. While the company has no verified sender its customer mail is held; this
// server component tells staff so, how many mails wait, which held mails are past the release
// cut-off (never sent automatically), and links to the domain verification. It reads only the
// given company (lib/email/verifiedSenderHold.ts, tenant-scoped) and renders nothing for a
// verified company without leftover held mail.

type Props = {
  companyId: string
  /** Where the company verifies its domain; defaults to the sender settings page. */
  verificationHref?: string
}

function swedishDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
}

export function VerifiedSenderRequiredNotice({ summary, verificationHref = VERIFIED_SENDER_SETTINGS_PATH }: { summary: VerifiedSenderHoldSummary; verificationHref?: string }) {
  const total = summary.waiting + summary.notAutoSentCount
  if (summary.verified && total === 0) return null
  return (
    <section
      role={summary.verified ? 'status' : 'alert'}
      aria-labelledby="verified-sender-required-banner-title"
      className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
      data-testid="verified-sender-required-banner"
    >
      <h3 id="verified-sender-required-banner-title" className="font-bold">
        {summary.verified ? 'Väntande kundmejl skickas nu' : 'Kundmejl stoppas tills avsändardomänen är verifierad'}
      </h3>
      <p className="mt-1">
        Kundmejl skickas bara från er verifierade domän. {summary.waiting} mejl väntar.
      </p>
      {summary.verified ? (
        <p className="mt-1">Domänen är verifierad. Väntande mejl skickas automatiskt, äldst först.</p>
      ) : (
        <p className="mt-1">
          Mejl som väntat högst {HELD_CUSTOMER_EMAIL_RELEASE_MAX_AGE_DAYS} dagar skickas automatiskt när domänen är verifierad.{' '}
          <Link href={verificationHref} className="font-semibold underline">Verifiera avsändardomänen</Link>
        </p>
      )}
      {summary.notAutoSentCount > 0 ? (
        <div className="mt-3">
          <p className="font-semibold">
            {summary.notAutoSentCount} mejl är äldre än {HELD_CUSTOMER_EMAIL_RELEASE_MAX_AGE_DAYS} dagar och skickas inte automatiskt. Hantera dem manuellt:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {summary.notAutoSent.map((item) => (
              <li key={item.id}>
                {item.emailType || 'Kundmejl'} till {item.recipient}, väntar sedan {swedishDate(item.createdAt)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

export default async function VerifiedSenderRequiredBanner({ companyId, verificationHref }: Props) {
  let summary: VerifiedSenderHoldSummary
  try {
    summary = await readVerifiedSenderHoldSummary(companyId)
  } catch {
    // The banner never breaks the page; the operator task carries the same information.
    return null
  }
  return <VerifiedSenderRequiredNotice summary={summary} verificationHref={verificationHref} />
}
