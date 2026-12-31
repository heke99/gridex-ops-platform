// Parametern `langd` styr den normala CONTRL-klockan i TS (lib/ediel/sla/createAckTimers.ts):
// CONTRL ska normalt sändas inom 3 minuter från ankomsten till mottagarens
// EDI-konverterare. Den yttre gränsen (30 minuter) är ACK-FRIST-30MIN.
// Utvärderingen med evaluateRule styr inget (läge: logg); klockan mäter och larmar.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'CONTRL-FRIST-3MIN',
  namn: 'CONTRL normalt inom 3 minuter',
  beskrivning:
    'CONTRL ska normalt sändas inom 3 minuter från det att meddelandet har kommit fram till mottagarens EDI-konverterare, och senast inom 30 minuter från det att avsändaren har sänt iväg EDI-meddelandet.',
  gor: 'Räknar fram den normala CONTRL-fristen från ankomsten till EDI-konverteraren och mäter om den tekniska kvittensen sändes inom den.',
  kategori: 'kvittens',
  steg: 'kvittens',
  scope: {
    familj: ['CONTRL'],
    meddelanden: ['CONTRL'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'bada',
  },
  helgflytt: 'ingen',
  utvardering: { typ: 'frist', utford: 'kvitteradAt', kontroll: 'kontrolleradAt' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { langd: 3, enhet: 'minuter' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Generella tekn. regler 24.A (3314)',
        avsnitt: 'T 24.A r7 s. 12; T 24.A r7 s. 11',
        citat: 'CONTRL ska normalt sändas inom 3 (tre) minuter ... och senast inom 30 minuter',
        matrisId: 'V28-FRIST-05',
      },
      matrisId: ['V28-FRIST-05'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod skickas för en överskriden normalfrist; avvikelsen mäts och loggas för uppföljning.',
  },
})
