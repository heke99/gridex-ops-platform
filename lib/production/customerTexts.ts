import type { SettlementSettings } from './companySettings'
import { kronorFromOre } from './oreText'
import type { Settings } from './selfBilling'

/** PB.11: utkast till bolagets egna brev. De visas för att kopieras. Inget skickas härifrån, och avsändaren är alltid bolaget. */
export type CustomerDraft = { key: 'started' | 'vat' | 'price' | 'ended' | 'self_billing'; title: string; when: string; subject: string; body: string }
export function customerDrafts({ companyName, settlement, selfBilling }: { companyName: string; settlement: SettlementSettings; selfBilling: Settings | null }): CustomerDraft[] {
  const heading = settlement.invoiceHeading || 'Produktion'
  const minimum = settlement.minimumPayoutOre === null ? '' : ` när beloppet är minst ${kronorFromOre(settlement.minimumPayoutOre)} kr`
  const how = settlement.mode === 'pay_out' ? `Vi betalar ut ersättningen till ditt konto${minimum}. Din elfaktura betalar du som vanligt.`
    : `Vi drar av ersättningen på din elfaktura. Den står där som raden "${heading}" med minus framför. ` + (settlement.surplus === 'pay_out'
      ? `Är ersättningen större än fakturan betalar vi ut resten${minimum}.` : 'Är ersättningen större än fakturan sparar vi resten till nästa faktura.')
  const objection = selfBilling?.approvalMethod === 'silent' && selfBilling.objectionDays
    ? `Stämmer något inte säger du till inom ${selfBilling.objectionDays} dagar från fakturadagen. ${selfBilling.objectionInstructions ?? ''}`.trim() : selfBilling?.approvalInstructions ?? '[Så godkänner du: fyll i bolagets villkor för självfakturering först]'
  const letter = (...parts: string[]) => ['Hej [kundens namn]!', ...parts, `Vänliga hälsningar\n${companyName}`].join('\n\n')
  return [
    { key: 'started', title: 'Vi tar emot kundens el', when: 'När mottagningen är registrerad.', subject: 'Nu tar vi emot elen du producerar',
      body: letter('Från och med [startdatum] tar vi emot den el som du producerar och som du inte använder själv. Det gäller anläggning [anläggnings-id].', how, 'Du behöver inte skicka någon faktura till oss. Allt står på samma faktura som din el, även när det inte finns något att betala.') },
    { key: 'vat', title: 'Fråga om moms', when: 'När kundens momsuppgift saknas.', subject: 'Vi behöver veta hur du är momsregistrerad',
      body: letter('För att räkna ut din ersättning rätt behöver vi veta om du är momspliktig för elen du säljer.', 'Svara med ett av följande:\n1. Jag är undantagen från moms för elen.\n2. Jag är momspliktig. Mitt momsnummer är: [fyll i].', 'Är du osäker kan du fråga Skatteverket. Tills vi har ditt svar väntar ersättningen. Den försvinner inte.') },
    { key: 'price', title: 'Nytt pris eller nya villkor', when: 'Före ändringen. Fliken visar hur långt i förväg beskedet måste ges.', subject: 'Ny ersättning för din el',
      body: letter('Från och med [datum] ändrar vi ersättningen för elen du producerar.', 'I dag gäller: [nuvarande pris och avgift]\nFrån [datum] gäller: [nytt pris och ny avgift]', 'Orsak: [skäl]', 'Vill du inte ha kvar avtalet kan du säga upp det enligt villkoren i ditt avtal.') },
    { key: 'ended', title: 'Mottagningen upphör', when: 'När kunden flyttar, byter eller säger upp.', subject: 'Vi slutar ta emot din el',
      body: letter('Från och med [slutdatum] tar vi inte längre emot elen från anläggning [anläggnings-id].', 'Har du ersättning kvar efter din sista faktura betalar vi ut den. Vi kontaktar dig om vilket konto pengarna ska till. Skicka aldrig ditt kontonummer i ett vanligt mejl.') },
    { key: 'self_billing', title: 'Självfaktura utan elfaktura', when: 'När månaden har produktion men ingen elfaktura.', subject: 'Din ersättning för el, [månad]',
      body: letter('Här är underlaget för elen du producerade i [månad]. Vi har gjort fakturan åt dig, så du behöver inte skicka någon egen.', 'Ersättning: [belopp] kr', objection) },
  ]
}
