import { outboxErrorText } from '@/lib/ediel/outbox/errorText'

const instructions = {
  message: 'Ett fel har registrerats. Kontrollera meddelandet och dess leveransstatus.',
  switch: 'Bytet behöver granskas. Kontrollera startdatum och nätägarens svar.',
  pause: 'Bytet är pausat. Kontrollera orsaken med ansvarig handläggare innan du går vidare.',
  request: 'Begäran behöver granskas. Kontrollera anläggningen och nätägarens svar.',
  transfer: 'Överföringen misslyckades. Kontrollera mottagarens anslutning och om uppgifterna kom fram.',
  domain: 'Domänen kunde inte verifieras. Be domänansvarig kontrollera inställningarna för e-post.',
}

function operationCause(value: string) {
  const part = value.trim()
  const outbox = outboxErrorText(part)
  if (outbox) return outbox
  if (part.startsWith('grid_owner_id saknas.')) return 'Välj mottagande nätägare.'
  if (part.startsWith('company_id saknas.')) return 'Välj bolag för ärendet.'
  if (part.startsWith('customer_id saknas.')) return 'Välj kund för ärendet.'
  if (part.startsWith('sender Ediel-id saknas.')) return 'Kontrollera bolagets Ediel-ID.'
  if (part.startsWith('receiver Ediel-id saknas.')) return 'Kontrollera mottagarens Ediel-ID.'
  if (part.startsWith('Ingen aktiv communication_route')) return 'Det saknas en aktiv sändningsväg. Kontrollera mottagaren.'
  if (part.startsWith('Flera aktiva routes matchar')) return 'Flera sändningsvägar stämmer. Kontrollera mottagaren.'
  if (part.startsWith('Vald route saknar Ediel route profile.')) return 'Koppla en Ediel-profil till sändningsvägen.'
  if (part.startsWith('Route profile finns men är avstängd')) return 'Kontrollera varför profilen för sändningsvägen är avstängd.'
  if (part.startsWith('Z13 kräver agreement_reference')) return 'Ange referensen till kundens fullmakt för begäran om uppgifter.'
  if (part.startsWith('Z03 får inte skickas via vanlig mail')) return 'Ordna en sändningsväg via Ediel för anmälan om leverantörsbyte.'
  if (part.startsWith('Ediel-miljö (test/produktion) saknas.')) return 'Kontrollera om ärendet gäller test eller produktion.'
  if (part.startsWith('Production får inte använda testadress')) return 'Kontrollera mottagaradressen. En testadress får inte användas i produktion.'
  if (part.startsWith('Production-send kräver aktiv production route profile.')) return 'Kontrollera att profilen är aktiv för produktion.'
  if (part.startsWith('Production-send kräver aktiv transportprofil')) return 'Kontrollera transportprofilen och den kopplade brevlådan.'
  if (part.startsWith('Testsend kräver aktiv test route profile')) return 'Välj en aktiv sändningsväg för test.'
  // Ärendets egen svenska motivering ska kunna läsas utan att öppna felsökningsuppgifter.
  if (/^(Ånger registrerad|Process avbruten|Kund nekad\/blockerad|Driftuppgift blockerar leverantörsbyte): /.test(part)) return part
  if (/^(Aktivt nätägaravtal saknas\.|Flera aktiva nätägaravtal matchar\.|Fullmaktsunderlaget har ersatts\.|Svar från annan nätägare |Anläggnings-ID\/mätpunkts-ID saknas\.)/.test(part)) return part
  return null
}

function visibleCause(reason: string, kind: keyof typeof instructions) {
  if (kind === 'pause' && /^[\p{L}\p{N}.,!()/' -]+$/u.test(reason) && /[åäö]|\b(kund(en)?|avbrutet|pausad|avvakta|avtal|saknas|vill|inväntar)\b/i.test(reason)) return reason
  const causes = reason.split(' | ').map(operationCause).filter(Boolean)
  return [...new Set(causes)].join(' ')
}

// Only for existing platform diagnostics. Keep the original value available
// to the same reader while keeping it out of the main status text.
export function OperationFailure({ reason, kind }: { reason: string; kind: keyof typeof instructions }) {
  const uncertain = ['delivery_uncertain_after_stale_processing_lock', 'delivery_uncertain_after_provider_send', 'delivery_uncertain'].includes(reason)
  const advice = uncertain
    ? 'Det är oklart om meddelandet kom fram. Kontrollera leveransen innan du gör ett nytt försök.'
    : visibleCause(reason, kind) || instructions[kind]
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
