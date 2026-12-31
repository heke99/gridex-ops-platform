// G2-Z05H-FALTFEL: ett belagt fältfel i en mottagen bilateral Z05H följer 41/42-grenen som i
// övrig PRODAT (härledd). I dag hålls Z05H för manuell granskning. Läge logg: mäts först
// (lib/ediel/prodat/z05hFaltfelMatning.ts).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-Z05H-FALTFEL',
  namn: 'Fältfel i mottagen Z05H ger 41/42 som i övrig PRODAT',
  beskrivning: 'Om villkoren i bilaga 4 inte är uppfyllda avvisas anläggningen (P 26.A s. 91); ett belagt fältfel i en bilateral Z05H ger ERC 41 eller 42 med A904 för fältet, som för Z04H.',
  gor: 'Mäter när registrets fältregler ger 41/42 i en Z05H som hålls för manuell granskning.',
  kategori: 'process',
  steg: 'kvittens',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z05'],
    varianter: ['Z05H', 'Z05-Z25'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'krav' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: 'X', plats: 'LIN', saknas: 'fel' },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'P 26.A r4',
        avsnitt: 'P 26.A r4, 16',
        citat: 'P s.91: om villkoren i bilaga 4 inte är uppfyllda avvisas anläggningen.',
        matrisId: 'P-29',
        matrisFalt: 'regel',
      },
      matrisId: ['P-29'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 41 eller 42 med A904 för det belagda fältet.' },
  alias: ['err:G2-Z05H-FALTFEL'],
})
