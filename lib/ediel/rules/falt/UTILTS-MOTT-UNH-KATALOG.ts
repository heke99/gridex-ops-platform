// G2-UTILTS-UNH-KATALOG: UNH/S009 prövas ur registret. Läge logg. Matrisen anger fältnummer "-" för elementen,
// därför A904 UNH/S009 tills vidare.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-UNH-KATALOG',
  namn: 'Meddelandeidentiteten i UNH är UTILTS:D:02B:UN',
  beskrivning: 'UNH/S009 ska ange UTILTS, D, 02B och UN (U 25.A-5 Bilaga 1 s. 121). Fel kvitteras negativt.',
  gor: 'Ger ERC 42 när UNH/S009/0065, 0052, 0054 eller 0051 inte är UTILTS, D, 02B respektive UN.',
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
    kontroll: 'tillatnaPar',
  },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: {
        falt: 'UNH/S009',
        niva: 'huvud',
        utdrag: {
          namngivet: 'unhKatalog',
        },
        par: [
          ['0065', 'UTILTS'],
          ['0052', 'D'],
          ['0054', '02B'],
          ['0051', 'UN'],
        ],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 53; U 25.A-5 s. 121',
        citat: 'UNH/S009/0065 - UTILTS UNH/S009/0052 - D UNH/S009/0054 - 02B UNH/S009/0051 - UN UNH/S009/0057 312 Version E5SE5A Aktuell samt föregående version (under en UTILTS-APERAK Sida 121 av 135 Dokumentnamn:',
        matrisId: 'FK-U-F-053-1-05/E31',
      },
      matrisId: [
        'FK-U-F-053-1-05/E31',
        'FK-U-F-053-1-05/E66',
        'FK-U-F-050-1-05/S02',
        'FK-U-F-050-1-05/S03',
        'FK-U-F-053-1-05/S05',
        'FK-U-F-053-1-05/S07',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt huvud-APERAK med ERC 42 för fel meddelandeidentitet i UNH (matrisen anger inget fältnummer, "-").',
  },
})
