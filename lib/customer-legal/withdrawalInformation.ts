// Den enda källan till kundtexten om ångerrätt (lag 2005:59 2 kap. 2 § p 10,
// 2 a §, 4 § och 10 a §): standardversionen av villkorsmodulerna withdrawal_right
// och withdrawal_form, bilagan i ångermejlet och beviset för fullständig
// information. Migreringen 20261222872000 publicerar exakt samma text;
// __tests__/withdrawal-information-module.test.ts jämför dem med hash.
//
// Blanketten följer standardformuläret för utövande av ångerrätten (direktiv
// 2011/83/EU bilaga I del B, som Konsumentverkets ångerblankett bygger på).
import { createHash } from 'node:crypto'

/** The function's name on every surface (10 a §: clearly labelled). */
export const WITHDRAWAL_FUNCTION_LABEL = 'Ångra avtalet här'
/** The button that sends the withdrawal in the separate last step. */
export const WITHDRAWAL_CONFIRM_LABEL = 'Bekräfta ånger'
export const WITHDRAWAL_INFORMATION_VERSION_LABEL = 'ops-standard-2026-12-angerfunktion'

export const WITHDRAWAL_RIGHT_TITLE = 'Information om ångerrätt'
export const WITHDRAWAL_RIGHT_BODY = `1. Din ångerrätt
Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det, utan att ange något skäl. Är den sista dagen en lördag, en söndag eller en helgdag kan du ångra avtalet till och med nästa vardag.

2. Så ångrar du avtalet
Du ångrar dig genom att lämna eller skicka ett tydligt meddelande om det till {{legal_name}}, {{company_address}}, {{customer_service_email}}. Det räcker att du skickar meddelandet innan ångerfristen har gått ut. Du kan använda ångerblanketten som hör till avtalet, men du måste inte göra det.

3. Var ångerfunktionen finns
Du kan också ångra avtalet på webben utan att logga in, med funktionen ”Ångra avtalet här”. Den finns via länken i mejlet med information om ångerrätt som du får efter att du har tecknat avtalet, och på Mina sidor under Mina avtal. Tecknade du avtalet via en signeringslänk finns den också på sidan där du signerade: öppna signeringslänken igen. När du har bekräftat att du vill ångra avtalet får du ett kvitto med tidpunkten.

4. Om du inte har fått fullständig information om ångerrätten
Då börjar ångerfristen inte löpa förrän du får informationen. Rätten att ångra avtalet upphör dock senast ett år efter den dag då ångerfristen annars skulle ha gått ut.

5. Om leveransen börjar under ångerfristen
Leveransen börjar under ångerfristen bara om du uttryckligen har begärt det. Ångrar du avtalet efter att leveransen har börjat på din begäran betalar du för den el som har levererats fram till att du ångrade dig. Har du inte begärt det betalar du inget för den elen.

6. Återbetalning
Har du betalat något som du ska få tillbaka betalar {{legal_name}} tillbaka det utan onödigt dröjsmål och senast inom 14 dagar från den dag vi fick ditt meddelande. Du får tillbaka pengarna på samma sätt som du betalade, om vi inte har kommit överens om något annat, och det kostar dig inget.`

export const WITHDRAWAL_FORM_TITLE = 'Ångerblankett'
export const WITHDRAWAL_FORM_BODY = `Standardformulär för utövande av ångerrätten
Fyll i och skicka tillbaka det här formuläret endast om du vill ångra avtalet.

Till: {{legal_name}}, {{company_address}}, {{customer_service_email}}

Jag/Vi* meddelar härmed att jag/vi* frånträder mitt/vårt* köpeavtal avseende följande varor*/tjänster*: leverans av el, avtalsnummer ____________________

Beställdes den*/mottogs den*: ____________________

Konsumentens namn: ____________________

Konsumentens adress: ____________________

Konsumentens underskrift (endast om formuläret lämnas på papper): ____________________

Datum: ____________________

* Stryk det som inte gäller.`

/** The module hash as public.legal_template_versions stores it. */
export function withdrawalModuleSha256(title: string, body: string): string {
  return createHash('sha256').update(`${title}\n${body}`, 'utf8').digest('hex')
}

export type WithdrawalInformationCompany = {
  legalName: string
  postalAddress: string | null
  email: string | null
}

/**
 * The text with the company's own details. A detail the company has not
 * registered is left out, never invented.
 */
export function renderWithdrawalInformationText(body: string, company: WithdrawalInformationCompany): string {
  const contact = [company.legalName, company.postalAddress, company.email].map((value) => value?.trim()).filter(Boolean).join(', ')
  return body
    .replaceAll('{{legal_name}}, {{company_address}}, {{customer_service_email}}', contact)
    .replaceAll('{{legal_name}}', company.legalName.trim())
}
