// V2-KORRELATION: mottagen Z14/Z15 med fel koppling mot Gridex original (LI, tillstånd eller
// undertyp) går i dag till intern granskning. Läge logg: mäts som ERC 42 med A904 226 innan
// regeln blir aktiv (lib/ediel/prodat/priorPermissionRegelMatning.ts).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'PRODAT-MOTT-KORRELATION-ORIGINAL',
  namn: 'Mottagen Z14/Z15 har ett eget original',
  beskrivning: 'Ärendereferensen (226) i svaret och i annulleringen ska vara densamma som i originalet. Är villkoret inte uppfyllt avvisas anläggningen med ERC 42 och A904 226 (P 26.A/27.A Bilaga 4 s. 125; beslut E9).',
  gor: 'Mäter objekt i mottagen Z14/Z15 som saknar eget original eller har motsägande koppling.',
  kategori: 'process',
  steg: 'affarsbeslut',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z14', 'PRODAT Z15'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'krav' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '226', plats: 'RFF+LI', saknas: 'fel' },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'P 26.A/27.A',
        avsnitt: 'P 26.A/27.A Bilaga 4 s.125',
        citat: 'Z0xC, Z1xC – samma som i motsvarande Z0x, Z1x-meddelande som ska annulleras',
        matrisId: 'Z1518-K-F226-ORIGINAL-NOTFOUND-SVAR',
      },
      matrisId: ['Z1518-K-F226-ORIGINAL-NOTFOUND-SVAR', 'E9'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'ERC 42 med A904 226 för objektet.' },
  alias: ['err:V2-KORRELATION'],
})
