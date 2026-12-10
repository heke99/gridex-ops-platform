// F-ERR-MOTTAG (del: 529): referensen till originaltransaktionen (RFF+TN) krävs.
// Läge logg: ny skärpning; i dag får en mottagen UTILTS-ERR alltid positiv APERAK.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-ERR-529-SAKNAS',
  namn: 'Referens till originaltransaktion (fält 529) finns i mottagen UTILTS-ERR',
  beskrivning: 'Fält 529 i SG6/RFF+TN/1154 återger originalets IDE/C206/7402. Saknad 529 ger negativt APERAK med ERC 41 och A904 529 (U 25-A-5 §3.7.4 s. 68).',
  gor: 'Ger ERC 41 med A904 529 när transaktionen saknar RFF+TN.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['ERR'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'obligatorisk' },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: { falt: '529', niva: 'transaktion', utdrag: { segment: 'RFF', kval: { element: 1, komponent: 0, varde: 'TN' }, element: 1, komponent: 1 } },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25-A-5 §3.7.4 s. 68, fält 529 SG6/RFF+TN/1154',
        citat: 'Referens till transaktionsnr i mottagen transaktion från IDE/C206/7402',
        matrisId: 'FK-U-F-068-1-04/ERR',
      },
      matrisId: ['FK-U-F-068-1-04/ERR'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '41', beskrivning: 'Negativt APERAK med ERC 41 och A904 529 för transaktionen.' },
  alias: ['err:F-ERR-MOTTAG'],
})
