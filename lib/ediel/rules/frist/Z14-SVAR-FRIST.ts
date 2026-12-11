// Bevakningen av Z14 i lib/ediel/businessExpectations.ts läser `langd` och `enhet` med param()
// (läge: aktiv; samma 21 kalenderdagar som den borttagna deadlinePolicy.ts gav).
// Helgflytten enligt lag (1930:173) 2 § står i regeln (R-Z13V-X-001). Databasens bevakning
// (gridex_ediel_business_expectations_v1) räknar i dag 21 dagar utan helgflytt; det är en känd avvikelse.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z14-SVAR-FRIST',
  namn: 'Frist för Z14 efter Z13',
  beskrivning: 'Nätföretaget svarar på Z13V eller Z13VH med Z14V, Z14VH eller Z14N inom 21 dagar. Ett tillstånd som elanvändaren inte godkänt inom tre veckor från att den berättigade parten meddelat nätföretaget är ogiltigt.',
  gor: 'Räknar fram när Z14 senast ska ha kommit, räknat från Gridex sändtid för Z13 (den tidigaste kända tidpunkten när nätets mottagningstid saknas), och avgör om svaret kom i tid, saknas efter fristen eller fortfarande kan komma.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DGI', 'OMBUD'],
    meddelanden: ['PRODAT Z14'],
    varianter: ['Z14V', 'Z14VH', 'Z14N'],
    riktning: 'tar_emot',
  },
  helgflytt: 'sfs1930_173',
  utvardering: {
    typ: 'frist',
    utford: 'z14MottagenAt',
    kontroll: 'kontrolleradAt',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        langd: 21,
        enhet: 'kalenderdagar',
        ankare: 'Z13_SANDTID',
        ankareSakerhet: 'HÄRLEDD',
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'EIFS 2025:1; Elmarknadshandboken',
        avsnitt: 'EIFS 2025:1 12 kap. 10 §; H 26B §10.2.1 tryckt s. 194',
        citat: 'EIFS 2025:1 12 kap. 10 §: ”Om en elanvändare inte godkänt något tillstånd för berättigade parter att ta del av elanvändarens mätvärden inom tre veckor från det att berättigade parter meddelat nätföretaget att de vill ha tillgång till en elanvändares mätvärden, ska tillståndet betraktas som ogiltigt.”; H 26B §10.2.1 tryckt s. 194 (PDF 195), tabellraderna Z14 V, VH och N: ”Inom 21 dagar.”',
        matrisId: 'R-Z13V-X-001',
      },
      ovrigaKallor: [
        {
          dokument: 'Elmarknadshandboken; EIFS 2025:1',
          avsnitt: 'H 26B §11.3.2, §11.3.5, §11.3.6 s. 202; EIFS 2025:1 12 kap. 10 § s. 31; lag 1930:173 1 §',
          citat: 'H 26B §11.3.2, §11.3.5, §11.3.6 s. 202; EIFS 2025:1 12 kap. 10 § s. 31; lag 1930:173 1 §: ”PRODAT Z13 som tidigare inte godkänts av elanvändaren kan först efter tidsfristen på 21 dagar begäras på nytt av berättigad part. (H s. 202)” (citatet ur BESLUTSTABELL_v54, Svk18)',
          matrisId: 'Svk18',
        },
        {
          dokument: 'Elmarknadshandboken; EIFS 2025:1',
          avsnitt: 'H 26B §11.3.2, §11.3.5, §11.3.6 s. 202; EIFS 2025:1 12 kap. 10 § s. 31; lag 1930:173 1 §',
          citat: 'Gridex egen sändtid används som tidigaste kända tidpunkt när nätets mottagningstid saknas, märkt som uppskattad',
          matrisId: 'Svk18',
          matrisFalt: 'regel',
        },
        {
          dokument: 'Elmarknadshandboken 26B; EIFS 2025:1',
          avsnitt: 'Elmarknadshandboken 26B; EIFS 2025:1, H s.195 och 203 (PDF); E s.31 (12 kap. 10 §)',
          citat: 'H s.195 "Z14 V Sänds från elnätsföretaget Svar på Z13V. Inom 21 dagar."',
          matrisId: 'TF-22',
        },
      ],
      matrisId: ['R-Z13V-X-001'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Uteblivet Z14 efter fristen larmas av Gridex bevakning (TM-ESCO21).',
  },
})
