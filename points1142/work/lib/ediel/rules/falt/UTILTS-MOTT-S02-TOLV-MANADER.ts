// F-E87 (del: S02): S02 avser alltid tolv kommande kalendermånader. Läge logg: ny skärpning.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-S02-TOLV-MANADER',
  namn: 'S02 innehåller månadsenergier för tolv kalendermånader',
  beskrivning: 'S02 innehåller alltid månadsenergier för tolv kommande kalendermånader; fel antal månader ger UTILTS-ERR E87 (Svk31; H 26B s. 135, 141–142).',
  gor: 'Räknar QTY+135/136 i S02-transaktionen och kräver tolv.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['S02'],
    roller: ['DDQ', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'utiltsfaltkontroll', kontroll: 'kodlista' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '515', niva: 'transaktion', utdrag: { namngivet: 'antalObservationer' }, koderPerTyp: { S02: ['12'] } },
      sakerhet: 'HÄRLEDD',
      kalla: {
        dokument: 'Elmarknadshandboken 26B; U 25.A-5',
        avsnitt: 'H s. 135, 141–142; U s. 132',
        citat: 'S02 innehåller alltid månadsenergier (kod SCH) för tolv kommande kalendermånader',
        matrisId: 'Svk31',
        matrisFalt: 'regel',
      },
      matrisId: ['Svk31'],
      lage: 'logg',
    },
  ],
  vidFel: { typ: '531', kod: 'E87', beskrivning: 'UTILTS-ERR med avvisningsorsak E87 i fält 531 för transaktionen.' },
  alias: ['err:F-E87'],
})
