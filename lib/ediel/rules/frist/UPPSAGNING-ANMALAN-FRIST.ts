// Anmälan av uppsägning till nätföretaget (G2-UPPSAGNING-2027, rättningsplanen steg 3).
// Uppgiften och bevakningen i lib/customer-contracts/terminationGridNotice.ts kör regeln.
// Regeln är data; utvärderaren `frist` i utvarderare/frist.ts kör den.
// Fakta: anmaldAt (när anmälan till systemansvarig gjordes, med kvitto) och
// kontrolleradAt (bevakningens tid). Ankaret (`at`) är när leverantören faktiskt sade
// upp avtalet i uttagspunkten (R44.3 J03, T26, B.Q28), inte när uppsägningen
// registrerades i OPS; registreringstiden sparas separat. Langd 0 kalenderdagar =
// samma dag (Stockholm), utan helgflytt: lagen säger samma dag. Kanal och format saknas
// (L27-01), så ingen Ediel-sändning sker och ingen Z-kod (inte Z08H) väljs; läget är
// manuell enligt Svk37 (manuell rutin med kvitto och tidsstämpel).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UPPSAGNING-ANMALAN-FRIST',
  namn: 'Anmälan av uppsägning samma dag',
  beskrivning:
    'Från 2027-01-01 ska en elleverantör som säger upp ett avtal om leverans av el i en uttagspunkt anmäla uppsägningen samma dag (elmarknadslagen 12 kap. 12 §).',
  gor: 'Räknar fram när anmälan senast ska vara gjord, räknat från när leverantören sade upp avtalet, och avgör om anmälan gjordes i tid, saknas efter fristen eller fortfarande kan göras.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['ANMALAN UPPSAGNING'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'skickar',
  },
  helgflytt: 'ingen',
  utvardering: {
    typ: 'frist',
    utford: 'anmaldAt',
    kontroll: 'kontrolleradAt',
    villkor: [],
  },
  perioder: [
    {
      giltigFran: '2027-01-01',
      giltigTill: null,
      params: {
        langd: 0,
        enhet: 'kalenderdagar',
        ankare: 'UPPSAGNING_GJORD',
        ankareSakerhet: 'KÄLLA',
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Elmarknadslag (2026:1281)',
        avsnitt: 's. 12 kap. 12 §',
        citat: 'som säger upp ett avtal om leverans av el i en uttagspunkt ska samma dag anmäla uppsägningen till den systemansvariga',
        matrisId: 'FT-04',
      },
      ovrigaKallor: [
        {
          dokument: 'SFS 2026:1281 12 kap. 12',
          avsnitt: 'SFS 2026:1281 12 kap. 12 §; SFS 2026:1522 12 kap. 24 § p. 1',
          citat:
            'SFS 2026:1281 12 kap. 12 §: ”En elleverantör som säger upp ett avtal om leverans av el i en uttagspunkt ska samma dag anmäla uppsägningen till den systemansvariga.”',
          matrisId: 'Svk37',
        },
      ],
      matrisId: ['FT-04', 'Svk37'],
      lage: 'manuell',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Saknad anmälan efter fristen: anmäl omgående och spara kvitto med tidsstämpel (Svk37).',
  },
})
