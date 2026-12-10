// F-ERR-MOTTAG (del: 528): status 528 i STS+E01 är alltid 41 (avvisad).
// Läge logg: ny skärpning; i dag får en mottagen UTILTS-ERR alltid positiv APERAK.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-ERR-528-KOD',
  namn: 'Status (fält 528) i mottagen UTILTS-ERR är 41',
  beskrivning: 'Fält 528 i SG5/STS+E01/C555/4405 är alltid kod 41 (avvisad). Annat värde ger negativt APERAK med ERC 42 och A904 528 (U 25-A-5 §3.7.4 s. 67).',
  gor: 'Ger ERC 42 med A904 528 när STS+E01 anger annan status än 41.',
  kategori: 'kodlista',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['ERR'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: { falt: '528', niva: 'transaktion', utdrag: { segment: 'STS', kval: { element: 1, komponent: 0, varde: 'E01' }, element: 2, komponent: 0 }, koder: ['41'] },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25-A-5 §3.7.4 s. 67, fält 528 SG5/STS+E01/C555/4405',
        citat: 'Alltid kod 41 (avvisad)',
        matrisId: 'FK-U-F-067-1-12/ERR',
      },
      matrisId: ['FK-U-F-067-1-12/ERR'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'Negativt APERAK med ERC 42 och A904 528 för transaktionen.' },
  alias: ['err:F-ERR-MOTTAG'],
})
