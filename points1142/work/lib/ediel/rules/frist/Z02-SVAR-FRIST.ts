// Bevakningen av Z02 i lib/ediel/businessExpectations.ts läser `langd` och `enhet` med param()
// (läge: aktiv; samma 30 minuter som den borttagna deadlinePolicy.ts gav).
// Ankaret är Gridex accepterade SMTP-sändning av Z01: nätets mottagningstid är okänd för Gridex.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z02-SVAR-FRIST',
  namn: 'Frist för Z02 efter Z01',
  beskrivning: 'Nätföretaget svarar på en mottagen Z01L eller Z01LK med Z02L eller Z02LK, eller med negativt APERAK, inom 30 minuter. Affärsbeskedets 30 minuter är en separat kontroll från syntaxkvittensen.',
  gor: 'Räknar fram när Z02 senast ska ha kommit, räknat från Gridex sändtid för Z01 (den tidigaste kända tidpunkten för nätets mottagning), och avgör om svaret kom i tid, saknas efter fristen eller fortfarande kan komma.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DDQ', 'OMBUD'],
    meddelanden: ['PRODAT Z02'],
    varianter: ['Z02L', 'Z02LK'],
    riktning: 'tar_emot',
  },
  helgflytt: 'ingen',
  utvardering: {
    typ: 'frist',
    utford: 'z02MottagenAt',
    kontroll: 'kontrolleradAt',
    villkor: [
      {
        falt: 'utlosandeVariant',
        iParam: 'utlosandeVarianter',
      },
    ],
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        langd: 30,
        enhet: 'minuter',
        ankare: 'Z01_SANDTID',
        ankareSakerhet: 'HÄRLEDD',
        utlosandeVarianter: ['Z01L', 'Z01LK'],
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'PRODAT-anvisning 26.A r4',
        avsnitt: 's. 111',
        citat: 'Nätägare som får ett PRODAT Z01 är skyldiga att svara med Z02 eller negativt APERAK inom 30 minuter.',
        matrisId: 'TF-02',
      },
      ovrigaKallor: [
        {
          dokument: 'NEMHB 26B + PRODAT 26.A r4 (3338)',
          avsnitt: 'HB s.33; 3338 s.111 | citatets läge: 2f05f067-NEMHB.txt PDF-s. 33',
          citat: 'Om uppgifterna stämmer svarar elnätsföretaget inom 30 minuter med Z02L eller Z02LK',
          matrisId: 'V28-FRIST-04',
        },
      ],
      matrisId: ['TF-02', 'V28-FRIST-02', 'V28-FRIST-04'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Uteblivet Z02 efter fristen larmas av Gridex bevakning (TM-Z02).',
  },
})
