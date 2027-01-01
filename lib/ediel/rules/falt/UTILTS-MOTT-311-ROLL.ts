// F-311-BPI (roll): 311 och 509 ska ange samma roll. Mättes i läge logg till och med 2026-12-30.
// Aktiv därefter (SIM-11): ägarens svar i fråga F-005 ger huvudfel (313) och ERC 42. A904 311 är kvar som registrets val.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-311-ROLL',
  namn: 'Rollen i Application Reference stämmer med underordnad roll (fält 509)',
  beskrivning: 'Underordnad roll i Application Reference (311) anges med samma kod som i NAD/3035 (fält 509) (beslut Svk24; T §5.2.3).',
  gor: 'Ger ERC 42 med A904 311 när rollen i UNB/0026 skiljer sig från den underordnade rollen i SG2/NAD/3035.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'E66', 'S02', 'S03', 'S05', 'S07'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'lika',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: '2026-12-30',
      params: {
        falt: '311',
        niva: 'huvud',
        utdrag: {
          namngivet: 'bpiRollMot509',
        },
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Teknisk Ediel-anvisning 24.A r7 + UTILTS 25.A-5',
        avsnitt: 'T §5.2.3; U §5.3 s. 108–109 | citatets läge: T24A7r7.txt PDF-s. 27',
        citat: 'Underordnad roll Koder enligt ebIX för Leverantör, Balansansvarig part etc, anges med samma kod som i NAD/3035 (fält 509).',
        matrisId: 'Svk24',
      },
      ovrigaKallor: [
        {
          dokument: 'U 25.A-5; T 24.A r7',
          avsnitt: 'U 25.A-5 s. 53; U 25.A-5 s. 54; U 25.A-5 s. 56; U 25.A-5 s. 57; U 25.A-5 s. 58; U 25.A-5 s. 62; U 25.A-5 s. 63; U 25.A-5 s. 64; U 25.A-5 s. 65; U 25.A-5 s. 29; U 25.A-5 s. 66; U 25.A-5 s. 67; U 25.A-5 s. 68; T 24.A r7 s. 27; T 24.A r7 s. 28; T 24.A r7 s. 29; U 25.A-5 s. 27',
          citat: 'S02 S03 S04 Huvudinformation 311 Application Reference Application Reference R R R R Ska vara den kod som gäller för det begärda UNB/0026 meddelandet, se kapitel 3.7.1 och 3.7.2 ovan.',
          matrisId: 'V33-AF-311',
        },
      ],
      matrisId: ['Svk24', 'V33-AF-311'],
      lage: 'logg',
    },
    {
      giltigFran: '2026-12-31',
      giltigTill: null,
      params: {
        falt: '311',
        niva: 'huvud',
        utdrag: {
          namngivet: 'bpiRollMot509',
        },
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Teknisk Ediel-anvisning 24.A r7 + UTILTS 25.A-5',
        avsnitt: 'T §5.2.3; U §5.3 s. 108–109 | citatets läge: T24A7r7.txt PDF-s. 27',
        citat: 'Underordnad roll Koder enligt ebIX för Leverantör, Balansansvarig part etc, anges med samma kod som i NAD/3035 (fält 509).',
        matrisId: 'Svk24',
      },
      ovrigaKallor: [
        {
          dokument: 'U 25.A-5; T 24.A r7',
          avsnitt: 'U 25.A-5 s. 53; U 25.A-5 s. 54; U 25.A-5 s. 56; U 25.A-5 s. 57; U 25.A-5 s. 58; U 25.A-5 s. 62; U 25.A-5 s. 63; U 25.A-5 s. 64; U 25.A-5 s. 65; U 25.A-5 s. 29; U 25.A-5 s. 66; U 25.A-5 s. 67; U 25.A-5 s. 68; T 24.A r7 s. 27; T 24.A r7 s. 28; T 24.A r7 s. 29; U 25.A-5 s. 27',
          citat: 'S02 S03 S04 Huvudinformation 311 Application Reference Application Reference R R R R Ska vara den kod som gäller för det begärda UNB/0026 meddelandet, se kapitel 3.7.1 och 3.7.2 ovan.',
          matrisId: 'V33-AF-311',
        },
      ],
      matrisId: ['Svk24', 'V33-AF-311'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt huvud-APERAK med ERC 42 och A904 311 när 311 och 509 var för sig är giltiga men oförenliga (lucka L-Svk24, tillfälligt val).',
  },
})
