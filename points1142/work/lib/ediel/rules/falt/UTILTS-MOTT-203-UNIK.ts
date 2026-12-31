// G2-UTILTS-DOKID-UNIK: dokument-id (fält 203, BGM/C106/1004) i mottagen UTILTS ska vara unikt över tid
// för avsändarens samtliga UTILTS. Historiken förhämtas per bolag (lib/ediel/utilts/dokumentIdHistorik.ts)
// och mäts i runtime-motorns registerkontroll. Läge logg: ingen kvittens ändras ännu.
import { defineRule } from '../defineRule'

export default defineRule({
  id: 'UTILTS-MOTT-203-UNIK',
  namn: 'Dokument-id (fält 203) är unikt per avsändare',
  beskrivning: 'BGM/C106/1004 ska vara unikt över tid för avsändarens samtliga UTILTS-applikationer; ett återanvänt dokument-id ger negativt APERAK med ERC 42 och A904 203 (U 25.A-5 s. 50, 122).',
  gor: 'Räknar tidigare mottagna UTILTS hos samma bolag med samma dokument-id från samma juridiska avsändare (NAD+MS) och mäter fler än ett.',
  kategori: 'falt',
  steg: 'validering',
  scope: {
    familj: ['UTILTS'],
    meddelanden: ['E31', 'E66', 'S02', 'S03', 'S05'],
    roller: ['DDQ', 'DGI', 'OMBUD'],
    riktning: 'tar_emot',
  },
  utvardering: { typ: 'faltkontroll', kontroll: 'maxAntal' },
  perioder: [
    {
      giltigFran: null,
      giltigTill: null,
      params: { falt: '203', plats: 'BGM', max: 1 },
      sakerhet: 'KÄLLA',
      kalla: {
        dokument: 'U 25.A-5',
        avsnitt: 'U 25.A-5 s. 50; U 25.A-5 s. 122',
        citat: 'Felkod 42 används om dokument id ej är unikt över',
        matrisId: 'FK-U-F-050-1-07/S02',
      },
      matrisId: [
        'FK-U-F-053-1-07/E31',
        'FK-U-F-053-1-07/E66',
        'FK-U-F-050-1-07/S02',
        'FK-U-F-050-1-07/S03',
        'FK-U-F-053-1-07/S05',
      ],
      lage: 'logg',
    },
  ],
  vidFel: { typ: 'ERC', kod: '42', beskrivning: 'Negativt huvud-APERAK med ERC 42 och A904 203.' },
  alias: ['err:G2-UTILTS-DOKID-UNIK'],
})
