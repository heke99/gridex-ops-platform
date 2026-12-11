// G2-UTILTS-FRAMTID (530b). Läge logg.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-530B-FRAMTID',
  namn: 'Tidpunkt för maxeffekt (fält 530b) ligger inte i framtiden',
  beskrivning: 'SG11/DTM+597 efter QTY+42 (fält 530b) får inte ligga efter mottagningen; framtida tid är fel enligt SF-15 (U 25.A-5 Bilaga 1 s. 128).',
  gor: 'Ger ERC 42 med A904 530b för transaktionen när tidpunkten ligger efter mottagningen.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E66'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: {
    typ: 'utiltsfaltkontroll',
    kontroll: 'ejFramtid',
  },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: {
        falt: '530b',
        niva: 'transaktion',
        utdrag: {
          segment: 'DTM',
          kval: {
            element: 1,
            komponent: 0,
            varde: '597',
          },
          komponent: 1,
          del: 'observation',
          efterQty: '42',
        },
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 60; U 25.A-5 s. 128; U 25.A-5 s. 130–133',
        citat: '530b Processing date Tidpunkt för - D - Används när effektvärdet avser en specifik tidpunkt.',
        matrisId: 'FK-U-F-060-1-06/E66',
      },
      matrisId: ['FK-U-F-060-1-06/E66'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 530b för transaktionen.',
  },
})
