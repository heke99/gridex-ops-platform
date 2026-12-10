// G2-Z04D-319: 319 pekar entydigt på en knuten förbrukningsanläggning (högst en RFF+Z07 per objekt).
// Läge logg: ny skärpning; utfallet mäts innan regeln blir aktiv.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-319-EN-REFERENS',
  namn: 'PRODAT 319: en referens till anläggning per objekt',
  beskrivning: 'Referens till anläggning (319, RFF+Z07) i Z04D pekar entydigt på den knutna anläggningen. Två RFF+Z07 i samma objekt ger ERC 42 med A904 319 (P 26.A r4 s. 22, 80; härlett).',
  gor: 'Räknar RFF+Z07 per objekt i mottagen Z04D.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04'],
    varianter: ['Z04D'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'maxAntal' },
  perioder: [
    {
      giltigFran: '2026-04-01',
      giltigTill: '2027-03-31',
      params: { falt: '319', plats: 'RFF+Z07', max: 1 },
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
      params: { falt: '319', plats: 'RFF+Z07', max: 1 },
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
  alias: ['err:G2-Z04D-319'],
})
