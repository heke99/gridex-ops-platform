// F-312: versionen prövas ur registret. Läge logg: i dag kastas ediel_guide_resolution_missing utan kvittens.
// Matrisraden anger "Aktuell samt föregående version (under en" utan att namnge föregående version; bara E5SE5A finns i listan.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-312-KOD',
  namn: 'Versionen (fält 312) är E5SE5A',
  beskrivning: 'UNH/S009/0057 ska vara aktuell version E5SE5A (U 25.A-5 Bilaga 1 s. 121). Fel ger negativt APERAK 42/312.',
  gor: 'Ger ERC 42 med A904 312 när UNH/S009/0057 inte är en tillåten version.',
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
        falt: '312',
        niva: 'huvud',
        utdrag: {
          segment: 'UNH',
          element: 2,
          komponent: 4,
        },
        koder: ['E5SE5A'],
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
    beskrivning: 'Negativt huvud-APERAK med ERC 42 och A904 312 för otillåten version.',
  },
})
