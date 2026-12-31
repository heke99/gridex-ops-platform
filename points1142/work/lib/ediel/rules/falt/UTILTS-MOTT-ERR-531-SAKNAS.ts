// F-ERR-MOTTAG (del: 531): en mottagen UTILTS-ERR utan avvisningsorsak (531) ger negativt
// APERAK 41/531 i stället för positiv APERAK. Läge logg: ny skärpning.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-ERR-531-SAKNAS',
  namn: 'Avvisningsorsak (fält 531) finns i mottagen UTILTS-ERR',
  beskrivning:
    'Avvisningsorsak 531 anges i SG5/STS+E01/C556/9013 och är R. Saknad 531 i en mottagen UTILTS-ERR ger negativt APERAK med ERC 41 och A904 531 (U 25.A-5 §3.7.4 s. 67; Bilaga 1).',
  gor: 'Ger ERC 41 med A904 531 för transaktionen när STS+E01 saknar avvisningsorsak.',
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
      params: {
        falt: '531',
        niva: 'transaktion',
        utdrag: { segment: 'STS', kval: { element: 1, komponent: 0, varde: 'E01' }, element: 3, komponent: 0 },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25-A-5 §3.7.4 s. 67; s. 83',
        citat: '531 … Avvisningsorsak R … SG5/STS+E01/C556/9013',
        matrisId: 'FK-U-F-067-1-13/ERR',
      },
      matrisId: ['FK-U-F-067-1-13/ERR', 'U-F-067-1-13/ERR'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '41', beskrivning: 'Negativt APERAK med ERC 41 och A904 531 för transaktionen.' },
  alias: ['err:F-ERR-MOTTAG'],
})
