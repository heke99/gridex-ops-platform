// F-502: skedet per typ ur registret. Läge logg: ny avvisning som mäts först.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-502-TYP',
  namn: 'Skede (fält 502) passar meddelandetypen',
  beskrivning: 'S02 och S03 har E04, S05 och S07 har E03, E31 och E66 har E02 eller E03 (U 25.A-5 s. 74; fältkatalogen för E31/E66).',
  gor: 'Ger ERC 42 med A904 502 när skedet inte passar den mottagna typen.',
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
        falt: '502',
        niva: 'huvud',
        utdrag: {
          segment: 'MKS',
          element: 2,
          komponent: 0,
        },
        koderPerTyp: {
          E31: ['E02', 'E03'],
          E66: ['E02', 'E03'],
          S02: ['E04'],
          S03: ['E04'],
          S05: ['E03'],
          S07: ['E03'],
        },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5; Elmarknadshandboken',
        avsnitt: 'U 25.A-5 s. 27; U 25.A-5 s. 50; U 25.A-5 s. 63; U 25.A-5 s. 74; U 25.A-5 s. 131; Elmarknadshandboken s. 197; Elmarknadshandboken s. 196',
        citat: '…om gäller för det begärda meddelandet E74 den kod som gäller för det begärda meddelandet S01 kod E03 (settlement phase) S02 kod E04 (planning phase) S03 kod E04 (planning phase) S04 kod E04 (planning phase) S05 kod E03 (settlement phase) S06 den kod som gäller för det begärda meddelandet S07 kod E03…',
        matrisId: 'UTILTS-E73-S02',
      },
      ovrigaKallor: [
        {
          dokument: 'U 25.A-5',
          avsnitt: 'U 25.A-5 s. 54; U 25.A-5 s. 122',
          citat: 'BGM/C002/1001 202 Dokumentnamn, kod E30, E31, E66, E72, E73, E74, S01, S02, S03, S04, S05, S06, S07, ERR BGM/C002/1131 202 SVK om 1001=S01–S07 BGM/C002/3055 202 260 BGM/C106/1004 203 Dokument id Ej blankt Felkod 42 används om dokument id ej är unikt över Kontrollera att dokument id är unikt över tid tid.',
          matrisId: 'FK-U-F-054-1-08/E66',
        },
      ],
      matrisId: ['UTILTS-E73-S02', 'FK-U-F-054-1-08/E66'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt huvud-APERAK med ERC 42 och A904 502 för skede som inte passar typen.',
  },
})
