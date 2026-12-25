import { outboxErrorText } from '@/lib/ediel/outbox/errorText'

const instructions = {
  message: 'Ett fel har registrerats. Kontrollera meddelandet och dess leveransstatus.',
  switch: 'Bytet behöver granskas. Kontrollera startdatum och nätägarens svar.',
  pause: 'Bytet är pausat. Kontrollera orsaken med ansvarig handläggare innan du går vidare.',
  request: 'Begäran behöver granskas. Kontrollera anläggningen och nätägarens svar.',
  transfer: 'Överföringen misslyckades. Kontrollera mottagarens anslutning och om uppgifterna kom fram.',
  domain: 'Domänen kunde inte verifieras. Be domänansvarig kontrollera inställningarna för e-post.',
}

// Only for existing platform diagnostics. Keep the original value available
// to the same reader while keeping it out of the main status text.
export function OperationFailure({ reason, kind }: { reason: string; kind: keyof typeof instructions }) {
  const uncertain = ['delivery_uncertain_after_stale_processing_lock', 'delivery_uncertain_after_provider_send', 'delivery_uncertain'].includes(reason)
  const advice = uncertain
    ? 'Det är oklart om meddelandet kom fram. Kontrollera leveransen innan du gör ett nytt försök.'
    : (kind === 'message' && outboxErrorText(reason)) || instructions[kind]
  return (
    <div>
      {advice}
      <details className="mt-1 text-xs">
        <summary className="cursor-pointer font-semibold">Tekniska uppgifter</summary>
        <p className="mt-1 whitespace-pre-wrap break-words">{reason}</p>
      </details>
    </div>
  )
}
