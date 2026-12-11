// F-254-513: saknad anläggningstyp mäts ur registret. Läge logg. Matrisraden för 513 anger "Ingen kodkontroll";
// koderna E17–E20 prövas därför inte (se rapporten).
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-513-SAKNAS',
  namn: 'Typ av anläggning (fält 513) finns',
  beskrivning: 'CCI+++E12 med CAV/C889/7111 är obligatoriskt i E31, E66, S03 och S07 (U 25.A-5 §3.7; Bilaga 1 s. 121).',
  gor: 'Ger ERC 41 med A904 513 för transaktionen när typ av anläggning saknas.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'E66', 'S03', 'S07'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'obligatorisk',
  },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: {
        falt: '513',
        niva: 'transaktion',
        utdrag: {
          segment: 'CAV',
          efterCci: 'E12',
          element: 1,
          komponent: 0,
        },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 57; U 25.A-5 s. 121',
        citat: '513 Type of Metering Point Typ av anläggning(ar) - R R - - R ”Consumption”, ”Production” SG7/CAV/C889/7 111 eller ”Exchange” under SG7/CCI+++E12 Observation 514 Observation id Observationsnr R R R R R R Löpnr/sekvens för resp detaljrad, SG8/SEQ/C286/10 50 starta normalt alltid på 1 och räkna upp med…',
        matrisId: 'FK-U-F-057-1-08/E31',
      },
      matrisId: ['FK-U-F-057-1-08/E31', 'FK-U-F-057-1-08/E66', 'FK-U-F-052-1-07/S03', 'FK-U-F-057-1-08/S07'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '41',
    beskrivning: 'Negativt APERAK med ERC 41 och A904 513 för transaktionen.',
  },
})
