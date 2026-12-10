// F-ERR-MOTTAG (del: 504): referensen till originalets meddelande-id krävs.
// Fältet läses ur RFF vars kvalificerare är originalets meddelandetyp (503), inte RFF+TN.
// Läge logg: ny skärpning; i dag får en mottagen UTILTS-ERR alltid positiv APERAK.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-ERR-504-SAKNAS',
  namn: 'Referens till originalets meddelande-id (fält 504) finns i mottagen UTILTS-ERR',
  beskrivning: 'Fält 504 i SG6/RFF/1154 återger originalets BGM/C106/1004 i samma RFF som 503 (originalets meddelandetyp). Saknad 504 ger negativt APERAK med ERC 41 och A904 504 (U 25-A-5 §3.7.4 s. 68).',
  gor: 'Ger ERC 41 med A904 504 när transaktionen saknar referens i RFF med originalets meddelandetyp.',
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
      params: { falt: '504', niva: 'transaktion', utdrag: { namngivet: 'errOriginalReferens' } },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25-A-5 §3.7.4 s. 68',
        citat: 'Referens till urspr. UTILTS meddelandeid (från UTILTS BGM/C106/1004). SG6/RFF/1154',
        matrisId: 'FK-U-F-068-1-03/ERR',
      },
      matrisId: ['FK-U-F-068-1-03/ERR'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '41', beskrivning: 'Negativt APERAK med ERC 41 och A904 504 för transaktionen.' },
  alias: ['err:F-ERR-MOTTAG'],
})
