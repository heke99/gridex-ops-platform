// G2-GRIDEX-319: 319 får inte vara samma anläggning som produktionsanläggningen i 209.
// Läge logg: ny skärpning; utfallet mäts innan regeln blir aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-319-SKILD-FRAN-209',
  namn: 'PRODAT 319: referensen är en annan anläggning än 209',
  beskrivning: 'Referens till anläggning (319) i Z04D anger förbrukningsanläggningen som är knuten till produktionsanläggningen i 209. Samma värde som 209 ger ERC 42 med A904 319 (P 26.A r4 s. 22, 80; härlett).',
  gor: 'Jämför RFF+Z07 med LIN/C212 (209) i mottagen Z04D.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04'],
    varianter: ['Z04D'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'skildFran' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '319', plats: 'RFF+Z07', annanPlats: 'LIN:3', annatFalt: '209' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Uppgifter i PRODAT 26-A; P 26.A r4',
        avsnitt: 'Uppgifter i PRODAT 26-A, Uppgifter i PRODAT!rad 98; P 26.A r4 s. 22; P 26.A r4 s. 80; P 26.A r4 s. 125; P 26.A r4 s. 121–126; P 26.A r4 s. 93–96',
        citat: '319 Reference to metering point Referens till anläggning Anläggningsid måste finnas i mottagarens system',
        matrisId: 'FK-PF-Z04D-319',
      },
      matrisId: ['FK-PF-Z04D-319'],
      lage: 'logg',
    },
    {
      giltigFran: '2027-04-01',
      giltigTill: null,
      params: { falt: '319', plats: 'RFF+Z07', annanPlats: 'LIN:3', annatFalt: '209' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'P 27.A r1',
        avsnitt: 'P 27.A r1 s. 22 (§2.2); P 27.A r1 s. 22; P 27.A r1 s. 80; P 27.A r1 s. 121–126; P 27.A r1 s. 93–96',
        citat: '319 Referens till anläggning',
        matrisId: 'FK-P27-PF-Z04D-319',
      },
      matrisId: ['FK-P27-PF-Z04D-319'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 319: Felaktigt Referens till anläggning <värde>' },
  alias: ['err:G2-GRIDEX-319'],
})
