// F-516-AGG: tecknet gäller energiraden, inte antalsrader för samma produkt.
// Läge logg: ny skärpning; utfallet mäts innan UTILTS-ERR E98 sänds.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-E98-AGGREGAT',
  namn: 'Aggregerade energivärden har rätt tecken',
  beskrivning: 'Aggregerad energi kontrolleras mot produktens tecken. Inmatning är positiv och förbrukning negativ. Utbyte beror på flödesriktning (U 25.A-5 s. 36, 132).',
  gor: 'Mäter fel tecken i QTY+135/136 när tidsserieproduktens energirad anger en fast riktning.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'S03', 'S05'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: '2026-09-30',
      params: { falt: '516', niva: 'transaktion', utdrag: { namngivet: 'negativKvantitet' }, koder: ['EJ_NEGATIV'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 132',
        citat: 'Energimängd (fält 515, 516) Kontrollera tecken på (energi-)volymen i E30 och för E98 SG11/QTY+135,136/C186/ aggregerade värden.',
        matrisId: 'U-K-132-1-13',
      },
      matrisId: ['U-K-132-1-13'],
      lage: 'logg',
    },
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: {
        falt: '516',
        niva: 'transaktion',
        utdrag: {
          namngivet: 'aggregatTecken',
          // TSP20260928, Tidsserieprodukter kolumn 31 och 38. Rad 58 medger S05 i kolumn 44.
          katalogSha256: '53034f2fd3de416a84f755b454fc72378930126446909cee5eae968111db816b',
          energi: {
            E31: { falt: '516', kval: '136', plus: [33, 34, 35, 36, 37, 38, 41, 42, 43, 44], minus: [39, 40, 45, 46, 52, 55, 56, 57, 60, 61, 119, 122] },
            S03: { falt: '515', kval: '135', plus: [], minus: [48, 51, 59, 115, 118] },
            S05: { falt: '516', kval: '136', plus: [], minus: [58] },
          },
        },
        koder: ['RATT_TECKEN'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 132',
        citat: 'Energimängd (fält 515, 516) Kontrollera tecken på (energi-)volymen i E30 och för E98 SG11/QTY+135,136/C186/ aggregerade värden.',
        matrisId: 'U-K-132-1-13',
      },
      matrisId: ['U-K-132-1-13'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: '531', kod: 'E98', beskrivning: 'UTILTS-ERR med avvisningsorsak E98 i fält 531 för transaktionen.' },
  alias: ['err:F-516-AGG'],
})
