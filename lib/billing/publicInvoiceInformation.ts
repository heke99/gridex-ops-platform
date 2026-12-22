import type { CompanyInvoiceInformation } from '@/lib/billing/invoiceInformationStore'
import { energyMixForInvoice, energyMixText, type CompanyEnergyMix } from '@/lib/billing/invoiceLegalInformation'

/**
 * FK-07 / N18: the page the invoice refers to. Points 8-16 of förordning (2023:242) 9 § (7-15 of förordning
 * (2026:1522) 12 § from 2027), EIFS 2024:2 3 kap. 6 § and 4 kap. 6-8 §§, and EIFS 2025:4 2 kap. Only the company's
 * public facts are used. A fact the company has not filled in is stated as missing, never made up.
 */
export type PublicSection = { id: string; title: string; paragraphs: string[]; links?: Array<{ label: string; href: string }> }

export type PublicInvoiceInformation = {
  companyName: string
  orgNumber: string | null
  address: string | null
  contact: string[]
  energyMix: CompanyEnergyMix | null
  sections: PublicSection[]
}

const link = (label: string, host: string) => ({ label, href: `https://${host}` })

export function buildPublicInvoiceInformation(information: Omit<CompanyInvoiceInformation, 'revision'>, today: string): PublicInvoiceInformation | null {
  const { company, complaints } = information
  if (!company.legalName) return null
  const contact = [company.phone ? `Telefon ${company.phone}` : null, company.email ? `E-post ${company.email}` : null,
    company.serviceHours ? `Öppettider ${company.serviceHours}` : null].filter((line): line is string => line !== null)
  const askService = 'Kontakta vår kundtjänst för den här uppgiften.'
  const mix = energyMixForInvoice(information.energyMix, today)
  const complaintContact = [complaints.contact, complaints.phone ? `telefon ${complaints.phone}` : null, complaints.email ? `e-post ${complaints.email}` : null,
    complaints.address].filter(Boolean).join(', ')
  return {
    companyName: company.legalName,
    orgNumber: information.orgNumber,
    address: information.address,
    contact,
    energyMix: mix && !mix.noSales ? { ...mix } : null,
    sections: [
      { id: 'uppsagning', title: 'Säga upp ditt elavtal', paragraphs: [
        'Du säger upp avtalet genom att kontakta vår kundtjänst. Uppsägningstiden och en eventuell bindningstid står i ditt avtal.',
        'Ett avtal som löper tills vidare kan du som konsument eller litet företag säga upp utan avgift. Om du säger upp ett tidsbestämt avtal med helt eller delvis fast pris i förtid kan en avgift tas ut. Det gäller bara om det tydligt framgår av avtalet att avgiften får tas ut och vad den omfattar. Avgiften ska vara skälig och får inte vara högre än den direkta ekonomiska förlust som uppsägningen orsakar.',
      ] },
      { id: 'byte', title: 'Byta elleverantör', paragraphs: [
        'Du kan när som helst byta elleverantör. Bytet ska vara genomfört inom tre veckor från din begäran och är kostnadsfritt för konsumenter och små företag. Det är bara elhandeln som byts; ditt elnätsföretag är detsamma.',
        'Genom att jämföra och byta kan du få ett pris eller villkor som passar dig bättre. När leveransen upphör får du en slutfaktura inom sex veckor.',
      ] },
      { id: 'jamfor', title: 'Jämföra elavtal', paragraphs: [
        'Elpriskollen är ett oberoende jämförelseverktyg som tillhandahålls av Energimarknadsinspektionen. Där kan du jämföra erbjudanden från olika elleverantörer.',
      ], links: [link('elpriskollen.se', 'elpriskollen.se')] },
      { id: 'energikallor', title: 'Energikällor och miljöpåverkan', paragraphs: mix
        ? [energyMixText(mix), ...(mix.source ? [`Så är uppgifterna framtagna: ${mix.source}`] : [])]
        : [`Uppgifter om energikällor och miljöpåverkan är inte publicerade ännu. ${askService}`] },
      { id: 'tjanster', title: 'Övriga tjänster', paragraphs: [company.otherServices ?? askService] },
      { id: 'ersattning', title: 'Ersättning och återbetalning', paragraphs: [company.compensationTerms ?? askService] },
      { id: 'klagomal', title: 'Klagomål', paragraphs: [
        complaintContact ? `Lämna ditt klagomål till ${complaintContact}.` : 'Lämna ditt klagomål till vår kundtjänst.',
        ...(complaints.description ? [complaints.description] : []),
      ] },
      { id: 'rattigheter', title: 'Dina rättigheter som konsument', paragraphs: [
        'Leverans: Vi måste leverera el till dig tills du byter elleverantör eller slutar ta ut el, om inte elnätsföretaget har rätt att avbryta överföringen.',
        'Avtal som löper ut: Du ska få information tidigast 90 och senast 60 dagar innan ett tidsbestämt avtal löper ut, om när det upphör och vad som händer sedan.',
        'Ändrade villkor: Innan villkoren ändras i ett avtal som löper tills vidare ska du få ett särskilt meddelande senast två månader innan de börjar gälla, med uppgift om din rätt att säga upp avtalet. Om priset ändras ska du få veta skälen.',
        'Fakturering: Fakturan ska bygga på din uppmätta förbrukning. Saknas mätvärden får den bygga på beräknad förbrukning. Har du en mätare som kan fjärravläsas ska du få faktura minst en gång per kvartal. Du kan få fakturan i elektronisk form och vi får inte ta betalt för att skicka den.',
        'Betalningssätt: Du ska erbjudas flera sätt att betala. En avgift för ett visst betalningssätt får inte vara högre än kostnaden för det.',
        'Dynamiskt elpris: Innan du ingår ett avtal med dynamiskt elpris eller med fast löptid och pris ska du få information om möjligheter, kostnader och risker.',
        'Egen el: Vi ska på skäliga villkor ta emot el som matas in från din anläggning, om du inte har avtalat med någon annan om det.',
        'Andra eltjänster: Du får köpa och sälja andra eltjänster än elleverans oberoende av ditt avtal med oss.',
      ] },
      { id: 'tvist', title: 'Om vi inte kommer överens', paragraphs: [
        'Konsumenternas energimarknadsbyrå ger kostnadsfri och oberoende vägledning och är gemensam kontaktpunkt för frågor om dina rättigheter, gällande regler och tvistlösning på elmarknaden.',
        'Du kan få tvisten prövad av Allmänna reklamationsnämnden (ARN) utan domstol. Postadress: Box 174, 101 23 Stockholm. En tvist kan också prövas av allmän domstol.',
      ], links: [link('energimarknadsbyran.se', 'www.energimarknadsbyran.se'), link('arn.se', 'www.arn.se')] },
      { id: 'radgivning', title: 'Råd om energi och flexibel elanvändning', paragraphs: [
        'Din kommuns energi- och klimatrådgivare ger oberoende råd om hur du kan använda energi effektivare. Energimarknadsinspektionen har information om hur du kan anpassa din elanvändning.',
      ], links: [link('energiochklimatradgivningen.se', 'energiochklimatradgivningen.se'), link('ei.se/kundflex', 'ei.se/kundflex')] },
    ],
  }
}
