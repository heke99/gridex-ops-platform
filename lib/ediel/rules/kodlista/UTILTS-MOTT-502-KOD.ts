// Befintlig kontroll (42/502) flyttad från headerGuide och fieldMatrix till registret. Läge aktiv: oförändrat beteende.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-502-KOD',
  namn: 'Skede (fält 502) har en giltig kod',
  beskrivning: 'MKS/C332/3496 ska vara E02, E03 eller E04 (U 25.A-5 Bilaga 1 s. 122).',
  gor: 'Ger ERC 42 med A904 502 när MKS/C332/3496 inte är E02, E03 eller E04.',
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
      giltigFran: null,
      giltigTill: null,
      params: {
        falt: '502',
        niva: 'huvud',
        utdrag: {
          segment: 'MKS',
          element: 2,
          komponent: 0,
        },
        koder: ['E02', 'E03', 'E04'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 51; U 25.A-5 s. 122',
        citat: 'BGM/C002/1001 202 Dokumentnamn, kod E30, E31, E66, E72, E73, E74, S01, S02, S03, S04, S05, S06, S07, ERR BGM/C002/1131 202 SVK om 1001=S01–S07 BGM/C002/3055 202 260 BGM/C106/1004 203 Dokument id Ej blankt Felkod 42 används om dokument id ej är unikt över Kontrollera att dokument id är unikt över tid tid.',
        matrisId: 'FK-U-F-051-1-04/S02',
      },
      matrisId: [
        'FK-U-F-051-1-04/S02',
        'FK-U-F-054-1-08/E31',
        'FK-U-F-054-1-08/E66',
        'FK-U-F-051-1-04/S03',
        'FK-U-F-054-1-08/S05',
        'FK-U-F-054-1-08/S07',
      ],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt huvud-APERAK med ERC 42 och A904 502.',
  },
})
