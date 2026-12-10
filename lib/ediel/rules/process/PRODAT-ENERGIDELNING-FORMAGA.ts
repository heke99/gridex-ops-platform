// Läge manuell: ett meddelande för energidelning hålls för manuell granskning utan APERAK
// (lib/ediel/core/futureCapabilityPolicy.ts) tills DGI-rollen och energidelningen är verifierade.
// Registret anger vilka transaktionstyper och varianter som är energidelning vid ett datum;
// spärren ligger i förmågan, inte i regeln (beslut 2026-12-07: DGI startar först när rollen är verifierad).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-ENERGIDELNING-FORMAGA',
  namn: 'Energidelning i PRODAT: transaktionstyp S19 och varianterna Z13S–Z18S',
  beskrivning: 'Från P 27.A r1 (2027-04-01) anger transaktionstyp S19 start eller slut av energidelning i Z13, Z14, Z15 och Z18 (varianterna Z13S, Z14S, Z15S och Z18S); S17 och S18 används inte vid energidelning. I P 26.A r4 går energidelning inte att skilja från annan datadelning på tråden (S17).',
  gor: 'Ger förmågan energidelning de transaktionstyper och varianter som identifierar energidelning vid datumet. Förmågan håller sådana meddelanden, vid både sändning och mottagning, tills DGI-rollen är verifierad.',
  kategori: 'process',
  steg: 'mottagning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z13', 'PRODAT Z14', 'PRODAT Z15', 'PRODAT Z18'],
    roller: ['DGI', 'OMBUD'],
    riktning: 'bada',
  },
  utvardering: { typ: 'matrisrad' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { transaktionstyper: [], varianter: [] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 60; P 26.A r4 s. 20; P 26.A r4 s. 67; P 26.A r4 s. 124; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: 'Kräv CCI++Z13 och CAV+S17 för Z13V.',
        matrisId: 'FK-PF-Z13V-223',
        matrisFalt: 'regel',
      },
      matrisId: ['FK-PF-Z13V-223'],
      lage: 'manuell',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { transaktionstyper: ['S19'], varianter: ['Z13S', 'Z14S', 'Z15S', 'Z18S'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 26.A r4; P 27.A r1',
        avsnitt: 'P 26.A r4 s. 36; P 26.A r4 s. 33; P 26.A r4 s. 139; P 27.A r1 s. 8; P 27.A r1 s. 16; P 27.A r1 s. 36; P 27.A r1 s. 139–142',
        citat: 'Transaktionstyp S19 (start eller slut av energidelning) används vid energidelning, S17 och S18 används ej',
        matrisId: 'V12',
      },
      ovrigaKallor: [
        {
          dokument: 'P 27.A r1',
          avsnitt: 'P 27.A r1 s. 20; P 27.A r1 s. 33; P 27.A r1 s. 36; P 27.A r1 s. 15; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
          citat: 'Bygg CCI++Z13 följt av CAV+S19 i Z13S.',
          matrisId: 'FK-P27-PF-Z13S-223',
          matrisFalt: 'regel',
        },
      ],
      matrisId: [
        'V12',
        'FK-P27-PF-Z13S-223',
        'FK-P27-PF-Z14S-223',
        'FK-P27-PF-Z15S-223',
        'FK-P27-PF-Z18S-223',
        'MSG-P27-Z13S',
        'MSG-P27-Z14S',
        'MSG-P27-Z15S',
        'MSG-P27-Z18S',
      ],
      lage: 'manuell',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen APERAK: meddelandet hålls för manuell granskning tills DGI-rollen och energidelningen är verifierade (GOV-07).',
  },
  alias: ['err:G-S19-ENERGIDELNING-PRODAT', 'err:V2-ED-DGI'],
})
