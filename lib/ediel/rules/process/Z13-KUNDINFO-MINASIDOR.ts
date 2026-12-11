// G2-D-KUNDINFO-MINASIDOR: efter positiv APERAK på egen Z13 informerar den berättigade parten
// elanvändaren om att signera och godkänna begäran på nätföretagets Mina sidor. Informationen
// kan skötas utanför Ediel; läget manuell (kundinfoEfterZ13 i lib/ediel/permissions/permissionStateMachine.ts).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z13-KUNDINFO-MINASIDOR',
  namn: 'Kunden informeras om att godkänna tillståndet på nätföretagets Mina sidor',
  beskrivning: 'Positiv APERAK bekräftar att begäran går vidare. Berättigad part informerar elanvändaren att denne kan signera och godkänna begäran på elnätsföretagets Mina sidor (EMH 26B s. 202).',
  gor: 'Ger åtgärden att informera kunden när egen Z13 fått positiv APERAK.',
  kategori: 'process',
  steg: 'affarsbeslut',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z13'],
    varianter: ['Z13V', 'Z13VH'],
    roller: ['DGI', 'OMBUD'],
    riktning: 'skickar',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'krav' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: 'X', plats: 'LIN', saknas: 'fel' },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Svensk Elmarknadshandbok 26B (NEMHB)',
        avsnitt: 's. 202',
        citat: 'Berättigad part informerar elanvändaren att denne kan signera och godkänna berättigad parts begäran på elnätsföretagets Mina sidor.',
        matrisId: 'KRAV-8248C6D',
      },
      matrisId: ['KRAV-8248C6D'],
      lage: 'manuell',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Ingen Ediel-effekt: handläggaren informerar kunden.' },
  alias: ['err:G2-D-KUNDINFO-MINASIDOR'],
})
