// G2-UTILTS-FRAMTID (512). Läge logg.
// Regeln är data; utvärderaren utiltsfaltkontroll (utvarderare/utiltsfaltkontroll.ts) kör den och
// lib/ediel/utilts/registerKontroll.ts läser fältet enligt params.utdrag.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-512-FRAMTID',
  namn: 'Registreringstidpunkt (fält 512) ligger inte i framtiden',
  beskrivning: 'SG5/DTM+597 (fält 512) får inte ligga efter mottagningen; framtida tid är fel enligt SF-15 (U 25.A-5 Bilaga 1 s. 125).',
  gor: 'Ger ERC 42 med A904 512 för transaktionen när registreringstidpunkten ligger efter mottagningen.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E66', 'S07'],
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
        falt: '512',
        niva: 'transaktion',
        utdrag: {
          segment: 'DTM',
          kval: {
            element: 1,
            komponent: 0,
            varde: '597',
          },
          komponent: 1,
          del: 'huvud',
        },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 56; U 25.A-5 s. 125',
        citat: '512 Registration date Registreringstidpunkt R - R - - R Registreringstidpunkten för SG5/DTM+597/C 507/2380 rapporterade värden.',
        matrisId: 'FK-U-F-056-1-09/E66',
      },
      matrisId: ['FK-U-F-056-1-09/E66', 'FK-U-F-056-1-09/S07'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'ERC',
    kod: '42',
    beskrivning: 'Negativt APERAK med ERC 42 och A904 512 för transaktionen.',
  },
})
