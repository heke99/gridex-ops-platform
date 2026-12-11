// G-INTERN-BEVAKNING (del: E40): egen E73/E74 utan avtalad svarstid får en intern påminnelse
// efter fem vardagar, och fristen visas som intern. Läge logg: mäts (lib/ediel/sla/bevakning.ts).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'E73-INTERN-SVARSFRIST',
  namn: 'Intern svarsbevakning för egen E73/E74',
  beskrivning: 'Larm går vid avtalad svarstid för egen E73/E74; saknas avtalad tid används fem vardagar som intern påminnelse och fristen visas som intern (beslut E40).',
  gor: 'Räknar fem vardagar från sändningen av egen E73/E74 och avgör om svaret kom inom den interna fristen.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['UTILTS'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    meddelanden: ['E73', 'E74'],
    riktning: 'skickar',
  },
  helgflytt: 'sfs1930_173',
  utvardering: { typ: 'frist', utford: 'svarAt', kontroll: 'kontrolleradAt' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { langd: 5, enhet: 'arbetsdagar' },
      sakerhet: 'GRIDEX',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25-A-5 §3.3 s. 27 (ingen svarsfrist i källan); ägarens svar E40 (G)',
        citat: 'saknas avtalad tid används fem vardagar som intern påminnelse och fristen visas som intern.',
        matrisId: 'E40',
        matrisFalt: 'regel',
      },
      matrisId: ['E40'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Intern påminnelse och larm; ingen kvittens.' },
  alias: ['err:G-INTERN-BEVAKNING'],
})
