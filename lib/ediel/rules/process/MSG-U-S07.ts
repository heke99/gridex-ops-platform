// F-S07, steg 11. U §3.2.5 anger vem som sänder och kräver bilateral
// överenskommelse. Fotnot 7 på sidan 19 gäller S06. Gridex hanterar
// S07 manuellt enligt ägarbeslut 2026-12-07 och R44.3 AV09.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'MSG-U-S07',
  namn: 'S07: tidsserier per objekt efter bilateral överenskommelse',
  beskrivning: 'Leverantören får sända S07 efter bilateral överenskommelse. Gridex prövar varje fall manuellt.',
  gor: 'Gridex hanterar S07 manuellt i båda riktningarna. Regeln styr ingen kvittens.',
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
        avsnitt: 'U §3.2.5 s. 26 (citat) och §3.1.3 s. 19 (aktörsroller)',
        citat: 'S07-meddelanden skickas från leverantörer till andra aktörer efter bilateral överenskommelse.',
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
