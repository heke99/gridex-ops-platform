// Sändschemat (lib/operations/supplierSwitchScheduler.ts) läser fönstret med param()
// (läge: aktiv; samma frist som den borttagna deadlinePolicy.ts gav).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z03C-SANDFONSTER-LK',
  namn: 'Sändfönster för Z03C på Z03LK',
  beskrivning: 'Ett återtagande (Z03C) av en inflyttning (Z03LK) ska vara nätföretaget tillhanda senast samma dag som leveransstart.',
  gor: 'Avgör om leveransstarten ligger minst 0 kalenderdagar efter sändningsdagen, så att återtagandet når nätet i tid.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DDQ', 'OMBUD'],
    meddelanden: ['PRODAT Z03'],
    varianter: ['Z03C'],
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
        till: null,
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Elmarknadshandboken 26B (NEMHB)',
        avsnitt: 'Elmarknadshandboken 26B (NEMHB), 85 (tryckt 84), §4.1.7',
        citat: 'Cancellering gällande kundflytt (Z03LK) ska vara elnätsföretaget tillhanda senast samma dag som leveransstart.',
        matrisId: 'V22-C-09',
      },
      ovrigaKallor: [
        {
          dokument: 'EIFS 2025:1',
          avsnitt: 's. 19',
          citat: 'senast fyra kalenderdagar före leveransstart',
          matrisId: 'TF-05',
        },
      ],
      matrisId: ['V22-C-09'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Efter fristen skickas återtagandet ändå omedelbart så långt det går (TF-05).',
  },
})
