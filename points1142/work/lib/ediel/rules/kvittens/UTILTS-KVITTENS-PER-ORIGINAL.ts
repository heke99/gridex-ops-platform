// G2-KVITTENS-PER-IDE: högst en kvittens av varje slag per UTILTS-original (Gridex-krav).
// Läge logg: kvittenserna skapas per transaktion; antalet mäts (lib/ediel/utilts/kvittensPerOriginal.ts).
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-KVITTENS-PER-ORIGINAL',
  namn: 'Högst en kvittens av varje slag per UTILTS-original',
  beskrivning: 'Godkända och avvisade transaktioner redovisas sammantaget: högst en positiv APERAK, en negativ APERAK och ett UTILTS-ERR per originalmeddelande, utöver CONTRL (Gridex-krav U-07-B71058C). Källan tillåter kvittens per transaktion.',
  gor: 'Räknar planerade kvittenser per slag för ett mottaget UTILTS-original och mäter fler än en.',
  kategori: 'kvittens',
  steg: 'kvittens',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['UTILTS'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'maxAntal' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: 'X', plats: 'IDE', max: 1 },
      sakerhet: 'GRIDEX',
      kalla: {
        dokument: 'Felregistret (granskning main f7d0e58)',
        avsnitt: 'G2-KVITTENS-PER-IDE',
        citat: 'Högst en positiv APERAK, en negativ och ett ERR per original (Gridex-krav U-07-B71058C).',
        fil: 'quality/audits/ediel-regelgranskning-2026-12-03/granskning-main-f7d0e58/felregister.tsv',
      },
      matrisId: ['U-07-B71058C'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'IGNORE', beskrivning: 'Ingen felkod: kvittenserna grupperas per original när regeln blir aktiv.' },
  alias: ['err:G2-KVITTENS-PER-IDE'],
})
