// Spärr mot ny Z13 inom 21 dagar efter en begäran som elanvändaren inte godkänt
// (V2-Z13-21D, rättningsplanen steg 11). lib/ediel/services/z13Repeat.ts läser
// `langd` med param() och spärrar sändningen i lib/ediel/flows/prodatServicePermission.ts.
// Ankaret är när den tidigare Z13 sändes (den tidigaste kända tidpunkten).
// Z13S (S-läget från 2027-04-01) omfattas: källan gäller PRODAT Z13 i allmänhet (H s. 202, Svk18);
// S-lägets prövning finns i SQL (20261223700200, gridex_ediel_smode_repeat_hold_v1).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z13-UPPREPNING-FRIST',
  namn: 'Ny Z13 efter ej godkänd begäran',
  beskrivning: 'En Z13 som elanvändaren inte godkänt får begäras på nytt av berättigad part först efter tidsfristen på 21 dagar.',
  gor: 'Räknar fram första dagen då en ny Z13 får sändas för samma kund och nätföretag efter en tidigare begäran som inte godkänts.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DGI', 'OMBUD'],
    meddelanden: ['PRODAT Z13'],
    varianter: ['Z13V', 'Z13VH', 'Z13S'],
    riktning: 'skickar',
  },
  helgflytt: 'ingen',
  utvardering: {
    typ: 'frist',
    utford: 'nyZ13At',
    kontroll: 'kontrolleradAt',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        langd: 21,
        enhet: 'kalenderdagar',
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Elmarknadshandboken (NEMHB)',
        avsnitt: 'Elmarknadshandboken s. 74; Elmarknadshandboken s. 203 | citatets läge: 2f05f067-NEMHB.txt PDF-s. 203',
        citat: 'PRODAT Z13 som tidigare inte godkänts av elanvändaren kan först efter tidsfristen på 21 dagar begäras på nytt av berättigad part.',
        matrisId: 'TE-09',
      },
      matrisId: ['TE-09'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Inom fristen sänds ingen ny Z13; begäran hålls tills fristen löpt ut.',
  },
})
