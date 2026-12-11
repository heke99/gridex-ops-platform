// F-E74 (rättningsplanen steg 11): E74 är en regel med läget manuell. Meddelandet
// används bara efter bilateral överenskommelse och är inte infört; saknade
// aggregat efterlyses manuellt (beslut AP-B6). Ersätter den genererade raden.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'MSG-U-E74',
  namn: 'E74: begäran om saknade aggregerade tidsserier',
  beskrivning: 'E74 begär saknade E31- eller S03-serier efter bilateral överenskommelse. Gridex har ingen byggare för E74; varje fall avgörs manuellt.',
  gor: 'Markerar E74 som manuell: ingen automatisk sändning eller mottagning, och regeln styr ingen kvittens.',
  kategori: 'process',
  steg: 'affarsbeslut',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E74'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'bada',
  },
  kraverBilateral: true,
  utvardering: { typ: 'matrisrad' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '202' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5; T 24.A r6',
        avsnitt: 'U 25.A-5 s. 28; U 25.A-5 s. 46; T 24.A r6 s. 27',
        citat: 'Förfrågan av saknade validerade mätdata för aggregerade tidsserier (E74), dvs begäran om E31 eller S03.',
        matrisId: 'MSG-U-E74',
      },
      matrisId: ['MSG-U-E74'],
      lage: 'manuell',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. E74 hanteras manuellt efter bilateral överenskommelse.',
  },
})
