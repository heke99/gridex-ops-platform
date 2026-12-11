// F-202: dokumentkoden prövas ur registret. Läge logg: i dag kastas utilts_profile_not_found och ingen kvittens sänds;
// den nya avvisningen mäts först.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-202-KOD',
  namn: 'Dokumentnamnskoden (fält 202) är en UTILTS-kod',
  beskrivning: 'BGM/C002/1001 ska vara en giltig UTILTS-dokumentkod. Fel kod ger negativt APERAK 42/202 för hela meddelandet (U 25.A-5 Bilaga 1 s. 122).',
  gor: 'Ger ERC 42 med A904 202 när BGM/C002/1001 inte är en UTILTS-dokumentkod.',
  kategori: 'kodlista',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['UTILTS'],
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
        falt: '202',
        niva: 'huvud',
        utdrag: {
          segment: 'BGM',
          element: 1,
          komponent: 0,
        },
        koder: ['E30', 'E31', 'E66', 'E72', 'E73', 'E74', 'S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'ERR'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 53; U 25.A-5 s. 122',
        citat: 'BGM/C002/1001 202 Dokumentnamn, kod E30, E31, E66, E72, E73, E74, S01, S02, S03, S04, S05, S06, S07, ERR BGM/C002/1131 202 SVK om 1001=S01–S07 BGM/C002/3055 202 260 BGM/C106/1004 203 Dokument id Ej blankt Felkod 42 används om dokument id ej är unikt över Kontrollera att dokument id är unikt över tid tid.',
        matrisId: 'FK-U-F-053-1-06/E31',
      },
      matrisId: [
        'FK-U-F-053-1-06/E31',
        'FK-U-F-053-1-06/E66',
        'FK-U-F-050-1-06/S02',
        'FK-U-F-050-1-06/S03',
        'FK-U-F-053-1-06/S05',
        'FK-U-F-053-1-06/S07',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt huvud-APERAK med ERC 42 och A904 202 för okänd dokumentkod.',
  },
})
