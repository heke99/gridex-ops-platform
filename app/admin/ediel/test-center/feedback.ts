import { adminProblem } from '@/lib/admin/adminProblem'
// r4456: 19.4
const testProblems = new Map([
  ['ambiguous_tenant_ediel_route_profile', 'Flera sändningsvägar stämmer. Granska profilerna för bolaget.'],
  ['ambiguous_active_ediel_mailbox_binding', 'Flera aktiva brevlådor stämmer. Granska kopplingen till sändningsvägen.'],
  ['Ett AGT-test är redan aktivt. Avsluta eller markera det som misslyckat innan du startar ett nytt.', 'Ett AGT-test är redan aktivt. Avsluta eller markera det som misslyckat innan du startar ett nytt.'],
  ['AGT-låsningen saknar verifierad identitet efter sparning.', 'Testlåset kunde inte bekräftas. Kontrollera aktiva AGT-test.'],
  ['AGT-låsningen kunde inte verifieras för den skapade testkörningen.', 'Kontrollera testlåset och den nya AGT-körningen.'],
  ['Test Center fakturamånad måste anges som YYYY-MM.', 'Ange fakturamånaden som ÅÅÅÅ-MM.'],
  ['Test Center hittade inte valt Ediel-meddelande.', 'Meddelandet hittades inte. Kontrollera valt bolag och meddelande.'],
  ['Test Center kunde inte återläsa behandlat Ediel-meddelande.', 'Meddelandet kunde inte läsas efter behandlingen. Kontrollera testhistoriken.'],
  ['Test Center runtime får endast behandla Ediel-meddelanden i testmiljö.', 'Välj ett Ediel-meddelande i testmiljön.'],
  ['Test Center runtime kräver ett inkommande Ediel-meddelande.', 'Välj ett inkommande Ediel-meddelande.'],
  ['Test Center runtime accepterar endast UTILTS för mätvärde-till-faktura-kedjan.', 'Välj ett mätvärdesmeddelande för fakturatestet.'],
  ['Test Center runtime stoppades: Ediel-meddelandet tillhör inte valt bolag.', 'Välj ett meddelande som tillhör valt bolag.'],
  ['Test Center runtime stoppades: Ediel-meddelandet måste vara explicit kopplat till vald testkund före mätvärdesingest.', 'Kontrollera att meddelandet är kopplat till vald testkund.'],
])

// Vissa anrop lägger till tekniska uppgifter. Visa endast rådet för den kända orsaken.
const testAdvice: [string, string][] = [
  ['Okänt Ediel-testfall:', 'Välj ett känt testfall för rollen och testserien.'],
  ['Ogiltig Test Center-miljö:', 'Välj en giltig testmiljö.'],
  ['Test Center får aldrig köras mot produktionsmiljö.', 'Välj en isolerad testmiljö. Produktion får inte användas.'],
  ['Test Center runtime stoppades av miljöspärren:', 'Kontrollera att bolag, kund, anläggning och mätpunkt hör till testmiljön.'],
  ['Test Center saknar meteringPointId', 'Kontrollera meddelandets koppling till mätpunkten.'],
  ['UTILTS skapade eller återanvände inga', 'Inga mätvärden kunde läsas in. Kontrollera mätvärdesmeddelandet.'],
  ['inte alla ingesterade', 'Kontrollera att samtliga mätvärden hör till rätt bolag, kund och mätpunkt.'],
  ['återanvänt canonical', 'Kontrollera att tidigare mätvärden kan spåras till meddelandet.'],
  ['ett eller flera mätvärden', 'Alla mätvärden får inte faktureras. Granska deras status.'],
  ['exakt billing-underlag', 'Fakturaunderlaget kunde inte läsas. Kontrollera vilket underlag som skapades.'],
  ['billing-underlaget är inte', 'Kontrollera varför fakturaunderlaget inte har godkänts.'],
  ['billing-underlaget innehåller mätvärdesluckor.', 'Mätvärden saknas. Kontrollera vilka intervall som behöver kompletteras.'],
  ['billing-underlaget saknar källmätvärden.', 'Kontrollera att fakturaunderlaget går att spåra till mätvärdena.'],
  ['billing-underlaget ligger i fel', 'Jämför fakturaunderlagets månad med vald testmånad.'],
  ['billing-underlagets totala', 'Kontrollera summan av mätvärdena i kWh.'],
  ['billing-underlaget saknar giltigt elområde.', 'Kontrollera fakturaunderlagets elområde.'],
  ['billing-underlaget saknar canonical', 'Kontrollera kundavtalet för fakturaunderlaget.'],
  ['exakt ett ready billing-underlag', 'Kontrollera att det finns precis ett godkänt fakturaunderlag för perioden.'],
  ['inget fakturautkast', 'Fakturautkast saknas. Kontrollera underlaget.'],
  ['flera aktiva fakturautkast', 'Granska de dubbla fakturautkasten för samma underlag.'],
  ['fakturautkastet saknar pricing-run.', 'Kontrollera att fakturautkastet har en prisberäkning.'],
  ['hela faktura-/pricing-grafen', 'Kontrollera kopplingen mellan faktura och prisberäkning.'],
  ['kundfakturan har oväntad status.', 'Kontrollera fakturans status innan du fortsätter.'],
  ['pricing-run är inte låst.', 'Prisberäkningen är inte låst. Granska beräkningen.'],
  ['fakturans juridiska', 'Kontrollera att fakturans beräkningsunderlag har sparats.'],
  ['kWh skiljer sig', 'Jämför kWh i mätunderlag, export och faktura.'],
  ['fakturabeloppet skiljer sig', 'Jämför fakturabeloppet med den låsta prisberäkningen.'],
  ['kundfakturan saknar giltigt elområde.', 'Kontrollera elområdet på kundfakturan.'],
  ['fakturaförberedelsen', 'Fakturautkastet kunde inte bekräftas. Granska testets fakturaunderlag.'],
]

export function testFeedback(status: string, message: string) {
  if (status === 'success') return 'Kontrollera resultatet i testhistoriken. Öppna AGT eller Systemtester för att fortsätta.'
  if ([
    'Bolag, testkund, Ediel-meddelande och fakturamånad krävs.',
    'Bolag, testkund och fakturamånad krävs.',
    'EDIFACT-filen får vara högst 2 MB.',
    'Ladda upp en EDIFACT-fil eller klistra in EDIFACT-innehåll.',
  ].includes(message)) return message
  if (message === 'Den uppladdade EDIFACT-filen är tom.') return 'EDIFACT-filen är tom. Välj en fil med innehåll.'
  if (message === 'Testlås saknas.') return 'Testlåset saknas. Läs in testlåsen på nytt.'
  if (message === 'Ogiltigt Testcenter-scenario.') return 'Välj ett giltigt testscenario.'
  const advice = testProblems.get(message) ?? testAdvice.find(([start]) => message.startsWith(start) || message.startsWith('Fakturatest blockerad: ' + start))?.[1]
  if (advice) return advice.includes('kunde inte läsas') ? adminProblem('GX-TEST-READ',advice) : advice
  if (message === 'Välj bolag/tenant.') return 'Välj ett bolag innan du fortsätter.'
  if (message === 'Välj testfall.' || message === 'Starta detta prov under Systemtester för att kontrollera utgångsläget.') return message
  if (message === 'Välj en giltig aktörsroll explicit.') return 'Välj aktörsroll i listan.'
  return 'Testet kunde inte bekräftas. Kontrollera testunderlaget, körningshistoriken och aktiva testlås.'
}
