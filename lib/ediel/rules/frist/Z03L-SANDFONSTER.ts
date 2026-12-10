// Sändschemat (lib/operations/supplierSwitchScheduler.ts) och åtgärdsfristen (lib/ediel/calendar/deadlineCalculator.ts)
// läser fönstret med param() och evaluateRule (läge: aktiv; samma fönster som den borttagna deadlinePolicy.ts gav).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z03L-SANDFONSTER',
  namn: 'Sändfönster för Z03L',
  beskrivning: 'Ett leverantörsbyte (Z03L) anmäls senast 14 kalenderdagar före leveransstart och högst 14 månader i förväg. Fristen är en branschregel i handboken: Gridex sänder senast den angivna dagen och räknar inte med helgflytt.',
  gor: 'Avgör om en begärd leveransstart ligger i fönstret räknat från sändningsdagen: tidigast sändningsdagen + 14 kalenderdagar och senast sändningsdagen + 14 månader.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DDQ', 'OMBUD'],
    meddelanden: ['PRODAT Z03'],
    varianter: ['Z03L'],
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
          antal: 14,
          enhet: 'kalenderdagar',
        },
        till: {
          antal: 14,
          enhet: 'manader',
        },
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Elmarknadshandboken',
        avsnitt: 'H 26B §10.2.1 tryckt s. 192 (Z03 L)',
        citat: 'H 26B §10.2.1 tryckt s. 192 (PDF 193), tabellraderna Z03 L och LK: ”Senast 14 dagar före” … ”Senast inﬂyttsdagen. Max”',
        matrisId: 'V28-FRIST-06',
      },
      ovrigaKallor: [
        {
          dokument: 'NEMHB 26B + PRODAT 27.A r1 (3378)',
          avsnitt: 'P 26.A r4 s. 123; Elmarknadshandboken s. 84; Elmarknadshandboken s. 85; Elmarknadshandboken s. 192; Elmarknadshandboken s. 193',
          citat: 'Ett byte av elhandelsföretag sker enligt branschstandard maximalt 14 månader framåt.',
          matrisId: 'Z03-HORIZON-PRODAT-14MONTHS',
        },
      ],
      matrisId: ['V28-FRIST-06'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Utanför fönstret sänds inte Z03L; operatören väljer en annan leveransstart.',
  },
})
