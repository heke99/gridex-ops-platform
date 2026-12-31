// Sändfristen för egen Z08H (C2-SANDFRIST, rättningsplanen steg 11).
// lib/ediel/rulebook/deadlinePolicy.ts prövar hävningsdagen mot fönstret vid sändning
// (åtgärden rescind_supply), och lib/ediel/flows/prodatSupplyRescission.ts håller
// en Z08H vars hävningsdag redan passerat.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z08H-SANDFONSTER',
  namn: 'Sändfrist för Z08H',
  beskrivning: 'Z08H sänds från elhandelsföretag till elnätsföretag senast det datum som hävningen ska ske.',
  gor: 'Avgör om hävningsdagen ligger på sändningsdagen eller senare.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DDQ', 'OMBUD'],
    meddelanden: ['PRODAT Z08'],
    varianter: ['Z08H'],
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
        dokument: 'Elmarknadshandboken 26B',
        avsnitt: 'Elmarknadshandboken 26B, 194 (PDF)',
        citat: 'Z08 H Sänds från elhandelsföretag till elnätsföretag. Information att ett avtal om elleverans hävs. Senast det datum som hävningen ska ske.',
        matrisId: 'V21-Z08-K05',
      },
      matrisId: ['V21-Z08-K05'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Efter hävningsdagen sänds ingen Z08H; ärendet går till manuell hantering.',
  },
})
