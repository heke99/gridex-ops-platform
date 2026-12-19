import {
  SIGNING_IDENTITY_DISPUTE_COMMENT_MAX,
  SIGNING_IDENTITY_DISPUTE_REASONS,
  type SigningIdentityView,
} from '@/lib/customer-contracts/signingIdentity'
import { disputeSigningIdentityAction } from './identityDisputeAction'

// 6B: the masked personal number the contract will freeze, with "Stämmer inte".
// Mounted by the signing page (see the ui-paket patch 11). Only the masked
// number reaches the page.

export const IDENTITY_DISPUTE_BUTTON_LABEL = 'Stämmer inte'

export type SigningIdentityNotice = 'comment_required' | 'failed' | null

export function signingIdentityNotice(value: string | undefined): SigningIdentityNotice {
  return value === 'comment_required' || value === 'failed' ? value : null
}

export default function SigningIdentityCheck({ token, view, notice }: {
  token: string
  view: SigningIdentityView
  notice?: SigningIdentityNotice
}) {
  if (!view.maskedPersonalNumber) return null
  return (
    <section aria-labelledby="signing-identity-heading" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 id="signing-identity-heading" className="text-lg font-semibold">Avtalet tecknas i ditt namn</h2>
      <dl className="mt-4 text-sm">
        <dt className="text-slate-500">Personnummer</dt>
        <dd className="mt-1 font-medium tabular-nums">{view.maskedPersonalNumber}</dd>
      </dl>
      {notice === 'failed' ? (
        <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm text-red-900">
          Vi kunde inte stoppa signeringen just nu. Försök igen, eller kontakta din elhandlare. Signera inte avtalet om uppgifterna inte stämmer.
        </p>
      ) : null}
      {notice === 'comment_required' ? (
        <p role="alert" className="mt-4 rounded-2xl bg-red-100 p-3 text-sm text-red-900">
          Skriv kort vad som inte stämmer när du väljer Annat.
        </p>
      ) : null}
      {view.canDispute ? (
        <details className="mt-4 rounded-2xl border border-slate-200 p-4" open={notice !== null}>
          <summary className="cursor-pointer font-semibold">{IDENTITY_DISPUTE_BUTTON_LABEL}</summary>
          <form action={disputeSigningIdentityAction} className="mt-3 space-y-3 text-sm leading-6">
            <input type="hidden" name="token" value={token} />
            <p className="text-slate-700">
              Om personnumret inte är ditt avbryter vi signeringen och signeringen misslyckas. Länken slutar gälla. Din elhandlare kontrollerar uppgifterna och skickar en ny signeringslänk.
            </p>
            <fieldset className="space-y-2">
              <legend className="font-medium">Vad stämmer inte?</legend>
              {Object.entries(SIGNING_IDENTITY_DISPUTE_REASONS).map(([value, label], index) => (
                <label key={value} className="flex items-start gap-3">
                  <input type="radio" name="identity_dispute_reason" value={value} required defaultChecked={index === 0} className="mt-1 size-4 shrink-0" />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
            <label className="block">
              <span className="font-medium">Kommentar (krävs för Annat)</span>
              <textarea name="identity_dispute_comment" maxLength={SIGNING_IDENTITY_DISPUTE_COMMENT_MAX} rows={3}
                className="mt-1 w-full rounded-xl border border-slate-300 p-2" />
            </label>
            <button type="submit" className="rounded-2xl bg-slate-950 px-4 py-2 font-semibold text-white hover:bg-slate-800">
              Stoppa signeringen
            </button>
          </form>
        </details>
      ) : null}
    </section>
  )
}

/** The stop is shown only when the receipt read proves the link is revoked, never from the URL alone. */
export function showsSigningIdentityStop(identityParam: string | undefined, receiptError: unknown): boolean {
  if (identityParam !== 'disputed' || !receiptError || typeof receiptError !== 'object') return false
  const { code, message } = receiptError as { code?: unknown; message?: unknown }
  return code === '55000' && message === 'signature_link_revoked'
}

/** Shown instead of "the link cannot be used" when signing failed with "Stämmer inte" (contract signature_failed). */
export function SigningIdentityStopped() {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-950">
      <div role="status" className="mx-auto max-w-2xl rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-semibold">Signeringen misslyckades</h1>
        <p className="mt-3 text-sm leading-6 text-slate-700">
          Du har meddelat att personnumret inte stämmer. Signeringen har därför misslyckats och avtalet har inte tecknats. Länken går inte längre att använda.
        </p>
        <p className="mt-3 text-sm leading-6 text-slate-700">
          Din elhandlare kontrollerar dina uppgifter och skickar en ny signeringslänk om avtalet ska tecknas.
        </p>
      </div>
    </main>
  )
}
