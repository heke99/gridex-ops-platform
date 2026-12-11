// G2-AI-TACKNING: mottagna månadsvisa AI-filer ska tillsammans täcka den begärda perioden.
// I dag stäms varje fil av för sig. Läge logg: luckor mäts (aiListTackning i lib/ediel/aiListFormat.ts).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'AI-LISTA-TACKNING',
  namn: 'AI-listans månadsfiler täcker den begärda perioden',
  beskrivning: 'Resultatet kan skickas som flera filer, en per månad; varje fil har sin faktiska huvudperiod, och delarnas perioder ska tillsammans täcka begäran (AI 14.A.3 s. 6–7).',
  gor: 'Jämför de mottagna filernas huvudperioder med den begärda perioden och mäter luckor.',
  kategori: 'process',
  steg: 'bevakning',
  scope: {
    familj: ['PRODAT'],
    meddelanden: ['AI'],
    varianter: ['AI'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'krav' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: 'X', plats: 'LIN', saknas: 'fel' },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'AI-listan 14.A.3 (3344)',
        avsnitt: 'AI 14.A.3 s. 6–7',
        citat: 'kan resultatet skickas som flera filer, en per månad',
        matrisId: 'AI14-REGEL-UTSÖKNING',
      },
      matrisId: ['AI14-REGEL-UTSÖKNING'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Ingen kvittens; luckan bevakas och ny begäran övervägs.' },
  alias: ['err:G2-AI-TACKNING'],
})
