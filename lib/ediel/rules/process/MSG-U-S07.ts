// F-S07 (rättningsplanen steg 11): S07 är en regel med läget manuell. Meddelandet
// används bara efter bilateral överenskommelse och har inte tagits i bruk; varje
// fall avgörs manuellt (beslut AP-B6). Ersätter den genererade raden, som i
// matrisen saknar hanteringen "manuell" (rapporterat som fel i matrisen).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'MSG-U-S07',
  namn: 'S07: tidsserier per objekt efter bilateral överenskommelse',
  beskrivning: 'S07 används bara efter bilateral överenskommelse. Gridex har ingen byggare för S07; varje fall avgörs manuellt.',
  gor: 'Markerar S07 som manuell: ingen automatisk sändning eller mottagning, och regeln styr ingen kvittens.',
  kategori: 'process',
  steg: 'affarsbeslut',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['S07'],
    roller: ['DDQ'],
    riktning: 'bada',
  },
  kraverBilateral: true,
  utvardering: { typ: 'matrisrad' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '202' },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'UTILTS 25.A-5',
        avsnitt: 'U §3.1.3 s. 19; §3.6.11; §3.9 | citatets läge: 97210ae7-261001_Ediel_UTILTS-APERAK_Anvi PDF-s. 19',
        citat: 'S07 Från leverantör Leverantör Tidsserier per objekt Producent Enskilda värden per objekt Elanvändare TIM eller SCH Balansansvarig 7 Meddelandet har inte tagits i bruk.',
        matrisId: 'MSG-U-S07',
      },
      matrisId: ['MSG-U-S07'],
      lage: 'manuell',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. S07 hanteras manuellt efter bilateral överenskommelse.',
  },
})
