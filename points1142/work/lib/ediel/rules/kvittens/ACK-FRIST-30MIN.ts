// Parametern `langd` styr kvittensfristen i TS (lib/ediel/ackDeadline.ts) och i SQL
// (gridex_ediel_rules.param). Utvärderingen med evaluateRule styr inget (läge: logg).
// Regeln är data; utvärderaren `frist` i utvarderare/frist.ts kör den.
// Fakta: kvitteradAt (när kvittensen skickades) och kontrolleradAt (tidpunkt för kontrollen).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'ACK-FRIST-30MIN',
  namn: 'Kvittensfrist 30 minuter',
  beskrivning:
    'Mottagaren av Ediel-meddelanden ska kvittera mottagna meddelanden inom 30 minuter efter att de har kommit mottagaren tillhanda. Fristen räknas från den tidpunkten.',
  gor: 'Räknar fram kvittensfristen från tidpunkten då meddelandet kom tillhanda och avgör om kvittensen skickades i tid, saknas efter fristen eller fortfarande kan skickas.',
  kategori: 'kvittens',
  steg: 'kvittens',
  scope: {
    familj: ['CONTRL', 'APERAK', 'UTILTS_ERR'],
    meddelanden: ['CONTRL', 'APERAK', 'UTILTS ERR'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'bada',
  },
  helgflytt: 'ingen',
  utvardering: { typ: 'frist', utford: 'kvitteradAt', kontroll: 'kontrolleradAt' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { langd: 30, enhet: 'minuter' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'EIFS 2025:1; T 24.A r7; Elmarknadshandboken',
        avsnitt: 'EIFS 2025:1 s. 2; T 24.A r7 s. 11; Elmarknadshandboken s. 197; T 24.A r7 s. 12; Elmarknadshandboken s. 190',
        citat:
          'Mottagaren av Ediel-meddelanden ska kvittera mottagna meddelanden inom 30 minuter efter att rapporter och underrättelser har kommit mottagaren tillhanda.',
        matrisId: 'EIFS-D-01-04-002',
      },
      matrisId: ['EIFS-D-01-04-002'],
      lage: 'logg',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod skickas för en överskriden frist; avvikelsen loggas för uppföljning.',
  },
})
