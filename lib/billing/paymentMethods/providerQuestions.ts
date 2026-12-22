/**
 * What must be confirmed with each invoice provider before a payment method can be sent
 * automatically. The repository documents no field for it: Capway's PUT /v1/Invoices creates an
 * invoice (paymentCode, paymentProductCode, invoiceChannel and preferredChannel are sent as company
 * defaults without a documented meaning for the payment method) and there is no customer update; the
 * Nordfin export is an invoice file. Until the answers exist staff change the method by hand.
 */
const PROVIDER_LABELS: Readonly<Record<string, string>> = Object.freeze({ capway_aptic: 'Capway', nordfin: 'Nordfin', file_export: 'filexport' })

export function invoiceProviderLabel(provider: string | null): string {
  if (!provider) return 'ingen fakturaleverantör vald'
  return PROVIDER_LABELS[provider] ?? provider
}

export const PROVIDER_PAYMENT_METHOD_QUESTIONS: readonly { provider: string; questions: readonly string[] }[] = Object.freeze([
  {
    provider: 'Capway',
    questions: [
      'Vilket fält anger hur kunden betalar (bankgiro/OCR, autogiro, e-faktura i internetbanken, Swish, kort) och vilka värden är tillåtna? Är det paymentCode, paymentProductCode eller invoiceChannel på PUT /v1/Invoices, eller ett annat fält?',
      'Sätts betalsättet per faktura eller på kunden? Finns ett anrop för att ändra en befintlig kund, och vilket svar bekräftar att ändringen är gjord?',
      'Vem tar emot och förvarar autogiromedgivandet? Hur får vi dess status och en maskerad referens utan kontonummer?',
      'Hur avslutas autogiro, och från vilken faktura gäller ett ändrat betalsätt? Vad händer med fakturor som redan är skickade?',
      'Stöder ni Swish och kort på fakturan för vårt avtal, i testmiljön och i drift?',
      'Tar ni ut någon avgift av kunden för något betalsätt? Den ska i så fall stängas av.',
    ],
  },
  {
    provider: 'Nordfin',
    questions: [
      'Vilket element i fakturafilen (eller vilken separat fil) anger kundens betalsätt, och vilka värden är tillåtna?',
      'Hur ändras betalsättet för en befintlig kund mellan två fakturor, och vilken kvittens får vi när det är ändrat?',
      'Vem tar emot och förvarar autogiromedgivandet? Hur får vi dess status och en maskerad referens utan kontonummer?',
      'Hur avslutas autogiro, och från vilken faktura gäller ett ändrat betalsätt? Vad händer med fakturor som redan är skickade?',
      'Stöder ni e-faktura i internetbanken, Swish och kort?',
      'Tar ni ut någon avgift av kunden för något betalsätt? Den ska i så fall stängas av.',
    ],
  },
])
