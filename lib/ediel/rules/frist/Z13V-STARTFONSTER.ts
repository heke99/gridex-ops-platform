// Åtgärdsfristen (lib/ediel/rulebook/canonicalEdielFacade.ts) läser fönstret med evaluateRule
// (läge: aktiv; samma fönster som den borttagna deadlinePolicy.ts gav).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z13V-STARTFONSTER',
  namn: 'Startdatum för Z13V',
  beskrivning: 'Berättigad part skickar Z13V med önskat startdatum som högst får ligga tre år tillbaka och senast är dagens datum, eller från elnätsavtalets start om den tiden är kortare.',
  gor: 'Avgör om startdatumet ligger i fönstret räknat från sändningsdagen: tidigast tre år bakåt och senast sändningsdagen. Elnätsavtalets senare start prövas separat av anroparen.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DGI', 'OMBUD'],
    meddelanden: ['PRODAT Z13'],
    varianter: ['Z13V'],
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
          antal: 0,
          enhet: 'kalenderdagar',
        },
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Elmarknadshandboken; P 26.A r4',
        avsnitt: 'H 26B §11.3 tryckt s. 201 (PDF 202); P 26.A r4 s. 51',
        citat: 'H 26B §11.3 tryckt s. 201 (PDF 202): ”Berättigad part skickar PRODAT Z13 med undertyp V med önskat startdatum, som max får vara tre år tillbaka i tiden och som senast dagens datum, eller från elnätsavtalets start om den tiden är kortare.”',
        matrisId: 'V30-TID-KÄLLA-01',
      },
      ovrigaKallor: [
        {
          dokument: 'Elmarknadshandboken 26B (NEMHB)',
          avsnitt: 's. 195',
          citat: 'Begäran om rapportering Senast gårdagens datum.',
          matrisId: 'TF-21',
        },
      ],
      matrisId: ['V30-TID-KÄLLA-01'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Utanför fönstret sänds inte Z13V.',
  },
})
