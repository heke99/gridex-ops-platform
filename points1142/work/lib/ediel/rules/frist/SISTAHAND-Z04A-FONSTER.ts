// Sistahandsleverantören som period från 2027-07-01 (rättningsplanen steg 13,
// ägarbeslut 2026-12-10). Handskriven regel ur v55-raden Z04A-BILAT-CLARIFICATION:
// raden beskriver både anvisning till och med 2027-06-30 och sistahand från
// 2027-07-01; den delas i v56 (AGARBESLUT_v55 Ä4). Till dess bär denna regel
// sistahandsdelen. Anvisningsdelen till och med 2027-06-30 ligger i
// ANVISAD-INFO-FRIST och de genererade raderna.
// Fönstret: Z04A för sistahand får skickas tidigast dagen efter inflyttsdagen.
// Läge manuell: ingen kvittens styrs av regeln förrän v56-raden är granskad.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'SISTAHAND-Z04A-FONSTER',
  namn: 'Z04A när sistahandsleverantören tar över',
  beskrivning:
    'Från 2027-07-01 används Z04A bara när sistahandsleverantören tar över; meddelandet får skickas tidigast dagen efter inflyttsdagen.',
  gor: 'Avgör om Z04A:s sändningsdag ligger tidigast dagen efter inflyttsdagen, för perioder från 2027-07-01.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['PRODAT Z04'],
    varianter: ['Z04A'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'tar_emot',
  },
  helgflytt: 'ingen',
  utvardering: {
    typ: 'datumfonster',
    datum: 'sanddag',
    referens: 'inflyttsdag',
  },
  perioder: [
    {
      giltigFran: '2027-07-01',
      giltigTill: null,
      params: {
        fran: { antal: 1, enhet: 'kalenderdagar' },
        till: null,
      },
      sakerhet: 'BESLUT',
      kalla: {
        dokument: 'P 27.A r1; Elmarknadshandboken 26B; EIFS 2025:1',
        avsnitt: 'P 27.A s.8, §2.1 s.15, §2.6 s.66, bilaga 4 s.125 (260); H 26B §4.1.2 tryckt s.74; EIFS 2025:1 11 kap. 12 §; SFS 2026:1281 11 kap. 22–28 §§; ETG 2026-10-27 s.3',
        citat: 'Från 2027-07-01 används Z04A (CAV+Z26) bara när sistahandsleverantören tar över.',
        matrisFalt: 'regel',
        matrisId: 'Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01',
      },
      matrisId: ['Z04A-BILAT-CLARIFICATION-FRAN-2027-07-01'],
      lage: 'manuell',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Ett för tidigt Z04A för sistahand utreds manuellt.',
  },
})
