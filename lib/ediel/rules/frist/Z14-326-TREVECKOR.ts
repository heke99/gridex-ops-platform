// G-Z13-TREVECKOR: godkännandet (fält 326 i Z14) ska ligga inom tre veckor från att Z13
// meddelats nätföretaget (EIFS 2025:1 12 kap. 10 §; beslut D11, E12). Tiden tas från 326,
// inte från ankomsttiden. Ett sent godkännande kvitteras tekniskt men ger inget giltigt
// tillstånd och går till handläggning. Läge logg: mäts först
// (lib/ediel/prodat/priorPermissionRegelMatning.ts, ankare = Gridex sändtid för Z13).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z14-326-TREVECKOR',
  namn: 'Godkännandet i Z14 ligger inom tre veckor från Z13',
  beskrivning: 'Om en elanvändare inte godkänt något tillstånd inom tre veckor från det att berättigade parter meddelat nätföretaget ska tillståndet betraktas som ogiltigt. Godkännandetiden är fält 326 (DTM+693) i Z14.',
  gor: 'Jämför fält 326 i mottagen Z14 med Z13:s sändtid plus 21 kalenderdagar.',
  kategori: 'frist',
  steg: 'affarsbeslut',
  scope: {
    familj: ['PRODAT'],
    roller: ['DGI', 'OMBUD'],
    meddelanden: ['PRODAT Z14'],
    varianter: ['Z14V', 'Z14VH'],
    riktning: 'tar_emot',
  },
  helgflytt: 'ingen',
  utvardering: { typ: 'frist', utford: 'godkandAt', kontroll: 'kontrolleradAt' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { langd: 21, enhet: 'kalenderdagar' },
      sakerhet: 'BESLUT',
      kalla: {
        dokument: 'EIFS 2025:1; Elmarknadshandboken',
        avsnitt: 'EIFS 2025:1 12 kap. 10 § s. 31; H 26B §11.3.5 s. 202; P fält 326',
        citat: 'Om en elanvändare inte godkänt något tillstånd … inom tre veckor från det att berättigade parter meddelat nätföretaget … ska tillståndet betraktas som ogiltigt.',
        matrisId: 'D11',
      },
      matrisId: ['D11', 'E12'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Teknisk positiv kvittens; inget giltigt tillstånd, handläggning och ny begäran (D11).' },
  alias: ['err:G-Z13-TREVECKOR'],
})
