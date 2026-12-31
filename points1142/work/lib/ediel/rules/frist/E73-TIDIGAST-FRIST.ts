// Tidigaste efterlysning med E73 (G2-E73-TIDPUNKT, rättningsplanen steg 11).
// lib/metering/e73Timing.ts läser `langd` med param(); månadsautopiloten
// (lib/metering/monthlyAutopilot.ts) köar ingen E73 före den dagen.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'E73-TIDIGAST-FRIST',
  namn: 'Tidigaste E73 efter leveransperioden',
  beskrivning: 'Saknade validerade mätvärden efterlyses först när senaste rapporteringstidpunkt passerat, tidigast fem vardagar efter leveransperioden.',
  gor: 'Räknar fram första dagen då en E73 för en avslutad leveransperiod får köas: fem vardagar efter periodens sista dag.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E73'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'skickar',
  },
  helgflytt: 'sfs1930_173',
  utvardering: {
    typ: 'frist',
    utford: 'e73KoadAt',
    kontroll: 'kontrolleradAt',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        langd: 5,
        enhet: 'arbetsdagar',
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5; Elmarknadshandboken',
        avsnitt: 'U 25.A-5 s. 27; Elmarknadshandboken s. 156; Elmarknadshandboken s. 141; Elmarknadshandboken s. 155; Elmarknadshandboken s. 140',
        citat: 'Vänta tills senaste rapporteringstidpunkt passerat, tidigast fem vardagar efter leveransperioden.',
        matrisId: 'UTILTS-E73-MONTH-NO-REPORT',
        matrisFalt: 'regel',
      },
      matrisId: ['UTILTS-E73-MONTH-NO-REPORT'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Före den tidigaste dagen köas ingen E73; begäran görs vid nästa körning.',
  },
})
