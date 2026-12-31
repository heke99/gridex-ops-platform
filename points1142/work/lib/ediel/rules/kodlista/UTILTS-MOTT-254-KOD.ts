// F-254-513: avräkningsmetodens kod prövas ur registret. Läge logg.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-254-KOD',
  namn: 'Avräkningsmetod (fält 254) har en giltig kod',
  beskrivning: 'CAV/C889/7111 efter CCI+++E02 ska vara E01 eller E02 (U 25.A-5 Bilaga 1 s. 127).',
  gor: 'Ger ERC 42 med A904 254 för transaktionen när avräkningsmetoden inte är E01 eller E02.',
  kategori: 'kodlista',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'S03', 'S05'],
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
        falt: '254',
        niva: 'transaktion',
        utdrag: {
          segment: 'CAV',
          efterCci: 'E02',
          element: 1,
          komponent: 0,
        },
        koder: ['E01', 'E02'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 57; U 25.A-5 s. 127',
        citat: '254 Settlement method Avräkningsmetod - R - D D - ”Profiled” eller ”Non-profiled”, SG7/CAV/C889/7 111 användningen i S01 och S05 beror under på aktuell tidsserieprodukt.',
        matrisId: 'FK-U-F-057-1-06/E31',
      },
      matrisId: ['FK-U-F-057-1-06/E31', 'FK-U-F-052-1-06/S03', 'FK-U-F-057-1-06/S05'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 254 för transaktionen.',
  },
})
