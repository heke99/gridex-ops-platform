// G2-D-Z15C-693: finns DTM+693 i mottagen Z15C jämförs det med det annullerade Z15:s värde
// (via de befintliga korrelationsuppslagen). En avvikelse går till handläggning utan att Z15C
// avvisas. Läge logg: mäts först (lib/ediel/prodat/priorPermissionRegelMatning.ts).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-Z15C-693-ORIGINAL',
  namn: 'Z15C:s tillståndstidstämpel (DTM+693) stämmer med originalet',
  beskrivning: 'DTM+693 är valfritt i Z15. Enligt Gridex tolkning godtas ett mottaget Z15C med eller utan DTM+693; finns fältet jämförs det med originalets värde, och en avvikelse går till handläggning utan att Z15C avvisas (F-014).',
  gor: 'Jämför DTM+693 i mottagen Z15C med DTM+693 i det korrelerade originalet.',
  kategori: 'process',
  steg: 'affarsbeslut',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z15'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'likaMed' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '326', plats: 'DTM+693', annanPlats: 'DTM+693', annatFalt: '326' },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'P 27.A r1; Elmarknadshandboken 26B; TGT 6.0.6',
        avsnitt: 'Ägarens svar F-014, Källans omfattning',
        citat: 'PRODAT anger inte om … DTM+693 måste kopieras från original-Z15',
        matrisId: 'FT-17-LUCKA',
      },
      matrisId: ['FT-17-LUCKA'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Ingen avvisning; avvikelsen går till handläggning (F-014).' },
  alias: ['err:G2-D-Z15C-693'],
})
