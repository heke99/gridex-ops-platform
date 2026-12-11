// F-311, G-E16-E31T-BPI och G2-S05-PROCESSTYP: giltiga BPI per mottagen typ ur registret. Läge logg: E31-T godtas i dag
// och en okänd BPI kastar utilts_application_reference_not_allowed utan kvittens; avvisningen mäts först.
// Processtyperna för S05 är listan i matrisraden AVR-S01-PROCESS-ROUTING (utan den preliminära Z12).
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-311-BPI',
  namn: 'Application Reference (fält 311) är giltig för meddelandetypen',
  beskrivning: 'UNB/0026 ska vara en giltig Business Process Identification för den mottagna typen (U 25.A-5 §3.7 s. 53). E31-T till DDQ/DGI avvisas (beslut E16). S05 godtar 23-DDQ-S05-S och 23-DDQ-S05-<processtyp> (U 25.A-5 s. 53).',
  gor: 'Ger ERC 42 med A904 311 för hela meddelandet när UNB/0026 inte är giltig för typen.',
  kategori: 'kodlista',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'E66', 'S02', 'S03', 'S05', 'S07'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'kodlista',
  },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: {
        falt: '311',
        niva: 'huvud',
        utdrag: {
          segment: 'UNB',
          element: 7,
          komponent: 0,
        },
        koderPerTyp: {
          E31: ['23-DDQ-E31-S', '23-DDK-E31-S', '23-DDX-E31-S'],
          E66: [
            '23-DEA-E66-S',
            '23-DEA-E66-T',
            '23-DDQ-E66-S',
            '23-DDQ-E66-T',
            '23-DEC-E66-S',
            '23-DEC-E66-T',
            '23-DGI-E66-S',
            '23-DGI-E66-T',
            '23-DDK-E66-S',
            '23-DDK-E66-T',
            '23-PQ-E66-T',
            '23-EZ-E66-T',
          ],
          S02: ['23-DDQ-S02-S'],
          S03: ['23-DDQ-S03-S', '23-DDK-S03-S', '23-DDX-S03-S'],
          S05: [
            '23-DDQ-S05-S',
            '23-DDQ-S05-A01',
            '23-DDQ-S05-A05',
            '23-DDQ-S05-A06',
            '23-DDQ-S05-A08',
            '23-DDQ-S05-A17',
            '23-DDQ-S05-A27',
            '23-DDQ-S05-A40',
            '23-DDQ-S05-A47',
            '23-DDQ-S05-A51',
            '23-DDQ-S05-A52',
            '23-DDQ-S05-Z05',
          ],
          S07: ['23-DDQ-S07-S', '23-DDQ-S07-T', '23-DEC-S07-S', '23-DEC-S07-T', '23-DDK-S07-S', '23-DDK-S07-T'],
        },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 53; U 25.A-5 s. 121',
        citat: '…en, avsändare = balansansvarig (Balance Responsible), skede = Settlement Fältnamn – engelska Fältnamn – svenska E30 E31 E66 S01 S05 S07 Notering EDIFACT- mappning Huvudinformation 311 Application Reference Application Reference R R R R R R För E30: ska vara 23-MDR-E30-S UNB/0026 eller -T För E31:…',
        matrisId: 'FK-U-F-053-1-04/E66',
      },
      ovrigaKallor: [
        {
          dokument: 'U 25.A-5; T 24.A r7; Elmarknadshandboken',
          avsnitt: 'U 25.A-5 s. 22; U 25.A-5 s. 50; U 25.A-5 s. 51; U 25.A-5 s. 52; U 25.A-5 s. 26; U 25.A-5 s. 53; U 25.A-5 s. 54; U 25.A-5 s. 55; U 25.A-5 s. 56; U 25.A-5 s. 57; U 25.A-5 s. 61; U 25.A-5 s. 27; U 25.A-5 s. 28; U 25.A-5 s. 62; U 25.A-5 s. 63; U 25.A-5 s. 64; U 25.A-5 s. 65; T 24.A r7 s. 27; T 24.A r7 s. 28; T 24.A r7 s. 29; Elmarknadshandboken s. 135; Elmarknadshandboken s. 136; Elmarknadshandboken s. 147; Elmarknadshandboken s. 149; Elmarknadshandboken s. 153',
          citat: '…eddelandetyper S02, förbrukningsprognos per objekt, avsändare = nätägare (Metered Data Responsible) S03, aggregerade planvärden, avsändare = nätägare (Metered data aggregator) S04, aggregerade planvärden, avsändare = eSett (Imbalance Settlement Responsible) Fältnamn – engelska Fältnamn - svenska S02…',
          matrisId: 'V34-AF-311',
        },
        {
          dokument: 'U 25.A-5',
          avsnitt: 'U 25.A-5 s. 53; U 25.A-5 s. 121; U 25.A-5 s. 107; U 25.A-5 s. 133; U 25.A-5 s. 19',
          citat: '…T- mappning Huvudinformation 311 Application Reference Application Reference R R R R R R För E30: ska vara 23-MDR-E30-S UNB/0026 eller -T För E31:…',
          matrisId: 'R-E30-311-006',
        },
        {
          dokument: 'U 25.A-5',
          avsnitt: 'U 25.A-5 s. 53; U 25.A-5 s. 121; U 25.A-5 s. 107; U 25.A-5 s. 133; U 25.A-5 s. 25; U 25.A-5 s. 19',
          citat: '…T- mappning Huvudinformation 311 Application Reference Application Reference R R R R R R För E30: ska vara 23-MDR-E30-S UNB/0026 eller -T För E31:…',
          matrisId: 'R-S02-311-004',
        },
        {
          dokument: 'U 25.A-5',
          avsnitt: 's. 53',
          citat: 'För S05: 23-DDQ-S05-S eller -< processtyp>',
          matrisId: 'AVR-S01-PROCESS-ROUTING',
        },
        {
          dokument: 'U 25.A-5',
          avsnitt: 'U 25.A-5 s. 53; U 25.A-5 s. 20',
          citat: '23-DEA-E31-T är nätägarens roll som aggregator, och sedan 2017-08-01 skickas E31 för dygnsavräkning (TIM) inte till balansansvariga och leverantörer, så E31-T till DDQ/DGI saknar användning och får inga affärseffekter; EGNA_BESLUT nr 16 står kvar: E31-T och UTILTS med okänd processtyp i BPI avvisas med negativt APERAK 42/311 för hela meddelandet, och andra fel pekas ut på det fält som faktiskt är fel.',
          matrisId: 'E16',
          matrisFalt: 'regel',
        },
      ],
      matrisId: [
        'FK-U-F-053-1-04/E66',
        'V34-AF-311',
        'R-E30-311-006',
        'R-S02-311-004',
        'AVR-S01-PROCESS-ROUTING',
        'E16',
        'FK-U-F-053-1-04/E31',
        'FK-U-F-050-1-04/S02',
        'FK-U-F-050-1-04/S03',
        'FK-U-F-053-1-04/S05',
        'FK-U-F-053-1-04/S07',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt huvud-APERAK med ERC 42 och A904 311 för en otillåten Application Reference.',
  },
})
