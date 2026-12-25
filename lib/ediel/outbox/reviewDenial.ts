// SQLSTATE 42501 kan avse både avsändarens rätt och sändningsläget.
// Spara bara exakt kända namn från journalerna. Övriga får SQL-standardnamnet.
const explanations = {
  ediel_transport_actor_not_authorized: 'Sändningen nekades. Kontrollera avsändarens behörighet och om bolaget får sända meddelandet.',
  outbound_dispatch_actor_unavailable: 'Sändningen kunde inte förberedas. Kontrollera användarens behörighet hos bolaget och bolagets sändningsläge.',
  ediel_transport_technical_contrl_basis_mismatch: 'Underlaget för CONTRL stämmer inte. Jämför kvittensen med originalet.',
  ediel_transport_service_required: 'Tjänsten fick inte förbereda sändningen. Be systemansvarig kontrollera tjänstens behörighet.',
  outbound_dispatch_service_required: 'Tjänsten nekades åtkomst. Be systemansvarig kontrollera tjänstens behörighet.',
  outbound_dispatch_worker_fence_lost: 'Sändningsförsöket saknar en bekräftad ägare. Kontrollera vem som hanterar meddelandet.',
  outbound_dispatch_attempt_unavailable: 'Sändningsförsöket kunde inte verifieras. Kontrollera vilket försök som hör till meddelandet.',
  outbound_dispatch_message_unavailable: 'Meddelandet kunde inte verifieras. Kontrollera originalet och valt bolag.',
  utilts_e73_agreement_required: 'Avtalet för mätvärdesbegäran kunde inte styrkas. Kontrollera att avtalet gäller.',
  insufficient_privilege: 'Sändningen nekades. Kontrollera behörigheten för det valda bolaget.',
} as const

export function reviewDenial(message: unknown) {
  const name = typeof message === 'string' && Object.hasOwn(explanations, message)
    ? message as keyof typeof explanations : 'insufficient_privilege'
  return {
    metadata: { errorCode: '42501', errorName: name },
    reason: explanations[name] + ' Kontrollera sändningslåset och transportjournalen innan ett nytt försök görs. (42501)',
  }
}

const denialReasons = new Set(Object.keys(explanations).map(name => reviewDenial(name).reason))

export function isReviewDenialReason(lastError: unknown): lastError is string {
  return typeof lastError === 'string' && denialReasons.has(lastError)
}
