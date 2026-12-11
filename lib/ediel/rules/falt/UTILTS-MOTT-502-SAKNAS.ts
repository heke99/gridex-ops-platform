// Befintlig kontroll (41/502) flyttad från headerGuide till registret. Läge aktiv: oförändrat beteende.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-502-SAKNAS',
  namn: 'Skede (fält 502) finns',
  beskrivning: 'MKS/C332/3496 är obligatoriskt i mottagen UTILTS; saknat värde ger negativt APERAK 41/502 (U 25.A-5 Bilaga 1 s. 121).',
  gor: 'Ger ERC 41 med A904 502 när MKS/C332/3496 saknas.',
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
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 54',
        citat: '502 Phase/Domain Skede R R R R R R Aktuellt skede, se kod i MKS MKS/C332/3496',
        matrisId: 'U35-0386',
      },
      matrisId: [
        'FK-U-F-054-1-08/E31',
        'FK-U-F-054-1-08/E66',
        'FK-U-F-051-1-04/S02',
        'FK-U-F-051-1-04/S03',
        'FK-U-F-054-1-08/S05',
        'FK-U-F-054-1-08/S07',
      ],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '41',
    beskrivning: 'Negativt huvud-APERAK med ERC 41 och A904 502.',
  },
})
