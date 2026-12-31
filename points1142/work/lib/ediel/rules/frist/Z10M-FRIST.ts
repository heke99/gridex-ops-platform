// scripts/helpers/ediel-z10m-calendar-chronology.ts läser `langd` med param() (läge: aktiv;
// samma tio vardagar som den borttagna deadlinePolicy.ts gav).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'Z10M-FRIST',
  namn: 'Frist för Z10M efter mätarbyte',
  beskrivning: 'Nätföretaget skickar Z10M senast tio vardagar efter ett mätarbyte som ändrar mätarnumret. Lördagar, söndagar, allmänna helgdagar, midsommarafton, julafton och nyårsafton räknas inte.',
  gor: 'Räknar fram sista dagen för Z10M från mätarbytesdagen och avgör om Z10M kom i tid, saknas efter fristen eller fortfarande kan komma.',
  kategori: 'frist',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    roller: ['DDQ', 'OMBUD'],
    meddelanden: ['PRODAT Z10'],
    varianter: ['Z10M'],
    riktning: 'tar_emot',
  },
  helgflytt: 'sfs1930_173',
  utvardering: {
    typ: 'frist',
    utford: 'z10mMottagenAt',
    kontroll: 'kontrolleradAt',
  },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: {
        langd: 10,
        enhet: 'arbetsdagar',
        ankare: 'MATARBYTESDAG',
        ankareSakerhet: 'KÄLLA',
      },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'Svensk Elmarknadshandbok 26B',
        avsnitt: 's. 195 (tryckt 194)',
        citat: 'Z10 M Sänds från elnätsföretaget … Senast 10 vardagar efter mätarbytet.',
        matrisId: 'Z10M-OUTBOUND-10-WORKDAYS',
      },
      ovrigaKallor: [
        {
          dokument: 'Elmarknadshandboken 26B (NEMHB); EIFS 2025:1',
          avsnitt: 'Elmarknadshandboken 26B (NEMHB); EIFS 2025:1, H 195 (tabell); EIFS 6',
          citat: 'Senast 10 vardagar efter mätarbytet.',
          matrisId: 'TF-20',
        },
      ],
      matrisId: ['Z10M-OUTBOUND-10-WORKDAYS', 'TF-20'],
      lage: 'aktiv',
    },
  ],
  vidFel: {
    typ: 'IGNORE',
    beskrivning: 'Ingen kvittenskod. Uteblivet Z10M efter fristen: kontakta nätet.',
  },
})
