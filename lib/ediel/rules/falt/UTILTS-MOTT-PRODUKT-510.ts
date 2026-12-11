// F-PRODKATALOG (del: 510): avräkningsserien prövas mot tidsserieproduktlistan. Leverantören
// (510, NAD+DDQ) ska finnas när produkten anger den och saknas annars. Läge logg: ny skärpning.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-PRODUKT-510',
  namn: 'Leverantör (510) stämmer med tidsserieprodukten',
  beskrivning: 'Fälten som definierar instansen av tidsserieprodukten ska stämma med produktens aggregeringsuppgifter (TSP20260928): 510 finns när produkten anger 510 och saknas annars (U 25.A-5 s. 55, 124, 130–133).',
  gor: 'Jämför NAD+DDQ i E31-, S03- och S05-transaktionen med tidsserieproduktens identitetsfält.',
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
      params: { falt: '510', niva: 'transaktion', utdrag: { namngivet: 'produktIdentitet', faltNr: '510' } },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 55; U 25.A-5 s. 124; U 25.A-5 s. 130–133',
        citat: 'Samtidigt ska i exemplet inte fält 510 (leverantören) finnas med i transaktionen eftersom då inte tidsserieprodukten stämmer överens med angivna aggregeringsuppgifter.',
        matrisId: 'FK-U-F-055-1-07/E31',
      },
      matrisId: ['FK-U-F-055-1-07/E31', 'FK-U-F-055-1-07/S05', 'FK-U-F-051-1-14/S03'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '41', beskrivning: 'Negativt APERAK med ERC 41 och A904 510 när produkten kräver fältet.' },
  alias: ['err:F-PRODKATALOG'],
})
