// Sändschemat (lib/operations/supplierSwitchScheduler.ts) läser fönstret med param()
// (läge: aktiv; samma fönster som den borttagna deadlinePolicy.ts gav).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z03LK-SANDFONSTER',
  namn: 'Sändfönster för Z03LK',
  beskrivning: 'En inflyttning (Z03LK) anmäls senast inflyttningsdagen och högst 14 månader före leveransstart.',
  gor: 'Avgör om en begärd leveransstart ligger i fönstret räknat från sändningsdagen: tidigast sändningsdagen och senast sändningsdagen + 14 månader.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DDQ', 'OMBUD'],
    meddelanden: ['PRODAT Z03'],
    varianter: ['Z03LK'],
    riktning: 'skickar',
  },
  helgflytt: 'ingen',
  utvardering: {
    typ: 'datumfonster',
    datum: 'leveransstart',
    referens: 'sanddag',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        fran: {
          antal: 0,
          enhet: 'kalenderdagar',
        },
        till: {
          antal: 14,
          enhet: 'manader',
        },
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Elmarknadshandboken 26B',
        avsnitt: 'Elmarknadshandboken 26B, 192',
        citat: 'Tabell, Z03 LK: "Sänds av nytt elhandelsföretag till elnätsföretaget. Författningsreglerad. ... Senast inflyttsdagen. Max 14 månader före leveransstart."',
        matrisId: 'TF-04',
      },
      ovrigaKallor: [
        {
          dokument: 'Elmarknadshandboken',
          avsnitt: 'H 26B §10.2.1 tryckt s. 192 (Z03 LK)',
          citat: 'H 26B §10.2.1 tryckt s. 192 (PDF 193), tabellraderna Z03 L och LK: ”Senast 14 dagar före” … ”Senast inﬂyttsdagen. Max”',
          matrisId: 'V28-FRIST-07',
        },
      ],
      matrisId: ['TF-04', 'V28-FRIST-07'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Utanför fönstret sänds inte Z03LK.',
  },
})
