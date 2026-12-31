// Åtgärdsfristen (lib/ediel/rulebook/canonicalEdielFacade.ts) läser fönstret med evaluateRule
// (läge: aktiv; samma fönster som den borttagna deadlinePolicy.ts gav).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z13VH-PERIODFONSTER',
  namn: 'Historisk period för Z13VH',
  beskrivning: 'Berättigad part skickar Z13VH med önskat startdatum som högst får ligga tre år tillbaka och senast är gårdagens datum, från nätavtalets start om den tiden är kortare. Slutdatum är obligatoriskt och historiskt.',
  gor: 'Avgör om start- och slutdatum ligger i fönstret räknat från sändningsdagen: tidigast tre år bakåt och senast gårdagens datum. Elnätsavtalets senare start prövas separat av anroparen.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DGI', 'OMBUD'],
    meddelanden: ['PRODAT Z13'],
    varianter: ['Z13VH'],
    riktning: 'skickar',
  },
  helgflytt: 'ingen',
  utvardering: {
    typ: 'datumfonster',
    datum: 'startdatum',
    referens: 'sanddag',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        fran: {
          antal: -3,
          enhet: 'ar',
        },
        till: {
          antal: -1,
          enhet: 'kalenderdagar',
        },
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Elmarknadshandboken',
        avsnitt: 'H 26B §11.3 s. 202 (Z13VH)',
        citat: 'H 26B s. 202: ”Berättigad part skickar PRODAT Z13 med undertyp VH med önskat startdatum, som max får vara tre år tillbaka i tiden och som senast gårdagens datum.”',
        matrisId: 'V30-TID-KÄLLA-02',
      },
      ovrigaKallor: [
        {
          dokument: 'Elmarknadshandboken 26B (NEMHB)',
          avsnitt: 's. 195',
          citat: 'Begäran om rapportering Senast gårdagens datum.',
          matrisId: 'TF-21',
        },
      ],
      matrisId: ['V30-TID-KÄLLA-02'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Utanför fönstret sänds inte Z13VH.',
  },
})
