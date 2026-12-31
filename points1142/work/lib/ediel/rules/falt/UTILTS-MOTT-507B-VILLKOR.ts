// F-VILLKOR (del: 507b): det villkorade fältet 507b prövas mot sitt villkor (507a finns och
// skiljer sig). Läge logg: ny skärpning; utfallet mäts innan negativ APERAK sänds.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-507B-VILLKOR',
  namn: 'Antal mätpunkter per observation (507b) anges bara när det skiljer från 507a',
  beskrivning: 'SG12/CAV/C889/7110 under SG12/CCI+++Z01 i observationen används endast om det skiljer mot fält 507a på transaktionsnivå (U 25.A-5 s. 52, 128).',
  gor: 'Jämför 507b i varje observation med transaktionens 507a i mottagen S03 och E31.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['S03', 'E31'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'lika' },
  perioder: [
    {
      giltigFran: '2026-10-01',
      giltigTill: null,
      params: { falt: '507b', niva: 'transaktion', utdrag: { namngivet: 'villkor507b' } },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 52; U 25.A-5 s. 128',
        citat: 'SG12/CAV/C889/7110 under SG12/CCI+++Z01 Metering Points mätpunkter Används endast om det skiljer mot fält 507a ovan',
        matrisId: 'FK-U-F-052-1-14/S03',
      },
      matrisId: ['FK-U-F-052-1-14/S03'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'Negativt APERAK med ERC 42 och A904 507b.' },
  alias: ['err:F-VILLKOR'],
})
