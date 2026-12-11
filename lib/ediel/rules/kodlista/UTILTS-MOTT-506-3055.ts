// G2-ELEMENT-MOTT: LIN/3055 = 9 ur registret. Läge logg.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-506-3055',
  namn: 'Kodlisteansvarig för produkt (fält 506) är 9',
  beskrivning: 'SG5/LIN/C212/3055 ska vara 9 (U 25.A-5 Bilaga 1 s. 124).',
  gor: 'Ger ERC 42 med A904 506 för transaktionen när LIN/C212/3055 finns och inte är 9.',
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
        falt: '506',
        niva: 'transaktion',
        utdrag: {
          segment: 'LIN',
          element: 3,
          komponent: 3,
        },
        koder: ['9'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 124',
        citat: '…000100016 (natural gas) 7331507000013 (tid) 7331507000020 (belopp) 7331507000051 (frekvens) SG5/LIN/C212/3055 506 9 SG5/PIA/4347 511 1 SG5/PIA/C212/7140 511a, 511b, 511c, Tidsserieprodukt Ej blankt 511d, 511e SG5/PIS/C212/7143 511a, 511b, 511c, PC, PT, OT, LOD, BAP 511d, 511e SG5/PIA/C212/1131 511a,…',
        matrisId: 'U35-K081',
      },
      matrisId: [
        'U35-K081',
        'FK-U-F-056-1-06/E31',
        'FK-U-F-056-1-06/E66',
        'FK-U-F-051-1-15/S02',
        'FK-U-F-051-1-15/S03',
        'FK-U-F-056-1-06/S05',
        'FK-U-F-056-1-06/S07',
      ],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 506 för transaktionen.',
  },
})
