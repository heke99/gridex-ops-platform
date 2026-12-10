// F-254-513: saknad avräkningsmetod mäts ur registret. Läge logg.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-254-SAKNAS',
  namn: 'Avräkningsmetod (fält 254) finns',
  beskrivning: 'CCI+++E02 med CAV/C889/7111 är obligatoriskt i S03 och E31 (U 25.A-5 §3.7; Bilaga 1 s. 127).',
  gor: 'Ger ERC 41 med A904 254 för transaktionen när avräkningsmetoden saknas.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'S03'],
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
        falt: '254',
        niva: 'transaktion',
        utdrag: {
          segment: 'CAV',
          efterCci: 'E02',
          element: 1,
          komponent: 0,
        },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 52; U 25.A-5 s. 127',
        citat: '254 Settlement method Avräkningsmetod - R - ”Profiled” eller ”Non-profiled” SG7/CAV/C889/7111 under SG7/CCI+++E02 513 Type of Metering Point Typ av anläggning(ar) - R - Kod för ”Consumption”, ”Production” eller ”Exchange”.',
        matrisId: 'FK-U-F-052-1-06/S03',
      },
      matrisId: ['FK-U-F-052-1-06/S03', 'FK-U-F-057-1-06/E31'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '41',
    beskrivning: 'Negativt APERAK med ERC 41 och A904 254 för transaktionen.',
  },
})
