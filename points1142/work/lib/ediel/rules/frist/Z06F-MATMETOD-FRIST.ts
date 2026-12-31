// lib/ediel/meteringMethodExpectationPolicy.ts och lib/ediel/rulebook/reportingObligationPolicy.ts
// läser `langd` med param() (läge: aktiv; samma 40 dagar som tidigare).
// Känd avvikelse: matrisen (TF-15, R-Z09F-216-001) sätter bevakningsdagen till den senare av
// mottagningsdag + 40 och giltighetsdatum. Bevakningen i databasen (TM-METHOD40) räknar giltighetsdatum + 40.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z06F-MATMETOD-FRIST',
  namn: 'Frist för Z06F efter fullständig ändringsanmälan',
  beskrivning: 'Efter mottagen fullständig anmälan om ändrad mätmetod (Z09F/Z09G), eller elanvändarens begäran om ändrad tidslängd, ska nätföretaget omedelbart och senast inom 40 kalenderdagar meddela den leveransskyldiga elleverantören. Ligger det begärda giltighetsdatumet senare gäller det datumet.',
  gor: 'Ger fristens längd (40 kalenderdagar) för Gridex bevakning av nätets Z06F och för den inre bevakningen av leverantörens anmälan.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DDQ', 'OMBUD'],
    meddelanden: ['PRODAT Z06'],
    varianter: ['Z06F'],
    riktning: 'tar_emot',
  },
  helgflytt: 'sfs1930_173',
  utvardering: {
    typ: 'frist',
    utford: 'z06fMottagenAt',
    kontroll: 'kontrolleradAt',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        langd: 40,
        enhet: 'kalenderdagar',
        ankare: 'Z09F_FULLSTANDIG_MOTTAGEN',
        ankareSakerhet: 'HÄRLEDD',
      },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'EIFS 2025:1; Elmarknadshandboken',
        avsnitt: 'EIFS 2025:1 11 kap. 11 §; H 26B §4.1.14',
        citat: 'EIFS 2025:1 11 kap. 11 §: ”Efter mottagande av fullständig anmälan enligt 10 kap. 5 §, eller vid begäran från elanvändaren om ändrad tidslängd, ska nätföretaget omedelbart och senast inom 40 kalenderdagar meddela leveransskyldig elleverantör”',
        matrisId: 'R-Z09F-216-001',
      },
      ovrigaKallor: [
        {
          dokument: 'EIFS 2025:1',
          avsnitt: 's. 23',
          citat: 'ska nätföretaget omedelbart och senast inom 40 kalenderdagar meddela leveransskyldig elleverantör',
          matrisId: 'TF-15',
        },
      ],
      matrisId: ['R-Z09F-216-001', 'TF-15'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Uteblivet Z06F efter fristen larmas av Gridex bevakning (TM-METHOD40).',
  },
})
