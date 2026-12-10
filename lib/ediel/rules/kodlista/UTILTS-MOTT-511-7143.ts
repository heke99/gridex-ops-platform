// F-511 (del): 7143 i varje del av PIA prövas ur registret för E31, S03 och S05. Läge logg.
// Kombinationen per kortkod mot tidsserieproduktfilen återstår.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-511-7143',
  namn: 'Tidsserieproduktens kodtyp (fält 511a–e) är giltig',
  beskrivning: 'SG5/PIA/C212/7143 i varje del 511a–e ska vara PC, PT, OT, LOD eller BAP (U 25.A-5 Bilaga 1 s. 124).',
  gor: 'Ger ERC 42 med A904 511 för transaktionen när en del av produktkombinationen har otillåten kodtyp i 7143.',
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
        falt: '511',
        niva: 'transaktion',
        utdrag: {
          segment: 'PIA',
          element: [2, 3, 4, 5, 6],
          komponent: 1,
        },
        koder: ['PC', 'PT', 'OT', 'LOD', 'BAP'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 124',
        citat: '…000100016 (natural gas) 7331507000013 (tid) 7331507000020 (belopp) 7331507000051 (frekvens) SG5/LIN/C212/3055 506 9 SG5/PIA/4347 511 1 SG5/PIA/C212/7140 511a, 511b, 511c, Tidsserieprodukt Ej blankt 511d, 511e SG5/PIS/C212/7143 511a, 511b, 511c, PC, PT, OT, LOD, BAP 511d, 511e SG5/PIA/C212/1131 511a,…',
        matrisId: 'U35-K081',
      },
      matrisId: ['U35-K081', 'FK-U-F-056-1-07/E31', 'FK-U-F-051-1-16/S03', 'FK-U-F-056-1-07/S05'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 511 för transaktionen.',
  },
})
