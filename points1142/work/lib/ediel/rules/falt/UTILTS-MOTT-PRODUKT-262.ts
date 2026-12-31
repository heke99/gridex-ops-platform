// F-PRODKATALOG (del: 262): avräkningsserien prövas mot tidsserieproduktlistan. Balansansvarig
// (262, NAD+DDK) ska finnas när produkten anger den och saknas annars. Läge logg: ny skärpning.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-PRODUKT-262',
  namn: 'Balansansvarig (262) stämmer med tidsserieprodukten',
  beskrivning: 'Fälten som definierar instansen av tidsserieprodukten ska stämma med produktens aggregeringsuppgifter (TSP20260928): 262 finns när produkten anger 262 och saknas annars (U 25.A-5 s. 55, 124, 130–133).',
  gor: 'Jämför NAD+DDK i E31-, S03- och S05-transaktionen med tidsserieproduktens identitetsfält.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'S03', 'S05'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'lika' },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: { falt: '262', niva: 'transaktion', utdrag: { namngivet: 'produktIdentitet', faltNr: '262' } },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 55; U 25.A-5 s. 124; U 25.A-5 s. 130–133',
        citat: 'om Tidsserieprodukten gäller en balansansvarigs åttagande i ett nätområde så skall fält 262 och fält 260a finnas med i transaktionen',
        matrisId: 'FK-U-F-055-1-06/E31',
      },
      matrisId: ['FK-U-F-055-1-06/E31', 'FK-U-F-055-1-06/S05', 'FK-U-F-051-1-13/S03'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '41', beskrivning: 'Negativt APERAK med ERC 41 och A904 262 när produkten kräver fältet.' },
  alias: ['err:F-PRODKATALOG'],
})
