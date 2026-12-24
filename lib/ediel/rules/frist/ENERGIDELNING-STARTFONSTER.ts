// Tillåten start när begäran gäller energidelning (r4456: SV.10, R5.04). Tolkning: källan gäller
// Z13V, och samma fönster används för energidelning. Golvet den 1 januari 2027 är dagen då
// energidelning i Ediel börjar. Kontrollera gränserna när handboken kommer i ny utgåva.
// Prövningen görs i lib/ediel/energySharing/startWindow.ts och i databasen med
// public.gridex_energy_sharing_start_window_v1, som läser samma parametrar. Där tillkommer golvet
// (params.golv) och nätavtalets start. Utvärderaren `datumfonster` känner bara fran och till.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'ENERGIDELNING-STARTFONSTER',
  namn: 'Startdatum för energidelning',
  beskrivning: 'En begäran om energidelning får ha en start som ligger högst tre år bakåt, inte före nätavtalets start och aldrig före den 1 januari 2027. Den sänds tidigast på startdagen.',
  gor: 'Ger gränserna för startdatumet räknat från sändningsdagen. En senare start väntar till startdagen och en tidigare start kräver handläggare.',
  kategori: 'frist',
  steg: 'sandning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DGI'],
    meddelanden: ['PRODAT Z13'],
    varianter: ['Z13V', 'Z13S'],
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
      giltigFran: '2027-01-01',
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
        golv: '2027-01-01',
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Elmarknadshandboken; P 26.A r4',
        avsnitt: 'H 26B §11.3 tryckt s. 201 (PDF 202); P 26.A r4 s. 51',
        citat: 'H 26B §11.3 tryckt s. 201 (PDF 202): ”Berättigad part skickar PRODAT Z13 med undertyp V med önskat startdatum, som max får vara tre år tillbaka i tiden och som senast dagens datum, eller från elnätsavtalets start om den tiden är kortare.”',
        matrisId: 'V30-TID-KÄLLA-01',
      },
      matrisId: ['V30-TID-KÄLLA-01'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Begäran sänds inte förrän starten ligger i fönstret.',
  },
})
