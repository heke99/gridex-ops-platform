// G2-ELEMENT-MOTT: SEQ/1050 mäts ur registret. Läge logg.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-514-SAKNAS',
  namn: 'Observationsnummer (fält 514) finns',
  beskrivning: 'SG8/SEQ/C286/1050 är obligatoriskt i varje observation (U 25.A-5 Bilaga 1 s. 127).',
  gor: 'Ger ERC 41 med A904 514 för transaktionen när en SEQ saknar observationsnummer.',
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
    kontroll: 'obligatorisk',
  },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: {
        falt: '514',
        niva: 'transaktion',
        utdrag: {
          segment: 'SEQ',
          element: 2,
          komponent: 0,
        },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 57; U 25.A-5 s. 127',
        citat: '…äggning(ar) - R R - - R ”Consumption”, ”Production” SG7/CAV/C889/7 111 eller ”Exchange” under SG7/CCI+++E12 Observation 514 Observation id Observationsnr R R R R R R Löpnr/sekvens för resp detaljrad, SG8/SEQ/C286/10 50 starta normalt alltid på 1 och räkna upp med 1 för varje detaljrad (observation).…',
        matrisId: 'FK-U-F-057-1-10/E31',
      },
      matrisId: [
        'FK-U-F-057-1-10/E31',
        'FK-U-F-057-1-10/E66',
        'FK-U-F-052-1-10/S02',
        'FK-U-F-052-1-10/S03',
        'FK-U-F-057-1-10/S05',
        'FK-U-F-057-1-10/S07',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '41',
    beskrivning: 'Negativt APERAK med ERC 41 och A904 514 för transaktionen.',
  },
})
