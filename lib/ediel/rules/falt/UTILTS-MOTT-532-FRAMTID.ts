// G2-UTILTS-FRAMTID (532). Läge logg.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-532-FRAMTID',
  namn: 'Senaste uppdateringstidpunkt (fält 532) ligger inte i framtiden',
  beskrivning: 'SG5/DTM+368 (fält 532) får inte ligga efter mottagningen; framtida tid är fel enligt SF-15 (U 25.A-5 Bilaga 1 s. 125).',
  gor: 'Ger ERC 42 med A904 532 för transaktionen när tidpunkten ligger efter mottagningen.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'S02', 'S03', 'S05'],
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
        falt: '532',
        niva: 'transaktion',
        utdrag: {
          segment: 'DTM',
          kval: {
            element: 1,
            komponent: 0,
            varde: '368',
          },
          komponent: 1,
          del: 'huvud',
        },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 56; U 25.A-5 s. 125',
        citat: '532 Latest update date Senaste - R - R R - Senaste uppdateringstidpunkten SG5/DTM+368/C 507/2380 uppdateringstidpunkt för rapporterade värden.',
        matrisId: 'FK-U-F-056-1-10/E31',
      },
      matrisId: ['FK-U-F-056-1-10/E31', 'FK-U-F-056-1-10/S05', 'FK-U-F-051-1-18/S02', 'FK-U-F-051-1-18/S03'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 532 för transaktionen.',
  },
})
