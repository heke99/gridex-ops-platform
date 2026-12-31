// F-223: transaktionsorsaken prövas mot registrets kodlista. Läge logg: ny avvisning.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-223-KOD',
  namn: 'Anledning till transaktionen (fält 223) har en giltig kod',
  beskrivning: 'SG5/STS+7/C556/9013 ska vara en kod i U 25.A-5 Bilaga 1 s. 125 (Z03 finns inte sedan 2026-10-01).',
  gor: 'Ger ERC 42 med A904 223 för transaktionen när STS+7/C556/9013 inte är en giltig kod.',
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
        falt: '223',
        niva: 'transaktion',
        utdrag: {
          segment: 'STS',
          kval: {
            element: 1,
            komponent: 0,
            varde: '7',
          },
          element: 3,
          komponent: 0,
          del: 'huvud',
        },
        koder: ['E03', 'E20', 'E23', 'E24', 'E25', 'E43', 'E44', 'E64', 'E67', 'E77', 'E88', 'Z01'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 52; U 25.A-5 s. 125; U 25.A-5 s. 126',
        citat: '…oktober 2026 EDIFACT-segment/ Fältnummer Fältnamn – svenska Kontroll av giltiga koder i UTILTS Notering dataelement SG5/STS+7/C556/9013 223 Anledning till transaktionen E03, E20, E23, E24, E25, E43, E44, E64, E67, E77, E88, Z01 SG5/STS+7/C556/1131 223 SVK om 9013=Z01 SG5/STS+7/C556/3055 223 260 SG5/…',
        matrisId: 'FK-U-F-052-1-03/S02',
      },
      matrisId: [
        'FK-U-F-052-1-03/S02',
        'FK-U-F-057-1-03/E31',
        'FK-U-F-057-1-03/E66',
        'FK-U-F-052-1-03/S03',
        'FK-U-F-057-1-03/S05',
        'FK-U-F-057-1-03/S07',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 223 för transaktionen.',
  },
})
