// G-BEVAKNING-PATAL: saknas kvittens på ett eget meddelande ska mottagaren uppmärksammas inom
// tre vardagar (EIFS 2025:1 1 kap. 4 §; EDI-avtal §7.5). Läge logg: påtalet mäts
// (lib/ediel/sla/bevakning.ts, ankare = kvittensfristens slut).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'KVITTENS-PATAL-FRIST',
  namn: 'Påtal av utebliven kvittens inom tre vardagar',
  beskrivning: 'Vid saknad kvittens ska mottagaren uppmärksammas på detta förhållande inom tre vardagar.',
  gor: 'Räknar tre vardagar från kvittensfristens slut och avgör om påtalet gjordes i tid.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT', 'UTILTS'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    meddelanden: ['PRODAT', 'UTILTS'],
    riktning: 'skickar',
  },
  helgflytt: 'sfs1930_173',
  utvardering: { typ: 'frist', utford: 'patalAt', kontroll: 'kontrolleradAt' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { langd: 3, enhet: 'arbetsdagar' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'EIFS 2025:1',
        avsnitt: 's. 2',
        citat: 'Vid saknad kvittens ska mottagaren uppmärksammas på detta förhållande inom tre vardagar.',
        matrisId: 'KRAV-E9DCF1A',
      },
      matrisId: ['KRAV-E9DCF1A'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Ingen kvittenskod: larm om påtalet inte gjorts i tid.' },
  alias: ['err:G-BEVAKNING-PATAL'],
})
