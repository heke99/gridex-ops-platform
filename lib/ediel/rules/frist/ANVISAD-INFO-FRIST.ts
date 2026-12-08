// Information till kund med anvisat avtal (G2-ANVISAD-INFO, rättningsplanen steg 3).
// lib/customer-notifications/assignedSupplyInformation.ts kör regeln.
// Regeln är data; utvärderaren `frist` i utvarderare/frist.ts kör den.
// Fakta: informeradAt (när informationen skickades) och kontrolleradAt.
// Ankaret (`at`) är när anvisningen (Z04A) registrerades. Langd 0 kalenderdagar
// tolkar ”utan dröjsmål” som samma dag (HÄRLEDD). upprepningManader är
// intervallet för den kvartalsvisa informationen. Perioden slutar 2027-06-30 när
// systemet med anvisade elavtal avvecklas; F260 från 2027-07-01 hanteras inte här.
// Perioden börjar 2026-01-01 som de övriga bevakningsreglerna; kvartalskravet gäller
// redan enligt ellagen 9 kap. 7 § (Z04A-SUPPLIER-INFO).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'ANVISAD-INFO-FRIST',
  namn: 'Information till kund med anvisat avtal',
  beskrivning:
    'Anvisad leverantör informerar kunden utan dröjsmål om villkor, startdag och att avtalet är anvisat, och därefter minst en gång per kvartal om eget utbud och jämförelse.',
  gor: 'Räknar fram när den första informationen senast ska vara skickad efter anvisningen och hur många månader det får gå mellan de kvartalsvisa utskicken.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04'],
    varianter: ['Z04A'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'tar_emot',
  },
  helgflytt: 'ingen',
  utvardering: {
    typ: 'frist',
    utford: 'informeradAt',
    kontroll: 'kontrolleradAt',
    villkor: [],
  },
  perioder: [
    {
      giltigFran: '2026-01-01',
      giltigTill: '2027-06-30',
      params: {
        langd: 0,
        enhet: 'kalenderdagar',
        ankare: 'Z04A_REGISTRERAD',
        ankareSakerhet: 'HÄRLEDD',
        upprepningManader: 3,
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Svensk Elmarknadshandbok 26B',
        avsnitt: 'Elmarknadshandboken s. 76; Elmarknadshandboken s. 75',
        citat: 'minst en gång per kvartal särskilt lämna följande information till elanvändare med anvisat avtal',
        matrisId: 'Z04A-SUPPLIER-INFO',
      },
      matrisId: ['Z04A-SUPPLIER-INFO'],
      lage: 'manuell',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Utebliven information: skicka den omgående och registrera utskicket.',
  },
})
