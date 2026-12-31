// Sändfristen för egen Z09F/G (C2-SANDFRIST, rättningsplanen steg 11).
// lib/ediel/rulebook/deadlinePolicy.ts prövar önskat datum (fält 216) vid sändning
// (åtgärden change_metering_method), och lib/ediel/flows/prodatMeteringMethodChange.ts
// håller en Z09F/G med retroaktivt datum.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z09FG-SANDFONSTER',
  namn: 'Datumgräns för Z09F och Z09G',
  beskrivning: 'Varken Z09F eller Z09G får innehålla retroaktiv tidpunkt; önskat datum för ändringen får vara dagens datum eller senare.',
  gor: 'Avgör om önskat datum (fält 216) ligger på sändningsdagen eller senare.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DDQ', 'OMBUD'],
    meddelanden: ['PRODAT Z09'],
    varianter: ['Z09F', 'Z09G'],
    riktning: 'skickar',
  },
  helgflytt: 'ingen',
  utvardering: {
    typ: 'datumfonster',
    datum: 'startdatum',
    referens: 'sanddag',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        fran: { antal: 0, enhet: 'kalenderdagar' },
        till: null,
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Elmarknadshandboken 26B (NEMHB)',
        avsnitt: 'Elmarknadshandboken 26B (NEMHB), 106 (tryckt 105), §4.3.2',
        citat: 'Varken Z09F eller Z09G får innehålla retroaktiv tidpunkt, önskat datum för ändringen får vara dagens datum eller senare.',
        matrisId: 'V25-Z09FG-R03',
      },
      matrisId: ['V25-Z09FG-R03'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Ett retroaktivt datum sänds inte; ärendet går till manuell hantering.',
  },
})
